// The UI review's lobby fixes (docs/UI-REVIEW.md §2): your own and the host's callsign never
// truncate (the LVL tag and title chip go first), the host picks the map in the match setup
// (v3: a row like the others, the room's flyover the picture of the choice), and the mode explainer
// (modeBrief) is shown for hosts and non-hosts alike.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as nodeModule from 'node:module';
import { EV, createEventBus } from '../shared/events.js';
import { DEFAULT_LOADOUT, botLoadout } from '../shared/loadouts.js';
import { TEAM } from '../shared/constants.js';
import { modeBrief } from '../client/src/ui/shell/model.js';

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
const { createLobbyScreen } = canStubCss ? await import('../client/src/ui/shell/screenLobby.js') : { createLobbyScreen: null };
const { createRoster } = canStubCss ? await import('../client/src/ui/shell/lobbyRoster.js') : { createRoster: null };
const { createFixture } = canStubCss ? await import('../client/src/ui/shell/dev/fixtures.js') : { createFixture: null };

/** Enough of a document for the lobby screen and roster to build and render. */
function installDocument() {
  const doc = { activeElement: null };
  function element(tag) {
    const classes = new Set();
    const listeners = {};
    const node = {
      nodeType: 1,
      tagName: String(tag).toUpperCase(),
      children: [],
      parentElement: null,
      dataset: {},
      attributes: {},
      style: { setProperty(k, v) { this[k] = v; } },
      value: '',
      disabled: false,
      tabIndex: 0,
      scrollTop: 0,
      scrollHeight: 0,
      clientHeight: 0,
      title: '',
      get className() {
        return [...classes].join(' ');
      },
      set className(value) {
        classes.clear();
        for (const n of String(value).split(/\s+/)) if (n) classes.add(n);
      },
      classList: {
        add: (...names) => names.forEach((n) => classes.add(n)),
        remove: (...names) => names.forEach((n) => classes.delete(n)),
        contains: (n) => classes.has(n),
        toggle(n, on = !classes.has(n)) {
          if (on) classes.add(n);
          else classes.delete(n);
          return on;
        },
      },
      get textContent() {
        if (node.children.length) return node.children.map((c) => (c.nodeType === 3 ? c.data : c.textContent)).join('');
        return node._text || '';
      },
      set textContent(value) {
        node.children.length = 0;
        node._text = String(value);
        if (value !== '') node.children.push({ nodeType: 3, data: String(value), parentElement: node, textContent: String(value) });
      },
      get childElementCount() {
        return node.children.filter((c) => c.nodeType === 1).length;
      },
      get firstElementChild() {
        return node.children.find((c) => c.nodeType === 1) || null;
      },
      get firstChild() {
        return node.children[0] || null;
      },
      setAttribute(name, value) {
        node.attributes[name] = String(value);
        if (name === 'class') node.className = String(value);
      },
      getAttribute: (name) => (name in node.attributes ? node.attributes[name] : null),
      addEventListener(type, fn) {
        (listeners[type] = listeners[type] || []).push(fn);
      },
      removeEventListener(type, fn) {
        listeners[type] = (listeners[type] || []).filter((f) => f !== fn);
      },
      /** Test helper: runs this node's listeners for a synthetic event. */
      fire(type, event = {}) {
        const e = { type, target: node, button: 0, defaultPrevented: false, preventDefault() { e.defaultPrevented = true; }, stopPropagation() {}, ...event };
        for (const fn of listeners[type] || []) fn(e);
        return e;
      },
      append(...kids) {
        for (const kid of kids) {
          if (kid == null || kid === false) continue;
          if (kid.parentElement && kid.parentElement._drop) kid.parentElement._drop(kid);
          kid.parentElement = node;
          node.children.push(kid);
        }
      },
      _drop(kid) {
        const i = node.children.indexOf(kid);
        if (i >= 0) node.children.splice(i, 1);
      },
      replaceChildren(...kids) {
        node.children.length = 0;
        node.append(...kids);
      },
      remove() {
        node.parentElement?._drop?.(node);
        node.parentElement = null;
      },
      contains(other) {
        let n = other;
        while (n) {
          if (n === node) return true;
          n = n.parentElement;
        }
        return false;
      },
      focus() {
        doc.activeElement = node;
      },
      querySelectorAll(selector) {
        const out = [];
        const wantClass = selector.startsWith('.') && !selector.includes(' ') && !selector.includes(':') ? selector.slice(1) : '';
        const focusable = selector.includes(':not');
        const walk = (n) => {
          for (const c of n.children) {
            if (c.nodeType !== 1) continue;
            if (wantClass ? c.classList.contains(wantClass) : focusable && ((c.tagName === 'BUTTON' || c.tagName === 'INPUT') && !c.disabled)) out.push(c);
            walk(c);
          }
        };
        walk(node);
        return out;
      },
      querySelector(selector) {
        return node.querySelectorAll(selector)[0] || null;
      },
      get offsetParent() {
        return {};
      },
      getClientRects: () => [],
    };
    return node;
  }
  doc.createElement = element;
  doc.createElementNS = (_ns, tag) => element(tag);
  globalThis.document = doc;
  globalThis.location = { hostname: 'play.example', origin: 'https://play.example' };
  globalThis.Image = class {
    set src(_value) {}
  };
  globalThis.requestAnimationFrame = (fn) => fn;
  return doc;
}

function withGlobals(run) {
  const saved = { document: globalThis.document, Image: globalThis.Image, raf: globalThis.requestAnimationFrame, location: globalThis.location };
  try {
    run();
  } finally {
    globalThis.document = saved.document;
    globalThis.Image = saved.Image;
    globalThis.requestAnimationFrame = saved.raf;
    globalThis.location = saved.location;
  }
}

const MAPS = [
  { id: 'drydock', name: 'Drydock', blurb: 'Container port at golden hour.' },
  { id: 'sandhaven', name: 'Sandhaven', blurb: 'Sun-bleached desert town.' },
];

function room(mode = 'tdm') {
  return {
    code: 'K7M2Q',
    hostId: 1,
    phase: 'lobby',
    maxPlayers: 12,
    settings: { mapId: 'drydock', mode, scoreLimit: 50, timeLimit: 10, botCount: 0, botDifficulty: 'regular', isPublic: false },
    players: [
      { id: 1, name: 'Operator-0042', team: TEAM.ALPHA, isBot: false, isHost: true, ping: 24, loaded: true, ready: false, level: 14, title: 'Marksman', card: 'card_dusk', supporter: false, loadout: DEFAULT_LOADOUT },
      { id: 2, name: 'Rook', team: TEAM.BRAVO, isBot: false, isHost: false, ping: 38, loaded: true, ready: true, level: 37, title: 'Warden', card: 'card_aurora', supporter: false, loadout: DEFAULT_LOADOUT },
      { id: 3, name: 'Marlow', team: TEAM.ALPHA, isBot: true, isHost: false, ping: 0, loaded: true, ready: false, level: 0, title: '', card: 'card_basic', supporter: false, loadout: botLoadout(3) },
    ],
  };
}

function mountLobby({ host = true, mode = 'tdm' } = {}) {
  installDocument();
  const events = createEventBus();
  const r = room(mode);
  if (!host) {
    r.hostId = 2;
    r.players[0].isHost = false;
    r.players[1].isHost = true;
  }
  const game = {
    getRoom: () => game.room,
    getLocalId: () => 1,
    getPlayerName: (id) => game.room.players.find((p) => p.id === id)?.name || '',
    isHost: () => game.room.hostId === 1,
    getMatch: () => null,
    getLoadout: () => DEFAULT_LOADOUT,
    getProfile: () => null,
    getSelectableMaps: () => MAPS,
    room: r,
  };
  const ctx = { events, game, settings: { get: () => 'Operator-0042' }, portal: null };
  const opened = [];
  const shell = { toast() {}, openPanel: (panel) => opened.push(panel) };
  const screen = createLobbyScreen(ctx, shell);
  screen.show();
  return { events, game, screen, opened };
}

// ---------------------------------------------------------------- item 1 ---

test('the roster never truncates your own or the host\'s callsign: their LVL tag and title chip go first', opts, () => {
  withGlobals(() => {
    installDocument();
    const roster = createRoster({ events: createEventBus() });
    const r = room();
    roster.render(r, { you: 1, host: true, canSwitch: true });
    const rows = roster.el.querySelectorAll('.sh-roster__row');
    const self = rows.find((row) => row.classList.contains('sh-roster__row--self'));
    assert.ok(self, 'the local player\'s row is marked');
    assert.ok(self.classList.contains('sh-roster__row--host'), 'the host\'s row is marked even when it is also yours');
    assert.equal(self.querySelector('.sh-roster__nametext').textContent, 'Operator-0042');
    assert.ok(!self.querySelector('.sh-roster__level'), 'your own LVL tag is dropped before your name gives way');
    assert.ok(!self.querySelector('.sh-roster__title'), 'your title chip is dropped too');
    const other = rows.find((row) => row.querySelector('.sh-roster__nametext')?.textContent === 'Rook');
    assert.ok(other.querySelector('.sh-roster__level'), 'other players keep their level');
    assert.ok(other.querySelector('.sh-roster__title'), 'other players keep their title chip');
    const bot = rows.find((row) => row.classList.contains('sh-roster__row--bot'));
    assert.ok(bot.querySelector('.sh-roster__level--bot'), 'bots keep their BOT tag');
    // firstrun-2 review: a player's avatar is the profile glyph on its card, as on Home and Profile; never a letter.
    for (const row of [self, other]) {
      const av = row.querySelector('.sh-roster__av');
      assert.ok(av.querySelector('.sh-avatar__mark'), 'the profile glyph');
      assert.equal(av.textContent, '', 'no letter');
    }
  });
});

test('a host who is not you keeps their full name too', opts, () => {
  withGlobals(() => {
    installDocument();
    const roster = createRoster({ events: createEventBus() });
    const r = room();
    r.hostId = 2;
    r.players[0].isHost = false;
    r.players[1].isHost = true;
    roster.render(r, { you: 1, host: false, canSwitch: true });
    const rows = roster.el.querySelectorAll('.sh-roster__row');
    const hostRow = rows.find((row) => row.querySelector('.sh-roster__nametext')?.textContent === 'Rook');
    assert.ok(hostRow.classList.contains('sh-roster__row--host'));
    assert.ok(!hostRow.querySelector('.sh-roster__level'), 'the host\'s LVL tag goes first');
    assert.ok(!hostRow.querySelector('.sh-roster__title'));
    const self = rows.find((row) => row.classList.contains('sh-roster__row--self'));
    assert.ok(!self.querySelector('.sh-roster__level'), 'yours goes first as well');
  });
});

// ---------------------------------------------------------------- item 2 ---

const textOf = (n) => (n.nodeType === 3 ? n.data : n.children.length ? n.children.map(textOf).join('') : n._text || '');
const byClass = (root, cls) => root.querySelectorAll(`.${cls}`);
/** The host's setting row for `key` (the v3 match setup, opened in place of the menu). */
const settingRow = (screen, key) => byClass(screen.el, 'sh-set').find((r) => r.dataset.key === key);

// v3 (2026-11-20): the map is chosen in the host's match setup, a row like the others; the room's
// flyover (or still) behind the column is the picture of the choice.
test('the host\'s Map row offers every selectable map, and keeps the room\'s own map when it is not one', opts, () => {
  withGlobals(() => {
    const { screen, game, events } = mountLobby();
    const sent = [];
    events.on(EV.UI_UPDATE_ROOM_SETTINGS, (p) => sent.push(p.settings));
    const row = settingRow(screen, 'mapId');
    assert.ok(row, 'the setup has a Map row');
    assert.equal(row.getAttribute('aria-label'), 'Map: Drydock');
    row.fire('click');
    assert.deepEqual(sent, [{ mapId: 'sandhaven' }], 'a press steps to the next map');
    row.fire('click');
    assert.deepEqual(sent.at(-1), { mapId: 'drydock' }, 'and from the last back to the first');
    game.room.settings.mapId = 'railyard';
    events.emit(EV.NET_ERROR, { code: 'NOT_HOST', message: '' });
    assert.equal(row.getAttribute('aria-label'), 'Map: Railyard', 'a map the list lacks is still shown');
    screen.dispose();
  });
});

// ---------------------------------------------------------------- item 3 ---

// v3 keeps the one-liner in the room's column, under the rules, for hosts and non-hosts alike.
test('the mode explainer sits under the rules in the room column, for hosts and non-hosts, at any height', opts, () => {
  withGlobals(() => {
    const host = mountLobby({ host: true });
    const brief = host.screen.el.querySelector('.sh-lobby__brief');
    assert.ok(brief, 'the lobby has a mode explainer');
    assert.ok(host.screen.el.querySelector('.sh-lobby__head').contains(brief), 'in the room column\'s head, with the map and the rules');
    assert.equal(brief.textContent, modeBrief('tdm'));
    host.game.room.settings.mode = 'ffa';
    host.events.emit(EV.ROOM_STATE, {});
    assert.equal(brief.textContent, modeBrief('ffa'), 'a mode change rewrites it');
    host.screen.dispose();
    const guest = mountLobby({ host: false });
    assert.equal(guest.screen.el.querySelector('.sh-lobby__brief').textContent, modeBrief('tdm'), 'non-hosts see it in the same place');
    guest.screen.dispose();
  });
});

// ------------------------------------------------------- the v3 lobby ---

test('lobby column: the room\'s kind, who hosts, the room code and its invite link; Leave room is the menu\'s last line', opts, () => {
  withGlobals(() => {
    const { screen, events } = mountLobby({ host: true });
    const left = [];
    events.on(EV.UI_LEAVE_ROOM, () => left.push(1));
    const col = screen.el.querySelector('.sh-lobby__col');
    assert.equal(textOf(col.querySelector('.sh-lobby__title')), 'Private room');
    assert.equal(textOf(col.querySelector('.sh-lobby__hostchip')), 'You are the host');
    assert.equal(textOf(col.querySelector('.sh-lobby__code')), 'K7M2Q');
    assert.ok(col.querySelector('.sh-lobby__copy'), 'copy invite link');
    const items = byClass(col.querySelector('.sh-lobby__menu'), 'sh-lobby__item');
    assert.ok(items.at(-1).classList.contains('sh-lobby__leave'), 'Leave room closes the menu, far from START');
    items.at(-1).fire('click');
    assert.deepEqual(left, [], 'Leave room asks first (v4): "Leave the room?" LEAVE / STAY');
    const ask = col.querySelector('.sh-confirm');
    assert.equal(ask.hidden, false);
    assert.equal(screen.onEscape(), true, 'Esc (pad B) is STAY');
    assert.deepEqual(left, []);
    items.at(-1).fire('click');
    ask.querySelector('.sh-confirm__go').fire('click');
    assert.deepEqual(left, [1], 'LEAVE leaves');
    screen.dispose();
    const guest = mountLobby({ host: false });
    assert.equal(textOf(guest.screen.el.querySelector('.sh-lobby__hostchip')), 'Host: Rook');
    guest.screen.dispose();
  });
});

test('lobby rules: the map\'s name, then the mode, its goal and its time in one line', opts, () => {
  withGlobals(() => {
    const { screen, game, events } = mountLobby({ host: true });
    const col = screen.el.querySelector('.sh-lobby__col');
    assert.equal(textOf(col.querySelector('.sh-lobby__map')), 'Drydock');
    assert.equal(textOf(col.querySelector('.sh-lobby__terms')), 'Classic · First to 50 kills · 10 min');
    assert.equal(textOf(col.querySelector('.sh-lobby__extra')), 'No bots · Private');
    game.room.settings.mapId = 'sandhaven';
    game.room.settings.mode = 'bomb';
    game.room.settings.scoreLimit = 3;
    events.emit(EV.ROOM_STATE, {});
    assert.equal(textOf(col.querySelector('.sh-lobby__map')), 'Sandhaven');
    assert.equal(textOf(col.querySelector('.sh-lobby__terms')), 'Demolition · First to 3 rounds · 10 min', 'the mode brings its own unit: the rounds won');
    screen.dispose();
  });
});

test('lobby setup: rows that edit the room for the host; a guest has no setup', opts, () => {
  withGlobals(() => {
    const { screen, events, opened } = mountLobby({ host: true });
    const rows = byClass(screen.el, 'sh-set');
    assert.deepEqual(rows.map((r) => textOf(r.querySelector('.sh-set__label'))), ['Map', 'Kills to win', 'Rounds', 'Time limit', 'Bots', 'Bot skill', 'Visibility'], 'the mode is not a row: it is the strip above (CONTRACT 4.2), and the limit row says what it counts');
    const sent = [];
    events.on(EV.UI_UPDATE_ROOM_SETTINGS, (p) => sent.push(p.settings));
    settingRow(screen, 'scoreLimit').fire('click');
    assert.deepEqual(sent, [{ scoreLimit: 75 }], 'a step is one settings update: the limit walks the mode\'s own ladder (Classic: 25, 50, 75, 100)');
    byClass(screen.el, 'sh-lobby__kit')[0].fire('click');
    assert.deepEqual(opened, ['loadout'], 'Loadout opens the loadout panel');
    screen.dispose();
    const guest = mountLobby({ host: false });
    assert.ok(byClass(guest.screen.el, 'sh-lobby__setupbtn')[0].classList.contains('is-hidden'), 'a guest reads the rules line instead');
    assert.ok(byClass(guest.screen.el, 'sh-lobby__modeblock')[0].classList.contains('is-hidden'), 'a guest cannot change the mode: no strip');
    guest.screen.dispose();
  });
});

test('lobby roster: hairline rows (the card initial, name, what the player is, ping or bot skill, weapon), invite rows', opts, () => {
  withGlobals(() => {
    installDocument();
    const roster = createRoster({ events: createEventBus() });
    const r = room();
    r.players[1].ready = true;
    roster.render(r, { you: 1, host: true, canSwitch: true });
    const rows = roster.el.querySelectorAll('.sh-roster__row');
    const row = (name) => rows.find((x) => textOf(x.querySelector('.sh-roster__nametext')) === name);
    const self = row('Operator-0042');
    assert.equal(textOf(self.querySelector('.sh-roster__av')), '', 'the avatar is the profile glyph on the card, never a letter (firstrun-2 review)');
    assert.ok(self.querySelector('.sh-roster__av').querySelector('.sh-avatar__mark'));
    assert.match(textOf(self.querySelector('.sh-roster__sub')), /^HostYou24 ms$/);
    assert.equal(textOf(self.querySelector('.sh-roster__kit')), 'KR-7', 'the primary weapon');
    const rook = row('Rook');
    assert.match(textOf(rook.querySelector('.sh-roster__sub')), /Ready/);
    assert.match(textOf(rook.querySelector('.sh-roster__sub')), /Lvl 37/);
    assert.match(textOf(rook.querySelector('.sh-roster__sub')), /38 ms/);
    const bot = row('Marlow');
    assert.ok(bot.querySelector('.sh-roster__av').classList.contains('sh-roster__av--bot'), 'a bot wears the bot mark');
    assert.equal(textOf(bot.querySelector('.sh-roster__sub')), 'BotRegular', 'a bot says its skill, not a ping');
    const invites = roster.el.querySelectorAll('.sh-roster__invite');
    assert.ok(invites.length > 0);
    for (const inv of invites) assert.equal(textOf(inv), '+ Invite a friend');
    const heads = roster.el.querySelectorAll('.sh-roster__grouphead');
    assert.match(textOf(heads[0]), /CrownYour team/);
    assert.match(textOf(heads[0]), /2 \/ 6$/);
  });
});

test('lobby menu: START MATCH on top, the room\'s readiness under it with a tick a seat; READY for a guest', opts, () => {
  withGlobals(() => {
    const { screen, events, game } = mountLobby({ host: true });
    const start = screen.el.querySelector('.sh-lobby__start');
    assert.equal(textOf(start.querySelector('.sh-lobby__label')), 'Start match');
    assert.equal(byClass(screen.el.querySelector('.sh-lobby__menu'), 'sh-lobby__item')[0], start, 'the first line of the menu');
    const seats = byClass(screen.el.querySelector('.sh-lobby__ready'), 'sh-lobby__seat');
    assert.equal(seats.length, game.room.maxPlayers, 'a tick a seat');
    assert.equal(seats.filter((d) => d.classList.contains('is-bot')).length, 1);
    assert.equal(textOf(screen.el.querySelector('.sh-lobby__readysub')), '2 players and 1 bot · 3 of 12');
    game.room.players[1].ready = false;
    events.emit(EV.ROOM_STATE, {});
    assert.equal(textOf(screen.el.querySelector('.sh-lobby__status')), '0 of 1 player ready');
    assert.equal(byClass(screen.el.querySelector('.sh-lobby__ready'), 'sh-lobby__seat').filter((d) => d.classList.contains('is-ready')).length, 1, 'the host, ready by starting');
    game.room.players[1].ready = true;
    events.emit(EV.ROOM_STATE, {});
    assert.equal(textOf(screen.el.querySelector('.sh-lobby__status')), 'Everyone is ready');
    screen.dispose();
    const guest = mountLobby({ host: false });
    const ready = guest.screen.el.querySelector('.sh-lobby__readybtn');
    assert.ok(!ready.classList.contains('is-hidden'), 'a guest gets READY UP in its place');
    assert.ok(guest.screen.el.querySelector('.sh-lobby__start').classList.contains('is-hidden'));
    guest.screen.dispose();
  });
});

test('the preview seats Demolition on alternating teams, the way the server does', opts, () => {
  const stage = () => ({
    overlay: {},
    ctx: { events: createEventBus(), settings: { get: () => DEFAULT_LOADOUT, set() {} }, params: {}, dom: {}, input: {} },
  });
  const bomb = createFixture(stage(), { mode: 'bomb', bots: 1 });
  assert.ok(bomb.room.players.length >= 2);
  assert.ok(bomb.room.players.every((p) => p.team === TEAM.ALPHA || p.team === TEAM.BRAVO), 'Demolition is a team mode');
  assert.ok(bomb.room.players.some((p) => p.team === TEAM.ALPHA) && bomb.room.players.some((p) => p.team === TEAM.BRAVO));
  bomb.dispose();
  const ffa = createFixture(stage(), { mode: 'ffa', bots: 0 });
  assert.ok(ffa.room.players.every((p) => p.team === TEAM.NONE), 'Free-For-All stays teamless');
  ffa.dispose();
});

// ------------------------------------------------------------- flyover ---

test('behind the room flies the room\'s map (its drone flyover over its still), following a map change', opts, () => {
  const saved = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout };
  const timers = new Map();
  let next = 1;
  globalThis.setTimeout = (fn, ms) => {
    timers.set(next, { fn, ms });
    return next++;
  };
  globalThis.clearTimeout = (id) => timers.delete(id);
  const run = () => {
    while (timers.size) {
      const [id, t] = timers.entries().next().value;
      timers.delete(id);
      t.fn();
    }
  };
  try {
    withGlobals(() => {
      const { screen, game, events } = mountLobby();
      // Media playback for this document's <video> elements.
      const videos = [];
      const make = document.createElement;
      document.createElement = (tag) => {
        const el = make(tag);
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
          videos.push(el);
        }
        return el;
      };
      screen.hide();
      screen.show();
      const backdrop = screen.el.querySelector('.sh-lobby__backdrop');
      const playing = () => backdrop.querySelectorAll('.sh-living');
      assert.equal(playing().length, 0, 'the still shows first');
      run();
      assert.equal(playing().length, 1);
      assert.match(playing()[0].src, /art\/flyover\/drydock\.mp4$/);
      assert.ok(playing()[0].parentElement.classList.contains('sh-flyover'), 'in the flyover layer over the still');
      const layers = backdrop.children.map((c) => c.className);
      assert.ok(layers.indexOf('sh-flyover') > layers.findIndex((c) => c.startsWith('sh-art')), 'over the map still');
      assert.ok(layers.indexOf('sh-flyover') < layers.indexOf('sh-lobby__shade'), 'under the shade');
      // It fades in once it can play through; the layer then says so and the still under it rests.
      const layer = backdrop.querySelector('.sh-flyover');
      assert.equal(layer.classList.contains('is-on'), false);
      playing()[0].fire('canplaythrough');
      assert.equal(layer.classList.contains('is-on'), true, 'the flyover covers the still');
      // Settings opened from the room covers it: paused where it is; closed, it plays on.
      const v = playing()[0];
      events.emit(EV.UI_PANEL_CHANGED, { panel: 'settings', blocking: true });
      assert.equal(v.calls.at(-1), 'pause', 'paused under a full-screen panel');
      events.emit(EV.UI_PANEL_CHANGED, { panel: null, blocking: false });
      assert.equal(v.calls.at(-1), 'play', 'plays on when it closes');
      assert.equal(playing()[0], v, 'the same video, no reload');
      game.room.settings.mapId = 'railyard';
      events.emit(EV.ROOM_STATE, {});
      assert.equal(layer.classList.contains('is-on'), false, 'a map change brings the new still back under the old flyover');
      run();
      assert.equal(playing().length, 1, 'one flyover at a time');
      assert.match(playing()[0].src, /art\/flyover\/railyard\.mp4$/);
      game.room.settings.mapId = 'sandhaven';
      events.emit(EV.ROOM_STATE, {});
      run();
      assert.equal(playing().length, 0, 'a map without a flyover (Sandhaven) keeps its still');
      game.room.settings.mapId = 'drydock';
      events.emit(EV.ROOM_STATE, {});
      run();
      assert.equal(playing().length, 1);
      screen.hide();
      run();
      assert.equal(playing().length, 0, 'leaving the lobby (for a match) frees the video');
      screen.dispose();
    });
  } finally {
    globalThis.setTimeout = saved.setTimeout;
    globalThis.clearTimeout = saved.clearTimeout;
  }
});
