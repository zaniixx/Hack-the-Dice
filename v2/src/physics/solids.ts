/**
 * The solids dice are made of: one convex hull per die body, shared by the
 * physics (it becomes the collider) and the renderer (it becomes the mesh, or
 * the envelope the mesh must stay inside).
 *
 * Everything here is plain geometry in body space, y up, centred on the body's
 * centre of mass. A solid also says which of its faces it may come to rest on
 * (a coin never ends on its rim, a battery never stands on its cap) and how
 * hard it should be damped (round things roll forever without help).
 */
import * as THREE from 'three';

export type SolidKey = 'cube' | 'd8' | 'd12' | 'd20' | 'd50' | 'coin' | 'lego' | 'battery' | 'gum';

export interface Solid {
  key: SolidKey;
  vertices: THREE.Vector3[];
  /** Vertex indices per face, counter-clockwise seen from outside. */
  faces: number[][];
  /** Outward unit normal per face. */
  normals: THREE.Vector3[];
  /** Distance from the centre to each face's plane: the rest height on it. */
  dists: number[];
  /** Faces it may lie on at the end of a throw. */
  rest: number[];
  /** Half extents when the collider is a plain box (cheaper and steadier in cannon). */
  box?: THREE.Vector3;
  damping: { linear: number; angular: number };
  /** Bounding radius, for spacing and free-spot searches. */
  radius: number;
}

/** Which body each die type is thrown as. */
export const SOLID_FOR_TYPE: Record<string, SolidKey> = {
  d6: 'cube', amp: 'cube', virus: 'cube', mirror: 'cube', qubit: 'cube', tesseract: 'cube',
  chrono: 'cube', nova: 'cube', loaded: 'cube', fuzzy: 'cube',
  d8: 'd8', daemon: 'd8', d12: 'd12', d20: 'd20', d50: 'd50',
  coin: 'coin', lego: 'lego', battery: 'battery', gum: 'gum',
};

// ---- Sizes (shared with the renderer so meshes fit their colliders) ----------

export const D8_R = 0.78;
export const D12_R = 0.8;
export const D20_R = 0.82;
export const D50_R = 0.84;
export const COIN = { r: 0.46, h: 0.07, n: 16 } as const;
/** A 1×4 brick: four studs on top, three tubes underneath. */
export const LEGO = { pitch: 0.36, body: 0.44, stud: 0.08, studR: 0.11 } as const;
export const LEGO_HALF = new THREE.Vector3(LEGO.pitch * 2, (LEGO.body + LEGO.stud) / 2, LEGO.pitch / 2);
/** Battery lies along x; + terminal at +x. Twelve facets so one is always flat down. */
export const BATTERY = { r: 0.3, half: 0.62, n: 12 } as const;
export const GUM = { r: 0.46, h: 0.2, n: 9 } as const;

const PHI = (1 + Math.sqrt(5)) / 2;
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** Deterministic hash in [0,1) for procedural lumps. */
export function hash01(a: number, b = 0, c = 0): number {
  let h = (a * 374761393 + b * 668265263 + c * 1274126177) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// ---- Convex hull --------------------------------------------------------------

/**
 * Convex hull of a small point set (dozens of points), by brute force: every
 * triple that spans a supporting plane is a face. Coplanar points are merged
 * into one polygon and reduced to its 2D hull, so a flat cap is one face.
 * O(n^4), run once per solid at startup.
 */
export function convexHull(points: THREE.Vector3[]): { vertices: THREE.Vector3[]; faces: number[][] } {
  const n = points.length;
  const eps = 1e-5;
  const planes: { n: THREE.Vector3; d: number }[] = [];
  const faces: number[][] = [];
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      for (let k = j + 1; k < n; k++) {
        ab.subVectors(points[j], points[i]);
        ac.subVectors(points[k], points[i]);
        const nn = new THREE.Vector3().crossVectors(ab, ac);
        if (nn.lengthSq() < 1e-10) continue;
        nn.normalize();
        let d = nn.dot(points[i]);
        let pos = 0;
        let neg = 0;
        for (const p of points) {
          const s = nn.dot(p) - d;
          if (s > eps) pos++;
          else if (s < -eps) neg++;
          if (pos && neg) break;
        }
        if (pos && neg) continue;
        if (pos) { nn.negate(); d = -d; }
        if (planes.some(pl => pl.n.dot(nn) > 1 - 1e-6 && Math.abs(pl.d - d) < eps)) continue;
        planes.push({ n: nn, d });
        const on = points.map((p, idx) => [p, idx] as const).filter(([p]) => Math.abs(nn.dot(p) - d) < eps * 10);
        faces.push(planarHull(on, nn));
      }
    }
  }
  // Keep only vertices some face uses, and reindex.
  const used = [...new Set(faces.flat())].sort((a, b) => a - b);
  const remap = new Map(used.map((old, i) => [old, i]));
  return { vertices: used.map(i => points[i].clone()), faces: faces.map(f => f.map(i => remap.get(i)!)) };
}

/** 2D convex hull of coplanar points (gift wrap), ordered CCW around `normal`. */
function planarHull(pts: readonly (readonly [THREE.Vector3, number])[], normal: THREE.Vector3): number[] {
  const c = new THREE.Vector3();
  for (const [p] of pts) c.add(p);
  c.divideScalar(pts.length);
  const u = new THREE.Vector3().subVectors(pts[0][0], c).normalize();
  const w = new THREE.Vector3().crossVectors(normal, u);
  const flat = pts.map(([p, idx]) => ({ x: p.clone().sub(c).dot(u), y: p.clone().sub(c).dot(w), idx }));
  flat.sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (o: typeof flat[0], a: typeof flat[0], b: typeof flat[0]) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: typeof flat = [];
  for (const p of flat) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 1e-9) lower.pop();
    lower.push(p);
  }
  const upper: typeof flat = [];
  for (let i = flat.length - 1; i >= 0; i--) {
    const p = flat[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 1e-9) upper.pop();
    upper.push(p);
  }
  // Monotone chain gives CCW in (u, w), and u × w = normal: CCW seen from outside.
  return [...lower.slice(0, -1), ...upper.slice(0, -1)].map(p => p.idx);
}

// ---- Point sets ----------------------------------------------------------------

function icosaPoints(r: number): THREE.Vector3[] {
  const pts: THREE.Vector3[] = [];
  for (const a of [-1, 1]) for (const b of [-1, 1]) {
    pts.push(V(0, a, b * PHI), V(a, b * PHI, 0), V(b * PHI, 0, a));
  }
  return pts.map(p => p.setLength(r));
}

function dodecaPoints(r: number): THREE.Vector3[] {
  const pts: THREE.Vector3[] = [];
  for (const a of [-1, 1]) for (const b of [-1, 1]) {
    for (const c of [-1, 1]) pts.push(V(a, b, c));
    pts.push(V(0, a / PHI, b * PHI), V(a / PHI, b * PHI, 0), V(a * PHI, 0, b / PHI));
  }
  return pts.map(p => p.setLength(r));
}

/** Truncated icosahedron: each icosahedron edge cut at its thirds. 32 faces. */
function truncIcosaPoints(r: number): THREE.Vector3[] {
  const ico = icosaPoints(1);
  const edge = ico[0].distanceTo(ico.reduce((best, p) => (p !== ico[0] && p.distanceTo(ico[0]) < best.distanceTo(ico[0]) ? p : best), ico[1]));
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i < ico.length; i++) {
    for (let j = 0; j < ico.length; j++) {
      if (i === j || Math.abs(ico[i].distanceTo(ico[j]) - edge) > 1e-6) continue;
      pts.push(ico[i].clone().lerp(ico[j], 1 / 3));
    }
  }
  return pts.map(p => p.setLength(r));
}

/** An n-gon prism. `axis` 'y' stands it up (coin), 'x' lays it down (battery). */
function prismPoints(r: number, half: number, n: number, axis: 'x' | 'y', phase: number): THREE.Vector3[] {
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i < n; i++) {
    const a = phase + (i / n) * Math.PI * 2;
    const c = Math.cos(a) * r;
    const s = Math.sin(a) * r;
    for (const h of [-half, half]) pts.push(axis === 'y' ? V(c, h, s) : V(h, c, s));
  }
  return pts;
}

/** A flattened wad: two flat caps (where the number is printed) and a lumpy middle. */
function gumPoints(): THREE.Vector3[] {
  const { r, h, n } = GUM;
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const rt = r * 0.8 * (1 + 0.16 * (hash01(i, 1, 77) - 0.5));
    const rb = r * 0.82 * (1 + 0.16 * (hash01(i, 2, 77) - 0.5));
    pts.push(V(Math.cos(a) * rt, h, Math.sin(a) * rt), V(Math.cos(a + 0.2) * rb, -h, Math.sin(a + 0.2) * rb));
    const am = a + Math.PI / n;
    const rm = r * (1 + 0.22 * (hash01(i, 3, 77) - 0.5));
    pts.push(V(Math.cos(am) * rm, (hash01(i, 4, 77) - 0.5) * 0.12, Math.sin(am) * rm));
  }
  return pts;
}

function boxPoints(hx: number, hy: number, hz: number): THREE.Vector3[] {
  const pts: THREE.Vector3[] = [];
  for (const x of [-hx, hx]) for (const y of [-hy, hy]) for (const z of [-hz, hz]) pts.push(V(x, y, z));
  return pts;
}

// ---- Solids --------------------------------------------------------------------

function build(key: SolidKey): Solid {
  let pts: THREE.Vector3[];
  let damping = { linear: 0.1, angular: 0.2 };
  let box: THREE.Vector3 | undefined;
  switch (key) {
    case 'cube': pts = boxPoints(0.5, 0.5, 0.5); box = V(0.5, 0.5, 0.5); damping = { linear: 0.08, angular: 0.12 }; break;
    case 'd8': pts = [V(1, 0, 0), V(-1, 0, 0), V(0, 1, 0), V(0, -1, 0), V(0, 0, 1), V(0, 0, -1)].map(p => p.multiplyScalar(D8_R)); damping = { linear: 0.1, angular: 0.22 }; break;
    case 'd12': pts = dodecaPoints(D12_R); damping = { linear: 0.2, angular: 0.6 }; break;
    case 'd20': pts = icosaPoints(D20_R); damping = { linear: 0.12, angular: 0.36 }; break;
    case 'd50': pts = truncIcosaPoints(D50_R); damping = { linear: 0.3, angular: 0.8 }; break;
    case 'coin': pts = prismPoints(COIN.r, COIN.h, COIN.n, 'y', 0); damping = { linear: 0.1, angular: 0.25 }; break;
    case 'lego': pts = boxPoints(LEGO_HALF.x, LEGO_HALF.y, LEGO_HALF.z); box = LEGO_HALF.clone(); damping = { linear: 0.12, angular: 0.22 }; break;
    // Phase puts a facet normal exactly on ±y, so the battery can lie flat.
    case 'battery': pts = prismPoints(BATTERY.r, BATTERY.half, BATTERY.n, 'x', Math.PI / BATTERY.n); damping = { linear: 0.16, angular: 0.5 }; break;
    case 'gum': pts = gumPoints(); damping = { linear: 0.22, angular: 0.42 }; break;
  }
  const { vertices, faces } = convexHull(pts);
  const normals = faces.map(f => {
    const [a, b, c] = f.map(i => vertices[i]);
    return new THREE.Vector3().crossVectors(b.clone().sub(a), c.clone().sub(a)).normalize();
  });
  const dists = faces.map((f, i) => normals[i].dot(vertices[f[0]]));
  let rest = faces.map((_, i) => i);
  if (key === 'coin' || key === 'gum') rest = rest.filter(i => Math.abs(normals[i].y) > 0.99);
  if (key === 'battery') rest = rest.filter(i => Math.abs(normals[i].x) < 0.01);
  const radius = Math.max(...vertices.map(v => v.length()));
  return { key, vertices, faces, normals, dists, rest, box, damping, radius };
}

const cache = new Map<SolidKey, Solid>();
export function solid(key: SolidKey): Solid {
  let s = cache.get(key);
  if (!s) cache.set(key, (s = build(key)));
  return s;
}

export const solidForType = (type: string): Solid => solid(SOLID_FOR_TYPE[type] ?? 'cube');

/** Index of the face whose normal is nearest a body-space direction. */
export function faceToward(s: Solid, dir: THREE.Vector3, among: readonly number[] = s.normals.map((_, i) => i)): number {
  let best = among[0];
  let bestDot = -Infinity;
  for (const i of among) {
    const d = s.normals[i].dot(dir);
    if (d > bestDot) { bestDot = d; best = i; }
  }
  return best;
}

/**
 * LEGO BRICK: its value is how it lies, so the physics has to land it right.
 * 4 studs up, 3 upside down (three tubes showing), 2 on its long side, 1 stood
 * on its end. Returns the faces it may lie *on* for a value.
 */
export function legoRestFaces(value: number): number[] {
  const s = solid('lego');
  const axis = value >= 3 ? 'y' : value === 2 ? 'z' : 'x';
  return s.rest.filter(i => Math.abs(s.normals[i][axis]) > 0.99);
}

/** The value a lego brick shows, from the body-space direction that points up. */
export function legoValue(upLocal: THREE.Vector3): number {
  const ax = Math.abs(upLocal.x);
  const ay = Math.abs(upLocal.y);
  const az = Math.abs(upLocal.z);
  if (ay >= ax && ay >= az) return upLocal.y > 0 ? 4 : 3;
  return az >= ax ? 2 : 1;
}

/** Faces a die may finish on, given the value the engine decided. */
export function restFacesFor(type: string, value: number): number[] | undefined {
  return type === 'lego' ? legoRestFaces(value) : undefined;
}

/** True when standing on `face` balances the solid on a tall, narrow end (e.g. a LEGO brick's 1). */
export function isNarrowRestFace(s: Solid, face: number): boolean {
  const minDist = Math.min(...s.rest.map(i => s.dists[i]));
  return s.dists[face] > minDist * 1.8;
}
