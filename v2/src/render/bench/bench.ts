/**
 * The workbench: where the player sits. A lit, lived-in hardware bench, not a
 * void: warm wood under a task lamp, a pegboard wall with tools and a patch
 * panel, posters only someone in the trade would hang, and the clutter of the
 * job (multimeter, soldering stand, card reader, a bare SBC, an energy drink,
 * sticky notes with passwords on them, as is tradition).
 *
 * It also owns the player's own kit beside the tray: the managed switch the
 * patch cables run through, and the rugged laptop terminal whose screen the UI
 * can draw onto.
 */
import * as THREE from 'three';
import { drawText } from '../../ui/pixel-font';
import { canvasTexture } from '../painters';
import { mix } from '../palette';
import { glowOnly, lit, toon } from './materials';
import { Leds, box, cyl, decal, label, mergeStatic, painted } from './props';

export const DESK_Y = -0.36;
export const WALL_Z = -11;

export interface CorpVisualConfig {
  readonly id: string;
  readonly sign: string;
  readonly sub: string;
  readonly accent: string;
  readonly glow: string;
  readonly wall: string;
  readonly key: string;
  readonly keyIntensity: number;
  readonly fill: string;
  readonly fillIntensity: number;
  readonly hemiSky: string;
  readonly hemiGround: string;
  readonly accentIntensity: number;
}

export const CORP_VISUALS: Readonly<Record<string, CorpVisualConfig>> = {
  omnidyne: {
    id: 'omnidyne', sign: 'OMNIDYNE', sub: 'CORP NET',
    accent: '#4a7ec7', glow: '#66b2ff', wall: '#5d6478',
    key: '#ffe2b8', keyIntensity: 2.8, fill: '#94b8de', fillIntensity: 0.75,
    hemiSky: '#c8d2ff', hemiGround: '#6a4a34', accentIntensity: 2.6,
  },
  kairos: {
    id: 'kairos', sign: 'KAIROS', sub: 'BIOTECH',
    accent: '#26c9a8', glow: '#4cf5d4', wall: '#4b6a6e',
    key: '#e6fff8', keyIntensity: 2.75, fill: '#73ebdc', fillIntensity: 0.85,
    hemiSky: '#b8f2eb', hemiGround: '#505a54', accentIntensity: 3.2,
  },
  helix: {
    id: 'helix', sign: 'HELIX', sub: 'CAPITAL',
    accent: '#d9b85b', glow: '#f5d97e', wall: '#635f56',
    key: '#fff0c8', keyIntensity: 2.8, fill: '#e0cf96', fillIntensity: 0.78,
    hemiSky: '#e8e0c5', hemiGround: '#665438', accentIntensity: 3.0,
  },
  zentra: {
    id: 'zentra', sign: 'ZENTRA', sub: 'DEFENSE',
    accent: '#e85a35', glow: '#ff7040', wall: '#5e5052',
    key: '#ffd4aa', keyIntensity: 2.7, fill: '#ff8a6b', fillIntensity: 0.8,
    hemiSky: '#dec2c0', hemiGround: '#6b4232', accentIntensity: 3.4,
  },
  nullsec: {
    id: 'nullsec', sign: 'NULLSEC', sub: 'ORBITAL',
    accent: '#8668e0', glow: '#a88aff', wall: '#47425e',
    key: '#dcd4f5', keyIntensity: 2.38, fill: '#9b82e8', fillIntensity: 0.84,
    hemiSky: '#b4a8e6', hemiGround: '#4a3e54', accentIntensity: 3.6,
  },
  archon: {
    id: 'archon', sign: 'ARCHON', sub: 'AI CORE',
    accent: '#98ebff', glow: '#d6fbff', wall: '#5a6c7a',
    key: '#eefaff', keyIntensity: 2.88, fill: '#c4f2ff', fillIntensity: 0.9,
    hemiSky: '#d8f6ff', hemiGround: '#525d6b', accentIntensity: 3.2,
  },
};

export function corpVisualFor(corpId: string): CorpVisualConfig {
  return CORP_VISUALS[corpId.trim().toLowerCase()] ?? CORP_VISUALS.omnidyne;
}

const hash = (x: number, y: number, s = 0) => {
  let h = (x * 374761393 + y * 668265263 + s * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

/** Butcher-block bench top: long planks, grain streaks, a few burns and scuffs. */
function paintWood(w: number, h: number) {
  return painted(w, h, (ctx) => {
    const base = ['#8a6446', '#83603f', '#906a4a', '#7d5a3c'];
    for (let y = 0; y < h; y++) {
      const plank = Math.floor(y / 8);
      for (let x = 0; x < w; x++) {
        const off = Math.floor(hash(plank, 0, 3) * 40);
        const n = hash(Math.floor((x + off) / 3), y, 5);
        let c = base[plank % 4];
        if (n < 0.12) c = mix(c, '#5a3e2a', 0.5);
        else if (n > 0.93) c = mix(c, '#b08a64', 0.45);
        if (y % 8 === 7) c = '#4e3726';
        if ((x + off * 3) % 47 === 0 && y % 8 !== 7) c = '#4e3726';
        ctx.fillStyle = c;
        ctx.fillRect(x, y, 1, 1);
      }
    }
    // Iron burns and a coffee ring.
    ctx.fillStyle = '#3a281c';
    for (let i = 0; i < 6; i++) ctx.fillRect(Math.floor(hash(i, 1, 9) * w), Math.floor(hash(i, 2, 9) * h), 2, 1);
  });
}

/** Pegboard: tan hardboard with a grid of dark holes. */
function paintPegboard(w: number, h: number) {
  return painted(w, h, (ctx) => {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      ctx.fillStyle = hash(x, y, 7) < 0.08 ? '#a67f57' : '#b88f64';
      ctx.fillRect(x, y, 1, 1);
    }
    ctx.fillStyle = '#5a412c';
    for (let y = 2; y < h; y += 5) for (let x = 2; x < w; x += 5) ctx.fillRect(x, y, 1, 1);
  });
}

function poster(lines: string[], fg: string, bg: string, accent: string, w = 40, h = 52) {
  return painted(w, h, (ctx) => {
    ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = accent; ctx.fillRect(0, 0, w, 3); ctx.fillRect(0, h - 3, w, 3);
    // A padlock glyph.
    ctx.fillStyle = accent;
    ctx.fillRect(w / 2 - 6, 10, 12, 10);
    ctx.fillRect(w / 2 - 4, 5, 2, 6); ctx.fillRect(w / 2 + 2, 5, 2, 6); ctx.fillRect(w / 2 - 4, 4, 8, 2);
    ctx.fillStyle = bg; ctx.fillRect(w / 2 - 1, 13, 2, 4);
    lines.forEach((l, i) => drawText(ctx, l, Math.round((w - l.length * 6 + 1) / 2), 25 + i * 9, { color: fg, shadow: null }));
  });
}

function sticky(text: string[], color = '#ffe45c') {
  return painted(16, 16, (ctx) => {
    ctx.fillStyle = color; ctx.fillRect(0, 0, 16, 16);
    ctx.fillStyle = mix(color, '#000000', 0.2); ctx.fillRect(0, 0, 16, 2);
    // Handwriting: short scrawls, a word if it fits.
    ctx.fillStyle = '#2a3044';
    text.forEach((t, i) => { for (let k = 0; k < t.length * 2 && k < 13; k++) if (t.charCodeAt(k % t.length) % 3) ctx.fillRect(1 + k, 4 + i * 4, 1, 1 + (k % 2)); });
  });
}

export interface PortAnchor { p: THREE.Vector3; n: THREE.Vector3 }

export class Bench {
  readonly group = new THREE.Group();
  readonly leds = new Leds();
  /** The switch's ports: [0] takes the deck's uplink, [7] goes to the machine. */
  readonly switchPorts: PortAnchor[] = [];
  readonly laptopPort: PortAnchor;
  readonly stripPort: PortAnchor;
  readonly switchPower: PortAnchor;
  private termTex: THREE.CanvasTexture;
  private termFallback: HTMLCanvasElement;
  private termSource: HTMLCanvasElement | null = null;
  private termMat: THREE.MeshBasicMaterial;
  private wallMat: THREE.MeshToonMaterial;
  private switchStripeMat: THREE.MeshToonMaterial;
  private switchGlowMat: THREE.MeshBasicMaterial;
  private signTrimMat: THREE.MeshBasicMaterial;
  private signCanvas: HTMLCanvasElement;
  private signTex: THREE.CanvasTexture;
  private signGlowMat: THREE.MeshBasicMaterial;
  private corpId = 'omnidyne';
  private t = 0;

  constructor() {
    const g = this.group;
    // ---- Bench top and wall --------------------------------------------------
    const wood = paintWood(128, 64);
    wood.wrapS = wood.wrapT = THREE.RepeatWrapping;
    wood.repeat.set(5, 4.6);
    const desk = new THREE.Mesh(new THREE.PlaneGeometry(44, 34), toon({ map: wood }));
    desk.rotation.x = -Math.PI / 2;
    desk.position.set(0, DESK_Y, WALL_Z + 17);
    desk.receiveShadow = true;
    g.add(desk);
    // Front edge of the bench, so wide/portrait screens see wood, not a cliff.
    g.add(box(44, 0.5, 0.4, '#5e4330', [0, DESK_Y - 0.25, WALL_Z + 34]));
    this.wallMat = toon({ color: CORP_VISUALS.omnidyne.wall });
    const wall = new THREE.Mesh(new THREE.PlaneGeometry(44, 20), this.wallMat);
    wall.position.set(0, DESK_Y + 10, WALL_Z);
    wall.receiveShadow = true;
    g.add(wall);
    // Backsplash strip along the wall.
    g.add(box(44, 0.5, 0.12, '#3f4556', [0, DESK_Y + 0.25, WALL_Z + 0.06]));
    const peg = paintPegboard(120, 50);
    const pegboard = new THREE.Mesh(new THREE.PlaneGeometry(24, 10), toon({ map: peg }));
    pegboard.position.set(0, DESK_Y + 0.6 + 5, WALL_Z + 0.08);
    pegboard.receiveShadow = true;
    g.add(pegboard);
    g.add(box(24.3, 0.16, 0.16, '#6b4a30', [0, DESK_Y + 0.6, WALL_Z + 0.1]));

    // ---- Corp network wall sign (pegboard right of machine) -----------------
    const pz = WALL_Z + 0.2;
    this.signTrimMat = lit(CORP_VISUALS.omnidyne.glow);
    this.signGlowMat = new THREE.MeshBasicMaterial({
      color: CORP_VISUALS.omnidyne.glow,
      transparent: true,
      opacity: 0.22,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const signGroup = new THREE.Group();
    signGroup.position.set(4.15, 1.95, pz + 0.04);
    const housing = box(2.15, 0.78, 0.10, '#1e1d29', [0, 0, 0]);
    housing.userData.live = true;
    signGroup.add(housing);
    const topBar = new THREE.Mesh(new THREE.BoxGeometry(2.05, 0.045, 0.04), this.signTrimMat);
    topBar.position.set(0, 0.34, 0.05);
    const botBar = new THREE.Mesh(new THREE.BoxGeometry(2.05, 0.035, 0.04), this.signTrimMat);
    botBar.position.set(0, -0.34, 0.05);
    const halo = glowOnly(new THREE.Mesh(new THREE.PlaneGeometry(2.4, 1.0), this.signGlowMat));
    halo.position.set(0, 0, 0.02);
    signGroup.add(topBar, botBar, halo);
    this.signCanvas = document.createElement('canvas');
    this.signCanvas.width = 64;
    this.signCanvas.height = 22;
    this.signTex = canvasTexture(this.signCanvas);
    const signFace = new THREE.Mesh(new THREE.PlaneGeometry(1.96, 0.62), new THREE.MeshBasicMaterial({ map: this.signTex, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }));
    signFace.position.set(0, 0, 0.072);
    signGroup.add(signFace);
    g.add(signGroup);
    this.drawCorpSign(CORP_VISUALS.omnidyne);

    // ---- On the pegboard --------------------------------------------------------
    // Patch panel, 24 ports, a few patch leads hanging out of it in loops.
    g.add(box(4.4, 0.45, 0.25, '#24222f', [-5.5, 3.2, pz]));
    for (let i = 0; i < 24; i++) g.add(box(0.13, 0.11, 0.02, '#0b0a12', [-7.4 + i * 0.165, 3.18, pz + 0.13]));
    for (let i = 0; i < 6; i++) this.leds.add(g, [-7.4 + i * 0.66, 3.34, pz + 0.13], '#a6ff4d', { size: [0.04, 0.03, 0.02] });
    g.add(decal(1.1, 0.13, label('PATCH A 01-24', '#e8e2d0', null), [-6.6, 3.5, pz + 0.02]));
    const loopColors = ['#2f6bd8', '#ffb63d', '#2f6bd8', '#a6ff4d', '#ff4d5e'];
    loopColors.forEach((c, i) => {
      const x = -7.2 + i * 0.75;
      const loop = new THREE.Mesh(new THREE.TorusGeometry(0.3 + (i % 2) * 0.12, 0.04, 4, 12, Math.PI), toon({ color: c }));
      loop.position.set(x, 3.15, pz + 0.18);
      loop.rotation.set(0, 0, Math.PI);
      g.add(loop);
    });
    // Hand tools on hooks.
    const tool = (x: number, y: number, handle: string, len = 1.1) => {
      g.add(box(0.05, 0.25, 0.05, '#8f8aa0', [x, y + 0.2, pz], [Math.PI / 2, 0, 0]));
      g.add(cyl(0.09, len * 0.45, handle, [x, y - 0.1, pz + 0.12], undefined, 6));
      g.add(cyl(0.03, len * 0.55, '#cfd6ea', [x, y - 0.1 - len * 0.5, pz + 0.12], undefined, 6));
    };
    tool(2.2, 3.6, '#ff4d5e'); tool(2.6, 3.6, '#ffb63d', 0.9); tool(3.0, 3.6, '#47e5ff', 0.8);
    // Pliers and a crimper as V shapes.
    for (const [x, c] of [[3.7, '#ff4d5e'], [4.3, '#2f6bd8']] as const) {
      g.add(box(0.1, 1.0, 0.06, c, [x - 0.08, 3.2, pz + 0.08], [0, 0, 0.12]));
      g.add(box(0.1, 1.0, 0.06, c, [x + 0.08, 3.2, pz + 0.08], [0, 0, -0.12]));
      g.add(box(0.12, 0.35, 0.07, '#8f8aa0', [x, 3.85, pz + 0.08]));
    }
    // Coil of cable hung on a hook.
    const coil = new THREE.Mesh(new THREE.TorusGeometry(0.55, 0.11, 5, 14), toon({ color: '#7fd3ff' }));
    coil.position.set(-1.6, 2.9, pz + 0.15);
    g.add(coil);
    // Posters and stickers.
    g.add(decal(1.9, 2.5, poster(['ASSUME', 'BREACH'], '#e8e2d0', '#2b2a36', '#ff4d5e'), [6.8, 3.0, pz]));
    g.add(decal(1.9, 2.5, poster(['LEAST', 'PRIVLG'], '#1c1a26', '#e8e2d0', '#2f6bd8'), [9.0, 2.9, pz], [0, 0, 0.03]));
    g.add(decal(1.7, 1.2, painted(34, 24, (ctx) => {
      // A hand-drawn network diagram: boxes and lines.
      ctx.fillStyle = '#f2efe4'; ctx.fillRect(0, 0, 34, 24);
      ctx.fillStyle = '#2f6bd8';
      for (const [x, y] of [[3, 3], [24, 3], [13, 12], [3, 18], [24, 18]]) ctx.fillRect(x, y, 7, 4);
      ctx.fillStyle = '#ff4d5e';
      for (let i = 0; i < 10; i++) { ctx.fillRect(10 + i, 5, 1, 1); ctx.fillRect(16, 7 + i % 5, 1, 1); }
      drawText(ctx, 'DMZ', 12, 18, { color: '#ff4d5e', shadow: null });
    }), [-9.6, 2.6, pz], [0, 0, -0.04]));
    g.add(decal(0.6, 0.6, sticky(['root', 'toor']), [-2.6, 1.9, pz + 0.02], [0, 0, 0.1]));
    g.add(decal(0.6, 0.6, sticky(['call', 'it'], '#ff8fc8'), [-3.4, 1.6, pz + 0.02], [0, 0, -0.08]));

    // ---- Task lamp (back right) -------------------------------------------------
    const lamp = new THREE.Group();
    lamp.add(cyl(0.5, 0.12, '#24222f', [0, 0.06, 0], undefined, 10));
    lamp.add(box(0.12, 2.6, 0.12, '#3a3747', [0, 1.3, 0], [0, 0, 0.35]));
    lamp.add(box(0.12, 2.4, 0.12, '#3a3747', [-0.9, 3.2, 0], [0, 0, -1.0]));
    const shade = cyl(0.55, 0.7, '#ffb63d', [-2.0, 3.7, 0], [0, 0, -0.5], 10, 0.2);
    lamp.add(shade);
    const bulb = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 0.04, 10), new THREE.MeshBasicMaterial({ color: '#fff1c8' }));
    bulb.position.set(-2.18, 3.36, 0);
    bulb.rotation.z = -0.5;
    lamp.add(bulb);
    lamp.position.set(9.4, DESK_Y, WALL_Z + 2.6);
    g.add(lamp);

    // ---- Desk clutter ----------------------------------------------------------------
    const y0 = DESK_Y;
    // Multimeter: yellow body, grey face, LCD, dial, probes trailing.
    const mm = new THREE.Group();
    mm.add(box(0.9, 0.22, 1.5, '#ffb63d', [0, 0.11, 0]));
    mm.add(box(0.7, 0.04, 1.2, '#3a3747', [0, 0.24, 0]));
    mm.add(box(0.5, 0.02, 0.3, '#a8b89a', [0, 0.27, -0.35]));
    mm.add(cyl(0.18, 0.06, '#16151f', [0, 0.28, 0.15], undefined, 8));
    mm.add(box(0.04, 0.02, 0.9, '#ff4d5e', [0.25, 0.04, 1.1], [0, 0.3, 0]));
    mm.add(box(0.04, 0.02, 0.9, '#16151f', [-0.2, 0.04, 1.1], [0, -0.2, 0]));
    mm.position.set(9.0, y0, -2.6);
    mm.rotation.y = -0.4;
    g.add(mm);
    // Soldering station: base, coiled holder, iron, brass sponge.
    const sol = new THREE.Group();
    sol.add(box(1.0, 0.3, 0.8, '#3a3747', [0, 0.15, 0]));
    sol.add(box(0.5, 0.12, 0.04, '#ff4d5e', [0, 0.18, 0.41]));
    sol.add(cyl(0.18, 0.5, '#8f8aa0', [0.9, 0.35, 0], [0, 0, -0.7], 8));
    sol.add(cyl(0.06, 1.0, '#47e5ff', [1.1, 0.55, 0], [0, 0, -0.9], 6));
    sol.add(cyl(0.25, 0.1, '#ffd27a', [0.4, 0.05, 0.6], undefined, 8));
    sol.position.set(-9.4, y0, -5.2);
    g.add(sol);
    // RFID card reader with a badge lying on it.
    g.add(box(0.8, 0.12, 0.8, '#24222f', [-3.3, y0 + 0.06, -9.2]));
    this.leds.add(g, [-3.0, y0 + 0.14, -8.85], '#47e5ff', { rate: 0.8, duty: 0.2 });
    g.add(box(0.55, 0.02, 0.85, '#e8e2d0', [-3.35, y0 + 0.14, -9.15], [0, 0.3, 0]));
    // Bare single-board computer: green PCB, chips, header pins.
    const sbc = new THREE.Group();
    sbc.add(box(1.0, 0.04, 0.66, '#2f7a4a', [0, 0.06, 0]));
    sbc.add(box(0.26, 0.06, 0.26, '#16151f', [-0.1, 0.11, 0]));
    sbc.add(box(0.3, 0.14, 0.2, '#cfd6ea', [0.38, 0.13, 0.15]));
    sbc.add(box(0.7, 0.06, 0.06, '#ffd27a', [0, 0.11, -0.27]));
    this.leds.add(sbc, [-0.4, 0.1, 0.25], '#ff4d5e', { steady: true, size: [0.04, 0.03, 0.04] });
    for (const [x, z] of [[-0.45, -0.28], [0.45, -0.28], [-0.45, 0.28], [0.45, 0.28]]) sbc.add(box(0.06, 0.06, 0.06, '#8f8aa0', [x, 0.02, z]));
    sbc.position.set(4.6, y0, -8.6);
    sbc.rotation.y = 0.3;
    g.add(sbc);
    // Energy drink: a can with a loud band.
    const can = new THREE.Group();
    can.add(cyl(0.22, 0.75, '#a6ff4d', [0, 0.375, 0], undefined, 10));
    can.add(cyl(0.225, 0.2, '#16151f', [0, 0.45, 0], undefined, 10));
    can.add(cyl(0.2, 0.03, '#cfd6ea', [0, 0.76, 0], undefined, 10));
    can.position.set(-8.6, y0, -1.6);
    g.add(can);
    // A second, crushed one.
    g.add(cyl(0.22, 0.3, '#a6ff4d', [-9.2, y0 + 0.15, -0.6], [0.2, 0, 1.4], 8));
    // Sticky notes on the bench.
    g.add(decal(0.6, 0.6, sticky(['admin', 'admin']), [8.4, y0 + 0.025, 0.8], [-Math.PI / 2, 0, 0.3]));
    g.add(decal(0.6, 0.6, sticky(['vlan', '42'], '#7fd3ff'), [-8.2, y0 + 0.025, 1.5], [-Math.PI / 2, 0, -0.2]));
    // Cable spool against the wall.
    const spool = new THREE.Group();
    spool.add(cyl(1.0, 0.12, '#8a6446', [0, 1.0, -0.4], [Math.PI / 2, 0, 0], 12));
    spool.add(cyl(1.0, 0.12, '#8a6446', [0, 1.0, 0.4], [Math.PI / 2, 0, 0], 12));
    spool.add(cyl(0.7, 0.7, '#2f6bd8', [0, 1.0, 0], [Math.PI / 2, 0, 0], 12));
    spool.position.set(-10.2, y0, WALL_Z + 1.6);
    g.add(spool);
    // Power strip against the backsplash.
    g.add(box(2.6, 0.24, 0.5, '#e8e2d0', [3.2, y0 + 0.12, WALL_Z + 0.6]));
    this.leds.add(g, [2.0, y0 + 0.26, WALL_Z + 0.6], '#ff4d5e', { steady: true, size: [0.08, 0.04, 0.08] });
    for (let i = 0; i < 5; i++) g.add(box(0.2, 0.02, 0.24, '#24222f', [2.5 + i * 0.4, y0 + 0.245, WALL_Z + 0.6]));
    this.stripPort = { p: new THREE.Vector3(3.3, y0 + 0.25, WALL_Z + 0.6), n: new THREE.Vector3(0, 1, 0) };

    // ---- The managed switch (player's kit) -----------------------------------
    const sw = new THREE.Group();
    sw.add(box(2.6, 0.4, 1.1, '#3a3747', [0, 0.2, 0]));
    this.switchStripeMat = toon({
      color: CORP_VISUALS.omnidyne.accent,
      emissive: new THREE.Color(CORP_VISUALS.omnidyne.glow),
      emissiveIntensity: 0.22,
    });
    const swStripe = box(2.62, 0.06, 1.12, this.switchStripeMat, [0, 0.37, 0]);
    swStripe.userData.live = true;
    sw.add(swStripe);
    this.switchGlowMat = lit(CORP_VISUALS.omnidyne.glow);
    const swGlow = new THREE.Mesh(new THREE.BoxGeometry(2.44, 0.03, 0.03), this.switchGlowMat);
    swGlow.position.set(0, 0.365, 0.565);
    swGlow.userData.live = true;
    sw.add(swGlow);
    for (let i = 0; i < 8; i++) {
      const x = -1.0 + i * 0.22;
      sw.add(box(0.16, 0.13, 0.03, '#0b0a12', [x, 0.17, 0.56]));
      this.leds.add(sw, [x - 0.05, 0.29, 0.56], '#a6ff4d', { size: [0.04, 0.03, 0.02], rate: 3 + Math.random() * 9, duty: 0.6 });
      this.leds.add(sw, [x + 0.05, 0.29, 0.56], '#ffb63d', { size: [0.04, 0.03, 0.02], rate: 1 + Math.random() * 3, duty: 0.3 });
      this.switchPorts.push({ p: new THREE.Vector3(x, 0.17, 0.57), n: new THREE.Vector3(0, 0, 1) });
    }
    sw.add(box(0.2, 0.12, 0.03, '#47e5ff', [1.0, 0.17, 0.56]));
    sw.add(decal(0.4, 0.1, label('MGMT', '#e8e2d0', null), [1.0, 0.3, 0.585]));
    sw.add(decal(1.4, 0.1, label('1 2 3 4 5 6 7 8', '#8f8aa0', null), [-0.23, 0.05, 0.585]));
    sw.position.set(7.4, y0, -6.2);
    sw.rotation.y = -0.35;
    g.add(sw);
    sw.updateMatrixWorld(true);
    for (const port of this.switchPorts) {
      port.p.applyMatrix4(sw.matrixWorld);
      port.n.transformDirection(sw.matrixWorld);
    }
    this.switchPower = { p: new THREE.Vector3(0.9, 0.2, -0.56).applyMatrix4(sw.matrixWorld), n: new THREE.Vector3(0, 0, -1).transformDirection(sw.matrixWorld) };

    // ---- The rugged laptop terminal (player's kit) ------------------------------
    const lap = new THREE.Group();
    const olive = '#4b513f';
    lap.add(box(2.3, 0.2, 1.6, olive, [0, 0.1, 0]));
    for (const [x, z] of [[-1.12, -0.77], [1.12, -0.77], [-1.12, 0.77], [1.12, 0.77]]) lap.add(box(0.2, 0.26, 0.2, '#24222f', [x, 0.13, z]));
    lap.add(decal(1.9, 0.9, painted(40, 18, (ctx) => {
      ctx.fillStyle = '#24222f'; ctx.fillRect(0, 0, 40, 18);
      ctx.fillStyle = '#3a3747';
      for (let y = 1; y < 14; y += 3) for (let x = 1 + (y % 2); x < 39; x += 3) ctx.fillRect(x, y, 2, 2);
      ctx.fillRect(12, 15, 16, 2);
    }), [0, 0.22, 0.05], [-Math.PI / 2, 0, 0]));
    const lid = new THREE.Group();
    lid.add(box(2.3, 1.55, 0.12, olive, [0, 0.78, 0]));
    for (const [x, y] of [[-1.12, 0.05], [1.12, 0.05], [-1.12, 1.5], [1.12, 1.5]]) lid.add(box(0.2, 0.2, 0.18, '#24222f', [x, y, 0]));
    lid.add(box(1.96, 1.24, 0.02, '#16151f', [0, 0.8, 0.065]));
    this.termFallback = document.createElement('canvas');
    this.termFallback.width = 96;
    this.termFallback.height = 64;
    this.termTex = canvasTexture(this.termFallback);
    this.termMat = new THREE.MeshBasicMaterial({ map: this.termTex, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(1.86, 1.16), this.termMat);
    screen.position.set(0, 0.8, 0.095);
    lid.add(screen);
    lid.add(decal(0.4, 0.4, sticky(['pw', '1234']), [0.9, 1.3, 0.105], [0, 0, 0.15]));
    lid.position.set(0, 0.2, -0.75);
    lid.rotation.x = -0.28;
    lap.add(lid);
    lap.position.set(-5.4, y0, -6.0);
    lap.rotation.y = 0.42;
    g.add(lap);
    lap.updateMatrixWorld(true);
    this.laptopPort = { p: new THREE.Vector3(1.16, 0.1, 0.2).applyMatrix4(lap.matrixWorld), n: new THREE.Vector3(1, 0, 0).transformDirection(lap.matrixWorld) };
    this.drawTerminal();
    mergeStatic(g, true);
  }

  /** The terminal's screen mirrors whatever canvas the UI draws (null: a waiting prompt). */
  setTerminalSource(c: HTMLCanvasElement | null): void {
    if (c === this.termSource) return;
    this.termSource = c;
    this.termTex.dispose();
    this.termTex = canvasTexture(c ?? this.termFallback);
    this.termMat.map = this.termTex;
    this.termMat.needsUpdate = true;
  }

  private drawTerminal(): void {
    const ctx = this.termFallback.getContext('2d')!;
    ctx.fillStyle = '#0b1410';
    ctx.fillRect(0, 0, 96, 64);
    const lines = ['$ nc -lvnp 4444', 'LISTENING..', '$ ./dice --arm', 'RIG READY', '$ '];
    lines.forEach((l, i) => drawText(ctx, l, 3, 3 + i * 9, { color: i % 2 ? '#a6ff4d' : '#5fbf7a', shadow: null }));
    if (Math.floor(this.t * 2) % 2 === 0) { ctx.fillStyle = '#a6ff4d'; ctx.fillRect(15, 39, 5, 7); }
  }

  update(dt: number): void {
    this.t += dt;
    this.leds.update(this.t, dt);
    if (!this.termSource) {
      if (Math.floor(this.t * 2) !== Math.floor((this.t - dt) * 2)) this.drawTerminal();
    }
    this.termTex.needsUpdate = true;
  }

  /** Shift wall tint, backlit corp sign, and switch glow to match the active corporation. */
  setCorpTheme(theme: CorpVisualConfig): void {
    this.wallMat.color.set(theme.wall);
    this.switchStripeMat.color.set(theme.accent);
    this.switchStripeMat.emissive.set(theme.glow);
    this.switchGlowMat.color.set(theme.glow);
    this.signTrimMat.color.set(theme.glow);
    this.signGlowMat.color.set(theme.glow);
    if (this.corpId !== theme.id) {
      this.corpId = theme.id;
      this.drawCorpSign(theme);
    }
  }

  private drawCorpSign(theme: CorpVisualConfig): void {
    const ctx = this.signCanvas.getContext('2d')!;
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = mix('#0d0d16', theme.wall, 0.18);
    ctx.fillRect(0, 0, 64, 22);
    ctx.fillStyle = mix('#0d0d16', theme.accent, 0.22);
    for (let y = 0; y < 22; y += 2) ctx.fillRect(0, y, 64, 1);
    ctx.fillStyle = theme.glow;
    ctx.fillRect(2, 3, 2, 16);
    drawText(ctx, theme.sign, 34, 3, { color: theme.glow, align: 'center', shadow: null });
    drawText(ctx, theme.sub, 34, 13, { color: mix('#e8e2d0', theme.accent, 0.35), align: 'center', shadow: null });
    this.signTex.needsUpdate = true;
  }

  /** Link lights go wild while a pulse crosses the switch. */
  activity(): void {
    this.leds.burst = 1;
  }
}

