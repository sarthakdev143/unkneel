// CRITIQUE 24.3 residual (DS162 census): a refused authority chunk whose rejection lands after the game
// was disposed hears nothing — the success continuation is guarded (`disposed || run !== offlineRun`)
// and the catch mirrors it, so no toast, no leave and no report reaches the app bus from a gone page.
// While live the refusal is unchanged: reported once, TRAINING_FAILED said, the session left (9.3).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGame } from '../client/src/game/index.js';
import { createFakeCtx } from '../client/src/game/dev/harness.js';
import { TRAINING_FAILED } from '../client/src/core/sessionKind.js';
import { EV } from '../shared/events.js';

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

/** A page in Training whose authority chunk is `chunk`: the start is out, its rejection the test's to settle. */
function trainingPage(chunk) {
  const h = createFakeCtx();
  const game = createGame({ loadOffline: () => chunk });
  h.ctx.game = game;
  game.init(h.ctx);
  h.ctx.session.begin({ training: true });
  game.startOffline();
  return { h, game };
}

test('an authority chunk rejected after game dispose says nothing: no toast, no leave, no report', async () => {
  let refuse = null;
  const chunk = new Promise((_, rej) => { refuse = rej; });
  const { h, game } = trainingPage(chunk);
  const said = h.log.length;
  game.dispose();
  refuse(new Error('chunk refused'));
  for (let i = 0; i < 5; i++) await tick();
  const after = h.log.slice(said);
  assert.deepEqual(after.filter((e) => e.name === EV.TOAST), [], 'no toast over a page that is gone');
  assert.deepEqual(after.filter((e) => e.name === EV.UI_LEAVE_ROOM), [], 'no leave driven by a disposed game');
  assert.deepEqual(h.errors, [], 'nothing reported either: reportError would reach the shell as well');
  assert.equal(h.ctx.session.offline, true, 'the session was never ended by it');
});

test('an authority chunk rejected while live is still reported, still toasts and still leaves the session', async () => {
  let refuse = null;
  const chunk = new Promise((_, rej) => { refuse = rej; });
  const { h } = trainingPage(chunk);
  refuse(new Error('chunk refused'));
  for (let i = 0; i < 5; i++) await tick();
  assert.equal(h.count(EV.TOAST), 1, 'said once, plainly');
  assert.equal(h.last(EV.TOAST).text, TRAINING_FAILED);
  assert.equal(h.count(EV.UI_LEAVE_ROOM), 1, "the app's LEAVE path runs");
  assert.equal(h.ctx.session.offline, false, 'back online');
  assert.equal(h.errors.filter((e) => e.source === 'game.offline').length, 1, 'the refusal reported once');
});
