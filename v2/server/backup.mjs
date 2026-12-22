/**
 * Copy the scores to a backup, safely while the service is running.
 *
 *   node backup.mjs     HTD_DB → HTD_BACKUPS/board-<UTC date>-<time>.sqlite
 *
 * SQLite makes the copy itself (VACUUM INTO), so it is whole even mid-write,
 * which copying the file would not promise. The copy is checked before it
 * counts. Old ones are thinned out: every copy for two days, then one a day for
 * a month, then one a month for a year.
 */
import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const DAY = 24 * 60 * 60 * 1000;
const NAME = /^board-(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)(\d\d)\.sqlite$/;

const nameAt = time => `board-${new Date(time).toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-')}.sqlite`;

/** The names no longer worth keeping. The oldest copy of each day or month stays. */
export function expired(names, now) {
  const gone = [];
  const kept = new Set();
  for (const name of names.filter(n => NAME.test(n)).sort()) {
    const [, y, mo, d, h, mi, s] = NAME.exec(name);
    const age = now - Date.UTC(+y, mo - 1, +d, +h, +mi, +s);
    if (age <= 2 * DAY) continue;
    const period = age <= 31 * DAY ? `${y}${mo}${d}` : `${y}${mo}`;
    if (age > 366 * DAY || kept.has(period)) gone.push(name);
    else kept.add(period);
  }
  return gone;
}

/** @returns the new backup's name and how many scores it holds, or null when there is no database yet. */
export function backup(file, dir, now = Date.now()) {
  if (!existsSync(file)) return null;
  mkdirSync(dir, { recursive: true });
  const name = nameAt(now);
  const partial = join(dir, `${name}.partial`);
  rmSync(partial, { force: true });

  const live = new DatabaseSync(file);
  try {
    live.exec('PRAGMA busy_timeout = 10000');
    live.prepare('VACUUM INTO ?').run(partial);
  } finally { live.close(); }

  const copy = new DatabaseSync(partial, { readOnly: true });
  let scores;
  try {
    const { integrity_check: verdict } = copy.prepare('PRAGMA integrity_check').get();
    if (verdict !== 'ok') throw new Error(`the copy is damaged: ${verdict}`);
    scores = copy.prepare('SELECT COUNT(*) AS n FROM scores').get().n;
  } finally { copy.close(); }

  renameSync(partial, join(dir, name));
  for (const old of expired(readdirSync(dir), now)) rmSync(join(dir, old));
  return { name, scores };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { HTD_DB, HTD_BACKUPS } = process.env;
  if (!HTD_DB || !HTD_BACKUPS) throw new Error('set HTD_DB and HTD_BACKUPS');
  const made = backup(HTD_DB, HTD_BACKUPS);
  console.log(made ? `backed up ${made.scores} scores to ${made.name}` : 'no scores to back up yet');
}
