// Backups of the accounts store. The live database runs in WAL mode, so its newest
// rows sit in the -wal file: copying the .db file would lose them. VACUUM INTO reads
// the database through its WAL and writes one consistent, compact file; the copy is
// then opened and integrity-checked before old backups are rotated away. No account
// row is read, so nothing secret can be printed.

import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';

/** The names this module makes (the pre-rename breachline- prefix included, so old backups rotate too). */
const NAME = /^(?:unkneel|breachline)-\d{8}-\d{6}\.db$/;

/** UTC to the second: unkneel-20261212-043000.db */
export function backupName(now) {
  const s = now.toISOString().replace(/[-:T]/g, '');
  return `unkneel-${s.slice(0, 8)}-${s.slice(8, 14)}.db`;
}

/**
 * Write one verified snapshot and keep the newest `keep` of them.
 * @param {{source: string, out: string, keep?: number, now?: Date}} opts
 * @returns {{ok: true, file: string, size: number} | {ok: false, reason: string}}
 */
export function backupDatabase({ source, out, keep = 14, now = new Date() }) {
  if (!existsSync(source)) return { ok: false, reason: 'missing' };
  mkdirSync(out, { recursive: true });
  // A second backup in the same second, or a clock that stepped back, must never overwrite a
  // snapshot or out-sort the one being written: the name moves forward until it is free.
  let at = now.getTime();
  while (existsSync(join(out, backupName(new Date(at))))) at += 1000;
  const file = join(out, backupName(new Date(at)));
  const db = new DatabaseSync(source);
  try {
    // A live server may hold the write lock for a moment; wait rather than fail.
    db.exec('PRAGMA busy_timeout = 5000');
    db.exec(`VACUUM INTO '${file.replaceAll('\\', '/').replaceAll("'", "''")}'`);
  } catch {
    return { ok: false, reason: 'vacuum' };
  } finally {
    db.close();
  }
  const copy = new DatabaseSync(file);
  let check = null;
  try {
    check = copy.prepare('PRAGMA integrity_check').get();
  } finally {
    copy.close();
  }
  if (!check || Object.values(check)[0] !== 'ok') {
    rmSync(file, { force: true });
    return { ok: false, reason: 'integrity' };
  }
  // Rotate by write time, never by name (a clock that stepped back names a newer file older),
  // and never the snapshot just written.
  const keepN = Math.max(1, keep);
  const older = readdirSync(out)
    .filter((f) => NAME.test(f) && join(out, f) !== file)
    .map((f) => ({ f, t: statSync(join(out, f)).mtimeMs }))
    .sort((a, b) => b.t - a.t);
  for (const { f } of older.slice(keepN - 1)) rmSync(join(out, f), { force: true });
  return { ok: true, file, size: statSync(file).size };
}
