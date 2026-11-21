// Polish pass 1 (a cold-eyes playtest, 2026-11-22): the shell as a whole on the small DOM of
// tests/support/v3dom.js. The end of a match always shows the Debrief, whatever panel is up; the idle
// kick is announced over any panel with a countdown and lifted by a move; the removal says why. The
// browser run is tools/polish-1-check.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as nodeModule from 'node:module';
import { EV, createEventBus } from '../shared/events.js';
import { installDom, textOf } from './support/v3dom.js';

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
      shell: await import('../client/src/ui/shell/index.js'),
      idle: await import('../client/src/ui/shell/idleNotice.js'),
    }
  : null;

const RESULT = {
  matchId: 1, mode: 'tdm', mapId: 'drydock', reason: 'time', draw: false, winnerTeam: 1, winnerId: 0, teamScores: [12, 9], mvpId: 1, durationMs: 300000,
  rows: [{ id: 1, name: 'Vik', team: 1, isBot: false, kills: 12, deaths: 4, assists: 2, score: 1300, headshots: 3, bestStreak: 4 }],
};

/** The whole shell in a running match (state 'live'), on a fake ctx. */
function withShell(fn) {
  const dom = installDom();
  const events = createEventBus();
  let state = 'live';
  const shellLayer = dom.doc.createElement('div');
  const overlay = dom.doc.createElement('div');
  dom.doc.body.append(shellLayer, overlay);
  const errors = [];
  const room = { code: 'ABCDE', phase: 'match', settings: { isPublic: true, mode: 'tdm', mapId: 'drydock' }, players: [{ id: 1, name: 'Vik', team: 1, isBot: false }] };
  const match = { matchId: 1, mode: 'tdm', mapId: 'drydock', scoreLimit: 50, timeLimitMs: 600000, phase: 2, teamScores: [12, 9] };
  const ctx = {
    events,
    params: {},
    dom: { shell: shellLayer, overlay },
    debug: { reportError: (s, e) => errors.push(`${s}: ${e && e.message}`), registerCommand() {} },
    settings: { get: (k) => (k === 'callsign' ? 'Vik' : k === 'loadout' ? { primary: 'kr7', secondary: 'p9', tactical: 'flash' } : undefined), set() {} },
    app: { getState: () => state, getPrevState: () => 'live', isInMatch: () => ['loading', 'preround', 'live', 'postmatch'].includes(state) },
    game: {
      getRoom: () => room, getLocalId: () => 1, getLocalView: () => ({ alive: true }), getProfile: () => null, getAccountConfig: () => null,
      getLoadout: () => ({ primary: 'kr7', secondary: 'p9', tactical: 'flash' }), getMatch: () => match, getResult: () => RESULT, getPhase: () => 2,
      getTeamOf: () => 1, getPlayerName: () => 'Vik', getScores: () => RESULT.rows, getTeamScores: () => [12, 9], getPhaseTimeLeft: () => 60000,
    },
    engine: null,
  };
  const shell = mod.shell.createShell();
  shell.init(ctx);
  const go = (next) => {
    const prev = state;
    state = next;
    events.emit(EV.APP_STATE, { state: next, prev });
  };
  try {
    fn({ dom, ctx, shell, events, go, overlay, shellLayer, errors });
  } finally {
    shell.dispose();
    dom.restore();
  }
}

test('the end of a match shows the Debrief over any panel: Pause > LOADOUT, Pause > SETTINGS', opts, () => {
  for (const second of ['loadout', 'settings']) {
    withShell(({ shell, go, shellLayer, errors }) => {
      shell.openPanel('pause');
      shell.openPanel(second);
      assert.equal(shell.getPanel(), second, `${second} is up over the Pause`);
      go('postmatch');
      assert.equal(shell.getPanel(), null, `no panel survives the end of the match (${second})`);
      assert.equal(shell.isBlocking(), false);
      const post = shellLayer.querySelector('.sh-post');
      assert.ok(post && post.isConnected && !post.inert, `the Debrief is up (${second}): ${errors.join(' | ')}`);
    });
  }
});

test('Profile cannot open over a running match; the scoreboard is the HUD\'s (it hides with the HUD at the end)', opts, () => {
  withShell(({ shell }) => {
    shell.openPanel('profile');
    assert.equal(shell.getPanel(), null);
  });
});

test('idle: the warning shows over the Loadout board with its countdown, and a move (ms 0) lifts it', opts, () => {
  withShell(({ dom, shell, events, overlay }) => {
    shell.openPanel('pause');
    shell.openPanel('loadout');
    events.emit(EV.IDLE_WARNING, { ms: 15000 });
    const el = overlay.querySelector('.sh-idle');
    assert.ok(el && el.classList.contains('is-on'), 'up, in the overlay layer (over every panel)');
    assert.equal(textOf(el.querySelector('.sh-idle__text')), "You'll be removed for inactivity in 15 s. Move to stay.");
    dom.advance(2100);
    shell.update(1 / 60, {});
    assert.equal(textOf(el.querySelector('.sh-idle__text')), "You'll be removed for inactivity in 13 s. Move to stay.", 'it counts down');
    dom.advance(20000);
    shell.update(1 / 60, {});
    assert.match(textOf(el.querySelector('.sh-idle__text')), /in 1 s\./, 'never "in 0 s"');
    events.emit(EV.IDLE_WARNING, { ms: 0 });
    assert.equal(el.classList.contains('is-on'), false, 'a move lifts it');
    assert.equal(shell.getPanel(), 'loadout', 'and nothing else changed');
  });
});

test('idle: the countdown also runs with no panel and no screen (plain play)', opts, () => {
  withShell(({ dom, shell, events, overlay }) => {
    events.emit(EV.IDLE_WARNING, { ms: 15000 });
    dom.advance(5000);
    shell.update(1 / 60, {});
    assert.equal(textOf(overlay.querySelector('.sh-idle__text')), "You'll be removed for inactivity in 10 s. Move to stay.");
  });
});

test('idle: the removal says why; the warning goes with the match', opts, () => {
  withShell(({ events, overlay, go }) => {
    events.emit(EV.IDLE_WARNING, { ms: 15000 });
    events.emit(EV.MATCH_CLOSED, {});
    events.emit(EV.ROOM_LEFT, { reason: 'kicked', kick: 'idle' });
    go('menu');
    assert.equal(overlay.querySelector('.sh-idle').classList.contains('is-on'), false, 'no warning left on Home');
    const toasts = overlay.querySelectorAll('.sh-toast').map((t) => textOf(t));
    assert.ok(toasts.some((t) => /Removed for inactivity\./.test(t)), toasts.join(' | '));
    assert.ok(!toasts.some((t) => /removed from the room/.test(t)), 'not the old reasonless line');
  });
  withShell(({ events, overlay, go }) => {
    events.emit(EV.IDLE_WARNING, { ms: 15000 });
    go('postmatch');
    assert.equal(overlay.querySelector('.sh-idle').classList.contains('is-on'), false, 'the match ended: no warning over the Debrief');
  });
});

test('idleSeconds: whole seconds left, rounded up, at least 1', opts, () => {
  const { idleSeconds, idleCopy } = mod.idle;
  assert.equal(idleSeconds(16000, 1000), 15);
  assert.equal(idleSeconds(16000, 1001), 15);
  assert.equal(idleSeconds(16000, 2000), 14);
  assert.equal(idleSeconds(16000, 99999), 1);
  assert.equal(idleCopy(15), "You'll be removed for inactivity in 15 s. Move to stay.");
});
