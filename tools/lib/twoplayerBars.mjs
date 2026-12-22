// The two-browser check's bars (tools/twoplayer.mjs), pure so they are unit-testable without a
// browser (CRITIQUE 2.21): both clients must count at least two kills, each killfeed must show a
// kill, and a late joiner must see every other player in the room.

export const MATCH2_KILLS = 2;

/**
 * @param {{killsA: number, killsB: number, feeds: string[]}} obs
 * @returns {{ok: boolean, why: string}}
 */
export function match2Verdict({ killsA, killsB, feeds = [] }) {
  if (!(killsA >= MATCH2_KILLS)) return { ok: false, why: `A counted ${killsA} kills, needs ${MATCH2_KILLS}` };
  if (!(killsB >= killsA)) return { ok: false, why: `B counted ${killsB} kills against A's ${killsA}` };
  if (!feeds.length || feeds.some((f) => !String(f || '').trim())) return { ok: false, why: 'a killfeed shows no kill' };
  return { ok: true, why: `both clients count ${killsA} kills and show a kill in the killfeed` };
}

/**
 * @param {{seen: number, expected: number}} obs
 * @returns {{ok: boolean, why: string}}
 */
export function lateJoinVerdict({ seen, expected }) {
  if (!(expected > 0)) return { ok: false, why: `no remotes expected (${expected})` };
  if (seen !== expected) return { ok: false, why: `sees ${seen} of ${expected} other players` };
  return { ok: true, why: `sees all ${expected} other players` };
}
