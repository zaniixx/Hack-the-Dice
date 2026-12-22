import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BoardStore } from '../server/board.mjs';
import { backup, expired } from '../server/backup.mjs';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 22, 4, 0, 5);

describe('score backups', () => {
  let dir;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'htd-backup-')); });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('copies a board that is in use, and the copy opens as a board', () => {
    const file = join(dir, 'board.sqlite');
    const out = join(dir, 'out');
    expect(backup(file, out, NOW)).toBeNull();

    const store = new BoardStore(file);
    store.submit('a'.repeat(32), { id: 'r1', handle: 'ann', board: '0.3.1', difficulty: 'pen-tester', score: 700 });
    expect(backup(file, out, NOW)).toEqual({ name: 'board-20261222-040005.sqlite', scores: 1 });
    store.submit('b'.repeat(32), { id: 'r2', handle: 'bob', board: '0.3.1', difficulty: 'pen-tester', score: 900 });
    store.close();

    expect(readdirSync(out)).toEqual(['board-20261222-040005.sqlite']);
    const restored = new BoardStore(join(out, 'board-20261222-040005.sqlite'));
    expect(restored.list({ board: '0.3.1' })).toMatchObject([{ handle: 'ANN', score: 700 }]);
    restored.close();
    expect(existsSync(file)).toBe(true);
  });

  it('thins old copies: all for two days, daily for a month, monthly for a year', () => {
    const names = [];
    for (let t = NOW - 400 * DAY; t <= NOW; t += DAY / 4) {
      names.push(`board-${new Date(t).toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-')}.sqlite`);
    }
    const gone = new Set(expired([...names, 'notes.txt'], NOW));
    const left = names.filter(n => !gone.has(n));
    expect(gone.has('notes.txt')).toBe(false);
    expect(left.slice(-9)).toEqual(names.slice(-9));
    expect(left.length).toBeGreaterThan(9 + 28 + 11);
    expect(left.length).toBeLessThan(9 + 31 + 14);
    // Thinning again, or an hour later, takes nothing more away.
    expect(expired(left, NOW)).toEqual([]);
  });
});
