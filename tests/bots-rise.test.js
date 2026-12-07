// RISE bots (CONTRACT 6.6): on their knees they shoot back with the sidearm (a brain that still asks
// for the primary is "switching" forever and never pulls the trigger); standing, they finish a
// downed enemy in reach before anyone else, and do not waste time on one whose grace still runs.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { BUTTON, DT, RISE, PHASE, PREROUND_MS, SPAWN_PROTECTION, ZONE } from '../shared/constants.js';
import { createPlayerState, resetForSpawn, downPlayerState } from '../shared/playerState.js';
import { WEAPONS, MELEE, weaponIndex } from '../shared/weapons.js';
import { Gun, DOWNED_TAP } from '../server/bots/gun.js';
import { isFinish, runsForCover, FINISH_SLOP, FINISH_BURST, FINISH_STUCK_MS, NEWCOMER_FINISH_WAIT_MS, NEWCOMER_FINISH_SLOP, NEWCOMER_FINISH_BURST } from '../server/bots/fight.js';
import { createMatchPlayer } from '../server/matchPlayers.js';
import { Aim } from '../server/bots/aim.js';
import { mulberry32 } from '../shared/math.js';
import { FINISH_REACH, FINISH_HURT_MS, FINISH_WALK_HEALTH, Senses } from '../server/bots/senses.js';
import { Board, FINISH_CLAIM_MS, FINISH_STEAL } from '../server/bots/team.js';
import { ERRAND, COVER } from '../server/bots/errands.js';
import { getSkill } from '../server/bots/skill.js';
import { createHarness } from '../server/testkit.js';
import { applyDamage } from '../server/combat.js';
import { initMaps } from '../shared/maps/index.js';
import * as bots from '../server/bots/index.js';
import { buildNavNow } from '../server/bots/nav/cache.js';

before(async () => {
  await initMaps({ build: true });
});

const LIVE_AFTER = PREROUND_MS / 1000 + SPAWN_PROTECTION + 0.3;

test('on its knees a bot asks for the sidearm, fires it, and never swings the knife', () => {
  const gun = new Gun({ random: () => 0 }, getSkill('regular'));
  const state = resetForSpawn(createPlayerState(1), 0, 0, 0, 0, { primary: 'kr7', secondary: 'p9', tactical: 'smoke' });
  state.onGround = true;
  // Standing at arm's length the bot knifes (the contrast).
  state.switchTimer = 0;
  assert.equal(gun.fight(state, 1.2, 0, true, true, 10000, DT) & BUTTON.MELEE, BUTTON.MELEE);
  downPlayerState(state, RISE.DOWN_HEALTH);
  state.switchTimer = 0;
  const g2 = new Gun({ random: () => 0 }, getSkill('regular'));
  const close = g2.fight(state, 1.2, 0, true, true, 20000, DT);
  assert.equal(g2.slot, 1, 'the sidearm');
  assert.equal(close & BUTTON.MELEE, 0, 'no knife on the knees');
  assert.equal(close & BUTTON.FIRE, BUTTON.FIRE, 'it shoots');
  const idle = g2.idle(state, 30000, DT, true);
  assert.equal(g2.slot, 1, 'idle on the knees: still the sidearm');
  assert.equal(idle & BUTTON.MELEE, 0);
});

/** A Rise room with `humans` scripted clients and one bot (the bots module), live, nav built. */
function botRoom(humans, botDifficulty = 'veteran', botCount = 1) {
  const h = createHarness({ humans, settings: { mode: 'rise', botCount, botDifficulty, timeLimit: 10, scoreLimit: 9 }, bots });
  buildNavNow(h.match.world, h.match.mapDef);
  h.run(LIVE_AFTER);
  assert.equal(h.match.phase, PHASE.LIVE);
  const bot = [...h.match.players.values()].find((p) => p.brain && p.brain.bot);
  assert.ok(bot, 'a bot with a brain');
  return { h, bot };
}

function plant(p, x, z, yaw = 0) {
  const s = p.state;
  s.x = x;
  s.y = 0;
  s.z = z;
  s.vx = 0;
  s.vy = 0;
  s.vz = 0;
  s.yaw = yaw;
  s.onGround = true;
}

test('a downed bot shoots back with its sidearm from its knees', () => {
  const { h, bot } = botRoom(1);
  const human = h.player(h.clients[0]);
  assert.notEqual(human.state.team, bot.state.team);
  plant(bot, -16, -6, -Math.PI / 2);
  plant(human, -8, -6, Math.PI / 2);
  human.state.health = 1e6; // it must stay up for the whole test
  human.state.spawnProt = 0;
  bot.state.spawnProt = 0;
  h.clients[0].yaw = Math.PI / 2;
  // The human drops the bot.
  applyDamage(h.match, bot, human.id, 150, 'kr7', ZONE.TORSO, bot.state.x, 1, bot.state.z, human.state.x, 1.6, human.state.z);
  assert.equal(bot.state.downed, true);
  const side = weaponIndex(bot.state.weapons[1]);
  let shots = 0;
  let downedShots = 0;
  for (const c of h.clients) c.events.length = 0;
  for (let i = 0; i < Math.round((RISE.BLEED_OUT - 0.3) / DT); i++) {
    h.tick();
    for (const e of h.clients[0].events) {
      if (e.type === 'fire' && e.id === bot.id) {
        shots++;
        if (e.w === side) downedShots++;
      }
    }
    h.clients[0].events.length = 0;
    if (!bot.state.downed) break;
  }
  assert.ok(downedShots > 0, `the bot fired its sidearm from its knees (${shots} shots)`);
  assert.equal(shots, downedShots, 'only the sidearm');
  assert.ok(WEAPONS[bot.state.weapons[1]]);
});

test('a standing bot finishes a downed enemy in reach before a nearer one, but not during its grace', () => {
  const { h, bot } = botRoom(2);
  const [p1, p2] = h.clients.map((c) => h.player(c));
  // Both humans are the bot's enemies? The room puts the bot on the smaller team: make sure.
  const enemies = [p1, p2].filter((p) => p.state.team !== bot.state.team);
  if (enemies.length < 2) {
    for (const p of [p1, p2]) {
      p.state.team = bot.state.team === 1 ? 2 : 1;
      p.room.team = p.state.team;
    }
  }
  plant(bot, -16, -6, -Math.PI / 2);
  plant(p1, -11, -6, Math.PI / 2); // 5 m: the nearer one
  plant(p2, -6, -4, Math.PI / 2); // about 10 m
  for (const p of [p1, p2]) {
    p.state.health = 1e6;
    p.state.spawnProt = 0;
  }
  bot.state.spawnProt = 0;
  bot.state.health = 1e6;
  const api = h.match.api;
  assert.ok(api.canSee(bot.id, p1.id) && api.canSee(bot.id, p2.id), 'both in sight');
  // p1 shoots the bot: it turns that way, and p1 is the one hurting it (a pull of its own).
  applyDamage(h.match, bot, p1.id, 1, 'kr7', ZONE.TORSO, bot.state.x, 1, bot.state.z, p1.state.x, 1.6, p1.state.z);
  // The bot stays where it is put (a hurt bot would go for cover and lose sight of both).
  const hold = (seconds) => {
    for (let i = 0; i < Math.round(seconds / DT); i++) {
      plant(bot, -16, -6, bot.state.yaw);
      plant(p1, -11, -6, p1.state.yaw);
      plant(p2, -6, -4, p2.state.yaw);
      h.tick();
    }
  };
  hold(1.5);
  assert.equal(bot.brain.bot.targetId, p1.id, 'the nearer one first');
  // p2 goes down: during its grace the bot stays on p1.
  p2.state.health = 100;
  applyDamage(h.match, p2, p1.id === bot.id ? 0 : bot.id, 150, 'kr7', ZONE.TORSO, p2.state.x, 1, p2.state.z, bot.state.x, 1.6, bot.state.z);
  assert.equal(p2.state.downed, true);
  hold(RISE.GRACE * 0.5);
  assert.equal(bot.brain.bot.targetId, p1.id, 'not while the grace runs');
  hold(RISE.GRACE * 0.5 + 0.3);
  assert.equal(bot.brain.bot.targetId, p2.id, 'then the downed one');
});

test('on its knees a bot taps its sidearm quicker (DOWNED_TAP): the next second may be its last', () => {
  /** Ticks between two taps of a bot that sees, has aimed and is steady, standing or downed. */
  const gapOf = (downed) => {
    const gun = new Gun({ random: () => 0.5 }, getSkill('regular'));
    // The P9 in both slots: standing it is in the hands (slot 0), downed the sidearm slot is the same gun.
    const state = resetForSpawn(createPlayerState(1), 0, 0, 0, 0, { primary: 'p9', secondary: 'p9', tactical: 'smoke' });
    state.onGround = true;
    state.switchTimer = 0;
    if (downed) {
      downPlayerState(state, RISE.DOWN_HEALTH);
      state.switchTimer = 0;
    }
    const taps = [];
    for (let t = 0; t < 120; t++) {
      const b = gun.fight(state, 12, 0, true, true, 10000 + t * 1000 * DT, DT);
      if (b & BUTTON.FIRE) taps.push(t);
      state.fireCooldown = 0;
    }
    assert.ok(taps.length >= 2, `${downed ? 'downed' : 'standing'}: it taps (${taps.length})`);
    return taps[1] - taps[0];
  };
  const standing = gapOf(false);
  const downed = gapOf(true);
  assert.ok(downed < standing * 0.75, `downed taps every ${downed} ticks, standing every ${standing}`);
  assert.ok(DOWNED_TAP > 0 && DOWNED_TAP < 1);
  assert.ok(downed * DT >= WEAPONS.p9.fireInterval - 1e-9, 'never quicker than the gun itself');
});

test('a hurt bot finishes a downed enemy in reach before it runs for cover (and nothing on the knees runs)', () => {
  // The bot is the finisher of enemy 7 (its pick took the pull: Senses.finishId).
  const bot = { errand: ERRAND.COVER, coverWhy: COVER.HURT, holding: false, fightId: 7, senses: { finishId: 7 } };
  const me = { x: 0, z: 0, downed: false };
  const standing = { id: 7, x: 8, z: 0, downed: false, protected: false };
  const downed = { id: 7, x: 8, z: 0, downed: true, protected: false };
  assert.equal(runsForCover(bot, me, standing), true, 'hurt, with cover under way: it runs');
  assert.equal(isFinish(me, downed), true);
  assert.equal(runsForCover(bot, me, downed), false, 'a downed enemy past its grace, 8 m away: it is finished first');
  assert.equal(runsForCover(bot, me, { ...downed, protected: true }), true, 'still in its grace: nothing to finish yet');
  assert.equal(runsForCover(bot, me, { ...downed, x: FINISH_REACH + 5 }), true, 'out of reach: cover first');
  assert.equal(runsForCover(bot, { ...me, downed: true }, standing), false, 'on the knees nothing runs');
  assert.equal(runsForCover({ ...bot, senses: { finishId: 0 } }, me, downed), true, 'not its finish (no pull: a team-mate has it, or it was shot): cover first');
});

// ---- bots-2: one finisher per downed enemy, closing in before it fires, and no finish while shot at.

/** A Senses on side `side` at (x, z) that has noticed every enemy in `views`. */
function finisherSenses(id, views, side) {
  const s = new Senses({ random: () => 0.5, isEnemy: (a, b) => (a < 5) !== (b < 5) }, id, getSkill('regular'));
  s.players = views;
  for (const v of views) if (v.id >= 5) s.noticed[v.id] = 1;
  s.contacts = views.filter((v) => v.id >= 5).length;
  return s;
}
const view = (id, x, z, extra = {}) => ({ id, team: id < 5 ? 1 : 2, alive: true, x, y: 0, z, vx: 0, vy: 0, vz: 0, downed: false, protected: false, ...extra });

test('one finisher per downed enemy: the side board hands it to one bot, the others keep fighting', () => {
  const side = new Board({ zoneCount: 4 }).side('rise', 1, 1);
  const views = [view(1, 0, 0), view(2, 2, 0), view(5, 10, 0, { downed: true }), view(6, 20, 0)];
  const s1 = finisherSenses(1, views, side);
  const s2 = finisherSenses(2, views, side);
  const me1 = { x: 0, y: 0, z: 0, downed: false };
  const me2 = { x: 2, y: 0, z: 0, downed: false };
  assert.equal(s1.pickTarget(me1, 0, 10000, side), 5, 'the first to look takes the downed enemy');
  assert.equal(s1.finishId, 5, 'and is its finisher');
  assert.equal(s2.pickTarget(me2, 0, 10050, side), 6, 'a team-mate keeps fighting the one on its feet');
  assert.equal(s2.finishId, 0);
  // The finisher keeps picking it: the claim holds.
  assert.equal(s1.pickTarget(me1, 5, 10500, side), 5);
  assert.equal(s2.pickTarget(me2, 6, 10600, side), 6, 'still claimed');
  // The finisher stops picking it (dead, down, busy): after FINISH_CLAIM_MS the claim lapses.
  assert.equal(s2.pickTarget(me2, 6, 10500 + FINISH_CLAIM_MS + 50, side), 5, 'a lapsed claim is taken up');
  assert.equal(s2.finishId, 5);
  // Only one of them at a time: the first one now leaves it to the second.
  assert.equal(s1.pickTarget(me1, 5, 10500 + FINISH_CLAIM_MS + 100, side), 6);
  // Nobody else to fight: a bot whose side is finishing it has no target at all.
  const alone = [view(1, 0, 0), view(2, 2, 0), view(5, 10, 0, { downed: true })];
  const s3 = finisherSenses(1, alone, side);
  assert.equal(s3.pickTarget(me1, 0, 10500 + FINISH_CLAIM_MS + 150, side), 0, 'claimed by a team-mate: not its target');
  // ...unless that downed enemy is the one shooting at it.
  s3.hurt(5, 10, 1, 0, 10500 + FINISH_CLAIM_MS + 150, 0, 0);
  assert.equal(s3.pickTarget(me1, 0, 10500 + FINISH_CLAIM_MS + 200, side), 5, 'self-defence');
  assert.equal(s3.finishId, 0, 'without taking the claim');
});

test('a team-mate much nearer takes the finish over; on its knees a bot ignores claims', () => {
  const side = new Board({ zoneCount: 4 }).side('rise', 1, 1);
  const views = [view(1, -20, 0), view(2, 10 - FINISH_STEAL - 9, 0), view(5, 10, 0, { downed: true }), view(6, 30, 0)];
  const s1 = finisherSenses(1, views, side);
  const s2 = finisherSenses(2, views, side);
  assert.equal(s1.pickTarget({ x: -20, y: 0, z: 0, downed: false }, 0, 1000, side), 5);
  assert.equal(s2.pickTarget({ x: views[1].x, y: 0, z: 0, downed: false }, 0, 1050, side), 5, `${FINISH_STEAL} m nearer and more: it takes over`);
  assert.equal(s1.pickTarget({ x: -20, y: 0, z: 0, downed: false }, 5, 1100, side), 6);
  // A downed bot shoots at a downed enemy (a kill from the knees is a rise) whoever claimed it.
  const s3 = finisherSenses(3, views, side);
  assert.equal(s3.pickTarget({ x: 0, y: 0, z: 0, downed: true }, 0, 1150, side), 5);
  assert.equal(s3.finishId, 0, 'it claims nothing');
});

test('shot by an enemy on its feet within FINISH_HURT_MS: no finish, the bot turns to whoever shot it', () => {
  const side = new Board({ zoneCount: 4 }).side('rise', 1, 1);
  const views = [view(1, 0, 0), view(5, 8, 0, { downed: true }), view(6, 25, 0)];
  const s = finisherSenses(1, views, side);
  const me = { x: 0, y: 0, z: 0, downed: false };
  s.hurt(6, 25, 1.6, 0, 20000, 0, 0);
  assert.equal(s.pickTarget(me, 0, 20100, side), 6, 'the shooter, not the kneeling one');
  assert.equal(s.finishId, 0);
  assert.equal(side.finisher[5], 0, 'no claim taken');
  // The shooter is not in view: nothing to fight, so the bot looks for it (roam heeds the damage alert).
  s.noticed[6] = 0;
  s.contacts = 1;
  assert.equal(s.pickTarget(me, 0, 20200, side), 0, 'not the downed one either');
  s.noticed[6] = 1;
  s.contacts = 2;
  assert.equal(s.pickTarget(me, 6, 20000 + FINISH_HURT_MS + 100, side), 5, 'once the hurt is old, the finish again');
  assert.equal(s.finishId, 5);
});

test('a recruit finisher holds its fire, closes to its finishNear, then finishes from close by', () => {
  const { h, bot } = botRoom(1, 'recruit');
  const { finishFrom, finishNear } = getSkill('recruit');
  assert.ok(finishFrom <= 6 && finishNear < finishFrom, 'a recruit fires from 6 m or less');
  const human = h.player(h.clients[0]);
  plant(bot, -16, -6, -Math.PI / 2);
  plant(human, -4, -6, Math.PI / 2);
  human.state.health = 1e6;
  human.state.spawnProt = 0;
  bot.state.spawnProt = 0;
  bot.state.health = 1e6;
  assert.ok(h.match.api.canSee(bot.id, human.id), 'in sight');
  // The bot notices the human, held in place.
  for (let i = 0; i < 90; i++) {
    plant(bot, -16, -6, bot.state.yaw);
    plant(human, -4, -6, human.state.yaw);
    if (!bot.brain.bot.senses.noticed[human.id]) bot.brain.bot.aim.reset(-Math.PI / 2, 0);
    h.tick();
  }
  assert.equal(bot.brain.bot.senses.noticed[human.id], 1, 'noticed');
  human.state.health = 100;
  applyDamage(h.match, human, bot.id, 150, 'kr7', ZONE.TORSO, human.state.x, 1, human.state.z, bot.state.x, 1.6, bot.state.z);
  assert.equal(human.state.downed, true);
  for (const c of h.clients) c.events.length = 0;
  let nearest = Infinity;
  let farShots = 0;
  let shots = 0;
  let finished = null;
  for (let i = 0; i < Math.round((RISE.BLEED_OUT - 0.5) / DT) && !finished; i++) {
    // The distance before the tick: the round that is over puts everybody back on their spawns (6.8),
    // and the geometry of this fight is the one of the round in play.
    const d = Math.hypot(bot.state.x - human.state.x, bot.state.z - human.state.z);
    h.tick();
    nearest = Math.min(nearest, d);
    for (const e of h.clients[0].events) {
      if (e.type === 'fire' && e.id === bot.id) {
        shots++;
        if (d > finishFrom + 0.25) farShots++;
      }
      if (e.type === 'finish' && e.id === human.id) finished = e;
    }
    h.clients[0].events.length = 0;
  }
  assert.equal(farShots, 0, `no shot from beyond finishFrom (${shots} shots in all)`);
  assert.ok(nearest <= finishFrom, `it closed in from 12 m (nearest ${nearest.toFixed(1)} m)`);
  assert.ok(finished && !finished.bleed, 'and finished it by hand before it bled out');
  assert.equal(finished.by, bot.id);
});

test('a kneeling body is shot at, not sprayed: FINISH_SLOP of the slop on it, FINISH_BURST rounds a burst at most', () => {
  // The sights' unsteadiness at 5 m from a still point, with the tier's whole slop and with FINISH_SLOP of it.
  const spread = (scale) => {
    const aim = new Aim(getSkill('recruit'), mulberry32(3));
    aim.reset(0, 0);
    aim.slopScale = scale;
    let sq = 0;
    for (let i = 0; i < 3600; i++) {
      aim.track(9, 0, 1.6, 0, 0, 1.3, -5, 0, DT);
      if (i >= 60) sq += aim.noiseYaw * aim.noiseYaw + aim.noisePitch * aim.noisePitch;
    }
    return Math.sqrt(sq / 3540);
  };
  const whole = spread(1);
  const kneeling = spread(FINISH_SLOP);
  assert.ok(kneeling < whole * 0.7, `less unsteady on a kneeling body (${kneeling.toFixed(4)} vs ${whole.toFixed(4)} rad)`);
  // The longest burst a recruit's KR-7 fires at 4 m: capped, and not capped.
  const burst = (cap) => {
    const gun = new Gun({ random: () => 0.99 }, getSkill('recruit'));
    const state = resetForSpawn(createPlayerState(1), 0, 0, 0, 0, { primary: 'kr7', secondary: 'p9', tactical: 'smoke' });
    state.onGround = true;
    state.switchTimer = 0;
    let run = 0;
    let longest = 0;
    for (let t = 0; t < 240; t++) {
      const now = 10000 + t * 1000 * DT;
      const b = gun.fight(state, 4, 0, true, true, now, DT, cap);
      if (b & BUTTON.FIRE) {
        run++;
        gun.onShot(now, 4);
      } else run = 0;
      longest = Math.max(longest, run);
    }
    return longest;
  };
  assert.ok(burst(0) > FINISH_BURST, `uncapped, a recruit sprays (${burst(0)} rounds)`);
  assert.equal(burst(FINISH_BURST), FINISH_BURST);
});

test('a downed enemy a team-mate is finishing is neither shot, hunted nor watched: the bot gets on with its own war', () => {
  const { h, bot } = botRoom(1);
  const human = h.player(h.clients[0]);
  const brain = bot.brain.bot;
  plant(bot, -16, -6, -Math.PI / 2);
  plant(human, -8, -6, Math.PI / 2);
  human.state.health = 1e6;
  human.state.spawnProt = 0;
  bot.state.spawnProt = 0;
  bot.state.health = 1e6;
  // The bot is held facing the human until it has noticed it.
  for (let i = 0; i < 90; i++) {
    plant(bot, -16, -6, bot.state.yaw);
    plant(human, -8, -6, human.state.yaw);
    if (!brain.senses.noticed[human.id]) brain.aim.reset(-Math.PI / 2, 0);
    h.tick();
  }
  assert.equal(brain.fightId, human.id, 'fighting the human');
  human.state.health = 100;
  applyDamage(h.match, human, bot.id, 150, 'kr7', ZONE.TORSO, human.state.x, 1, human.state.z, bot.state.x, 1.6, bot.state.z);
  assert.equal(human.state.downed, true);
  for (const c of h.clients) c.events.length = 0;
  // A team-mate (a member that is not in the match) claims the finish, nearer than this bot, all along.
  let shots = 0;
  for (let i = 0; i < Math.round((RISE.GRACE + 3) / DT); i++) {
    brain.side.claimFinish(human.id, 250, 1, h.match.time);
    h.tick();
    for (const e of h.clients[0].events) if (e.type === 'fire' && e.id === bot.id) shots++;
    h.clients[0].events.length = 0;
    if (i > Math.round((RISE.GRACE + 0.5) / DT)) {
      assert.notEqual(brain.targetId, human.id, 'not its target');
      assert.notEqual(brain.huntId, human.id, 'not hunted');
      assert.notEqual(brain.watchId, human.id, 'not watched from cover');
    }
  }
  assert.equal(shots, 0, 'never shot at');
});

test('shot from behind while finishing, a recruit seeks no cover from the kneeling one: only from where the shot came, once it knows', () => {
  const { h, bot } = botRoom(2, 'recruit');
  const [a, b] = h.clients.map((c) => h.player(c));
  for (const p of [a, b]) {
    if (p.state.team === bot.state.team) {
      p.state.team = bot.state.team === 1 ? 2 : 1;
      p.room.team = p.state.team;
    }
  }
  const brain = bot.brain.bot;
  // A recruit that always takes cover when it should: the roll must not hide the behaviour.
  brain.skill = { ...brain.skill, coverUse: 1 };
  plant(bot, -16, -6, -Math.PI / 2);
  plant(a, -10, -6, Math.PI / 2);
  plant(b, -34, -6, -Math.PI / 2);
  for (const p of [a, b]) {
    p.state.health = 1e6;
    p.state.spawnProt = 0;
  }
  bot.state.spawnProt = 0;
  bot.state.health = 1e6;
  const hold = (seconds) => {
    for (let i = 0; i < Math.round(seconds / DT); i++) {
      plant(bot, -16, -6, bot.state.yaw);
      plant(a, -10, -6, a.state.yaw);
      plant(b, -34, -6, b.state.yaw);
      if (!brain.senses.noticed[a.id]) brain.aim.reset(-Math.PI / 2, 0);
      h.tick();
    }
  };
  hold(1.5);
  a.state.health = 100;
  applyDamage(h.match, a, bot.id, 150, 'kr7', ZONE.TORSO, a.state.x, 1, a.state.z, bot.state.x, 1.6, bot.state.z);
  assert.equal(a.state.downed, true);
  hold(RISE.GRACE + 0.3);
  assert.equal(brain.senses.finishId, a.id, 'finishing the kneeling one');
  // Shot from behind by b, who is on its feet and unseen: hurt enough to want cover.
  bot.state.health = 50;
  applyDamage(h.match, bot, b.id, 10, 'kr7', ZONE.TORSO, bot.state.x, 1, bot.state.z, b.state.x, 1.6, b.state.z);
  const towardA = () => brain.cover.active || brain.errand === ERRAND.COVER ? Math.hypot(brain.threatX - a.state.x, brain.threatZ - a.state.z) < 1.5 : false;
  let fromA = false;
  for (let i = 0; i < Math.round(1 / DT); i++) {
    hold(DT);
    if (towardA()) fromA = true;
  }
  assert.equal(brain.senses.hurtId, b.id, 'it has placed the hit by now');
  assert.equal(fromA, false, 'no cover from the kneeling one');
  const off = Math.abs(Math.atan2(brain.senses.hurtX - bot.state.x, brain.senses.hurtZ - bot.state.z) - Math.atan2(b.state.x - bot.state.x, b.state.z - bot.state.z));
  assert.ok(Math.min(off, 2 * Math.PI - off) <= getSkill('recruit').hurtError + 1e-6, 'and the shot placed roughly where it came from');
});

test('in no shape to walk up (FINISH_WALK_HEALTH), a bot takes no far finish: it would only spray it', () => {
  const side = new Board({ zoneCount: 4 }).side('rise', 1, 1);
  const far = getSkill('recruit').finishFrom * 2 + 2;
  const views = [view(1, 0, 0), view(5, far, 0, { downed: true }), view(6, 0, 25)];
  const s = new Senses({ random: () => 0.5, isEnemy: (a, b) => (a < 5) !== (b < 5) }, 1, getSkill('recruit'));
  s.players = views;
  s.noticed[5] = 1;
  s.noticed[6] = 1;
  s.contacts = 2;
  const hurtMe = { x: 0, y: 0, z: 0, downed: false, health: FINISH_WALK_HEALTH - 10 };
  assert.equal(s.pickTarget(hurtMe, 0, 1000, side), 6, `hurt, ${far} m off: not its finish`);
  assert.equal(side.finisher[5], 0, 'and no claim: a fit team-mate may take it');
  assert.equal(s.pickTarget({ ...hurtMe, health: 100 }, 0, 1100, side), 5, 'fit, it walks up to it');
  views[1].x = getSkill('recruit').finishFrom;
  assert.equal(s.pickTarget(hurtMe, 0, 2000, side), 5, 'hurt but close by: it finishes from where it is');
});

test('a recruit finisher too hurt to walk up (FINISH_WALK_HEALTH) stays where it is and fires from there', () => {
  const { h, bot } = botRoom(1, 'recruit');
  const human = h.player(h.clients[0]);
  const brain = bot.brain.bot;
  plant(bot, -16, -6, -Math.PI / 2);
  plant(human, -6, -6, Math.PI / 2);
  human.state.health = 1e6;
  human.state.spawnProt = 0;
  bot.state.spawnProt = 0;
  for (let i = 0; i < 90; i++) {
    plant(bot, -16, -6, bot.state.yaw);
    plant(human, -6, -6, human.state.yaw);
    if (!brain.senses.noticed[human.id]) brain.aim.reset(-Math.PI / 2, 0);
    h.tick();
  }
  human.state.health = 100;
  applyDamage(h.match, human, bot.id, 150, 'kr7', ZONE.TORSO, human.state.x, 1, human.state.z, bot.state.x, 1.6, bot.state.z);
  for (const c of h.clients) c.events.length = 0;
  let nearest = Infinity;
  let shots = 0;
  for (let i = 0; i < Math.round((RISE.GRACE + 2.5) / DT) && human.state.alive; i++) {
    bot.state.health = FINISH_WALK_HEALTH - 15;
    h.tick();
    nearest = Math.min(nearest, Math.hypot(bot.state.x - human.state.x, bot.state.z - human.state.z));
    for (const e of h.clients[0].events) if (e.type === 'fire' && e.id === bot.id) shots++;
    h.clients[0].events.length = 0;
  }
  assert.ok(nearest > 8.5, `it did not walk up (nearest ${nearest.toFixed(1)} m)`);
  assert.ok(shots > 0, 'it fired from where it stood');
});

// ---- review: a finisher that cannot reach with what it holds closes in, and gives the finish up when stuck.

/** A Rise room, a `tier` bot holding `gear`, a human `dist` m east of it, downed; the bot noticed it first. */
function finishSetup(tier, dist, gear) {
  const { h, bot } = botRoom(1, tier);
  const human = h.player(h.clients[0]);
  const brain = bot.brain.bot;
  // No cover in the warm-up fight (a POST cover at range would hold it there): the finish alone is tested.
  brain.skill = { ...brain.skill, coverUse: 0 };
  gear(bot.state);
  const bx = -16;
  const hz = -6;
  plant(bot, bx, hz, -Math.PI / 2);
  plant(human, bx + dist, hz, Math.PI / 2);
  human.state.health = 1e6;
  human.state.spawnProt = 0;
  bot.state.spawnProt = 0;
  for (let i = 0; i < 120; i++) {
    plant(bot, bx, hz, bot.state.yaw);
    plant(human, bx + dist, hz, human.state.yaw);
    if (!brain.senses.noticed[human.id]) brain.aim.reset(-Math.PI / 2, 0);
    h.tick();
  }
  assert.equal(brain.senses.noticed[human.id], 1, 'noticed');
  human.state.health = 100;
  bot.state.health = 100;
  applyDamage(h.match, human, bot.id, 150, 'kr7', ZONE.TORSO, human.state.x, 1, human.state.z, bot.state.x, 1.6, bot.state.z);
  assert.equal(human.state.downed, true);
  for (const c of h.clients) c.events.length = 0;
  return { h, bot, human, brain };
}
const hammer = (s) => {
  s.weapons[0] = 'hammer';
  s.ammo[0] = WEAPONS.hammer.magSize;
  s.reserve[0] = WEAPONS.hammer.reserve;
};
const dry = (s) => {
  s.ammo[0] = 0;
  s.reserve[0] = 0;
  s.ammo[1] = 0;
  s.reserve[1] = 0;
};
/** Run until the down ends or bleeds: how it ended and how near the bot came. */
function runFinish({ h, bot, human }, hold = null) {
  let nearest = Infinity;
  let end = 'open';
  for (let i = 0; i < Math.round((RISE.BLEED_OUT + 0.3) / DT) && end === 'open'; i++) {
    if (hold) hold();
    h.tick();
    nearest = Math.min(nearest, Math.hypot(bot.state.x - human.state.x, bot.state.z - human.state.z));
    for (const e of h.clients[0].events) if (e.type === 'finish' && e.id === human.id) end = e.bleed ? 'bleed' : 'finished';
    h.clients[0].events.length = 0;
  }
  return { end, nearest };
}

for (const tier of ['regular', 'veteran']) {
  test(`a ${tier} finisher with a Hammer at 22 m closes in until the shotgun reaches, and finishes`, () => {
    const s = finishSetup(tier, 22, hammer);
    const { end, nearest } = runFinish(s);
    assert.equal(end, 'finished', `finished by hand (nearest ${nearest.toFixed(1)} m)`);
    assert.ok(nearest < 12, 'it walked into the shotgun\'s reach');
  });
}

test('a finisher with nothing left to shoot closes in and finishes with the knife', () => {
  const s = finishSetup('recruit', 10, dry);
  const { end, nearest } = runFinish(s);
  assert.equal(end, 'finished', `finished by hand (nearest ${nearest.toFixed(1)} m)`);
  assert.ok(nearest < MELEE.reach + 0.5, 'within knife reach');
});

test('a finisher that cannot fire and cannot close for FINISH_STUCK_MS gives the finish up (a team-mate may take it)', () => {
  const s = finishSetup('veteran', 22, hammer);
  const { h, bot, human, brain } = s;
  const side = brain.side;
  let claimed = 0;
  let gaveUpAt = -1;
  const t0 = h.match.time;
  // Held where it stands: the Hammer cannot reach, and it cannot walk up.
  runFinish(s, () => {
    plant(bot, -16, -6, bot.state.yaw);
    if (brain.senses.finishId === human.id) claimed++;
    else if (claimed > 0 && gaveUpAt < 0) gaveUpAt = h.match.time - t0;
  });
  assert.ok(claimed > 0, 'it took the finish');
  assert.ok(gaveUpAt > 0 && gaveUpAt < (RISE.GRACE * 1000 + FINISH_STUCK_MS + 1500), `and gave it up (${gaveUpAt.toFixed(0)} ms after the drop)`);
  assert.notEqual(side.finisher[human.id], bot.id, 'the claim is free for a team-mate');
});

test('the finisher fires as soon as the kneeling one fires at it, hit or miss (it does not give it a free first shot)', () => {
  const s = finishSetup('recruit', 16, () => {});
  const { h, bot, human } = s;
  const c = h.clients[0];
  c.slot = 1;
  let humanFirst = -1;
  let humanHit = -1;
  let botFirst = -1;
  const t0 = h.match.time;
  for (let i = 0; i < Math.round(3 / DT) && botFirst < 0; i++) {
    // (A round still in the air from the standing fight, the tick of the drop, is no answer.)
    const now = h.match.time - t0;
    const dx = bot.state.x - human.state.x;
    const dz = bot.state.z - human.state.z;
    // Its sidearm on the bot, 9 degrees wide of it: every shot misses. A press every 9 ticks from 0.3 s.
    c.yaw = Math.atan2(-dx, -dz) + 0.16;
    c.pitch = 0;
    c.buttons = BUTTON.ADS | (now >= 300 && i % 9 === 0 ? BUTTON.FIRE : 0);
    h.tick();
    for (const e of c.events) {
      if (e.type === 'fire' && e.id === human.id && humanFirst < 0) humanFirst = now;
      if (e.type === 'hit' && e.attacker === human.id && humanHit < 0) humanHit = now;
      if (e.type === 'fire' && e.id === bot.id && botFirst < 0 && humanFirst >= 0) botFirst = now;
    }
    c.events.length = 0;
  }
  assert.ok(humanFirst >= 0, 'the kneeling one fired');
  assert.equal(humanHit, -1, 'and missed');
  assert.ok(botFirst >= 0 && botFirst - humanFirst < 600, `the bot answered at once (${botFirst - humanFirst} ms after its first shot), from ${Math.hypot(bot.state.x - human.state.x, bot.state.z - human.state.z).toFixed(1)} m`);
});

test('a downed enemy a team-mate is finishing is a target again the moment it fires at this bot (not only once it hits)', () => {
  const side = new Board({ zoneCount: 4 }).side('rise', 1, 1);
  side.claimFinish(5, 2, 1, 1000);
  // The kneeling one at (10, 0); yaw toward the bot at the origin is atan2(10, 0) = PI / 2.
  const views = [view(1, 0, 0), view(5, 10, 0, { downed: true, firing: true, yaw: Math.PI / 2 })];
  const s = finisherSenses(1, views, side);
  const me = { x: 0, y: 0, z: 0, downed: false, health: 100 };
  assert.equal(s.pickTarget(me, 0, 1100, side), 5, 'firing at it: it answers');
  assert.equal(s.finishId, 0, 'without taking the claim');
  views[1].yaw = -Math.PI / 2;
  assert.equal(s.pickTarget(me, 0, 1200, side), 0, 'firing the other way: still the team-mate\'s');
  views[1].yaw = Math.PI / 2;
  views[1].firing = false;
  assert.equal(s.pickTarget(me, 0, 1300, side), 0, 'quiet: still the team-mate\'s');
});

test('firstmin-2: a guided match flags its human as the newcomer (never a bot, never an ordinary match), and the bots see the flag', () => {
  assert.equal(createMatchPlayer({ time: 0, guided: true }, { id: 1, isBot: false }).newcomer, true, 'the guided match’s human');
  assert.equal(createMatchPlayer({ time: 0, guided: true }, { id: 2, isBot: true }).newcomer, false, 'a bot is no newcomer');
  assert.equal(createMatchPlayer({ time: 0, guided: false }, { id: 1, isBot: false }).newcomer, false, 'an ordinary match has none');
  const { h, bot } = botRoom(1, 'recruit');
  const human = h.player(h.clients[0]);
  assert.equal(human.newcomer, false, 'a private room is no guided match');
  const view = (id) => h.match.api.players().find((v) => v.id === id);
  assert.equal(view(human.id).newcomer, false);
  human.newcomer = true;
  assert.equal(view(human.id).newcomer, true, 'what the bots see');
  assert.equal(view(bot.id).newcomer, false);
});

/**
 * A recruit finisher `dist` m from a downed human (`newcomer` or not), the kneeling one kept on its knees until it
 * bleeds. `fireUntil` > 0: the kneeling one shoots back with its sidearm, 9 degrees wide (every shot misses), a press
 * every 9 ticks from 0.3 s to `fireUntil` ms after the drop. Times are ms after the drop: when the bot first came
 * within its finishFrom and its first shot (a round gone from its magazine: a first hit on a kneeling body ends
 * the down before any event says so); its sights' slop at that shot; `late`, the slops of its shots from 1.5 s
 * after the kneeling one's last press (none of it in the air, FINISH_HURT_MS gone); `bursts`, the burst it was
 * told to fire (Gun.fight's) at each of its shots. `hitFirst`: the human shoots the bot while still on its feet,
 * in the last half second before the drop (`hitsBefore`: how many of its rounds hit). `fought`: the newcomer the bot
 * knows has shot back (Bot.foughtId) at the end, and `foughtAfter` once the down is over (finished: dead, so the
 * bot fights it no more).
 */
function newcomerFinish(newcomer, { dist = 12, fireUntil = 0, hitFirst = false } = {}) {
  const { h, bot } = botRoom(1, 'recruit');
  const { finishFrom } = getSkill('recruit');
  const human = h.player(h.clients[0]);
  const c = h.clients[0];
  human.newcomer = newcomer;
  plant(bot, -4 - dist, -6, -Math.PI / 2);
  plant(human, -4, -6, Math.PI / 2);
  human.state.health = 1e6;
  human.state.spawnProt = 0;
  bot.state.spawnProt = 0;
  bot.state.health = 1e6;
  let hitsBefore = 0;
  for (let i = 0; i < 90; i++) {
    plant(bot, -4 - dist, -6, bot.state.yaw);
    plant(human, -4, -6, human.state.yaw);
    if (!bot.brain.bot.senses.noticed[human.id]) bot.brain.bot.aim.reset(-Math.PI / 2, 0);
    if (hitFirst) {
      c.yaw = Math.atan2(bot.state.x - human.state.x, bot.state.z - human.state.z) + Math.PI;
      c.pitch = -0.03;
      c.buttons = i >= 60 && i % 6 === 0 ? BUTTON.FIRE : 0;
    }
    h.tick();
    for (const e of c.events) if (e.type === 'hit' && e.attacker === human.id && e.victim === bot.id) hitsBefore++;
    c.events.length = 0;
  }
  c.buttons = 0;
  human.state.health = 100;
  applyDamage(h.match, human, bot.id, 150, 'kr7', ZONE.TORSO, human.state.x, 1, human.state.z, bot.state.x, 1.6, bot.state.z);
  assert.equal(human.state.downed, true);
  const lifeAt = human.spawnedAt; // the life the duel is about
  for (const cl of h.clients) cl.events.length = 0;
  c.slot = 1;
  const brain = bot.brain.bot;
  const fight = brain.gun.fight;
  let burst = -1;
  brain.gun.fight = function (...a) {
    burst = a[7];
    return fight.apply(this, a);
  };
  const rounds = () => bot.state.ammo.reduce((a, b) => a + b, 0);
  const t0 = h.match.time;
  let arrived = -1;
  let firstShot = -1;
  let slop = -1;
  const bursts = new Set();
  let humanShots = 0;
  const late = [];
  for (let i = 0; i < Math.round((RISE.BLEED_OUT - 0.5) / DT); i++) {
    const now = h.match.time - t0;
    const dx = bot.state.x - human.state.x;
    const dz = bot.state.z - human.state.z;
    c.yaw = Math.atan2(-dx, -dz) + 0.16;
    c.pitch = 0;
    c.buttons = fireUntil > 0 && now >= 300 && now <= fireUntil && i % 9 === 0 ? BUTTON.ADS | BUTTON.FIRE : 0;
    const before = rounds();
    h.tick();
    const d = Math.hypot(bot.state.x - human.state.x, bot.state.z - human.state.z);
    if (arrived < 0 && d <= finishFrom) arrived = now;
    for (const e of c.events) if (e.type === 'fire' && e.id === human.id) humanShots++;
    c.events.length = 0;
    if (rounds() < before) {
      if (firstShot < 0) {
        firstShot = now;
        slop = brain.aim.slopScale;
      }
      if (fireUntil > 0 && now > fireUntil + 1500) late.push(brain.aim.slopScale);
      bursts.add(burst);
    }
    if (!human.state.downed || !human.state.alive) break;
    human.state.health = 1e6;
  }
  const fought = brain.foughtId;
  // The life this helper started: the break (6.8) puts the human back on its feet at its spawn, and
  // that is a new life - the duel of the down that is over must not be fought again.
  if (human.state.alive && human.spawnedAt === lifeAt) {
    human.state.health = 1;
    applyDamage(h.match, human, bot.id, 150, 'kr7', ZONE.TORSO, human.state.x, 1, human.state.z, bot.state.x, 1.6, bot.state.z);
  }
  h.tick();
  // The bot is frozen while the round is over (6.8): it sees that the down is over when the next
  // round opens.
  h.runUntil(() => h.match.phase === PHASE.LIVE, 30);
  return { arrived, firstShot, slop, bursts: [...bursts], late, humanShots, hitsBefore, fought, foughtAfter: brain.foughtId, id: human.id };
}

test('firstmin-2 review: a newcomer who never shoots back from its knees gets its grace (RISE.GRACE, then NEWCOMER_FINISH_WAIT_MS), then is finished as anyone is', () => {
  const grace = RISE.GRACE * 1000 + NEWCOMER_FINISH_WAIT_MS;
  assert.ok(grace >= 1900 && grace <= 2100, `about 2 s from the drop (${grace} ms)`);
  // Already in reach at the drop: the grace is all that holds the first shot.
  const gentle = newcomerFinish(true, { dist: 4 });
  const plain = newcomerFinish(false, { dist: 4 });
  assert.ok(gentle.firstShot >= grace - 50, `the newcomer: no shot for ${gentle.firstShot} ms`);
  assert.ok(plain.firstShot > 0 && plain.firstShot < gentle.firstShot, `anyone else: sooner (${plain.firstShot} ms)`);
  // Then nothing gentle: FINISH_SLOP and FINISH_BURST, as anyone else.
  assert.equal(gentle.slop, FINISH_SLOP, 'FINISH_SLOP');
  assert.equal(plain.slop, FINISH_SLOP);
  assert.deepEqual(gentle.bursts, [FINISH_BURST], 'FINISH_BURST');
  assert.deepEqual(plain.bursts, [FINISH_BURST]);
  // Walking up from 12 m the grace is long over on arrival: no wait in reach (the review: a frozen newcomer was
  // left kneeling 9 s and bled out more often than not).
  const far = newcomerFinish(true, { dist: 12 });
  const farPlain = newcomerFinish(false, { dist: 12 });
  assert.ok(far.arrived > 0 && far.firstShot > 0, 'it walked up and fired');
  assert.ok(far.firstShot - far.arrived <= farPlain.firstShot - farPlain.arrived + 100, `fired once in reach (${far.firstShot - far.arrived} ms; anyone else ${farPlain.firstShot - farPlain.arrived} ms)`);
  assert.equal(far.slop, FINISH_SLOP);
  // Hits from before the drop are no shooting back: they age out (FINISH_HURT_MS) by the time the grace is over.
  assert.ok(FINISH_HURT_MS <= RISE.GRACE * 1000);
  const fought = newcomerFinish(true, { dist: 12, hitFirst: true });
  assert.ok(fought.hitsBefore > 0, 'it hit the bot on its feet');
  assert.equal(fought.humanShots, 0, 'and froze on its knees');
  assert.equal(fought.slop, FINISH_SLOP, 'FINISH_SLOP all the same');
  assert.deepEqual(fought.bursts.filter((b) => b > 0), [FINISH_BURST]);
});

test('firstmin-2 review: a newcomer who shoots back from its knees gets a duel it can win while the bot fights it there, if it stops too (NEWCOMER_FINISH_SLOP, NEWCOMER_FINISH_BURST); anyone else as before', () => {
  assert.ok(NEWCOMER_FINISH_SLOP > FINISH_SLOP && NEWCOMER_FINISH_BURST < FINISH_BURST);
  // It shoots back for a second, then stops: the duel stays gentle.
  const duel = newcomerFinish(true, { dist: 12, fireUntil: 1300 });
  assert.ok(duel.humanShots > 0 && duel.firstShot > 0, 'both fired');
  assert.ok(duel.firstShot < RISE.GRACE * 1000 + NEWCOMER_FINISH_WAIT_MS, `no grace for a newcomer shooting back (${duel.firstShot} ms)`);
  assert.equal(duel.slop, NEWCOMER_FINISH_SLOP, 'the whole slop');
  assert.ok(duel.late.length > 0, 'it kept shooting after the newcomer stopped');
  assert.ok(duel.late.every((x) => x === NEWCOMER_FINISH_SLOP), `and kept the whole slop (${[...new Set(duel.late)]})`);
  // (Its first answers, before it takes the finish up, are a fight's: no burst.)
  assert.deepEqual(duel.bursts.filter((b) => b > 0), [NEWCOMER_FINISH_BURST], 'taps once finishing');
  // For that down only: over once it is (here a finish), so a later down starts with no duel.
  assert.equal(duel.fought, duel.id, 'the duel was on to the end of the down');
  assert.equal(duel.foughtAfter, 0, 'and over with it');
  const plain = newcomerFinish(false, { dist: 12, fireUntil: 1300 });
  assert.equal(plain.slop, FINISH_SLOP, 'anyone else: FINISH_SLOP');
  assert.ok(plain.late.every((x) => x === FINISH_SLOP));
  assert.deepEqual(plain.bursts.filter((b) => b > 0), [FINISH_BURST], 'and bursts');
});

test('firstmin-2: a finisher taps NEWCOMER_FINISH_BURST round at a time on the newcomer', () => {
  const gun = new Gun({ random: () => 0.99 }, getSkill('recruit'));
  const state = resetForSpawn(createPlayerState(1), 0, 0, 0, 0, { primary: 'kr7', secondary: 'p9', tactical: 'smoke' });
  state.onGround = true;
  state.switchTimer = 0;
  let run = 0;
  let longest = 0;
  for (let t = 0; t < 240; t++) {
    const now = 10000 + t * 1000 * DT;
    const b = gun.fight(state, 4, 0, true, true, now, DT, NEWCOMER_FINISH_BURST);
    if (b & BUTTON.FIRE) {
      run++;
      gun.onShot(now, 4);
    } else run = 0;
    longest = Math.max(longest, run);
  }
  assert.equal(longest, NEWCOMER_FINISH_BURST);
});
