/**
 * Dice physics: simulate a throw in advance, record it, play it back.
 *
 * The engine decides what every die rolls; physics only decides how it gets
 * there. A throw is simulated to rest offscreen at a fixed step (a few ms of
 * work) and played back in real time. The renderer then rotates each visible
 * mesh inside its collider (by a true symmetry of the solid) so the decided
 * face is the one that landed up.
 *
 * Some dice have no symmetry to hide behind. A LEGO BRICK's value *is* how it
 * lies, a coin must not end on its rim, a battery must not stand on its cap.
 * For those the simulation is steered: every die is checked as it falls
 * asleep, and one that is not lying flat, on the floor, on a face it is allowed
 * to finish on, gets a physical nudge (a tip toward the right face, or a slide
 * off whatever it is leaning on) and the simulation carries on. It reads as a
 * die rocking and flopping over. A die that still will not behave after a few
 * nudges is hopped kinematically into a free spot. Last of all every die is
 * eased the final degree or two onto an exactly flat face: no cocked dice, ever.
 *
 * Visual randomness here uses Math.random on purpose: it never changes an
 * outcome, so it does not belong to the seed.
 */
import * as CANNON from 'cannon-es';
import * as THREE from 'three';
import { faceToward, isNarrowRestFace, type Solid } from './solids';

export const SIM_HZ = 120;
const DT = 1 / SIM_HZ;
/**
 * Hard cap on simulated time. Playback is real time, so this is how long the
 * player can ever wait for a throw: anything not resting by then is hopped
 * into place. (It used to be 7 s, and a die balanced on an edge could hold the
 * table for most of it.)
 */
const MAX_STEPS = Math.round(SIM_HZ * 2.4);
/** "Still enough": a die this slow is treated as at rest, without waiting for sleep. */
const REST_SPEED = 0.35;
const REST_SPIN = 0.6;
const SETTLE_STEPS = 10;
const HOP_STEPS = 30;
/** One physical nudge, then a kinematic hop: nudging again just waits again. */
const MAX_NUDGES = 1;
/** A face counts as down when its normal is within this of straight down. */
const FLAT_COS = Math.cos(THREE.MathUtils.degToRad(5));
const FLOOR_TOL = 0.05;

export interface TrayBounds {
  /** Half-width (x) and half-depth (z) of the tray's inside. */
  hx: number;
  hz: number;
  wallHeight: number;
}

export interface Pose {
  p: THREE.Vector3;
  q: THREE.Quaternion;
}

export interface Impact {
  step: number;
  id: number;
  speed: number;
}

export interface ThrowRecording {
  steps: number;
  /** Per die id: 7 floats per step (px py pz qx qy qz qw). */
  frames: Map<number, Float32Array>;
  impacts: Impact[];
}

export interface ThrownDie {
  id: number;
  solid: Solid;
  /** Faces it may finish lying on; defaults to the solid's rest faces. */
  accept?: readonly number[];
}

export interface FixedDie {
  id: number;
  solid: Solid;
  pose: Pose;
}

/** The six local face normals of a cube. */
export const CUBE_NORMALS = [
  new THREE.Vector3(1, 0, 0), new THREE.Vector3(-1, 0, 0),
  new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, -1, 0),
  new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, -1),
];

/** The cube normal pointing most nearly up for a body orientation. */
export function upNormal(q: THREE.Quaternion): { index: number; dot: number } {
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(q.clone().invert());
  let index = 0;
  let dot = -Infinity;
  CUBE_NORMALS.forEach((n, i) => {
    const d = n.dot(up);
    if (d > dot) { dot = d; index = i; }
  });
  return { index, dot };
}

const DOWN = new THREE.Vector3(0, -1, 0);
const UP = new THREE.Vector3(0, 1, 0);
const tq = (b: CANNON.Body) => new THREE.Quaternion(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w);
const tv = (b: CANNON.Body) => new THREE.Vector3(b.position.x, b.position.y, b.position.z);

export function shapeFor(s: Solid): CANNON.Shape {
  if (s.box) return new CANNON.Box(new CANNON.Vec3(s.box.x, s.box.y, s.box.z));
  return new CANNON.ConvexPolyhedron({
    vertices: s.vertices.map(v => new CANNON.Vec3(v.x, v.y, v.z)),
    faces: s.faces.map(f => [...f]),
  });
}

/** How a body is lying: which face is down, and whether that is a finished rest. */
export function restState(s: Solid, p: THREE.Vector3, q: THREE.Quaternion, accept: readonly number[] = s.rest) {
  const downLocal = DOWN.clone().applyQuaternion(q.clone().invert());
  const face = faceToward(s, downLocal);
  const flat = s.normals[face].dot(downLocal) > FLAT_COS;
  const onFloor = Math.abs(p.y - s.dists[face]) < FLOOR_TOL;
  const accepted = accept.includes(face);
  return { face, flat, onFloor, accepted, ok: flat && onFloor && accepted, downLocal };
}

/** The rotation that puts `face` exactly flat on the floor from orientation q (smallest turn). */
function flatten(s: Solid, face: number, q: THREE.Quaternion): THREE.Quaternion {
  const worldN = s.normals[face].clone().applyQuaternion(q);
  return new THREE.Quaternion().setFromUnitVectors(worldN, DOWN).multiply(q);
}

/** Horizontal half-extent of a posed solid, so it can be kept inside the tray. */
function footprint(s: Solid, q: THREE.Quaternion): { x: number; z: number } {
  let x = 0;
  let z = 0;
  for (const v of s.vertices) {
    const w = v.clone().applyQuaternion(q);
    x = Math.max(x, Math.abs(w.x));
    z = Math.max(z, Math.abs(w.z));
  }
  return { x, z };
}

interface Live {
  id: number;
  solid: Solid;
  body: CANNON.Body;
  accept: readonly number[];
  nudges: number;
  ok: boolean;
  /** Kinematic hop in progress: frames still to play. */
  hop: { from: Pose; to: Pose; t: number } | null;
}

export function simulateThrow(
  bounds: TrayBounds,
  thrown: ThrownDie[],
  fixed: FixedDie[],
  opts: { fromTitle?: boolean } = {},
): ThrowRecording {
  const world = new CANNON.World({ gravity: new CANNON.Vec3(0, -38, 0) });
  world.allowSleep = true;
  const diceMat = new CANNON.Material('dice');
  const trayMat = new CANNON.Material('tray');
  world.addContactMaterial(new CANNON.ContactMaterial(diceMat, trayMat, { friction: 0.42, restitution: 0.24 }));
  world.addContactMaterial(new CANNON.ContactMaterial(diceMat, diceMat, { friction: 0.2, restitution: 0.25 }));

  const floor = new CANNON.Body({ mass: 0, material: trayMat, shape: new CANNON.Plane() });
  floor.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
  world.addBody(floor);
  const { hx, hz } = bounds;
  const wallH = 6; // invisible height: dice can never leave the tray
  const walls: [number, number, number, number][] = [
    [0, -hz - 0.5, hx + 1, 0.5], [0, hz + 0.5, hx + 1, 0.5],
    [-hx - 0.5, 0, 0.5, hz + 1], [hx + 0.5, 0, 0.5, hz + 1],
  ];
  for (const [x, z, sx, sz] of walls) {
    const b = new CANNON.Body({ mass: 0, material: trayMat, shape: new CANNON.Box(new CANNON.Vec3(sx, wallH, sz)) });
    b.position.set(x, wallH, z);
    world.addBody(b);
  }

  const statics: { body: CANNON.Body; solid: Solid }[] = [];
  for (const f of fixed) {
    const b = new CANNON.Body({ mass: 0, material: diceMat, shape: shapeFor(f.solid) });
    b.position.set(f.pose.p.x, f.pose.p.y, f.pose.p.z);
    b.quaternion.set(f.pose.q.x, f.pose.q.y, f.pose.q.z, f.pose.q.w);
    world.addBody(b);
    statics.push({ body: b, solid: f.solid });
  }

  const live: Live[] = [];
  const n = thrown.length;
  const rnd = (a: number, b: number) => a + Math.random() * (b - a);
  // Launch from the player's edge in a loose fan toward the far end, in rows
  // stacked upward when there are many, so no two dice start overlapping.
  const order = [...thrown].sort(() => Math.random() - 0.5);
  const cols = Math.min(n, 6);
  order.forEach((t, i) => {
    const b = new CANNON.Body({ mass: 1, material: diceMat, shape: shapeFor(t.solid) });
    b.sleepSpeedLimit = 0.14;
    b.sleepTimeLimit = 0.18;
    b.linearDamping = t.solid.damping.linear;
    b.angularDamping = t.solid.damping.angular;
    const row = Math.floor(i / cols);
    const col = i % cols;
    const inRow = Math.min(cols, n - row * cols);
    const spread = Math.min(hx - 1, 0.95 * inRow);
    const x = inRow === 1 ? rnd(-1, 1) : -spread + (2 * spread * col) / (inRow - 1) + rnd(-0.25, 0.25);
    if (opts.fromTitle) {
      b.position.set(rnd(-hx + 1, hx - 1), 3 + i * 1.3, rnd(-hz + 1, hz - 1));
      b.velocity.set(rnd(-4, 4), rnd(-2, 2), rnd(-4, 4));
    } else {
      b.position.set(x, rnd(2.2, 2.8) + row * 1.7, hz - 0.7 - row * 0.25);
      // Hard enough to clatter and reach the far half, soft enough that a
      // throw is over in a couple of seconds.
      b.velocity.set(rnd(-2, 2) - x * 0.15, rnd(2.5, 4.5), rnd(-12, -8));
    }
    b.quaternion.setFromEuler(rnd(0, 6.28), rnd(0, 6.28), rnd(0, 6.28));
    b.angularVelocity.set(rnd(-17, 17), rnd(-17, 17), rnd(-17, 17));
    world.addBody(b);
    live.push({ id: t.id, solid: t.solid, body: b, accept: t.accept ?? t.solid.rest, nudges: 0, ok: false, hop: null });
  });

  const impacts: Impact[] = [];
  let step = 0;
  const lastImpact = new Map<number, number>();
  for (const d of live) {
    d.body.addEventListener('collide', (e: { contact: CANNON.ContactEquation }) => {
      const speed = Math.abs(e.contact.getImpactVelocityAlongNormal());
      if (speed < 1.2) return;
      if (step - (lastImpact.get(d.id) ?? -99) < 4) return;
      lastImpact.set(d.id, step);
      impacts.push({ step, id: d.id, speed });
    });
  }

  const raw = new Map<number, number[]>();
  for (const d of live) raw.set(d.id, []);
  const record = () => {
    for (const d of live) {
      const b = d.body;
      raw.get(d.id)!.push(b.position.x, b.position.y, b.position.z, b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w);
    }
  };

  /** Other bodies' centres and radii, for free-spot searches and slide directions. */
  const others = (self: Live) => [
    ...live.filter(d => d !== self).map(d => ({ p: d.hop ? d.hop.to.p : tv(d.body), r: d.solid.radius })),
    ...statics.map(s => ({ p: tv(s.body), r: s.solid.radius })),
  ];

  /** A spot on the floor where a die of radius r fits, as near `want` as possible. */
  const freeSpot = (self: Live, want: THREE.Vector3, ext: { x: number; z: number }): THREE.Vector3 => {
    const occ = others(self);
    const clampX = (x: number) => THREE.MathUtils.clamp(x, -hx + ext.x + 0.02, hx - ext.x - 0.02);
    const clampZ = (z: number) => THREE.MathUtils.clamp(z, -hz + ext.z + 0.02, hz - ext.z - 0.02);
    const r = Math.max(ext.x, ext.z);
    let best = new THREE.Vector3(clampX(want.x), 0, clampZ(want.z));
    let bestScore = -Infinity;
    for (let ring = 0; ring < 14; ring++) {
      for (let k = 0; k < Math.max(1, ring * 8); k++) {
        const a = (k / Math.max(1, ring * 8)) * Math.PI * 2;
        const c = new THREE.Vector3(clampX(want.x + Math.cos(a) * ring * 0.35), 0, clampZ(want.z + Math.sin(a) * ring * 0.35));
        let clear = Infinity;
        for (const o of occ) clear = Math.min(clear, Math.hypot(c.x - o.p.x, c.z - o.p.z) - o.r - r);
        if (clear > 0.02) return c;
        if (clear > bestScore) { bestScore = clear; best = c; }
      }
    }
    return best;
  };

  /** Hop a die kinematically onto an allowed face in a free spot. */
  const startHop = (d: Live) => {
    const b = d.body;
    const q = tq(b);
    const { downLocal } = restState(d.solid, tv(b), q, d.accept);
    const face = faceToward(d.solid, downLocal, d.accept);
    const toQ = flatten(d.solid, face, q);
    const spot = freeSpot(d, tv(b), footprint(d.solid, toQ));
    spot.y = d.solid.dists[face];
    world.removeBody(b);
    d.hop = { from: { p: tv(b), q }, to: { p: spot, q: toQ }, t: 0 };
  };

  const stepHop = (d: Live) => {
    const h = d.hop!;
    h.t++;
    const t = h.t / HOP_STEPS;
    const e = t * t * (3 - 2 * t);
    const p = h.from.p.clone().lerp(h.to.p, e);
    const horiz = Math.hypot(h.to.p.x - h.from.p.x, h.to.p.z - h.from.p.z);
    p.y += Math.sin(Math.PI * t) * Math.min(1.1, 0.5 + horiz * 0.45);
    const q = h.from.q.clone().slerp(h.to.q, e);
    const b = d.body;
    b.position.set(p.x, p.y, p.z);
    b.quaternion.set(q.x, q.y, q.z, q.w);
    if (h.t >= HOP_STEPS) {
      d.hop = null;
      b.velocity.setZero();
      b.angularVelocity.setZero();
      const st = restState(d.solid, p, q, d.accept);
      if (st.ok && isNarrowRestFace(d.solid, st.face)) {
        // Standing on a tall narrow end (LEGO 1): lock in place once hopped
        // onto its free spot so floor contacts or late bumps cannot topple it.
        b.type = CANNON.Body.STATIC;
        b.mass = 0;
        b.updateMassProperties();
        d.ok = true;
        world.addBody(b);
      } else {
        world.addBody(b);
        b.wakeUp();
      }
    }
  };

  /** A physical nudge toward a valid rest. */
  const nudge = (d: Live, st: ReturnType<typeof restState>) => {
    const b = d.body;
    const q = tq(b);
    d.nudges++;
    b.wakeUp();
    if (!st.onFloor || !st.flat) {
      // Leaning on, or sitting on, something: slide away from the nearest neighbour.
      const p = tv(b);
      let away = new THREE.Vector3(-p.x, 0, -p.z);
      let nearest = Infinity;
      for (const o of others(d)) {
        const dist = Math.hypot(p.x - o.p.x, p.z - o.p.z);
        if (dist < nearest) { nearest = dist; away = new THREE.Vector3(p.x - o.p.x, 0, p.z - o.p.z); }
      }
      if (away.lengthSq() < 1e-4) away.set(rnd(-1, 1), 0, rnd(-1, 1));
      away.normalize().multiplyScalar(2.6);
      b.velocity.set(away.x, 3.2, away.z);
      b.angularVelocity.set(rnd(-3, 3), rnd(-3, 3), rnd(-3, 3));
      return;
    }
    // Lying flat on the wrong face: tip it over toward the nearest allowed one.
    const target = faceToward(d.solid, st.downLocal, d.accept);
    const nW = d.solid.normals[target].clone().applyQuaternion(q);
    const angle = Math.acos(THREE.MathUtils.clamp(nW.dot(DOWN), -1, 1));
    let axis = new THREE.Vector3().crossVectors(nW, DOWN);
    if (axis.lengthSq() < 1e-6) axis = new THREE.Vector3(1, 0, 0).applyQuaternion(q).setY(0);
    if (axis.lengthSq() < 1e-6) axis.set(0, 0, 1);
    axis.normalize();
    // Temporarily lift the late-throw brake so the tip-over can complete cleanly.
    b.linearDamping = d.solid.damping.linear;
    b.angularDamping = d.solid.damping.angular;
    if (d.solid.key === 'lego') {
      // Calibrated roll impulse: clears the 0.32 corner diagonal cleanly onto ±y or ±z,
      // paired with the overdamped righting torque so it lands squarely without overshoot.
      b.velocity.set(rnd(-0.15, 0.15), 3.9 + angle * 0.25, rnd(-0.15, 0.15));
      b.angularVelocity.set(axis.x * angle * 3.2, axis.y * angle * 3.2, axis.z * angle * 3.2);
      return;
    }
    b.velocity.set(rnd(-0.4, 0.4), 2.4 + angle * 1.4, rnd(-0.4, 0.4));
    b.angularVelocity.set(axis.x * angle * 5, axis.y * angle * 5, axis.z * angle * 5);
  };

  /** After this, anything still rolling is braked so it stops on its own. */
  const NUDGE_UNTIL = Math.round(SIM_HZ * 1.1);
  const BRAKE_AT = Math.round(SIM_HZ * 0.9);
  for (; step < MAX_STEPS; step++) {
    if (step >= 12) {
      // Gentle physical righting torque for restricted-face bricks (LEGO) so
      // they roll naturally onto their target face during the flight and bounce
      // instead of landing wrong and hopping afterward.
      for (const d of live) {
        if (d.ok || d.hop || d.solid.key !== 'lego' || d.accept.length >= d.solid.faces.length) continue;
        const b = d.body;
        const q = tq(b);
        const downLocal = DOWN.clone().applyQuaternion(q.clone().invert());
        const target = faceToward(d.solid, downLocal, d.accept);
        const nW = d.solid.normals[target].clone().applyQuaternion(q);
        const dot = THREE.MathUtils.clamp(nW.dot(DOWN), -1, 1);
        const narrow = isNarrowRestFace(d.solid, target);
        const angle = Math.acos(dot);
        if (narrow) {
          // Standing on the tall narrow end (1): steer cleanly while airborne;
          // if near vertical on the floor, strongly damp tilt so it catches cleanly
          // without rocking; if it fell flat on its side, brake it quickly for a clean hop.
          const uprightCatch = b.position.y >= 0.60 && angle < 0.42;
          if (b.position.y <= 0.78 && !uprightCatch) {
            if (step >= 40) {
              b.linearDamping = Math.max(b.linearDamping, 0.55);
              b.angularDamping = Math.max(b.angularDamping, 0.72);
            }
            continue;
          }
          if (uprightCatch) {
            b.velocity.x *= 0.92;
            b.velocity.z *= 0.92;
            b.angularVelocity.x *= 0.86;
            b.angularVelocity.z *= 0.86;
          }
          if (dot > 0.9995) continue;
          const axis = new THREE.Vector3().crossVectors(nW, DOWN);
          const sinA = axis.length();
          if (sinA < 1e-4) continue;
          axis.divideScalar(sinA);
          const gain = uprightCatch ? 26.0 : 14.0;
          const damp = uprightCatch ? 5.2 : 3.6;
          const cap = uprightCatch ? 26.0 : 16.0;
          const wAxis = b.angularVelocity.x * axis.x + b.angularVelocity.y * axis.y + b.angularVelocity.z * axis.z;
          const mag = Math.min(cap, angle * gain) - wAxis * damp;
          b.torque.x += axis.x * mag;
          b.torque.y += axis.y * mag;
          b.torque.z += axis.z * mag;
          continue;
        }
        // Stable faces (2 on ±z, 3/4 on ±y): overdamped roll torque so the brick
        // settles smoothly onto its face without tipping past the narrower ±y edge.
        if (dot > 0.999) continue;
        const axis = new THREE.Vector3().crossVectors(nW, DOWN);
        const sinA = axis.length();
        if (sinA < 1e-4) continue;
        axis.divideScalar(sinA);
        const tallerBase = d.solid.dists[target] > 0.22; // ±y (val 3/4) is narrower than ±z (val 2)
        const inCone = angle < 0.65;
        const moving = b.position.y > d.solid.dists[target] + 0.04 || b.velocity.length() > 0.55 || b.angularVelocity.length() > 0.75;
        if (!inCone && !moving) continue;
        const gain = tallerBase ? (inCone ? 8.2 : 9.6) : 5.4;
        const damp = tallerBase ? 1.55 : 1.0;
        const cap = tallerBase ? 11.5 : 7.0;
        const wAxis = b.angularVelocity.x * axis.x + b.angularVelocity.y * axis.y + b.angularVelocity.z * axis.z;
        const mag = Math.min(cap, angle * gain) - wAxis * damp;
        b.torque.x += axis.x * mag;
        b.torque.y += axis.y * mag;
        b.torque.z += axis.z * mag;
      }
    }
    if (step >= BRAKE_AT) {
      // Ramp the brake in over half a second: round dice (d12, d50) would
      // otherwise roll around the tray until the cap and then be hopped.
      const k = Math.min(1, (step - BRAKE_AT) / (SIM_HZ * 0.4));
      for (const d of live) {
        if (d.ok || d.hop) continue;
        d.body.linearDamping = Math.max(d.body.linearDamping, 0.25 + 0.5 * k);
        d.body.angularDamping = Math.max(d.body.angularDamping, 0.4 + 0.55 * k);
      }
    }
    world.step(DT);
    for (const d of live) if (d.hop) stepHop(d);
    record();
    if (step < 30) continue;
    let settled = true;
    for (const d of live) {
      if (d.hop) { settled = false; continue; }
      const b = d.body;
      const still = b.sleepState === CANNON.Body.SLEEPING
        || (b.velocity.length() < REST_SPEED && b.angularVelocity.length() < REST_SPIN);
      if (!still) { d.ok = false; settled = false; continue; }
      if (d.ok) continue;
      const st = restState(d.solid, tv(b), tq(b), d.accept);
      if (st.ok) {
        d.ok = true;
        if (isNarrowRestFace(d.solid, st.face)) {
          b.velocity.setZero();
          b.angularVelocity.setZero();
          b.type = CANNON.Body.STATIC;
          b.mass = 0;
          b.updateMassProperties();
        }
        continue;
      }
      settled = false;
      // A nudge is a relaunch (about a second more); late in the throw, or when
      // a brick must stand on its tall narrow end, a smooth hop is kinder than a
      // doomed tip-over attempt.
      const target = faceToward(d.solid, st.downLocal, d.accept);
      const doomedTip = st.flat && st.onFloor && !st.accepted && isNarrowRestFace(d.solid, target);
      if (!doomedTip && d.nudges < MAX_NUDGES && step < NUDGE_UNTIL) nudge(d, st);
      else startHop(d);
    }
    if (settled) break;
  }

  // Debug aid (tests set it): say why a die is still not resting at the cap.
  const dbg = (globalThis as { __SIM_DEBUG?: (info: object) => void }).__SIM_DEBUG;
  if (dbg && step >= MAX_STEPS) {
    for (const d of live) {
      const st = restState(d.solid, tv(d.body), tq(d.body), d.accept);
      if (!st.ok || d.hop) dbg({ key: d.solid.key, speed: d.body.velocity.length(), spin: d.body.angularVelocity.length(), flat: st.flat, onFloor: st.onFloor, accepted: st.accepted, y: d.body.position.y, dist: d.solid.dists[st.face], hop: !!d.hop, nudges: d.nudges });
    }
  }

  // Out of time: anything still not resting properly is hopped into place now,
  // with no physics (the rest of the table has stopped).
  const late = live.filter(d => d.hop || !restState(d.solid, tv(d.body), tq(d.body), d.accept).ok);
  if (late.length) {
    for (const d of late) if (!d.hop) startHop(d);
    for (let i = 0; i < HOP_STEPS; i++) {
      for (const d of late) if (d.hop) stepHop(d);
      record();
    }
  }

  // Ease every die onto an exactly flat face, on the floor, inside the tray.
  for (const d of live) {
    const b = d.body;
    const q = tq(b);
    const st = restState(d.solid, tv(b), q, d.accept);
    const target = flatten(d.solid, st.face, q);
    const ext = footprint(d.solid, target);
    const start = tv(b);
    const end = new THREE.Vector3(
      THREE.MathUtils.clamp(start.x, -hx + ext.x, hx - ext.x),
      d.solid.dists[st.face],
      THREE.MathUtils.clamp(start.z, -hz + ext.z, hz - ext.z),
    );
    const arr = raw.get(d.id)!;
    for (let i = 1; i <= SETTLE_STEPS; i++) {
      const t = i / SETTLE_STEPS;
      const e = t * t * (3 - 2 * t);
      const p = start.clone().lerp(end, e);
      const qq = q.clone().slerp(target, e);
      arr.push(p.x, p.y, p.z, qq.x, qq.y, qq.z, qq.w);
    }
  }

  const steps = raw.size ? raw.values().next().value!.length / 7 : 0;
  const frames = new Map<number, Float32Array>();
  for (const [id, arr] of raw) frames.set(id, new Float32Array(arr));
  return { steps, frames, impacts };
}

/** Read a die's pose from a recording at a fractional step. */
export function samplePose(rec: ThrowRecording, id: number, t: number, out: Pose): boolean {
  const f = rec.frames.get(id);
  if (!f) return false;
  const s = Math.min(rec.steps - 1, Math.max(0, t));
  const i0 = Math.floor(s);
  const i1 = Math.min(rec.steps - 1, i0 + 1);
  const k = s - i0;
  const a = i0 * 7;
  const b = i1 * 7;
  out.p.set(f[a] + (f[b] - f[a]) * k, f[a + 1] + (f[b + 1] - f[a + 1]) * k, f[a + 2] + (f[b + 2] - f[a + 2]) * k);
  const qa = new THREE.Quaternion(f[a + 3], f[a + 4], f[a + 5], f[a + 6]);
  const qb = new THREE.Quaternion(f[b + 3], f[b + 4], f[b + 5], f[b + 6]);
  out.q.copy(qa.slerp(qb, k));
  return true;
}

/** The pose that sets a solid down on its first rest face, yawed by `yaw`. */
export function restingPose(s: Solid, x: number, z: number, yaw = 0): Pose {
  const face = faceToward(s, DOWN, s.rest);
  const q = new THREE.Quaternion().setFromAxisAngle(UP, yaw).multiply(new THREE.Quaternion().setFromUnitVectors(s.normals[face], DOWN));
  return { p: new THREE.Vector3(x, s.dists[face], z), q };
}

/**
 * Check a table of resting dice: is each exactly flat, on the floor, inside
 * the tray, and how deep does any pair interpenetrate? For tests and the dev
 * gallery. Uses cannon's own narrowphase on a frozen copy of the table.
 */
export function restReport(bounds: TrayBounds, dice: { id: number; solid: Solid; pose: Pose }[]) {
  const world = new CANNON.World({ gravity: new CANNON.Vec3(0, 0, 0) });
  const bodies = new Map<CANNON.Body, number>();
  for (const d of dice) {
    const b = new CANNON.Body({ mass: 1, shape: shapeFor(d.solid) });
    b.position.set(d.pose.p.x, d.pose.p.y, d.pose.p.z);
    b.quaternion.set(d.pose.q.x, d.pose.q.y, d.pose.q.z, d.pose.q.w);
    world.addBody(b);
    bodies.set(b, d.id);
  }
  const saved = new Map([...bodies.keys()].map(b => [b, b.position.clone()]));
  world.step(1e-6);
  const overlap = new Map<number, number>();
  for (const c of world.contacts) {
    const pi = saved.get(c.bi)!;
    const pj = saved.get(c.bj)!;
    const ri = pi.vadd(c.ri);
    const rj = pj.vadd(c.rj);
    const depth = -rj.vsub(ri).dot(c.ni);
    for (const b of [c.bi, c.bj]) {
      const id = bodies.get(b)!;
      overlap.set(id, Math.max(overlap.get(id) ?? 0, depth));
    }
  }
  return dice.map(d => {
    const st = restState(d.solid, d.pose.p, d.pose.q, d.solid.normals.map((_, i) => i));
    const downLocal = st.downLocal;
    const tilt = THREE.MathUtils.radToDeg(Math.acos(THREE.MathUtils.clamp(d.solid.normals[st.face].dot(downLocal), -1, 1)));
    const ext = footprint(d.solid, d.pose.q);
    const inside = Math.abs(d.pose.p.x) <= bounds.hx - ext.x + 1e-3 && Math.abs(d.pose.p.z) <= bounds.hz - ext.z + 1e-3;
    return {
      id: d.id,
      tilt,
      floorGap: d.pose.p.y - d.solid.dists[st.face],
      inside,
      overlap: overlap.get(d.id) ?? 0,
    };
  });
}
