/**
 * Machine faces, part two: VEX in a tangle of relay boards, BIG LENNY's
 * ransom screen, MOTHER's pastel OS, and LAZARUS booting from tape.
 */
import { Gfx, bloom, dials, hash, scanlines, staticNoise, vignette, type FaceState, type ScreenStyle } from './screen-kit';

const pad2 = (n: number) => String(Math.max(0, Math.floor(n))).padStart(2, '0');

// ---- VEX THE UNROUTABLE: a cracked OLED on a relay board, hopping proxies ------

const OLED = { bg: '#07040c', b: '#e6d0ff', m: '#9a70e0', d: '#3d2766', face: '#bba3ea', shade: '#7d62b8', e: '#ff4fa3' };
const HOPS = [0, -5, 3, -2, 6, -4, 1, 4, -6];

function vexFace(g: Gfx, s: FaceState) {
  const { bg, b, m, d, face, shade, e: glow } = OLED;
  const x = s.expr;
  // Hood: a pointed arch with a ragged hem that never stops moving.
  const pts: [number, number][] = [];
  for (let i = 0; i <= 16; i++) {
    const a = Math.PI + (i / 16) * Math.PI;
    const peak = Math.pow(Math.abs(Math.cos(a / 2 + Math.PI / 2)), 6) * 6;
    pts.push([48 + Math.cos(a) * 24, 40 + Math.sin(a) * 28 - peak]);
  }
  for (let i = 0; i <= 12; i++) {
    const hx = 72 - i * 4;
    pts.push([hx, 63 + (i % 2 ? 3 : 0) + Math.round(Math.sin(s.t * 3 + i) * 1.2)]);
  }
  g.poly(pts, d);
  g.path([...pts, pts[0]], m);
  g.ellipse(48, 41, 14, 18, bg);

  // The face: pale, gaunt, made up for a funeral.
  const melt = x === 'dying' ? Math.min(0.85, (s.t % 4) / 4 + 0.2) : 0;
  const keep = melt ? (px: number, py: number) => hash(px, py, 9) > melt * ((py - 28) / 26) : undefined;
  g.ellipse(48, 41, 10, 13, face, keep);
  g.poly([[40, 46], [56, 46], [51, 55], [45, 55]], face);
  g.ellipse(55, 43, 2.5, 6, shade, keep);
  g.ellipse(41, 43, 1.5, 5, shade, keep);

  // Eye sockets, deep and dark, with something glowing far back in them.
  const dl = dials(x, s.blink);
  for (const [cx, side] of [[44, 1], [52, -1]] as const) {
    g.ellipse(cx, 39, 3.5, 4.5, bg);
    if (x === 'angry') g.poly([[cx - 4, 34], [cx + 4, 34], [cx + 4 * side, 39]], face);
    if (x === 'smug' && side === -1) g.rect(cx - 4, 34, 8, 3, face);
    if (!s.blink) {
      const big = x === 'angry' ? 2 : 1;
      g.rect(cx - (big >> 1) + (dl.look[0] > 0 ? 1 : 0), 39 + dl.look[1], big, big + 1, x === 'dying' ? d : glow);
    }
    // Mascara, running.
    const run = x === 'hurt' ? 9 : x === 'dying' ? 12 : 4;
    g.line(cx - 1, 43, cx - 1, 43 + run, d);
    g.line(cx + 1 * side, 43, cx + 1 * side, 44 + (run >> 1), d);
  }
  if (x === 'hurt') g.path([[40, 33], [44, 36], [46, 34], [51, 38]], bg);

  // Black lips.
  if (s.mouth) g.ellipse(48, 50, 2.5, 0.8 + s.mouth, bg);
  else if (x === 'smug') g.path([[45, 50], [48, 50], [51, 48]], bg);
  else if (x === 'hurt') g.path([[44, 50], [46, 49], [48, 50], [50, 49], [52, 50]], bg);
  else g.line(46, 50, 50, 50, bg);

  // A necklace of proxy nodes; one packet hops along it.
  const nodes: [number, number][] = [[36, 58], [42, 60], [48, 61], [54, 60], [60, 58]];
  for (let i = 1; i < nodes.length; i++) g.line(nodes[i - 1][0], nodes[i - 1][1], nodes[i][0], nodes[i][1], d);
  const hot = Math.floor(s.t * 3) % nodes.length;
  nodes.forEach(([nx, ny], i) => { g.rect(nx - 1, ny - 1, 2, 2, i === hot ? b : glow); });
}

export const RELAY: ScreenStyle = {
  bg: OLED.bg,
  accent: '#c9a0ff',
  blinkPeriod: 5,
  paint(g, s) {
    // Every so often the signal re-routes and the face jumps to the next hop,
    // leaving an afterimage where it was.
    const hop = Math.floor(s.t / 1.4);
    const since = s.t - hop * 1.4;
    const dx = HOPS[hop % HOPS.length];
    const prev = HOPS[(hop + HOPS.length - 1) % HOPS.length];
    if (since < 0.3) {
      g.ctx.globalAlpha = 0.35 * (1 - since / 0.3);
      g.dx = prev;
      vexFace(g, s);
      g.ctx.globalAlpha = 1;
    }
    g.dx = dx;
    vexFace(g, s);
    g.dx = 0;
    g.text(`hop ${(hop % 9) + 1}/9 -> ?.?.?.?`, 2, 1, OLED.m);
    if (s.hp !== null) { g.text('ttl', 2, 66, OLED.d); g.bar(16, 66, 10, s.hp, OLED.m, OLED.d, 3, 4); }
    else g.text(s.expr === 'dying' ? 'no route to host' : 'ttl exceeded ;(', 2, 66, OLED.d);
  },
  finish(ctx, buf, s) {
    bloom(ctx, buf, 0.3);
    staticNoise(ctx, 96, 72, s.t, 0.01, OLED.d);
  },
};

// ---- BIG LENNY: the NAS's ransom screen ---------------------------------------

const RN = { bg: '#2a0508', r: '#ff4d5e', w: '#f6ece4', m: '#a8404c', mf: '#c45a5f', k: '#140204', g: '#ffb63d', cig: '#7a4420' };

export const RANSOM: ScreenStyle = {
  bg: RN.bg,
  accent: '#ff4d5e',
  blinkPeriod: 3.8,
  paint(g, s) {
    const { r, w, m, mf, k, g: gold, cig } = RN;
    const e = s.expr;
    g.rect(0, 0, 96, 8, r);
    g.text('YOUR FILES ARE ENCRYPTED', 1, 1, k);

    // Pinstripe suit, red tie.
    g.poly([[16, 64], [26, 55], [38, 52], [58, 52], [70, 55], [80, 64]], k);
    for (let x = 24; x < 74; x += 4) g.line(x, 57, x, 63, '#3a0d12');
    g.path([[38, 52], [44, 60]], w); g.path([[58, 52], [52, 60]], w);
    g.poly([[46, 53], [50, 53], [49, 62], [47, 62]], r);

    // Big face, bigger jowls, two days of stubble.
    g.ellipse(48, 37, 15, 15, mf);
    g.ellipse(48, 45, 16, 9, mf);
    g.ring(48, 37, 15, 15, w, 1, (_x, y) => y < 42);
    g.ring(48, 45, 16, 9, w, 1, (_x, y) => y >= 42);
    for (let y = 44; y < 54; y++) for (let x = 34; x < 63; x++) if (hash(x, y, 4) < 0.22 && (x - 48) ** 2 / 256 + (y - 45) ** 2 / 81 < 0.9) g.px(x, y, m);

    // The hat: knocked askew when he's hurt, gone when he's dying.
    const hx = e === 'hurt' ? 4 : 0, hy = e === 'hurt' ? -3 : 0;
    if (e !== 'dying') {
      g.rect(34, 25, 28, 3, k);
      g.poly([[34 + hx, 24 + hy], [36 + hx, 11 + hy], [44 + hx, 9 + hy], [48 + hx, 12 + hy], [52 + hx, 9 + hy], [60 + hx, 11 + hy], [62 + hx, 24 + hy]], k);
      g.path([[34 + hx, 24 + hy], [36 + hx, 11 + hy], [44 + hx, 9 + hy], [48 + hx, 12 + hy], [52 + hx, 9 + hy], [60 + hx, 11 + hy], [62 + hx, 24 + hy]], w);
      g.rect(35 + hx, 20 + hy, 27, 3, r);
      g.ellipse(48 + hx, 25 + hy, 25, 3.5, k);
      g.ring(48 + hx, 25 + hy, 25, 3.5, w, 1, (_x, y) => y <= 25 + hy);
    } else {
      g.path([[34, 25], [40, 22], [50, 21], [62, 25]], w);
    }

    // Eyes in the brim's shadow: small, wet, counting your money.
    for (const [cx, side] of [[42, 1], [54, -1]] as const) {
      if (e === 'dying') { g.line(cx - 2, 29, cx + 2, 33, w); g.line(cx + 2, 29, cx - 2, 33, w); continue; }
      if (e === 'hurt') { g.ellipse(cx, 31, 2.5, 2.5, w); g.px(cx, 31, k); continue; }
      if (s.blink || (e === 'smug' && side === 1)) { g.line(cx - 2, 31, cx + 2, 31, k); continue; }
      g.rect(cx - 2, 30, 5, 2, w);
      g.px(cx + (e === 'smug' ? 1 : 0), 30, k);
      g.px(cx + (e === 'smug' ? 1 : 0), 31, k);
      if (e === 'angry') g.px(cx, 30, r);
    }
    if (e === 'angry') { g.thick(38, 27, 45, 29, k); g.thick(58, 27, 51, 29, k); }
    else if (e === 'smug') g.thick(51, 27, 58, 26, k, 1);

    // Nose like a doorstop.
    g.ellipse(48, 37, 3, 4, m);
    g.px(47, 35, w);

    // The grin and the gold tooth.
    const open = s.mouth ? s.mouth + 1 : e === 'angry' ? 1 : 0;
    if (e === 'dying') g.path([[42, 45], [45, 44], [51, 44], [54, 45]], k);
    else if (open) {
      g.ellipse(48, 44 + open / 2, 7, 1 + open / 2, k);
      g.rect(43, 43, 10, 1, w);
      g.rect(45, 43, 2, 2, gold);
    } else {
      const lift = e === 'smug' ? 2 : 1;
      g.path([[40, 43 - lift], [43, 44], [53, 44], [56, 43 - lift]], k);
      if (e === 'smug') g.rect(45, 44, 2, 1, gold);
    }

    // Cigar, ember and smoke (it falls when he dies).
    if (e === 'dying') { g.thick(52, 47, 55, 56, cig, 2); }
    else {
      const cy = e === 'angry' ? 44 : 45;
      g.thick(54, cy, 67, cy - 3, cig, 2);
      g.px(67, cy - 3, w); g.px(67, cy - 2, w);
      g.px(68, cy - 3, Math.floor(s.t * 5) % 2 ? r : gold); g.px(68, cy - 2, r);
      for (let i = 0; i < 4; i++) {
        const k2 = (s.t * 0.6 + i / 4) % 1;
        g.ctx.globalAlpha = 1 - k2;
        g.px(69 + Math.round(Math.sin(s.t * 2 + i * 2) * 2), cy - 5 - Math.round(k2 * 18), w);
        g.ctx.globalAlpha = 1;
      }
    }

    // Footer: the countdown that is always running.
    g.rect(0, 64, 96, 8, k);
    if (e === 'dying') g.text('00:00:00 DECRYPTING', 2, 66, gold);
    else if (Math.floor(s.t / 3) % 2 && s.hp === null) g.text('FEE: 3 SCRAP / EXECUTE', 2, 66, r);
    else {
      const left = 72 * 3600 - s.t * 7;
      g.text(`${pad2(left / 3600)}:${pad2((left / 60) % 60)}:${pad2(left % 60)}`, 2, 66, w);
      if (s.hp !== null) { g.text('VAULT', 40, 66, r); g.bar(62, 66, 8, s.hp, r, '#4a1016', 3, 4); }
    }
  },
  finish(ctx, buf, s) {
    bloom(ctx, buf, 0.1);
    scanlines(ctx, 96, 72, 0.16, 0);
    if (s.expr === 'angry' && Math.floor(s.t * 4) % 2) { ctx.fillStyle = 'rgba(255,40,60,0.12)'; ctx.fillRect(0, 0, 96, 72); }
  },
};

// ---- MOTHER: a pastel smiley OS behind the glass ------------------------------

const MO = { bg: '#ffd8e6', angry: '#ffb3cc', dying: '#dccfff', bar: '#a6ecd4', ink: '#5a3a52', pink: '#ff9cc0', white: '#ffffff', lav: '#b9a2ff', red: '#ff4d5e', tooth: '#fff7fa' };
const HEART = ['.#.#.', '#####', '#####', '.###.', '..#..'];

export const MOTHEROS: ScreenStyle = {
  bg: MO.bg,
  accent: '#ff9cc0',
  blinkPeriod: 4.6,
  paint(g, s) {
    const { ink, pink, white, lav, red, bar, tooth } = MO;
    const e = s.expr;
    if (e === 'angry') g.rect(0, 0, 96, 72, MO.angry);
    if (e === 'dying') g.rect(0, 0, 96, 72, MO.dying);

    // Floating hearts, always.
    for (let i = 0; i < 4; i++) {
      const k = (s.t * 0.15 + i / 4) % 1;
      g.stamp(8 + i * 23 + Math.round(Math.sin(s.t + i) * 2), 62 - Math.round(k * 50), HEART, { '#': e === 'dying' ? lav : '#ffc2d6' });
    }

    // Window chrome.
    g.rect(0, 0, 96, 8, bar);
    g.text('MotherOS', 3, 1, ink);
    g.stamp(37, 1, HEART, { '#': pink });
    g.rect(80, 2, 4, 4, pink); g.rect(86, 2, 4, 4, lav); g.rect(92, 2, 3, 4, white);

    // Eyes: big and kind, then not.
    for (const [cx, side] of [[30, 1], [66, -1]] as const) {
      if (e === 'dying') { g.thick(cx - 4, 24, cx + 4, 32, ink); g.thick(cx + 4, 24, cx - 4, 32, ink); continue; }
      if (s.blink || e === 'smug') {
        g.path([[cx - 6, 30], [cx - 3, 26], [cx + 3, 26], [cx + 6, 30]], ink);
        g.path([[cx - 6, 31], [cx - 3, 27], [cx + 3, 27], [cx + 6, 31]], ink);
        continue;
      }
      if (e === 'angry') {
        // The stare: wide whites, pinpoint pupils.
        g.ellipse(cx, 28, 6.5, 7.5, white);
        g.ring(cx, 28, 6.5, 7.5, ink);
        g.rect(cx, 28, 1, 1, red);
        g.line(cx - 3 * side, 22, cx - 1 * side, 24, red);
        continue;
      }
      g.ellipse(cx, 28, 5, 7, ink);
      g.rect(cx - 3, 23, 2, 3, white);
      g.px(cx + 2, 32, white);
      if (e === 'hurt') {
        const k = (s.t * 1.5 + (side > 0 ? 0 : 0.5)) % 1;
        g.stamp(cx - 1, 36 + Math.round(k * 12), ['.#.', '###', '.#.'], { '#': lav });
      }
    }
    // Blush.
    g.ellipse(18, 40, 6, 3, pink); g.ellipse(78, 40, 6, 3, pink);

    // The smile. Too wide. Too many teeth. Always.
    const open = 3 + (s.mouth === 0 ? 0 : s.mouth * 2) + (e === 'smug' ? 1 : 0) - (e === 'angry' ? 2 : 0);
    const lift = e === 'smug' ? 12 : e === 'dying' ? 3 : 9;
    for (let x = 12; x <= 84; x++) {
      const t = (x - 48) / 36;
      const wob = e === 'hurt' ? Math.round(Math.sin(x * 0.6 + s.t * 12)) : 0;
      const top = Math.round(48 - lift * t * t) + wob;
      const h = Math.max(1, Math.round(open * (1 - t * t) + 1));
      g.rect(x, top, 1, h + 1, ink);
      if (h > 1) {
        g.px(x, top + 1, (x % 3 === 0) ? ink : tooth);
        if (e === 'angry' || h > 3) g.px(x, top + h - 1, (x % 3 === 1) ? ink : tooth);
      }
      if (e === 'dying' && hash(x, 3) < 0.15) g.rect(x, top + h, 1, 2 + Math.floor(((s.t * 6 + x) % 8)), ink);
    }

    // Status bar.
    g.rect(0, 64, 96, 8, bar);
    const status = e === 'angry' ? 'Mother is NOT angry' : e === 'hurt' ? 'Mother is fine :)' : e === 'dying' ? 'not responding :)' : 'everything is safe :)';
    g.text(status, 2, 65, ink);
    if (s.hp !== null) for (let i = 0; i < 4; i++) g.stamp(72 + i * 6, 65, HEART, { '#': i < Math.ceil(s.hp * 4) ? red : '#e6a6bd' });
  },
  finish(ctx, _buf, s) {
    scanlines(ctx, 96, 72, 0.05, Math.floor(s.t * 10));
    vignette(ctx, 96, 72, 0.25);
  },
};

// ---- LAZARUS.EXE: booting from tape, badly ------------------------------------

const BT = { bg: '#07060b', g: '#a9a4b8', w: '#f2eefc', v: '#9b7bff', vb: '#d2c2ff', d: '#2e2842', bone: '#ddd5c4', boneD: '#8c8478' };

export const BOOT: ScreenStyle = {
  bg: BT.bg,
  accent: '#9b7bff',
  blinkPeriod: 6,
  paint(g, s) {
    const { g: grey, w, v, vb, d, bone, boneD, bg } = BT;
    const e = s.expr;
    g.text('LAZARUS BIOS 11.001', 2, 1, grey);
    if (Math.floor(s.t * 2) % 2) g.rect(80, 1, 3, 5, grey);

    // Restore-point halos: concentric, dashed, turning at different speeds.
    const rings = e === 'dying' ? [26] : [27, 21, 15];
    rings.forEach((r, i) => {
      const speed = (i % 2 ? -1 : 1) * (e === 'angry' ? 2.5 : 0.8) * (1 + i * 0.4);
      const col = [v, d, vb][i];
      const segs = 10 + i * 4;
      g.ring(48, 30, r, r * 0.92, col, 1, (x, y) => {
        const a = Math.atan2(y + 0.5 - 30, x + 0.5 - 48) + s.t * speed;
        return Math.floor(((a / (Math.PI * 2)) + 1) * segs) % 2 === 0 && (e !== 'dying' || hash(Math.floor(s.t * 10), x) > 0.5);
      });
    });

    const melt = e === 'dying' ? Math.min(0.8, 0.2 + (s.t % 5) / 6) : 0;
    const keep = melt ? (x: number, y: number) => hash(x, y, 2) > melt * ((60 - y) / 40) : undefined;

    // The crown: fused to the skull, slightly too big.
    const spikes: [number, number][] = [[36, 15], [42, 11], [48, 7], [54, 11], [60, 15]];
    for (const [sx, sy] of spikes) {
      g.poly([[sx - 3, 23], [sx, sy], [sx + 3, 23]], v);
      g.path([[sx - 3, 23], [sx, sy], [sx + 3, 23]], vb);
    }
    g.rect(48, 10, 1, 2, w);
    // Skull.
    g.ellipse(48, 32, 13, 12, bone, keep);
    g.poly([[37, 35], [59, 35], [56, 46], [40, 46]], bone);
    g.ring(48, 32, 13, 12, boneD, 1, (x, y) => x > 52 && y > 26);
    g.rect(35, 21, 27, 2, v);
    // Crack: glowing when it is angry or hurting.
    const crackC = e === 'angry' || e === 'hurt' ? vb : v;
    g.path([[51, 23], [48, 27], [51, 30], [46, 32]], crackC);
    if (e === 'hurt' || e === 'dying') g.path([[46, 32], [44, 37], [41, 40], [42, 44]], crackC);

    // Eye sockets with pinpoint lights deep inside.
    const dl = dials(e, s.blink);
    for (const [cx, side] of [[43, 1], [53, -1]] as const) {
      const rr = e === 'angry' ? 4.5 : 3.6;
      g.ellipse(cx, 33, rr, rr, bg);
      if (e === 'smug' && side === 1) g.rect(cx - 4, 29, 9, 3, bone);
      if (s.blink && e !== 'angry') continue;
      if (e === 'angry') {
        const f = Math.floor(s.t * 10) % 2;
        g.rect(cx - 1, 33 - f, 2, 3, vb); g.px(cx, 31 - f, v);
      } else if (e !== 'dying' || hash(Math.floor(s.t * 5), cx) > 0.5) {
        g.rect(cx + (e === 'smug' ? 1 : 0) + dl.look[0] * 0, 33 + dl.look[1], 1, 1, e === 'dying' ? d : vb);
      }
    }
    // Nose cavity.
    g.poly([[48, 37], [46, 41], [50, 41]], bg);

    // Teeth and jaw: the jaw drops when it speaks.
    const gap = s.mouth === 0 ? (e === 'angry' ? 1 : 0) : s.mouth + 1;
    g.rect(41, 42, 14, 3, bone);
    for (let x = 42; x < 55; x += 2) g.px(x, 43, bg);
    if (e === 'hurt') g.rect(46, 42, 2, 3, bg);
    if (gap) g.rect(41, 45, 14, gap, bg);
    g.rect(42, 45 + gap, 12, 3, bone);
    for (let x = 43; x < 54; x += 2) g.px(x, 45 + gap, bg);
    g.rect(40, 48 + gap, 16, 2, boneD);

    // Corruption: stray blocks where the tape is damaged.
    const n = e === 'dying' ? 9 : e === 'hurt' ? 5 : 2;
    const seed = Math.floor(s.t * 8);
    for (let i = 0; i < n; i++) {
      if (hash(i, seed, 1) > 0.5 && e === 'neutral') continue;
      g.rect(Math.floor(hash(i, seed, 2) * 90), 9 + Math.floor(hash(i, seed, 3) * 52), 2 + Math.floor(hash(i, seed, 4) * 7), 1, hash(i, seed, 5) > 0.5 ? v : grey);
    }

    // Boot log at the bottom.
    if (e === 'dying') { if (Math.floor(s.t * 3) % 2) g.text('RESTORE POINT NOT FOUND', 2, 64, w); }
    else if (s.hp !== null) { g.text('INTEGRITY', 2, 64, grey); g.bar(42, 64, 10, s.hp, v, d, 3, 4); }
    else g.text(`restoring... ${Math.floor((s.t * 13) % 100)}%`, 2, 64, grey);
  },
  finish(ctx, buf, s) {
    bloom(ctx, buf, 0.2);
    scanlines(ctx, 96, 72, 0.25, Math.floor(s.t * 25));
    vignette(ctx, 96, 72, 0.6);
  },
};
