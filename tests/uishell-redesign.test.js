// The premium redesign, phase 1 (direction 3, "console premium"): the foundation every screen
// stands on. The Archivo type system (fonts above), the graphite palette with one teal
// accent, solid rounded plates (no glass), and the shared primitives the menu and the lobby are
// built from: plate, art card, chip, key cap, the white primary action, the cycler (‹ ›), the
// dashed slot and the section heading.
import { canStubCss } from './support/cssStub.js';
import { parseSheet, computed } from './support/cssCascade.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createCompass } from '../client/src/ui/hud/compass.js';
import { createMinimap } from '../client/src/ui/hud/minimap.js';
import { createFakeDom } from './support/fakeDom.js';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const css = (rel) => read(rel).replace(/\/\*[\s\S]*?\*\//g, '');
// Declaration pins a built element's cascaded value can judge are driven through cssCascade on
// the real built controls and shell root (the DS339 pattern): the element must stand built for
// the value to read. Kept pins say so where they stand: @font-face faces, the :root token
// declarations (cssCascade never matches :root), the FONT_FACES preload list, the whole-sheet
// no-gold census, and the capture-phase registration (a fake DOM has no capture phase).
/** Every custom property declared on :root in tokens.css, name -> value. */
function tokens() {
  const out = {};
  for (const r of parseSheet(css('shared/ui/tokens.css'))) if (r.selectors.includes(':root')) for (const [k, v] of r.decls) out[k] = v.value;
  return out;
}
const COMPONENT_RULES = parseSheet(read('client/src/ui/styles/components.css'));
const CONTROL_RULES = parseSheet(read('client/src/ui/styles/controls.css'));
const SHELL_RULES = parseSheet(read('client/src/ui/shell/shell.css'));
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

// ------------------------------------------------------------------ fonts ---
// The type system the owner approved on 2026-11-20 (system C): one family, Archivo, variable in
// weight and width. Barlow and Saira are gone from the UI; Barlow Condensed 700 stays only for the
// lettering baked into the world (world/decalAtlas.js).
test('fonts: Archivo (variable, weight 100-900, width 62-125%) is self-hosted with its licence, and nothing else in the UI', () => {
  // Kept as a pin: @font-face blocks are skipped by parseSheet and no element's cascaded value
  // can judge a face, the files behind it or its licence.
  const fonts = css('client/src/ui/fonts.css');
  const faces = [...fonts.matchAll(/@font-face\s*\{([^}]*)\}/g)].map((m) => m[1]);
  const family = (f) => f.match(/font-family:\s*'([^']+)'/)[1];
  const archivo = faces.filter((f) => family(f) === 'Archivo');
  // latin, latin-ext and vietnamese: unicode-range keeps the two extra files free until a callsign needs them.
  assert.equal(archivo.length, 3);
  for (const face of archivo) {
    assert.match(face, /font-weight:\s*100 900/);
    assert.match(face, /font-stretch:\s*62% 125%/);
    assert.match(face, /font-display:\s*block/, 'the boot waits for it; nothing may flash a fallback before');
    assert.match(face, /unicode-range:/);
    const url = face.match(/url\(([^)]+)\)\s*format\('woff2-variations'\)/);
    assert.ok(url, 'a variable woff2');
    assert.match(url[1], /^\.\/fonts\//, 'self-hosted beside fonts.css, not from node_modules');
    const file = new URL(url[1], new URL('../client/src/ui/fonts.css', import.meta.url));
    assert.ok(existsSync(file), `${url[1]} is in the repo`);
    assert.equal(readFileSync(file).subarray(0, 4).toString('latin1'), 'wOF2');
  }
  assert.ok(archivo.some((f) => /archivo-latin-wdth-wght-normal\.woff2/.test(f)));
  // The only other face is world art: the stencil and poster lettering of the decal atlas.
  const others = faces.filter((f) => family(f) !== 'Archivo');
  assert.deepEqual(others.map(family), ['Barlow Condensed']);
  assert.match(others[0], /font-weight:\s*700/);
  assert.match(others[0], /url\(\.\/fonts\/barlow-condensed-latin-700-normal\.woff2\)/);
  assert.doesNotMatch(fonts, /node_modules|Saira|'Barlow'/);
  for (const gone of ['saira-semi-condensed-latin-400-normal.woff2', 'OFL-saira-semi-condensed.txt']) {
    assert.equal(existsSync(new URL(`../client/src/ui/fonts/${gone}`, import.meta.url)), false, `${gone} is gone`);
  }
  const archivoLicence = read('client/src/ui/fonts/OFL-archivo.txt');
  assert.match(archivoLicence, /SIL OPEN FONT LICENSE Version 1\.1/);
  assert.match(archivoLicence, /The Archivo Project Authors/);
  const barlowLicence = read('client/src/ui/fonts/OFL-barlow-condensed.txt');
  assert.match(barlowLicence, /SIL OPEN FONT LICENSE Version 1\.1/);
  assert.match(barlowLicence, /The Barlow Project Authors/);
  // The npm packages that served Barlow are gone with it.
  const pkg = JSON.parse(read('package.json'));
  for (const dep of ['@fontsource/barlow', '@fontsource/barlow-condensed']) assert.equal(pkg.dependencies?.[dep], undefined, dep);
});

test('fonts: the entry and the viewer wait for the Archivo weights and widths the first frames use', () => {
  // Kept as a pin: the only runtime effect is document.fonts.load at boot (a browser API Node has no
  // stand-in for, and importing main.js boots the whole app), so the preload list is a build-time artefact.
  for (const file of ['client/src/main.js', 'client/dev/viewer.js']) {
    const src = read(file);
    const list = src.match(/const FONT_FACES = \[([\s\S]*?)\];/);
    assert.ok(list, `${file} has its FONT_FACES`);
    const faces = [...list[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
    // Caps at 62% and 75%, sentences at 100% (400 and the selected 500), the thin Pause title, and
    // the world lettering the decal atlas bakes at 700.
    for (const face of [
      '600 extra-condensed 16px "Archivo"',
      '600 condensed 16px "Archivo"',
      '400 16px "Archivo"',
      '500 16px "Archivo"',
      '250 condensed 48px "Archivo"',
      '700 16px "Barlow Condensed"',
    ]) assert.ok(faces.includes(face), `${file} awaits ${face}`);
    for (const face of faces) assert.match(face, /"(Archivo|Barlow Condensed)"$/, `${file}: ${face}`);
  }
});

// ----------------------------------------------------------------- tokens ---
// Kept as a pin: tokens.css declares on :root, which cssCascade never matches (matchCompound
// rejects pseudo-classes), and the values pinned here are those definitions themselves.
test('tokens: the graphite palette, the three ink levels of text and the one teal accent', () => {
  const t = tokens();
  const want = {
    '--bl-color-bg': '#0e1013',
    '--bl-color-tile': '#171a1f',
    '--bl-color-tile-2': '#20242a',
    '--bl-color-tile-3': '#2a2f37',
    '--bl-color-line': 'rgba(255, 255, 255, 0.1)',
    // Text: one warm off-white at three strengths (100, 72 and 50 per cent); dim and faint are the
    // old names of the second and third.
    '--bl-color-text': '#eceae6',
    '--bl-color-text-2': 'rgba(236, 234, 230, 0.72)',
    '--bl-color-text-3': 'rgba(236, 234, 230, 0.5)',
    '--bl-color-text-dim': 'rgba(236, 234, 230, 0.72)',
    '--bl-color-text-faint': 'rgba(236, 234, 230, 0.5)',
    '--bl-color-accent': '#4fe0bf',
    '--bl-color-accent-ink': '#04140f',
    '--bl-color-cta': '#f6f7f8',
    '--bl-color-cta-ink': '#0e1013',
    '--bl-color-slot': 'rgba(255, 255, 255, 0.16)',
    '--bl-radius-3': '9px',
    '--bl-radius-4': '12px',
  };
  for (const [name, value] of Object.entries(want)) assert.equal(t[name], value, name);
  // Amber stays the warning colour (low ammo, winded); team blue and red are unchanged.
  assert.equal(t['--bl-color-warn'], '#f2b84b');
  assert.equal(t['--bl-color-friendly'], '#4fa8ff');
  assert.equal(t['--bl-color-hostile'], '#ff5a4e');
  // One family: capitals fall back to a narrow face, sentences to the system face.
  assert.equal(t['--bl-font-display'], "'Archivo', 'Arial Narrow', sans-serif");
  assert.equal(t['--bl-font-body'], "'Archivo', system-ui, sans-serif");
  assert.equal(t['--bl-font-title'], t['--bl-font-display']);
  // Nothing was renamed away: the phase-2 sheets still read every one of these.
  for (const old of ['--bl-color-panel', '--bl-color-text-dim', '--bl-color-text-faint', '--bl-color-hairline', '--bl-color-fill', '--bl-radius-1', '--bl-radius-2', '--bl-font-title', '--bl-blur']) {
    assert.ok(old in t, `${old} still exists`);
  }
});

test('tokens: the shell scales the new radii with its UI scale, like every other size', async () => {
  await withScreenDom(async (dom) => {
    const { screen } = await menuFixture();
    // shell/index.js builds this root around every screen; the radii must read scaled on it.
    const root = dom.document.createElement('div');
    root.classList.add('sh-root');
    root.append(screen.el);
    assert.equal(cssOn(SHELL_RULES, root, '--bl-radius-2'), 'calc(6px * var(--sh-k))');
    assert.equal(cssOn(SHELL_RULES, root, '--bl-radius-3'), 'calc(9px * var(--sh-k))');
    assert.equal(cssOn(SHELL_RULES, root, '--bl-radius-4'), 'calc(12px * var(--sh-k))');
  });
});

// Kept as a pin (the sheet half): the old gold's absence from ANY rule of 18 sheets is a
// whole-sheet census no stood element can judge; the canvas half below is driven behaviourally.
test('no stale gold: every accent tint in the UI sheets and the HUD canvases follows the token', () => {
  const sheets = ['hud/hud.css', 'hud/hudVitals.css', 'hud/hudStatus.css', 'hud/hudTouch.css', 'hud/hudCombat.css', 'hud/hudPanels.css', 'hud/hudBoard.css', 'shell/postmatch.css', 'shell/profile.css', 'shell/progress.css', 'shell/shell.css', 'shell/panels.css', 'shell/loadout.css', 'shell/pause.css', 'shell/loading.css', 'styles/components.css', 'styles/controls.css', 'styles/base.css'];
  for (const s of sheets) {
    const text = css(`client/src/ui/${s}`);
    assert.doesNotMatch(text, /242,\s*184,\s*75|#f2b84b/i, `${s} still paints the old gold`);
  }
  // The compass tape and the minimap dial bake their ink and face once, from the HUD's own tokens.
  // Drive both on the fake DOM with the tokens a real HUD resolves (tokens.css through hud.css) and
  // read every colour the bake painted: nothing is the old gold, and the ink is the text token.
  const t = tokens();
  const ink = t['--bl-color-text'];
  const face = t['--bl-font-display'];
  const resolved = { '--bl-font-display': face, '--hud-text': ink, '--hud-accent': '#c9a66b', '--hud-friend': '#9fb6cc', '--hud-foe-hit': '#d8574a' };
  const dom = createFakeDom();
  const prev = { document: globalThis.document, getComputedStyle: globalThis.getComputedStyle };
  globalThis.document = dom.document;
  globalThis.getComputedStyle = () => ({ getPropertyValue: (name) => resolved[name] || '' });
  try {
    const top = dom.document.createElement('div');
    createCompass({ top, root: top }).update({ u: 1, dpr: 1, view: { yaw: 0 } });
    const fade = dom.document.createElement('div');
    createMinimap({ root: top, fade, ctx: {}, now: () => 100, on: () => {} }).update({
      u: 1, dpr: 1, now: 100, alive: true, w: 1600, h: 900, tanHalfFov: 0.7, sinYaw: 0, cosYaw: 1,
      view: { x: 0, z: 0, yaw: 0 },
      game: {
        getRemotePlayers: () => [{ id: 2, alive: true, enemy: false, x: 3, z: 0, yaw: 0, flags: 0 }],
        isSweepActive: () => false,
        getRound: () => 1,
      },
    });
    assert.ok(dom.byClass(top, 'hud-compass__tape') && dom.byClass(fade, 'hud-map__canvas'), 'both canvases are on the tree');
    // Every canvas either widget made: the on-tree dial and the off-tree baked strips (compass tape, north badge).
    const calls = dom.canvases.flatMap((node) => node.getContext('2d')._calls);
    const painted = calls.filter(([k, op]) => op === '=' && /(?:fill|stroke|shadow)(?:Style|Color)/.test(k)).map(([, , v]) => v);
    for (const value of painted) assert.doesNotMatch(String(value), /#f2b84b|242,\s*184,\s*75/i, `painted ${value}`);
    assert.ok(painted.includes(ink), 'both canvases paint the HUD text token');
    for (const [k, op, value] of calls) if (k === 'font' && op === '=') assert.ok(value.endsWith(face), `baked in the display token: ${value}`);
  } finally {
    if (prev.document === undefined) delete globalThis.document;
    else globalThis.document = prev.document;
    if (prev.getComputedStyle === undefined) delete globalThis.getComputedStyle;
    else globalThis.getComputedStyle = prev.getComputedStyle;
  }
});

// ------------------------------------------------------------- primitives ---
test('primitives: key cap, white primary and cycler survive (plate/card/chip/cta/slot/heading deleted as unemitted)', async () => {
  await withControlsDom(async (dom) => {
    const { button, cycler } = await import('../client/src/ui/shell/controls.js');
    const rules = [...COMPONENT_RULES, ...CONTROL_RULES];
    const primary = button('Play', { variant: 'primary', kbd: 'E' });
    const kbd = dom.byClass(primary, 'bl-kbd');
    assert.ok(kbd, 'the key cap is built into the button');
    assert.equal(cssOn(rules, kbd, 'background'), 'var(--bl-color-tile-3)', 'a key cap is a small solid plate');
    assert.equal(cssOn(rules, kbd, 'border-radius'), 'var(--bl-radius-2)');
    assert.equal(cssOn(rules, primary, 'background'), 'var(--bl-color-cta)', 'the primary action is white');
    assert.equal(cssOn(rules, primary, 'color'), 'var(--bl-color-cta-ink)');
    const plain = button('Go');
    assert.equal(cssOn(rules, plain, 'border-radius'), 'var(--bl-radius-3)');
    assert.equal(cssOn(rules, plain, 'background'), 'var(--bl-color-tile-2)', 'buttons are solid plates, not outlines');
    const c = cycler({ label: 'Score limit', options: [25, 50].map((n) => ({ value: n, label: String(n) })), value: 25 });
    assert.equal(cssOn(rules, c.el, 'display'), 'flex', '.bl-cycler stands built');
    assert.equal(cssOn(rules, dom.byClass(c.el, 'bl-cycler__btn'), 'background'), 'var(--bl-color-tile-3)');
  });
});

// ------------------------------------------------------ the level track ---
test('the level track: the next four levels that unlock something, what each brings, and how far along', async () => {
  const { levelTrack } = await import('../client/src/ui/shell/model.js');
  const { totalXpFor, LEVEL_MAX } = await import('../shared/progression.js');
  const fresh = levelTrack(0);
  assert.equal(fresh.level, 1);
  assert.equal(fresh.into, 0);
  assert.equal(fresh.need, 800);
  assert.deepEqual(
    fresh.stops.map((s) => [s.level, s.name, s.kind]),
    [
      [2, 'Rifleman', 'Title'],
      [3, 'Sand', 'Camo'],
      [4, 'Grid', 'Player card'],
      // Two at once: the one worth chasing leads (as nextUnlock picks), the other is named under it.
      [5, 'Loadout slot 2', 'and the Operator title'],
    ],
  );
  assert.equal(fresh.fill, 0, 'nothing earned yet');
  // Halfway through level 1, the fill is halfway to the first stop's place on the road.
  const half = levelTrack(400);
  assert.ok(Math.abs(half.fill - half.stops[0].at / 2) < 1e-9, `fill ${half.fill}`);
  assert.ok(half.stops.every((s, i) => i === 0 || s.at > half.stops[i - 1].at), 'stops go left to right');
  assert.ok(half.stops.every((s) => s.at > 0 && s.at < 1));
  // A level with three or more unlocks says how many more there are.
  const ten = levelTrack(totalXpFor(9));
  assert.equal(ten.stops[0].level, 10);
  assert.equal(ten.stops[0].kind, 'and the Tier I badge');
  // At the top there is nothing left to show.
  const max = levelTrack(totalXpFor(LEVEL_MAX));
  assert.equal(max.level, LEVEL_MAX);
  assert.deepEqual(max.stops, []);
  assert.equal(max.max, true);
  // Bad input is level 1, not an error.
  assert.equal(levelTrack(-5).level, 1);
  assert.equal(levelTrack(Number.NaN).level, 1);
});

// ------------------------------------------------------------ the cycler ---
/** A fake DOM with what the shell controls read (dataset, disabled, focus). */
async function withControlsDom(run) {
  const { createFakeDom } = await import('./support/fakeDom.js');
  const saved = { document: globalThis.document, CustomEvent: globalThis.CustomEvent };
  const dom = createFakeDom();
  const make = dom.document.createElement;
  dom.document.createElement = (tag) => {
    const el = make(tag);
    el.dataset = {};
    el.disabled = false;
    el.title = '';
    el.dispatchEvent = () => true;
    const append = el.append;
    el.append = (...kids) => append(...kids.map((k) => (typeof k === 'string' ? dom.document.createTextNode(k) : k)));
    el.replaceChildren = (...kids) => {
      el.children.length = 0;
      el.append(...kids);
    };
    return el;
  };
  dom.document.createElementNS = (_ns, tag) => dom.document.createElement(tag);
  globalThis.document = dom.document;
  globalThis.CustomEvent = class {
    constructor(type, init) {
      this.type = type;
      this.detail = init?.detail;
    }
  };
  try {
    await run(dom);
  } finally {
    globalThis.document = saved.document;
    globalThis.CustomEvent = saved.CustomEvent;
  }
}

test('cycler: a value with ‹ › on a tile; steps through its options, stops at the ends, Left / Right too', async () => {
  await withControlsDom(async (dom) => {
    const { cycler } = await import('../client/src/ui/shell/controls.js');
    const seen = [];
    const c = cycler({ label: 'Score limit', options: [25, 50, 75].map((n) => ({ value: n, label: String(n) })), value: 50, onChange: (v) => seen.push(v) });
    const value = dom.byClass(c.el, 'bl-cycler__value');
    const [prev, next] = c.el.querySelectorAll('.bl-cycler__btn');
    assert.equal(value.textContent, '50');
    assert.equal(c.el.getAttribute('aria-label'), 'Score limit');
    next.fire('click');
    assert.equal(value.textContent, '75');
    assert.equal(next.disabled, true, 'the last option: no further');
    assert.equal(prev.disabled, false);
    const key = c.el.fire('keydown', { key: 'ArrowLeft' });
    assert.equal(key.defaultPrevented && key.stopped, true, 'the cycler owns Left / Right');
    assert.equal(value.textContent, '50');
    assert.deepEqual(seen, [75, 50]);
    c.set(25);
    assert.equal(value.textContent, '25');
    assert.equal(prev.disabled, true);
    assert.deepEqual(seen, [75, 50], 'set() is the server talking, not the player');
    c.setDisabled(true);
    assert.ok(c.el.classList.contains('is-disabled'), 'read-only: the arrows go, the value stays');
    next.fire('click');
    c.el.fire('keydown', { key: 'ArrowRight' });
    assert.equal(value.textContent, '25');
    c.setOptions([{ value: 5, label: '5', unit: 'min' }, { value: 10, label: '10', unit: 'min' }], 10);
    assert.equal(dom.textOf(value), '10 min', 'a unit sits small after the number');
  });
});

test('cycler: a count shows − and +', async () => {
  await withControlsDom(async (dom) => {
    const { cycler } = await import('../client/src/ui/shell/controls.js');
    const c = cycler({ label: 'Bots', count: true, options: [0, 1, 2].map((n) => ({ value: n, label: String(n) })), value: 0 });
    const [minus, plus] = c.el.querySelectorAll('.bl-cycler__btn');
    assert.equal(minus.getAttribute('aria-label'), 'Decrease');
    assert.equal(plus.getAttribute('aria-label'), 'Increase');
    assert.equal(minus.disabled, true);
    plus.fire('click');
    assert.equal(dom.byClass(c.el, 'bl-cycler__value').textContent, '1');
  });
});

// --------------------------------------------------------------- the menu ---
/** The screens import their sheets: under Node those imports are empty modules. */
const domOpts = canStubCss ? {} : { skip: 'node:module registerHooks is not available in this Node version' };

/** A fake DOM with what the shell screens read, a frozen clock and the globals they touch. */
async function withScreenDom(run) {
  const { createFakeDom } = await import('./support/fakeDom.js');
  const saved = { document: globalThis.document, window: globalThis.window, performance: globalThis.performance, setTimeout: globalThis.setTimeout, location: globalThis.location, Image: globalThis.Image };
  const dom = createFakeDom();
  const make = dom.document.createElement;
  dom.document.createElement = (tag) => {
    const el = make(tag);
    el.dataset = {};
    el.value = '';
    el.title = '';
    el.disabled = false;
    const append = el.append;
    el.append = (...kids) => append(...kids.map((k) => (typeof k === 'string' ? dom.document.createTextNode(k) : k)));
    el.replaceChildren = (...kids) => {
      el.children.length = 0;
      el.append(...kids);
    };
    el.dispatchEvent = () => true;
    el.contains = (other) => {
      for (let n = other; n; n = n.parentElement) if (n === el) return true;
      return false;
    };
    return el;
  };
  dom.document.createElementNS = (_ns, tag) => dom.document.createElement(tag);
  globalThis.document = dom.document;
  globalThis.window = { addEventListener() {}, removeEventListener() {} };
  globalThis.performance = { now: () => 0 };
  globalThis.setTimeout = () => 0;
  globalThis.location = { origin: 'http://localhost:3000', hostname: 'localhost', pathname: '/' };
  globalThis.Image = class {
    set src(value) {
      this._src = value;
    }
    get src() {
      return this._src;
    }
  };
  try {
    await run(dom);
  } finally {
    Object.assign(globalThis, saved);
  }
}
const all = (root, cls, out = []) => {
  if (root.nodeType === 1 && root.classList.contains(cls)) out.push(root);
  for (const k of root.children || []) all(k, cls, out);
  return out;
};
const GUEST = { kind: 'guest', name: 'Vik', level: 2, xp: 900, into: 100, need: 920, owned: [], equipped: {}, streak: { days: 0, bonusXp: 0 }, supporter: false, loadoutSlots: 1,
  challenges: [
    { id: 'd1', period: 'daily', label: 'Get 25 kills', progress: 17, target: 25, xp: 600, done: false, endsAt: Date.now() + 3600e3 },
    { id: 'd2', period: 'daily', label: 'Get 8 headshot kills', progress: 0, target: 8, xp: 700, done: false, endsAt: Date.now() + 3600e3 },
    { id: 'w1', period: 'weekly', label: 'Get 150 kills', progress: 3, target: 150, xp: 3000, done: false, endsAt: Date.now() + 86400e3 },
  ] };

async function menuFixture({ profile = GUEST, status = 'open', loadout, config = { google: '', support: '' }, session } = {}) {
  const { createMenuScreen } = await import('../client/src/ui/shell/screenMenu.js');
  const { createEventBus } = await import('../shared/events.js');
  const events = createEventBus();
  const opened = [];
  const sounds = [];
  const ctx = {
    events,
    settings: { get: (k) => (k === 'callsign' ? 'Vik' : undefined) },
    params: {},
    session,
    net: { getStatus: () => status, getPing: () => 20 },
    input: { getBindings: () => [] },
    game: { getProfile: () => profile, getAccountConfig: () => config, getAccountStatus: () => ({ status: 'guest' }), ...(loadout ? { getLoadout: () => loadout } : {}) },
  };
  const shell = { sound: (id) => sounds.push(id), toast() {}, openPanel: (p) => opened.push(p), isJoinDismissed: () => false };
  const screen = createMenuScreen(ctx, shell);
  screen.show();
  return { screen, ctx, events, opened, sounds };
}

/**
 * For the menu's flyover (livingPlate.js): timers run by hand, <video> elements whose play() is
 * granted at once and which record play / pause, and a document that fires visibilitychange.
 */
function flyoverHarness(dom) {
  const saved = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout };
  const doc = dom.document;
  const keep = { createElement: doc.createElement, addEventListener: doc.addEventListener, removeEventListener: doc.removeEventListener, hidden: doc.hidden };
  const timers = new Map();
  let next = 1;
  globalThis.setTimeout = (fn) => {
    timers.set(next, fn);
    return next++;
  };
  globalThis.clearTimeout = (id) => timers.delete(id);
  doc.createElement = (tag) => {
    const el = keep.createElement(tag);
    if (tag === 'video') {
      el.calls = [];
      el.play = () => {
        el.calls.push('play');
        return { then: (granted) => granted() };
      };
      el.pause = () => el.calls.push('pause');
      el.load = () => {};
      el.removeAttribute = (name) => {
        if (name === 'src') el.src = '';
      };
    }
    return el;
  };
  const listeners = {};
  doc.hidden = false;
  doc.addEventListener = (type, fn) => (listeners[type] = listeners[type] || []).push(fn);
  doc.removeEventListener = (type, fn) => (listeners[type] = (listeners[type] || []).filter((f) => f !== fn));
  return {
    listeners,
    /** Runs every pending timer (and any they queue). */
    run() {
      while (timers.size) {
        const [id, fn] = timers.entries().next().value;
        timers.delete(id);
        fn();
      }
    },
    setHidden(hidden) {
      doc.hidden = hidden;
      for (const fn of listeners.visibilitychange || []) fn({ type: 'visibilitychange' });
    },
    restore() {
      Object.assign(globalThis, saved);
      Object.assign(doc, keep);
    },
  };
}

test('menu: the flyover plays while the home screen shows, rests under a full-screen panel, and is freed when it hides', domOpts, async () => {
  await withScreenDom(async (dom) => {
    const t = flyoverHarness(dom);
    try {
      const { EV } = await import('../shared/events.js');
      const { screen, events } = await menuFixture();
      const videos = () => all(screen.el, 'sh-living');
      const layer = all(screen.el, 'sh-flyover')[0];
      assert.ok(layer.parentElement.classList.contains('sh-menu__backdrop'), 'in the full-bleed backdrop');
      assert.equal(videos().length, 0, 'the plate shows first');
      t.run();
      assert.equal(videos().length, 1);
      const v = videos()[0];
      assert.match(v.src, /art\/flyover\/drydock\.mp4$/);
      v.fire('canplaythrough');
      assert.equal(layer.classList.contains('is-on'), true, 'it covers the plate');
      // A full-screen panel over the menu pauses it where it is; a dialog does not.
      events.emit(EV.UI_PANEL_CHANGED, { panel: 'settings', blocking: true });
      assert.equal(v.calls.at(-1), 'pause', 'paused under Settings');
      events.emit(EV.UI_PANEL_CHANGED, { panel: null, blocking: false });
      assert.equal(v.calls.at(-1), 'play', 'plays on when it closes');
      events.emit(EV.UI_PANEL_CHANGED, { panel: 'join', blocking: true });
      assert.equal(v.calls.at(-1), 'play', 'the join dialog leaves it playing');
      events.emit(EV.UI_PANEL_CHANGED, { panel: null, blocking: false });
      // Leaving the menu (a match starts): it plays on under the loading screen's fade in (polish 3
      // review: a frozen frame under the crossfade read as a hitch), and is freed when the shell takes
      // the menu out; nothing plays under the match.
      const before = v.calls.length;
      screen.hide();
      t.run();
      assert.equal(videos().length, 1, 'still there while the next screen fades in over it');
      assert.deepEqual(v.calls.slice(before), [], 'and never paused under the crossfade');
      screen.removed();
      t.run();
      assert.equal(videos().length, 0, 'freed when the menu is removed');
      const plays = v.calls.filter((c) => c === 'play').length;
      t.setHidden(true);
      t.setHidden(false);
      t.run();
      assert.equal(v.calls.filter((c) => c === 'play').length, plays, 'tabbing back mid-match plays nothing');
      assert.equal(videos().length, 0);
      // Shown and left again before the delay is up: no video lands in the hidden menu.
      screen.show();
      screen.hide();
      t.run();
      assert.equal(videos().length, 0, 'a pending start never lands in a hidden menu');
      screen.show();
      t.run();
      assert.equal(videos().length, 1, 'shown again: a fresh flyover');
      screen.dispose();
      t.run();
      assert.equal(videos().length, 0, 'dispose frees it');
      assert.equal((t.listeners.visibilitychange || []).length, 0, 'and stops listening to the tab');
    } finally {
      t.restore();
    }
  });
});

// Home v3 (2026-11-20, the Pause's language): PLAY alone at title size, then the other doors as a
// text list; who you are top right; today's challenges a quiet corner. The rest of the walk (keys.js
// and the d-pad) is pinned in tests/uishell-home-lobby.test.js.
test('menu: PLAY first, then the grid, then the corner\'s chip (Profile) and gear (Settings); each opens its door', domOpts, async () => {
  await withScreenDom(async () => {
    const { screen, opened } = await menuFixture();
    // The ✕ shows only while a match is found, "Update available" only for a newer client (both hidden here).
    const ids = screen.el.querySelectorAll('button').map((b) => b.dataset.id).filter((id) => id !== 'cancel' && id !== 'update');
    // The mode tag lives in the PLAY card's corner, right after PLAY (the picker, 2026-12-07; CONTRACT 9.12).
    assert.deepEqual(ids, ['play', 'modes', 'loadout', 'challenges', 'private', 'training', 'squad', 'profile', 'settings']);
    assert.equal(all(screen.el, 'bl-card').length, 0, 'no art cards: the flyover is the picture');
    for (const id of ['modes', 'loadout', 'challenges', 'private', 'profile', 'settings']) screen.el.querySelectorAll('button').find((b) => b.dataset.id === id).fire('click');
    assert.deepEqual(opened, ['modes', 'loadout', 'challenges', 'room', 'profile', 'settings']);
  });
});

test('menu: the Loadout tile shows the primary in use (its name and silhouette), the default before there is one', domOpts, async () => {
  await withScreenDom(async (dom) => {
    const gun = (screen) => dom.textOf(all(screen.el, 'sh-home__gun')[0]);
    assert.equal(gun((await menuFixture()).screen), 'KR-7');
    assert.equal(gun((await menuFixture({ loadout: { primary: 'warden', secondary: 'p9', tactical: 'smoke' } })).screen), 'Warden-H');
    const odd = await menuFixture({ loadout: { primary: 'longbow', secondary: 'p9', tactical: 'flash' } });
    assert.equal(gun(odd.screen), 'Longbow .338');
    assert.equal(all(odd.screen.el, 'sh-home__render').length, 1, 'the engine render of the gun');
  });
});

test('menu: PLAY waits for the server and the status line says why only once it is a problem', domOpts, async () => {
  await withScreenDom(async (dom) => {
    const { screen } = await menuFixture({ status: 'closed' });
    assert.equal(all(screen.el, 'sh-menu__play')[0].disabled, true);
    assert.equal(dom.textOf(all(screen.el, 'sh-home__status')[0]), 'Server unreachable. Trying again…');
    const online = await menuFixture();
    assert.ok(all(online.screen.el, 'sh-home__status')[0].classList.contains('is-hidden'));
    assert.equal(all(online.screen.el, 'sh-menu__play')[0].disabled, false);
  });
});

test('menu: today\'s unfinished challenges are a count on the CHALLENGES tile; the level is the chip\'s emblem; both gone without a profile', domOpts, async () => {
  await withScreenDom(async (dom) => {
    const { screen } = await menuFixture();
    assert.match(dom.textOf(all(screen.el, 'sh-home__dayline')[0]), /^2 left · /, 'the daily ones only (progression: bars and the time to the reset)');
    assert.equal(dom.textOf(all(screen.el, 'sh-emblem__n')[0]), String(GUEST.level ?? 2));
    const none = await menuFixture({ profile: null });
    assert.ok(all(none.screen.el, 'sh-home__dayline')[0].classList.contains('is-hidden'));
    assert.ok(all(none.screen.el, 'sh-emblem')[0].classList.contains('is-hidden'));
  });
});

test('menu: the arrows cross from the grid to the corner and back, in the capture phase, and say so with a tick', domOpts, async () => {
  await withScreenDom(async (dom) => {
    const { screen } = await menuFixture();
    const byId = (id) => screen.el.querySelectorAll('button').find((b) => b.dataset.id === id);
    const up = screen.el.fire('keydown', { key: 'ArrowUp', target: byId('play') });
    assert.equal(dom.document.activeElement, byId('profile'), 'Up from PLAY reaches the chip');
    assert.equal(up.defaultPrevented, true);
    screen.el.fire('keydown', { key: 'ArrowRight', target: byId('profile') });
    assert.equal(dom.document.activeElement, byId('settings'));
    screen.el.fire('keydown', { key: 'ArrowDown', target: byId('settings') });
    assert.equal(dom.document.activeElement, byId('play'), 'Down from the corner comes back to PLAY');
  });
});

// The pad and the keys walk Home through these mechanisms; the real browser run is
// tools/nav-check-home-lobby.mjs and the keys.js walk is tests/uishell-home-lobby.test.js.
test('menu keys: no text field on Home to trap a pad; a disabled control is stepped over; Esc cancels a search with the ✕\'s sound', domOpts, async () => {
  await withScreenDom(async (dom) => {
    const { screen } = await menuFixture();
    assert.equal(screen.el.querySelectorAll('input').length, 0, 'Home has no field (the callsign is edited in Profile)');
    assert.equal(screen.el.querySelectorAll('textarea').length, 0);
    // Offline there is nothing to step back from on Home: Esc is the cancel, with the ✕'s sound.
    const off = await menuFixture({ session: { offline: true } });
    assert.equal(off.screen.onEscape(), true);
    assert.deepEqual(off.sounds, ['back']);
    // Finding a match disables Training: the arrows step over a disabled control, never land on it.
    const byId = (id) => screen.el.querySelectorAll('button').find((b) => b.dataset.id === id);
    const play = byId('play');
    const challenges = byId('challenges');
    const training = byId('training');
    play.focus();
    play.fire('click');
    assert.equal(training.disabled, true, 'Training waits while a match is found');
    challenges.focus();
    screen.el.fire('keydown', { key: 'ArrowDown', target: challenges });
    assert.notEqual(dom.document.activeElement, training, 'never the disabled control');
    assert.equal(dom.document.activeElement, challenges, 'the walk stays on the last enabled one');
  });
});

// The one mechanism a fake DOM cannot show (it has no capture phase): the walk is registered on the
// screen in the capture phase, before any control's own handler. The real walk is
// tools/nav-check-home-lobby.mjs.
test('menu keys: the walk is registered in the capture phase', () => {
  const src = read('client/src/ui/shell/screenMenu.js');
  assert.match(src, /shell\.sound\('hover'\);\n\s*\}, true\);/, 'in the capture phase');
});

// Review of phase 1 (2026-11-19): a gamepad was trapped in the code field, Profile was off the
// arrow walk and the lobby opened on Leave room. The lobby's first control and its room column are
// checked through the real keys.js walk in tests/uishell-home-lobby.test.js; the keys themselves here:
test('keys: Tab steps on from a field outside the Tab order, Left / Right step past text fields, a cycler keeps Left / Right, views name their first control', domOpts, async () => {
  const { installDom } = await import('./support/v3dom.js');
  const { createKeys } = await import('../client/src/ui/shell/keys.js');
  const dom = installDom();
  const el = (tag) => dom.doc.createElement(tag);
  const button = () => el('button');
  const root = el('div');
  // A Left / Right row with a text field kept out of the Tab order (tabindex -1) between two buttons.
  const row = el('div');
  row.setAttribute('data-nav', 'h');
  const first = button();
  const field = el('input');
  field.type = 'text';
  field.setAttribute('tabindex', '-1');
  const second = button();
  const typed = el('input');
  typed.type = 'text';
  const third = button();
  row.append(first, field, second, typed, third);
  // A row holding a cycler (it steps its own value with Left / Right) and another control after it.
  const crow = el('div');
  crow.setAttribute('data-nav', 'h');
  const cycler = el('span');
  cycler.classList.add('bl-cycler');
  const cPrev = button();
  const cNext = button();
  cycler.append(cPrev, cNext);
  const after = button();
  crow.append(cycler, after);
  // A view that names the control it opens on.
  const vrow = el('div');
  vrow.setAttribute('data-nav', 'v');
  const a = button();
  const b = button();
  b.setAttribute('data-nav-first', '');
  vrow.append(a, b);
  root.append(row, crow, vrow);
  dom.doc.body.append(root);
  const keys = createKeys({ roots: [root], scope: () => root, onEscape: () => false, onMove() {} });
  keys.setActive(true);
  try {
    first.focus();
    dom.key('ArrowRight');
    assert.equal(dom.doc.activeElement, second, 'past the text field rather than into it');
    dom.key('ArrowRight');
    assert.equal(dom.doc.activeElement, third, 'past a focusable text field too');
    cPrev.focus();
    const kept = dom.key('ArrowRight');
    assert.equal(dom.doc.activeElement, cPrev, 'the cycler keeps Left / Right for itself');
    assert.equal(kept.defaultPrevented, false);
    field.focus();
    dom.key('Tab');
    assert.equal(dom.doc.activeElement, second, 'Tab from a tabindex -1 field goes on in document order');
    dom.doc.activeElement.blur();
    dom.key('ArrowDown');
    assert.equal(dom.doc.activeElement, b, 'the view opens on its named first control');
  } finally {
    keys.dispose();
    dom.restore();
  }
});
