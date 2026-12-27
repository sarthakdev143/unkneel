// Polish pass 4 (2026-11-26, the owner: more micro-interactions), the shell's side on the small DOM of
// tests/support/v3dom.js, the whole shell as a browser runs it (CONTRACT 9.12 "Micro-interactions,
// pass 2"): a hover on a control whose click is its own still ticks; a press says one sound even when
// its handler repaints what was pressed; the Pause opens with a toggle and Esc answering its question
// says back; the lobby's Esc, its match setup and its chat; CREATE ROOM busy on its way; and the sheets'
// small motions (the shared press, the fades, the Debrief's unlock line, the underline and the key
// settle). Settings and Controls are in uishell-settings-panels, the Debrief's unlock in
// uishell-postmatch-debrief, Profile in uishell-profile-panel, the HUD's chat in hud-widgets, F9 in
// netplay-gunfeel.
import { canStubCss } from './support/cssStub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EV, createEventBus } from '../shared/events.js';
import { TEAM } from '../shared/constants.js';
import { installDom, textOf } from './support/v3dom.js';
import { parseSheet, sheetAt } from './support/cssCascade.js';

const opts = canStubCss ? {} : { skip: 'node:module registerHooks is not available in this Node version' };
const mod = canStubCss
  ? {
      shell: await import('../client/src/ui/shell/index.js'),
      sounds: await import('../client/src/ui/shell/sounds.js'),
    }
  : null;
const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const raw = (rel) => read(`client/src/ui/${rel}`).replace(/\/\*[\s\S]*?\*\//g, '');
const sheet = (rel) => parseSheet(read(`client/src/ui/${rel}`));
/** The declarations of every rule whose selector list holds `selector` exactly, in sheet order (the last wins). */
function decls(rules, selector) {
  const hits = rules.filter((x) => x.selectors.includes(selector));
  return hits.length ? Object.assign({}, ...hits.map((r) => Object.fromEntries([...r.decls].map(([k, v]) => [k, v.value])))) : null;
}

/**
 * Under reduced motion `selector` gets `prop: value` from a prefers-reduced-motion block that comes after
 * every plain rule naming it with `motion` (transition or animation): an earlier block would lose to it.
 */
function reducedWins(rel, selector, prop, value, motion) {
  const css = read(`client/src/ui/${rel}`).replace(/\/\*[\s\S]*?\*\//g, '');
  const blocks = [];
  for (const m of css.matchAll(/@media \(prefers-reduced-motion: reduce\)\s*\{/g)) {
    let depth = 1;
    let j = m.index + m[0].length;
    for (; j < css.length && depth; j++) depth += css[j] === '{' ? 1 : css[j] === '}' ? -1 : 0;
    blocks.push({ from: m.index, to: j, rules: parseSheet(css.slice(m.index + m[0].length, j - 1)) });
  }
  const wins = blocks.filter((b) => b.rules.some((r) => r.selectors.includes(selector) && r.decls.get(prop)?.value === value));
  assert.ok(wins.length, `${rel}: ${selector} has ${prop}: ${value} under reduced motion`);
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const plain = [...css.matchAll(new RegExp(`${esc}(?=[\\s,{])[^{}]*\\{[^}]*\\b${motion}\\s*:`, 'g'))].map((m) => m.index).filter((at) => !blocks.some((b) => at > b.from && at < b.to));
  assert.ok(plain.length, `${rel}: ${selector} has a ${motion} to take away`);
  assert.ok(wins.at(-1).from > Math.max(...plain), `${rel}: ${selector}'s reduced-motion rule comes after its ${motion}`);
}

const LOBBY_ROOM = () => ({
  code: 'K7M2Q',
  hostId: 1,
  phase: 'lobby',
  maxPlayers: 12,
  settings: { mapId: 'drydock', mode: 'tdm', scoreLimit: 50, timeLimit: 10, botCount: 1, botDifficulty: 'regular', isPublic: false },
  players: [
    { id: 1, name: 'Vik', team: TEAM.ALPHA, isBot: false, isHost: true, ping: 24, loaded: true, ready: false, level: 14, title: '', card: 'card_basic', supporter: false, loadout: { primary: 'kr7', secondary: 'p9', tactical: 'flash' } },
    { id: 2, name: 'Rook', team: TEAM.BRAVO, isBot: false, isHost: false, ping: 30, loaded: true, ready: true, level: 3, title: '', card: 'card_basic', supporter: false, loadout: { primary: 'kr7', secondary: 'p9', tactical: 'flash' } },
  ],
});
const MATCH_ROOM = () => ({ code: 'ABCDE', phase: 'match', settings: { isPublic: true, mode: 'tdm', mapId: 'drydock' }, players: [{ id: 1, name: 'Vik', team: 1, isBot: false }] });

/** The whole shell on a fake ctx, starting in `state`. */
function withShell({ state: start = 'menu', room = MATCH_ROOM(), status = 'open', params = {} } = {}, fn) {
  const dom = installDom();
  // <video> as a browser has it (livingPlate.js): play() granted at once.
  const make = dom.doc.createElement;
  dom.doc.createElement = (tag) => {
    const el = make(tag);
    if (tag === 'video') Object.assign(el, { play: () => ({ then: (ok) => ok() }), pause() {}, load() {} });
    return el;
  };
  const events = createEventBus();
  let state = start;
  const shellLayer = dom.doc.createElement('div');
  const overlay = dom.doc.createElement('div');
  dom.doc.body.append(shellLayer, overlay);
  const errors = [];
  const sounds = [];
  events.on(EV.UI_SOUND, (p) => sounds.push(p.id));
  const sent = [];
  for (const ev of [EV.UI_CHAT_SEND, EV.UI_LEAVE_ROOM, EV.UI_CREATE_ROOM, EV.UI_JOIN_ROOM]) events.on(ev, (p) => sent.push([ev, p]));
  const match = { matchId: 9, mode: 'tdm', mapId: 'drydock', scoreLimit: 50, timeLimitMs: 600000, phase: 2, teamScores: [3, 2] };
  const loadout = { primary: 'kr7', secondary: 'p9', tactical: 'flash' };
  const ctx = {
    events,
    params,
    dom: { shell: shellLayer, overlay },
    debug: { reportError: (s, e) => errors.push(`${s}: ${e && e.message}`), registerCommand() {} },
    settings: { get: (k) => (k === 'callsign' ? 'Vik' : k === 'loadout' ? loadout : undefined), set() {} },
    app: { getState: () => state, getPrevState: () => 'menu', isInMatch: () => ['loading', 'preround', 'live', 'postmatch'].includes(state) },
    net: { getStatus: () => status, getPing: () => 20 },
    input: { getBindings: () => [], isPointerLocked: () => false, getDevice: () => 'kbm', isTouchEnabled: () => false },
    game: {
      getRoom: () => room, getLocalId: () => 1, getLocalView: () => ({ alive: true, active: true }), getProfile: () => null, getAccountConfig: () => null,
      getLoadout: () => loadout, getMatch: () => (state === 'lobby' ? null : match), getResult: () => null, getPhase: () => 2, getProgress: () => null,
      getTeamOf: () => 1, getPlayerName: (id) => room.players.find((p) => p.id === id)?.name || '', getScores: () => [], getTeamScores: () => [3, 2], getPhaseTimeLeft: () => 60000,
      isHost: () => room.hostId === 1, getSelectableMaps: () => [{ id: 'drydock', name: 'Drydock' }, { id: 'sandhaven', name: 'Sandhaven' }],
    },
    engine: null,
  };
  const shell = mod.shell.createShell();
  shell.init(ctx);
  const go = (next) => {
    const prev = state;
    state = next;
    events.emit(EV.APP_STATE, { state: next, prev });
  };
  const done = () => {
    shell.dispose();
    dom.restore();
  };
  // An async fn (a lazy panel's chunk to wait for) tidies up when it is done.
  let later = false;
  try {
    const run = fn({ dom, ctx, shell, events, go, shellLayer, sounds, sent, errors, said: () => sounds.filter((s) => s !== 'hover').splice(0) });
    if (run && typeof run.then === 'function') {
      later = true;
      return run.finally(done);
    }
  } finally {
    if (!later) done();
  }
}
/** The Private room is a chunk of its own (firstrun-2): open it and wait for it. */
async function openRoom(shell) {
  shell.openPanel('room');
  await shell.panelReady('room');
  for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r));
}
/** What was said since the list was last emptied, hovers left out; empties it. */
const take = (sounds) => sounds.splice(0).filter((s) => s !== 'hover');
const over = (el) => el.dispatchEvent({ type: 'pointerover', bubbles: true });

test('hover: a control whose click is its own (data-sound="none": the Arsenal\'s cards, tabs and finishes) still ticks under the pointer; its click stays its own', opts, () => {
  withShell({}, ({ dom, shell, shellLayer, sounds, errors }) => {
    shell.openPanel('loadout');
    const card = shellLayer.querySelector('.sh-card[data-id="vesper"]') || shellLayer.querySelector('.sh-card:not(.is-on)');
    assert.equal(card.dataset.sound, 'none');
    sounds.length = 0;
    dom.advance(100);
    over(card);
    assert.deepEqual(sounds, ['hover'], 'a card ticks');
    for (const sel of ['.sh-tab', '.sh-sw']) {
      dom.advance(100);
      sounds.length = 0;
      over(shellLayer.querySelector(sel));
      assert.deepEqual(sounds, ['hover'], `${sel} ticks`);
    }
    sounds.length = 0;
    dom.tap(card);
    assert.deepEqual(take(sounds), ['equip'], 'the press: the item\'s own sound, no click with it');
    const frame = card.querySelector('.sh-card__frame');
    assert.ok(frame.classList.contains('is-drawing'), 'the equip frame starts drawing');
    // The draw holds the class for DRAW_MS (360 — proven against the 340 ms CSS total below). The fake
    // clock's timers run on flush(), advance() only moves performance.now, and neither records the
    // delay a setTimeout was given — so observe the delay the page itself asks for, then run it.
    let asked = null;
    const realTimeout = globalThis.setTimeout;
    globalThis.setTimeout = (fn, ms, ...a) => { asked = ms; return realTimeout(fn, ms, ...a); };
    try {
      // Re-tap to equip again under the spy (a fresh card frame, a fresh timeout).
      const card2 = shellLayer.querySelector('.sh-card:not(.is-on)') || shellLayer.querySelector('.sh-card[data-id="kr7"]');
      dom.tap(card2);
      assert.ok(asked >= 339, `the draw timeout covers the 340 ms CSS total (asked ${asked} ms)`);
      dom.advance(339);
      assert.ok(card2.querySelector('.sh-card__frame').classList.contains('is-drawing'), 'still drawing at 339 ms of fake time: no edge snaps off mid-fade');
      dom.flush();
      assert.ok(!card2.querySelector('.sh-card__frame').classList.contains('is-drawing'), 'the drawing class is gone once its timeout has run');
    } finally {
      globalThis.setTimeout = realTimeout;
    }
    assert.deepEqual(errors, []);
  });
});

test('review: a finger has no hover: a tap (pointerType touch) on a control plays only its own sound, a mouse or a pen over it ticks', opts, () => {
  const dom = installDom();
  try {
    const events = createEventBus();
    const ids = [];
    events.on(EV.UI_SOUND, (p) => ids.push(p.id));
    const root = dom.doc.createElement('div');
    dom.doc.body.append(root);
    const card = dom.doc.createElement('button');
    card.dataset.sound = 'none';
    const other = dom.doc.createElement('button');
    root.append(card, other);
    const sounds = mod.sounds.createSounds({ events }, [root]);
    root.fire('pointerover', { target: card, pointerType: 'touch' });
    dom.tap(card);
    assert.deepEqual(ids, [], 'a tap on an Arsenal card: no hover, and its click is its own');
    dom.advance(100);
    root.fire('pointerover', { target: other, pointerType: 'touch' });
    dom.tap(other);
    assert.deepEqual(ids, ['click'], 'a tap on a button: its click alone');
    dom.advance(100);
    root.fire('pointerover', { target: card, pointerType: 'mouse' });
    assert.deepEqual(ids, ['click', 'hover'], 'a mouse ticks');
    dom.advance(100);
    root.fire('pointerover', { target: other, pointerType: 'pen' });
    assert.deepEqual(ids, ['click', 'hover', 'hover'], 'so does a pen');
    sounds.dispose();
  } finally {
    dom.restore();
  }
});

test('review: JOIN ROOM with no callsign says error alone (never confirm with it); Enter in the field the same; a good name confirms', opts, () => {
  withShell({ params: { room: 'ABCDE' } }, ({ dom, shell, shellLayer, sounds, sent, errors }) => {
    shell.openPanel('join');
    assert.equal(shell.getPanel(), 'join');
    const field = shellLayer.querySelector('.sh-join__field input');
    const joinBtn = [...shellLayer.querySelectorAll('button')].find((b) => b.textContent.includes('Join room'));
    field.value = '';
    take(sounds);
    dom.tap(joinBtn);
    assert.deepEqual(take(sounds), ['error'], 'the press: error, once');
    assert.equal(sent.filter(([ev]) => ev === EV.UI_JOIN_ROOM).length, 0);
    field.focus();
    dom.press('Enter');
    assert.deepEqual(take(sounds), ['error'], 'Enter in the field: error, once');
    field.value = 'Vik';
    dom.tap(joinBtn);
    assert.deepEqual(take(sounds), ['confirm'], 'a good name: confirm');
    assert.deepEqual(sent.filter(([ev]) => ev === EV.UI_JOIN_ROOM).map(([, p]) => p.name), ['Vik']);
    assert.deepEqual(errors, []);
  });
});

test('review: a lobby chat line fades in when it comes, never again when the lobby comes back', opts, () => {
  withShell({ state: 'lobby', room: LOBBY_ROOM() }, ({ events, go, shellLayer, errors }) => {
    const fresh = () => [...shellLayer.querySelectorAll('.sh-chat__line')].filter((l) => l.classList.contains('is-new')).map((l) => l.textContent);
    assert.deepEqual(fresh(), [], 'the empty-log line is no arrival');
    events.emit(EV.CHAT, { from: 2, name: 'Rook', team: false, text: 'gl hf', relation: 'friendly' });
    assert.deepEqual(fresh(), ['Rookgl hf'], 'a line that comes while the lobby shows fades in');
    go('menu');
    go('lobby');
    assert.equal(shellLayer.querySelectorAll('.sh-chat__line').length > 0, true);
    assert.deepEqual(fresh(), [], 'the lobby back: its lines stand, none fades again');
    events.emit(EV.CHAT, { from: 2, name: 'Rook', team: false, text: 'go', relation: 'friendly' });
    assert.deepEqual(fresh(), ['Rookgo']);
    assert.deepEqual(errors, []);
  });
});

test('a press says its sound once even when its own handler repaints the element pressed (a key cap that starts the wait)', opts, () => {
  const dom = installDom();
  try {
    const events = createEventBus();
    const ids = [];
    events.on(EV.UI_SOUND, (p) => ids.push(p.id));
    const root = dom.doc.createElement('div');
    dom.doc.body.append(root);
    const row = dom.doc.createElement('button');
    row.dataset.sound = 'click';
    const cap = dom.doc.createElement('span');
    row.append(cap);
    root.append(row);
    // The row repaints its caps on the press: the one pressed leaves the tree mid-dispatch.
    row.addEventListener('click', () => row.replaceChildren(dom.doc.createElement('span')));
    const sounds = mod.sounds.createSounds({ events }, [root]);
    dom.tap(cap);
    assert.deepEqual(ids, ['click'], 'once');
    dom.tap(row.children[0]);
    assert.deepEqual(ids, ['click', 'click']);
    row.disabled = true;
    dom.tap(row.children[0]);
    assert.equal(ids.length, 2, 'a control disabled before the press says nothing');
    sounds.dispose();
  } finally {
    dom.restore();
  }
});

test('the Pause opens with a quiet toggle when the match opens it, never on the way back from a page; Esc answering LEAVE MATCH\'s question says back, once', opts, () => {
  return withShell({ state: 'live' }, async ({ dom, shell, events, shellLayer, sounds, errors }) => {
    // Controls is a chunk of its own (slim-boot): in, as a match's loading screen has it.
    await shell.panelReady('controls');
    sounds.length = 0;
    events.emit(EV.POINTER_LOCK, { locked: false });
    assert.equal(shell.getPanel(), 'pause');
    assert.deepEqual(take(sounds), ['toggle'], 'the lock lost: toggle');
    dom.advance(400);
    const line = (label) => [...shellLayer.querySelectorAll('.sh-pause__item')].find((b) => b.textContent === label);
    dom.tap(line('Controls'));
    assert.equal(shell.getPanel(), 'controls');
    take(sounds);
    dom.key('Escape');
    assert.equal(shell.getPanel(), 'pause', 'back on the pause');
    assert.deepEqual(take(sounds), ['back'], 'the page closing says back; the pause coming back says nothing');
    dom.tap(line('Leave match'));
    assert.ok(!shellLayer.querySelector('.sh-confirm').hidden, 'the question');
    take(sounds);
    dom.key('Escape');
    assert.equal(shellLayer.querySelector('.sh-confirm').hidden, true, 'Esc is STAY');
    assert.equal(shell.getPanel(), 'pause', 'the pause stays');
    assert.deepEqual(take(sounds), ['back'], 'with back, once');
    // The pause key opens it too; closing and opening it again says toggle again.
    events.emit(EV.INPUT_ACTION, { action: 'pause', down: true });
    assert.equal(shell.getPanel(), null);
    take(sounds);
    events.emit(EV.INPUT_ACTION, { action: 'pause', down: true });
    assert.equal(shell.getPanel(), 'pause');
    assert.deepEqual(take(sounds), ['toggle']);
    assert.deepEqual(errors, []);
  });
});

test('lobby: Esc closing the match setup or answering LEAVE ROOM says back; Enter sending a chat line says confirm, as the match\'s chat does', opts, () => {
  withShell({ state: 'lobby', room: LOBBY_ROOM() }, ({ dom, shellLayer, sounds, sent, errors }) => {
    const col = shellLayer.querySelector('.sh-lobby__col');
    const item = (label) => [...shellLayer.querySelectorAll('.sh-lobby__item')].find((b) => b.textContent.startsWith(label));
    dom.tap(item('Match setup'));
    assert.ok(col.classList.contains('is-setup'), 'the setup is open');
    take(sounds);
    dom.key('Escape');
    assert.equal(col.classList.contains('is-setup'), false, 'Esc closes it');
    assert.deepEqual(take(sounds), ['back']);
    dom.tap(item('Leave room'));
    const ask = [...shellLayer.querySelectorAll('.sh-confirm')].find((c) => !c.hidden);
    assert.ok(ask, 'LEAVE ROOM asks');
    take(sounds);
    dom.key('Escape');
    assert.equal(ask.hidden, true, 'Esc is STAY');
    assert.deepEqual(take(sounds), ['back']);
    assert.deepEqual(sent.filter(([ev]) => ev === EV.UI_LEAVE_ROOM), [], 'nobody left');
    const field = shellLayer.querySelector('.sh-chat__field input') || shellLayer.querySelector('input.sh-chat__field') || shellLayer.querySelector('.sh-chat__entry input');
    field.focus();
    field.value = 'gl hf';
    take(sounds);
    dom.press('Enter');
    assert.deepEqual(sent.filter(([ev]) => ev === EV.UI_CHAT_SEND), [[EV.UI_CHAT_SEND, { text: 'gl hf', team: false }]]);
    assert.deepEqual(take(sounds), ['confirm'], 'sent: confirm');
    dom.press('Enter');
    assert.deepEqual(take(sounds), [], 'nothing to send: nothing said');
    const send = shellLayer.querySelector('.sh-chat__send');
    assert.equal(textOf(send), 'Send', 'the send button says what it does, not a key that does not exist where a finger drives (CRITIQUE 1.11)');
    dom.tap(send);
    assert.deepEqual(take(sounds), ['click'], 'the send button with nothing to send: its click');
    field.value = 'go';
    dom.tap(send);
    assert.deepEqual(take(sounds), ['confirm'], 'the key cap that sent: confirm, once');
    assert.equal(sent.filter(([ev]) => ev === EV.UI_CHAT_SEND).length, 2);
    assert.deepEqual(errors, []);
  });
});

test('private room: CREATE ROOM is busy (disabled, its colour kept) while its request is on its way, never the grey of a missing server', opts, async () => {
  await withShell({}, async ({ dom, shell, shellLayer, sent }) => {
    await openRoom(shell);
    const create = shellLayer.querySelector('.sh-room__create');
    assert.ok(create && !create.disabled);
    assert.equal(create.classList.contains('is-busy'), false);
    dom.tap(create);
    assert.equal(sent.filter(([ev]) => ev === EV.UI_CREATE_ROOM).length, 1);
    shell.update?.(1 / 60, {});
    assert.equal(create.disabled, true, 'one request at a time');
    assert.equal(create.classList.contains('is-busy'), true, 'busy: brand.css keeps its colour');
    assert.equal(create.classList.contains('is-waiting'), false, 'not "waiting for the server"');
  });
  await withShell({ status: 'connecting' }, async ({ shell, shellLayer }) => {
    await openRoom(shell);
    const create = shellLayer.querySelector('.sh-room__create');
    assert.equal(create.disabled, true);
    assert.equal(create.classList.contains('is-busy'), false, 'no server: waiting, greyed, not busy');
  });
});

test('press (CSS): text lines dim and nothing moves; a row dims its label only; cards, tabs, swatches, Profile tiles and LEAVE / STAY sit 1 u lower, never aria-disabled ones; the death card button by --hud-px', () => {
  const brand = sheet('shell/brand.css');
  for (const sel of ['.sh-pause__item:active', '.sh-gentle__item:active', '.sh-lobby__item:active', '.sh-gentle__row:active .sh-gentle__label', '.sh-set:active .sh-set__label']) {
    const d = decls(brand, sel);
    assert.equal(d?.opacity, '0.72', `${sel} dims`);
    assert.equal(d.transform, undefined, `${sel}: nothing moves`);
  }
  assert.equal(decls(brand, '.sh-gentle__row:active'), null, 'never a whole row (a dragged slider keeps its value bright)');
  for (const sel of ['.sh-card', '.sh-tab', '.sh-sw', '.sh-prof .sh-utile']) {
    assert.equal(decls(brand, `${sel}:active:not([aria-disabled='true'])`)?.transform, 'translateY(calc(1 * var(--u)))', `${sel} pressed`);
    assert.match(decls(brand, sel)?.transition || '', /\btransform 160ms\b/, `${sel}: 160 ms`);
  }
  for (const sel of ['.sh-confirm__go:active', '.sh-confirm__stay:active']) assert.equal(decls(brand, sel)?.transform, 'translateY(calc(1 * var(--u)))', sel);
  assert.match(decls(brand, '.sh-confirm__go')?.transition || '', /\bcolor 160ms\b.*\btransform 160ms\b/, 'LEAVE / STAY keep their colour fade');
  // Reduced motion: the press is a state, not a motion (as the tile's, 1 ms).
  for (const sel of ['.sh-card', '.sh-tab', '.sh-sw', '.sh-prof .sh-utile', '.sh-confirm__go', '.sh-confirm__stay']) reducedWins('shell/brand.css', sel, 'transition-duration', '1ms', 'transition');
  const hud = sheet('hud/hudPanels.css');
  assert.equal(decls(hud, '.hud-death__loadout:active:not(:disabled)')?.transform, 'translateY(var(--hud-px))');
  assert.match(raw('hud/hudPanels.css'), /\.hud-death__loadout\s*\{[^}]*transition:\s*transform 160ms/);
});

test('fade-ins (CSS): the leave question and the lobby\'s match setup on the level fade; a new lobby chat line by opacity only; none under reduced motion', () => {
  const brand = sheet('shell/brand.css');
  assert.match(decls(brand, '.sh-confirm')?.animation || '', /^sh-gentle-in var\(--bl-dur-slow\) var\(--bl-ease\)$/);
  const lobby = sheet('shell/lobby.css');
  assert.match(decls(lobby, '.sh-lobby__col.is-setup .sh-lobby__setup')?.animation || '', /^sh-gentle-in var\(--bl-dur-slow\) var\(--bl-ease\)$/);
  assert.match(decls(lobby, '.sh-chat__line.is-new')?.animation || '', /^sh-gentle-fade var\(--bl-dur-slow\) var\(--bl-ease\)$/);
  assert.equal(decls(lobby, '.sh-chat__line')?.animation, undefined, 'a line already there never fades again');
  const keyframes = raw('shell/gentle.css').match(/@keyframes sh-gentle-fade\s*\{([\s\S]*?)\n\}/)?.[1] || '';
  assert.doesNotMatch(keyframes, /transform/, 'the chat line fades, never moves (the log reads its scroll)');
  reducedWins('shell/brand.css', '.sh-confirm', 'animation', 'none', 'animation');
  reducedWins('shell/lobby.css', '.sh-lobby__col.is-setup .sh-lobby__setup', 'animation', 'none', 'animation');
  reducedWins('shell/lobby.css', '.sh-chat__line.is-new', 'animation', 'none', 'animation');
});

test('the Debrief\'s unlock line (CSS) stands clear until the sequence rests, then fades in; under reduced motion at once', () => {
  const post = sheet('shell/postmatch.css');
  assert.equal(decls(post, ".sh-post:not([data-phase='rest']) .sh-post__unlock")?.opacity, '0');
  assert.match(decls(post, '.sh-post__unlock')?.transition || '', /^opacity 250ms linear$/);
  reducedWins('shell/postmatch.css', '.sh-post__unlock', 'transition-duration', '0s', 'transition');
});

test('Settings and Controls (CSS): the underline draws on from the left and a new key settles in, on the page\'s own motion (--bl-dur-base, --bl-ease); none under reduced motion', () => {
  const gentle = sheet('shell/gentle.css');
  const draw = decls(gentle, '.sh-gentle__opt.is-draw::after');
  assert.match(draw?.animation || '', /^sh-gentle-draw var\(--bl-dur-base\) var\(--bl-ease\)$/);
  assert.equal(draw['transform-origin'], '0 50%', 'from the left');
  assert.match(raw('shell/gentle.css'), /@keyframes sh-gentle-draw\s*\{\s*from\s*\{\s*transform:\s*scaleX\(0\);?\s*\}\s*\}/);
  assert.match(decls(gentle, '.sh-gentle__key.is-set')?.animation || '', /^sh-gentle-set var\(--bl-dur-base\) var\(--bl-ease\)$/);
  assert.match(raw('shell/gentle.css'), /@keyframes sh-gentle-set\s*\{\s*from\s*\{\s*opacity:\s*0\.35;?\s*\}\s*\}/);
  reducedWins('shell/gentle.css', '.sh-gentle__opt.is-draw::after', 'animation', 'none', 'animation');
  reducedWins('shell/gentle.css', '.sh-gentle__key.is-set', 'animation', 'none', 'animation');
});

test('the Arsenal\'s equip frame keeps its class past the whole draw (300 ms and the sides\' 40 ms delay), so no edge snaps off mid-fade', () => {
  const css = sheetAt(new URL('../client/src/ui/shell/loadout.css', import.meta.url));
  const total = (sel) => {
    const m = css.match(new RegExp(`\\.sh-card__frame\\.is-drawing::${sel}\\s*\\{\\s*animation:\\s*[\\w-]+ (\\d+)ms [^;]*?(?: (\\d+)ms)? both;`));
    assert.ok(m, sel);
    return Number(m[1]) + Number(m[2] || 0);
  };
  const longest = Math.max(total('before'), total('after'));
  assert.equal(longest, 340);
  // The JS side is now driven, not pinned (Tier 6.1): the hover test above taps a card and holds the
  // frame's is-drawing class past 339 ms of fake time, gone once its timeout runs — so the real
  // DRAW_MS covers this 340 ms CSS total behaviourally (the 339 ms lower bound + the flush upper bound).
});
