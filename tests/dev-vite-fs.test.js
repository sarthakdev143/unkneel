// The dev server's fs policy (CRITIQUE 25.10): fs.allow is the whole repo (shared/ and the
// config's imports live outside client/), so the deny list is the only thing between a stray
// GET and the server's secrets. Vite's defaults are replaced by a user list, so the list must
// name every secret location itself — .env, the account DB under data/, the session secret,
// the backup dirs (tools/backup.mjs writes repo backups/) and .git — and say so in one place.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import config from '../vite.config.js';

test('dev ports: a port already taken is an error, not a silent move', () => {
  // A Vite that moves to another port would still proxy /ws to the backend on the configured one,
  // so the page and its game server would disagree without anyone noticing (CRITIQUE 25.14).
  assert.equal(config.server.strictPort, true, 'strictPort: fail loudly on a collision');
});

test('dev fs: the deny list names every secret location under the repo-wide allow', () => {
  const { fs } = config.server;
  assert.ok(Array.isArray(fs.allow) && fs.allow.length > 0, 'the repo-wide allow is explicit');
  const deny = fs.deny;
  assert.ok(Array.isArray(deny) && deny.length > 0, 'a user deny list replaces the Vite defaults');
  for (const pattern of ['.env', '**/data/**', '**/*.db', '**/session-secret', '**/backups/**', '**/db-backups/**', '**/.git/**']) {
    assert.ok(deny.includes(pattern), `deny names ${pattern} (has: ${deny.join(', ')})`);
  }
});
