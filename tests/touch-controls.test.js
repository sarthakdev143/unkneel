import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sheetAt, rulesAt } from './support/cssCascade.js';
import { createFakeDom } from './support/fakeDom.js';
import { createTouchControls } from '../client/src/input/touchControls.js';
import { createInput } from '../client/src/core/input.js';
import { createEventBus, EV } from '../shared/events.js';
import { BUTTON } from '../shared/constants.js';
import { hudScaleFor, HUD_TOUCH_MIN_SCALE } from '../shared/hudSize.js';
import { parseSheet, computed } from './support/cssCascade.js';

const touchCss = sheetAt(new URL('../client/src/ui/hud/hudTouch.css', import.meta.url));
const mobileCss = sheetAt(new URL('../client/src/ui/shell/mobile.css', import.meta.url));

// Declaration pins that a built element's cascaded value can judge are driven through the harness
// element + cssCascade (the DS339 hud-widgets / DS344 living-plate pattern): the element must stand
// in its real ancestors and state for the value to read. What stays a pin says so where it stands:
// @media blocks and :root[data-input] / :has / ::after rules the cascade helper never matches,
// a declaration whose value duplicates the base rule's (deleting the named rule cannot change the
// cascaded value, so no cascade read can judge it), and the CONTRACT wording census.
/** Parsed base rules of hudTouch.css (@media blocks left out, as the helper documents). */
const touchRules = parseSheet(touchCss);
/** hudVitals.css then hudTouch.css, the load order hud/index.js imports them in (the weapon panel's override). */
const weaponRules = [...rulesAt(new URL('../client/src/ui/hud/hudVitals.css', import.meta.url)), ...touchRules];

/** Ancestor chain (hud root first) of a fake-DOM node, as cssCascade nodes. */
function chainOf(el) {
  const chain = [];
  for (let n = el; n; n = n.parentElement) {
    chain.unshift({ tag: n.tagName, classes: (n._class || n.className || '').split(/\s+/).filter(Boolean) });
    if (n.classList?.contains('hud-root')) break;
  }
  return chain;
}

/** The cascaded value of `prop` on a harness element, from the real sheets. */
const cssOn = (rules, el, prop) => computed(rules, chainOf(el), prop);

/** The first built button carrying the `hud-touch__button--<name>` modifier class. */
const byModifier = (buttons, name) => buttons.find((b) => b.classList.contains(`hud-touch__button--${name}`));
// The touch sheet split at its media queries (one nesting level is all it uses): `baseCss` is what
// a landscape screen gets, `portraitCss` the rules inside an orientation: portrait block without
// a width cap, `narrowCss` the short-portrait (max-width: 359px) block, `heldCss` base + portrait
// as a held 390 x 844 screen resolves them, and `shortCss` those plus the narrow block as a
// 320 x 568 held screen does.
const MEDIA = /@media([^{]*)\{((?:[^{}]*\{[^{}]*\})*[^{}]*)\}/g;
const mediaBlocks = [...touchCss.matchAll(MEDIA)].map(([, condition, body]) => ({ condition: condition.trim(), body }));
const baseCss = touchCss.replace(MEDIA, '');
const portraitCss = mediaBlocks
  .filter((block) => /orientation:\s*portrait/.test(block.condition) && !/max-width/.test(block.condition))
  .map((block) => block.body).join('\n');
const narrowCss = mediaBlocks
  .filter((block) => /orientation:\s*portrait/.test(block.condition) && /max-width:\s*359px/.test(block.condition))
  .map((block) => block.body).join('\n');
const heldCss = `${baseCss}\n${portraitCss}`;
const shortCss = `${heldCss}\n${narrowCss}`;

function all(node, predicate, out = []) {
  if (predicate(node)) out.push(node);
  for (const child of node.children || []) if (child.nodeType === 1) all(child, predicate, out);
  return out;
}

function setup() {
  const previousDocument = globalThis.document;
  const previousWindow = globalThis.window;
  const dom = createFakeDom();
  const calls = { buttons: [], looks: [] };
  globalThis.document = dom.document;
  globalThis.window = {
    innerWidth: 844,
    innerHeight: 390,
    addEventListener() {},
    removeEventListener() {},
  };
  const hud = {
    root: dom.document.createElement('div'),
    ctx: {
      dom: {},
      app: { getState: () => 'live' },
      settings: { get: (key) => ({ touchButtonSize: 56, touchButtonOpacity: 0.72 })[key] },
      input: {
        isTouchEnabled: () => true,
        getMode: () => 'game',
        setTouchButton: (...args) => calls.buttons.push(args),
        addTouchLook: (...args) => calls.looks.push(args),
      },
    },
  };
  const controls = createTouchControls(hud);
  controls.update();
  const root = all(hud.root, (node) => node.classList?.contains('hud-touch'))[0];
  const buttons = all(root, (node) => node.tagName === 'BUTTON');
  for (const button of buttons) button.closest = (selector) => selector === '[data-touch-action]' ? button : null;
  return {
    dom, calls, controls, root, buttons, hud,
    close() {
      controls.dispose();
      if (previousDocument === undefined) delete globalThis.document;
      else globalThis.document = previousDocument;
      if (previousWindow === undefined) delete globalThis.window;
      else globalThis.window = previousWindow;
    },
  };
}

function buttonFor(buttons, action, position) {
  return buttons.find((button) => button.getAttribute('data-touch-action') === action &&
    (!position || button.classList.contains(`hud-touch__button--${position}`)));
}

function rule(name, css = baseCss) {
  // Every rule whose selector list names this button exactly (the equipment column shares
  // one size rule, then each button has its own placement rule): merge them in source order.
  const want = `.hud-touch__button--${name}`;
  const mine = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)]
    .filter(([, selector]) => selector.split(',').some((part) => part.trim().endsWith(want)));
  assert.ok(mine.length, `missing touch layout rule for ${name}`);
  const out = {};
  for (const [, , body] of mine) {
    for (const [, key, value] of body.matchAll(/([\w-]+)\s*:\s*([^;]+);/g)) out[key] = value.trim();
  }
  return out;
}

/** Split `text` at the characters in `ops` that sit at parenthesis depth 0, keeping each operator. */
function cssTerms(text, ops) {
  const out = [];
  let depth = 0;
  let start = 0;
  let op = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    else if (depth === 0 && ops.includes(ch)) {
      out.push({ op, text: text.slice(start, i).trim() });
      op = ch;
      start = i + 1;
    }
  }
  out.push({ op, text: text.slice(start).trim() });
  return out;
}

/**
 * One CSS length from the sheet evaluated at a viewport (`total` px along its axis) and a size
 * setting's `--touch-scale`: px and %, min()/max(), and calc() over +, - and * with
 * `var(--touch-scale, 1)`. Only the forms the sheet writes are understood; anything else throws,
 * so a new form cannot pass the geometry test silently.
 */
function cssPx(value, total, scale, vars = {}) {
  const v = value.trim();
  const token = v.match(/^var\((--[\w-]+)\)$/);
  if (token && token[1] in vars) return vars[token[1]];
  const number = (text) => {
    if (/^var\(--touch-scale,\s*1\)$/.test(text)) return scale;
    if (/^-?[\d.]+$/.test(text.trim())) return Number(text);
    return cssPx(text, total, scale, vars);
  };
  const fn = v.match(/^(min|max)\((.*)\)$/);
  if (fn) return Math[fn[1]](...cssTerms(fn[2], ',').map((term) => cssPx(term.text, total, scale, vars)));
  const calc = v.match(/^calc\((.*)\)$/);
  if (calc) {
    let sum = 0;
    for (const term of cssTerms(calc[1], '+-')) {
      sum += (term.op === '-' ? -1 : 1) * cssTerms(term.text, '*').reduce((acc, t) => acc * number(t.text), 1);
    }
    return sum;
  }
  const percent = v.match(/^(-?[\d.]+)%$/);
  if (percent) return (Number(percent[1]) / 100) * total;
  const px = v.match(/^(-?[\d.]+)px$/);
  if (px) return Number(px[1]);
  throw new Error(`hudTouch.css length not understood by the geometry test: ${value}`);
}

/**
 * The HUD's own lengths at a viewport and HUD size setting (1 Medium, 1.2 Large): --hud-px is
 * --hud-k times --hud-size (hud.css), where --hud-k is the rounded hudScaleFor() the coarse
 * pointer floor gives, and --hud-m is 28 of it.
 */
function varsFor(viewport, hudSize = 1) {
  const hudPx = hudScaleFor(viewport.w, viewport.h, HUD_TOUCH_MIN_SCALE) * hudSize;
  return { '--hud-px': hudPx, '--hud-m': 28 * hudPx };
}

/** A touch target's centre and radii where the sheet places it, at a viewport and size setting. */
function placed(name, { w, h, scale, vars, hudSize = 1 }, css = baseCss) {
  if (!vars) vars = varsFor({ w, h }, hudSize);
  const spec = rule(name, css);
  // A rule that spells `scale: 1` draws at its width; every other button carries the base
  // `scale: var(--touch-scale)`.
  const own = spec.scale === '1' ? 1 : scale;
  const diameter = cssPx(spec.width, w, scale, vars) * own;
  return { x: cssPx(spec.left, w, scale, vars), y: cssPx(spec.top, h, scale, vars), diameter, radius: diameter / 2 };
}

const centreGap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

test('mobile touch controls use icon buttons, two FIRE targets, and one hit area per weapon card', () => {
  const h = setup();
  try {
    assert.equal(h.buttons.filter((button) => button.getAttribute('data-touch-action') === 'fire').length, 2);
    assert.equal(h.buttons.filter((button) => button.getAttribute('data-touch-action') === 'swap').length, 0, 'no single swap target any more');
    assert.deepEqual(
      h.buttons.filter((b) => b.classList.contains('hud-touch__button--weapon-slot')).map((b) => b.getAttribute('data-touch-action')),
      ['weapon1', 'weapon2', 'weapon3'],
      'three slot targets, through the weapon1/2/3 actions',
    );
    const label = (action) => h.buttons.find((b) => b.getAttribute('data-touch-action') === action)?.getAttribute('aria-label');
    assert.deepEqual([label('lethal'), label('tactical')], ['Frag', 'Tactical']);
    for (const button of h.buttons) {
      // The portrait cover's "Play anyway" is a text button by design (it draws words, on the
      // cover only); every in-match control is icon-only, labels not drawn over the view.
      const isAnyway = button.classList.contains('hud-touch__rotate-anyway');
      if (isAnyway) assert.equal(button.textContent, 'Play anyway');
      else assert.equal(button.textContent, '', 'button labels are not drawn over the view');
      if (!isAnyway) assert.ok(button.getAttribute('aria-label'), 'controls keep accessible names');
      // The loadout's words (CONTRACT 9.12 glossary): the Frag and the Tactical, never "grenade" kinds.
      assert.doesNotMatch(button.getAttribute('aria-label') || '', /grenade/i);
      if (!isAnyway && !button.classList.contains('hud-touch__button--weapon-slot')) {
        // The slot targets are invisible hit areas over weapon cards that draw their own glyphs.
        assert.ok(button.children.some((child) => child.tagName === 'SVG'), `${button.getAttribute('aria-label')} has an inline icon`);
      }
    }
    assert.ok(buttonFor(h.buttons, 'weapon2', 'weapon-slot'), 'each weapon slot uses an invisible hit area over its card');
    assert.equal(h.root.style.getPropertyValue('--touch-scale'), '0.875');
  } finally {
    h.close();
  }
});

test('touch buttons follow the requested mobile-FPS positions and scale', () => {
  const expected = {
    // Left Fire, crouch and reload keep the 44 px floor too: scale alone drew 42 / 39 / 36 px
    // at 48, and reload 42 px at 56.
    'fire-left': ['max(44px, calc(56px * var(--touch-scale, 1)))', '20%', '38%'],
    fire: ['84px', '84%', '64%'],
    ads: ['60px', '72%', '50%'],
    jump: ['60px', 'min(93%, calc(100% - max(38px, calc(30px * var(--touch-scale, 1) + 8px))))', '82%'],
    crouch: ['max(44px, calc(52px * var(--touch-scale, 1)))', '76%', '86%'],
    reload: ['max(44px, calc(48px * var(--touch-scale, 1)))', '88%', '40%'],
    // The equipment column: a 44 px floor the setting grows from (never below it at the
    // smallest size, never scaled twice), staggered so centres stay clear at the largest
    // size on a 390 px-tall landscape (55 px targets, ≥18% of the height apart). Each centre is
    // clamped to the viewport (32 px of inset: half the 55 px a target reaches at the largest
    // setting plus air), so a held-portrait screen cannot push one past the right edge.
    melee: ['max(44px, calc(40px * var(--touch-scale, 1)))', 'min(93%, calc(100% - 32px))', '20%'],
    tactical: ['max(44px, calc(40px * var(--touch-scale, 1)))', 'min(96%, calc(100% - 32px))', '38%'],
    lethal: ['max(44px, calc(40px * var(--touch-scale, 1)))', 'min(95%, calc(100% - 32px))', '58%'],
    // Lean pills and the top-right cluster share the equipment column's 44 px floor
    // (critique §1.2/§10.3): the size setting grows them, never shrinks them under 44 px.
    'lean-left': ['max(44px, calc(40px * var(--touch-scale, 1)))', '56%', '30%'],
    'lean-right': ['max(44px, calc(40px * var(--touch-scale, 1)))', '68%', '30%'],
    scoreboard: ['max(44px, calc(40px * var(--touch-scale, 1)))', 'calc(100% - 134px)', '28px'],
    pause: ['max(44px, calc(40px * var(--touch-scale, 1)))', 'calc(100% - 84px)', '28px'],
    chat: ['max(44px, calc(40px * var(--touch-scale, 1)))', 'calc(100% - 184px)', '28px'],
    ping: ['max(44px, calc(40px * var(--touch-scale, 1)))', 'calc(100% - 234px)', '28px'],
    loadout: ['max(44px, calc(40px * var(--touch-scale, 1)))', 'calc(100% - 284px)', '28px'],
  };
  const h = setup();
  try {
    // The root hud/index.js builds carries hud-root; setup's stand-in starts classless (the touch
    // layer adds is-touch on update), so the class the real root wears is put on before any read.
    h.hud.root.classList.add('hud-root');
    for (const [name, [diameter, left, top, height = diameter]] of Object.entries(expected)) {
      const button = byModifier(h.buttons, name);
      assert.ok(button, `${name} is built by the touch layer`);
      assert.equal(cssOn(touchRules, button, 'width'), diameter, `${name} width`);
      assert.equal(cssOn(touchRules, button, 'height'), height, `${name} height`);
      assert.equal(cssOn(touchRules, button, 'left'), left, `${name} horizontal placement`);
      assert.equal(cssOn(touchRules, button, 'top'), top, `${name} vertical placement`);
    }
    assert.equal(cssOn(touchRules, byModifier(h.buttons, 'fire'), 'scale'), 'var(--touch-scale)', 'the touch-size setting scales the control targets');
    assert.equal(cssOn(touchRules, byModifier(h.buttons, 'melee'), 'scale'), '1', 'the equipment column spells its size out instead of scaling twice');
    assert.equal(cssOn(touchRules, byModifier(h.buttons, 'scoreboard'), 'scale'), '1', 'the top-right cluster spells its 44 px floor out instead of scaling twice');
    assert.equal(cssOn(touchRules, byModifier(h.buttons, 'lean-left'), 'scale'), '1', 'lean pills keep their 44 px floor at the smallest size setting');
    for (const name of ['fire-left', 'crouch', 'reload']) {
      assert.equal(cssOn(touchRules, byModifier(h.buttons, name), 'scale'), '1', `${name} spells its 44 px floor out instead of scaling twice`);
    }
    // Kept as a pin: the is-portrait-ok rule's display:none duplicates the base .hud-touch__rotate
    // rule's, and the flex it overrides lives in an @media portrait block the cascade helper leaves
    // out — deleting this rule cannot change any cascaded value a Node seam can read.
    assert.match(touchCss, /\.hud-touch\.is-portrait-ok \.hud-touch__rotate\s*\{[^}]*display:\s*none/s, '"Play anyway" lifts the portrait cover');
    assert.equal(cssOn(touchRules, byModifier(h.buttons, 'fire'), 'border'), '1.5px solid rgba(242, 243, 245, 0.35)', 'button rings stay thin and faint');
    assert.equal(cssOn(touchRules, byModifier(h.buttons, 'lean-left'), 'border-radius'), '999px', 'lean controls are pills');
    // Portrait after "Play anyway" is 390 px wide, not the landscape the percentages were drawn
    // for: the panel's 150 px shift off centre ran it 30.6 px past the left edge, and the 93-96%
    // ring centres ran a 44-60 px target up to 6.4 px past the right edge (jump 2.7 px at scale 1,
    // and 3.25 px at the 88 px maximum setting unless the inset carries the scale). Both are
    // clamped, and the slot hit areas follow the cards (placeSlots() reads their rects), so they
    // land inside too.
    const weapon = h.dom.document.createElement('div');
    weapon.className = 'hud-weapon'; // the panel the HUD's weapons widget builds, under the is-touch root
    h.hud.root.append(weapon);
    assert.equal(cssOn(weaponRules, weapon, 'position'), 'absolute', 'hudVitals.css really reaches the built panel (positive control)');
    assert.equal(cssOn(weaponRules, weapon, 'transform'), 'none', 'no fixed off-centre shift can push the panel out of a portrait viewport');
    assert.equal(cssOn(weaponRules, weapon, 'width'), 'min(calc(var(--hud-px) * 264), calc(100% - var(--hud-m) * 2))',
      'the panel is never wider than the viewport less its edge margins');
    assert.equal(cssOn(weaponRules, weapon, 'left'), 'max(var(--hud-m), calc(50% - var(--hud-px) * 282))',
      '282 px is half the 264 px panel plus the 150 px shift: the left edge the landscape layout wants, floored at the edge margin');
    // Kept as pins: both practice-tally rules live in @media blocks (landscape, and landscape under
    // 360 px tall) the cascade helper leaves out, so no cascaded value can judge them.
    assert.match(touchCss, /\.hud-root\.is-touch \.hud-practice:not\(\.is-hidden\)\s*\{[^}]*left:\s*calc\(50% \+[^;]+;[^}]*grid-template-columns:\s*repeat\(2, max-content\);/s, 'the visible practice tally fits between the weapons and the right controls on landscape touch');
    assert.match(touchCss, /max-height:\s*359px\)\s*\{\s*\.hud-root\.is-touch \.hud-practice:not\(\.is-hidden\)\s*\{[^}]*grid-template-columns:\s*max-content;/s, 'on a very short landscape screen the tally stacks in one narrow column');
    const slot = byModifier(h.buttons, 'weapon-slot');
    assert.ok(slot, 'a weapon-slot hit area is built for each card');
    assert.equal(cssOn(touchRules, slot, 'min-height'), '56px', 'a weapon-slot hit area is at least 56 px tall (the card it covers)');
    assert.equal(cssOn(touchRules, slot, 'min-width'), '48px');
    assert.equal(cssOn(touchRules, slot, 'background'), 'transparent', 'the hit area draws nothing: the card under it carries the weapon');
    assert.equal(cssOn(touchRules, slot, 'border'), '0');
    assert.ok(cssOn(touchRules, slot, 'width') !== '200px' && cssOn(touchRules, slot, 'height') !== '160px', 'the slot targets are sized to their cards by placeSlots(), not a fixed box');
  } finally {
    h.close();
  }
});

test('portrait after "Play anyway": reload clears every right-side target, and landscape keeps its anchors', () => {
  // Geometry from the sheet's own values. Held portrait at 390 x 844 the right-edge clamp puts
  // tactical's centre at 100% - 32 px (91.8%) against reload's 88%, and their 38% and 40% tops
  // are 17 px apart: before the portrait rule the centres were 22.4 px apart against 46 px of
  // radii at the game's 64 px default (44 px at the 56 px setting, both rings floored), a 20-24 px
  // overlap. Landscape was clear (68 px against 44 px) and must stay as it was.
  const held = { w: 390, h: 844 };
  const landscape = { w: 844, h: 390 };
  const rightSide = ['melee', 'tactical', 'lethal', 'ads', 'fire', 'jump', 'crouch', 'lean-right', 'lean-left'];
  // The fix is one anchor in a portrait block: reload moves up between melee and tactical, and no
  // target is shrunk to make room.
  assert.deepEqual(Object.keys(rule('reload', portraitCss)), ['top'], 'portrait moves reload; it does not resize it');
  assert.equal(rule('reload', portraitCss).top, '29%', 'reload takes the midpoint of melee (20%) and tactical (38%)');
  assert.equal(rule('reload').top, '40%', 'landscape keeps the 40% anchor QA passed');
  for (const size of [48, 56, 64, 88]) {
    const scale = size / 64;
    // Landscape: the base anchors alone, without the portrait rule, stay clear at 844 x 390.
    for (const name of ['melee', 'tactical', 'lethal', 'ads', 'fire']) {
      const reload = placed('reload', { ...landscape, scale });
      const other = placed(name, { ...landscape, scale });
      const air = centreGap(reload, other) - reload.radius - other.radius;
      assert.ok(air >= 0, `landscape at ${size} px: reload clears ${name} (air ${air.toFixed(1)} px)`);
    }
    // Portrait: the base sheet plus the portrait block, as the browser resolves it.
    const reload = placed('reload', { ...held, scale }, heldCss);
    assert.ok(reload.x >= held.w * 0.8, 'reload stays in the right-hand cluster');
    for (const name of rightSide) {
      const other = placed(name, { ...held, scale }, heldCss);
      const gap = centreGap(reload, other);
      const radii = reload.radius + other.radius;
      assert.ok(gap >= radii, `portrait at ${size} px: reload clears ${name} (centres ${gap.toFixed(1)} px against ${radii.toFixed(1)} px of radii)`);
    }
    const floor = Math.min(...['melee', 'tactical', 'lethal'].map((name) => placed(name, { ...held, scale }, heldCss).diameter));
    assert.ok(floor >= 44, `the equipment column keeps its 44 px floor at ${size} px (smallest ${floor} px)`);
  }
});

test('portrait after "Play anyway": top cluster clears score and minimap, lean pills clear the practice tally; landscape keeps its anchors', () => {
  const held = { w: 390, h: 844 };
  const landscape = { w: 844, h: 390 };
  const topCluster = ['loadout', 'ping', 'chat', 'scoreboard', 'pause'];
  // Coarse-pointer floor at these small viewports: --hud-k = 0.8, so --hud-px = 0.8 at Medium (1)
  // and 0.96 at Large (1.2).
  const hudVars = (viewport, hudSize = 1) => {
    const vars = varsFor(viewport, hudSize);
    assert.equal(vars['--hud-px'], 0.8 * hudSize);
    return vars;
  };
  const rect = (name, viewport, scale, vars, css) => {
    const p = placed(name, { ...viewport, scale, vars }, css);
    return { left: p.x - p.radius, right: p.x + p.radius, top: p.y - p.radius, bottom: p.y + p.radius, diameter: p.diameter };
  };
  const overlaps = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

  // Portrait: the cluster is one portrait rule moving it below the 164 hud-px minimap foot to
  // 210 hud-px and 6 px left; the pills drop below the 341.4 hud-px practice tally foot. No size changes.
  const portraitLefts = {
    loadout: 'calc(100% - 290px)', ping: 'calc(100% - 240px)', chat: 'calc(100% - 190px)',
    scoreboard: 'calc(100% - 140px)', pause: 'calc(100% - 90px)',
  };
  for (const name of topCluster) {
    const p = rule(name, portraitCss);
    assert.equal(p.top, 'calc(var(--hud-px) * 210)', `portrait moves ${name} below the minimap`);
    assert.equal(p.left, portraitLefts[name], `portrait shifts ${name} 6 px left of its landscape anchor`);
  }
  for (const name of ['lean-left', 'lean-right']) {
    assert.equal(rule(name, portraitCss).top, 'calc(var(--hud-m) + var(--hud-px) * 356)', `portrait drops ${name} below the tally`);
  }
  // Both the Medium (1) and Large (1.2) HUD sizes: Large scales every hud-px length, so the
  // cluster drops to 201.6 px, the pills to 368.6 px and the tally foot to 327.7 px.
  for (const hudSize of [1, 1.2]) {
    const heldVars = hudVars(held, hudSize);
    const hudPx = heldVars['--hud-px'];
    const minimap = { left: 28 * hudPx, right: 168 * hudPx, top: 24 * hudPx, bottom: 164 * hudPx };
    // .hud-top is left: 50% with shrink-to-fit width capped at the half viewport left of it; the
    // score's clock is 36 hud-px tall below the 14 hud-px top.
    const score = { left: held.w / 4, right: (held.w * 3) / 4, top: 14 * hudPx, bottom: 50 * hudPx };
    // .hud-root.is-touch .hud-practice top is hud-m + 268 hud-px; its stat column is 14 + 4 + 14.4
    // hud-px and its padding 6 + 7 hud-px: 45.4 hud-px tall.
    const tally = { left: 0, right: held.w, top: 296 * hudPx, bottom: 341.4 * hudPx };
    for (const size of [48, 56, 64, 88]) {
      const scale = size / 64;
      for (const name of topCluster) {
        const button = rect(name, held, scale, heldVars, heldCss);
        assert.ok(button.diameter >= 44, `${name} keeps the 44 px floor at HUD ${hudSize}, ${size} px`);
        assert.ok(!overlaps(button, score), `portrait at HUD ${hudSize}, ${size} px: ${name} clears the score`);
        assert.ok(!overlaps(button, minimap), `portrait at HUD ${hudSize}, ${size} px: ${name} clears the minimap`);
        assert.ok(button.left >= 0 && button.right <= held.w, `portrait at HUD ${hudSize}, ${size} px: ${name} stays on screen`);
      }
      for (const name of ['lean-left', 'lean-right']) {
        const pill = rect(name, held, scale, heldVars, heldCss);
        assert.ok(pill.diameter >= 44, `${name} keeps the 44 px floor at HUD ${hudSize}, ${size} px`);
        assert.ok(pill.top >= tally.bottom, `portrait at HUD ${hudSize}, ${size} px: ${name} clears the practice tally (${pill.top.toFixed(1)} vs ${tally.bottom.toFixed(1)})`);
        const ads = rect('ads', held, scale, heldVars, heldCss);
        if (hudSize === 1.2 && size === 88) {
          // Known gap (hudTouch.css): the ADS ring scales to 82.5 px (top 380.75) and the band
          // between it and the tally foot (327.74) is 53 px for a 55 px pill. The proven 390
          // geometry does not move for it; this pins the overlap so it cannot grow.
          const overlap = pill.bottom - ads.top;
          assert.ok(overlap > 0 && overlap <= 16, `390 Large + 88 px: the documented pills/ADS shortfall stays within 16 px (${overlap.toFixed(1)} px)`);
        } else {
          assert.ok(!overlaps(pill, ads), `portrait at HUD ${hudSize}, ${size} px: ${name} clears ADS`);
        }
      }
    }
  }

  // Landscape: the portrait rules do not apply, so the base anchors stay as QA passed them and
  // the cluster and pills remain clear of the minimap and the bottom practice tally.
  const baseLefts = {
    loadout: 'calc(100% - 284px)', ping: 'calc(100% - 234px)', chat: 'calc(100% - 184px)',
    scoreboard: 'calc(100% - 134px)', pause: 'calc(100% - 84px)',
  };
  for (const name of topCluster) {
    assert.equal(rule(name, baseCss).top, '28px', `landscape keeps ${name}'s top`);
    assert.equal(rule(name, baseCss).left, baseLefts[name], `landscape keeps ${name}'s left`);
  }
  for (const name of ['lean-left', 'lean-right']) assert.equal(rule(name, baseCss).top, '30%', `landscape keeps ${name}'s top`);
  const landscapeVars = varsFor(landscape);
  const landHudPx = landscapeVars['--hud-px'];
  const landMinimap = { left: 28 * landHudPx, right: 168 * landHudPx, top: 24 * landHudPx, bottom: 164 * landHudPx };
  // Bottom-anchored landscape tally: 6 stats in 2 columns = 3 rows (12 padding + 3*32.4 + 2*5 hud-px).
  const landTallyTop = landscape.h - 28 * landHudPx - 119.2 * landHudPx;
  for (const size of [48, 56, 64, 88]) {
    const scale = size / 64;
    for (const name of topCluster) {
      const button = rect(name, landscape, scale, landscapeVars, baseCss);
      assert.ok(!overlaps(button, landMinimap), `landscape at ${size} px: ${name} clears the minimap`);
      assert.ok(button.left >= 0 && button.right <= landscape.w, `landscape at ${size} px: ${name} stays on screen`);
    }
    for (const name of ['lean-left', 'lean-right']) {
      const pill = rect(name, landscape, scale, landscapeVars, baseCss);
      assert.ok(pill.bottom < landTallyTop, `landscape at ${size} px: ${name} stays above the practice tally`);
    }
  }
});

test('short portrait (320 x 568): every target holds its 44 px floor, stays on screen and clears its neighbours at every size and HUD size setting', () => {
  // 320 x 568 is the narrowest portrait a phone browser gives. At --hud-k 0.8 (the coarse-pointer
  // floor) the Medium HUD (--hud-size 1) is --hud-px 0.8 and Large (1.2) is 0.96, so --hud-m is
  // 22.4 / 26.88. The sheet holds every ring at its drawn size here (44 px, ADS 60, fire 84) and
  // gives the pills a 60 px pitch below the ADS ring; see hudTouch.css for why. Air between the
  // edges of each pair, in px, at the worst touch size (constant across 48-88 at 320 because the
  // narrow block holds the sizes; at 390 the worst is 88):
  //
  //   pair                        320 Medium  320 Large  390 Medium  390 Large
  //   reload -> melee/tactical       7.5         7.5       16.9        16.9
  //   reload -> pause (cluster)      7.6         7.6      -17.3 *     -17.3 *
  //   pills pitch (each other)      16.0        16.0       -8.2 *      -8.2 *
  //   pills above ADS ring          2.0         2.0        46.1       -15.4 *
  //   pills above weapon panel      12.8         7.4      314.1       247.2
  //   pills left of fire            14.8        14.8      -22.9 *     -22.9 *
  //   pills below practice tally   stepped      stepped     6.6        13.4
  //   cluster above minimap         14.8        22.2        9.3        16.7
  //   fire inside right edge         9.2         9.2        4.7         4.7
  //
  // * Pre-existing at the proven 390 x 844 baseline and outside what its rules pin (the 390 tests
  // cover reload against the right-side targets, the cluster against the score and minimap, and
  // the pills against the tally and, bar Large + 88, the ADS).
  const short = { w: 320, h: 568 };
  const rightSide = ['melee', 'tactical', 'lethal', 'ads', 'fire', 'jump', 'crouch', 'lean-right', 'lean-left'];
  const topCluster = ['loadout', 'ping', 'chat', 'scoreboard', 'pause'];
  const names = ['fire-left', 'fire', 'ads', 'jump', 'crouch', 'reload', 'melee', 'tactical', 'lethal',
    'lean-left', 'lean-right', ...topCluster];
  const overlaps = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
  const rectOf = (name, scale, vars) => {
    const p = placed(name, { ...short, scale, vars }, shortCss);
    return { left: p.x - p.radius, right: p.x + p.radius, top: p.y - p.radius, bottom: p.y + p.radius, diameter: p.diameter, x: p.x, y: p.y, radius: p.radius };
  };

  // The narrow block exists once, under portrait and max-width 359 px, and the 390 sheet does not
  // carry it: the plain portrait sheet has no width override for reload or the pills.
  assert.equal(narrowCss.length > 0, true, 'the short-portrait block is in the sheet');
  assert.equal(rule('reload', portraitCss).width, undefined, 'the narrow block is not in the 390 portrait rules');
  assert.equal(rule('lean-left', heldCss).left, '56%', '390 keeps the 56%/68% pill anchors');
  assert.equal(rule('lean-right', heldCss).left, '68%');
  // Kept as pins: the narrow block is an @media rule the cascade helper leaves out (the geometry
  // above reads it through the media-split texts the same way).
  assert.match(touchCss, /@media \(orientation: portrait\) and \(max-width: 359px\)/);
  assert.match(narrowCss, /\.hud-touch__button--reload,[\s\S]*?width:\s*44px/, 'reload shares the 44 px cap in the narrow block');
  for (const name of ['reload', 'lean-left', 'lean-right', 'melee', 'tactical', 'lethal', 'scoreboard', 'pause', 'chat', 'ping', 'loadout']) {
    assert.equal(rule(name, shortCss).width, '44px', `${name} is held at the 44 px floor on a short portrait`);
    assert.equal(rule(name, shortCss).height, '44px', `${name} is held at the 44 px height on a short portrait`);
  }
  assert.equal(rule('ads', shortCss).width, '60px', 'ADS is held at its drawn 60 px');
  assert.equal(rule('ads', shortCss).scale, '1', 'ADS does not scale past 60 px here');
  assert.equal(rule('fire', shortCss).width, '84px', 'fire is held at its drawn 84 px, inside the 320 px edge');
  assert.equal(rule('lean-left', shortCss).left, 'calc(50% - 30px)', 'the pills take a 60 px pitch');
  assert.equal(rule('lean-right', shortCss).left, 'calc(50% + 30px)');
  assert.equal(rule('lean-left', shortCss).top, 'calc(50% + 54px)', 'the pills drop into the band under the ADS ring');
  assert.match(narrowCss, /\.hud-root\.is-touch \.hud-practice\s*\{[^}]*display:\s*none/, 'the practice tally steps aside on a short portrait');

  for (const hudSize of [1, 1.2]) {
    const vars = varsFor(short, hudSize);
    const hudPx = vars['--hud-px'];
    assert.ok(Math.abs(hudPx - 0.8 * hudSize) < 1e-9, '--hud-px is --hud-k (0.8) times the HUD size');
    const minimap = { left: 28 * hudPx, right: 168 * hudPx, top: 24 * hudPx, bottom: 164 * hudPx };
    const score = { left: short.w / 4, right: (short.w * 3) / 4, top: 14 * hudPx, bottom: 50 * hudPx };
    // Touch weapon panel: three 56 px cards and two 6 hud-px gaps, 22 hud-px off the bottom; its
    // left is --hud-m and its width min(264 hud-px, 100% - 2 --hud-m) (hudTouch.css).
    const panel = { left: 28 * hudPx, right: 28 * hudPx + Math.min(264 * hudPx, short.w - 56 * hudPx), top: short.h - 22 * hudPx - (168 + 12 * hudPx) };
    for (const size of [48, 56, 64, 88]) {
      const scale = size / 64;
      for (const name of names) {
        const p = rectOf(name, scale, vars);
        assert.ok(p.diameter >= 44 - 1e-9, `at HUD ${hudSize}, ${size} px: ${name} is ${p.diameter.toFixed(1)} px, under the 44 px floor`);
        assert.ok(p.left >= -1e-9 && p.right <= short.w + 1e-9 && p.top >= -1e-9 && p.bottom <= short.h + 1e-9,
          `at HUD ${hudSize}, ${size} px: ${name} stays on screen`);
      }
      const reload = rectOf('reload', scale, vars);
      for (const name of rightSide) {
        const other = rectOf(name, scale, vars);
        const gap = Math.hypot(reload.x - other.x, reload.y - other.y);
        assert.ok(gap >= reload.radius + other.radius - 1e-9,
          `at HUD ${hudSize}, ${size} px: reload clears ${name} (centres ${gap.toFixed(1)} vs radii ${(reload.radius + other.radius).toFixed(1)})`);
      }
      const pause = rectOf('pause', scale, vars);
      assert.ok(reload.left > pause.right, `at HUD ${hudSize}, ${size} px: reload clears the pause ring (${reload.left.toFixed(1)} vs ${pause.right.toFixed(1)})`);
      for (const name of topCluster) {
        const button = rectOf(name, scale, vars);
        assert.ok(!overlaps(button, score), `at HUD ${hudSize}, ${size} px: ${name} clears the score`);
        assert.ok(!overlaps(button, minimap), `at HUD ${hudSize}, ${size} px: ${name} clears the minimap`);
      }
      const ads = rectOf('ads', scale, vars);
      const fire = rectOf('fire', scale, vars);
      for (const name of ['lean-left', 'lean-right']) {
        const pill = rectOf(name, scale, vars);
        assert.ok(pill.top >= ads.bottom - 1e-9, `at HUD ${hudSize}, ${size} px: ${name} sits below the ADS ring (${pill.top.toFixed(1)} vs ${ads.bottom.toFixed(1)})`);
        assert.ok(pill.bottom <= panel.top + 1e-9, `at HUD ${hudSize}, ${size} px: ${name} stays above the weapon panel (${pill.bottom.toFixed(1)} vs ${panel.top.toFixed(1)})`);
        assert.ok(pill.right <= fire.left + 1e-9, `at HUD ${hudSize}, ${size} px: ${name} stays left of fire (${pill.right.toFixed(1)} vs ${fire.left.toFixed(1)})`);
        assert.ok(pill.top >= pause.bottom, `at HUD ${hudSize}, ${size} px: ${name} stays below the top cluster`);
      }
      const left = rectOf('lean-left', scale, vars);
      const right = rectOf('lean-right', scale, vars);
      assert.ok(Math.hypot(left.x - right.x, left.y - right.y) >= left.radius + right.radius - 1e-9,
        `at HUD ${hudSize}, ${size} px: the two pills clear each other`);
    }
  }
});

test('every touch button renders at least 44 px in both dimensions at every size setting', () => {
  const landscape = { w: 844, h: 390 };
  const portrait = { w: 390, h: 844 };
  const names = [
    'fire-left', 'fire', 'ads', 'jump', 'crouch', 'reload',
    'melee', 'tactical', 'lethal', 'lean-left', 'lean-right',
    'scoreboard', 'pause', 'chat', 'ping', 'loadout', 'weapon-slot',
  ];
  for (const size of [48, 56, 64, 88]) {
    const scale = size / 64;
    for (const [orientation, viewport, css] of [['landscape', landscape, baseCss], ['portrait', portrait, heldCss]]) {
      for (const name of names) {
        const spec = rule(name, css);
        const own = spec.scale === '1' ? 1 : scale;
        const width = cssPx(spec.width, viewport.w, scale) * own;
        const height = cssPx(spec.height, viewport.h, scale) * own;
        assert.ok(width >= 44, `${orientation} at ${size} px: ${name} is ${width.toFixed(1)} px wide, under the 44 px floor`);
        assert.ok(height >= 44, `${orientation} at ${size} px: ${name} is ${height.toFixed(1)} px tall, under the 44 px floor`);
      }
    }
  }
});

test('simultaneous FIRE buttons release independently; only the right-half FIRE drag looks', () => {
  const h = setup();
  try {
    const [leftFire, rightFire] = h.buttons.filter((button) => button.getAttribute('data-touch-action') === 'fire');
    h.root.fire('pointerdown', { target: leftFire, pointerId: 11, clientX: 100, clientY: 140 });
    h.root.fire('pointerdown', { target: rightFire, pointerId: 12, clientX: 710, clientY: 250 });
    h.root.fire('pointermove', { target: leftFire, pointerId: 11, clientX: 103, clientY: 146 });
    h.root.fire('pointermove', { target: rightFire, pointerId: 12, clientX: 718, clientY: 246 });
    h.root.fire('pointerup', { target: leftFire, pointerId: 11 });

    assert.deepEqual(h.calls.buttons, [['fire', true, 11], ['fire', true, 12], ['fire', false, 11]]);
    assert.deepEqual(h.calls.looks, [[8, -4]], 'the right-half FIRE drag contributes look; the left Fire (left half) does not steal look');
    assert.equal(leftFire.classList.contains('is-down'), false);
    assert.equal(rightFire.classList.contains('is-down'), true, 'releasing one FIRE button leaves the other visibly held');
    h.root.fire('pointerup', { target: rightFire, pointerId: 12 });
    assert.deepEqual(h.calls.buttons.at(-1), ['fire', false, 12]);
  } finally {
    h.close();
  }
});

test('ADS, crouch and jump buttons still pan the view while pressed; the look layer is never swallowed', () => {
  const h = setup();
  try {
    // Right half (x >= 844 / 2): these controls sit over the look zone (hudTouch.css 72%, 76%, 93%).
    for (const [action, x, y] of [['ads', 608, 200], ['crouch', 641, 335], ['jump', 785, 320]]) {
      const button = buttonFor(h.buttons, action, action);
      assert.ok(button, `${action} button exists`);
      h.root.fire('pointerdown', { target: button, pointerId: 31, clientX: x, clientY: y });
      h.root.fire('pointermove', { target: button, pointerId: 31, clientX: x + 5, clientY: y + 3 });
      h.root.fire('pointerup', { target: button, pointerId: 31 });
    }
    assert.deepEqual(h.calls.buttons, [
      ['ads', true, 31], ['ads', false, 31],
      ['crouch', true, 31], ['crouch', false, 31],
      ['jump', true, 31], ['jump', false, 31],
    ]);
    assert.deepEqual(h.calls.looks, [[5, 3], [5, 3], [5, 3]], 'dragging a right-half button pans the camera as the look zone does');
  } finally {
    h.close();
  }
});

test('each weapon-slot hit area is its card plus 6 px on every side, centred on the card', () => {
  const h = setup();
  try {
    const weapon = h.dom.document.createElement('div');
    weapon.className = 'hud-weapon';
    for (const [slot, top] of [[0, 100], [1, 162], [2, 224]]) {
      const card = h.dom.document.createElement('button');
      card.className = 'hud-weapon__card';
      card.setAttribute('data-slot', String(slot));
      card.getBoundingClientRect = () => ({ left: 300, top, width: 180, height: 56, right: 480, bottom: top + 56 });
      weapon.append(card);
    }
    h.root.parentElement.append(weapon);
    h.root.parentElement.getBoundingClientRect = () => ({ left: 0, top: 0, width: 844, height: 390, right: 844, bottom: 390 });
    h.controls.update({ w: 844, h: 390, k: 0.65 });
    const slot = buttonFor(h.buttons, 'weapon2', 'weapon-slot');
    assert.equal(slot.style.width, '192px');
    assert.equal(slot.style.height, '68px');
    assert.equal(slot.style.left, '390px');
    assert.equal(slot.style.top, '190px');
    // A tap on it reaches setTouchButton as weapon2 — the same press the Digit2 key makes.
    // (setup() already gave every button the selector-aware closest() the handler expects.)
    h.root.fire('pointerdown', { target: slot, pointerId: 21, clientX: 390, clientY: 190 });
    h.root.fire('pointerup', { target: slot, pointerId: 21 });
    assert.deepEqual(h.calls.buttons, [['weapon2', true, 21], ['weapon2', false, 21]]);
  } finally {
    h.close();
  }
});

test('touch controls hide while the player is dead', () => {
  const h = setup();
  try {
    assert.equal(h.root.classList.contains('is-hidden'), false);
    h.root.parentElement.classList.add('is-dead');
    h.controls.update();
    assert.equal(h.root.classList.contains('is-hidden'), true);
    // Kept as a pin: this rule's pointer-events:none duplicates the base .hud-touch rule's, so
    // deleting it cannot change the cascaded value — no cascade read can judge its existence.
    assert.match(touchCss, /\.hud-root\.is-dead \.hud-touch\s*\{[^}]*pointer-events:\s*none/s);
  } finally {
    h.close();
  }
});

test('fullscreen is requested on pointerup, retried after a refusal, and orientation locks after fullscreenchange', async () => {
  const previousDocument = globalThis.document;
  const previousWindow = globalThis.window;
  const dom = createFakeDom();
  globalThis.document = dom.document;
  globalThis.window = { innerWidth: 844, innerHeight: 390, addEventListener() {}, removeEventListener() {} };
  const locks = [];
  let calls = 0;
  let settle = null;
  const app = {
    requestFullscreen() {
      calls += 1;
      return new Promise((resolve, reject) => { settle = { resolve, reject }; });
    },
  };
  const doc = dom.document;
  const listeners = {};
  doc.addEventListener = (type, fn) => { (listeners[type] = listeners[type] || []).push(fn); };
  doc.removeEventListener = (type, fn) => { listeners[type] = (listeners[type] || []).filter((f) => f !== fn); };
  doc.fire = (type) => { for (const fn of listeners[type] || []) fn({ type }); };
  doc.fullscreenElement = null;
  doc.defaultView = { screen: { orientation: { lock(mode) { locks.push(mode); return Promise.resolve(); } } } };
  app.ownerDocument = doc;
  const hud = {
    root: dom.document.createElement('div'),
    ctx: {
      dom: { app },
      app: { getState: () => 'live' },
      settings: { get: () => 64 },
      input: { isTouchEnabled: () => true, getMode: () => 'game', setTouchButton() {}, addTouchLook() {}, setTouchMove() {} },
    },
  };
  const controls = createTouchControls(hud);
  controls.update();
  const root = all(hud.root, (node) => node.classList?.contains('hud-touch'))[0];
  try {
    root.fire('pointerdown', { target: root, pointerId: 1, clientX: 20, clientY: 20 });
    assert.equal(calls, 0, 'pointerdown is not a user activation for fullscreen');
    root.fire('pointerup', { target: root, pointerId: 1, clientX: 20, clientY: 20 });
    assert.equal(calls, 1);
    settle.reject(new Error('denied'));
    await Promise.resolve();
    root.fire('pointerup', { target: root, pointerId: 2, clientX: 20, clientY: 20 });
    assert.equal(calls, 2, 'a refused request is tried on the next gesture');
    settle.resolve();
    await Promise.resolve();
    assert.deepEqual(locks, [], 'orientation is not locked before fullscreen is active');
    doc.fullscreenElement = app;
    doc.fire('fullscreenchange');
    assert.deepEqual(locks, ['landscape']);
    root.fire('pointerup', { target: root, pointerId: 3, clientX: 20, clientY: 20 });
    assert.equal(calls, 2, 'a request that succeeded is not repeated');
    root.fire('touchend', { target: root });
    assert.equal(calls, 2, 'touchend does not ask again once fullscreen is up');
  } finally {
    controls.dispose();
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});

test('the contract puts the weapon cluster at bottom centre and lets the last-used device decide pointer lock', () => {
  // Kept as a pin: this is the spec's own wording (CONTRACT is authoritative text); no module seam
  // can judge what the document says.
  const doc = readFileSync(new URL('../docs/CONTRACT.md', import.meta.url), 'utf8');
  assert.equal(doc.includes('moves left of the targets'), false);
  assert.match(doc, /last-used device/);
  assert.match(doc, /48\.\.88 px, default 64/);
  assert.match(doc, /pointerType/);
  assert.match(doc, /800 ms/);
  assert.match(doc, /past 0\.5/);
});

/** createInput over fake window / document; `node(...classes)` builds a click target with a parent chain. */
function inputHarness({ coarse }) {
  const handlers = {};
  const listen = (target) => {
    target.addEventListener = (type, fn) => { (handlers[type] = handlers[type] || []).push(fn); };
    target.removeEventListener = () => {};
    target.fire = (type, event = {}) => {
      const e = { type, defaultPrevented: false, preventDefault() { e.defaultPrevented = true; }, ...event };
      for (const fn of handlers[type] || []) fn(e);
      return e;
    };
  };
  const win = {};
  const doc = { pointerLockElement: null };
  listen(win);
  listen(doc);
  win.matchMedia = (query) => ({ matches: coarse && query === '(pointer: coarse)' });
  win.navigator = { getGamepads: () => [] };
  const canvas = { requests: 0, requestPointerLock() { canvas.requests++; }, addEventListener() {}, removeEventListener() {} };
  const ctx = { events: createEventBus(), params: {}, dom: { canvas }, app: { getState: () => 'live' }, settings: { get: () => undefined, set() {} } };
  const input = createInput({ ctx, win, doc });
  const node = (...classes) => {
    const set = new Set(classes);
    return { classList: { contains: (c) => set.has(c) }, parentElement: null };
  };
  return { input, win, canvas, node, events: ctx.events };
}

test('desktop: a click on "Click to resume" asks for the lock once, through its own button, not on mousedown too', () => {
  const h = inputHarness({ coarse: false });
  try {
    h.win.fire('mousedown', { button: 0, target: h.node('hud-resume') });
    assert.equal(h.canvas.requests, 0, 'mousedown on the resume prompt leaves the lock request to its click handler');
    h.win.fire('mousedown', { button: 0, target: h.canvas });
    assert.equal(h.canvas.requests, 1, 'a canvas click still asks for the lock');
  } finally {
    h.input.dispose();
  }
});

test('a tablet with a mouse: a click on a touch button before the lock asks for the lock', () => {
  const h = inputHarness({ coarse: true });
  try {
    const button = h.node('hud-touch__button');
    button.parentElement = h.node('hud-touch');
    h.win.fire('keydown', { code: 'KeyW', target: {} });
    h.win.fire('mousedown', { button: 0, target: button });
    assert.equal(h.canvas.requests, 1);
  } finally {
    h.input.dispose();
  }
});

test('a tablet with a mouse locks through the touch zones and then looks with the mouse', () => {
  const previousDocument = globalThis.document;
  const previousWindow = globalThis.window;
  const dom = createFakeDom();
  globalThis.document = dom.document;
  globalThis.window = { innerWidth: 1280, innerHeight: 800, addEventListener() {}, removeEventListener() {} };
  const handlers = {};
  const listen = (target) => {
    target.addEventListener = (type, fn) => { (handlers[type] = handlers[type] || []).push(fn); };
    target.removeEventListener = () => {};
    target.fire = (type, event = {}) => {
      const e = { type, defaultPrevented: false, preventDefault() { e.defaultPrevented = true; }, ...event };
      for (const fn of handlers[type] || []) fn(e);
      return e;
    };
  };
  const win = {};
  const doc = { pointerLockElement: null };
  listen(win);
  listen(doc);
  win.matchMedia = (query) => ({ matches: query === '(pointer: coarse)' });
  win.navigator = { getGamepads: () => [] };
  const canvas = { requests: 0, requestPointerLock() { canvas.requests++; }, addEventListener() {}, removeEventListener() {} };
  const events = createEventBus();
  const ctx = {
    events,
    params: {},
    dom: { canvas },
    app: { getState: () => 'live' },
    settings: { get: () => undefined, set() {} },
  };
  const input = createInput({ ctx, win, doc });
  const hud = { root: dom.document.createElement('div'), ctx: { ...ctx, input } };
  const controls = createTouchControls(hud);
  controls.update();
  const root = all(hud.root, (node) => node.classList?.contains('hud-touch'))[0];
  const look = all(root, (node) => node.classList?.contains('hud-touch__look-zone'))[0];
  const arm = (node) => {
    node.closest = (selector) => {
      const name = selector.startsWith('.') ? selector.slice(1) : '';
      let n = node;
      while (n) {
        if (name && n.classList?.contains(name)) return n;
        if (selector === '[data-touch-action]' && n.getAttribute?.('data-touch-action')) return n;
        n = n.parentElement;
      }
      return null;
    };
  };
  arm(look);
  try {
    assert.equal(input.isTouchEnabled(), true, 'a coarse pointer shows the touch layer without ?touch');
    win.fire('keydown', { code: 'KeyW', target: {} });
    const down = root.fire('pointerdown', {
      target: look, pointerId: 7, pointerType: 'mouse', clientX: 640, clientY: 400, button: 0,
    });
    assert.equal(down.defaultPrevented, false, 'a mouse pointerdown is not cancelled');
    root.fire('pointermove', {
      target: look, pointerId: 7, pointerType: 'mouse', clientX: 700, clientY: 420,
    });
    assert.deepEqual(input.consumeLook({ dx: 0, dy: 0 }), { dx: 0, dy: 0, mouseDx: 0, mouseDy: 0 }, 'the drag is not touch look');
    win.fire('mousedown', { button: 0, target: look });
    assert.equal(canvas.requests, 1, 'the click on the zone asks for the pointer lock');
    assert.equal(input.getButtons() & BUTTON.FIRE, 0, 'that click is not a shot');
    doc.pointerLockElement = canvas;
    doc.fire('pointerlockchange');
    doc.fire('mousemove', { movementX: 14, movementY: -6 });
    assert.deepEqual(input.consumeLook({ dx: 0, dy: 0 }), { dx: 14, dy: -6, mouseDx: 14, mouseDy: -6 });
    // A touch had the device. The mouse click still locks, and it is not a shot. (The game let go of
    // the lock here, so no browser exit cooldown delays the next request: core-input pins that wait.)
    doc.exitPointerLock = () => {
      doc.pointerLockElement = null;
      doc.fire('pointerlockchange');
    };
    input.exitPointerLock();
    input.setTouchButton('fire', true, 2);
    input.setTouchButton('fire', false, 2);
    input.getButtons();
    assert.equal(input.getMode(), 'game');
    const again = root.fire('pointerdown', {
      target: look, pointerId: 8, pointerType: 'mouse', clientX: 640, clientY: 400, button: 0,
    });
    assert.equal(again.defaultPrevented, false);
    win.fire('mousedown', { button: 0, target: look });
    assert.equal(canvas.requests, 2, 'a mouse click after a touch still asks for the lock');
    assert.equal(input.getButtons() & BUTTON.FIRE, 0, 'that click is not a shot');
    assert.equal(input.getMode(), 'ui');
  } finally {
    controls.dispose();
    input.dispose();
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});

// ----------------------------------------------- UX journey, stream A ---
// docs/UX-JOURNEY.md A6 (each button its own icon) and A7 (the portrait cover).

/** The drawing of a button's icon: its shapes and their attributes. */
function iconOf(button) {
  const icon = button.children.find((child) => child.tagName === 'SVG');
  return icon ? icon.children.map((shape) => `${shape.tagName}${JSON.stringify(shape.attributes)}`).join('|') : '';
}

test('A6: every action has its own icon; fire is not a sight, and the two grenades differ', () => {
  const h = setup();
  try {
    const byAction = new Map();
    const cover = all(h.root, (node) => node.classList?.contains('hud-touch__rotate'))[0];
    const onCover = new Set(cover ? all(cover, (node) => node.tagName === 'BUTTON') : []);
    for (const button of h.buttons) {
      const action = button.getAttribute('data-touch-action');
      // The weapon-slot targets draw no icon: the card under each one draws its weapon's glyph.
      if (!action || onCover.has(button) || button.classList.contains('hud-touch__button--weapon-slot')) continue;
      const icon = iconOf(button);
      assert.ok(icon, `${action} has an icon`);
      if (byAction.has(action)) assert.equal(byAction.get(action), icon, `both ${action} buttons draw the same icon`);
      byAction.set(action, icon);
    }
    const owners = new Map();
    for (const [action, icon] of byAction) {
      assert.ok(!owners.has(icon), `${action} and ${owners.get(icon)} share an icon`);
      owners.set(icon, action);
    }
    // Fire is a round, not a reticle: no ring with ticks through it, which is aim's sight.
    assert.notEqual(byAction.get('fire'), byAction.get('ads'));
    assert.equal(/circle/i.test(byAction.get('fire')), false, 'fire draws no ring');
    assert.notEqual(byAction.get('tactical'), byAction.get('lethal'));
    // The left Fire (by the minimap) is the same action: it reads as fire, and its name says which.
    const [left, right] = h.buttons.filter((b) => b.classList.contains('hud-touch__button--fire-left') || b.classList.contains('hud-touch__button--fire'));
    assert.equal(left.getAttribute('aria-label'), 'Fire (left hand)');
    assert.equal(right.getAttribute('aria-label'), 'Fire');
  } finally {
    h.close();
  }
});

test('A5: the touch size reaches the HUD root too, so the kill feed can clear the buttons', () => {
  const h = setup();
  try {
    assert.equal(h.root.parentElement.style.getPropertyValue('--touch-scale'), '0.875');
  } finally {
    h.close();
  }
});

test('A7: in portrait a full-screen cover with a turn-the-phone icon and one line; its pause still works', () => {
  const h = setup();
  try {
    const cover = all(h.root, (node) => node.classList?.contains('hud-touch__rotate'))[0];
    assert.ok(cover, 'the cover is part of the touch layer');
    assert.ok(cover.children.some((child) => child.tagName === 'SVG'), 'an icon');
    const lines = all(cover, (node) => node.classList?.contains('hud-touch__rotate-line'));
    assert.equal(lines.length, 1, 'one line');
    assert.match(lines[0].textContent, /sideways/i);
    const coverButtons = all(cover, (node) => node.tagName === 'BUTTON');
    const pause = coverButtons.filter((b) => b.getAttribute('data-touch-action') === 'pause');
    assert.equal(pause.length, 1, 'one way out: the pause button');
    assert.equal(pause[0].getAttribute('aria-label'), 'Pause');
    pause[0].closest = (selector) => (selector === '[data-touch-action]' ? pause[0] : null);
    h.root.fire('pointerdown', { target: pause[0], pointerId: 21, clientX: 300, clientY: 20 });
    h.root.fire('pointerup', { target: pause[0], pointerId: 21 });
    assert.deepEqual(h.calls.buttons, [['pause', true, 21], ['pause', false, 21]]);
    // "Play anyway": a text button on the cover; pressing it sets the session flag that
    // lifts the cover (hudTouch.css gate), and routes no touch action.
    const anyway = coverButtons.find((b) => b.classList.contains('hud-touch__rotate-anyway'));
    assert.ok(anyway, 'a Play-anyway text button on the cover');
    assert.equal(anyway.textContent, 'Play anyway');
    assert.equal(h.root.classList.contains('is-portrait-ok'), false, 'the cover is up before it is pressed');
    anyway.closest = (selector) => (selector === '.hud-touch__rotate-anyway' ? anyway : null);
    h.root.fire('pointerdown', { target: anyway, pointerId: 22, clientX: 200, clientY: 500 });
    assert.equal(h.root.classList.contains('is-portrait-ok'), true, 'pressing it sets the session flag on the touch layer');
    assert.equal(h.root.parentElement.classList.contains('is-portrait-ok'), true, 'and on the HUD root');
    assert.equal(h.calls.buttons.length, 2, 'no touch action routes from it');
    // Kept as a pin: the portrait cover rule lives in an @media portrait block gated on
    // :root[data-input='touch'] — both beyond the cascade helper (it leaves @media out and never
    // matches a non-:not pseudo-class) — so its declarations are read off the sheet instead.
    const portrait = touchCss.slice(touchCss.indexOf('@media (orientation: portrait)'));
    // Only while touch drives: a keyboard player on a tall touch screen is not blocked.
    const rule = portrait.match(/:root\[data-input='touch'\] \.hud-touch__rotate\s*\{([^}]*)\}/);
    assert.ok(rule, 'a portrait rule, under data-input touch');
    assert.match(rule[1], /inset:\s*0/, 'it covers the whole match');
    assert.match(rule[1], /display:\s*flex/);
    assert.match(rule[1], /pointer-events:\s*auto/, 'and takes the touches meant for the match under it');
    const z = Number(rule[1].match(/z-index:\s*(\d+)/)?.[1]);
    const controls = all(h.root, (node) => node.classList?.contains('hud-touch__controls'))[0];
    assert.ok(controls, 'the touch layer builds its controls layer');
    const controlsZ = Number(cssOn(touchRules, controls, 'z-index'));
    assert.ok(z > controlsZ, 'above the buttons');
    assert.equal(cssOn(touchRules, cover, 'display'), 'none', 'landscape: gone');
  } finally {
    h.close();
  }
});

test('A7: in portrait the HUD cover is the only rotate message; the shell body::after steps aside in-match and stays on Home', () => {
  // Kept as pins: body::after is a pseudo-element and its suppression hangs on :has(.hud-root.is-touch)
  // in an @media coarse-pointer block — none of which the cascade helper can match — and the cover's
  // opacity rule is the @media / :root[data-input] pin above.
  // Home has no in-match touch layer: the coarse-pointer portrait message still paints.
  const coarsePortrait = mobileCss.slice(mobileCss.indexOf('@media (pointer: coarse) and (orientation: portrait)'));
  assert.match(coarsePortrait, /body::after\s*\{[^}]*content:\s*'ROTATE DEVICE TO LANDSCAPE TO PLAY'/s, 'Home keeps its rotate message');
  // In a match the touch layer puts is-touch on the HUD root: body::after is suppressed so it cannot sit
  // at z-index 9999 over the HUD cover (dimming it and leaving "Play anyway" unreadable).
  const hidden = [...mobileCss.matchAll(/([^{}]+)\{([^}]*)\}/g)]
    .find(([, sel, body]) => /body:has\(\.hud-root\.is-touch\)::after/.test(sel) && /display:\s*none/.test(body));
  assert.ok(hidden, 'body::after is suppressed while the in-match touch layer is up');
  // The HUD cover itself is opaque, with the icon, line and Play anyway button (the A7 test above).
  const portrait = touchCss.slice(touchCss.indexOf('@media (orientation: portrait)'));
  const rule = portrait.match(/:root\[data-input='touch'\] \.hud-touch__rotate\s*\{([^}]*)\}/);
  assert.match(rule[1], /background:\s*rgba\(6, 8, 10, 0\.98\)/, 'opaque so the shell message cannot show through');
});

test('A7: the touch layer marks the HUD root in-match and clears it on Home, so the shell rotate message returns', () => {
  const h = setup();
  try {
    assert.equal(h.hud.root.classList.contains('is-touch'), true, 'in-match: the shell message is suppressed');
    h.hud.ctx.app.getState = () => 'menu';
    h.controls.update();
    assert.equal(h.hud.root.classList.contains('is-touch'), false, 'Home: the shell rotate message is back');
  } finally {
    h.close();
  }
});

test('on CrazyGames (9.14) a tap never asks for fullscreen: the platform provides it, and a game\'s own is prohibited', () => {
  const previousDocument = globalThis.document;
  const previousWindow = globalThis.window;
  const dom = createFakeDom();
  globalThis.document = dom.document;
  globalThis.window = { innerWidth: 844, innerHeight: 390, addEventListener() {}, removeEventListener() {} };
  let asked = 0;
  const app = { requestFullscreen() { asked++; return Promise.resolve(); }, ownerDocument: null };
  const hud = {
    root: dom.document.createElement('div'),
    ctx: {
      dom: { app },
      portal: { name: 'crazygames' },
      app: { getState: () => 'live' },
      settings: { get: () => 64 },
      input: { isTouchEnabled: () => true, getMode: () => 'game', setTouchButton() {}, addTouchLook() {}, setTouchMove() {} },
    },
  };
  const controls = createTouchControls(hud);
  controls.update();
  const root = all(hud.root, (node) => node.classList?.contains('hud-touch'))[0];
  try {
    root.fire('pointerdown', { target: root, pointerId: 1, clientX: 20, clientY: 20 });
    root.fire('pointerup', { target: root, pointerId: 1, clientX: 20, clientY: 20 });
    assert.equal(asked, 0);
  } finally {
    controls.dispose();
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});

test('A7: a tap on the cover asks for fullscreen (and so the landscape lock)', () => {
  const previousDocument = globalThis.document;
  const previousWindow = globalThis.window;
  const dom = createFakeDom();
  globalThis.document = dom.document;
  globalThis.window = { innerWidth: 390, innerHeight: 844, addEventListener() {}, removeEventListener() {} };
  let asked = 0;
  const app = { requestFullscreen() { asked++; return Promise.resolve(); }, ownerDocument: null };
  const hud = {
    root: dom.document.createElement('div'),
    ctx: {
      dom: { app },
      app: { getState: () => 'live' },
      settings: { get: () => 64 },
      input: { isTouchEnabled: () => true, getMode: () => 'game', setTouchButton() {}, addTouchLook() {}, setTouchMove() {} },
    },
  };
  const controls = createTouchControls(hud);
  controls.update();
  const root = all(hud.root, (node) => node.classList?.contains('hud-touch'))[0];
  const cover = all(root, (node) => node.classList?.contains('hud-touch__rotate'))[0];
  try {
    cover.closest = () => null;
    root.fire('pointerdown', { target: cover, pointerId: 4, clientX: 200, clientY: 400 });
    root.fire('pointerup', { target: cover, pointerId: 4, clientX: 200, clientY: 400 });
    assert.equal(asked, 1);
  } finally {
    controls.dispose();
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});

test('chat on touch: a chat glyph button routed as chat_all, beside scoreboard and pause', () => {
  const h = setup();
  try {
    const chat = buttonFor(h.buttons, 'chat_all', 'chat');
    assert.ok(chat, 'a chat button in the touch layer');
    assert.equal(chat.getAttribute('aria-label'), 'Chat');
    assert.ok(chat.children.some((child) => child.tagName === 'SVG'), 'chat draws its bubble glyph');
    h.root.fire('pointerdown', { target: chat, pointerId: 31, clientX: 700, clientY: 20 });
    h.root.fire('pointerup', { target: chat, pointerId: 31 });
    assert.deepEqual(h.calls.buttons, [['chat_all', true, 31], ['chat_all', false, 31]], 'press and release reach setTouchButton as chat_all');
  } finally {
    h.close();
  }
});

test('placeSlots does not re-measure every frame: rects are read once until something changes', () => {
  const h = setup();
  try {
    const weapon = h.dom.document.createElement('div');
    weapon.className = 'hud-weapon';
    let reads = 0;
    for (const [slot, top] of [[0, 100], [1, 162], [2, 224]]) {
      const card = h.dom.document.createElement('button');
      card.className = 'hud-weapon__card';
      card.setAttribute('data-slot', String(slot));
      card.getBoundingClientRect = () => { reads++; return { left: 300, top, width: 180, height: 56, right: 480, bottom: top + 56 }; };
      weapon.append(card);
    }
    h.root.parentElement.append(weapon);
    h.root.parentElement.getBoundingClientRect = () => { reads++; return { left: 0, top: 0, width: 844, height: 390, right: 844, bottom: 390 }; };
    h.controls.update();
    const afterFirst = reads;
    assert.ok(afterFirst >= 2, 'the first placement measures');
    h.controls.update();
    h.controls.update();
    assert.equal(reads, afterFirst, 'later frames read no rects while nothing changed');
  } finally {
    h.close();
  }
});

test('a touch pointerdown is a first gesture (audio unlock): noteTouch calls gesture()', () => {
  const h = inputHarness({ coarse: true });
  try {
    let gestures = 0;
    h.events.on(EV.FIRST_GESTURE, () => { gestures++; });
    h.win.fire('pointerdown', { pointerType: 'mouse', pointerId: 40 });
    assert.equal(gestures, 0, 'a mouse pointerdown alone is not the touch path');
    h.win.fire('pointerdown', { pointerType: 'touch', pointerId: 41 });
    assert.equal(gestures, 1, 'the first touch emits FIRST_GESTURE, so audio unlocks on touch');
    assert.equal(h.input.getDevice(), 'touch', 'and takes the device');
    h.win.fire('pointerdown', { pointerType: 'touch', pointerId: 42 });
    assert.equal(gestures, 1, 'still once a session');
  } finally {
    h.input.dispose();
  }
});
