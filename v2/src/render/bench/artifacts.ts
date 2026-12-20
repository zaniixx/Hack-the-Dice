/**
 * Physical 3D artifacts on the workbench: each installed cyberartifact sits
 * beside the left/right edges of the dice tray as a lightweight toon-shaded
 * desk object, tinted and rimmed by its edition (encrypted, overclocked,
 * prismatic, negative).
 *
 * Placement clearance (world coords, DESK_Y = -0.36):
 *   - Dice tray outer lips end at |x| = 7.00, z ∈ [-4.00, +4.00]
 *   - Slots sit at |x| = 7.72 (inner edge >= 7.38, outer edge <= 8.06)
 *   - Clear of rugged laptop (-5.4, -6.0), managed switch (7.4, -6.2),
 *     multimeter (x >= 8.30, z ∈ [-3.5, -1.0]), and bench cans (x <= -8.38)
 */
import * as THREE from 'three';
import { PAL, mix } from '../palette';
import { DESK_Y } from './bench';
import { glowOnly, lit, toon } from './materials';
import { place, type V3 } from './props';

interface SlotAnchor {
  x: number;
  z: number;
  yaw: number;
}

/** Up to 12 bench spots alternating right/left beside the tray (clear of tray & clutter). */
const SLOTS: readonly SlotAnchor[] = [
  { x: 7.72, z: -4.05, yaw: -0.38 },
  { x: -7.72, z: -3.75, yaw: 0.42 },
  { x: 7.72, z: -2.95, yaw: -0.28 },
  { x: -7.72, z: -2.65, yaw: 0.30 },
  { x: 7.72, z: -1.85, yaw: -0.34 },
  { x: -7.72, z: -1.55, yaw: 0.25 },
  { x: 7.72, z: -0.75, yaw: -0.22 },
  { x: -7.72, z: -0.45, yaw: 0.36 },
  { x: 7.72, z: 0.35, yaw: -0.30 },
  { x: -7.72, z: 0.65, yaw: 0.28 },
  { x: 7.62, z: 1.45, yaw: -0.35 },
  { x: -7.62, z: 1.65, yaw: 0.35 },
];

type AnimFn = (t: number, dt: number) => void;

interface Disposable {
  dispose(): void;
}

interface EditionTint {
  emissive: string;
  emissiveIntensity: number;
  accent: string;
  invert?: boolean;
}

const EDITION_TINTS: Record<string, EditionTint> = {
  encrypted: { emissive: PAL.cyan, emissiveIntensity: 0.24, accent: PAL.cyan },
  overclocked: { emissive: PAL.amber, emissiveIntensity: 0.26, accent: PAL.amber },
  prismatic: { emissive: PAL.violet, emissiveIntensity: 0.25, accent: PAL.violet },
  negative: { emissive: '#7b4dff', emissiveIntensity: 0.42, accent: PAL.violet, invert: true },
};

/** Small builder that tracks geometries and materials per artifact for clean disposal. */
class ArtifactBuilder {
  readonly group = new THREE.Group();
  readonly disposables: Disposable[] = [];
  private readonly matCache = new Map<string, THREE.MeshToonMaterial>();
  private readonly tint: EditionTint | null;

  constructor(edition: string | null) {
    this.tint = edition ? (EDITION_TINTS[edition] ?? null) : null;
  }

  private mat(color: string, extra?: THREE.MeshToonMaterialParameters): THREE.MeshToonMaterial {
    const key = extra ? '' : color;
    if (key) {
      const cached = this.matCache.get(key);
      if (cached) return cached;
    }
    let base = color;
    if (this.tint?.invert) {
      // Negative edition: invert luminance into deep obsidian-indigo so the violet glow pops.
      base = mix('#0d0b18', color, 0.24);
    } else if (this.tint) {
      base = mix(color, this.tint.accent, 0.14);
    }
    const m = toon({
      color: base,
      emissive: this.tint ? new THREE.Color(this.tint.emissive) : new THREE.Color(0x000000),
      emissiveIntensity: this.tint ? this.tint.emissiveIntensity : 0,
      ...extra,
    });
    this.disposables.push(m);
    if (key) this.matCache.set(key, m);
    return m;
  }

  track<T extends Disposable>(d: T): T {
    this.disposables.push(d);
    return d;
  }

  box(w: number, h: number, d: number, color: string, pos: V3 = [0, 0, 0], rot?: V3, parent: THREE.Object3D = this.group): THREE.Mesh {
    const geo = this.track(new THREE.BoxGeometry(w, h, d));
    const m = new THREE.Mesh(geo, this.mat(color));
    m.castShadow = m.receiveShadow = true;
    place(m, pos, rot);
    parent.add(m);
    return m;
  }

  cyl(r: number, h: number, color: string, pos: V3 = [0, 0, 0], rot?: V3, seg = 8, rTop = r, parent: THREE.Object3D = this.group): THREE.Mesh {
    const geo = this.track(new THREE.CylinderGeometry(rTop, r, h, seg));
    const m = new THREE.Mesh(geo, this.mat(color));
    m.castShadow = m.receiveShadow = true;
    place(m, pos, rot);
    parent.add(m);
    return m;
  }

  mesh(geo: THREE.BufferGeometry, color: string, pos: V3 = [0, 0, 0], rot?: V3, parent: THREE.Object3D = this.group): THREE.Mesh {
    this.track(geo);
    const m = new THREE.Mesh(geo, this.mat(color));
    m.castShadow = m.receiveShadow = true;
    place(m, pos, rot);
    parent.add(m);
    return m;
  }

  led(w: number, h: number, d: number, color: string, pos: V3, rot?: V3, parent: THREE.Object3D = this.group): THREE.MeshBasicMaterial {
    const geo = this.track(new THREE.BoxGeometry(w, h, d));
    const mat = this.track(lit(color));
    const m = new THREE.Mesh(geo, mat);
    place(m, pos, rot);
    parent.add(m);
    return mat;
  }

  glow(geo: THREE.BufferGeometry, color: string, opacity: number, pos: V3 = [0, 0, 0], rot?: V3, parent: THREE.Object3D = this.group): { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial } {
    this.track(geo);
    const mat = this.track(new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }));
    const m = glowOnly(new THREE.Mesh(geo, mat));
    place(m, pos, rot);
    parent.add(m);
    return { mesh: m, mat };
  }
}

interface BuiltArtifact {
  group: THREE.Group;
  disposables: Disposable[];
  anim?: AnimFn;
}

/** Cartridge style table for non-bespoke cyberartifacts. */
interface CartridgeSpec {
  shape: 'blade' | 'probe' | 'block' | 'spire' | 'ring';
  body: string;
  trim: string;
  led: string;
}

const CARTRIDGE_SPECS: Record<string, CartridgeSpec> = {
  sniffer: { shape: 'probe', body: PAL.gun3, trim: '#386f8c', led: PAL.cyan },
  parity: { shape: 'blade', body: '#2f5ba8', trim: '#b8326a', led: PAL.cyan },
  brute: { shape: 'block', body: PAL.gun2, trim: PAL.red, led: PAL.amber },
  trojan: { shape: 'block', body: PAL.gun1, trim: '#d9a74a', led: PAL.red },
  cache: { shape: 'spire', body: PAL.gun2, trim: '#d9a74a', led: PAL.amber },
  hash: { shape: 'blade', body: '#3a3768', trim: '#2e6a8a', led: PAL.cyan },
  miner: { shape: 'block', body: PAL.gun3, trim: '#d9a74a', led: PAL.lime },
  sequence: { shape: 'spire', body: PAL.gun3, trim: PAL.cyan, led: PAL.magenta },
  zeroday: { shape: 'probe', body: PAL.gun1, trim: PAL.red, led: PAL.cyan },
  recursive: { shape: 'ring', body: PAL.gun2, trim: PAL.violet, led: PAL.cyan },
  ghost: { shape: 'probe', body: '#9bd8e8', trim: '#5da6ba', led: PAL.cyan },
  blockchain: { shape: 'spire', body: PAL.gun2, trim: PAL.violet, led: PAL.amber },
  kernel: { shape: 'block', body: PAL.gun1, trim: PAL.red, led: '#4fa3ff' },
  singularity: { shape: 'ring', body: PAL.void, trim: PAL.magenta, led: PAL.violet },
  moore: { shape: 'spire', body: '#b88d3a', trim: '#2c5bb8', led: PAL.cyan },
};

function buildCartridge(b: ArtifactBuilder, spec: CartridgeSpec): AnimFn | undefined {
  // Base connector pad
  b.box(0.42, 0.06, 0.48, PAL.gun2, [0, 0.03, 0]);
  b.box(0.36, 0.025, 0.08, '#ffd27a', [0, 0.06, 0.22]);

  switch (spec.shape) {
    case 'blade': {
      b.box(0.14, 0.44, 0.44, spec.body, [-0.08, 0.28, 0]);
      b.box(0.14, 0.44, 0.44, spec.trim, [0.08, 0.28, 0]);
      b.box(0.30, 0.06, 0.46, PAL.gun1, [0, 0.50, 0]);
      const l = b.led(0.06, 0.05, 0.26, spec.led, [-0.155, 0.34, 0]);
      return (t) => { l.color.set(spec.led).multiplyScalar(0.65 + 0.35 * Math.sin(t * 4)); };
    }
    case 'probe': {
      b.box(0.34, 0.32, 0.38, spec.body, [0, 0.22, 0]);
      b.box(0.36, 0.06, 0.40, spec.trim, [0, 0.38, 0]);
      b.cyl(0.02, 0.36, '#cfd6ea', [0.09, 0.56, -0.08], [-0.18, 0, -0.14], 6);
      b.cyl(0.02, 0.28, '#cfd6ea', [-0.09, 0.52, 0.08], [0.16, 0, 0.12], 6);
      const tip = b.glow(new THREE.OctahedronGeometry(0.055, 0), spec.led, 0.85, [0.12, 0.74, -0.14]);
      return (t) => { tip.mat.opacity = 0.45 + 0.45 * Math.abs(Math.sin(t * 3.8)); };
    }
    case 'block': {
      b.box(0.42, 0.42, 0.44, spec.body, [0, 0.27, 0]);
      b.box(0.44, 0.07, 0.46, spec.trim, [0, 0.44, 0]);
      b.box(0.30, 0.14, 0.03, PAL.gun1, [0, 0.26, 0.225]);
      const bar = b.led(0.24, 0.06, 0.03, spec.led, [0, 0.26, 0.24]);
      return (t) => { bar.color.set(spec.led).multiplyScalar(0.6 + 0.4 * Math.sin(t * 5)); };
    }
    case 'spire': {
      b.box(0.38, 0.12, 0.42, spec.body, [0, 0.12, 0]);
      b.box(0.32, 0.12, 0.36, spec.trim, [0, 0.24, 0]);
      b.box(0.26, 0.12, 0.30, spec.body, [0, 0.36, 0]);
      b.box(0.20, 0.08, 0.24, spec.trim, [0, 0.46, 0]);
      b.led(0.14, 0.04, 0.18, spec.led, [0, 0.51, 0]);
      return undefined;
    }
    case 'ring': {
      b.cyl(0.20, 0.12, PAL.gun2, [0, 0.12, 0], undefined, 8, 0.16);
      const outer = b.glow(new THREE.TorusGeometry(0.20, 0.036, 6, 14), spec.trim, 0.9, [0, 0.40, 0], [0.4, 0.3, 0]);
      const inner = b.glow(new THREE.OctahedronGeometry(0.10, 0), spec.led, 0.9, [0, 0.40, 0]);
      return (t, dt) => {
        outer.mesh.rotation.y += dt * 1.4;
        outer.mesh.rotation.z += dt * 0.9;
        inner.mesh.rotation.y -= dt * 2.2;
        inner.mesh.position.y = 0.40 + Math.sin(t * 2.6) * 0.03;
      };
    }
  }
}

function buildArtifactMesh(id: string, edition: string | null): BuiltArtifact {
  const b = new ArtifactBuilder(edition);
  let anim: AnimFn | undefined;

  switch (id) {
    case 'duck': {
      const yellow = '#ffd633';
      const wing = '#f0ba18';
      b.box(0.34, 0.22, 0.42, yellow, [0, 0.11, 0]);
      b.box(0.22, 0.20, 0.22, yellow, [0, 0.30, 0.12]);
      b.box(0.14, 0.06, 0.12, '#ff7a29', [0, 0.27, 0.26]);
      b.box(0.04, 0.04, 0.04, PAL.gun1, [-0.095, 0.34, 0.18]);
      b.box(0.04, 0.04, 0.04, PAL.gun1, [0.095, 0.34, 0.18]);
      b.box(0.05, 0.13, 0.24, wing, [-0.18, 0.14, -0.02]);
      b.box(0.05, 0.13, 0.24, wing, [0.18, 0.14, -0.02]);
      b.box(0.14, 0.11, 0.11, yellow, [0, 0.23, -0.21], [0.45, 0, 0]);
      break;
    }

    case 'coffee': {
      b.cyl(0.21, 0.44, PAL.bone, [0, 0.22, 0], undefined, 10, 0.23);
      b.cyl(0.19, 0.03, '#3b2114', [0, 0.43, 0], undefined, 10);
      b.cyl(0.226, 0.09, PAL.amber, [0, 0.24, 0], undefined, 10);
      // Chunky handle
      b.box(0.12, 0.05, 0.05, PAL.bone, [0.24, 0.33, 0]);
      b.box(0.05, 0.20, 0.05, PAL.bone, [0.29, 0.23, 0]);
      b.box(0.12, 0.05, 0.05, PAL.bone, [0.24, 0.13, 0]);
      const wisp = b.glow(new THREE.BoxGeometry(0.06, 0.08, 0.06), PAL.bone, 0.3, [0, 0.52, 0]);
      anim = (t) => {
        const s = (t * 0.55) % 1;
        wisp.mesh.position.set(Math.sin(t * 2.1) * 0.04, 0.48 + s * 0.28, 0);
        wisp.mat.opacity = Math.sin(s * Math.PI) * 0.32;
      };
      break;
    }

    case 'energydrink': {
      b.cyl(0.16, 0.62, PAL.lime, [0, 0.31, 0], undefined, 10);
      b.cyl(0.165, 0.18, PAL.gun1, [0, 0.35, 0], undefined, 10);
      b.cyl(0.168, 0.05, PAL.magenta, [0, 0.35, 0], undefined, 10);
      b.cyl(0.145, 0.035, '#cfd6ea', [0, 0.63, 0], undefined, 10);
      b.box(0.08, 0.02, 0.04, PAL.gun2, [0.02, 0.655, 0]);
      break;
    }

    case 'floppy': {
      const disk = new THREE.Group();
      b.box(0.07, 0.56, 0.54, '#2c5bb8', [0, 0.28, 0], undefined, disk);
      b.box(0.085, 0.18, 0.22, '#cfd6ea', [0, 0.46, -0.02], undefined, disk);
      b.box(0.092, 0.12, 0.07, PAL.gun1, [0, 0.46, 0.03], undefined, disk);
      b.box(0.08, 0.24, 0.36, PAL.bone, [0, 0.16, 0], undefined, disk);
      b.box(0.086, 0.045, 0.34, PAL.red, [0, 0.25, 0], undefined, disk);
      b.box(0.086, 0.025, 0.26, PAL.gun3, [0, 0.15, 0], undefined, disk);
      disk.rotation.set(0, -0.25, 0.12);
      b.group.add(disk);
      break;
    }

    case 'keyboard': {
      const kb = new THREE.Group();
      b.box(0.42, 0.08, 0.62, PAL.gun2, [0, 0.08, 0], [0, 0, 0.34], kb);
      for (let r = 0; r < 3; r++) {
        for (let c = 0; c < 5; c++) {
          const keyCol = r === 0 && c === 0 ? PAL.cyan : r === 2 && c === 4 ? PAL.magenta : PAL.bone;
          b.box(0.075, 0.055, 0.085, keyCol, [-0.11 + r * 0.11, 0.14 + r * 0.038, -0.21 + c * 0.105], [0, 0, 0.34], kb);
        }
      }
      b.group.add(kb);
      break;
    }

    case 'stickynote': {
      b.box(0.46, 0.08, 0.46, '#e6c840', [0, 0.04, 0], [0, 0.12, 0]);
      b.box(0.46, 0.025, 0.46, '#ffe45c', [0.02, 0.105, -0.01], [0.09, -0.06, -0.14]);
      b.box(0.28, 0.015, 0.03, PAL.ink, [0, 0.13, -0.07], [0.09, -0.06, -0.14]);
      b.box(0.22, 0.015, 0.03, PAL.ink, [-0.03, 0.122, 0.02], [0.09, -0.06, -0.14]);
      b.box(0.25, 0.015, 0.03, PAL.ink, [0, 0.115, 0.11], [0.09, -0.06, -0.14]);
      b.cyl(0.055, 0.09, PAL.red, [0.13, 0.16, -0.13], [0.15, 0, -0.2], 8);
      break;
    }

    case 'paperclip': {
      b.cyl(0.16, 0.08, PAL.gun2, [0, 0.04, 0], undefined, 8);
      const wire = '#cfd6ea';
      const clip = new THREE.Group();
      b.box(0.04, 0.52, 0.04, wire, [-0.11, 0.30, 0], undefined, clip);
      b.box(0.26, 0.04, 0.04, wire, [0, 0.56, 0], undefined, clip);
      b.box(0.04, 0.46, 0.04, wire, [0.11, 0.33, 0], undefined, clip);
      b.box(0.17, 0.04, 0.04, wire, [0.025, 0.11, 0], undefined, clip);
      b.box(0.04, 0.33, 0.04, wire, [-0.05, 0.28, 0], undefined, clip);
      b.box(0.11, 0.04, 0.04, wire, [0, 0.44, 0], undefined, clip);
      clip.rotation.set(0.10, -0.35, 0.06);
      b.group.add(clip);
      break;
    }

    case 'cables': {
      const colors = ['#2f6bd8', PAL.amber, PAL.magenta, PAL.lime];
      colors.forEach((c, i) => {
        b.mesh(
          new THREE.TorusGeometry(0.17 + (i % 2) * 0.04, 0.034, 5, 12),
          c,
          [(i - 1.5) * 0.025, 0.14 + i * 0.055, i % 2 ? 0.035 : -0.035],
          [Math.PI / 2 + (i - 1.5) * 0.26, i * 0.65, i % 2 ? 0.35 : -0.25],
        );
      });
      b.box(0.09, 0.06, 0.14, '#d8e4ea', [-0.18, 0.18, 0.18], [0, 0.55, 0.2]);
      b.box(0.09, 0.06, 0.14, '#d8e4ea', [0.19, 0.24, -0.15], [0.2, -0.4, 0]);
      break;
    }

    case 'quantum': {
      b.cyl(0.22, 0.10, PAL.gun2, [0, 0.05, 0], undefined, 8);
      for (const [x, z] of [[-0.17, -0.17], [0.17, -0.17], [-0.17, 0.17], [0.17, 0.17]]) {
        b.cyl(0.024, 0.48, '#d9a74a', [x, 0.30, z], undefined, 6);
      }
      const gimbal = b.mesh(new THREE.TorusGeometry(0.20, 0.026, 5, 12), '#d9a74a', [0, 0.38, 0], [0.5, 0, 0]);
      const core = b.glow(new THREE.OctahedronGeometry(0.14, 0), PAL.cyan, 0.95, [0, 0.38, 0]);
      anim = (t, dt) => {
        core.mesh.rotation.y += dt * 1.9;
        core.mesh.rotation.x = Math.sin(t * 1.6) * 0.35;
        core.mesh.position.y = 0.38 + Math.sin(t * 2.8) * 0.04;
        gimbal.rotation.y -= dt * 1.3;
        gimbal.rotation.z = Math.cos(t * 1.2) * 0.4;
      };
      break;
    }

    case 'botnet': {
      for (let i = 0; i < 3; i++) {
        const y = 0.07 + i * 0.13;
        b.box(0.42, 0.10, 0.46, i % 2 ? PAL.gun2 : PAL.gun3, [0, y, 0]);
        b.led(0.035, 0.035, 0.05, PAL.lime, [-0.215, y, -0.12 + i * 0.06]);
        b.led(0.035, 0.035, 0.05, PAL.cyan, [-0.215, y, 0.10 - i * 0.05]);
      }
      // 3-antenna cluster
      b.cyl(0.02, 0.32, '#cfd6ea', [0.11, 0.54, -0.13], [-0.16, 0, -0.12], 6);
      b.cyl(0.02, 0.38, '#cfd6ea', [0, 0.57, 0], [0, 0, 0], 6);
      b.cyl(0.02, 0.30, '#cfd6ea', [-0.11, 0.53, 0.13], [0.16, 0, 0.14], 6);
      const tip = b.glow(new THREE.OctahedronGeometry(0.05, 0), PAL.lime, 0.9, [0, 0.77, 0]);
      anim = (t) => { tip.mat.opacity = 0.4 + 0.55 * Math.abs(Math.sin(t * 4.5)); };
      break;
    }

    case 'overclock': {
      b.box(0.36, 0.06, 0.50, '#d9a74a', [0, 0.03, 0]);
      b.box(0.34, 0.14, 0.48, PAL.gun2, [0, 0.13, 0]);
      // Row of anodized heatsink fins
      for (let i = 0; i < 5; i++) {
        b.box(0.36, 0.32, 0.05, i % 2 ? '#c7365e' : PAL.amber, [0, 0.36, -0.18 + i * 0.09]);
      }
      const bar = b.led(0.06, 0.05, 0.42, PAL.amber, [-0.185, 0.24, 0]);
      anim = (t) => { bar.color.set(Math.sin(t * 7.5) > 0 ? PAL.amber : PAL.magenta); };
      break;
    }

    case 'memleak': {
      b.box(0.08, 0.05, 0.52, '#ffd27a', [0, 0.025, 0]);
      b.box(0.08, 0.44, 0.54, '#2f7a4a', [0, 0.26, 0]);
      for (let i = 0; i < 3; i++) {
        b.box(0.11, 0.14, 0.11, PAL.gun1, [0, 0.27, -0.16 + i * 0.16]);
      }
      const pool = b.glow(new THREE.BoxGeometry(0.14, 0.035, 0.18), PAL.lime, 0.75, [-0.12, 0.025, 0.06]);
      const drop = b.glow(new THREE.BoxGeometry(0.06, 0.07, 0.06), PAL.cyan, 0.9, [-0.11, 0.32, -0.05]);
      anim = (t) => {
        const p = (t * 0.95) % 1;
        drop.mesh.position.y = 0.38 - p * 0.33;
        pool.mesh.scale.setScalar(0.88 + Math.sin(t * 3.8) * 0.14);
      };
      break;
    }

    default: {
      const spec = CARTRIDGE_SPECS[id] ?? { shape: 'block', body: PAL.gun3, trim: PAL.cyan, led: PAL.cyan };
      anim = buildCartridge(b, spec);
      break;
    }
  }

  // Edition overlay halo (drawn on GLOW_LAYER so outlines never clutter the aura).
  const edAnim = edition ? addEditionHalo(b, edition) : undefined;
  const combined: AnimFn | undefined = anim && edAnim
    ? (t, dt) => { anim!(t, dt); edAnim(t, dt); }
    : (anim ?? edAnim);

  return { group: b.group, disposables: b.disposables, anim: combined };
}

function addEditionHalo(b: ArtifactBuilder, edition: string): AnimFn | undefined {
  switch (edition) {
    case 'encrypted': {
      b.glow(new THREE.BoxGeometry(0.56, 0.03, 0.56), PAL.cyan, 0.45, [0, 0.02, 0]);
      const ring = b.glow(new THREE.TorusGeometry(0.28, 0.02, 5, 16), PAL.cyan, 0.78, [0, 0.28, 0], [Math.PI / 2, 0, 0]);
      return (t) => {
        ring.mesh.position.y = 0.26 + Math.sin(t * 2.8) * 0.05;
        ring.mat.opacity = 0.55 + 0.25 * Math.sin(t * 3.4);
      };
    }
    case 'overclocked': {
      const base = b.glow(new THREE.BoxGeometry(0.56, 0.035, 0.56), PAL.amber, 0.48, [0, 0.02, 0]);
      const finL = b.glow(new THREE.BoxGeometry(0.035, 0.34, 0.40), PAL.amber, 0.52, [-0.27, 0.20, 0]);
      const finR = b.glow(new THREE.BoxGeometry(0.035, 0.34, 0.40), '#ff7a2e', 0.52, [0.27, 0.20, 0]);
      return (t) => {
        const w = 0.5 + 0.5 * Math.sin(t * 6.0);
        base.mat.opacity = 0.34 + w * 0.26;
        finL.mat.opacity = 0.36 + w * 0.34;
        finR.mat.opacity = 0.36 + (1 - w) * 0.34;
      };
    }
    case 'prismatic': {
      const pad = b.glow(new THREE.BoxGeometry(0.56, 0.03, 0.56), PAL.violet, 0.50, [0, 0.02, 0]);
      const r1 = b.glow(new THREE.TorusGeometry(0.30, 0.022, 5, 16), PAL.violet, 0.80, [0, 0.30, 0], [Math.PI / 2 + 0.35, 0, 0]);
      const r2 = b.glow(new THREE.TorusGeometry(0.30, 0.018, 5, 16), PAL.cyan, 0.72, [0, 0.30, 0], [Math.PI / 2 - 0.35, 0, 0]);
      return (t, dt) => {
        pad.mat.color.setHSL((t * 0.34) % 1, 0.92, 0.62);
        r1.mat.color.setHSL((t * 0.34 + 0.33) % 1, 0.95, 0.66);
        r2.mat.color.setHSL((t * 0.34 + 0.66) % 1, 0.95, 0.66);
        r1.mesh.rotation.z += dt * 1.3;
        r2.mesh.rotation.z -= dt * 1.1;
      };
    }
    case 'negative': {
      b.box(0.58, 0.04, 0.58, PAL.void, [0, 0.02, 0]);
      const tmp = new THREE.BoxGeometry(0.52, 0.56, 0.52);
      const edges = b.track(new THREE.EdgesGeometry(tmp));
      tmp.dispose();
      const lineMat = b.track(new THREE.LineBasicMaterial({
        color: '#b482ff',
        transparent: true,
        opacity: 0.86,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }));
      const cage = glowOnly(new THREE.LineSegments(edges, lineMat));
      cage.position.set(0, 0.31, 0);
      b.group.add(cage);
      const inner = b.glow(new THREE.BoxGeometry(0.48, 0.03, 0.48), PAL.violet, 0.46, [0, 0.045, 0]);
      return (t, dt) => {
        cage.rotation.y += dt * 0.85;
        inner.mat.opacity = 0.32 + 0.22 * Math.sin(t * 3.0);
      };
    }
    default:
      return undefined;
  }
}

interface PlacedSlot {
  id: string;
  edition: string | null;
  holder: THREE.Group;
  disposables: Disposable[];
  anim?: AnimFn;
  pop: number;
}

/**
 * Manages the physical artifact objects seated beside the dice tray.
 * Only rebuilds changed slots when `sync` is called.
 */
export class BenchArtifacts {
  readonly group = new THREE.Group();
  private slots: (PlacedSlot | null)[] = SLOTS.map(() => null);
  private padGeo = new THREE.BoxGeometry(0.64, 0.05, 0.64);
  private padMat = toon({ color: PAL.gun2 });
  private accentMat = lit(PAL.cyan);
  private t = 0;

  /** Match the subtle dock-pad indicator strip to the active corp accent. */
  setAccent(color: string): void {
    this.accentMat.color.set(color);
  }

  /** Sync visible 3D bench artifacts to the player's installed artifact ids and editions. */
  sync(ids: readonly string[], editions?: Readonly<Record<string, string>>): void {
    const count = Math.min(ids.length, SLOTS.length);
    for (let i = 0; i < SLOTS.length; i++) {
      const nextId = i < count ? ids[i] : null;
      const nextEd = nextId && editions ? (editions[nextId] ?? null) : null;
      const cur = this.slots[i];
      if (cur && cur.id === nextId && cur.edition === nextEd) continue;
      if (cur) this.clearSlot(i);
      if (!nextId) continue;

      const anchor = SLOTS[i];
      const holder = new THREE.Group();
      holder.position.set(anchor.x, DESK_Y, anchor.z);
      holder.rotation.y = anchor.yaw;

      // Low-profile magnetic desk dock pad under each installed artifact
      const pad = new THREE.Mesh(this.padGeo, this.padMat);
      pad.position.set(0, 0.025, 0);
      pad.castShadow = pad.receiveShadow = true;
      holder.add(pad);

      const pip = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.02, 0.04), this.accentMat);
      pip.position.set(0, 0.055, 0.28);
      holder.add(pip);

      const built = buildArtifactMesh(nextId, nextEd);
      built.group.position.y = 0.05;
      holder.add(built.group);
      this.group.add(holder);

      this.slots[i] = {
        id: nextId,
        edition: nextEd,
        holder,
        disposables: [...built.disposables, pip.geometry],
        anim: built.anim,
        pop: 1,
      };
    }
  }

  private clearSlot(i: number): void {
    const cur = this.slots[i];
    if (!cur) return;
    this.group.remove(cur.holder);
    for (const d of cur.disposables) d.dispose();
    this.slots[i] = null;
  }

  update(dt: number): void {
    this.t += dt;
    for (const slot of this.slots) {
      if (!slot) continue;
      if (slot.pop > 0) {
        slot.pop = Math.max(0, slot.pop - dt * 3.8);
        const k = 1 - slot.pop;
        const bounce = 1 + Math.sin(k * Math.PI) * 0.16 * (1 - k * 0.5);
        slot.holder.scale.setScalar(Math.max(0.01, k * bounce));
      } else {
        slot.holder.scale.setScalar(1);
      }
      slot.anim?.(this.t, dt);
    }
  }

  dispose(): void {
    for (let i = 0; i < this.slots.length; i++) this.clearSlot(i);
    this.padGeo.dispose();
    this.padMat.dispose();
    this.accentMat.dispose();
  }
}
