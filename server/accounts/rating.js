// The hidden skill rating (CONTRACT 6.7 "Skill rating"): one number per profile and how sure it
// is, moved after each matchmade match by how the player did against everyone else in it. It
// sets the bots a Quick Play match gets (6.5) and which public match Quick Play picks (6.1). It
// is never sent to a client: progression stays XP and level.
//
// The model is Elo with a Glicko-style certainty (rd): a match's expected score against each other
// participant is the Elo curve of the rating gap; the actual score is a soft pairwise result of the
// two K/D-style performances (Bradley-Terry: a / (a + b)); the step is rd times the mean
// difference, capped. A new profile starts low and very unsure, so its first matches move it a
// lot; every rated match makes it surer (rd shrinks to MIN_RD), time away makes it less sure.
//
// Bots are rated by their tier (BOT_RATING): a lobby that is mostly bots still says how the player
// did, and a player rated R plays even with bots of mark R. Pure functions: the accounts service
// stores what they return, the rooms read the cached value on the connection.

/**
 * @typedef {'recruit'|'regular'|'veteran'} BotTier
 * @typedef {{rating: number, rd: number, perf: number}} Rated   one side of a match
 * @typedef {{rating: number, perf: number}} Opponent
 */

export const RATING = Object.freeze({
  /** A new profile: under the easiest bots' mark. */
  START: 700,
  /** …and very unsure of it. */
  START_RD: 300,
  /** A settled rating still moves: about MIN_RD × 0.5 a match at most. */
  MIN_RD: 90,
  MAX_RD: 350,
  /** Each rated match makes the rating this much surer. */
  RD_DECAY: 0.9,
  /** Time away makes it less sure: rd' = √(rd² + IDLE_RD² × days) (Glicko's c, per day). */
  IDLE_RD: 15,
  /** One match never moves a rating more than this. */
  MAX_STEP: 150,
  /** Elo's logistic scale: 400 points = 10 : 1. */
  SCALE: 400,
  /** An assist counts this much of a kill in the performance. */
  ASSIST: 0.5,
  /** Quick Play: matches whose averages are this close to the player's count as equally close. */
  BAND: 100,
  /** The migration's mark for a profile that played (3+ counted matches) before ratings existed: the regular bots it was facing. */
  SEED_PLAYED: 1100,
  /** …and how unsure that seed is: surer than one rated match (START_RD × RD_DECAY), far from settled. */
  SEED_RD: 200,
});

/** The mark of each bot tier: what a player who plays even with those bots is rated. */
export const BOT_RATING = Object.freeze({ recruit: 800, regular: 1100, veteran: 1400 });
/**
 * The visible skill tier of a rating (the label a profile may show): five bands anchored on the bot
 * marks (800/1100/1400), the top one a mark further on. The raw rating itself is never sent to a
 * client (above); this label is derived from it on the server and nothing numeric crosses.
 */
export const SKILL_TIERS = Object.freeze(['Recruit', 'Rising', 'Regular', 'Veteran', 'Apex']);
const SKILL_TIER_MIN = Object.freeze([BOT_RATING.recruit, BOT_RATING.regular, BOT_RATING.veteran, BOT_RATING.veteran + 300]);

/**
 * The tier label of a hidden rating, and the next one up (null at the top).
 * @param {number} rating @returns {{tier: string, nextTier: string|null}}
 */
export function skillTier(rating) {
  const r = typeof rating === 'number' && Number.isFinite(rating) ? rating : RATING.START;
  let i = 0;
  while (i < SKILL_TIER_MIN.length && r >= SKILL_TIER_MIN[i]) i++;
  return { tier: SKILL_TIERS[i], nextTier: i + 1 < SKILL_TIERS.length ? SKILL_TIERS[i + 1] : null };
}
const TIERS = /** @type {BotTier[]} */ (['recruit', 'regular', 'veteran']);
/** Bots are aimed this far under the humans they face: a fair fight with a slight edge to the people. */
export const BOT_EDGE = 50;
/** The golden ratio's fraction: spreads bot ids evenly over [0, 1) whatever their count. */
const SPREAD = 0.6180339887498949;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/** Elo's expected score of a player rated `r` against one rated `opp`. */
export function expectedScore(r, opp) {
  return 1 / (1 + 10 ** ((opp - r) / RATING.SCALE));
}

/**
 * How well someone did in a match, independent of how long they played: kills (and half the
 * assists) against deaths, each smoothed by one so a short or quiet match reads as even. Only
 * kills of enemies count (the server has no team damage, and a suicide is a death, no kill).
 * @param {{kills: number, deaths: number, assists?: number}} t
 */
export function playerPerformance(t) {
  return ((t.kills || 0) + RATING.ASSIST * (t.assists || 0) + 1) / ((t.deaths || 0) + 1);
}

/**
 * One rated match: the player against every other participant (bots at their tier's mark).
 * @param {Rated} me @param {Opponent[]} lobby
 * @returns {{rating: number, rd: number, delta: number}}
 */
export function rateMatch(me, lobby) {
  if (!lobby || lobby.length === 0) return { rating: me.rating, rd: me.rd, delta: 0 };
  let actual = 0;
  let expected = 0;
  for (const o of lobby) {
    actual += me.perf / (me.perf + o.perf);
    expected += expectedScore(me.rating, o.rating);
  }
  const diff = (actual - expected) / lobby.length;
  const delta = clamp(me.rd * diff, -RATING.MAX_STEP, RATING.MAX_STEP);
  return { rating: me.rating + delta, rd: Math.max(RATING.MIN_RD, me.rd * RATING.RD_DECAY), delta };
}

/** The certainty of a rating after `days` without a rated match. */
export function inflateRd(rd, days) {
  if (!(days > 0)) return rd;
  return Math.min(RATING.MAX_RD, Math.sqrt(rd * rd + RATING.IDLE_RD * RATING.IDLE_RD * days));
}

/**
 * A guest folding into an account (6.7 merge): one of the two ratings is kept, never a blend. An
 * unrated guest leaves the account as it was; an account with nothing behind its rating (never rated,
 * never seeded: the start's rd) takes the guest's; otherwise the surer one (lower rd), then the one
 * with more rated matches, then the account's. A migrated account's seed (SEED_RD) beats a guest's
 * single match.
 * @param {{rating: number, rd: number, rated: number}} account @param {{rating: number, rd: number, rated: number}} guest
 */
export function mergeRatings(account, guest) {
  if (!(guest.rated > 0)) return { ...account };
  if (!(account.rated > 0) && account.rd >= RATING.START_RD) return { ...guest };
  if (guest.rd !== account.rd) return guest.rd < account.rd ? { ...guest } : { ...account };
  return guest.rated > account.rated ? { ...guest } : { ...account };
}

/**
 * The bots a match of humans averaging `avg` gets: a share of the tier above the target's mark,
 * the rest the tier below. The target sits BOT_EDGE under the humans.
 * @param {number} avg @returns {{low: BotTier, high: BotTier, share: number}}
 */
export function botMix(avg) {
  const t = avg - BOT_EDGE;
  if (t <= BOT_RATING[TIERS[0]]) return { low: TIERS[0], high: TIERS[0], share: 0 };
  for (let i = 0; i < TIERS.length - 1; i++) {
    const lo = BOT_RATING[TIERS[i]];
    const hi = BOT_RATING[TIERS[i + 1]];
    if (t < hi) return { low: TIERS[i], high: TIERS[i + 1], share: (t - lo) / (hi - lo) };
  }
  const top = TIERS[TIERS.length - 1];
  return { low: top, high: top, share: 0 };
}

/**
 * One bot's tier: its id picks its place in the mix (spread evenly over the ids, so a handful of
 * bots comes close to the share, and a bot keeps its tier while the average holds).
 * @param {number} botId @param {number} avg @returns {BotTier}
 */
export function botDifficulty(botId, avg) {
  const m = botMix(avg);
  if (m.share <= 0) return m.low;
  const u = (botId * SPREAD) % 1;
  return u < m.share ? m.high : m.low;
}

/** The mean of the ratings that are known (numbers); null when none is. @param {Array<number|null|undefined>} list */
export function meanRating(list) {
  let sum = 0;
  let n = 0;
  for (const r of list) {
    if (typeof r !== 'number' || !Number.isFinite(r)) continue;
    sum += r;
    n++;
  }
  return n > 0 ? sum / n : null;
}

/**
 * Quick Play's choice among the joinable public matches: the closest average rating, counted in
 * BAND steps; within a step the one with more humans playing; then the first. A match whose
 * rating is unknown comes after every known one; a player whose rating is unknown gets the old
 * rule (most humans). Never -1 while there is a candidate: nobody waits for a better match.
 * A candidate flagged `squad` (it already holds a human with the joiner's squad code, 6.1) beats
 * every unflagged one: companionship over rating closeness. Among squad matches the rating rule
 * above still decides.
 * @param {Array<{avg: number|null, humans: number, squad?: boolean}>} candidates @param {number|null} rating
 * @returns {number} the index, -1 for none
 */
export function pickMatch(candidates, rating) {
  const known = typeof rating === 'number' && Number.isFinite(rating);
  const squads = candidates.some((c) => c.squad);
  let best = -1;
  let bestStep = Infinity;
  let bestHumans = -1;
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    if (squads && !c.squad) continue;
    const step = !known ? 0 : typeof c.avg === 'number' ? Math.floor(Math.abs(c.avg - rating) / RATING.BAND) : Number.MAX_SAFE_INTEGER;
    if (best < 0 || step < bestStep || (step === bestStep && c.humans > bestHumans)) {
      best = i;
      bestStep = step;
      bestHumans = c.humans;
    }
  }
  return best;
}
