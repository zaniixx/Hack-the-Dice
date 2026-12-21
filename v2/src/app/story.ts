/**
 * Story Mode runner and campaign progress persistence.
 *
 * Manages sequential contract unlocks under localStorage (`htd.v2.story`),
 * configures a Run for a StoryContract, overrides each node's enemy specs via
 * `applyNode(run)`, voices GHOST briefings/debriefs and intercepted boss
 * taunts through the terminal dialogue surface, and records completion on
 * breaching the final boss node.
 */
import { ABILITIES } from '../engine/abilities';
import { onNodeStart } from '../engine/bosses';
import { BOSS_NODE, PATTERN_CURVE, nodeHP } from '../engine/difficulty';
import { STICKY_NOTE_SCALE } from '../engine/rules';
import { Run } from '../engine/run';
import { CANONICAL_CORPS, CORPS } from '../engine/world';
import { BOSS_VOICES } from '../content/boss-voices';
import { CONTRACTS, CONTRACT_BY_ID, contractById, type ContractNodeSpec, type StoryContract } from '../content/contracts';
import { GHOST } from '../content/ghost';
import { playVoiceLine, speakBlip, type BlipVoice } from '../audio/voice';
import { PAL, mix } from '../render/palette';
import { faceAccent, type FaceActor } from '../render/portraits/faces';
import { TERM_COLORS, type Terminal } from '../ui/dialogue/terminal';

export const STORY_STORAGE_KEY = 'htd.v2.story';

let devUnlockAll = false;

function getStorage(): Storage | null {
  try {
    return typeof globalThis.localStorage !== 'undefined' ? globalThis.localStorage : null;
  } catch {
    return null;
  }
}

function readCompleted(): string[] {
  const store = getStorage();
  if (!store) return [];
  try {
    const raw = store.getItem(STORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    const list = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray((parsed as { completed?: unknown }).completed)
        ? (parsed as { completed: unknown[] }).completed
        : [];
    const seen = new Set<string>();
    const valid: string[] = [];
    for (const item of list) {
      if (typeof item === 'string' && item in CONTRACT_BY_ID && !seen.has(item)) {
        seen.add(item);
        valid.push(item);
      }
    }
    return valid;
  } catch {
    return [];
  }
}

function writeCompleted(ids: readonly string[]): void {
  const store = getStorage();
  if (!store) return;
  try {
    store.setItem(STORY_STORAGE_KEY, JSON.stringify(ids));
  } catch {
    /* storage unavailable or full */
  }
}

/** Completed contract IDs persisted in localStorage (`htd.v2.story`). */
export function completedContracts(): string[] {
  return readCompleted();
}

/** Whether the given contract has been completed. */
export function isContractDone(id: string): boolean {
  return readCompleted().includes(id);
}

/** Toggle dev unlock-all mode (all valid contracts become selectable). */
export function setStoryUnlockAll(enabled: boolean): void {
  devUnlockAll = enabled;
}

/** Whether dev unlock-all mode is currently enabled. */
export function isStoryUnlockAll(): boolean {
  return devUnlockAll;
}

/**
 * Whether a contract is unlocked. Contract 1 is unlocked immediately; contract
 * N unlocks once contract N-1 is completed (or when `unlockAll` is set).
 */
export function isContractUnlocked(
  id: string,
  unlockAll?: boolean | { unlockAll?: boolean },
): boolean {
  const idx = CONTRACTS.findIndex(c => c.id === id);
  if (idx < 0) return false;
  const force = typeof unlockAll === 'boolean' ? unlockAll : Boolean(unlockAll?.unlockAll);
  if (force || devUnlockAll) return true;
  if (idx === 0) return true;
  const done = readCompleted();
  if (done.includes(id)) return true;
  return done.includes(CONTRACTS[idx - 1].id);
}

/** Record a contract as completed and persist to localStorage. */
export function markContractDone(id: string): string[] {
  const done = readCompleted();
  if (!(id in CONTRACT_BY_ID)) return done;
  if (!done.includes(id)) {
    done.push(id);
    writeCompleted(done);
  }
  return done;
}

/** Clear all persisted Story Mode progress and reset dev unlock-all. */
export function clearStoryProgress(): void {
  devUnlockAll = false;
  const store = getStorage();
  if (!store) return;
  try {
    store.removeItem(STORY_STORAGE_KEY);
  } catch {
    /* storage unavailable */
  }
}

/** 1-based server index corresponding to a corporation id (so `run.corp.id === corpId`). */
export function corpServerIndex(corpId: string): number {
  const idx = CORPS.findIndex(c => c.id === corpId);
  return idx >= 0 ? idx + 1 : 1;
}

/**
 * Firewall HP for a scripted contract node. Anchored to server-1 difficulty
 * scaling so later corporations remain balanced for their curated starting rig.
 */
export function contractNodeHP(
  contract: StoryContract,
  nodeIndex: number,
  hasStickyNote = false,
): number {
  const clamped = Math.max(0, Math.min(contract.nodes.length - 1, nodeIndex));
  const spec = contract.nodes[clamped];
  const slot = spec.boss ? BOSS_NODE : Math.min(BOSS_NODE - 1, clamped + 1);
  const base = nodeHP(1, slot, contract.difficulty, PATTERN_CURVE);
  const shortcut = hasStickyNote && clamped === 0 ? STICKY_NOTE_SCALE : 1;
  return Math.max(1, Math.round(base * spec.hpScale * shortcut));
}

/**
 * Minimal dialogue surface needed by StoryRunner (satisfied directly by
 * `Dialogue` from `src/ui/dialogue/director.ts`, and easy to mock in tests).
 */
export interface StoryDialogue {
  readonly terminal: Pick<Terminal, 'note' | 'say'>;
  readonly face?: Pick<FaceActor, 'show'>;
}

export interface BreachOutcome {
  /** True when the final boss node was breached and the contract is complete. */
  completed: boolean;
  /** True when a mid-contract boss intercept played after this non-final breach. */
  intercepted: boolean;
}

function nowSeconds(): number {
  return typeof performance !== 'undefined' ? performance.now() / 1000 : Date.now() / 1000;
}

function voiceOrNull(speakerId: string, text: string): number | null {
  try {
    const clip = playVoiceLine(speakerId, text);
    return clip ? clip.duration : null;
  } catch {
    return null;
  }
}

function makeBlipHandler(voice: BlipVoice): (ch: string) => void {
  let last = 0;
  return (ch: string) => {
    if (!/[a-z0-9]/i.test(ch)) return;
    const t = nowSeconds();
    if (t - last < 1 / Math.max(1, voice.rate)) return;
    last = t;
    try {
      speakBlip(voice);
    } catch {
      /* audio not unlocked */
    }
  };
}

/**
 * Drives a single Story Mode contract run from node 0 through its final boss.
 */
export class StoryRunner {
  readonly contract: StoryContract;
  nodeIndex = 0;
  completed = false;
  readonly playedIntercepts = new Set<number>();

  constructor(contractOrId: StoryContract | string) {
    const resolved = typeof contractOrId === 'string' ? contractById(contractOrId) : contractOrId;
    if (!resolved) throw new Error(`Unknown story contract: ${String(contractOrId)}`);
    this.contract = resolved;
  }

  get totalNodes(): number {
    return this.contract.nodes.length;
  }

  get currentNode(): ContractNodeSpec {
    const idx = Math.max(0, Math.min(this.contract.nodes.length - 1, this.nodeIndex));
    return this.contract.nodes[idx];
  }

  get progressLabel(): string {
    return `NODE ${this.nodeIndex + 1} / ${this.totalNodes}`;
  }

  /** Whether the runner is currently positioned on the contract's final node. */
  isFinalNode(): boolean {
    return this.nodeIndex >= this.contract.nodes.length - 1;
  }

  /** Whether an intercepted boss transmission exists after `nodeIdx` (0-based). */
  hasIntercept(nodeIdx = this.nodeIndex): boolean {
    const lines = this.contract.intercepts[nodeIdx];
    return Array.isArray(lines) && lines.length > 0;
  }

  /**
   * Create a fresh Run configured with the contract's seed, difficulty,
   * starting dice, artifacts, abilities, scrap, and node 0 enemy override.
   */
  createRun(): Run {
    const c = this.contract;
    const run = new Run({
      seed: c.seed,
      difficulty: c.difficulty,
      dice: [...c.startingDice],
      artifacts: [...c.startingArtifacts],
      abilities: [...c.startingAbilities],
      scrap: c.startingScrap,
    });
    this.nodeIndex = 0;
    this.completed = false;
    this.playedIntercepts.clear();
    this.applyNode(run);
    return run;
  }

  /**
   * Override the run's current node with the contract's scripted enemy name,
   * max/current firewall HP, boss protocol, corporation server index, and
   * clean ability charges. Call right after `createRun()` and `run.leaveShop()`.
   */
  applyNode(run: Run): ContractNodeSpec {
    const s = run.state;
    const spec = this.currentNode;
    // Clear any notices produced by Run.beginNode()'s default random boss roll.
    run.takeNotices();
    // Contracts address corps by catalog position, so a story run keeps the catalog order.
    s.corps = [...CANONICAL_CORPS];
    s.server = corpServerIndex(this.contract.corpId);
    s.node = this.nodeIndex + 1;
    const max = contractNodeHP(this.contract, this.nodeIndex, s.artifacts.includes('stickynote'));
    s.enemy.name = spec.name;
    s.enemy.max = max;
    s.enemy.hp = max;
    s.enemy.boss = spec.boss ?? null;
    s.enemy.restored = false;
    // Ensure charges reflect the scripted boss (not a random sandbox rolled by beginNode).
    s.charges = Object.fromEntries(s.abilities.map(id => [id, ABILITIES[id]?.charges ?? 1]));
    if (s.enemy.boss === 'sandbox') onNodeStart(s);
    return spec;
  }

  /** Queue GHOST's contract briefing into the terminal with voice / blip playback. */
  playBriefing(dialogue: StoryDialogue): boolean {
    const lines = this.contract.briefing;
    if (!lines.length) return false;
    dialogue.terminal.note(
      `[sec-chan] CONTRACT ${this.contract.codename} - ${this.contract.title}`,
      mix(TERM_COLORS.ghost, PAL.gun4, 0.3),
    );
    this.sayGhostLines(dialogue, lines);
    return true;
  }

  /**
   * Queue an intercepted boss taunt for a 0-based node index before the boss.
   * Returns true if lines were queued, false if no intercept exists for `nodeIdx`.
   */
  playIntercept(nodeIdx: number, dialogue: StoryDialogue): boolean {
    const lines = this.contract.intercepts[nodeIdx];
    if (!lines?.length) return false;
    const boss = BOSS_VOICES[this.contract.bossId];
    if (!boss) return false;
    const accent = faceAccent(boss.id);
    dialogue.terminal.note(
      `[INTERCEPT] ${boss.channel.handle} - SIGNAL LEAK`,
      accent,
    );
    const onBlip = makeBlipHandler(boss.voice);
    for (const text of lines) {
      let clip = false;
      dialogue.terminal.say(
        boss.channel.prefix,
        accent,
        text,
        mix(accent, PAL.bone, 0.6),
        {
          hold: 0.55,
          onStart: () => {
            const d = voiceOrNull(boss.id, text);
            clip = d !== null;
            dialogue.face?.show('smug', (d ?? text.length / 38) + 1.2);
            return d;
          },
          onChar: ch => { if (!clip) onBlip(ch); },
        },
      );
    }
    this.playedIntercepts.add(nodeIdx);
    return true;
  }

  /** Queue GHOST's post-contract debrief into the terminal with voice / blip playback. */
  playDebrief(dialogue: StoryDialogue): boolean {
    const lines = this.contract.debrief;
    if (!lines.length) return false;
    dialogue.terminal.note(
      `[sec-chan] CONTRACT COMPLETE - ${this.contract.rewardLabel}`,
      PAL.lime,
    );
    this.sayGhostLines(dialogue, lines);
    return true;
  }

  private sayGhostLines(dialogue: StoryDialogue, lines: readonly string[]): void {
    const onBlip = makeBlipHandler(GHOST.voice);
    for (const text of lines) {
      let clip = false;
      dialogue.terminal.say(
        GHOST.channel.prefix,
        TERM_COLORS.ghost,
        text,
        mix(TERM_COLORS.ghost, PAL.bone, 0.55),
        {
          hold: 0.45,
          onStart: () => {
            const d = voiceOrNull('ghost', text);
            clip = d !== null;
            return d;
          },
          onChar: ch => { if (!clip) onBlip(ch); },
        },
      );
    }
  }

  /**
   * Advance to the next scripted node. Returns true if moved to a subsequent
   * node, or false if already on the final node. If `run` is provided and in
   * `ready` phase after advancing, applies the new node immediately.
   */
  advanceNode(run?: Run): boolean {
    if (this.isFinalNode()) {
      if (run) this.checkCompletion(run);
      return false;
    }
    this.nodeIndex++;
    if (run && run.state.phase === 'ready') this.applyNode(run);
    return true;
  }

  /** True when the player is on the final boss node and its firewall is down. */
  isBreachedFinalBoss(run: Run): boolean {
    return this.isFinalNode() && (run.state.phase === 'breached' || run.state.enemy.hp <= 0);
  }

  /**
   * Detect contract completion on final boss breach and persist completion in
   * `localStorage` (`htd.v2.story`). Safe to call repeatedly.
   */
  checkCompletion(run: Run): boolean {
    if (!this.isBreachedFinalBoss(run)) return false;
    return this.complete();
  }

  /** Mark this contract complete and persist progress. */
  complete(): boolean {
    this.completed = true;
    markContractDone(this.contract.id);
    return true;
  }

  /**
   * Convenience breach handler for `game.ts`:
   * - On final node breach: records completion and plays GHOST's debrief.
   * - On earlier node breach: plays any boss intercept configured for that node.
   */
  handleBreach(run: Run, dialogue?: StoryDialogue): BreachOutcome {
    if (this.checkCompletion(run)) {
      if (dialogue) this.playDebrief(dialogue);
      return { completed: true, intercepted: false };
    }
    const intercepted = dialogue ? this.playIntercept(this.nodeIndex, dialogue) : false;
    return { completed: false, intercepted };
  }
}
