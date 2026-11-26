// Polish pass 3 (2026-11-26, the owner: "more micro interactions, find more improvements"): the shell's
// side on the small DOM of tests/support/v3dom.js, the whole shell as a browser runs it. A press says
// its sound once even when its own handler disables it (PLAY, TEAM DEATHMATCH, PLAY AGAIN); Esc's
// cancel says "back" as the ✕ does; a match found after a real search says "complete"; PLAY AGAIN
// keeps its colour on its way; a RISE newcomer's drops count for the first Debrief's line; one word,
// kills, for the score; and the sheets' small motions (the tile press, the loading screen's fade in,
// the Debrief's arrival). The HUD's and audio's parts are in hud-widgets, hud-guide and audio-engine.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as nodeModule from 'node:module';
import { readFileSync } from 'node:fs';
import { EV, createEventBus } from '../shared/events.js';
import { installDom, textOf } from './support/v3dom.js';
import { parseSheet } from './support/cssCascade.js';
import * as onb from '../client/src/ui/onboarding.js';
import { makeProgress } from '../client/src/ui/shell/dev/fixtures.js';
import { matchTerms, matchChips, reasonLabel } from '../client/src/ui/shell/model.js';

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
      loading: await import('../client/src/ui/shell/screenLoading.js'),
    }
  : null;
const sheet = (rel) => parseSheet(readFileSync(new URL(`../client/src/ui/${rel}`, import.meta.url), 'utf8'));
const raw = (rel) => readFileSync(new URL(`../client/src/ui/${rel}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
/** The declarations of every rule whose selector list holds `selector` exactly, in sheet order (the last wins). */
function decls(rules, selector) {
  const hits = rules.filter((x) => x.selectors.includes(selector));
  return hits.length ? Object.assign({}, ...hits.map((r) => Object.fromEntries([...r.decls].map(([k, v]) => [k, v.value])))) : null;
}

/** A Rise result with the local player (1) dropping three and finishing none. */
const riseResult = (over = {}) => ({
  matchId: 9, mode: 'rise', mapId: 'drydock', reason: 'time', draw: false, winnerTeam: 1, winnerId: 0, teamScores: [12, 9], mvpId: 0, durationMs: 300000,
  rows: [{ id: 1, name: 'Vik', team: 1, isBot: false, kills: 0, deaths: 4, assists: 0, score: 0, headshots: 0, bestStreak: 0, drops: 3, downs: 2, rises: 0, finishes: 0, ...over }],
});

/** The whole shell on a fake ctx, starting in `state`. */
function withShell({ state: start = 'menu', result = riseResult(), progress = null } = {}, fn) {
  const dom = installDom();
  const events = createEventBus();
  let state = start;
  const shellLayer = dom.doc.createElement('div');
  const overlay = dom.doc.createElement('div');
  dom.doc.body.append(shellLayer, overlay);
  const errors = [];
  const sounds = [];
  events.on(EV.UI_SOUND, (p) => sounds.push(p.id));
  const sent = [];
  for (const ev of [EV.UI_QUICK_PLAY, EV.UI_CANCEL_QUICK_PLAY, EV.UI_PLAY_AGAIN]) events.on(ev, (p) => sent.push(ev));
  const room = { code: 'ABCDE', phase: 'match', settings: { isPublic: true, mode: 'rise', mapId: 'drydock' }, players: [{ id: 1, name: 'Vik', team: 1, isBot: false }] };
  const match = { matchId: 9, mode: 'rise', mapId: 'drydock', scoreLimit: 50, timeLimitMs: 600000, phase: 2, teamScores: [12, 9] };
  const ctx = {
    events,
    params: {},
    dom: { shell: shellLayer, overlay },
    debug: { reportError: (s, e) => errors.push(`${s}: ${e && e.message}`), registerCommand() {} },
    settings: { get: (k) => (k === 'callsign' ? 'Vik' : k === 'loadout' ? { primary: 'kr7', secondary: 'p9', tactical: 'flash' } : undefined), set() {} },
    app: { getState: () => state, getPrevState: () => 'menu', isInMatch: () => ['loading', 'preround', 'live', 'postmatch'].includes(state) },
    net: { getStatus: () => 'open', getPing: () => 20 },
    input: { getBindings: () => [] },
    game: {
      getRoom: () => room, getLocalId: () => 1, getLocalView: () => ({ alive: true }), getProfile: () => null, getAccountConfig: () => null, getAccountStatus: () => ({ status: 'guest' }),
      getLoadout: () => ({ primary: 'kr7', secondary: 'p9', tactical: 'flash' }), getMatch: () => match, getResult: () => result, getPhase: () => 2, getProgress: () => progress,
      getTeamOf: () => 1, getPlayerName: () => 'Vik', getScores: () => result.rows, getTeamScores: () => [12, 9], getPhaseTimeLeft: () => 60000,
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
    fn({ dom, ctx, shell, events, go, shellLayer, sounds, sent, errors });
  } finally {
    shell.dispose();
    dom.restore();
  }
}
const clicks = (sounds) => sounds.filter((s) => s !== 'hover');

test('PLAY and TEAM DEATHMATCH say confirm exactly once per press, though their own handler disables them', opts, () => {
  for (const id of ['play', 'tdm']) {
    withShell({}, ({ dom, shellLayer, sounds, sent, errors }) => {
      const b = shellLayer.querySelector(`[data-id="${id}"]`);
      assert.ok(b && !b.disabled, `${id} is ready`);
      dom.tap(b);
      assert.deepEqual(sent, [EV.UI_QUICK_PLAY], `${id}: one request`);
      assert.ok(b.disabled || shellLayer.querySelector('[data-id="play"]').disabled, 'the press disabled it');
      assert.deepEqual(clicks(sounds), ['confirm'], `${id}: its confirm, once`);
      dom.tap(b);
      assert.deepEqual(clicks(sounds), ['confirm'], 'a disabled control says nothing');
      assert.deepEqual(errors, []);
    });
  }
});

test('a control that was disabled before the press, or one whose sound its handler picks, still behaves as before', opts, () => {
  withShell({}, ({ dom, shellLayer, sounds }) => {
    const tile = shellLayer.querySelector('[data-id="challenges"]');
    dom.tap(tile);
    assert.deepEqual(clicks(sounds), ['click'], 'a tile: its click, once');
  });
});

test('Esc (a pad\'s B) cancelling a search says back, as the ✕ does', opts, () => {
  withShell({}, ({ dom, shellLayer, sounds, sent }) => {
    dom.tap(shellLayer.querySelector('[data-id="play"]'));
    sounds.length = 0;
    dom.key('Escape');
    assert.deepEqual(sent, [EV.UI_QUICK_PLAY, EV.UI_CANCEL_QUICK_PLAY], 'cancelled');
    assert.deepEqual(clicks(sounds), ['back'], 'with its sound');
    dom.tap(shellLayer.querySelector('[data-id="play"]'));
    sounds.length = 0;
    dom.tap(shellLayer.querySelector('[data-id="cancel"]'));
    assert.deepEqual(clicks(sounds), ['back'], 'the ✕, once');
    sounds.length = 0;
    dom.key('Escape');
    assert.deepEqual(clicks(sounds), [], 'nothing to cancel: silent');
  });
});

test('a match found after at least a second of searching says complete as Home gives way to the loading screen; a quicker one is silent', opts, () => {
  withShell({}, ({ dom, shellLayer, sounds, go }) => {
    dom.tap(shellLayer.querySelector('[data-id="play"]'));
    dom.advance(1200);
    sounds.length = 0;
    go('loading');
    assert.deepEqual(clicks(sounds), ['complete']);
  });
  withShell({}, ({ dom, shellLayer, sounds, go }) => {
    dom.tap(shellLayer.querySelector('[data-id="play"]'));
    dom.advance(400);
    sounds.length = 0;
    go('loading');
    assert.deepEqual(clicks(sounds), [], 'found at once: no fanfare');
  });
  withShell({}, ({ dom, sounds, go }) => {
    dom.advance(5000);
    sounds.length = 0;
    go('loading');
    assert.deepEqual(clicks(sounds), [], 'no search (a share link, a room): silent');
  });
});

test('PLAY AGAIN says confirm once and keeps its colour while its request is on its way (is-busy)', opts, () => {
  withShell({ state: 'postmatch' }, ({ dom, shellLayer, sounds, sent, errors }) => {
    const again = shellLayer.querySelector('.sh-post__again');
    assert.ok(again && !again.disabled);
    dom.tap(again);
    assert.deepEqual(sent, [EV.UI_PLAY_AGAIN]);
    assert.equal(again.disabled, true, 'one request at a time');
    assert.ok(again.classList.contains('is-busy'), 'busy, not greyed (brand.css: :disabled:not(.is-busy))');
    assert.deepEqual(clicks(sounds).filter((s) => s === 'confirm'), ['confirm'], 'its confirm, once');
    assert.deepEqual(errors, []);
  });
  const brand = raw('shell/brand.css');
  assert.match(brand, /\.sh-fill:disabled:not\(\.is-busy\)\s*\{\s*filter:/, 'the grey is for a waiting button only');
});

test('the first Debrief: in Rise a drop counts as a hit landed, so a newcomer who dropped enemies is not sent to Training', opts, () => {
  assert.equal(onb.landedHits({ kills: 0, drops: 3 }, 'rise'), 3);
  assert.equal(onb.landedHits({ kills: 2, drops: 3 }, 'rise'), 5);
  assert.equal(onb.landedHits({ kills: 2, drops: 3 }, 'tdm'), 2, 'a drop is RISE\'s alone');
  assert.equal(onb.landedHits({ kills: 1 }, 'rise'), 1, 'a row without drops');
  assert.equal(onb.landedHits(null, 'rise'), 0);
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  try {
    for (const [row, want] of [[{ kills: 0, drops: 3 }, onb.READY_LINE], [{ kills: 0, drops: 0 }, onb.WARMUP_LINE]]) {
      store.clear();
      onb.resetOnboardingForTests();
      onb.noteMatchStart({ degraded: false, stats: { matches: 0 } }, { guided: true });
      withShell({ state: 'live', result: riseResult(row), progress: { ...makeProgress(), counted: true } }, ({ shell, go, shellLayer, errors }) => {
        go('postmatch');
        shell.update(1 / 60, {});
        const ready = shellLayer.querySelector('.sh-post__ready');
        assert.equal(textOf(ready), want, JSON.stringify(row));
        assert.deepEqual(errors, []);
      });
    }
  } finally {
    onb.resetOnboardingForTests();
    delete globalThis.localStorage;
  }
});

test('one word for the score: the lobby, the loading screen and the report say kills (Kill Confirmed confirms, Gun Game the knife)', opts, () => {
  assert.equal(matchTerms('Drydock', 'rise', 50, 10), 'Drydock · First to 50 kills · 10 min');
  assert.equal(matchTerms('Drydock', 'tdm', 50, 10), 'Drydock · First to 50 kills · 10 min');
  assert.deepEqual(matchChips('Free-For-All', 'ffa', 30, 10), ['Free-For-All', 'First to 30 kills', '10 min']);
  assert.equal(matchTerms('Drydock', 'killconfirmed', 50, 10), 'Drydock · First to 50 confirms · 10 min');
  assert.equal(matchTerms('Drydock', 'gungame', 18, 10), 'Drydock · First kill with the knife · 10 min');
  assert.equal(mod.loading.loadingRules({ mode: 'rise', scoreLimit: 50 }), 'Rise · First to 50 kills');
  assert.equal(mod.loading.loadingRules({ mode: 'tdm', scoreLimit: 50 }), 'Team Deathmatch · First to 50 kills');
  assert.equal(mod.loading.loadingRules({ mode: 'killconfirmed', scoreLimit: 30 }), 'Kill Confirmed · First to 30 confirms');
  assert.equal(reasonLabel('score', 'rise'), 'Kill limit reached');
  assert.equal(reasonLabel('score', 'tdm'), 'Kill limit reached');
  assert.equal(reasonLabel('score', 'killconfirmed'), 'Score limit reached');
  assert.equal(reasonLabel('time', 'rise'), 'Time expired');
});

test('motion: a pressed tile sits 1 u lower with a transform transition, like PLAY; the loading screen fades in (never out); the Debrief\'s ground fades in', () => {
  const brand = sheet('shell/brand.css');
  assert.equal(decls(brand, '.sh-tile:active:not(:disabled)')?.transform, 'translateY(calc(1 * var(--u)))', 'the tile press');
  assert.equal(decls(brand, '.sh-fill:active:not(:disabled)')?.transform, 'translateY(calc(1 * var(--u)))', 'PLAY\'s, the same');
  assert.match(decls(brand, '.sh-tile').transition, /\btransform 160ms\b/);
  const loading = sheet('shell/loading.css');
  assert.equal(decls(loading, '.sh-loading.is-entering')?.opacity, '0', 'it comes in from clear');
  assert.match(decls(loading, '.sh-loading').transition, /^opacity 180ms\b/, 'over 180 ms');
  assert.equal(loading.some((r) => r.selectors.some((s) => /is-leaving/.test(s))), false, 'and never fades out');
  assert.match(raw('shell/loading.css'), /prefers-reduced-motion: reduce\)\s*\{[^}]*\.sh-loading\s*\{\s*transition-duration:\s*0s/, 'none under reduced motion');
  const post = sheet('shell/postmatch.css');
  assert.equal(decls(post, '.sh-post.is-entering .sh-post__plate')?.opacity, '0');
  assert.match(decls(post, '.sh-post__plate').transition, /^opacity 250ms\b/);
  assert.match(raw('shell/postmatch.css'), /prefers-reduced-motion: reduce\)\s*\{[\s\S]*\.sh-post__plate\s*\{\s*transition-duration:\s*0s/, 'none under reduced motion');
});
