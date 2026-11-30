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
