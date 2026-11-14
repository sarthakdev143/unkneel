// Buy Me a Coffee (CONTRACT 6.7): the webhook's signature and payload.
//
// UNCONFIRMED: BMC's public docs pin neither the signature header nor every
// payload field. Both header names seen in the wild are accepted, both
// payload shapes are read, and the webhook handler logs the header names and
// the keys it read (never the email) on every rejected or unmatched delivery,
// so the owner can confirm them with the dashboard's "Send test".

import { createHmac, timingSafeEqual } from 'node:crypto';

export const BMC = Object.freeze({
  HEADERS: Object.freeze(['x-signature-sha256', 'x-bmc-signature']),
  GRANT_TYPES: Object.freeze(['donation.created', 'membership.started', 'coffee_purchase']),
  DAYS: 30,
});

/**
 * Is `rawBody` signed with `secret`? The hex HMAC-SHA256 of the raw bytes, under the first
 * header present (an optional `sha256=` prefix is allowed); false on any length mismatch.
 * @param {Buffer} rawBody @param {Record<string, string|string[]|undefined>} headers @param {string} secret
 */
export function verifyBmcSignature(rawBody, headers, secret) {
  if (!secret) return false;
  let given = '';
  for (const name of BMC.HEADERS) {
    const v = headers[name];
    if (v !== undefined) {
      given = String(Array.isArray(v) ? v[0] : v).trim().toLowerCase().replace(/^sha256=/, '');
      break;
    }
  }
  if (!/^[0-9a-f]+$/.test(given)) return false;
  const want = Buffer.from(createHmac('sha256', secret).update(rawBody).digest('hex'));
  const got = Buffer.from(given);
  return want.length === got.length && timingSafeEqual(want, got);
}

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const idOf = (v) => (typeof v === 'string' && v ? v : Number.isFinite(v) ? String(v) : '');

/**
 * The parts of a BMC delivery the server uses, from either shape:
 * `{ type, live_mode, event_id, data: { supporter_email, id } }`, or the flat legacy
 * `{ supporter_email, support_id, ... }` (read as a live `coffee_purchase`).
 * @param {any} json @returns {{eventId: string, type: string, email: string, live: boolean}|null}
 */
export function parseBmcEvent(json) {
  if (!isObj(json)) return null;
  if (isObj(json.data)) {
    const email = typeof json.data.supporter_email === 'string' ? json.data.supporter_email.trim().toLowerCase() : '';
    const eventId = idOf(json.event_id) || idOf(json.data.id);
    if (!email || !eventId || typeof json.type !== 'string') return null;
    return { eventId, type: json.type, email, live: json.live_mode !== false };
  }
  const email = typeof json.supporter_email === 'string' ? json.supporter_email.trim().toLowerCase() : '';
  const eventId = idOf(json.support_id);
  if (!email || !eventId) return null;
  return { eventId, type: 'coffee_purchase', email, live: true };
}

/** For the log: which headers and keys a delivery had, never their values. */
export function describeDelivery(headers, json) {
  const names = Object.keys(headers).filter((h) => h.startsWith('x-') || h === 'content-type').sort();
  const keys = isObj(json) ? Object.keys(json).map((k) => (isObj(json[k]) ? `${k}{${Object.keys(json[k]).join(',')}}` : k)) : [];
  return `headers [${names.join(', ')}], keys [${keys.join(', ')}]`;
}
