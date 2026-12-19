/**
 * One die on the table: its mesh, its painted atlas, and the bookkeeping that
 * makes the engine's value the one that shows.
 *
 * The group carries the physics pose (it follows the recording). The mesh sits
 * inside it and is only ever turned by a symmetry of the die's solid, so the
 * silhouette is always exactly the collider's. See die-models for which dice
 * turn and which repaint.
 */
import * as THREE from 'three';
import type { Die } from '../../engine/types';
import { DICE } from '../../engine/dice';
import { BATTERY, LEGO, LEGO_HALF } from '../../physics/solids';
import { restState } from '../../physics/dice-sim';
import { PAL, mix } from '../palette';
import { canvasTexture, paintFace } from '../painters';
import { glowOnly, toon } from '../bench/materials';
import { modelFor, type DieModel } from './die-models';
import {
  blitRotated, paintBatteryWrapper, paintBrickFace, paintCellPips, paintFill, paintPolyBody, paintPolyNumeral, paintReeding,
} from './face-painters';

const UP = new THREE.Vector3(0, 1, 0);

/** Why a die will not score, as the scene shows it. */
export type RefusedReason = 'quarantined' | 'absorbed' | 'rate-limited';

export interface MarkerTextures { lock: THREE.Texture; hover: THREE.Texture; refused: THREE.Texture; limited: THREE.Texture }

/** An in-place value change: a hop with a flip, or a glitch-swap of the painted face. */
type ValueAnim =
  | { kind: 'hop'; t: number; baseY: number; toY: number; fromMesh: THREE.Quaternion; toMesh: THREE.Quaternion; fromBody: THREE.Quaternion; toBody: THREE.Quaternion }
  | { kind: 'glitch'; t: number; face: number; value: number; next: number };
const HOP_TIME = 0.34;
const GLITCH_TIME = 0.3;
/** Away from the camera, across the table: "up" for a numeral read from the player's seat. */
const AWAY = new THREE.Vector3(0, 0, -1);

export class DieView {
  readonly group = new THREE.Group();
  readonly mesh: THREE.Mesh;
  readonly model: DieModel;
  readonly mats: THREE.MeshToonMaterial[] = [];
  readonly marker: THREE.Mesh;
  /** Value currently painted on each readable face (model.faces order). */
  readonly values: number[];
  /** Quarter turns each face's numeral is painted at. */
  private rots: number[];
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private tex: THREE.CanvasTexture;
  private batteryFlip = false;
  /** MIRROR: what to show if nothing has been copied by the time it lands. */
  private settleValue: number | null = null;
  private ghost: THREE.LineSegments | null = null;
  private t = Math.random() * 10;
  private anim: ValueAnim | null = null;
  private refused: RefusedReason | null = null;
  private cage: THREE.LineSegments | null = null;
  private baseColors: THREE.Color[] = [];
  pop = 0;
  flash = 0;
  hover = false;
  locked = false;

  constructor(readonly die: Die, private markerTex: MarkerTextures) {
    this.model = modelFor(die.type);
    const m = this.model;
    this.values = m.faces.map(f => f.value);
    if (DICE[die.type]?.mirrors) this.values.fill(0);
    this.rots = m.faces.map(() => 0);
    this.canvas = document.createElement('canvas');
    this.canvas.width = m.atlasW;
    this.canvas.height = m.atlasH;
    this.ctx = this.canvas.getContext('2d')!;
    this.ctx.imageSmoothingEnabled = false;
    m.cells.forEach((_, i) => this.paintCell(i));
    this.tex = canvasTexture(this.canvas);
    const mat = toon({ map: this.tex, emissive: new THREE.Color(0x000000) });
    this.mats.push(mat);
    this.mesh = new THREE.Mesh(m.geometry, mat);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.userData.dieId = die.id;
    this.group.add(this.mesh);
    this.addExtras();
    this.marker = new THREE.Mesh(
      new THREE.PlaneGeometry(1.5, 1.5),
      new THREE.MeshBasicMaterial({ map: markerTex.lock, transparent: true, depthWrite: false }),
    );
    this.marker.rotation.x = -Math.PI / 2;
    this.marker.visible = false;
    this.baseColors = this.mats.map(m => m.color.clone());
  }

  /** Parts that are not the atlas-painted body: studs, the + terminal, the qubit's ghost. */
  private addExtras(): void {
    const s = this.model.style;
    if (this.die.type === 'lego') {
      const mat = toon({ color: s.body, emissive: new THREE.Color(0) });
      this.mats.push(mat);
      const geo = new THREE.CylinderGeometry(LEGO.studR, LEGO.studR, LEGO.stud, 8);
      const y = -LEGO_HALF.y + LEGO.body + LEGO.stud / 2;
      for (const x of [-1.5, -0.5, 0.5, 1.5]) {
        const stud = new THREE.Mesh(geo, mat);
        stud.position.set(x * LEGO.pitch, y, 0);
        stud.castShadow = true;
        stud.userData.dieId = this.die.id;
        this.mesh.add(stud);
      }
    } else if (this.die.type === 'battery') {
      const mat = toon({ color: '#cfd6ea', emissive: new THREE.Color(0) });
      this.mats.push(mat);
      const nub = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 0.08, 10), mat);
      nub.rotation.z = -Math.PI / 2;
      nub.position.x = BATTERY.half - 0.04;
      nub.userData.dieId = this.die.id;
      this.mesh.add(nub);
    } else if (this.die.type === 'qubit') {
      // Superposition: a second, faint state of the die that never quite agrees with the first.
      const g = new THREE.LineSegments(
        new THREE.EdgesGeometry(new THREE.BoxGeometry(0.96, 0.96, 0.96)),
        new THREE.LineBasicMaterial({ color: PAL.violet, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false }),
      );
      this.ghost = glowOnly(g);
      this.mesh.add(g);
    }
  }

  // ---- Painting ---------------------------------------------------------------

  private paintCell(ci: number): void {
    const c = this.model.cells[ci];
    const s = this.model.style;
    const ctx = this.ctx;
    const seed = this.die.id * 7 + ci;
    const role = c.role;
    switch (role.kind) {
      case 'cube': {
        const v = this.values[role.face];
        const face = paintFace(s, v, seed, !s.pips || v > 6);
        blitRotated(ctx, face, c.x + c.w / 2, c.y + c.h / 2, this.rots[role.face]);
        break;
      }
      case 'poly':
        paintPolyBody(ctx, c, s, seed);
        paintPolyNumeral(ctx, c, s, this.values[role.face], this.rots[role.face]);
        break;
      case 'pips':
        paintPolyBody(ctx, c, s, seed);
        paintCellPips(ctx, c, s, this.values[role.face]);
        break;
      case 'battery':
        paintBatteryWrapper(ctx, c, s, this.model.band!, BATTERY.n / 2, this.values[this.model.window!], this.batteryFlip);
        break;
      case 'fill':
        switch (role.paint) {
          case 'bevel': paintFill(ctx, c, mix(s.body, s.edge, 0.35), s.edge, 0.3, seed); break;
          case 'rim': paintReeding(ctx, c, s); break;
          case 'gum': paintFill(ctx, c, s.body, mix(s.body, s.edge, 0.5), 0.22, seed); break;
          case 'cap+': paintPolyBody(ctx, c, { ...s, body: '#cfd6ea', edge: '#7c86a3', marking: 'none' }, seed); break;
          case 'cap-': paintPolyBody(ctx, c, { ...s, body: '#55516a', edge: '#24222f', marking: 'none' }, seed); break;
          case 'brick-top': paintBrickFace(ctx, c, s, 'top', seed); break;
          case 'brick-bottom': paintBrickFace(ctx, c, s, 'bottom', seed); break;
          case 'brick-side': paintBrickFace(ctx, c, s, 'side', seed); break;
          case 'brick-end': paintBrickFace(ctx, c, s, 'end', seed); break;
        }
        break;
    }
  }

  private setFace(face: number, value: number, rot: number): void {
    this.values[face] = value;
    this.rots[face] = rot;
    const cell = this.model.faces[face].cell;
    if (cell >= 0) this.paintCell(cell);
    this.tex.needsUpdate = true;
  }

  // ---- Faces ------------------------------------------------------------------

  /** Readable face whose normal (mesh space) is nearest `dir`. */
  private faceToward(dir: THREE.Vector3): number {
    let best = 0;
    let bestDot = -Infinity;
    this.model.faces.forEach((f, i) => {
      const d = f.normal.dot(dir);
      if (d > bestDot) { bestDot = d; best = i; }
    });
    return best;
  }

  /** The quarter turn that makes a face's numeral read upright from the player's seat. */
  private bestRot(face: number, bodyQ: THREE.Quaternion, meshQ: THREE.Quaternion): number {
    const { u, v } = this.model.faces[face];
    let best = 0;
    let bestDot = -Infinity;
    for (let k = 0; k < 4; k++) {
      const c = Math.round(Math.cos((k * Math.PI) / 2));
      const s = Math.round(Math.sin((k * Math.PI) / 2));
      const up = v.clone().multiplyScalar(c).sub(u.clone().multiplyScalar(s)).applyQuaternion(meshQ).applyQuaternion(bodyQ);
      const d = up.dot(AWAY);
      if (d > bestDot) { bestDot = d; best = k; }
    }
    return best;
  }

  /**
   * Make the decided value the face that lands up. `finalQ` is the body's
   * resting orientation from the recording.
   */
  showResult(finalQ: THREE.Quaternion, value: number): void {
    const m = this.model;
    this.anim = null;
    const upB = UP.clone().applyQuaternion(finalQ.clone().invert());
    const landed = this.faceToward(upB);
    this.settleValue = null;
    if (m.landing === 'repaint') {
      this.mesh.quaternion.identity();
      if (DICE[this.die.type]?.mirrors) {
        // Blank and chrome in the air; the copy is painted on once it lands.
        this.values.forEach((v, i) => { if (v) this.setFace(i, 0, 0); });
        this.settleValue = value;
        return;
      }
      this.setFace(landed, value, this.bestRot(landed, finalQ, this.mesh.quaternion));
      return;
    }
    if (m.window !== undefined) this.values[m.window] = value;
    const targets = m.window !== undefined ? [m.window] : this.values.map((v, i) => (v === value ? i : -1)).filter(i => i >= 0);
    let best: { q: THREE.Quaternion; score: number } | null = null;
    const nL = m.faces[landed].normal;
    for (const t of targets) {
      for (const R of m.group) {
        if (m.faces[t].normal.clone().applyQuaternion(R).dot(nL) < 0.999) continue;
        const score = m.faces[t].v.clone().applyQuaternion(R).applyQuaternion(finalQ).dot(AWAY);
        if (!best || score > best.score) best = { q: R, score };
      }
    }
    if (!best) {
      // No symmetry reaches (a value this body cannot show): paint it on rather than lie.
      this.mesh.quaternion.identity();
      this.setFace(landed, value, this.bestRot(landed, finalQ, this.mesh.quaternion));
      return;
    }
    this.mesh.quaternion.copy(best.q);
    if (m.window !== undefined) {
      this.batteryFlip = best.score < 0;
      this.setFace(m.window, value, 0);
    }
  }

  /** Called when its throw has finished playing. */
  settle(): void {
    if (this.settleValue === null) return;
    const v = this.settleValue;
    this.settleValue = null;
    const up = this.upFace();
    if (this.values[up] === 0) this.repaintUp(v);
  }

  private upFace(): number {
    const q = this.group.quaternion.clone().multiply(this.mesh.quaternion);
    return this.faceToward(UP.clone().applyQuaternion(q.invert()));
  }

  /** Repaint whichever face is up (a MIRROR changes as the board changes). Others go blank. */
  repaintUp(value: number): void {
    const up = this.upFace();
    if (DICE[this.die.type]?.mirrors) this.values.forEach((v, i) => { if (v && i !== up) this.setFace(i, 0, 0); });
    this.setFace(up, value, this.bestRot(up, this.group.quaternion, this.mesh.quaternion));
  }

  /** The value on the face that is up right now. */
  shownValue(): number {
    return this.values[this.upFace()];
  }

  /**
   * Show a new value without a throw (abilities, boss rules). Symmetric dice
   * hop and flip in place, turning the mesh by a symmetry so they come down
   * exactly where they were; a brick whose new value needs a different way of
   * lying is turned bodily. Painted faces (d50, gum, battery, mirror) glitch
   * through a few values and settle on the new one. x and z never change.
   */
  changeValue(value: number, animate = true): void {
    const m = this.model;
    this.finishAnim();
    const up = this.upFace();
    if (DICE[this.die.type]?.mirrors) { this.repaintUp(value); this.flash = 0.6; return; }
    if (m.landing === 'repaint' || m.window !== undefined) {
      const face = m.window ?? up;
      if (m.window !== undefined) this.values[m.window] = value;
      if (!animate) { this.paintValue(face, value); return; }
      this.anim = { kind: 'glitch', t: 0, face, value, next: 0 };
      return;
    }
    const bodyQ = this.group.quaternion.clone();
    const upB = UP.clone().applyQuaternion(bodyQ.clone().invert());
    const landed = this.faceToward(upB);
    let best: { q: THREE.Quaternion; score: number } | null = null;
    const nL = m.faces[landed].normal;
    this.values.forEach((v, t) => {
      if (v !== value) return;
      for (const R of m.group) {
        if (m.faces[t].normal.clone().applyQuaternion(R).dot(nL) < 0.999) continue;
        const score = m.faces[t].v.clone().applyQuaternion(R).applyQuaternion(bodyQ).dot(AWAY);
        if (!best || score > best.score) best = { q: R, score };
      }
    });
    let toMesh = this.mesh.quaternion.clone();
    let toBody = bodyQ.clone();
    let toY = this.group.position.y;
    const found = best as { q: THREE.Quaternion; score: number } | null;
    if (found) {
      toMesh = found.q.clone();
    } else {
      // No symmetry gets there (a brick changing how it lies): turn the body so
      // a face with the value points straight up, and set it down on the new face.
      const t = this.values.findIndex(v => v === value);
      if (t < 0) return;
      const worldN = m.faces[t].normal.clone().applyQuaternion(this.mesh.quaternion).applyQuaternion(bodyQ);
      toBody = new THREE.Quaternion().setFromUnitVectors(worldN, UP).multiply(bodyQ);
      const st = restState(m.solid, this.group.position, toBody);
      toY = m.solid.dists[st.face];
    }
    if (!animate) {
      this.mesh.quaternion.copy(toMesh);
      this.group.quaternion.copy(toBody);
      this.group.position.y = toY;
      return;
    }
    this.anim = { kind: 'hop', t: 0, baseY: this.group.position.y, toY, fromMesh: this.mesh.quaternion.clone(), toMesh, fromBody: bodyQ, toBody };
  }

  private paintValue(face: number, value: number): void {
    const q = this.group.quaternion;
    this.setFace(face, value, this.model.window !== undefined ? 0 : this.bestRot(face, q, this.mesh.quaternion));
    if (this.model.window !== undefined) {
      const v = this.model.faces[face].v.clone().applyQuaternion(this.mesh.quaternion).applyQuaternion(q);
      this.batteryFlip = v.dot(AWAY) < 0;
      this.setFace(face, value, 0);
    }
  }

  /** True while an in-place value change is still animating. */
  get animating(): boolean {
    return this.anim !== null;
  }

  /** Jump any running value change to its end state (a new change, or a throw, interrupts it). */
  finishAnim(): void {
    const a = this.anim;
    if (!a) return;
    this.anim = null;
    if (a.kind === 'hop') {
      this.mesh.quaternion.copy(a.toMesh);
      this.group.quaternion.copy(a.toBody);
      this.group.position.y = a.toY;
    } else {
      this.paintValue(a.face, a.value);
    }
  }

  private stepAnim(dt: number): void {
    const a = this.anim;
    if (!a) return;
    if (a.kind === 'hop') {
      a.t = Math.min(1, a.t + dt / HOP_TIME);
      const e = a.t * a.t * (3 - 2 * a.t);
      this.group.position.y = a.baseY + (a.toY - a.baseY) * e + Math.sin(Math.PI * a.t) * 0.7;
      this.group.quaternion.copy(a.fromBody).slerp(a.toBody, e);
      this.mesh.quaternion.copy(a.fromMesh).slerp(a.toMesh, e);
      if (a.t >= 1) { this.finishAnim(); this.pop = 0.5; }
    } else {
      a.t += dt / GLITCH_TIME;
      a.next -= dt;
      if (a.t >= 1) { this.finishAnim(); this.flash = 0.8; return; }
      if (a.next <= 0) {
        // Scramble through values, as if the die is being rewritten.
        a.next = 0.05;
        const cap = Math.max(2, DICE[this.die.type]?.faces ?? 6);
        this.paintValue(a.face, 1 + Math.floor(Math.random() * cap));
        this.flash = 0.5;
      }
    }
  }

  /** Mark the die as not scoring this execute, and why. null clears it. */
  setRefused(reason: RefusedReason | null): void {
    this.refused = reason;
    if (reason === 'quarantined' && !this.cage) {
      // A caution-taped cage: dashed amber edges just outside the body.
      const box = new THREE.Box3().setFromPoints(this.model.solid.vertices);
      const size = box.getSize(new THREE.Vector3()).multiplyScalar(1.14);
      const geo = new THREE.EdgesGeometry(new THREE.BoxGeometry(size.x, size.y, size.z));
      const cage = new THREE.LineSegments(geo, new THREE.LineDashedMaterial({ color: PAL.amber, dashSize: 0.12, gapSize: 0.08 }));
      cage.computeLineDistances();
      this.cage = glowOnly(cage);
      this.group.add(cage);
    }
    if (this.cage) this.cage.visible = reason === 'quarantined';
    this.mats.forEach((m, i) => {
      m.color.copy(this.baseColors[i]);
      if (reason) m.color.multiplyScalar(0.42).lerp(new THREE.Color('#5a5670'), 0.35);
    });
  }

  update(dt: number): void {
    this.t += dt;
    this.stepAnim(dt);
    this.pop = Math.max(0, this.pop - dt * 4);
    this.flash = Math.max(0, this.flash - dt * 3);
    const s = 1 + Math.sin(this.pop * Math.PI) * 0.22;
    this.mesh.scale.setScalar(s);
    const glow = this.locked ? 0.07 : this.hover ? 0.06 : 0;
    const glowColor = this.locked ? PAL.lime : PAL.cyan;
    const self = this.model.style.glow ?? 0;
    const pulse = self * (0.65 + 0.35 * Math.sin(this.t * 3.1));
    for (const m of this.mats) {
      m.emissive.set(glowColor).multiplyScalar(glow);
      if (self) m.emissive.add(new THREE.Color(this.model.style.body).multiplyScalar(pulse));
      if (this.flash > 0) m.emissive.lerp(new THREE.Color('#ffffff'), this.flash * 0.6);
    }
    if (this.ghost) {
      // Snap between a few offsets: quantum jitter, not a wobble.
      const k = Math.floor(this.t * 7);
      const h = (n: number) => (Math.sin(k * 12.9898 + n * 78.233) * 43758.5453) % 1;
      this.ghost.position.set(h(1) * 0.08, h(2) * 0.08, h(3) * 0.08);
      (this.ghost.material as THREE.LineBasicMaterial).opacity = 0.45 + Math.abs(h(4)) * 0.5;
    }
    this.marker.visible = this.locked || this.hover || !!this.refused;
    const mt = this.markerTex;
    (this.marker.material as THREE.MeshBasicMaterial).map = this.refused ? (this.refused === 'rate-limited' ? mt.limited : mt.refused)
      : this.locked ? mt.lock : mt.hover;
    if (this.cage) this.cage.rotation.y = Math.sin(this.t * 2) * 0.02;
    this.marker.position.set(this.group.position.x, 0.03, this.group.position.z);
    this.marker.rotation.z = new THREE.Euler().setFromQuaternion(this.group.quaternion, 'YXZ').y;
  }

  dispose(): void {
    this.tex.dispose();
    for (const m of this.mats) m.dispose();
  }
}
