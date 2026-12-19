/**
 * The audio lab (dev/audio.html): every sound in the game on one page, for
 * listening and for the headless self-test. Plain DOM on purpose; this is a
 * dev tool, not part of the game, and never ships in the build.
 */
import { ambience } from '../audio/ambience';
import { getAudioSettings, getGraph, setAudioSettings, unlockAudio, type AudioSettings } from '../audio/core';
import { music, renderMusicOffline, type BarInfo, type Stinger } from '../audio/music';
import { arrangementFor, barSeconds, BOSS_VARIANTS, layersAt, MOODS, type Mood } from '../audio/music-plan';
import { sfx } from '../audio/sfx';
import {
  clipFor, loadVoiceManifest, playVoiceLine, preloadVoice, setVoiceFx, speakBlip, stopVoice, voiceCoverage,
  VOICE_FX, type BlipVoice, type VoiceFx,
} from '../audio/voice';
import { BOSS_VOICES, clipKey } from '../content/boss-voices';

// ---- Tiny DOM helpers ----------------------------------------------------------

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;
function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e: HTMLElementTagNameMap[K] = document.createElement(tag);
  Object.assign(e, props);
  e.append(...kids);
  return e;
}
const button = (text: string, onclick: () => void) => el('button', { textContent: text, onclick });
const row = (...kids: (Node | string)[]) => el('div', { className: 'row' }, ...kids);
function section(title: string, ...kids: Node[]) {
  const s = el('section', {}, el('h2', { textContent: title }), ...kids);
  $('#lab').append(s);
  return s;
}
function slider(label: string, value: number, oninput: (v: number) => void, min = 0, max = 1, step = 0.01) {
  const out = el('span', { textContent: value.toFixed(2) });
  const input = el('input', { type: 'range', min: String(min), max: String(max), step: String(step), value: String(value) });
  input.oninput = () => { const v = Number(input.value); out.textContent = v.toFixed(2); oninput(v); };
  return { node: el('label', {}, label, input, out), input, out };
}

// ---- Unlock ------------------------------------------------------------------

function unlock() {
  unlockAudio();
  const g = getGraph();
  $('#status').textContent = g ? `running @ ${g.ctx.sampleRate} Hz` : 'no Web Audio';
  $('#status').classList.toggle('on', !!g);
}
$('#unlock').onclick = unlock;
addEventListener('pointerdown', unlock, { capture: true });
addEventListener('keydown', unlock, { capture: true });

// ---- Music ---------------------------------------------------------------------

const moodButtons = new Map<string, HTMLButtonElement>();
const markMood = (key: string) => { for (const [k, b] of moodButtons) b.classList.toggle('active', k === key); };
const readout = el('pre');
const barLog: string[] = [];
const barPre = el('pre');

const moodRow = row();
for (const m of MOODS) {
  const b = button(m, () => { music.setMood(m); markMood(m); });
  moodButtons.set(m, b);
  moodRow.append(b);
}
const bossRow = row();
for (const id of Object.keys(BOSS_VARIANTS)) {
  const name = BOSS_VOICES[id]?.persona ?? id;
  const b = button(name, () => { music.setMood('boss', id); markMood(`boss:${id}`); });
  b.title = `boss variant: ${id}`;
  moodButtons.set(`boss:${id}`, b);
  bossRow.append(b);
}
const autoBox = el('input', { type: 'checkbox', checked: true });
const intensity = slider('intensity', 0.5, v => { autoBox.checked = false; music.setIntensity(v); });
autoBox.onchange = () => music.setIntensity(autoBox.checked ? null : Number(intensity.input.value));

section('Music',
  row(button('start', () => music.start()), button('stop', () => music.stop()),
    ...(['bossIntro', 'breach', 'traced'] as Stinger[]).map(s => button(`sting: ${s}`, () => music.sting(s)))),
  el('h3', { textContent: 'moods (change lands on the next bar line)' }), moodRow,
  el('h3', { textContent: 'boss variants (setMood("boss", id))' }), bossRow,
  row(intensity.node, el('label', {}, autoBox, 'mood default')),
  readout, el('h3', { textContent: 'bar lines' }), barPre,
);

music.onBar((b: BarInfo) => {
  barLog.unshift(`${b.time.toFixed(2)}s  bar ${String(b.bar).padStart(2)}  ${b.mood}${b.variant ? `/${b.variant}` : ''}  ${b.bpm}bpm  chord ${b.chord}  int ${b.intensity.toFixed(2)}${b.fill ? '  FILL' : ''}`);
  barLog.length = Math.min(barLog.length, 12);
  barPre.textContent = barLog.join('\n');
});

// ---- Ambience --------------------------------------------------------------

section('Bench ambience',
  row(button('start', () => ambience.start()), button('stop', () => ambience.stop()),
    button('spin down (breach)', () => { ambience.spinDown(); sfx.powerDown(); }), button('spin up', () => ambience.spinUp())),
  row(slider('level', 0.6, v => ambience.setLevel(v)).node),
);

// ---- SFX ---------------------------------------------------------------------

let tickStep = 0;
const speed = slider('impact speed', 6, () => {}, 0, 12, 0.1);
const strength = slider('strength', 0.5, () => {});
const S = () => Number(strength.input.value);
const sfxButtons: [string, () => void][] = [
  ['clack', () => sfx.clack(Number(speed.input.value))],
  ['throw', () => sfx.throw()], ['reroll', () => sfx.reroll()],
  ['lock on', () => sfx.lock(true)], ['lock off', () => sfx.lock(false)],
  ['hover', () => sfx.hover()], ['click', () => sfx.click()], ['deny', () => sfx.deny()],
  ['tick bits', () => sfx.tick(tickStep++, 'bits')], ['tick mult', () => sfx.tick(tickStep++, 'mult')], ['tick xmult', () => sfx.tick(tickStep++, 'xmult')],
  ['reset ticks', () => { tickStep = 0; }],
  ['slam', () => sfx.slam()], ['hit', () => sfx.hit(S())], ['breach', () => sfx.breach()], ['traced', () => sfx.traced()],
  ['coin', () => sfx.coin()], ['ability', () => sfx.ability()], ['glitch', () => sfx.glitch()], ['open', () => sfx.open()], ['close', () => sfx.close()],
];
const benchButtons: [string, () => void][] = [
  ['key', () => sfx.key()], ['key heavy', () => sfx.key(true)],
  ['type a line', () => { for (let i = 0; i < 24; i++) setTimeout(() => sfx.key(i % 6 === 5), i * (45 + Math.random() * 40)); }],
  ['termOut', () => sfx.termOut()], ['modem', () => sfx.modem()], ['crtOn', () => sfx.crtOn()], ['crtOff', () => sfx.crtOff()],
  ['machineHit', () => sfx.machineHit(S())], ['sparks', () => sfx.sparks()], ['powerDown', () => sfx.powerDown()],
  ['printer', () => sfx.printer()], ['tape', () => sfx.tape()], ['cablePulse', () => sfx.cablePulse(S())],
];
section('SFX',
  row(speed.node, strength.node),
  row(...sfxButtons.map(([t, f]) => button(t, f))),
  el('h3', { textContent: 'the bench: terminal, cables, machines' }),
  row(...benchButtons.map(([t, f]) => button(t, f))),
);

// ---- Volumes -----------------------------------------------------------------

const s0 = getAudioSettings();
const vol = (k: keyof Omit<AudioSettings, 'muted'>) => slider(k, s0[k], v => setAudioSettings({ [k]: v })).node;
const mute = el('input', { type: 'checkbox', checked: s0.muted });
mute.onchange = () => setAudioSettings({ muted: mute.checked });
section('Volumes (saved to localStorage htd.v2.audio)',
  row(vol('master'), vol('music')), row(vol('sfx'), vol('voice')), row(el('label', {}, mute, 'mute')));

// ---- Voice tester ----------------------------------------------------------

interface Speaker { id: string; persona: string; voice: BlipVoice; lines: Record<string, string[] | undefined> }
const speakers: Speaker[] = Object.values(BOSS_VOICES).map(b => ({ id: b.id, persona: b.persona, voice: b.voice, lines: b.lines }));

// GHOST, if the tutorial's line bank exists yet (an empty glob when it doesn't).
for (const mod of Object.values(import.meta.glob('../content/ghost.ts', { eager: true })) as Record<string, unknown>[]) {
  for (const v of Object.values(mod)) {
    if (v && typeof v === 'object' && 'lines' in v && 'voice' in v) {
      const g = v as { id?: string; persona?: string; voice: BlipVoice; lines: Record<string, string[]> };
      speakers.push({ id: g.id ?? 'ghost', persona: g.persona ?? 'GHOST', voice: g.voice, lines: g.lines });
    }
  }
}

const spSel = el('select');
for (const s of speakers) spSel.append(el('option', { value: s.id, textContent: `${s.persona} (${s.id})` }));
const lineSel = el('select');
const lineBox = el('div', { id: 'line' });
const voiceInfo = el('pre');
const fxBox = el('input', { type: 'checkbox', checked: true });
const savedFx: Record<string, VoiceFx> = { ...VOICE_FX };
let typing: ReturnType<typeof setInterval> | null = null;

function fillLines() {
  const sp = speakers.find(s => s.id === spSel.value)!;
  lineSel.replaceChildren();
  for (const [beat, lines] of Object.entries(sp.lines)) {
    const group = el('optgroup', { label: beat });
    for (const t of lines ?? []) group.append(el('option', { value: t, textContent: `${clipFor(sp.id, t) ? '[clip] ' : ''}${t}` }));
    lineSel.append(group);
  }
  preloadVoice(sp.id);
  updateVoiceInfo();
}
function updateVoiceInfo() {
  const cov = voiceCoverage();
  const fx = VOICE_FX[spSel.value];
  voiceInfo.textContent = `clips in manifest: ${Object.keys(cov).length ? Object.entries(cov).map(([k, n]) => `${k} ${n}`).join(', ') : 'none yet (run tools/voices.ts)'}\n`
    + `key for this line: ${clipKey(spSel.value, lineSel.value)}\n`
    + `FX: ${fx ? JSON.stringify(fx) : 'off'}`;
}

/** Play the selected line: the clip if there is one, else type it out with blips. */
function speak() {
  const sp = speakers.find(s => s.id === spSel.value)!;
  const text = lineSel.value;
  stopTyping();
  const clip = playVoiceLine(sp.id, text);
  const seconds = clip ? clip.duration : text.length / sp.voice.rate;
  const perChar = (seconds * 1000) / Math.max(1, text.length);
  lineBox.textContent = '';
  let i = 0;
  typing = setInterval(() => {
    lineBox.textContent = text.slice(0, ++i);
    if (!clip && /[A-Za-z0-9]/.test(text[i - 1] ?? '')) speakBlip(sp.voice);
    if (i >= text.length) stopTyping();
  }, perChar);
  voiceInfo.textContent = `${clip ? `CLIP ${clip.duration.toFixed(2)}s` : `BLIPS (no clip) ${seconds.toFixed(2)}s @ ${sp.voice.rate} chars/s`}\n` + voiceInfo.textContent!.split('\n').slice(-3).join('\n');
}
function stopTyping() { if (typing) clearInterval(typing); typing = null; }

spSel.onchange = fillLines;
lineSel.onchange = updateVoiceInfo;
fxBox.onchange = () => {
  for (const s of speakers) setVoiceFx(s.id, fxBox.checked ? savedFx[s.id] ?? null : null);
  updateVoiceInfo();
};
section('Voice',
  row(spSel), row(lineSel),
  row(button('speak', speak), button('stop', () => { stopVoice(); stopTyping(); }),
    button('random line', () => { const o = lineSel.querySelectorAll('option'); lineSel.value = o[Math.floor(Math.random() * o.length)].value; speak(); }),
    button('reload manifest', () => void loadVoiceManifest(true).then(fillLines)),
    el('label', {}, fxBox, 'speaker FX')),
  lineBox, voiceInfo,
);
void loadVoiceManifest().then(fillLines);

// ---- Readout + scope -----------------------------------------------------------

const scope = $('#scope') as HTMLCanvasElement;
const sctx = scope.getContext('2d')!;
let wave: Float32Array<ArrayBuffer> | null = null;
function frame() {
  const st = music.state();
  readout.textContent = st
    ? `${st.running ? 'PLAYING' : 'stopped'}  ${st.mood}${st.variant ? `/${st.variant}` : ''}  ${st.bpm} bpm  bar ${st.bar} step ${st.step}`
      + `${st.pending ? `  -> ${st.pending.mood}${st.pending.variant ? `/${st.pending.variant}` : ''} at next bar` : ''}\n`
      + `layers @ ${st.layerLevel.toFixed(2)} (asked ${st.target === null ? 'default' : st.target.toFixed(2)}): ${layersAt(st.layerLevel).join(' ')}`
    : 'music: waiting for the first click (audio unlock)';
  const g = getGraph();
  sctx.fillStyle = '#07060c';
  sctx.fillRect(0, 0, scope.width, scope.height);
  if (g) {
    wave ??= new Float32Array(g.analyser.fftSize);
    g.analyser.getFloatTimeDomainData(wave);
    sctx.strokeStyle = '#49f2c2';
    sctx.beginPath();
    for (let i = 0; i < wave.length; i += 4) {
      const x = (i / wave.length) * scope.width;
      const y = scope.height / 2 - wave[i] * scope.height * 0.45;
      if (i) sctx.lineTo(x, y); else sctx.moveTo(x, y);
    }
    sctx.stroke();
  }
  requestAnimationFrame(frame);
}
frame();

// ---- Self-test (offline renders) -------------------------------------------

interface TestResult { name: string; pass: boolean; detail: string }

const rms = (b: AudioBuffer, from = 0, to = b.duration) => {
  const d = b.getChannelData(0);
  const a = Math.floor(from * b.sampleRate), z = Math.min(d.length, Math.floor(to * b.sampleRate));
  let s = 0;
  for (let i = a; i < z; i++) s += d[i] * d[i];
  return Math.sqrt(s / Math.max(1, z - a));
};
const peak = (b: AudioBuffer) => { let p = 0; for (const v of b.getChannelData(0)) p = Math.max(p, Math.abs(v)); return p; };

/** Renders music offline and checks it is audible, finite, and that mood changes land on bar lines. */
export async function selfTest(): Promise<TestResult[]> {
  const results: TestResult[] = [];
  const add = (name: string, pass: boolean, detail: string) => results.push({ name, pass, detail });

  // 1. Every mood (and every boss variant) makes sound, not silence and not NaN or clipping.
  const cases: [Mood, string][] = [...MOODS.map(m => [m, ''] as [Mood, string]), ...Object.keys(BOSS_VARIANTS).map(id => ['boss', id] as [Mood, string])];
  for (const [mood, variant] of cases) {
    const { buffer, bars } = await renderMusicOffline({ mood, variant, seconds: 3, sampleRate: 11025 });
    const r = rms(buffer, 0.3), p = peak(buffer);
    add(`render ${mood}${variant ? '/' + variant : ''}`, r > 0.003 && Number.isFinite(r) && p < 1.5 && bars.length >= 1,
      `rms ${r.toFixed(4)} peak ${p.toFixed(2)} bars ${bars.length}`);
  }

  // 2. Intensity is audible: a hot node is louder/denser than a calm one.
  const calm = await renderMusicOffline({ mood: 'node', intensity: 0.15, seconds: 4, sampleRate: 11025 });
  const hot = await renderMusicOffline({ mood: 'node', intensity: 0.95, seconds: 4, sampleRate: 11025 });
  const rc = rms(calm.buffer, 0.3), rh = rms(hot.buffer, 0.3);
  add('intensity raises energy', rh > rc * 1.3, `calm ${rc.toFixed(4)} hot ${rh.toFixed(4)}`);

  // 3. A mood change asked for mid-bar lands exactly on the next bar line.
  const askAt = 1.37;
  const sw = await renderMusicOffline({
    mood: 'node', seconds: 7, sampleRate: 8000,
    script: (e, now) => { if (Math.abs(now - askAt) < 0.0125) e.setMood('boss', 'watchdog'); },
  });
  const nodeBar = barSeconds(arrangementFor('node').bpm);
  const firstBoss = sw.bars.findIndex(b => b.mood === 'boss');
  const prev = sw.bars[firstBoss - 1];
  const at = sw.bars[firstBoss];
  const onLine = !!prev && !!at && Math.abs(at.time - prev.time - nodeBar) < 1e-6 && prev.time <= askAt && at.time >= askAt;
  add('mood change lands on the bar line', onLine,
    at ? `asked ${askAt}s, previous bar ${prev?.time.toFixed(4)}s, boss starts ${at.time.toFixed(4)}s (bar = ${nodeBar.toFixed(4)}s), boss bar index ${at.bar}` : 'boss never started');
  const bossBar = barSeconds(arrangementFor('boss', 'watchdog').bpm);
  const after = sw.bars.slice(firstBoss);
  add('new tempo from the switch on', after.length > 1 && after.every((b, i) => i === 0 || Math.abs(b.time - after[i - 1].time - bossBar) < 1e-6),
    `${after.length} boss bars at ${bossBar.toFixed(4)}s`);

  // 4. Fill bars are flagged every fourth bar, and a fill bar is busier at its end.
  const long = await renderMusicOffline({ mood: 'lastExecute', seconds: 14, sampleRate: 8000 });
  add('fill every 4th bar', long.bars.length >= 8 && long.bars.every(b => b.fill === (b.bar % 4 === 3)),
    long.bars.map(b => `${b.bar}${b.fill ? 'F' : ''}`).join(' '));

  // 5. A stalled timer skips rather than stacking: no bar is shorter than a bar.
  const stall = await renderMusicOffline({
    mood: 'node', seconds: 6, sampleRate: 8000,
    script: (e, now) => { if (now > 1.5 && now < 2.2) (e as unknown as { running: boolean }).running = false; else (e as unknown as { running: boolean }).running = true; },
  });
  const gaps = stall.bars.slice(1).map((b, i) => b.time - stall.bars[i].time);
  add('stall skips, never crams', gaps.every(g => g >= nodeBar - 1e-6), `bar gaps ${gaps.map(g => g.toFixed(2)).join(' ')}`);

  return results;
}

const resultsPre = el('pre');
section('Self-test (offline render, no speakers needed)',
  row(button('run self-test', async () => {
    resultsPre.textContent = 'rendering...';
    const r = await selfTest();
    resultsPre.replaceChildren(...r.map(t => el('div', { className: t.pass ? 'pass' : 'fail', textContent: `${t.pass ? 'PASS' : 'FAIL'}  ${t.name}  ${t.detail}` })));
  })),
  resultsPre,
);

// For the headless check (playwright) and for poking at things from the console.
Object.assign(window, { audioLab: { selfTest, music, sfx, ambience, playVoiceLine, speakBlip, stopVoice, VOICE_FX, getGraph, loadVoiceManifest } });
