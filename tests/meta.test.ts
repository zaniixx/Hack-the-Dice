import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Run } from '../src/engine/run';
import { BOSSES } from '../src/engine/bosses';
import { DICE } from '../src/engine/dice';
import { ARTIFACTS, EDITIONS } from '../src/engine/artifacts';
import { ABILITIES } from '../src/engine/abilities';
import { runScore } from '../src/engine/score';
import {
  API_BASE_OVERRIDE_KEY,
  DEFAULT_API_BASE,
  OUTBOX_KEY,
  PROFILE_STORAGE_KEY,
  apiListScores,
  apiSubmitRun,
  flushOutbox,
  playerKey,
  suggestHandle,
  normaliseHandle,
  buildRunResult,
  getApiBase,
  getProfile,
  saveProfile,
  toWireEntry,
} from '../src/meta/api';
import { BOARD_ID } from '../src/meta/board';
import {
  CODE_PREFIX,
  createTournament,
  decodeTournament,
  encodeTournament,
  forgetTournament,
  isOpCode,
  knownTournamentIds,
  newOpCode,
  rememberTournament,
} from '../src/meta/tournaments';
import {
  ARCHIVE_STORAGE_KEY,
  archiveCounts,
  clearArchive,
  getArchive,
  recordBreach,
  recordItem,
  recordNodeSeen,
  recordRunEnd,
  recordRunStart,
} from '../src/meta/archive';
import {
  ACHIEVEMENTS_STORAGE_KEY,
  ACHIEVEMENT_IDS,
  checkAchievements,
  clearAchievements,
  getUnlockedAchievements,
  isAchievementUnlocked,
  unlockedCount,
} from '../src/meta/achievements';
import { NameModal, NodeMapView, SeedModal } from '../src/ui/meta-views';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() { return store.size; },
    clear() { store.clear(); },
    getItem(key: string) { return store.has(key) ? store.get(key)! : null; },
    key(index: number) { return [...store.keys()][index] ?? null; },
    removeItem(key: string) { store.delete(key); },
    setItem(key: string, value: string) { store.set(key, String(value)); },
  };
}

beforeEach(() => {
  vi.stubGlobal('localStorage', createMemoryStorage());
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// ============================================================================
// 1. Tournament Codec (v1 HTD- base32 version 3 compatibility)
// ============================================================================

describe('tournaments codec', () => {
  it('round-trips encode/decode preserving exact HTD- prefix, metadata, seed, and all ban lists', () => {
    const t = createTournament({
      name: 'FRIDAY NIGHT OPS',
      host: 'ZERO-COOL',
      difficulty: 'black-hat',
      seed: 'RACE-2026',
      bans: {
        bosses: ['antivirus', 'ratelimiter', 'revenant'],
        dice: ['d6', 'chrono', 'fuzzy'],
        artifacts: ['overclock', 'quantum', 'floppy'],
        abilities: ['bitshift', 'sudo', 'reboot'],
      },
    });

    expect(t.code.startsWith(CODE_PREFIX)).toBe(true);
    expect(isOpCode(t.id)).toBe(true);

    const decoded = decodeTournament(t.code);
    expect(decoded).not.toBeNull();
    expect(decoded!.id).toBe(t.id);
    expect(decoded!.name).toBe('FRIDAY NIGHT OPS');
    expect(decoded!.host).toBe('ZERO-COOL');
    expect(decoded!.difficulty).toBe('black-hat');
    expect(decoded!.seed).toBe('RACE-2026');
    expect(decoded!.code).toBe(t.code);
    expect(decoded!.bans).toEqual({
      bosses: ['antivirus', 'ratelimiter', 'revenant'],
      dice: ['d6', 'chrono', 'fuzzy'],
      artifacts: ['overclock', 'quantum', 'floppy'],
      abilities: ['bitshift', 'sudo', 'reboot'],
    });
  });

  it('round-trips tournaments without a fixed seed and decodes join links', () => {
    const code = encodeTournament({
      id: 'K7P2X',
      name: 'OPEN RUN',
      host: 'GHOST',
      difficulty: 'nation-state',
      seed: '',
      bans: { bosses: [], dice: [], artifacts: [], abilities: [] },
    });

    expect(code.startsWith('HTD-')).toBe(true);

    const fromLink = decodeTournament(`https://hackthedice.dev/?join=${code.toLowerCase()}&ref=1`);
    expect(fromLink).not.toBeNull();
    expect(fromLink!.id).toBe('K7P2X');
    expect(fromLink!.name).toBe('OPEN RUN');
    expect(fromLink!.host).toBe('GHOST');
    expect(fromLink!.difficulty).toBe('nation-state');
    expect(fromLink!.seed).toBe('');
    expect(fromLink!.bans).toEqual({ bosses: [], dice: [], artifacts: [], abilities: [] });
  });

  it('maps v1 boss id "throttle" identically to v2 "ratelimiter" on bit index 3', () => {
    const base = {
      id: '9ABCD',
      name: 'PARITY CHECK',
      host: 'ANON',
      difficulty: 'pen-tester',
      seed: 'SYNC42',
    };
    const v1Code = encodeTournament({
      ...base,
      bans: { bosses: ['throttle'], dice: [], artifacts: [], abilities: [] },
    });
    const v2Code = encodeTournament({
      ...base,
      bans: { bosses: ['ratelimiter'], dice: [], artifacts: [], abilities: [] },
    });

    expect(v1Code).toBe(v2Code);
    expect(decodeTournament(v1Code)?.bans.bosses).toEqual(['ratelimiter']);
  });

  it('matches v1 golden HTD- base32 v3 bitstream bit-for-bit', () => {
    const v1Golden = 'HTD-79KV1ES3010600201G11JA40229BHMWG81A4G3064GT831TE8E7MMP8H2EJGHRWB';
    const encoded = encodeTournament({
      id: 'K7P2X',
      name: 'FRIDAY NIGHT OPS',
      host: 'ZERO-COOL',
      difficulty: 'black-hat',
      seed: 'RACE-2026',
      bans: {
        bosses: ['antivirus', 'ratelimiter', 'revenant'],
        dice: ['d6', 'chrono', 'fuzzy'],
        artifacts: ['overclock', 'quantum', 'floppy'],
        abilities: ['bitshift', 'sudo', 'reboot'],
      },
    });
    expect(encoded).toBe(v1Golden);

    const decoded = decodeTournament(v1Golden);
    expect(decoded).not.toBeNull();
    expect(decoded!.id).toBe('K7P2X');
    expect(decoded!.name).toBe('FRIDAY NIGHT OPS');
    expect(decoded!.host).toBe('ZERO-COOL');
    expect(decoded!.difficulty).toBe('black-hat');
    expect(decoded!.seed).toBe('RACE-2026');
    expect(decoded!.bans.bosses).toEqual(['antivirus', 'ratelimiter', 'revenant']);
  });

  it('rejects invalid, truncated, or wrong-version join codes', () => {
    expect(decodeTournament('')).toBeNull();
    expect(decodeTournament('HTD-')).toBeNull();
    expect(decodeTournament('HTD-INVALID!@#')).toBeNull();
    expect(decodeTournament('HTD-00000')).toBeNull();
  });

  it('generates and validates 5-char readable op codes and persists known tournaments', () => {
    for (let i = 0; i < 20; i++) {
      const id = newOpCode();
      expect(id).toHaveLength(5);
      expect(isOpCode(id)).toBe(true);
    }
    expect(isOpCode('1234')).toBe(false);
    expect(isOpCode('123456')).toBe(false);
    expect(isOpCode('ABIOU')).toBe(false); // I, O, U excluded from readable alphabet
    expect(isOpCode('k7p2x')).toBe(true);

    expect(knownTournamentIds()).toEqual([]);
    rememberTournament('k7p2x');
    rememberTournament('9abcd');
    rememberTournament('K7P2X'); // dedup
    expect(knownTournamentIds()).toEqual(['9ABCD', 'K7P2X']);
    forgetTournament('k7p2x');
    expect(knownTournamentIds()).toEqual(['9ABCD']);
  });
});

// ============================================================================
// 2. All 18 Achievements
// ============================================================================

describe('achievements (all 18 contracts)', () => {
  it('defines exactly 18 achievements matching v1', () => {
    expect(ACHIEVEMENT_IDS).toHaveLength(18);
  });

  it('triggers all 18 achievements on their exact conditions and persists under htd.v2.achievements', () => {
    const earnedIds = new Set<string>();
    const collect = (defs: { id: string }[]) => {
      for (const d of defs) earnedIds.add(d.id);
    };

    // 1. firstblood + 7. nonotes (breach normal node with full rerolls)
    const r1 = new Run({ seed: 'ACH01', difficulty: 'pen-tester' });
    r1.roll();
    collect(checkAchievements('breach', { run: r1.state, wasBoss: false }));
    expect(earnedIds.has('firstblood')).toBe(true);
    expect(earnedIds.has('nonotes')).toBe(true);

    // 2. protocol + 8. lastgasp (breach boss on final execute)
    const r2 = new Run({ seed: 'ACH02', difficulty: 'pen-tester' });
    r2.state.node = 5;
    r2.beginNode();
    r2.state.executes = 0;
    r2.state.rerolls = 0;
    collect(checkAchievements('breach', { run: r2.state, wasBoss: true }));
    expect(earnedIds.has('protocol')).toBe(true);
    expect(earnedIds.has('lastgasp')).toBe(true);

    // 3. seven + 4. ten + 5. overkill + 6. oneshot (execute triggers)
    const r3 = new Run({ seed: 'ACH03', difficulty: 'pen-tester' });
    r3.state.node = 5;
    r3.beginNode();
    r3.state.enemy.max = 1000;
    collect(checkAchievements('execute', {
      run: r3.state,
      total: 1_500_000_000,
      killed: true,
      firstExecute: true,
    }));
    expect(earnedIds.has('seven')).toBe(true);
    expect(earnedIds.has('ten')).toBe(true);
    expect(earnedIds.has('overkill')).toBe(true);
    expect(earnedIds.has('oneshot')).toBe(true);

    // 9. baremetal + 10. threedice + 16. nomargin + 17. deeprun + 18. fullsweep (server triggers)
    const r4 = new Run({ seed: 'ACH04', difficulty: 'nation-state', dice: ['d6', 'd6', 'd6'], artifacts: [] });
    r4.state.server = 10;
    collect(checkAchievements('server', { run: r4.state }));
    expect(earnedIds.has('baremetal')).toBe(true);
    expect(earnedIds.has('threedice')).toBe(true);
    expect(earnedIds.has('nomargin')).toBe(true);
    expect(earnedIds.has('deeprun')).toBe(true);
    expect(earnedIds.has('fullsweep')).toBe(true);

    // 11. fullrig + 12. fullset + 13. bigpool + 14. liquidity (collecting triggers at breach)
    const r5 = new Run({
      seed: 'ACH05',
      difficulty: 'nation-state', // 4 base slots + 1 NEGATIVE = 5 slots
      dice: ['d6', 'd6', 'd6', 'd6', 'd6', 'd6', 'd6', 'd6'],
      artifacts: ['overclock', 'sniffer', 'parity', 'brute', 'trojan'],
      scrap: 1000,
    });
    r5.state.editions = {
      overclock: 'encrypted',
      sniffer: 'overclocked',
      parity: 'prismatic',
      brute: 'negative',
    };
    collect(checkAchievements('breach', { run: r5.state }));
    expect(earnedIds.has('fullrig')).toBe(true);
    expect(earnedIds.has('fullset')).toBe(true);
    expect(earnedIds.has('bigpool')).toBe(true);
    expect(earnedIds.has('liquidity')).toBe(true);

    // 15. cashedout (abandoned with >= 10 nodes; must NOT fire when traced)
    const r6 = new Run({ seed: 'ACH06' });
    r6.state.stats.nodes = 10;
    expect(checkAchievements('run', { run: r6.state, reason: 'traced' })).toEqual([]);
    expect(isAchievementUnlocked('cashedout')).toBe(false);
    collect(checkAchievements('run', { run: r6.state, reason: 'abandoned' }));
    expect(earnedIds.has('cashedout')).toBe(true);

    // All 18 unlocked and persisted
    expect(earnedIds.size).toBe(18);
    expect(unlockedCount()).toBe(18);
    const stored = JSON.parse(localStorage.getItem(ACHIEVEMENTS_STORAGE_KEY) ?? '{}');
    expect(Object.keys(stored)).toHaveLength(18);

    // Re-checking never double-awards
    expect(checkAchievements('breach', { run: r1.state })).toEqual([]);
  });

  it('never awards achievements during sandboxed or dev-cheated runs', () => {
    clearAchievements();
    const run = new Run({ seed: 'SANDBOX' });
    expect(checkAchievements('breach', { run: run.state, sandboxed: true })).toEqual([]);
    expect(checkAchievements('breach', { run: run.state, cheated: true })).toEqual([]);
    expect(getUnlockedAchievements()).toEqual({});
  });
});

// ============================================================================
// 3. Archive Persistence & Discovery Counts
// ============================================================================

describe('archive', () => {
  it('persists discoveries, bosses, and career highs under htd.v2.archive', () => {
    expect(getArchive().totalRuns).toBe(0);

    const run = new Run({
      seed: 'ARCH01',
      difficulty: 'black-hat',
      dice: ['d6', 'virus', 'amp'],
      artifacts: ['overclock'],
      abilities: ['bitshift'],
    });
    run.state.editions.overclock = 'prismatic';

    recordRunStart(run);
    expect(getArchive().totalRuns).toBe(1);
    expect(getArchive().dice).toEqual(['d6', 'virus', 'amp']);
    expect(getArchive().artifacts).toEqual(['overclock']);
    expect(getArchive().abilities).toEqual(['bitshift']);
    expect(getArchive().editions).toEqual(['prismatic']);

    // Encounter boss on server 2 node 5
    run.state.server = 2;
    run.state.node = 5;
    run.beginNode();
    const bossId = run.state.enemy.boss!;
    recordNodeSeen(run);
    expect(getArchive().bossesMet).toContain(bossId);
    expect(getArchive().bossesBeaten).not.toContain(bossId);
    expect(getArchive().highestServer).toBe(2);

    // Breach boss with big hit
    run.state.stats.biggest = 42000;
    run.state.stats.nodes = 5;
    run.state.stats.scrap = 80;
    recordBreach(run);
    expect(getArchive().totalBreaches).toBe(1);
    expect(getArchive().bossesBeaten).toContain(bossId);
    expect(getArchive().biggestHit).toBe(42000);

    // End run and verify bestScore
    const expectedScore = runScore(run.state);
    recordRunEnd(run);
    expect(getArchive().bestScore).toBe(expectedScore);

    // Direct item discovery & deduplication / invalid guard
    expect(recordItem('die', 'd20')).toBe(true);
    expect(recordItem('die', 'd20')).toBe(false);
    expect(recordItem('die', 'not-a-real-die')).toBe(false);
    expect(recordItem('edition', null)).toBe(false);

    // Verify counts match catalogs
    const counts = archiveCounts();
    expect(counts.dice).toEqual({ seen: 4, total: Object.keys(DICE).length });
    expect(counts.artifacts).toEqual({ seen: 1, total: Object.keys(ARTIFACTS).length });
    expect(counts.abilities).toEqual({ seen: 1, total: Object.keys(ABILITIES).length });
    expect(counts.editions).toEqual({ seen: 1, total: Object.keys(EDITIONS).length });
    expect(counts.bosses).toEqual({ met: 1, beaten: 1, total: Object.keys(BOSSES).length });

    // Stored under exact key
    expect(localStorage.getItem(ARCHIVE_STORAGE_KEY)).toBeTruthy();

    clearArchive();
    expect(getArchive().totalRuns).toBe(0);
    expect(getArchive().dice).toEqual([]);
  });
});

// ============================================================================
// 4. API Client, Profile & buildRunResult
// ============================================================================

describe('api & buildRunResult', () => {
  it('manages local profile under htd.v2.profile and runtime API base override', () => {
    expect(getProfile()).toEqual({ handle: '' });
    expect(saveProfile({ handle: '  neo_99!!  ' })).toEqual({ handle: 'NEO_99' });
    expect(getProfile()).toEqual({ handle: 'NEO_99' });
    expect(JSON.parse(localStorage.getItem(PROFILE_STORAGE_KEY) ?? '{}')).toEqual({ handle: 'NEO_99' });

    expect(getApiBase()).toBe(DEFAULT_API_BASE);
    localStorage.setItem(API_BASE_OVERRIDE_KEY, 'http://localhost:8787/');
    expect(getApiBase()).toBe('http://localhost:8787');
  });

  it('builds a run result and marks sandboxed runs', () => {
    const run = new Run({ seed: 'RES01', difficulty: 'black-hat' });
    run.state.server = 3;
    run.state.node = 4;
    run.state.stats = { nodes: 13, biggest: 98765, damage: 250000, scrap: 120 };

    const result = buildRunResult(run, {
      reason: 'traced',
      handle: 'cipher',
      tournament: 'K7P2X',
      sandboxed: false,
    });

    expect(result.handle).toBe('CIPHER');
    expect(result.score).toBe(runScore(run.state));
    expect(result.difficulty).toBe('black-hat');
    expect(result.server).toBe(3);
    expect(result.node).toBe(4);
    expect(result.nodes).toBe(13);
    expect(result.biggest).toBe(98765);
    expect(result.damage).toBe(250000);
    expect(result.scrap).toBe(120);
    expect(result.tournament).toBe('K7P2X');
    expect(result.reason).toBe('traced');
    expect(typeof result.id).toBe('string');
    expect(typeof result.at).toBe('number');
    expect(result.sandboxed).toBe(false);

    // What is sent has exactly the board's fields (no sandboxed leak)
    const wire = toWireEntry(result);
    expect(Object.keys(wire).sort()).toEqual([
      'at', 'biggest', 'damage', 'difficulty', 'handle', 'id',
      'node', 'nodes', 'reason', 'score', 'scrap', 'server', 'tournament',
    ]);

    const cheated = buildRunResult(run.state, { reason: 'abandoned', cheated: true });
    expect(cheated.sandboxed).toBe(true);
    expect(cheated.reason).toBe('abandoned');
  });

  it('never sends sandboxed runs, and keeps a run it could not post until the board is back', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const answer = (status: number, body: unknown) => async () => new Response(JSON.stringify(body), { status });
    const run = new Run({ seed: 'NET01' });

    expect(await apiSubmitRun(buildRunResult(run, { reason: 'traced', handle: 'DEV', sandboxed: true }))).toBe('refused');
    expect(fetchMock).not.toHaveBeenCalled();

    // Down, then the wrong thing answering (a static host's 404 page): both wait.
    saveProfile({ handle: 'ACE' });
    const first = buildRunResult(run, { reason: 'traced' });
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    expect(await apiSubmitRun(first)).toBe('later');
    const second = buildRunResult(run, { reason: 'traced', tournament: 'K7P2X' });
    fetchMock.mockResolvedValueOnce(new Response('<html>', { status: 404 }));
    expect(await apiSubmitRun(second)).toBe('later');
    fetchMock.mockResolvedValueOnce(new Response('<html>', { status: 200 }));
    expect(await flushOutbox()).toBe(0);

    // Back: both go, under the name in use now, to the right standings, for this version's board.
    fetchMock.mockClear();
    saveProfile({ handle: 'ACE TWO' });
    fetchMock.mockImplementation(answer(200, { rank: 1, best: 0, banked: true }));
    expect(await flushOutbox()).toBe(2);
    const calls = fetchMock.mock.calls as unknown as [string, RequestInit][];
    expect(calls.map(([url]) => url)).toEqual([`${DEFAULT_API_BASE}/api/scores`, `${DEFAULT_API_BASE}/api/tournaments/K7P2X/scores`]);
    const [, init] = calls[0];
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>)['X-Player']).toBe(playerKey());
    expect(JSON.parse(String(init.body))).toMatchObject({ id: first.id, handle: 'ACE TWO', board: BOARD_ID });
    expect(String(init.body)).not.toContain(playerKey());
    fetchMock.mockClear();
    expect(await flushOutbox()).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();

    // A run the board will never take is not sent again and again.
    fetchMock.mockImplementation(answer(400, { error: 'no' }));
    expect(await apiSubmitRun(first)).toBe('refused');
    expect(localStorage.getItem(OUTBOX_KEY)).toBeNull();

    fetchMock.mockRejectedValueOnce(new Error('offline'));
    expect(await apiListScores({ difficulty: 'black-hat' })).toBeNull();
  });
});

// ============================================================================
// 5. Meta UI Views interactive logic
// ============================================================================

describe('meta UI views', () => {
  it('SeedModal normalises typed/pasted seed up to 16 chars and starts on Enter', () => {
    const started: string[] = [];
    let cancelled = false;
    const modal = new SeedModal({
      onStart: seed => started.push(seed),
      onCancel: () => { cancelled = true; },
    });

    modal.open();
    modal.paste('ab cd-123456789012345');
    modal.key('Enter');
    expect(started).toEqual(['AB-CD-1234567890']); // 16 chars max, space -> dash

    modal.open('TEST');
    modal.key('Escape');
    expect(cancelled).toBe(true);
  });

  it('NameModal starts from a made-up name, replaces it on the first key, and saves on Enter', () => {
    const done: string[] = [];
    let cancelled = 0;
    const modal = new NameModal({ onDone: name => done.push(name), onCancel: () => { cancelled++; } });

    // First time: Enter alone is enough.
    modal.open();
    modal.key('Enter');
    expect(done[0]).toMatch(/^[A-Z]+ [A-Z]+$/);
    expect(getProfile().handle).toBe(done[0]);

    // Changing it: the current name is selected, so typing replaces it.
    modal.open();
    for (const ch of 'v3x two!') modal.key(ch);
    modal.key('Enter');
    expect(done[1]).toBe('V3X TWO');
    expect(getProfile().handle).toBe('V3X TWO');

    // Nothing to be called: not accepted, and the old name stands.
    modal.open();
    modal.key('Backspace');
    modal.key('Enter');
    modal.key(' ');
    modal.key('Enter');
    modal.key('Escape');
    expect(done).toHaveLength(2);
    expect(cancelled).toBe(1);
    expect(getProfile().handle).toBe('V3X TWO');

    // A phone types through the text field.
    modal.open();
    modal.textField.set('phone_kid with a long name');
    expect(modal.textField.text()).toBe('PHONE_KID WITH A');
  });

  it('suggested names are all valid as they stand', () => {
    for (let i = 0; i < 200; i++) {
      const name = suggestHandle();
      expect(normaliseHandle(name)).toBe(name);
    }
  });

  it('NodeMapView toggles inspect & migrate modes cleanly via keyboard', () => {
    let closeCount = 0;
    const map = new NodeMapView(() => { closeCount++; });
    const run = new Run({ seed: 'MAP99' });

    map.open(run, { mode: 'inspect' });
    expect(map.isOpen).toBe(true);
    expect(map.key('m')).toBe(true);
    expect(map.isOpen).toBe(false);
    expect(closeCount).toBe(1);

    run.state.server = 2;
    map.open(run, { mode: 'migrate', fromCorp: 'OMNIDYNE', previousServer: 1 });
    expect(map.mode).toBe('migrate');
    expect(map.key(' ')).toBe(true);
    expect(map.isOpen).toBe(false);
    expect(closeCount).toBe(2);
  });
});
