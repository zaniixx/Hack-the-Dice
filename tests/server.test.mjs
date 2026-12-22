/** The score service, over real HTTP and a real (in-memory) database. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BoardStore } from '../server/board.mjs';
import { createBoardServer } from '../server/http.mjs';

const ANN = 'a'.repeat(32);
const BOB = 'b'.repeat(32);
const DAY = 24 * 60 * 60 * 1000;

let store, server, base, clock;

async function start(options = {}) {
  clock = { t: Date.UTC(2026, 11, 22) };
  store = new BoardStore(':memory:', { now: () => clock.t });
  server = createBoardServer(store, { now: () => clock.t, writesPerMinute: 1000, ...options });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${server.address().port}/api`;
}

async function stop() {
  server.closeAllConnections();
  await new Promise(done => server.close(done));
  store.close();
}

async function call(method, path, { player, body, raw, headers } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { ...(player ? { 'X-Player': player } : {}), ...headers },
    body: raw ?? (body ? JSON.stringify(body) : undefined),
  });
  return { status: res.status, data: res.status === 204 ? null : await res.json(), headers: res.headers };
}

let made = 0;
const run = (score, more = {}) => ({
  board: '0.3.1', id: `run-${++made}`, handle: 'ANN', score, difficulty: 'pen-tester',
  server: 1, node: 3, nodes: 2, biggest: 900, damage: 1500, scrap: 20, reason: 'traced', at: 1, ...more,
});
const post = (player, body) => call('POST', '/scores', { player, body });
const board = async (query = '', player) => (await call('GET', `/scores?board=0.3.1${query}`, { player })).data;

describe('score service', () => {
  beforeEach(() => start());
  afterEach(stop);

  it('ranks best first, one row per runner and threat level, best run kept', async () => {
    expect((await post(ANN, run(1000))).data).toEqual({ rank: 1, best: 1000, banked: true });
    expect((await post(BOB, run(3000, { handle: 'BOB' }))).data).toEqual({ rank: 1, best: 3000, banked: true });
    expect((await post(ANN, run(2000))).data).toEqual({ rank: 2, best: 2000, banked: true });
    // Worse than the one standing: says where they stand, changes nothing.
    expect((await post(ANN, run(500))).data).toEqual({ rank: 2, best: 2000, banked: false });
    await post(ANN, run(10, { difficulty: 'black-hat' }));

    expect((await board('&difficulty=pen-tester')).map(r => [r.handle, r.score])).toEqual([['BOB', 3000], ['ANN', 2000]]);
    expect(await board()).toHaveLength(3);
    expect(await board('&limit=1&offset=1')).toMatchObject([{ score: 2000 }]);
    // Same score: the deeper run is ahead.
    await post('c'.repeat(32), run(3000, { handle: 'CAT', server: 2 }));
    expect((await board('&difficulty=pen-tester')).map(r => r.handle)).toEqual(['CAT', 'BOB', 'ANN']);
  });

  it('takes the same run twice without complaint, so a retry is safe', async () => {
    const result = run(1000);
    await post(ANN, result);
    expect((await post(ANN, result)).data).toEqual({ rank: 1, best: 1000, banked: true });
    expect(await board()).toHaveLength(1);
  });

  it('keeps every version of the game on a board of its own', async () => {
    await post(ANN, run(9999, { board: '0.3.0' }));
    await post(BOB, run(5, { handle: 'BOB' }));
    expect((await board()).map(r => r.handle)).toEqual(['BOB']);
    expect((await call('GET', '/scores?board=0.3.0')).data).toMatchObject([{ score: 9999 }]);
    expect((await call('GET', '/scores')).status).toBe(400);
  });

  it('renames a runner everywhere, keeps namesakes apart, and never gives a key away', async () => {
    await post(ANN, run(1000));
    await post(ANN, run(10, { difficulty: 'black-hat' }));
    await post(BOB, run(700)); // also calls themselves ANN
    expect((await call('PUT', '/players/me', { player: ANN, body: { handle: ' queen ann! ' } })).data).toEqual({ handle: 'QUEEN ANN' });
    const rows = await board('', BOB);
    expect(rows.map(r => [r.handle, r.mine])).toEqual([['QUEEN ANN', undefined], ['ANN', true], ['QUEEN ANN', undefined]]);
    expect(JSON.stringify(rows)).not.toContain(ANN);
    expect(JSON.stringify(rows)).not.toContain(BOB);
    // Renaming someone who never scored leaves nothing behind.
    await call('PUT', '/players/me', { player: 'd'.repeat(32), body: { handle: 'DAN' } });
    expect(store.db.prepare('SELECT COUNT(*) AS n FROM players').get().n).toBe(2);
  });

  it('turns nonsense down, and cleans what it keeps', async () => {
    const status = async (player, body) => (await post(player, body)).status;
    expect(await status('nobody', run(1))).toBe(400);
    expect(await status(ANN, run(1, { handle: '<>' }))).toBe(400);
    expect(await status(ANN, run(1, { board: 'x' }))).toBe(400);
    expect(await status(ANN, run(1, { difficulty: 'god' }))).toBe(400);
    expect((await call('POST', '/scores', { player: ANN, raw: 'not json' })).status).toBe(400);
    expect((await call('POST', '/scores', { player: ANN, raw: '[]' })).status).toBe(400);
    expect((await call('POST', '/scores', { player: ANN, body: run(1, { pad: 'x'.repeat(5000) }) })).status).toBe(413);
    expect((await call('GET', '/nope')).status).toBe(404);
    expect(await status(ANN, run('1e400', { biggest: 1e300, node: -4, handle: "<b>x'; DROP TABLE" }))).toBe(200);
    expect(await board()).toMatchObject([{ handle: 'BX DROP TABLE', biggest: Number.MAX_SAFE_INTEGER, node: 0 }]);
  });

  it('runs tournaments: standings apart from the open board, changed only by the host', async () => {
    const op = { name: 'Night Ops', host: 'ann', code: 'HTD-X', difficulty: 'black-hat', seed: 'S1', secret: 'hush' };
    const put = body => call('PUT', '/tournaments/K7P2X?board=0.3.1', { body });
    expect((await put(op)).data).toMatchObject({ id: 'K7P2X', name: 'NIGHT OPS', host: 'ANN' });
    // Someone joining sends their copy along; it does not take the op over.
    expect((await put({ ...op, name: 'MINE NOW', secret: 'other' })).data).toMatchObject({ name: 'NIGHT OPS' });
    const listed = await call('GET', '/tournaments?board=0.3.1&ids=k7p2x,ZZZZZ');
    expect(listed.data).toMatchObject([{ id: 'K7P2X' }]);
    expect(JSON.stringify(listed.data)).not.toContain('hush');
    expect((await call('GET', '/tournaments?board=0.3.1')).data).toEqual([]);

    const played = await call('POST', '/tournaments/K7P2X/scores', { player: ANN, body: run(800, { difficulty: 'black-hat' }) });
    expect(played.data).toEqual({ rank: 1, best: 800, banked: true });
    expect((await call('GET', '/tournaments/K7P2X/scores?board=0.3.1')).data).toMatchObject([{ handle: 'ANN', tournament: 'K7P2X' }]);
    expect(await board()).toEqual([]);

    expect((await call('DELETE', '/tournaments/K7P2X?board=0.3.1&secret=wrong')).status).toBe(403);
    expect((await call('DELETE', '/tournaments/K7P2X?board=0.3.1&secret=hush')).data).toEqual({ ok: true });
    expect((await call('GET', '/tournaments/K7P2X?board=0.3.1')).status).toBe(404);
    expect((await call('GET', '/tournaments/K7P2X/scores?board=0.3.1')).data).toEqual([]);

    // Forgotten after 90 days without a run.
    await put(op);
    clock.t += 91 * DAY;
    await call('PUT', '/tournaments/AAAAA?board=0.3.1', { body: op });
    expect((await call('GET', '/tournaments/K7P2X?board=0.3.1')).status).toBe(404);
  });

  it('answers health checks, and says 500 without details when the database is gone', async () => {
    expect((await call('GET', '/health')).data).toEqual({ ok: true });
    await stop();
    const log = vi.fn();
    await start({ log });
    store.db.exec('DROP TABLE scores');
    expect(await call('GET', '/scores?board=0.3.1')).toMatchObject({ status: 500, data: { error: 'the board broke' } });
    expect(log).toHaveBeenCalledTimes(1);
  });
});

describe('score service settings', () => {
  afterEach(stop);

  it('limits writes per address, by the proxy header only when told to trust it', async () => {
    await start({ writesPerMinute: 2 });
    const from = ip => call('POST', '/scores', { player: ANN, body: run(1), headers: { 'X-Real-IP': ip } });
    expect([(await from('1.1.1.1')).status, (await from('2.2.2.2')).status, (await from('3.3.3.3')).status]).toEqual([200, 200, 429]);
    expect((await call('GET', '/health')).status).toBe(200);
    clock.t += 60000;
    expect((await from('1.1.1.1')).status).toBe(200);
    await stop();

    await start({ writesPerMinute: 1, trustProxy: true });
    expect([(await from('1.1.1.1')).status, (await from('2.2.2.2')).status, (await from('1.1.1.1')).status]).toEqual([200, 200, 429]);
  });

  it('is closed to other sites unless one is allowed', async () => {
    await start();
    expect((await call('GET', '/health')).headers.get('access-control-allow-origin')).toBeNull();
    await stop();
    await start({ allowOrigin: 'https://example.org' });
    const preflight = await call('OPTIONS', '/scores');
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('access-control-allow-origin')).toBe('https://example.org');
    expect(preflight.headers.get('access-control-allow-headers')).toContain('X-Player');
  });
});
