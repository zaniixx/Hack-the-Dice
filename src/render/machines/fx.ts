/**
 * Particles: sparks off a hit machine, smoke from a dead one, light running
 * down a cable. Square points a whole number of game pixels wide (the pixel
 * pipeline renders at low resolution, so a 2 px point is a crisp 2×2 block).
 * Drawn in the glow layer: no outlines.
 */
import * as THREE from 'three';
import { GLOW_LAYER } from '../bench/materials';

const vert = /* glsl */`
  attribute float size;
  attribute vec4 rgba;
  varying vec4 vC;
  void main() {
    vC = rgba;
    gl_PointSize = size;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const frag = /* glsl */`
  varying vec4 vC;
  void main() { if (vC.a < 0.02) discard; gl_FragColor = vC; }
`;

interface P { p: THREE.Vector3; v: THREE.Vector3; c: THREE.Color; a: number; life: number; age: number; size: number; grow: number; g: number; drag: number }

export class Particles {
  readonly points: THREE.Points;
  private ps: P[] = [];
  private pos: Float32Array;
  private col: Float32Array;
  private size: Float32Array;

  constructor(private max = 400, additive = true) {
    const g = new THREE.BufferGeometry();
    this.pos = new Float32Array(max * 3);
    this.col = new Float32Array(max * 4);
    this.size = new Float32Array(max);
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute('rgba', new THREE.BufferAttribute(this.col, 4));
    g.setAttribute('size', new THREE.BufferAttribute(this.size, 1));
    const m = new THREE.ShaderMaterial({
      vertexShader: vert, fragmentShader: frag, transparent: true, depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(g, m);
    this.points.frustumCulled = false;
    this.points.layers.set(GLOW_LAYER);
  }

  emit(p: THREE.Vector3, v: THREE.Vector3, color: THREE.ColorRepresentation, o: { life?: number; size?: number; grow?: number; g?: number; drag?: number; a?: number } = {}): void {
    if (this.ps.length >= this.max) this.ps.shift();
    this.ps.push({ p: p.clone(), v: v.clone(), c: new THREE.Color(color), a: o.a ?? 1, life: o.life ?? 0.6, age: 0, size: o.size ?? 2, grow: o.grow ?? 0, g: o.g ?? -12, drag: o.drag ?? 1.5 });
  }

  /** A burst of sparks from a point. */
  sparks(at: THREE.Vector3, n: number, color: THREE.ColorRepresentation = '#ffd27a', speed = 5): void {
    for (let i = 0; i < n; i++) {
      const v = new THREE.Vector3(Math.random() - 0.5, Math.random() * 0.9 + 0.1, Math.random() * 0.8).normalize().multiplyScalar(speed * (0.4 + Math.random()));
      this.emit(at, v, Math.random() < 0.3 ? '#ffffff' : color, { life: 0.25 + Math.random() * 0.45, size: Math.random() < 0.3 ? 3 : 2, g: -14 });
    }
  }

  clear(): void { this.ps = []; }

  update(dt: number): void {
    const keep: P[] = [];
    for (const q of this.ps) {
      q.age += dt;
      if (q.age >= q.life) continue;
      q.v.y += q.g * dt;
      q.v.multiplyScalar(Math.max(0, 1 - q.drag * dt));
      q.p.addScaledVector(q.v, dt);
      if (q.p.y < -0.34 && q.g < 0) { q.p.y = -0.34; q.v.y *= -0.3; q.v.x *= 0.6; q.v.z *= 0.6; }
      keep.push(q);
    }
    this.ps = keep;
    for (let i = 0; i < this.max; i++) {
      const q = this.ps[i];
      if (!q) { this.col[i * 4 + 3] = 0; this.size[i] = 0; continue; }
      const k = 1 - q.age / q.life;
      this.pos.set([q.p.x, q.p.y, q.p.z], i * 3);
      this.col.set([q.c.r, q.c.g, q.c.b, q.a * Math.min(1, k * 2)], i * 4);
      this.size[i] = Math.max(1, Math.round(q.size + q.grow * (q.age / q.life)));
    }
    const g = this.points.geometry;
    g.attributes.position.needsUpdate = true;
    g.attributes.rgba.needsUpdate = true;
    g.attributes.size.needsUpdate = true;
  }
}
