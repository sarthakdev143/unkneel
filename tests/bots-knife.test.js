// Gun Game's last rung is the knife. A bot that still asks for a gun slot is
// "switching" forever, so it never swings, and the match cannot be won.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BUTTON, DT } from '../shared/constants.js';
import { createPlayerState, resetForSpawn } from '../shared/playerState.js';
import { equipGunGame, GUN_GAME_LENGTH } from '../shared/gungame.js';
import { Gun } from '../server/bots/gun.js';

test('knife rung: the bot keeps the knife and swings when the target is in reach', () => {
  const gun = new Gun({ random: () => 0.5 }, { pauseScale: 1, burstScale: 1, tapScale: 1, trigger: 1 });
  const state = resetForSpawn(createPlayerState(1), 0, 0, 0, 0, { primary: 'longbow', secondary: 'p9', tactical: 'smoke' });
  equipGunGame(state, GUN_GAME_LENGTH); // the knife's rung
  state.switchTimer = 0;
  const close = gun.fight(state, 1.2, 0.05, true, true, 10000, DT);
  // The brain still asks for a gun slot, so a normal match holsters the knife.
  // Gun Game's server clamp keeps the body on it; the swing must happen anyway.
  assert.ok(gun.slot === 0 || gun.slot === 1);
  assert.equal(close & BUTTON.MELEE, BUTTON.MELEE);
  assert.equal(close & (BUTTON.FIRE | BUTTON.ADS | BUTTON.RELOAD), 0);
  const far = gun.fight(state, 12, 0.05, true, true, 20000, DT);
  assert.equal(far & (BUTTON.MELEE | BUTTON.FIRE | BUTTON.ADS), 0);
  assert.equal(gun.outranged, true);
});

test('longbow rung: the bot fires at 8 m and melees at 1.2 m', () => {
  const gun = new Gun({ random: () => 0 }, { pauseScale: 1, burstScale: 1, tapScale: 1, trigger: 1 });
  const state = resetForSpawn(createPlayerState(1), 0, 0, 0, 0, { primary: 'longbow', secondary: 'p9', tactical: 'smoke' });
  equipGunGame(state, GUN_GAME_LENGTH - 1); // the longbow's rung
  state.switchTimer = 0;
  state.adsProgress = 1;
  state.onGround = true;
  const shot = gun.fight(state, 8, 0, true, true, 10000, DT);
  assert.equal(gun.slot, 0, 'both slots are the longbow, so the bot stays on slot 0');
  assert.equal(shot & BUTTON.FIRE, BUTTON.FIRE);
  assert.equal(shot & BUTTON.MELEE, 0);
  const swing = gun.fight(state, 1.2, 0, true, true, 11000, DT);
  assert.equal(gun.slot, 0);
  assert.equal(swing & BUTTON.MELEE, BUTTON.MELEE);
  assert.equal(swing & BUTTON.FIRE, 0);
});
