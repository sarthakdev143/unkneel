// tools/rise-check.mjs's verdict on the rise (polish 3): it once said `rose: true` for a player who
// bled out and respawned during the phase (alive and standing is what a respawn is too). A rise is
// the server's `rise` of the local player in that phase, or its health at RISE.RISE_HEALTH after
// the phase on the same life; never a respawn.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { roseInPhase } from '../tools/riseVerdict.mjs';
import { RISE } from '../shared/constants.js';

const ME = 7;
const standing = (health) => ({ alive: true, downed: false, health });

test('rise-check: the server\'s rise of the local player in the phase is a rise', () => {
  const server = [{ type: 'down', id: ME, by: 3, phase: 'dropped' }, { type: 'down', id: 3, by: ME, phase: 'rise' }, { type: 'rise', id: ME, by: 3, phase: 'rise' }];
  assert.equal(roseInPhase(server, ME, 'rise', standing(RISE.RISE_HEALTH)), true);
  assert.equal(roseInPhase(server, ME, 'rise', standing(100)), true, 'whatever the health says after it');
  assert.equal(roseInPhase(server, ME, 'finish', standing(100)), false, 'not in another phase');
  assert.equal(roseInPhase([{ type: 'rise', id: 3, by: ME, phase: 'rise' }], ME, 'rise', standing(100)), false, 'another player\'s rise');
});

test('rise-check: a respawn is never a rise, whatever the state after the phase says', () => {
  // Bled out (finish, kill), then the respawn: alive, standing, full health.
  const server = [
    { type: 'down', id: ME, by: 3, phase: 'dropped' },
    { type: 'finish', id: ME, by: 3, bleed: true, phase: 'rise' },
    { type: 'kill', victim: ME, killer: 3, phase: 'rise' },
    { type: 'spawn', id: ME, phase: 'rise' },
  ];
  assert.equal(roseInPhase(server, ME, 'rise', standing(100)), false, 'the old check said true here');
  assert.equal(roseInPhase(server, ME, 'rise', standing(RISE.RISE_HEALTH)), false, 'a death in the phase rules the health out');
  assert.equal(roseInPhase([{ type: 'spawn', id: ME, phase: 'rise' }], ME, 'rise', standing(RISE.RISE_HEALTH)), false, 'and so does a spawn');
});

test('rise-check: without the server\'s word, the rise\'s own health on the same life counts; still downed or dead does not', () => {
  assert.equal(roseInPhase([], ME, 'rise', standing(RISE.RISE_HEALTH)), true);
  assert.equal(roseInPhase([], ME, 'rise', standing(RISE.RISE_HEALTH + 0.4)), true, 'a hair of regeneration');
  assert.equal(roseInPhase([], ME, 'rise', standing(100)), false, 'full health is a spawn\'s');
  assert.equal(roseInPhase([], ME, 'rise', { alive: true, downed: true, health: RISE.RISE_HEALTH }), false, 'still on the knees');
  assert.equal(roseInPhase([], ME, 'rise', { alive: false, downed: false, health: 0 }), false);
});

test('rise-check uses the verdict and records the spawns it needs', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../tools/rise-check.mjs', import.meta.url), 'utf8');
  assert.match(src, /import \{ roseInPhase \} from '\.\/riseVerdict\.mjs'/);
  assert.match(src, /rose: roseInPhase\(/, 'the phase check');
  assert.doesNotMatch(src, /rose: human\.state\.alive && !human\.state\.downed/, 'never alive-and-standing');
  assert.match(src, /ev\.type === 'spawn'/, 'spawns are logged with the phase');
});
