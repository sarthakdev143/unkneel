// Polish pass 1 (a cold-eyes playtest, 2026-11-22): the shell as a whole on the small DOM of
// tests/support/v3dom.js. The end of a match always shows the Debrief, whatever panel is up; the idle
// kick is announced over any panel with a countdown and lifted by a move; the removal says why. The
// browser run is tools/polish-1-check.mjs.
import { canStubCss } from './support/cssStub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EV, createEventBus } from '../shared/events.js';
import { installDom, textOf } from './support/v3dom.js';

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
  const done = () => {
    shell.dispose();
    dom.restore();
  };
  // An async fn (a lazy panel's chunk to wait for, slim-boot) tidies up when it is done.
  let later = false;
  try {
    const run = fn({ dom, ctx, shell, events, go, overlay, shellLayer, errors });
    if (run && typeof run.then === 'function') {
      later = true;
      return run.finally(done);
    }
  } finally {
    if (!later) done();
  }
}

test('the end of a match shows the Debrief over any panel: Pause > LOADOUT, Pause > SETTINGS', opts, async () => {
  for (const second of ['loadout', 'settings']) {
    await withShell(async ({ shell, go, shellLayer, errors }) => {
      // Settings is a chunk of its own (slim-boot): in, as Home's idle warm-up has it by a match.
      await shell.panelReady(second);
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

// The scoreboard is the HUD's (Tab): at the end it goes with the hidden HUD; tools/polish-1-check.mjs
// holds Tab through a real match end.
test('Profile cannot open over a running match', opts, () => {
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

test('idle: a screen reader hears the warning once, not every second of the countdown', opts, () => {
  withShell(({ dom, shell, events, overlay }) => {
    events.emit(EV.IDLE_WARNING, { ms: 15000 });
    const el = overlay.querySelector('.sh-idle');
    assert.notEqual(el.getAttribute('role'), 'alert', 'not an alert: an alert is read again on every change');
    assert.equal(el.getAttribute('role'), 'status');
    assert.equal(el.querySelector('.sh-idle__text').getAttribute('aria-hidden'), 'true', 'the ticking text is not read');
    const said = el.querySelector('.sh-idle__said');
    assert.equal(textOf(said), "You'll be removed for inactivity in 15 seconds. Move to stay.", 'one sentence, said when the warning comes');
    const node = said.children[0];
    for (let i = 0; i < 5; i++) {
      dom.advance(1000);
      shell.update(1 / 60, {});
    }
    assert.equal(said.children[0], node, 'the spoken line is not rewritten as the count ticks');
    assert.match(textOf(el.querySelector('.sh-idle__text')), /in 10 s\./, 'while the visible count runs');
    events.emit(EV.IDLE_WARNING, { ms: 0 });
    assert.equal(textOf(said), '', 'lifted: nothing left to read');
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

// ---------------------------------------------------------------- key hints ---
const sheet = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
// Tier 5.5: the shared column rides gentle.css's tail (after the profile tail).
const columnSlice = () => {
  const raw = readFileSync(new URL('../client/src/ui/shell/gentle.css', import.meta.url), 'utf8');
  const s = sheet('client/src/ui/shell/gentle.css');
  return s.slice(raw.slice(0, raw.indexOf('/* The shared column (merged from column.css, Tier 5.5):')).replace(/\/\*[\s\S]*?\*\//g, '').length);
};
/** Every declaration block whose selector list names `selector`. */
function blocks(css, selector) {
  const out = [];
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) if (m[1].split(',').map((s) => s.trim().replace(/\s+/g, ' ')).includes(selector)) out.push(m[2]);
  return out;
}

test('key hints: one style everywhere outside Settings and Controls, "[ESC] BACK" (the key in brackets, capitals)', opts, async () => {
  // The shell's feet and hint rows: no rule keeps a key in mixed case ("[Esc]").
  for (const [rel, sel] of [
    ['client/src/ui/shell/gentle.css', '.sh-v3__foot > b'],
    ['client/src/ui/shell/lobby.css', '.sh-lobby__hints .sh-hint .bl-kbd'],
  ]) {
    const found = blocks(sheet(rel), sel);
    assert.ok(found.length > 0, `${rel}: ${sel}`);
    for (const b of found) assert.doesNotMatch(b, /text-transform:\s*none/, `${sel}: the key in capitals like Settings' [ESC]`);
  }
  assert.match(blocks(sheet('client/src/ui/shell/gentle.css'), '.sh-v3__foot')[0], /text-transform:\s*uppercase/);
  // The HUD: every key in brackets, capitals; the death card's prompt is no boxed cap.
  const hud = sheet('client/src/ui/hud/hud.css');
  assert.match(blocks(hud, '.hud-key::before').join(''), /content:\s*'\['/);
  assert.match(blocks(hud, '.hud-key::after').join(''), /content:\s*'\]'/);
  assert.match(blocks(hud, '.hud-key')[0], /text-transform:\s*uppercase/);
  const panels = sheet('client/src/ui/hud/hudPanels.css');
  for (const sel of ['.hud-death__loadout .hud-key', '.hud-death__loadout.is-prompt .hud-key']) for (const b of blocks(panels, sel)) {
    assert.doesNotMatch(b, /text-transform:\s*none|border:/, `${sel}: the same key as everywhere`);
  }
  for (const sel of ['.hud-death__loadout.is-prompt .hud-key::before', '.hud-death__loadout.is-prompt .hud-key::after']) assert.equal(blocks(panels, sel).length, 0, `${sel}: the brackets stay`);
  // The words: the Profile's foot is the v3 foot, "[Esc]" in its brackets, capitals on screen.
  const dom = installDom();
  try {
    const { createProfilePanel } = await import('../client/src/ui/shell/panelProfile.js');
    const { makeProfile } = await import('../client/dev/shellFixtures.js');
    const panel = createProfilePanel({
      events: createEventBus(),
      settings: { get: () => 'Vik' },
      game: { getProfile: () => makeProfile({}), getAccountConfig: () => null },
    }, { closePanel() {}, openPanel() {}, toast() {} });
    dom.doc.body.append(panel.el);
    panel.show();
    const foot = panel.el.querySelector('.sh-v3__foot');
    assert.ok(foot, 'Profile uses the v3 foot');
    assert.equal(textOf(foot.querySelector('b')), '[Esc]', 'the key in its brackets, capitals on screen');
    panel.dispose();
  } finally {
    dom.restore();
  }
});

test('idleSeconds: whole seconds left, rounded up, at least 1', opts, () => {
  const { idleSeconds, idleCopy } = mod.idle;
  assert.equal(idleSeconds(16000, 1000), 15);
  assert.equal(idleSeconds(16000, 1001), 15);
  assert.equal(idleSeconds(16000, 2000), 14);
  assert.equal(idleSeconds(16000, 99999), 1);
  assert.equal(idleCopy(15), "You'll be removed for inactivity in 15 s. Move to stay.");
});

test('team labels: CROWN and UNBOWED in the score bar read on any sky on a small sharp chip that hugs the word (polish 5: the soft backing read as a smudge)', () => {
  const hud = sheet('client/src/ui/hud/hud.css');
  const label = blocks(hud, '.hud-score__label')[0];
  assert.match(label, /background:\s*rgba\(8, 10, 12, 0\.7\)/, 'one flat dark fill under the word (0.7: the review of polish 5 measured 0.5 reading worse than the old backing on a noon sky)');
  assert.match(label, /text-shadow:\s*var\(--hud-shadow\)/, 'and the tight edge on the letters');
  assert.doesNotMatch(label, /gradient/, 'no soft edge');
  // Hugging the word: a unit or two above and below, a few beside; the padding is given back by the
  // margin, so nothing moves.
  const pad = /padding:\s*calc\(var\(--hud-px\) \* ([\d.]+)\) calc\(var\(--hud-px\) \* ([\d.]+)\)/.exec(label);
  const margin = /margin:\s*calc\(var\(--hud-px\) \* -([\d.]+)\) calc\(var\(--hud-px\) \* -([\d.]+)\)/.exec(label);
  assert.ok(pad && margin, 'padding and its margin');
  assert.ok(Number(pad[1]) <= 2 && Number(pad[2]) <= 6, `tight: ${pad[1]} ${pad[2]}`);
  assert.deepEqual([margin[1], margin[2]], [pad[1], pad[2]], 'nothing moves');
  // Painted once: the label does not tick.
  assert.doesNotMatch(label, /transition|animation/);
});

test('loadout tabs: the longest primary name ("Longbow .338") has room on a desktop tab; a narrow head lets the tabs give way', () => {
  const css = sheet('client/src/ui/shell/loadout.css');
  const tab = blocks(css, '.sh-tab')[0];
  const px = (body, prop) => Number(body.match(new RegExp(String.raw`(?:^|;|\s)${prop}:\s*calc\((\d+) \* var\(--u\)\)`))?.[1]);
  const width = px(tab, 'width');
  const pic = px(blocks(css, '.sh-tab__pic')[0], 'width');
  const gap = px(tab, 'column-gap');
  // The tab's text column: its width less the padding, the number (title type at 0.6, about 26 px of
  // layout box), the picture and the two gaps. "LONGBOW .338" in the item type is about 104 px.
  const room = width - 12 - 10 - 26 - pic - 2 * gap;
  assert.ok(room >= 108, `room for the name: ${room} px`);
  assert.match(tab, /flex:\s*0 1 auto/, 'the tabs shrink before the head overflows a narrow window');
  assert.match(tab, /min-width:\s*0/);
});

test('loadout tabs on a 390 px phone: a long name ellipsizes inside its tab, never spills or widens the row', () => {
  const css = sheet('client/src/ui/shell/loadout.css');
  const name = blocks(css, '.sh-tab__name')[0];
  for (const rule of [/overflow:\s*hidden/, /text-overflow:\s*ellipsis/, /white-space:\s*nowrap/]) assert.match(name, rule, `.sh-tab__name ${rule}`);
  assert.match(blocks(css, '.sh-tab__text')[0], /min-width:\s*0/, 'the text column can shrink below its words');
  assert.match(blocks(css, '.sh-tab')[0], /min-width:\s*0/, 'and the tab below its content');
  // Upright (under 760 px wide): three equal columns that may shrink to nothing, the tab's text column
  // minmax(0, 1fr), no picture.
  const upright = css.slice(css.indexOf('@media (max-width: 760px) and (min-height: 601px) {'));
  assert.match(upright, /\.sh-arsenal__tabs\s*\{[^}]*grid-template-columns:\s*repeat\(3, minmax\(0, 1fr\)\)/);
  assert.match(upright, /\.sh-tab\s*\{[^}]*grid-template-columns:\s*auto minmax\(0, 1fr\)/);
  assert.match(upright, /\.sh-tab__pic\s*\{[^}]*display:\s*none/);
});
