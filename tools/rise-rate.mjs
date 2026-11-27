// RISE tuning (CONTRACT 6.4, Rise): plays whole bot-only Rise matches in process (the real server
// Match, the real bots and shared simulation, a synthetic clock, no sockets) with the settings a
// Quick Play match uses (first to 50, 10 minutes, 8 bots), across the selectable maps and the
// three bot tiers, and reports how the downs ended: what share of them rose (the target is about
// 25-35%), were finished by hand, or bled out. A down still open when a match ends is left out of
// the denominator.
//
//   node tools/rise-rate.mjs [--matches 30] [--maps drydock,sandhaven,railyard]
//        [--tiers recruit,regular,veteran] [--bots 8] [--seed 1] [--json out.json] [--quiet]
//
// The RISE values are shared/constants.js's own (tune there, then run this). Runs at the lowest CPU
// priority: the live game may share the machine.

import { setPriority } from 'node:os';
import { writeFileSync } from 'node:fs';
import { initMaps, loadMap, availableMapIds } from '../shared/maps/index.js';
import * as constants from '../shared/constants.js';
import { botLoadout } from '../shared/loadouts.js';
import * as bots from '../server/bots/index.js';
import { ensureNav } from '../server/bots/nav/cache.js';

const { TICK_MS, PHASE, TEAM } = constants;
const arg = (name, fallback) => {
  const at = process.argv.indexOf(`--${name}`);
  return at > 0 ? process.argv[at + 1] : fallback;
};
const MATCHES = Number(arg('matches', 30));
const BOTS = Number(arg('bots', 8));
const SEED = Number(arg('seed', 1));
const QUIET = process.argv.includes('--quiet');
const JSON_OUT = arg('json', '');
const TIERS = arg('tiers', 'recruit,regular,veteran').split(',').filter(Boolean);
try {
  setPriority(19);
} catch {
  // not permitted: run at normal priority
}

const tuned = { ...constants.RISE };

await initMaps({ build: true });
const mapIds = (arg('maps', '') || 'drydock,sandhaven,railyard').split(',').filter((id) => availableMapIds().includes(id));
if (mapIds.length === 0) throw new Error('no maps');

const { Match } = await import('../server/match.js');

/** One whole match: returns its tallies. */
async function playOne(mapId, tier, seed) {
  const mapDef = await loadMap(mapId);
  const settings = { mapId, mode: 'rise', scoreLimit: constants.DEFAULT_SCORE_LIMIT.rise, timeLimit: constants.DEFAULT_TIME_LIMIT, botCount: BOTS, botDifficulty: tier, isPublic: false };
  let time = 1000;
  const match = new Match(null, { mapDef, settings, seed, startTime: time, bots });
  for (let i = 1; i <= BOTS; i++) {
    match.addPlayer({ id: i, name: bots.BOT_NAMES[i - 1], team: i % 2 === 1 ? TEAM.ALPHA : TEAM.BRAVO, isBot: true, loadout: botLoadout(i), conn: null, loaded: true });
  }
  ensureNav(match.world, mapDef);
  const t = { downs: 0, rises: 0, finishes: 0, bleeds: 0, kills: 0, errors: 0, minutes: 0, scores: [0, 0], open: 0, downedShots: 0, downsThatFired: 0, downedHits: 0, firstFireMs: -1, firstHitMs: -1 };
  const downedNow = new Set();
  const firedThisDown = new Set();
  // bots-3: the pace guard: how long after the pre-round the first shot and the first hit come.
  let liveAt = -1;
  const emit = match.emit.bind(match);
  match.emit = (ev) => {
    if (match.phase === PHASE.LIVE && liveAt >= 0) {
      if (ev.type === 'fire' && t.firstFireMs < 0) t.firstFireMs = match.time - liveAt;
      if (ev.type === 'hit' && t.firstHitMs < 0 && ev.attacker !== ev.victim) t.firstHitMs = match.time - liveAt;
    }
    if (ev.type === 'down') {
      t.downs++;
      downedNow.add(ev.id);
      firedThisDown.delete(ev.id);
    } else if (ev.type === 'fire') {
      if (downedNow.has(ev.id)) {
        t.downedShots++;
        if (!firedThisDown.has(ev.id)) {
          firedThisDown.add(ev.id);
          t.downsThatFired++;
        }
      }
    } else if (ev.type === 'hit') {
      if (downedNow.has(ev.attacker) && ev.attacker !== ev.victim) t.downedHits++;
    } else if (ev.type === 'rise') {
      t.rises++;
      downedNow.delete(ev.id);
    } else if (ev.type === 'finish') {
      if (ev.bleed) t.bleeds++;
      else t.finishes++;
      downedNow.delete(ev.id);
    } else if (ev.type === 'kill') {
      t.kills++;
    }
    emit(ev);
  };
  match.brainFailed = (p, err) => {
    t.errors++;
    if (t.errors === 1) console.error(`brain ${p.id}: ${(err && err.stack) || err}`);
    p.brain = { think: () => ({ buttons: 0, yaw: 0, pitch: 0, slot: 0 }), onEvent() {}, dispose() {} };
  };
  let guard = Math.round(((settings.timeLimit + 1) * 60000 + 20000) / TICK_MS);
  let liveTicks = 0;
  while (!match.ended && match.phase !== PHASE.POST && guard-- > 0) {
    time += TICK_MS;
    match.step(time);
    if (match.phase === PHASE.LIVE) {
      if (liveAt < 0) liveAt = match.time;
      liveTicks++;
    }
  }
  t.open = downedNow.size;
  t.minutes = (liveTicks * TICK_MS) / 60000;
  t.scores = [match.teamScores[0], match.teamScores[1]];
  t.reason = match.result ? match.result.reason : 'unfinished';
  match.dispose();
  return t;
}

const rows = [];
const total = { downs: 0, rises: 0, finishes: 0, bleeds: 0, kills: 0, open: 0, errors: 0, minutes: 0, downedShots: 0, downsThatFired: 0, downedHits: 0 };
const wall0 = Date.now();
for (let m = 0; m < MATCHES; m++) {
  const mapId = mapIds[m % mapIds.length];
  const tier = TIERS[Math.floor(m / mapIds.length) % TIERS.length];
  const seed = (SEED * 7919 + m * 104729) >>> 0;
  const t0 = Date.now();
  const t = await playOne(mapId, tier, seed);
  for (const k of Object.keys(total)) total[k] += t[k];
  const resolved = t.rises + t.finishes + t.bleeds;
  rows.push({ match: m + 1, map: mapId, tier, ...t, rate: resolved ? t.rises / resolved : 0 });
  if (!QUIET) {
    console.log(
      `#${String(m + 1).padStart(2)} ${mapId.padEnd(9)} ${tier.padEnd(8)} ${t.scores.join('-').padStart(5)} ${t.reason.padEnd(5)} ` +
        `${t.minutes.toFixed(1).padStart(4)} min  downs ${String(t.downs).padStart(3)}  rises ${String(t.rises).padStart(3)}  finishes ${String(t.finishes).padStart(3)}  ` +
        `bleeds ${String(t.bleeds).padStart(3)}  open ${t.open}  fired ${t.downsThatFired} (${t.downedShots} shots, ${t.downedHits} hits)  rate ${(100 * (resolved ? t.rises / resolved : 0)).toFixed(1)}%  (${((Date.now() - t0) / 1000).toFixed(0)} s)`,
    );
  }
}
const resolved = total.rises + total.finishes + total.bleeds;
const summary = {
  rise: tuned,
  matches: MATCHES,
  maps: mapIds,
  tiers: TIERS,
  bots: BOTS,
  downs: total.downs,
  resolved,
  open: total.open,
  rises: total.rises,
  finishes: total.finishes,
  bleeds: total.bleeds,
  kills: total.kills,
  errors: total.errors,
  riseRate: resolved ? total.rises / resolved : 0,
  finishRate: resolved ? total.finishes / resolved : 0,
  bleedRate: resolved ? total.bleeds / resolved : 0,
  minutes: total.minutes,
  wallSeconds: (Date.now() - wall0) / 1000,
};
// The spread of the per-match rate, for a sense of how steady the total is.
const rates = rows.filter((r) => r.rises + r.finishes + r.bleeds > 0).map((r) => r.rate);
const mean = rates.reduce((a, b) => a + b, 0) / Math.max(1, rates.length);
summary.matchRateSd = Math.sqrt(rates.reduce((a, b) => a + (b - mean) * (b - mean), 0) / Math.max(1, rates.length - 1));
console.log(
  `\nRISE ${JSON.stringify(tuned)}\n${MATCHES} matches, ${summary.minutes.toFixed(0)} live minutes: ${summary.downs} downs, ${resolved} resolved (${summary.open} open at match end)\n` +
    `rose ${(100 * summary.riseRate).toFixed(1)}%  finished ${(100 * summary.finishRate).toFixed(1)}%  bled out ${(100 * summary.bleedRate).toFixed(1)}%  ` +
    `(per-match sd ${(100 * summary.matchRateSd).toFixed(1)} pts)
downs that fired back ${total.downsThatFired} of ${total.downs}, ${total.downedShots} shots, ${total.downedHits} hits from the knees.`
    + `  brain errors ${summary.errors}  wall ${summary.wallSeconds.toFixed(0)} s`,
);
// By bot tier: the mixed figure hides a wide spread (recruits rarely get a kill from the knees).
const tiers = {};
for (const r of rows) {
  const t = (tiers[r.tier] ||= { rises: 0, resolved: 0 });
  t.rises += r.rises;
  t.resolved += r.rises + r.finishes + r.bleeds;
}
summary.byTier = Object.fromEntries(Object.entries(tiers).map(([k, t]) => [k, t.resolved ? t.rises / t.resolved : 0]));
console.log(`by tier: ${Object.entries(summary.byTier).map(([k, v]) => `${k} ${(100 * v).toFixed(1)}%`).join('  ')}`);
// The pace guard (bots-3): the median match's first shot and first hit after the pre-round.
const median = (a) => {
  const s = a.filter((x) => x >= 0).sort((x, y) => x - y);
  return s.length ? s[Math.floor(s.length / 2)] : NaN;
};
summary.firstFireMs = median(rows.map((r) => r.firstFireMs));
summary.firstHitMs = median(rows.map((r) => r.firstHitMs));
console.log(`first contact after the pre-round (median of matches): first shot ${(summary.firstFireMs / 1000).toFixed(1)} s, first hit ${(summary.firstHitMs / 1000).toFixed(1)} s`);
if (JSON_OUT) writeFileSync(JSON_OUT, JSON.stringify({ summary, rows }, null, 2));
