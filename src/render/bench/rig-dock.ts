/**
 * The rig dock: an expansion bus along the tray's far lip, where installed
 * cyberartifacts stand as physical objects, one per bay, in resolution order
 * (left to right, exactly like the engine's artifact list).
 *
 * The bays are the capacity: there are as many as the rig has artifact slots,
 * so an empty bay is a slot you can still fill. A bay a NEGATIVE artifact
 * brought with it is trimmed violet. Bays fill from the left; empties sit at
 * the right end.
 *
 * Motion is all here: an artifact drops into its bay when bought, sinks out
 * when sold, slides when the row is reordered, lifts under the cursor, follows
 * the pointer while dragged, and hops with its bay light flaring as it pays out.
 *
 * Footprint (world units, desk at y = -0.36, tray lips end at |x| = 7, z = -4):
 *   body   x in [-6.95, 6.95], z in [-5.25, -4.0], top at y = 0.74 (flush with the lip, 0.70)
 *   bays   centres spread over |x| <= 6.35, at most 2.6 apart
 *   items  up to ~1.3 tall above the top
 * The cables leave from ports on its back face (see ports).
 */
import * as THREE from 'three';
import { PAL } from '../palette';
import { glowOnly, lit, toon } from './materials';
import { Leds, box } from './props';
import { buildArtifact, type ArtifactModel } from './artifact-models';

export const DOCK = {
  z: -4.62,
  top: 0.74,
  front: -4.0,
  back: -5.25,
  halfW: 6.95,
  /** Bay centres stay within ±span. */
  span: 6.35,
  maxPitch: 2.6,
} as const;

/** Model units → world: an artifact model is ~0.58 wide and ~0.66 tall; a bay holds ~1.4. */
const MODEL_SCALE = 2.4;
const MODEL_FOOT = 0.58;
/** Hit/projection proxy per artifact at full scale (world units). */
export const ITEM_BOX = { halfW: 0.31 * MODEL_SCALE, height: 0.66 * MODEL_SCALE, halfD: 0.3 * MODEL_SCALE } as const;

/** Bay centre x for each of n bays, left to right. */
export function bayXs(n: number): number[] {
  if (n <= 0) return [];
  const pitch = n > 1 ? Math.min(DOCK.maxPitch, (DOCK.span * 2) / (n - 1)) : 0;
  const x0 = (-pitch * (n - 1)) / 2;
  return Array.from({ length: n }, (_, i) => x0 + i * pitch);
}

/** Artifact scale for a bay pitch: full until the bays get crowded. */
export function itemScale(n: number): number {
  const xs = bayXs(n);
  const pitch = xs.length > 1 ? xs[1] - xs[0] : DOCK.maxPitch;
  return Math.min(MODEL_SCALE, (pitch - 0.3) / MODEL_FOOT);
}

/** Order with one entry moved from → to (the drag preview and the drop agree). */
export function moved<T>(list: readonly T[], from: number, to: number): T[] {
  const out = [...list];
  const [x] = out.splice(from, 1);
  out.splice(Math.max(0, Math.min(out.length, to)), 0, x);
  return out;
}

interface Item {
  id: string;
  edition: string | null;
  holder: THREE.Group;
  model: ArtifactModel;
  /** 0 → 1 while dropping into its bay. */
  enter: number;
  /** 0 → 1 while leaving (sold); removed at 1. */
  leave: number;
  pulse: number;
  lift: number;
  x: number;
}

interface Bay {
  group: THREE.Group;
  x: number;
  frame: THREE.MeshBasicMaterial;
  led: THREE.MeshBasicMaterial;
  ring: THREE.Mesh;
  ringMat: THREE.MeshBasicMaterial;
  flash: number;
  borrowed: boolean;
  /** Corner brackets and where they sit when the bay is open. */
  corners: { mesh: THREE.Mesh; x: number; z: number }[];
  /** The latch that rises across the front of a filled bay while the rig is locked. */
  latch: THREE.Mesh;
}

export interface DockPort { p: THREE.Vector3; n: THREE.Vector3 }

export class RigDock {
  readonly group = new THREE.Group();
  /** Back-face ports the cables plug into (world space). */
  readonly ports: { lan: DockPort; console: DockPort; usb: DockPort };
  private readonly leds = new Leds();
  private accent = new THREE.Color(PAL.cyan);
  private accentMat: THREE.MeshBasicMaterial;
  private items = new Map<string, Item>();
  private leaving: Item[] = [];
  private order: string[] = [];
  private bays: Bay[] = [];
  private bayGeo = {
    // Just inside the corner brackets (0.81 x 0.56 out), so their edges never share a plane.
    plate: new THREE.BoxGeometry(1.6, 0.05, 1.1),
    corner: new THREE.BoxGeometry(0.3, 0.03, 0.06),
    cornerSide: new THREE.BoxGeometry(0.06, 0.03, 0.3),
    contact: new THREE.BoxGeometry(1.0, 0.03, 0.08),
    led: new THREE.BoxGeometry(0.24, 0.05, 0.07),
    ring: new THREE.TorusGeometry(0.72, 0.05, 4, 20),
    chevron: new THREE.BoxGeometry(0.2, 0.025, 0.05),
    latch: new THREE.BoxGeometry(1.0, 0.07, 0.08),
  };
  private latchMat = lit(PAL.amber);
  private locked = false;
  /** 0 open → 1 clamped. */
  private lockK = 0;
  private plateMat = toon({ color: PAL.gun1 });
  private contactMat = toon({ color: '#d9a74a' });
  private chevronMat = toon({ color: PAL.gun3 });
  private chevrons: THREE.Mesh[] = [];
  private drag: { from: number; x: number; to: number } | null = null;
  private hover: string | null = null;
  private scale = itemScale(5);
  private t = 0;

  constructor() {
    const g = this.group;
    const body = box(DOCK.halfW * 2, 0.62, DOCK.front - DOCK.back, PAL.gun2, [0, DOCK.top - 0.31, (DOCK.front + DOCK.back) / 2]);
    g.add(body);
    g.add(box(DOCK.halfW * 2 + 0.04, 0.05, 0.14, PAL.gun3, [0, DOCK.top - 0.01, DOCK.front - 0.06]));
    for (const s of [-1, 1]) {
      g.add(box(0.3, 0.68, DOCK.front - DOCK.back + 0.06, PAL.gun1, [s * (DOCK.halfW - 0.1), DOCK.top - 0.3, (DOCK.front + DOCK.back) / 2]));
      for (let i = 0; i < 3; i++) g.add(box(0.02, 0.06, 0.7, PAL.gun3, [s * (DOCK.halfW + 0.06), DOCK.top - 0.2 - i * 0.12, (DOCK.front + DOCK.back) / 2]));
    }
    // Accent light strip along the back edge: the corp's colour, like the switch.
    this.accentMat = lit(PAL.cyan);
    const strip = new THREE.Mesh(new THREE.BoxGeometry(DOCK.halfW * 2 - 0.5, 0.04, 0.05), this.accentMat);
    strip.position.set(0, DOCK.top + 0.005, DOCK.back + 0.06);
    g.add(strip);
    // Activity LEDs on the back face.
    for (let i = 0; i < 8; i++) this.leds.add(g, [2.4 + i * 0.28, DOCK.top - 0.2, DOCK.back - 0.01], i % 3 ? PAL.lime : PAL.amber, { size: [0.08, 0.06, 0.02] });
    const port = (x: number): DockPort => {
      g.add(box(0.18, 0.14, 0.03, PAL.void, [x, DOCK.top - 0.36, DOCK.back - 0.01]));
      return { p: new THREE.Vector3(x, DOCK.top - 0.36, DOCK.back - 0.03), n: new THREE.Vector3(0, 0, -1) };
    };
    this.ports = { lan: port(1.6), console: port(-1.4), usb: port(-2.8) };
    this.layoutBays(5, 0);
  }

  setAccent(color: string): void {
    this.accent.set(color);
    this.accentMat.color.set(color);
  }

  /** Install, remove or restamp artifacts to match the rig; `slots` bays in all. */
  sync(ids: readonly string[], editions: Readonly<Record<string, string>> = {}, slots = 5): void {
    const n = Math.max(slots, ids.length);
    const borrowed = ids.filter(id => editions[id] === 'negative').length;
    if (n !== this.bays.length || borrowed !== this.bays.filter(b => b.borrowed).length) this.layoutBays(n, borrowed);
    for (const [id, it] of this.items) {
      const ed = editions[id] ?? null;
      if (!ids.includes(id) || ed !== it.edition) {
        this.items.delete(id);
        it.leave = 0.0001;
        this.leaving.push(it);
      }
    }
    const xs = bayXs(n);
    ids.forEach((id, i) => {
      if (this.items.has(id)) return;
      const edition = editions[id] ?? null;
      const model = buildArtifact(id, edition);
      const holder = new THREE.Group();
      holder.add(model.group);
      holder.position.set(xs[i] ?? 0, DOCK.top, DOCK.z);
      holder.scale.setScalar(0.001);
      this.group.add(holder);
      this.items.set(id, { id, edition, holder, model, enter: 0, leave: 0, pulse: 0, lift: 0, x: xs[i] ?? 0 });
    });
    this.order = [...ids];
  }

  private layoutBays(n: number, borrowed: number): void {
    for (const b of this.bays) {
      this.group.remove(b.group);
      b.frame.dispose();
      b.led.dispose();
      b.ringMat.dispose();
    }
    for (const c of this.chevrons) this.group.remove(c);
    this.chevrons = [];
    const xs = bayXs(n);
    this.scale = itemScale(n);
    const s = this.scale / MODEL_SCALE;
    this.bays = xs.map((x, i) => {
      const group = new THREE.Group();
      group.position.set(x, DOCK.top, DOCK.z);
      group.scale.set(s, 1, 1);
      const plate = new THREE.Mesh(this.bayGeo.plate, this.plateMat);
      plate.position.y = 0.02;
      plate.receiveShadow = true;
      group.add(plate);
      const contact = new THREE.Mesh(this.bayGeo.contact, this.contactMat);
      contact.position.set(0, 0.05, -0.46);
      group.add(contact);
      const isBorrowed = i >= n - borrowed;
      const frame = lit(isBorrowed ? PAL.violet : PAL.gun3);
      const corners: Bay['corners'] = [];
      for (const cx of [-1, 1]) for (const cz of [-1, 1]) {
        const a = new THREE.Mesh(this.bayGeo.corner, frame);
        a.position.set(cx * 0.66, 0.055, cz * 0.53);
        const b = new THREE.Mesh(this.bayGeo.cornerSide, frame);
        b.position.set(cx * 0.78, 0.055, cz * 0.41);
        group.add(a, b);
        corners.push({ mesh: a, x: cx * 0.66, z: cz * 0.53 }, { mesh: b, x: cx * 0.78, z: cz * 0.41 });
      }
      const latch = new THREE.Mesh(this.bayGeo.latch, this.latchMat);
      latch.position.set(0, -0.06, 0.5);
      group.add(latch);
      const led = lit(PAL.gun3);
      const l = new THREE.Mesh(this.bayGeo.led, led);
      l.position.set(0, 0.04, 0.57);
      group.add(l);
      const ringMat = new THREE.MeshBasicMaterial({ color: PAL.cyan, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
      const ring = glowOnly(new THREE.Mesh(this.bayGeo.ring, ringMat));
      ring.rotation.x = Math.PI / 2;
      ring.position.y = 0.08;
      group.add(ring);
      this.group.add(group);
      return { group, x, frame, led, ring, ringMat, flash: 0, borrowed: isBorrowed, corners, latch };
    });
    // Engraved chevrons between bays: the row resolves left to right.
    for (let i = 0; i < xs.length - 1; i++) {
      const mx = (xs[i] + xs[i + 1]) / 2;
      for (const sz of [-1, 1]) {
        const c = new THREE.Mesh(this.bayGeo.chevron, this.chevronMat);
        c.position.set(mx, DOCK.top + 0.012, DOCK.z + 0.25 + sz * 0.06);
        c.rotation.y = sz * 0.6;
        this.group.add(c);
        this.chevrons.push(c);
      }
    }
  }

  /** Locked: the dice are out, so the artifacts clamp into their bays. */
  setLocked(locked: boolean): void { this.locked = locked; }

  /** The artifact under the cursor lifts a little. */
  setHover(id: string | null): void { this.hover = id; }

  /** A drag in progress: item `from` follows world x, the others make room at `to`. */
  setDrag(drag: { from: number; x: number; to: number } | null): void { this.drag = drag; }

  /** What is left of an artifact that runs out, 1 to 0: its object shows it. */
  setLife(id: string, left: number): void { this.items.get(id)?.model.setLife(left); }

  /** An artifact paid out: hop, flare its bay. */
  pulse(id: string): void {
    const it = this.items.get(id);
    if (!it) return;
    it.pulse = 1;
    const bay = this.bays[this.order.indexOf(id)];
    if (bay) bay.flash = 1;
  }

  get bayCount(): number { return this.bays.length; }

  /** World x of every bay centre. */
  bayCentres(): number[] { return this.bays.map(b => b.x); }

  /** Live anchor (base centre) and scale of each installed artifact, in rig order. */
  anchors(): { id: string; p: THREE.Vector3; scale: number }[] {
    return this.order.flatMap(id => {
      const it = this.items.get(id);
      return it ? [{ id, p: it.holder.position.clone(), scale: this.scale / MODEL_SCALE }] : [];
    });
  }

  update(dt: number): void {
    dt = Math.max(0, dt);
    this.t += dt;
    this.leds.update(this.t, dt);
    const k = 1 - Math.exp(-dt * 14);
    const xs = this.bays.map(b => b.x);
    const drag = this.drag && this.drag.from < this.order.length ? this.drag : null;
    const shown = drag ? moved(this.order, drag.from, drag.to) : this.order;
    const dragged = drag ? this.order[drag.from] : null;

    shown.forEach((id, i) => {
      const it = this.items.get(id);
      if (!it) return;
      const target = id === dragged ? Math.max(-DOCK.span, Math.min(DOCK.span, drag!.x)) : xs[i] ?? it.x;
      it.x += (target - it.x) * (id === dragged ? Math.min(1, k * 2) : k);
      const wantLift = id === dragged ? 0.55 : id === this.hover ? 0.14 : 0;
      it.lift += (wantLift - it.lift) * k;
      it.enter = Math.min(1, it.enter + dt * 2.6);
      it.pulse = Math.max(0, it.pulse - dt * 2.2);
      const e = it.enter;
      // Drop in from above with one bounce; a pulse is a short hop.
      const drop = e < 1 ? (1 - easeOutBounce(e)) * 1.6 : 0;
      const hop = Math.sin(Math.min(1, (1 - it.pulse) * 1.4) * Math.PI) * 0.4 * (it.pulse > 0 ? 1 : 0);
      it.holder.position.set(it.x, DOCK.top + 0.05 + drop + it.lift + hop, DOCK.z);
      it.holder.rotation.z = id === dragged ? (target - it.x) * -0.08 : 0;
      it.holder.scale.setScalar(this.scale * Math.min(1, 0.4 + e * 1.2) * (1 + (id === this.hover ? 0.05 : 0)));
      it.model.anim?.(this.t, dt, it.pulse);
    });

    for (let i = this.leaving.length - 1; i >= 0; i--) {
      const it = this.leaving[i];
      it.leave = Math.min(1, it.leave + dt * 3.5);
      it.holder.scale.setScalar(this.scale * (1 - it.leave));
      it.holder.position.y = DOCK.top + 0.05 - it.leave * 0.4;
      it.holder.rotation.y += dt * 6;
      if (it.leave >= 1) {
        this.group.remove(it.holder);
        it.model.dispose();
        this.leaving.splice(i, 1);
      }
    }

    const filled = this.order.length;
    const dim = new THREE.Color(PAL.gun3);
    this.lockK += ((this.locked ? 1 : 0) - this.lockK) * Math.min(1, dt * 10);
    const clamp = this.lockK;
    this.latchMat.color.set(PAL.amber).multiplyScalar(0.7 + 0.3 * clamp);
    this.bays.forEach((b, i) => {
      // Clamp: brackets pull in on a filled bay and a latch rises across its front.
      const held = i < filled ? clamp : 0;
      for (const c of b.corners) c.mesh.position.set(c.x * (1 - 0.12 * held), 0.055, c.z * (1 - 0.14 * held));
      b.latch.position.y = -0.06 + held * 0.13;
      b.latch.visible = held > 0.02;
      b.flash = Math.max(0, b.flash - dt * 2.5);
      const on = i < filled;
      const base = b.borrowed ? new THREE.Color(PAL.violet) : on ? this.accent : dim;
      b.led.color.copy(base).multiplyScalar(on ? 1 + b.flash * 0.8 : 0.55 + 0.15 * Math.sin(this.t * 2 + i));
      b.frame.color.copy(b.borrowed ? new THREE.Color(PAL.violet) : on ? this.accent : dim).multiplyScalar(on ? 0.85 : 0.7);
      if (on && !b.borrowed && held > 0) b.frame.color.lerp(new THREE.Color(PAL.amber), held * 0.75);
      b.ringMat.color.copy(b.borrowed ? new THREE.Color(PAL.violet) : this.accent);
      b.ringMat.opacity = b.flash * 0.9;
      b.ring.scale.setScalar(1 + (1 - b.flash) * 0.5);
    });
  }

  dispose(): void {
    for (const it of [...this.items.values(), ...this.leaving]) it.model.dispose();
    this.items.clear();
    this.leaving = [];
    for (const b of this.bays) { b.frame.dispose(); b.led.dispose(); b.ringMat.dispose(); }
    for (const g of Object.values(this.bayGeo)) g.dispose();
    this.plateMat.dispose();
    this.contactMat.dispose();
    this.chevronMat.dispose();
    this.accentMat.dispose();
    this.latchMat.dispose();
  }
}

function easeOutBounce(x: number): number {
  const n = 7.5625;
  const d = 2.75;
  if (x < 1 / d) return n * x * x;
  if (x < 2 / d) return n * (x -= 1.5 / d) * x + 0.75;
  if (x < 2.5 / d) return n * (x -= 2.25 / d) * x + 0.9375;
  return n * (x -= 2.625 / d) * x + 0.984375;
}
