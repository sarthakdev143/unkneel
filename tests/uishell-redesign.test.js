// The premium redesign, phase 1 (direction 3, "console premium"): the foundation every screen
// stands on. The Archivo type system (fonts above), the graphite palette with one teal
// accent, solid rounded plates (no glass), and the shared primitives the menu and the lobby are
// built from: plate, art card, chip, key cap, the white primary action, the cycler (‹ ›), the
// dashed slot and the section heading.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import * as nodeModule from 'node:module';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const css = (rel) => read(rel).replace(/\/\*[\s\S]*?\*\//g, '');
/** The body of the first rule whose selector is exactly `selector` (at a line start or after a brace). */
function rule(sheet, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = sheet.match(new RegExp(`(?:^|[}\\n])\\s*${escaped}\\s*\\{([^}]*)\\}`));
  return m ? m[1] : null;
}
/** Every custom property declared in tokens.css, name -> value. */
function tokens() {
  const out = {};
  for (const m of css('shared/ui/tokens.css').matchAll(/(--bl-[a-z0-9-]+)\s*:\s*([^;]+);/g)) out[m[1]] = m[2].trim();
  return out;
}

// ------------------------------------------------------------------ fonts ---
// The type system the owner approved on 2026-11-20 (system C): one family, Archivo, variable in
// weight and width. Barlow and Saira are gone from the UI; Barlow Condensed 700 stays only for the
// lettering baked into the world (world/decalAtlas.js).
test('fonts: Archivo (variable, weight 100-900, width 62-125%) is self-hosted with its licence, and nothing else in the UI', () => {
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

test('tokens: the shell scales the new radii with its UI scale, like every other size', () => {
  const root = rule(css('client/src/ui/shell/shell.css'), '.sh-root');
  assert.ok(root);
  assert.match(root, /--bl-radius-2:\s*calc\(6px \* var\(--sh-k\)\)/);
  assert.match(root, /--bl-radius-3:\s*calc\(9px \* var\(--sh-k\)\)/);
  assert.match(root, /--bl-radius-4:\s*calc\(12px \* var\(--sh-k\)\)/);
});

test('no stale gold: every accent tint in the UI sheets follows the token', () => {
  const sheets = ['hud/hud.css', 'hud/hudVitals.css', 'hud/hudStatus.css', 'hud/hudTouch.css', 'hud/hudCombat.css', 'hud/hudPanels.css', 'hud/hudBoard.css', 'shell/postmatch.css', 'shell/profile.css', 'shell/progress.css', 'shell/shell.css', 'shell/panels.css', 'shell/loadout.css', 'shell/pause.css', 'shell/loading.css', 'styles/components.css', 'styles/controls.css', 'styles/base.css'];
  for (const s of sheets) {
    const text = css(`client/src/ui/${s}`);
    assert.doesNotMatch(text, /242,\s*184,\s*75|#f2b84b/i, `${s} still paints the old gold`);
  }
  for (const s of ['hud/compass.js', 'hud/minimap.js']) assert.doesNotMatch(read(`client/src/ui/${s}`), /#f2b84b/i, s);
});

// ------------------------------------------------------------- primitives ---
test('primitives: plate, art card, chip, key cap, white primary, cycler, dashed slot and heading', () => {
  const c = css('client/src/ui/styles/components.css');
  const plate = rule(c, '.bl-plate');
  assert.ok(plate, '.bl-plate');
  assert.match(plate, /background:\s*var\(--bl-color-tile\)/);
  assert.match(plate, /border-radius:\s*var\(--bl-radius-4\)/);

  const card = rule(c, '.bl-card');
  assert.ok(card, '.bl-card');
  assert.match(card, /border-radius:\s*var\(--bl-radius-4\)/);
  assert.match(card, /overflow:\s*hidden/);
  assert.ok(rule(c, '.bl-card__art'), 'the art layer');
  assert.match(rule(c, '.bl-card__art::after'), /linear-gradient\(0deg/, 'a scrim from the bottom where the type sits');
  for (const part of ['.bl-card__body', '.bl-card__kicker', '.bl-card__title', '.bl-card__sub']) assert.ok(rule(c, part), part);
  // The selection is a white ring on the card, drawn by its own layer (no layout change).
  assert.match(rule(c, '.bl-card.is-sel::after'), /box-shadow:[^;]*#fff|box-shadow:[^;]*var\(--bl-color-focus\)/);

  const chip = rule(c, '.bl-chip');
  assert.ok(chip, '.bl-chip');
  assert.match(chip, /background:\s*var\(--bl-color-tile-2\)/);
  assert.match(chip, /border-radius:\s*var\(--bl-radius-2\)/);
  assert.match(rule(c, '.bl-chip--accent'), /background:\s*var\(--bl-color-accent\)/);

  const kbd = rule(c, '.bl-kbd');
  assert.match(kbd, /background:\s*var\(--bl-color-tile-3\)/, 'a key cap is a small solid plate');
  assert.match(kbd, /border-radius:\s*var\(--bl-radius-2\)/);
  assert.match(rule(c, '.bl-kbd--solid'), /background:\s*var\(--bl-color-cta\)/, 'the white cap on an art card');
  assert.match(rule(c, '.bl-kbd--ink'), /background:\s*var\(--bl-color-cta-ink\)/, 'the dark cap on the white action');

  const primary = rule(c, '.bl-btn--primary');
  assert.match(primary, /background:\s*var\(--bl-color-cta\)/, 'the primary action is white');
  assert.match(primary, /color:\s*var\(--bl-color-cta-ink\)/);
  const btn = rule(c, '.bl-btn');
  assert.match(btn, /border-radius:\s*var\(--bl-radius-3\)/);
  assert.match(btn, /background:\s*var\(--bl-color-tile-2\)/, 'buttons are solid plates, not outlines');

  const cta = rule(c, '.bl-cta');
  assert.ok(cta, '.bl-cta: the big white action card');
  assert.match(cta, /background:\s*var\(--bl-color-cta\)/);

  const ctl = css('client/src/ui/styles/controls.css');
  assert.ok(rule(ctl, '.bl-cycler'), '.bl-cycler');
  assert.match(rule(ctl, '.bl-cycler__btn'), /background:\s*var\(--bl-color-tile-3\)/);

  const slot = rule(c, '.bl-slot');
  assert.ok(slot, '.bl-slot');
  assert.match(slot, /dashed/);
  assert.match(slot, /var\(--bl-color-slot\)/);

  const heading = rule(c, '.bl-heading');
  assert.ok(heading, '.bl-heading');
  assert.match(heading, /font-family:\s*var\(--bl-font-display\)/);
  assert.match(rule(c, '.bl-cap'), /text-transform:\s*uppercase/, 'the small tracked caps label');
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
      [3, 'Sand', 'Finish'],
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
  const { createFakeDom } = await import('../client/src/ui/hud/dev/fakeDom.js');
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

test('cycler: a count shows − and +, and keys.js leaves Left / Right to it', async () => {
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
  assert.match(read('client/src/ui/shell/keys.js'), /OWN_HORIZONTAL = [^;]*\.bl-cycler/);
});

// --------------------------------------------------------------- the menu ---
/** The screens import their sheets: under Node those imports are empty modules. */
const canStubCss = typeof nodeModule.registerHooks === 'function';
if (canStubCss) {
  nodeModule.registerHooks({
    load(url, context, nextLoad) {
      if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true };
      return nextLoad(url, context);
    },
  });
}
const domOpts = canStubCss ? {} : { skip: 'node:module registerHooks is not available in this Node version' };

/** A fake DOM with what the shell screens read, a frozen clock and the globals they touch. */
async function withScreenDom(run) {
  const { createFakeDom } = await import('../client/src/ui/hud/dev/fakeDom.js');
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

async function menuFixture({ profile = GUEST, status = 'open', loadout, config = { google: '', support: '' } } = {}) {
  const { createMenuScreen } = await import('../client/src/ui/shell/screenMenu.js');
  const { createEventBus } = await import('../shared/events.js');
  const events = createEventBus();
  const opened = [];
  const ctx = {
    events,
    settings: { get: (k) => (k === 'callsign' ? 'Vik' : undefined) },
    params: {},
    net: { getStatus: () => status, getPing: () => 20 },
    input: { getBindings: () => [] },
    game: { getProfile: () => profile, getAccountConfig: () => config, getAccountStatus: () => ({ status: 'guest' }), ...(loadout ? { getLoadout: () => loadout } : {}) },
  };
  const shell = { sound() {}, toast() {}, openPanel: (p) => opened.push(p), isJoinDismissed: () => false };
  const screen = createMenuScreen(ctx, shell);
  screen.show();
  return { screen, ctx, events, opened };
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
      // Leaving the menu (a match starts): freed, and nothing plays under the match.
      screen.hide();
      t.run();
      assert.equal(videos().length, 0, 'freed when the menu hides');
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
// and the d-pad) is pinned in tests/uishell-home-lobby-v3.
test('menu: the list in reading order (PLAY first), then the corner\'s card (Profile); PLAY starts selected', domOpts, async () => {
  await withScreenDom(async () => {
    const { screen, opened } = await menuFixture();
    const items = all(screen.el, 'sh-mi').filter((i) => i.dataset.id !== 'cancel');
    assert.deepEqual(items.map((i) => i.dataset.id), ['play', 'private', 'join', 'practice', 'loadout', 'settings', 'controls', 'profile', 'signin']);
    assert.ok(items[0].classList.contains('is-sel'), 'PLAY has the tick');
    assert.equal(items.filter((i) => i.classList.contains('is-sel')).length, 1);
    assert.equal(all(screen.el, 'bl-card').length, 0, 'no art cards: the flyover is the picture');
    for (const [id, panel] of [['loadout', 'loadout'], ['settings', 'settings'], ['controls', 'controls'], ['profile', 'profile']]) items.find((i) => i.dataset.id === id).fire('click');
    assert.deepEqual(opened, ['loadout', 'settings', 'controls', 'profile']);
  });
});

test('menu: the Loadout line shows the kit in use (the role of its primary, as the Arsenal Board names it), the default before there is one', domOpts, async () => {
  await withScreenDom(async (dom) => {
    const line = (screen) => all(screen.el, 'sh-mi').find((i) => i.dataset.id === 'loadout');
    const plain = await menuFixture();
    assert.equal(dom.textOf(line(plain.screen)), 'Loadout Assault · KR-7 · P9 · Flashbang');
    const custom = await menuFixture({ loadout: { primary: 'warden', secondary: 'p9', tactical: 'smoke' } });
    assert.equal(dom.textOf(line(custom.screen)), 'Loadout Marksman · Warden-H · P9 · Smoke Grenade');
    const odd = await menuFixture({ loadout: { primary: 'longbow', secondary: 'p9', tactical: 'flash' } });
    assert.equal(dom.textOf(line(odd.screen)), 'Loadout Recon · Longbow .338 · P9 · Flashbang', 'no presets any more: never Custom');
  });
});

test('menu: PLAY says under it why it waits; the join row opens into five boxes on one field, a stop of the list', domOpts, async () => {
  await withScreenDom(async (dom) => {
    const { screen } = await menuFixture({ status: 'connecting' });
    const play = all(screen.el, 'sh-menu__play')[0];
    assert.equal(play.disabled, true);
    assert.equal(all(screen.el, 'sh-menu__playsub')[0].textContent, 'Rooms open as soon as the server answers.');
    const online = await menuFixture();
    assert.equal(all(online.screen.el, 'sh-menu__playsub')[0].textContent, 'Join a public match, or start one against bots.');
    const code = all(online.screen.el, 'sh-menu__code')[0];
    assert.notEqual(code.tabIndex, -1, 'while open, the field is a stop the d-pad can leave');
    assert.equal(all(online.screen.el, 'sh-menu__box').length, 5);
    const wrap = all(online.screen.el, 'sh-menu__join')[0];
    assert.equal(wrap.classList.contains('is-open'), false, 'closed until pressed');
    const join = all(online.screen.el, 'sh-mi').find((i) => i.dataset.id === 'join');
    join.fire('click');
    assert.equal(wrap.classList.contains('is-open'), true);
    assert.equal(dom.document.activeElement, code, 'a press on the row puts the focus in the field');
    code.value = 'k7m';
    code.fire('input');
    assert.deepEqual(all(online.screen.el, 'sh-menu__box').map((b) => b.textContent), ['K', '7', 'M', '', '']);
    assert.ok(join.classList.contains('is-sel'), 'the row keeps the tick while the field has the focus');
  });
});

test('menu: today\'s challenges as quiet rows, the next unlock by the name, both gone without a profile', domOpts, async () => {
  await withScreenDom(async (dom) => {
    const { screen } = await menuFixture();
    const rows = all(screen.el, 'sh-daily__row').filter((r) => !r.classList.contains('is-hidden'));
    assert.equal(rows.length, 2, 'the daily ones only');
    assert.equal(dom.textOf(rows[0]), 'Get 25 kills 17 of 25 +600 XP');
    assert.equal(all(rows[0], 'sh-daily__fill')[0].style.transform, 'scaleX(0.680)', 'the row\'s hairline is its progress');
    assert.equal(all(screen.el, 'sh-me__level')[0].textContent, 'Level 2');
    assert.equal(all(screen.el, 'sh-me__into')[0].textContent, '100 / 920 XP');
    assert.match(all(screen.el, 'sh-me__next')[0].textContent, /^NextSand finish[\d,]+ XP$/);
    const none = await menuFixture({ profile: null });
    assert.ok(all(none.screen.el, 'sh-menu__me')[0].classList.contains('is-bare'));
    assert.ok(all(none.screen.el, 'sh-menu__daily')[0].classList.contains('is-hidden'));
  });
});

test('menu: Right from the list reaches the corner, Left from the corner comes back to the selected line', domOpts, async () => {
  await withScreenDom(async (dom) => {
    const { screen } = await menuFixture();
    const items = all(screen.el, 'sh-mi');
    const byId = (id) => items.find((i) => i.dataset.id === id);
    const right = screen.el.fire('keydown', { key: 'ArrowRight', target: byId('practice') });
    assert.equal(dom.document.activeElement, byId('profile'));
    assert.equal(right.defaultPrevented, true);
    byId('practice').fire('pointerenter');
    byId('profile').fire('focus');
    screen.el.fire('keydown', { key: 'ArrowLeft', target: byId('profile') });
    assert.equal(dom.document.activeElement, byId('practice'), 'back to the line the list had');
    const callsign = all(screen.el, 'sh-mid__callsign')[0];
    const caret = screen.el.fire('keydown', { key: 'ArrowLeft', target: callsign });
    assert.equal(caret.defaultPrevented, false, 'the callsign keeps Left / Right for its caret');
    const down = screen.el.fire('keydown', { key: 'ArrowDown', target: byId('practice') });
    assert.equal(down.defaultPrevented, false, 'Up / Down are keys.js\'s, along the list');
  });
});

// Review of phase 1 (2026-11-19): a gamepad was trapped in the code field, Profile was off the
// arrow walk and the lobby opened on Leave room. The behaviour is checked in a real browser by
// tools/nav-check-home-lobby.mjs (keys and the pad's synthetic keydowns) and through keys.js in
// tests/uishell-home-lobby-v3; these pin the mechanisms they rely on.
test('menu keys: the open code field is a stop of the list, Esc (B) leaves it, and Right / Left cross to the corner', () => {
  const src = read('client/src/ui/shell/screenMenu.js');
  assert.doesNotMatch(src, /code\.tabIndex = -1/, 'never out of the walk: a field the arrows cannot leave traps a pad');
  assert.match(src, /h\('nav\.sh-menu__list', \{[^}]*data: \{ nav: 'v' \}/, 'the list is one Up / Down walk');
  assert.match(src, /stops\[at \+ 1\] \|\| null : at > 0 \? stops\[at - 1\] : backToList\(\)/, 'the screen walks the corner: Up from the callsign leaves for the list');
  assert.match(src, /shell\.sound\('hover'\);[\s\S]{0,200}\}, true\);/, 'in the capture phase, so the callsign cannot keep Up / Down');
  assert.match(src, /onEscape\(\) \{[\s\S]{0,120}if \(at === code\)/, 'Esc (B) leaves the code field');
  assert.match(src, /e\.key === 'ArrowRight' && list\.contains\(target\)\) next = profileBtn/, 'Right reaches Profile');
});

test('keys: Tab steps on from a field outside the Tab order, Left / Right step past text fields, views name their first control', () => {
  const src = read('client/src/ui/shell/keys.js');
  assert.match(src, /area\.contains\(active\)\) next = stepFrom\(list, active, e\.shiftKey\)/, 'Tab from a tabindex -1 field goes on in document order');
  assert.match(src, /axis === 'h' \? focusables\(group\)\.filter\(\(x\) => x === el \|\| !ownsCaret\(x\)\)/, 'the Left / Right walk skips text fields');
  assert.match(src, /querySelector\('\[data-nav-first\]'\)/, 'a view may name the control it opens on');
  const lobby = read('client/src/ui/shell/screenLobby.js');
  assert.match(lobby, /if \(b === main\) b\.dataset\.navFirst = ''/, 'the lobby opens on its main action (START, READY or JOIN MATCH), not Leave room');
  assert.match(lobby, /h\('section\.sh-lobby__col\.sh-block', \{[^}]*data: \{ nav: 'v' \}/, 'the room column is one Up / Down walk, Leave room its last line');
});
