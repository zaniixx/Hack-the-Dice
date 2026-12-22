/**
 * Dev gallery (dev/bosses.html): the bosses as the player meets them.
 *
 * One canvas at a virtual pixel resolution, integer-scaled with no blur, like
 * the game. Left: the HUD face monitor and the docked terminal session, as
 * they sit in the game. Right: the selected boss's machine face in all five
 * expressions, and a 3× close-up. The panel fires board events through the
 * real dialogue director, so every beat, story, reply and scene can be
 * played and seen. Keys: Space/Enter advance, Esc skip, 1–3 reply, ` toggle
 * the terminal, ←/→ change boss.
 *
 * window.__bosses exposes the director and controls for automated runs.
 */
import { BOSS_VOICES, type Beat } from '../content/boss-voices';
import { GHOST } from '../content/ghost';
import { unlockAudio } from '../audio/core';
import { EXPRESSIONS, FACE_IDS, SCREEN_H, SCREEN_W, drawMachineFace, faceAccent, faceCanvas, type Expression } from '../render/portraits/faces';
import { PAL } from '../render/palette';
import { drawText } from '../ui/pixel-font';
import { Dialogue, bossMemory, defaultTerminalRect, type DieView } from '../ui/dialogue';

const view = document.getElementById('view') as HTMLCanvasElement;
const panelEl = document.getElementById('panel') as HTMLDivElement;
const statusEl = document.getElementById('status') as HTMLSpanElement;
const ctx = view.getContext('2d', { willReadFrequently: true })!;

let vw = 760;
let vh = 400;
let scale = 2;

function resize(): void {
  const dpr = devicePixelRatio || 1;
  const availW = innerWidth * dpr;
  const availH = (innerHeight - panelEl.offsetHeight) * dpr;
  scale = Math.max(1, Math.floor(Math.min(availW / 640, availH / 360)));
  vw = Math.max(640, Math.min(900, Math.floor(availW / scale)));
  vh = Math.max(360, Math.min(460, Math.floor(availH / scale)));
  view.width = vw;
  view.height = vh;
  view.style.width = `${(vw * scale) / dpr}px`;
  view.style.height = `${(vh * scale) / dpr}px`;
  ctx.imageSmoothingEnabled = false;
}
addEventListener('resize', resize);

// ---- State --------------------------------------------------------------------

const dlg = new Dialogue();
dlg.debugAlways = true;
let bossIndex = 0;
let exprIndex = 0;
let forceTalk = false;
let time = 0;
let hp = 300;
const MAX = 300;
let dice: DieView[] = [];
let nodeCount = 0;
let rerolls = 0;

const bossId = () => FACE_IDS[bossIndex];
const slots = EXPRESSIONS.map(() => faceCanvas());
const big = faceCanvas();
const mon = faceCanvas();

function rollDice(keepLocked = false): void {
  const types = ['d6', 'd6', 'd6', 'd6', 'd6'];
  dice = types.map((type, i) => {
    const old = dice[i];
    if (keepLocked && old?.locked) return old;
    return { id: i + 1, type, value: 1 + Math.floor(Math.random() * 6), locked: false };
  });
}

function startNode(boss: string | null): void {
  nodeCount++;
  hp = MAX;
  rerolls = 0;
  dice = [];
  dlg.observe({ kind: 'node', name: boss ? BOSS_VOICES[boss].protocol : 'BILLING API', corp: 'OMNIDYNE', server: 1 + (nodeCount % 3), node: boss ? 5 : 2, boss });
}

function settle(first: boolean): void {
  const notices = [];
  const b = dlg.boss?.id;
  if (b === 'antivirus') notices.push({ rule: 'quarantine', fired: true, dieIds: [dice[Math.floor(Math.random() * dice.length)].id] });
  if (b === 'watchdog') { const low = dice.filter(d => d.value <= 3).map(d => d.id); if (low.length) notices.push({ rule: 'absorb', fired: true, dieIds: low }); }
  if (b === 'ratelimiter') notices.push({ rule: 'rate-limit', fired: true, dieIds: [...dice].sort((a, c) => a.value - c.value).slice(0, 2).map(d => d.id) });
  dlg.observe({ kind: 'settle', dice, first, notices });
}

function hit(share: number, rerollsUsed = rerolls): void {
  const bits = 12 + Math.floor(Math.random() * 30);
  const mult = 1 + Math.floor(Math.random() * 4);
  dlg.observe({ kind: 'execute', bits, mult, rerollsUsed });
  const before = hp / MAX;
  const dmg = Math.max(1, Math.round(MAX * share));
  hp = Math.max(0, hp - dmg);
  const after = hp / MAX;
  const moments: string[] = [];
  if (share < 0.05) moments.push('weak');
  if (share >= 0.35) moments.push('big');
  if (before > 0.5 && after <= 0.5) moments.push('half');
  if (before > 0.2 && after <= 0.2) moments.push('critical');
  setTimeout(() => {
    dlg.observe({ kind: 'hit', damage: dmg, hp, max: MAX, moments, executesLeft: 2 });
    const b = dlg.boss?.id;
    if (b === 'wraith' && hp > 0) { const regen = Math.round(MAX * 0.12); hp = Math.min(MAX, hp + regen); dlg.observe({ kind: 'notice', notice: { rule: 'regen', fired: true, amount: regen } }); }
    if (b === 'ransomware') dlg.observe({ kind: 'notice', notice: { rule: 'ransom', fired: true, amount: 3 } });
    if (b === 'revenant' && hp === 0) { hp = Math.round(MAX * 0.4); dlg.observe({ kind: 'notice', notice: { rule: 'restore', fired: true, amount: hp } }); }
    rerolls = 0;
  }, 500);
}

function ruleNow(): void {
  const b = dlg.boss?.id;
  const rule: Record<string, string> = {
    antivirus: 'quarantine', encryption: 'cipher', watchdog: 'absorb', ratelimiter: 'rate-limit',
    wraith: 'regen', ransomware: 'ransom', sandbox: 'contain', revenant: 'restore',
  };
  if (!b) return;
  dlg.observe({ kind: 'notice', notice: { rule: rule[b], fired: true, dieIds: dice.slice(0, 1).map(d => d.id), amount: b === 'revenant' ? 120 : b === 'wraith' ? 36 : 3 } });
}

const memCycle: (null | 'won' | 'beaten')[] = [null, 'won', 'beaten'];
function cycleMemory(): void {
  const id = bossId();
  const cur = bossMemory.get(id).last;
  const next = memCycle[(memCycle.indexOf(cur) + 1) % memCycle.length];
  if (next === null) bossMemory.clear(id);
  else bossMemory.set(id, { last: next, met: 1, won: next === 'won' ? 1 : 0, beaten: next === 'beaten' ? 1 : 0 });
}

function selectBoss(d: number): void {
  if (dlg.blocking) return;
  bossIndex = (bossIndex + d + FACE_IDS.length) % FACE_IDS.length;
  startNode(bossId());
}

// ---- Panel ----------------------------------------------------------------------

const $ = (id: string) => document.getElementById(id) as HTMLElement;
const on = (id: string, fn: () => void) => $(id).addEventListener('click', () => { try { unlockAudio(); } catch { /* */ } fn(); view.focus(); });

const beatSel = $('beat') as HTMLSelectElement;
const BEATS: Beat[] = ['firstRoll', 'rule', 'weak', 'big', 'half', 'critical', 'lastExecute', 'rerollSpam', 'idle', 'restored',
  'lockHigh', 'lockLow', 'executeNoReroll', 'rerollMany', 'abilityUsed', 'badArtifactOrder', 'bigPreview', 'tinyPreview', 'specialDie', 'resume'];
for (const b of BEATS) beatSel.add(new Option(b, b));
const ghostSel = $('gkey') as HTMLSelectElement;
for (const k of Object.keys(GHOST.lines)) ghostSel.add(new Option(k, k));

on('prev', () => selectBoss(-1));
on('next', () => selectBoss(1));
on('expr', () => { exprIndex = (exprIndex + 1) % EXPRESSIONS.length; });
on('talk', () => { forceTalk = !forceTalk; });
on('hitface', () => dlg.face.hit(0.5));
on('intro', () => { if (!dlg.blocking) void dlg.intro(); });
on('defeat', () => { if (!dlg.blocking) void dlg.outro('defeat').then(() => startNode(bossId())); });
on('victory', () => { if (!dlg.blocking) void dlg.outro('victory').then(() => startNode(bossId())); });
on('memory', cycleMemory);
($('always') as HTMLInputElement).addEventListener('change', e => { dlg.debugAlways = (e.target as HTMLInputElement).checked; });
on('node', () => startNode(bossId()));
on('plain', () => startNode(null));
on('roll', () => { const first = !dice.length; rollDice(); rerolls = 0; dlg.observe({ kind: 'roll', count: dice.length }); setTimeout(() => settle(first), 700); });
on('lockhi', () => { if (!dice.length) rollDice(); const d = [...dice].sort((a, b) => b.value - a.value).find(x => !x.locked) ?? dice[0]; d.value = Math.max(d.value, 5); d.locked = true; dlg.observe({ kind: 'lock', die: d, locked: true }); });
on('locklo', () => { if (!dice.length) rollDice(); const d = [...dice].sort((a, b) => a.value - b.value).find(x => !x.locked) ?? dice[0]; d.value = Math.min(d.value, 2); d.locked = true; dlg.observe({ kind: 'lock', die: d, locked: true }); });
on('reroll', () => {
  if (!dice.length) rollDice();
  rerolls++;
  const ids = dice.filter(d => !d.locked).map(d => d.id);
  dlg.observe({ kind: 'reroll', dieIds: ids, rerollsUsed: rerolls, rerollsLeft: Math.max(0, 3 - rerolls) });
  rollDice(true);
  setTimeout(() => settle(false), 700);
});
on('pbig', () => dlg.observe({ kind: 'preview', total: 240, hp, max: MAX }));
on('ptiny', () => dlg.observe({ kind: 'preview', total: 6, hp, max: MAX }));
on('xweak', () => hit(0.03));
on('xnorm', () => hit(0.18));
on('xbig', () => hit(0.4));
on('xnorr', () => hit(0.15, 0));
on('rule', ruleNow);
on('ability', () => dlg.observe({ kind: 'ability', id: 'overclock', refused: dlg.boss?.id === 'sandbox' }));
on('order', () => dlg.observe({ kind: 'artifacts', order: ['rootkit', 'overclock'] }));
on('special', () => { rollDice(); dice[2] = { ...dice[2], type: 'mirror' }; settle(false); });
on('idle', () => dlg.observe({ kind: 'idle' }));
on('breach', () => dlg.observe({ kind: 'breach', reward: 14 }));
on('traced', () => dlg.observe({ kind: 'traced' }));
on('say', () => dlg.beat(beatSel.value as Beat, { force: true, vars: { high: 6, low: 1, die: 'MIRROR DIE', total: 240, n: 3 } }));
on('ghost', () => dlg.ghost(ghostSel.value));
on('clear', () => dlg.terminal.clear());

// ---- Input on the canvas ----------------------------------------------------------

const toVirtual = (e: PointerEvent | WheelEvent) => {
  const r = view.getBoundingClientRect();
  return { x: ((e.clientX - r.left) / r.width) * vw, y: ((e.clientY - r.top) / r.height) * vh };
};
view.addEventListener('pointerdown', e => { try { unlockAudio(); } catch { /* */ } const p = toVirtual(e); dlg.pointer(p.x, p.y); });
view.addEventListener('pointermove', e => { const p = toVirtual(e); dlg.move(p.x, p.y); });
view.addEventListener('wheel', e => { const p = toVirtual(e); if (dlg.wheel(p.x, p.y, -e.deltaY)) e.preventDefault(); }, { passive: false });
addEventListener('keydown', e => {
  if ((e.target as HTMLElement).tagName === 'SELECT') return;
  try { unlockAudio(); } catch { /* */ }
  if (dlg.key(e.key)) { e.preventDefault(); return; }
  if (e.key === 'ArrowLeft') selectBoss(-1);
  if (e.key === 'ArrowRight') selectBoss(1);
});

// ---- Frame ------------------------------------------------------------------------

function frame(): void {
  const id = bossId();
  const v = BOSS_VOICES[id];
  const accent = faceAccent(id);
  ctx.fillStyle = '#141320';
  ctx.fillRect(0, 0, vw, vh);
  // A faint bench grid so the panels read as sitting on something.
  ctx.fillStyle = '#1a1928';
  for (let x = 0; x < vw; x += 16) ctx.fillRect(x, 0, 1, vh);
  for (let y = 0; y < vh; y += 16) ctx.fillRect(0, y, vw, 1);

  // HUD monitor as the game places it (x 8, y 46 in game; here at y 8).
  const mx = 8, my = 8;
  ctx.fillStyle = PAL.void; ctx.fillRect(mx - 1, my - 1, SCREEN_W + 10, SCREEN_H + 10);
  ctx.fillStyle = PAL.gun3; ctx.fillRect(mx, my, SCREEN_W + 8, SCREEN_H + 8);
  drawMachineFace(mon.getContext('2d')!, SCREEN_W, SCREEN_H, id, dlg.face.expr, time, dlg.face.talking, { glitch: dlg.face.glitch, hp: hp / MAX });
  ctx.drawImage(mon, mx + 4, my + 4);
  drawText(ctx, v.persona, mx + (SCREEN_W + 8) / 2, my + SCREEN_H + 11, { color: accent, align: 'center' });

  // Right: every expression at 1×, then a 3× close-up.
  const rx = 214;
  drawText(ctx, `${v.persona} · ${v.protocol}`, rx, 8, { color: accent, scale: 2 });
  const t = v.temperament;
  drawText(ctx, `AWARE ${t.aware}  REACTIVE ${t.reactive}  STORY ${t.story}`, rx, 26, { color: PAL.dust });
  const rec = bossMemory.get(id);
  drawText(ctx, `MEMORY: MET ${rec.met} · BEATEN ${rec.beaten} · WON ${rec.won} · LAST ${rec.last ?? '-'}`, rx, 36, { color: rec.last ? PAL.amber : PAL.gun4 });
  const gap = 6;
  const per = Math.max(1, Math.floor((vw - rx - 8) / (SCREEN_W + gap)));
  EXPRESSIONS.forEach((ex, i) => {
    const col = i % per, row = Math.floor(i / per);
    const x = rx + col * (SCREEN_W + gap), y = 50 + row * (SCREEN_H + 16);
    drawMachineFace(slots[i].getContext('2d')!, SCREEN_W, SCREEN_H, id, ex, time + i * 0.37, forceTalk, { hp: 1 - i * 0.2 });
    ctx.fillStyle = i === exprIndex ? accent : PAL.gun3;
    ctx.fillRect(x - 1, y - 1, SCREEN_W + 2, SCREEN_H + 2);
    ctx.drawImage(slots[i], x, y);
    drawText(ctx, ex.toUpperCase(), x, y + SCREEN_H + 4, { color: i === exprIndex ? accent : PAL.dust });
  });
  const rows = Math.ceil(EXPRESSIONS.length / per);
  const by = 50 + rows * (SCREEN_H + 16) + 4;
  const k = Math.max(1, Math.min(3, Math.floor(Math.min((vw - rx - 8) / SCREEN_W, (vh - by - 6) / SCREEN_H))));
  if (vh - by > SCREEN_H) {
    const ex = EXPRESSIONS[exprIndex] as Expression;
    drawMachineFace(big.getContext('2d')!, SCREEN_W, SCREEN_H, id, ex, time, forceTalk || dlg.face.talking, {});
    ctx.fillStyle = PAL.void;
    ctx.fillRect(rx - 3, by - 3, SCREEN_W * k + 6, SCREEN_H * k + 6);
    ctx.drawImage(big, rx, by, SCREEN_W * k, SCREEN_H * k);
    drawText(ctx, `${ex.toUpperCase()} ${k}X${forceTalk ? ' · TALKING' : ''}`, rx + SCREEN_W * k + 8, by, { color: PAL.dust });
  }

  // The docked terminal, in its game position relative to the monitor.
  const term = defaultTerminalRect(vw, vh);
  dlg.draw(ctx, vw, vh, { terminal: { x: 8, y: SCREEN_H + 30, w: 190, h: Math.min(term.h + 40, vh - SCREEN_H - 38) } });

  statusEl.textContent = `${id} · hp ${hp}/${MAX} · dice ${dice.map(d => (d.locked ? `[${d.value}]` : d.value)).join(' ')} · ${dlg.blocking ? 'SCENE' : ''}`;
}

let last = performance.now();
function loop(now: number): void {
  const dt = Math.max(0, Math.min(0.05, (now - last) / 1000));
  last = now;
  time += dt;
  dlg.update(dt);
  frame();
  requestAnimationFrame(loop);
}

resize();
startNode(bossId());
requestAnimationFrame(loop);

(window as unknown as { __bosses: unknown }).__bosses = {
  dlg, selectBoss, startNode, hit, settle, ruleNow, cycleMemory,
  setBoss: (id: string) => { bossIndex = Math.max(0, FACE_IDS.indexOf(id)); startNode(id); },
  setExpr: (e: Expression) => { exprIndex = EXPRESSIONS.indexOf(e); },
  talk: (on: boolean) => { forceTalk = on; },
  roll: () => { rollDice(); dlg.observe({ kind: 'roll', count: 5 }); settle(true); },
};
