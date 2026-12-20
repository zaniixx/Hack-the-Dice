/**
 * Prop kit: the handful of primitives every bench object and machine is built
 * from. Boxes, cylinders, painted labels and LEDs, all cel-shaded or self-lit,
 * all low-poly so the outline pass draws clean silhouettes.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { drawText } from '../../ui/pixel-font';
import { canvasTexture } from '../painters';
import { glowOnly, toon } from './materials';

export type V3 = [number, number, number];

const matCache = new Map<string, THREE.MeshToonMaterial>();
/** A shared toon material per colour (never mutate it; use toon() for one you animate). */
export function paint(color: string): THREE.MeshToonMaterial {
  let m = matCache.get(color);
  if (!m) matCache.set(color, (m = toon({ color })));
  return m;
}

/**
 * Merge static meshes that share a paint() material into one mesh per colour.
 * A bench or a machine is a few hundred boxes; drawn three times a frame
 * (shadow, colour, normals) that is a lot of draw calls for a pixel-art scene.
 * `deep` walks the whole tree; otherwise only direct children are merged, so
 * animated sub-groups keep their own meshes. Meshes flagged userData.live stay.
 */
export function mergeStatic(root: THREE.Object3D, deep: boolean): void {
  root.updateWorldMatrix(true, true);
  const inv = root.matrixWorld.clone().invert();
  const shared = new Set<THREE.Material>(matCache.values());
  const groups = new Map<THREE.Material, { geo: THREE.BufferGeometry[]; meshes: THREE.Mesh[] }>();
  const visit = (o: THREE.Object3D) => {
    for (const c of [...o.children]) {
      const m = c as THREE.Mesh;
      if (m.isMesh && m.geometry.index && !m.userData.live && shared.has(m.material as THREE.Material) && m.children.length === 0) {
        const g = groups.get(m.material as THREE.Material) ?? { geo: [], meshes: [] };
        g.geo.push(m.geometry.clone().applyMatrix4(inv.clone().multiply(m.matrixWorld)));
        g.meshes.push(m);
        groups.set(m.material as THREE.Material, g);
      } else if (deep) visit(c);
    }
  };
  visit(root);
  for (const [mat, g] of groups) {
    if (g.meshes.length < 2) continue;
    const merged = mergeGeometries(g.geo, false);
    if (!merged) continue;
    for (const m of g.meshes) { m.parent?.remove(m); m.geometry.dispose(); }
    const mesh = new THREE.Mesh(merged, mat);
    mesh.castShadow = mesh.receiveShadow = true;
    root.add(mesh);
  }
}

export function place<T extends THREE.Object3D>(o: T, pos: V3, rot: V3 = [0, 0, 0]): T {
  o.position.set(...pos);
  o.rotation.set(...rot);
  return o;
}

export function box(w: number, h: number, d: number, mat: THREE.Material | string, pos: V3 = [0, 0, 0], rot?: V3): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), typeof mat === 'string' ? paint(mat) : mat);
  m.castShadow = true;
  m.receiveShadow = true;
  return place(m, pos, rot);
}

/** A cylinder standing on y (radius, height, segments). */
export function cyl(r: number, h: number, mat: THREE.Material | string, pos: V3 = [0, 0, 0], rot?: V3, seg = 10, rTop = r): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rTop, r, h, seg), typeof mat === 'string' ? paint(mat) : mat);
  m.castShadow = true;
  m.receiveShadow = true;
  return place(m, pos, rot);
}

/** Paint a small canvas with a callback and wrap it as a nearest-filtered texture. */
export function painted(w: number, h: number, draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  draw(ctx, w, h);
  return canvasTexture(c);
}

/** A flat label or panel facing +z (a sticker, a poster, a port legend). */
export function decal(w: number, h: number, tex: THREE.Texture, pos: V3, rot: V3 = [0, 0, 0], lit = false): THREE.Mesh {
  const mat = lit
    ? new THREE.MeshBasicMaterial({ map: tex, transparent: true, alphaTest: 0.5, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 })
    : toon({ map: tex, transparent: true, alphaTest: 0.5, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
  m.receiveShadow = !lit;
  // Keep alpha-tested decals out of the normal pass so MeshNormalMaterial doesn't
  // draw solid opaque rectangles that flicker creases over walls and panels.
  return glowOnly(place(m, pos, rot));
}

/** Text label texture: pixel font on a coloured ground (bg null for transparent). */
export function label(text: string, fg: string, bg: string | null, pad = 1, scale = 1): THREE.CanvasTexture {
  const lines = text.split('\n');
  const w = Math.max(...lines.map(l => l.length)) * 6 * scale + pad * 2;
  const h = lines.length * 9 * scale + pad * 2 - 2 * scale;
  return painted(w, h, ctx => {
    if (bg) { ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h); }
    lines.forEach((l, i) => drawText(ctx, l, pad, pad + i * 9 * scale, { color: fg, scale, shadow: null }));
  });
}

/**
 * Status LEDs: self-lit boxes that blink in patterns. `rate` blinks per
 * second, `duty` fraction on; random-ish per LED so a row never marches in step.
 */
export class Leds {
  readonly items: { mesh: THREE.Mesh; on: THREE.Color; off: THREE.Color; rate: number; duty: number; phase: number; steady: boolean }[] = [];
  power = 1;
  /** Activity burst: everything blinks hard for a moment (cable pulses, hits). */
  burst = 0;

  add(parent: THREE.Object3D, pos: V3, color: string, opts: { size?: V3; rate?: number; duty?: number; steady?: boolean } = {}): THREE.Mesh {
    const [w, h, d] = opts.size ?? [0.07, 0.07, 0.04];
    const mat = new THREE.MeshBasicMaterial({ color });
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    place(m, pos);
    parent.add(m);
    this.items.push({
      mesh: m, on: new THREE.Color(color), off: new THREE.Color(color).multiplyScalar(0.18),
      rate: opts.rate ?? 1 + Math.random() * 5, duty: opts.duty ?? 0.5, phase: Math.random() * 10, steady: !!opts.steady,
    });
    return m;
  }

  update(t: number, dt: number): void {
    this.burst = Math.max(0, this.burst - dt * 1.5);
    for (const l of this.items) {
      const rate = l.rate * (1 + this.burst * 4);
      const on = l.steady ? this.burst < 0.01 || Math.sin(t * 30 + l.phase) > 0 : ((t + l.phase) * rate) % 1 < l.duty;
      (l.mesh.material as THREE.MeshBasicMaterial).color.copy(on && this.power > 0.5 ? l.on : l.off);
    }
  }
}
