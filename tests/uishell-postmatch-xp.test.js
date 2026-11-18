// The UI review's post-match fix (docs/UI-REVIEW.md §6): the cinematic skin keeps main's vertical
// itemized XP list — one row per source, label, multiplier, a dotted leader and the amount —
// instead of inline chips. The reward timeline, sounds, skip gate and requeue are untouched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as nodeModule from 'node:module';
import { createFakeDom } from '../client/src/ui/hud/dev/fakeDom.js';
import { createEventBus, EV } from '../shared/events.js';
import { TEAM } from '../shared/constants.js';
import { makeProgress } from '../client/src/ui/shell/dev/fixtures.js';
import { formatXp } from '../client/src/ui/shell/model.js';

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

/** The post-match screen on fixture rewards, frozen at the end of the sequence. */
function withScreen(run) {
  const saved = { document: globalThis.document, window: globalThis.window, performance: globalThis.performance };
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
    el.contains = (other) => {
      let n = other;
      while (n) {
        if (n === el) return true;
        n = n.parentElement;
      }
      return false;
    };
    return el;
  };
  globalThis.document = dom.document;
  globalThis.window = { addEventListener() {}, removeEventListener() {} };
  let now = 0;
  globalThis.performance = { now: () => now };

  const events = createEventBus();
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
  const room = { settings: { isPublic: false }, players: [{ id: 1, ready: false, sittingOut: false }] };
  const ctx = {
    events,
    settings: { get: () => 'Vik' },
    params: { uiSeek: 'end' },
    input: { getBindings: () => [] },
    game: {
      getResult: () => result,
      getLocalId: () => 1,
      getPlayer: () => null,
      getPlayerName: () => 'Vik',
      getRoom: () => room,
      isHost: () => true,
      getServerTime: () => 0,
      getProgress: () => progress,
      getProfile: () => null,
      getAccountConfig: () => null,
    },
    portal: null,
  };
  const screen = screenModule.createPostmatchScreen(ctx, { sound() {} });
  try {
    screen.show();
    now = 100000;
    screen.update();
    run({ screen, progress, dom });
  } finally {
    screen.dispose();
    globalThis.document = saved.document;
    globalThis.window = saved.window;
    globalThis.performance = saved.performance;
  }
}

test('post-match: the XP itemization is a vertical list, one row per source with multiplier and amount', screenOpts, () => {
  withScreen(({ screen, progress }) => {
    const list = screen.el.querySelector('.sh-rw__lines');
    assert.ok(list, 'the XP lines have a container');
    const rows = list.querySelectorAll('.sh-rw__line');
    assert.equal(rows.length, progress.lines.length, 'one row per XP source');
    assert.ok(rows.every((row) => row.parentElement === list), 'the rows are the list\'s own children (a vertical run, not wrapped chips)');
    for (const [i, line] of progress.lines.entries()) {
      const row = rows[i];
      const label = row.querySelector('.sh-rw__linelabel');
      const leader = row.querySelector('.sh-rw__lineleader');
      const value = row.querySelector('.sh-rw__linevalue');
      assert.ok(label && leader && value, `${line.label} has a label, a dotted leader and an amount`);
      assert.equal(label.textContent, line.label);
      assert.equal(value.textContent, `+${formatXp(line.xp)}`);
      const kids = row.children;
      assert.ok(kids.indexOf(label) < kids.indexOf(leader) && kids.indexOf(leader) < kids.indexOf(value), 'label, then leader, then amount');
      if (line.count > 1) {
        const count = row.querySelector('.sh-rw__linecount');
        assert.ok(count, `${line.label} shows its multiplier`);
        assert.equal(count.textContent, `×${line.count}`);
        assert.ok(kids.indexOf(count) < kids.indexOf(leader), 'the multiplier sits with the label, before the leader');
      }
    }
  });
});
