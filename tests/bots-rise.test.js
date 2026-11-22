// RISE bots (CONTRACT 6.6): on their knees they shoot back with the sidearm (a brain that still asks
// for the primary is "switching" forever and never pulls the trigger); standing, they finish a
// downed enemy in reach before anyone else, and do not waste time on one whose grace still runs.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { BUTTON, DT, RISE, PHASE, PREROUND_MS, SPAWN_PROTECTION, ZONE } from '../shared/constants.js';
import { createPlayerState, resetForSpawn, downPlayerState } from '../shared/playerState.js';
import { WEAPONS, weaponIndex } from '../shared/weapons.js';
import { Gun, DOWNED_TAP } from '../server/bots/gun.js';
import { isFinish, runsForCover } from '../server/bots/fight.js';
import { FINISH_REACH } from '../server/bots/senses.js';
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
function botRoom(humans) {
  const h = createHarness({ humans, settings: { mode: 'rise', botCount: 1, botDifficulty: 'veteran', timeLimit: 10, scoreLimit: 50 }, bots });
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
  const bot = { errand: ERRAND.COVER, coverWhy: COVER.HURT, holding: false, fightId: 7 };
  const me = { x: 0, z: 0, downed: false };
  const standing = { id: 7, x: 8, z: 0, downed: false, protected: false };
  const downed = { id: 7, x: 8, z: 0, downed: true, protected: false };
  assert.equal(runsForCover(bot, me, standing), true, 'hurt, with cover under way: it runs');
  assert.equal(isFinish(me, downed), true);
  assert.equal(runsForCover(bot, me, downed), false, 'a downed enemy past its grace, 8 m away: it is finished first');
  assert.equal(runsForCover(bot, me, { ...downed, protected: true }), true, 'still in its grace: nothing to finish yet');
  assert.equal(runsForCover(bot, me, { ...downed, x: FINISH_REACH + 5 }), true, 'out of reach: cover first');
  assert.equal(runsForCover(bot, { ...me, downed: true }, standing), false, 'on the knees nothing runs');
});
