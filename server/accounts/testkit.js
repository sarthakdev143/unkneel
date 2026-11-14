// Test helpers for the accounts service. Production code never imports this
// file (like server/testkit.js): a local RSA key pair stands in for Google,
// so no test needs the network or a real client id.

import { generateKeyPairSync, sign as cryptoSign } from 'node:crypto';
import { openStore } from './store.js';
import { createGoogleVerifier } from './google.js';
import { createAccounts } from './index.js';

/** The fixed secret of every test service. */
export const TEST_SECRET = Buffer.alloc(32, 0x5a);
/** Where the test wall clock starts: 2026-11-14 12:00 UTC, a Saturday. */
export const TEST_WALL_START = Date.UTC(2026, 10, 14, 12);

let keyPair = null;

/**
 * A fake Google: `fetch` serves a JWKS with one RS256 key (Cache-Control
 * max-age 19800, like Google's), `sign(claims, header?)` makes ID tokens with
 * it, and `calls` counts the JWKS fetches.
 * @param {{kid?: string}} [opts]
 */
export function googleSigner({ kid = 'k1' } = {}) {
  // One key pair per process: generating 2048-bit keys is slow, and nothing needs two.
  keyPair ??= generateKeyPairSync('rsa', { modulusLength: 2048 });
  const { publicKey, privateKey } = keyPair;
  const jwk = publicKey.export({ format: 'jwk' });
  const signer = {
    calls: 0,
    /** @param {string} [_url] */
    async fetch(_url) {
      signer.calls++;
      return new Response(JSON.stringify({ keys: [{ ...jwk, kid, alg: 'RS256', use: 'sig' }] }), {
        status: 200,
        headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=19800, must-revalidate, no-transform' },
      });
    },
    /** @param {object} claims @param {object} [header] merged over {alg: 'RS256', kid, typ: 'JWT'} */
    sign(claims, header = {}) {
      const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
      const data = `${enc({ alg: 'RS256', kid, typ: 'JWT', ...header })}.${enc(claims)}`;
      return `${data}.${cryptoSign('RSA-SHA256', Buffer.from(data), privateKey).toString('base64url')}`;
    },
  };
  return signer;
}

/**
 * An accounts service for tests: an in-memory store (unless overrides.store is
 * given, null included), the fixed secret, a googleSigner behind client id
 * 'cid', and a wall clock the test moves (clock.now).
 * @param {object} [overrides] createAccounts options
 */
export async function testAccounts(overrides = {}) {
  const store = 'store' in overrides ? overrides.store : await openStore({ file: ':memory:' });
  const signer = googleSigner();
  const clock = { now: TEST_WALL_START };
  const google = createGoogleVerifier({ clientId: 'cid', fetch: signer.fetch, now: () => clock.now });
  const accounts = createAccounts({ secret: TEST_SECRET, googleClientId: 'cid', google, wallNow: () => clock.now, devLogin: true, ...overrides, store });
  return { accounts, store, signer, clock };
}
