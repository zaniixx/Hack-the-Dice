/**
 * The opponent: a real piece of hardware across the bench, wired to the
 * player's deck. Every machine has
 *
 *   - a screen facing the player (CRT or LCD) that shows whatever canvas the
 *     UI layer hands it (the boss's face, readouts), sampled every frame;
 *   - a firewall: a hex lattice projected in front of it by two emitters on
 *     the desk, losing cells as integrity drops;
 *   - ports where the player's cables plug in (CONSOLE, MGMT, USB);
 *   - an idle life (fans, LEDs, reels), a hit reaction (shake, sparks, screen
 *     glitch, lattice flash) and a death on breach: the lattice collapses, the
 *     screen drops to a crash screen, then the CRT folds to a line and goes
 *     dark, LEDs die, smoke.
 *
 * The look of each machine lives in catalog.ts; this class runs them all.
 */
import * as THREE from 'three';
import { drawText } from '../../ui/pixel-font';
import { canvasTexture } from '../painters';
import { glowOnly, toon } from '../bench/materials';
import { Leds, box, cyl, mergeStatic, type V3 } from '../bench/props';
import { Particles } from './fx';

export interface Port { p: V3; /** Direction a plug leaves the port (local). */ n: V3 }

export interface MachineParts {
  root: THREE.Group;
  /** Screen rectangle in local space, facing +z. */
  screen: { w: number; h: number; pos: V3; crt?: boolean; rotX?: number };
  ports: { console: Port; mgmt: Port; usb: Port };
  /** Firewall lattice: width, height, z in front of the machine. */
  shield: { w: number; h: number; z: number };
  leds: Leds;
  /** What the screen shows once the machine is dead. */
  panic: { bg: string; fg: string; lines: string[] };
  /** Where smoke pours from when it dies (local). */
  smoke: V3;
  /** Per-frame idle animation; `power` is 0 once dead. */
  idle?: (t: number, dt: number, power: number) => void;
  onHit?: (strength: number) => void;
  onBreach?: () => void;
  /** Machines that watch the table get the centre of the dice (world space). */
  attend?: (world: THREE.Vector3) => void;
}

const screenFrag = /* glsl */`
  uniform sampler2D map;
  uniform float glitch;
  uniform float off;
  uniform float time;
  uniform float flash;
  uniform float crt;
  uniform vec2 res;
  varying vec2 vUv;
  float hash(float n) { return fract(sin(n) * 43758.5453); }
  void main() {
    vec2 uv = vUv;
    // Power-off: fold to a horizontal line, then shrink the line to a dot.
    float sy = off < 0.6 ? 1.0 - off / 0.6 * 0.985 : 0.015;
    float sx = off < 0.6 ? 1.0 : max(0.0, 1.0 - (off - 0.6) / 0.4);
    vec2 c = (uv - 0.5) / vec2(max(sx, 0.001), sy) + 0.5;
    vec3 glass = vec3(0.035, 0.045, 0.05);
    if (off >= 0.999 || c.x < 0.0 || c.x > 1.0 || c.y < 0.0 || c.y > 1.0) { gl_FragColor = vec4(glass, 1.0); return; }
    // Glitch: whole rows of game pixels jump sideways.
    float row = floor(c.y * res.y / 2.0);
    float k = floor(time * 24.0);
    if (hash(row * 1.7 + k) < glitch * 0.6) c.x += (hash(row * 9.1 + k) - 0.5) * 0.35 * glitch;
    vec2 px = (floor(c * res) + 0.5) / res;
    vec3 col = texture2D(map, fract(px)).rgb;
    if (hash(row + k * 3.0) < glitch * 0.25) col = col.gbr;
    // CRT: dark every other row, a little bloom of white when folding.
    if (crt > 0.5 && mod(floor(c.y * res.y), 2.0) < 1.0) col *= 0.78;
    col += vec3(off > 0.0 ? off * 1.5 : 0.0);
    col = mix(col, vec3(1.0), flash);
    gl_FragColor = vec4(col, 1.0);
  }
`;

const latticeVert = /* glsl */`
  varying vec2 vUv;
  varying vec3 vWorldPos;
  void main() {
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const latticeFrag = /* glsl */`
  uniform float integrity;
  uniform float time;
  uniform float hit;
  uniform float collapse;
  uniform vec2 res;
  uniform vec3 color;
  uniform vec3 screenPos;
  uniform vec3 screenRight;
  uniform vec3 screenUp;
  uniform vec3 screenNormal;
  uniform vec2 screenHalf;
  varying vec2 vUv;
  varying vec3 vWorldPos;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float hexDist(vec2 p) { p = abs(p); return max(dot(p, normalize(vec2(1.0, 1.7320508))), p.x); }
  void main() {
    vec2 px = (floor(vUv * res) + 0.5) / res;
    // Breach: columns of cells drop out of the field, each at its own speed.
    float colId = floor(px.x * 9.0);
    float fall = collapse * collapse * (0.6 + hash(vec2(colId, 3.0)) * 1.4);
    vec2 q = px + vec2(0.0, fall);
    if (q.y > 1.0) discard;
    vec2 uv = q * vec2(res.x / res.y, 1.0) * 7.0;
    vec2 r = vec2(1.0, 1.7320508);
    vec2 h = r * 0.5;
    vec2 a = mod(uv, r) - h;
    vec2 b = mod(uv - h, r) - h;
    vec2 gv = dot(a, a) < dot(b, b) ? a : b;
    vec2 id = uv - gv;
    float edge = step(0.44, hexDist(gv));
    float cell = hash(id);
    float alive = step(cell, integrity);
    float flicker = 0.7 + 0.3 * step(0.5, fract(time * 1.3 + cell * 7.0));
    float scan = step(0.97, fract(q.y * 1.5 - time * 0.5));
    // Project the view ray onto the machine's world-space screen plane so the
    // clear window tracks scale, shake, tilt, and off-centre/wide layouts.
    vec3 dir = vWorldPos - cameraPosition;
    float denom = dot(dir, screenNormal);
    float safeDenom = abs(denom) > 0.0001 ? denom : -0.0001;
    float tPlane = dot(screenPos - cameraPosition, screenNormal) / safeDenom;
    vec3 rel = cameraPosition + dir * tPlane - screenPos;
    vec2 sp = vec2(dot(rel, screenRight), dot(rel, screenUp));
    vec2 over = abs(sp) - screenHalf;
    float sDist = length(max(over, 0.0)) + min(max(over.x, over.y), 0.0);
    // Keep the boss face and inner recess completely unobstructed; frame the bezel with crisp hexes.
    float win = smoothstep(0.08, 0.36, sDist);
    float rim = smoothstep(0.08, 0.20, sDist) * smoothstep(0.48, 0.22, sDist);
    float a2 = edge * mix(0.02, 0.26 * flicker, alive) + (1.0 - edge) * alive * scan * 0.1;
    a2 *= win;
    a2 += edge * alive * rim * 0.14 * flicker;
    // Hits flash the full barrier with a brief trace across the window.
    a2 += hit * edge * mix(0.18, 1.0, win);
    a2 *= 1.0 - collapse * 0.8;
    // Fade toward the emitters' far edge so it reads as projected light.
    a2 *= smoothstep(1.0, 0.75, q.y);
    gl_FragColor = vec4(mix(color, vec3(1.0), hit * 0.6) * a2, 1.0);
  }
`;

/** The equipment cart: top shelf, lower shelf, four posts, casters. Below y = 0. */
function cart(): THREE.Group {
  const g = new THREE.Group();
  const H = Machine.CART_H;
  const steel = '#55516a';
  g.add(box(4.6, 0.1, 2.6, steel, [0, -0.05, 0.2]));
  g.add(box(4.62, 0.06, 0.06, '#8f8aa0', [0, -0.02, 1.5]));
  g.add(box(4.4, 0.08, 2.4, '#3a3747', [0, -H + 0.25, 0.2]));
  for (const x of [-2.2, 2.2]) for (const z of [-1.0, 1.4]) {
    g.add(box(0.1, H - 0.1, 0.1, steel, [x, -H / 2, z]));
    g.add(cyl(0.08, 0.12, '#16151f', [x, -H + 0.06, z], [Math.PI / 2, 0, 0], 8));
  }
  // A spare drive and a coiled patch lead on the lower shelf.
  g.add(box(0.6, 0.18, 0.9, '#24222f', [-1.4, -H + 0.38, 0.3]));
  const lead = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.05, 4, 10), toon({ color: '#ffb63d' }));
  lead.rotation.x = Math.PI / 2;
  lead.position.set(1.2, -H + 0.33, 0.4);
  g.add(lead);
  return g;
}

/** A crash screen painted on our own canvas. */
function panicCanvas(p: MachineParts['panic']): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = 96;
  c.height = 72;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = p.bg;
  ctx.fillRect(0, 0, 96, 72);
  p.lines.forEach((l, i) => drawText(ctx, l, 4, 4 + i * 9, { color: p.fg, shadow: null }));
  return c;
}

/** Shown when the UI has not handed us a canvas yet: a still-alive status readout. */
function idleCanvas(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = 96;
  c.height = 72;
  return c;
}

function drawIdle(c: HTMLCanvasElement, t: number): void {
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#0d1a14';
  ctx.fillRect(0, 0, 96, 72);
  ctx.fillStyle = '#123224';
  for (let y = 0; y < 72; y += 3) ctx.fillRect(0, y, 96, 1);
  drawText(ctx, 'NODE ONLINE', 4, 4, { color: '#a6ff4d', shadow: null });
  const lines = ['AUTH  OK', 'IDS   ARMED', 'LINK  1G FD', 'FW    ENFORCE'];
  lines.forEach((l, i) => drawText(ctx, l, 4, 18 + i * 9, { color: '#5fbf7a', shadow: null }));
  // A heartbeat strip along the bottom.
  ctx.fillStyle = '#a6ff4d';
  for (let x = 0; x < 92; x++) {
    const ph = (x + t * 40) % 46;
    const y = ph > 20 && ph < 24 ? 64 - (ph - 20) * 3 : 64;
    ctx.fillRect(2 + x, Math.round(y), 1, 1);
  }
}

export class Machine {
  /** Machines stand on a steel equipment cart so their ports and cables clear the tray's far lip. */
  static readonly CART_H = 0.9;
  readonly root: THREE.Group;
  readonly screen: THREE.Mesh;
  private screenMat: THREE.ShaderMaterial;
  private screenTex: THREE.CanvasTexture;
  private source: HTMLCanvasElement | null = null;
  private fallback = idleCanvas();
  private panicTex: THREE.CanvasTexture;
  private lattice: THREE.Mesh;
  private latticeMat: THREE.ShaderMaterial;
  private sparks = new Particles(260, true);
  private smoke = new Particles(220, false);
  private shake = 0;
  private t = 0;
  /** Seconds since breach, or -1 while alive. */
  private dead = -1;
  private rise = 0;
  private emitters: THREE.Mesh[] = [];
  private screenRightTmp = new THREE.Vector3(1, 0, 0);
  private screenUpTmp = new THREE.Vector3(0, 1, 0);
  private screenNormalTmp = new THREE.Vector3(0, 0, 1);
  readonly fx = new THREE.Group();

  constructor(readonly parts: MachineParts, readonly kind: string) {
    this.root = new THREE.Group();
    this.root.add(parts.root);
    const stand = cart();
    this.root.add(stand);
    mergeStatic(stand, true);
    mergeStatic(parts.root, false);
    const s = parts.screen;
    this.screenTex = canvasTexture(this.fallback);
    this.panicTex = canvasTexture(panicCanvas(parts.panic));
    this.screenMat = new THREE.ShaderMaterial({
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: screenFrag,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
      uniforms: {
        map: { value: this.screenTex }, glitch: { value: 0 }, off: { value: 0 }, time: { value: 0 },
        flash: { value: 0 }, crt: { value: s.crt ? 1 : 0 }, res: { value: new THREE.Vector2(96, 72) },
      },
    });
    this.screen = new THREE.Mesh(new THREE.PlaneGeometry(s.w, s.h), this.screenMat);
    this.screen.position.set(...s.pos);
    this.screen.rotation.x = s.rotX ?? 0;
    parts.root.add(this.screen);

    // The firewall: two emitters on the desk and the lattice of light between them.
    const sh = parts.shield;
    this.latticeMat = new THREE.ShaderMaterial({
      vertexShader: latticeVert,
      fragmentShader: latticeFrag,
      uniforms: {
        integrity: { value: 1 }, time: { value: 0 }, hit: { value: 0 }, collapse: { value: 0 },
        res: { value: new THREE.Vector2(Math.round(sh.w * 26), Math.round(sh.h * 26)) }, color: { value: new THREE.Color('#ff4d5e') },
        screenPos: { value: new THREE.Vector3(...s.pos) },
        screenRight: { value: new THREE.Vector3(1, 0, 0) },
        screenUp: { value: new THREE.Vector3(0, 1, 0) },
        screenNormal: { value: new THREE.Vector3(0, 0, 1) },
        screenHalf: { value: new THREE.Vector2(s.w * 0.5, s.h * 0.5) },
      },
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    this.lattice = glowOnly(new THREE.Mesh(new THREE.PlaneGeometry(sh.w, sh.h), this.latticeMat));
    this.lattice.position.set(0, sh.h / 2 + 0.05, sh.z);
    this.lattice.onBeforeRender = () => {
      const lu = this.latticeMat.uniforms;
      this.screen.updateWorldMatrix(true, false);
      this.screen.matrixWorld.extractBasis(this.screenRightTmp, this.screenUpTmp, this.screenNormalTmp);
      const sx = this.screenRightTmp.length() || 1;
      const sy = this.screenUpTmp.length() || 1;
      this.screenRightTmp.divideScalar(sx);
      this.screenUpTmp.divideScalar(sy);
      this.screenNormalTmp.normalize();
      this.screen.getWorldPosition(lu.screenPos.value);
      lu.screenRight.value.copy(this.screenRightTmp);
      lu.screenUp.value.copy(this.screenUpTmp);
      lu.screenNormal.value.copy(this.screenNormalTmp);
      lu.screenHalf.value.set(s.w * 0.5 * sx, s.h * 0.5 * sy);
    };
    this.root.add(this.lattice);
    for (const x of [-sh.w / 2, sh.w / 2]) {
      const post = new THREE.Group();
      post.add(box(0.34, 0.16, 0.34, '#24222f', [0, 0.08, 0]));
      post.add(cyl(0.08, 0.14, '#3a3747', [0, 0.23, 0], undefined, 8));
      const lens = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.06, 0.12), new THREE.MeshBasicMaterial({ color: '#ff4d5e' }));
      lens.position.y = 0.32;
      post.add(lens);
      this.emitters.push(lens);
      post.position.set(x, 0, sh.z);
      this.root.add(post);
    }
    this.fx.add(this.sparks.points, this.smoke.points);
  }

  /** The canvas the UI draws the face and readouts on (null: built-in status screen). */
  setSource(c: HTMLCanvasElement | null): void {
    if (c === this.source) return;
    this.source = c;
    if (this.dead >= 0) return;
    this.screenTex.dispose();
    this.screenTex = canvasTexture(c ?? this.fallback);
    this.screenMat.uniforms.map.value = this.screenTex;
    this.screenMat.uniforms.res.value.set((c ?? this.fallback).width, (c ?? this.fallback).height);
  }

  screenWorld(): THREE.Vector3 {
    return this.screen.getWorldPosition(new THREE.Vector3());
  }

  portWorld(name: keyof MachineParts['ports']): { p: THREE.Vector3; n: THREE.Vector3 } {
    const port = this.parts.ports[name];
    this.root.updateWorldMatrix(true, true);
    const p = new THREE.Vector3(...port.p).applyMatrix4(this.parts.root.matrixWorld);
    const n = new THREE.Vector3(...port.n).transformDirection(this.parts.root.matrixWorld);
    return { p, n };
  }

  setIntegrity(f: number): void {
    this.latticeMat.uniforms.integrity.value = Math.max(0, Math.min(1, f));
  }

  hit(strength = 1): void {
    if (this.dead >= 0) return;
    this.shake = Math.min(1, 0.35 + strength * 0.5);
    this.latticeMat.uniforms.hit.value = Math.min(1.2, strength);
    this.screenMat.uniforms.glitch.value = Math.min(1, 0.4 + strength * 0.6);
    this.screenMat.uniforms.flash.value = 0.25 * strength;
    const s = this.screenWorld();
    const n = Math.round(10 + strength * 20);
    this.sparks.sparks(s.clone().add(new THREE.Vector3((Math.random() - 0.5) * this.parts.screen.w, (Math.random() - 0.5) * this.parts.screen.h, 0.1)), n);
    this.parts.leds.burst = 1;
    this.parts.onHit?.(strength);
  }

  breach(): void {
    if (this.dead >= 0) return;
    this.dead = 0;
    this.shake = 1;
    this.screenMat.uniforms.glitch.value = 1;
    this.sparks.sparks(this.screenWorld(), 60, '#ffd27a', 7);
    this.parts.onBreach?.();
  }

  get alive(): boolean {
    return this.dead < 0;
  }

  /** Rise in when the node starts. */
  spawn(): void {
    this.rise = 0.001;
  }

  update(dt: number, attention?: THREE.Vector3): void {
    this.t += dt;
    const u = this.screenMat.uniforms;
    const lu = this.latticeMat.uniforms;
    u.time.value = this.t;
    lu.time.value = this.t;
    u.glitch.value = Math.max(this.dead >= 0 ? 0 : 0.02 * (1 - lu.integrity.value), u.glitch.value - dt * 2.2);
    u.flash.value = Math.max(0, u.flash.value - dt * 3);
    lu.hit.value = Math.max(0, lu.hit.value - dt * 3);
    if (this.rise > 0 && this.rise < 1) this.rise = Math.min(1, this.rise + dt * 2.5);
    // Shake: whole-machine jolt, decaying. Pixel grid makes it read as a thunk.
    this.shake = Math.max(0, this.shake - dt * 2.5);
    const j = this.shake * 0.12;
    this.parts.root.position.set((Math.random() - 0.5) * j, (this.rise > 0 && this.rise < 1 ? (1 - this.rise) * -0.6 : 0) + Math.random() * j * 0.4, (Math.random() - 0.5) * j);

    let power = 1;
    if (this.dead >= 0) {
      this.dead += dt;
      const d = this.dead;
      lu.collapse.value = Math.min(1, d / 1.1);
      if (d > 0.35 && u.map.value !== this.panicTex) { u.map.value = this.panicTex; u.res.value.set(96, 72); }
      u.off.value = d < 2.6 ? 0 : Math.min(1, (d - 2.6) / 0.5);
      power = d < 2.6 ? (Math.random() < 0.15 ? 0 : 1) : 0;
      for (const e of this.emitters) (e.material as THREE.MeshBasicMaterial).color.set(d < 0.8 && Math.random() < 0.5 ? '#ff4d5e' : '#2a1a1e');
      // Smoke: a thin column from the vent, then sparks now and then.
      if (Math.random() < dt * 22) {
        const at = new THREE.Vector3(...this.parts.smoke).applyMatrix4(this.parts.root.matrixWorld);
        const g = 0.28 + Math.random() * 0.2;
        this.smoke.emit(at.add(new THREE.Vector3((Math.random() - 0.5) * 0.3, 0, (Math.random() - 0.5) * 0.3)),
          new THREE.Vector3((Math.random() - 0.5) * 0.3, 0.9 + Math.random() * 0.5, 0.15),
          new THREE.Color(g, g, g * 1.05), { life: 2.4, size: 3, grow: 9, g: 0.4, drag: 0.3, a: 0.55 });
      }
      if (d < 3 && Math.random() < dt * 4) this.sparks.sparks(this.screenWorld(), 8);
    }
    this.parts.leds.power = power;
    this.parts.leds.update(this.t, dt);
    this.parts.idle?.(this.t, dt, power);
    if (attention && this.dead < 0) this.parts.attend?.(attention);
    // Sample the UI's canvas every frame; the built-in one is redrawn at ~12 fps.
    if (u.map.value === this.screenTex) {
      if (!this.source && Math.floor(this.t * 12) !== Math.floor((this.t - dt) * 12)) drawIdle(this.fallback, this.t);
      this.screenTex.needsUpdate = true;
    }
    this.sparks.update(dt);
    this.smoke.update(dt);
  }

  dispose(): void {
    this.root.traverse(o => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
    });
    this.screenTex.dispose();
    this.panicTex.dispose();
    this.sparks.points.geometry.dispose();
    this.smoke.points.geometry.dispose();
  }
}

