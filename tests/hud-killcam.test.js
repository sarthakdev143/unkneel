// The killcam's frame (CONTRACT 9.13, 7.5 "Killcam"): whose name the plate carries per shot, and the
// moment's line (the gun, a headshot once, the health left; a bleed-out says so).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as nodeModule from 'node:module';
import { momentLine, plateName } from '../client/src/ui/hud/killcamText.js';
import { createFakeDom } from '../client/src/ui/hud/dev/fakeDom.js';

const r = (over = {}) => ({ label: 'killed', weapon: 'KR-7', headshot: false, killerHp: 64, killerName: 'Brandt', dropperName: '', medals: [], ...over });

test('the moment line: the gun, the health they had left', () => {
  assert.equal(momentLine(r()), 'KR-7  ·  64 HP');
  assert.equal(momentLine(r({ killerHp: 0 })), 'KR-7');
});

test('a headshot is said once: on the line, or by its medal when the kill carries one', () => {
  assert.equal(momentLine(r({ headshot: true })), 'KR-7  ·  Headshot  ·  64 HP');
  assert.equal(momentLine(r({ headshot: true, medals: ['First Blood', 'Headshot'] })), 'KR-7  ·  64 HP');
});

test('a two-shot names the dropper, then the finisher; a bleed-out the dropper, and says it', () => {
  assert.equal(plateName(r({ label: 'dropped', dropperName: 'Marlow' })), 'Marlow');
  assert.equal(plateName(r({ label: 'finished', dropperName: 'Marlow' })), 'Brandt');
  assert.equal(plateName(r({ label: 'bled', dropperName: 'Marlow' })), 'Marlow');
  assert.equal(momentLine(r({ label: 'bled' })), 'Bled out');
  assert.equal(momentLine(r({ label: 'dropped' })), '');
});

// The chunk itself on a counting fake DOM (its style sheet stubbed under Node).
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

test('the keys: Gun Game offers no loadout key (L does nothing there, the ladder equips); every other mode does', opts, async () => {
  const { createKillcam } = await import('../client/src/ui/hud/killcam.js');
  const util = await import('../client/src/ui/hud/util.js');
  for (const [mode, offered] of [['gungame', false], ['tdm', true], ['rise', true]]) {
    const dom = createFakeDom();
    globalThis.document = dom.document;
    const root = util.h('div', 'hud-root');
    const kc = createKillcam({ root, ctx: {} }, { h: util.h, flag: util.flag, textCell: util.textCell, scaleCell: util.scaleCell, pulse: util.pulse, boundKey: util.boundKey });
    const replay = { ...r(), phase: 'play', shot: 0, shots: 1, progress: 0.2, held: false, scoped: false, hits: 0 };
    kc.update({ game: { getReplay: () => replay, getMatch: () => ({ mode }), getViewSubject: () => null } });
    const [skipKey, skipLabel, boardKey, boardLabel] = dom.byClass(root, 'hud-kc__keys').children;
    assert.equal(dom.textOf(skipKey), 'Space');
    assert.equal(skipKey.classList.contains('is-off') || skipLabel.classList.contains('is-off'), false, `${mode}: the skip key is offered`);
    assert.equal(dom.textOf(boardLabel), 'Loadout');
    assert.equal(!boardKey.classList.contains('is-off') && !boardLabel.classList.contains('is-off'), offered, `${mode}: the loadout key ${offered ? 'offered' : 'hidden'}`);
  }
});

test('Play of the Match: its card, then its frame (its title in the top bar, the name and its words, Skip alone), its black at the end', opts, async () => {
  const { createKillcam, POTM_TITLE } = await import('../client/src/ui/hud/killcam.js');
  const { potmLine } = await import('../client/src/ui/hud/killcamText.js');
  const util = await import('../client/src/ui/hud/util.js');
  const dom = createFakeDom();
  globalThis.document = dom.document;
  const keys = [];
  globalThis.window = { addEventListener: (type, fn) => type === 'keydown' && keys.push(fn) };
  const skips = [];
  let locked = false;
  const ctx = {
    events: { emit: (name) => skips.push(name) },
    input: { isPointerLocked: () => locked, getBindings: () => [{ action: 'jump', codes: ['Space'] }] },
  };
  const root = util.h('div', 'hud-root');
  const kc = createKillcam({ root, ctx }, { h: util.h, flag: util.flag, textCell: util.textCell, scaleCell: util.scaleCell, pulse: util.pulse, boundKey: util.boundKey });
  delete globalThis.window;
  const r = { kind: 'potm', phase: 'title', label: 'potm', shot: 0, shots: 1, progress: 0, held: true, scoped: false, hits: 0, outro: false, subjectName: 'Brandt', killerName: 'Brandt', words: ['Triple kill', 'Match winner', 'KR-7'], medals: [] };
  const S = { game: { getReplay: () => r, getMatch: () => ({ mode: 'tdm' }), getViewSubject: () => null } };
  kc.update(S);
  const card = dom.byClass(root, 'hud-kc__card');
  assert.ok(card.classList.contains('is-on'), 'the card is up');
  assert.match(dom.textOf(card), /Play of the Match/);
  assert.match(dom.textOf(card), /Brandt/);
  assert.equal(potmLine(r), 'Triple kill  ·  Match winner  ·  KR-7');
  assert.ok(root.classList.contains('is-potm'), 'the kill feed steps aside');
  // Before the replay plays a key is no skip.
  keys[0]({ code: 'Space', target: null, preventDefault() {} });
  assert.equal(skips.length, 0);
  r.phase = 'cut';
  kc.update(S);
  assert.ok(card.classList.contains('is-on'), 'the card holds through the cut (its first frame drawn under it)');
  r.phase = 'play';
  r.progress = 0.4;
  kc.update(S);
  assert.equal(card.classList.contains('is-on'), false, 'the card goes once the replay plays');
  assert.equal(dom.textOf(dom.byClass(root, 'hud-kc__tagmain')), POTM_TITLE);
  assert.equal(dom.textOf(dom.byClass(root, 'hud-kc__name')), 'Brandt');
  const [, , boardKey, boardLabel] = dom.byClass(root, 'hud-kc__keys').children;
  assert.ok(boardKey.classList.contains('is-off') && boardLabel.classList.contains('is-off'), 'no loadout key: the match is over');
  // A free pointer: the jump key (or Enter) skips through the HUD; a captured one is the game's (the jump key's buttons).
  keys[0]({ code: 'KeyW', target: null, preventDefault() {} });
  keys[0]({ code: 'Space', repeat: true, target: null, preventDefault() {} });
  assert.equal(skips.length, 0);
  keys[0]({ code: 'Space', target: null, preventDefault() {} });
  keys[0]({ code: 'Enter', target: null, preventDefault() {} });
  assert.deepEqual(skips, ['ui:skipreplay', 'ui:skipreplay']);
  locked = true;
  keys[0]({ code: 'Space', target: null, preventDefault() {} });
  assert.equal(skips.length, 2);
  // The end: the black, kept under the HUD's own fade as the Debrief comes.
  r.outro = true;
  kc.update(S);
  const black = dom.byClass(root, 'hud-kc__black');
  assert.ok(black.classList.contains('is-on'));
  kc.hidden();
  assert.ok(black.classList.contains('is-on'), 'still black while the HUD fades');
  assert.equal(root.classList.contains('is-potm'), false);
  kc.update({ game: { getReplay: () => null } });
  assert.equal(black.classList.contains('is-on'), false, 'gone by the next match');
});
