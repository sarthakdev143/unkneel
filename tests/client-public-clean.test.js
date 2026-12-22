// client/public is copied into dist as is, and asset names are guessable, so anything there is
// public: no private file may live under it (CRITIQUE 15.16). The rule is a test, not a hope.
// The forbidden set is the secret locations AGENTS.md names: .env, the account DB, the session
// secret, and credentials/private keys. Licence files and public art/audio are legitimate.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';

const DIR = new URL('../client/public/', import.meta.url);

const FORBIDDEN = [
  /^\.env(\..*)?$/i, // .env, .env.local, .env.production
  /\.(db|sqlite|sqlite3)(-(wal|shm|journal))?$/i, // the account DB and its journal
  /^session-secret$/i, // DATA_DIR/session-secret
  /^credentials(\.|$)/i,
  /^id_(rsa|dsa|ecdsa|ed25519)/i,
  /\.(pem|key|p12|pfx|jks|keystore)$/i,
];

test('client/public holds no private material: it ships to every player', () => {
  for (const entry of readdirSync(DIR, { recursive: true })) {
    const name = entry.split(/[\\/]/).pop();
    assert.ok(!FORBIDDEN.some((re) => re.test(name)), `${entry} is private material and client/public is public`);
  }
});
