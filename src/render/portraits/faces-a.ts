/**
 * Machine faces, part one: DR. SCRUBB's antivirus tower, KEYMASTER's HSM,
 * GOOD BOY's camera head and MS. THROTTLE's load balancer.
 *
 * Each face is drawn the way its hardware would draw it: phosphor on a 90s
 * CRT, segments on a stark LCD, a night-vision feed with a recording HUD, an
 * LED dot matrix. Coordinates are in the 96 × 72 screen buffer.
 */
import { Gfx, bloom, dials, eye, hash, scanlines, staticNoise, vignette, type FaceState, type ScreenStyle } from './screen-kit';

const pad2 = (n: number) => String(Math.floor(n)).padStart(2, '0');

// ---- DR. SCRUBB: SCRUBB AV 98 on a yellowed phosphor CRT -----------------------

const AV = { bg: '#100f06', p: '#f0e46a', d: '#8a8030', f: '#2e2b10' };

export const AV98: ScreenStyle = {
  bg: AV.bg,
  accent: '#e3d356',
  blinkPeriod: 3.1,
  paint(g, s) {
    const { p, d, f, bg } = AV;
    const e = s.expr;
    // Title bar, like a 90s security suite's window chrome.
    g.rect(0, 0, 96, 7, p);
    g.text('SCRUBB AV 98', 2, 1, bg);
    g.stamp(88, 1, ['#####', '#.#.#', '#####', '.###.', '..#..'], { '#': bg });
    g.text(Math.floor(s.t * 2) % 2 ? 'PRO' : '', 74, 1, bg);

    // Hazmat hood: a dome with a seam.
    const keep = (_x: number, y: number) => y < 63;
    g.ellipse(48, 44, 31, 34, f, keep);
    g.ring(48, 44, 31, 34, p, 1, keep);
    g.line(48, 10, 48, 11, d);

    // Head mirror on its strap. He is a doctor; he will tell you.
    g.rect(19, 17, 58, 2, d);
    g.ellipse(48, 17, 6, 6, d);
    g.ring(48, 17, 6, 6, p);
    g.ellipse(48, 17, 1.5, 1.5, bg);
    g.px(45, 14, p); g.px(46, 13, p);

    // Goggles, glaring.
    const dl = dials(e, s.blink);
    g.rect(44, 32, 8, 3, d);
    for (const [cx, inner] of [[35, 1], [61, -1]] as const) {
      g.ellipse(cx, 34, 10, 10, bg);
      g.ring(cx, 34, 10, 10, p, 2);
      if (e === 'dying') {
        if (hash(Math.floor(s.t * 6), cx) > 0.2) { g.line(cx - 4, 30, cx + 4, 38, p); g.line(cx + 4, 30, cx - 4, 38, p); }
        continue;
      }
      eye(g, {
        cx, cy: 34, rx: 6.5, ry: 4.5, white: d, iris: p, pupil: bg, lid: f, lash: p,
        irisR: e === 'angry' ? 1.6 : 2.6, pupilR: e === 'angry' ? 0.6 : 1,
        look: e === 'smug' ? [2, 0] : dl.look, top: dl.top, bottom: dl.bottom, tilt: dl.tilt, inner,
      });
      // Glass glare.
      g.px(cx - 6, 29, p); g.px(cx - 5, 28, p);
    }
    if (e === 'angry') { g.thick(27, 21, 42, 25, p, 2); g.thick(69, 21, 54, 25, p, 2); }
    if (e === 'hurt' || e === 'dying') {
      g.path([[57, 25], [60, 30], [58, 33], [63, 37], [65, 42]], p);
      g.thick(27, 25, 42, 22, p, 1); g.thick(69, 25, 54, 22, p, 1);
    }

    // Respirator: the voice vent is the mouth, a level meter when he talks.
    g.poly([[40, 46], [56, 46], [61, 59], [35, 59]], f);
    g.path([[40, 46], [56, 46], [61, 59], [35, 59], [40, 46]], p);
    g.ellipse(31, 55, 4.5, 4.5, f); g.ring(31, 55, 4.5, 4.5, p);
    g.ellipse(65, 55, 4.5, 4.5, f); g.ring(65, 55, 4.5, 4.5, p);
    g.px(31, 55, d); g.px(65, 55, d);
    g.rect(40, 49, 16, 7, bg);
    for (let i = 0; i < 7; i++) {
      const amp = s.mouth === 0 ? 0 : Math.ceil(hash(i, Math.floor(s.t * 12), 5) * (s.mouth === 1 ? 2 : 3));
      g.rect(41 + i * 2, 52 - amp, 1, 1 + amp * 2, s.mouth ? p : d);
    }

    // Status line.
    g.rect(0, 64, 96, 8, f);
    g.rect(0, 64, 96, 1, d);
    const pct = Math.floor((s.t * 9) % 100);
    const status = e === 'angry' ? (Math.floor(s.t * 3) % 2 ? 'QUARANTINE!' : '') : e === 'hurt' ? 'DEFS CORRUPT'
      : e === 'dying' ? 'FATAL 0E:0028' : e === 'smug' ? 'THREATS: 1 (YOU)' : `SCANNING ${pct}%`;
    g.text(status, 2, 66, p);
    if (s.hp !== null) g.bar(70, 66, 6, s.hp, p, d, 3, 4);
  },
  finish(ctx, buf, s) {
    bloom(ctx, buf, 0.22);
    scanlines(ctx, 96, 72, 0.3, Math.floor(s.t * 20));
    vignette(ctx, 96, 72, 0.7);
  },
};

// ---- KEYMASTER 4096: a hardware security module's stark LCD --------------------

const LCD = { bg: '#a3b08a', ink: '#1f2817', mid: '#5d6b4a', ghost: '#8e9c76' };

function keymaster(g: Gfx, s: FaceState) {
  const { ink, mid, bg } = LCD;
  const e = s.expr;
  g.text('KEYMASTER 4096', 2, 1, ink);
  g.text('L4', 87, 1, ink);
  g.rect(0, 7, 96, 1, ink);

  // Shoulders, collar and cravat.
  g.path([[24, 63], [34, 53], [44, 52]], ink);
  g.path([[72, 63], [62, 53], [52, 52]], ink);
  g.poly([[43, 52], [53, 52], [48, 61]], ink);
  g.px(48, 54, bg);

  // Face.
  g.ring(48, 37, 14, 14, ink);
  g.rect(34, 27, 2, 9, mid);
  g.rect(60, 27, 2, 9, mid);
  const dl = dials(e, s.blink);

  // Left eye: plain, judging.
  eye(g, { cx: 42, cy: 34, rx: 3, ry: 2.2, white: bg, pupil: ink, lid: mid, lash: ink, pupilR: 1.1, look: dl.look, top: dl.top, bottom: dl.bottom, tilt: dl.tilt, inner: 1 });
  // Right eye behind the monocle, magnified, which is worse.
  const mono = e === 'dying' ? null : e === 'hurt' ? { x: 57, y: 38 } : { x: 55, y: 34 };
  if (mono) {
    eye(g, { cx: mono.x, cy: mono.y, rx: 4.5, ry: 3.2, white: bg, pupil: ink, lid: mid, lash: ink, pupilR: e === 'angry' ? 1 : 1.8, look: dl.look, top: dl.top, bottom: dl.bottom, tilt: dl.tilt, inner: -1 });
    g.ring(mono.x, mono.y, 6.5, 6.5, ink, 1);
    g.px(mono.x - 4, mono.y - 3, mid); g.px(mono.x - 3, mono.y - 4, mid);
    if (e === 'hurt') g.line(mono.x - 3, mono.y + 4, mono.x + 3, mono.y - 4, mid);
    for (let i = 0; i < 9; i++) if (i % 2 === 0) g.px(mono.x + 5 + Math.round(Math.sin(i * 0.7) * 2), mono.y + 4 + i * 2, mid);
  } else {
    // Dying: the monocle has fallen and cracked; the eye is X'd.
    g.line(53, 32, 57, 36, ink); g.line(57, 32, 53, 36, ink);
    g.ring(63, 56, 5.5, 5.5, ink);
    g.line(60, 53, 65, 59, mid);
  }
  // Brows.
  if (e === 'angry') { g.thick(37, 28, 45, 31, ink); g.thick(59, 26, 51, 30, ink); }
  else if (e === 'smug') { g.line(38, 30, 45, 30, ink); g.path([[50, 25], [54, 23], [59, 24]], ink); g.path([[50, 26], [54, 24], [59, 25]], ink); }
  else if (e === 'hurt' || e === 'dying') { g.line(38, 29, 45, 27, ink); g.line(51, 27, 58, 29, ink); }
  else { g.line(38, 29, 45, 29, ink); g.line(51, 27, 59, 27, ink); }

  // Nose and the mustache, which is load-bearing.
  g.line(48, 35, 48, 39, mid);
  g.px(47, 40, mid);
  const bounce = s.mouth === 2 ? -1 : 0;
  g.stamp(41, 41 + bounce, ['#.............#', '##...#####...##', '.#####...#####.', '..###.....###..'], { '#': ink });
  // Mouth.
  const my = 47;
  if (s.mouth) g.rect(45, my - 1, 7, s.mouth + 1, ink);
  else if (e === 'smug') g.path([[44, my], [50, my], [53, my - 2]], ink);
  else if (e === 'angry' || e === 'hurt') g.path([[44, my + 1], [46, my], [50, my], [52, my + 1]], ink);
  else g.line(45, my, 51, my, ink);

  // Top hat with a key on the band, drawn over the brow line.
  g.rect(37, 10, 22, 12, ink);
  g.rect(37, 18, 22, 2, mid);
  g.stamp(44, 17, ['.#......', '#.#####.', '.#...#.#'], { '#': bg });
  g.rect(31, 22, 34, 2, ink);

  // Readout.
  if (e === 'dying') {
    if (Math.floor(s.t * 3) % 2) { g.rect(0, 64, 96, 8, ink); g.text('TAMPER: ZEROIZING', 2, 66, bg); }
    else g.text('TAMPER DETECTED', 2, 66, ink);
  } else {
    g.text('SLOT0 RSA-4096', 2, 66, ink);
    if (s.hp !== null) g.bar(66, 66, 7, s.hp, ink, LCD.ghost, 3, 4);
    else g.text('SEALED', 70, 66, ink);
  }
}

export const HSM: ScreenStyle = {
  bg: LCD.bg,
  accent: '#c9d6a8',
  blinkPeriod: 4.2,
  paint(g, s) {
    // LCD ghosting: the whole image again, offset, in a faint segment colour.
    g.ink = LCD.ghost; g.dx = 1; g.dy = 1;
    keymaster(g, s);
    g.ink = null; g.dx = 0; g.dy = 0;
    keymaster(g, s);
  },
  finish(ctx) {
    // The LCD's screen-door grid and a reflection across the glass.
    ctx.fillStyle = 'rgba(20,30,10,0.07)';
    for (let x = 1; x < 96; x += 2) ctx.fillRect(x, 0, 1, 72);
    for (let y = 1; y < 72; y += 2) ctx.fillRect(0, y, 96, 1);
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    for (let i = 0; i < 14; i++) ctx.fillRect(60 + i, 8 + i * 4, 6, 4);
  },
};

// ---- GOOD BOY: the watchdog's camera feed, night vision, recording ------------

const CAM = { bg: '#0a170c', b: '#c4ffb8', m: '#5fae62', d: '#1c4524', fill: '#0f2614', r: '#ff4d5e', rd: '#4a0e14' };

export const CAMFEED: ScreenStyle = {
  bg: CAM.bg,
  accent: '#a6ff4d',
  blinkPeriod: 2.4,
  paint(g, s) {
    const { b, m, d, fill, r, rd, bg } = CAM;
    const e = s.expr;
    const angry = e === 'angry';
    staticNoise(g.ctx, 96, 72, s.t, 0.05, d);

    // Head: wide, a housing more than a skull.
    g.ellipse(48, 29, 24, 16, fill);
    g.ring(48, 29, 24, 16, m);
    g.line(41, 15, 55, 15, d);
    // Ears: big floppy flaps hanging off the sides, pinned back when it means
    // business. The right one has a notch bitten out of it.
    if (angry) {
      g.poly([[27, 17], [12, 12], [8, 20], [24, 26]], fill); g.path([[27, 17], [12, 12], [8, 20], [24, 26], [27, 17]], m);
      g.poly([[69, 17], [84, 12], [88, 20], [72, 26]], fill); g.path([[69, 17], [84, 12], [88, 20], [72, 26], [69, 17]], m);
    } else {
      const sag = e === 'hurt' || e === 'dying' ? 4 : e === 'smug' ? -2 : 0;
      const ear = (dir: 1 | -1) => {
        const x = (v: number) => 48 + dir * (v - 48);
        const pts: [number, number][] = [[x(30), 15], [x(19), 15], [x(12), 24 + sag], [x(11), 38 + sag], [x(16), 46 + sag], [x(22), 44 + sag], [x(26), 30]];
        g.poly(pts, fill);
        g.path([...pts, pts[0]], m);
        g.path([[x(20), 20], [x(16), 32 + sag], [x(18), 40 + sag]], d);
      };
      ear(1); ear(-1);
      g.rect(80, 30 + sag, 2, 3, bg);
    }

    // Eyes: big LEDs.
    for (const [cx, side] of [[36, 1], [60, -1]] as const) {
      const cy = 27;
      const flick = e === 'dying' && hash(Math.floor(s.t * 8), cx) < 0.35;
      g.ellipse(cx, cy, 7.5, 7.5, angry ? rd : d);
      g.ring(cx, cy, 7.5, 7.5, angry ? r : b);
      if (flick) continue;
      if (s.blink && e !== 'dying') { g.rect(cx - 5, cy, 11, 2, b); continue; }
      switch (e) {
        case 'smug':
          g.path([[cx - 5, cy + 3], [cx, cy - 3], [cx + 5, cy + 3]], b); g.path([[cx - 5, cy + 4], [cx, cy - 2], [cx + 5, cy + 4]], b);
          break;
        case 'angry':
          g.ellipse(cx, cy + 1, 2.5, 2.5, r);
          g.poly([[cx - 9, cy - 9], [cx + 9, cy - 9], [cx + 9 * side, cy - 1]], bg);
          g.line(cx - 8 * side, cy - 6, cx + 7 * side, cy - 1, r);
          break;
        case 'hurt':
          g.thick(cx - 4 * side, cy - 4, cx + 3 * side, cy, b, 2); g.thick(cx + 3 * side, cy, cx - 4 * side, cy + 4, b, 2);
          break;
        case 'dying':
          g.line(cx - 4, cy - 4, cx + 4, cy + 4, b); g.line(cx + 4, cy - 4, cx - 4, cy + 4, b);
          break;
        default:
          // Puppy eyes, looking up at you, huge.
          g.ellipse(cx, cy - 1, 5, 5.5, b);
          g.rect(cx - 3, cy - 4, 2, 2, bg);
          g.px(cx + 2, cy + 2, bg);
      }
    }

    // The snout: long, boxy, sticking out of the head toward the lens.
    g.poly([[35, 36], [61, 36], [64, 50], [58, 57], [38, 57], [32, 50]], fill);
    g.path([[35, 36], [32, 50], [38, 57], [58, 57], [64, 50], [61, 36]], m);
    g.ellipse(48, 39, 6.5, 3.5, b);
    g.rect(45, 38, 2, 1, bg);
    g.px(46, 41, d); g.px(50, 41, d);
    // Mouth: a panting grin with the tongue out, or the jaw open on its teeth.
    const open = angry ? 2 + s.mouth : s.mouth === 0 ? 0 : s.mouth * 2 + 1;
    const tc = angry ? r : b;
    if (open === 0) {
      g.line(48, 43, 48, 46, m);
      g.path([[38, 46], [43, 49], [48, 46], [53, 49], [58, 46]], b);
      if (e === 'neutral' || e === 'smug') {
        g.ellipse(51, 52, 3, 4, m);
        g.line(51, 50, 51, 54, d);
      }
    } else {
      g.rect(39, 47, 19, open + 2, bg);
      for (let x = 39; x < 58; x += 3) { g.px(x, 47, tc); g.px(x + 1, 47, tc); g.px(x + 1, 48, tc); }
      for (let x = 40; x < 58; x += 3) { g.px(x, 48 + open + 1, tc); g.px(x + 1, 48 + open + 1, tc); g.px(x, 48 + open, tc); }
      if (!angry) g.rect(46, 48 + open, 5, 3, m);
    }
    if (angry && Math.floor(s.t * 2) % 2) g.px(57, 51 + open, b);

    // Spiked collar and a tag that says what it is.
    g.rect(27, 58, 42, 3, d);
    g.rect(27, 58, 42, 1, m);
    for (let x = 30; x < 68; x += 6) { g.px(x, 61, b); g.px(x, 62, m); }
    g.ellipse(48, 63, 2.5, 2.5, b);
    g.px(48, 63, bg);

    // Recording HUD.
    g.rect(6, 9, 5, 1, b); g.rect(6, 9, 1, 5, b);
    g.rect(85, 9, 5, 1, b); g.rect(89, 9, 1, 5, b);
    g.rect(6, 61, 5, 1, b); g.rect(6, 57, 1, 5, b);
    g.rect(85, 61, 5, 1, b); g.rect(89, 57, 1, 5, b);
    if (s.t % 1 < 0.6) g.ellipse(4.5, 3.5, 2, 2, r);
    g.text('REC', 8, 1, b);
    g.text(`03:14:${pad2((14 + s.t) % 60)}`, 61, 1, b);
    g.text('CAM01', 2, 65, m);
    if (s.hp !== null) { g.text('HP', 66, 65, m); g.bar(74, 65, 5, s.hp, b, d, 3, 5); }
    else g.text(angry ? 'HUNGRY!!' : 'GOOD BOY', 62, 65, angry ? r : m);
    // A bright scan bar rolling down the feed.
    const sy = Math.floor((s.t * 30) % 90) - 9;
    g.ctx.fillStyle = 'rgba(196,255,184,0.07)';
    g.ctx.fillRect(0, sy, 96, 3);
  },
  finish(ctx, buf, s) {
    bloom(ctx, buf, 0.14);
    scanlines(ctx, 96, 72, 0.22, Math.floor(s.t * 30));
    vignette(ctx, 96, 72, 0.9);
  },
};

// ---- MS. THROTTLE: the load balancer's amber LED dot matrix -------------------

const LED = { on: '#ffb63d', half: '#b5651c', off: '#2c1607', bg: '#120903' };
let ledArt: HTMLCanvasElement | null = null;

function throttleArt(g: Gfx, s: FaceState) {
  const A = LED.on, H = LED.half;
  const e = s.expr;
  // Marquee: the queue display. It never moves to your number.
  const msg = e === 'angry' ? '!! POLICY VIOLATION !!   ' : e === 'hurt' ? 'SYSTEM DEGRADED   ' : e === 'dying' ? 'OUT OF SERVICE   '
    : e === 'smug' ? 'YOUR CALL IS IMPORTANT TO US   ' : 'NOW SERVING 03 . YOU ARE 3014   ';
  const mw = msg.length * 4;
  const off = Math.floor((s.t * 12) % mw);
  g.text(msg + msg, -off, 0, A);
  for (let x = 0; x < 48; x += 2) g.px(x, 6, H);

  // The three service slots on the right: only three may be served.
  for (let i = 0; i < 5; i++) {
    const lit = i < 3;
    g.rect(42, 9 + i * 5, 4, 3, lit ? A : H);
    if (!lit) { g.px(43, 10 + i * 5, LED.off); g.px(44, 10 + i * 5, LED.off); }
  }
  // Queue depth (or firewall) on the left.
  const level = s.hp ?? 0.85;
  for (let i = 0; i < 12; i++) g.px(2, 34 - i * 2, i < Math.round(level * 12) ? A : H);

  // The bob: blunt fringe, hard edges, per policy.
  g.poly([[11, 31], [12, 18], [15, 11], [20, 8], [28, 8], [33, 11], [36, 18], [37, 31], [32, 31], [31, 15], [17, 15], [16, 31]], H);
  g.line(17, 14, 31, 14, A);
  g.ring(24, 23, 7.5, 9, A, 1, (_x, y) => y >= 15 && y <= 27);
  g.line(22, 32, 26, 32, H);
  // Headset band, earpiece, mic boom.
  g.ring(24, 19, 14, 12.5, A, 1, (_x, y) => y <= 15);
  g.rect(9, 18, 3, 7, A);
  g.line(12, 24, 19, 29, H);
  g.rect(19, 29, 2, 1, A);

  // Glasses, with her eyes in them.
  g.ring(19.5, 19.5, 3.5, 2.5, A); g.ring(28.5, 19.5, 3.5, 2.5, A);
  g.px(23, 19, A); g.px(24, 19, A); g.px(25, 19, A);
  const eyeAt = (x: number) => {
    if (s.blink || e === 'smug') { g.px(x - 1, 20, A); g.px(x, 19, A); g.px(x + 1, 20, A); return; }
    if (e === 'dying') { g.px(x - 1, 18, A); g.px(x + 1, 20, A); g.px(x, 19, A); g.px(x + 1, 18, A); g.px(x - 1, 20, A); return; }
    g.px(x, 19, A);
    if (e !== 'angry') g.px(x, 20, H);
  };
  eyeAt(19); eyeAt(29);
  if (e === 'angry') { g.line(16, 15, 21, 17, A); g.line(32, 15, 27, 17, A); }
  if (e === 'hurt') g.line(26, 18, 31, 21, A);

  // Lipstick smile. It does not reach the eyes. It does not reach anything.
  if (s.mouth) { g.ring(24, 27.5, 3, 1 + s.mouth * 0.6, A); }
  else if (e === 'smug') g.path([[19, 25], [21, 27], [27, 27], [29, 25]], A);
  else if (e === 'angry') g.line(21, 27, 27, 27, A);
  else if (e === 'hurt' || e === 'dying') g.path([[20, 28], [22, 27], [24, 28], [26, 27], [28, 28]], A);
  else g.path([[20, 26], [21, 27], [27, 27], [28, 26]], A);

  // Blazer lapels and a lanyard badge.
  g.line(13, 35, 18, 31, A); g.line(35, 35, 30, 31, A);
  g.rect(30, 33, 3, 2, A);
}

/** The matrix's dot pattern, built once: unlit dots, and the mask that turns blocks into dots. */
let ledOff: HTMLCanvasElement | null = null;
let ledMask: HTMLCanvasElement | null = null;
function ledLayers(): [HTMLCanvasElement, HTMLCanvasElement] {
  if (!ledOff || !ledMask) {
    ledOff = document.createElement('canvas'); ledOff.width = 96; ledOff.height = 72;
    ledMask = document.createElement('canvas'); ledMask.width = 96; ledMask.height = 72;
    const o = ledOff.getContext('2d')!, m = ledMask.getContext('2d')!;
    o.fillStyle = LED.off;
    for (let y = 0; y < 72; y += 2) for (let x = 0; x < 96; x += 2) o.fillRect(x, y, 1, 1);
    for (let y = 0; y < 72; y += 2) {
      for (let x = 0; x < 96; x += 2) {
        m.fillStyle = 'rgba(18,9,3,0.62)';
        m.fillRect(x + 1, y, 1, 1);
        m.fillRect(x, y + 1, 1, 1);
        m.fillStyle = LED.bg;
        m.fillRect(x + 1, y + 1, 1, 1);
      }
    }
  }
  return [ledOff, ledMask];
}

export const LOADBAL: ScreenStyle = {
  bg: LED.bg,
  accent: '#ffb63d',
  blinkPeriod: 3.6,
  paint(g, s) {
    // Paint the art at the matrix's own resolution, blow it up 2×, then
    // mask every 2×2 block down to one lit dot with a little glow.
    if (!ledArt) { ledArt = document.createElement('canvas'); ledArt.width = 48; ledArt.height = 36; ledArt.getContext('2d', { willReadFrequently: true }); }
    const lc = ledArt.getContext('2d')!;
    lc.clearRect(0, 0, 48, 36);
    throttleArt(new Gfx(lc, 48, 36), s);
    const [off, mask] = ledLayers();
    const ctx = g.ctx;
    ctx.drawImage(off, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(ledArt, 0, 0, 96, 72);
    ctx.drawImage(mask, 0, 0);
  },
  finish(ctx, buf) {
    bloom(ctx, buf, 0.2);
  },
};
