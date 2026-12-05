// RISE tuning (CONTRACT 6.4, Rise): plays whole bot-only Rise matches in process (the real server
// Match, the real bots and shared simulation, a synthetic clock, no sockets) with the settings a
// Quick Play match uses (first to 50, 10 minutes, 8 bots), across the selectable maps and the
// three bot tiers, and reports how the downs ended: what share of them rose (the target is about
// 25-35%), were finished by hand, or bled out. A down still open when a match ends is left out of
// the denominator.
//
//   node tools/rise-rate.mjs [--matches 30] [--maps drydock,sandhaven,railyard]
//        [--tiers recruit,regular,veteran] [--bots 8] [--seed 1] [--json out.json] [--quiet] [--bounty-streak 5]
//
// MOST WANTED (6.4 "Bounty"): the bounty's tallies per match (how often one starts, who ends it and how, how
// long it is held, and how the holder's own downs end); --bounty-streak sets the threshold (0 = no bounty: the
// same seeds with and without it, for an A/B of the rise rate).
//        [--tiers recruit,regular,veteran] [--bots 8] [--seed 1] [--json out.json] [--quiet] [--downs downs.json]
//   node tools/rise-rate.mjs --guided [--matches 60] [--newcomer recruit] [--seed 1] [--json out.json]
//
// --guided (firstmin-2): a newcomer's guided first match instead (Match guided and matchmade: every bot a
// recruit, on the default map, Drydock), whose player 1 (Alpha) stands in for the newcomer: a bot brain of
// the --newcomer tier, flagged as the match's human newcomer (MatchPlayer.newcomer, as a guided match flags
// its human). Each match stops once that player's first down has ended (rose, finished or bled out): one
// sample a match, its first-down rise rate reported with n. A stand-in, not a person: read it as a
// before / after on the same seeds, not as what a newcomer will see. --passive: the stand-in freezes once
// down (no brain from its first down: a lost first-timer who never shoots back); the summary gives how long
// a first down that ended in a death was spent on the knees (mean and median).
//
// --downs: every resolved down of the run as JSON ({map, tier, x, z, by: [x, z] of whoever dropped it,
// outcome rose|finished|bled, and for a rise the [x, z] of the player the downed one dropped to rise}),
// for a heat map of where a map's downs end each way.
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
const GUIDED = process.argv.includes('--guided');
const NEWCOMER = arg('newcomer', 'recruit');
const PASSIVE = process.argv.includes('--passive');
const BOUNTY_STREAK = Number(arg('bounty-streak', constants.BOUNTY.STREAK));
const DOWNS_OUT = arg('downs', '');
// --occupancy: where the living bots are, sampled each second of play, as shares of 4 m x 4 m cells
// (written into the --json summary as occupancy: {["x,z"]: share}) and, for Cordon, its lanes.
const OCCUPANCY = process.argv.includes('--occupancy');
/** --occupancy: samples per 4 m cell, keyed "cx,cz" (the cell's west / north edge). */
const occupancy = new Map();
let occupancySamples = 0;
/** --occupancy: what the bots are doing (errand) and where their goal is (Cordon's lanes), per sample. */
const errandGoals = new Map();
const ERRANDS = ['none', 'push', 'patrol', 'hold', 'hunt', 'check', 'cover', 'peek', 'tag'];
const cordonLane = (x, z) => (Math.abs(x) >= 37 ? 'gates' : z < -23 ? 'alley' : z < -12 ? 'north row' : z < 6 ? 'street' : z < 16 ? 'south row' : 'car park');
/** --downs: every down of the run, see the header. */
const downLog = [];
try {
  setPriority(19);
} catch {
  // not permitted: run at normal priority
}

const tuned = { ...constants.RISE };

await initMaps({ build: true });
const mapIds = (arg('maps', '') || (GUIDED ? 'drydock' : 'drydock,sandhaven,railyard')).split(',').filter((id) => availableMapIds().includes(id));
if (mapIds.length === 0) throw new Error('no maps');

const { Match } = await import('../server/match.js');
const { IDLE_BRAIN } = await import('../server/botApi.js');

/** --guided: one guided match until the stand-in's first down has ended. @returns {Promise<{outcome: string, downAt: number, endAt: number, by: string}>} */
async function playGuided(mapId, seed) {
  const mapDef = await loadMap(mapId);
  const settings = { mapId, mode: 'rise', scoreLimit: constants.DEFAULT_SCORE_LIMIT.rise, timeLimit: constants.DEFAULT_TIME_LIMIT, botCount: BOTS, botDifficulty: 'recruit', isPublic: false };
  let time = 1000;
  const match = new Match(null, { mapDef, settings, seed, startTime: time, bots, matchmade: true, guided: true });
  for (let i = 1; i <= BOTS; i++) {
    const p = match.addPlayer({ id: i, name: bots.BOT_NAMES[i - 1], team: i % 2 === 1 ? TEAM.ALPHA : TEAM.BRAVO, isBot: true, loadout: botLoadout(i), conn: null, loaded: true });
    if (i === 1) {
      p.newcomer = true;
      if (NEWCOMER !== p.botDifficulty) {
        p.botDifficulty = NEWCOMER;
        p.brain = bots.createBotBrain(match.api, p.id, NEWCOMER);
      }
    }
  }
  ensureNav(match.world, mapDef);
  const r = { outcome: 'none', downAt: 0, endAt: 0, by: '' };
  let down = false;
  const standIn = match.players.get(1);
  const emit = match.emit.bind(match);
  match.emit = (ev) => {
    if (r.outcome === 'none') {
      if (ev.type === 'down' && ev.id === 1 && !down) {
        down = true;
        r.downAt = match.time;
        r.by = ev.by === 1 ? 'self' : 'enemy';
        if (PASSIVE) standIn.brain = IDLE_BRAIN;
      } else if (down && ev.type === 'rise' && ev.id === 1) r.outcome = 'rose';
      else if (down && ev.type === 'finish' && ev.id === 1) r.outcome = ev.bleed ? 'bled' : 'finished';
      if (r.outcome !== 'none') r.endAt = match.time;
    }
    emit(ev);
  };
  let guard = Math.round(((settings.timeLimit + 1) * 60000 + 20000) / TICK_MS);
  while (!match.ended && match.phase !== PHASE.POST && r.outcome === 'none' && guard-- > 0) {
    time += TICK_MS;
    match.step(time);
  }
  match.dispose();
  return r;
}

if (GUIDED) {
  const rows = [];
  const wall0 = Date.now();
  for (let m = 0; m < MATCHES; m++) {
    const mapId = mapIds[m % mapIds.length];
    const seed = (SEED * 7919 + m * 104729) >>> 0;
    const r = await playGuided(mapId, seed);
    rows.push({ match: m + 1, map: mapId, seed, ...r });
    if (!QUIET) console.log(`#${String(m + 1).padStart(2)} ${mapId.padEnd(9)} seed ${seed}  first down at ${((r.downAt - 1000) / 1000).toFixed(0).padStart(4)} s by ${r.by.padEnd(5)}  ${r.outcome}${r.endAt ? ` after ${((r.endAt - r.downAt) / 1000).toFixed(1)} s` : ''}`);
  }
  const done = rows.filter((r) => r.outcome !== 'none');
  const count = (o) => done.filter((r) => r.outcome === o).length;
  const died = done.filter((r) => r.outcome !== 'rose').map((r) => (r.endAt - r.downAt) / 1000).sort((a, b) => a - b);
  const kneesMean = died.length ? died.reduce((a, b) => a + b, 0) / died.length : 0;
  const kneesMedian = died.length ? died[Math.floor(died.length / 2)] : 0;
  const summary = { guided: true, passive: PASSIVE, kneesMean, kneesMedian, newcomer: NEWCOMER, matches: MATCHES, maps: mapIds, seed: SEED, resolved: done.length, rose: count('rose'), finished: count('finished'), bled: count('bled'), riseRate: done.length ? count('rose') / done.length : 0, wallSeconds: (Date.now() - wall0) / 1000 };
  console.log(`\nguided first downs (stand-in: ${NEWCOMER}${PASSIVE ? ', passive once down' : ''}): ${done.length} of ${MATCHES} ended: rose ${summary.rose} (${(100 * summary.riseRate).toFixed(1)}%)  finished ${summary.finished}  bled out ${summary.bled} (${((100 * summary.bled) / Math.max(1, done.length)).toFixed(1)}%)  on the knees before dying: mean ${kneesMean.toFixed(2)} s, median ${kneesMedian.toFixed(2)} s  wall ${summary.wallSeconds.toFixed(0)} s`);
  if (JSON_OUT) writeFileSync(JSON_OUT, JSON.stringify({ summary, rows }, null, 2));
  process.exit(0);
}

/** One whole match: returns its tallies. */
async function playOne(mapId, tier, seed) {
  const mapDef = await loadMap(mapId);
  const settings = { mapId, mode: 'rise', scoreLimit: constants.DEFAULT_SCORE_LIMIT.rise, timeLimit: constants.DEFAULT_TIME_LIMIT, botCount: BOTS, botDifficulty: tier, isPublic: false };
  let time = 1000;
  const match = new Match(null, { mapDef, settings, seed, startTime: time, bots, bountyStreak: BOUNTY_STREAK });
  for (let i = 1; i <= BOTS; i++) {
    match.addPlayer({ id: i, name: bots.BOT_NAMES[i - 1], team: i % 2 === 1 ? TEAM.ALPHA : TEAM.BRAVO, isBot: true, loadout: botLoadout(i), conn: null, loaded: true });
  }
  ensureNav(match.world, mapDef);
  const t = {
    downs: 0, rises: 0, finishes: 0, bleeds: 0, kills: 0, errors: 0, minutes: 0, scores: [0, 0], open: 0, downedShots: 0, downsThatFired: 0, downedHits: 0,
    // MOST WANTED: bounties taken, ended by an elimination (paid) or otherwise (overtaken, unpaid, the end), ms held;
    // the holder's own downs and how they ended.
    bounties: 0, bountyPaid: 0, bountyOvertaken: 0, bountyUnpaid: 0, bountyAtEnd: 0, bountyHeldMs: 0, wantedDowns: 0, wantedRises: 0, wantedFinished: 0, wantedBled: 0,
  };
  let holder = 0;
  let heldFrom = 0;
  const wantedDown = new Set();
  const downedNow = new Set();
  const firedThisDown = new Set();
  /** --downs: the open down of each player id. */
  const openDown = new Map();
  const at = (id) => {
    const p = match.players.get(id);
    return p && p.state ? [Math.round(p.state.x * 10) / 10, Math.round(p.state.z * 10) / 10] : null;
  };
  const emit = match.emit.bind(match);
  match.emit = (ev) => {
    if (DOWNS_OUT && (ev.type === 'rise' || ev.type === 'finish') && openDown.has(ev.id)) {
      const d = openDown.get(ev.id);
      openDown.delete(ev.id);
      d.outcome = ev.type === 'rise' ? 'rose' : ev.bleed ? 'bled' : 'finished';
      if (ev.type === 'rise') d.target = at(ev.by);
      downLog.push(d);
    }
    if (ev.type === 'down') {
      t.downs++;
      downedNow.add(ev.id);
      firedThisDown.delete(ev.id);
      if (ev.id === holder) {
        t.wantedDowns++;
        wantedDown.add(ev.id);
      }
    } else if (ev.type === 'bounty') {
      if (ev.prev) {
        t.bountyHeldMs += match.time - heldFrom;
        if (ev.by) t.bountyPaid++;
        else if (ev.id) t.bountyOvertaken++;
        else if (match.phase === PHASE.POST) t.bountyAtEnd++;
        else t.bountyUnpaid++;
      }
      if (ev.id) {
        t.bounties++;
        heldFrom = match.time;
      }
      holder = ev.id;
      if (DOWNS_OUT) {
        const p = at(ev.id);
        if (p) openDown.set(ev.id, { map: mapId, tier, x: p[0], z: p[1], by: ev.by && ev.by !== ev.id ? at(ev.by) : null });
      }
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
      if (wantedDown.delete(ev.id)) t.wantedRises++;
    } else if (ev.type === 'finish') {
      if (ev.bleed) t.bleeds++;
      else t.finishes++;
      downedNow.delete(ev.id);
      if (wantedDown.delete(ev.id)) {
        if (ev.bleed) t.wantedBled++;
        else t.wantedFinished++;
      }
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
    if (match.phase === PHASE.LIVE) liveTicks++;
    if (OCCUPANCY && match.phase === PHASE.LIVE && liveTicks % Math.round(1000 / TICK_MS) === 0) {
      for (const p of match.players.values()) {
        if (!p.hasEntity || !p.state.alive) continue;
        const key = `${Math.floor(p.state.x / 4) * 4},${Math.floor(p.state.z / 4) * 4}`;
        occupancy.set(key, (occupancy.get(key) || 0) + 1);
        occupancySamples++;
        const bot = p.brain && p.brain.bot;
        if (bot && mapId === 'cordon') {
          const k = `${ERRANDS[bot.errand] || bot.errand} -> ${bot.goalNode >= 0 ? cordonLane(bot.goalX, bot.goalZ) : 'none'}`;
          errandGoals.set(k, (errandGoals.get(k) || 0) + 1);
        }
      }
    }
  }
  t.open = downedNow.size;
  if (holder) t.bountyHeldMs += match.time - heldFrom;
  t.minutes = (liveTicks * TICK_MS) / 60000;
  t.scores = [match.teamScores[0], match.teamScores[1]];
  t.reason = match.result ? match.result.reason : 'unfinished';
  match.dispose();
  return t;
}

const rows = [];
const total = {
  downs: 0, rises: 0, finishes: 0, bleeds: 0, kills: 0, open: 0, errors: 0, minutes: 0, downedShots: 0, downsThatFired: 0, downedHits: 0,
  bounties: 0, bountyPaid: 0, bountyOvertaken: 0, bountyUnpaid: 0, bountyAtEnd: 0, bountyHeldMs: 0, wantedDowns: 0, wantedRises: 0, wantedFinished: 0, wantedBled: 0,
};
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
        `bleeds ${String(t.bleeds).padStart(3)}  open ${t.open}  fired ${t.downsThatFired} (${t.downedShots} shots, ${t.downedHits} hits)  rate ${(100 * (resolved ? t.rises / resolved : 0)).toFixed(1)}%  ` +
        `bounties ${t.bounties} (paid ${t.bountyPaid})  (${((Date.now() - t0) / 1000).toFixed(0)} s)`,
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
  bountyStreak: BOUNTY_STREAK,
  bounty: {
    perMatch: total.bounties / Math.max(1, MATCHES),
    paid: total.bountyPaid, overtaken: total.bountyOvertaken, unpaid: total.bountyUnpaid, atEnd: total.bountyAtEnd,
    meanHeldS: total.bounties ? total.bountyHeldMs / 1000 / total.bounties : 0,
    holderDowns: total.wantedDowns, holderRises: total.wantedRises, holderFinished: total.wantedFinished, holderBled: total.wantedBled,
    holderRiseRate: total.wantedRises + total.wantedFinished + total.wantedBled ? total.wantedRises / (total.wantedRises + total.wantedFinished + total.wantedBled) : 0,
  },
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
{
  const b = summary.bounty;
  console.log(
    `bounty (streak ${BOUNTY_STREAK || 'off'}): ${total.bounties} taken (${b.perMatch.toFixed(2)} a match), held ${b.meanHeldS.toFixed(1)} s on average; ` +
      `ended paid ${b.paid}, overtaken ${b.overtaken}, unpaid ${b.unpaid}, at the end ${b.atEnd}; the holder's downs ${b.holderDowns}: ` +
      `rose ${b.holderRises}, finished ${b.holderFinished}, bled out ${b.holderBled} (rise rate ${(100 * b.holderRiseRate).toFixed(1)}%)`,
  );
if (OCCUPANCY && occupancySamples > 0) {
  summary.occupancy = Object.fromEntries([...occupancy].map(([k, n]) => [k, Math.round((n / occupancySamples) * 1e5) / 1e5]));
  if (mapIds.length === 1 && mapIds[0] === 'cordon') {
    // Cordon's lanes by z (CONTRACT maps: alley -31..-23, street -12..6, car park 16..32), the gate yards by x.
    const lane = (x, z) => (Math.abs(x) >= 37 ? 'gates' : z < -23 ? 'alley' : z < -12 ? 'north row' : z < 6 ? 'street' : z < 16 ? 'south row' : 'car park');
    const share = {};
    for (const [k, n] of occupancy) {
      const [x, z] = k.split(',').map(Number);
      const l = lane(x + 2, z + 2);
      share[l] = (share[l] || 0) + n / occupancySamples;
    }
    summary.lanes = share;
    console.log(`occupancy: ${Object.entries(share).map(([k, v]) => `${k} ${(100 * v).toFixed(1)}%`).join('  ')}`);
    const eg = [...errandGoals].sort((a, b) => b[1] - a[1]).slice(0, 24);
    console.log(`errand -> goal lane: ${eg.map(([k, n]) => `${k} ${((100 * n) / occupancySamples).toFixed(1)}%`).join(' | ')}`);
  }
}
if (JSON_OUT) writeFileSync(JSON_OUT, JSON.stringify({ summary, rows }, null, 2));
if (DOWNS_OUT) writeFileSync(DOWNS_OUT, JSON.stringify(downLog));
