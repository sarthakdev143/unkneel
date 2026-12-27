// A brain against a fake BotMatchApi: a little arena on the test range in
// which the bot's own body is moved by the real simulation while the test
// decides what the brain is allowed to see. Checks the hard rules (never NaN,
// never the trigger without canSee, nothing while blind or dead or before the
// match is live), that the aim is a human's (reaction time, no snap turns)
// and the think-time budget.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { initMaps, loadMap } from '../shared/maps/index.js';
import { createWorld } from '../shared/sim/world.js';
import { stepPlayer } from '../shared/sim/playerSim.js';
import { createPlayerState, resetForSpawn, killPlayerState, createInputCmd, createSimOut, resetSimOut, heldWeaponId } from '../shared/playerState.js';
import { BUTTON, LEAN_BUTTONS, DT, TICK_MS, PHASE, RAY, PITCH_LIMIT, KNIFE_SLOT, ZONE } from '../shared/constants.js';
import { cmdSlot } from '../shared/protocol.js';
import { WEAPONS } from '../shared/weapons.js';
import { getEyePos, chestHeight, headHeight } from '../shared/pose.js';
import { mulberry32, wrapAngle, angleDiff } from '../shared/math.js';
import { createBotBrain, prepareBots } from '../server/bots/index.js';
import { buildNavNow, clearNavCache } from '../server/bots/nav/cache.js';
import { SKILLS } from '../server/bots/skill.js';
import { ERRAND, vantageWeight } from '../server/bots/errands.js';
import { roam } from '../server/bots/roam.js';
import { thinkStats, thinkBudget, THINK_MEAN_US, THINK_P99_US } from '../server/bots/dev/report.js';


let mapDef;
let world;

before(async () => {
  await initMaps({ build: true });
  mapDef = await loadMap('testrange');
  world = createWorld(mapDef);
});

const _eye = { x: 0, y: 0, z: 0 };

/**
 * A fake match: bodies stepped by the real simulation, a BotMatchApi over
 * them, and switches for what the brains can perceive.
 */
function createArena({ mode = 'ffa', seed = 1, navReady = true } = {}) {
  if (navReady) buildNavNow(world, mapDef);
  else clearNavCache();
  const rng = mulberry32(seed);
  /** @type {Map<number, any>} */
  const bodies = new Map();
  const arena = {
    time: 5000, tick: 0, phase: PHASE.LIVE,
    /** 'world' = real line of sight; 'never' = nobody sees anybody; 'always' = everybody sees everybody. */
    sight: 'world',
    flashedUntil: 0,
    /** Id of a body that keeps "firing" (the firing flag and a gunfire sound twice a second), or 0. */
    noisy: 0,
    /** A cmd slot every body is held on whatever its brain asks for (-1: the brain's own slot). */
    forceSlot: -1,
    canSeeCalls: 0,
    /** Per tick, per bot: what canSee answered for (bot, anyone) this tick. */
    sawThisTick: new Map(),
    heard: new Map(),
    api: null,
    bodies,
    add(id, team, x, z, yaw, loadout = { primary: 'kr7', secondary: 'p9', tactical: 'flash' }) {
      const state = createPlayerState(id);
      state.team = team;
      resetForSpawn(state, x, 0.5, z, yaw, loadout);
      state.spawnProt = 0;
      const body = { id, state, cmd: createInputCmd(), out: createSimOut(), brain: null, firingUntil: 0, log: { fireTicks: 0, blindFire: 0, shots: 0, maxTurn: 0, lastYaw: yaw } };
      bodies.set(id, body);
      // Let it drop onto the ground and finish drawing its weapon.
      for (let i = 0; i < 60; i++) stepPlayer(state, body.cmd, world, DT, resetSimOut(body.out));
      body.cmd.yaw = yaw;
      return body;
    },
    brain(id, difficulty) {
      const body = bodies.get(id);
      body.brain = createBotBrain(arena.api, id, difficulty);
      return body.brain;
    },
    /** One tick: every brain thinks, every body with a brain is stepped by the real simulation. */
    step(check) {
      arena.time += TICK_MS;
      arena.tick++;
      arena.sawThisTick.clear();
      if (arena.noisy && arena.tick % 30 === 0) {
        const src = bodies.get(arena.noisy);
        src.firingUntil = arena.time + 600;
        for (const body of bodies.values()) {
          if (!body.brain || body.id === arena.noisy) continue;
          const list = arena.heard.get(body.id) || [];
          list.push({ kind: 'gunfire', x: src.state.x, y: src.state.y, z: src.state.z, sourceId: src.id, team: src.state.team, time: arena.time, loudness: 70 });
          arena.heard.set(body.id, list);
        }
      }
      for (const body of bodies.values()) {
        if (!body.brain) continue;
        const fields = body.brain.think(DT);
        if (check) check(body, fields);
        const log = body.log;
        const pressed = (fields.buttons & (BUTTON.FIRE | BUTTON.MELEE)) !== 0;
        if (pressed) {
          log.fireTicks++;
          if (!arena.sawThisTick.get(body.id)) log.blindFire++;
        }
        const turn = Math.abs(angleDiff(log.lastYaw, fields.yaw));
        if (turn > log.maxTurn) log.maxTurn = turn;
        log.lastYaw = fields.yaw;
        const cmd = body.cmd;
        cmd.seq = body.state.lastSeq + 1;
        cmd.buttons = arena.phase === PHASE.LIVE ? fields.buttons | 0 : 0;
        cmd.yaw = wrapAngle(fields.yaw);
        cmd.pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, fields.pitch));
        cmd.slot = arena.forceSlot >= 0 ? arena.forceSlot : cmdSlot(fields.slot);
        cmd.rt = arena.time;
        if (!body.state.alive) continue;
        const out = resetSimOut(body.out);
        stepPlayer(body.state, cmd, world, DT, out);
        if (out.fired) {
          log.shots++;
          body.firingUntil = arena.time + 200;
          const ev = { type: 'fire', tick: arena.tick, id: body.id, w: WEAPONS[out.shot.weapon].index, seq: out.shot.seq, ox: out.shot.ox, oy: out.shot.oy, oz: out.shot.oz, ends: [] };
          for (const other of bodies.values()) other.brain?.onEvent(ev);
        }
      }
    },
    run(ticks, check) {
      for (let i = 0; i < ticks; i++) arena.step(check);
    },
  };
  const views = [];
  const worldSight = (ax, ay, az, bx, by, bz) => world.lineOfSight(ax, ay, az, bx, by, bz, RAY.BULLET);
  arena.api = {
    world, mapDef, mode,
    time: () => arena.time,
    tick: () => arena.tick,
    phase: () => arena.phase,
    self: (id) => bodies.get(id)?.state || null,
    players() {
      views.length = 0;
      for (const b of bodies.values()) {
        const s = b.state;
        views.push({
          id: s.id, team: s.team, alive: s.alive, x: s.x, y: s.y, z: s.z, vx: s.vx, vy: s.vy, vz: s.vz, yaw: s.yaw, pitch: s.pitch,
          crouchT: s.crouchT, health: s.health, weaponId: heldWeaponId(s), protected: s.spawnProt > 0, firing: arena.time < b.firingUntil,
        });
      }
      return views;
    },
    isEnemy(a, b) {
      const pa = bodies.get(a);
      const pb = bodies.get(b);
      return !!pa && !!pb && a !== b && (mode === 'ffa' || pa.state.team !== pb.state.team);
    },
    lineOfSight: (ax, ay, az, bx, by, bz) => arena.sight !== 'never' && worldSight(ax, ay, az, bx, by, bz),
    smokeBlocked: () => arena.sight === 'never',
    canSee(fromId, toId) {
      arena.canSeeCalls++;
      const a = bodies.get(fromId);
      const b = bodies.get(toId);
      if (!a || !b) return false;
      let sees = false;
      if (arena.sight === 'always') sees = true;
      else if (arena.sight === 'world') {
        getEyePos(_eye, a.state);
        const t = b.state;
        sees = worldSight(_eye.x, _eye.y, _eye.z, t.x, t.y + headHeight(t.crouchT), t.z) || worldSight(_eye.x, _eye.y, _eye.z, t.x, t.y + chestHeight(t.crouchT), t.z);
      }
      if (sees) arena.sawThisTick.set(fromId, true);
      return sees;
    },
    /** canSee's answer as a zone mask (head, chest; the fake does not look at the legs). */
    sightMask(fromId, toId) {
      if (!arena.api.canSee(fromId, toId)) return 0;
      if (arena.sight === 'always') return (1 << ZONE.HEAD) | (1 << ZONE.TORSO) | (1 << ZONE.LIMB);
      const a = bodies.get(fromId);
      const t = bodies.get(toId).state;
      getEyePos(_eye, a.state);
      return (worldSight(_eye.x, _eye.y, _eye.z, t.x, t.y + headHeight(t.crouchT), t.z) ? 1 << ZONE.HEAD : 0) | (worldSight(_eye.x, _eye.y, _eye.z, t.x, t.y + chestHeight(t.crouchT), t.z) ? 1 << ZONE.TORSO : 0);
    },
    heard: (id) => {
      const list = arena.heard.get(id) || [];
      arena.heard.set(id, []);
      return list;
    },
    projectiles: () => [],
    smokes: () => [],
    flashedUntil: () => arena.flashedUntil,
    spawns: (team) => (team === 1 ? mapDef.spawns.alpha : team === 2 ? mapDef.spawns.bravo : mapDef.spawns.ffa),
    random: rng,
  };
  prepareBots(arena.api);
  return arena;
}

function assertFields(fields, where) {
  assert.ok(Number.isFinite(fields.yaw), `yaw is finite ${where} (${fields.yaw})`);
  assert.ok(Number.isFinite(fields.pitch), `pitch is finite ${where} (${fields.pitch})`);
  assert.ok(Number.isInteger(fields.buttons) && fields.buttons >= 0, `buttons is a bit mask ${where} (${fields.buttons})`);
  assert.ok(fields.slot === 0 || fields.slot === 1, `slot is 0 or 1 ${where} (${fields.slot})`);
  assert.ok(Math.abs(fields.pitch) <= PITCH_LIMIT + 1e-9, `pitch within limits ${where}`);
}

/** An open stretch of the test range: the shooter in the west yard, the target due east of it. */
const SHOOTER = { x: -14, z: 6.5 };
const TARGET = { x: -2, z: 6.5 };
const EAST = -Math.PI / 2;

function duel(difficulty, opts = {}) {
  const arena = createArena(opts);
  // The bot starts with its back to the target, so sight alone does not mean noticed.
  arena.add(1, 1, SHOOTER.x, SHOOTER.z, opts.facing ?? EAST, opts.loadout);
  arena.add(2, 2, TARGET.x, TARGET.z, Math.PI / 2);
  arena.brain(1, difficulty);
  // An enemy that keeps firing is found by anyone; a silent, motionless one is another matter (see below).
  arena.noisy = opts.silent ? 0 : 2;
  return arena;
}

test('the fake arena is what the test thinks it is: open ground, line of sight between the two', () => {
  const arena = duel('regular');
  arena.canSeeCalls = 0;
  assert.equal(arena.api.canSee(1, 2), true, 'shooter and target see each other');
  const s = arena.bodies.get(1).state;
  assert.ok(s.onGround && Math.abs(s.x - SHOOTER.x) < 0.01, 'the shooter stands where it was put');
});

for (const difficulty of ['recruit', 'regular', 'veteran']) {
  test(`${difficulty}: 40 s against a visible enemy: finite output every tick, shots fired, never without canSee`, () => {
    const arena = duel(difficulty, { seed: 7 });
    arena.run(2400, (body, fields) => assertFields(fields, `at tick ${arena.tick}`));
    const log = arena.bodies.get(1).log;
    assert.ok(log.shots > 5, `it shoots at an enemy standing in the open (${log.shots} shots)`);
    assert.equal(log.blindFire, 0, 'FIRE / MELEE only on ticks in which canSee said yes');
    assert.equal(arena.bodies.get(1).brain.faults, 0, 'no internal error was swallowed');
  });
}

test('faults: a brain that keeps throwing is recreated, not benched to a statue', () => {
  const arena = duel('regular');
  const brain = arena.bodies.get(1).brain;
  const first = brain.bot;
  brain.bot.think = () => { throw new Error('boom'); };
  for (let i = 0; i < 12; i++) brain.think(DT);
  assert.notEqual(brain.bot, first, 'a fresh Bot replaced the faulty one');
  assert.equal(brain.faults, 0, 'fault counter reset after recreation');
  assert.ok(brain.think(DT), 'the recreated brain thinks');
});

test('no line of sight (wall or smoke): 30 s without a single trigger press, still moving and finite', () => {
  for (const difficulty of ['recruit', 'veteran']) {
    const arena = duel(difficulty, { seed: 3 });
    arena.sight = 'never';
    const start = { x: arena.bodies.get(1).state.x, z: arena.bodies.get(1).state.z };
    let far = 0;
    arena.run(1800, (body, fields) => {
      assertFields(fields, `at tick ${arena.tick}`);
      const s = body.state;
      far = Math.max(far, Math.hypot(s.x - start.x, s.z - start.z));
    });
    const log = arena.bodies.get(1).log;
    assert.equal(log.fireTicks, 0, `${difficulty} never presses FIRE or MELEE at an enemy it cannot see`);
    assert.equal(log.shots, 0);
    assert.ok(far > 4, `${difficulty} does not stand about in the open (it got ${far.toFixed(1)} m away)`);
  }
});

test('tactical sprint: a roaming veteran uses it on its runs, never while it has an enemy in sight', () => {
  const roam = duel('veteran', { seed: 5, silent: true });
  roam.sight = 'never';
  let tac = 0;
  let sprint = 0;
  let starts = 0;
  let wasTac = false;
  let idle = 0; // TAC_SPRINT held on consecutive ticks that are not tactical sprinting: a dead bit
  let worstIdle = 0;
  let winded = 0;
  // After a winded spell the bot catches its breath to 60% (BOT_SPRINT_RESUME), not just the sim's 30%.
  let afterWind = false;
  let resumes = 0;
  let resumeLow = 1;
  roam.run(1800, (body, fields) => {
    if (fields.buttons & BUTTON.SPRINT) sprint++;
    if (body.state.tacSprinting) tac++;
    if (body.state.tacSprinting && !wasTac) starts++;
    wasTac = body.state.tacSprinting;
    // A bot obeys the stamina pool (CONTRACT 5.2 rule 13): no SPRINT asked for while winded.
    assert.ok(!(fields.buttons & BUTTON.SPRINT) || !body.state.winded, 'no SPRINT while winded');
    assert.equal(fields.buttons & LEAN_BUTTONS, 0, 'bots never lean');
    if (body.state.winded) winded++;
    if (body.state.winded) afterWind = true;
    else if (afterWind && fields.buttons & BUTTON.SPRINT) {
      afterWind = false;
      resumes++;
      resumeLow = Math.min(resumeLow, body.state.stamina);
    }
    // A nearly spent pool, so it runs dry in the middle of a run (the roam's runs last a few ticks).
    if (body.state.tacSprinting && body.state.stamina > 0.03) body.state.stamina = 0.03;
    if (fields.buttons & BUTTON.TAC_SPRINT) {
      assert.ok(fields.buttons & BUTTON.SPRINT, 'only ever on a sprint');
      idle = body.state.tacSprinting ? 0 : idle + 1;
      worstIdle = Math.max(worstIdle, idle);
    } else {
      idle = 0;
    }
  });
  assert.ok(sprint > 0 && tac > 0, `a veteran on the move tactical-sprints (${tac} of ${sprint} sprint ticks)`);
  // The sim starts one on a press only, so the bot asks with a fresh press once the stamina is back.
  assert.ok(worstIdle <= 2, `no TAC_SPRINT held to no effect (${worstIdle} ticks in a row)`);
  assert.ok(starts >= 2, `more than one tactical sprint in 30 s (${starts})`);
  assert.ok(winded > 0, `the pool ran dry on a run (${winded} winded ticks)`);
  assert.ok(resumes > 0 && resumeLow >= 0.6, `it sprints again only from 60% (${resumes} resumes, lowest at ${resumeLow.toFixed(3)})`);
  const fight = duel('veteran', { seed: 5 });
  fight.sight = 'always';
  // Seeing is not noticing (reaction time, a back turned): once it has engaged (its first trigger
  // pull), it never tactical-sprints while the enemy stays in sight.
  let engaged = false;
  let fightTac = 0;
  fight.run(600, (body, fields) => {
    if (fields.buttons & BUTTON.FIRE) engaged = true;
    if (engaged && fields.buttons & BUTTON.TAC_SPRINT) fightTac++;
  });
  assert.ok(engaged, 'the duel got going');
  assert.equal(fightTac, 0, 'not while it fights');
});

test('lean and slide: a veteran leans into its strafe and slides its approach; a recruit never does', () => {
  const fight = duel('veteran', { seed: 5 });
  fight.sight = 'always';
  let leanTicks = 0;
  fight.run(1800, (body, fields) => {
    if (fields.buttons & LEAN_BUTTONS) leanTicks++;
  });
  assert.ok(leanTicks > 20, `veteran leans in fights (${leanTicks} ticks)`);
  // The slide, primed (a full approach rarely sprints in the arena: roam wishes strafe):
  // a veteran at sprint speed toward a known enemy pulses CROUCH+SPRINT through
  // _applyWishes and the sim starts the slide; a recruit under the same priming never does.
  const approach = createArena({ seed: 5 });
  approach.add(1, 1, -14, 6.5, EAST);
  approach.add(2, 2, TARGET.x, TARGET.z, Math.PI / 2);
  approach.brain(1, 'veteran');
  const prime = (arena) => {
    const body = arena.bodies.get(1);
    const bot = body.brain.bot;
    bot.targetId = 2;
    bot.sprint = true;
    bot.crouch = false;
    bot.leanOn = false;
    bot.fightDist = 10;
    bot.wishX = 1;
    bot.wishZ = 0;
    bot.aim.yaw = EAST;
    // Drive the pulse directly: wishes -> _applyWishes -> one sim step, repeated (the roll
    // is per-tick; a veteran pulses within a few dozen tries, a recruit never).
    for (let i = 0; i < 300 && !body.state.sliding; i++) {
      body.state.vx = 6;
      body.state.vz = 0;
      body.state.sprinting = true;
      body.state.slideCooldown = 0;
      body.state.reloadPhase = 0;
      body.state.equipPhase = 0;
      bot._applyWishes(body.state, arena.time, DT);
      const cmd = body.cmd;
      cmd.seq = body.state.lastSeq + 1;
      cmd.buttons = bot.out.buttons;
      cmd.yaw = bot.out.yaw;
      cmd.pitch = 0;
      cmd.slot = bot.out.slot;
      cmd.rt = arena.time;
      stepPlayer(body.state, cmd, arena.api.world, DT, resetSimOut(body.out));
    }
    return body;
  };
  const vet = prime(approach);
  assert.ok(vet.brain.bot.crouch, 'the veteran pulses into the slide (crouch follows)');
  assert.ok(vet.state.sliding, 'the sim is sliding');
  const shyArena = createArena({ seed: 5 });
  shyArena.add(1, 1, -14, 6.5, EAST);
  shyArena.add(2, 2, TARGET.x, TARGET.z, Math.PI / 2);
  shyArena.brain(1, 'recruit');
  const shyBody = prime(shyArena);
  assert.equal(shyBody.brain.bot.crouch, false, 'recruit does not pulse into a crouch');
  assert.equal(shyBody.state.sliding, false, 'recruit does not slide');
  const shy = duel('recruit', { seed: 5 });
  shy.sight = 'always';
  let rLean = 0;
  let rSlid = false;
  shy.run(1800, (body, fields) => {
    if (fields.buttons & LEAN_BUTTONS) rLean++;
    if (body.state.sliding) rSlid = true;
  });
  assert.equal(rLean, 0, 'recruit never leans');
  assert.equal(rSlid, false, 'recruit never slides');
});

test('sight that comes and goes: every trigger tick is a tick with sight', () => {
  const arena = duel('veteran', { seed: 11 });
  const flicker = mulberry32(99);
  let visible = true;
  arena.run(3000, (body, fields) => assertFields(fields, `at tick ${arena.tick}`));
  // Now flicker the sight every few ticks and keep checking the rule tick by tick.
  const log = arena.bodies.get(1).log;
  log.blindFire = 0;
  log.fireTicks = 0;
  for (let i = 0; i < 3000; i++) {
    if (i % 7 === 0) visible = flicker() < 0.6;
    arena.sight = visible ? 'world' : 'never';
    arena.step();
  }
  assert.equal(log.blindFire, 0);
});

test('flashed: no trigger while blind, and the view does not track the enemy', () => {
  const arena = duel('veteran', { seed: 5 });
  arena.flashedUntil = arena.time + 4000;
  arena.run(230, (body, fields) => assertFields(fields, 'while flashed'));
  const log = arena.bodies.get(1).log;
  assert.equal(log.fireTicks, 0, 'a blind bot does not shoot');
  // Sight returns: it fights again.
  arena.run(900);
  assert.ok(log.shots > 0, 'it shoots once it can see again');
});

test('reaction and aim: no shot before the reaction time, no snap turn, recruits slower than veterans', () => {
  const first = {};
  for (const difficulty of ['recruit', 'regular', 'veteran']) {
    const times = [];
    for (let seed = 1; seed <= 6; seed++) {
      // Facing away from the target (it is 150 degrees off the view axis): out of the view cone at first.
      const arena = duel(difficulty, { seed, facing: EAST + (150 * Math.PI) / 180, silent: true });
      arena.sight = 'never';
      arena.run(30);
      // The enemy "appears" by firing behind it: heard, turned to, seen, noticed, shot at.
      const s2 = arena.bodies.get(2).state;
      arena.sight = 'world';
      arena.heard.set(1, [{ kind: 'gunfire', x: s2.x, y: s2.y, z: s2.z, sourceId: 2, team: 2, time: arena.time, loudness: 70 }]);
      const t0 = arena.time;
      let shotAt = -1;
      const log = arena.bodies.get(1).log;
      log.maxTurn = 0;
      for (let i = 0; i < 600 && shotAt < 0; i++) {
        arena.step();
        if (log.shots > 0) shotAt = arena.time - t0;
      }
      if (shotAt >= 0) times.push(shotAt);
      const skill = SKILLS[difficulty];
      // The turn-rate cap (with the urgency a threat allows) plus the unsteadiness of the hands, per tick.
      const cap = skill.turnRate * 1.8 * DT + 0.03;
      assert.ok(log.maxTurn <= cap, `${difficulty} seed ${seed}: the view never turned faster than its cap (${log.maxTurn.toFixed(4)} rad in a tick, cap ${cap.toFixed(4)})`);
    }
    assert.ok(times.length >= 3, `${difficulty} found and shot at the enemy in at least half of the runs (${times.length} of 6)`);
    first[difficulty] = times.reduce((a, b) => a + b, 0) / times.length;
    const least = SKILLS[difficulty].reaction * 0.2 * 1000;
    assert.ok(Math.min(...times) > Math.max(150, least), `${difficulty}: turning round and reacting takes time (first shot after ${Math.min(...times)} ms)`);
  }
  assert.ok(first.recruit > first.veteran, `a recruit takes longer to get its first shot off (${first.recruit.toFixed(0)} ms) than a veteran (${first.veteran.toFixed(0)} ms)`);
});

test('accuracy is a matter of skill: a veteran hits a standing target more often than a recruit, neither always', () => {
  /** Shots whose direction passes within a body's width of the target, of all shots. */
  function accuracy(difficulty) {
    let shots = 0;
    let on = 0;
    for (let seed = 1; seed <= 3; seed++) {
      const arena = duel(difficulty, { seed: seed * 13 });
      const me = arena.bodies.get(1);
      const target = arena.bodies.get(2).state;
      let counted = 0;
      for (let i = 0; i < 1500; i++) {
        arena.step();
        if (me.log.shots === counted) continue;
        counted = me.log.shots;
        // The cmd that fired carries the view the shot left along.
        const dx = target.x - me.state.x;
        const dz = target.z - me.state.z;
        const off = Math.abs(angleDiff(me.cmd.yaw, Math.atan2(-dx, -dz))) * Math.hypot(dx, dz);
        shots++;
        if (off < 0.3) on++;
      }
      assert.ok(target.alive);
    }
    return { shots, share: on / Math.max(1, shots) };
  }
  const recruit = accuracy('recruit');
  const veteran = accuracy('veteran');
  assert.ok(recruit.shots > 20 && veteran.shots > 20);
  assert.ok(veteran.share > recruit.share + 0.1, `veteran ${(veteran.share * 100).toFixed(0)} % on line, recruit ${(recruit.share * 100).toFixed(0)} %`);
  assert.ok(veteran.share < 0.97, 'even a veteran is no aimbot');
  assert.ok(recruit.share > 0.05, 'a recruit does hit now and then');
});

test('a silent, motionless enemy in the open is still found: by a veteran soon, by a recruit eventually', () => {
  const found = {};
  for (const difficulty of ['recruit', 'veteran']) {
    let sum = 0;
    let n = 0;
    for (let seed = 1; seed <= 5; seed++) {
      const arena = duel(difficulty, { seed: seed * 7, silent: true });
      const log = arena.bodies.get(1).log;
      let at = -1;
      for (let i = 0; i < 3600 && at < 0; i++) {
        arena.step();
        if (log.shots > 0) at = i / 60;
      }
      if (at >= 0) {
        sum += at;
        n++;
      }
      assert.equal(log.blindFire, 0);
    }
    assert.ok(n >= 4, `${difficulty} found the enemy within a minute in ${n} of 5 runs`);
    found[difficulty] = sum / n;
  }
  assert.ok(found.veteran <= found.recruit, `a veteran finds it sooner (${found.veteran.toFixed(1)} s) than a recruit (${found.recruit.toFixed(1)} s)`);
});

test('sitting in cover with the knife out is never "fit to come out": no ammo is read for slot 2', () => {
  // `me.ammo[me.slot] > 0` is `undefined > 0` on the knife slot. The guard is explicit (heldGunDef), so
  // the test hands the bot a third ammo cell that would pass the check: only the guard keeps it in.
  const arena = duel('veteran', { seed: 8 });
  arena.run(60);
  const body = arena.bodies.get(1);
  const bot = body.brain.bot;
  const me = body.state;
  me.slot = KNIFE_SLOT;
  me.switchTimer = 0;
  me.health = 100;
  me.reloadPhase = 0;
  me.ammo = [30, 30, 30];
  bot.cover.active = false;
  bot.holding = true;
  bot.errand = ERRAND.COVER;
  bot.coverLow = false;
  bot.coverMinUntil = 0;
  bot.holdUntil = 1e9;
  roam(bot, me, 5000, 1 / 60);
  assert.equal(bot.holdUntil, 1e9, 'a bot on the knife does not shorten its stay in cover');
  me.slot = 0;
  roam(bot, me, 5000, 1 / 60);
  assert.ok(bot.holdUntil <= 5300, 'control: with a gun up and ammo, it does come out soon');
});

test('a bot whose body is held on the knife slot keeps thinking: no fault, and no slash or stab by accident', () => {
  // Brains never ask for slot 2, so a bot holds the knife only until its gun is back up. Here
  // the cmd keeps it on the knife for the whole run: in a fight, after losing the enemy, roaming.
  const arena = duel('veteran', { seed: 8 });
  arena.forceSlot = KNIFE_SLOT;
  const body = arena.bodies.get(1);
  const brain = body.brain;
  body.state.slot = KNIFE_SLOT;
  body.state.switchTimer = 0;
  let knifeTicks = 0;
  const check = (where) => (b, fields) => {
    assertFields(fields, `${where} at tick ${arena.tick}`);
    assert.equal(brain.faults, 0, `${where}: ${brain.bot.lastError && brain.bot.lastError.stack}`);
    if (b.state.slot !== KNIFE_SLOT) return;
    knifeTicks++;
    // With the knife out, FIRE is a slash and ADS a stab: only V (the quick melee) is the bot's.
    assert.equal(fields.buttons & (BUTTON.FIRE | BUTTON.ADS | BUTTON.RELOAD), 0, `${where}: no fire, aim or reload on the knife (tick ${arena.tick})`);
  };
  arena.run(1500, check('in the fight'));
  arena.sight = 'never';
  arena.noisy = 0;
  arena.run(900, check('after the fight'));
  // A hurt bot with a spent magazine: the fight it loses sends it looking for cover.
  arena.sight = 'world';
  arena.noisy = 2;
  arena.run(300, check('back in the fight'));
  body.state.health = 40;
  body.state.ammo[0] = 1;
  arena.sight = 'never';
  arena.noisy = 0;
  arena.run(1500, check('hurt, roaming'));
  assert.equal(body.state.slot, KNIFE_SLOT, 'held on the knife the whole time');
  assert.ok(knifeTicks >= 4000, `${knifeTicks} ticks on the knife`);
  assert.equal(body.log.blindFire, 0);
  assert.equal(brain.faults, 0);
  // A fight that ends in the open, before any cover was taken: the brain weighs up what comes next.
  const open = duel('recruit', { seed: 3 });
  open.forceSlot = KNIFE_SLOT;
  const ob = open.bodies.get(1);
  ob.state.slot = KNIFE_SLOT;
  ob.state.switchTimer = 0;
  for (let i = 0; i < 900 && ob.brain.bot.fightId === 0; i++) open.step();
  assert.notEqual(ob.brain.bot.fightId, 0, 'it took the enemy on');
  assert.notEqual(ob.brain.bot.errand, ERRAND.COVER, 'still in the open');
  open.sight = 'never';
  open.noisy = 0;
  open.run(600, (b, fields) => {
    assertFields(fields, `after a fight in the open at tick ${open.tick}`);
    assert.equal(ob.brain.faults, 0, `after a fight in the open: ${ob.brain.bot.lastError && ob.brain.bot.lastError.stack}`);
    assert.equal(fields.buttons & (BUTTON.FIRE | BUTTON.ADS | BUTTON.RELOAD), 0);
  });
  assert.equal(ob.brain.bot.fightId, 0, 'the fight is over');
});

test('dead, or before the match is live: no buttons at all', () => {
  const arena = duel('regular', { seed: 2 });
  arena.phase = PHASE.PREROUND;
  arena.run(120, (body, fields) => {
    assertFields(fields, 'in the pre-round');
    assert.equal(fields.buttons, 0, 'frozen for the countdown');
  });
  arena.phase = PHASE.LIVE;
  arena.run(240);
  killPlayerState(arena.bodies.get(1).state);
  arena.run(120, (body, fields) => {
    assertFields(fields, 'while dead');
    assert.equal(fields.buttons, 0, 'a dead bot presses nothing');
  });
  // Back to life: it carries on.
  const s = arena.bodies.get(1).state;
  resetForSpawn(s, SHOOTER.x, 0.5, SHOOTER.z, EAST, { primary: 'kr7', secondary: 'p9', tactical: 'flash' });
  arena.run(600, (body, fields) => assertFields(fields, 'after the respawn'));
  assert.equal(arena.bodies.get(1).log.blindFire, 0);
});

test('a freshly spawned bot does not take a vantage beside its own spawn', () => {
  // A patient weapon (longbow: hold 0.75) so a fresh life gets plenty of chances to pick a vantage.
  // Within 20 s of respawn no vantage within 15 m of the bot's own spawn may be taken: camping
  // at home reads as stuck to players. Mid-life the same vantages are on offer again (unit check below).
  const spawn = mapDef.spawns.alpha[0];
  const bravo = mapDef.spawns.bravo;
  let violations = 0;
  let requests = 0;
  for (let seed = 1; seed <= 12; seed++) {
    const arena = createArena({ seed, mode: 'tdm' });
    arena.sight = 'never';
    arena.add(1, 1, spawn.x, spawn.z, spawn.yaw, { primary: 'longbow', secondary: 'p9', tactical: 'flash' });
    for (let i = 0; i < 3; i++) {
      const far = bravo[i % bravo.length];
      arena.add(10 + i, 2, far.x, far.z, far.yaw);
    }
    const bot = arena.brain(1, 'regular').bot;
    arena.run(1125, () => {
      if (bot.vantage < 0) return;
      const v = bot.grid.vantages[bot.vantage];
      if (Math.hypot(v.x - spawn.x, v.z - spawn.z) < 15) violations++;
    });
    requests += bot.route.stats.requests;
  }
  assert.equal(violations, 0, `fresh bots took a vantage within 15 m of their spawn (${violations} ticks in 12 seeds)`);
  assert.ok(requests > 0, 'the bots did plan routes in those lives');
  // It is a window, not a ban: once the spawn window has passed the same vantage is on offer again.
  const unit = createArena({ seed: 1, mode: 'tdm' });
  unit.add(1, 1, spawn.x, spawn.z, spawn.yaw);
  const ub = unit.brain(1, 'regular').bot;
  unit.run(1);
  const near = ub.grid.vantages.findIndex((v) => Math.hypot(v.x - spawn.x, v.z - spawn.z) < 15);
  assert.ok(near >= 0, 'the test range has a vantage within 15 m of the alpha spawn');
  const far = { x: spawn.x + 20, z: spawn.z };
  assert.equal(vantageWeight(ub, far, near, ub.spawnAt + 1000), 0, 'not on offer inside the spawn window');
  assert.ok(vantageWeight(ub, far, near, ub.spawnAt + 20001) > 0, 'on offer again once the window has passed');
});

test('before the nav grid is ready the bot stands at spawn (like a joining player), then moves once it arrives', () => {
  const arena = createArena({ seed: 4, navReady: false });
  arena.add(1, 1, SHOOTER.x, SHOOTER.z, EAST);
  const brain = arena.brain(1, 'regular');
  const bot = brain.bot;
  assert.equal(bot.grid.ready, false);
  const start = { x: arena.bodies.get(1).state.x, z: arena.bodies.get(1).state.z };
  let moved = 0;
  let movedAfter = 0;
  let ticksToReady = -1;
  let readyAt = start;
  for (let i = 0; i < 1500; i++) {
    arena.step((body, fields) => assertFields(fields, 'during the warm-up'));
    const s = arena.bodies.get(1).state;
    if (!bot.grid.ready) {
      moved = Math.max(moved, Math.hypot(s.x - start.x, s.z - start.z));
    } else {
      if (ticksToReady < 0) {
        ticksToReady = i;
        readyAt = { x: s.x, z: s.z };
      }
      movedAfter = Math.max(movedAfter, Math.hypot(s.x - readyAt.x, s.z - readyAt.z));
    }
  }
  // One slice per tick from think(): the test range is ready within a few seconds of ticks.
  assert.ok(ticksToReady > 0, 'the brains themselves drive the warm-up to the end');
  assert.ok(moved <= 0.05, `it stays at spawn before the grid is there (${moved.toFixed(2)} m)`);
  assert.ok(movedAfter > 1, `it walks once the grid is ready (${movedAfter.toFixed(1)} m)`);
  assert.ok(bot.route.stats.requests > 0, 'with the grid ready it plans routes');
  clearNavCache();
});

test('odd input: an unknown difficulty is refused, events about strangers, dispose', () => {
  const arena = createArena({ seed: 6 });
  arena.add(1, 0, SHOOTER.x, SHOOTER.z, EAST);
  // A tier no room setting can carry (applyRoomSettings rejects it) is a caller
  // bug: refused at the factory door, not seated as a regular (CRITIQUE 21.11).
  assert.throws(() => createBotBrain(arena.api, 1, /** @type {any} */ ('nightmare')), /unknown bot difficulty: nightmare/);
  const brain = createBotBrain(arena.api, 1, 'regular');
  arena.bodies.get(1).brain = brain;
  const out = brain.think(DT);
  assert.equal(brain.think(DT), out, 'the same object may be returned every call');
  for (const ev of [
    { type: 'fire', tick: 1, id: 99, w: 0, seq: 1, ox: 0, oy: 1, oz: 0, ends: [] },
    { type: 'fire', tick: 1, id: 1, w: 250, seq: 1, ox: 0, oy: 1, oz: 0, ends: [] },
    { type: 'hit', tick: 1, victim: 1, attacker: 0, dmg: 5, zone: 0, x: 0, y: 0, z: 0, hp: 95, fatal: false, cause: 10, sx: 0, sy: 0, sz: 0 },
    { type: 'hit', tick: 1, victim: 1, attacker: 77, dmg: 5, zone: 1, x: 0, y: 1, z: 0, hp: 90, fatal: false, cause: 0, sx: 3, sy: 1.6, sz: 3 },
    { type: 'kill', tick: 2, killer: 77, victim: 88, cause: 0, headshot: false, assists: [], dist: 3, medals: 0, streak: 1, score: 100, killerHp: 100, x: 0, y: 0, z: 0, dx: 1, dz: 0 },
    { type: 'spawn', tick: 2, id: 5, x: 0, y: 0, z: 0, yaw: 0, w0: 0, w1: 6, tac: 1 },
    { type: 'announce', tick: 3, code: 1, team: 0, id: 0 },
    { type: 'explode', tick: 3, kind: 0, x: 0, y: 0, z: 0, owner: 0, projId: 1 },
  ]) {
    assert.doesNotThrow(() => brain.onEvent(/** @type {any} */ (ev)));
  }
  arena.run(300, (body, fields) => assertFields(fields, 'alone on the map'));
  assert.equal(arena.bodies.get(1).log.fireTicks, 0, 'nobody to shoot at');
  assert.doesNotThrow(() => brain.dispose());
  assert.doesNotThrow(() => brain.dispose());
  assert.equal(brain.faults, 0);
});

test('think time: well under 0.3 ms per bot per tick with eight bots at it', () => {
  const arena = createArena({ seed: 8, mode: 'tdm' });
  const loadouts = ['kr7', 'warden', 'vesper', 'hammer', 'longbow', 'bulwark', 'kr7', 'vesper'];
  for (let i = 0; i < 8; i++) {
    const team = (i % 2) + 1;
    const sp = (team === 1 ? mapDef.spawns.alpha : mapDef.spawns.bravo)[i >> 1];
    arena.add(i + 1, team, sp.x, sp.z, sp.yaw, { primary: loadouts[i], secondary: 'p9', tactical: i % 2 ? 'smoke' : 'flash' });
    arena.brain(i + 1, ['recruit', 'regular', 'veteran'][i % 3]);
  }
  // Warm the code up, then time whole ticks of eight think() calls.
  arena.run(600);
  const think = [...arena.bodies.values()].map((b) => b.brain.think.bind(b.brain));
  let spent = 0;
  let calls = 0;
  const samples = [];
  [...arena.bodies.values()].forEach((b, i) => {
    b.brain.think = (dt) => {
      const t0 = performance.now();
      const out = think[i](dt);
      const ms = performance.now() - t0;
      spent += ms;
      samples.push(ms);
      calls++;
      return out;
    };
  });
  // Median of 3 block means/p99s (Tier 6.3, the sim-bench rateMedian shape):
  // the same 3000 ticks / 24000 samples split into 3 blocks of 1000 ticks; a
  // transient stall lands in one block and the median ignores it, while a
  // real regression slows all three. Budgets unchanged.
  const blocks = [];
  for (let b = 0; b < 3; b++) {
    spent = 0;
    samples.length = 0;
    const callsBefore = calls;
    arena.run(1000, (body, fields) => assertFields(fields, `at tick ${arena.tick}`));
    const { p99Us: blockP99Us } = thinkStats(samples);
    blocks.push({ meanUs: (spent / (calls - callsBefore)) * 1000, p99Us: blockP99Us });
  }
  const median3 = (xs) => [...xs].sort((a, b) => a - b)[1];
  const meanUs = median3(blocks.map((b) => b.meanUs));
  const p99Us = median3(blocks.map((b) => b.p99Us));
  const budget = thinkBudget(meanUs, p99Us);
  console.log(`bots-brain think blocks (us): mean ${blocks.map((b) => b.meanUs.toFixed(1)).join('/')} median ${meanUs.toFixed(1)}; p99 ${blocks.map((b) => b.p99Us.toFixed(1)).join('/')} median ${p99Us.toFixed(1)} (budgets ${THINK_MEAN_US}/${THINK_P99_US} us)`);
  assert.ok(calls === 24000);
  assert.ok(budget.mean, `median-block mean think time ${meanUs.toFixed(1)} us per bot per tick (< ${THINK_MEAN_US}; blocks ${blocks.map((b) => b.meanUs.toFixed(1)).join('/')})`);
  assert.ok(budget.p99, `median-block p99 think time ${p99Us.toFixed(1)} us per bot per tick (< ${THINK_P99_US}; blocks ${blocks.map((b) => b.p99Us.toFixed(1)).join('/')})`);
  for (const b of arena.bodies.values()) {
    assert.equal(b.log.blindFire, 0, `bot ${b.id} never fired blind`);
    assert.equal(b.brain.faults, 0);
  }
});

test('think gate: a tail hidden under the mean budget is rejected (synthetic samples)', () => {
  // 990 fast calls and 10 slow ones: the mean stays far under 0.3 ms while p99 is the slow call.
  const samples = [...Array(990).fill(0.05), ...Array(10).fill(5)];
  const { meanUs, p99Us } = thinkStats(samples);
  const gate = thinkBudget(meanUs, p99Us);
  assert.ok(meanUs < THINK_MEAN_US, `mean ${meanUs.toFixed(1)} us passes the mean-only check`);
  assert.ok(gate.mean, 'the old mean-only gate passes this distribution');
  assert.ok(p99Us >= THINK_P99_US, `p99 ${p99Us} us is over the ${THINK_P99_US} us budget`);
  assert.ok(!gate.p99, 'the p99 gate rejects it');
});


test('footwork (bots-2): a recruit fighting from where it stands side-steps every few seconds, and its strafe never flips five times in 2 s', () => {
  let standTicks = 0;
  let longestStill = 0;
  let mostFlips = 0;
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const arena = duel('recruit', { seed });
    const bot = arena.bodies.get(1).brain.bot;
    const state = arena.bodies.get(1).state;
    let still = 0;
    let lastHead = NaN;
    const flips = [];
    for (let i = 0; i < 1800; i++) {
      arena.step();
      const speed = Math.hypot(state.vx, state.vz);
      if (bot.fightId && bot.style === 3 && !bot.holding && bot.errand !== ERRAND.COVER && !bot.cover.active) {
        standTicks++;
        still = speed < 0.25 ? still + 1 : 0;
        longestStill = Math.max(longestStill, still);
      } else still = 0;
      if (i % 6 === 0 && bot.fightId) {
        if (speed > 0.8) {
          const h = Math.atan2(state.vx, state.vz);
          if (lastHead === lastHead && Math.abs(angleDiff(lastHead, h)) > 2.27) flips.push(i);
          lastHead = h;
        }
        while (flips.length && i - flips[0] > 120) flips.shift();
        mostFlips = Math.max(mostFlips, flips.length);
      }
    }
  }
  assert.ok(standTicks > 600, `recruits did fight from where they stood (${standTicks} ticks)`);
  assert.ok(longestStill < 270, `never a statue for 4.5 s (longest ${(longestStill / 60).toFixed(1)} s)`);
  // Four is the design's cadence, not a dance: STRAFE legs last at least STRAFE_MIN_MS (800 ms), so
  // leg turns alone can land three in a 2 s window (0 / 0.8 / 1.6 s), and one stance reversal can stack
  // on top (a STAND side-step, or the stance switch that adopts the opposite strafeDir). Bots never
  // lean, so LEAN_IN_TIME / LEAN_OUT_TIME cannot move this number; the 2026-12-10 recoil change
  // (horizontal jitter +-60% -> +-15% of the pattern) reshuffled the duel trajectories and seed 3 now
  // lands the full stack: stance switch, wall turn, then two minimum-length leg turns 800 ms apart.
  assert.ok(mostFlips <= 4, `at most 4 turns in 2 s (${mostFlips})`);
});
