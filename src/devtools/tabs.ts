/**
 * Tab row builders for the in-game dev menu.
 *
 * Each tab rebuilds its Row[] from live state every frame, so readouts, toggles
 * and lists never go stale. All engine mutations go through devtools/actions.ts
 * or the command runner so every action is logged and refreshes the table.
 */
import { ABILITIES } from '../engine/abilities';
import { ARTIFACTS, EDITIONS } from '../engine/artifacts';
import { DICE } from '../engine/dice';
import { DIFFICULTIES, NODES_PER_SERVER } from '../engine/difficulty';
import { catalogOf } from '../engine/market';
import { MAX_ABILITIES } from '../engine/rules';
import { BOSS_NAMES } from '../engine/world';
import { BOSS_VOICES, type Beat } from '../content/boss-voices';
import { GHOST } from '../content/ghost';
import { MOODS, type Mood } from '../audio/music-plan';
import { music } from '../audio/music';
import { ambience } from '../audio/ambience';
import { sfx, type SfxName } from '../audio/sfx';
import { EXPRESSIONS, type Expression } from '../render/portraits/faces';
import { PAL } from '../render/palette';
import { fmt } from '../ui/kit';
import { bossMemory } from '../ui/dialogue';
import type { OfferKind } from '../engine/types';
import {
  ABILITY_IDS, ARTIFACT_IDS, BOSS_LIST, DIE_IDS, EDITION_IDS, OFFER_KINDS, ROLL_PRESETS,
  STORAGE_KEYS, THREAT_IDS, addDie, addOffer, clearScripted, freeMarket, giveAbility, giveArtifact,
  giveScrap, lockAll, nudgeArtifact, presetRoll, refillCharges, refillTurn, regenerateOffers,
  removeAbility, removeArtifact, removeDie, scriptedCount, setDieValue, setFirewall,
  type RollPreset,
} from './actions';
import type { DevHost } from './host';
import type { Row } from './row-list';

export const TAB_IDS = ['run', 'dice', 'rig', 'boss', 'shop', 'world', 'audio', 'save', 'log'] as const;
export type TabId = typeof TAB_IDS[number];

export const TAB_LABELS: Record<TabId, string> = {
  run: 'RUN',
  dice: 'DICE',
  rig: 'RIG',
  boss: 'BOSS',
  shop: 'SHOP',
  world: 'WORLD',
  audio: 'AUDIO',
  save: 'SAVE',
  log: 'LOG',
};

export const TIME_SCALES = [0.25, 0.5, 1, 1.5, 2, 4] as const;
export const INTENSITIES = [null, 0, 0.25, 0.5, 0.75, 1] as const;
export const BEATS: readonly Beat[] = [
  'firstRoll', 'rule', 'ruleUnpaid', 'weak', 'big', 'half', 'critical', 'lastExecute', 'rerollSpam',
  'idle', 'restored', 'lockHigh', 'lockLow', 'executeNoReroll', 'rerollMany',
  'abilityUsed', 'badArtifactOrder', 'bigPreview', 'tinyPreview', 'specialDie', 'resume',
];
export const GHOST_KEYS = Object.keys(GHOST.lines);
export const SFX_NAMES = Object.keys(sfx) as SfxName[];
export const MACHINES = ['rack', 'appliance', ...BOSS_LIST] as const;

export interface LogEntry {
  text: string;
  color: string;
}

export interface DevState {
  god: boolean;
  watch: boolean;
  threatIdx: number;
  jumpServer: number;
  jumpNode: number;
  presetIdx: number;
  editionIdx: number; // 0 = plain, 1.. = EDITION_IDS
  beatIdx: number;
  ghostIdx: number;
  faceIdx: number;
  offerKindIdx: number;
  offerItemIdx: number;
  moodIdx: number;
  moodBossIdx: number;
  intensityIdx: number;
  sfxIdx: number;
  machineIdx: number;
  snapshots: (string | null)[];
  snapshotLabels: (string | null)[];
  log: LogEntry[];
}

export interface TabApi {
  readonly host: DevHost;
  readonly st: DevState;
  mutate(fn: () => string, opts?: { present?: boolean; reset?: boolean }): void;
  runForceBoss(bossId: string): void;
  runJump(server: number, node: number): void;
  playSfx(name: SfxName): void;
  log(text: string, color?: string): void;
  clearLog(): void;
  printHelp(): void;
  saveSlot(i: number): void;
  loadSlot(i: number): void;
  exportSave(): void;
  importSave(): void;
  copySandbox(): void;
  clearStorage(key: string | 'all'): void;
  rethrowNow(): void;
}

const wrapIdx = (i: number, d: number, len: number) => (i + d + len) % len;

const ED_CHOICES: readonly (string | null)[] = [null, ...EDITION_IDS];

export function buildTabRows(tab: TabId, api: TabApi): Row[] {
  switch (tab) {
    case 'run': return runRows(api);
    case 'dice': return diceRows(api);
    case 'rig': return rigRows(api);
    case 'boss': return bossRows(api);
    case 'shop': return shopRows(api);
    case 'world': return worldRows(api);
    case 'audio': return audioRows(api);
    case 'save': return saveRows(api);
    case 'log': return logRows(api);
  }
}

function noRunRows(api: TabApi): Row[] {
  return [
    { k: 'header', label: 'NO ACTIVE RUN' },
    { k: 'info', label: 'CURRENTLY ON TITLE SCREEN', color: PAL.amber },
    { k: 'action', label: 'START RUN NOW', color: PAL.lime, hint: 'ENT', run: () => {
      const threat = THREAT_IDS[api.st.threatIdx];
      api.host.startRun({ difficulty: threat });
      api.log(`NEW RUN (${threat.toUpperCase()})`, PAL.lime);
    } },
  ];
}

// ---- RUN --------------------------------------------------------------------

function runRows(api: TabApi): Row[] {
  const { host, st } = api;
  const run = host.run;
  const rows: Row[] = [];
  if (run) {
    const s = run.state;
    rows.push(
      { k: 'header', label: 'LIVE STATE' },
      { k: 'info', label: 'PLACE', value: `S${s.server} N${s.node} · ${s.phase.toUpperCase()}` },
      { k: 'info', label: 'FIREWALL', value: `${fmt(s.enemy.hp)} / ${fmt(s.enemy.max)}`, color: PAL.red },
      { k: 'info', label: 'TURN', value: `EXEC ${s.executes}/${s.maxExecutes} · RR ${s.rerolls}` },
      { k: 'info', label: 'SCRAP / SEED', value: `◆${s.scrap} · ${s.seed}`, color: PAL.amber },
      { k: 'header', label: 'QUICK ACTIONS' },
      { k: 'action', label: 'BREACH NODE NOW', color: PAL.lime, hint: 'WIN', run: () => { host.breachNow(); api.log('BREACH FORCED', PAL.lime); } },
      { k: 'action', label: 'TRACE NOW', color: PAL.red, hint: 'LOSE', run: () => { host.traceNow(); api.log('TRACE FORCED', PAL.red); } },
      { k: 'action', label: 'OPEN BLACK MARKET', color: PAL.cyan, run: () => { host.openMarket(); api.log('MARKET OPENED', PAL.cyan); } },
      { k: 'action', label: 'REFILL EXEC + RR + CHARGES', color: PAL.lime, run: () => api.mutate(() => refillTurn(run)) },
      { k: 'action', label: 'FIREWALL HP → 1 (LETHAL)', color: PAL.amber, hint: 'F2', run: () => api.mutate(() => setFirewall(s, 'one')) },
      { k: 'action', label: 'FIREWALL HP → 50%', run: () => api.mutate(() => setFirewall(s, { fraction: 0.5 })) },
      { k: 'action', label: 'FIREWALL HP → FULL', run: () => api.mutate(() => setFirewall(s, { fraction: 1 })) },
      { k: 'action', label: '+50 SCRAP', color: PAL.amber, hint: 'F3', run: () => api.mutate(() => giveScrap(s, 50)) },
      { k: 'action', label: '+500 SCRAP', color: PAL.amber, run: () => api.mutate(() => giveScrap(s, 500)) },
      { k: 'header', label: 'MODIFIERS' },
      { k: 'toggle', label: 'GOD MODE (INFINITE EXEC)', get: () => st.god, set: v => { st.god = v; api.log(`GOD MODE ${v ? 'ON' : 'OFF'}`, PAL.violet); } },
      {
        k: 'step', label: 'TIME SCALE',
        value: `${host.timeScale}X`,
        step: d => {
          const exact = TIME_SCALES.indexOf(host.timeScale as typeof TIME_SCALES[number]);
          const next = exact >= 0
            ? TIME_SCALES[Math.max(0, Math.min(TIME_SCALES.length - 1, exact + d))]
            : d > 0
              ? (TIME_SCALES.find(v => v > host.timeScale) ?? TIME_SCALES[TIME_SCALES.length - 1])
              : ([...TIME_SCALES].reverse().find(v => v < host.timeScale) ?? TIME_SCALES[0]);
          host.setTimeScale(next);
          api.log(`TIME SCALE ${next}X`, PAL.cyan);
        },
        run: () => { host.setTimeScale(1); api.log('TIME SCALE 1X', PAL.cyan); },
      },
      { k: 'header', label: 'NAVIGATION' },
      {
        k: 'step', label: 'JUMP TO SERVER',
        value: `S${st.jumpServer}`,
        step: d => { st.jumpServer = Math.max(1, Math.min(20, st.jumpServer + d)); },
        run: () => api.runJump(st.jumpServer, st.jumpNode),
      },
      {
        k: 'step', label: 'JUMP TO NODE',
        value: `N${st.jumpNode}${st.jumpNode === NODES_PER_SERVER ? ' BOSS' : ''}`,
        step: d => { st.jumpNode = wrapIdx(st.jumpNode - 1, d, NODES_PER_SERVER) + 1; },
        run: () => api.runJump(st.jumpServer, st.jumpNode),
      },
      { k: 'action', label: `GO TO S${st.jumpServer} N${st.jumpNode}`, color: PAL.cyan, hint: 'ENT', run: () => api.runJump(st.jumpServer, st.jumpNode) },
    );
  } else {
    rows.push(...noRunRows(api));
  }
  const threat = THREAT_IDS[st.threatIdx];
  rows.push(
    { k: 'header', label: 'NEW RUN' },
    {
      k: 'step', label: 'THREAT LEVEL',
      value: DIFFICULTIES[threat].name,
      step: d => { st.threatIdx = wrapIdx(st.threatIdx, d, THREAT_IDS.length); },
      run: () => { host.startRun({ difficulty: threat }); api.log(`NEW RUN (${threat.toUpperCase()})`, PAL.lime); },
    },
    { k: 'action', label: 'START FRESH RUN', color: PAL.lime, run: () => { host.startRun({ difficulty: threat }); api.log(`NEW RUN (${threat.toUpperCase()})`, PAL.lime); } },
  );
  if (run) {
    rows.push({ k: 'action', label: 'RETURN TO TITLE', color: PAL.dust, run: () => { host.toTitle(); api.log('RETURNED TO TITLE', PAL.dust); } });
  }
  return rows;
}

// ---- DICE -------------------------------------------------------------------

function diceRows(api: TabApi): Row[] {
  const { host, st } = api;
  const run = host.run;
  if (!run) return noRunRows(api);
  const s = run.state;
  const preset: RollPreset = ROLL_PRESETS[st.presetIdx];
  const queued = scriptedCount(run);
  const order = host.world.payoutOrder();
  const byOrder = order.map(id => s.dice.find(d => d.id === id)).filter((d): d is typeof s.dice[number] => !!d);
  const ordered = byOrder.length === s.dice.length ? byOrder : s.dice;

  const rows: Row[] = [
    { k: 'header', label: `POOL (${s.dice.length} DICE)` },
    { k: 'action', label: 'LOCK ALL DICE', run: () => api.mutate(() => lockAll(s, true)) },
    { k: 'action', label: 'UNLOCK ALL DICE', run: () => api.mutate(() => lockAll(s, false)) },
    { k: 'action', label: 'FORCE RE-THROW TABLE', color: PAL.cyan, run: () => api.rethrowNow() },
    {
      k: 'step', label: 'SCRIPT NEXT ROLL',
      value: preset.toUpperCase(),
      step: d => { st.presetIdx = wrapIdx(st.presetIdx, d, ROLL_PRESETS.length); },
      run: () => {
        const vals = presetRoll(s, preset);
        run.scriptRolls(vals);
        api.log(`QUEUED ${preset.toUpperCase()}: [${vals.join(' ')}]`, PAL.cyan);
        host.toast(`NEXT ROLL: ${preset.toUpperCase()}`);
      },
    },
  ];
  if (queued > 0) {
    rows.push({ k: 'action', label: `CLEAR SCRIPTED ROLLS (${queued})`, color: PAL.amber, run: () => api.mutate(() => clearScripted(run)) });
  }

  rows.push({ k: 'header', label: 'LIVE DICE (<> FACE · ENT LOCK)' });
  ordered.forEach((d, idx) => {
    const def = DICE[d.type];
    rows.push({
      k: 'step',
      label: `#${idx + 1} ${def?.name ?? d.type.toUpperCase()}${d.locked ? ' [L]' : ''}`,
      value: `${d.value}${d.scoringValue !== d.value ? `→${d.scoringValue}` : ''}`,
      color: d.locked ? PAL.lime : undefined,
      step: dir => api.mutate(() => {
        const res = setDieValue(s, d.id, d.value + dir);
        host.world.setDieValue(d.id, res.value, false);
        return res.line;
      }),
      run: () => api.mutate(() => {
        d.locked = !d.locked;
        return `DIE #${idx + 1} ${d.locked ? 'LOCKED' : 'UNLOCKED'}`;
      }),
    });
  });

  if (ordered.length > 1) {
    rows.push({ k: 'header', label: 'REMOVE DIE' });
    ordered.forEach((d, idx) => {
      rows.push({
        k: 'action',
        label: `- #${idx + 1} ${DICE[d.type]?.name ?? d.type.toUpperCase()} (${d.value})`,
        color: PAL.red,
        run: () => api.mutate(() => removeDie(s, d.id)),
      });
    });
  }

  rows.push({ k: 'header', label: 'ADD DIE TO POOL' });
  for (const id of DIE_IDS) {
    const def = DICE[id];
    rows.push({
      k: 'action',
      label: `+ ${def.name}`,
      hint: `D${def.faces}`,
      run: () => api.mutate(() => addDie(run, id).line),
    });
  }
  return rows;
}

// ---- RIG --------------------------------------------------------------------

function rigRows(api: TabApi): Row[] {
  const { host, st } = api;
  const run = host.run;
  if (!run) return noRunRows(api);
  const s = run.state;
  const ed = ED_CHOICES[st.editionIdx];
  const edLabel = ed ? EDITIONS[ed].tag : 'PLAIN';

  const rows: Row[] = [
    { k: 'header', label: `ARTIFACTS (${s.artifacts.length}/${run.artifactSlots})` },
    {
      k: 'step', label: 'INSTALL EDITION',
      value: edLabel,
      step: d => { st.editionIdx = wrapIdx(st.editionIdx, d, ED_CHOICES.length); },
    },
  ];
  if (s.artifacts.length) {
    rows.push({ k: 'info', label: '<> MOVE SLOT · ENT REMOVE', color: PAL.gun4 });
    for (const id of s.artifacts) {
      const a = ARTIFACTS[id];
      const curEd = s.editions[id];
      rows.push({
        k: 'step',
        label: `${a?.name ?? id}`,
        value: curEd ? EDITIONS[curEd].tag : 'PLAIN',
        color: PAL.cyan,
        step: dir => {
          if (nudgeArtifact(run, id, dir)) {
            host.refresh();
            api.log(`MOVED ${a?.name ?? id} ${dir < 0 ? 'LEFT' : 'RIGHT'}`, PAL.cyan);
          }
        },
        run: () => api.mutate(() => removeArtifact(s, id)),
      });
    }
  } else {
    rows.push({ k: 'info', label: 'NO ARTIFACTS INSTALLED', color: PAL.gun4 });
  }

  rows.push(
    { k: 'header', label: `ABILITIES (${s.abilities.length}/${MAX_ABILITIES})` },
    { k: 'action', label: 'REFILL ALL CHARGES', color: PAL.lime, run: () => api.mutate(() => refillCharges(s)) },
  );
  for (const id of s.abilities) {
    const ab = ABILITIES[id];
    rows.push({
      k: 'action',
      label: `- ${ab?.name ?? id}`,
      hint: `CHG ${s.charges[id] ?? 0}/${ab?.charges ?? 0}`,
      color: PAL.red,
      run: () => api.mutate(() => removeAbility(s, id)),
    });
  }

  rows.push({ k: 'header', label: 'GIVE ARTIFACT' });
  for (const id of ARTIFACT_IDS) {
    const a = ARTIFACTS[id];
    const owned = s.artifacts.includes(id);
    rows.push({
      k: 'action',
      label: `${owned ? '~' : '+'} ${a.name}`,
      hint: owned ? 'SET ED' : `T${a.tier}`,
      color: owned ? PAL.lime : undefined,
      run: () => api.mutate(() => giveArtifact(s, id, ed)),
    });
  }

  rows.push({ k: 'header', label: 'GIVE ABILITY' });
  for (const id of ABILITY_IDS) {
    const ab = ABILITIES[id];
    const owned = s.abilities.includes(id);
    rows.push({
      k: 'action',
      label: `${owned ? '*' : '+'} ${ab.name}`,
      hint: `CHG ${ab.charges}`,
      color: owned ? PAL.lime : undefined,
      run: () => api.mutate(() => giveAbility(s, id)),
    });
  }
  return rows;
}

// ---- BOSS -------------------------------------------------------------------

function bossRows(api: TabApi): Row[] {
  const { host, st } = api;
  const run = host.run;
  const curBoss = run && run.state.phase !== 'shop' ? run.state.enemy.boss : null;
  const beat = BEATS[st.beatIdx];
  const ghostKey = GHOST_KEYS[st.ghostIdx];
  const faceExpr: Expression = EXPRESSIONS[st.faceIdx];
  const mem = curBoss ? bossMemory.get(curBoss) : null;

  const rows: Row[] = [
    { k: 'header', label: 'CURRENT PROTOCOL' },
    { k: 'info', label: 'BOSS', value: curBoss ? `${BOSS_VOICES[curBoss]?.persona ?? curBoss}` : 'NONE', color: curBoss ? PAL.red : PAL.dust },
    { k: 'toggle', label: 'ALWAYS ATTENTIVE (100% ODDS)', get: () => host.dialogue.debugAlways, set: v => { host.dialogue.debugAlways = v; api.log(`DIALOGUE ALWAYS ${v ? 'ON' : 'OFF'}`, PAL.violet); } },
  ];

  if (curBoss) {
    const memLabel = mem?.last === 'won' ? 'TRACED YOU' : mem?.last === 'beaten' ? 'YOU BEAT IT' : 'FIRST MEET';
    rows.push(
      { k: 'header', label: 'SCENES & BARKS' },
      { k: 'action', label: 'PLAY INTRO SCENE', color: PAL.cyan, run: () => { void host.dialogue.intro(); api.log(`INTRO: ${curBoss}`, PAL.cyan); } },
      { k: 'action', label: 'PLAY DEFEAT OUTRO', color: PAL.lime, run: () => { void host.dialogue.outro('defeat'); api.log(`OUTRO DEFEAT: ${curBoss}`, PAL.lime); } },
      { k: 'action', label: 'PLAY VICTORY OUTRO', color: PAL.red, run: () => { void host.dialogue.outro('victory'); api.log(`OUTRO VICTORY: ${curBoss}`, PAL.red); } },
      {
        k: 'step', label: 'FORCE BEAT',
        value: beat.toUpperCase(),
        step: d => { st.beatIdx = wrapIdx(st.beatIdx, d, BEATS.length); },
        run: () => {
          const ok = host.dialogue.beat(beat, { force: true, vars: { high: 6, low: 1, die: 'D20', total: 420, n: 3 } });
          api.log(ok ? `BEAT ${beat.toUpperCase()}` : `NO LINE FOR ${beat.toUpperCase()}`, ok ? PAL.cyan : PAL.amber);
        },
      },
      {
        k: 'step', label: 'FACE EXPRESSION',
        value: faceExpr.toUpperCase(),
        step: d => { st.faceIdx = wrapIdx(st.faceIdx, d, EXPRESSIONS.length); },
        run: () => { host.dialogue.face.show(faceExpr, 4); api.log(`FACE → ${faceExpr.toUpperCase()}`, PAL.cyan); },
      },
      {
        k: 'step', label: 'BOSS MEMORY',
        value: memLabel,
        step: d => {
          const order: (null | 'won' | 'beaten')[] = [null, 'won', 'beaten'];
          const i = order.indexOf(mem?.last ?? null);
          const next = order[wrapIdx(i < 0 ? 0 : i, d, order.length)];
          if (next === null) bossMemory.clear(curBoss);
          else bossMemory.set(curBoss, { met: Math.max(1, mem?.met ?? 0), last: next, won: next === 'won' ? 1 : 0, beaten: next === 'beaten' ? 1 : 0 });
          api.log(`MEMORY ${curBoss}: ${next ?? 'CLEAR'}`, PAL.violet);
        },
      },
    );
  }

  rows.push(
    { k: 'header', label: 'GHOST CHANNEL' },
    {
      k: 'step', label: 'SPEAK GHOST KEY',
      value: ghostKey.toUpperCase(),
      step: d => { st.ghostIdx = wrapIdx(st.ghostIdx, d, GHOST_KEYS.length); },
      run: () => {
        const ok = host.dialogue.ghost(ghostKey);
        api.log(ok ? `GHOST: ${ghostKey}` : `NO GHOST KEY ${ghostKey}`, ok ? PAL.lime : PAL.amber);
      },
    },
    { k: 'header', label: 'FIGHT BOSS NOW' },
  );

  for (const id of BOSS_LIST) {
    const v = BOSS_VOICES[id];
    rows.push({
      k: 'action',
      label: v ? `${v.persona}` : BOSS_NAMES[id],
      hint: BOSS_NAMES[id],
      color: curBoss === id ? PAL.red : undefined,
      run: () => api.runForceBoss(id),
    });
  }
  return rows;
}

// ---- SHOP -------------------------------------------------------------------

function shopRows(api: TabApi): Row[] {
  const { host, st } = api;
  const run = host.run;
  if (!run) return noRunRows(api);
  const s = run.state;
  const kind: OfferKind = OFFER_KINDS[st.offerKindIdx];
  const ids = Object.keys(catalogOf(kind));
  const itemIdx = st.offerItemIdx % Math.max(1, ids.length);
  const itemId = ids[itemIdx];
  const ed = ED_CHOICES[st.editionIdx];

  const rows: Row[] = [
    { k: 'header', label: 'BLACK MARKET CONTROLS' },
    { k: 'action', label: 'OPEN MARKET NOW', color: PAL.cyan, run: () => { host.openMarket(); api.log('MARKET OPENED', PAL.cyan); } },
    { k: 'action', label: 'REGENERATE OFFERS', run: () => api.mutate(() => regenerateOffers(s)) },
    { k: 'action', label: 'MAKE ALL OFFERS FREE ($0)', color: PAL.lime, run: () => api.mutate(() => `FREE MARKET (${freeMarket(s)} OFFERS)`) },
    { k: 'action', label: '+100 SCRAP', color: PAL.amber, run: () => api.mutate(() => giveScrap(s, 100)) },
    { k: 'header', label: 'INJECT CUSTOM OFFER' },
    {
      k: 'step', label: 'OFFER KIND',
      value: kind.toUpperCase(),
      step: d => { st.offerKindIdx = wrapIdx(st.offerKindIdx, d, OFFER_KINDS.length); st.offerItemIdx = 0; },
    },
    {
      k: 'step', label: 'ITEM',
      value: itemId ? itemId.toUpperCase() : '-',
      step: d => { st.offerItemIdx = wrapIdx(itemIdx, d, Math.max(1, ids.length)); },
    },
  ];
  if (kind === 'artifact') {
    rows.push({
      k: 'step', label: 'EDITION',
      value: ed ? EDITIONS[ed].tag : 'PLAIN',
      step: d => { st.editionIdx = wrapIdx(st.editionIdx, d, ED_CHOICES.length); },
    });
  }
  rows.push({
    k: 'action', label: `ADD OFFER: ${itemId?.toUpperCase() ?? '-'}`, color: PAL.lime,
    run: () => api.mutate(() => {
      const o = addOffer(s, kind, itemId ?? '', kind === 'artifact' ? ed : null);
      return `+ OFFER ${o.kind.toUpperCase()} ${o.id.toUpperCase()}${o.edition ? ` [${EDITIONS[o.edition].tag}]` : ''} ◆${o.price}`;
    }),
  });

  rows.push({ k: 'header', label: `CURRENT OFFERS (${s.shop.length})` });
  if (!s.shop.length) {
    rows.push({ k: 'info', label: 'NONE GENERATED YET', color: PAL.gun4 });
  } else {
    s.shop.forEach((o, i) => {
      rows.push({
        k: 'info',
        label: `${i + 1}. ${o.id.toUpperCase()}${o.edition ? ` [${o.edition.toUpperCase()}]` : ''}`,
        value: o.sold ? 'SOLD' : `◆${o.price}`,
        color: o.sold ? PAL.gun4 : PAL.bone,
      });
    });
  }
  return rows;
}

// ---- WORLD ------------------------------------------------------------------

function worldRows(api: TabApi): Row[] {
  const { host, st } = api;
  const mach = MACHINES[st.machineIdx];
  const isBossMach = mach !== 'rack' && mach !== 'appliance';

  const rows: Row[] = [
    { k: 'header', label: 'HUD & OVERLAYS' },
    { k: 'toggle', label: 'SHOW HUD', get: () => host.showHud !== false, set: v => { host.showHud = v; } },
    { k: 'toggle', label: 'SHOW CAPTIONS / TERMINAL', get: () => host.showTerminal !== false, set: v => { host.showTerminal = v; } },
    { k: 'toggle', label: 'F8 DEBUG READOUT', get: () => !!host.debugOverlay, set: v => { host.debugOverlay = v; } },
    { k: 'header', label: '3D MACHINE & BENCH VFX' },
    {
      k: 'step', label: 'PREVIEW MACHINE',
      value: mach.toUpperCase(),
      step: d => {
        st.machineIdx = wrapIdx(st.machineIdx, d, MACHINES.length);
        const m = MACHINES[st.machineIdx];
        const b = m !== 'rack' && m !== 'appliance';
        host.world.resetNode(b, b ? m : null, b ? undefined : m);
        api.log(`MACHINE → ${m.toUpperCase()}`, PAL.cyan);
      },
      run: () => {
        host.world.resetNode(isBossMach, isBossMach ? mach : null, isBossMach ? undefined : mach);
        api.log(`MACHINE → ${mach.toUpperCase()}`, PAL.cyan);
      },
    },
    { k: 'action', label: 'PULSE CABLES', color: PAL.cyan, run: () => { host.world.pulseCables(1); sfx.cablePulse(0.8); api.log('CABLES PULSED', PAL.cyan); } },
    { k: 'action', label: 'HIT MACHINE (LIGHT)', run: () => { host.world.hitFirewall(0.6); sfx.machineHit(0.4); api.log('MACHINE HIT (LIGHT)', PAL.amber); } },
    { k: 'action', label: 'HIT MACHINE (HEAVY)', color: PAL.amber, run: () => { host.world.hitFirewall(1.5); sfx.machineHit(1); sfx.sparks(); api.log('MACHINE HIT (HEAVY)', PAL.amber); } },
    { k: 'action', label: 'BREACH MACHINE VFX', color: PAL.lime, run: () => { host.world.breach(); sfx.powerDown(); api.log('BREACH VFX', PAL.lime); } },
    { k: 'action', label: 'RESET MACHINE INTEGRITY', run: () => { host.world.setIntegrity(1); host.world.resetNode(isBossMach, isBossMach ? mach : null, isBossMach ? undefined : mach); api.log('MACHINE RESET', PAL.dust); } },
  ];

  if (host.run) {
    const dice = host.run.state.dice;
    rows.push(
      { k: 'header', label: 'DIE REFUSAL MARKERS' },
      { k: 'action', label: 'MARK ALL QUARANTINED', run: () => { for (const d of dice) host.world.setRefused(d.id, 'quarantined'); api.log('REFUSED: QUARANTINED', PAL.amber); } },
      { k: 'action', label: 'MARK ALL ABSORBED', run: () => { for (const d of dice) host.world.setRefused(d.id, 'absorbed'); api.log('REFUSED: ABSORBED', PAL.red); } },
      { k: 'action', label: 'MARK ALL RATE-LIMITED', run: () => { for (const d of dice) host.world.setRefused(d.id, 'rate-limited'); api.log('REFUSED: RATE-LIMITED', PAL.amber); } },
      { k: 'action', label: 'CLEAR REFUSAL MARKERS', color: PAL.lime, run: () => { for (const d of dice) host.world.setRefused(d.id, null); api.log('REFUSALS CLEARED', PAL.lime); } },
    );
  }
  return rows;
}

// ---- AUDIO ------------------------------------------------------------------

function audioRows(api: TabApi): Row[] {
  const { st } = api;
  const mood: Mood = MOODS[st.moodIdx];
  const variant = BOSS_LIST[st.moodBossIdx];
  const inten = INTENSITIES[st.intensityIdx];
  const sfxName = SFX_NAMES[st.sfxIdx];
  const cur = music.state();

  return [
    { k: 'header', label: 'MUSIC SEQUENCER' },
    { k: 'info', label: 'PLAYING', value: cur ? `${cur.mood.toUpperCase()} ${cur.variant ? `(${cur.variant})` : ''} · ${cur.bpm}BPM` : 'SILENT / LOCKED' },
    {
      k: 'step', label: 'MOOD',
      value: mood.toUpperCase(),
      step: d => { st.moodIdx = wrapIdx(st.moodIdx, d, MOODS.length); },
      run: () => { music.setMood(mood, mood === 'boss' ? variant : ''); api.log(`MOOD → ${mood.toUpperCase()}`, PAL.cyan); },
    },
    {
      k: 'step', label: 'BOSS VARIANT',
      value: variant.toUpperCase(),
      step: d => { st.moodBossIdx = wrapIdx(st.moodBossIdx, d, BOSS_LIST.length); },
      run: () => { music.setMood('boss', variant); api.log(`MOOD → BOSS (${variant.toUpperCase()})`, PAL.cyan); },
    },
    {
      k: 'step', label: 'INTENSITY',
      value: inten === null ? 'AUTO' : `${Math.round(inten * 100)}%`,
      step: d => {
        st.intensityIdx = wrapIdx(st.intensityIdx, d, INTENSITIES.length);
        const v = INTENSITIES[st.intensityIdx];
        music.setIntensity(v);
        api.log(`INTENSITY → ${v === null ? 'AUTO' : `${Math.round(v * 100)}%`}`, PAL.cyan);
      },
    },
    { k: 'action', label: 'PLAY SELECTED MOOD', color: PAL.lime, run: () => { music.setMood(mood, mood === 'boss' ? variant : ''); api.log(`PLAY ${mood.toUpperCase()}`, PAL.lime); } },
    { k: 'action', label: 'STOP MUSIC', color: PAL.red, run: () => { music.stop(0.3); api.log('MUSIC STOPPED', PAL.dust); } },
    { k: 'header', label: 'STINGERS' },
    { k: 'action', label: 'STING: BOSS INTRO', run: () => { music.sting('bossIntro'); api.log('STING BOSSINTRO', PAL.violet); } },
    { k: 'action', label: 'STING: BREACH', color: PAL.lime, run: () => { music.sting('breach'); api.log('STING BREACH', PAL.lime); } },
    { k: 'action', label: 'STING: TRACED', color: PAL.red, run: () => { music.sting('traced'); api.log('STING TRACED', PAL.red); } },
    { k: 'header', label: 'BENCH AMBIENCE' },
    { k: 'action', label: 'AMBIENCE START', run: () => { ambience.start(); api.log('AMBIENCE START', PAL.cyan); } },
    { k: 'action', label: 'AMBIENCE SPIN DOWN', run: () => { ambience.spinDown(1.5); api.log('AMBIENCE SPIN DOWN', PAL.amber); } },
    { k: 'action', label: 'AMBIENCE SPIN UP', run: () => { ambience.spinUp(1.2); api.log('AMBIENCE SPIN UP', PAL.lime); } },
    { k: 'action', label: 'AMBIENCE STOP', run: () => { ambience.stop(); api.log('AMBIENCE STOP', PAL.dust); } },
    { k: 'header', label: 'SOUND EFFECTS' },
    {
      k: 'step', label: 'PLAY SFX',
      value: sfxName.toUpperCase(),
      step: d => { st.sfxIdx = wrapIdx(st.sfxIdx, d, SFX_NAMES.length); },
      run: () => api.playSfx(sfxName),
    },
  ];
}

// ---- SAVE -------------------------------------------------------------------

function saveRows(api: TabApi): Row[] {
  const { host, st } = api;
  const rows: Row[] = [
    { k: 'header', label: 'QUICK RAM SNAPSHOTS' },
  ];
  for (let i = 0; i < 3; i++) {
    const label = st.snapshotLabels[i];
    rows.push({
      k: 'action',
      label: `SAVE SLOT ${i + 1}`,
      hint: label ?? 'EMPTY',
      color: PAL.cyan,
      run: () => api.saveSlot(i),
    });
    if (st.snapshots[i]) {
      rows.push({
        k: 'action',
        label: `LOAD SLOT ${i + 1} (${label})`,
        color: PAL.lime,
        run: () => api.loadSlot(i),
      });
    }
  }

  rows.push(
    { k: 'header', label: 'EXPORT / IMPORT / LINK' },
    { k: 'action', label: 'COPY SAVE JSON', color: PAL.cyan, run: () => api.exportSave() },
    { k: 'action', label: 'IMPORT SAVE JSON (PROMPT)', color: PAL.lime, run: () => api.importSave() },
    { k: 'action', label: 'COPY SANDBOX URL', color: PAL.amber, run: () => api.copySandbox() },
    { k: 'header', label: 'LOCAL STORAGE' },
  );
  for (const key of STORAGE_KEYS) {
    const short = key.replace('htd.v2.', '').toUpperCase();
    let exists = false;
    try { exists = typeof window !== 'undefined' && !!window.localStorage.getItem(key); } catch { /* private mode */ }
    rows.push({
      k: 'action',
      label: `CLEAR ${short}`,
      hint: exists ? 'SET' : 'EMPTY',
      color: exists ? PAL.amber : PAL.gun4,
      run: () => api.clearStorage(key),
    });
  }
  rows.push({
    k: 'action',
    label: 'CLEAR ALL STORAGE KEYS',
    color: PAL.red,
    run: () => api.clearStorage('all'),
  });
  if (host.run) {
    rows.push({ k: 'info', label: 'SEED', value: host.run.state.seed });
  }
  return rows;
}

// ---- LOG --------------------------------------------------------------------

function logRows(api: TabApi): Row[] {
  const { st } = api;
  const rows: Row[] = [
    { k: 'header', label: 'ENGINE WATCH & DEV LOG' },
    { k: 'toggle', label: 'WATCH ENGINE CHANGES', get: () => st.watch, set: v => { st.watch = v; } },
    { k: 'action', label: 'PRINT COMMAND HELP', color: PAL.cyan, run: () => api.printHelp() },
    { k: 'action', label: 'CLEAR LOG', color: PAL.dust, run: () => api.clearLog() },
    { k: 'header', label: `ENTRIES (${st.log.length})` },
  ];
  if (!st.log.length) {
    rows.push({ k: 'info', label: 'NO ENTRIES YET (PRESS / FOR CONSOLE)', color: PAL.gun4 });
  } else {
    for (const e of st.log) rows.push({ k: 'text', label: e.text, color: e.color });
  }
  return rows;
}
