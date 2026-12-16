// The UI review's post-match fix (docs/UI-REVIEW.md §6): the cinematic skin keeps main's vertical
// itemized XP list — one row per source, label, multiplier, a dotted leader and the amount —
// instead of inline chips. The reward timeline, sounds, skip gate and requeue are untouched.
import { canStubCss } from './support/cssStub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeDom } from '../client/src/ui/hud/dev/fakeDom.js';
import { createEventBus, EV } from '../shared/events.js';
import { TEAM } from '../shared/constants.js';
import { makeProgress, makeProfile } from '../client/src/ui/shell/dev/fixtures.js';
import { formatXp } from '../client/src/ui/shell/model.js';

const screenModule = canStubCss ? await import('../client/src/ui/shell/screenPostmatch.js') : null;
const screenOpts = canStubCss ? {} : { skip: 'node:module registerHooks is not available in this Node version' };

/** The post-match screen on fixture rewards, frozen at the end of the sequence. `opts.profile` is what getProfile answers until setProfile. */
function withScreen(run, opts = {}) {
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
  const progress = makeProgress(opts.progress);
  if ('supplyDrop' in opts) progress.supplyDrop = opts.supplyDrop;
  let profile = opts.profile ?? null;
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
  const room = { settings: { isPublic: false }, players: [{ id: 1, ready: false, onSummary: true }] };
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
      getProfile: () => profile,
      getAccountConfig: () => null,
    },
    portal: null,
  };
  const screen = screenModule.createPostmatchScreen(ctx, { sound() {} });
  try {
    screen.show();
    now = 100000;
    screen.update();
    // A profile push landing after progress: the account mirror sets it, then emits PROFILE.
    const setProfile = (p) => {
      profile = p;
      events.emit(EV.PROFILE, { profile: p });
    };
    run({ screen, progress, dom, setProfile });
  } finally {
    screen.dispose();
    globalThis.document = saved.document;
    globalThis.window = saved.window;
    globalThis.performance = saved.performance;
  }
}

/** A quiet match (no unlock, no challenge): the unlock line stands only on what the test says. */
const QUIET = { level: 20, frac: 0, kills: 0, assists: 0, won: false, firstOfDay: false, streakDays: 0, challenges: [] };
const unlockEl = (screen) => screen.el.querySelector('.sh-post__unlock');
const unlockText = (screen) => unlockEl(screen).textContent;

test('post-match: the XP breakdown (one click away) is a vertical list, one row per source with its multiplier and amount', screenOpts, () => {
  withScreen(({ screen, progress }) => {
    const list = screen.el.querySelector('.sh-post__lines');
    assert.ok(list, 'the XP lines have a container');
    const rows = list.querySelectorAll('.sh-post__src');
    assert.equal(rows.length, progress.lines.length, 'one row per XP source');
    assert.ok(rows.every((row) => row.parentElement === list), 'the rows are the list\'s own children (a vertical run, not wrapped chips)');
    for (const [i, line] of progress.lines.entries()) {
      const row = rows[i];
      const label = row.querySelector('.sh-post__srclabel');
      const value = row.querySelector('.sh-post__srcxp');
      assert.ok(label && value, `${line.label} has a label and an amount`);
      const shown = line.key === 'firstOfDay' ? 'Welcome back — first match of the day' : line.label;
      assert.equal(label.textContent, line.count > 1 ? `${shown} ×${line.count}` : shown, 'the multiplier sits with the label');
      assert.equal(value.textContent, line.held ? 'Sign in to keep' : `+${formatXp(line.xp)}`);
    }
  });
});

test('post-match: the first match of the day greets a returning player by name of the moment', screenOpts, () => {
  withScreen(({ screen, progress }) => {
    assert.ok(progress.lines.some((l) => l.key === 'firstOfDay'), 'fixture carries a first-of-day line');
    const labels = [...screen.el.querySelectorAll('.sh-post__srclabel')].map((el) => el.textContent);
    assert.ok(labels.includes('Welcome back — first match of the day'), `the greeting replaces the bare label (${labels.join(' | ')})`);
    assert.ok(!labels.includes('First match of the day'), 'the server label is not shown raw');
  });
  withScreen(({ screen }) => {
    const labels = [...screen.el.querySelectorAll('.sh-post__srclabel')].map((el) => el.textContent);
    assert.ok(!labels.some((t) => t.startsWith('Welcome back')), 'a later match of the day gets no greeting');
  }, { progress: QUIET });
});

// The supply drop (server/accounts: every third counted match, (row.matches + 1) % 3 === 0): the reveal on the
// match it fires, a countdown to the next one the rest of the time, read off the fresh profile's counted total.
test('post-match: with no drop this match the unlock line counts down to the next supply drop', screenOpts, () => {
  // The profile lands after progress, so its stats.matches is the counted total INCLUDING the match just played.
  withScreen(({ screen }) => {
    assert.equal(unlockText(screen), 'Supply drop in 2 matches', '4 counted matches: the drop at 6 is 2 away');
    assert.equal(unlockEl(screen).hidden, false, 'the countdown alone stands the line up');
  }, { progress: QUIET, profile: makeProfile({ stats: { matches: 4 } }) });
  withScreen(({ screen }) => {
    assert.equal(unlockText(screen), 'Supply drop in 1 match', 'one: the singular');
  }, { progress: QUIET, profile: makeProfile({ stats: { matches: 5 } }) });
  withScreen(({ screen }) => {
    assert.equal(unlockText(screen), 'Supply drop in 3 matches', 'a fresh cycle reads 3');
  }, { progress: QUIET, profile: makeProfile({ stats: { matches: 6 } }) });
});

test('post-match: no countdown without a counter that can be trusted', screenOpts, () => {
  withScreen(({ screen }) => {
    assert.equal(unlockText(screen), '', 'no profile: nothing is counted, so nothing is promised');
    assert.equal(unlockEl(screen).hidden, true, 'and the line stays down');
  }, { progress: QUIET });
  withScreen(({ screen }) => {
    assert.equal(unlockText(screen), '', 'a degraded profile has no trustworthy matches');
    assert.equal(unlockEl(screen).hidden, true);
  }, { progress: QUIET, profile: makeProfile({ degraded: true, stats: { matches: 4 } }) });
});

test('post-match: the match that fired a drop says the drop, and no countdown', screenOpts, () => {
  withScreen(({ screen }) => {
    // The cycle just turned: matches % 3 === 0 would only repeat the reveal with "in 3 matches".
    assert.equal(unlockText(screen), 'Supply drop: Olive Drab');
  }, { progress: QUIET, supplyDrop: { unlockId: 'olive', exhausted: false }, profile: makeProfile({ stats: { matches: 6 } }) });
  withScreen(({ screen }) => {
    assert.equal(unlockText(screen), 'Supply drop: collection complete');
  }, { progress: QUIET, supplyDrop: { unlockId: '', exhausted: true }, profile: makeProfile({ stats: { matches: 3 } }) });
  withScreen(({ screen }) => {
    // The line keeps its shape: one sentence per source, joined the way the rest of them are.
    assert.equal(unlockText(screen), 'Unlocked: Dusk player card +1 more · Supply drop: Olive Drab');
  }, { supplyDrop: { unlockId: 'olive', exhausted: false }, profile: makeProfile({ stats: { matches: 6 } }) });
});

test('post-match: a profile push after the fill recomputes the countdown', screenOpts, () => {
  withScreen(({ screen, setProfile }) => {
    assert.equal(unlockText(screen), '', 'the profile had not landed when progress did');
    setProfile(makeProfile({ stats: { matches: 4 } }));
    assert.equal(unlockText(screen), 'Supply drop in 2 matches');
    assert.equal(unlockEl(screen).hidden, false);
  }, { progress: QUIET });
});
