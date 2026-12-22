/**
 * The machines across the bench. One per boss protocol, two for ordinary
 * nodes. Each is real security hardware pushed a little toward caricature,
 * built from boxes and cylinders and painted labels. No brands, no logos.
 *
 * Conventions: built at the origin, sitting on y = 0 (the desk), front facing
 * +z (the player). Screens are 4:3 so the UI's 96×72 face canvas fits. Ports
 * are on the front so the player's cables visibly plug in.
 */
import * as THREE from 'three';
import { drawText } from '../../ui/pixel-font';
import { canvasTexture } from '../painters';
import { glowOnly, toon } from '../bench/materials';
import { Leds, box, cyl, decal, label, painted, type V3 } from '../bench/props';
import type { MachineParts, Port } from './machine';

const front = (x: number, y: number, z: number): Port => ({ p: [x, y, z], n: [0, 0, 1] });

/** A monitor bezel with the screen rectangle cut in (screen mesh is added by Machine). */
function bezel(g: THREE.Group, w: number, h: number, d: number, color: string, pos: V3, screen: { w: number; h: number }): V3 {
  g.add(box(w, h, d, color, pos));
  // Dark recess behind the glass so the screen edge reads as an inset.
  g.add(box(screen.w + 0.08, screen.h + 0.08, 0.02, '#16151f', [pos[0], pos[1], pos[2] + d / 2 + 0.005]));
  return [pos[0], pos[1], pos[2] + d / 2 + 0.04];
}

/** A row of RJ45 jacks with link/activity LEDs, on a front face at z. */
function jacks(g: THREE.Group, leds: Leds, n: number, x0: number, y: number, z: number, pitch = 0.2) {
  for (let i = 0; i < n; i++) {
    const x = x0 + i * pitch;
    g.add(box(0.15, 0.12, 0.03, '#0b0a12', [x, y, z]));
    leds.add(g, [x - 0.05, y + 0.09, z], i % 3 === 0 ? '#ffb63d' : '#a6ff4d', { size: [0.04, 0.03, 0.02], rate: 2 + Math.random() * 8, duty: 0.6 });
  }
}

function portLabel(g: THREE.Group, text: string, pos: V3, fg = '#e8e2d0', bg: string | null = null) {
  const t = label(text, fg, bg, 1);
  const img = t.image as HTMLCanvasElement;
  const s = 0.022;
  g.add(decal(img.width * s, img.height * s, t, pos));
}

/** Vent slots painted on a panel. */
function vents(w: number, h: number, color: string, slot: string) {
  return painted(w, h, (ctx) => {
    ctx.fillStyle = color; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = slot;
    for (let y = 1; y < h - 1; y += 2) ctx.fillRect(1, y, w - 2, 1);
  });
}

/** A spinning fan behind a grille: returns the blade group to rotate. */
function fan(g: THREE.Group, r: number, pos: V3, frame = '#24222f'): THREE.Group {
  g.add(box(r * 2.2, r * 2.2, 0.06, frame, pos));
  const blades = new THREE.Group();
  for (let i = 0; i < 3; i++) {
    const b = box(r * 1.7, r * 0.34, 0.02, '#55516a', [0, 0, 0], [0, 0, (i * Math.PI) / 3]);
    blades.add(b);
  }
  blades.position.set(pos[0], pos[1], pos[2] + 0.05);
  g.add(blades);
  return blades;
}

// ---- Ordinary nodes --------------------------------------------------------------

function rack(): MachineParts {
  const g = new THREE.Group();
  const leds = new Leds();
  const W = 3.0, H = 3.0, D = 1.5;
  const frame = '#2b2a36';
  // Cabinet: two side posts, top, bottom; open front with rails.
  g.add(box(0.14, H, D, frame, [-W / 2, H / 2, 0]), box(0.14, H, D, frame, [W / 2, H / 2, 0]));
  g.add(box(W + 0.14, 0.12, D, frame, [0, H - 0.06, 0]), box(W + 0.14, 0.14, D, frame, [0, 0.07, 0]));
  g.add(box(W, H - 0.04, 0.06, '#16151f', [0, H / 2, -D / 2 + 0.04]));
  for (const x of [-W / 2 + 0.12, W / 2 - 0.12]) g.add(box(0.06, H - 0.3, 0.06, '#55516a', [x, H / 2, D / 2 - 0.05]));
  // Servers: 1U/2U boxes with drive bays and LED rows.
  const units: [number, number][] = [[0.22, 0.34], [0.6, 0.26], [0.9, 0.26], [1.2, 0.3]];
  const fans: THREE.Group[] = [];
  units.forEach(([y, h], i) => {
    g.add(box(W - 0.3, h, D - 0.2, i % 2 ? '#3a3747' : '#33313f', [0, y + h / 2, 0]));
    for (let b = 0; b < 6; b++) g.add(box(0.28, h * 0.6, 0.03, '#24222f', [-1.1 + b * 0.32, y + h / 2, (D - 0.2) / 2 + 0.01]));
    for (let l = 0; l < 6; l++) leds.add(g, [-1.15 + l * 0.32, y + h * 0.82, (D - 0.2) / 2 + 0.03], l % 4 === 0 ? '#ffb63d' : '#a6ff4d', { rate: 1 + Math.random() * 7 });
    if (i === 3) fans.push(fan(g, 0.11, [1.05, y + h / 2, (D - 0.2) / 2 + 0.02]));
  });
  // KVM console drawer with the screen, up top.
  const sp = bezel(g, 2.3, 1.55, 0.14, '#24222f', [0, 2.2, (D - 0.2) / 2 + 0.02], { w: 1.92, h: 1.44 });
  portLabel(g, 'CONSOLE', [-1.05, 0.12 + 0.2, (D - 0.2) / 2 + 0.03]);
  portLabel(g, 'MGMT', [1.05, 0.12 + 0.2, (D - 0.2) / 2 + 0.03]);
  return {
    root: g, leds,
    screen: { w: 1.92, h: 1.44, pos: sp },
    ports: { console: front(-1.05, 0.36, (D - 0.2) / 2 + 0.02), mgmt: front(1.05, 0.36, (D - 0.2) / 2 + 0.02), usb: front(0.55, 0.36, (D - 0.2) / 2 + 0.02) },
    shield: { w: 3.8, h: 3.5, z: 1.35 },
    panic: { bg: '#0b0a12', fg: '#cfd6ea', lines: ['KERNEL PANIC -', 'NOT SYNCING:', 'ATTEMPTED TO', 'KILL INIT!', '--[ END ]--'] },
    smoke: [0.5, H, 0.2],
    idle: (_t, dt, p) => { for (const f of fans) f.rotation.z += dt * 18 * p; },
  };
}

function appliance(): MachineParts {
  const g = new THREE.Group();
  const leds = new Leds();
  const W = 3.4, H = 0.8, D = 1.6;
  // Desktop firewall: a wide ribbed box on rubber feet, antennas at the back.
  for (const x of [-1.4, 1.4]) for (const z of [-0.6, 0.6]) g.add(box(0.2, 0.08, 0.2, '#0b0a12', [x, 0.04, z]));
  g.add(box(W, H, D, '#3a3747', [0, 0.08 + H / 2, 0]));
  g.add(box(W + 0.02, 0.1, D + 0.02, '#ff4d5e', [0, 0.08 + H - 0.1, 0]));
  g.add(decal(1.2, 0.5, vents(24, 10, '#3a3747', '#16151f'), [-1.0, 0.5, D / 2 + 0.03]));
  jacks(g, leds, 8, -0.15, 0.42, D / 2 + 0.02);
  for (const [x, r] of [[-1.3, 0.35], [1.3, -0.35]] as const) {
    g.add(cyl(0.05, 1.4, '#16151f', [x, 1.3, -D / 2 + 0.1], [0.15, 0, r]));
  }
  // A small monitor on a stand: the management console.
  g.add(box(0.5, 0.06, 0.5, '#24222f', [0.2, 0.08 + H + 0.03, -0.2]));
  g.add(box(0.14, 0.5, 0.14, '#24222f', [0.2, 0.08 + H + 0.3, -0.2]));
  const sp = bezel(g, 2.25, 1.72, 0.16, '#24222f', [0.2, 0.08 + H + 1.2, -0.12], { w: 1.92, h: 1.44 });
  leds.add(g, [-1.45, 0.65, D / 2 + 0.01], '#a6ff4d', { steady: true, size: [0.06, 0.06, 0.02] });
  portLabel(g, 'CONSOLE', [-1.45, 0.32, D / 2 + 0.02]);
  portLabel(g, 'MGMT', [1.55, 0.6, D / 2 + 0.02]);
  return {
    root: g, leds,
    screen: { w: 1.92, h: 1.44, pos: sp },
    ports: { console: front(-1.45, 0.2, D / 2 + 0.01), mgmt: front(1.55, 0.42, D / 2 + 0.01), usb: front(-0.45, 0.24, D / 2 + 0.01) },
    shield: { w: 4.0, h: 3.6, z: 1.4 },
    panic: { bg: '#0b0a12', fg: '#ff4d5e', lines: ['POLICY ENGINE', 'HALTED', 'FAIL-OPEN', 'ALL TRAFFIC', 'PERMITTED'] },
    smoke: [0, 0.9, 0],
  };
}

// ---- Bosses ------------------------------------------------------------------------

/** DR. SCRUBB: a beige 1998 tower with a CRT, and a USB quarantine drawer. */
function antivirus(): MachineParts {
  const g = new THREE.Group();
  const leds = new Leds();
  const beige = '#d9cfae';
  const beigeDark = '#b3a985';
  // Tower.
  g.add(box(1.0, 2.1, 1.8, beige, [-1.45, 1.05, 0]));
  g.add(box(0.8, 0.22, 0.03, beigeDark, [-1.45, 1.75, 0.91]));
  g.add(box(0.8, 0.22, 0.03, beigeDark, [-1.45, 1.48, 0.91]));
  g.add(box(0.5, 0.05, 0.03, '#24222f', [-1.45, 1.18, 0.91]));
  leds.add(g, [-1.75, 0.95, 0.92], '#a6ff4d', { steady: true });
  leds.add(g, [-1.6, 0.95, 0.92], '#ffb63d', { rate: 9, duty: 0.3 });
  // The quarantine drawer: slides out when it bites.
  const drawer = new THREE.Group();
  drawer.add(box(0.8, 0.34, 0.6, '#ffb63d', [0, 0, -0.25]));
  drawer.add(decal(0.74, 0.28, painted(24, 9, (ctx) => {
    ctx.fillStyle = '#ffb63d'; ctx.fillRect(0, 0, 24, 9);
    ctx.fillStyle = '#1c1a26'; for (let x = -9; x < 24; x += 4) for (let y = 0; y < 9; y++) ctx.fillRect(x + y, y, 2, 1);
  }), [0, 0, 0.06]));
  drawer.position.set(-1.45, 0.55, 0.9);
  g.add(drawer);
  portLabel(g, 'QUARANTINE', [-1.45, 0.3, 0.93], '#1c1a26', '#ffb63d');
  // CRT monitor on a riser.
  g.add(box(2.2, 0.2, 1.6, beigeDark, [0.75, 0.1, -0.1]));
  g.add(box(2.4, 2.0, 1.4, beige, [0.75, 1.25, 0.05]));
  g.add(box(1.7, 1.5, 1.0, beigeDark, [0.75, 1.25, -0.95]));
  const sp = bezel(g, 2.1, 1.75, 0.1, beigeDark, [0.75, 1.3, 0.75], { w: 1.86, h: 1.4 });
  leds.add(g, [1.7, 0.42, 0.785], '#a6ff4d', { steady: true });
  g.add(decal(0.8, 0.2, label('PREMIUM', '#ff4fa3', '#e8e2d0'), [0.15, 0.4, 0.78]));
  portLabel(g, 'COM1', [-1.15, 0.16, 0.94]);
  let open = 0;
  return {
    root: g, leds,
    screen: { w: 1.86, h: 1.4, pos: sp, crt: true },
    ports: { console: front(-1.15, 0.12, 0.9), mgmt: front(-1.75, 0.12, 0.9), usb: front(-1.7, 1.2, 0.9) },
    shield: { w: 4.6, h: 3.1, z: 1.5 },
    panic: { bg: '#1f3fbf', fg: '#e8e2d0', lines: [' :(', 'A FATAL', 'EXCEPTION 0E', 'HAS OCCURRED', 'AT 0028:C001'] },
    smoke: [0.75, 2.25, -0.6],
    onHit: () => { open = 1; },
    idle: (_t, dt) => {
      open = Math.max(0, open - dt * 0.6);
      drawer.position.z = 0.9 + Math.sin(Math.min(1, open) * Math.PI * 0.5) * 0.45;
    },
  };
}

/** KEYMASTER 4096: a hardware security module. Tamper seals, smart cards, two keys. */
function encryption(): MachineParts {
  const g = new THREE.Group();
  const leds = new Leds();
  const steel = '#4a4f63';
  g.add(box(3.4, 1.1, 1.8, steel, [0, 0.55, 0]));
  g.add(box(3.5, 0.12, 1.9, '#2b2a36', [0, 1.12, 0]));
  // Tamper-evident seals across the lid seam.
  for (const x of [-1.5, -0.2, 1.4]) g.add(box(0.16, 0.36, 0.02, '#ff7a2e', [x, 1.02, 0.91]));
  // Smart card reader with two custodian cards inserted.
  g.add(box(1.2, 0.18, 0.06, '#16151f', [-0.95, 0.55, 0.91]));
  const cardA = box(0.5, 0.03, 0.42, '#47e5ff', [-1.25, 0.55, 1.1]);
  const cardB = box(0.5, 0.03, 0.42, '#ff4fa3', [-0.65, 0.55, 1.1]);
  cardA.userData.live = cardB.userData.live = true;
  g.add(cardA, cardB);
  // Two key switches (a key ceremony needs both turned).
  const keys: THREE.Mesh[] = [];
  for (const x of [0.35, 0.75]) {
    g.add(cyl(0.1, 0.06, '#cfd6ea', [x, 0.55, 0.91], [Math.PI / 2, 0, 0], 10));
    const k = box(0.06, 0.24, 0.05, '#ffd27a', [x, 0.55, 0.97]);
    k.userData.live = true;
    keys.push(k);
    g.add(k);
  }
  // PIN pad.
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) g.add(box(0.1, 0.08, 0.03, '#24222f', [1.15 + c * 0.14, 0.75 - r * 0.12, 0.91]));
  for (let i = 0; i < 4; i++) leds.add(g, [-1.5 + i * 0.12, 0.22, 0.92], i === 3 ? '#ff4d5e' : '#a6ff4d', { steady: i < 3, rate: 3 });
  portLabel(g, 'TAMPER', [-1.5, 0.12, 0.92], '#ffb63d');
  // The display: an armoured panel leaning back on the lid.
  g.add(box(0.8, 0.4, 0.5, '#2b2a36', [0, 1.38, -0.2]));
  const sp = bezel(g, 2.3, 1.75, 0.18, '#2b2a36', [0, 2.2, -0.15], { w: 1.92, h: 1.44 });
  portLabel(g, 'CONSOLE', [1.45, 0.3, 0.92]);
  let turn = 0;
  return {
    root: g, leds,
    screen: { w: 1.92, h: 1.44, pos: sp },
    ports: { console: front(1.45, 0.2, 0.9), mgmt: front(1.6, 0.42, 0.9), usb: front(-0.2, 0.3, 0.9) },
    shield: { w: 4.2, h: 3.7, z: 1.5 },
    panic: { bg: '#0b0a12', fg: '#ffb63d', lines: ['TAMPER', 'DETECTED', 'KEYS', 'ZEROIZED', '0000000000'] },
    smoke: [0, 1.2, 0],
    onHit: () => { turn = 1; },
    onBreach: () => { cardA.position.z = 1.4; cardB.position.z = 1.35; },
    idle: (t, dt) => {
      turn = Math.max(0, turn - dt * 1.5);
      keys.forEach((k, i) => { k.rotation.z = turn * (i ? -1 : 1) * 1.2 + Math.sin(t * 0.5 + i) * 0.03; });
    },
  };
}

/** GOOD BOY: a guard-dog robot. Camera head, screen face, stubby legs, antenna tail. */
function watchdog(): MachineParts {
  const g = new THREE.Group();
  const leds = new Leds();
  const shell = '#e8e2d0';
  const dark = '#3a3747';
  const body = new THREE.Group();
  body.add(box(2.0, 0.85, 1.3, shell, [0, 0, 0]));
  body.add(box(2.04, 0.18, 1.34, '#ffb63d', [0, -0.3, 0]));
  body.add(decal(0.9, 0.36, vents(20, 8, shell, '#8f8aa0'), [0.3, 0.05, 0.675]));
  for (let i = 0; i < 4; i++) leds.add(body, [-0.75 + i * 0.12, 0.25, 0.66], '#47e5ff', { rate: 2 + i });
  body.position.y = 1.15;
  g.add(body);
  const legs: THREE.Group[] = [];
  for (const [x, z] of [[-0.75, 0.45], [0.75, 0.45], [-0.75, -0.45], [0.75, -0.45]]) {
    const leg = new THREE.Group();
    leg.add(box(0.32, 0.8, 0.32, dark, [0, -0.4, 0]));
    leg.add(box(0.42, 0.14, 0.46, '#24222f', [0, -0.78, 0.06]));
    leg.position.set(x, 0.85, z);
    legs.push(leg);
    g.add(leg);
  }
  // Head: a screen face in a rounded housing, a PTZ camera on top.
  const head = new THREE.Group();
  head.add(box(2.15, 1.72, 0.55, shell, [0, 0, 0]));
  head.add(box(0.3, 0.5, 0.3, shell, [-1.0, 0.95, 0], [0, 0, 0.3]));
  head.add(box(0.3, 0.5, 0.3, shell, [1.0, 0.95, 0], [0, 0, -0.3]));
  const cam = new THREE.Group();
  cam.add(cyl(0.18, 0.25, dark, [0, 0, 0], undefined, 8));
  cam.add(cyl(0.12, 0.3, '#16151f', [0, 0.05, 0.2], [Math.PI / 2, 0, 0], 8));
  leds.add(cam, [0, 0.05, 0.36], '#ff4d5e', { steady: true, size: [0.08, 0.08, 0.02] });
  cam.position.set(0.55, 1.0, 0);
  head.add(cam);
  head.position.set(0, 2.2, 0.75);
  g.add(head);
  g.add(box(0.4, 0.5, 0.4, dark, [0, 1.65, 0.6]));
  const tail = cyl(0.04, 0.9, dark, [0, 0.4, 0], undefined, 6);
  const tailG = new THREE.Group();
  tailG.add(tail);
  tailG.position.set(0, 1.4, -0.65);
  g.add(tailG);
  // The screen sits in the head; Machine adds it at this local point.
  const screenPos: V3 = [0, 2.2, 0.75 + 0.305];
  let jump = 0;
  let dead = false;
  const look = new THREE.Vector3();
  return {
    root: g, leds,
    screen: { w: 1.86, h: 1.4, pos: screenPos },
    ports: { console: front(-0.75, 1.0, 0.66), mgmt: front(0.85, 1.0, 0.66), usb: front(-0.4, 0.98, 0.66) },
    shield: { w: 4.0, h: 3.6, z: 1.6 },
    panic: { bg: '#0b0a12', fg: '#47e5ff', lines: ['WATCHDOG', 'TIMEOUT', 'NO PET', 'IN 60S', 'REBOOTING..'] },
    smoke: [0, 1.6, 0],
    onHit: () => { jump = 1; },
    onBreach: () => { dead = true; },
    attend: (p) => { look.copy(p); },
    idle: (t, dt) => {
      jump = Math.max(0, jump - dt * 3);
      if (dead) {
        // Legs give out; the body sinks and the head droops.
        body.position.y += (0.55 - body.position.y) * Math.min(1, dt * 4);
        legs.forEach((l, i) => { l.rotation.z += ((i % 2 ? -1 : 1) * 1.1 - l.rotation.z) * Math.min(1, dt * 4); });
        head.rotation.x += (0.5 - head.rotation.x) * Math.min(1, dt * 3);
        head.position.y += (1.6 - head.position.y) * Math.min(1, dt * 3);
        return;
      }
      const hop = Math.sin(jump * Math.PI) * 0.35;
      body.position.y = 1.15 + hop + Math.sin(t * 2) * 0.02;
      head.position.y = 2.2 + hop;
      legs.forEach((l, i) => { l.rotation.x = Math.sin(t * 3 + i * 1.6) * 0.06; });
      tailG.rotation.z = Math.sin(t * 9) * 0.5;
      // The camera follows the dice: it knows what you are doing.
      const local = g.worldToLocal(look.clone());
      cam.rotation.y = THREE.MathUtils.clamp(Math.atan2(local.x - 0.55, local.z - 0.75) * 0.6, -0.8, 0.8);
      head.rotation.y = cam.rotation.y * 0.25;
    },
  };
}

/** MS. THROTTLE: a 1U load balancer, a headset on its stand, a ticket printer. */
function ratelimiter(): MachineParts {
  const g = new THREE.Group();
  const leds = new Leds();
  // Two 1U boxes stacked, one with a WAF bezel stripe.
  g.add(box(3.2, 0.42, 1.6, '#3a3747', [0, 0.21, 0]));
  g.add(box(3.2, 0.42, 1.6, '#33313f', [0, 0.63, 0]));
  g.add(box(3.22, 0.06, 1.62, '#9b7bff', [0, 0.84, 0]));
  jacks(g, leds, 12, -1.2, 0.28, 0.81, 0.17);
  for (let i = 0; i < 16; i++) leds.add(g, [-1.3 + i * 0.17, 0.66, 0.81], '#a6ff4d', { rate: 4 + Math.random() * 10, duty: 0.4 });
  // NOW SERVING queue display on a pole.
  g.add(box(0.14, 0.5, 0.14, '#24222f', [-0.2, 1.1, -0.2]));
  const sp = bezel(g, 2.2, 1.7, 0.16, '#24222f', [-0.2, 2.1, -0.12], { w: 1.92, h: 1.44 });
  g.add(box(1.3, 0.24, 0.1, '#16151f', [-0.2, 3.05, -0.12]));
  g.add(decal(1.2, 0.2, label('NOW SERVING', '#ffb63d', '#16151f'), [-0.2, 3.05, -0.045]));
  // Ticket printer on the right; tickets curl out of the slot.
  g.add(box(0.8, 0.55, 0.75, '#e8e2d0', [1.25, 0.84 + 0.27, 0.2]));
  g.add(box(0.5, 0.04, 0.05, '#1c1a26', [1.25, 1.2, 0.58]));
  const ticketTex = painted(10, 16, (ctx) => {
    ctx.fillStyle = '#f2efe4'; ctx.fillRect(0, 0, 10, 16);
    ctx.fillStyle = '#1c1a26'; ctx.fillRect(2, 2, 6, 1); ctx.fillRect(2, 5, 4, 1);
    drawText(ctx, '7', 3, 8, { color: '#1c1a26', shadow: null });
  });
  const tmat = toon({ map: ticketTex, side: THREE.DoubleSide });
  const ticket = new THREE.Mesh(new THREE.PlaneGeometry(0.4, 0.6), tmat);
  ticket.geometry.translate(0, -0.3, 0);
  ticket.position.set(1.25, 1.2, 0.6);
  g.add(ticket);
  const fallen: THREE.Mesh[] = [];
  // Headset on a little stand at the left.
  g.add(box(0.5, 0.06, 0.4, '#24222f', [-1.35, 0.87, 0.3]));
  g.add(box(0.06, 0.7, 0.06, '#24222f', [-1.35, 1.25, 0.3]));
  const band = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.035, 4, 10, Math.PI), toon({ color: '#16151f' }));
  band.position.set(-1.35, 1.55, 0.3);
  g.add(band);
  for (const x of [-1.63, -1.07]) g.add(cyl(0.12, 0.1, '#16151f', [x, 1.5, 0.3], [0, 0, Math.PI / 2], 8));
  g.add(box(0.03, 0.03, 0.4, '#16151f', [-1.63, 1.42, 0.5], [0.4, 0, 0]));
  leds.add(g, [-1.63, 1.38, 0.7], '#ff4d5e', { rate: 0.7, duty: 0.5 });
  portLabel(g, 'CONSOLE', [1.35, 0.13, 0.81]);
  let feed = 0;
  let printing = 0;
  const spit = () => { printing = 1; };
  return {
    root: g, leds,
    screen: { w: 1.92, h: 1.44, pos: sp },
    ports: { console: front(1.35, 0.3, 0.8), mgmt: front(1.55, 0.3, 0.8), usb: front(-1.45, 0.62, 0.8) },
    shield: { w: 4.0, h: 3.7, z: 1.5 },
    panic: { bg: '#0b0a12', fg: '#ffb63d', lines: ['503 SERVICE', 'UNAVAILABLE', 'PLEASE HOLD', 'YOUR CALL IS', 'IMPORTANT'] },
    smoke: [1.25, 1.4, 0.2],
    onHit: spit,
    idle: (t, dt, p) => {
      if (p > 0 && Math.floor(t / 4) !== Math.floor((t - dt) / 4)) spit();
      if (printing > 0) {
        feed = Math.min(1, feed + dt * 1.6);
        if (feed >= 1) {
          // Tear off: the ticket drops onto the desk with the others.
          const f = ticket.clone();
          f.position.set(1.25 + (Math.random() - 0.5) * 0.6, 0.85 + 0.02 + fallen.length * 0.02, 0.95 + Math.random() * 0.3);
          f.rotation.set(-Math.PI / 2, 0, Math.random() * 2);
          f.scale.y = 1;
          g.add(f);
          fallen.push(f);
          if (fallen.length > 6) g.remove(fallen.shift()!);
          feed = 0;
          printing = 0;
        }
      }
      ticket.scale.y = Math.max(0.01, feed);
      ticket.rotation.x = feed * 0.6;
    },
  };
}

/** VEX THE UNROUTABLE: relay boards and little routers in onion layers, cables everywhere. */
function wraith(): MachineParts {
  const g = new THREE.Group();
  const leds = new Leds();
  // The core: a small grey box on a mast with the screen.
  g.add(box(1.1, 0.4, 1.0, '#3a3747', [0, 0.2, 0]));
  g.add(box(0.16, 1.2, 0.16, '#24222f', [0, 0.95, 0]));
  const sp = bezel(g, 2.15, 1.65, 0.14, '#2b2a36', [0, 2.15, 0.05], { w: 1.86, h: 1.4 });
  const rings: THREE.Group[] = [];
  const nodes: THREE.Object3D[] = [];
  const ghost = toon({ color: '#3d6b4a', emissive: new THREE.Color('#9b7bff').multiplyScalar(0.25) });
  const routerMat = toon({ color: '#55516a', emissive: new THREE.Color('#9b7bff').multiplyScalar(0.15) });
  [[1.55, 5, 1.0], [2.0, 7, 1.8], [2.3, 6, 2.7]].forEach(([r, n, y], ri) => {
    const ring = new THREE.Group();
    ring.position.y = y;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const o = new THREE.Group();
      if (i % 2) {
        o.add(new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.05, 0.3), ghost));
        o.add(box(0.1, 0.06, 0.1, '#16151f', [0.05, 0.05, 0]));
      } else {
        o.add(new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.14, 0.26), routerMat));
        o.add(box(0.02, 0.3, 0.02, '#16151f', [-0.12, 0.2, -0.1]));
      }
      leds.add(o, [0.12, 0.09, 0.13], ri === 2 ? '#9b7bff' : '#a6ff4d', { rate: 3 + Math.random() * 6 });
      o.position.set(Math.cos(a) * r, Math.sin(i * 1.7) * 0.12, Math.sin(a) * r * 0.55);
      o.rotation.y = -a;
      ring.add(o);
      nodes.push(o);
    }
    rings.push(ring);
    g.add(ring);
  });
  // Proxy chain: each hop wired to the next, drawn as ghost light.
  const linkGeo = new THREE.BufferGeometry();
  const linkPos = new Float32Array(nodes.length * 6);
  linkGeo.setAttribute('position', new THREE.BufferAttribute(linkPos, 3));
  const links = glowOnly(new THREE.LineSegments(linkGeo, new THREE.LineBasicMaterial({ color: '#9b7bff', transparent: true, opacity: 0.7, blending: THREE.AdditiveBlending, depthWrite: false })));
  links.frustumCulled = false;
  g.add(links);
  portLabel(g, 'CONSOLE', [-0.3, 0.12, 0.51]);
  let dead = false;
  let flare = 0;
  const tmp = new THREE.Vector3();
  return {
    root: g, leds,
    screen: { w: 1.86, h: 1.4, pos: sp },
    ports: { console: front(-0.3, 0.22, 0.5), mgmt: front(0.35, 0.22, 0.5), usb: front(0.05, 0.25, 0.5) },
    shield: { w: 4.8, h: 3.8, z: 1.6 },
    panic: { bg: '#0b0a12', fg: '#9b7bff', lines: ['NO ROUTE', 'TO HOST', 'CIRCUIT', 'COLLAPSED', 'TTL EXPIRED'] },
    smoke: [0, 0.5, 0],
    onHit: () => { flare = 1; },
    onBreach: () => { dead = true; },
    idle: (t, dt) => {
      flare = Math.max(0, flare - dt * 2);
      rings.forEach((r, i) => {
        if (dead) { r.position.y += (0.1 + i * 0.12 - r.position.y) * Math.min(1, dt * 2.5); return; }
        r.rotation.y += dt * (0.25 + i * 0.12) * (i % 2 ? -1 : 1) * (1 + flare * 6);
        r.position.y = [1.0, 1.8, 2.7][i] + Math.sin(t * 1.3 + i) * 0.08;
      });
      g.updateMatrixWorld(true);
      nodes.forEach((n, i) => {
        const a = n.getWorldPosition(tmp).clone();
        const b = nodes[(i + 1) % nodes.length].getWorldPosition(new THREE.Vector3());
        g.worldToLocal(a); g.worldToLocal(b);
        linkPos.set([a.x, a.y, a.z, b.x, b.y, b.z], i * 6);
      });
      linkGeo.attributes.position.needsUpdate = true;
      (links.material as THREE.LineBasicMaterial).opacity = dead ? 0.1 : 0.5 + 0.3 * Math.sin(t * 7) + flare * 0.3;
    },
  };
}

/** BIG LENNY: a NAS welded into a safe. Ransom note, countdown, combination dial. */
function ransomware(): MachineParts {
  const g = new THREE.Group();
  const leds = new Leds();
  const safe = '#3f4a44';
  g.add(box(3.0, 2.9, 2.0, safe, [0, 1.45, 0]));
  g.add(box(2.8, 2.7, 0.1, '#4f5c55', [0, 1.45, 1.02]));
  // Hinges.
  for (const y of [0.6, 2.3]) g.add(cyl(0.08, 0.4, '#24222f', [-1.45, y, 1.05], undefined, 8));
  // Handle wheel and combination dial.
  const wheel = new THREE.Group();
  wheel.add(new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.04, 4, 12), toon({ color: '#cfd6ea' })));
  for (let i = 0; i < 3; i++) wheel.add(box(0.7, 0.05, 0.05, '#cfd6ea', [0, 0, 0], [0, 0, (i * Math.PI) / 3]));
  wheel.position.set(0.85, 1.0, 1.12);
  g.add(wheel);
  const dial = new THREE.Group();
  dial.add(cyl(0.2, 0.08, '#16151f', [0, 0, 0], [Math.PI / 2, 0, 0], 12));
  dial.add(box(0.03, 0.12, 0.02, '#e8e2d0', [0, 0.12, 0.05]));
  dial.position.set(0.85, 1.85, 1.1);
  g.add(dial);
  // NAS bays: four drive sleds with activity LEDs.
  for (let i = 0; i < 4; i++) {
    g.add(box(0.36, 0.7, 0.04, '#24222f', [-1.05 + i * 0.4, 0.55, 1.08]));
    leds.add(g, [-1.05 + i * 0.4, 0.85, 1.11], i === 2 ? '#ff4d5e' : '#47e5ff', { rate: 3 + Math.random() * 9, duty: 0.4 });
  }
  // In front of the door plate (its face is at z = 1.07), or the door hides the screen.
  const sp = bezel(g, 1.7, 1.35, 0.06, '#24222f', [-0.45, 2.05, 1.11], { w: 1.5, h: 1.12 });
  // Countdown: red seven-segment-ish digits on their own little canvas.
  const cd = document.createElement('canvas');
  cd.width = 40; cd.height = 9;
  const cdTex = canvasTexture(cd);
  g.add(box(1.0, 0.26, 0.04, '#16151f', [-0.45, 1.22, 1.08]));
  g.add(decal(0.92, 0.2, cdTex, [-0.45, 1.22, 1.125], [0, 0, 0], true));
  // The ransom note, taped on.
  const note = painted(18, 22, (ctx) => {
    ctx.fillStyle = '#f2efe4'; ctx.fillRect(0, 0, 18, 22);
    ctx.fillStyle = '#ffd27a'; ctx.fillRect(6, 0, 6, 2);
    drawText(ctx, 'PAY', 2, 3, { color: '#ff4d5e', shadow: null });
    drawText(ctx, 'UP', 2, 12, { color: '#1c1a26', shadow: null });
  });
  g.add(decal(0.55, 0.68, note, [1.52, 1.6, 0.3], [0, Math.PI / 2, 0.08]));
  portLabel(g, 'CONSOLE', [1.15, 0.25, 1.1]);
  let spin = 0;
  let secs = 72 * 3600;
  let dead = false;
  const drawCd = () => {
    const ctx = cd.getContext('2d')!;
    ctx.fillStyle = '#16151f'; ctx.fillRect(0, 0, 40, 9);
    const h = Math.floor(secs / 3600), m = Math.floor(secs / 60) % 60, s = Math.floor(secs) % 60;
    const txt = dead ? '00:00:00' : `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    drawText(ctx, txt, 0, 1, { color: '#ff4d5e', shadow: null });
    cdTex.needsUpdate = true;
  };
  drawCd();
  return {
    root: g, leds,
    screen: { w: 1.5, h: 1.12, pos: sp },
    ports: { console: front(1.15, 0.4, 1.06), mgmt: front(1.35, 0.4, 1.06), usb: front(-1.25, 1.1, 1.06) },
    shield: { w: 4.2, h: 3.6, z: 1.7 },
    panic: { bg: '#0b0a12', fg: '#ff4d5e', lines: ['VOLUME', 'CRASHED', 'NO KEY', 'NO DEAL', 'SORRY KID'] },
    smoke: [0, 2.9, 0],
    onHit: () => { spin = 1; secs -= 3600; },
    onBreach: () => { dead = true; },
    idle: (_t, dt) => {
      spin = Math.max(0, spin - dt);
      dial.rotation.z += dt * (0.3 + spin * 14);
      wheel.rotation.z += dt * 0.15;
      if (!dead) secs = Math.max(0, secs - dt);
      if (Math.floor(secs) !== Math.floor(secs + dt) || dead) drawCd();
    },
  };
}

/** MOTHER: a hypervisor with a little guest machine sealed in a glass cube. Pastel. */
function sandbox(): MachineParts {
  const g = new THREE.Group();
  const leds = new Leds();
  g.add(box(3.3, 1.9, 1.8, '#c9b8f0', [0, 0.95, 0]));
  g.add(box(3.34, 0.14, 1.84, '#ffc2dc', [0, 1.9, 0]));
  g.add(box(3.34, 0.14, 1.84, '#b5f0d4', [0, 0.07, 0]));
  const sp = bezel(g, 2.0, 1.56, 0.06, '#f2efe4', [-0.55, 1.0, 0.9], { w: 1.8, h: 1.35 });
  for (let i = 0; i < 3; i++) leds.add(g, [1.0 + i * 0.2, 1.55, 0.92], ['#ff8fc8', '#b5f0d4', '#c9b8f0'][i], { rate: 0.6 + i * 0.3, duty: 0.7 });
  g.add(decal(0.8, 0.2, label('NAP TIME', '#9b7bff', '#f2efe4'), [1.2, 1.25, 0.935]));
  // The glass cube and the little guest inside it.
  const glass = glowOnly(new THREE.Mesh(new THREE.BoxGeometry(1.2, 1.2, 1.2), toon({ color: '#d8f4ff', transparent: true, opacity: 0.28, depthWrite: false })));
  glass.position.set(0.7, 2.58, -0.1);
  g.add(glass);
  const edges = glowOnly(new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1.2, 1.2, 1.2)), new THREE.LineBasicMaterial({ color: '#ffffff' })));
  edges.position.copy(glass.position);
  g.add(edges);
  const guest = new THREE.Group();
  guest.add(box(0.45, 0.6, 0.5, '#ffc2dc', [0, 0, 0]));
  guest.add(box(0.3, 0.2, 0.02, '#16151f', [0, 0.12, 0.26]));
  leds.add(guest, [0.12, -0.2, 0.26], '#a6ff4d', { rate: 2 });
  guest.position.copy(glass.position);
  g.add(guest);
  portLabel(g, 'CONSOLE', [1.1, 0.4, 0.935]);
  let shake = 0;
  let dead = false;
  return {
    root: g, leds,
    screen: { w: 1.8, h: 1.35, pos: sp },
    ports: { console: front(1.1, 0.25, 0.9), mgmt: front(1.4, 0.25, 0.9), usb: front(0.75, 0.6, 0.9) },
    shield: { w: 4.2, h: 3.6, z: 1.5 },
    panic: { bg: '#f2efe4', fg: '#9b7bff', lines: ['GUEST HALTED', 'VM EXIT 0x2', 'NAP TIME', 'IS OVER', 'BABY'] },
    smoke: [0.7, 3.4, -0.1],
    onHit: () => { shake = 1; },
    onBreach: () => { dead = true; (glass.material as THREE.MeshToonMaterial).opacity = 0.1; },
    idle: (t, dt) => {
      shake = Math.max(0, shake - dt * 2);
      if (dead) { guest.position.y += (2.2 - guest.position.y) * Math.min(1, dt * 5); guest.rotation.z += (1.4 - guest.rotation.z) * Math.min(1, dt * 4); return; }
      // The guest drifts in its little room and bumps the glass when hit.
      guest.position.y = 2.58 + Math.sin(t * 1.2) * 0.1;
      guest.rotation.y = t * 0.6;
      guest.position.x = 0.7 + Math.sin(t * 25) * 0.12 * shake;
    },
  };
}

/** LAZARUS.EXE: a backup tape library. Reels spin; on a hit they rewind. */
function revenant(): MachineParts {
  const g = new THREE.Group();
  const leds = new Leds();
  g.add(box(3.3, 3.2, 1.6, '#2b2a36', [0, 1.6, 0]));
  g.add(box(3.34, 0.12, 1.64, '#a6ff4d', [0, 3.1, 0]));
  // Window onto the transport: two reels and the picker on its rail.
  g.add(box(2.9, 1.1, 0.04, '#16151f', [0, 2.45, 0.8]));
  const reels: THREE.Group[] = [];
  for (const x of [-0.75, 0.75]) {
    const r = new THREE.Group();
    r.add(cyl(0.45, 0.06, '#8f8aa0', [0, 0, 0], [Math.PI / 2, 0, 0], 14));
    r.add(cyl(0.3, 0.07, '#4a3a2a', [0, 0, 0.01], [Math.PI / 2, 0, 0], 14));
    for (let i = 0; i < 3; i++) r.add(box(0.85, 0.05, 0.02, '#cfd6ea', [0, 0, 0.05], [0, 0, (i * Math.PI) / 3]));
    r.position.set(x, 2.45, 0.86);
    reels.push(r);
    g.add(r);
  }
  g.add(box(1.5, 0.02, 0.02, '#4a3a2a', [0, 2.15, 0.885]));
  const glassMat = toon({ color: '#9fd8ff', transparent: true, opacity: 0.18, depthWrite: false });
  g.add(glowOnly(new THREE.Mesh(new THREE.PlaneGeometry(2.9, 1.1), glassMat).translateY(2.45).translateZ(0.94)));
  const picker = box(0.3, 0.2, 0.2, '#ffb63d', [0, 1.88, 0.86]);
  picker.userData.live = true;
  g.add(picker);
  g.add(box(2.8, 0.04, 0.04, '#55516a', [0, 1.76, 0.84]));
  // Tape slots with barcode labels.
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) {
    g.add(box(0.26, 0.22, 0.04, c === 2 && r === 1 ? '#16151f' : '#e8e2d0', [0.45 + c * 0.3, 1.38 - r * 0.28, 0.81]));
  }
  for (let i = 0; i < 4; i++) leds.add(g, [0.45 + i * 0.3, 0.2, 0.82], '#a6ff4d', { rate: 1 + i });
  const sp = bezel(g, 1.62, 1.26, 0.04, '#16151f', [-0.75, 0.95, 0.81], { w: 1.48, h: 1.11 });
  portLabel(g, 'CONSOLE', [1.3, 0.12, 0.82]);
  let rewind = 0;
  let dead = false;
  return {
    root: g, leds,
    screen: { w: 1.48, h: 1.11, pos: sp },
    ports: { console: front(1.3, 0.32, 0.8), mgmt: front(1.5, 0.32, 0.8), usb: front(-0.15, 0.32, 0.8) },
    shield: { w: 4.2, h: 3.7, z: 1.5 },
    panic: { bg: '#0b0a12', fg: '#a6ff4d', lines: ['RESTORE', 'FAILED', 'TAPE 11001', 'UNREADABLE', 'SEE YOU SOON'] },
    smoke: [0, 3.2, 0],
    onHit: () => { rewind = 1; },
    onBreach: () => { dead = true; },
    idle: (t, dt) => {
      rewind = Math.max(0, rewind - dt * 0.8);
      const speed = dead ? 0 : rewind > 0 ? -14 * rewind : 1.2;
      for (const r of reels) r.rotation.z += dt * speed;
      if (!dead) picker.position.x = Math.sin(t * 0.7) * 1.1;
    },
  };
}

export const MACHINE_BUILDERS: Record<string, () => MachineParts> = {
  rack, appliance, antivirus, encryption, watchdog, ratelimiter, wraith, ransomware, sandbox, revenant,
};

/** Machine kind for a node: a boss id, or a node kind ('rack' | 'appliance', and aliases). */
export function machineKind(boss: boolean, bossId: string | null | undefined, nodeKind: string | undefined, fallback: string): string {
  if (bossId && MACHINE_BUILDERS[bossId]) return bossId;
  if (nodeKind === 'rack' || nodeKind === 'server') return 'rack';
  if (nodeKind === 'appliance' || nodeKind === 'router' || nodeKind === 'firewall' || nodeKind === 'gate') return 'appliance';
  return boss ? 'appliance' : fallback;
}
