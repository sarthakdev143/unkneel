// The Play of the Match's star: the gun its rig draws is made AS THE MOMENT HAPPENS (during the match), so the
// title card's lead finds it ready and nothing is compiled inside the replay (CONTRACT 7.5 "Play of the Match").
// The tracker asks for it through an injected callback (potm.js), the viewmodel builds the rig (view/index.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createKillcam } from '../client/src/game/killcam.js';
import { createPotmTracker } from '../client/src/game/potm.js';
import { createRecorder } from '../client/src/game/replayRecorder.js';
import { createEventBus } from '../shared/events.js';
import { PFLAG, PHASE } from '../shared/constants.js';
import { WEAPONS, causeIndex } from '../shared/weapons.js';

const YOU = 1;
const STAR = 5;
const TICK_MS = 1000 / 60;
const KR7 = WEAPONS.kr7.index;
const VESPER = WEAPONS.vesper.index;
const HAMMER = WEAPONS.hammer.index;
const GUN = causeIndex('kr7');
const T0 = 80_000;
const at = (s) => Math.round(s * 60);
const NAMES = { 1: 'Vasquez', 3: 'Vance', 5: 'Brandt', 7: 'Marlow', 8: 'Okoro', 9: 'Reyes' };
const CAMOS = { 5: 'crimson' };

const kill = (tick, killer, victim, o = {}) => ({
  type: 'kill', tick, killer, victim, cause: GUN, headshot: false, assists: [], dist: 12, medals: 0,
  streak: 1, score: 100, killerHp: 80, x: 0, y: 0, z: 0, dx: 0, dz: 1, lag: 0, ...o,
});

/**
 * A match: the star takes down two enemies (a double: the best moment) and, five seconds later, another
 * player takes down one (a single: not a candidate for the best moment). The star holds the KR-7 until
 * 3.5 s and the Vesper-9 after it (its gun can change between its takedowns); the other player holds the
 * Hammer-12, so a rig prepared for the wrong player would show.
 */
function match({ starInRows = true } = {}) {
  const fights = [kill(at(3), STAR, 7), kill(at(4), STAR, 8), kill(at(9), 9, 3)];
  const byTick = new Map();
  for (const ev of fights) {
    if (!byTick.has(ev.tick)) byTick.set(ev.tick, []);
    byTick.get(ev.tick).push({ ...ev, time: T0 + ev.tick * TICK_MS });
  }
  const dead = new Set();
  const snaps = [];
  let pending = [];
  for (let tick = 1; tick <= at(10); tick++) {
    const evs = byTick.get(tick) || [];
    for (const ev of evs) dead.add(ev.victim);
    pending.push(...evs);
    if (tick % 2 !== 0) continue;
    const now = T0 + tick * TICK_MS;
    const starGun = now < T0 + at(3.5) * TICK_MS ? KR7 : VESPER;
    const row = (id, x, z, weapon) => ({
      id, flags: dead.has(id) ? PFLAG.ON_GROUND : PFLAG.ALIVE | PFLAG.ON_GROUND,
      x, y: 0, z, yaw: 0, pitch: 0, weapon, health: 100, lean: 0,
    });
    const players = [row(3, -4, 12, KR7), row(7, -3, 12, KR7), row(8, 3, 12, KR7), row(9, 6, 12, HAMMER)];
    if (starInRows) players.unshift(row(STAR, 0, 0, starGun));
    snaps.push({
      tick, time: now, phase: tick < 60 ? PHASE.PREROUND : PHASE.LIVE,
      players,
      self: { id: YOU, alive: true, x: 20, y: 0, z: -20, yaw: 0, pitch: 0, health: 100, lean: 0, slot: 0, weapons: ['kr7'], onGround: true, crouchT: 0, sliding: false, downed: false },
      projectiles: [], smokes: [], events: pending, teamScores: [0, 0], scores: null,
    });
    pending = [];
  }
  return { snaps };
}

/** The game, with a viewmodel that only says which rig it was asked to make. */
function stub() {
  const events = createEventBus();
  const calls = [];
  const errors = [];
  const g = {
    ctx: {
      settings: { get: (k) => (k === 'fov' ? 90 : undefined) },
      world: null, engine: null, shell: { getPanel: () => null },
      viewmodel: { prepareSubject: (id, camo) => calls.push({ id, camo }) },
      debug: { reportError: (where, err) => errors.push({ where, err }) },
    },
    events, you: YOU, offline: false, match: {}, localDead: false,
    room: {
      settings: { mode: 'tdm' },
      players: Object.keys(NAMES).map(Number).map((id) => ({
        id, name: NAMES[id], team: id === YOU || id === STAR ? 1 : 2, isBot: id !== YOU, camo: CAMOS[id] || 'stock',
      })),
    },
    getPlayerName: (id) => NAMES[id] || '',
    scopeZoom: { zoomFor: (def) => def.adsZoom },
    buttonsNow: 0, buttonSteps: 0,
  };
  const kc = createKillcam(g);
  return { g, kc, events, calls, errors };
}

test("the star's rig is made as the moment happens: the gun the star held, in the star's camo", () => {
  const s = stub();
  const m = match();
  for (const snap of m.snaps) s.kc.record(snap);
  assert.deepEqual(s.calls, [
    { id: 'kr7', camo: 'crimson' },
    { id: 'vesper', camo: 'crimson' },
  ], 'the gun at each of the star\'s takedowns, in its own camo');
  assert.equal(s.errors.length, 0, 'nothing went wrong');
});

test("a takedown whose chain is not a candidate for the best moment prepares nothing", () => {
  const s = stub();
  const m = match();
  for (const snap of m.snaps) s.kc.record(snap);
  // The star's double closed at 8 s (the best moment, 350 points); the other player's single takedown at 9 s
  // is worth 100: it cannot hold the slot, so no rig is made for it.
  assert.ok(!s.calls.some((c) => c.id === 'hammer'), 'no rig for the chain that is not a candidate');
  assert.equal(s.calls.length, 2, 'only the star\'s own guns were made');
});

test('the tracker asks for the rig through the injected callback (its pure API)', () => {
  const calls = [];
  const tracker = createPotmTracker({ prepare: (id, camo) => calls.push({ id, camo }) });
  const rec = createRecorder();
  const info = () => new Map([[STAR, { name: 'Brandt', team: 1, camo: 'crimson' }]]);
  const m = match();
  for (const snap of m.snaps) {
    rec.record(snap);
    tracker.observe(snap, rec, info);
  }
  assert.deepEqual(calls, [
    { id: 'kr7', camo: 'crimson' },
    { id: 'vesper', camo: 'crimson' },
  ], 'the gun at each of the star\'s takedowns, in its own camo');
});

test('the row cannot be read: the takedown\'s own cause names the gun', () => {
  const calls = [];
  const tracker = createPotmTracker({ prepare: (id, camo) => calls.push({ id, camo }) });
  const rec = createRecorder();
  const info = () => new Map([[STAR, { name: 'Brandt', team: 1, camo: 'crimson' }]]);
  const m = match({ starInRows: false });
  for (const snap of m.snaps) {
    rec.record(snap);
    tracker.observe(snap, rec, info);
  }
  assert.ok(calls.length > 0, 'the gun was made anyway');
  assert.ok(calls.every((c) => c.id === 'kr7'), 'the cause\'s gun: ' + JSON.stringify(calls));
  assert.ok(calls.every((c) => c.camo === 'crimson'), 'in the star\'s camo');
});

test('a preparation that throws is reported and never breaks the match', () => {
  const s = stub();
  s.g.ctx.viewmodel.prepareSubject = () => {
    throw new Error('no rig for you');
  };
  const m = match();
  for (const snap of m.snaps) s.kc.record(snap);
  assert.ok(s.errors.length > 0, 'it was reported');
  assert.equal(s.errors[0].where, 'potm.prepare');
  assert.ok(s.kc.potm.getBest(), 'the moment was still chosen');
});
