import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ABILITIES } from '../src/engine/abilities';
import { ARTIFACTS } from '../src/engine/artifacts';
import { BOSSES } from '../src/engine/bosses';
import { DICE } from '../src/engine/dice';
import { DIFFICULTIES, difficultyOf } from '../src/engine/difficulty';
import { MAX_ABILITIES, MAX_DICE, MIN_DICE } from '../src/engine/rules';
import { CORPS } from '../src/engine/world';
import { BOSS_VOICES, clipKey } from '../src/content/boss-voices';
import { CONTRACTS, CONTRACT_BY_ID, STORY_VOICES, contractById } from '../src/content/contracts';
import { GHOST } from '../src/content/ghost';
import {
  STORY_STORAGE_KEY,
  StoryRunner,
  clearStoryProgress,
  completedContracts,
  contractNodeHP,
  corpServerIndex,
  isContractDone,
  isContractUnlocked,
  markContractDone,
  setStoryUnlockAll,
  type StoryDialogue,
} from '../src/app/story';
import {
  StoryView,
  contractStatus,
  summarizeCatalog,
  summarizeDice,
} from '../src/ui/story-view';

/** Minimal in-memory Storage implementation for Node test runs. */
function makeMockStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() { return map.size; },
    clear() { map.clear(); },
    getItem(key: string) { return map.has(key) ? map.get(key)! : null; },
    key(index: number) { return [...map.keys()][index] ?? null; },
    removeItem(key: string) { map.delete(key); },
    setItem(key: string, value: string) { map.set(key, String(value)); },
  };
}

/** Captures notes and spoken lines passed from StoryRunner into a Dialogue. */
function makeMockDialogue() {
  const notes: { text: string; color?: string }[] = [];
  const spoken: { tag: string; text: string }[] = [];
  const faces: string[] = [];
  const dialogue: StoryDialogue = {
    terminal: {
      note(text: string, color?: string) {
        notes.push({ text, color });
      },
      say(tag: string, _tagColor: string, text: string, _color: string, hooks) {
        spoken.push({ tag, text });
        hooks?.onStart?.();
        hooks?.onDone?.();
      },
    },
    face: {
      show(expr) {
        faces.push(expr);
      },
    },
  };
  return { dialogue, notes, spoken, faces };
}

/** Characters supported cleanly by both pixel-font.ts and term-font.ts (no unicode arrows). */
const PIXEL_FONT_SAFE = /^[A-Za-z0-9 .,:;!?'"\-+=/%#()[\]<>_*&]+$/;

const originalStorage = globalThis.localStorage;

beforeEach(() => {
  Object.defineProperty(globalThis, 'localStorage', {
    value: makeMockStorage(),
    configurable: true,
    writable: true,
  });
  clearStoryProgress();
});

afterEach(() => {
  clearStoryProgress();
  Object.defineProperty(globalThis, 'localStorage', {
    value: originalStorage,
    configurable: true,
    writable: true,
  });
});

describe('Story Mode Contracts catalog', () => {
  it('defines 6 distinct contracts covering all 6 corporations and signature bosses', () => {
    expect(CONTRACTS).toHaveLength(6);
    expect(new Set(CONTRACTS.map(c => c.id)).size).toBe(6);

    const corpIds = CORPS.map(c => c.id);
    expect(CONTRACTS.map(c => c.corpId)).toEqual(corpIds);

    expect(CONTRACTS.map(c => [c.id, c.bossId, c.nodes.length])).toEqual([
      ['omnidyne-audit', 'antivirus', 3],
      ['kairos-biometric', 'watchdog', 3],
      ['helix-vault', 'ransomware', 4],
      ['zentra-perimeter', 'encryption', 4],
      ['nullsec-relay', 'wraith', 4],
      ['archon-singularity', 'revenant', 5],
    ]);

    for (const c of CONTRACTS) {
      expect(contractById(c.id)).toBe(c);
      expect(CONTRACT_BY_ID[c.id]).toBe(c);
    }
  });

  it('validates every contract ID against DICE, ARTIFACTS, ABILITIES, BOSSES, CORPS, and DIFFICULTIES', () => {
    const validCorpIds = new Set(CORPS.map(c => c.id));

    for (const c of CONTRACTS) {
      expect(validCorpIds.has(c.corpId), `invalid corpId ${c.corpId}`).toBe(true);
      expect(c.bossId in BOSSES, `invalid bossId ${c.bossId}`).toBe(true);
      expect(c.bossId in BOSS_VOICES, `missing boss voice for ${c.bossId}`).toBe(true);
      expect(c.difficulty in DIFFICULTIES, `invalid difficulty ${c.difficulty}`).toBe(true);
      expect(c.seed.length).toBeGreaterThan(0);

      // Starting dice
      expect(c.startingDice.length).toBeGreaterThanOrEqual(MIN_DICE);
      expect(c.startingDice.length).toBeLessThanOrEqual(MAX_DICE);
      for (const dieId of c.startingDice) {
        expect(dieId in DICE, `invalid die ${dieId} in ${c.id}`).toBe(true);
      }

      // Starting artifacts
      const slots = difficultyOf(c.difficulty).artifactSlots;
      expect(c.startingArtifacts.length).toBeLessThanOrEqual(slots);
      for (const artId of c.startingArtifacts) {
        expect(artId in ARTIFACTS, `invalid artifact ${artId} in ${c.id}`).toBe(true);
      }

      // Starting abilities
      expect(c.startingAbilities.length).toBeLessThanOrEqual(MAX_ABILITIES);
      for (const abilId of c.startingAbilities) {
        expect(abilId in ABILITIES, `invalid ability ${abilId} in ${c.id}`).toBe(true);
      }

      expect(c.startingScrap).toBeGreaterThanOrEqual(0);

      // Scripted nodes: non-boss nodes before final node, signature boss on final node
      expect(c.nodes.length).toBeGreaterThanOrEqual(3);
      c.nodes.forEach((node, idx) => {
        expect(node.name.trim().length).toBeGreaterThan(0);
        expect(node.hpScale).toBeGreaterThan(0);
        if (node.boss !== undefined) {
          expect(node.boss in BOSSES, `invalid node boss ${node.boss} in ${c.id}`).toBe(true);
        }
        if (idx === c.nodes.length - 1) {
          expect(node.boss).toBe(c.bossId);
        } else {
          expect(node.boss).toBeUndefined();
        }
      });

      // Intercepts target valid non-boss node indices
      const interceptKeys = Object.keys(c.intercepts).map(Number);
      expect(interceptKeys.length).toBeGreaterThan(0);
      for (const idx of interceptKeys) {
        expect(Number.isInteger(idx)).toBe(true);
        expect(idx).toBeGreaterThanOrEqual(0);
        expect(idx).toBeLessThan(c.nodes.length - 1);
        expect(c.intercepts[idx].length).toBeGreaterThan(0);
      }

      expect(c.briefing.length).toBeGreaterThan(0);
      expect(c.debrief.length).toBeGreaterThan(0);
      expect(c.rewardLabel.trim().length).toBeGreaterThan(0);
    }
  });

  it('matches each contract signature loadout theme', () => {
    expect(contractById('omnidyne-audit')!.startingArtifacts).toContain('overclock');
    expect(contractById('kairos-biometric')!.startingDice).toEqual(expect.arrayContaining(['virus', 'd8']));
    expect(contractById('helix-vault')!.startingArtifacts).toContain('miner');
    expect(contractById('helix-vault')!.startingScrap).toBeGreaterThanOrEqual(15);
    expect(contractById('zentra-perimeter')!.startingArtifacts).toContain('hash');
    expect(contractById('nullsec-relay')!.startingDice).toEqual(expect.arrayContaining(['d12', 'chrono']));
    const archon = contractById('archon-singularity')!;
    expect(archon.difficulty).toBe('black-hat');
    expect(archon.startingArtifacts).toEqual(expect.arrayContaining(['quantum', 'recursive']));
  });

  it('uses only pixel-font-safe ASCII glyphs and no template placeholders across all contract text', () => {
    for (const c of CONTRACTS) {
      const texts = [
        c.title,
        c.codename,
        c.rewardLabel,
        ...c.nodes.map(n => n.name),
        ...c.briefing,
        ...c.debrief,
        ...Object.values(c.intercepts).flat(),
      ];
      for (const t of texts) {
        expect(t).not.toMatch(/[{}]/);
        expect(t, `unsafe glyph in "${t}"`).toMatch(PIXEL_FONT_SAFE);
      }
    }
  });
});

describe('STORY_VOICES voice banks', () => {
  it('exposes non-empty { id, lines } banks for ghost and all 6 contract bosses matching every contract line', () => {
    const expectedSpeakers = ['ghost', 'antivirus', 'watchdog', 'ransomware', 'encryption', 'wraith', 'revenant'];
    expect(Object.keys(STORY_VOICES).sort()).toEqual([...expectedSpeakers].sort());

    for (const id of expectedSpeakers) {
      const bank = STORY_VOICES[id];
      expect(bank.id).toBe(id);
      const entries = Object.values(bank.lines);
      expect(entries.length).toBeGreaterThan(0);
      for (const lines of entries) {
        expect(lines.length).toBeGreaterThan(0);
        for (const line of lines) {
          expect(line.trim().length).toBeGreaterThan(0);
          expect(clipKey(id, line)).toHaveLength(7);
        }
      }
    }

    // Verify exact line coverage for every contract's briefing, debrief, and intercepts
    for (const c of CONTRACTS) {
      expect(STORY_VOICES.ghost.lines[`${c.id}.briefing`]).toEqual(c.briefing);
      expect(STORY_VOICES.ghost.lines[`${c.id}.debrief`]).toEqual(c.debrief);
      for (const [nodeIdx, lines] of Object.entries(c.intercepts)) {
        expect(STORY_VOICES[c.bossId].lines[`${c.id}.intercept.${nodeIdx}`]).toEqual(lines);
      }
    }
  });
});

describe('Story persistence and sequential unlocks', () => {
  it('unlocks contract 1 by default and unlocks subsequent contracts sequentially in localStorage', () => {
    expect(completedContracts()).toEqual([]);
    expect(isContractUnlocked('omnidyne-audit')).toBe(true);
    expect(isContractUnlocked('kairos-biometric')).toBe(false);
    expect(isContractUnlocked('archon-singularity')).toBe(false);
    expect(isContractUnlocked('nonexistent-contract')).toBe(false);

    // Complete contract 1 -> unlocks contract 2, persists under htd.v2.story
    markContractDone('omnidyne-audit');
    expect(isContractDone('omnidyne-audit')).toBe(true);
    expect(completedContracts()).toEqual(['omnidyne-audit']);
    expect(JSON.parse(localStorage.getItem(STORY_STORAGE_KEY)!)).toEqual(['omnidyne-audit']);
    expect(isContractUnlocked('kairos-biometric')).toBe(true);
    expect(isContractUnlocked('helix-vault')).toBe(false);

    // Deduplicates and ignores unknown ids
    markContractDone('omnidyne-audit');
    markContractDone('made-up-id');
    expect(completedContracts()).toEqual(['omnidyne-audit']);

    // Dev unlockAll option (per-call and global toggle)
    expect(isContractUnlocked('archon-singularity', true)).toBe(true);
    expect(isContractUnlocked('archon-singularity', { unlockAll: true })).toBe(true);
    expect(isContractUnlocked('unknown', true)).toBe(false);
    setStoryUnlockAll(true);
    expect(isContractUnlocked('archon-singularity')).toBe(true);

    // Clearing progress resets storage and unlockAll
    clearStoryProgress();
    expect(localStorage.getItem(STORY_STORAGE_KEY)).toBeNull();
    expect(completedContracts()).toEqual([]);
    expect(isContractUnlocked('kairos-biometric')).toBe(false);
    expect(isContractUnlocked('omnidyne-audit')).toBe(true);
  });

  it('handles malformed localStorage data gracefully', () => {
    localStorage.setItem(STORY_STORAGE_KEY, '{not valid json');
    expect(completedContracts()).toEqual([]);
    localStorage.setItem(STORY_STORAGE_KEY, JSON.stringify({ completed: ['omnidyne-audit', 'bogus'] }));
    expect(completedContracts()).toEqual(['omnidyne-audit']);
  });
});

describe('StoryRunner', () => {
  it('creates a configured Run, applies custom enemy overrides across all nodes, plays dialogue, and records completion', () => {
    const contract = contractById('omnidyne-audit')!;
    const runner = new StoryRunner(contract);
    const run = runner.createRun();
    const mock = makeMockDialogue();

    // Starting loadout and corp alignment
    expect(run.state.seed).toBe(contract.seed);
    expect(run.state.difficulty).toBe(contract.difficulty);
    expect(run.state.dice.map(d => d.type)).toEqual(contract.startingDice);
    expect(run.state.artifacts).toEqual(contract.startingArtifacts);
    expect(run.state.abilities).toEqual(contract.startingAbilities);
    expect(run.state.scrap).toBe(contract.startingScrap);
    expect(run.corp.id).toBe('omnidyne');
    expect(run.state.server).toBe(corpServerIndex('omnidyne'));

    // Node 0 override
    expect(runner.nodeIndex).toBe(0);
    expect(runner.isFinalNode()).toBe(false);
    expect(run.state.enemy.name).toBe('BADGE GATEWAY');
    expect(run.state.enemy.boss).toBeNull();
    expect(run.state.enemy.max).toBe(contractNodeHP(contract, 0));
    expect(run.state.enemy.hp).toBe(run.state.enemy.max);

    // Briefing plays GHOST lines
    expect(runner.playBriefing(mock.dialogue)).toBe(true);
    expect(mock.spoken.filter(s => s.tag === GHOST.channel.prefix).map(s => s.text)).toEqual(contract.briefing);

    // Breach node 0 -> intercept 0 plays, not completed yet
    run.state.enemy.hp = 0;
    run.state.phase = 'breached';
    const b0 = runner.handleBreach(run, mock.dialogue);
    expect(b0).toEqual({ completed: false, intercepted: true });
    expect(runner.completed).toBe(false);
    expect(isContractDone(contract.id)).toBe(false);
    expect(mock.spoken.filter(s => s.tag === BOSS_VOICES.antivirus.channel.prefix).map(s => s.text)).toEqual(
      contract.intercepts[0],
    );

    // Move through shop -> node 1
    run.advance();
    expect(run.leaveShop()).toBe(true);
    expect(runner.advanceNode(run)).toBe(true);
    expect(runner.nodeIndex).toBe(1);
    expect(runner.isFinalNode()).toBe(false);
    expect(run.state.enemy.name).toBe('COMPLIANCE MESH');
    expect(run.state.enemy.boss).toBeNull();
    expect(run.state.enemy.max).toBe(contractNodeHP(contract, 1));

    // Breach node 1 -> intercept 1 plays
    run.state.enemy.hp = 0;
    run.state.phase = 'breached';
    const b1 = runner.handleBreach(run, mock.dialogue);
    expect(b1).toEqual({ completed: false, intercepted: true });

    // Move through shop -> final boss node (node 2)
    run.advance();
    expect(run.leaveShop()).toBe(true);
    expect(runner.advanceNode(run)).toBe(true);
    expect(runner.nodeIndex).toBe(2);
    expect(runner.isFinalNode()).toBe(true);
    expect(run.state.enemy.name).toBe('ANTIVIRUS CORE');
    expect(run.state.enemy.boss).toBe('antivirus');
    expect(run.state.enemy.max).toBe(contractNodeHP(contract, 2));
    expect(run.state.enemy.hp).toBe(run.state.enemy.max);

    // Before breaching the boss, completion check is false
    expect(runner.checkCompletion(run)).toBe(false);
    expect(runner.completed).toBe(false);

    // Breach final boss -> contract completes, debrief plays, progress persisted & next unlocked
    run.state.enemy.hp = 0;
    run.state.phase = 'breached';
    const b2 = runner.handleBreach(run, mock.dialogue);
    expect(b2).toEqual({ completed: true, intercepted: false });
    expect(runner.completed).toBe(true);
    expect(runner.advanceNode(run)).toBe(false);
    expect(isContractDone('omnidyne-audit')).toBe(true);
    expect(isContractUnlocked('kairos-biometric')).toBe(true);

    const ghostLines = mock.spoken.filter(s => s.tag === GHOST.channel.prefix).map(s => s.text);
    expect(ghostLines).toEqual([...contract.briefing, ...contract.debrief]);
  });

  it('handles ARCHON 5-node Black Hat run and does not complete early on REVENANT restore point', () => {
    const runner = new StoryRunner('archon-singularity');
    const run = runner.createRun();

    expect(run.corp.id).toBe('archon');
    expect(run.state.difficulty).toBe('black-hat');
    expect(run.state.artifacts).toEqual(['quantum', 'recursive']);
    expect(run.state.abilities).toEqual(['overdrive', 'rootkit']);

    // Step through nodes 0..3 to reach node 4 (LAZARUS.EXE / revenant)
    for (let i = 0; i < 4; i++) {
      expect(runner.isFinalNode()).toBe(false);
      run.state.enemy.hp = 0;
      run.state.phase = 'breached';
      run.advance();
      run.leaveShop();
      expect(runner.advanceNode(run)).toBe(true);
    }

    expect(runner.nodeIndex).toBe(4);
    expect(runner.isFinalNode()).toBe(true);
    expect(run.state.enemy.boss).toBe('revenant');
    expect(run.state.enemy.name).toBe('TAPE LIBRARY ZERO');
    // Ability charges must be intact even if Run.beginNode randomly rolled sandbox on node 5
    expect(run.state.charges.overdrive).toBe(ABILITIES.overdrive.charges);
    expect(run.state.charges.rootkit).toBe(ABILITIES.rootkit.charges);

    // First killing blow triggers REVENANT restore point (comes back at 40%)
    run.state.enemy.hp = 1;
    run.scriptRolls([6, 8, 12, 6, 6]);
    run.roll();
    const firstHit = run.execute(run.state.dice.map(d => d.id));
    expect(firstHit?.restoredTo).toBeGreaterThan(0);
    expect(run.state.enemy.hp).toBeGreaterThan(0);
    expect(run.state.phase).not.toBe('breached');
    expect(runner.checkCompletion(run)).toBe(false);
    expect(isContractDone('archon-singularity')).toBe(false);

    // Second killing blow genuinely breaches LAZARUS.EXE -> contract completes
    run.state.enemy.hp = 1;
    run.scriptRolls([6, 8, 12, 6, 6]);
    run.roll();
    const secondHit = run.execute(run.state.dice.map(d => d.id));
    expect(secondHit?.outcome).toBe('breached');
    expect(runner.checkCompletion(run)).toBe(true);
    expect(runner.completed).toBe(true);
    expect(isContractDone('archon-singularity')).toBe(true);
  });

  it('returns false for playIntercept on nodes without configured intercepts', () => {
    const runner = new StoryRunner('helix-vault');
    const mock = makeMockDialogue();
    expect(runner.hasIntercept(1)).toBe(false);
    expect(runner.playIntercept(1, mock.dialogue)).toBe(false);
    expect(mock.spoken).toHaveLength(0);
    expect(runner.hasIntercept(2)).toBe(true);
    expect(runner.playIntercept(2, mock.dialogue)).toBe(true);
    expect(mock.spoken.length).toBeGreaterThan(0);
  });

  it('throws on unknown contract id', () => {
    expect(() => new StoryRunner('unknown-id')).toThrow();
  });
});

describe('StoryView contract board logic', () => {
  it('navigates dossiers with keyboard, blocks locked contracts, and accepts unlocked ones', () => {
    const accepted: string[] = [];
    const backs = vi.fn();
    const events: string[] = [];
    const view = new StoryView(c => accepted.push(c.id), backs, k => events.push(k));

    view.open();
    expect(view.index).toBe(0);
    expect(view.selected.id).toBe('omnidyne-audit');
    expect(contractStatus(view.selected)).toBe('available');

    // Navigate down to locked contract 2 -> Enter should be denied
    expect(view.key('ArrowDown')).toBe(true);
    expect(view.index).toBe(1);
    expect(contractStatus(view.selected)).toBe('locked');
    expect(view.key('Enter')).toBe(true);
    expect(accepted).toEqual([]);
    expect(events[events.length - 1]).toBe('deny');

    // Navigate back up to unlocked contract 1 -> Enter accepts
    expect(view.key('ArrowUp')).toBe(true);
    expect(view.index).toBe(0);
    expect(view.key('Enter')).toBe(true);
    expect(accepted).toEqual(['omnidyne-audit']);

    // Completing contract 1 auto-focuses contract 2 on next open()
    markContractDone('omnidyne-audit');
    view.open();
    expect(view.index).toBe(1);
    expect(view.selected.id).toBe('kairos-biometric');
    expect(contractStatus(CONTRACTS[0])).toBe('completed');
    expect(contractStatus(CONTRACTS[1])).toBe('available');

    // Number keys jump directly, Esc triggers onBack
    expect(view.key('6')).toBe(true);
    expect(view.index).toBe(5);
    expect(view.key('Escape')).toBe(true);
    expect(backs).toHaveBeenCalledTimes(1);
  });

  it('formats starting loadout summaries concisely in uppercase ASCII', () => {
    expect(summarizeDice(['d6', 'd6', 'd6', 'd6', 'd6'])).toBe('5X D6');
    expect(summarizeDice(['d6', 'd6', 'd6', 'd8', 'virus'])).toBe('3X D6, D8, VIRUS');
    expect(summarizeDice(['d6', 'd6', 'd8', 'd12', 'chrono'])).toBe('2X D6, D8, D12, CHRONO');
    expect(summarizeCatalog(['overclock'], ARTIFACTS)).toBe('OVERCLOCKER');
    expect(summarizeCatalog(['quantum', 'recursive'], ARTIFACTS)).toBe('QUANTUM CORE, RECURSIVE LOOP');
    expect(summarizeCatalog([], ABILITIES)).toBe('NONE');
  });
});
