// CRITIQUE 24.3 residual (DS184 census): three lazy chunk continuations report through
// ctx.debug.reportError — the portal install chunk, the botplay chunk and the killcam chunk.
// Their success halves already check `disposed`; a rejection landing after game dispose used to
// report anyway (reportError reaches the shell's error toast too). While live a refused chunk is
// still reported once: only the gone page hears nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGame } from '../client/src/game/index.js';
import { createFakeCtx } from '../client/src/game/dev/harness.js';
import { EV } from '../shared/events.js';

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

/** A chunk the test refuses itself: the game asks, `refuse(err)` settles the answer. */
function refusingChunk() {
  let refuse = null;
  const chunk = new Promise((_, rej) => { refuse = rej; });
  return { chunk, refuse: (err) => refuse(err) };
}

/** A CrazyGames page whose portal chunk is `loadPortal`. */
function portalPage(loadPortal) {
  const h = createFakeCtx();
  h.ctx.portal = { name: 'crazygames', install() {} };
  const game = createGame({ loadPortal });
  h.ctx.game = game;
  game.init(h.ctx);
  return { h, game };
}

test('a portal chunk refused after game dispose says nothing', async () => {
  const { chunk, refuse } = refusingChunk();
  const { h, game } = portalPage(() => chunk);
  game.dispose();
  refuse(new Error('portal chunk refused'));
  for (let i = 0; i < 5; i++) await tick();
  assert.deepEqual(h.errors, [], 'nothing reported over a page that is gone');
});

test('the same portal chunk refused while live is still reported once as game.portal', async () => {
  const { chunk, refuse } = refusingChunk();
  const { h } = portalPage(() => chunk);
  refuse(new Error('portal chunk refused'));
  for (let i = 0; i < 5; i++) await tick();
  assert.equal(h.errors.filter((e) => e.source === 'game.portal').length, 1, 'the refusal reported once');
});

/** A ?botplay=1 page whose botplay chunk is `loadBotplay`. */
function botplayPage(loadBotplay) {
  const h = createFakeCtx({ params: { botplay: true } });
  h.ctx.input.setOverride = () => {};
  const game = createGame({ loadBotplay });
  h.ctx.game = game;
  const init = game.init(h.ctx);
  return { h, game, init };
}

test('a botplay chunk refused after game dispose says nothing', async () => {
  const { chunk, refuse } = refusingChunk();
  const { h, game, init } = botplayPage(() => chunk);
  game.dispose();
  refuse(new Error('botplay chunk refused'));
  await init;
  assert.deepEqual(h.errors, [], 'nothing reported over a page that is gone');
});

test('the same botplay chunk refused while live is still reported once as game.botplay', async () => {
  const { chunk, refuse } = refusingChunk();
  const { h, init } = botplayPage(() => chunk);
  refuse(new Error('botplay chunk refused'));
  await init;
  assert.equal(h.errors.filter((e) => e.source === 'game.botplay').length, 1, 'the refusal reported once');
});

/** A page whose killcam chunk is `loadKillcam`: the first online match asks for it. */
function killcamPage(loadKillcam) {
  const h = createFakeCtx();
  const game = createGame({ loadKillcam });
  h.ctx.game = game;
  game.init(h.ctx);
  return { h, game };
}

test('a killcam chunk refused after game dispose says nothing', async () => {
  const { chunk, refuse } = refusingChunk();
  const { h, game } = killcamPage(() => chunk);
  h.events.emit(EV.MATCH_INCOMING, { match: null });
  game.dispose();
  refuse(new Error('killcam chunk refused'));
  for (let i = 0; i < 5; i++) await tick();
  assert.deepEqual(h.errors, [], 'nothing reported over a page that is gone');
});

test('the same killcam chunk refused while live is still reported once as game.killcam', async () => {
  const { chunk, refuse } = refusingChunk();
  const { h } = killcamPage(() => chunk);
  h.events.emit(EV.MATCH_INCOMING, { match: null });
  refuse(new Error('killcam chunk refused'));
  for (let i = 0; i < 5; i++) await tick();
  assert.equal(h.errors.filter((e) => e.source === 'game.killcam').length, 1, 'the refusal reported once');
});
