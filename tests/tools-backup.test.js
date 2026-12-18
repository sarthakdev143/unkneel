// tools/backup.mjs (Tier 5.6 tail): the shared dialect over the tool's one positional
// (outDir) and its two env settings. Flags beat env beat null (the caller defaults).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveArgs } from '../tools/backup.mjs';

test('backup argv: positional out, flags, env fallback', () => {
  assert.deepEqual(resolveArgs([], {}), { outDir: null, dataDir: null, keep: null }, 'bare: everything left to the caller defaults');
  assert.deepEqual(resolveArgs(['some/dir'], {}), { outDir: 'some/dir', dataDir: null, keep: null }, 'the old positional outDir as before');
  assert.deepEqual(resolveArgs(['--out=flag/dir', '--data-dir=/data', '--keep=3'], {}), { outDir: 'flag/dir', dataDir: '/data', keep: '3' }, 'flag forms');
  assert.equal(resolveArgs(['--out', 'spaced'], {}).outDir, 'spaced', 'space form reads');
  assert.equal(resolveArgs(['pos/dir', '--out=flag/dir'], {}).outDir, 'flag/dir', 'the flag wins over the positional');
  assert.deepEqual(resolveArgs([], { DATA_DIR: '/env/data', BACKUP_KEEP: '5' }), { outDir: null, dataDir: '/env/data', keep: '5' }, 'env fills what flags do not');
  assert.equal(resolveArgs(['--data-dir=/flag'], { DATA_DIR: '/env' }).dataDir, '/flag', 'a flag beats the env');
  assert.equal(resolveArgs(['--keep=2'], { BACKUP_KEEP: '9' }).keep, '2', '...for keep too');
  assert.deepEqual(resolveArgs(['--out', '--keep', '3', '/backups'], {}), { outDir: '/backups', dataDir: null, keep: '3' }, 'a bare --out does not eat the next flag: the positional stays outDir');
  assert.deepEqual(resolveArgs(['--out', '--data-dir', '/d', '/backups'], {}), { outDir: '/backups', dataDir: '/d', keep: null }, 'a bare --out does not eat the next flag as its value');
  assert.deepEqual(resolveArgs(['--out=/b', '--keep', '2'], {}), { outDir: '/b', dataDir: null, keep: '2' }, 'the = form plus a space-form keep');
});
