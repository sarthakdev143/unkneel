// The pause menu (CONTRACT 9.12), the clean design the owner approved on 2026-11-20: the match
// stays in view under a light veil that darkens toward the left third, where a short text menu
// stands (Resume, Loadout, Settings, Controls, then Leave match), under a quiet header (Paused, the
// map and mode, the score and the clock), with "[Esc] Resume" at the foot. No card, no plates, no
// blur. The items are real buttons in one Up / Down group, so the keyboard, the d-pad (arrows) and
// pad A (a click on the focused button) all walk and pick them; the first focus is Resume.
//
// UX journey A2: on a short screen (a phone held sideways, 844 x 390 and smaller) RESUME and LEAVE
// MATCH must both be on the first screen, so below 500 px of height the menu moves into a second
// column, and a finger sees no "[Esc] Resume". Checked in a browser at 844 x 390, 667 x 375 and
// 568 x 320; these pin the rules.
import { canStubCss } from './support/cssStub.js';
import { createSessionKind } from '../client/src/core/sessionKind.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EV, createEventBus } from '../shared/events.js';
import { parseSheet, computed } from './support/cssCascade.js';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const css = read('client/src/ui/shell/pause.css').replace(/\/\*[\s\S]*?\*\//g, '');

/** The body of the first @media block whose query starts with `query`. */
function media(text, query) {
  const at = text.indexOf(`@media ${query}`);
  assert.ok(at >= 0, `an @media ${query} block`);
  let depth = 0;
  for (let i = text.indexOf('{', at); i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}' && --depth === 0) return text.slice(at, i);
  }
  throw new Error('unclosed @media block');
}

const rule = (text, selector) => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = text.match(new RegExp(`(?:^|[}\\s])${escaped}\\s*\\{([^}]*)\\}`));
  assert.ok(m, `a rule for ${selector}`);
  return m[1];
};
/** The desktop sheet: everything outside the @media blocks. */
const desktop = css.replace(/@media[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '');

// The same base declarations, judged on the real built panel through the cascade (the DS339
// pattern): panelPause.js builds .sh-modal--pause, its veil and its items at init, so the harness
// panel carries them; a renamed class or a cascade-order flip now fails where the old text pin
// only saw text. Kept as pins, and say so where they stand: the @media blocks (the cascade helper
// never matches them), the :focus::before tick (a pseudo-element), sheet-wide absences
// (backdrop-filter, a hard-coded Barlow), and the pending item's ink (the base item sets the same
// ink, so a cascaded read cannot tell the two rules apart).
const PAUSE_RULES = parseSheet(css);
const domOpts = canStubCss ? {} : { skip: 'node:module registerHooks is not available in this Node version' };
const chainOf = (el) => {
  const chain = [];
  for (let n = el; n; n = n.parentElement) chain.unshift({ tag: n.tagName, classes: (n.className || '').split(/\s+/).filter(Boolean) });
  return chain;
};
const cssOn = (el, prop) => computed(PAUSE_RULES, chainOf(el), prop);

test('the pause panel brings its own sheet, and the old card rules are gone from panels.css', () => {
  // Kept as pins: that pause.css reaches the bundle is a build-time import (stubbed away under
  // Node), and panels.css is a stylesheet — neither has a headless runtime seam.
  assert.match(read('client/src/ui/shell/panelPause.js'), /import '\.\/pause\.css';/);
  assert.doesNotMatch(read('client/src/ui/shell/panels.css'), /sh-pause/, 'one home for the pause look');
});

test('the match stays in view: a veil that darkens the left third and leaves the right two thirds light', domOpts, async () => {
  await withPause(({ view }) => {
    const veil = cssOn(all(view.el, 'sh-pause__veil')[0], 'background');
    const stops = [...veil.matchAll(/rgba\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*([0-9.]+)\s*\)\s*([0-9.]+)%/g)].map((m) => [Number(m[1]), Number(m[2])]);
    assert.ok(stops.length >= 3, veil);
    assert.match(veil, /linear-gradient\(\s*90deg/, 'from the left edge');
    const [first, last] = [stops[0], stops[stops.length - 1]];
    assert.ok(first[0] >= 0.85 && first[1] === 0, `dark behind the menu: ${first}`);
    assert.ok(last[0] <= 0.3 && last[1] === 100, `light over the match: ${last}`);
    const column = all(view.el, 'sh-pause')[0];
    for (const prop of ['background', 'border-radius', 'box-shadow']) assert.equal(cssOn(column, prop), '', `${prop}: no card behind the menu`);
  });
  // Kept as a pin: backdrop-filter is a whole-sheet absence, so no built element can judge it.
  assert.doesNotMatch(css, /backdrop-filter/, 'no glass');
});

test('the items are quiet tracked words; the selected one (focus, also a scripted one) carries the one brass tick', domOpts, async () => {
  await withPause(({ view }) => {
    const item = all(view.el, 'sh-pause__item')[0];
    assert.equal(cssOn(item, 'background'), 'none');
    assert.equal(cssOn(item, 'border'), '0');
    assert.equal(cssOn(item, 'text-transform'), 'uppercase');
    assert.equal(cssOn(item, 'height'), 'calc(42 * var(--u))', 'the drawn row height');
    // The item role of the Archivo system: capitals, 600 at 75%, tracked +0.08em, 16 px.
    assert.equal(cssOn(item, 'font-family'), 'var(--bl-font-display)', 'the font is a token: a font swap is one line');
    assert.equal(cssOn(item, 'font-stretch'), 'var(--bl-width-item)');
    assert.equal(cssOn(item, 'font-size'), 'var(--bl-size-item)');
    assert.equal(cssOn(item, 'letter-spacing'), 'var(--bl-track-item)');
    assert.equal(cssOn(view.el, '--sh-pause-accent'), '#c9a66b', 'the muted brass');
  });
  // Kept as pins: the tick is a :focus::before pseudo-element (the cascade never matches one),
  // and a hard-coded Barlow would be a whole-sheet absence no built element can judge.
  const on = rule(desktop, '.sh-pause__item:focus::before');
  assert.match(on, /background:\s*var\(--sh-pause-accent\)/);
  assert.doesNotMatch(css, /font-family:\s*['"]?Barlow/, 'never a hard-coded family');
});

// Kept as pins: the cascade helper never matches @media blocks, so the short-screen rules below
// (both A2 tests) stay text reads.
test('A2: under 500 px tall and 560 px wide, two columns: titles and state left, the whole menu right', () => {
  const m = media(css, '(max-height: 500px) and (min-width: 560px)');
  const box = rule(m, '.sh-pause');
  assert.match(box, /display:\s*grid/);
  assert.match(box, /grid-template-columns:\s*minmax\(0, 1fr\) minmax\(0, 1fr\)/);
  const menu = rule(m, '.sh-pause__menu');
  assert.match(menu, /grid-column:\s*2/);
  assert.match(menu, /grid-row:\s*1 \/ 3/, 'the menu takes the full height of the right column');
  assert.match(menu, /overflow-y:\s*auto/, 'and alone scrolls if the screen is shorter still');
  assert.match(rule(m, '.sh-pause__info'), /grid-column:\s*1/);
  assert.match(rule(m, '.sh-pause__head'), /grid-column:\s*1/);
});

test('A2: under 500 px tall the menu is compact at any width', () => {
  const m = media(css, '(max-height: 500px) {');
  const item = rule(m, '.sh-pause__item');
  const h = Number(item.match(/height:\s*calc\((\d+) \* var\(--u\)\)/)?.[1]);
  assert.ok(h >= 28 && h <= 34, `compact rows, still a finger's height: ${h}`);
  assert.match(rule(m, '.sh-pause__sub'), /display:\s*none/, 'the sub line goes first');
});

// ------------------------------------------------------------------ the panel, in a fake DOM ---

async function withPause(run, params = {}, mode = 'tdm') {
  const { createFakeDom } = await import('./support/fakeDom.js');
  const saved = { document: globalThis.document, window: globalThis.window };
  const dom = createFakeDom();
  const make = dom.document.createElement;
  dom.document.createElement = (tag) => {
    const el = make(tag);
    el.dataset = {};
    const append = el.append;
    el.append = (...kids) => append(...kids.map((k) => (typeof k === 'string' ? dom.document.createTextNode(k) : k)));
    return el;
  };
  dom.document.createElementNS = (_ns, tag) => dom.document.createElement(tag);
  globalThis.document = dom.document;
  globalThis.window = { addEventListener() {}, removeEventListener() {} };
  try {
    const { createPausePanel } = await import('../client/src/ui/shell/panelPause.js');
    const events = createEventBus();
    const calls = [];
    events.on(EV.UI_LEAVE_ROOM, () => calls.push('leave'));
    const ctx = {
      events,
      params,
      session: createSessionKind(params),
      game: {
        getMatch: () => ({ mapId: 'drydock', mode }),
        getTeamScores: () => [34, 29],
        getPhaseTimeLeft: () => 252000,
      },
    };
    const shell = {
      closePanel: (byUser) => calls.push(`close:${byUser}`),
      openPanel: (name) => calls.push(`open:${name}`),
      closeAll: () => calls.push('closeAll'),
    };
    const view = createPausePanel(ctx, shell);
    await run({ dom, view, calls, ctx });
  } finally {
    Object.assign(globalThis, saved);
  }
}
const all = (root, cls, out = []) => {
  if (root.nodeType === 1 && root.classList.contains(cls)) out.push(root);
  for (const k of root.children || []) all(k, cls, out);
  return out;
};

test('the menu: real buttons in one Up / Down group, in the drawn order, Resume first and focused first', domOpts, async () => {
  await withPause(({ dom, view }) => {
    const menu = all(view.el, 'sh-pause__menu')[0];
    assert.ok(menu, 'the menu');
    assert.equal(menu.dataset.nav, 'v', 'the arrows and the d-pad walk it');
    const items = all(menu, 'sh-pause__item');
    assert.deepEqual(items.map((b) => b.tagName), ['BUTTON', 'BUTTON', 'BUTTON', 'BUTTON', 'BUTTON'], 'pad A clicks a focused button');
    assert.deepEqual(items.map((b) => dom.textOf(b)), ['Resume', 'Loadout', 'Settings', 'Controls', 'Leave match'], 'the kit line says Loadout outside the economy (6.9)');
    assert.equal(view.focusTarget(), items[0], 'Resume takes the first focus');
    assert.equal(items[0].dataset.navFirst, '', 'and is where the first arrow lands');
    assert.ok(items[4].classList.contains('sh-pause__item--leave'));
    assert.equal(all(menu, 'sh-pause__rule').length, 1, 'a hairline sets Leave match apart');
  });
});

test('each item does what it says; Resume closes by the player\'s hand (the lock comes back); LEAVE MATCH asks once, in the line', domOpts, async () => {
  await withPause(({ dom, view, calls }) => {
    const items = all(view.el, 'sh-pause__item');
    for (const b of items) b.fire('click');
    assert.deepEqual(calls, ['close:true', 'open:loadout', 'open:settings', 'open:controls'], 'LEAVE MATCH never leaves on its own; the kit line opens the Arsenal');
    const ask = all(view.el, 'sh-confirm')[0];
    assert.equal(ask.hidden, false, 'it asks');
    assert.equal(dom.textOf(all(ask, 'sh-confirm__ask')[0]), "Leave the match? You lose this match's XP.");
    assert.equal(dom.document.activeElement, all(ask, 'sh-confirm__stay')[0], 'STAY has the focus: the safe answer');
    assert.equal(view.onEscape(), true, 'Esc (pad B) is STAY');
    assert.equal(ask.hidden, true);
    assert.equal(dom.document.activeElement, items.at(-1), 'the focus back on LEAVE MATCH');
    items.at(-1).fire('click');
    all(ask, 'sh-confirm__stay')[0].fire('click');
    assert.equal(calls.length, 4, 'STAY stays');
    items.at(-1).fire('click');
    all(ask, 'sh-confirm__go')[0].fire('click');
    assert.deepEqual(calls.slice(4), ['closeAll', 'leave'], 'LEAVE leaves');
  });
});

test('the kit line: an economy match says Buy and opens the buy board; a mode with no economy says Loadout and opens the Arsenal', domOpts, async () => {
  await withPause(({ dom, view, calls }) => {
    const items = all(view.el, 'sh-pause__item');
    assert.equal(dom.textOf(items[1]), 'Buy', 'an economy match (Demolition): the kit is bought, not chosen (6.9)');
    items[1].fire('click');
    assert.deepEqual(calls, ['open:buy'], 'the buy board, not the Arsenal');
  }, {}, 'bomb');
  await withPause(({ dom, view, calls }) => {
    const items = all(view.el, 'sh-pause__item');
    assert.equal(dom.textOf(items[1]), 'Loadout', 'a mode with no economy: the Arsenal is the kit screen');
    items[1].fire('click');
    assert.deepEqual(calls, ['open:loadout']);
  }, {}, 'tdm');
});

test('one selection: the pointer moves the focus, so the tick follows the mouse and the keys alike', domOpts, async () => {
  await withPause(({ dom, view }) => {
    const items = all(view.el, 'sh-pause__item');
    items[0].focus();
    items[2].fire('pointermove');
    assert.equal(dom.document.activeElement, items[2]);
  });
});

test('the header: map and mode, the team scores and the clock', domOpts, async () => {
  await withPause(({ dom, view }) => {
    view.show();
    assert.equal(dom.textOf(all(view.el, 'sh-pause__where')[0]), 'Drydock  /  Classic');
    assert.deepEqual(all(view.el, 'sh-pause__points').map((n) => dom.textOf(n)), ['34', '29']);
    assert.equal(dom.textOf(all(view.el, 'sh-pause__clock')[0]), '4:12');
    assert.equal(dom.textOf(all(view.el, 'sh-pause__title')[0]), 'Paused');
    // v4: no contradiction under the title: only the player's controls pause; the match goes on.
    assert.equal(dom.textOf(all(view.el, 'sh-pause__sub')[0]), 'Only your controls pause. The match goes on.');
    assert.doesNotMatch(dom.textOf(view.el), /keeps running while this menu is open/);
    assert.equal(all(view.el, 'sh-pause__foot').length, 0, 'no "[Esc] Resume" foot: RESUME is the first line');
    assert.equal(all(view.el, 'sh-pause__veil').length, 1, 'the veil is the panel\'s own');
  });
});

test('Training (an offline page) pauses in its own words (firstrun-2): the practice range, no score, no clock, LEAVE TRAINING and nothing lost', domOpts, async () => {
  await withPause(({ dom, view, calls }) => {
    view.show();
    view.update();
    assert.equal(dom.textOf(all(view.el, 'sh-pause__kicker')[0]), 'Practice range', 'never "Match in progress"');
    assert.equal(dom.textOf(all(view.el, 'sh-pause__title')[0]), 'Paused');
    assert.equal(dom.textOf(all(view.el, 'sh-pause__sub')[0]), 'Only your controls pause. Nothing here is scored.');
    assert.equal(dom.textOf(all(view.el, 'sh-pause__where')[0]), 'Drydock', 'the map of the range, no mode');
    assert.equal(all(view.el, 'sh-pause__state').length, 0, 'no score line and no clock: not even their empty row between the hairlines');
    assert.doesNotMatch(dom.textOf(view.el), /match|XP/i, 'no match words, no XP warning');
    const items = all(view.el, 'sh-pause__item');
    assert.equal(dom.textOf(items.at(-1)), 'Leave training');
    items.at(-1).fire('click');
    const ask = all(view.el, 'sh-confirm')[0];
    assert.equal(dom.textOf(all(ask, 'sh-confirm__ask')[0]), 'Leave training?', 'one plain question: nothing is lost');
    all(ask, 'sh-confirm__go')[0].fire('click');
    assert.deepEqual(calls, ['closeAll', 'leave']);
  }, { offline: true });
});

test('one pause panel through a match, Training and a match again (training-inline: the panel is made once a page): its words follow the session at each show', domOpts, async () => {
  await withPause(({ dom, view, ctx }) => {
    const words = () => ({
      kicker: dom.textOf(all(view.el, 'sh-pause__kicker')[0]),
      sub: dom.textOf(all(view.el, 'sh-pause__sub')[0]),
      leave: dom.textOf(all(view.el, 'sh-pause__item').at(-1)),
      state: all(view.el, 'sh-pause__state').length,
      where: dom.textOf(all(view.el, 'sh-pause__where')[0]),
    });
    const ask = () => {
      all(view.el, 'sh-pause__item').at(-1).fire('click');
      const q = dom.textOf(all(all(view.el, 'sh-confirm')[0], 'sh-confirm__ask')[0]);
      view.onEscape();
      return q;
    };
    view.show();
    view.update();
    const match = words();
    assert.equal(match.kicker, 'Match in progress');
    assert.equal(match.leave, 'Leave match');
    assert.equal(match.state, 1, 'the score line and the clock');
    assert.match(ask(), /XP/);
    view.hide();
    ctx.session.begin({ training: true });
    view.show();
    view.update();
    assert.deepEqual(words(), { kicker: 'Practice range', sub: 'Only your controls pause. Nothing here is scored.', leave: 'Leave training', state: 0, where: 'Drydock' });
    assert.equal(ask(), 'Leave training?');
    view.hide();
    ctx.session.end();
    view.show();
    view.update();
    assert.deepEqual(words(), match, 'a match again: the match\'s words, its score line and clock');
    assert.match(ask(), /XP/);
  });
});

// Resume after Esc (CONTRACT 7.7, 9.12; the owner: "resume match is difficult"): while core asks for the
// pointer lock (inside Chrome's exit cooldown it waits for its end) the menu stays up and RESUME says so,
// calmly. The shell drives it (setResuming); tests/ux-resume pins when.
test('RESUME while the lock is being asked for: "Resuming…", calm and busy; back to Resume; a menu shown again starts ready', domOpts, async () => {
  await withPause(({ dom, view }) => {
    const resume = all(view.el, 'sh-pause__item')[0];
    view.setResuming(true);
    assert.equal(dom.textOf(resume), 'Resuming…');
    assert.ok(resume.classList.contains('is-pending'));
    assert.equal(resume.getAttribute('aria-busy'), 'true');
    view.setResuming(false);
    assert.equal(dom.textOf(resume), 'Resume');
    assert.equal(resume.classList.contains('is-pending'), false);
    assert.notEqual(resume.getAttribute('aria-busy'), 'true');
    view.setResuming(true);
    view.hide();
    assert.equal(dom.textOf(resume), 'Resuming…', 'closing on the lock, it fades out as it was');
    view.show();
    assert.equal(dom.textOf(resume), 'Resume', 'the menu shown again starts with RESUME ready');
  });
});

test('Esc on the pause: RESUME says what to do ("Click to resume"); a press makes it "Resuming…"; shown again, it is "Resume"', domOpts, async () => {
  await withPause(({ dom, view }) => {
    const resume = all(view.el, 'sh-pause__item')[0];
    view.askForClick();
    assert.equal(dom.textOf(resume), 'Click to resume');
    view.setResuming(true);
    assert.equal(dom.textOf(resume), 'Resuming…');
    view.askForClick();
    assert.equal(dom.textOf(resume), 'Resuming…', 'never over a press already waiting');
    view.setResuming(false);
    view.askForClick();
    view.hide();
    view.show();
    assert.equal(dom.textOf(resume), 'Resume');
  });
});

// Kept as a pin: the base item already sets this ink, so a cascaded read on the pending item
// cannot tell the .is-pending rule from the base rule, and the absences are about this rule
// alone (the base item sets background and border).
test('"Resuming…" is quiet: a dimmer ink, no plate, nothing that moves or grows', () => {
  const pending = rule(desktop, '.sh-pause__item.is-pending');
  assert.match(pending, /color:\s*var\(--sh-pause-ink-2\)/, pending);
  assert.doesNotMatch(pending, /background|border|transform|width|height|margin|padding|animation/, 'nothing moves or grows');
});
