// Medal tuning (CONTRACT 6.4 Medals): plays whole bot-only matches in process (the real server Match,
// the real bots and shared simulation, a synthetic clock, no sockets), as tools/rise-rate.mjs does,
// and counts what every kill earned: each medal's rate per 100 kills, each life streak step's, the
// medals a player sees per minute, and how many rises an UNKNEELED kill accounts for (a rise from a
// drop is no kill, so it earns no medal).
//
//   node tools/medal-rate.mjs [--matches 6] [--modes rise,tdm,ffa] [--maps drydock,sandhaven,railyard]
//        [--tiers recruit,regular,veteran] [--bots 8] [--seed 1] [--json out.json] [--quiet]
//
// The thresholds are shared/constants.js's own (tune there, then run this). Runs at the lowest CPU
// priority: the live game may share the machine.

import { setPriority } from 'node:os';
import { writeFileSync } from 'node:fs';
import { initMaps, loadMap, availableMapIds } from '../shared/maps/index.js';
import * as constants from '../shared/constants.js';
import { botLoadout } from '../shared/loadouts.js';
import { medalIds } from '../shared/constants.js';
import { streakStep, medalTier } from '../shared/medals.js';
import * as bots from '../server/bots/index.js';
import { ensureNav } from '../server/bots/nav/cache.js';

const { TICK_MS, PHASE, TEAM, MEDALS, STREAKS } = constants;
const arg = (name, fallback) => {
  const at = process.argv.indexOf(`--${name}`);
  return at > 0 ? process.argv[at + 1] : fallback;
};
const MATCHES = Number(arg('matches', 6));
const BOTS = Number(arg('bots', 8));
const SEED = Number(arg('seed', 1));
const QUIET = process.argv.includes('--quiet');
const JSON_OUT = arg('json', '');
const MODES = arg('modes', 'rise,tdm,ffa').split(',').filter(Boolean);
const TIERS = arg('tiers', 'recruit,regular,veteran').split(',').filter(Boolean);
try {
  setPriority(19);
} catch {
  // not permitted: run at normal priority
}

await initMaps({ build: true });
const mapIds = (arg('maps', '') || 'drydock,sandhaven,railyard').split(',').filter((id) => availableMapIds().includes(id));
if (mapIds.length === 0) throw new Error('no maps');
const { Match } = await import('../server/match.js');

const blank = () => ({ kills: 0, minutes: 0, playerMinutes: 0, rises: 0, unkneeled: 0, medals: {}, steps: {}, perKill: { none: 0, some: 0 }, tiers: { common: 0, skill: 0, rare: 0 }, rareKills: 0, topRare: 0, topMinutes: 0, errors: 0 });

/** One whole match: its tallies. */
async function playOne(mode, mapId, tier, seed) {
  const mapDef = await loadMap(mapId);
  const settings = {
    mapId, mode, scoreLimit: constants.DEFAULT_SCORE_LIMIT[mode], timeLimit: constants.DEFAULT_TIME_LIMIT, botCount: BOTS, botDifficulty: tier, isPublic: false,
  };
  let time = 1000;
  const match = new Match(null, { mapDef, settings, seed, startTime: time, bots });
  const teams = constants.isTeamMode(mode);
  for (let i = 1; i <= BOTS; i++) {
    const team = teams ? (i % 2 === 1 ? TEAM.ALPHA : TEAM.BRAVO) : TEAM.NONE;
    match.addPlayer({ id: i, name: bots.BOT_NAMES[i - 1], team, isBot: true, loadout: botLoadout(i), conn: null, loaded: true });
  }
  ensureNav(match.world, mapDef);
  const t = blank();
  /** Rare medals and steps per killer: the top scorer's rate is what the best player of a lobby hears. */
  const rareBy = new Map();
  const emit = match.emit.bind(match);
  match.emit = (ev) => {
    if (ev.type === 'rise') t.rises++;
    if (ev.type === 'kill' && ev.killer && ev.killer !== ev.victim) {
      t.kills++;
      const ids = medalIds(ev.medals);
      const step = streakStep(ev.streak);
      if (step) ids.push(step.id);
      t.perKill[ids.length ? 'some' : 'none']++;
      if (ids.some((id) => medalTier(id) === 'rare')) t.rareKills++;
      rareBy.set(ev.killer, (rareBy.get(ev.killer) || 0) + ids.filter((id) => medalTier(id) === 'rare').length);
      for (const id of ids) {
        const bag = id.startsWith('streak_') ? t.steps : t.medals;
        bag[id] = (bag[id] || 0) + 1;
        t.tiers[medalTier(id)]++;
      }
      if (ev.medals & constants.MEDAL.UNKNEELED) t.unkneeled++;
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
  }
  t.minutes = (liveTicks * TICK_MS) / 60000;
  t.playerMinutes = t.minutes * BOTS;
  let top = null;
  for (const p of match.players.values()) if (!top || p.score.score > top.score.score) top = p;
  t.topRare = top ? rareBy.get(top.id) || 0 : 0;
  t.topMinutes = t.minutes;
  t.reason = match.result ? match.result.reason : 'unfinished';
  match.dispose();
  return t;
}

const add = (into, t) => {
  for (const k of ['kills', 'minutes', 'playerMinutes', 'rises', 'unkneeled', 'errors', 'rareKills', 'topRare', 'topMinutes']) into[k] += t[k];
  for (const k of Object.keys(t.medals)) into.medals[k] = (into.medals[k] || 0) + t.medals[k];
  for (const k of Object.keys(t.steps)) into.steps[k] = (into.steps[k] || 0) + t.steps[k];
  for (const k of Object.keys(t.tiers)) into.tiers[k] += t.tiers[k];
  into.perKill.none += t.perKill.none;
  into.perKill.some += t.perKill.some;
};

const byMode = {};
const total = blank();
const wall0 = Date.now();
for (const mode of MODES) {
  const sum = (byMode[mode] = blank());
  for (let m = 0; m < MATCHES; m++) {
    const mapId = mapIds[m % mapIds.length];
    const tier = TIERS[Math.floor(m / mapIds.length) % TIERS.length];
    const seed = (SEED * 7919 + m * 104729) >>> 0;
    const t0 = Date.now();
    const t = await playOne(mode, mapId, tier, seed);
    add(sum, t);
    add(total, t);
    if (!QUIET) {
      console.log(`${mode.padEnd(4)} #${String(m + 1).padStart(2)} ${mapId.padEnd(9)} ${tier.padEnd(8)} ${t.reason.padEnd(5)} ${t.minutes.toFixed(1).padStart(4)} min  kills ${String(t.kills).padStart(3)}  rises ${String(t.rises).padStart(3)} (unkneeled ${t.unkneeled})  (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
    }
  }
}

const per100 = (n, kills) => (kills ? (100 * n) / kills : 0);
function report(name, s) {
  const lines = [`\n== ${name}: ${s.kills} kills, ${s.minutes.toFixed(0)} live minutes (${(s.kills / Math.max(1, s.minutes)).toFixed(1)} kills/min)`];
  for (const m of MEDALS) lines.push(`  ${m.name.padEnd(14)} ${m.tier.padEnd(6)} ${per100(s.medals[m.id] || 0, s.kills).toFixed(2).padStart(6)} /100 kills  (${s.medals[m.id] || 0})`);
  for (const st of STREAKS) lines.push(`  ${String(st.streak).padStart(2)} ${st.name.padEnd(11)} ${st.tier.padEnd(6)} ${per100(s.steps[st.id] || 0, s.kills).toFixed(2).padStart(6)} /100 kills  (${s.steps[st.id] || 0})`);
  const all = s.tiers.common + s.tiers.skill + s.tiers.rare;
  lines.push(`  kills with any medal or step: ${(100 * s.perKill.some / Math.max(1, s.kills)).toFixed(0)}%`);
  lines.push(`  kills with a rare medal or step: ${(100 * s.rareKills / Math.max(1, s.kills)).toFixed(0)}%; the top scorer hears ${(s.topRare / Math.max(1e-9, s.topMinutes)).toFixed(2)} rare per minute`);
  lines.push(`  per player-minute: ${(all / Math.max(1e-9, s.playerMinutes)).toFixed(2)} medals (common ${(s.tiers.common / s.playerMinutes).toFixed(2)}, skill ${(s.tiers.skill / s.playerMinutes).toFixed(2)}, rare ${(s.tiers.rare / s.playerMinutes).toFixed(2)})`);
  if (s.rises) lines.push(`  rises ${s.rises}, of them by an UNKNEELED kill ${s.unkneeled} (${(100 * s.unkneeled / s.rises).toFixed(0)}%)`);
  console.log(lines.join('\n'));
}
for (const mode of MODES) report(mode, byMode[mode]);
if (MODES.length > 1) report('all', total);
console.log(`\nbrain errors ${total.errors}  wall ${((Date.now() - wall0) / 1000).toFixed(0)} s`);
if (JSON_OUT) writeFileSync(JSON_OUT, JSON.stringify({ byMode, total }, null, 2));
