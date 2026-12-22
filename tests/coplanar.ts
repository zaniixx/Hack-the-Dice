/**
 * Finds z-fighting before a player does. Two surfaces that lie in the same
 * plane, face the same way, overlap, and look different have no right answer
 * for "which is in front": the GPU's pick changes per pixel and per frame, and
 * the overlap flickers. This walks a scene triangle by triangle in world space
 * and reports every such pair.
 *
 * Not reported: pairs sharing a material (both answers look the same) and pairs
 * told apart by polygonOffset (that is the tie-break).
 */
import * as THREE from 'three';

export interface Fight { a: string; b: string; area: number; at: [number, number, number]; normal: [number, number, number] }

interface Tri { mesh: THREE.Mesh; p: THREE.Vector3[]; n: THREE.Vector3; d: number }

/** Surfaces closer than this cannot be told apart by the depth buffer at bench distance. */
const PLANE_EPS = 4e-4;

const colorOf = (m: THREE.Material) => {
  const c = m as THREE.MeshBasicMaterial;
  return `${c.color ? `#${c.color.getHexString()}` : m.type}${c.map ? '+map' : ''}${m.transparent ? '+alpha' : ''}`;
};
const nameOf = (o: THREE.Object3D) => {
  const m = o as THREE.Mesh;
  m.geometry.computeBoundingBox();
  const s = m.geometry.boundingBox!.getSize(new THREE.Vector3());
  return `${colorOf(m.material as THREE.Material)} ${m.geometry.type}(${s.toArray().map(v => v.toFixed(2)).join('x')})`;
};

/** Area of the overlap of two coplanar triangles (Sutherland-Hodgman in the plane's own 2D frame). */
function overlap(a: [number, number][], b: [number, number][]): number {
  const area = (p: [number, number][]) => p.reduce((s, [x, y], i) => { const [u, v] = p[(i + 1) % p.length]; return s + x * v - u * y; }, 0) / 2;
  const clip = area(b) < 0 ? [...b].reverse() : b;
  let out = area(a) < 0 ? [...a].reverse() : a;
  for (let i = 0; i < clip.length && out.length; i++) {
    const [ax, ay] = clip[i], [bx, by] = clip[(i + 1) % clip.length];
    const side = ([x, y]: [number, number]) => (bx - ax) * (y - ay) - (by - ay) * (x - ax);
    const next: [number, number][] = [];
    out.forEach((p, k) => {
      const q = out[(k + 1) % out.length], sp = side(p), sq = side(q);
      if (sp >= 0) next.push(p);
      if ((sp > 0 && sq < 0) || (sp < 0 && sq > 0)) { const t = sp / (sp - sq); next.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); }
    });
    out = next;
  }
  return out.length < 3 ? 0 : Math.abs(area(out));
}

export function findFights(root: THREE.Object3D, minArea = 1e-3): Fight[] {
  root.updateMatrixWorld(true);
  const buckets = new Map<string, Tri[]>();
  root.traverseVisible(o => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const pos = mesh.geometry.getAttribute('position'), idx = mesh.geometry.index;
    for (let i = 0, n = idx ? idx.count : pos.count; i + 2 < n; i += 3) {
      const p = [0, 1, 2].map(k => new THREE.Vector3().fromBufferAttribute(pos, idx ? idx.getX(i + k) : i + k).applyMatrix4(mesh.matrixWorld));
      const nrm = p[1].clone().sub(p[0]).cross(p[2].clone().sub(p[0]));
      if (nrm.length() < minArea) continue;
      nrm.normalize();
      const tri: Tri = { mesh, p, n: nrm, d: nrm.dot(p[0]) };
      const key = `${Math.round(nrm.x * 50)},${Math.round(nrm.y * 50)},${Math.round(nrm.z * 50)}`;
      for (const q of [Math.floor(tri.d * 20), Math.floor(tri.d * 20 + 0.5) + 0.5]) (buckets.get(`${key}|${q}`) ?? buckets.set(`${key}|${q}`, []).get(`${key}|${q}`)!).push(tri);
    }
  });
  const found = new Map<string, Fight>();
  const seen = new Set<string>();
  const ids = new Map<Tri, number>();
  const id = (t: Tri) => ids.get(t) ?? (ids.set(t, ids.size), ids.size - 1);
  for (const tris of buckets.values()) for (let i = 0; i < tris.length; i++) for (let j = i + 1; j < tris.length; j++) {
    const a = tris[i], b = tris[j];
    if (a.mesh === b.mesh) continue;
    const ma = a.mesh.material as THREE.Material, mb = b.mesh.material as THREE.Material;
    if (ma === mb || (colorOf(ma) === colorOf(mb) && ma.type === mb.type && !(ma as THREE.MeshBasicMaterial).map)) continue;
    if (ma.polygonOffset !== mb.polygonOffset || ma.polygonOffsetUnits !== mb.polygonOffsetUnits) continue;
    if (a.n.dot(b.n) < 0.99999 || Math.abs(a.n.dot(b.p[0]) - a.d) > PLANE_EPS) continue;
    const pair = `${id(a)}-${id(b)}`;
    if (seen.has(pair)) continue;
    seen.add(pair);
    const u = new THREE.Vector3(Math.abs(a.n.x) > 0.9 ? 0 : 1, Math.abs(a.n.x) > 0.9 ? 1 : 0, 0).cross(a.n).normalize(), v = a.n.clone().cross(u);
    const flat = (t: Tri) => t.p.map(p => [p.dot(u), p.dot(v)] as [number, number]);
    const area = overlap(flat(a), flat(b));
    if (area < minArea) continue;
    const key = `${a.mesh.id}-${b.mesh.id}-${a.n.toArray().map(x => x.toFixed(2))}-${a.d.toFixed(3)}`;
    const f = found.get(key);
    if (f) { f.area += area; continue; }
    const c = a.p[0].clone().add(a.p[1]).add(a.p[2]).divideScalar(3);
    found.set(key, { a: nameOf(a.mesh), b: nameOf(b.mesh), area, at: c.toArray().map(x => +x.toFixed(2)) as Fight['at'], normal: a.n.toArray().map(x => +x.toFixed(2)) as Fight['normal'] });
  }
  return [...found.values()].sort((x, y) => y.area - x.area);
}
