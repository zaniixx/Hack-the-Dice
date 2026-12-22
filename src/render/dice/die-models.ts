/**
 * Die models: the visible body of every die type, built in code.
 *
 * A model is a mesh that fits inside its physics solid (render never draws
 * outside the collider, so dice never look like they overlap), a texture atlas
 * layout (one small cell per readable face, plus cells for bevels, rims and
 * wrappers), the list of readable faces with their values, and how the model
 * shows a decided value:
 *
 *   symmetric  The faces carry fixed values; the mesh is turned inside the
 *              collider by a rotation from the solid's symmetry group so the
 *              decided face sits where the up face landed. Cube family, d8,
 *              d12, d20, coin, brick, battery (which turns about its own axis
 *              to bring its charge window up).
 *   repaint    The face that landed up is repainted with the value. Used where
 *              there are more faces than values or none at all: the d50 (32
 *              facets, 50 values, like a real zocchihedron it cannot be fair),
 *              the gum (two printed caps) and the MIRROR (blank until it
 *              copies something, so the copy is painted onto whatever is up).
 *
 * All textures share one texel density (TEXEL world units per texel) so every
 * die is the same kind of pixel art. Geometry and layout are built once per
 * type and shared; each die paints its own atlas.
 */
import * as THREE from 'three';
import { BATTERY, LEGO, LEGO_HALF, convexHull, hash01, solidForType, type Solid } from '../../physics/solids';
import { DICE } from '../../engine/dice';
import { styleFor, type DieStyle } from '../die-styles';
import { FACE_PX } from '../painters';
import { rotationGroup } from './symmetry';
import type { Cell } from './face-painters';

export const TEXEL = 1 / 26;

/** Value on each cube face, by outward normal. Opposite faces sum to 7. */
const CUBE_VALUE: [THREE.Vector3, number][] = [
  [new THREE.Vector3(1, 0, 0), 1], [new THREE.Vector3(-1, 0, 0), 6],
  [new THREE.Vector3(0, 1, 0), 2], [new THREE.Vector3(0, -1, 0), 5],
  [new THREE.Vector3(0, 0, 1), 3], [new THREE.Vector3(0, 0, -1), 4],
];

export type CellRole =
  | { kind: 'cube'; face: number }            // a cube face: pips or numeral via paintFace
  | { kind: 'poly'; face: number }            // a numbered polygon face
  | { kind: 'pips'; face: number }            // a pip face on a polygon (the coin)
  | { kind: 'battery' }                       // the wrapper and charge window
  | { kind: 'fill'; paint: 'bevel' | 'rim' | 'gum' | 'cap+' | 'cap-' | 'brick-top' | 'brick-bottom' | 'brick-side' | 'brick-end' };

export interface ModelCell extends Cell { role: CellRole }

export interface ModelFace {
  /** Outward normal, in mesh space. */
  normal: THREE.Vector3;
  /** In-plane axes: v is the numeral's up, u its right. */
  u: THREE.Vector3;
  v: THREE.Vector3;
  /** Atlas cell it is painted in (-1: not painted per value). */
  cell: number;
  /** Value painted at start. */
  value: number;
}

export interface DieModel {
  type: string;
  solid: Solid;
  style: DieStyle;
  geometry: THREE.BufferGeometry;
  cells: ModelCell[];
  atlasW: number;
  atlasH: number;
  faces: ModelFace[];
  landing: 'symmetric' | 'repaint';
  group: THREE.Quaternion[];
  /** Index into faces of the battery's charge window. */
  window?: number;
  /** Wrapper rows per battery facet. */
  band?: number;
}

// ---- Geometry builder -----------------------------------------------------------

type Mapping =
  | { mode: 'proj'; center: THREE.Vector3; u: THREE.Vector3; v: THREE.Vector3; scale: number }
  | { mode: 'fit'; u: THREE.Vector3; v: THREE.Vector3 }
  | { mode: 'solid' }
  | { mode: 'uv'; uv: [number, number][] }; // explicit cell pixel coords per vertex

interface Poly { pts: THREE.Vector3[]; cell: number; map: Mapping }

class Builder {
  cells: ModelCell[] = [];
  polys: Poly[] = [];

  cell(w: number, h: number, role: CellRole, poly?: [number, number][]): number {
    this.cells.push({ x: 0, y: 0, w, h, role, poly });
    return this.cells.length - 1;
  }

  /** A face projected into its own cell at `scale` world units per texel. */
  projected(pts: THREE.Vector3[], u: THREE.Vector3, v: THREE.Vector3, role: CellRole, scale = TEXEL, exact = false): number {
    const center = pts.reduce((a, p) => a.add(p), new THREE.Vector3()).divideScalar(pts.length);
    const flat = pts.map(p => [p.clone().sub(center).dot(u) / scale, p.clone().sub(center).dot(v) / scale]);
    const mu = Math.max(...flat.map(f => Math.abs(f[0])));
    const mv = Math.max(...flat.map(f => Math.abs(f[1])));
    const w = exact ? Math.round(mu * 2) : Math.ceil(mu) * 2 + 2;
    const h = exact ? Math.round(mv * 2) : Math.ceil(mv) * 2 + 2;
    const ci = this.cell(w, h, role, flat.map(([x, y]) => [w / 2 + x, h / 2 - y]));
    this.polys.push({ pts, cell: ci, map: { mode: 'proj', center, u, v, scale } });
    return ci;
  }

  add(pts: THREE.Vector3[], cell: number, map: Mapping): void {
    this.polys.push({ pts, cell, map });
  }

  finish(): { geometry: THREE.BufferGeometry; atlasW: number; atlasH: number } {
    // Shelf-pack the cells, tallest first, 1 px apart.
    const W = Math.max(64, ...this.cells.map(c => c.w + 2));
    const order = this.cells.map((_, i) => i).sort((a, b) => this.cells[b].h - this.cells[a].h);
    let x = 1;
    let y = 1;
    let rowH = 0;
    for (const i of order) {
      const c = this.cells[i];
      if (x + c.w + 1 > W) { x = 1; y += rowH + 1; rowH = 0; }
      c.x = x;
      c.y = y;
      x += c.w + 1;
      rowH = Math.max(rowH, c.h);
    }
    const H = y + rowH + 1;
    const pos: number[] = [];
    const nrm: number[] = [];
    const uv: number[] = [];
    for (const p of this.polys) {
      const c = this.cells[p.cell];
      const n = new THREE.Vector3().crossVectors(p.pts[1].clone().sub(p.pts[0]), p.pts[2].clone().sub(p.pts[0])).normalize();
      let coords: [number, number][];
      const m = p.map;
      if (m.mode === 'proj') {
        coords = p.pts.map(q => [c.w / 2 + q.clone().sub(m.center).dot(m.u) / m.scale, c.h / 2 - q.clone().sub(m.center).dot(m.v) / m.scale]);
      } else if (m.mode === 'fit') {
        const fu = p.pts.map(q => q.dot(m.u));
        const fv = p.pts.map(q => q.dot(m.v));
        const [u0, u1, v0, v1] = [Math.min(...fu), Math.max(...fu), Math.min(...fv), Math.max(...fv)];
        coords = p.pts.map((_, i) => [((fu[i] - u0) / (u1 - u0 || 1)) * c.w, c.h - ((fv[i] - v0) / (v1 - v0 || 1)) * c.h]);
      } else if (m.mode === 'uv') {
        coords = m.uv;
      } else {
        // One flat colour, from the middle of a texel. On a texel corner the pick
        // between its four neighbours is rounding noise, and the bevels flicker.
        coords = p.pts.map(() => [Math.floor(c.w / 2) + 0.5, Math.floor(c.h / 2) + 0.5]);
      }
      // Fan-triangulate (faces are convex).
      for (let i = 1; i < p.pts.length - 1; i++) {
        for (const k of [0, i, i + 1]) {
          const q = p.pts[k];
          pos.push(q.x, q.y, q.z);
          nrm.push(n.x, n.y, n.z);
          uv.push((c.x + coords[k][0]) / W, 1 - (c.y + coords[k][1]) / H);
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.computeBoundingSphere();
    return { geometry: g, atlasW: W, atlasH: H };
  }
}

/** A numeral's up for a face: toward `ref` projected into the face, or toward its first vertex. */
function faceFrame(n: THREE.Vector3, ref: THREE.Vector3 | null, pts: THREE.Vector3[]): { u: THREE.Vector3; v: THREE.Vector3 } {
  let v: THREE.Vector3;
  if (ref && Math.abs(ref.dot(n)) < 0.99) v = ref.clone().sub(n.clone().multiplyScalar(ref.dot(n))).normalize();
  else if (ref) v = new THREE.Vector3(0, 0, -1).sub(n.clone().multiplyScalar(-n.z)).normalize();
  else {
    const c = pts.reduce((a, p) => a.add(p), new THREE.Vector3()).divideScalar(pts.length);
    v = pts[0].clone().sub(c).normalize();
  }
  const u = new THREE.Vector3().crossVectors(v, n).normalize();
  return { u, v };
}

const faceCenters = (s: Solid) => s.normals.map((n, i) => n.clone().multiplyScalar(s.dists[i]));

// ---- Per-type builders --------------------------------------------------------------

function cubeModel(type: string, style: DieStyle): DieModel {
  const solid = solidForType(type);
  const b = new Builder();
  const faces: ModelFace[] = [];
  const add = (n: THREE.Vector3, pts: THREE.Vector3[], scale: number) => {
    const value = CUBE_VALUE.find(([m]) => m.dot(n) > 0.999)![1];
    const { u, v } = faceFrame(n, new THREE.Vector3(0, 1, 0), pts);
    const fi = faces.length;
    const cell = b.projected(pts, u, v, { kind: 'cube', face: fi }, scale, true);
    faces.push({ normal: n.clone(), u, v, cell, value });
  };
  if (style.marking === 'fur') {
    // Plush: each face a 5×5 grid pushed in by noise keyed on position, so
    // shared edges agree and the silhouette goes ragged without leaving the box.
    const K = 5;
    const dent = (p: THREE.Vector3) => {
      const k = (x: number) => Math.round(x * 1000);
      return p.clone().multiplyScalar(1 - 0.085 * hash01(k(p.x), k(p.y), k(p.z)));
    };
    for (const [n] of CUBE_VALUE) {
      const { u, v } = faceFrame(n, new THREE.Vector3(0, 1, 0), []);
      const corners = [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]].map(([a, c]) => n.clone().multiplyScalar(0.5).add(u.clone().multiplyScalar(a)).add(v.clone().multiplyScalar(c)));
      const value = CUBE_VALUE.find(([m]) => m.dot(n) > 0.999)![1];
      const fi = faces.length;
      const cell = b.cell(FACE_PX, FACE_PX, { kind: 'cube', face: fi });
      faces.push({ normal: n.clone(), u, v, cell, value });
      const P = (i: number, j: number) => n.clone().multiplyScalar(0.5).add(u.clone().multiplyScalar(i / K - 0.5)).add(v.clone().multiplyScalar(j / K - 0.5));
      for (let i = 0; i < K; i++) {
        for (let j = 0; j < K; j++) {
          const quad = [P(i, j), P(i + 1, j), P(i + 1, j + 1), P(i, j + 1)];
          const uvq = quad.map(q => [(q.dot(u) + 0.5) * FACE_PX, (0.5 - q.dot(v)) * FACE_PX] as [number, number]);
          const d = quad.map(dent);
          // Two triangles each, so dented quads stay planar per triangle.
          b.add([d[0], d[1], d[2]], cell, { mode: 'uv', uv: [uvq[0], uvq[1], uvq[2]] });
          b.add([d[0], d[2], d[3]], cell, { mode: 'uv', uv: [uvq[0], uvq[2], uvq[3]] });
        }
      }
      void corners;
    }
  } else {
    const ch = style.chamfer ?? 0.045;
    const a = 0.5 - ch;
    const pts: THREE.Vector3[] = [];
    if (ch <= 0.001) {
      for (const x of [-0.5, 0.5]) for (const y of [-0.5, 0.5]) for (const z of [-0.5, 0.5]) pts.push(new THREE.Vector3(x, y, z));
    } else {
      for (const s1 of [-1, 1]) for (const s2 of [-1, 1]) for (const s3 of [-1, 1]) {
        pts.push(new THREE.Vector3(s1 * 0.5, s2 * a, s3 * a), new THREE.Vector3(s1 * a, s2 * 0.5, s3 * a), new THREE.Vector3(s1 * a, s2 * a, s3 * 0.5));
      }
    }
    const hull = convexHull(pts);
    const bevel = b.cell(4, 4, { kind: 'fill', paint: 'bevel' });
    for (const f of hull.faces) {
      const fp = f.map(i => hull.vertices[i]);
      const n = new THREE.Vector3().crossVectors(fp[1].clone().sub(fp[0]), fp[2].clone().sub(fp[0])).normalize();
      if (Math.max(Math.abs(n.x), Math.abs(n.y), Math.abs(n.z)) > 0.999) add(n, fp, (2 * a) / FACE_PX);
      else b.add(fp, bevel, { mode: 'solid' });
    }
  }
  const { geometry, atlasW, atlasH } = b.finish();
  return {
    type, solid, style, geometry, cells: b.cells, atlasW, atlasH, faces,
    landing: DICE[type]?.mirrors ? 'repaint' : 'symmetric',
    group: rotationGroup(faceCenters(solid)),
  };
}

/** d8, d12, d20, d50, coin, gum: the collider hull is the mesh. */
function hullModel(type: string, style: DieStyle): DieModel {
  const solid = solidForType(type);
  const b = new Builder();
  const faces: ModelFace[] = [];
  const key = solid.key;
  const sideCell = key === 'coin' ? b.cell(6, 6, { kind: 'fill', paint: 'rim' }) : key === 'gum' ? b.cell(8, 8, { kind: 'fill', paint: 'gum' }) : -1;
  solid.faces.forEach((f, i) => {
    const pts = f.map(k => solid.vertices[k]);
    const n = solid.normals[i];
    const cap = Math.abs(n.y) > 0.99;
    if ((key === 'coin' || key === 'gum') && !cap) {
      const { u } = faceFrame(n, new THREE.Vector3(0, 1, 0), pts);
      b.add(pts, sideCell, { mode: 'fit', u, v: new THREE.Vector3(0, 1, 0) });
      return;
    }
    const { u, v } = faceFrame(n, key === 'coin' || key === 'gum' ? new THREE.Vector3(0, 0, -1) : null, pts);
    const fi = faces.length;
    const cell = b.projected(pts, u, v, key === 'coin' ? { kind: 'pips', face: fi } : { kind: 'poly', face: fi });
    faces.push({ normal: n.clone(), u, v, cell, value: 0 });
  });
  // Values. Polyhedra: opposite faces sum to faces+1, as on real dice.
  if (key === 'd8' || key === 'd12' || key === 'd20') {
    const N = faces.length;
    let k = 1;
    const done = new Set<number>();
    faces.forEach((f, i) => {
      if (done.has(i)) return;
      const j = faces.findIndex((g, jj) => jj !== i && g.normal.dot(f.normal) < -0.999);
      f.value = k;
      faces[j].value = N + 1 - k;
      done.add(i); done.add(j);
      k++;
    });
  } else if (key === 'd50') {
    // A scatter of distinct values while it tumbles; the top facet is painted at rest.
    const pool = Array.from({ length: 50 }, (_, i) => i + 1).sort((a, c) => hash01(a, 50) - hash01(c, 50));
    faces.forEach((f, i) => { f.value = pool[i]; });
  } else if (key === 'coin') {
    faces.forEach(f => { f.value = f.normal.y > 0 ? 6 : 1; });
  } else if (key === 'gum') {
    faces.forEach(f => { f.value = f.normal.y > 0 ? 3 : 0; });
  }
  const { geometry, atlasW, atlasH } = b.finish();
  const symmetric = key === 'd8' || key === 'd12' || key === 'd20' || key === 'coin';
  return {
    type, solid, style, geometry, cells: b.cells, atlasW, atlasH, faces,
    landing: symmetric ? 'symmetric' : 'repaint',
    group: symmetric ? rotationGroup(faceCenters(solid)) : [new THREE.Quaternion()],
  };
}

/** LEGO BRICK: body box under the studs; every way it lies shows its count. */
function legoModel(style: DieStyle): DieModel {
  const solid = solidForType('lego');
  const b = new Builder();
  const hx = LEGO_HALF.x;
  const hz = LEGO_HALF.z;
  const y0 = -LEGO_HALF.y;
  const y1 = y0 + LEGO.body;
  const P = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  const px = (u: number) => Math.max(4, Math.round(u / TEXEL));
  const top = b.cell(px(hx * 2), px(hz * 2), { kind: 'fill', paint: 'brick-top' });
  const bottom = b.cell(px(hx * 2), px(hz * 2), { kind: 'fill', paint: 'brick-bottom' });
  const side = b.cell(px(hx * 2), px(LEGO.body), { kind: 'fill', paint: 'brick-side' });
  const end = b.cell(px(hz * 2), px(LEGO.body), { kind: 'fill', paint: 'brick-end' });
  const quads: [THREE.Vector3[], number, THREE.Vector3, THREE.Vector3, number][] = [
    [[P(-hx, y1, hz), P(hx, y1, hz), P(hx, y1, -hz), P(-hx, y1, -hz)], top, P(1, 0, 0), P(0, 0, -1), 4],
    [[P(-hx, y0, -hz), P(hx, y0, -hz), P(hx, y0, hz), P(-hx, y0, hz)], bottom, P(1, 0, 0), P(0, 0, 1), 3],
    [[P(-hx, y0, hz), P(hx, y0, hz), P(hx, y1, hz), P(-hx, y1, hz)], side, P(1, 0, 0), P(0, 1, 0), 2],
    [[P(hx, y0, -hz), P(-hx, y0, -hz), P(-hx, y1, -hz), P(hx, y1, -hz)], side, P(-1, 0, 0), P(0, 1, 0), 2],
    [[P(hx, y0, hz), P(hx, y0, -hz), P(hx, y1, -hz), P(hx, y1, hz)], end, P(0, 0, -1), P(0, 1, 0), 1],
    [[P(-hx, y0, -hz), P(-hx, y0, hz), P(-hx, y1, hz), P(-hx, y1, -hz)], end, P(0, 0, 1), P(0, 1, 0), 1],
  ];
  const faces: ModelFace[] = [];
  for (const [pts, cell, u, v, value] of quads) {
    b.add(pts, cell, { mode: 'fit', u, v });
    faces.push({ normal: new THREE.Vector3().crossVectors(u, v), u, v, cell: -1, value });
  }
  const { geometry, atlasW, atlasH } = b.finish();
  return {
    type: 'lego', solid, style, geometry, cells: b.cells, atlasW, atlasH, faces,
    landing: 'symmetric', group: rotationGroup(faceCenters(solid)),
  };
}

/** AA BATTERY: a twelve-sided wrapper, unrolled into one cell, with end caps. */
function batteryModel(style: DieStyle): DieModel {
  const solid = solidForType('battery');
  const b = new Builder();
  const { r, n } = BATTERY;
  const x0 = -BATTERY.half;
  const x1 = BATTERY.half - 0.08; // the + nub fills the last 0.08
  const phase = Math.PI / n;
  const ring = (x: number) => Array.from({ length: n }, (_, i) => {
    const a = phase + (i / n) * Math.PI * 2;
    return new THREE.Vector3(x, Math.cos(a) * r, Math.sin(a) * r);
  });
  const L = ring(x0);
  const R = ring(x1);
  const band = 4;
  const wrapper = b.cell(Math.round((x1 - x0) / TEXEL), band * n, { kind: 'battery' });
  const faces: ModelFace[] = [];
  // Facet j spans ring vertices j and j+1; its normal is at their mid angle.
  const normals = Array.from({ length: n }, (_, j) => {
    const a = phase + ((j + 0.5) / n) * Math.PI * 2;
    return new THREE.Vector3(0, Math.cos(a), Math.sin(a));
  });
  const win = normals.findIndex(m => m.y > 0.999);
  const wc = b.cells[wrapper].w;
  for (let j = 0; j < n; j++) {
    const k = (j + 1) % n;
    // Rows rotate so the window facet is always row n/2 of the wrapper.
    const row = (j - win + n / 2 + n) % n;
    const y0 = row * band;
    b.add([L[j], L[k], R[k], R[j]], wrapper, { mode: 'uv', uv: [[0, y0], [0, y0 + band], [wc, y0 + band], [wc, y0]] });
    // u along +x, v toward the previous facet: the numeral's up at the window is −z.
    faces.push({ normal: normals[j], u: new THREE.Vector3(1, 0, 0), v: new THREE.Vector3().crossVectors(normals[j], new THREE.Vector3(1, 0, 0)), cell: wrapper, value: 0 });
  }
  b.projected([...R], new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 1, 0), { kind: 'fill', paint: 'cap+' });
  b.projected([...L].reverse(), new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 1, 0), { kind: 'fill', paint: 'cap-' });
  faces[win].value = 10;
  const { geometry, atlasW, atlasH } = b.finish();
  const xAxis = new THREE.Vector3(1, 0, 0);
  return {
    type: 'battery', solid, style, geometry, cells: b.cells, atlasW, atlasH, faces,
    landing: 'symmetric',
    // Only turns about its own axis: end over end would move the + terminal.
    group: rotationGroup(faceCenters(solid), q => xAxis.clone().applyQuaternion(q).x > 0.999),
    window: win, band,
  };
}

const models = new Map<string, DieModel>();

export function modelFor(type: string): DieModel {
  let m = models.get(type);
  if (m) return m;
  const style = styleFor(type);
  const key = solidForType(type).key;
  m = key === 'cube' ? cubeModel(type, style)
    : key === 'lego' ? legoModel(style)
    : key === 'battery' ? batteryModel(style)
    : hullModel(type, style);
  models.set(type, m);
  return m;
}
