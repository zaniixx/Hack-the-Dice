/**
 * The 3D world: the player's intrusion rig (the dice tray) on a lit workbench,
 * wired by real cables to the machine across the bench that guards the node.
 * The machine carries the firewall (a projected lattice) and a screen the UI
 * draws the opponent's face on. It knows nothing about rules; the app tells it
 * what the dice are, what they rolled and when to throw.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { Die } from '../engine/types';
import { DICE } from '../engine/dice';
import { SIM_HZ, restingPose, samplePose, simulateThrow, type Impact, type Pose, type ThrowRecording, type TrayBounds } from '../physics/dice-sim';
import { restFacesFor, solidForType } from '../physics/solids';
import { PAL } from './palette';
import { canvasTexture, paintRim, paintTrayFloor } from './painters';
import { GLOW_LAYER, toon } from './bench/materials';
import { DOCK, ITEM_BOX, RigDock } from './bench/rig-dock';
import { Bench, DESK_Y, corpVisualFor } from './bench/bench';
import { Cable, type CableEnd } from './bench/cables';
import { box, Leds } from './bench/props';
import { Machine } from './machines/machine';
import { MACHINE_BUILDERS, machineKind } from './machines/catalog';
import { DieView, type RefusedReason } from './dice/die-view';

export { DieView, type RefusedReason };

const BOUNDS: TrayBounds = { hx: 6.4, hz: 3.4, wallHeight: 0.7 };

function bracketTexture(color: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 24;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = color;
  const L = 7;
  ctx.fillRect(0, 0, 2, L); ctx.fillRect(22, 0, 2, L); ctx.fillRect(0, 24 - L, 2, L); ctx.fillRect(22, 24 - L, 2, L);
  ctx.fillRect(0, 0, L, 2); ctx.fillRect(24 - L, 0, L, 2); ctx.fillRect(0, 22, L, 2); ctx.fillRect(24 - L, 22, L, 2);
  return canvasTexture(c);
}

export class WorldScene {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(33, 16 / 9, 2, 75);
  readonly bounds = BOUNDS;
  readonly views = new Map<number, DieView>();
  private markerTex = { lock: bracketTexture(PAL.lime), hover: bracketTexture(PAL.cyan), refused: bracketTexture(PAL.red), limited: bracketTexture(PAL.amber) };
  /** Where the machine stands, across the bench (its root sits on the desk). */
  static readonly MACHINE_POS = new THREE.Vector3(0, DESK_Y + Machine.CART_H, -7.3);
  readonly bench = new Bench();
  /** The rig dock on the far lip: installed artifacts stand in its bays. */
  readonly dock = new RigDock();
  machine: Machine | null = null;
  private machineScreen: HTMLCanvasElement | null = null;
  private nodeCount = 0;
  private cables: Record<'uplink' | 'mgmt' | 'console' | 'term' | 'power', Cable>;
  private deck: Record<'lan' | 'console' | 'usb', CableEnd>;
  private injector = new THREE.Group();
  private deckLeds = new Leds();
  private hemiLight: THREE.HemisphereLight;
  private keyLight: THREE.DirectionalLight;
  private fillLight: THREE.DirectionalLight;
  private corpLight: THREE.PointLight;
  private glowLight: THREE.PointLight;
  private integrity = 1;
  private recording: ThrowRecording | null = null;
  private playT = 0;
  private impactIdx = 0;
  private pending: { values: Map<number, number>; onImpact?: (i: Impact) => void; onSettled: () => void } | null = null;
  private pose: Pose = { p: new THREE.Vector3(), q: new THREE.Quaternion() };
  private raycaster = new THREE.Raycaster();
  // Framed so the tray is the hero and the machine stands in the upper third,
  // clear of the HUD strip (top ~46 game px), at 16:9 and on wide phones.
  private camBase = new THREE.Vector3(0, 11, 13.5);
  private camLook = new THREE.Vector3(0, 1.4, -2.2);
  private mktBase = new THREE.Vector3(0, 9.6, 9.0);
  private mktLook = new THREE.Vector3(0, 2.4, -4.0);
  private marketOn = false;
  private marketBlend = 0;
  time = 0;
  /** Slow sideways camera drift, for the title screen. */
  drift = 0;

  constructor() {
    const s = this.scene;
    s.background = new THREE.Color('#2a2c38');
    s.add(this.bench.group);
    s.add(this.dock.group);

    // Tray: a base slab, the floor, and four bevelled lips.
    const { hx, hz, wallHeight } = BOUNDS;
    const base = new THREE.Mesh(new THREE.BoxGeometry(hx * 2 + 1.2, 0.36, hz * 2 + 1.2), toon({ color: PAL.gun1 }));
    // Keep the slab top well below the tray floor plane (y = 0.001) to prevent z-fighting.
    base.position.y = -0.22;
    base.receiveShadow = true;
    base.castShadow = true;
    s.add(base);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(hx * 2, hz * 2),
      toon({ map: canvasTexture(paintTrayFloor(Math.round(hx * 32), Math.round(hz * 32))), polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = 0.002;
    floor.receiveShadow = true;
    s.add(floor);
    const rimTex = canvasTexture(paintRim(64, 8));
    rimTex.wrapS = THREE.RepeatWrapping;
    const rimMat = toon({ map: rimTex });
    const lip = (w: number, d: number, x: number, z: number) => {
      const m = new THREE.Mesh(new RoundedBoxGeometry(w, wallHeight, d, 1, 0.08), rimMat);
      m.position.set(x, wallHeight / 2, z);
      m.castShadow = m.receiveShadow = true;
      s.add(m);
    };
    lip(hx * 2 + 1.2, 0.6, 0, -hz - 0.3);
    lip(hx * 2 + 1.2, 0.6, 0, hz + 0.3);
    lip(0.6, hz * 2, -hx - 0.3, 0);
    lip(0.6, hz * 2, hx + 0.3, 0);
    // Status LEDs along the left lip: purely dressing, but they sell "device".
    for (let i = 0; i < 6; i++) {
      this.deckLeds.add(s, [-hx - 0.3, wallHeight + 0.02, -hz + 0.4 + i * 0.4], i < 2 ? PAL.lime : i < 4 ? PAL.cyan : PAL.amber,
        { size: [0.1, 0.06, 0.22], steady: i < 2, rate: 1 + i });
    }
    // The rig dock on the far lip doubles as the deck's I/O: the cables leave from its back.
    const port = (p: { p: THREE.Vector3; n: THREE.Vector3 }, plug: CableEnd['plug']): CableEnd => ({ p: p.p.clone(), n: p.n.clone(), plug });
    this.deck = { lan: port(this.dock.ports.lan, 'rj45'), console: port(this.dock.ports.console, 'rj45'), usb: port(this.dock.ports.usb, 'usb') };

    // Cables: deck → switch → machine MGMT (blue patch), deck → machine CONSOLE
    // (light-blue rollover), laptop → deck USB, switch power to the strip.
    this.cables = {
      uplink: new Cable('#2f6bd8', 0.05, PAL.cyan, 0.3),
      mgmt: new Cable('#2f6bd8', 0.05, PAL.cyan, 0.4),
      console: new Cable('#7fd3ff', 0.05, PAL.cyan, 0.5),
      term: new Cable('#24222f', 0.045, PAL.lime, 0.35),
      power: new Cable('#16151f', 0.05, PAL.amber, 0.4),
    };
    for (const c of Object.values(this.cables)) s.add(c.group);
    const b = this.bench;
    this.cables.uplink.connect(this.deck.lan, { ...b.switchPorts[0], plug: 'rj45' });
    this.cables.term.connect({ ...b.laptopPort, plug: 'usb' }, this.deck.usb);
    this.cables.power.connect({ ...b.switchPower, plug: 'none' }, { ...b.stripPort, plug: 'none' });
    // The keystroke injector: a generic USB stick the player has plugged into the target.
    this.injector.add(box(0.13, 0.05, 0.12, '#cfd6ea', [0, 0, 0.06]));
    this.injector.add(box(0.2, 0.1, 0.5, '#16151f', [0, 0, 0.37]));
    this.injector.add(box(0.06, 0.03, 0.03, PAL.red, [0, 0.06, 0.55]));
    s.add(this.injector);

    // Light: a warm task lamp from the back right, a soft sky fill, a cool rim
    // from the front, corp bench accent glow, and the firewall's glow on the machine.
    this.hemiLight = new THREE.HemisphereLight('#c8d2ff', '#6a4a34', 1.5);
    s.add(this.hemiLight);
    s.add(new THREE.AmbientLight('#6a6880', 0.7));
    this.keyLight = new THREE.DirectionalLight('#ffe2b8', 2.8);
    this.keyLight.position.set(7, 16, -1);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(1024, 1024);
    const sc = this.keyLight.shadow.camera;
    sc.left = -14; sc.right = 14; sc.top = 13; sc.bottom = -12; sc.near = 1; sc.far = 50;
    this.keyLight.shadow.bias = -0.003;
    this.keyLight.shadow.normalBias = 0.02;
    s.add(this.keyLight);
    this.fillLight = new THREE.DirectionalLight('#9fd8ff', 0.7);
    this.fillLight.position.set(-8, 6, 12);
    s.add(this.fillLight);
    this.corpLight = new THREE.PointLight('#66b2ff', 2.6, 15, 1.6);
    this.corpLight.position.set(4.8, 2.4, -7.8);
    s.add(this.corpLight);
    this.glowLight = new THREE.PointLight(PAL.red, 6, 9, 1.6);
    this.glowLight.position.set(0, 1.6, -5.2);
    s.add(this.glowLight);

    // Glows, pulses and particles are drawn only in the colour pass: the pixel
    // pipeline's normal pass (which draws outlines) must not see them.
    s.onBeforeRender = (_r, scene, camera) => {
      if (scene.overrideMaterial) camera.layers.disable(GLOW_LAYER);
      else camera.layers.enable(GLOW_LAYER);
    };

    this.setCorpTheme('omnidyne');
    this.camera.position.copy(this.camBase);
    this.camera.lookAt(this.camLook);
    this.resetNode(false);
  }

  setAspect(w: number, h: number): void {
    const aspect = w / Math.max(1, h);
    this.camera.aspect = aspect;
    if (aspect >= 1) {
      // Landscape / square: keep the whole tray in frame on narrower screens by
      // pulling back along the view direction (the tray's width stops fitting first).
      this.camera.fov = 33;
      this.camLook.set(0, 1.4, -2.2);
      const k = Math.max(1, 1.62 / aspect);
      this.camBase.set(0, 11, 13.5).sub(this.camLook).multiplyScalar(k).add(this.camLook);
    } else {
      // Portrait (w < h): smoothly widen FOV, steepen pitch, and nudge target so
      // both the machine across the bench and the full dice tray sit cleanly in
      // the middle band between the top HUD and bottom HUD controls.
      const p = THREE.MathUtils.clamp((1 - aspect) / 0.55, 0, 1);
      const s = p * p * (3 - 2 * p);
      const fov = THREE.MathUtils.lerp(33, 43, s);
      this.camera.fov = fov;
      this.camLook.set(
        0,
        THREE.MathUtils.lerp(1.4, 0.45, s),
        THREE.MathUtils.lerp(-2.2, -0.35, s),
      );
      const dir = new THREE.Vector3(
        0,
        THREE.MathUtils.lerp(9.6, 13.0, s),
        THREE.MathUtils.lerp(15.7, 13.8, s),
      ).normalize();
      const tanHalfH = Math.tan(THREE.MathUtils.degToRad(fov * 0.5)) * aspect;
      const zNearOffset = (3.8 - this.camLook.z) * dir.z + (0.7 - this.camLook.y) * dir.y;
      // Exact horizontal fit for the full tray (7.05 matches the aspect=1.0 distance smoothly).
      const wantHalfX = THREE.MathUtils.lerp(7.05, 7.25, s);
      const dist = Math.max(22, wantHalfX / (0.95 * tanHalfH) + zNearOffset);
      this.camBase.copy(this.camLook).addScaledVector(dir, dist);
    }
    this.camera.updateProjectionMatrix();
    this.solveMarketPose(aspect);
    this.placeCamera();
  }

  /**
   * The market camera leans in over the rig dock: the dock spans most of the
   * width and sits just under the offer cards (half-way down in landscape,
   * a third of the way in portrait), so a bought artifact lands where the
   * player is looking. Solved numerically per aspect, along the run view's
   * own direction so the move reads as leaning in, not cutting away.
   */
  private solveMarketPose(aspect: number): void {
    const portrait = aspect < 1;
    const frame = portrait ? { top: 0.36, fitX: 0.95, maxH: 0.12 } : { top: 0.5, fitX: 0.84, maxH: 0.2 };
    const cam = new THREE.PerspectiveCamera(this.camera.fov, aspect, 2, 75);
    const dir = this.camBase.clone().sub(this.camLook).normalize();
    const look = new THREE.Vector3(0, DOCK.top + 0.6, DOCK.z);
    let dist = this.camBase.distanceTo(this.camLook) * 0.7;
    const v = new THREE.Vector3();
    const tanHalf = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2));
    for (let i = 0; i < 60; i++) {
      cam.position.copy(look).addScaledVector(dir, dist);
      cam.lookAt(look);
      cam.updateMatrixWorld();
      const right = v.set(DOCK.halfW, DOCK.top, DOCK.front).project(cam).x;
      const top = v.set(0, DOCK.top + ITEM_BOX.height, DOCK.z).project(cam).y;
      const bottom = v.set(0, DOCK.top, DOCK.front).project(cam).y;
      const grow = Math.max(right / frame.fitX, (top - bottom) / 2 / frame.maxH);
      dist *= 1 + (grow - 1) * 0.6;
      look.y -= ((1 - top) / 2 - frame.top) * dist * tanHalf * 1.2;
    }
    this.mktLook.copy(look);
    this.mktBase.copy(look).addScaledVector(dir, dist);
  }

  /** Lean in over the rig dock (the market) or sit back at the tray. */
  setMarketView(on: boolean): void { this.marketOn = on; }

  private placeCamera(): void {
    const e = this.marketBlend * this.marketBlend * (3 - 2 * this.marketBlend);
    const pos = this.camBase.clone().lerp(this.mktBase, e);
    const look = this.camLook.clone().lerp(this.mktLook, e);
    this.camera.position.set(pos.x + Math.sin(this.time * 0.22) * this.drift, pos.y, pos.z);
    this.camera.lookAt(look);
    this.camera.updateMatrixWorld();
  }

  /** Install the rig's artifacts on the dock; `slots` is how many bays it has. */
  setArtifacts(ids: readonly string[], editions: Readonly<Record<string, string>> = {}, slots = 5): void {
    this.dock.sync(ids, editions, slots);
  }

  /** What is left of an artifact that runs out, 1 to 0 (the mug empties, the can is crushed). */
  setArtifactLife(id: string, left: number): void { this.dock.setLife(id, left); }

  /** An artifact pays out: it hops in its bay. */
  pulseArtifact(id: string): void { this.dock.pulse(id); }

  setRigHover(id: string | null): void { this.dock.setHover(id); }

  /** The dice are out: clamp the artifacts in their bays until the next node. */
  setRigLocked(locked: boolean): void { this.dock.setLocked(locked); }

  /** Drag preview: artifact `from` follows the pointer's x; the others make room at `to`. */
  setRigDrag(drag: { from: number; screenX: number; to: number } | null, vw: number, vh: number): void {
    if (!drag) { this.dock.setDrag(null); return; }
    const y = this.project(new THREE.Vector3(0, DOCK.top + 0.5, DOCK.z), vw, vh).y;
    this.raycaster.setFromCamera(new THREE.Vector2((drag.screenX / vw) * 2 - 1, -(y / vh) * 2 + 1), this.camera);
    const hit = new THREE.Vector3();
    const ok = this.raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), -DOCK.z), hit);
    this.dock.setDrag({ from: drag.from, x: ok ? hit.x : 0, to: drag.to });
  }

  /** Screen rect (virtual px) of each installed artifact, in rig order: hover and drag targets. */
  rigItemRects(vw: number, vh: number): { id: string; x: number; y: number; w: number; h: number }[] {
    return this.dock.anchors().map(a => ({ id: a.id, ...this.boxRect(this.camera, a.p.x, a.scale, vw, vh) }));
  }

  /** Screen x of every bay centre, left to right (drop targets). */
  rigBayCentres(vw: number, vh: number): number[] {
    return this.dock.bayCentres().map(x => this.project(new THREE.Vector3(x, DOCK.top, DOCK.z), vw, vh).x);
  }

  /** The whole dock with room for its artifacts, on screen now, or once the market camera has arrived. */
  rigDockRect(vw: number, vh: number, market = false): { x: number; y: number; w: number; h: number } {
    let cam = this.camera;
    if (market) {
      cam = this.camera.clone();
      cam.position.copy(this.mktBase);
      cam.lookAt(this.mktLook);
      cam.updateMatrixWorld();
    }
    const pts = [
      [-DOCK.halfW, DOCK.top - 0.1, DOCK.front], [DOCK.halfW, DOCK.top - 0.1, DOCK.front],
      [-DOCK.halfW, DOCK.top + ITEM_BOX.height, DOCK.z], [DOCK.halfW, DOCK.top + ITEM_BOX.height, DOCK.z],
    ];
    return this.rectOf(cam, pts, vw, vh);
  }

  /** Where an artifact is on screen (payout numbers fly from here). */
  artifactScreenPos(id: string, vw: number, vh: number): { x: number; y: number } | null {
    const a = this.dock.anchors().find(x => x.id === id);
    return a ? this.project(a.p.clone().add(new THREE.Vector3(0, ITEM_BOX.height * a.scale * 0.7, 0)), vw, vh) : null;
  }

  private boxRect(cam: THREE.Camera, x: number, scale: number, vw: number, vh: number) {
    const hw = ITEM_BOX.halfW * scale;
    const hd = ITEM_BOX.halfD * scale;
    const top = DOCK.top + ITEM_BOX.height * scale;
    const pts: number[][] = [];
    for (const dx of [-hw, hw]) for (const dz of [-hd, hd]) for (const y of [DOCK.top, top]) pts.push([x + dx, y, DOCK.z + dz]);
    return this.rectOf(cam, pts, vw, vh);
  }

  private rectOf(cam: THREE.Camera, pts: number[][], vw: number, vh: number) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const v = new THREE.Vector3();
    for (const [x, y, z] of pts) {
      v.set(x, y, z).project(cam);
      const sx = (v.x * 0.5 + 0.5) * vw;
      const sy = (-v.y * 0.5 + 0.5) * vh;
      x0 = Math.min(x0, sx); x1 = Math.max(x1, sx); y0 = Math.min(y0, sy); y1 = Math.max(y1, sy);
    }
    return { x: Math.round(x0), y: Math.round(y0), w: Math.round(x1 - x0), h: Math.round(y1 - y0) };
  }

  /** Shift bench accent lighting, wall sign, and switch glow to match the active corporation. */
  setCorpTheme(corpId: string): void {
    const theme = corpVisualFor(corpId);
    this.bench.setCorpTheme(theme);
    this.dock.setAccent(theme.glow);
    this.hemiLight.color.set(theme.hemiSky);
    this.hemiLight.groundColor.set(theme.hemiGround);
    this.keyLight.color.set(theme.key);
    this.keyLight.intensity = theme.keyIntensity;
    this.fillLight.color.set(theme.fill);
    this.fillLight.intensity = theme.fillIntensity;
    this.corpLight.color.set(theme.glow);
    this.corpLight.intensity = theme.accentIntensity;
  }

  /** Create or drop die views to match the pool. New dice are set down in rows. */
  syncPool(dice: readonly Die[]): void {
    const keep = new Set(dice.map(d => d.id));
    for (const [id, v] of this.views) {
      if (!keep.has(id)) {
        this.scene.remove(v.group, v.marker);
        v.dispose();
        this.views.delete(id);
      }
    }
    const cols = Math.min(dice.length, 7);
    dice.forEach((die, i) => {
      if (this.views.has(die.id)) return;
      const v = new DieView(die, this.markerTex);
      const row = Math.floor(i / cols);
      const inRow = Math.min(cols, dice.length - row * cols);
      const col = i % cols;
      const pose = restingPose(solidForType(die.type), -((inRow - 1) * 1.7) / 2 + col * 1.7, 1.6 - row * 1.8);
      v.group.position.copy(pose.p);
      v.group.quaternion.copy(pose.q);
      this.views.set(die.id, v);
      this.scene.add(v.group, v.marker);
    });
  }

  get throwing(): boolean {
    return !!this.recording;
  }

  /**
   * Throw the given dice. `values` are the engine's results; the faces will
   * show them when the dice come to rest.
   */
  throwDice(values: Map<number, number>, opts: { onImpact?: (i: Impact) => void; onSettled: () => void; fromTitle?: boolean }): void {
    for (const v of this.views.values()) v.finishAnim();
    const thrown = [...values.keys()].filter(id => this.views.has(id)).map(id => {
      const v = this.views.get(id)!;
      return { id, solid: v.model.solid, accept: restFacesFor(v.die.type, values.get(id)!) };
    });
    const fixed = [...this.views.values()]
      .filter(v => !values.has(v.die.id))
      .map(v => ({ id: v.die.id, solid: v.model.solid, pose: { p: v.group.position.clone(), q: v.group.quaternion.clone() } }));
    this.recording = simulateThrow(this.bounds, thrown, fixed, { fromTitle: opts.fromTitle });
    this.playT = 0;
    this.impactIdx = 0;
    this.pending = { values, onImpact: opts.onImpact, onSettled: opts.onSettled };
    for (const { id } of thrown) {
      const v = this.views.get(id)!;
      // Decide the face remap now, from the recording's final pose.
      const end: Pose = { p: new THREE.Vector3(), q: new THREE.Quaternion() };
      samplePose(this.recording, id, this.recording.steps - 1, end);
      v.showResult(end.q, values.get(id)!);
    }
  }

  /** The value on whichever face of each die is up (for tests and debugging). */
  visibleFaces(): Map<number, number> {
    const out = new Map<number, number>();
    for (const v of this.views.values()) out.set(v.die.id, v.shownValue());
    return out;
  }

  /** Dice ids ordered left to right as they lie on the table. */
  payoutOrder(): number[] {
    return [...this.views.values()].sort((a, b) => a.group.position.x - b.group.position.x).map(v => v.die.id);
  }

  setLocked(id: number, locked: boolean): void {
    const v = this.views.get(id);
    if (v) v.locked = locked;
  }

  setHover(id: number | null): void {
    for (const v of this.views.values()) v.hover = v.die.id === id;
  }

  /**
   * Change the value a resting die shows, without a throw (abilities, boss
   * rules). It hops and flips, or glitches its painted face, in place: x and z
   * do not move, so payout order is unchanged. visibleFaces() is exact as soon
   * as the animation ends (immediately when animate is false).
   */
  setDieValue(id: number, value: number, animate = true): void {
    this.views.get(id)?.changeValue(value, animate);
  }

  /** True while any die is still animating a setDieValue change. */
  get changingValues(): boolean {
    for (const v of this.views.values()) if (v.animating) return true;
    return false;
  }

  /** Mark a die that will not score (red bracket, dimmed body; caged when quarantined). null clears. */
  setRefused(id: number, reason: RefusedReason | null): void {
    this.views.get(id)?.setRefused(reason);
  }

  popDie(id: number): void {
    const v = this.views.get(id);
    if (v) { v.pop = 1; v.flash = 1; }
  }

  refreshFaces(dice: readonly Die[]): void {
    for (const d of dice) {
      const v = this.views.get(d.id);
      if (v && DICE[d.type].mirrors) v.repaintUp(d.scoringValue);
    }
  }

  setIntegrity(fraction: number): void {
    this.integrity = Math.max(0, Math.min(1, fraction));
    this.machine?.setIntegrity(this.integrity);
    this.glowLight.intensity = 1.5 + 5 * this.integrity;
  }

  /** A payload landed: the machine jolts, sparks, glitches; the lattice flashes. */
  hitFirewall(strength = 1): void {
    this.machine?.hit(strength);
    this.glowLight.intensity += 6 * strength;
  }

  /** The node falls: lattice collapses, the machine crashes and powers down. */
  breach(): void {
    this.machine?.breach();
    this.glowLight.color.set(PAL.lime);
  }

  /**
   * Set up the machine for a node. `bossId` picks the boss's machine; ordinary
   * nodes get a server rack or a firewall appliance (`nodeKind` 'rack' |
   * 'appliance', or alternate when omitted). Cables re-plug into its ports.
   */
  resetNode(boss: boolean, bossId: string | null = null, nodeKind?: string): void {
    const kind = machineKind(boss, bossId, nodeKind, this.nodeCount++ % 2 ? 'appliance' : 'rack');
    if (this.machine) {
      this.scene.remove(this.machine.root, this.machine.fx);
      this.machine.dispose();
    }
    const m = new Machine(MACHINE_BUILDERS[kind](), kind);
    m.root.position.copy(WorldScene.MACHINE_POS);
    m.root.scale.setScalar(1.15);
    m.setSource(this.machineScreen);
    m.spawn();
    this.scene.add(m.root, m.fx);
    this.machine = m;
    this.integrity = 1;
    m.setIntegrity(1);
    this.glowLight.color.set(PAL.red);
    this.glowLight.intensity = 6.5;
    const con = m.portWorld('console');
    const mg = m.portWorld('mgmt');
    const usb = m.portWorld('usb');
    this.cables.console.connect(this.deck.console, { ...con, plug: 'rj45' });
    this.cables.mgmt.connect({ ...this.bench.switchPorts[7], plug: 'rj45' }, { ...mg, plug: 'rj45' });
    this.injector.position.copy(usb.p);
    this.injector.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), usb.n);
  }

  /**
   * The canvas the UI draws the opponent's face and readouts on (about 96×72;
   * any size works). Sampled every frame onto the machine's screen, and kept
   * across nodes. null restores the built-in status screen.
   */
  setMachineScreen(canvas: HTMLCanvasElement | null): void {
    this.machineScreen = canvas;
    this.machine?.setSource(canvas);
  }

  /** The canvas mirrored on the in-world laptop terminal (null: a waiting prompt). */
  setTerminalScreen(canvas: HTMLCanvasElement | null): void {
    this.bench.setTerminalSource(canvas);
  }

  /**
   * An execute's payload is launching: light runs down the cables from the
   * deck, through the switch, into the machine.
   */
  pulseCables(strength = 1): void {
    const s = Math.max(0.3, Math.min(2, strength));
    this.cables.console.pulse(s, 0);
    this.cables.uplink.pulse(s, 0);
    this.cables.mgmt.pulse(s, 0.32);
    this.cables.term.pulse(s * 0.6, 0);
    this.deckLeds.burst = 1;
    setTimeout(() => this.bench.activity(), 250);
  }

  /** World → virtual-pixel coordinates. */
  project(p: THREE.Vector3, vw: number, vh: number): { x: number; y: number } {
    const v = p.clone().project(this.camera);
    return { x: (v.x * 0.5 + 0.5) * vw, y: (-v.y * 0.5 + 0.5) * vh };
  }

  dieScreenPos(id: number, vw: number, vh: number): { x: number; y: number } | null {
    const v = this.views.get(id);
    return v ? this.project(v.group.position.clone().add(new THREE.Vector3(0, 0.6, 0)), vw, vh) : null;
  }

  /** Where the machine's screen is on screen (damage numbers fly there). */
  coreScreenPos(vw: number, vh: number) {
    return this.project(this.machine ? this.machine.screenWorld() : WorldScene.MACHINE_POS.clone().setY(2), vw, vh);
  }

  /** The die under a virtual-pixel point, if any. */
  pick(x: number, y: number, vw: number, vh: number): number | null {
    this.raycaster.setFromCamera(new THREE.Vector2((x / vw) * 2 - 1, -(y / vh) * 2 + 1), this.camera);
    const hits = this.raycaster.intersectObjects([...this.views.values()].map(v => v.mesh), true);
    return hits.length ? (hits[0].object.userData.dieId as number) : null;
  }

  update(dt: number): void {
    this.time += dt;
    this.marketBlend += ((this.marketOn ? 1 : 0) - this.marketBlend) * Math.min(1, dt * 4.5);
    if (Math.abs(this.marketBlend - (this.marketOn ? 1 : 0)) < 0.001) this.marketBlend = this.marketOn ? 1 : 0;
    this.placeCamera();
    this.glowLight.intensity += (1.5 + 5 * this.integrity - this.glowLight.intensity) * Math.min(1, dt * 4);
    // The machine watches the dice: hand it their centre.
    let focus: THREE.Vector3 | undefined;
    if (this.views.size) {
      focus = new THREE.Vector3();
      for (const v of this.views.values()) focus.add(v.group.position);
      focus.divideScalar(this.views.size);
    }
    this.machine?.update(dt, focus);
    this.bench.update(dt);
    this.dock.update(dt);
    this.deckLeds.update(this.time, dt);
    for (const c of Object.values(this.cables)) c.update(dt);

    const rec = this.recording;
    if (rec && this.pending) {
      this.playT += dt * SIM_HZ;
      while (this.impactIdx < rec.impacts.length && rec.impacts[this.impactIdx].step <= this.playT) {
        // Index first: an optional call skips evaluating its argument when there is no handler.
        const impact = rec.impacts[this.impactIdx++];
        this.pending.onImpact?.(impact);
      }
      for (const id of rec.frames.keys()) {
        const v = this.views.get(id);
        if (!v || !samplePose(rec, id, this.playT, this.pose)) continue;
        v.group.position.copy(this.pose.p);
        v.group.quaternion.copy(this.pose.q);
      }
      if (this.playT >= rec.steps - 1) {
        for (const id of rec.frames.keys()) this.views.get(id)?.settle();
        const done = this.pending.onSettled;
        this.recording = null;
        this.pending = null;
        done();
      }
    }
    for (const v of this.views.values()) v.update(dt);
  }
}
