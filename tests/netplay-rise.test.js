// RISE on the client's game side (CONTRACT 6.4, 8.5): game/rise.js, a chunk serverEvents.js loads
// with the first Rise match. down / finish / rise into the bus, the local down, one killfeed line for
// a finish, and the camera's drop to the knees.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EV, createEventBus } from '../shared/events.js';
import { createServerEvents } from '../client/src/game/serverEvents.js';
import { KNEEL_DROP_TIME, KNEEL_DIP, RISE_FOV_PUNCH, RISE_EYE_LAG } from '../client/src/game/rise.js';
import { eyeHeight } from '../shared/pose.js';
import { MOVE } from '../shared/constants.js';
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

test('firstmin-2: the rise\'s beat lifts the eye off the knee and punches the FOV in, at rest by RISE_BEAT_MS; the drawn eye never trails the sim\'s by more than RISE_EYE_LAG (main\'s own 5.5 cm) at 0, 60 or 150 ms of latency; a death does neither', async () => {
  assert.ok(RISE_BEAT_MS > 0 && RISE_BEAT_MS < 800, `the beat is under 0.8 s (${RISE_BEAT_MS} ms)`);
  assert.ok(Math.abs(RISE_EYE_LAG - 0.055) < 1e-9, 'main\'s crouch easing trails the sim eye by 5.5 cm at most');
  const smooth = (x) => x * x * (3 - 2 * x);
  // Main's own trail: the eased crouch (localPlayer: smoothstep of crouchT) against the sim's eye.
  let mainLag = 0;
  for (let x = 0; x <= 1; x += 0.001) mainLag = Math.max(mainLag, eyeHeight(x) - eyeHeight(smooth(x)));
  assert.ok(mainLag <= RISE_EYE_LAG + 1e-3 && mainLag > RISE_EYE_LAG - 2e-3, `main trails by ${mainLag.toFixed(4)} m`);
  const { g, events } = stubGame();
  createServerEvents(g);
  events.emit(EV.MATCH_INCOMING, { match: { mode: 'rise' } });
  await g.riseLoad;
  const r = g.rise;
  const dt = 1 / 60;
  const kneel = () => {
    for (let i = 0; i < 30; i++) r.kneelEye(true, 1, dt, 1);
    assert.equal(r.fov, 1, 'no punch on the knees');
  };
  for (const latencyMs of [0, 60, 150]) {
    kneel();
    r.handle({ type: 'rise', id: 1, by: 4, hp: 50, time: 5000 }, snap, true);
    // The rise arrives with the snapshot that stands the player: by then the server has been standing for
    // the latency, so the reconciled sim crouch is that far up already, and it stands at the sim's own rate.
    let crouchT = Math.max(0, 1 - latencyMs / 1000 / MOVE.CROUCH_TIME);
    let worst = 0;
    let felt = 0;
    let eye = 1;
    let fov = 0;
    const frames = Math.ceil(RISE_BEAT_MS / 1000 / dt) + 1;
    for (let i = 0; i <= frames; i++) {
      const drawn = r.kneelEye(false, smooth(crouchT), dt, crouchT);
      worst = Math.max(worst, eyeHeight(crouchT) - eyeHeight(drawn));
      felt = Math.max(felt, drawn - smooth(crouchT));
      assert.ok(drawn <= eye + 1e-12, `${latencyMs} ms: only up`);
      if (i === 0) assert.ok(Math.abs(r.fov - (1 - RISE_FOV_PUNCH)) < 1e-9, `the punch in (${r.fov})`);
      else assert.ok(r.fov >= fov - 1e-12, 'the punch only eases out');
      eye = drawn;
      fov = r.fov;
      crouchT = Math.max(0, crouchT - dt / MOVE.CROUCH_TIME);
    }
    assert.ok(worst <= RISE_EYE_LAG + 1e-9, `${latencyMs} ms: the drawn eye trails the sim by ${(worst * 100).toFixed(1)} cm at most`);
    if (latencyMs === 0) assert.ok(felt > 0.02, `a lift you see, inside that bound (${felt.toFixed(3)} below main's eased eye)`);
    assert.equal(eye, 0, `${latencyMs} ms: standing by the end of the beat`);
    assert.equal(r.fov, 1, 'the field of view at rest by the end of the beat');
  }
  assert.equal(r.kneelEye(false, 0.2, dt, 0.2), 0.2, 'after the beat the eye is the stance\'s');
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

test("while the killcam plays, the live match's downs, rises and the player's own late hits, popups and medals are held back; their state is kept and the feed keeps its kills", async () => {
  const { g, events, seen } = stubGame();
  for (const name of [EV.HIT_DEALT, EV.MEDAL]) events.on(name, (p) => seen.push([name, { ...p }]));
  const se = createServerEvents(g);
  events.emit(EV.MATCH_INCOMING, { match: { mode: 'rise' } });
  await g.riseLoad;
  let viewing = true;
  g.killcam = { viewing: () => viewing, phase: () => 'play' };
  const hit = { type: 'hit', victim: 4, attacker: 1, dmg: 40, zone: 1, x: 0, y: 1, z: 0, hp: 0, fatal: true, cause: 0, sx: 0, sy: 1, sz: 0, time: 5000 };
  const play = () => {
    seen.length = 0;
    // The local player's frag, thrown before its death, drops 4 and finishes 5 (a medal on it).
    se.handle(hit, snap, true);
    se.handle({ type: 'down', id: 4, by: 1, cause: 0, ms: 4000, time: 5000 }, snap, true);
    se.handle({ type: 'rise', id: 5, by: 4, hp: 50, time: 5000 }, snap, true);
    se.handle({ type: 'finish', id: 5, by: 1, bleed: false }, snap, true);
    se.handle(kill({ victim: 5, medals: 1 }), snap, true);
    return seen.map(([n]) => n);
  };
  const held = play();
  assert.deepEqual(held, [EV.KILL], 'only the feed\'s kill while it plays');
  assert.equal(seen[0][1].finished, true, 'the finish was kept (state), the kill line says so');
  viewing = false;
  const live = play();
  for (const name of [EV.HIT_DEALT, EV.PLAYER_DOWNED, EV.PLAYER_ROSE, EV.KILL, EV.SCORE_POPUP, EV.MEDAL]) assert.ok(live.includes(name), `${name} when no killcam plays`);
});
