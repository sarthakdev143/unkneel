// The killcam's frame (CONTRACT 9.13, 7.5 "Killcam"): whose name the plate carries per shot, and the
// moment's line (the gun, a headshot once, the health left).
import { canStubCss } from './support/cssStub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { momentLine, plateName } from '../client/src/ui/hud/killcamText.js';
import { MODE_IDS } from '../shared/constants.js';
import { createFakeDom } from './support/fakeDom.js';

const r = (over = {}) => ({ label: 'killed', weapon: 'KR-7', headshot: false, killerHp: 64, killerName: 'Brandt', dropperName: '', medals: [], ...over });

test('the moment line: the gun, the health they had left', () => {
  assert.equal(momentLine(r()), 'KR-7  ·  64 HP');
  assert.equal(momentLine(r({ killerHp: 0 })), 'KR-7');
});

test('a headshot is said once: on the line, or by its medal when the kill carries one', () => {
  assert.equal(momentLine(r({ headshot: true })), 'KR-7  ·  Headshot  ·  64 HP');
  assert.equal(momentLine(r({ headshot: true, medals: ['First Blood', 'Headshot'] })), 'KR-7  ·  64 HP');
});


// The chunk itself on a counting fake DOM (its style sheet stubbed under Node).
const opts = canStubCss ? {} : { skip: 'node:module registerHooks is not available in this Node version' };

test('the keys: the loadout key is offered in every mode (only Play of the Match leaves it out)', opts, async () => {
  const { createKillcam } = await import('../client/src/ui/hud/killcam.js');
  const util = await import('../client/src/ui/hud/util.js');
  for (const mode of MODE_IDS) {
    const dom = createFakeDom();
    globalThis.document = dom.document;
    const root = util.h('div', 'hud-root');
    const kc = createKillcam({ root, ctx: {} }, { h: util.h, flag: util.flag, textCell: util.textCell, scaleCell: util.scaleCell, pulse: util.pulse, boundKey: util.boundKey });
    const replay = { ...r(), phase: 'play', shot: 0, shots: 1, progress: 0.2, held: false, scoped: false, hits: 0 };
    kc.update({ game: { getReplay: () => replay, getMatch: () => ({ mode }), getViewSubject: () => null } });
    const [skipKey, skipLabel, boardKey, boardLabel] = dom.byClass(root, 'hud-kc__keys').children;
    assert.equal(dom.textOf(skipKey), 'Space');
    assert.equal(skipKey.classList.contains('is-off') || skipLabel.classList.contains('is-off'), false, `${mode}: the skip key is offered`);
    assert.equal(dom.textOf(boardLabel), mode === 'bomb' ? 'Buy' : 'Loadout', `${mode}: the kit key says what it opens`);
    assert.equal(!boardKey.classList.contains('is-off') && !boardLabel.classList.contains('is-off'), true, `${mode}: the loadout key is offered`);
  }
  // Training is offline Demolition: no economy, so its key is the loadout's (6.9).
  const dom = createFakeDom();
  globalThis.document = dom.document;
  const root = util.h('div', 'hud-root');
  const kc = createKillcam({ root, ctx: { session: { offline: true } } }, { h: util.h, flag: util.flag, textCell: util.textCell, scaleCell: util.scaleCell, pulse: util.pulse, boundKey: util.boundKey });
  const replay = { ...r(), phase: 'play', shot: 0, shots: 1, progress: 0.2, held: false, scoped: false, hits: 0 };
  kc.update({ game: { getReplay: () => replay, getMatch: () => ({ mode: 'bomb' }), getViewSubject: () => null } });
  assert.equal(dom.textOf(dom.byClass(root, 'hud-kc__keys').children[3]), 'Loadout', 'offline Demolition: the key changes the loadout');
});

test('the killcam keys row speaks the device\'s controls: bound keys on kbm, Tap on touch, the pad\'s buttons on a pad (CRITIQUE 10.14)', opts, async () => {
  const { createKillcam } = await import('../client/src/ui/hud/killcam.js');
  const util = await import('../client/src/ui/hud/util.js');
  const keysFor = { jump: 'J', loadout: 'K' };
  const off = (node) => node.classList.contains('is-off');
  const render = (device) => {
    const dom = createFakeDom();
    globalThis.document = dom.document;
    const root = util.h('div', 'hud-root');
    const ctx = { input: { keyFor: (action) => keysFor[action] || '' } };
    const kc = createKillcam({ root, ctx }, { h: util.h, flag: util.flag, textCell: util.textCell, scaleCell: util.scaleCell, pulse: util.pulse, boundKey: util.boundKey });
    const replay = { ...r(), phase: 'play', shot: 0, shots: 1, progress: 0.2, held: false, scoped: false, hits: 0 };
    kc.update({ device, game: { getReplay: () => replay, getMatch: () => ({ mode: 'tdm' }), getViewSubject: () => null } });
    const [skipKey, skipLabel, boardKey, boardLabel] = dom.byClass(root, 'hud-kc__keys').children;
    return { dom, skipKey, skipLabel, boardKey, boardLabel };
  };
  // Keyboard and mouse: unchanged, the player's own bound keys (keyFor is keyboard-only).
  const kbm = render('kbm');
  assert.equal(kbm.dom.textOf(kbm.skipKey), 'J');
  assert.equal(kbm.dom.textOf(kbm.boardKey), 'K');
  assert.equal(kbm.dom.textOf(kbm.boardLabel), 'Loadout');
  assert.ok(!off(kbm.skipKey) && !off(kbm.skipLabel) && !off(kbm.boardKey) && !off(kbm.boardLabel), 'kbm: both entries offered');
  // Touch: a tap skips; no keyboard loadout key is offered (the keyboard binding never leaks).
  const touch = render('touch');
  assert.equal(touch.dom.textOf(touch.skipKey), 'Tap');
  assert.ok(!off(touch.skipKey) && !off(touch.skipLabel), 'touch: the tap prompt stands');
  assert.equal(touch.dom.textOf(touch.boardKey), '', 'touch: no keyboard key in the row');
  assert.ok(off(touch.boardKey) && off(touch.boardLabel), 'touch: the loadout entry is hidden');
  // Gamepad: the pad's own buttons (core/bindings.js, the Controls table), never the keyboard binding.
  const pad = render('gamepad');
  assert.equal(pad.dom.textOf(pad.skipKey), 'A', 'pad: the jump button skips');
  assert.equal(pad.dom.textOf(pad.boardKey), 'Back + Y', 'pad: the loadout chord');
  assert.equal(pad.dom.textOf(pad.boardLabel), 'Loadout');
  assert.ok(!off(pad.skipKey) && !off(pad.skipLabel) && !off(pad.boardKey) && !off(pad.boardLabel), 'pad: both entries offered');
});

test('a direct killcam to match highlight to outcome handoff replaces the previous player and controls', opts, async () => {
  const { createKillcam } = await import('../client/src/ui/hud/killcam.js');
  const util = await import('../client/src/ui/hud/util.js');
  const dom = createFakeDom();
  globalThis.document = dom.document;
  const root = util.h('div', 'hud-root');
  const kc = createKillcam({ root, ctx: {} }, util);
  const replay = r({ kind: 'killcam', phase: 'play', shot: 0, progress: 0.9, hits: 1 });
  const S = { game: { getReplay: () => replay } };
  kc.update(S);
  assert.equal(dom.textOf(dom.byClass(root, 'hud-kc__name')), 'Brandt');
  Object.assign(replay, { kind: 'potm', phase: 'title', subjectName: 'Reyes', words: ['Double kill'] });
  kc.update(S);
  assert.equal(dom.textOf(dom.byClass(root, 'hud-kc__cardname')), 'Reyes');
  assert.ok(dom.byClass(root, 'hud-kc__keys').children[2].classList.contains('is-off'));
  replay.phase = 'play';
  kc.update(S);
  assert.equal(dom.textOf(dom.byClass(root, 'hud-kc__name')), 'Reyes');
  Object.assign(replay, { kind: 'finale', phase: 'finale', cardLabel: 'Match end', cardName: 'Alpha' });
  kc.update(S);
  assert.equal(dom.textOf(dom.byClass(root, 'hud-kc__cardname')), 'Alpha');
  assert.equal(dom.textOf(dom.byClass(root, 'hud-kc__name')), '');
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

test('Play of the Match clip: filmed in the play phase, Save offered as it ends, a skip keeps nothing', opts, async () => {
  const { createKillcam } = await import('../client/src/ui/hud/killcam.js');
  const util = await import('../client/src/ui/hud/util.js');
  // A fake MediaRecorder (the real encode is never run under Node).
  const made = [];
  class FakeMediaRecorder {
    constructor(stream, o) { this.stream = stream; this.opts = o; this.mimeType = o?.mimeType || 'video/webm'; this.state = 'inactive'; made.push(this); }
    static isTypeSupported(m) { return m === 'video/webm'; }
    start() { this.state = 'recording'; }
    stop() { this.state = 'inactive'; this.ondataavailable?.({ data: new Blob(['tail']) }); this.onstop?.(); }
    feed(t) { this.ondataavailable?.({ data: new Blob([t]) }); }
  }
  const prevMR = globalThis.MediaRecorder;
  globalThis.MediaRecorder = FakeMediaRecorder;
  const flush = () => new Promise((res) => setImmediate(res));
  const make = () => {
    const dom = createFakeDom();
    globalThis.document = dom.document;
    const skips = [];
    const ctx = {
      events: { emit: (n) => skips.push(n) },
      input: { isPointerLocked: () => false, getBindings: () => [] },
      dom: { canvas: { captureStream: (fps) => ({ tracks: [], fps }) } },
    };
    const root = util.h('div', 'hud-root');
    const kc = createKillcam({ root, ctx }, { h: util.h, flag: util.flag, textCell: util.textCell, scaleCell: util.scaleCell, pulse: util.pulse, boundKey: util.boundKey });
    let cur = { kind: 'potm', phase: 'title', label: 'potm', shot: 0, shots: 1, progress: 0, held: true, scoped: false, hits: 0, outro: false, subjectName: 'Brandt', killerName: 'Brandt', words: [], medals: [] };
    const S = { game: { getReplay: () => cur, getViewSubject: () => null } };
    return { dom, root, kc, S, skips, set: (r) => { cur = r; } };
  };
  try {
    // A played-out moment: recording in `play` (outro included), kept at its end, Save offered under the outcome moment.
    const a = make();
    const save = a.dom.byClass(a.root, 'hud-kc__save');
    assert.ok(save, 'the Save clip download is in the frame');
    assert.equal(a.dom.textOf(save), 'Save clip');
    assert.ok(save.classList.contains('is-off'), 'no offer before anything is recorded');
    a.set({ ...a.S.game.getReplay(), phase: 'play', progress: 0.5 });
    a.kc.update(a.S);
    assert.equal(made.length, 1, 'the play phase starts one recording');
    assert.equal(made[0].stream.fps, 30);
    made[0].feed('head');
    assert.ok(save.classList.contains('is-off'), 'not offered while it is still filming');
    a.set({ ...a.S.game.getReplay(), outro: true, progress: 0.99 });
    a.kc.update(a.S);
    assert.ok(save.classList.contains('is-off'), 'still filming through the outro, to the replay end');
    a.set({ ...a.S.game.getReplay(), kind: 'finale', phase: 'finale', outro: false });
    a.kc.update(a.S);
    await flush();
    assert.equal(save.classList.contains('is-off'), false, 'offered once the recording stopped at the replay end');
    assert.equal(save.attributes.download, 'unkneel-potm.webm');
    assert.match(save.attributes.href || '', /^blob:/);
    const tap = save.fire('pointerdown');
    assert.equal(tap.stopped, true, 'a tap on Save never reaches the frame skip');
    assert.equal(a.skips.length, 0);
    // The keys row's standing order is untouched (Save is appended after Skip/Loadout).
    const kids = a.dom.byClass(a.root, 'hud-kc__keys').children;
    assert.equal(kids.length, 5);
    assert.equal(kids[4], save);
    a.kc.hidden();
    assert.ok(save.classList.contains('is-off'), 'leaving the match releases the clip');
    // A skip: the replay ends with no outro, and nothing is kept or offered.
    const b = make();
    const saveB = b.dom.byClass(b.root, 'hud-kc__save');
    b.set({ ...b.S.game.getReplay(), phase: 'play', progress: 0.3 });
    b.kc.update(b.S);
    assert.equal(made.length, 2);
    made[1].feed('partial');
    b.set(null);
    b.kc.update(b.S);
    await flush();
    assert.ok(saveB.classList.contains('is-off'), 'a skipped replay offers no clip');
  } finally {
    if (prevMR === undefined) delete globalThis.MediaRecorder; else globalThis.MediaRecorder = prevMR;
  }
});

test('a tap on a regular killcam frame skips it (Tier 1.5: touch has no jump button while dead)', opts, async () => {
  const { createKillcam } = await import('../client/src/ui/hud/killcam.js');
  const util = await import('../client/src/ui/hud/util.js');
  const dom = createFakeDom();
  globalThis.document = dom.document;
  const skips = [];
  const ctx = {
    events: { emit: (n) => skips.push(n) },
    input: { isPointerLocked: () => false, getBindings: () => [] },
  };
  const root = util.h('div', 'hud-root');
  const kc = createKillcam({ root, ctx }, { h: util.h, flag: util.flag, textCell: util.textCell, scaleCell: util.scaleCell, pulse: util.pulse, boundKey: util.boundKey });
  const replay = { ...r(), kind: 'killcam', phase: 'play', shot: 0, shots: 1, progress: 0.4, held: false, scoped: false, hits: 0 };
  kc.update({ device: 'touch', game: { getReplay: () => replay, getMatch: () => ({ mode: 'tdm' }), getViewSubject: () => null } });
  const frame = dom.byClass(root, 'hud-kc');
  assert.ok(frame.classList.contains('is-on'), 'the regular killcam frame is on');
  assert.equal(frame.classList.contains('is-potm'), false, 'a regular killcam is not POTM (the frame class the CSS used to require)');
  frame.fire('pointerdown');
  assert.deepEqual(skips, ['ui:skipreplay'], 'the tap emits the skip a touch player can actually reach');
});
