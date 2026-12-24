// The v3 "gentle" Loading screen, in-match scoreboard and death card (owner-approved 2026-11-20;
// CONTRACT 9.12, 9.13): no plates, type on hairlines over the picture. What the HUD's two show is
// pinned in tests/hud-widgets.test.js (their text, their states); this file pins how they stand on
// the match (the scrims, the HUD stepping back) and what the loading screen says.
import { canStubCss } from './support/cssStub.js';
import { createSessionKind } from '../client/src/core/sessionKind.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createEventBus } from '../shared/events.js';
import { installDom, textOf } from './support/v3dom.js';
import { parseSheet, computed } from './support/cssCascade.js';

/** The HUD's sheets in the order hud/index.js loads them: the cascade the browser sees. */
const HUD_RULES = ['hud.css', 'hudVitals.css', 'hudCombat.css', 'hudStatus.css', 'hudPanels.css', 'hudBoard.css', 'hudTouch.css'].flatMap((f) =>
  parseSheet(readFileSync(new URL(`../client/src/ui/hud/${f}`, import.meta.url), 'utf8')),
);
/** A chain of nodes, root first, from "div.a.b > button.c" style steps. */
const chainOf = (...steps) =>
  steps.map((s) => {
    const [tag, ...classes] = s.split('.');
    return { tag: tag || 'div', classes };
  });
/** Ancestor chain (root first) of a built element, as cssCascade nodes (data-* attrs included). */
function chainOfEl(el) {
  const chain = [];
  for (let n = el; n; n = n.parentElement) {
    const attrs = {};
    for (const [k, v] of Object.entries(n.dataset || {})) attrs[`data-${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`] = v;
    chain.unshift({ tag: n.tagName, classes: (n.className || '').split(/\s+/).filter(Boolean), attrs });
  }
  return chain;
}
// Declaration pins a built element's (or a real ancestor chain's) cascaded value can judge are
// driven through cssCascade (the DS339 pattern): the loading fill/glint are read off the built
// screen, the board and death card off HUD_RULES in load order. What stays a text pin says so
// where it stands: ::before rules (the helper never matches pseudo-elements), the @keyframes
// body (the parser skips @ blocks), and whole-sheet absence censuses (a cascaded read judges
// only the elements stood in it, never rules for elements not built).

const opts = canStubCss ? {} : { skip: 'node:module registerHooks is not available in this Node version' };
const css = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
/** The declarations of the rule whose selector is exactly `selector`. */
function rule(sheet, selector) {
  for (const m of sheet.matchAll(/([^{}]+)\{([^{}]*)\}/g)) if (m[1].trim().replace(/\s+/g, ' ') === selector) return m[2];
  assert.fail(`no rule ${selector}`);
}

test('loading v4: the map big, one rules line, "YOU ARE CROWN" in its colour, a match in progress said so, "Deploying" on one line; no stage, no percentage, no paragraph, no "Tip 02"', opts, async () => {
  const dom = installDom();
  const store = {};
  globalThis.localStorage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => (store[k] = String(v)) };
  try {
    const { createLoadingScreen } = await import('../client/src/ui/shell/screenLoading.js');
    const { TEAM_NAMES, TEAM, PHASE } = await import('../shared/constants.js');
    let phase = PHASE.LOADING;
    let mode = 'tdm';
    const game = {
      getMatch: () => ({ mapId: 'drydock', mode, scoreLimit: 50, timeLimitMs: 600000 }),
      getLocalId: () => 1,
      getTeamOf: () => TEAM.ALPHA,
      getPhase: () => phase,
      getTeamScores: () => [12, 9],
      getPhaseTimeLeft: () => 401000,
    };
    const ctx = { events: createEventBus(), params: {}, session: createSessionKind({}), game };
    const screen = createLoadingScreen(ctx);
    const q = (sel) => screen.el.querySelector(sel);
    const on = (sel) => !q(sel).classList.contains('is-hidden');
    screen.show();
    assert.equal(textOf(q('.sh-loading__map')), 'Drydock');
    assert.equal(textOf(q('.sh-loading__rules')), 'Classic · First to 50 kills');
    assert.equal(textOf(q('.sh-loading__team')), `You are ${TEAM_NAMES[TEAM.ALPHA]}`);
    assert.equal(q('.sh-loading__team').dataset.team, 'alpha', 'in its team\'s colour');
    assert.equal(on('.sh-loading__live'), false, 'a match that has not started says nothing of it');
    assert.equal(textOf(q('.sh-loading__label')), 'Deploying');
    // A progressbar with a range but no value says nothing to a screen reader (CRITIQUE 13.10): the
    // value tracks the reports, never backwards, and a new load starts at 0 again.
    const barEl = q('.sh-loading__build');
    assert.equal(barEl.getAttribute('aria-valuenow'), '0', 'a value from the start');
    ctx.events.emit('load:progress', { progress: 0.5 });
    assert.equal(barEl.getAttribute('aria-valuenow'), '50');
    ctx.events.emit('load:progress', { progress: 0.2 });
    assert.equal(barEl.getAttribute('aria-valuenow'), '50', 'never backwards');
    ctx.events.emit('load:progress', { progress: 1 });
    assert.equal(barEl.getAttribute('aria-valuenow'), '100');
    for (const gone of ['.sh-loading__stage', '.sh-loading__percent', '.sh-loading__brief', '.sh-loading__tipindex']) assert.equal(q(gone), null, gone);
    assert.doesNotMatch(textOf(screen.el), /%|Tip \d|Building|Baking|against/);
    assert.equal(screen.el.querySelectorAll('button').length, 0, 'nothing to press');
    // The first match: one short tip, counted.
    assert.equal(on('.sh-loading__tip'), true);
    assert.ok(textOf(q('.sh-loading__tip')).length <= 80);
    assert.equal(store['unkneel.matchesLoaded'], '1');
    screen.hide();
    // Joining a match already running.
    phase = PHASE.LIVE;
    screen.show();
    // 6.8: in the modes played in rounds the clock on screen is the round's, so the line says whose clock it is.
    // Demolition is the one mode played in rounds.
    mode = 'bomb';
    screen.show();
    assert.equal(textOf(q('.sh-loading__live')), `Match in progress · ${TEAM_NAMES[TEAM.ALPHA]} 12 — 9 ${TEAM_NAMES[TEAM.BRAVO]} · 6:41 left in the round`);
    screen.hide();
    // A mode that is not played in rounds: the clock is the match's own, and the line says only that.
    mode = 'tdm';
    screen.show();
    assert.equal(textOf(q('.sh-loading__live')), `Match in progress · ${TEAM_NAMES[TEAM.ALPHA]} 12 — 9 ${TEAM_NAMES[TEAM.BRAVO]} · 6:41 left`);
    screen.hide();
    // Free-for-all: no side to name.
    mode = 'ffa';
    screen.show();
    assert.equal(on('.sh-loading__team'), false);
    assert.equal(textOf(q('.sh-loading__live')), 'Match in progress · 6:41 left');
    screen.hide();
    // From the eleventh match, no tip; Training never has one and is never counted.
    store['unkneel.matchesLoaded'] = '10';
    screen.show();
    assert.equal(on('.sh-loading__tip'), false, 'the first ten matches only');
    screen.hide();
    // Training opens in the page (training-inline): the same screen, the session offline.
    ctx.session.begin({ training: true });
    store['unkneel.matchesLoaded'] = '0';
    screen.show();
    assert.equal(on('.sh-loading__tip'), false, 'no tip in Training');
    assert.equal(store['unkneel.matchesLoaded'], '0', 'Training is not a match');
    screen.hide();
    // firstrun-1: Training's card said "Team Deathmatch · First to 50 kills · Match in progress" for the solo
    // range (its offline match is fabricated LIVE, as a TDM). It is a practice range card: no rules, no side, no score.
    phase = PHASE.LIVE;
    mode = 'tdm';
    screen.show();
    assert.equal(textOf(q('.sh-loading__map')), 'Drydock');
    assert.equal(textOf(q('.sh-loading__rules')), 'Practice range');
    assert.equal(on('.sh-loading__team'), false, 'no side');
    assert.equal(on('.sh-loading__live'), false, 'no match in progress');
    assert.doesNotMatch(textOf(screen.el), /Deathmatch|kills|in progress|You are/);
    screen.hide();
    phase = PHASE.LOADING;
    // The rise's start card is gone with the mode, so every load shows the rotating tips again.
    const { TIPS } = await import('../client/src/ui/shell/copy.js');
    ctx.session.end();
    mode = 'tdm';
    phase = PHASE.LOADING;
    store['unkneel.matchesLoaded'] = '0';
    screen.show();
    assert.equal(on('.sh-loading__tip'), true, 'a tip, in every mode');
    assert.ok(TIPS.includes(textOf(q('.sh-loading__tip'))), 'one of the rotating tips');
    screen.hide();
    // A load whose match is only known later (MATCH_INCOMING) keeps the tip: nothing takes it away.
    mode = 'tdm';
    screen.show();
    assert.equal(on('.sh-loading__tip'), true);
    ctx.events.emit('match:incoming', {});
    assert.ok(TIPS.includes(textOf(q('.sh-loading__tip'))), 'and a rotating tip again');
    assert.equal(on('.sh-loading__tip'), true);
    // firstmin-1: the line is the browser's to animate (a transform transition, off the main thread: it moves
    // while the world's build and the shaders hold the frames): to the share done and creeping on toward the
    // next milestone (the world built, WORLD_LOAD_SHARE; then the end), never to it, never backwards.
    const fill = q('.sh-loading__fill');
    assert.match(fill.style.transition, /^transform \d{4,}ms /, `a creep from the start (${fill.style.transition})`);
    const at = () => Number(/scaleX\(([\d.]+)\)/.exec(fill.style.transform)[1]);
    assert.ok(at() > 0 && at() < 0.85, 'it moves before the first report, toward the world being built');
    ctx.events.emit('load:progress', { progress: 0.5 });
    const a = at();
    assert.ok(a > 0.5 && a < 0.85, `past the share done, short of the world built (${a})`);
    screen.update(0.5);
    assert.equal(at(), a, 'no script writes it per frame');
    ctx.events.emit('load:progress', { progress: 0.2 });
    assert.equal(at(), a, 'a lower report never moves it back');
    ctx.events.emit('load:progress', { progress: 0.9 });
    assert.ok(at() > 0.9 && at() < 1, 'the warm-up: on toward the end, never to it');
    ctx.events.emit('load:progress', { progress: 1 });
    assert.equal(at(), 1);
    // The brand on the loading screen too (the wordmark, firstmin-1): the identity slots, small, top left.
    const brand = q('.sh-loading__logo');
    assert.ok(brand, 'the logo');
    assert.deepEqual(brand.querySelectorAll('img').map((i) => i.getAttribute('src')), ['./brand/logo-mark.svg', './brand/wordmark.svg']);
    assert.ok(q('.sh-loading__glint'), 'a glint runs along the line');
    // The sheet values on the built screen (inline scaleX from the script stands over the fill's):
    const loadingRules = parseSheet(css('client/src/ui/shell/loading.css'));
    assert.equal(computed(loadingRules, chainOfEl(fill), 'transform'), 'scaleX(0)', 'the line fills by transform');
    assert.match(computed(loadingRules, chainOfEl(q('.sh-loading__glint')), 'animation'), /infinite/, 'the glint never stops (a CSS animation: the browser runs it)');
    screen.dispose();
  } finally {
    delete globalThis.localStorage;
    dom.restore();
  }
  // Kept as pins: whole-sheet absences, and the @keyframes body the cascade parser skips (above).
  const sheet = css('client/src/ui/shell/loading.css');
  assert.doesNotMatch(sheet, /backdrop-filter|--bl-color-(accent|tile|cta)\b/);
  assert.match(sheet, /@keyframes sh-loading-glint\s*\{[^}]*transform:\s*translateX/);
});

// firstmin-1 review: the line went from 0 to its first goal with no style flush between, so a fresh screen had no
// transition (it stood at 0.425 for 2.8 s), and a newer match's reset would have run it backwards. The reset is
// committed (a forced reflow) before the line is sent on: it moves from the first frame, and only ever forward.
test('loading line: the reset is committed before the line is sent on (it moves at once, never backwards)', opts, async () => {
  const dom = installDom();
  globalThis.localStorage = { getItem: () => null, setItem() {} };
  try {
    const { createLoadingScreen } = await import('../client/src/ui/shell/screenLoading.js');
    const { TEAM, PHASE } = await import('../shared/constants.js');
    const game = { getMatch: () => ({ mapId: 'drydock', mode: 'tdm', scoreLimit: 50, timeLimitMs: 600000 }), getLocalId: () => 1, getTeamOf: () => TEAM.ALPHA, getPhase: () => PHASE.LOADING, getTeamScores: () => [0, 0], getPhaseTimeLeft: () => 0 };
    const ctx = { events: createEventBus(), params: {}, session: createSessionKind({}), game };
    const screen = createLoadingScreen(ctx);
    const fill = screen.el.querySelector('.sh-loading__fill');
    const flushes = [];
    Object.defineProperty(fill, 'offsetWidth', { get: () => (flushes.push({ transform: fill.style.transform, transition: fill.style.transition }), 100) });
    const at = () => Number(/scaleX\(([\d.]+)\)/.exec(fill.style.transform)[1]);
    screen.show();
    assert.deepEqual(flushes.at(-1), { transform: 'scaleX(0)', transition: 'none' }, 'the empty line is committed first');
    assert.ok(at() > 0 && /^transform \d+ms /.test(fill.style.transition), 'then sent on: a transition from 0, from the first frame');
    ctx.events.emit('load:progress', { progress: 0.9 });
    assert.ok(at() > 0.9);
    assert.equal(screen.el.querySelector('.sh-loading__build').getAttribute('aria-valuenow'), '90', 'the progressbar says its value (CRITIQUE 13.10)');
    // A newer match while it shows: back to empty at once (committed, no transition), never animated backwards.
    const before = flushes.length;
    ctx.events.emit('match:incoming', {});
    assert.ok(flushes.length > before, 'the reset is committed');
    assert.deepEqual(flushes.at(-1), { transform: 'scaleX(0)', transition: 'none' });
    assert.equal(screen.el.querySelector('.sh-loading__build').getAttribute('aria-valuenow'), '0', 'and its value starts over');
    assert.ok(at() > 0 && at() < 0.85);
    screen.dispose();
  } finally {
    delete globalThis.localStorage;
    dom.restore();
  }
});

test('scoreboard v3: one even scrim over the match, the rest of the HUD steps back, your row has the one brass tick', opts, async () => {
  const sheet = css('client/src/ui/hud/hudBoard.css');
  // The cascaded values on the real ancestor chain (HUD_RULES, every HUD sheet in load order):
  const board = chainOf('div.hud-root.is-board', 'div.hud-fade', 'div.hud-board.is-on');
  const panel = [...board, { tag: 'div', classes: ['hud-board__panel'] }];
  assert.equal(computed(HUD_RULES, board, 'background'), 'rgba(7, 8, 9, 0.74)', 'one even scrim');
  assert.equal(computed(HUD_RULES, panel, 'background'), '', 'no plate: no background reaches the panel');
  assert.equal(computed(HUD_RULES, panel, 'box-shadow'), '', 'and no plate shadow');
  assert.equal(computed(HUD_RULES, [...panel, { tag: 'div', classes: ['hud-board__teamscore'] }], 'display'), 'none', 'the totals are said once, in the score line');
  // Kept as a pin: the tick is a ::before, and cssCascade never matches pseudo-elements (it would
  // read the row's own background instead), so no cascaded read can judge the tick's colour.
  assert.match(rule(sheet, '.hud-board__row.is-self::before'), /background:\s*var\(--hud-accent\)/);
  // The touch layer (its scoreboard button lets a finger put the board away) is not in the layer that steps back.
  const dom = installDom();
  try {
    const { createTouchControls } = await import('../client/src/input/touchControls.js');
    const hudRoot = dom.doc.createElement('div');
    hudRoot.className = 'hud-root';
    const fade = dom.doc.createElement('div');
    fade.className = 'hud-fade';
    hudRoot.append(fade);
    dom.doc.body.append(hudRoot);
    const controls = createTouchControls({
      root: hudRoot,
      ctx: {
        dom: {},
        app: { getState: () => 'live' },
        settings: { get: () => undefined },
        input: { isTouchEnabled: () => true, setTouchButton() {}, setTouchMove() {}, getMode: () => 'game' },
      },
    });
    controls.update();
    const touch = hudRoot.querySelector('.hud-touch');
    assert.ok(touch, 'the touch layer exists');
    assert.equal(touch.parentElement, hudRoot, 'mounted directly on the HUD root');
    assert.equal(fade.contains(touch), false, 'outside .hud-fade');
    controls.dispose();
  } finally {
    dom.restore();
  }
  // Kept as pins: whole-sheet censuses (above) — no built element judges another selector's radius.
  assert.doesNotMatch(sheet, /backdrop-filter/);
  for (const m of sheet.matchAll(/border-radius:\s*([^;]+);/g)) assert.equal(m[1].trim(), '0', 'no rounded plates');
});

test('scoreboard v3: while it is held, everything the HUD shows steps back, even the parts that make themselves visible', () => {
  // Each of these sets visibility: visible on itself when it shows; under a hidden parent that wins,
  // so the board must hide them too (the cascade of the real sheets, as the browser computes it).
  const SHOWN = [
    ['the death card and its scrim', 'div.hud-death.is-on'],
    ['the death card\'s Change loadout', 'div.hud-death.is-on', 'div.hud-death__panel', 'div.hud-death__foot', 'button.hud-death__loadout'],
    ['the status line', 'div.hud-status.is-on'],
    ['the pre-round splash', 'div.hud-pre', 'div.hud-pre__upper.is-on'],
    ['the pre-round line', 'div.hud-pre', 'div.hud-pre__lower.is-on'],
    ['a hint', 'div.hud-hints', 'div.hud-hint.is-active'],
    ['the low-ammo hint', 'div.hud-weapon', 'div.hud-weapon__warn', 'div.hud-hint.is-active'],
    ['a medal', 'div.hud-medal.is-on'],
    ['the controls card', 'div.hud-intro.is-on'],
    ['the challenge toast', 'div.hud-ptoast.is-active'],
    ['the chat', 'div.hud-chat.is-open'],
  ];
  for (const [what, ...steps] of SHOWN) {
    const held = chainOf('div.hud-root.is-board', 'div.hud-fade', ...steps);
    assert.equal(computed(HUD_RULES, held, 'visibility'), 'hidden', `${what} is hidden under the held board`);
    const free = chainOf('div.hud-root', 'div.hud-fade', ...steps);
    assert.equal(computed(HUD_RULES, free, 'visibility'), 'visible', `${what} shows when the board is down (the cascade check sees it)`);
  }
  // The board itself, the touch layer and the resume prompt live on the HUD root: they stay.
  assert.equal(computed(HUD_RULES, chainOf('div.hud-root.is-board', 'div.hud-board.is-on'), 'visibility'), 'visible');
});

test('death card v3: the chat stays above the death scrim (the log and the field are never dimmed)', () => {
  const fade = chainOf('div.hud-root.is-dead', 'div.hud-fade');
  assert.equal(computed(HUD_RULES, fade, 'isolation'), 'isolate', 'the fade layer keeps its own stacking (the chat never climbs over the board or the touch layer)');
  const chatZ = computed(HUD_RULES, [...fade, ...chainOf('div.hud-chat.is-open')], 'z-index');
  const deathZ = computed(HUD_RULES, [...fade, ...chainOf('div.hud-death.is-on')], 'z-index');
  assert.notEqual(computed(HUD_RULES, [...fade, ...chainOf('div.hud-chat')], 'position'), 'static', 'the chat is positioned (its z-index counts)');
  assert.ok(Number(chatZ) > (deathZ === 'auto' ? 0 : Number(deathZ)), `the chat (${chatZ}) paints over the death card (${deathZ})`);
});

test('death card v3: no plate, a low scrim rising from the foot, three columns over a hairline', () => {
  // The cascaded values on the real ancestor chain (HUD_RULES in load order, as above):
  const death = chainOf('div.hud-root.is-dead', 'div.hud-fade', 'div.hud-death.is-on');
  const panelChain = [...death, { tag: 'div', classes: ['hud-death__panel'] }];
  assert.equal(computed(HUD_RULES, death, 'inset'), '0');
  assert.equal(computed(HUD_RULES, death, 'background'), 'linear-gradient(0deg, rgba(7, 8, 9, 0.88) 0%, rgba(7, 8, 9, 0.62) 22%, rgba(7, 8, 9, 0) 46%)', 'a low scrim rising from the foot');
  assert.equal(computed(HUD_RULES, panelChain, 'background'), 'none', 'no plate behind the card');
  assert.equal(computed(HUD_RULES, panelChain, 'grid-template-areas'), `'who hp spawn' 'foot foot foot'`, 'three columns over a hairline');
  assert.match(computed(HUD_RULES, [...panelChain, { tag: 'div', classes: ['hud-death__foot'] }], 'border-top'), /^1px solid\b/, 'the hairline under the columns');
  assert.equal(computed(HUD_RULES, [...panelChain, { tag: 'div', classes: ['hud-death__who'] }, { tag: 'div', classes: ['hud-death__name'] }], 'color'), 'var(--hud-foe)', 'the killer is the one colour');
  // Kept as a pin: the bracket is a ::before, which the cascade helper never matches (above).
  const hud = css('client/src/ui/hud/hud.css');
  assert.match(rule(hud, '.hud-key::before'), /content:\s*'\['/, '[L] Change loadout: every HUD key in brackets');
});
