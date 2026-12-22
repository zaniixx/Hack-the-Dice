/**
 * The 27 cyberartifacts as physical desk objects, one per id, each one the
 * thing its name or ability says it is: PARITY CHECK is a balance scale,
 * TROJAN HORSE a wooden horse with a USB plug for a tail, KERNEL PANIC a red
 * button under a flip cover, ZERO DAY a desk calendar stuck on 0.
 *
 * Built from the same chunky cel-shaded boxes as the bench and the machines,
 * in model units: every object fits a ~0.56 x 0.56 footprint and stands at
 * most ~0.65 tall, front facing +z. The rig dock scales them up to its bays.
 *
 * Editions change how an object looks, never what it is:
 *   encrypted    cyan cast, a scan ring rising through it
 *   overclocked  amber cast, heat fins either side
 *   prismatic    violet cast, two rings cycling through the hues
 *   negative     a film negative: every colour inverted, a violet cage
 */
import * as THREE from 'three';
import { PAL, mix } from '../palette';
import { glowOnly, toon } from './materials';
import type { V3 } from './props';

/** t: seconds, dt: frame, pulse: 1 when the artifact just paid out, decaying to 0. */
export type ArtifactAnim = (t: number, dt: number, pulse: number) => void;

export interface ArtifactModel {
  group: THREE.Group;
  anim?: ArtifactAnim;
  /** How much is left of one that runs out, 1 to 0: the mug empties, the can is crushed. */
  setLife(left: number): void;
  dispose(): void;
}

interface Disposable { dispose(): void }

/** Every artifact id with a bespoke model (all of them; tests check the engine list against this). */
export const MODELLED_ARTIFACTS = [
  'overclock', 'sniffer', 'parity', 'brute', 'trojan', 'memleak', 'cache', 'hash',
  'miner', 'botnet', 'sequence', 'zeroday', 'recursive', 'ghost', 'blockchain',
  'quantum', 'kernel', 'singularity', 'moore',
  'paperclip', 'duck', 'stickynote', 'coffee', 'cables', 'keyboard', 'energydrink', 'floppy',
] as const;

const invert = (hex: string) => {
  const n = parseInt(hex.slice(1), 16) ^ 0xffffff;
  return '#' + n.toString(16).padStart(6, '0');
};

interface Tint { cast: string | null; amount: number; emissive: string; glow: number; negative: boolean }

const TINTS: Record<string, Tint> = {
  encrypted: { cast: PAL.cyan, amount: 0.14, emissive: PAL.cyan, glow: 0.16, negative: false },
  overclocked: { cast: PAL.amber, amount: 0.16, emissive: '#ff7a2e', glow: 0.2, negative: false },
  prismatic: { cast: PAL.violet, amount: 0.05, emissive: PAL.violet, glow: 0.08, negative: false },
  negative: { cast: null, amount: 0, emissive: '#7b4dff', glow: 0.22, negative: true },
};

/**
 * Builder: boxes, cylinders, LEDs and glows, with every geometry and material
 * tracked for disposal and every colour passed through the edition's tint.
 */
class Kit {
  readonly group = new THREE.Group();
  readonly owned: Disposable[] = [];
  /** What is left of an artifact that runs out, 1 to 0 (its animation reads it). */
  life = 1;
  private mats = new Map<string, THREE.MeshToonMaterial>();
  private tint: Tint | null;

  constructor(edition: string | null) {
    this.tint = edition ? TINTS[edition] ?? null : null;
  }

  /** A colour as this edition shows it. */
  c(color: string): string {
    const t = this.tint;
    if (!t) return color;
    if (t.negative) return mix(invert(color), PAL.violet, 0.12);
    return t.cast ? mix(color, t.cast, t.amount) : color;
  }

  own<T extends Disposable>(d: T): T { this.owned.push(d); return d; }

  mat(color: string, extra?: THREE.MeshToonMaterialParameters): THREE.MeshToonMaterial {
    const key = extra ? '' : color;
    const hit = key ? this.mats.get(key) : undefined;
    if (hit) return hit;
    const t = this.tint;
    const m = this.own(toon({
      color: this.c(color),
      emissive: new THREE.Color(t ? t.emissive : '#000000'),
      emissiveIntensity: t ? t.glow : 0,
      ...extra,
    }));
    if (key) this.mats.set(key, m);
    return m;
  }

  private put<T extends THREE.Object3D>(o: T, pos: V3, rot: V3 | undefined, parent: THREE.Object3D): T {
    o.position.set(...pos);
    if (rot) o.rotation.set(...rot);
    parent.add(o);
    return o;
  }

  node(pos: V3 = [0, 0, 0], rot?: V3, parent: THREE.Object3D = this.group): THREE.Group {
    return this.put(new THREE.Group(), pos, rot, parent);
  }

  geo(g: THREE.BufferGeometry, color: string | THREE.Material, pos: V3 = [0, 0, 0], rot?: V3, parent: THREE.Object3D = this.group): THREE.Mesh {
    const m = new THREE.Mesh(this.own(g), typeof color === 'string' ? this.mat(color) : color);
    m.castShadow = m.receiveShadow = true;
    return this.put(m, pos, rot, parent);
  }

  box(w: number, h: number, d: number, color: string, pos: V3 = [0, 0, 0], rot?: V3, parent: THREE.Object3D = this.group): THREE.Mesh {
    return this.geo(new THREE.BoxGeometry(w, h, d), color, pos, rot, parent);
  }

  cyl(r: number, h: number, color: string, pos: V3 = [0, 0, 0], rot?: V3, seg = 8, rTop = r, parent: THREE.Object3D = this.group): THREE.Mesh {
    return this.geo(new THREE.CylinderGeometry(rTop, r, h, seg), color, pos, rot, parent);
  }

  /** A self-lit block (LED, screen). Returns its material so it can blink. */
  led(w: number, h: number, d: number, color: string, pos: V3, rot?: V3, parent: THREE.Object3D = this.group): THREE.MeshBasicMaterial {
    const mat = this.own(new THREE.MeshBasicMaterial({ color: this.c(color) }));
    const m = this.put(new THREE.Mesh(this.own(new THREE.BoxGeometry(w, h, d)), mat), pos, rot, parent);
    m.castShadow = false;
    return mat;
  }

  /** An additive glow on the colour pass only (no outline). */
  glow(g: THREE.BufferGeometry, color: string, opacity: number, pos: V3 = [0, 0, 0], rot?: V3, parent: THREE.Object3D = this.group): { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial } {
    const mat = this.own(new THREE.MeshBasicMaterial({
      color: this.c(color), transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    const mesh = glowOnly(this.put(new THREE.Mesh(this.own(g), mat), pos, rot, parent));
    return { mesh, mat };
  }

  /** Set an LED/glow colour through the tint (for animated colours). */
  set(mat: THREE.MeshBasicMaterial, color: string, k = 1): void {
    mat.color.set(this.c(color)).multiplyScalar(k);
  }
}

/** Pips on the +z face of a die cube of size s centred at c (in parent's space). */
function pips(k: Kit, n: number, c: V3, s: number, ink: string, parent: THREE.Object3D = k.group): void {
  const o = s * 0.26;
  const layout: Record<number, [number, number][]> = {
    1: [[0, 0]], 2: [[-o, o], [o, -o]], 3: [[-o, o], [0, 0], [o, -o]],
    4: [[-o, o], [o, o], [-o, -o], [o, -o]], 5: [[-o, o], [o, o], [0, 0], [-o, -o], [o, -o]],
    6: [[-o, o], [o, o], [-o, 0], [o, 0], [-o, -o], [o, -o]],
  };
  for (const [x, y] of layout[n] ?? []) k.box(s * 0.2, s * 0.2, 0.01, ink, [c[0] + x, c[1] + y, c[2] + s / 2 + 0.004], undefined, parent);
}

function build(k: Kit, id: string): ArtifactAnim | undefined {
  switch (id) {
    // ---- Tier 1 ---------------------------------------------------------------
    case 'overclock': {
      // A tower cooler on a socketed board: hot anodised fins, a fan on the front.
      k.box(0.56, 0.04, 0.5, '#2f7a4a', [0, 0.02, 0]);
      k.box(0.3, 0.03, 0.3, '#cfd6ea', [0, 0.055, 0]);
      for (let i = 0; i < 6; i++) k.box(0.42, 0.4, 0.03, i % 2 ? '#c7365e' : PAL.amber, [0, 0.29, -0.17 + i * 0.062]);
      k.box(0.45, 0.04, 0.38, PAL.gun3, [0, 0.505, -0.01]);
      for (const x of [-0.13, 0.13]) k.cyl(0.018, 0.46, '#d9a74a', [x, 0.28, -0.2]);
      const fz = 0.2;
      k.box(0.44, 0.05, 0.06, PAL.gun2, [0, 0.485, fz]);
      k.box(0.44, 0.05, 0.06, PAL.gun2, [0, 0.095, fz]);
      k.box(0.05, 0.44, 0.06, PAL.gun2, [-0.195, 0.29, fz]);
      k.box(0.05, 0.44, 0.06, PAL.gun2, [0.195, 0.29, fz]);
      k.cyl(0.05, 0.07, PAL.gun1, [0, 0.29, fz + 0.01], [Math.PI / 2, 0, 0]);
      const rotor = k.node([0, 0.29, fz + 0.015]);
      for (let i = 0; i < 4; i++) {
        const arm = k.node([0, 0, 0], [0, 0, (i * Math.PI) / 2], rotor);
        k.box(0.15, 0.06, 0.012, PAL.gun3, [0.1, 0, 0], [0.35, 0, 0], arm);
      }
      const heat = k.glow(new THREE.BoxGeometry(0.5, 0.05, 0.44), '#ff7a2e', 0.4, [0, 0.07, 0]);
      return (t, dt, p) => {
        rotor.rotation.z -= dt * (10 + p * 30);
        heat.mat.opacity = 0.28 + 0.18 * Math.sin(t * 5) + p * 0.45;
      };
    }

    case 'sniffer': {
      // A pocket Wi-Fi sniffer: a squat black box, four antennas, a waveform screen.
      k.box(0.56, 0.2, 0.42, PAL.gun2, [0, 0.1, 0]);
      k.box(0.58, 0.035, 0.44, PAL.gun3, [0, 0.215, 0]);
      k.box(0.36, 0.13, 0.012, PAL.gun1, [0, 0.105, 0.212]);
      k.led(0.32, 0.1, 0.01, '#0e2a22', [0, 0.105, 0.216]);
      const bars = [0, 1, 2, 3, 4].map(i => {
        const g = k.node([-0.12 + i * 0.06, 0.06, 0.222]);
        const m = k.led(0.034, 0.08, 0.01, PAL.lime, [0, 0.04, 0], undefined, g);
        return { g, m };
      });
      const tips = ([[-0.22, -0.17, 0.22], [0.22, -0.17, -0.22], [-0.12, 0.16, 0.12], [0.12, 0.16, -0.12]] as const).map(([x, z, lean]) => {
        const a = k.node([x, 0.23, z], [z * -0.5, 0, lean]);
        k.box(0.06, 0.06, 0.06, PAL.gun3, [0, 0.02, 0], undefined, a);
        k.cyl(0.026, 0.4, PAL.gun1, [0, 0.22, 0], undefined, 6, 0.02, a);
        return k.glow(new THREE.OctahedronGeometry(0.045, 0), PAL.cyan, 0.8, [0, 0.44, 0], undefined, a);
      });
      return (t, _dt, p) => {
        bars.forEach((b, i) => { b.g.scale.y = 0.3 + 0.7 * Math.abs(Math.sin(t * (4 + i) + i * 1.7)) + p * 0.5; });
        tips.forEach((tip, i) => { tip.mat.opacity = 0.25 + 0.7 * Math.max(0, Math.sin(t * 5 - i * 1.4)) + p * 0.4; });
      };
    }
    case 'parity': {
      // A balance scale, an even die in one pan and an odd die in the other.
      k.box(0.4, 0.06, 0.26, PAL.gun2, [0, 0.03, 0]);
      k.box(0.24, 0.04, 0.18, '#d9a74a', [0, 0.08, 0]);
      k.cyl(0.036, 0.46, '#d9a74a', [0, 0.32, 0], undefined, 6);
      k.box(0.09, 0.07, 0.09, '#ffd27a', [0, 0.56, 0]);
      const beam = k.node([0, 0.56, 0]);
      k.box(0.56, 0.045, 0.06, '#ffd27a', [0, 0, 0], undefined, beam);
      const pans = [-1, 1].map(side => {
        const pan = k.node([side * 0.25, 0, 0], undefined, beam);
        k.box(0.014, 0.22, 0.014, '#cfd6ea', [-0.075, -0.11, 0], [0, 0, -0.33], pan);
        k.box(0.014, 0.22, 0.014, '#cfd6ea', [0.075, -0.11, 0], [0, 0, 0.33], pan);
        k.cyl(0.12, 0.03, '#d9a74a', [0, -0.23, 0], undefined, 10, 0.13, pan);
        const die = side < 0 ? PAL.bone : '#ffd9ec';
        k.box(0.13, 0.13, 0.13, die, [0, -0.15, 0], undefined, pan);
        pips(k, side < 0 ? 2 : 3, [0, -0.15, 0], 0.13, side < 0 ? '#1f6f86' : '#a3245f', pan);
        return pan;
      });
      return (t, _dt, p) => {
        const tilt = Math.sin(t * 1.3) * 0.12 + Math.sin(t * 9) * 0.1 * p;
        beam.rotation.z = tilt;
        for (const pan of pans) pan.rotation.z = -tilt;
      };
    }
    case 'brute': {
      // A sledgehammer leaning on a padlock that has already started to crack.
      k.box(0.3, 0.26, 0.14, '#d9a74a', [0.08, 0.13, 0]);
      k.box(0.31, 0.04, 0.15, '#b88d3a', [0.08, 0.21, 0]);
      k.box(0.035, 0.08, 0.01, PAL.gun1, [0.08, 0.1, 0.072]);
      k.cyl(0.03, 0.012, PAL.gun1, [0.08, 0.145, 0.072], [Math.PI / 2, 0, 0], 8);
      k.geo(new THREE.TorusGeometry(0.09, 0.026, 5, 10, Math.PI), '#cfd6ea', [0.08, 0.26, 0]);
      k.glow(new THREE.BoxGeometry(0.012, 0.1, 0.01), PAL.red, 0.9, [0.16, 0.16, 0.074], [0, 0, 0.5]);
      k.glow(new THREE.BoxGeometry(0.012, 0.07, 0.01), PAL.red, 0.9, [0.185, 0.09, 0.074], [0, 0, -0.4]);
      const hammer = k.node([-0.16, 0, 0.06], [0, 0, -0.32]);
      k.cyl(0.024, 0.52, '#8a6446', [0, 0.27, 0], undefined, 6, 0.024, hammer);
      k.cyl(0.032, 0.14, PAL.gun1, [0, 0.08, 0], undefined, 6, 0.032, hammer);
      k.box(0.24, 0.11, 0.11, PAL.gun3, [0, 0.56, 0], undefined, hammer);
      k.box(0.05, 0.115, 0.115, PAL.red, [0, 0.56, 0], undefined, hammer);
      return (_t, _dt, p) => { hammer.rotation.z = -0.32 + Math.sin(p * Math.PI) * 0.45; };
    }

    case 'trojan': {
      // A wooden toy horse on a wheeled cart. The tail is a USB plug.
      const wood = '#b07a48';
      const dark = '#6b4228';
      const horse = k.node([-0.03, 0, 0]);
      k.box(0.48, 0.045, 0.24, dark, [0, 0.07, 0], undefined, horse);
      for (const x of [-0.17, 0.17]) for (const z of [-0.13, 0.13]) k.cyl(0.05, 0.03, PAL.gun1, [x, 0.05, z], [Math.PI / 2, 0, 0], 8, 0.05, horse);
      for (const x of [-0.13, 0.13]) for (const z of [-0.06, 0.06]) k.box(0.05, 0.13, 0.05, wood, [x, 0.155, z], undefined, horse);
      k.box(0.38, 0.14, 0.18, wood, [0, 0.28, 0], undefined, horse);
      k.box(0.1, 0.2, 0.1, wood, [0.17, 0.4, 0], [0, 0, -0.45], horse);
      k.box(0.18, 0.09, 0.1, wood, [0.25, 0.49, 0], [0, 0, 0.25], horse);
      k.box(0.04, 0.17, 0.05, dark, [0.13, 0.44, 0], [0, 0, -0.45], horse);
      for (const z of [-0.03, 0.03]) k.box(0.03, 0.05, 0.03, dark, [0.21, 0.56, z], undefined, horse);
      const eye = k.glow(new THREE.BoxGeometry(0.03, 0.03, 0.105), PAL.red, 0.95, [0.28, 0.5, 0], undefined, horse);
      k.box(0.1, 0.05, 0.05, PAL.gun1, [-0.23, 0.31, 0], [0, 0, 0.3], horse);
      k.box(0.07, 0.035, 0.045, '#cfd6ea', [-0.3, 0.285, 0], [0, 0, 0.3], horse);
      return (t, _dt, p) => {
        horse.rotation.z = Math.sin(t * 2) * 0.03;
        horse.position.x = -0.03 + Math.sin(p * Math.PI) * 0.04;
        eye.mat.opacity = 0.55 + 0.4 * Math.sin(t * 3) + p * 0.3;
      };
    }

    case 'memleak': {
      // A RAM stick in its slot, leaking a glowing drip into a puddle.
      k.box(0.6, 0.06, 0.1, PAL.gun1, [0, 0.03, 0]);
      for (const x of [-0.31, 0.31]) k.box(0.03, 0.12, 0.11, '#cfd6ea', [x, 0.06, 0]);
      k.box(0.56, 0.26, 0.03, '#2f7a4a', [0, 0.19, 0]);
      k.box(0.52, 0.03, 0.032, '#ffd27a', [0, 0.075, 0]);
      for (let i = 0; i < 4; i++) k.box(0.1, 0.1, 0.02, PAL.gun1, [-0.19 + i * 0.127, 0.2, 0.022]);
      k.box(0.14, 0.04, 0.006, PAL.bone, [0.16, 0.29, 0.02]);
      const pool = k.glow(new THREE.CylinderGeometry(0.1, 0.1, 0.012, 10), PAL.lime, 0.7, [0.2, 0.008, 0.14]);
      const drop = k.glow(new THREE.BoxGeometry(0.035, 0.05, 0.035), PAL.lime, 0.9, [0.24, 0.1, 0.05]);
      return (t, _dt, p) => {
        const f = (t * (0.9 + p * 2)) % 1;
        drop.mesh.position.set(0.24 - f * 0.04, 0.1 - f * 0.09, 0.05 + f * 0.09);
        drop.mat.opacity = f < 0.9 ? 0.9 : 0;
        pool.mesh.scale.set(1 + Math.sin(t * 3.8) * 0.12 + p * 0.4, 1, 1 + Math.sin(t * 3.8) * 0.12 + p * 0.4);
      };
    }

    case 'cache': {
      // A bin that cannot hold any more Data Scrap: gems heaped over the rim.
      k.cyl(0.19, 0.3, PAL.gun3, [0, 0.15, 0], undefined, 10, 0.23);
      k.cyl(0.217, 0.05, PAL.amber, [0, 0.2, 0], undefined, 10, 0.223);
      k.cyl(0.24, 0.03, '#8f8aa0', [0, 0.3, 0], undefined, 10);
      const gems: [number, number, number, string][] = [
        [0, 0.39, 0, '#ffd27a'], [-0.1, 0.35, 0.05, PAL.amber], [0.1, 0.35, -0.04, '#d9a74a'], [0.05, 0.36, 0.1, '#ffd27a'],
        [-0.07, 0.35, -0.1, '#ffd27a'], [0.13, 0.34, 0.09, PAL.amber], [0.22, 0.25, 0.12, '#d9a74a'], [0.26, 0.06, 0.16, '#ffd27a'],
        [-0.24, 0.06, 0.15, PAL.amber], [0.02, 0.06, 0.26, '#d9a74a'],
      ];
      for (const [x, y, z, c] of gems) k.geo(new THREE.OctahedronGeometry(0.055, 0), c, [x, y, z], [x * 4, z * 5, 0.3]);
      const top = k.glow(new THREE.OctahedronGeometry(0.07, 0), '#ffd27a', 0.85, [0, 0.47, 0]);
      return (t, dt, p) => {
        top.mesh.rotation.y += dt * (1.6 + p * 8);
        top.mesh.position.y = 0.47 + Math.sin(t * 2.4) * 0.02 + p * 0.1;
        top.mat.opacity = 0.6 + 0.3 * Math.sin(t * 3) + p * 0.3;
      };
    }

    case 'hash': {
      // Two '#' glyphs crashing together, sparking where they meet.
      k.box(0.56, 0.05, 0.24, PAL.gun2, [0, 0.025, 0]);
      const glyph = (x: number, color: string, rz: number) => {
        k.box(0.05, 0.12, 0.05, PAL.gun3, [x, 0.1, 0]);
        // One a hair in front of the other: they overlap where they crash.
        const g = k.node([x, 0.36, x < 0 ? 0.004 : -0.004], [0, 0, rz]);
        for (const o of [-0.07, 0.07]) {
          k.box(0.05, 0.38, 0.07, color, [o, 0, 0], undefined, g);
          k.box(0.38, 0.05, 0.07, color, [0, o, 0], undefined, g);
        }
        return g;
      };
      const left = glyph(-0.15, '#2f9cc0', 0.2);
      const right = glyph(0.15, '#d8478c', -0.26);
      const spark = k.glow(new THREE.OctahedronGeometry(0.08, 0), '#e6fbff', 0, [0, 0.36, 0.06]);
      return (t, _dt, p) => {
        const hit = Math.max(0, Math.sin(t * 2.4)) ** 6;
        left.position.x = -0.17 + hit * 0.03;
        right.position.x = 0.17 - hit * 0.03;
        spark.mat.opacity = Math.min(1, hit * 1.2 + p);
        spark.mesh.scale.setScalar(0.6 + hit * 0.6 + p * 0.6);
        spark.mesh.rotation.z = t * 4;
      };
    }
    // ---- Tier 2 ---------------------------------------------------------------
    case 'miner': {
      // A pickaxe buried in stacks of gold coins.
      const stacks: [number, number, number][] = [[-0.13, -0.05, 6], [0.06, 0.07, 4], [0.16, -0.09, 8], [-0.03, 0.17, 2]];
      for (const [x, z, n] of stacks) for (let j = 0; j < n; j++) k.cyl(0.075, 0.03, j % 2 ? '#ffd27a' : '#d9a74a', [x, 0.015 + j * 0.031, z], [0, j * 0.4, 0], 10);
      k.cyl(0.075, 0.03, '#ffd27a', [-0.21, 0.06, 0.14], [0.5, 0, 0.35], 10);
      const pick = k.node([0.04, 0.06, 0.0], [0, 0, 0.4]);
      k.cyl(0.02, 0.5, '#8a6446', [0, 0.25, 0], undefined, 6, 0.02, pick);
      k.box(0.17, 0.05, 0.05, '#8f8aa0', [-0.075, 0.5, 0], [0, 0, 0.18], pick);
      k.box(0.17, 0.05, 0.05, '#8f8aa0', [0.075, 0.5, 0], [0, 0, -0.18], pick);
      k.box(0.06, 0.07, 0.07, PAL.gun3, [0, 0.5, 0], undefined, pick);
      const spark = k.glow(new THREE.OctahedronGeometry(0.04, 0), '#fff1c8', 0.9, [0.16, 0.29, -0.09]);
      return (t, _dt, p) => {
        const tw = Math.max(0, Math.sin(t * 3.1)) ** 4;
        spark.mat.opacity = tw + p;
        spark.mesh.scale.setScalar(0.5 + tw + p);
        pick.rotation.z = 0.4 + Math.sin(p * Math.PI) * 0.12;
      };
    }

    case 'botnet': {
      // A router and the things it owns: a webcam and a smart bulb, all blinking in step.
      k.box(0.5, 0.11, 0.24, PAL.gun2, [0, 0.055, -0.14]);
      k.box(0.52, 0.025, 0.26, PAL.gun3, [0, 0.12, -0.14]);
      for (const s of [-1, 0, 1]) k.cyl(0.02, 0.34, PAL.gun1, [s * 0.19, 0.28, -0.22], [0, 0, s * -0.18], 6);
      const leds = [0, 1, 2, 3, 4].map(i => k.led(0.035, 0.03, 0.01, PAL.lime, [-0.14 + i * 0.07, 0.06, -0.015]));
      k.cyl(0.024, 0.18, PAL.gun3, [-0.18, 0.09, 0.12], undefined, 6);
      k.box(0.18, 0.16, 0.16, PAL.bone, [-0.18, 0.26, 0.12]);
      k.cyl(0.055, 0.04, PAL.gun1, [-0.18, 0.26, 0.205], [Math.PI / 2, 0, 0], 10);
      leds.push(k.led(0.03, 0.03, 0.01, PAL.lime, [-0.11, 0.31, 0.202]));
      k.cyl(0.06, 0.09, '#cfd6ea', [0.18, 0.045, 0.12], undefined, 8, 0.045);
      const bulb = k.glow(new THREE.OctahedronGeometry(0.12, 1), PAL.lime, 0.8, [0.18, 0.2, 0.12]);
      k.geo(new THREE.OctahedronGeometry(0.08, 1), '#e8ffd0', [0.18, 0.2, 0.12]);
      return (t, _dt, p) => {
        const on = Math.sin(t * 6) > -0.2 || p > 0.2;
        for (const m of leds) k.set(m, on ? PAL.lime : '#2a3a1a');
        bulb.mat.opacity = on ? 0.7 + p * 0.3 : 0.12;
      };
    }
    case 'sequence': {
      // A staircase of dice, one to four: the straight it pays for.
      k.box(0.6, 0.04, 0.22, PAL.gun2, [0, 0.02, 0]);
      const steps = [PAL.cyan, '#5fd6ff', PAL.violet, PAL.magenta];
      const lights = steps.map((c, i) => {
        const x = -0.22 + i * 0.147;
        const h = 0.04 + i * 0.12;
        k.box(0.13, h, 0.15, PAL.gun3, [x, 0.04 + h / 2, 0]);
        const top = 0.04 + h;
        k.box(0.13, 0.13, 0.13, PAL.bone, [x, top + 0.065, 0]);
        pips(k, i + 1, [x, top + 0.065, 0], 0.13, PAL.ink);
        return { m: k.led(0.135, 0.022, 0.155, c, [x, top + 0.006, 0]), c };
      });
      return (t, _dt, p) => {
        const head = (t * 2.2) % 5;
        lights.forEach((l, i) => k.set(l.m, l.c, (head > i && head < i + 1.6) || p > 0.1 ? 1 : 0.3));
      };
    }
    case 'zeroday': {
      // A desk flip calendar stuck on day 0.
      k.box(0.41, 0.06, 0.24, PAL.gun2, [0, 0.03, 0]);
      const cal = k.node([0, 0.06, 0.03], [-0.22, 0, 0]);
      k.box(0.4, 0.46, 0.03, PAL.gun3, [0, 0.23, -0.03], undefined, cal);
      k.box(0.36, 0.4, 0.02, PAL.bone, [0, 0.21, 0], undefined, cal);
      k.box(0.37, 0.08, 0.03, PAL.red, [0, 0.374, 0.002], undefined, cal);
      k.box(0.14, 0.02, 0.006, PAL.bone, [-0.06, 0.37, 0.016], undefined, cal);
      for (const x of [-0.1, 0.1]) k.geo(new THREE.TorusGeometry(0.03, 0.01, 4, 8), '#cfd6ea', [x, 0.43, 0], [0, Math.PI / 2, 0], cal);
      const digit = '#c8102e';
      k.box(0.14, 0.035, 0.01, digit, [0, 0.29, 0.012], undefined, cal);
      k.box(0.14, 0.035, 0.01, digit, [0, 0.08, 0.012], undefined, cal);
      k.box(0.035, 0.24, 0.01, digit, [-0.06, 0.185, 0.012], undefined, cal);
      k.box(0.035, 0.24, 0.01, digit, [0.06, 0.185, 0.012], undefined, cal);
      const warn = k.glow(new THREE.BoxGeometry(0.22, 0.28, 0.01), PAL.red, 0.2, [0, 0.185, 0.02], undefined, cal);
      return (t, _dt, p) => { warn.mat.opacity = 0.1 + 0.15 * Math.max(0, Math.sin(t * 4)) + p * 0.5; };
    }

    case 'recursive': {
      // An infinity loop on a stand, a spark running it forever.
      k.box(0.36, 0.05, 0.18, PAL.gun2, [0, 0.025, 0]);
      k.box(0.04, 0.16, 0.04, PAL.gun3, [0, 0.12, 0]);
      for (const x of [-0.11, 0.11]) {
        k.geo(new THREE.TorusGeometry(0.11, 0.024, 5, 14), '#4b3a9a', [x, 0.32, 0]);
        k.glow(new THREE.TorusGeometry(0.11, 0.032, 5, 14), PAL.violet, 0.45, [x, 0.32, 0]);
      }
      const dots = [0, 1, 2].map(i => k.glow(new THREE.OctahedronGeometry(0.035 - i * 0.008, 0), PAL.cyan, 0.95 - i * 0.3, [0, 0.32, 0.03]));
      let s = 0;
      return (_t, dt, p) => {
        s += dt * (2.4 + p * 9);
        dots.forEach((d, i) => {
          const a = s - i * 0.28;
          const den = 1 + Math.sin(a) ** 2;
          d.mesh.position.set((0.22 * Math.cos(a)) / den, 0.32 + (0.22 * Math.sin(a) * Math.cos(a)) / den, 0.03);
        });
      };
    }

    case 'ghost': {
      // A little sheet ghost, floating.
      const body = k.node([0, 0.06, 0]);
      const sheet = k.mat('#d8f6ff', { transparent: true, opacity: 0.88 });
      k.geo(new THREE.SphereGeometry(0.19, 8, 5, 0, Math.PI * 2, 0, Math.PI / 2), sheet, [0, 0.33, 0], undefined, body);
      k.geo(new THREE.CylinderGeometry(0.19, 0.21, 0.22, 8, 1, true), sheet, [0, 0.22, 0], undefined, body);
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        k.geo(new THREE.ConeGeometry(0.06, 0.08, 4), sheet, [Math.sin(a) * 0.16, 0.08, Math.cos(a) * 0.16], [Math.PI, a, 0], body);
      }
      for (const x of [-0.065, 0.065]) k.box(0.05, 0.08, 0.03, PAL.gun1, [x, 0.33, 0.175], undefined, body);
      k.box(0.05, 0.03, 0.02, PAL.gun1, [0, 0.25, 0.19], undefined, body);
      const aura = k.glow(new THREE.SphereGeometry(0.25, 8, 6), PAL.cyan, 0.12, [0, 0.27, 0], undefined, body);
      return (t, _dt, p) => {
        body.position.y = 0.06 + Math.sin(t * 2) * 0.035;
        body.rotation.y = Math.sin(t * 0.7) * 0.35;
        sheet.opacity = 0.88 - Math.sin(p * Math.PI) * 0.6;
        aura.mat.opacity = 0.1 + p * 0.4;
      };
    }

    case 'blockchain': {
      // Three ledger blocks climbing, each chained to the last.
      k.box(0.58, 0.04, 0.22, PAL.gun2, [0, 0.02, 0]);
      const faces = [0, 1, 2].map(i => {
        const x = -0.2 + i * 0.2;
        const y = 0.15 + i * 0.13;
        k.box(0.05, y - 0.08, 0.05, PAL.gun3, [x, (y - 0.08) / 2 + 0.04, 0]);
        k.box(0.17, 0.17, 0.17, PAL.gun2, [x, y, 0]);
        k.box(0.18, 0.035, 0.18, '#d9a74a', [x, y + 0.085, 0]);
        return k.led(0.1, 0.1, 0.01, PAL.violet, [x, y, 0.087]);
      });
      for (let i = 0; i < 2; i++) {
        k.geo(new THREE.TorusGeometry(0.045, 0.014, 4, 8), '#cfd6ea', [-0.135 + i * 0.2, 0.23 + i * 0.13, 0], [0, 0, 0.6]);
        k.geo(new THREE.TorusGeometry(0.045, 0.014, 4, 8), '#cfd6ea', [-0.065 + i * 0.2, 0.25 + i * 0.13, 0], [Math.PI / 2, 0, 0.6]);
      }
      return (t, _dt, p) => {
        const head = Math.floor(t * 1.5) % 4;
        faces.forEach((m, i) => k.set(m, i === head || p > 0.1 ? PAL.amber : PAL.violet, i <= head || p > 0.1 ? 1 : 0.45));
      };
    }
    // ---- Tier 3 ---------------------------------------------------------------
    case 'quantum': {
      // A crystal floating in a brass gimbal cage.
      k.cyl(0.22, 0.1, PAL.gun2, [0, 0.05, 0], undefined, 8);
      for (const [x, z] of [[-0.17, -0.17], [0.17, -0.17], [-0.17, 0.17], [0.17, 0.17]]) {
        k.cyl(0.022, 0.46, '#8f8aa0', [x, 0.31, z], undefined, 6);
        k.box(0.06, 0.05, 0.06, '#d9a74a', [x, 0.56, z]);
      }
      const gimbal = k.geo(new THREE.TorusGeometry(0.2, 0.024, 5, 14), '#ffd27a', [0, 0.33, 0], [0.5, 0, 0]);
      const core = k.glow(new THREE.OctahedronGeometry(0.14, 0), PAL.cyan, 0.95, [0, 0.33, 0]);
      const solid = k.geo(new THREE.OctahedronGeometry(0.085, 0), '#c8f8ff', [0, 0.33, 0]);
      return (t, dt, p) => {
        core.mesh.rotation.y += dt * (1.9 + p * 8);
        core.mesh.rotation.x = Math.sin(t * 1.6) * 0.35;
        core.mesh.position.y = 0.33 + Math.sin(t * 2.8) * 0.03;
        core.mesh.scale.setScalar(1 + p * 0.4);
        solid.position.copy(core.mesh.position);
        solid.rotation.copy(core.mesh.rotation);
        gimbal.rotation.y -= dt * (1.3 + p * 5);
        gimbal.rotation.z = Math.cos(t * 1.2) * 0.4;
      };
    }

    case 'kernel': {
      // The big red button, hazard stripes, flip cover already open.
      k.box(0.46, 0.12, 0.4, PAL.gun1, [0, 0.06, 0]);
      for (let i = 0; i < 6; i++) k.box(0.077, 0.09, 0.01, i % 2 ? PAL.gun1 : '#ffd23d', [-0.192 + i * 0.077, 0.06, 0.201]);
      k.box(0.4, 0.02, 0.34, '#ffd23d', [0, 0.13, 0]);
      k.box(0.3, 0.025, 0.24, PAL.gun1, [0, 0.135, 0]);
      k.cyl(0.12, 0.04, PAL.gun3, [0, 0.16, 0], undefined, 12);
      const cap = k.cyl(0.1, 0.07, PAL.red, [0, 0.21, 0], undefined, 12);
      k.box(0.04, 0.01, 0.03, '#ff9aa4', [-0.04, 0.247, -0.03]);
      const lid = k.node([0, 0.15, -0.15], [-1.15, 0, 0]);
      k.geo(new THREE.BoxGeometry(0.28, 0.1, 0.28), k.mat('#cfe8ff', { transparent: true, opacity: 0.4 }), [0, 0.05, 0.14], undefined, lid);
      const alarm = k.glow(new THREE.CylinderGeometry(0.13, 0.13, 0.02, 12), PAL.red, 0.4, [0, 0.185, 0]);
      return (t, _dt, p) => {
        alarm.mat.opacity = 0.2 + 0.3 * Math.max(0, Math.sin(t * 6)) + p * 0.5;
        cap.position.y = 0.21 - Math.sin(p * Math.PI) * 0.035;
      };
    }

    case 'singularity': {
      // A black hole on a three-pronged pedestal: event horizon rim, a hot accretion disc.
      k.cyl(0.2, 0.08, PAL.gun3, [0, 0.04, 0], undefined, 8, 0.15);
      k.cyl(0.16, 0.02, PAL.violet, [0, 0.09, 0], undefined, 8);
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2 + 0.5;
        k.box(0.035, 0.2, 0.035, '#8f8aa0', [Math.sin(a) * 0.12, 0.18, Math.cos(a) * 0.12], [Math.cos(a) * -0.35, 0, Math.sin(a) * 0.35]);
      }
      const core = k.node([0, 0.38, 0]);
      const hole = k.geo(new THREE.OctahedronGeometry(0.13, 1), PAL.void, [0, 0, 0], undefined, core);
      const rim = k.glow(new THREE.OctahedronGeometry(0.155, 1), PAL.violet, 0.35, [0, 0, 0], undefined, core);
      const disc = k.glow(new THREE.TorusGeometry(0.25, 0.04, 6, 20), PAL.amber, 0.85, [0, 0, 0], [1.25, 0.2, 0], core);
      const inner = k.glow(new THREE.TorusGeometry(0.19, 0.026, 5, 18), PAL.magenta, 0.95, [0, 0, 0], [1.25, 0.2, 0], core);
      return (t, dt, p) => {
        core.position.y = 0.38 + Math.sin(t * 2.4) * 0.025;
        hole.rotation.y += dt * (1.2 + p * 6);
        disc.mesh.rotation.z += dt * (2.2 + p * 10);
        inner.mesh.rotation.z -= dt * (3.1 + p * 12);
        rim.mat.opacity = 0.3 + 0.15 * Math.sin(t * 3) + p * 0.4;
        hole.scale.setScalar(1 - p * 0.25);
      };
    }
    case 'moore': {
      // A silicon wafer in a gold stand, a shimmer sweeping its dies.
      k.box(0.36, 0.05, 0.18, '#d9a74a', [0, 0.025, 0]);
      for (const x of [-0.14, 0.14]) k.box(0.04, 0.16, 0.07, '#d9a74a', [x, 0.12, 0]);
      const wafer = k.node([0, 0.33, 0]);
      k.cyl(0.25, 0.025, '#3a3a8c', [0, 0, 0], [Math.PI / 2, 0, 0], 16, 0.25, wafer);
      k.geo(new THREE.TorusGeometry(0.25, 0.012, 4, 20), '#cfd6ea', [0, 0, 0], undefined, wafer);
      const dies: { m: THREE.MeshBasicMaterial; d: number; c: string }[] = [];
      const cols = ['#6f8cff', PAL.violet, '#5fd6ff'];
      for (let gx = -2; gx <= 2; gx++) for (let gy = -2; gy <= 2; gy++) {
        const x = gx * 0.075;
        const y = gy * 0.075;
        if (Math.hypot(x, y) > 0.19) continue;
        const c = cols[(gx + gy + 6) % 3];
        dies.push({ m: k.led(0.06, 0.06, 0.006, c, [x, y, 0.015], undefined, wafer), d: x + y, c });
      }
      return (t, dt, p) => {
        wafer.rotation.z += dt * (0.25 + p * 3);
        const band = ((t * 0.6) % 1.6) - 0.8;
        for (const d of dies) k.set(d.m, d.c, Math.abs(d.d - band) < 0.08 || p > 0.15 ? 1.6 : 0.75);
      };
    }

    // ---- Found junk -----------------------------------------------------------
    case 'paperclip': {
      // A paperclip, bent straight up, standing on a binder-clip base.
      k.box(0.3, 0.08, 0.16, PAL.gun1, [0, 0.04, 0]);
      k.box(0.24, 0.03, 0.17, '#8f8aa0', [0, 0.095, 0]);
      const wire = '#cfd6ea';
      const clip = k.node([0, 0.04, 0], [0.08, -0.3, 0.05]);
      k.box(0.05, 0.54, 0.05, wire, [-0.12, 0.3, 0], undefined, clip);
      k.box(0.29, 0.05, 0.05, wire, [0, 0.57, 0], undefined, clip);
      k.box(0.05, 0.48, 0.05, wire, [0.12, 0.33, 0], undefined, clip);
      k.box(0.19, 0.05, 0.05, wire, [0.025, 0.1, 0], undefined, clip);
      k.box(0.05, 0.34, 0.05, wire, [-0.05, 0.27, 0], undefined, clip);
      k.box(0.12, 0.05, 0.05, wire, [0, 0.44, 0], undefined, clip);
      return (_t, _dt, p) => { clip.rotation.y = -0.3 + Math.sin(p * Math.PI) * 0.8; };
    }
    case 'duck': {
      const yellow = '#ffd633';
      const wing = '#f0ba18';
      const duck = k.node();
      k.box(0.34, 0.22, 0.42, yellow, [0, 0.11, 0], undefined, duck);
      k.box(0.22, 0.2, 0.22, yellow, [0, 0.3, 0.12], undefined, duck);
      k.box(0.14, 0.06, 0.12, '#ff7a29', [0, 0.27, 0.26], undefined, duck);
      for (const x of [-0.095, 0.095]) k.box(0.04, 0.04, 0.04, PAL.gun1, [x, 0.34, 0.18], undefined, duck);
      for (const x of [-0.18, 0.18]) k.box(0.05, 0.13, 0.24, wing, [x, 0.14, -0.02], undefined, duck);
      k.box(0.14, 0.11, 0.11, yellow, [0, 0.23, -0.21], [0.45, 0, 0], duck);
      duck.rotation.y = 0.5;
      return (t, _dt, p) => {
        duck.rotation.z = Math.sin(t * 1.6) * 0.04 + Math.sin(p * Math.PI * 3) * 0.15 * p;
        duck.position.y = Math.sin(p * Math.PI) * 0.06;
      };
    }

    case 'stickynote': {
      k.box(0.46, 0.08, 0.46, '#e6c840', [0, 0.04, 0], [0, 0.12, 0]);
      const top = k.node([0.02, 0.1, 0.02], [-0.14, -0.06, -0.08]);
      k.box(0.46, 0.025, 0.46, '#ffe45c', [0, 0.015, 0], undefined, top);
      k.box(0.28, 0.015, 0.03, PAL.ink, [0, 0.035, -0.07], undefined, top);
      k.box(0.22, 0.015, 0.03, PAL.ink, [-0.03, 0.035, 0.02], undefined, top);
      k.box(0.25, 0.015, 0.03, PAL.ink, [0, 0.035, 0.11], undefined, top);
      k.cyl(0.03, 0.32, PAL.red, [0.16, 0.18, 0.12], [0.2, 0.4, 1.2], 6);
      return (t, _dt, p) => { top.rotation.x = -0.14 - Math.sin(t * 1.5) * 0.04 - p * 0.2; };
    }

    case 'coffee': {
      // An open mug, so you can see how much is left: the coffee sinks as it is used.
      k.geo(new THREE.CylinderGeometry(0.23, 0.21, 0.44, 10, 1, true), PAL.bone, [0, 0.22, 0]);
      k.geo(new THREE.CylinderGeometry(0.2, 0.18, 0.42, 10, 1, true), k.mat('#a39c8a', { side: THREE.BackSide }), [0, 0.23, 0]);
      k.geo(new THREE.RingGeometry(0.2, 0.23, 10, 1), '#fbf7ea', [0, 0.44, 0], [-Math.PI / 2, 0, Math.PI / 2]);
      k.cyl(0.19, 0.03, '#8f8979', [0, 0.02, 0], undefined, 10);
      const drink = k.cyl(0.178, 0.03, '#3b2114', [0, 0.41, 0], undefined, 10, 0.192);
      let level = 1;
      // A ring, not a disc: a capped cylinder would lie across the inside, hiding the coffee.
      k.geo(new THREE.CylinderGeometry(0.232, 0.228, 0.09, 10, 1, true), PAL.amber, [0, 0.24, 0]);
      k.box(0.12, 0.05, 0.05, PAL.bone, [0.24, 0.33, 0]);
      k.box(0.05, 0.2, 0.05, PAL.bone, [0.29, 0.23, 0]);
      k.box(0.12, 0.05, 0.05, PAL.bone, [0.24, 0.13, 0]);
      const wisps = [0, 1].map(() => k.glow(new THREE.BoxGeometry(0.06, 0.08, 0.06), PAL.bone, 0.3, [0, 0.52, 0]));
      return (t, dt, p) => {
        level += (k.life - level) * Math.min(1, dt * 4);
        // Never quite to the bottom, which the camera cannot see from its seat.
        drink.position.y = 0.16 + level * 0.25;
        const narrow = 0.94 + level * 0.06;
        drink.scale.set(narrow, 1, narrow);
        wisps.forEach((w, i) => {
          const s = (t * 0.55 + i * 0.5) % 1;
          w.mesh.position.set(Math.sin(t * 2.1 + i * 2) * 0.05, 0.2 + level * 0.28 + s * 0.26, 0);
          w.mat.opacity = Math.sin(s * Math.PI) * (0.3 + p * 0.4) * (0.25 + 0.75 * level);
        });
      };
    }

    case 'cables': {
      const colors = ['#2f6bd8', PAL.amber, PAL.magenta, PAL.lime];
      const knot = k.node();
      colors.forEach((c, i) => k.geo(
        new THREE.TorusGeometry(0.17 + (i % 2) * 0.04, 0.034, 5, 12), c,
        [(i - 1.5) * 0.025, 0.14 + i * 0.055, i % 2 ? 0.035 : -0.035],
        [Math.PI / 2 + (i - 1.5) * 0.26, i * 0.65, i % 2 ? 0.35 : -0.25], knot,
      ));
      k.box(0.09, 0.06, 0.14, '#d8e4ea', [-0.18, 0.18, 0.18], [0, 0.55, 0.2], knot);
      k.box(0.09, 0.06, 0.14, '#d8e4ea', [0.19, 0.24, -0.15], [0.2, -0.4, 0], knot);
      return (t, _dt, p) => { knot.rotation.y = Math.sin(t * 0.5) * 0.15 + p * 0.6; };
    }

    case 'keyboard': {
      // A mechanical keyboard tilted up on its stand, two keycaps that are not like the others.
      k.box(0.5, 0.05, 0.12, PAL.gun3, [0, 0.025, -0.1]);
      const kb = k.node([0, 0.13, 0], [0.62, 0, 0]);
      k.box(0.62, 0.07, 0.36, PAL.gun2, [0, 0, 0], undefined, kb);
      const keys: THREE.Mesh[] = [];
      for (let r = 0; r < 3; r++) for (let c = 0; c < 6; c++) {
        const col = r === 0 && c === 0 ? PAL.cyan : r === 2 && c === 5 ? PAL.magenta : PAL.bone;
        keys.push(k.box(0.082, 0.06, 0.082, col, [-0.225 + c * 0.09, 0.06, -0.1 + r * 0.1], undefined, kb));
      }
      return (t, _dt, p) => {
        keys.forEach((key, i) => {
          const press = (Math.floor(t * (6 + p * 20)) * 7 + i * 3) % 18 === 0 ? 0.025 : 0;
          key.position.y = 0.06 - press;
        });
      };
    }
    case 'energydrink': {
      const can = k.node();
      k.cyl(0.16, 0.62, PAL.lime, [0, 0.31, 0], undefined, 10, 0.16, can);
      k.cyl(0.165, 0.18, PAL.gun1, [0, 0.35, 0], undefined, 10, 0.165, can);
      k.cyl(0.168, 0.05, PAL.magenta, [0, 0.35, 0], undefined, 10, 0.168, can);
      k.cyl(0.145, 0.035, '#cfd6ea', [0, 0.63, 0], undefined, 10, 0.145, can);
      k.box(0.08, 0.02, 0.04, PAL.gun2, [0.02, 0.655, 0], undefined, can);
      let crush = 0;
      return (_t, dt, p) => {
        // Out of fizz: crushed, waiting for the bin.
        crush += ((k.life <= 0 ? 1 : 0) - crush) * Math.min(1, dt * 8);
        can.scale.set(1 + crush * 0.12, 1 - crush * 0.45, 1 + crush * 0.12);
        can.rotation.set(0, crush * 0.5, Math.sin(p * Math.PI * 4) * 0.08 * p + crush * 0.12);
        can.position.y = crush * 0.02;
      };
    }

    case 'floppy': {
      k.box(0.44, 0.05, 0.16, PAL.gun2, [0, 0.025, -0.06]);
      const disk = k.node([0, 0.05, -0.02], [-0.2, 0, 0]);
      k.box(0.54, 0.56, 0.06, '#2c5bb8', [0, 0.28, 0], undefined, disk);
      k.box(0.22, 0.18, 0.075, '#cfd6ea', [0.02, 0.46, 0], undefined, disk);
      k.box(0.07, 0.12, 0.08, PAL.gun1, [0.05, 0.46, 0], undefined, disk);
      k.box(0.36, 0.24, 0.07, PAL.bone, [0, 0.16, 0], undefined, disk);
      k.box(0.34, 0.045, 0.074, PAL.red, [0, 0.25, 0], undefined, disk);
      k.box(0.26, 0.025, 0.074, PAL.gun3, [0, 0.15, 0], undefined, disk);
      return undefined;
    }

    default: {
      k.box(0.4, 0.36, 0.36, PAL.gun3, [0, 0.18, 0]);
      k.led(0.24, 0.05, 0.01, PAL.cyan, [0, 0.24, 0.181]);
      return undefined;
    }
  }
}

function addEdition(k: Kit, edition: string): ArtifactAnim | undefined {
  switch (edition) {
    case 'encrypted': {
      const ring = k.glow(new THREE.TorusGeometry(0.33, 0.018, 5, 18), PAL.cyan, 0.7, [0, 0.1, 0], [Math.PI / 2, 0, 0]);
      return (t, _dt, p) => {
        const f = (t * 0.45) % 1;
        ring.mesh.position.y = 0.04 + f * 0.6;
        ring.mat.opacity = Math.sin(f * Math.PI) * (0.75 + p * 0.25);
      };
    }
    case 'overclocked': {
      const fins = [-1, 1].map(s => k.glow(new THREE.BoxGeometry(0.03, 0.4, 0.42), s < 0 ? PAL.amber : '#ff7a2e', 0.4, [s * 0.34, 0.22, 0]));
      return t => {
        const w = 0.5 + 0.5 * Math.sin(t * 6);
        fins[0].mat.opacity = 0.25 + w * 0.35;
        fins[1].mat.opacity = 0.25 + (1 - w) * 0.35;
      };
    }
    case 'prismatic': {
      const r1 = k.glow(new THREE.TorusGeometry(0.31, 0.014, 4, 20), PAL.violet, 0.75, [0, 0.3, 0], [Math.PI / 2 + 0.35, 0, 0]);
      const r2 = k.glow(new THREE.TorusGeometry(0.31, 0.012, 4, 20), PAL.cyan, 0.7, [0, 0.3, 0], [Math.PI / 2 - 0.35, 0, 0]);
      return (t, dt) => {
        r1.mat.color.setHSL((t * 0.34) % 1, 0.95, 0.62);
        r2.mat.color.setHSL((t * 0.34 + 0.5) % 1, 0.95, 0.62);
        r1.mesh.rotation.z += dt * 1.3;
        r2.mesh.rotation.z -= dt * 1.1;
      };
    }
    case 'negative': {
      const shape = new THREE.BoxGeometry(0.58, 0.62, 0.58);
      const edges = new THREE.EdgesGeometry(shape);
      shape.dispose();
      const mat = k.own(new THREE.LineBasicMaterial({ color: '#b482ff', transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false }));
      const cage = glowOnly(new THREE.LineSegments(k.own(edges), mat));
      cage.position.y = 0.32;
      k.group.add(cage);
      return (t, dt) => {
        cage.rotation.y += dt * 0.6;
        mat.opacity = 0.55 + 0.25 * Math.sin(t * 3);
      };
    }
    default:
      return undefined;
  }
}

/** Build one artifact's desk object (edition: its stamp, or null). */
export function buildArtifact(id: string, edition: string | null): ArtifactModel {
  const k = new Kit(edition);
  const own = build(k, id);
  const ed = edition ? addEdition(k, edition) : undefined;
  const anim: ArtifactAnim | undefined = own && ed ? (t, dt, p) => { own(t, dt, p); ed(t, dt, p); } : own ?? ed;
  return {
    group: k.group,
    anim,
    setLife: left => { k.life = left; },
    dispose: () => { for (const d of k.owned) d.dispose(); },
  };
}
