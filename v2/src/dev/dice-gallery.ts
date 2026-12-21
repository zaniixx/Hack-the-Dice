/**
 * Dev gallery (dev/dice.html): every die type on the real tray through the
 * real pixel pipeline, thrown with random engine values, checked against what
 * the dice actually show. Also cycles the opponent machines and fires their
 * hit and breach reactions.
 *
 * Checks per die after every throw:
 *   face    WorldScene.visibleFaces() equals the engine's scoring value
 *   rest    exactly flat (< 0.5°), on the floor (±0.01), inside the tray,
 *           not interpenetrating another die (< 0.03)
 *
 * window.__gallery exposes the same controls for automated runs.
 */
import { DICE, applyScoringValues, faceCap } from '../engine/dice';
import type { Die } from '../engine/types';
import { BOSS_IDS } from '../engine/world';
import { restReport } from '../physics/dice-sim';
import { PixelPipeline } from '../render/pixel-pipeline';
import { WorldScene } from '../render/world-scene';
import { PAL } from '../render/palette';
import { drawText } from '../ui/pixel-font';
import { drawMachineFace } from '../render/portraits/faces';

const canvas = document.getElementById('game') as HTMLCanvasElement;
const pipe = new PixelPipeline(canvas);
const world = new WorldScene();
world.setAspect(pipe.vp.w, pipe.vp.h);

const ALL_TYPES = Object.keys(DICE);
let poolMode: 'all' | 'game' = 'all';
let dice: Die[] = [];
let nextId = 1;

function makePool(): void {
  const types = poolMode === 'all' ? ALL_TYPES : Array.from({ length: 7 }, () => ALL_TYPES[Math.floor(Math.random() * ALL_TYPES.length)]);
  dice = types.map(type => ({ id: nextId++, type, value: 1, locked: false, scoringValue: 1, wear: 0, quarantined: false }));
  world.syncPool([]);
  world.syncPool(dice);
  rows = [];
}

const int = (a: number, b: number) => a + Math.floor(Math.random() * (b - a + 1));
function roll(d: Die): number {
  const def = DICE[d.type];
  const cap = Math.max(1, faceCap(d));
  if (d.type === 'gum') d.value = 0; // let the gallery see every gum value
  return def.roll ? def.roll(d, cap, int) : int(1, cap);
}

interface Row { id: number; type: string; expected: number; shown: number; face: boolean; rest: boolean; note: string }
let rows: Row[] = [];
const totals = { throws: 0, dice: 0, facePass: 0, restPass: 0 };
let turbo = 1;

function check(): Row[] {
  const faces = world.visibleFaces();
  const rep = restReport(world.bounds, dice.map(d => {
    const v = world.views.get(d.id)!;
    return { id: d.id, solid: v.model.solid, pose: { p: v.group.position.clone(), q: v.group.quaternion.clone() } };
  }));
  return dice.map(d => {
    const r = rep.find(x => x.id === d.id)!;
    const shown = faces.get(d.id) ?? -1;
    const notes: string[] = [];
    if (r.tilt > 0.5) notes.push(`tilt ${r.tilt.toFixed(2)}°`);
    if (Math.abs(r.floorGap) > 0.01) notes.push(`gap ${r.floorGap.toFixed(3)}`);
    if (!r.inside) notes.push('outside');
    if (r.overlap > 0.03) notes.push(`overlap ${r.overlap.toFixed(3)}`);
    return { id: d.id, type: d.type, expected: d.scoringValue, shown, face: shown === d.scoringValue, rest: notes.length === 0, note: notes.join(' ') };
  });
}

function record(r: Row[]): Row[] {
  rows = r;
  totals.throws++;
  totals.dice += rows.length;
  totals.facePass += rows.filter(x => x.face).length;
  totals.restPass += rows.filter(x => x.rest).length;
  renderResults();
  return rows;
}

function throwDice(lockSome: boolean): Promise<Row[]> {
  return new Promise(resolve => {
    if (world.throwing) { resolve(rows); return; }
    for (const d of dice) {
      d.locked = lockSome && Math.random() < 0.35;
      world.setLocked(d.id, d.locked);
      world.setRefused(d.id, null);
    }
    const values = new Map<number, number>();
    for (const d of dice) {
      if (d.locked) continue;
      d.value = roll(d);
      values.set(d.id, d.value);
    }
    applyScoringValues(dice);
    world.throwDice(values, {
      onSettled: () => {
        world.refreshFaces(dice);
        resolve(record(check()));
      },
    });
  });
}

/** Change values in place (abilities): every die gets a new legal value without a throw. */
function nudgeValues(): Promise<Row[]> {
  for (const d of dice) {
    if (DICE[d.type].mirrors) continue;
    d.value = roll(d);
    world.setDieValue(d.id, d.value);
  }
  applyScoringValues(dice);
  world.refreshFaces(dice);
  return new Promise(resolve => {
    const wait = () => (world.changingValues ? setTimeout(wait, 50) : resolve(record(check())));
    wait();
  });
}

async function auto(n: number): Promise<typeof totals & { failures: Row[] }> {
  const failures: Row[] = [];
  turbo = 8;
  for (let i = 0; i < n; i++) {
    const r = await throwDice(i % 3 === 2);
    failures.push(...r.filter(x => !x.face || !x.rest));
  }
  turbo = 1;
  return { ...totals, failures };
}

// ---- Machines -----------------------------------------------------------------

const MACHINES: { label: string; boss: boolean; id: string | null; kind?: string }[] = [
  { label: 'NODE: SERVER RACK', boss: false, id: null, kind: 'rack' },
  { label: 'NODE: FIREWALL APPLIANCE', boss: false, id: null, kind: 'appliance' },
  ...BOSS_IDS.map(id => ({ label: `BOSS: ${id.toUpperCase()}`, boss: true, id })),
];
let machineIdx = 0;
let integrity = 1;
function setMachine(i: number): void {
  machineIdx = (i + MACHINES.length) % MACHINES.length;
  const m = MACHINES[machineIdx];
  world.resetNode(m.boss, m.id, m.kind);
  integrity = 1;
  document.getElementById('machine')!.textContent = m.label;
}
function hit(): void {
  integrity = Math.max(0.05, integrity - 0.22);
  world.pulseCables(1);
  // The payload lands when the light reaches the machine.
  setTimeout(() => { world.hitFirewall(0.8); world.setIntegrity(integrity); hurtT = 0.6; }, 450);
}

// The machine screen and the laptop show test canvases, as the UI would feed them.
const face = document.createElement('canvas');
face.width = 96; face.height = 72;
const term = document.createElement('canvas');
term.width = 96; term.height = 64;
let showFace = true;
let hurtT = 0;
world.setMachineScreen(face);
world.setTerminalScreen(term);
function drawScreens(t: number, dt: number): void {
  hurtT = Math.max(0, hurtT - dt);
  const m = MACHINES[machineIdx];
  const fx = face.getContext('2d')!;
  drawMachineFace(fx, 96, 72, m.id ?? 'node', integrity < 0.2 ? 'dying' : hurtT > 0 ? 'hurt' : 'smug', t, Math.sin(t * 1.3) > 0.3);
  const tx = term.getContext('2d')!;
  tx.fillStyle = '#0b1410'; tx.fillRect(0, 0, 96, 64);
  ['$ ssh admin@node', 'PASSWORD: ****', 'ACCESS GRANTED', `> INTEGRITY ${Math.round(integrity * 100)}%`].forEach((l, i) =>
    drawText(tx, l, 3, 3 + i * 9, { color: i === 2 ? PAL.lime : '#5fbf7a', shadow: null }));
  if (Math.floor(t * 2) % 2) { tx.fillStyle = PAL.lime; tx.fillRect(3, 42, 5, 7); }
}
function breach(): void {
  world.hitFirewall(1.2);
  world.setIntegrity(0);
  world.breach();
}

// ---- DOM ----------------------------------------------------------------------

function renderResults(): void {
  const pct = (a: number, b: number) => (b ? ((100 * a) / b).toFixed(1) : '-');
  const ok = totals.facePass === totals.dice && totals.restPass === totals.dice;
  document.getElementById('summary')!.innerHTML =
    `<b class="${ok ? 'pass' : 'fail'}">${ok ? 'ALL PASS' : 'FAILURES'}</b> · throws ${totals.throws} · dice ${totals.dice} · faces ${pct(totals.facePass, totals.dice)}% · rest ${pct(totals.restPass, totals.dice)}%`;
  document.getElementById('results')!.innerHTML = '<table>' + rows.map(r =>
    `<tr><td>${r.type}</td><td>want ${r.expected}</td><td>shows ${r.shown}</td><td class="${r.face ? 'pass' : 'fail'}">${r.face ? 'PASS' : 'FAIL'}</td><td class="${r.rest ? 'pass' : 'fail'}">${r.rest ? 'flat' : r.note}</td></tr>`).join('') + '</table>';
}

const on = (id: string, f: () => void) => document.getElementById(id)!.addEventListener('click', f);
on('throw', () => void throwDice(false));
on('throwUnlocked', () => void throwDice(true));
on('auto', () => void auto(30));
on('pool', () => {
  poolMode = poolMode === 'all' ? 'game' : 'all';
  document.getElementById('pool')!.textContent = poolMode === 'all' ? 'POOL: ALL 19' : 'POOL: RANDOM 7';
  makePool();
});
on('hide', () => document.getElementById('panel')!.classList.toggle('min'));
on('prev', () => setMachine(machineIdx - 1));
on('next', () => setMachine(machineIdx + 1));
on('hit', hit);
on('breach', breach);
on('reset', () => setMachine(machineIdx));
on('pulse', () => world.pulseCables(1));
on('face', () => { showFace = !showFace; world.setMachineScreen(showFace ? face : null); });
on('values', () => void nudgeValues());
on('refuse', () => {
  const reasons = ['quarantined', 'absorbed', 'rate-limited'] as const;
  dice.forEach((d, i) => world.setRefused(d.id, i % 3 === 0 ? reasons[(i / 3) % 3] : null));
});
addEventListener('keydown', e => {
  if (e.key === ' ') { e.preventDefault(); void throwDice(false); }
  if (e.key === 'ArrowRight') setMachine(machineIdx + 1);
  if (e.key === 'ArrowLeft') setMachine(machineIdx - 1);
  if (e.key === 'h') hit();
  if (e.key === 'b') breach();
});
addEventListener('resize', () => { if (pipe.resize()) world.setAspect(pipe.vp.w, pipe.vp.h); });

(window as unknown as { __gallery: unknown }).__gallery = {
  throwAll: () => throwDice(false),
  throwSome: () => throwDice(true),
  nudgeValues,
  auto,
  setMachine,
  hit,
  breach,
  pulse: () => world.pulseCables(1),
  setPool: (m: 'all' | 'game') => { poolMode = m; makePool(); },
  totals: () => totals,
  world,
  machines: MACHINES.map(m => m.label),
};

// ---- Frame ----------------------------------------------------------------------

makePool();
setMachine(0);
let last = performance.now();
let clock = 0;
const ui = pipe.ui;
function frame(now: number): void {
  const dt = Math.max(0, Math.min(0.05, (now - last) / 1000));
  last = now;
  clock += dt;
  drawScreens(clock, dt);
  for (let i = 0; i < turbo; i++) world.update(dt);
  const { w, h } = pipe.vp;
  ui.clearRect(0, 0, w, h);
  // Label each die with its type and what it shows; red when a check failed.
  if (!world.throwing) {
    const faces = world.visibleFaces();
    for (const d of dice) {
      const p = world.dieScreenPos(d.id, w, h);
      if (!p) continue;
      const r = rows.find(x => x.id === d.id);
      const col = !r ? PAL.dust : r.face && r.rest ? PAL.lime : PAL.red;
      drawText(ui, `${d.type.toUpperCase()} ${faces.get(d.id) ?? 0}`, p.x, p.y - 14, { color: col, align: 'center' });
    }
  }
  pipe.render(world.scene, world.camera);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
