// What a newcomer notices about recruit bots (bots-2, CONTRACT 6.6 "Bot feel"): their stray shots go low
// (a lethal headshot eliminates at once), they strafe in legs instead of dancing or standing like
// statues, they learn where a shot from behind came from late and roughly, and they run only from the
// grenades they saw or heard.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DT } from '../shared/constants.js';
import { mulberry32 } from '../shared/math.js';
import { Aim } from '../server/bots/aim.js';
import { getSkill, SKILLS } from '../server/bots/skill.js';
import { nextLeg, wallTurn, sideStep, STRAFE_MIN_MS, STRAFE_SPAN_MS, STRAFE_TURN, STRAFE_GAP_MS } from '../server/bots/fight.js';
import { Senses, ALERT } from '../server/bots/senses.js';
import { dodgeGrenades } from '../server/bots/grenade.js';
import { equipmentIndex, LETHAL_ID } from '../shared/weapons.js';
import { Gun } from '../server/bots/gun.js';
import { BUTTON } from '../shared/constants.js';
import { createPlayerState, resetForSpawn } from '../shared/playerState.js';

/**
 * The sights' vertical unsteadiness around a still aim point 10 m off, over a simulated minute:
 * the share of the time they sit above it, and its size.
 */
function verticalScatter(skill, seed) {
  const aim = new Aim(skill, mulberry32(seed));
  aim.reset(0, 0);
  let above = 0;
  let sq = 0;
  let n = 0;
  for (let i = 0; i < 3600; i++) {
    aim.track(4, 0, 1.6, 0, 0, 1.3, -10, 0, DT);
    if (i < 60) continue;
    if (aim.noisePitch > 0) above++;
    sq += aim.noisePitch * aim.noisePitch;
    n++;
  }
  return { above: above / n, rms: Math.sqrt(sq / n) };
}

test('a recruit misses low: its vertical unsteadiness sits under the aim point far more often than over it', () => {
  assert.ok(SKILLS.recruit.lowMiss > 0, 'recruits turn upward strays down');
  assert.equal(SKILLS.veteran.lowMiss, 0, 'veterans as before');
  let recruitAbove = 0;
  let evenAbove = 0;
  let recruitRms = 0;
  let evenRms = 0;
  for (let seed = 1; seed <= 6; seed++) {
    const r = verticalScatter(getSkill('recruit'), seed);
    const even = verticalScatter({ ...getSkill('recruit'), lowMiss: 0 }, seed);
    recruitAbove += r.above / 6;
    evenAbove += even.above / 6;
    recruitRms += r.rms / 6;
    evenRms += even.rms / 6;
  }
  assert.ok(evenAbove > 0.4 && evenAbove < 0.6, `without the bias, as often over as under (${evenAbove.toFixed(2)})`);
  assert.ok(recruitAbove < 0.35, `a recruit's sights sit over the aim point ${(100 * recruitAbove).toFixed(0)}% of the time`);
  // The scatter is not tightened (the misses move low, and a little deeper: LOW_MISS_DEPTH), so the accuracy
  // stays in its band.
  const ratio = recruitRms / evenRms;
  assert.ok(ratio > 0.97 && ratio < 1.35, `as unsteady as before, or a little more (${recruitRms.toFixed(4)} vs ${evenRms.toFixed(4)} rad)`);
});

// ---- footwork: strafes in legs, fewer turns back, no bouncing between walls.

test('a strafe is a leg of STRAFE_MIN_MS to STRAFE_MIN_MS + STRAFE_SPAN_MS, and turns back seldom and never twice in STRAFE_GAP_MS', () => {
  assert.ok(STRAFE_MIN_MS >= 800 && STRAFE_MIN_MS + STRAFE_SPAN_MS <= 1600, 'legs of 0.8-1.6 s');
  const rnd = mulberry32(11);
  const bot = { strafeDir: 1, strafeUntil: 0, strafeTurnAt: -1e9 };
  const legs = [];
  let turns = 0;
  let lastTurn = -1e9;
  let minGap = Infinity;
  for (let now = 0; now < 600000; now += 1000 / 60) {
    if (now < bot.strafeUntil) continue;
    const dir = bot.strafeDir;
    const from = now;
    nextLeg(bot, now, rnd);
    legs.push(bot.strafeUntil - from);
    if (bot.strafeDir !== dir) {
      turns++;
      minGap = Math.min(minGap, now - lastTurn);
      lastTurn = now;
    }
  }
  assert.ok(Math.min(...legs) >= STRAFE_MIN_MS && Math.max(...legs) <= STRAFE_MIN_MS + STRAFE_SPAN_MS, 'every leg in range');
  const share = turns / legs.length;
  assert.ok(Math.abs(share - STRAFE_TURN) < 0.05 && STRAFE_TURN < 0.5, `a new leg turns back ${(100 * share).toFixed(0)}% of the time`);
  assert.ok(minGap >= STRAFE_GAP_MS, 'never two turns within STRAFE_GAP_MS');
});

test('a wall turns the strafe back only STRAFE_GAP_MS after the last turn; sooner, it stops the side-step', () => {
  const bot = { strafeDir: 1, strafeUntil: 0, strafeTurnAt: 10000 };
  assert.equal(wallTurn(bot, 10000 + STRAFE_GAP_MS - 50), false, 'just turned: no bounce back');
  assert.equal(bot.strafeDir, 1);
  assert.equal(wallTurn(bot, 10000 + STRAFE_GAP_MS + 50), true, 'later: it turns back');
  assert.equal(bot.strafeDir, -1);
  assert.equal(bot.strafeTurnAt, 10000 + STRAFE_GAP_MS + 50);
  assert.ok(bot.strafeUntil >= 10000 + STRAFE_GAP_MS + 50 + STRAFE_MIN_MS, 'a fresh leg the other way');
});

// ---- awareness: shot from behind, a recruit learns where from late and roughly.

/** A Senses of `tier` on a fake match with nobody in it, for the hurt alert alone. */
function hurtSenses(tier, seed) {
  const api = { players: () => [], heard: () => [], isEnemy: () => true, random: mulberry32(seed), sightMask: () => 0, canSee: () => false };
  return new Senses(api, 1, getSkill(tier));
}
const ME = { x: 0, y: 0, z: 0, crouchT: 0, vx: 0, vz: 0 };

test('hit from behind: a recruit knows where from only after its hurtDelay, and only roughly (hurtError)', () => {
  const s = getSkill('recruit');
  assert.ok(s.hurtDelay >= 0.3 && s.hurtDelay + s.hurtDelayRand <= 0.5 + 1e-9, 'recruit: 0.3-0.5 s');
  assert.ok(Math.abs(s.hurtError - (30 * Math.PI) / 180) < 1e-9, 'recruit: up to 30 degrees off');
  const errors = [];
  for (let seed = 1; seed <= 40; seed++) {
    const sen = hurtSenses('recruit', seed);
    // Shot from 20 m due south (+z): the bot faces north.
    sen.hurt(9, 0, 1.6, 20, 1000, 0, 0);
    assert.equal(sen.attackerId, 9, 'it feels the hit at once');
    assert.equal(sen.hurtAt, 1000);
    assert.equal(sen.alertKind, ALERT.NONE, 'but does not know where from yet');
    let knownAt = 0;
    for (let t = 1000; t <= 1600 && !knownAt; t += 1000 / 60) {
      sen.update(ME, t, Math.round(t / 16), 0, 0, false, 0);
      if (sen.alertKind === ALERT.DAMAGE) knownAt = t;
    }
    assert.ok(knownAt >= 1000 + s.hurtDelay * 1000 - 1 && knownAt <= 1000 + (s.hurtDelay + s.hurtDelayRand) * 1000 + 20, `known after ${(knownAt - 1000).toFixed(0)} ms`);
    assert.equal(sen.hurtKnownAt, knownAt);
    const err = Math.abs(Math.atan2(sen.alertX, sen.alertZ));
    assert.ok(err <= s.hurtError + 1e-6, 'never more than hurtError off');
    assert.ok(Math.abs(Math.hypot(sen.alertX, sen.alertZ) - 20) < 1e-3, 'at the right distance');
    assert.equal(sen.hurtX, sen.alertX);
    errors.push(err);
  }
  const mean = errors.reduce((a, b) => a + b, 0) / errors.length;
  assert.ok(mean > (8 * Math.PI) / 180, `and not exactly (mean ${((mean * 180) / Math.PI).toFixed(0)} degrees off)`);
});

test('hit from behind: a veteran knows where from almost at once, slightly roughly; a regular in between', () => {
  const v = getSkill('veteran');
  const r = getSkill('regular');
  const c = getSkill('recruit');
  const D = Math.PI / 180;
  assert.equal(v.hurtDelay, 0.08, 'veteran: hurtDelay 80 ms');
  assert.equal(v.hurtDelayRand, 0.04, 'veteran: hurtDelayRand 40 ms');
  assert.equal(v.hurtError, 8 * D, 'veteran: hurtError 8 degrees');
  assert.ok(v.hurtDelay > 0 && v.hurtDelay + v.hurtDelayRand < r.hurtDelay + r.hurtDelayRand, 'veteran: fast, not free');
  assert.ok(v.hurtError > 0 && v.hurtError < r.hurtError && r.hurtError < c.hurtError, 'veteran: smallest error, never exact');
  const sen = hurtSenses('veteran', 3);
  sen.hurt(9, 0, 1.6, 20, 1000, 0, 0);
  assert.equal(sen.attackerId, 9, 'it feels the hit at once');
  assert.equal(sen.alertKind, ALERT.NONE, 'but direction is not known instantly');
  let knownAt = 0;
  for (let t = 1000; t <= 1400 && !knownAt; t += 1000 / 60) {
    sen.update(ME, t, Math.round(t / 16), 0, 0, false, 0);
    if (sen.alertKind === ALERT.DAMAGE) knownAt = t;
  }
  assert.ok(knownAt >= 1000 + v.hurtDelay * 1000 - 1 && knownAt <= 1000 + (v.hurtDelay + v.hurtDelayRand) * 1000 + 20, `known after ${(knownAt - 1000).toFixed(0)} ms`);
  const err = Math.abs(Math.atan2(sen.alertX, sen.alertZ));
  assert.ok(err <= v.hurtError + 1e-6, 'never more than hurtError off');
  assert.ok(Math.abs(Math.hypot(sen.alertX, sen.alertZ) - 20) < 1e-3, 'at the right distance');
});

// ---- grenades: only the ones it saw or heard.

const FRAG = equipmentIndex(LETHAL_ID);
/** A bot on open ground facing north (-z) with one live frag about, for dodgeGrenades. */
function nadeBot(tier, f, { random = () => 0, sight = true, bounceAt = -1e9 } = {}) {
  const api = {
    tick: () => 0,
    projectiles: () => [f],
    isEnemy: (a, b) => a !== b,
    lineOfSight: () => sight,
    flashedUntil: () => 0,
    random,
    world: { raycast: () => false },
  };
  return {
    id: 8, api, skill: getSkill(tier), grid: { ready: false }, aim: { yaw: 0, pitch: 0 }, fleeUntil: 0, fleeX: 0, fleeZ: 0,
    senses: { bounceAt, bounceX: f.x, bounceY: f.y, bounceZ: f.z },
  };
}
const frag = (x, z, owner = 5) => ({ id: 77, kind: FRAG, x, y: 0.2, z, vx: 0, vy: 0, vz: 0, owner, team: 2, fuseLeft: 1.5 });
const STAND_ME = { x: 0, y: 0, z: 0, crouchT: 0 };

test('a frag behind the bot, unseen and unheard, is not run from; one it can see, its own, or one it heard bounce is', () => {
  assert.equal(dodgeGrenades(nadeBot('veteran', frag(0, 3)), STAND_ME, 1000), false, 'behind it, silent: no idea');
  assert.equal(dodgeGrenades(nadeBot('veteran', frag(0, -3)), STAND_ME, 1000), true, 'in front, in plain view: run');
  assert.equal(dodgeGrenades(nadeBot('veteran', frag(0, -3), { sight: false }), STAND_ME, 1000), false, 'in front behind a wall: unseen');
  assert.equal(dodgeGrenades(nadeBot('veteran', frag(0, 3, 8)), STAND_ME, 1000), true, 'its own: it knows');
  assert.equal(dodgeGrenades(nadeBot('veteran', frag(0, 3), { bounceAt: 900 }), STAND_ME, 1000), true, 'heard it bounce just now');
  assert.equal(dodgeGrenades(nadeBot('veteran', frag(0, 3), { bounceAt: 200 }), STAND_ME, 1000), false, 'a bounce long ago is not this one');
  // Known once, known until it goes off: seen, then out of view.
  const bot = nadeBot('veteran', frag(0, -3));
  assert.equal(dodgeGrenades(bot, STAND_ME, 1000), true);
  bot.aim.yaw = Math.PI;
  bot.fleeUntil = 0;
  assert.equal(dodgeGrenades(bot, STAND_ME, 1100), true, 'still known');
});

test('noticing a frag is scaled by tier (nadeSpot): a recruit can miss one in plain view', () => {
  assert.ok(getSkill('recruit').nadeSpot < getSkill('regular').nadeSpot && getSkill('regular').nadeSpot <= getSkill('veteran').nadeSpot);
  assert.equal(getSkill('veteran').nadeSpot, 1);
  const p = getSkill('recruit').nadeSpot;
  assert.equal(dodgeGrenades(nadeBot('recruit', frag(0, -3), { random: () => p + 0.01 }), STAND_ME, 1000), false, 'missed it this look');
  assert.equal(dodgeGrenades(nadeBot('recruit', frag(0, -3), { random: () => p - 0.01 }), STAND_ME, 1000), true, 'saw it');
});

test('a grenade bounce heard is remembered where it landed (an enemy\'s, through the hearing roll)', () => {
  const sounds = [{ kind: 'bounce', x: 4, y: 0.1, z: -2, sourceId: 9, team: 2, time: 1000, loudness: 12 }];
  const make = (roll) => new Senses({ players: () => [], heard: () => sounds, isEnemy: () => true, random: () => roll, sightMask: () => 0, canSee: () => false }, 1, getSkill('recruit'));
  const heard = make(0.1);
  heard.update(ME, 1000, 60, 0, 0, false, 0);
  assert.equal(heard.bounceAt, 1000);
  assert.deepEqual([heard.bounceX, heard.bounceZ], [4, -2]);
  assert.equal(heard.alertKind, ALERT.NONE, 'a bounce is no alert of its own');
  const missed = make(0.99);
  missed.update(ME, 1000, 60, 0, 0, false, 0);
  assert.ok(missed.bounceAt < 0, 'not heard this time (hearing)');
});

test('a recruit does not fire while its sights are still above the man (triggerHigh): coming down from eye level they pass the head first', () => {
  const r = getSkill('recruit');
  assert.ok(r.triggerHigh > 0, 'recruits wait');
  assert.equal(getSkill('veteran').triggerHigh, 0, 'veterans as before');
  const radius = Math.atan2(0.27, 12);
  /** FIRE pressed by a fresh `tier` gun at 12 m, the hand inside the trigger's tolerance, `up` target radii above the aim point? */
  const fires = (tier, up) => {
    const gun = new Gun({ random: () => 0.5 }, getSkill(tier));
    const state = resetForSpawn(createPlayerState(1), 0, 0, 0, 0, { primary: 'kr7', secondary: 'p9', tactical: 'smoke' });
    state.onGround = true;
    state.switchTimer = 0;
    state.adsProgress = 1;
    let pressed = 0;
    for (let t = 0; t < 60; t++) if (gun.fight(state, 12, Math.abs(up) * radius, true, true, 10000 + t * 17, DT, 0, up * radius) & BUTTON.FIRE) pressed++;
    return pressed;
  };
  assert.equal(fires('recruit', r.triggerHigh + 0.4), 0, 'a recruit with its sights over the head: no shot');
  assert.ok(fires('recruit', -(r.triggerHigh + 0.4)) > 0, 'as far below: it fires');
  assert.ok(fires('recruit', r.triggerHigh * 0.5) > 0, 'a little above: it fires');
  assert.ok(fires('veteran', 0.9) > 0, 'a veteran is not held back');
});

test('Aim.errorUp: how far the hand is above the point it wants (positive above, negative below)', () => {
  const aim = new Aim(getSkill('recruit'), mulberry32(2));
  aim.reset(0, 0);
  // Looking level at a chest 0.33 m under the eye, 10 m off: the hand starts above it.
  aim.track(4, 0, 1.62, 0, 0, 1.29, -10, 0, DT);
  assert.ok(aim.errorUp > 0.02, `above at first (${aim.errorUp.toFixed(3)} rad)`);
  aim.reset(0, -0.3);
  aim.track(4, 0, 1.62, 0, 0, 1.29, -10, 0, DT);
  assert.ok(aim.errorUp < -0.2, 'looking at the floor: below');
});

// ---- review nits

test('a side-step is probed for its whole length: a wall 1.5 m off turns it the other way, or stops it', () => {
  // No grid: canStep casts a ray of the reach asked for (+0.4). A wall 1.5 m to the bot's right (+x), open to its left.
  const wallRight = (x, y, z, dx, dy, dz, reach) => dx > 0.5 && reach > 1.5;
  const bot = { grid: { ready: false }, api: { world: { raycast: wallRight } }, crouch: false, stepDir: 1, stepUntil: 0, stepAt: 0 };
  const me = { x: 0, y: 0, z: 0 };
  // The enemy due north (-z): to the right is +x, which stepDir 1 takes ((-tz, tx) with t = (0, -1)).
  sideStep(bot, me, 0, -1, 1000, () => 0.1);
  assert.ok(bot.stepUntil > 1000, 'a step');
  assert.equal(bot.stepDir, -1, 'to the open side, not 0.7 m and then into the wall');
  bot.api.world.raycast = () => true;
  sideStep(bot, me, 0, -1, 5000, () => 0.1);
  assert.equal(bot.stepUntil, 0, 'boxed in: no step');
});


test('hit by someone already in view, a recruit places the hit at once and exactly: the error is for hits it did not see', () => {
  const sen = hurtSenses('recruit', 5);
  sen.visibleSince[9] = 900;
  sen.hurt(9, 0, 1.6, 20, 1000, 0, 0);
  assert.equal(sen.alertKind, ALERT.DAMAGE, 'at once');
  assert.equal(sen.hurtX, 0);
  assert.equal(sen.hurtZ, 20);
});
