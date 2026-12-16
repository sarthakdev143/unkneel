// firstrun-1 (2026-11-26): what a newcomer saw cut off in CrazyGames' 907 x 510 frame and at 1280 x 720.
// The sheets are read with their @media blocks for a given window (a small evaluator: width, height,
// orientation), so each rule is checked at the sizes it is for; the browser run (pixel check) is the
// harness's. Compact windows are CONTRACT 9.12's: 540 px tall or less and 760 wide or more.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const sheet = (path) => readFileSync(new URL(`../client/src/ui/${path}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** Does a media query list hold for a window of w x h (orientation, min/max width and height)? */
function mediaHolds(query, w, h) {
  return query.split(',').some((part) => {
    const feats = [...part.matchAll(/\(([a-z-]+):\s*([a-z0-9.]+)\)/g)];
    if (feats.length === 0) return true;
    return feats.every(([, name, raw]) => {
      const v = parseFloat(raw);
      if (name === 'orientation') return raw === (w >= h ? 'landscape' : 'portrait');
      if (name === 'max-height') return h <= v;
      if (name === 'min-height') return h >= v;
      if (name === 'max-width') return w <= v;
      if (name === 'min-width') return w >= v;
      return false;
    });
  });
}

/** Every rule of a sheet as {selectors, decls, media}, in order (one level of @media). */
function rules(text) {
  const out = [];
  let i = 0;
  const block = (from) => {
    let depth = 0;
    for (let j = from; j < text.length; j++) {
      if (text[j] === '{') depth++;
      else if (text[j] === '}' && --depth === 0) return j;
    }
    return text.length;
  };
  const flat = (body, media) => {
    for (const m of body.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const decls = new Map();
      for (const d of m[2].split(';')) {
        const at = d.indexOf(':');
        if (at > 0) decls.set(d.slice(0, at).trim(), d.slice(at + 1).trim());
      }
      out.push({ selectors: m[1].split(',').map((s) => s.trim()), decls, media });
    }
  };
  while (i < text.length) {
    const open = text.indexOf('{', i);
    if (open < 0) break;
    const head = text.slice(i, open).trim();
    if (head.startsWith('@media')) {
      const end = block(open);
      flat(text.slice(open + 1, end), head.slice(6).trim());
      i = end + 1;
    } else if (head.startsWith('@')) {
      i = block(open) + 1;
    } else {
      const close = text.indexOf('}', open);
      flat(text.slice(i, close + 1), '');
      i = close + 1;
    }
  }
  return out;
}

/** The last value of `prop` for a selector exactly as written, in a w x h window. */
function valueAt(text, selector, prop, w, h) {
  let v;
  for (const r of rules(text)) {
    if (r.media && !mediaHolds(r.media, w, h)) continue;
    if (r.selectors.includes(selector) && r.decls.has(prop)) v = r.decls.get(prop);
  }
  return v;
}
/** calc(N * var(--u)) and plain px as numbers (the shell's --u is 1 px at these sizes). */
const px = (v) => {
  if (v === undefined) return NaN;
  const m = /^calc\((-?[\d.]+) \* var\(--u\)\)$/.exec(v) || /^(-?[\d.]+)px$/.exec(v);
  return m ? Number(m[1]) : NaN;
};

const FRAMES = [[907, 510], [821, 462]];
/** The compact rule's edge (540 px tall) and the Settings rule's (about 560). */
const DEBRIEF_FRAMES = [...FRAMES, [960, 540]];
const SETTINGS_FRAMES = [...FRAMES, [960, 556]];

test('Debrief, compact: PLAY AGAIN, SCOREBOARD and MAIN MENU beside the result, so all three are above the fold; the XP bar stays in the result\'s column', () => {
  const post = sheet('shell/postmatch.css');
  for (const [w, h] of DEBRIEF_FRAMES) {
    assert.equal(valueAt(post, '.sh-post__col', 'display', w, h), 'grid', `${w} x ${h}: two columns`);
    assert.equal(valueAt(post, '.sh-post__menu', 'grid-column', w, h), '2', `${w} x ${h}: the buttons in the right one`);
    assert.equal(valueAt(post, '.sh-post__col > :not(.sh-post__menu)', 'grid-column', w, h), '1', `${w} x ${h}: the result, the XP bar and the lines in the left one`);
  }
  // A phone on its side keeps it; a desktop window keeps the column and the report beside it.
  assert.equal(valueAt(post, '.sh-post__menu', 'grid-column', 844, 390), '2');
  assert.equal(valueAt(post, '.sh-post__menu', 'grid-column', 1280, 720), undefined);
  assert.equal(valueAt(post, '.sh-post__menu', 'grid-column', 907, 600), undefined, 'a taller narrow window: one column, as before');
  // The report sheet follows the same windows (its tables under the buttons, in the flow).
  const report = sheet('shell/report.css');
  assert.ok(rules(report).some((r) => r.media && mediaHolds(r.media, 907, 510) && !mediaHolds(r.media, 1280, 720)), 'report.css has the compact window too');
});

test('Settings, under about 560 px of height: every category is visible without scrolling (907 x 510, 821 x 462)', () => {
  const g = sheet('shell/gentle.css');
  for (const [w, h] of SETTINGS_FRAMES) {
    const top = px(valueAt(g, '.sh-gentle', 'top', w, h));
    const bottom = px(valueAt(g, '.sh-gentle', 'bottom', w, h));
    const item = px(valueAt(g, '.sh-gentle__item', 'height', w, h));
    const titleGap = px(valueAt(g, '.sh-gentle__title', 'margin-top', w, h)) || px(/^(calc\([^)]*\)\)|[\d.]+px)/.exec(valueAt(g, '.sh-gentle__title', 'margin', w, h) || '')?.[1]);
    const bodyGap = px(valueAt(g, '.sh-gentle__body', 'margin-top', w, h));
    const menuPad = px(valueAt(g, '.sh-gentle__menu', 'padding-top', w, h));
    for (const [name, v] of Object.entries({ top, bottom, item, titleGap, bodyGap, menuPad })) assert.ok(Number.isFinite(v), `${w} x ${h}: ${name}`);
    // The kicker (14) and the title (48 at the title's leading, about 1) over the list; seven rows.
    const sevenEnd = top + 14 + titleGap + 48 + bodyGap + menuPad + 7 * item;
    assert.ok(sevenEnd <= h - bottom, `${w} x ${h}: the seventh category ends at ${sevenEnd}, the column at ${h - bottom}`);
  }
  // A desktop window keeps its air.
  assert.equal(px(valueAt(g, '.sh-gentle__item', 'height', 1280, 720)), 44);
});

test('Settings and Controls on a short screen (max-height: 560px): targets keep their floor (44 u rows, 36 u quiet), a name wraps instead of an ellipsis, and the scroll takes the difference; desktop is unchanged', () => {
  const g = sheet('shell/gentle.css');
  for (const [w, h] of [[907, 510], [821, 462], [844, 390]]) {
    assert.equal(px(valueAt(g, '.sh-gentle__item', 'height', w, h)), 44, `${w} x ${h}: a category line`);
    assert.equal(px(valueAt(g, '.sh-gentle__item--quiet', 'height', w, h)), 36, `${w} x ${h}: a quiet line`);
    assert.equal(px(valueAt(g, '.sh-gentle__line', 'min-height', w, h)), 44, `${w} x ${h}: a row`);
    assert.equal(px(valueAt(g, '.sh-gentle__row--key .sh-gentle__line', 'min-height', w, h)), 44, `${w} x ${h}: a key row`);
    // A label wraps rather than cutting the setting's name; the brass tick is centred in the taller row.
    assert.equal(valueAt(g, '.sh-gentle__label', 'white-space', w, h), 'normal', `${w} x ${h}: the label wraps`);
    assert.equal(valueAt(g, '.sh-gentle__label', 'text-overflow', w, h), 'clip', `${w} x ${h}: no ellipsis`);
    assert.equal(valueAt(g, '.sh-gentle__label', 'overflow', w, h), 'visible', `${w} x ${h}: nothing cut`);
    assert.equal(valueAt(g, '.sh-gentle__title', 'white-space', w, h), 'normal', `${w} x ${h}: a long title wraps`);
    assert.equal(px(valueAt(g, '.sh-gentle__row::before', 'top', w, h)), 11, `${w} x ${h}: the tick is centred in the 44 u row`);
    assert.equal(px(valueAt(g, '.sh-gentle__row--key::before', 'top', w, h)), 11, `${w} x ${h}: the key row's tick`);
    // The levels' own scroll containers take what the taller lines push out (the Settings menu level,
    // and the rows' window in both panels).
    assert.equal(valueAt(g, '.sh-gentle__win', 'overflow-y', w, h), 'auto', `${w} x ${h}: the rows scroll`);
    assert.equal(valueAt(g, '.sh-gentle__level--scroll', 'overflow-y', w, h), 'auto', `${w} x ${h}: the menu scrolls`);
  }
  // Desktop keeps the approved layout: 44 u categories, 46 u rows, a nowrap label, title never wrapped.
  assert.equal(px(valueAt(g, '.sh-gentle__line', 'min-height', 1280, 720)), 46);
  assert.equal(valueAt(g, '.sh-gentle__label', 'white-space', 1280, 720), 'nowrap');
  assert.equal(valueAt(g, '.sh-gentle__label', 'text-overflow', 1280, 720), 'ellipsis');
  assert.equal(valueAt(g, '.sh-gentle__title', 'white-space', 1280, 720), 'nowrap');
});

test('Loadout at 1280 x 720: the sidearm and tactical cards are a fifth of the row (ALWAYS, which is no choice, takes one), so "Revolver" and "Smoke Grenade" are never cut; short windows keep their one column', () => {
  const l = sheet('shell/loadout.css');
  // Measured (the harness's clip run, firstrun-1): at a sixth of the row "Revolver" needed 80 px of 78 and
  // "Smoke Grenade" 129 of 116; at a fifth nothing on the board is cut from 1180 px wide up.
  assert.equal(valueAt(l, '.sh-arsenal__row--second', 'grid-template-columns', 1280, 720), 'repeat(6, minmax(0, 1fr))');
  assert.equal(valueAt(l, ".sh-arsenal__group[data-group='always']", 'grid-column', 1280, 720), 'span 1');
  assert.equal(valueAt(l, '.sh-arsenal__group', 'grid-column', 1280, 720), 'span 2', 'Sidearm and Tactical two fifths each');
  for (const [w, h] of [[907, 510], [700, 800]]) assert.equal(valueAt(l, '.sh-arsenal__row--second', 'grid-template-columns', w, h), 'minmax(0, 1fr)', `${w} x ${h}: one column, as before`);
});

test('Debrief scoreboard at 1280 x 720: the two teams side by side as approved, a name column a 16-character name fits, and the player\'s own name never cut', () => {
  const r = sheet('shell/report.css');
  const post = sheet('shell/postmatch.css');
  assert.equal(valueAt(r, '.sh-rp__boards.is-teams', 'grid-template-columns', 1280, 720), 'minmax(0, 1fr) minmax(0, 1fr)', 'side by side');
  assert.equal(valueAt(r, '.sh-rp__boards.is-teams', 'grid-template-columns', 907, 510), 'minmax(0, 1fr)', 'a compact window stacks them, as before');
  // The name column, from the sheets: the report's width at 1280 (the column's edge at 580, the screen's
  // edge 72), its padding, the gap between the teams, then the five figures and their gaps.
  assert.equal(valueAt(post, '.sh-post__report', 'right', 1280, 720), 'var(--sh-v-edge)');
  assert.equal(valueAt(post, '.sh-post', '--sh-v-edge', 1280, 720), 'calc(72 * var(--u))');
  const report = 1280 - px(valueAt(post, '.sh-post__report', 'left', 1280, 720)) - 72;
  const pad = 2 * px(/calc\(\d+ \* var\(--u\)\) (calc\(\d+ \* var\(--u\)\))/.exec(valueAt(r, '.sh-rp', 'padding', 1280, 720))[1]);
  const gap = px(valueAt(r, '.sh-rp__boards', 'gap', 1280, 720).split(/ (?=calc)/)[1]);
  const board = (report - pad - gap) / 2;
  const cols = valueAt(r, '.sh-pb__row', 'grid-template-columns', 1280, 720).match(/calc\(\d+ \* var\(--u\)\)/g).map(px);
  const colGap = px(valueAt(r, '.sh-pb__row', 'column-gap', 1280, 720));
  const name = board - cols.reduce((a, b) => a + b, 0) - cols.length * colGap;
  // Measured in the browser (the harness's boardtry run): "Lieutenant_Kowal" 128 px, "Operator-4287" 107.
  assert.ok(name >= 128, `the name column is ${name} px`);
  // The own row: its name is never cut (it wraps rather; the YOU mark goes under it when they do not fit
  // on one line), and that row grows, over the dense board's fixed height too.
  assert.equal(valueAt(r, '.sh-pb__row.is-you .sh-pb__player', 'overflow-wrap', 1280, 720), 'anywhere');
  assert.equal(valueAt(r, '.sh-pb__row.is-you .sh-pb__player', 'white-space', 1280, 720), 'normal');
  assert.equal(valueAt(r, '.sh-pb__row.is-you .sh-pb__who', 'flex-wrap', 1280, 720), 'wrap');
  const rs = rules(r);
  const dense = rs.findIndex((x) => x.selectors.includes('.sh-rp__boards.is-dense .sh-pb__row'));
  const grow = rs.findIndex((x) => x.selectors.includes('.sh-rp__boards .sh-pb__row.is-you') && x.decls.get('height') === 'auto');
  assert.ok(grow > dense && dense >= 0, 'the own row\'s height: auto comes after the dense board\'s');
});
