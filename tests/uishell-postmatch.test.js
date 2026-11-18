// PLAY AGAIN wiring on the actual post-match screen, including ads held open
// across a screen lifecycle change and both automatic requeue paths.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as nodeModule from 'node:module';
import { createFakeDom } from '../client/src/ui/hud/dev/fakeDom.js';
import { createEventBus, EV } from '../shared/events.js';
import { TEAM } from '../shared/constants.js';
import { makeProgress } from '../client/src/ui/shell/dev/fixtures.js';
import { TIMING, buildTimeline } from '../client/src/ui/shell/rewardTimeline.js';

const canStubCss = typeof nodeModule.registerHooks === 'function';
if (canStubCss) {
  nodeModule.registerHooks({
    load(url, context, nextLoad) {
      if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true };
      return nextLoad(url, context);
    },
  });
}
const screenModule = canStubCss ? await import('../client/src/ui/shell/screenPostmatch.js') : null;
const screenOpts = canStubCss ? {} : { skip: 'node:module registerHooks is not available in this Node version' };

async function withScreen({ isPublic = false, commercialBreak = () => null } = {}, run) {
  const saved = {
    document: globalThis.document,
    window: globalThis.window,
    performance: globalThis.performance,
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
  };
  const dom = createFakeDom();
  const createElement = dom.document.createElement;
  dom.document.createElement = (tag) => {
    const el = createElement(tag);
    el.dataset = {};
    const append = el.append;
    el.append = (...children) => append(...children.map((child) => (typeof child === 'string' ? dom.document.createTextNode(child) : child)));
    el.replaceChildren = (...children) => {
      el.children.length = 0;
      el.append(...children);
    };
    return el;
  };
  globalThis.document = dom.document;

  let now = 0;
  let serverNow = 0;
  let nextTimer = 0;
  const timers = new Map();
  globalThis.window = { addEventListener() {}, removeEventListener() {} };
  globalThis.performance = { now: () => now };
  globalThis.setTimeout = (fn) => (timers.set(++nextTimer, fn), nextTimer);
  globalThis.clearTimeout = (id) => timers.delete(id);

  const events = createEventBus();
  const sent = [];
  const progress = makeProgress();
  const result = {
    matchId: 7,
    mode: 'tdm',
    mapId: 'drydock',
    reason: 'score',
    durationMs: 512000,
    returnAt: 60000,
    teamScores: [50, 42],
    mvpId: 1,
    rows: [{ id: 1, name: 'Vik', team: TEAM.ALPHA, kills: 27, deaths: 11, assists: 6, headshots: 9, score: 2950, bestStreak: 8 }],
  };
  const room = { settings: { isPublic }, players: [{ id: 1, ready: false, sittingOut: false }] };
  const ctx = {
    events,
    settings: { get: () => 'Vik' },
    params: { uiSeek: null },
    input: { getBindings: () => [] },
    game: {
      getResult: () => result,
      getLocalId: () => 1,
      getPlayer: () => null,
      getPlayerName: () => 'Vik',
      getRoom: () => room,
      isHost: () => true,
      getServerTime: () => serverNow,
      getProgress: () => progress,
      getProfile: () => null,
      getAccountConfig: () => null,
    },
    portal: { name: 'test', commercialBreak },
  };
  events.on(EV.UI_PLAY_AGAIN, (payload) => sent.push(payload));
  const screen = screenModule.createPostmatchScreen(ctx, { sound() {} });
  const flushTimers = () => {
    const pending = [...timers.values()];
    timers.clear();
    for (const fn of pending) fn();
  };

  try {
    await run({
      screen,
      dom,
      sent,
      progress,
      now: (value) => (now = value),
      serverNow: (value) => (serverNow = value),
      flushTimers,
    });
  } finally {
    screen.dispose();
    globalThis.document = saved.document;
    globalThis.window = saved.window;
    globalThis.performance = saved.performance;
    globalThis.setTimeout = saved.setTimeout;
    globalThis.clearTimeout = saved.clearTimeout;
  }
}

test('post-match: an ad-resolved PLAY AGAIN is dropped after hide, re-show, or dispose', screenOpts, async () => {
  for (const invalidate of ['hide', 'show', 'dispose']) {
    let finishAd;
    await withScreen(
      { commercialBreak: () => new Promise((resolve) => (finishAd = resolve)) },
      async ({ screen, dom, sent }) => {
        screen.show();
        dom.byClass(screen.el, 'sh-post__again').fire('click', { detail: 1 });
        assert.equal(typeof finishAd, 'function', `${invalidate}: the button starts the ad`);

        if (invalidate === 'hide') screen.hide();
        else if (invalidate === 'show') screen.show();
        else screen.dispose();

        finishAd();
        await Promise.resolve();
        await Promise.resolve();
        assert.deepEqual(sent, [], `${invalidate}: no delayed UI_PLAY_AGAIN`);
      },
    );
  }
});

test('post-match wiring: a button press awaits an ad; countdown and return-margin sends do not', screenOpts, async () => {
  let finishAd;
  await withScreen(
    { commercialBreak: () => new Promise((resolve) => (finishAd = resolve)) },
    async ({ screen, dom, sent }) => {
      screen.show();
      dom.byClass(screen.el, 'sh-post__again').fire('click', { detail: 1 });
      assert.equal(typeof finishAd, 'function', 'a user press starts the ad');
      assert.deepEqual(sent, [], 'the user submit waits for the ad');
      finishAd();
      await Promise.resolve();
      assert.deepEqual(sent, [{ name: 'Vik' }], 'the button submits after the ad');
    },
  );

  for (const path of ['tick', 'return-margin']) {
    let ads = 0;
    await withScreen(
      { isPublic: true, commercialBreak: () => (ads++, null) },
      async ({ screen, sent, now, serverNow, flushTimers, progress }) => {
        screen.show();
        flushTimers(); // end the outcome slam
        now(2000);
        screen.update(); // start the reward sequence

        if (path === 'return-margin') serverNow(59000);
        now(2000 + buildTimeline(progress).total);
        screen.update(); // finish the sequence; RETURN_MARGIN may send here
        if (path === 'tick') {
          now(2000 + buildTimeline(progress).total + TIMING.REQUEUE);
          screen.update();
        }
        assert.equal(sent.length, 1, `${path}: the automatic path submits`);
        assert.equal(ads, 0, `${path}: automatic submits do not start an ad`);
      },
    );
  }
});
