// Test helpers for the accounts service. Production code never imports this
// file (like server/testkit.js): a local RSA key pair stands in for Google,
// so no test needs the network or a real client id.

import { generateKeyPairSync, sign as cryptoSign } from 'node:crypto';

/**
 * A fake Google: `fetch` serves a JWKS with one RS256 key (Cache-Control
 * max-age 19800, like Google's), `sign(claims, header?)` makes ID tokens with
 * it, and `calls` counts the JWKS fetches.
 * @param {{kid?: string}} [opts]
 */
export function googleSigner({ kid = 'k1' } = {}) {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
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
