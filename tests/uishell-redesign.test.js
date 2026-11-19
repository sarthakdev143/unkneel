// The premium redesign, phase 1 (direction 3, "console premium"): the foundation every screen
// stands on. Saira Semi Condensed for display next to Barlow, the graphite palette with one teal
// accent, solid rounded plates (no glass), and the shared primitives the menu and the lobby are
// built from: plate, art card, chip, key cap, the white primary action, the cycler (‹ ›), the
// dashed slot and the section heading.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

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
test('fonts: Saira Semi Condensed 400 to 700 (latin) is self-hosted beside Barlow, with its licence', () => {
  const fonts = css('client/src/ui/fonts.css');
  const faces = [...fonts.matchAll(/@font-face\s*\{([^}]*)\}/g)].map((m) => m[1]);
  const saira = faces.filter((f) => /font-family:\s*'Saira Semi Condensed'/.test(f));
  assert.deepEqual(saira.map((f) => Number(f.match(/font-weight:\s*(\d+)/)[1])).sort(), [400, 500, 600, 700]);
  for (const face of saira) {
    const url = face.match(/url\(([^)]+)\)\s*format\('woff2'\)/);
    assert.ok(url, 'woff2 only');
    assert.match(face, /font-display:\s*swap/);
    assert.match(face, /unicode-range:/, 'latin only: a callsign outside it falls back to Barlow, which has the subsets');
    const file = new URL(url[1], new URL('../client/src/ui/fonts.css', import.meta.url));
    assert.ok(existsSync(file), `${url[1]} is in the repo`);
    assert.equal(readFileSync(file).subarray(0, 4).toString('latin1'), 'wOF2');
  }
  // Barlow stays: the body face, the HUD and every canvas label still use it.
  assert.ok(faces.some((f) => /font-family:\s*'Barlow'/.test(f) && /font-weight:\s*600/.test(f)));
  assert.ok(faces.some((f) => /font-family:\s*'Barlow Condensed'/.test(f) && /font-weight:\s*700/.test(f)));
  const licence = read('client/src/ui/fonts/OFL-saira-semi-condensed.txt');
  assert.match(licence, /SIL OPEN FONT LICENSE Version 1\.1/);
  assert.match(licence, /The Saira Project Authors/);
});

test('fonts: the entry and the viewer wait for the display faces the first screen opens with', () => {
  for (const file of ['client/src/main.js', 'client/dev/viewer.js']) {
    const src = read(file);
    for (const w of [600, 700]) assert.ok(src.includes(`'${w} 16px "Saira Semi Condensed"'`), `${file} awaits Saira ${w}`);
    assert.ok(src.includes(`'600 16px "Barlow"'`), `${file} still awaits Barlow`);
  }
});

// ----------------------------------------------------------------- tokens ---
test('tokens: the graphite palette, its text levels and the one teal accent', () => {
  const t = tokens();
  const want = {
    '--bl-color-bg': '#0e1013',
    '--bl-color-tile': '#171a1f',
    '--bl-color-tile-2': '#20242a',
    '--bl-color-tile-3': '#2a2f37',
    '--bl-color-line': 'rgba(255, 255, 255, 0.1)',
    '--bl-color-text': '#f6f7f8',
    '--bl-color-text-2': '#bfc5cc',
    '--bl-color-text-3': '#a3a9b1',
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
  assert.match(t['--bl-font-display'], /^'Saira Semi Condensed', 'Barlow Condensed'/);
  assert.match(t['--bl-font-body'], /^'Barlow'/, 'Barlow stays the body face');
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
