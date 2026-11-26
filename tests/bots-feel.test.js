// What a newcomer notices about recruit bots (bots-2, CONTRACT 6.6 "Bot feel"): their stray shots go low
// (a headshot elimination skips the RISE down), they strafe in legs instead of dancing or standing like
// statues, they learn where a shot from behind came from late and roughly, and they run only from the
// grenades they saw or heard.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DT } from '../shared/constants.js';
import { mulberry32 } from '../shared/math.js';
import { Aim } from '../server/bots/aim.js';
import { getSkill, SKILLS } from '../server/bots/skill.js';
import { nextLeg, wallTurn, STRAFE_MIN_MS, STRAFE_SPAN_MS, STRAFE_TURN, STRAFE_GAP_MS } from '../server/bots/fight.js';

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
