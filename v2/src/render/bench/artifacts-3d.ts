/**
 * 3D Desk Artifacts: a physical hardware expansion rail mounted beside the
 * right lip of the intrusion rig. Each installed cyberartifact occupies a
 * numbered socket bay as a cel-shaded low-poly prop in exact resolution order,
 * with edition halos (encrypted, overclocked, prismatic, negative) and a
 * physical hop + LED flare whenever it triggers during Execute.
 *
 * Placement clearance (world coordinates, desk at DESK_Y = -0.36):
 *   - Rail footprint: x ∈ [7.12, 7.90], z ∈ [-4.02, +1.33], y ∈ [-0.36, +0.54]
 *   - Dice tray right lip ends at x = 7.00 (0.12 gap, never overlaps interior)
 *   - Multimeter + probes start at x >= 8.21, z ∈ [-3.5, -1.1] (0.31 gap)
 *   - Right sticky note starts at x >= 8.02, z ∈ [0.4, 1.2] (0.12 gap)
 *   - Managed switch sits at z ∈ [-7.0, -5.3] (1.28 gap behind rail)
 *   - Deck I/O module sits at x ∈ [-3.2, +2.4] and uplink cable stays z <= -4.39
 *   - Socket top at y = +0.54 clears the camera sightline over the y = 0.70 lip
 *     so all 8 bays are unoccluded and framed at 16:9 (ndcX ≈ +0.71..+0.89).
 */
import * as THREE from 'three';
import { PAL } from '../palette';
import { DESK_Y } from './bench';
import { glowOnly, lit, toon } from './materials';
import { box, cyl, decal, label, mergeStatic, paint, place, type V3 } from './props';

const MAX_SLOTS = 8;
const RAIL_X = 7.51;
const RAIL_Z_CENTER = -1.345;
const RAIL_LEN = 5.35;
const RAIL_W = 0.78;
const RAIL_H = 0.88;
const SOCKET_TOP_Y = DESK_Y + RAIL_H + 0.02; // +0.54 world Y
const SLOT_Z0 = -3.62;
const SLOT_STEP = 0.65;

interface Disposable {
  dispose(): void;
}

type AnimFn = (t: number, dt: number, pulse: number) => void;

interface BuiltProp {
  group: THREE.Group;
  accent: string;
  anim?: AnimFn;
  disposables: Disposable[];
}

interface EditionFX {
  group: THREE.Group;
  accentOverride?: string;
  anim?: AnimFn;
  disposables: Disposable[];
}

interface SlotState {
  index: number;
  localZ: number;
  ledMat: THREE.MeshBasicMaterial;
  flashMesh: THREE.Mesh;
  flashMat: THREE.MeshBasicMaterial;
  holder: THREE.Group;
  id: string | null;
  edition: string | null;
  accentColor: THREE.Color;
  propGroup: THREE.Group | null;
  editionGroup: THREE.Group | null;
  propAnim: AnimFn | null;
  editionAnim: AnimFn | null;
  disposables: Disposable[];
  pop: number;
  phase: number;
}

/** Lightweight builder context that tracks geometries & custom materials for disposal. */
class PropBuilder {
  readonly group = new THREE.Group();
  readonly disposables: Disposable[] = [];

  add<T extends THREE.Object3D>(obj: T): T {
    this.group.add(obj);
    return obj;
  }

  trackGeo<T extends THREE.BufferGeometry>(geo: T): T {
    this.disposables.push(geo);
    return geo;
  }

  trackMat<T extends THREE.Material>(mat: T): T {
    this.disposables.push(mat);
    return mat;
  }

  box(w: number, h: number, d: number, color: string | THREE.Material, pos: V3 = [0, 0, 0], rot?: V3): THREE.Mesh {
    const m = box(w, h, d, color, pos, rot);
    this.disposables.push(m.geometry);
    this.group.add(m);
    return m;
  }

  cyl(r: number, h: number, color: string | THREE.Material, pos: V3 = [0, 0, 0], rot?: V3, seg = 8, rTop = r): THREE.Mesh {
    const m = cyl(r, h, color, pos, rot, seg, rTop);
    this.disposables.push(m.geometry);
    this.group.add(m);
    return m;
  }

  mesh(geo: THREE.BufferGeometry, mat: THREE.Material, pos: V3 = [0, 0, 0], rot?: V3, cast = true): THREE.Mesh {
    this.disposables.push(geo);
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = cast;
    m.receiveShadow = cast;
    place(m, pos, rot);
    this.group.add(m);
    return m;
  }

  led(w: number, h: number, d: number, color: string, pos: V3, rot?: V3): THREE.MeshBasicMaterial {
    const mat = this.trackMat(lit(color));
    const m = this.mesh(new THREE.BoxGeometry(w, h, d), mat, pos, rot, false);
    m.castShadow = false;
    return mat;
  }

  glowMesh(geo: THREE.BufferGeometry, color: string, opacity: number, pos: V3 = [0, 0, 0], rot?: V3): { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial } {
    const mat = this.trackMat(new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }));
    const m = glowOnly(this.mesh(geo, mat, pos, rot, false));
    return { mesh: m, mat };
  }
}

// ---- Individual procedural 3D hardware builders for all 27 artifacts --------

function buildArtifactProp(id: string): BuiltProp {
  const b = new PropBuilder();
  let accent: string = PAL.cyan;
  let anim: AnimFn | undefined;

  switch (id) {
    // ---- Found Junk (8) -----------------------------------------------------
    case 'floppy': {
      accent = '#4fa3ff';
      const disk = new THREE.Group();
      const body = box(0.06, 0.42, 0.40, '#2c5bb8', [0, 0.21, 0]);
      const shutter = box(0.072, 0.14, 0.16, '#cfd6ea', [0, 0.35, -0.02]);
      const slot = box(0.078, 0.09, 0.05, '#16151f', [0, 0.35, 0.02]);
      const paper = box(0.068, 0.18, 0.28, PAL.bone, [0, 0.12, 0]);
      const stripe = box(0.072, 0.035, 0.26, PAL.red, [0, 0.19, 0]);
      const line = box(0.072, 0.02, 0.20, PAL.gun3, [0, 0.11, 0]);
      for (const m of [body, shutter, slot, paper, stripe, line]) {
        b.trackGeo(m.geometry);
        disk.add(m);
      }
      disk.rotation.set(0, -0.35, 0.12);
      b.add(disk);
      break;
    }

    case 'coffee': {
      accent = '#d49a6a';
      b.cyl(0.16, 0.32, PAL.bone, [0, 0.16, 0], undefined, 10, 0.175);
      b.cyl(0.145, 0.02, '#3a2216', [0, 0.315, 0], undefined, 10);
      // Mug band & handle
      b.cyl(0.172, 0.06, PAL.amber, [0, 0.18, 0], undefined, 10);
      b.box(0.09, 0.035, 0.04, PAL.bone, [0.18, 0.24, 0]);
      b.box(0.035, 0.14, 0.04, PAL.bone, [0.22, 0.17, 0]);
      b.box(0.09, 0.035, 0.04, PAL.bone, [0.18, 0.10, 0]);
      // Rising translucent steam wisps
      const steam1 = b.glowMesh(new THREE.BoxGeometry(0.05, 0.06, 0.05), '#e8e2d0', 0.32, [-0.04, 0.38, 0]);
      const steam2 = b.glowMesh(new THREE.BoxGeometry(0.04, 0.05, 0.04), '#e8e2d0', 0.26, [0.04, 0.44, 0.03]);
      anim = (t) => {
        const s1 = (t * 0.65) % 1;
        const s2 = (t * 0.65 + 0.5) % 1;
        steam1.mesh.position.set(-0.03 + Math.sin(t * 2.4) * 0.03, 0.35 + s1 * 0.26, 0);
        steam1.mat.opacity = Math.sin(s1 * Math.PI) * 0.34;
        steam2.mesh.position.set(0.03 + Math.cos(t * 2.1) * 0.03, 0.35 + s2 * 0.26, 0.02);
        steam2.mat.opacity = Math.sin(s2 * Math.PI) * 0.30;
      };
      break;
    }

    case 'energydrink': {
      accent = PAL.lime;
      b.cyl(0.125, 0.44, PAL.lime, [0, 0.22, 0], undefined, 10);
      b.cyl(0.129, 0.14, PAL.gun1, [0, 0.25, 0], undefined, 10);
      b.cyl(0.131, 0.035, PAL.magenta, [0, 0.25, 0], undefined, 10);
      b.cyl(0.115, 0.025, '#cfd6ea', [0, 0.445, 0], undefined, 10);
      b.box(0.06, 0.015, 0.03, PAL.gun2, [0.02, 0.462, 0]);
      break;
    }

    case 'duck': {
      accent = '#ffd633';
      const g = new THREE.Group();
      const yellow = '#ffd633';
      const parts = [
        box(0.24, 0.16, 0.30, yellow, [0, 0.09, 0]),          // body
        box(0.15, 0.14, 0.15, yellow, [0, 0.23, 0.09]),       // head
        box(0.10, 0.045, 0.09, '#ff7b29', [0, 0.21, 0.19]),   // beak
        box(0.03, 0.03, 0.03, PAL.gun1, [-0.065, 0.26, 0.14]),// left eye
        box(0.03, 0.03, 0.03, PAL.gun1, [0.065, 0.26, 0.14]), // right eye
        box(0.04, 0.09, 0.17, '#f2be1a', [-0.13, 0.11, -0.02]),// wing L
        box(0.04, 0.09, 0.17, '#f2be1a', [0.13, 0.11, -0.02]), // wing R
        box(0.10, 0.08, 0.08, yellow, [0, 0.17, -0.15], [0.45, 0, 0]), // tail
      ];
      for (const m of parts) { b.trackGeo(m.geometry); g.add(m); }
      g.rotation.y = -0.65;
      b.add(g);
      break;
    }

    case 'stickynote': {
      accent = '#ffe45c';
      b.box(0.32, 0.06, 0.32, '#e6c840', [0, 0.03, 0], [0, 0.12, 0]);
      b.box(0.32, 0.02, 0.32, '#ffe45c', [0.01, 0.075, -0.01], [0.08, -0.08, -0.12]);
      b.box(0.20, 0.01, 0.025, PAL.ink, [0, 0.095, -0.05], [0.08, -0.08, -0.12]);
      b.box(0.15, 0.01, 0.025, PAL.ink, [-0.02, 0.09, 0.02], [0.08, -0.08, -0.12]);
      b.box(0.18, 0.01, 0.025, PAL.ink, [0, 0.085, 0.08], [0.08, -0.08, -0.12]);
      // Red pushpin
      b.cyl(0.04, 0.07, PAL.red, [0.09, 0.12, -0.09], [0.15, 0, -0.2], 8);
      break;
    }

    case 'paperclip': {
      accent = '#cfd6ea';
      b.cyl(0.12, 0.08, PAL.gun2, [0, 0.04, 0], undefined, 8);
      const wire = '#cfd6ea';
      const clip = new THREE.Group();
      const segs = [
        box(0.028, 0.38, 0.028, wire, [-0.08, 0.23, 0]),
        box(0.18, 0.028, 0.028, wire, [0, 0.42, 0]),
        box(0.028, 0.34, 0.028, wire, [0.08, 0.25, 0]),
        box(0.12, 0.028, 0.028, wire, [0.02, 0.09, 0]),
        box(0.028, 0.24, 0.028, wire, [-0.035, 0.21, 0]),
        box(0.08, 0.028, 0.028, wire, [0, 0.33, 0]),
      ];
      for (const m of segs) { b.trackGeo(m.geometry); clip.add(m); }
      clip.rotation.set(0.12, -0.5, 0.08);
      b.add(clip);
      break;
    }

    case 'keyboard': {
      accent = PAL.magenta;
      const kb = new THREE.Group();
      const base = box(0.32, 0.06, 0.44, PAL.gun2, [0, 0.05, 0], [0, 0, 0.35]);
      b.trackGeo(base.geometry);
      kb.add(base);
      const cols = [PAL.cyan, PAL.bone, PAL.bone, PAL.bone, PAL.magenta];
      for (let r = 0; r < 3; r++) {
        for (let c = 0; c < 5; c++) {
          const color = r === 0 && c === 0 ? cols[0] : r === 2 && c === 4 ? cols[4] : PAL.bone;
          const k = box(0.055, 0.04, 0.06, color, [-0.08 + r * 0.08, 0.09 + r * 0.03, -0.15 + c * 0.075], [0, 0, 0.35]);
          b.trackGeo(k.geometry);
          kb.add(k);
        }
      }
      kb.rotation.y = -0.25;
      b.add(kb);
      break;
    }

    case 'cables': {
      accent = PAL.amber;
      const colors = ['#2f6bd8', PAL.amber, PAL.magenta, PAL.lime];
      colors.forEach((c, i) => {
        const torus = new THREE.TorusGeometry(0.13 + (i % 2) * 0.03, 0.026, 5, 12);
        b.mesh(torus, paint(c), [(i - 1.5) * 0.02, 0.11 + i * 0.04, (i % 2 ? 0.03 : -0.03)], [Math.PI / 2 + (i - 1.5) * 0.28, i * 0.6, (i % 2 ? 0.35 : -0.25)]);
      });
      b.box(0.07, 0.05, 0.11, '#d8e4ea', [-0.14, 0.14, 0.14], [0, 0.6, 0.2]);
      b.box(0.07, 0.05, 0.11, '#d8e4ea', [0.15, 0.18, -0.12], [0.2, -0.4, 0]);
      break;
    }

    // ---- Tier 1: Hardware Sticks, Probes & Modules (8) ----------------------
    case 'overclock': {
      accent = PAL.magenta;
      // Tall crimson/magenta RAM stick with heatsink fins
      b.box(0.08, 0.05, 0.42, '#ffd27a', [0, 0.025, 0]); // gold edge contacts
      b.box(0.10, 0.34, 0.44, PAL.gun2, [0, 0.21, 0]);
      b.box(0.13, 0.24, 0.42, '#c7365e', [0, 0.23, 0]);
      for (let i = 0; i < 4; i++) {
        b.box(0.14, 0.08, 0.06, PAL.magenta, [0, 0.41, -0.15 + i * 0.10]);
      }
      const ledMat = b.led(0.05, 0.03, 0.34, PAL.amber, [-0.075, 0.35, 0]);
      anim = (t) => {
        ledMat.color.set(Math.sin(t * 8) > 0 ? PAL.amber : PAL.magenta);
      };
      break;
    }

    case 'memleak': {
      accent = PAL.lime;
      // Green PCB DIMM blade with black DRAM chips and glowing cyan/lime drip beads
      b.box(0.06, 0.04, 0.42, '#ffd27a', [0, 0.02, 0]);
      b.box(0.06, 0.34, 0.44, '#2f7a4a', [0, 0.20, 0]);
      for (let i = 0; i < 3; i++) {
        b.box(0.09, 0.12, 0.09, PAL.gun1, [0, 0.20, -0.13 + i * 0.13]);
      }
      // Leaking glowing droplets pooling at the base
      const d1 = b.glowMesh(new THREE.BoxGeometry(0.07, 0.04, 0.07), PAL.lime, 0.8, [-0.09, 0.03, 0.08]);
      const d2 = b.glowMesh(new THREE.BoxGeometry(0.05, 0.05, 0.05), PAL.cyan, 0.85, [-0.08, 0.18, -0.06]);
      anim = (t) => {
        const drop = (t * 0.9) % 1;
        d2.mesh.position.y = 0.28 - drop * 0.24;
        d1.mesh.scale.setScalar(0.9 + Math.sin(t * 4) * 0.15);
      };
      break;
    }

    case 'cache': {
      accent = PAL.amber;
      // Chunky dual-stack SRAM heatsink cartridge with gold trim
      b.box(0.32, 0.12, 0.40, PAL.gun2, [0, 0.06, 0]);
      b.box(0.28, 0.10, 0.36, '#d9a74a', [0, 0.17, 0]);
      b.box(0.24, 0.10, 0.32, PAL.gun3, [0, 0.27, 0]);
      b.box(0.20, 0.06, 0.28, '#ffd27a', [0, 0.35, 0]);
      b.led(0.03, 0.04, 0.26, PAL.amber, [-0.155, 0.17, 0]);
      break;
    }

    case 'sniffer': {
      accent = PAL.cyan;
      // Handheld RF packet analyzer with dual angled whip antennas
      b.box(0.24, 0.26, 0.32, PAL.gun3, [0, 0.13, 0]);
      b.box(0.03, 0.14, 0.22, PAL.gun1, [-0.125, 0.16, 0]);
      b.led(0.02, 0.08, 0.16, PAL.cyan, [-0.135, 0.16, 0]);
      b.cyl(0.018, 0.34, '#cfd6ea', [0.06, 0.38, -0.09], [-0.22, 0, -0.15], 6);
      b.cyl(0.018, 0.28, '#cfd6ea', [0.06, 0.35, 0.09], [0.22, 0, -0.15], 6);
      const tip = b.glowMesh(new THREE.OctahedronGeometry(0.04, 0), PAL.cyan, 0.85, [0.10, 0.54, -0.14]);
      anim = (t) => {
        tip.mat.opacity = 0.45 + 0.45 * Math.abs(Math.sin(t * 4.5));
      };
      break;
    }

    case 'parity': {
      accent = PAL.cyan;
      // Balanced twin-tower logic bridge (cyan vs magenta channels)
      b.box(0.30, 0.07, 0.42, PAL.gun2, [0, 0.035, 0]);
      b.box(0.14, 0.30, 0.13, '#2f6bd8', [0, 0.21, -0.11]);
      b.box(0.14, 0.30, 0.13, '#b8326a', [0, 0.21, 0.11]);
      b.box(0.10, 0.06, 0.34, PAL.gun3, [0, 0.36, 0]);
      b.led(0.05, 0.05, 0.08, PAL.cyan, [-0.075, 0.24, -0.11]);
      b.led(0.05, 0.05, 0.08, PAL.magenta, [-0.075, 0.24, 0.11]);
      break;
    }

    case 'brute': {
      accent = PAL.red;
      // Heavy industrial gunmetal key-cracker block with warning bar & dial
      b.box(0.34, 0.32, 0.38, PAL.gun2, [0, 0.16, 0]);
      b.box(0.36, 0.06, 0.40, PAL.red, [0, 0.26, 0]);
      b.cyl(0.08, 0.06, '#8f8aa0', [0, 0.35, 0], undefined, 8);
      b.led(0.03, 0.04, 0.22, PAL.amber, [-0.175, 0.14, 0]);
      b.led(0.03, 0.04, 0.22, PAL.red, [-0.175, 0.07, 0]);
      break;
    }

    case 'trojan': {
      accent = PAL.red;
      // Sleek obsidian wedge cartridge with brass trim & glowing red inner slit
      b.box(0.28, 0.34, 0.36, PAL.gun1, [0, 0.17, 0]);
      b.box(0.30, 0.05, 0.38, '#d9a74a', [0, 0.34, 0]);
      b.box(0.30, 0.05, 0.38, '#d9a74a', [0, 0.03, 0]);
      const slit = b.glowMesh(new THREE.BoxGeometry(0.31, 0.055, 0.26), PAL.red, 0.9, [0, 0.20, 0]);
      anim = (t) => {
        slit.mat.opacity = 0.55 + 0.4 * Math.sin(t * 3.5);
      };
      break;
    }

    case 'hash': {
      accent = PAL.violet;
      // Twin colliding tilted prism cubes with glowing spark seam
      b.box(0.20, 0.20, 0.20, '#3a3768', [-0.04, 0.16, -0.08], [0.4, 0.5, 0.3]);
      b.box(0.20, 0.20, 0.20, '#2a5a78', [0.04, 0.24, 0.07], [-0.35, -0.4, 0.45]);
      const seam = b.glowMesh(new THREE.OctahedronGeometry(0.09, 0), PAL.cyan, 0.85, [0, 0.20, 0]);
      anim = (t) => {
        seam.mesh.rotation.y = t * 2.5;
        seam.mesh.scale.setScalar(0.85 + 0.22 * Math.sin(t * 6));
      };
      break;
    }

    // ---- Tier 2: Rigs, Blades & Protocol Modules (7) ------------------------
    case 'miner': {
      accent = PAL.amber;
      // Mini ASIC miner box with spinning gold cooling fan
      b.box(0.32, 0.32, 0.36, PAL.gun3, [0, 0.16, 0]);
      b.box(0.34, 0.05, 0.38, '#d9a74a', [0, 0.32, 0]);
      b.cyl(0.11, 0.04, PAL.gun1, [-0.16, 0.16, 0], [0, 0, Math.PI / 2], 10);
      const fan = new THREE.Group();
      fan.position.set(-0.185, 0.16, 0);
      const blade1 = box(0.015, 0.18, 0.045, PAL.amber, [0, 0, 0]);
      const blade2 = box(0.015, 0.045, 0.18, PAL.amber, [0, 0, 0]);
      b.trackGeo(blade1.geometry);
      b.trackGeo(blade2.geometry);
      fan.add(blade1, blade2);
      b.add(fan);
      b.led(0.04, 0.04, 0.04, PAL.lime, [-0.165, 0.28, 0.12]);
      anim = (_t, dt, pop) => {
        fan.rotation.x += dt * (6 + pop * 18);
      };
      break;
    }

    case 'botnet': {
      accent = PAL.lime;
      // 3 stacked mini server blades with blinking node LEDs and stub antennas
      for (let i = 0; i < 3; i++) {
        const y = 0.06 + i * 0.11;
        b.box(0.32, 0.085, 0.40, i % 2 ? PAL.gun2 : PAL.gun3, [0, y, 0]);
        b.led(0.025, 0.03, 0.04, PAL.lime, [-0.165, y, -0.12 + i * 0.05]);
        b.led(0.025, 0.03, 0.04, PAL.cyan, [-0.165, y, 0.08 - i * 0.04]);
      }
      b.cyl(0.015, 0.16, '#cfd6ea', [0.09, 0.40, -0.12], undefined, 6);
      b.cyl(0.015, 0.16, '#cfd6ea', [0.09, 0.40, 0.12], undefined, 6);
      break;
    }

    case 'sequence': {
      accent = PAL.cyan;
      // 4 ascending stair-stepped logic columns (like a 4-card straight!)
      b.box(0.28, 0.05, 0.44, PAL.gun2, [0, 0.025, 0]);
      const stepColors = [PAL.cyan, '#5fd6ff', PAL.amber, PAL.magenta];
      for (let i = 0; i < 4; i++) {
        const h = 0.12 + i * 0.095;
        const z = -0.15 + i * 0.10;
        b.box(0.16, h, 0.075, PAL.gun3, [0, 0.05 + h / 2, z]);
        b.led(0.165, 0.035, 0.08, stepColors[i], [0, 0.06 + h, z]);
      }
      break;
    }

    case 'zeroday': {
      accent = PAL.red;
      // Armored black exploit cartridge with jagged glowing red/cyan crystal shard
      b.box(0.28, 0.16, 0.34, PAL.gun1, [0, 0.08, 0]);
      b.box(0.30, 0.04, 0.36, PAL.gun3, [0, 0.16, 0]);
      const shard = b.glowMesh(new THREE.OctahedronGeometry(0.13, 0), PAL.red, 0.92, [0, 0.31, 0], [0.2, 0.4, -0.25]);
      shard.mesh.scale.set(0.65, 1.55, 0.65);
      const core = b.glowMesh(new THREE.OctahedronGeometry(0.07, 0), PAL.cyan, 0.9, [0, 0.31, 0]);
      anim = (t) => {
        shard.mesh.rotation.y = t * 1.4;
        core.mesh.rotation.y = -t * 2.2;
      };
      break;
    }

    case 'recursive': {
      accent = PAL.violet;
      // Glowing fiber-optic torus loop mounted upright on a dark PCB pedestal
      b.box(0.28, 0.08, 0.34, PAL.gun2, [0, 0.04, 0]);
      const ring = b.glowMesh(new THREE.TorusGeometry(0.15, 0.038, 6, 14), PAL.violet, 0.92, [0, 0.27, 0], [0, Math.PI / 2, 0]);
      const inner = b.glowMesh(new THREE.TorusGeometry(0.09, 0.02, 5, 12), PAL.cyan, 0.85, [0, 0.27, 0], [0, Math.PI / 2, 0]);
      anim = (t) => {
        ring.mesh.rotation.y = Math.PI / 2 + Math.sin(t * 1.4) * 0.35;
        inner.mesh.rotation.x = t * 2.4;
      };
      break;
    }

    case 'ghost': {
      accent = '#9cf5ff';
      // Frosted translucent stealth hardware dongle with spectral cyan slit
      const shellMat = b.trackMat(toon({ color: '#c4f4ff', transparent: true, opacity: 0.72 }));
      b.mesh(new THREE.BoxGeometry(0.24, 0.36, 0.28), shellMat, [0, 0.19, 0]);
      b.box(0.16, 0.06, 0.18, '#cfd6ea', [0, 0.03, 0]);
      const eye = b.glowMesh(new THREE.BoxGeometry(0.26, 0.05, 0.18), PAL.cyan, 0.9, [0, 0.26, 0]);
      anim = (t) => {
        eye.mat.opacity = 0.5 + 0.45 * Math.sin(t * 2.8);
      };
      break;
    }

    case 'blockchain': {
      accent = PAL.violet;
      // Diagonal interlocking chain of 3 tilted gold-rimmed ledger cubes
      for (let i = 0; i < 3; i++) {
        const y = 0.10 + i * 0.14;
        const z = -0.09 + i * 0.09;
        b.box(0.16, 0.14, 0.16, PAL.gun2, [0, y, z], [0.25, 0.65 + i * 0.4, 0.2]);
        b.glowMesh(new THREE.BoxGeometry(0.175, 0.03, 0.175), i === 1 ? PAL.amber : PAL.violet, 0.85, [0, y, z], [0.25, 0.65 + i * 0.4, 0.2]);
      }
      break;
    }

    // ---- Tier 3: Exotic Cores (4) -------------------------------------------
    case 'quantum': {
      accent = PAL.cyan;
      // Floating glowing octahedron crystal inside a brass/steel gimbal ring cage
      b.cyl(0.17, 0.08, PAL.gun2, [0, 0.04, 0], undefined, 8);
      for (const [x, z] of [[-0.13, -0.13], [0.13, -0.13], [-0.13, 0.13], [0.13, 0.13]]) {
        b.cyl(0.018, 0.38, '#d9a74a', [x, 0.24, z], undefined, 6);
      }
      const gimbal = b.mesh(new THREE.TorusGeometry(0.15, 0.02, 5, 12), paint('#d9a74a'), [0, 0.30, 0], [0.5, 0, 0]);
      const crystal = b.glowMesh(new THREE.OctahedronGeometry(0.11, 0), PAL.cyan, 0.95, [0, 0.30, 0]);
      anim = (t, dt, pop) => {
        crystal.mesh.rotation.y += dt * (1.8 + pop * 8);
        crystal.mesh.rotation.x = Math.sin(t * 1.7) * 0.35;
        crystal.mesh.position.y = 0.30 + Math.sin(t * 3.0) * 0.035;
        gimbal.rotation.y -= dt * (1.2 + pop * 5);
        gimbal.rotation.z = Math.cos(t * 1.3) * 0.4;
      };
      break;
    }

    case 'kernel': {
      accent = PAL.red;
      // Stark crimson/black panic tower with glowing mini BSOD/panic screen
      b.box(0.28, 0.42, 0.36, PAL.gun1, [0, 0.21, 0]);
      b.box(0.30, 0.06, 0.38, PAL.red, [0, 0.42, 0]);
      b.box(0.30, 0.05, 0.38, PAL.amber, [0, 0.04, 0]);
      const screen = b.led(0.025, 0.16, 0.24, '#2f6bd8', [-0.145, 0.24, 0]);
      anim = (t) => {
        screen.color.set(Math.sin(t * 7) > -0.6 ? '#2f6bd8' : PAL.red);
      };
      break;
    }

    case 'singularity': {
      accent = PAL.magenta;
      // Pitch-black floating void sphere ringed by spinning violet/magenta accretion halo
      b.cyl(0.16, 0.09, PAL.gun2, [0, 0.045, 0], undefined, 8, 0.11);
      const voidCore = b.mesh(new THREE.OctahedronGeometry(0.105, 1), paint(PAL.void), [0, 0.31, 0]);
      const halo = b.glowMesh(new THREE.TorusGeometry(0.185, 0.026, 6, 16), PAL.violet, 0.92, [0, 0.31, 0], [1.15, 0.3, 0]);
      const inner = b.glowMesh(new THREE.TorusGeometry(0.14, 0.016, 5, 14), PAL.magenta, 0.9, [0, 0.31, 0], [1.15, 0.3, 0]);
      anim = (t, dt, pop) => {
        voidCore.rotation.y += dt * (1.2 + pop * 6);
        voidCore.position.y = 0.31 + Math.sin(t * 2.4) * 0.025;
        halo.mesh.rotation.z += dt * (2.2 + pop * 10);
        halo.mesh.position.y = voidCore.position.y;
        inner.mesh.rotation.z -= dt * (3.1 + pop * 12);
        inner.mesh.position.y = voidCore.position.y;
      };
      break;
    }

    case 'moore': {
      accent = '#ffd27a';
      // Golden multi-tier silicon wafer tower with glowing cyan die grid
      b.box(0.32, 0.06, 0.38, PAL.gun2, [0, 0.03, 0]);
      b.box(0.28, 0.05, 0.32, '#d9a74a', [0, 0.14, 0]);
      b.box(0.22, 0.05, 0.26, '#ffd27a', [0, 0.26, 0]);
      b.box(0.16, 0.04, 0.20, '#2c5bb8', [0, 0.37, 0]);
      for (const [x, z] of [[-0.10, -0.10], [0.10, -0.10], [-0.10, 0.10], [0.10, 0.10]]) {
        b.cyl(0.015, 0.32, '#ffd27a', [x, 0.21, z], undefined, 6);
      }
      b.led(0.11, 0.02, 0.14, PAL.cyan, [0, 0.395, 0]);
      break;
    }

    // ---- Fallback for any unknown / future artifact id ----------------------
    default: {
      accent = PAL.cyan;
      b.box(0.26, 0.30, 0.34, PAL.gun3, [0, 0.15, 0]);
      b.box(0.28, 0.04, 0.36, '#ffd27a', [0, 0.02, 0]);
      b.led(0.03, 0.06, 0.18, PAL.cyan, [-0.135, 0.18, 0]);
      break;
    }
  }

  return { group: b.group, accent, anim, disposables: b.disposables };
}

// ---- Edition visual overlays (GLOW_LAYER so outlines never muddy them) ------

function buildEditionFX(edition: string): EditionFX | null {
  const b = new PropBuilder();

  switch (edition) {
    case 'encrypted': {
      // Cyan glowing base trim + floating subtle ring
      b.glowMesh(new THREE.BoxGeometry(0.46, 0.03, 0.46), PAL.cyan, 0.45, [0, 0.015, 0]);
      const ring = b.glowMesh(new THREE.TorusGeometry(0.23, 0.016, 5, 16), PAL.cyan, 0.78, [0, 0.22, 0], [Math.PI / 2, 0, 0]);
      return {
        group: b.group,
        accentOverride: PAL.cyan,
        disposables: b.disposables,
        anim: (t) => {
          ring.mesh.position.y = 0.20 + Math.sin(t * 2.8) * 0.04;
          ring.mat.opacity = 0.55 + 0.25 * Math.sin(t * 3.5);
        },
      };
    }

    case 'overclocked': {
      // Magenta/amber thermal heat-sink glow fins & base pulse
      const base = b.glowMesh(new THREE.BoxGeometry(0.46, 0.035, 0.46), PAL.magenta, 0.45, [0, 0.018, 0]);
      const finL = b.glowMesh(new THREE.BoxGeometry(0.03, 0.28, 0.36), PAL.amber, 0.55, [-0.22, 0.16, 0]);
      const finR = b.glowMesh(new THREE.BoxGeometry(0.03, 0.28, 0.36), PAL.magenta, 0.55, [0.22, 0.16, 0]);
      return {
        group: b.group,
        accentOverride: PAL.magenta,
        disposables: b.disposables,
        anim: (t) => {
          const w = 0.5 + 0.5 * Math.sin(t * 6.5);
          base.mat.opacity = 0.32 + w * 0.28;
          finL.mat.opacity = 0.38 + w * 0.35;
          finR.mat.opacity = 0.38 + (1 - w) * 0.35;
        },
      };
    }

    case 'prismatic': {
      // Animated shifting iridescent dual halo + base shimmer
      const pad = b.glowMesh(new THREE.BoxGeometry(0.46, 0.03, 0.46), '#ffffff', 0.48, [0, 0.015, 0]);
      const r1 = b.glowMesh(new THREE.TorusGeometry(0.24, 0.018, 5, 16), '#ffffff', 0.8, [0, 0.24, 0], [Math.PI / 2 + 0.35, 0, 0]);
      const r2 = b.glowMesh(new THREE.TorusGeometry(0.24, 0.016, 5, 16), '#ffffff', 0.72, [0, 0.24, 0], [Math.PI / 2 - 0.35, 0, 0]);
      return {
        group: b.group,
        accentOverride: '#ffffff',
        disposables: b.disposables,
        anim: (t, dt) => {
          const h1 = (t * 0.38) % 1;
          const h2 = (t * 0.38 + 0.33) % 1;
          const h3 = (t * 0.38 + 0.66) % 1;
          pad.mat.color.setHSL(h1, 0.95, 0.62);
          r1.mat.color.setHSL(h2, 0.95, 0.65);
          r2.mat.color.setHSL(h3, 0.95, 0.65);
          r1.mesh.rotation.z += dt * 1.4;
          r2.mesh.rotation.z -= dt * 1.1;
        },
      };
    }

    case 'negative': {
      // Inverted dark plinth + rotating violet wireframe halo
      b.box(0.46, 0.035, 0.46, PAL.void, [0, 0.018, 0]);
      const boxGeo = new THREE.BoxGeometry(0.42, 0.44, 0.42);
      const edges = b.trackGeo(new THREE.EdgesGeometry(boxGeo));
      boxGeo.dispose();
      const lineMat = b.trackMat(new THREE.LineBasicMaterial({
        color: '#b482ff',
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }));
      const cage = glowOnly(new THREE.LineSegments(edges, lineMat));
      cage.position.set(0, 0.25, 0);
      b.add(cage);
      const inner = b.glowMesh(new THREE.BoxGeometry(0.40, 0.03, 0.40), PAL.violet, 0.42, [0, 0.038, 0]);
      return {
        group: b.group,
        accentOverride: PAL.violet,
        disposables: b.disposables,
        anim: (t, dt) => {
          cage.rotation.y += dt * 0.9;
          inner.mat.opacity = 0.3 + 0.2 * Math.sin(t * 3.2);
        },
      };
    }

    default:
      return null;
  }
}

// ---- ArtifactShelf ----------------------------------------------------------

const IDLE_LED_COLOR = new THREE.Color('#2d2a3d');
const WHITE = new THREE.Color('#ffffff');

export class ArtifactShelf {
  readonly root = new THREE.Group();
  private slots: SlotState[] = [];
  private railAccentMat: THREE.MeshBasicMaterial;
  private railAccentColor = new THREE.Color(PAL.cyan);
  private lastSignature = '';
  private t = 0;

  constructor() {
    this.root.position.set(RAIL_X, DESK_Y, RAIL_Z_CENTER);

    // ---- Static hardware expansion dock rail --------------------------------
    const chassis = new THREE.Group();
    // Main stepped gunmetal body resting cleanly on the workbench
    chassis.add(box(RAIL_W, RAIL_H, RAIL_LEN, PAL.gun2, [0, RAIL_H / 2, 0]));
    chassis.add(box(RAIL_W + 0.04, 0.14, RAIL_LEN + 0.06, PAL.gun1, [0, 0.07, 0]));
    chassis.add(box(RAIL_W - 0.04, 0.04, RAIL_LEN - 0.04, PAL.gun3, [0, RAIL_H + 0.01, 0]));
    // Copper power bus rail along the inner (-x) face
    chassis.add(box(0.03, 0.05, RAIL_LEN - 0.24, '#d9a74a', [-RAIL_W / 2 - 0.005, RAIL_H - 0.14, 0]));
    // Two docking tabs on the inner (-x) side stopping short of tray lip x = 7.00
    for (const tz of [-1.8, 1.4]) {
      chassis.add(box(0.08, 0.16, 0.34, PAL.gun1, [-RAIL_W / 2 - 0.04, 0.16, tz]));
    }
    // 8 recessed socket beds + gold edge pin strips
    for (let i = 0; i < MAX_SLOTS; i++) {
      const lz = SLOT_Z0 + i * SLOT_STEP - RAIL_Z_CENTER;
      chassis.add(box(0.54, 0.03, 0.52, PAL.gun1, [0.04, RAIL_H + 0.025, lz]));
      chassis.add(box(0.05, 0.015, 0.38, '#ffd27a', [0.25, RAIL_H + 0.04, lz]));
    }
    mergeStatic(chassis, true);
    this.root.add(chassis);

    // Front bay legend decal facing the player camera
    this.root.add(decal(0.68, 0.13, label('BAY 01-08', PAL.bone, PAL.gun1), [0, RAIL_H - 0.14, RAIL_LEN / 2 + 0.006]));

    // Front power-bus accent strip (can be tinted by CorpVisualTheme)
    this.railAccentMat = lit(PAL.cyan);
    const accentStrip = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.04, 0.02), this.railAccentMat);
    accentStrip.position.set(0, RAIL_H - 0.30, RAIL_LEN / 2 + 0.008);
    this.root.add(accentStrip);

    // ---- 8 interactive bay slots --------------------------------------------
    for (let i = 0; i < MAX_SLOTS; i++) {
      const localZ = SLOT_Z0 + i * SLOT_STEP - RAIL_Z_CENTER;
      const ledMat = lit('#2d2a3d');
      const led = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.04, 0.14), ledMat);
      led.position.set(-RAIL_W / 2 + 0.05, RAIL_H + 0.035, localZ);
      this.root.add(led);

      const flashMat = new THREE.MeshBasicMaterial({
        color: '#ffffff',
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const flashMesh = glowOnly(new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.56, 0.56), flashMat));
      flashMesh.position.set(0.02, RAIL_H + 0.30, localZ);
      flashMesh.visible = false;
      this.root.add(flashMesh);

      const holder = new THREE.Group();
      holder.position.set(0.02, SOCKET_TOP_Y - DESK_Y, localZ);
      this.root.add(holder);

      this.slots.push({
        index: i,
        localZ,
        ledMat,
        flashMesh,
        flashMat,
        holder,
        id: null,
        edition: null,
        accentColor: new THREE.Color(PAL.cyan),
        propGroup: null,
        editionGroup: null,
        propAnim: null,
        editionAnim: null,
        disposables: [],
        pop: 0,
        phase: i * 0.73,
      });
    }
  }

  /** Optional hook so WorldScene can tint the shelf's bus accent to the active corp theme. */
  setAccent(color: string): void {
    this.railAccentColor.set(color);
    this.railAccentMat.color.copy(this.railAccentColor);
  }

  /**
   * Synchronize the up-to-8 physical 3D props on the rail in the exact order
   * of `artifacts`, applying any edition visual treatments from `editions`.
   */
  sync(artifacts: readonly string[], editions: Readonly<Record<string, string>>): void {
    const visible = artifacts.slice(0, MAX_SLOTS);
    const sig = visible.map(id => `${id}:${editions[id] ?? ''}`).join('|');
    if (sig === this.lastSignature) return;
    this.lastSignature = sig;

    for (let i = 0; i < MAX_SLOTS; i++) {
      const slot = this.slots[i];
      const nextId = visible[i] ?? null;
      const nextEd = nextId ? (editions[nextId] ?? null) : null;
      if (slot.id === nextId && slot.edition === nextEd) continue;

      this.clearSlot(slot);
      if (!nextId) continue;

      const built = buildArtifactProp(nextId);
      slot.holder.add(built.group);
      slot.propGroup = built.group;
      slot.propAnim = built.anim ?? null;
      slot.disposables.push(...built.disposables);
      slot.accentColor.set(built.accent);

      if (nextEd) {
        const fx = buildEditionFX(nextEd);
        if (fx) {
          slot.holder.add(fx.group);
          slot.editionGroup = fx.group;
          slot.editionAnim = fx.anim ?? null;
          slot.disposables.push(...fx.disposables);
          if (fx.accentOverride) slot.accentColor.set(fx.accentOverride);
        }
      }

      slot.id = nextId;
      slot.edition = nextEd;
      slot.flashMat.color.copy(slot.accentColor);
      slot.ledMat.color.copy(slot.accentColor);
    }
  }

  /** Make the matching artifact physically hop and flare its LED/glow on Execute trigger. */
  pulse(id: string): void {
    for (const slot of this.slots) {
      if (slot.id === id) {
        slot.pop = 1;
      }
    }
  }

  /** Populate `out` with the world-space origin of an artifact prop (for flights/particles). */
  worldPosOf(id: string, out: THREE.Vector3): boolean {
    const slot = this.slots.find(s => s.id === id);
    if (!slot) return false;
    this.root.updateMatrixWorld(true);
    slot.holder.getWorldPosition(out);
    out.y += 0.30;
    return true;
  }

  /** Advance idle animations, prismatic shimmer, LEDs, and pulse hop decay. */
  update(dt: number): void {
    const step = Math.min(dt, 0.1);
    this.t += step;
    const baseLocalY = SOCKET_TOP_Y - DESK_Y;

    for (const slot of this.slots) {
      if (!slot.id) {
        // Quiet standby pulse on empty socket bays
        const dim = 0.55 + 0.25 * Math.sin(this.t * 1.4 + slot.phase);
        slot.ledMat.color.copy(IDLE_LED_COLOR).multiplyScalar(dim);
        slot.flashMesh.visible = false;
        continue;
      }

      if (slot.pop > 0) {
        slot.pop = Math.max(0, slot.pop - step * 2.8);
      }
      const p = slot.pop;
      const arc = Math.sin(p * Math.PI);

      // Physical hop, squash-and-stretch, and inward kick
      slot.holder.position.y = baseLocalY + arc * 0.30;
      slot.holder.scale.set(1 - arc * 0.06, 1 + arc * 0.18, 1 - arc * 0.06);
      slot.holder.rotation.z = arc * 0.14;

      // Additive glow flash burst
      if (p > 0.01) {
        slot.flashMesh.visible = true;
        slot.flashMat.opacity = arc * 0.58;
        slot.flashMesh.scale.setScalar(0.95 + (1 - p) * 0.35);
      } else {
        slot.flashMesh.visible = false;
      }

      // Bay LED: prismatic cycles hue, others shimmer gently and flare white on pulse
      if (slot.edition === 'prismatic') {
        slot.accentColor.setHSL((this.t * 0.38 + slot.index * 0.1) % 1, 0.95, 0.65);
        slot.flashMat.color.copy(slot.accentColor);
      }
      const shimmer = 0.82 + 0.18 * Math.sin(this.t * 3.6 + slot.phase);
      slot.ledMat.color.copy(slot.accentColor).multiplyScalar(shimmer);
      if (p > 0.02) {
        slot.ledMat.color.lerp(WHITE, Math.min(1, arc * 1.1));
      }

      slot.propAnim?.(this.t, step, p);
      slot.editionAnim?.(this.t, step, p);
    }
  }

  dispose(): void {
    for (const slot of this.slots) {
      this.clearSlot(slot);
      slot.ledMat.dispose();
      slot.flashMesh.geometry.dispose();
      slot.flashMat.dispose();
    }
    this.railAccentMat.dispose();
    this.root.traverse(o => {
      const m = o as THREE.Mesh;
      if (m.isMesh && m.geometry) m.geometry.dispose();
    });
  }

  private clearSlot(slot: SlotState): void {
    if (slot.propGroup) slot.holder.remove(slot.propGroup);
    if (slot.editionGroup) slot.holder.remove(slot.editionGroup);
    for (const d of slot.disposables) d.dispose();
    slot.disposables.length = 0;
    slot.propGroup = null;
    slot.editionGroup = null;
    slot.propAnim = null;
    slot.editionAnim = null;
    slot.id = null;
    slot.edition = null;
    slot.pop = 0;
    slot.holder.position.y = SOCKET_TOP_Y - DESK_Y;
    slot.holder.scale.setScalar(1);
    slot.holder.rotation.set(0, 0, 0);
    slot.flashMesh.visible = false;
    slot.ledMat.color.copy(IDLE_LED_COLOR);
  }
}
