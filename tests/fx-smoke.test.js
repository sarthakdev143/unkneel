// The smoke-grenade cloud must hide everything inside the sphere the game
// treats as blocking sight (CONTRACT 9.10): SMOKE_BLOCK_FRACTION of the
// current radius, at every age, for a cloud on a floor and for one that burst
// in the air. The cover is geometry (client/src/fx/smokeLayout.js), so it can
// be checked here without a renderer.

import test from 'node:test';
import assert from 'node:assert/strict';
import { EQUIPMENT } from '../shared/weapons.js';
import { SMOKE_BLOCK_FRACTION } from '../shared/constants.js';
import { smokeRadiusAt } from '../shared/ballistics.js';
import { mulberry32 } from '../shared/math.js';
import { layoutCloud, cloudStage, coverAt, domeFit, PUFF, MAX_PUFFS, MIN_PUFFS, BODY_COUNT, DOME_MAX_HEIGHT } from '../client/src/fx/smokeLayout.js';
import { createSpriteAtlas, CELL, DENSE_SOLID } from '../client/src/fx/atlas.js';

const def = EQUIPMENT.smoke;
/** From the first quarter second (blocking radius under 0.4 m before that) to the last half second of the fade. */
const AGES = [0.25, 0.5, 1, def.growTime, def.duration / 2, def.duration - def.fadeTime, def.duration - 1.8, def.duration - 1.2, def.duration - 0.8, def.duration - 0.55];

/** Fraction of sampled points of the blocking sphere (above `floor`) that the body does not hide. */
function uncovered(airborne, height, puffCount, seeds, samples) {
  const puffs = new Float32Array(MAX_PUFFS * PUFF);
  const rng = mulberry32(0xc10d + puffCount);
  const fit = airborne ? 1 : domeFit(height);
  // Layout space: the dome stands on the floor (grenade `height` above it); the ball is centred on the grenade.
  const centreY = airborne ? 0 : height;
  const floorY = airborne ? -height : 0;
  let miss = 0;
  let total = 0;
  for (let seed = 1; seed <= seeds; seed++) {
    layoutCloud(puffs, puffCount, seed, airborne);
    for (const age of AGES) {
      const stage = cloudStage(def, age);
      const block = (smokeRadiusAt(def, age) / def.radius) * SMOKE_BLOCK_FRACTION;
      assert.ok(Math.abs(stage.now * SMOKE_BLOCK_FRACTION - block) < 1e-9);
      for (let k = 0; k < samples; k++) {
        let x;
        let y;
        let z;
        do {
          x = rng() * 2 - 1;
          y = rng() * 2 - 1;
          z = rng() * 2 - 1;
        } while (x * x + y * y + z * z > 1);
        if (k % 2 === 0) {
          // Half of the samples sit on the surface of the sphere: the hardest place to cover.
          const l = Math.hypot(x, y, z) || 1;
          x /= l;
          y /= l;
          z /= l;
        }
        const py = centreY + y * block;
        if (py < floorY) continue;
        total++;
        if (coverAt(puffs, stage.size * fit, stage.bodyAlpha, x * block, py, z * block) < 0.97) miss++;
      }
    }
  }
  return { miss, total };
}

test('smoke cloud on a floor hides the whole blocking sphere at every age', () => {
  for (const height of [0, 0.01, DOME_MAX_HEIGHT / 2, DOME_MAX_HEIGHT]) {
    const { miss, total } = uncovered(false, height, 30, 60, 600);
    assert.ok(total > 100000);
    assert.equal(miss, 0, `grenade ${height} radii above the floor: ${miss} of ${total} points visible`);
  }
});

test('smoke cloud that burst in the air hides the whole blocking sphere down to the floor', () => {
  for (const height of [DOME_MAX_HEIGHT, 0.4, 2]) {
    const { miss, total } = uncovered(true, height, 30, 60, 600);
    assert.ok(total > 100000);
    assert.equal(miss, 0, `grenade ${height} radii above the floor: ${miss} of ${total} points visible`);
  }
});

test('the cover does not depend on the quality preset', () => {
  for (const count of [0, MIN_PUFFS, MAX_PUFFS, 999]) {
    const puffs = new Float32Array(MAX_PUFFS * PUFF);
    const n = layoutCloud(puffs, count, 7);
    assert.ok(n >= MIN_PUFFS && n <= MAX_PUFFS);
    for (let i = 0; i < n; i++) assert.equal(puffs[i * PUFF + 7], i < BODY_COUNT ? 1 : 0, 'body balls come first');
    assert.equal(uncovered(false, 0.01, count, 20, 300).miss, 0);
  }
});

test('the cloud is never smaller than the blocking sphere and is gone when the grenade is', () => {
  for (let age = 0.01; age < def.duration; age += 0.05) {
    const stage = cloudStage(def, age);
    assert.ok(stage.size >= stage.now - 1e-9, `age ${age.toFixed(2)}`);
    assert.ok(stage.bodyAlpha >= 0 && stage.bodyAlpha <= 1 && stage.detailAlpha >= 0 && stage.detailAlpha <= 1);
  }
  assert.ok(cloudStage(def, def.duration - 0.01).bodyAlpha < 0.01);
});

test('the atlas cell of the cloud body is opaque inside DENSE_SOLID of its radius', () => {
  const atlas = createSpriteAtlas(512);
  const u0 = atlas.cells[CELL.DENSE * 4] * atlas.size;
  const v0 = atlas.cells[CELL.DENSE * 4 + 1] * atlas.size;
  const w = atlas.cells[CELL.DENSE * 4 + 2] * atlas.size;
  const h = atlas.cells[CELL.DENSE * 4 + 3] * atlas.size;
  let lowest = 255;
  let corner = 0;
  for (let py = 0; py <= h; py++) {
    for (let px = 0; px <= w; px++) {
      const x = (px / w) * 2 - 1;
      const y = (py / h) * 2 - 1;
      const alpha = atlas.data[(Math.round(v0 - 0.5 + py) * atlas.size + Math.round(u0 - 0.5 + px)) * 4 + 3];
      // One texel of slack for the bilinear footprint at the rim of the solid disc.
      if (Math.hypot(x, y) <= DENSE_SOLID - 2 / w) lowest = Math.min(lowest, alpha);
      if (Math.max(Math.abs(x), Math.abs(y)) > 0.995) corner = Math.max(corner, alpha);
    }
  }
  assert.ok(lowest >= 252, `lowest alpha inside the solid disc: ${lowest}`);
  assert.equal(corner, 0, 'the cell fades out before its border');
});
