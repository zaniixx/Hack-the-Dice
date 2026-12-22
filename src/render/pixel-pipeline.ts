/**
 * The pixel pipeline: what makes 3D read as pixel art.
 *
 *   1. The scene renders at a low virtual resolution (about 360 px tall) into
 *      a colour target, and again with normals into a second target.
 *   2. An outline pass reads colour, depth and normals: silhouettes (a nearer
 *      pixel next to a farther one) go dark, creases (normals that disagree at
 *      similar depth) get a light rim.
 *   3. The composite pass scales the result to the screen by a whole number,
 *      lays the UI canvas over it on the same grid, and adds vignette and shake.
 *
 * The virtual height is chosen so the screen is an exact integer multiple of
 * it: every pixel on screen is a perfect square block. No blur, ever.
 */
import * as THREE from 'three';

export interface Viewport {
  /** Virtual (game-pixel) size. */
  w: number;
  h: number;
  /** Screen pixels per game pixel. */
  scale: number;
  /** Device-pixel size of the canvas. */
  dw: number;
  dh: number;
}

const TARGET_H = 360;
const MIN_H = 300;
const MAX_H = 420;

export function computeViewport(cssW: number, cssH: number, dpr: number): Viewport {
  const dw = Math.max(1, Math.floor(cssW * dpr));
  const dh = Math.max(1, Math.floor(cssH * dpr));
  // Landscape: fit the height. Portrait: fit the width as if it were a height,
  // so a phone held upright still gets a usable (if tall) grid.
  const ref = Math.min(dw, dh) === dh ? dh : Math.min(dh, dw * 0.75);
  let scale = Math.max(1, Math.round(ref / TARGET_H));
  while (scale > 1 && ref / scale < MIN_H) scale--;
  while (ref / scale > MAX_H) scale++;
  return { w: Math.floor(dw / scale), h: Math.floor(dh / scale), scale, dw, dh };
}

const quadVert = /* glsl */`
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

const outlineFrag = /* glsl */`
  precision highp float;
  uniform sampler2D tColor;
  uniform sampler2D tDepth;
  uniform sampler2D tNormal;
  uniform vec2 texel;
  uniform float near;
  uniform float far;
  varying vec2 vUv;

  float lin(vec2 uv) {
    float d = texture2D(tDepth, uv).x;
    float z = d * 2.0 - 1.0;
    return (2.0 * near * far) / (far + near - z * (far - near));
  }
  vec3 nrm(vec2 uv) { return texture2D(tNormal, uv).xyz * 2.0 - 1.0; }

  void main() {
    vec4 col = texture2D(tColor, vUv);
    float d = lin(vUv);
    vec3 n = nrm(vUv);
    vec2 offs[4];
    offs[0] = vec2(texel.x, 0.0); offs[1] = vec2(-texel.x, 0.0);
    offs[2] = vec2(0.0, texel.y); offs[3] = vec2(0.0, -texel.y);
    float depthEdge = 0.0;
    float normalEdge = 0.0;
    for (int i = 0; i < 4; i++) {
      float dn = lin(vUv + offs[i]);
      // Only the nearer side of a depth step draws the line, so lines are 1px.
      depthEdge += clamp((dn - d) / max(d * 0.04, 0.05) - 0.4, 0.0, 1.0);
      vec3 nn = nrm(vUv + offs[i]);
      float bias = dot(nn - n, vec3(0.3, 0.7, 0.4));
      float similarDepth = 1.0 - smoothstep(0.02, 0.08, abs(dn - d) / d);
      normalEdge += step(0.35, distance(nn, n)) * step(0.0, bias) * similarDepth;
    }
    depthEdge = clamp(depthEdge, 0.0, 1.0);
    normalEdge = clamp(normalEdge, 0.0, 1.0);
    vec3 c = col.rgb;
    c = mix(c, c * 1.45 + 0.04, normalEdge * (1.0 - depthEdge) * 0.8);
    c = mix(c, vec3(0.043, 0.039, 0.07), depthEdge * 0.92);
    gl_FragColor = vec4(c, 1.0);
  }
`;

const compositeFrag = /* glsl */`
  precision highp float;
  uniform sampler2D tScene;
  uniform sampler2D tUI;
  uniform vec2 virt;
  uniform vec2 shake;
  uniform float flash;
  uniform vec3 flashColor;
  uniform float vignette;
  varying vec2 vUv;
  vec3 toSRGB(vec3 c) {
    c = clamp(c, 0.0, 1.0);
    return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
  }
  void main() {
    // Snap to the game-pixel grid, offset by whole-pixel shake.
    vec2 px = floor(vUv * virt) + shake;
    vec2 uv = (px + 0.5) / virt;
    vec3 scene = toSRGB(texture2D(tScene, clamp(uv, 0.0, 1.0)).rgb);
    vec2 c = vUv - 0.5;
    float v = 1.0 - dot(c, c) * vignette;
    scene *= v;
    scene = mix(scene, flashColor, flash);
    vec4 ui = texture2D(tUI, (floor(vUv * virt) + 0.5) / virt);
    vec3 outc = mix(scene, ui.rgb, ui.a);
    gl_FragColor = vec4(outc, 1.0);
  }
`;

export class PixelPipeline {
  readonly renderer: THREE.WebGLRenderer;
  vp: Viewport;
  readonly uiCanvas: HTMLCanvasElement;
  readonly ui: CanvasRenderingContext2D;
  private colorRT!: THREE.WebGLRenderTarget;
  private normalRT!: THREE.WebGLRenderTarget;
  private outlineRT!: THREE.WebGLRenderTarget;
  private uiTex: THREE.CanvasTexture;
  private quadScene = new THREE.Scene();
  private quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private quad: THREE.Mesh;
  private outlineMat: THREE.ShaderMaterial;
  private compositeMat: THREE.ShaderMaterial;
  private normalMat = new THREE.MeshNormalMaterial();
  shake = new THREE.Vector2();
  flash = 0;
  flashColor = new THREE.Color('#ffffff');

  constructor(readonly canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(1);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.BasicShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.uiCanvas = document.createElement('canvas');
    this.ui = this.uiCanvas.getContext('2d')!;
    this.uiTex = new THREE.CanvasTexture(this.uiCanvas);
    this.uiTex.magFilter = this.uiTex.minFilter = THREE.NearestFilter;
    this.uiTex.generateMipmaps = false;
    this.uiTex.colorSpace = THREE.NoColorSpace; // already sRGB; mixed after the scene is converted

    this.outlineMat = new THREE.ShaderMaterial({
      vertexShader: quadVert, fragmentShader: outlineFrag,
      uniforms: {
        tColor: { value: null }, tDepth: { value: null }, tNormal: { value: null },
        texel: { value: new THREE.Vector2() }, near: { value: 0.1 }, far: { value: 100 },
      },
    });
    this.compositeMat = new THREE.ShaderMaterial({
      vertexShader: quadVert, fragmentShader: compositeFrag,
      uniforms: {
        tScene: { value: null }, tUI: { value: this.uiTex }, virt: { value: new THREE.Vector2() },
        shake: { value: this.shake }, flash: { value: 0 }, flashColor: { value: this.flashColor },
        vignette: { value: 0.9 },
      },
    });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.outlineMat);
    this.quadScene.add(this.quad);
    this.vp = computeViewport(innerWidth, innerHeight, devicePixelRatio || 1);
    this.allocate();
  }

  private makeRT(withDepth: boolean): THREE.WebGLRenderTarget {
    const rt = new THREE.WebGLRenderTarget(this.vp.w, this.vp.h, {
      minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false,
      depthBuffer: true,
    });
    if (withDepth) rt.depthTexture = new THREE.DepthTexture(this.vp.w, this.vp.h);
    return rt;
  }

  private allocate(): void {
    this.colorRT?.dispose(); this.normalRT?.dispose(); this.outlineRT?.dispose();
    this.colorRT = this.makeRT(true);
    this.normalRT = this.makeRT(false);
    this.outlineRT = this.makeRT(false);
    this.uiCanvas.width = this.vp.w;
    this.uiCanvas.height = this.vp.h;
    this.ui.imageSmoothingEnabled = false;
    this.renderer.setSize(this.vp.dw, this.vp.dh, false);
    this.canvas.style.width = `${this.vp.dw / (devicePixelRatio || 1)}px`;
    this.canvas.style.height = `${this.vp.dh / (devicePixelRatio || 1)}px`;
  }

  /** Recompute the grid for the window. Returns true when it changed. */
  resize(): boolean {
    const next = computeViewport(innerWidth, innerHeight, devicePixelRatio || 1);
    if (next.w === this.vp.w && next.h === this.vp.h && next.dw === this.vp.dw && next.dh === this.vp.dh) return false;
    this.vp = next;
    this.allocate();
    return true;
  }

  /** Edge darkening, 0 (none) to about 1 (heavy). A player setting. */
  setVignette(v: number): void {
    this.compositeMat.uniforms.vignette.value = Math.max(0, v);
  }

  render(scene: THREE.Scene, camera: THREE.PerspectiveCamera): void {
    const r = this.renderer;
    r.setRenderTarget(this.colorRT);
    r.render(scene, camera);
    const bg = scene.background;
    scene.background = null;
    scene.overrideMaterial = this.normalMat;
    r.setRenderTarget(this.normalRT);
    r.setClearColor(0x8080ff, 1);
    r.clear();
    r.render(scene, camera);
    scene.overrideMaterial = null;
    scene.background = bg;

    this.quad.material = this.outlineMat;
    const u = this.outlineMat.uniforms;
    u.tColor.value = this.colorRT.texture;
    u.tDepth.value = this.colorRT.depthTexture;
    u.tNormal.value = this.normalRT.texture;
    u.texel.value.set(1 / this.vp.w, 1 / this.vp.h);
    u.near.value = camera.near;
    u.far.value = camera.far;
    r.setRenderTarget(this.outlineRT);
    r.render(this.quadScene, this.quadCam);

    this.uiTex.needsUpdate = true;
    this.quad.material = this.compositeMat;
    const c = this.compositeMat.uniforms;
    c.tScene.value = this.outlineRT.texture;
    c.virt.value.set(this.vp.w, this.vp.h);
    c.flash.value = this.flash;
    r.setRenderTarget(null);
    r.render(this.quadScene, this.quadCam);
  }
}
