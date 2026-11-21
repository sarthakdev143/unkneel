// The summary's main button on the actual post-match screen: PLAY AGAIN (public) with ads held open
// across a screen lifecycle change, BACK TO ROOM (private), and nothing that ever sends by itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as nodeModule from 'node:module';
import { createFakeDom } from '../client/src/ui/hud/dev/fakeDom.js';
import { createEventBus, EV } from '../shared/events.js';
import { TEAM } from '../shared/constants.js';
import { makeProgress } from '../client/src/ui/shell/dev/fixtures.js';
import { buildTimeline } from '../client/src/ui/shell/rewardTimeline.js';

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
    teamScores: [50, 42],
    mvpId: 1,
    rows: [{ id: 1, name: 'Vik', team: TEAM.ALPHA, kills: 27, deaths: 11, assists: 6, headshots: 9, score: 2950, bestStreak: 8 }],
  };
  const room = { settings: { isPublic }, phase: isPublic ? 'match' : 'lobby', players: [{ id: 1, ready: false, onSummary: true }] };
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
  events.on(EV.UI_BACK_TO_ROOM, () => sent.push('back'));
  events.on(EV.UI_SET_READY, () => sent.push('ready'));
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
      { isPublic: true, commercialBreak: () => new Promise((resolve) => (finishAd = resolve)) },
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

test('post-match wiring: a PLAY AGAIN press awaits an ad; BACK TO ROOM goes at once; nothing ever sends by itself', screenOpts, async () => {
  let finishAd;
  await withScreen(
    { isPublic: true, commercialBreak: () => new Promise((resolve) => (finishAd = resolve)) },
    async ({ screen, dom, sent }) => {
      screen.show();
      dom.byClass(screen.el, 'sh-post__again').fire('click', { detail: 1 });
      assert.equal(typeof finishAd, 'function', 'a press starts the ad');
      assert.deepEqual(sent, [], 'the submit waits for the ad');
      finishAd();
      await Promise.resolve();
      assert.deepEqual(sent, [{ name: 'Vik' }], 'the button submits after the ad');
    },
  );

  let ads = 0;
  await withScreen({ isPublic: false, commercialBreak: () => (ads++, null) }, async ({ screen, dom, sent }) => {
    screen.show();
    dom.byClass(screen.el, 'sh-post__again').fire('click', { detail: 1 });
    assert.deepEqual(sent, ['back'], 'BACK TO ROOM, at once');
    assert.equal(ads, 0, 'no ad to go back to the room');
  });

  for (const isPublic of [true, false]) {
    await withScreen({ isPublic, commercialBreak: () => (ads++, null) }, async ({ screen, sent, now, serverNow, flushTimers, progress }) => {
      screen.show();
      flushTimers(); // end the outcome slam
      now(2000);
      screen.update(); // start the reward sequence
      now(2000 + buildTimeline(progress).total);
      screen.update(); // the sequence is over
      // An hour on the summary, the server clock running too: nothing presses anything.
      for (let minute = 1; minute <= 60; minute++) {
        now(2000 + buildTimeline(progress).total + minute * 60000);
        serverNow(minute * 60000);
        screen.update();
      }
      assert.deepEqual(sent, [], `${isPublic ? 'public' : 'private'}: nothing sent by itself`);
    });
  }
});
