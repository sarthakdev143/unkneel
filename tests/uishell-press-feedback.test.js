// Polish pass 3 (2026-11-26, the owner: "more micro interactions, find more improvements"): the shell's
// side on the small DOM of tests/support/v3dom.js, the whole shell as a browser runs it. A press says
// its sound once even when its own handler disables it (PLAY, a mode label, PLAY AGAIN); Esc's
// cancel says "back" as the ✕ does; a match found after a real search says "complete"; PLAY AGAIN
// keeps its colour on its way; a RISE newcomer's drops count for the first Debrief's line; one word,
// kills, for the score; and the sheets' small motions (the tile press, the loading screen's fade in,
// the Debrief's arrival). The HUD's and audio's parts are in hud-widgets, hud-guide and audio-engine.
import { canStubCss } from './support/cssStub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EV, createEventBus } from '../shared/events.js';
import { installDom, textOf } from './support/v3dom.js';
import { parseSheet, computed } from './support/cssCascade.js';
import * as onb from '../client/src/ui/onboarding.js';
import { makeProgress } from '../client/dev/shellFixtures.js';
import { matchTerms, matchChips, reasonLabel } from '../client/src/ui/shell/model.js';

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

// Declaration pins that a built element's cascaded value can judge are driven through the real
// shell elements + cssCascade (the DS339 hud-widgets / DS376 phone pattern): the element must stand
// in its real ancestors and state for the value to read. What stays a pin says so where it stands:
// :active/:disabled rules (the cascade helper never matches pseudo-classes), the absence of an
// is-leaving rule, and the @media (prefers-reduced-motion) conditions (the helper leaves @media out).
/** Ancestor chain (root first) of a harness node, as cssCascade nodes (data-* attrs included). */
function chainOf(el) {
  const chain = [];
  for (let n = el; n; n = n.parentElement) {
    const attrs = {};
    for (const [k, v] of Object.entries(n.dataset || {})) attrs[`data-${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`] = v;
    chain.unshift({ tag: n.tagName, classes: (n.className || '').split(/\s+/).filter(Boolean), attrs });
  }
  return chain;
}
/** The cascaded value of `prop` on a harness element, from the real sheets. */
const cssOn = (rules, el, prop) => computed(rules, chainOf(el), prop);

/** A Classic result with the local player (1) outnumbered and out of kills. */
const matchResult = (over = {}) => ({
  matchId: 9, mode: 'tdm', mapId: 'drydock', reason: 'time', draw: false, winnerTeam: 1, winnerId: 0, teamScores: [12, 9], mvpId: 0, durationMs: 300000,
  rows: [{ id: 1, name: 'Vik', team: 1, isBot: false, kills: 0, deaths: 4, assists: 0, score: 0, headshots: 0, bestStreak: 0, ...over }],
});

/** The whole shell on a fake ctx, starting in `state`. */
function withShell({ state: start = 'menu', result = matchResult(), progress = null, videos = null } = {}, fn) {
  const dom = installDom();
  if (videos) {
    // <video> as a browser has it (livingPlate.js): play() granted at once, play / pause recorded.
    const make = dom.doc.createElement;
    dom.doc.createElement = (tag) => {
      const el = make(tag);
      if (tag === 'video') {
        el.calls = [];
        el.play = () => {
          el.calls.push('play');
          return { then: (ok) => ok() };
        };
        el.pause = () => el.calls.push('pause');
        el.load = () => {};
        videos.push(el);
      }
      return el;
    };
  }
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
  const room = { code: 'ABCDE', phase: 'match', settings: { isPublic: true, mode: 'tdm', mapId: 'drydock' }, players: [{ id: 1, name: 'Vik', team: 1, isBot: false }] };
  const match = { matchId: 9, mode: 'tdm', mapId: 'drydock', scoreLimit: 50, timeLimitMs: 600000, phase: 2, teamScores: [12, 9] };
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
  const done = () => {
    shell.dispose();
    dom.restore();
  };
  let out;
  try {
    out = fn({ dom, ctx, shell, events, go, shellLayer, sounds, sent, errors });
  } catch (err) {
    done();
    throw err;
  }
  // An async test: the shell stays up until it is done.
  if (out && typeof out.then === 'function') return out.finally(done);
  done();
  return undefined;
}
const ticks = async (n = 6) => {
  for (let i = 0; i < n; i++) await Promise.resolve();
};
/** A running fade on `el` (its getAnimations), and the hand that ends it. */
function fadeOn(el) {
  let end;
  const anim = { playState: 'running', finished: new Promise((r) => (end = r)) };
  el.getAnimations = () => (anim.playState === 'running' ? [anim] : []);
  return () => {
    anim.playState = 'finished';
    end(anim);
  };
}
const clicks = (sounds) => sounds.filter((s) => s !== 'hover');

test('PLAY says confirm exactly once per press, though its own handler disables it', opts, () => {
  withShell({}, ({ dom, shellLayer, sounds, sent, errors }) => {
    const b = shellLayer.querySelector('[data-id="play"]');
    assert.ok(b && !b.disabled, 'PLAY is ready');
    dom.tap(b);
    assert.deepEqual(sent, [EV.UI_QUICK_PLAY], 'one request');
    assert.ok(b.disabled, 'the press disabled it');
    assert.deepEqual(clicks(sounds), ['confirm'], 'its confirm, once');
    dom.tap(b);
    assert.deepEqual(clicks(sounds), ['confirm'], 'a disabled control says nothing');
    assert.deepEqual(errors, []);
  });
});

test('the mode tag says click once per press, and asks for nothing', opts, () => {
  // The tag opens the picker (2026-12-07): the picker is not a match request, and the tag is never disabled.
  withShell({}, ({ dom, shellLayer, sounds, sent, errors }) => {
    const b = shellLayer.querySelector('[data-id="modes"]');
    assert.ok(b && !b.disabled, 'the tag is ready');
    dom.tap(b);
    assert.deepEqual(sent, [], 'the picker asks for nothing yet');
    assert.deepEqual(clicks(sounds), ['click'], 'its click, once');
    dom.tap(b);
    assert.deepEqual(clicks(sounds), ['click', 'click'], 'a second press says click again');
    assert.deepEqual(errors, []);
  });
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
  // Kept as a pin: the grey rule is :disabled:not(.is-busy), and cssCascade never matches
  // pseudo-classes, so no cascaded read on the real (disabled, is-busy) PLAY AGAIN button above
  // can judge it (DS376 keeps the same :disabled rules as pins).
  assert.match(decls(sheet('shell/brand.css'), '.sh-fill:disabled:not(.is-busy)')?.filter, /saturate\(0\.35\) brightness\(0\.72\)/, 'the grey is for a waiting button only');
});

test('the first Debrief: the hits landed are the kills (the rise\'s drop is gone with the mode)', opts, () => {
  assert.equal(onb.landedHits({ kills: 3 }), 3);
  assert.equal(onb.landedHits({ kills: 2, drops: 3 }), 2, 'a drop is no longer a hit landed');
  assert.equal(onb.landedHits({ kills: 0, drops: 3 }), 0);
  assert.equal(onb.landedHits({ kills: 1 }), 1);
  assert.equal(onb.landedHits(null), 0);
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  try {
    for (const [row, want] of [[{ kills: 3, deaths: 2 }, onb.READY_LINE], [{ kills: 0 }, onb.WARMUP_LINE], [{ kills: 1, deaths: 3 }, onb.NEXT_LINE], [{ kills: 1, deaths: 2 }, onb.READY_LINE]]) {
      store.clear();
      onb.resetOnboardingForTests();
      onb.noteMatchStart({ degraded: false, stats: { matches: 0 } }, { guided: true });
      withShell({ state: 'live', result: matchResult(row), progress: { ...makeProgress(), counted: true } }, ({ shell, go, shellLayer, errors }) => {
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

test('one word for the score: the lobby, the loading screen and the report say the mode\'s own unit (6.4)', opts, () => {
  assert.equal(matchTerms('Drydock', 'tdm', 50, 10), 'Drydock · First to 50 kills · 10 min');
  assert.deepEqual(matchChips('Deathmatch', 'ffa', 30, 10), ['Deathmatch', 'First to 30 kills', '10 min']);
  assert.equal(matchTerms('Drydock', 'bomb', 3, 20), 'Drydock · First to 3 rounds · 20 min', 'Demolition counts the rounds won');
  assert.equal(matchTerms('Drydock', 'sitehold', 100, 10), 'Drydock · First to 100 points · 10 min', 'Stronghold counts the points held');
  assert.equal(mod.loading.loadingRules({ mode: 'tdm', scoreLimit: 50 }), 'Classic · First to 50 kills');
  assert.equal(mod.loading.loadingRules({ mode: 'bomb', scoreLimit: 3 }), 'Demolition · First to 3 rounds');
  assert.equal(reasonLabel('score', 'tdm'), 'Kill limit reached');
  assert.equal(reasonLabel('score', 'bomb'), 'Round limit reached');
  assert.equal(reasonLabel('score', 'sitehold'), 'Point limit reached');
  assert.equal(reasonLabel('time', 'tdm'), 'Time expired');
});

test('motion: a pressed tile sits 1 u lower with a transform transition, like PLAY; the loading screen fades in (never out); the Debrief\'s ground fades in', opts, () => {
  const brand = sheet('shell/brand.css');
  // Kept as pins: the press itself is :active:not(:disabled), and cssCascade never matches
  // pseudo-classes, so no cascaded read on a built tile/PLAY can judge the 1 u drop.
  assert.equal(decls(brand, '.sh-tile:active:not(:disabled)')?.transform, 'translateY(calc(1 * var(--u)))', 'the tile press');
  assert.equal(decls(brand, '.sh-fill:active:not(:disabled)')?.transform, 'translateY(calc(1 * var(--u)))', 'PLAY\'s, the same');
  withShell({}, ({ dom, shellLayer, go }) => {
    const tile = shellLayer.querySelector('[data-id="challenges"]');
    assert.ok(tile?.classList.contains('sh-tile'), 'a built tile stands in the shell');
    assert.match(cssOn(brand, tile, 'transition'), /\btransform 160ms\b/, 'the tile\'s press moves by transform');
    const play = shellLayer.querySelector('[data-id="play"]');
    assert.ok(play?.classList.contains('sh-fill'), 'PLAY is built');
    assert.match(cssOn(brand, play, 'transition'), /\btransform 160ms\b/, 'PLAY\'s, the same');
    go('loading');
    dom.flush();
    const loadingEl = shellLayer.querySelector('.sh-loading');
    assert.ok(loadingEl, 'the loading screen is built');
    const loading = sheet('shell/loading.css');
    assert.match(cssOn(loading, loadingEl, 'transition'), /^opacity 180ms\b/, 'over 180 ms');
    assert.equal(cssOn(loading, loadingEl, 'opacity'), '1', 'settled: no entering opacity (the cascade check sees the state below)');
    // mount() (shell/index.js) puts is-entering on the view, commits, then releases it: judge that state.
    loadingEl.classList.add('is-entering');
    assert.equal(cssOn(loading, loadingEl, 'opacity'), '0', 'it comes in from clear');
    loadingEl.classList.remove('is-entering');
    // Kept as a pin: "never fades out" is the absence of any is-leaving rule in loading.css; a
    // cascaded read can only judge rules that exist.
    assert.equal(loading.some((r) => r.selectors.some((s) => /is-leaving/.test(s))), false, 'and never fades out');
    // Kept as a pin: @media (prefers-reduced-motion) is a condition, and the cascade helper
    // leaves @media blocks out, so no cascaded read can judge when it holds.
    assert.match(raw('shell/loading.css'), /prefers-reduced-motion: reduce\)\s*\{[^}]*\.sh-loading\s*\{\s*transition-duration:\s*0s/, 'none under reduced motion');
  });
  withShell({ state: 'postmatch' }, ({ shellLayer }) => {
    const postEl = shellLayer.querySelector('.sh-post');
    const plate = shellLayer.querySelector('.sh-post__plate');
    assert.ok(postEl && plate, 'the Debrief and its ground are built');
    const post = sheet('shell/postmatch.css');
    assert.match(cssOn(post, plate, 'transition'), /^opacity 250ms\b/);
    assert.equal(cssOn(post, plate, 'opacity'), '1', 'settled: no entering opacity (the cascade check sees the state below)');
    postEl.classList.add('is-entering');
    assert.equal(cssOn(post, plate, 'opacity'), '0', 'its ground comes in from clear');
  });
  // Kept as a pin: @media (prefers-reduced-motion), as for the loading screen above.
  assert.match(raw('shell/postmatch.css'), /prefers-reduced-motion: reduce\)\s*\{[\s\S]*\.sh-post__plate\s*\{\s*transition-duration:\s*0s/, 'none under reduced motion');
});

// Review of polish 3: the screen going away is removed by a timer started as it leaves, while the
// screen coming in starts its fade a frame later. A long frame in between (PLAY AGAIN loads the match
// in the same task) let the old screen go while the new one was half clear: the stale canvas showed
// through. The leaving screen now stays until the entering screen's ground has faded in.
test('a screen leaving under another stays until the one coming in has faded in over it; then it goes', opts, async () => {
  // Home → loading (PLAY): Home, its flyover playing, is held through the loading screen's fade,
  // however late it started; then it goes and its flyover is freed.
  const videos = [];
  await withShell({ videos }, async ({ dom, shellLayer, go }) => {
    const home = shellLayer.querySelector('.sh-home');
    dom.flush();
    assert.equal(videos.length, 1, 'the flyover plays on Home');
    const v = videos[0];
    dom.tap(shellLayer.querySelector('[data-id="play"]'));
    go('loading');
    const end = fadeOn(shellLayer.querySelector('.sh-loading'));
    dom.flush();
    await ticks();
    assert.equal(home.isConnected, true, 'the leave timer ran, but the loading screen is still fading in: Home stays under it');
    assert.equal(v.calls.includes('pause'), false, 'its flyover plays on under the crossfade (no frozen frame)');
    end();
    await ticks();
    assert.equal(home.isConnected, false, 'faded in: Home goes');
    assert.equal(v.calls.at(-1), 'pause', 'and its flyover with it');
  });
  // The Debrief → loading (PLAY AGAIN): the same.
  await withShell({ state: 'postmatch' }, async ({ dom, shellLayer, go }) => {
    const post = shellLayer.querySelector('.sh-post');
    go('loading');
    const end = fadeOn(shellLayer.querySelector('.sh-loading'));
    dom.flush();
    await ticks();
    assert.equal(post.isConnected, true, 'the Debrief stays under the loading screen\'s fade');
    end();
    await ticks();
    assert.equal(post.isConnected, false);
  });
  // Loading → the Debrief (a match over before its load): the loading screen stays under the plate's fade.
  await withShell({ state: 'loading' }, async ({ dom, shellLayer, go }) => {
    const loading = shellLayer.querySelector('.sh-loading');
    go('postmatch');
    const end = fadeOn(shellLayer.querySelector('.sh-post__plate'));
    dom.flush();
    await ticks();
    assert.equal(loading.isConnected, true, 'the loading screen stays under the Debrief\'s ground');
    end();
    await ticks();
    assert.equal(loading.isConnected, false);
  });
  // No fade running (reduced motion, or already over): it goes on its timer, as before.
  await withShell({}, async ({ dom, shellLayer, go }) => {
    const home = shellLayer.querySelector('.sh-home');
    go('loading');
    shellLayer.querySelector('.sh-loading').getAnimations = () => [];
    dom.flush();
    await ticks();
    assert.equal(home.isConnected, false);
  });
});
