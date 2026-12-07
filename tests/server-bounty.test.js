// MOST WANTED (CONTRACT 6.4 "Bounty"): a life streak of BOUNTY.STREAK marks one player at a time (the highest
// streak; a tie to whoever reached it first), ending it pays SCORE.BOUNTY and a `bounties` (XP) to whoever the
// elimination credits, and it clears on any death, a leave and the match's end. RISE: a drop is no death (the
// downed holder keeps it), a finish pays the finisher, a bleed-out the dropper, a rise keeps it. Kills are
// fabricated with applyDamage on a live in-process match.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../server/testkit.js';
import { applyDamage } from '../server/combat.js';
import { initMaps, loadMap } from '../shared/maps/index.js';
import { PHASE, ZONE, SCORE, BOUNTY, PREROUND_MS, SPAWN_PROTECTION, TEAM, RISE } from '../shared/constants.js';
import { EVENT_CODES, packEvent, unpackEvent } from '../shared/protocol.js';
import { scoreMatch, XP, BOTS_ONLY_XP_FACTOR } from '../server/accounts/rules.js';
import { Senses, WANTED_PULL } from '../server/bots/senses.js';
import { Match } from '../server/match.js';

before(async () => {
  await initMaps({ build: true });
});

const LIVE_AFTER = PREROUND_MS / 1000 + SPAWN_PROTECTION + 0.3;

function live(opts = {}) {
  const h = createHarness({ humans: 4, ...opts, settings: { timeLimit: 10, ...opts.settings } });
  h.run(LIVE_AFTER);
  assert.equal(h.match.phase, PHASE.LIVE);
  return h;
}

/** MatchPlayers: [a, ...] by client order, and a's enemies and mates. */
function roster(h) {
  const all = h.clients.map((c) => h.player(c));
  const a = all[0];
  return { all, a, foes: all.filter((p) => p.state.team !== a.state.team || a.state.team === TEAM.NONE && p !== a), mates: all.filter((p) => p !== a && p.state.team === a.state.team) };
}

/** Events of `types` emitted while `fn` runs (a snapshot empties match.events: the emit is watched instead). */
function watch(match, fn, types = ['bounty']) {
  const out = [];
  const emit = match.emit;
  match.emit = (ev) => {
    if (types.includes(ev.type)) out.push(ev);
    emit.call(match, ev);
  };
  try {
    fn();
  } finally {
    match.emit = emit;
  }
  return out;
}
const bounties = (match, fn) => watch(match, fn);

/** `killer` eliminates `victim` (a headshot past any health: no drop in RISE). The victim is ready to die again at once. */
function kill(match, killer, victim, { cause = 'kr7', zone = ZONE.HEAD } = {}) {
  const v = victim.state;
  v.spawnProt = 0;
  if (!v.alive) {
    v.alive = true;
    v.health = 100;
  }
  const k = killer ? killer.state : v;
  applyDamage(match, victim, killer ? killer.id : 0, 500, cause, zone, v.x, v.y + 1.6, v.z, k.x, k.y + 1.6, k.z);
  assert.equal(v.alive, false, 'the victim died');
}

/** Raise `p`'s life streak by `n` real kills on `victim`. */
function streak(match, p, victim, n) {
  for (let i = 0; i < n; i++) kill(match, p, victim);
}

test('the bounty is on the wire: event 22 with its four fields, and on MatchInfo', () => {
  assert.equal(EVENT_CODES.bounty, 22);
  const ev = { type: 'bounty', id: 3, prev: 5, by: 7, score: SCORE.BOUNTY, tick: 40 };
  const back = unpackEvent(packEvent(ev, 41), 41, 1000);
  assert.deepEqual({ type: back.type, id: back.id, prev: back.prev, by: back.by, score: back.score }, { type: 'bounty', id: 3, prev: 5, by: 7, score: 150 });
  assert.equal(BOUNTY.STREAK, 5);
  assert.equal(SCORE.BOUNTY, 150);
  const h = live();
  assert.equal(h.match.getInfo().bounty, 0);
});

test('threshold: four kills are no bounty, the fifth in one life marks the killer (and late joiners read it on matchStart)', () => {
  const h = live();
  const { a, foes } = roster(h);
  const m = h.match;
  assert.deepEqual(bounties(m, () => streak(m, a, foes[0], BOUNTY.STREAK - 1)), []);
  assert.equal(m.bounty, 0);
  const evs = bounties(m, () => kill(m, a, foes[0]));
  assert.equal(evs.length, 1);
  assert.deepEqual({ id: evs[0].id, prev: evs[0].prev, by: evs[0].by, score: evs[0].score }, { id: a.id, prev: 0, by: 0, score: 0 });
  assert.equal(m.bounty, a.id);
  assert.equal(a.wanted, true);
  // The kill's own line goes first, then the bounty (the killfeed's order).
  const at = m.events.length;
  kill(m, a, foes[0]);
  assert.deepEqual(m.events.slice(at).map((e) => e.type).filter((t) => t === 'kill' || t === 'bounty'), ['kill']);
  assert.equal(m.bounty, a.id, 'more kills keep it: no event');
  assert.equal(m.getInfo().bounty, a.id);
  // A player joining now is told in its matchStart.
  h.run(0.1);
  const late = h.join('Late Comer');
  assert.equal(late.match.bounty, a.id);
});

test('tie: the first to reach a streak keeps the bounty; only a higher streak takes it', () => {
  const h = live({ humans: 6, settings: { mode: 'ffa' } });
  const [a, b, c] = h.clients.map((x) => h.player(x));
  const m = h.match;
  streak(m, a, c, BOUNTY.STREAK);
  assert.equal(m.bounty, a.id);
  // b reaches the same streak later: a keeps it.
  assert.deepEqual(bounties(m, () => streak(m, b, c, BOUNTY.STREAK)), []);
  assert.equal(m.bounty, a.id);
  // b goes one higher: b takes it, a's bounty ends unpaid.
  const evs = bounties(m, () => kill(m, b, c));
  assert.deepEqual(evs.map((e) => [e.id, e.prev, e.by, e.score]), [[b.id, a.id, 0, 0]]);
  assert.equal(a.wanted, false);
  assert.equal(b.wanted, true);
  // a draws level again: b reached it first, b keeps it.
  assert.deepEqual(bounties(m, () => kill(m, a, c)), []);
  assert.equal(m.bounty, b.id);
});

test('payout: the holder\'s killer gets SCORE.BOUNTY on its own score and one bounty; the side\'s score counts the rounds won', () => {
  const h = live();
  const { a, foes } = roster(h);
  const m = h.match;
  streak(m, a, foes[0], BOUNTY.STREAK);
  const killer = foes[1];
  const before = { score: killer.score.score, team: m.teamScores[killer.state.team - 1], round: killer.roundScore };
  const at = m.events.length;
  kill(m, killer, a, { zone: ZONE.TORSO });
  const evs = m.events.slice(at).filter((e) => e.type === 'kill' || e.type === 'bounty');
  assert.deepEqual(evs.map((e) => e.type), ['kill', 'bounty'], 'the kill line, then the bounty line');
  assert.deepEqual([evs[1].id, evs[1].prev, evs[1].by, evs[1].score], [0, a.id, killer.id, SCORE.BOUNTY]);
  assert.equal(killer.score.score - before.score, SCORE.KILL + SCORE.BOUNTY);
  assert.equal(killer.bounties, 1);
  // The side's score counts the rounds it has won (6.8): a kill is the round's score, so it
  // moves the killer's round score and nothing on the board the header shows.
  assert.equal(killer.roundScore - before.round, 1, 'the kill is the score of the round in play');
  assert.equal(m.teamScores[killer.state.team - 1] - before.team, 0, 'and the side\'s score counts the rounds won: none is over');
  assert.equal(m.bounty, 0);
  assert.equal(a.wanted, false);
  assert.equal(a.score.streak, 0);
});

test('a death nobody is credited with (fall, kill plane, own grenade) clears the bounty unpaid', () => {
  for (const how of ['fall', 'world', 'self']) {
    const h = live();
    const { a, foes } = roster(h);
    const m = h.match;
    streak(m, a, foes[0], BOUNTY.STREAK);
    const scores = foes.map((p) => p.score.score);
    const evs = bounties(m, () => (how === 'self' ? kill(m, a, a, { cause: 'frag', zone: ZONE.TORSO }) : kill(m, null, a, { cause: how, zone: ZONE.TORSO })));
    assert.deepEqual(evs.map((e) => [e.id, e.prev, e.by, e.score]), [[0, a.id, 0, 0]], how);
    assert.deepEqual(foes.map((p) => p.score.score), scores, `${how}: nobody is paid`);
    assert.equal(m.bounty, 0);
  }
});

test('succession: when the holder falls, the next best streak at the threshold takes it in the same event', () => {
  const h = live({ humans: 6, settings: { mode: 'ffa' } });
  const [a, b, c, d] = h.clients.map((x) => h.player(x));
  const m = h.match;
  streak(m, a, c, BOUNTY.STREAK + 2);
  streak(m, b, c, BOUNTY.STREAK);
  streak(m, d, c, BOUNTY.STREAK);
  assert.equal(m.bounty, a.id);
  const evs = bounties(m, () => kill(m, c, a));
  assert.deepEqual(evs.map((e) => [e.id, e.prev, e.by, e.score]), [[b.id, a.id, c.id, SCORE.BOUNTY]], 'b reached the streak before d');
  assert.equal(b.wanted, true);
});

test('a holder who leaves takes no bounty: it passes on unpaid', () => {
  const h = live({ humans: 6, settings: { mode: 'ffa' } });
  const [a, b, c] = h.clients.map((x) => h.player(x));
  const m = h.match;
  streak(m, a, c, BOUNTY.STREAK + 1);
  streak(m, b, c, BOUNTY.STREAK);
  const evs = bounties(m, () => m.removePlayer(a.id));
  assert.deepEqual(evs.map((e) => [e.id, e.prev, e.by, e.score]), [[b.id, a.id, 0, 0]]);
  assert.equal(m.bounty, b.id);
});

test('the match\'s end clears the bounty, unpaid, after the result is fixed', () => {
  const h = live({ settings: { scoreLimit: 9 } });
  const { a, foes } = roster(h);
  const m = h.match;
  streak(m, a, foes[0], BOUNTY.STREAK);
  const score = a.score.score;
  const evs = bounties(m, () => {
    m.teamScores[a.state.team - 1] = 24;
    kill(m, a, foes[0], { zone: ZONE.TORSO });
    h.run(0.1);
  });
  assert.equal(m.phase, PHASE.POST);
  assert.deepEqual(evs.map((e) => [e.id, e.prev, e.by, e.score]), [[0, a.id, 0, 0]]);
  assert.equal(m.result.rows.find((r) => r.id === a.id).score, score + SCORE.KILL, 'no bonus for ending your own bounty at the whistle');
  assert.equal(m.bounty, 0);
});

test('the threshold is the match\'s: 0 turns the bounty off (the tools\' A/B runs)', async () => {
  const mapDef = await loadMap('testrange');
  const settings = { mapId: 'testrange', mode: 'tdm', scoreLimit: 9, timeLimit: 10, botCount: 0, botDifficulty: 'regular', isPublic: false };
  const off = new Match(null, { mapDef, settings, seed: 1, startTime: 1000, bots: null, bountyStreak: 0 });
  assert.equal(off.bountyStreak, 0);
  const on = new Match(null, { mapDef, settings, seed: 1, startTime: 1000, bots: null });
  assert.equal(on.bountyStreak, BOUNTY.STREAK);
});

// ---- RISE ---------------------------------------------------------------------------------------

function liveRise(humans = 4) {
  return live({ humans, settings: { mode: 'rise', scoreLimit: 9 } });
}
/** `by` drops `victim` (a lethal body hit): it kneels, alive. */
function drop(match, by, victim) {
  const v = victim.state;
  v.spawnProt = 0;
  const k = by.state;
  applyDamage(match, victim, by.id, 500, 'kr7', ZONE.TORSO, v.x, v.y + 1, v.z, k.x, k.y + 1.6, k.z);
  assert.equal(v.downed, true, 'dropped');
  assert.equal(v.alive, true);
}

test('RISE: a downed holder keeps the bounty (a drop is no death); a finish by hand pays the finisher', () => {
  const h = liveRise();
  const { a, foes } = roster(h);
  const m = h.match;
  streak(m, a, foes[0], BOUNTY.STREAK);
  assert.equal(m.bounty, a.id);
  assert.deepEqual(bounties(m, () => drop(m, foes[1], a)), [], 'the drop ends nothing');
  assert.equal(m.bounty, a.id);
  assert.equal(a.wanted, true);
  assert.equal(a.score.streak, BOUNTY.STREAK, 'the streak lives on through the down');
  // The grace runs out; foes[0] finishes it with a body hit past the down health.
  h.run(RISE.GRACE + 0.1);
  const score = foes[0].score.score;
  const evs = bounties(m, () => {
    const v = a.state;
    applyDamage(m, a, foes[0].id, 500, 'kr7', ZONE.TORSO, v.x, v.y + 1, v.z, v.x + 3, v.y + 1.6, v.z);
  });
  assert.equal(a.state.alive, false);
  assert.deepEqual(evs.map((e) => [e.id, e.prev, e.by, e.score]), [[0, a.id, foes[0].id, SCORE.BOUNTY]]);
  assert.equal(foes[0].score.score - score, SCORE.KILL + SCORE.BOUNTY);
  assert.equal(foes[0].bounties, 1);
  assert.equal(foes[1].bounties, 0, 'the dropper of a finished holder gets no bounty');
});

test('RISE: a bleed-out pays the dropper (the elimination\'s credit)', () => {
  const h = liveRise();
  const { a, foes } = roster(h);
  const m = h.match;
  streak(m, a, foes[0], BOUNTY.STREAK);
  drop(m, foes[1], a);
  const evs = bounties(m, () => h.run(RISE.BLEED_OUT + 0.2));
  assert.equal(a.state.alive, false);
  assert.deepEqual(evs.map((e) => [e.id, e.prev, e.by, e.score]), [[0, a.id, foes[1].id, SCORE.BOUNTY]]);
  assert.equal(foes[1].bounties, 1);
});

test('RISE: a self-rise keeps the bounty: a drop from the knees keeps the streak, an elimination adds to it', () => {
  const h = liveRise(6);
  const { a, foes } = roster(h);
  const m = h.match;
  streak(m, a, foes[0], BOUNTY.STREAK);
  // Downed, it drops an enemy from the knees: it rises, still the holder, streak unchanged.
  drop(m, foes[1], a);
  let evs = bounties(m, () => drop(m, a, foes[2]));
  assert.equal(a.state.downed, false, 'risen');
  assert.deepEqual(evs, []);
  assert.equal(m.bounty, a.id);
  assert.equal(a.score.streak, BOUNTY.STREAK);
  // Downed again, it eliminates one from the knees (a headshot): it rises with one more.
  drop(m, foes[1], a);
  evs = bounties(m, () => kill(m, a, foes[0]));
  assert.equal(a.state.downed, false);
  assert.deepEqual(evs, []);
  assert.equal(m.bounty, a.id);
  assert.equal(a.score.streak, BOUNTY.STREAK + 1);
});

test('RISE: a downed holder who leaves bleeds out on the spot: the dropper is paid', () => {
  const h = liveRise();
  const { a, foes } = roster(h);
  const m = h.match;
  streak(m, a, foes[0], BOUNTY.STREAK);
  drop(m, foes[1], a);
  const evs = bounties(m, () => m.removePlayer(a.id));
  assert.deepEqual(evs.map((e) => [e.id, e.prev, e.by, e.score]), [[0, a.id, foes[1].id, SCORE.BOUNTY]]);
});

// ---- XP and bots ----------------------------------------------------------------------------------

const tally = (extra) => ({ kills: 0, deaths: 0, assists: 0, headshots: 0, bestStreak: 0, shots: 0, hits: 0, killsBy: {}, confirms: 0, denies: 0, won: false, counted: false, botsOnly: false, ...extra });
const row = { kind: 'account', lastMatchDay: 0, streakDays: 1, matches: 10 };

test('XP: every bounty ended is an XP line (XP.BOUNTY each), scaled like the rest in a bots-only match', () => {
  const one = scoreMatch({ row, tally: tally({ bounties: 1 }), wallMs: 0, challenges: [] });
  assert.deepEqual(one.lines.find((l) => l.key === 'bounty'), { key: 'bounty', label: 'Bounty', count: 1, xp: XP.BOUNTY, held: false });
  const two = scoreMatch({ row, tally: tally({ bounties: 2, botsOnly: true }), wallMs: 0, challenges: [] });
  assert.deepEqual(two.lines.find((l) => l.key === 'bounty'), { key: 'bounty', label: 'Bounties', count: 2, xp: Math.round(2 * XP.BOUNTY * BOTS_ONLY_XP_FACTOR), held: false });
  assert.equal(scoreMatch({ row, tally: tally({}), wallMs: 0, challenges: [] }).lines.some((l) => l.key === 'bounty'), false);
});

test('the match report carries the bounties a human ended into its tally', async () => {
  const { buildMatchReport } = await import('../server/matchReport.js');
  const h = live();
  const { a, foes } = roster(h);
  const m = h.match;
  streak(m, foes[0], a, BOUNTY.STREAK);
  kill(m, a, foes[0]);
  assert.equal(a.bounties, 1);
  const report = buildMatchReport(m, 0);
  assert.equal(report.players.find((p) => p.id === a.id).tally.bounties, 1);
});

test('bots see the holder (BotPlayerView.wanted) and fight it first when the choice is close, never over a clearly nearer one', () => {
  const h = live();
  const { a, foes } = roster(h);
  const m = h.match;
  streak(m, foes[0], a, BOUNTY.STREAK);
  const views = m.api.players();
  assert.equal(views.find((v) => v.id === foes[0].id).wanted, true);
  assert.equal(views.filter((v) => v.wanted).length, 1);
  // A bot at the origin with two noticed enemies, the holder 1 m further than the other.
  const sense = new Senses(m.api, 99, { finishFrom: 10 });
  const me = { x: 0, y: 0, z: 0, health: 100, downed: false };
  const view = (id, x, wanted) => ({ id, alive: true, x, y: 0, z: 0, downed: false, protected: false, firing: false, wanted });
  sense.contacts = 2;
  sense.noticed[1] = 1;
  sense.noticed[2] = 1;
  sense.players = [view(1, 10, false), view(2, 11, true)];
  assert.equal(sense.pickTarget(me, 0, 1000), 2, 'the holder 1 m further is the target');
  sense.players = [view(1, 10, false), view(2, 10 + WANTED_PULL + 1, true)];
  assert.equal(sense.pickTarget(me, 0, 1000), 1, 'not past the pull');
  sense.players = [view(1, 10, false), view(2, 11, false)];
  assert.equal(sense.pickTarget(me, 0, 1000), 1, 'without a holder the nearest');
  // The current target still wins over a holder a little nearer.
  sense.players = [view(1, 12, false), view(2, 11, true)];
  assert.equal(sense.pickTarget(me, 1, 1000), 1, 'sticking with the current target outweighs the pull');
  assert.ok(WANTED_PULL < 7);
});

test('only an enemy of the holder is paid: a teammate credited with the kill (no path does that today) ends it unpaid', async () => {
  const { killPlayer } = await import('../server/scoring.js');
  const h = live();
  const { a, foes, mates } = roster(h);
  const m = h.match;
  streak(m, a, foes[0], BOUNTY.STREAK);
  const mate = mates[0];
  const score = mate.score.score;
  const evs = bounties(m, () => killPlayer(m, a, mate.id, 'frag', false, a.state.x, a.state.y, a.state.z));
  assert.deepEqual(evs.map((e) => [e.id, e.prev, e.by, e.score]), [[0, a.id, 0, 0]]);
  assert.equal(mate.bounties, 0);
  assert.equal(mate.score.score - score, SCORE.KILL, 'the kill only');
});
