// server/accounts/rating.js: the hidden skill rating (CONTRACT 6.7 "Skill rating"), the bot tier it
// sets (6.5) and the Quick Play choice it drives (6.1). Pure functions, no store.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  RATING, BOT_RATING, BOT_EDGE, expectedScore, playerPerformance, rateMatch, inflateRd, mergeRatings, botMix, botDifficulty, pickMatch, meanRating,
} from '../server/accounts/rating.js';

const bot = (tier, kills, deaths, assists = 0) => ({ rating: BOT_RATING[tier], perf: playerPerformance({ kills, deaths, assists }) });
const fresh = (overrides = {}) => ({ rating: RATING.START, rd: RATING.START_RD, ...overrides });

test('a new profile starts low (under the easiest bots) and very unsure; the bot marks rise recruit < regular < veteran', () => {
  assert.ok(RATING.START < BOT_RATING.recruit, 'a brand-new player is rated under a recruit bot');
  assert.ok(BOT_RATING.recruit < BOT_RATING.regular && BOT_RATING.regular < BOT_RATING.veteran);
  assert.ok(RATING.START_RD > RATING.MIN_RD * 3, 'the start is far less sure than a settled rating');
  assert.ok(RATING.START_RD <= RATING.MAX_RD);
});

test('expectedScore is Elo: 0.5 at equal ratings, 1/(1+10) at 400 under, symmetric', () => {
  assert.equal(expectedScore(1000, 1000), 0.5);
  assert.ok(Math.abs(expectedScore(1000, 1400) - 1 / 11) < 1e-12);
  assert.ok(Math.abs(expectedScore(1300, 1000) + expectedScore(1000, 1300) - 1) < 1e-12);
});

test('performance: kills and half the assists against deaths, smoothed by one, so a quiet match reads as even', () => {
  assert.equal(playerPerformance({ kills: 0, deaths: 0, assists: 0 }), 1);
  assert.equal(playerPerformance({ kills: 9, deaths: 4, assists: 2 }), (9 + 2 * RATING.ASSIST + 1) / 5);
  assert.ok(playerPerformance({ kills: 10, deaths: 2, assists: 0 }) > playerPerformance({ kills: 2, deaths: 10, assists: 0 }));
});

test('rateMatch: a new player who tops a recruit lobby climbs a lot; one who is topped by it drops; an even match against equals barely moves', () => {
  const lobby = [bot('recruit', 3, 6), bot('recruit', 4, 5), bot('recruit', 2, 6), bot('recruit', 5, 5), bot('recruit', 3, 4), bot('recruit', 4, 6), bot('recruit', 2, 5)];
  const strong = rateMatch(fresh({ perf: playerPerformance({ kills: 16, deaths: 3 }) }), lobby);
  assert.ok(strong.rating > RATING.START + 80, `strong: ${strong.rating}`);
  assert.ok(strong.rating - RATING.START <= RATING.MAX_STEP, 'never more than MAX_STEP a match');
  const weak = rateMatch(fresh({ perf: playerPerformance({ kills: 1, deaths: 14 }) }), lobby);
  assert.ok(weak.rating < RATING.START, `weak: ${weak.rating}`);
  const even = rateMatch({ rating: 1100, rd: RATING.MIN_RD, perf: playerPerformance({ kills: 5, deaths: 5 }) }, [bot('regular', 5, 5), bot('regular', 5, 5)]);
  assert.ok(Math.abs(even.rating - 1100) < 1, `even: ${even.rating}`);
});

test('rateMatch: certainty grows each rated match (rd shrinks to MIN_RD), and a sure rating moves less for the same match', () => {
  const lobby = [bot('regular', 4, 6), bot('regular', 5, 5)];
  const perf = playerPerformance({ kills: 12, deaths: 4 });
  const unsure = rateMatch({ rating: 1000, rd: 300, perf }, lobby);
  const sure = rateMatch({ rating: 1000, rd: RATING.MIN_RD, perf }, lobby);
  assert.ok(unsure.rd < 300);
  assert.equal(sure.rd, RATING.MIN_RD, 'never under MIN_RD');
  assert.ok(unsure.rating - 1000 > (sure.rating - 1000) * 2, `${unsure.rating} vs ${sure.rating}`);
  let rd = RATING.START_RD;
  for (let i = 0; i < 40; i++) rd = rateMatch({ rating: 1000, rd, perf }, lobby).rd;
  assert.equal(rd, RATING.MIN_RD);
});

test('rateMatch: with nobody else in the match nothing moves', () => {
  const me = fresh({ perf: 5 });
  assert.deepEqual(rateMatch(me, []), { rating: me.rating, rd: me.rd, delta: 0 });
});

test('inflateRd: time away makes a rating less sure (Glicko c), never past MAX_RD; no time, no change', () => {
  assert.equal(inflateRd(RATING.MIN_RD, 0), RATING.MIN_RD);
  assert.ok(inflateRd(RATING.MIN_RD, 30) > RATING.MIN_RD + 20);
  assert.equal(inflateRd(RATING.MIN_RD, 100000), RATING.MAX_RD);
  assert.equal(inflateRd(RATING.MIN_RD, -5), RATING.MIN_RD, 'a clock that went back changes nothing');
});

test('mergeRatings: a guest folding into an account carries its rating; between two, the surer one is kept (no blend)', () => {
  const account = { rating: RATING.START, rd: RATING.START_RD, rated: 0 };
  const guest = { rating: 1240, rd: 110, rated: 9 };
  assert.deepEqual(mergeRatings(account, guest), guest, 'a new account takes the guest rating');
  assert.deepEqual(mergeRatings(guest, { rating: RATING.START, rd: RATING.START_RD, rated: 0 }), guest, 'an unrated guest leaves the account as it was');
  assert.deepEqual(mergeRatings({ rating: 1000, rd: 100, rated: 20 }, { rating: 1400, rd: 200, rated: 4 }), { rating: 1000, rd: 100, rated: 20 }, 'the lower rd wins');
  assert.deepEqual(mergeRatings({ rating: 1000, rd: 150, rated: 3 }, { rating: 1400, rd: 150, rated: 6 }), { rating: 1400, rd: 150, rated: 6 }, 'equal rd: more rated matches');
  assert.ok(RATING.SEED_RD < RATING.START_RD * RATING.RD_DECAY, 'a migrated seed is surer than one rated match');
});

test('botMix / botDifficulty: new players get recruit bots only; the mix moves to regular then veteran as the humans rise', () => {
  const ids = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
  const tiers = (avg) => ids.map((id) => botDifficulty(id, avg));
  assert.deepEqual(new Set(tiers(RATING.START)), new Set(['recruit']), 'a brand-new player: recruits only');
  assert.deepEqual(new Set(tiers(BOT_RATING.recruit + BOT_EDGE)), new Set(['recruit']));
  assert.deepEqual(new Set(tiers(BOT_RATING.regular + BOT_EDGE)), new Set(['regular']));
  assert.deepEqual(new Set(tiers(BOT_RATING.veteran + BOT_EDGE)), new Set(['veteran']));
  assert.deepEqual(new Set(tiers(3000)), new Set(['veteran']));
  // Halfway between two marks: about half and half, per bot (the skill varies inside one match).
  const half = tiers((BOT_RATING.regular + BOT_RATING.veteran) / 2 + BOT_EDGE);
  const vets = half.filter((t) => t === 'veteran').length;
  assert.ok(vets >= 4 && vets <= 7, `veterans: ${vets} of ${half.length}`);
  assert.deepEqual(new Set(half), new Set(['regular', 'veteran']));
  const m = botMix(BOT_RATING.recruit + BOT_EDGE + (BOT_RATING.regular - BOT_RATING.recruit) * 0.25);
  assert.equal(m.low, 'recruit');
  assert.equal(m.high, 'regular');
  assert.ok(Math.abs(m.share - 0.25) < 1e-9);
  // A bot keeps its tier for a given average (stateless: the same id, the same answer).
  assert.equal(botDifficulty(7, 1250), botDifficulty(7, 1250));
  // Monotonic: a higher average never gives a bot an easier tier.
  const rank = { recruit: 0, regular: 1, veteran: 2 };
  for (const id of ids) {
    let last = -1;
    for (let r = 500; r <= 1800; r += 25) {
      const now = rank[botDifficulty(id, r)];
      assert.ok(now >= last, `bot ${id} at ${r}`);
      last = now;
    }
  }
});

test('meanRating: the known ratings only; none known is null', () => {
  assert.equal(meanRating([1000, 1200, null]), 1100);
  assert.equal(meanRating([null, undefined]), null);
  assert.equal(meanRating([]), null);
});

test('pickMatch: the closest average wins; within one BAND the busier match wins; a lone match is always taken; an unknown rating keeps the old most-humans rule', () => {
  assert.equal(pickMatch([], 1000), -1);
  assert.equal(pickMatch([{ avg: 2000, humans: 1 }], 700), 0, 'one match: join it, however far (never wait, never strand)');
  assert.equal(pickMatch([{ avg: 1500, humans: 5 }, { avg: 760, humans: 1 }], 700), 1, 'the closest, though it has fewer people');
  assert.equal(pickMatch([{ avg: 1040, humans: 1 }, { avg: 1010, humans: 3 }], 1000), 1, 'same band: the busier one');
  assert.equal(pickMatch([{ avg: 1040, humans: 2 }, { avg: 1010, humans: 2 }], 1000), 0, 'same band, same size: the first');
  assert.equal(pickMatch([{ avg: 900, humans: 1 }, { avg: 1300, humans: 4 }], null), 1, 'no rating known: most humans, as before');
  assert.equal(pickMatch([{ avg: null, humans: 6 }, { avg: 1180, humans: 1 }], 1100), 1, 'a match of unknown rating comes after a known close one');
  assert.equal(pickMatch([{ avg: null, humans: 2 }], 1100), 0, '…but is still taken when it is the only one');
  // Squad matches (6.1): a flagged match beats every closer-rated stranger match.
  assert.equal(pickMatch([{ avg: 760, humans: 5 }, { avg: 2000, humans: 1, squad: true }], 700), 1, 'a squad match over the closest');
  assert.equal(pickMatch([{ avg: 2000, humans: 1, squad: true }, { avg: 760, humans: 1, squad: true }], 700), 1, 'among squad matches, the rating decides');
  assert.equal(pickMatch([{ avg: 760, humans: 5 }, { avg: 2000, humans: 1, squad: false }], 700), 0, 'an unflagged match is a stranger');
});
