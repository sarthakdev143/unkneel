// RISE on the client's game side (CONTRACT 6.4, 8.5): game/rise.js, a chunk serverEvents.js loads
// with the first Rise match. down / finish / rise into the bus, the local down, one killfeed line for
// a finish, and the camera's drop to the knees.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EV, createEventBus } from '../shared/events.js';
import { createServerEvents } from '../client/src/game/serverEvents.js';
import { KNEEL_DROP_TIME, KNEEL_DIP, RISE_LIFT, RISE_FOV_PUNCH } from '../client/src/game/rise.js';
import { RISE_BEAT_MS } from '../shared/riseBeat.js';

function stubGame() {
  const events = createEventBus();
  const seen = [];
  for (const name of [EV.PLAYER_DOWNED, EV.PLAYER_ROSE, EV.KILL, EV.SCORE_POPUP]) events.on(name, (p) => seen.push([name, { ...p }]));
  let resets = 0;
  const names = { 1: 'Vasquez', 4: 'Marlow', 5: 'Brandt' };
  const g = {
    ctx: { input: { resetSlots: () => resets++ } },
    events,
    you: 1,
    match: { tags: [] },
    isEnemy: (id) => id !== 1,
    getPlayerName: (id) => names[id] || '',
    getRemoteView: (id) => ({ x: id, y: 0, z: 0 }),
    remotes: { markDead() {} },
    counters: { kills: 0, deaths: 0, hitsDealt: 0, hitsTaken: 0 },
    local: { view: { x: 0, y: 1.6, z: 0 }, cur: { alive: true, downed: false } },
    get resets() {
      return resets;
    },
  };
  return { g, events, seen };
}

const snap = { tick: 10, time: 5000 };
const kill = (over) => ({ type: 'kill', killer: 1, victim: 4, cause: 0, headshot: false, assists: [], dist: 9, medals: 0, streak: 1, score: 100, killerHp: 80, x: 0, y: 0, z: 0, dx: 0, dz: 1, time: 5000, ...over });

test('a Rise match loads the game side of RISE; without it Rise events present nothing', async () => {
  const { g, events, seen } = stubGame();
  const se = createServerEvents(g);
  se.handle({ type: 'down', id: 4, by: 1, cause: 0, ms: 4000, time: 5000 }, snap, true);
  assert.equal(seen.length, 0, 'not loaded: nothing');
  assert.equal(g.riseLoad, undefined, 'and nothing loaded for Team Deathmatch');
  events.emit(EV.MATCH_INCOMING, { match: { mode: 'rise' } });
  await g.riseLoad;
  assert.ok(g.rise, 'loaded with the Rise match');
  // A drop by the local player: the downed line, and a popup that names it and scores nothing.
  se.handle({ type: 'down', id: 4, by: 1, cause: 0, ms: 4000, time: 5000 }, snap, true);
  const downed = seen.find(([n]) => n === EV.PLAYER_DOWNED)[1];
  assert.equal(downed.playerId, 4);
  assert.equal(downed.name, 'Marlow');
  assert.equal(downed.byRelation, 'self');
  assert.equal(downed.until, 9000);
  const pop = seen.find(([n]) => n === EV.SCORE_POPUP)[1];
  assert.deepEqual([pop.points, pop.label], [0, 'Dropped Marlow']);
  // finish + kill: one KILL, marked a finish.
  seen.length = 0;
  se.handle({ type: 'finish', id: 4, by: 1, bleed: false }, snap, true);
  se.handle(kill({}), snap, true);
  const k = seen.find(([n]) => n === EV.KILL)[1];
  assert.equal(k.finished, true);
  assert.equal(k.bleed, false);
  assert.equal(seen.filter(([n]) => n === EV.KILL).length, 1, 'one killfeed line');
  // A bleed-out; then a plain kill is plain again.
  seen.length = 0;
  se.handle({ type: 'finish', id: 5, by: 1, bleed: true }, snap, true);
  se.handle(kill({ victim: 5 }), snap, true);
  se.handle(kill({ victim: 4 }), snap, true);
  const kills = seen.filter(([n]) => n === EV.KILL).map(([, p]) => [p.victimId, p.finished, p.bleed]);
  assert.deepEqual(kills, [[5, true, true], [4, false, false]]);
});

test('the local bleed-out: the death info says so (firstrun-2), a finish by hand and a plain kill do not', async () => {
  const { g, events } = stubGame();
  const se = createServerEvents(g);
  events.emit(EV.MATCH_INCOMING, { match: { mode: 'rise' } });
  await g.riseLoad;
  const died = (finish) => {
    g.localDead = false;
    if (finish) se.handle({ type: 'finish', id: 1, by: 4, ...finish }, snap, true);
    se.handle(kill({ killer: 4, victim: 1 }), snap, true);
    return g.deathInfo;
  };
  const bled = died({ bleed: true });
  assert.equal(bled.bleed, true, 'bled out');
  assert.equal(bled.killerName, 'Marlow', 'credited to the dropper');
  assert.equal(died({ bleed: false }).bleed, false, 'finished by hand');
  assert.equal(died(null).bleed, false, 'a plain kill');
});

test('the local down: getDownInfo while it lasts, the slots reset at the down and the rise, the rise on the bus', async () => {
  const { g, events, seen } = stubGame();
  const se = createServerEvents(g);
  events.emit(EV.MATCH_INCOMING, { match: { mode: 'rise' } });
  await g.riseLoad;
  se.handle({ type: 'down', id: 1, by: 4, cause: 0, ms: 4000, time: 5000 }, snap, true);
  assert.deepEqual(g.rise.downInfo(), { at: 5000, until: 9000, byId: 4, byName: 'Marlow' });
  assert.equal(g.resets, 1, 'the sidearm in hand: the primary is what comes back');
  assert.ok(seen.some(([n, p]) => n === EV.PLAYER_DOWNED && p.local));
  se.handle({ type: 'rise', id: 1, by: 5, hp: 50 }, snap, true);
  assert.equal(g.rise.downInfo(), null);
  assert.equal(g.resets, 2);
  const rose = seen.find(([n]) => n === EV.PLAYER_ROSE)[1];
  assert.deepEqual([rose.playerId, rose.local, rose.hp, rose.name], [1, true, 50, 'Vasquez']);
});

test('polish 3: a drop says whether the local player made it from its own knees (fromKnees: the rise has it, the drop confirm does not)', async () => {
  const { g, events, seen } = stubGame();
  const se = createServerEvents(g);
  events.emit(EV.MATCH_INCOMING, { match: { mode: 'rise' } });
  await g.riseLoad;
  const drops = () => seen.filter(([n]) => n === EV.PLAYER_DOWNED).map(([, p]) => [p.playerId, p.byId, p.fromKnees]);
  se.handle({ type: 'down', id: 4, by: 1, cause: 0, ms: 4000, time: 5000 }, snap, true);
  // On the knees: the local player drops 5 from there, and the server's rise of it comes right behind.
  se.handle({ type: 'down', id: 1, by: 4, cause: 0, ms: 4000, time: 5100 }, snap, true);
  se.handle({ type: 'down', id: 5, by: 1, cause: 0, ms: 4000, time: 5200 }, snap, true);
  se.handle({ type: 'rise', id: 1, by: 5, hp: 50 }, snap, true);
  // Standing again; another's drop; then a standing drop of the local player's.
  se.handle({ type: 'down', id: 4, by: 5, cause: 0, ms: 4000, time: 5300 }, snap, true);
  se.handle({ type: 'down', id: 5, by: 1, cause: 0, ms: 4000, time: 5400 }, snap, true);
  assert.deepEqual(drops(), [[4, 1, false], [1, 4, false], [5, 1, true], [4, 5, false], [5, 1, false]]);
});

test('the camera drops to the knees over KNEEL_DROP_TIME with a give at its middle, and comes back with the rise', async () => {
  const { g, events } = stubGame();
  createServerEvents(g);
  events.emit(EV.MATCH_INCOMING, { match: { mode: 'rise' } });
  await g.riseLoad;
  const r = g.rise;
  const dt = 1 / 60;
  assert.equal(r.kneelEye(false, 0, dt), 0, 'standing: the eye is the crouch amount it was given');
  let eye = r.kneelEye(true, 0, dt);
  assert.equal(eye, 0, 'the first frame starts where the eye was');
  let maxDip = 0;
  const frames = Math.round(KNEEL_DROP_TIME / dt);
  for (let i = 1; i < frames; i++) {
    const next = r.kneelEye(true, 1, dt);
    assert.ok(next >= eye, 'only down');
    eye = next;
    maxDip = Math.max(maxDip, r.dip);
  }
  assert.ok(eye < 1, `not there before ${KNEEL_DROP_TIME} s (${eye.toFixed(3)})`);
  eye = r.kneelEye(true, 1, dt);
  eye = r.kneelEye(true, 1, dt);
  assert.equal(eye, 1, 'on the knees at KNEEL_DROP_TIME');
  assert.ok(maxDip > KNEEL_DIP * 0.95 && maxDip <= KNEEL_DIP, 'the give of the knee');
  assert.ok(r.dip < 1e-9, 'and none once down');
  assert.equal(r.kneelEye(false, 0.3, dt), 0.3, 'off the knees without a rise (a death): the eye follows the stance again');
});

test('firstmin-2: the rise\'s beat lifts the eye off the knee on an ease-in-out and punches the FOV in, both at rest by RISE_BEAT_MS; a death does neither', async () => {
  assert.ok(RISE_BEAT_MS > 0 && RISE_BEAT_MS < 800, `the beat is under 0.8 s (${RISE_BEAT_MS} ms)`);
  const { g, events } = stubGame();
  createServerEvents(g);
  events.emit(EV.MATCH_INCOMING, { match: { mode: 'rise' } });
  await g.riseLoad;
  const r = g.rise;
  const dt = 1 / 60;
  const kneel = () => {
    for (let i = 0; i < 30; i++) r.kneelEye(true, 1, dt);
    assert.equal(r.fov, 1, 'no punch on the knees');
  };
  kneel();
  r.handle({ type: 'rise', id: 1, by: 4, hp: 50, time: 5000 }, snap, true);
  // The sim stands at its own pace (here at once): the picture lifts from the knee.
  let eye = r.kneelEye(false, 0, dt);
  assert.equal(eye, 1, 'the first frame starts on the knee');
  assert.ok(Math.abs(r.fov - (1 - RISE_FOV_PUNCH)) < 1e-9, `the punch in (${r.fov})`);
  const steps = [];
  let fov = r.fov;
  const frames = Math.ceil(RISE_BEAT_MS / 1000 / dt);
  for (let i = 1; i <= frames; i++) {
    const next = r.kneelEye(false, 0, dt);
    assert.ok(next <= eye + 1e-12, 'only up');
    assert.ok(r.fov >= fov - 1e-12, 'the punch only eases out');
    steps.push(eye - next);
    eye = next;
    fov = r.fov;
  }
  assert.equal(eye, 0, 'standing by the end of the beat');
  assert.equal(r.fov, 1, 'the field of view at rest by the end of the beat');
  // Ease-in-out: slow off the knee, quick in the middle, slow into the stance.
  const liftFrames = Math.round((RISE_LIFT * RISE_BEAT_MS) / 1000 / dt);
  const mid = steps[Math.floor(liftFrames / 2)];
  assert.ok(steps[0] < mid / 4 && steps[liftFrames - 2] < mid / 2, `slow, quick, slow (${steps[0].toFixed(4)} / ${mid.toFixed(4)} / ${steps[liftFrames - 2].toFixed(4)})`);
  assert.equal(r.kneelEye(false, 0.2, dt), 0.2, 'after the beat the eye is the stance\'s');
  // A death off the knees: no lift, no punch.
  kneel();
  r.clear();
  assert.equal(r.kneelEye(false, 0, dt), 0);
  assert.equal(r.fov, 1);
  // A rise, then a death inside the beat: everything at rest at once.
  kneel();
  r.handle({ type: 'rise', id: 1, by: 4, hp: 50, time: 5000 }, snap, true);
  r.kneelEye(false, 0, dt);
  r.kneelEye(false, 0, dt);
  r.clear();
  assert.equal(r.kneelEye(false, 0, dt), 0);
  assert.equal(r.fov, 1);
  // Another player's rise is not the local camera's.
  kneel();
  r.handle({ type: 'rise', id: 4, by: 1, hp: 50, time: 5000 }, snap, true);
  assert.equal(r.kneelEye(true, 1, dt), 1);
});
