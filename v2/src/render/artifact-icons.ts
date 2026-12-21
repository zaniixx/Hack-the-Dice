/**
 * Artifact icons: each desk object rendered once, small, for the market's
 * offer cards, so a card shows the thing you are buying rather than its
 * initials. Same models, same cel ramp, same light colours as the bench, a
 * 1 px ink outline like the pixel pipeline's, cached per artifact + edition.
 */
import * as THREE from 'three';
import { PAL, hexToRgb } from './palette';
import { GLOW_LAYER } from './bench/materials';
import { buildArtifact } from './bench/artifact-models';

const toSRGB = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);

export class ArtifactIcons {
  private cache = new Map<string, HTMLCanvasElement>();
  private scene = new THREE.Scene();
  private cam = new THREE.PerspectiveCamera(30, 1, 0.1, 20);
  private rt: THREE.WebGLRenderTarget;

  constructor(private renderer: THREE.WebGLRenderer, readonly size = 26) {
    this.rt = new THREE.WebGLRenderTarget(size, size, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false });
    const s = this.scene;
    s.add(new THREE.HemisphereLight('#c8d2ff', '#6a4a34', 1.5));
    s.add(new THREE.AmbientLight('#6a6880', 0.7));
    const key = new THREE.DirectionalLight('#ffe2b8', 2.8);
    key.position.set(2, 4, 3);
    s.add(key);
    const fill = new THREE.DirectionalLight('#9fd8ff', 0.7);
    fill.position.set(-3, 1.5, 2);
    s.add(fill);
    // The same three-quarter view the dock is seen from, framed to the model box.
    this.cam.position.set(0.55, 0.85, 1.5);
    this.cam.lookAt(0, 0.3, 0);
    this.cam.layers.enable(GLOW_LAYER);
  }

  /** The icon for an artifact (as stamped by `edition`), rendered on first ask. */
  get(id: string, edition: string | null = null): HTMLCanvasElement {
    const key = `${id}:${edition ?? ''}`;
    const hit = this.cache.get(key);
    if (hit) return hit;
    const model = buildArtifact(id, edition);
    model.anim?.(0.8, 0, 0);
    this.scene.add(model.group);
    const r = this.renderer;
    const prevTarget = r.getRenderTarget();
    const prevColor = r.getClearColor(new THREE.Color());
    const prevAlpha = r.getClearAlpha();
    r.setRenderTarget(this.rt);
    r.setClearColor(0x000000, 0);
    r.clear();
    r.render(this.scene, this.cam);
    const n = this.size;
    const px = new Uint8Array(n * n * 4);
    r.readRenderTargetPixels(this.rt, 0, 0, n, n, px);
    r.setRenderTarget(prevTarget);
    r.setClearColor(prevColor, prevAlpha);
    this.scene.remove(model.group);
    model.dispose();
    const canvas = toCanvas(px, n);
    this.cache.set(key, canvas);
    return canvas;
  }

  dispose(): void {
    this.rt.dispose();
    this.cache.clear();
  }
}

/** Linear RGBA (bottom row first) → an sRGB canvas with a 1 px ink outline. */
function toCanvas(px: Uint8Array, n: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = n;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(n, n);
  const solid = new Uint8Array(n * n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const src = ((n - 1 - y) * n + x) * 4;
    const dst = (y * n + x) * 4;
    const r = px[src] / 255, g = px[src + 1] / 255, b = px[src + 2] / 255;
    // Glows are additive on a clear background: keep anything that emits.
    if (px[src + 3] < 8 && r + g + b < 0.08) continue;
    solid[y * n + x] = 1;
    img.data[dst] = Math.round(toSRGB(r) * 255);
    img.data[dst + 1] = Math.round(toSRGB(g) * 255);
    img.data[dst + 2] = Math.round(toSRGB(b) * 255);
    img.data[dst + 3] = 255;
  }
  const [ir, ig, ib] = hexToRgb(PAL.void);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    if (solid[y * n + x]) continue;
    const near = (x > 0 && solid[y * n + x - 1]) || (x < n - 1 && solid[y * n + x + 1]) || (y > 0 && solid[(y - 1) * n + x]) || (y < n - 1 && solid[(y + 1) * n + x]);
    if (!near) continue;
    const d = (y * n + x) * 4;
    img.data[d] = ir; img.data[d + 1] = ig; img.data[d + 2] = ib; img.data[d + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}
