// The Buy Me a Coffee webhook (CONTRACT 6.7, `POST /api/webhooks/bmc`): verify
// the signature over the raw bytes, dedupe durably by event id, grant the
// Supporter badge to every account with that email (or hold it until one signs
// in). The accounts service owns the guard (the outage state behind it), the
// throttled refusal logging, the badge grant itself (signIn.js) and the
// profile push; those arrive here as deps, and this module owns only the
// webhook's decision flow and its durable transaction's shape.

import { BMC, verifyBmcSignature, parseBmcEvent, describeDelivery } from './support.js';

/**
 * @param {{bmcSecret: string, store: import('./store.js').Store|null, production: boolean, wallNow: () => number, guard: (site: string, fn: () => any, fallback: any) => any, logOnce: (site: string, message: string) => void, log: import('../log.js').Logger, applySupport: (profileId: number) => void, pushProfile: (profileId: number) => void}} opts
 */
export function createSupportWebhook({ bmcSecret, store, production, wallNow, guard, logOnce, log, applySupport, pushProfile }) {
  /**
   * A Buy Me a Coffee delivery (`POST /api/webhooks/bmc`), its body exactly as received.
   * @param {Buffer} raw @param {Record<string, any>} headers
   * @returns {{status: number, body: object}}
   */
  function supportWebhook(raw, headers) {
    if (!bmcSecret || !store) return { status: 503, body: { error: 'unavailable' } };
    if (!verifyBmcSignature(raw, headers, bmcSecret)) {
      logOnce('bmc refused', `accounts: bmc webhook refused (bad or missing signature): ${describeDelivery(headers, null)}`);
      return { status: 401, body: { error: 'signature' } };
    }
    let json;
    try {
      json = JSON.parse(raw.toString('utf8'));
    } catch {
      logOnce('bmc json', `accounts: bmc webhook refused (not JSON): ${describeDelivery(headers, null)}`);
      return { status: 400, body: { error: 'json' } };
    }
    const ev = parseBmcEvent(json);
    if (!ev) {
      logOnce('bmc ignored', `accounts: bmc webhook ignored (no supporter email or event id): ${describeDelivery(headers, json)}`);
      return { status: 200, body: { ok: true, ignored: true } };
    }
    if (!BMC.GRANT_TYPES.includes(ev.type)) return { status: 200, body: { ok: true, ignored: true } };
    if (production && !ev.live) return { status: 200, body: { ok: true, test: true } };
    const now = wallNow();
    // A donation BMC is told about must survive a power cut: committed with a full fsync.
    const outcome = guard('bmc webhook', () => store.durable(() => {
      // Keyed by type and id (ids of different event kinds may share numbers).
      const key = `bmc:${ev.type}:${ev.eventId}`;
      if (!store.markWebhook('bmc', key, now)) return { duplicate: true };
      const matched = store.accountsByEmail(ev.email);
      if (matched.length === 0) {
        store.addPendingSupport(ev.email, key, now);
        return { held: true };
      }
      for (const row of matched) applySupport(row.id);
      return { granted: matched.map((r) => r.id) };
    }), null);
    if (!outcome) return { status: 503, body: { error: 'unavailable' } };
    if (outcome.duplicate) return { status: 200, body: { ok: true, duplicate: true } };
    if (outcome.held) {
      log.warn(`accounts: bmc webhook unmatched (no account with that email yet; held until it signs in): ${describeDelivery(headers, json)}`);
      return { status: 200, body: { ok: true, held: true } };
    }
    for (const id of outcome.granted) pushProfile(id);
    return { status: 200, body: { ok: true, granted: outcome.granted.length } };
  }

  return { supportWebhook };
}
