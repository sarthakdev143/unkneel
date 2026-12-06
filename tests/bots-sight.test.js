// Bots and concealment (CONTRACT 5.1, 6.6): what hides a player from a player
// hides it from a bot. A real server Match, the real BotMatchApi and real bot
// brains on a small purpose-built map: a bush on a planter, a sign board, a
// cloth screen and an awning, none of which stops a bullet. A bot does not
// pick up an enemy every sight line to which is blocked, even though bullets
// would pass; one partly in view is seen, and aimed at only where it shows.
// A hidden enemy that fires is heard: the bot turns to the noise but does not
// shoot. Skips while server/match.js is absent or the simulation has placeholders.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MapBuilder } from '../shared/maps/builder.js';
import { simStatus } from '../shared/simStatus.js';
import { TEAM, PHASE, TICK_MS, BUTTON, ZONE } from '../shared/constants.js';
import { botLoadout } from '../shared/loadouts.js';
import { getEyePos, zoneCenter } from '../shared/pose.js';
import { angleDiff } from '../shared/math.js';

let Match = null;
let bots = null;
let ensureNav = null;
let why = '';
try {
  ({ Match } = await import('../server/match.js'));
  bots = await import('../server/bots/index.js');
  ({ ensureNav } = await import('../server/bots/nav/cache.js'));
} catch (err) {
  why = `server/match.js not usable yet (${String((err && err.message) || err).split('\n')[0]})`;
}
const status = simStatus();
const skip = !Match ? why : !status.all ? `shared/sim placeholders: ${status.placeholders.join(', ')}` : false;

const HEAD = 1 << ZONE.HEAD;
const CHEST = 1 << ZONE.TORSO;
const LEGS = 1 << ZONE.LIMB;
/** Facing +Z (south): yaw 0 faces -Z. */
const SOUTH = Math.PI;

/**
 * The lab: a 60 m yard. Lanes run north to south; the bot stands at z = -12, the target just
 * south of the cover at z = 0.
 *   x = 0    a 0.6 m sandstone planter with a bush on it (the bush is the only thing over 0.6 m)
 *   x = 12   a sign board, its panel 1.5 to 2.4 m up
 *   x = -12  a cloth screen 0.9 to 2.2 m up (a trim marked sight)
 *   x = 20   a wall with an awning on its west face, an 8 m platform west of it
 * @param {{bush?: boolean}} [opts] bush: false leaves the planter bare (the control)
 */
function lab({ bush = true } = {}) {
  const b = new MapBuilder({ id: 'sightlab', name: 'Sight Lab' });
  b.bounds([-30, -1, -30], [30, 14, 30]);
  b.ground('concrete');
  b.perimeter({ height: 6, surface: 'concrete' });
  for (const [x, z] of [[-26, -26], [-22, -26], [26, 26], [22, 26]]) {
    b.spawn(x < 0 ? 'alpha' : 'bravo', x, 0, z);
    b.spawn('ffa', x, 0, z);
  }
  b.box([-1, 0, -0.6], [1, 0.6, 0.6], 'sandstone');
  if (bush) b.prop('bush', 0, 0.6, 0, 20);
  b.prop('sign_board', 12, 0, 0, 0, { text: 'YARD 2' });
  b.trim([-13, 0.9, -0.05], [-11, 2.2, 0.05], 'fabric', { sight: true });
  b.box([20, 0, -4], [20.3, 4, 4], 'concrete');
  b.prop('awning', 20, 2.8, 0, 90);
  b.box([14, 0, -2], [16, 8, 2], 'concrete');
  return b.finish({ minTeamSpawns: 1, minFfaSpawns: 1, sealed: true });
}

/**
 * A two-player match on the lab, live: a real bot brain (id 1, alpha) and a scripted target
 * (id 2, bravo) whose brain returns `script(tick)`. Both bodies are pinned where the test puts
 * them (the brains still turn, aim and shoot).
 */
function duel(mapDef, { bot, target, botYaw = SOUTH, difficulty = 'veteran', seed = 1, targetLoadout = null, script = () => ({ buttons: 0, yaw: 0, pitch: 0, slot: 0 }) }) {
  const settings = { mapId: mapDef.id, mode: 'tdm', scoreLimit: 1000, timeLimit: 600, botCount: 2, botDifficulty: difficulty, public: false };
  let time = 1000;
  const match = new Match(null, { mapDef, settings, seed, startTime: time, bots });
  const me = match.addPlayer({ id: 1, name: 'Bot', team: TEAM.ALPHA, isBot: true, loadout: botLoadout(1), conn: null, loaded: true });
  const them = match.addPlayer({ id: 2, name: 'Target', team: TEAM.BRAVO, isBot: true, loadout: targetLoadout || botLoadout(2), conn: null, loaded: true });
  ensureNav(match.world, mapDef);
  let tick = 0;
  them.brain = { think: () => script(tick), onEvent() {}, dispose() {} };
  for (let guard = 0; match.phase !== PHASE.LIVE && guard < 4000; guard++) match.step((time += TICK_MS));
  assert.equal(match.phase, PHASE.LIVE);
  const place = (p, at, yaw) => {
    const s = p.state;
    s.x = at[0];
    s.y = at[1];
    s.z = at[2];
    s.vx = s.vy = s.vz = 0;
    if (yaw !== undefined) s.yaw = yaw;
    s.spawnProt = 0;
  };
  place(me, bot, botYaw);
  place(them, target, 0);
  const brain = me.brain;
  const log = { fireTicks: 0, fireHidden: 0, aimedHidden: 0, aimed: [0, 0, 0], noticedAt: -1, awareHidden: 0, minTurn: Math.PI, targetShots: 0 };
  const emit = match.emit.bind(match);
  match.emit = (ev) => {
    if (ev.type === 'fire' && ev.id === 2) log.targetShots++;
    emit(ev);
  };
  const think = brain.think.bind(brain);
  brain.think = (dt) => {
    const out = think(dt);
    const b = brain.bot;
    const mask = match.api.sightMask(1, 2);
    if (b.fightId === 2 && mask !== 0) {
      log.aimed[b.aimZone]++;
      if (!(mask & (1 << b.aimZone))) log.aimedHidden++;
    }
    if (out.buttons & BUTTON.FIRE) {
      log.fireTicks++;
      if (mask === 0) log.fireHidden++;
    }
    if (mask === 0 && b.senses.aware[2] > 0) log.awareHidden++;
    if (b.senses.noticed[2] && log.noticedAt < 0) log.noticedAt = tick;
    // How close the bot's view came to the target's direction.
    const dir = Math.atan2(-(them.state.x - me.state.x), -(them.state.z - me.state.z));
    log.minTurn = Math.min(log.minTurn, Math.abs(angleDiff(out.yaw, dir)));
    return out;
  };
  const run = (ticks) => {
    for (let i = 0; i < ticks; i++) {
      tick++;
      match.step((time += TICK_MS));
      // Pinned: the test decides where the bodies are.
      place(me, bot);
      place(them, target);
    }
  };
  return { match, me, them, api: match.api, world: match.world, log, run, bot: () => brain.bot };
}

const CROUCH = () => ({ buttons: BUTTON.CROUCH, yaw: 0, pitch: 0, slot: 0 });

test('the lab is what the tests think it is: only sight blockers hide the targets, bullets pass them', { skip }, () => {
  const map = lab();
  const props = (type) => map.props.map((p, i) => [p, i]).filter(([p]) => p.type === type).map(([, i]) => i);
  assert.equal(map.sightBlockers.filter((s) => props('bush').includes(s.prop)).length, 1);
  assert.equal(map.sightBlockers.filter((s) => props('sign_board').includes(s.prop)).length, 1);
  assert.equal(map.sightBlockers.filter((s) => s.solid >= 0).length, 1, 'the screen');
  const d = duel(map, { bot: [0, 0, -12], target: [0, 0, 1.2], script: CROUCH });
  d.run(30);
  const s = d.them.state;
  assert.ok(s.crouchT > 0.95, 'the target is down');
  const eye = getEyePos({ x: 0, y: 0, z: 0 }, d.me.state);
  const pt = { x: 0, y: 0, z: 0 };
  for (const zone of [ZONE.HEAD, ZONE.TORSO]) {
    zoneCenter(pt, s.x, s.y, s.z, s.crouchT, zone);
    assert.equal(d.world.lineOfSight(eye.x, eye.y, eye.z, pt.x, pt.y, pt.z), true, `zone ${zone}: no solid in the way: a bullet gets there`);
    assert.equal(d.world.sightLine(eye.x, eye.y, eye.z, pt.x, pt.y, pt.z), false, `zone ${zone}: the bush hides it`);
  }
  d.match.dispose();
});

test('canSee and sightMask: every sample blocked is unseen; a partial view shows exactly the parts in view', { skip }, () => {
  const map = lab();
  // Crouched behind the bush on its planter: the planter hides the legs, the bush the chest and head.
  let d = duel(map, { bot: [0, 0, -12], target: [0, 0, 1.2], script: CROUCH });
  d.run(30);
  assert.equal(d.api.sightMask(1, 2), 0);
  assert.equal(d.api.canSee(1, 2), false);
  d.match.dispose();
  // Standing there: the head clears the bush.
  d = duel(map, { bot: [0, 0, -12], target: [0, 0, 1.2] });
  d.run(30);
  assert.equal(d.api.sightMask(1, 2), HEAD);
  assert.equal(d.api.canSee(1, 2), true);
  d.match.dispose();
  // Standing behind the sign board: the panel hides the head, the chest and legs show under it.
  d = duel(map, { bot: [12, 0, -12], target: [12, 0, 0.5] });
  d.run(5);
  assert.equal(d.api.sightMask(1, 2), CHEST | LEGS);
  d.match.dispose();
  // Behind the screen: only the legs.
  d = duel(map, { bot: [-12, 0, -12], target: [-12, 0, 0.6] });
  d.run(5);
  assert.equal(d.api.sightMask(1, 2), LEGS);
  assert.equal(d.api.canSee(1, 2), true);
  // lineOfSight (what the brains use for cover and aim checks) stops at the screen too.
  const eye = getEyePos({ x: 0, y: 0, z: 0 }, d.me.state);
  assert.equal(d.api.lineOfSight(eye.x, eye.y, eye.z, -12, 1.3, 0.6), false);
  assert.equal(d.api.lineOfSight(eye.x, eye.y, eye.z, -12, 0.4, 0.6), true);
  d.match.dispose();
  // Under the awning, seen from the platform: the cloth hides all of him from above.
  d = duel(map, { bot: [15.5, 8, 0], target: [19.6, 0, 0], botYaw: -Math.PI / 2 });
  d.run(5);
  assert.equal(d.api.sightMask(1, 2), 0, 'the awning hides a man under it from above');
  d.match.dispose();
  // In the open, everything shows.
  d = duel(map, { bot: [6, 0, -12], target: [6, 0, 1] });
  d.run(5);
  assert.equal(d.api.sightMask(1, 2), HEAD | CHEST | LEGS);
  d.match.dispose();
});

test('a bot never picks up an enemy hidden behind a bush, though a bullet would pass: control, the same spot without the bush', { skip }, () => {
  for (const seed of [1, 2, 3]) {
    const d = duel(lab(), { bot: [0, 0, -12], target: [0, 0, 1.2], script: CROUCH, seed });
    d.run(600);
    assert.equal(d.log.noticedAt, -1, `seed ${seed}: never noticed`);
    assert.equal(d.log.awareHidden, 0, `seed ${seed}: not even half noticed`);
    assert.equal(d.log.fireTicks, 0, `seed ${seed}: never a shot`);
    assert.equal(d.bot().fightId, 0);
    d.match.dispose();
  }
  // Control: with the planter bare the crouched head shows over it, and the same bot finds him.
  const c = duel(lab({ bush: false }), { bot: [0, 0, -12], target: [0, 0, 1.2], script: CROUCH, seed: 1 });
  c.run(600);
  assert.ok(c.log.noticedAt >= 0 && c.log.noticedAt < 300, `found within 5 s without the bush (tick ${c.log.noticedAt})`);
  assert.ok(c.log.fireTicks > 0, 'and shot at');
  c.match.dispose();
});

test('a bot sees an enemy partly in view and aims only at what shows: the chest under a sign, the legs under a screen', { skip }, () => {
  let aimedHead = 0;
  for (const seed of [1, 2, 3, 4]) {
    // Under the sign: head hidden. Veterans like the head; none may aim there.
    const d = duel(lab(), { bot: [12, 0, -12], target: [12, 0, 0.5], seed });
    d.run(420);
    assert.ok(d.log.noticedAt >= 0, `seed ${seed}: the chest and legs under the sign are seen`);
    assert.ok(d.log.fireTicks > 0, `seed ${seed}: and shot at`);
    assert.equal(d.log.fireHidden, 0);
    assert.equal(d.log.aimedHidden, 0, `seed ${seed}: never aimed at a part out of sight (${JSON.stringify(d.log.aimed)})`);
    aimedHead += d.log.aimed[ZONE.HEAD];
    assert.ok(d.log.aimed[ZONE.TORSO] > 0);
    d.match.dispose();
  }
  assert.equal(aimedHead, 0, 'not once at the hidden head');
  // Behind the screen only the legs show: the legs are the aim.
  const s = duel(lab(), { bot: [-12, 0, -12], target: [-12, 0, 0.6], seed: 5 });
  s.run(420);
  assert.ok(s.log.noticedAt >= 0, 'the legs are enough to be seen');
  assert.ok(s.log.fireTicks > 0);
  assert.equal(s.log.aimedHidden, 0, `aim ${JSON.stringify(s.log.aimed)}`);
  assert.ok(s.log.aimed[ZONE.LIMB] > 0 && s.log.aimed[ZONE.HEAD] === 0 && s.log.aimed[ZONE.TORSO] === 0, `only the legs (${JSON.stringify(s.log.aimed)})`);
  s.match.dispose();
});

test('a hidden enemy that fires is heard: the bot turns toward the noise, never shoots, never sees him', { skip }, () => {
  // The target fires short bursts into the sky from behind the bush; the bot faces away to begin with.
  const script = (tick) => ({ buttons: BUTTON.CROUCH | (tick % 40 < 6 ? BUTTON.FIRE : 0) | (tick % 400 === 200 ? BUTTON.RELOAD : 0), yaw: 0, pitch: 1.2, slot: 0 });
  // The target's gun is pinned here: the scenario is about hearing a gun, not about which gun
  // it is (the presets rotate as they are added, and a semi-automatic rifle fires one round a
  // burst, which is fewer than the scenario needs).
  const targetLoadout = { primary: 'kr7', secondary: 'p9', tactical: 'flash' };
  for (const seed of [1, 2]) {
    const d = duel(lab(), { bot: [0, 0, -12], target: [0, 0, 1.2], botYaw: 0, targetLoadout, script, seed });
    d.run(480);
    assert.ok(d.log.targetShots > 10, `the target fired (${d.log.targetShots} shots)`);
    assert.ok(d.log.minTurn < 0.45, `seed ${seed}: the bot turned toward the gunfire (closest ${d.log.minTurn.toFixed(2)} rad)`);
    assert.equal(d.log.fireTicks, 0, `seed ${seed}: no shot at what it cannot see`);
    assert.equal(d.log.noticedAt, -1, `seed ${seed}: and no sighting`);
    d.match.dispose();
  }
});
