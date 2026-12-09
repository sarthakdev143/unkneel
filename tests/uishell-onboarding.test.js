// The first session in the shell (CONTRACT 9.12, ui/onboarding.js): the first Debrief's one line,
// Home's one quiet Training line after a rough first match, PLAY's single pulse, and Pause's SKIP
// TIPS while the guided match's prompts have something left to say. On the small DOM of
// tests/support/v3dom.js, as the other shell screens are tested.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as nodeModule from 'node:module';
import { EV, createEventBus } from '../shared/events.js';
import { TEAM } from '../shared/constants.js';
import { installDom, textOf } from './support/v3dom.js';
import * as onb from '../client/src/ui/onboarding.js';
import { MATCH_COUNT_KEY } from '../client/src/ui/matchCount.js';

const canStubCss = typeof nodeModule.registerHooks === 'function';
if (canStubCss) {
  nodeModule.registerHooks({
    load(url, context, nextLoad) {
      if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true };
      return nextLoad(url, context);
    },
  });
}
const opts = canStubCss ? {} : { skip: 'node:module registerHooks is not available in this Node version' };
const mod = canStubCss
  ? {
      post: await import('../client/src/ui/shell/screenPostmatch.js'),
      menu: await import('../client/src/ui/shell/screenMenu.js'),
      pause: await import('../client/src/ui/shell/panelPause.js'),
      fixtures: await import('../client/src/ui/shell/dev/fixtures.js'),
    }
  : null;

function fakeStorage(initial = {}) {
  const m = new Map(Object.entries(initial));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m };
}
let storage;
beforeEach(() => {
  storage = fakeStorage();
  onb.resetOnboardingForTests();
});
/** v3dom replaces the globals: put the storage back on after it. */
function dom() {
  const d = installDom();
  globalThis.localStorage = storage;
  return d;
}
const NEW = { kind: 'guest', degraded: false, stats: { matches: 0 }, name: 'Vik', level: 1, xp: 0, challenges: [], equipped: {}, owned: [], streak: { days: 1, bonusXp: 0 } };
const PLAYED = { ...NEW, stats: { matches: 4 } };
const find = (root, cls) => {
  if (root.nodeType === 1 && root.classList.contains(cls)) return root;
  for (const k of root.children || []) {
    const f = find(k, cls);
    if (f) return f;
  }
  return null;
};

function postScreen({ kills = 5, progress = { counted: true } } = {}) {
  const events = createEventBus();
  const rows = [
    { id: 1, name: 'Vik', team: TEAM.ALPHA, kills, deaths: 6, assists: 1, headshots: 0, score: kills * 100, bestStreak: 1 },
    { id: 2, name: 'Rook', team: TEAM.BRAVO, kills: 7, deaths: 5, assists: 0, headshots: 0, score: 700, bestStreak: 2, isBot: true },
  ];
  const result = { matchId: 1, mode: 'tdm', mapId: 'drydock', reason: 'time', durationMs: 600000, teamScores: [30, 41], mvpId: 2, winnerTeam: TEAM.BRAVO, winnerId: 2, draw: false, rows };
  const prog = progress === null ? null : { ...mod.fixtures.makeProgress(progress), ...progress };
  const state = { progress: prog };
  const ctx = {
    events,
    settings: { get: () => 'Vik' },
    params: { uiSeek: null },
    input: { getBindings: () => [] },
    game: {
      getResult: () => result, getLocalId: () => 1, getPlayer: () => null, getPlayerName: () => 'Vik', getRoom: () => ({ settings: { isPublic: true }, phase: 'match', players: [{ id: 1, onSummary: true }] }),
      getProgress: () => state.progress, getProfile: () => PLAYED, getAccountConfig: () => ({ google: '', support: '' }),
    },
    portal: null,
  };
  const screen = mod.post.createPostmatchScreen(ctx, { sound() {}, openPanel() {} });
  return { screen, state };
}
const readyShown = (screen) => {
  const el = find(screen.el, 'sh-post__ready');
  return el && !el.hidden ? textOf(el) : '';
};

test('debrief: after a counted guided first match, one line: "You\'re ready. Matches now include other players." Once.', opts, () => {
  const d = dom();
  try {
    onb.noteMatchStart(NEW, { guided: true });
    const { screen } = postScreen();
    d.doc.body.append(screen.el);
    screen.show();
    screen.update();
    assert.equal(readyShown(screen), "You're ready. Matches now include other players.");
    assert.equal(onb.takeTrainingHint(), false, '5 kills: not a rough match, no Training line');
    screen.hide();
    screen.show();
    screen.update();
    assert.equal(readyShown(screen), '', 'never again');
  } finally {
    d.restore();
  }
});

test('debrief: the line waits for the progress and needs the match to have counted; a played profile never sees it', opts, () => {
  const d = dom();
  try {
    onb.noteMatchStart(NEW, { guided: true });
    const { screen, state } = postScreen({ progress: null });
    d.doc.body.append(screen.el);
    screen.show();
    screen.update();
    assert.equal(readyShown(screen), '', 'no progress yet');
    state.progress = mod.fixtures.makeProgress({ counted: true });
    screen.update();
    assert.equal(readyShown(screen), "You're ready. Matches now include other players.", 'it comes with the progress');
    onb.resetOnboardingForTests();
    globalThis.localStorage = fakeStorage();
    onb.noteMatchStart(NEW, { guided: true });
    const uncounted = postScreen({ progress: { counted: false } });
    uncounted.screen.show();
    uncounted.screen.update();
    assert.equal(readyShown(uncounted.screen), '', 'not counted: the next PLAY is the first match again');
    onb.noteMatchStart(PLAYED);
    const later = postScreen();
    later.screen.show();
    later.screen.update();
    assert.equal(readyShown(later.screen), '');
  } finally {
    d.restore();
  }
});

test('debrief: a guided first match with no kill: one honest line naming Training, never "You\'re ready"; Home adds nothing', opts, () => {
  const d = dom();
  try {
    onb.noteMatchStart(NEW, { guided: true });
    const { screen } = postScreen({ kills: 0 });
    d.doc.body.append(screen.el);
    screen.show();
    screen.update();
    assert.equal(readyShown(screen), onb.WARMUP_LINE);
    const el = find(screen.el, 'sh-post__ready');
    assert.equal(el.tagName, 'P', 'a line, never a modal');
    const menu = home();
    d.doc.body.append(menu.el);
    menu.show();
    assert.equal(find(menu.el, 'sh-home__hint').classList.contains('is-hidden'), true, 'Training was suggested once already');
    menu.dispose();
  } finally {
    d.restore();
  }
});

function home() {
  const events = createEventBus();
  const ctx = {
    events,
    settings: { get: (k) => (k === 'callsign' ? 'Vik' : undefined) },
    params: {},
    net: { getStatus: () => 'open', getPing: () => 20 },
    input: { getBindings: () => [] },
    game: { getProfile: () => NEW, getAccountConfig: () => ({ google: '', support: '' }), getAccountStatus: () => ({ status: 'guest' }), getLoadout: () => null },
  };
  const screen = mod.menu.createMenuScreen(ctx, { sound() {}, toast() {}, openPanel() {}, isJoinDismissed: () => false, getPanel: () => null });
  return screen;
}

test('home: after a rough first match (under 3 kills) one quiet line suggests Training, on the next Home only', opts, () => {
  const d = dom();
  try {
    onb.noteMatchStart(NEW, { guided: true });
    const post = postScreen({ kills: 1 });
    post.screen.show();
    post.screen.update();
    const screen = home();
    d.doc.body.append(screen.el);
    screen.show();
    const hint = find(screen.el, 'sh-home__hint');
    assert.equal(hint.classList.contains('is-hidden'), false);
    assert.equal(textOf(hint), onb.TRAINING_LINE);
    assert.equal(hint.tagName, 'P', 'a line, not a dialog or a button');
    screen.hide();
    screen.show();
    assert.equal(hint.classList.contains('is-hidden'), true, 'once');
    screen.dispose();
  } finally {
    d.restore();
  }
});

test('home: PLAY pulses once, on the first Home of a browser that never loaded a match; never after a match', opts, () => {
  const d = dom();
  try {
    const screen = home();
    d.doc.body.append(screen.el);
    screen.show();
    const pulse = find(screen.el, 'sh-home__pulse');
    assert.equal(pulse.classList.contains('is-on'), true, 'the first Home: one pulse');
    pulse.classList.remove('is-on');
    screen.hide();
    screen.show();
    assert.equal(pulse.classList.contains('is-on'), false, 'not twice');
    screen.dispose();
    onb.resetOnboardingForTests();
    globalThis.localStorage = storage = fakeStorage({ [MATCH_COUNT_KEY]: '2' });
    const again = home();
    again.show();
    assert.equal(find(again.el, 'sh-home__pulse').classList.contains('is-on'), false, 'a browser that has played: no pulse');
    again.dispose();
  } finally {
    d.restore();
  }
});

test('home CSS: the pulse is one run of opacity and transform (never a loop), and still for reduced motion', () => {
  const css = readFileSync(new URL('../client/src/ui/shell/menu.css', import.meta.url), 'utf8');
  const on = css.slice(css.indexOf('.sh-home__pulse.is-on {'), css.indexOf('}', css.indexOf('.sh-home__pulse.is-on {')));
  assert.match(on, /animation: sh-home-pulse [^;]* 1 both/);
  const keys = css.slice(css.indexOf('@keyframes sh-home-pulse'), css.indexOf('@media (prefers-reduced-motion', css.indexOf('@keyframes sh-home-pulse')));
  for (const prop of keys.matchAll(/^\s+([a-z-]+):/gm)) assert.ok(['opacity', 'transform'].includes(prop[1]), prop[1]);
  assert.match(css, /prefers-reduced-motion: reduce\) \{\s*\.sh-home__pulse\.is-on \{\s*animation: none;/);
});

test('pause: SKIP TIPS is in the menu only while the guided match\'s prompts have something left; pressing it ends them', opts, () => {
  const d = dom();
  try {
    const ctx = { events: createEventBus(), game: { getMatch: () => ({ mapId: 'drydock', mode: 'tdm' }), getTeamScores: () => [1, 2], getPhaseTimeLeft: () => 1000 } };
    const view = mod.pause.createPausePanel(ctx, { closePanel() {}, openPanel() {}, closeAll() {} });
    const words = () => view.el.querySelectorAll('.sh-pause__item').map((b) => textOf(b));
    view.show();
    assert.deepEqual(words(), ['Resume', 'Loadout', 'Settings', 'Controls', 'Leave match'], 'not a first match: the usual five (outside the economy the kit line chooses the loadout)');
    onb.noteMatchStart(NEW, { guided: true });
    onb.setTipsActive(true);
    view.show();
    assert.deepEqual(words(), ['Resume', 'Loadout', 'Settings', 'Controls', 'Skip tips', 'Leave match']);
    view.el.querySelectorAll('.sh-pause__item--tips')[0].click();
    assert.equal(onb.tipsSkipped(), true);
    assert.equal(onb.skipRequested(), true, 'the guide sees it on its next frame');
    assert.deepEqual(words(), ['Resume', 'Loadout', 'Settings', 'Controls', 'Leave match'], 'and the item goes');
    assert.ok(ctx.events);
  } finally {
    d.restore();
  }
});
