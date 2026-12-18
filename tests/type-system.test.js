// The Archivo type system (system C, approved by the owner on 2026-11-20; CONTRACT 10.2 and 10.3):
// one variable family in four roles, routed through the shared tokens. These tests read the sheets
// and the canvas code, so a state no screenshot caught still keeps to the system:
// - every font size in a UI sheet is a role token: the shell's title, item, text and label (48, 16,
//   14, 12), the HUD's hud-l, hud-m, text and label (46, 28, 14, 12, times the HUD size);
// - every family, weight, width, tracking and line height is a token;
// - capitals are condensed (62% for titles and figures, 75% for items and labels), sentences are not;
// - nothing is thinner than 400 except the one thin title the owner asked for, PAUSED;
// - canvas text names Archivo and its width as a keyword (a canvas ignores a percentage).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const css = (rel) => read(rel).replace(/\/\*[\s\S]*?\*\//g, '');
const list = (dir) => readdirSync(new URL(`../${dir}`, import.meta.url)).filter((f) => f.endsWith('.css')).map((f) => `${dir}/${f}`);
const SHELL = [...list('client/src/ui/shell'), ...list('client/src/ui/styles')];
const HUD = list('client/src/ui/hud');

/** Every innermost rule of a sheet: selector and declarations (name -> value; the last one wins). */
function rules(rel) {
  const out = [];
  for (const m of css(rel).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = m[1].trim().replace(/\s+/g, ' ');
    if (selector.startsWith('@') || /^(from|to|\d+%)/.test(selector)) continue;
    const decls = {};
    for (const d of m[2].split(';')) {
      const i = d.indexOf(':');
      if (i < 0) continue;
      decls[d.slice(0, i).trim()] = d.slice(i + 1).trim();
    }
    out.push({ selector, decls });
  }
  return out;
}
/** The declarations of the rule whose selector is exactly `selector`. */
function rule(rel, selector) {
  const found = rules(rel).filter((r) => r.selector === selector);
  assert.ok(found.length, `${rel}: ${selector}`);
  return Object.assign({}, ...found.map((r) => r.decls));
}
const tokenValues = () => {
  const out = {};
  for (const m of css('shared/ui/tokens.css').matchAll(/(--bl-[a-z0-9-]+)\s*:\s*([^;]+);/g)) out[m[1]] = m[2].trim();
  return out;
};

// ------------------------------------------------------------------ tokens ---
test('tokens: the roles of system C, the one family and the three inks', () => {
  const t = tokenValues();
  const want = {
    '--bl-width-title': '62%', '--bl-width-num': '62%', '--bl-width-item': '75%', '--bl-width-text': '100%',
    '--bl-size-title': '48px', '--bl-size-item': '16px', '--bl-size-text': '14px', '--bl-size-label': '12px',
    '--bl-size-hud-l': '46px', '--bl-size-hud-m': '28px',
    '--bl-weight-title': '600', '--bl-weight-item': '600', '--bl-weight-label': '600', '--bl-weight-num': '600',
    '--bl-weight-text': '400', '--bl-weight-strong': '500',
    '--bl-track-title': '0.03em', '--bl-track-item': '0.08em', '--bl-track-label': '0.12em', '--bl-track-text': '0',
    '--bl-leading-title': '1', '--bl-leading-line': '1.2', '--bl-leading-text': '1.45',
    '--bl-color-text': '#eceae6', '--bl-color-text-2': 'rgba(236, 234, 230, 0.72)', '--bl-color-text-3': 'rgba(236, 234, 230, 0.5)',
  };
  for (const [name, value] of Object.entries(want)) assert.equal(t[name], value, name);
  // The one exception: the Pause title, thin (about 200-300), tracked.
  const pause = Number(t['--bl-weight-pause']);
  assert.ok(pause >= 200 && pause <= 300, `--bl-weight-pause ${pause}`);
  assert.ok(Number.parseFloat(t['--bl-track-pause']) > 0.12, 'the thin title is tracked wider than a label');
  for (const name of ['--bl-font-display', '--bl-font-body', '--bl-font-title']) assert.match(t[name], /^'Archivo',/, name);
  // The old scales are gone, so no sheet can reach an ad-hoc size or a thin weight through them.
  for (const name of Object.keys(t)) {
    assert.doesNotMatch(name, /^--bl-(text-(xs|sm|md|lg|\dxl|xl)|tracking-|leading$|weight-(thin|light|regular|medium|semibold|bold)$)/, `${name} is gone`);
  }
});

test('tokens: the shell scales its four sizes with --sh-k; the HUD scales its own with --hud-px, all four together', () => {
  const root = rule('client/src/ui/shell/shell.css', '.sh-root');
  assert.equal(root['--bl-size-title'], 'calc(48px * var(--sh-k))');
  assert.equal(root['--bl-size-item'], 'calc(16px * var(--sh-k))');
  assert.equal(root['--bl-size-text'], 'calc(14px * var(--sh-k))');
  assert.equal(root['--bl-size-label'], 'calc(12px * var(--sh-k))');
  const hud = rule('client/src/ui/hud/hud.css', '.hud-root');
  assert.equal(hud['--bl-size-hud-l'], 'calc(var(--hud-px) * 46)');
  assert.equal(hud['--bl-size-hud-m'], 'calc(var(--hud-px) * 28)');
  // No floor: a floored label in a box shrunk for a phone overlaps its neighbours (the death card at
  // 844 x 390). The HUD size multiplies them, as the type system says; Medium on 1366 x 768 is 12 px.
  assert.equal(hud['--bl-size-text'], 'calc(var(--hud-px) * 14)');
  assert.equal(hud['--bl-size-label'], 'calc(var(--hud-px) * 12)');
  // Both roots: sentences at the normal width (font-stretch inherits; every capitals rule sets its
  // own), and figures tabular everywhere, so a count never shifts as it changes.
  for (const r of [root, hud]) {
    assert.equal(r['font-variant-numeric'], 'tabular-nums');
    assert.match(r['font-family'], /^var\(--bl-font-(body|display)\)$/);
  }
  assert.equal(root['font-stretch'], 'var(--bl-width-text)');
  // The HUD is capitals throughout (its root upper-cases): labels at the item width.
  assert.equal(hud['text-transform'], 'uppercase');
  assert.equal(hud['font-stretch'], 'var(--bl-width-item)');
  // The page itself (layers.css) reads the same tokens.
  const body = rule('shared/ui/layers.css', 'html, body');
  assert.match(body['font-family'], /^var\(--bl-font-body[,)]/);
  assert.match(body['font-size'], /^var\(--bl-size-text[,)]/);
});

// ------------------------------------------------------------- the sheets ---
const SHELL_SIZES = new Set(['var(--bl-size-title)', 'var(--bl-size-item)', 'var(--bl-size-text)', 'var(--bl-size-label)', 'inherit']);
const HUD_SIZES = new Set(['var(--bl-size-hud-l)', 'var(--bl-size-hud-m)', 'var(--bl-size-text)', 'var(--bl-size-label)', 'inherit']);
/** Sizes outside the shell's roles, each for a reason. */
const SIZE_EXCEPTIONS = new Map([
  // Settings > HUD draws the HUD in place at the chosen size: the HUD's own figures at the HUD's own sizes.
  ['client/src/ui/shell/gentle.css .sh-gentle__hud-l', 'var(--bl-size-hud-l)'],
  ['client/src/ui/shell/gentle.css .sh-gentle__hud-m', 'var(--bl-size-hud-m)'],
  // The Debrief's three big numbers (KILLS, DEATHS, SCORE) at the HUD's numeral size: the match's own figures.
  ['client/src/ui/shell/postmatch.css .sh-post__n', 'var(--bl-size-hud-m)'],
  // The Match report's K / D / A, counting up at that same numeral size (9.12).
  ['client/src/ui/shell/report.css .sh-rp__big', 'var(--bl-size-hud-m)'],
  // Its MEDALS tab's rare medals at that numeral size too, in the brass (streaks: the reel's last, rarest words).
  ['client/src/ui/shell/report.css .sh-rp__medal.is-rare', 'var(--bl-size-hud-m)'],
  // The iOS zoom guard (shell.css @media (pointer: coarse)): a focused field under 16 px makes
  // Safari zoom the page, so shell inputs are floored at exactly 16 px on a coarse pointer. A
  // platform floor, not a type role: a role token here would reintroduce the zoom at --sh-k < 1.
  ['client/src/ui/shell/shell.css input, textarea', '16px'],
  // The same iOS zoom guard in the HUD sheet: `.hud-chat__input { font: inherit }` outranks the
  // shell's coarse-pointer rule, so the chat field spells the 16 px floor itself while touch drives
  // the page. A platform floor, not a type role: a role token here would reintroduce the zoom.
  ['client/src/ui/hud/hudPanels.css :root[data-input=\'touch\'] .hud-chat__input', '16px'],
]);
const FAMILIES = new Set(['var(--bl-font-display)', 'var(--bl-font-body)', 'inherit']);
/** Google's own button keeps Google's face (its branding rules). */
const FAMILY_EXCEPTIONS = new Map([['client/src/ui/shell/progress.css', /\.sh-google/]]);
const WEIGHTS = new Set(['title', 'item', 'label', 'num', 'text', 'strong'].map((w) => `var(--bl-weight-${w})`).concat('inherit'));
const TRACKING = new Set(['title', 'item', 'label', 'text'].map((w) => `var(--bl-track-${w})`).concat(['0', 'normal', 'inherit']));
const LEADING = new Set(['title', 'line', 'text'].map((w) => `var(--bl-leading-${w})`).concat(['inherit', 'normal', '0']));
const WIDTHS = new Set(['title', 'num', 'item', 'text'].map((w) => `var(--bl-width-${w})`).concat('inherit'));
/** The one thin title. */
const PAUSE_TITLE = '.sh-pause__title';

for (const [group, sheets, sizes] of [['shell', SHELL, SHELL_SIZES], ['HUD', HUD, HUD_SIZES]]) {
  test(`${group} sheets: every font size is one of the four roles, nothing ad hoc`, () => {
    for (const rel of sheets) {
      for (const { selector, decls } of rules(rel)) {
        const v = decls['font-size'];
        if (v === undefined) continue;
        if (sizes.has(v)) continue;
        const ex = SIZE_EXCEPTIONS.get(`${rel} ${selector}`);
        assert.ok(ex !== undefined && ex === v, `${rel}: ${selector} { font-size: ${v} } is not a role size`);
      }
    }
  });

  test(`${group} sheets: family, weight, width, tracking and line height come from the tokens`, () => {
    for (const rel of sheets) {
      const text = css(rel);
      assert.doesNotMatch(text, /--bl-text-|--bl-tracking-|--bl-leading\)|--bl-weight-(thin|light|regular|medium|semibold|bold)\b|--bl-font-(title|mono)|--hud-(xs|sm|md|lg|xl|2xl|3xl)\b|--hud-track(-wide)?(?![\w-])/, `${rel} reads an old type token`);
      for (const { selector, decls } of rules(rel)) {
        const at = `${rel}: ${selector}`;
        if (decls.font !== undefined) assert.equal(decls.font, 'inherit', `${at}: the font shorthand only inherits`);
        const fam = decls['font-family'];
        if (fam !== undefined && !FAMILIES.has(fam)) assert.ok(FAMILY_EXCEPTIONS.get(rel)?.test(selector), `${at} { font-family: ${fam} }`);
        const w = decls['font-weight'];
        if (w !== undefined) {
          if (w === 'var(--bl-weight-pause)') assert.equal(selector, PAUSE_TITLE, `${at}: only PAUSED is thin`);
          else assert.ok(WEIGHTS.has(w), `${at} { font-weight: ${w} }`);
        }
        const tr = decls['letter-spacing'];
        if (tr !== undefined) {
          if (tr === 'var(--bl-track-pause)') assert.equal(selector, PAUSE_TITLE, `${at}: only PAUSED is tracked that wide`);
          else assert.ok(TRACKING.has(tr), `${at} { letter-spacing: ${tr} }`);
        }
        const lh = decls['line-height'];
        if (lh !== undefined) assert.ok(LEADING.has(lh), `${at} { line-height: ${lh} }`);
        const st = decls['font-stretch'];
        if (st !== undefined) assert.ok(WIDTHS.has(st), `${at} { font-stretch: ${st} }`);
      }
    }
  });

  test(`${group} sheets: capitals are condensed, and each size keeps its role's width`, () => {
    for (const rel of sheets) {
      for (const { selector, decls } of rules(rel)) {
        const at = `${rel}: ${selector}`;
        const st = decls['font-stretch'];
        if (decls['text-transform'] === 'uppercase') assert.ok(st && st !== 'var(--bl-width-text)', `${at}: capitals set a condensed width`);
        if (decls['text-transform'] === 'none' && st !== undefined) assert.equal(st, 'var(--bl-width-text)', `${at}: a sentence is at the normal width`);
        const size = decls['font-size'];
        if (size === 'var(--bl-size-title)' && selector !== PAUSE_TITLE) assert.ok(st === 'var(--bl-width-title)' || st === 'var(--bl-width-num)', `${at}: a title (or a title-sized figure) is at 62%`);
        if (size === 'var(--bl-size-hud-l)' || size === 'var(--bl-size-hud-m)') assert.equal(st, 'var(--bl-width-num)', `${at}: a HUD figure is at 62%`);
      }
    }
  });
}

test('the one thin title: PAUSED, light and tracked, and nothing else under 400', () => {
  const title = rule('client/src/ui/shell/pause.css', PAUSE_TITLE);
  assert.equal(title['font-weight'], 'var(--bl-weight-pause)');
  assert.equal(title['letter-spacing'], 'var(--bl-track-pause)');
  assert.equal(title['font-size'], 'var(--bl-size-title)');
  assert.equal(title['font-stretch'], 'var(--bl-width-item)', 'condensed, a step wider than the bold titles so the light strokes hold');
  assert.equal(title['text-transform'], 'uppercase');
  // Every other weight in every UI sheet resolves to 400 or more.
  const t = tokenValues();
  for (const rel of [...SHELL, ...HUD]) {
    for (const { selector, decls } of rules(rel)) {
      const w = decls['font-weight'];
      if (w === undefined || w === 'inherit' || selector === PAUSE_TITLE) continue;
      const value = Number(t[w.slice(4, -1)]);
      assert.ok(value >= 400, `${rel}: ${selector} weighs ${value}`);
    }
  }
});

// ----------------------------------------------------------- the HUD inks ---
test('the HUD and the Pause read the three inks from the tokens: no fourth strength', () => {
  const hud = rule('client/src/ui/hud/hud.css', '.hud-root');
  assert.equal(hud['--hud-text'], 'var(--bl-color-text)');
  assert.equal(hud['--hud-text-2'], 'var(--bl-color-text-2)');
  assert.equal(hud['--hud-text-3'], 'var(--bl-color-text-3)');
  for (const rel of HUD) assert.doesNotMatch(css(rel), /--hud-text-4/, rel);
  const pause = rule('client/src/ui/shell/pause.css', '.sh-modal.sh-modal--pause');
  assert.equal(pause['--sh-pause-ink'], 'var(--bl-color-text)');
  assert.equal(pause['--sh-pause-ink-2'], 'var(--bl-color-text-2)');
  assert.equal(pause['--sh-pause-ink-3'], 'var(--bl-color-text-3)');
});

test('a key on a button: dark on a white primary plate, the hint ink on a page foot', () => {
  // A white primary (a small dialog's, the loadout's Done) needs a dark key. A page (Settings,
  // Controls, Profile) strips its foot buttons to bare key hints on the dark page, "[Esc] DONE" in
  // light ink: there a more specific rule gives the key back the hint ink.
  const sheet = rules('client/src/ui/shell/shell.css');
  const decls = (selector) => Object.assign({}, ...sheet.filter((r) => r.selector.split(',').map((s) => s.trim()).includes(selector)).map((r) => r.decls));
  const classes = (selector) => (selector.match(/\.[\w-]+/g) || []).length;
  const DARK = '.sh-modal .bl-btn--primary > .bl-kbd';
  const PAGE = '.sh-dialog--page .sh-dialog__foot .bl-btn--primary > .bl-kbd';
  assert.equal(decls(DARK).color, 'var(--bl-color-cta-ink)', 'the white primary darkens its key');
  assert.equal(decls(PAGE).color, 'var(--bl-color-text-dim)', "on a page's bare foot the key is the hint ink");
  assert.equal(decls(PAGE).opacity, '1');
  assert.ok(classes(PAGE) > classes(DARK), 'the page rule outranks the plate rule');
  for (const r of sheet.filter((x) => /\.bl-kbd\b/.test(x.selector) && x.decls.color === 'var(--bl-color-cta-ink)')) {
    for (const s of r.selector.split(',')) assert.ok(classes(s.trim()) < classes(PAGE), `${s.trim()} must not outrank the page rule`);
  }
  assert.equal(decls('.sh-modal .bl-btn > .bl-kbd').color, 'var(--bl-color-text-dim)', 'a key on any other button is the hint ink');
});

// ------------------------------------------------------------ canvas text ---
test('canvas text bakes in Archivo at a condensed width named by keyword', async () => {
  // Name tags and the world's decal lettering: drive the real draw on a fake canvas and read the font
  // it sets (face, weight and the keyword width: a percentage would make the assignment a no-op).
  const { createNameTags, TAG_STYLES } = await import('../client/src/entities/nameTags.js');
  const { createDecalAtlas } = await import('../client/src/world/decalAtlas.js');
  const fonts = [];
  const prev = globalThis.document;
  globalThis.document = {
    createElement: () => ({
      width: 0,
      height: 0,
      getContext: () => new Proxy({}, {
        get: (t, p) => (p === 'measureText' ? () => ({ width: 120 }) : p in t ? t[p] : () => {}),
        set: (t, p, v) => {
          if (p === 'font') fonts.push(v);
          t[p] = v;
          return true;
        },
      }),
    }),
  };
  try {
    // Name tags: capitals at the item width, at the style's own size, for a match and for Training.
    for (const [practice, style] of [[false, TAG_STYLES.friendly], [true, TAG_STYLES.practice]]) {
      fonts.length = 0;
      const tags = createNameTags({ practice });
      tags.create().set('Knife 1', true);
      assert.deepEqual(fonts, [`600 condensed ${style.textPx}px "Archivo", "Arial Narrow", sans-serif`]);
      tags.dispose();
    }
    // The world's own lettering keeps its face (world art, not UI).
    fonts.length = 0;
    const atlas = createDecalAtlas({ size: 512, anisotropy: 1 });
    atlas.textAspect('POST', 'stencil');
    atlas.textAspect('POST', 'spray');
    assert.match(fonts[0], /^700 [\d.]+px "Barlow Condensed", "Arial Narrow", "Liberation Sans Narrow", Arial, sans-serif$/);
    assert.match(fonts[1], /^italic 700 [\d.]+px "Barlow Condensed",/);
  } finally {
    if (prev === undefined) delete globalThis.document;
    else globalThis.document = prev;
  }
  // The compass and the minimap read the capitals face from the token. Kept as
  // pins (the widgets bake inside closures; the resolved
  // face and ink of the two HUD canvases are driven on the fake DOM in uishell-redesign): this keeps
  // the token name and the keyword width in both.
  for (const [rel, token] of [['client/src/ui/hud/compass.js', 'cssVar(hud.root, \'--bl-font-display\''], ['client/src/ui/hud/minimap.js', 'cssVar(hud.root, \'--bl-font-display\'']]) {
    const js = read(rel);
    assert.ok(js.includes(token), `${rel} reads --bl-font-display`);
    assert.doesNotMatch(js, /Barlow|Saira/, rel);
    for (const m of js.matchAll(/\.font = `([^`]+)`/g)) assert.match(m[1], /\b(extra-)?condensed\b/, `${rel}: ${m[1]} names its width`);
    // A percentage in a canvas font string makes the whole assignment a no-op.
    assert.doesNotMatch(js, /\.font = `[^`]*\d%/, rel);
  }
});

test('the boot splash needs no font for its mark (inline SVG from the logo slot); its few words are Archivo', () => {
  // Kept as a pin: static inline CSS in the page shell — it paints before any script and Node has no
  // CSS engine to compute it, so the source is the only thing a unit test can assert.
  const html = read('client/index.html');
  const style = html.match(/<style>([\s\S]*?)<\/style>/)[1];
  assert.doesNotMatch(style, /Barlow|Saira/);
  assert.match(style, /#boot-splash \{[^}]*font-family: 'Archivo', 'Arial Narrow', sans-serif;/);
  assert.match(html, /<div class="boot-mark" id="boot-mark" aria-hidden="true"><!--brand:logo-mark--><\/div>/);
  assert.match(style, /#boot-splash \.boot-fail p \{[^}]*font-stretch: 75%;[^}]*font-weight: 600;/, 'the failure line is an item: condensed 600 capitals');
});
