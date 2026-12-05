// Play of the Match's choice (CONTRACT 7.5 "Play of the Match"): game/potm.js fed real-shaped snapshots after the
// killcam's recorder. The scoring rules (multi-takedowns, RISE's comeback, MOST WANTED's bounty, headshots,
// longshots, the knife, a clutch, the deciding kill), the chain rules (4 s between, 5 s span, a death ends it, a drop
// and its finish are one), every client choosing the same moment from the same stream, the memory bound of a long
// match, and the late joiner (or a reconnect, or a tally that is not the server's) choosing none.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPotmTracker, scoreChain, multiBonus, better, momentWords, POTM_FRAMES, POTM_EVENTS, POTM_SHOW } from '../client/src/game/potm.js';
import { createRecorder, RING_FRAMES } from '../client/src/game/replayRecorder.js';
import { createPlayerState } from '../shared/playerState.js';
import { POTM, PFLAG, PHASE, MEDAL, ZONE, LAG_COMP_MAX_MS, MULTIKILL_WINDOW } from '../shared/constants.js';
import { WEAPONS, causeIndex } from '../shared/weapons.js';

const TICK_MS = 1000 / 60;
const KR7 = WEAPONS.kr7.index;
const GUN = causeIndex('kr7');
const KNIFE = causeIndex('knife');
const T0 = 50_000;

/** A match stream: snapshots every 2 ticks from tick 2, phase PREROUND for the first second, events placed by tick. */
function stream({ ids = [1, 5, 7, 8, 9], seconds = 30, events = [], preroundTicks = 60, joinAtTick = 2, dropTicks = [] } = {}) {
  const byTick = new Map();
  for (const ev of events) {
    const t = ev.tick;
    if (!byTick.has(t)) byTick.set(t, []);
    byTick.get(t).push({ ...ev, time: T0 + t * TICK_MS });
  }
  const dead = new Map();
  const snaps = [];
  const last = seconds * 60;
  let pending = [];
  for (let tick = 1; tick <= last; tick++) {
    const evs = byTick.get(tick) || [];
    for (const ev of evs) {
      if (ev.type === 'kill') dead.set(ev.victim, tick);
      if (ev.type === 'spawn') dead.delete(ev.id);
    }
    pending.push(...evs);
    if (tick % 2 !== 0) continue;
    const time = T0 + tick * TICK_MS;
    if (tick >= joinAtTick && !dropTicks.includes(tick)) {
      snaps.push({
        tick, time, phase: tick < preroundTicks ? PHASE.PREROUND : PHASE.LIVE,
        players: ids.map((id, k) => ({ id, flags: dead.has(id) ? PFLAG.ON_GROUND : PFLAG.ALIVE | PFLAG.ON_GROUND, x: k * 4, y: 0, z: 10 + id, yaw: 0.1 * id, pitch: 0, weapon: KR7, health: 100, lean: 0 })),
        self: null, projectiles: [], smokes: [], events: pending, teamScores: [0, 0], scores: null,
      });
    }
    pending = [];
  }
  return snaps;
}

/** A client: its own recorder (its own row from `self`) and tracker, fed the stream. */
function client(you, snaps) {
  const rec = createRecorder();
  rec.setLocalId(you);
  const potm = createPotmTracker();
  const info = () => new Map([1, 5, 7, 8, 9].map((id) => [id, { name: `P${id}`, team: id === 1 || id === 5 ? 1 : 2, isBot: id !== 1, camo: 'stock' }]));
  for (const snap of snaps) {
    // The recipient's own row arrives as `self`, never in `players` (decodeSnapshot).
    const mine = snap.players.find((p) => p.id === you);
    let self = null;
    if (mine) {
      self = createPlayerState(you);
      self.alive = (mine.flags & PFLAG.ALIVE) !== 0;
      self.onGround = true;
      Object.assign(self, { x: mine.x, y: mine.y, z: mine.z, yaw: mine.yaw, pitch: mine.pitch, health: mine.health });
    }
    const own = { ...snap, players: snap.players.filter((p) => p.id !== you), self };
    rec.record(own);
    potm.observe(own, rec, info);
  }
  return { rec, potm, info };
}

const kill = (tick, killer, victim, o = {}) => ({ type: 'kill', tick, killer, victim, cause: GUN, headshot: false, assists: [], dist: 12, medals: 0, streak: 1, score: 100, killerHp: 80, x: 0, y: 0, z: 0, dx: 0, dz: 1, lag: 0, ...o });
const spawn = (tick, id) => ({ type: 'spawn', tick, id, x: 0, y: 0, z: 0, yaw: 0, w0: 0, w1: 0, tac: 0 });
const rowsFrom = (events, ids = [1, 5, 7, 8, 9]) => ids.map((id) => ({
  id, team: id === 1 || id === 5 ? 1 : 2, kills: events.filter((e) => e.type === 'kill' && e.killer === id && e.victim !== id).length,
  drops: events.filter((e) => e.type === 'down' && e.by === id && e.id !== id).length, rises: events.filter((e) => e.type === 'rise' && e.id === id).length,
}));
const result = (events, o = {}) => ({ reason: 'time', draw: false, winnerTeam: 1, winnerId: 0, rows: rowsFrom(events), mode: 'tdm', ...o });
const at = (s) => Math.round(s * 60);

test('the points: the multi bonus climbs past linear; each rule adds its own; integers only', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7].map(multiBonus), [0, POTM.DOUBLE, POTM.TRIPLE, POTM.QUAD, POTM.FIVE, POTM.FIVE + POTM.MORE, POTM.FIVE + 2 * POTM.MORE]);
  for (let n = 2; n < 7; n++) assert.ok(multiBonus(n + 1) - multiBonus(n) >= multiBonus(n) - multiBonus(n - 1), `the bonus grows faster than the count at ${n}`);
  const base = { n: 1, cleanups: 0, headshots: 0, longshots: 0, knives: 0, rises: 0, bounties: 0, clutch: false, decider: false, revenges: 0 };
  assert.equal(scoreChain(base), POTM.TAKEDOWN);
  assert.equal(scoreChain({ ...base, n: 3, headshots: 2 }), 3 * POTM.TAKEDOWN + POTM.TRIPLE + 2 * POTM.HEADSHOT);
  assert.equal(scoreChain({ ...base, rises: 1 }), POTM.TAKEDOWN + POTM.RISE);
  assert.equal(scoreChain({ ...base, bounties: 1, clutch: true, decider: true, knives: 1, longshots: 1, revenges: 1, cleanups: 1 }),
    POTM.TAKEDOWN + POTM.BOUNTY + POTM.CLUTCH + POTM.DECIDER + POTM.KNIFE + POTM.LONGSHOT + POTM.REVENGE + POTM.CLEANUP);
  // What the moments rank as (the design's intent, pinned): a RISE comeback over a plain double; a triple over any single.
  assert.ok(scoreChain({ ...base, rises: 1 }) > scoreChain({ ...base, n: 2 }));
  assert.ok(scoreChain({ ...base, n: 3 }) > scoreChain({ ...base, rises: 1, headshots: 1, revenges: 1 }));
});

test('ties: the higher score, then the earlier moment, then the lower id: a total order every client applies alike', () => {
  assert.equal(better({ score: 500, tick: 90, subject: 9 }, { score: 400, tick: 10, subject: 1 }), true);
  assert.equal(better({ score: 400, tick: 10, subject: 9 }, { score: 400, tick: 90, subject: 1 }), true);
  assert.equal(better({ score: 400, tick: 10, subject: 1 }, { score: 400, tick: 10, subject: 9 }), true);
  assert.equal(better({ score: 400, tick: 10, subject: 9 }, { score: 400, tick: 10, subject: 1 }), false);
  assert.equal(better({ score: 1, tick: 1, subject: 1 }, null), true);
});

test('a triple within the window beats an earlier single kill; it is saved with its window and its players as they were', () => {
  const events = [
    kill(at(3), 1, 9), spawn(at(7.5), 9),
    kill(at(10), 5, 7), kill(at(11.5), 5, 8, { headshot: true }), kill(at(13), 5, 9, { lag: 120 }),
  ];
  const { potm, rec, info } = client(1, stream({ events }));
  const { pick, reason } = potm.finish(result(events), rec, info);
  assert.equal(reason, 'potm');
  const c = pick.chain;
  assert.equal(c.subject, 5);
  assert.equal(c.n, 3);
  assert.equal(c.headshots, 1);
  assert.equal(c.victim, 9, 'the last takedown\'s victim is held through the hold');
  assert.equal(c.lag, 120);
  assert.equal(c.score, 3 * POTM.TAKEDOWN + POTM.TRIPLE + POTM.HEADSHOT);
  // The window: from the first kill less its lead-in, at least MIN_SPAN and at most MAX_SPAN before the moment.
  const moment = T0 + at(13) * TICK_MS;
  assert.equal(pick.to, moment);
  assert.equal(pick.from, Math.min(moment - POTM_SHOW.MIN_SPAN * 1000, Math.max(moment - POTM_SHOW.MAX_SPAN * 1000, T0 + at(10) * TICK_MS - POTM_SHOW.LEAD_IN * 1000)));
  assert.ok(pick.track.oldest() <= pick.from - c.lag, 'the frames reach back past the window less its lag');
  assert.ok(pick.track.newest() >= moment);
  assert.ok(pick.events.some((e) => e.type === 'kill' && e.victim === 9));
  assert.equal(pick.info.get(5).name, 'P5');
  assert.deepEqual(momentWords(c, () => 'KR-7'), ['Triple kill', 'KR-7']);
});

test('the chain rules: 4 s between takedowns, 5 s from the first, a death ends it, a dead hand makes none', () => {
  // A gap over MULTIKILL_WINDOW: two singles, not a double.
  let events = [kill(at(5), 5, 7), kill(at(5) + MULTIKILL_WINDOW * 60 + 2, 5, 8)];
  const cl = client(1, stream({ events }));
  assert.equal(cl.potm.finish(result(events), cl.rec, cl.info).pick.chain.n, 1);
  // Within 4 s each, but past CHAIN_SPAN from the first: the chain is cut there.
  events = [kill(at(5), 5, 7), kill(at(8.5), 5, 8), kill(at(11), 5, 9)];
  const span = client(1, stream({ events }));
  const p = span.potm.finish(result(events), span.rec, span.info).pick.chain;
  assert.equal(p.n, 2, `${POTM.CHAIN_SPAN} s from the first: a new chain`);
  // The subject dies between its kills: two chains.
  events = [kill(at(5), 5, 7), kill(at(6), 8, 5), spawn(at(7), 5), kill(at(8), 5, 9)];
  const died = client(1, stream({ events }));
  assert.equal(died.potm.finish(result(events), died.rec, died.info).pick.chain.n, 1);
  // A frag that lands after its thrower died (streak 0): no moment of its own.
  events = [kill(at(5), 8, 5), kill(at(5.5), 5, 7, { streak: 0, cause: causeIndex('frag') }), kill(at(5.6), 5, 9, { streak: 0, cause: causeIndex('frag') })];
  const late = client(1, stream({ events }));
  const got = late.potm.finish(result(events), late.rec, late.info);
  assert.equal(got.pick.chain.subject, 8, 'the thrower\'s posthumous double is not a moment');
});

test('RISE: a drop and its finish are one takedown; a comeback from the knees scores; a bleed-out\'s credit is no takedown', () => {
  const hit = (tick, attacker, victim, zone = ZONE.TORSO, dist = 10) => ({ type: 'hit', tick, victim, attacker, dmg: 40, zone, x: 0, y: 1.3, z: dist, hp: 0, fatal: false, cause: GUN, sx: 0, sy: 1.6, sz: 0 });
  const down = (tick, id, by) => ({ type: 'down', tick, id, by, cause: GUN, ms: 9000, lag: 0 });
  const finish = (tick, id, by, bleed = false) => ({ type: 'finish', tick, id, by, bleed });
  const events = [
    // P1 drops P7 with a head hit from 60 m, finishes it: one takedown, a headshot and a longshot.
    hit(at(4), 1, 7, ZONE.HEAD, 60), down(at(4), 7, 1), finish(at(5), 7, 1), kill(at(5), 1, 7, { dist: 60 }),
    // P5, downed by P8, drops P8 from its knees and rises: the comeback.
    hit(at(10), 8, 5), down(at(10), 5, 8), hit(at(11), 5, 8), down(at(11), 8, 5), { type: 'rise', tick: at(11), id: 5, by: 8, hp: 50 },
    // P8 bleeds out: P5 is credited the kill, but makes no takedown by it.
    finish(at(20.1), 8, 5, true), kill(at(20.1), 5, 8, { streak: 2 }),
  ];
  const cl = client(1, stream({ events, seconds: 24 }));
  const { pick } = cl.potm.finish(result(events), cl.rec, cl.info);
  assert.equal(pick.chain.subject, 5, 'the comeback outranks the long headshot');
  assert.equal(pick.chain.rises, 1);
  assert.equal(pick.chain.n, 1);
  assert.equal(pick.chain.score, POTM.TAKEDOWN + POTM.RISE);
  assert.equal(pick.to, T0 + at(11) * TICK_MS, 'the moment is the drop that raised it, not the bleed-out 9 s later');
  assert.deepEqual(momentWords(pick.chain, () => 'KR-7'), ['Risen', 'KR-7']);
});

test('MOST WANTED (the hook): a `bounty` event ending a holder adds to its ender\'s chain', () => {
  const events = [kill(at(5), 1, 7), kill(at(9), 5, 8), { type: 'bounty', tick: at(9), id: 0, prev: 8, by: 5, score: 150 }];
  const cl = client(1, stream({ events }));
  const { pick } = cl.potm.finish(result(events), cl.rec, cl.info);
  assert.equal(pick.chain.subject, 5);
  assert.equal(pick.chain.bounties, 1);
  assert.equal(pick.chain.score, POTM.TAKEDOWN + POTM.BOUNTY);
  assert.deepEqual(momentWords(pick.chain, () => 'KR-7'), ['Bounty ended', 'KR-7']);
});

test('a clutch, the knife, and the deciding kill of a score-limit win (closed at the match\'s end, with no frames after it)', () => {
  const events = [kill(at(5), 1, 7, { killerHp: 12 }), kill(at(9), 8, 1), kill(at(14), 5, 9, { cause: KNIFE })];
  const cl = client(1, stream({ events, seconds: 14.05 }));
  // Time ran out: P5's knife kill (180) beats P1's clutch (250)? No: the clutch wins; no deciding kill on time.
  let got = cl.potm.finish(result(events), cl.rec, cl.info);
  assert.equal(got.pick.chain.subject, 1);
  assert.equal(got.pick.chain.score, POTM.TAKEDOWN + POTM.CLUTCH);
  // The same match won on the score limit by P5's team at its knife kill: the decider tips it.
  const won = client(1, stream({ events, seconds: 14.05 }));
  got = won.potm.finish(result(events, { reason: 'score', winnerTeam: 1 }), won.rec, won.info);
  assert.equal(got.pick.chain.subject, 5);
  assert.equal(got.pick.chain.score, POTM.TAKEDOWN + POTM.KNIFE + POTM.DECIDER);
  assert.ok(got.pick.track.newest() >= got.pick.to, 'saved from the ring at the end, frames up to the kill');
  assert.deepEqual(momentWords(got.pick.chain, (c) => (c === KNIFE ? 'Knife' : 'KR-7')), ['Match winner', 'Knife']);
  // Kill Confirmed's score is its confirms: no kill decides it.
  const kc = client(1, stream({ events, seconds: 14.05 }));
  got = kc.potm.finish(result(events, { reason: 'score', winnerTeam: 1, mode: 'killconfirmed' }), kc.rec, kc.info);
  assert.equal(got.pick.chain.decider, false);
});

test('determinism: clients with different local players (their own rows from `self`) choose the same moment and save the same window', () => {
  const events = [
    kill(at(3), 1, 9), spawn(at(7.5), 9), kill(at(9), 7, 1, { medals: MEDAL.REVENGE }), spawn(at(13), 1),
    kill(at(15), 5, 7), kill(at(16.5), 5, 8, { headshot: true, dist: 50 }), spawn(at(19.5), 7),
    kill(at(22), 8, 5), kill(at(23), 1, 8), kill(at(24), 1, 7, { killerHp: 20 }),
  ];
  // The match ends on the deciding kill (its score limit): the stream stops there.
  const snaps = stream({ events, seconds: 24.05 });
  const res = result(events, { reason: 'score', winnerTeam: 1 });
  const picks = [1, 5, 7, 8, 9].map((you) => {
    const cl = client(you, snaps);
    const { pick, reason } = cl.potm.finish(res, cl.rec, cl.info);
    assert.equal(reason, 'potm', `client ${you}`);
    return { subject: pick.chain.subject, tick: pick.chain.tick, score: pick.chain.score, from: pick.from, to: pick.to, frames: pick.track.size, events: pick.events.length };
  });
  for (const p of picks) assert.deepEqual(p, picks[0]);
  // The deciding double (P1, the last kill of a score-limit win, a clutch) over P5's double with a long headshot.
  assert.equal(picks[0].subject, 1);
});

test('the memory bound: a long match of many moments holds one saved slot of fixed size and at most POTM_EVENTS events', () => {
  const events = [];
  // Twenty minutes, a moment every 6 s, every kind of size, and a firestorm of fire events.
  for (let s = 6, k = 0; s < 1200; s += 6, k++) {
    const killer = [1, 5, 7, 8][k % 4];
    const victims = [9, 7, 8, 5, 1].filter((v) => v !== killer).slice(0, 1 + (k % 4));
    victims.forEach((v, i) => events.push(kill(at(s) + i * 40, killer, v, { headshot: i % 2 === 0 })));
    victims.forEach((v) => events.push(spawn(at(s) + 200, v)));
  }
  const fire = [];
  for (let t = 10; t < 1200 * 60; t += 3) fire.push({ type: 'fire', tick: t, id: 5, w: KR7, seq: 1, ox: 0, oy: 1.6, oz: 0, ends: [0, 1, 10, 1] });
  const snaps = stream({ events: events.concat(fire), seconds: 1200 });
  const cl = client(1, snaps);
  const bytes = cl.potm.bytes();
  const want = POTM_FRAMES * (8 + 1 + 1) + POTM_FRAMES * 13 * 10 * 4 + POTM_FRAMES * 8 * 6 * 4;
  assert.equal(bytes, want, 'one slot: POTM_FRAMES frames of 13 rows and 8 projectiles');
  assert.ok(bytes <= 152 * 1024, `the saved slot is ${(bytes / 1024).toFixed(1)} KB`);
  assert.ok(cl.potm.stats.saves >= 2 && cl.potm.stats.chains > 150, 'many moments came and went');
  assert.ok(cl.potm.slot.events.length <= POTM_EVENTS);
  const { pick } = cl.potm.finish(result(events), cl.rec, cl.info);
  assert.equal(cl.potm.bytes(), bytes, 'no growth with the match');
  assert.ok(pick.track.size <= POTM_FRAMES);
  // A window at a full room's worst fire rate keeps its newest POTM_EVENTS (the ones nearest the moment).
  const storm = [];
  for (let t = at(3); t < at(10); t++) for (let n = 0; n < 12; n++) storm.push({ type: 'fire', tick: t, id: 7, w: KR7, seq: 1, ox: 0, oy: 1.6, oz: 0, ends: [0, 1, 10, 1] });
  const sev = [kill(at(9), 5, 7), kill(at(9.5), 5, 8)];
  const hot = client(1, stream({ events: sev.concat(storm), seconds: 12 }));
  const hp = hot.potm.finish(result(sev), hot.rec, hot.info).pick;
  assert.ok(hot.potm.stats.dropped > 0, 'the burst was over the cap');
  assert.equal(hp.events.length, POTM_EVENTS);
  assert.ok(hp.events.some((e) => e.type === 'kill' && e.victim === 8), 'the moment itself is kept');
});

test('the ring holds the window when the chain closes: MAX_SPAN, the largest lag and the 4 s close fit in RING_FRAMES', () => {
  const need = POTM_SHOW.MAX_SPAN * 1000 + LAG_COMP_MAX_MS + 400 + MULTIKILL_WINDOW * 1000;
  assert.ok(need < (RING_FRAMES / 30) * 1000, `${need} ms of the ring's ${((RING_FRAMES / 30) * 1000).toFixed(0)}`);
  assert.ok(POTM_FRAMES / 30 >= (POTM_SHOW.MAX_SPAN * 1000 + LAG_COMP_MAX_MS + 100 + 250) / 1000, 'the slot holds the window and its margins');
  // A five-kill chain with the largest lag, closed by its 4 s gap mid-match: its whole window is saved.
  const events = [kill(at(20), 5, 7), kill(at(21.2), 5, 8), kill(at(22.4), 5, 9), kill(at(23.6), 5, 1), spawn(at(23.7), 7), kill(at(24.8), 5, 7)]
    .map((e) => (e.type === 'kill' ? { ...e, lag: LAG_COMP_MAX_MS } : e));
  const cl = client(1, stream({ events, seconds: 40 }));
  const { pick } = cl.potm.finish(result(events), cl.rec, cl.info);
  assert.equal(pick.chain.n, 4, 'four enemies (one of them twice) in one chain');
  assert.ok(pick.track.oldest() <= pick.from - LAG_COMP_MAX_MS, 'saved before the ring lost it');
});

test('the late joiner: a client that came in after LIVE, missed a snapshot, or tallies other than the server chooses none', () => {
  const events = [kill(at(3), 1, 9), kill(at(10), 5, 7), kill(at(11), 5, 8)];
  // Joined while LIVE (the start not seen): none, even though the moment itself was seen.
  const late = client(1, stream({ events, joinAtTick: at(5) }));
  assert.equal(late.potm.finish(result(events), late.rec, late.info).reason, 'incomplete');
  // A snapshot missing (a reconnect): none.
  const gap = client(1, stream({ events, dropTicks: [at(20)] }));
  assert.equal(gap.potm.complete(), false);
  assert.equal(gap.potm.finish(result(events), gap.rec, gap.info).reason, 'incomplete');
  // The server counted a kill this client never saw: none.
  const off = client(1, stream({ events }));
  const res = result(events);
  res.rows.find((r) => r.id === 5).kills += 1;
  assert.equal(off.potm.finish(res, off.rec, off.info).reason, 'mismatch');
  // Nobody took anybody down: none.
  const quiet = client(1, stream({ events: [] }));
  assert.equal(quiet.potm.finish(result([]), quiet.rec, quiet.info).reason, 'none');
  // The best moment's frames are not held (the ring lost them mid-chain): none, never the lesser moment it does hold.
  const rec = createRecorder();
  rec.setLocalId(1);
  const potm = createPotmTracker();
  const info = () => new Map();
  for (const snap of stream({ events })) {
    if (snap.tick === at(10.5)) rec.ring.clear();
    rec.record(snap);
    potm.observe(snap, rec, info);
  }
  assert.equal(potm.getBest().subject, 5);
  assert.equal(potm.finish(result(events), rec, info).reason, 'missing');
});

test('a new timeline (another match on the same page) starts over', () => {
  const events = [kill(at(10), 5, 7), kill(at(11), 5, 8)];
  const cl = client(1, stream({ events }));
  assert.ok(cl.potm.getBest());
  cl.potm.observe({ tick: 2, time: 1000, phase: PHASE.PREROUND, players: [], self: null, projectiles: [], events: [] }, cl.rec, cl.info);
  assert.equal(cl.potm.getBest(), null);
  assert.equal(cl.potm.complete(), true);
});
