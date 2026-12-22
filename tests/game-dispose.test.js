// ctx.game dispose (CRITIQUE 24.3): the subscriptions the game subsystem owns are released with it.
// serverEvents' MATCH_INCOMING killcam loader was registered untracked, and the killcam chunk (g.killcam)
// owns bus subscriptions its own dispose() clears but game dispose never called.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGame } from '../client/src/game/index.js';
import { createFakeCtx } from '../client/src/game/dev/harness.js';
import { EV } from '../shared/events.js';

function bare() {
  const h = createFakeCtx();
  const before = Object.fromEntries([EV.MATCH_INCOMING, EV.UI_PANEL_CHANGED].map((name) => [name, h.events.listenerCount(name)]));
  const game = createGame();
  h.ctx.game = game;
  game.init(h.ctx);
  return { h, game, before };
}

test('game dispose releases serverEvents\' MATCH_INCOMING subscription; a second dispose is safe', () => {
  const { h, game, before } = bare();
  assert.equal(h.events.listenerCount(EV.MATCH_INCOMING), before[EV.MATCH_INCOMING] + 1, 'init subscribed (killcam loader)');
  game.dispose();
  assert.equal(h.events.listenerCount(EV.MATCH_INCOMING), before[EV.MATCH_INCOMING], 'dispose unsubscribes');
  game.dispose();
  assert.equal(h.events.listenerCount(EV.MATCH_INCOMING), before[EV.MATCH_INCOMING], 'a second dispose changes nothing');
});

test('game dispose disposes the loaded killcam (its bus subscriptions are dropped); a second dispose is safe', async () => {
  const { h, game, before } = bare();
  const skipped = h.events.listenerCount(EV.UI_SKIP_REPLAY);
  h.events.emit(EV.MATCH_INCOMING, { match: null });
  for (let i = 0; i < 100 && h.events.listenerCount(EV.UI_SKIP_REPLAY) === skipped; i++) await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(h.errors, [], 'the killcam chunk loaded');
  assert.equal(h.events.listenerCount(EV.UI_SKIP_REPLAY), skipped + 1, 'killcam subscribed');
  game.dispose();
  assert.equal(h.events.listenerCount(EV.UI_SKIP_REPLAY), skipped, 'killcam dispose unsubscribes');
  assert.equal(h.events.listenerCount(EV.UI_PANEL_CHANGED), before[EV.UI_PANEL_CHANGED], 'game and killcam subscriptions are gone');
  assert.equal(h.events.listenerCount(EV.MATCH_INCOMING), before[EV.MATCH_INCOMING], 'both MATCH_INCOMING subscriptions are gone');
  game.dispose();
  assert.equal(h.events.listenerCount(EV.UI_SKIP_REPLAY), skipped, 'a second dispose changes nothing');
});
