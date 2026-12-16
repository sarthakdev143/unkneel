// Backups of the accounts store (server/accounts/backup.js): the copy holds rows still
// in the WAL (a file copy would not), is integrity-checked, and the rotation keeps the
// newest ones without touching other files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { backupDatabase } from '../server/accounts/backup.js';
import { resolveDbFile } from '../server/accounts/store.js';

/** A WAL database with rows written but never checkpointed: they live in the -wal file. */
function walSource(dir) {
  const file = join(dir, 'breachline.db');
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('CREATE TABLE t (n INTEGER)');
  for (let i = 1; i <= 3; i++) db.prepare('INSERT INTO t VALUES (?)').run(i);
  return { file, db };
}

const rows = (file) => {
  const db = new DatabaseSync(file);
  try {
    return db.prepare('SELECT n FROM t ORDER BY n').all().map((r) => r.n);
  } finally {
    db.close();
  }
};

test('the backup reads through the WAL: rows not yet checkpointed are in the copy', () => {
  const dir = mkdtempSync(join(tmpdir(), 'unkneel-backup-'));
  const { file, db } = walSource(dir);
  try {
    const out = join(dir, 'backups');
    const r = backupDatabase({ source: file, out, now: new Date('2026-12-12T04:30:00Z') });
    assert.equal(r.ok, true);
    assert.match(r.file, /unkneel-20261212-043000\.db$/);
    assert.deepEqual(rows(r.file), [1, 2, 3], 'the rows in the WAL are in the backup');
  } finally {
    db.close();
  }
});

test('rotation keeps the newest backups and leaves other files alone', () => {
  const dir = mkdtempSync(join(tmpdir(), 'unkneel-backup-'));
  const { file, db } = walSource(dir);
  try {
    const out = join(dir, 'backups');
    const at = (s) => backupDatabase({ source: file, out, keep: 2, now: new Date(Date.UTC(2026, 11, 12, 4, 30, s)) });
    at(0);
    at(1);
    writeFileSync(join(out, 'notes.txt'), 'mine');
    const last = at(2);
    const kept = readdirSync(out).sort();
    assert.deepEqual(kept, ['notes.txt', 'unkneel-20261212-043001.db', 'unkneel-20261212-043002.db']);
    assert.equal(last.ok, true);
    assert.deepEqual(rows(join(out, kept[1])), [1, 2, 3]);
  } finally {
    db.close();
  }
});

test('two backups in the same second never overwrite each other', () => {
  const dir = mkdtempSync(join(tmpdir(), 'unkneel-backup-'));
  const { file, db } = walSource(dir);
  try {
    const out = join(dir, 'backups');
    const now = new Date('2026-12-12T04:30:00Z');
    const a = backupDatabase({ source: file, out, now });
    const b = backupDatabase({ source: file, out, now });
    assert.notEqual(a.file, b.file);
    assert.deepEqual(readdirSync(out).sort(), ['unkneel-20261212-043000.db', 'unkneel-20261212-043001.db']);
  } finally {
    db.close();
  }
});

test('a clock that stepped back still keeps the snapshot just written', () => {
  const dir = mkdtempSync(join(tmpdir(), 'unkneel-backup-'));
  const { file, db } = walSource(dir);
  try {
    const out = join(dir, 'backups');
    backupDatabase({ source: file, out, keep: 1, now: new Date('2026-12-12T04:30:10Z') });
    const back = backupDatabase({ source: file, out, keep: 1, now: new Date('2026-12-12T04:30:05Z') });
    assert.equal(back.ok, true);
    assert.deepEqual(readdirSync(out), ['unkneel-20261212-043005.db'], 'the newer write survives its older name');
    assert.deepEqual(rows(back.file), [1, 2, 3]);
  } finally {
    db.close();
  }
});

test('Tier 5.8: resolveDbFile prefers unkneel.db, honours a lone legacy breachline.db, defaults to the new name', () => {
  const dir = mkdtempSync(join(tmpdir(), 'unkneel-dbfile-'));
  assert.equal(resolveDbFile(dir), join(dir, 'unkneel.db'), 'fresh folder: the new name');
  writeFileSync(join(dir, 'breachline.db'), '');
  assert.equal(resolveDbFile(dir), join(dir, 'breachline.db'), 'legacy only: the existing file wins (no data loss)');
  writeFileSync(join(dir, 'unkneel.db'), '');
  assert.equal(resolveDbFile(dir), join(dir, 'unkneel.db'), 'both present: the new name wins');
});

test('Tier 5.8: rotation still recognises pre-rename breachline-* backups', () => {
  const dir = mkdtempSync(join(tmpdir(), 'unkneel-backup-'));
  const { file, db } = walSource(dir);
  try {
    const out = join(dir, 'backups');
    mkdirSync(out, { recursive: true });
    const legacy = join(out, 'breachline-20261201-000000.db');
    writeFileSync(legacy, 'old');
    utimesSync(legacy, new Date('2026-12-01'), new Date('2026-12-01'));
    const r = backupDatabase({ source: file, out, keep: 1, now: new Date('2026-12-12T04:30:00Z') });
    assert.equal(r.ok, true);
    assert.deepEqual(readdirSync(out), ['unkneel-20261212-043000.db'], 'the legacy backup rotated away, the new one kept');
  } finally {
    db.close();
  }
});

test('a missing source is said, not thrown', () => {
  const dir = mkdtempSync(join(tmpdir(), 'unkneel-backup-'));
  assert.deepEqual(backupDatabase({ source: join(dir, 'none.db'), out: join(dir, 'b') }), { ok: false, reason: 'missing' });
});
