// Rewarded ads (CONTRACT 6.7): a provider interface and the server's ad
// sessions. No ad network is wired yet; the dev provider stands in for one
// (an ad "completes" once its minimum watch time has passed). A real
// provider verifies the network's proof in `verify`.

import { randomBytes } from 'node:crypto';

/**
 * @typedef {Object} AdProvider
 * @property {string} id
 * @property {(profileId: number, wallMs: number) => {sessionId: string, minMs: number}} start
 * @property {(session: {sessionId: string, profileId: number, startedAt: number, minMs: number}, proof: any, wallMs: number) => boolean} verify
 */

/**
 * The development provider: every ad is watched once `minMs` have passed.
 * @param {{minMs?: number}} [opts] @returns {AdProvider}
 */
export function createDevAdProvider({ minMs = 3000 } = {}) {
  return {
    id: 'dev',
    start() {
      return { sessionId: randomBytes(12).toString('hex'), minMs };
    },
    verify(session, _proof, wallMs) {
      return wallMs - session.startedAt >= session.minMs;
    },
  };
}

/**
 * Ad sessions in memory: one open per profile (a new start replaces it), single use,
 * forgotten after `ttlMs`.
 * @param {AdProvider} provider @param {{ttlMs?: number}} [opts]
 */
export function createAdSessions(provider, { ttlMs = 600000 } = {}) {
  /** @type {Map<number, {sessionId: string, profileId: number, startedAt: number, minMs: number}>} */
  const open = new Map();
  return {
    /** @param {number} profileId @param {number} wallMs */
    start(profileId, wallMs) {
      const { sessionId, minMs } = provider.start(profileId, wallMs);
      open.set(profileId, { sessionId, profileId, startedAt: wallMs, minMs });
      // Long-gone sessions do not pile up.
      if (open.size > 1024) for (const [id, s] of open) if (wallMs - s.startedAt > ttlMs) open.delete(id);
      return { sessionId, minMs };
    },
    /**
     * @param {number} profileId @param {any} sessionId @param {any} proof @param {number} wallMs
     * @returns {'ok'|'early'|'unknown'} ok uses the session up; early leaves it open
     */
    complete(profileId, sessionId, proof, wallMs) {
      const s = open.get(profileId);
      if (!s || s.sessionId !== sessionId || wallMs - s.startedAt > ttlMs) return 'unknown';
      if (!provider.verify(s, proof, wallMs)) return 'early';
      open.delete(profileId);
      return 'ok';
    },
  };
}
