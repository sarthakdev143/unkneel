// The UI review's lobby fixes (docs/UI-REVIEW.md §2): your own and the host's callsign never
// truncate (the LVL tag and title chip go first), the map picker shows the map's key-art plate,
// and the mode explainer (modeBrief) sits under the mode control for hosts and non-hosts alike.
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
      style: {},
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
  const shell = { toast() {}, openPanel() {} };
  const screen = createLobbyScreen(ctx, shell);
  screen.show();
  return { events, game, screen };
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

test('the map picker shows each map\'s key-art plate as a thumbnail', opts, () => {
  withGlobals(() => {
    const { screen } = mountLobby();
    const trigger = screen.el.querySelectorAll('.bl-select__trigger').find((t) => t.getAttribute('aria-label') === 'Map');
    assert.ok(trigger, 'the map select is in the setup');
    const thumb = trigger.querySelector('.bl-select__thumb');
    assert.ok(thumb, 'the chosen map\'s plate sits in the trigger');
    assert.match(thumb.style.backgroundImage, /keyart\/drydock\.webp/);
    const options = trigger.parentElement.querySelectorAll('.bl-select__option');
    assert.equal(options.length, MAPS.length);
    for (const [i, m] of MAPS.entries()) {
      const t = options[i].querySelector('.bl-select__thumb');
      assert.ok(t, `${m.id} offers its plate`);
      assert.match(t.style.backgroundImage, new RegExp(`keyart/${m.id}\\.webp`));
    }
    // The mode picker stays text-only: its trigger thumb is hidden, its options have none.
    const modeTrigger = screen.el.querySelectorAll('.bl-select__trigger').find((t) => t.getAttribute('aria-label') === 'Mode');
    const modeThumb = modeTrigger.querySelector('.bl-select__thumb');
    assert.ok(modeThumb && modeThumb.style.display === 'none', 'no plate beside a text-only value');
    const modeOptions = modeTrigger.parentElement.querySelectorAll('.bl-select__option');
    assert.ok(modeOptions.length > 0);
    assert.ok(modeOptions.every((o) => !o.querySelector('.bl-select__thumb')), 'the mode list stays text-only');
    screen.dispose();

    const guest = mountLobby({ host: false });
    const guestMap = guest.screen.el.querySelectorAll('.bl-select__trigger').find((t) => t.getAttribute('aria-label') === 'Map');
    const guestThumb = guestMap.querySelector('.bl-select__thumb');
    assert.ok(guestThumb && guestThumb.style.display !== 'none', 'a non-host still sees the map plate beside the row');
    assert.match(guestThumb.style.backgroundImage, /keyart\/drydock\.webp/);
    guest.screen.dispose();
  });
});

// ---------------------------------------------------------------- item 3 ---

test('the mode explainer sits under the mode control, for hosts and non-hosts, at any height', opts, () => {
  withGlobals(() => {
    const host = mountLobby({ host: true });
    const brief = host.screen.el.querySelector('.sh-lobby__brief');
    assert.ok(brief, 'the lobby has a mode explainer');
    assert.ok(brief.parentElement.classList.contains('sh-lobby__fields'), 'it lives in the setup column, not the header');
    const fields = brief.parentElement;
    const at = fields.children.indexOf(brief);
    const before = fields.children[at - 1];
    assert.ok(before.classList.contains('sh-field'), 'directly under a setting row');
    assert.equal(before.querySelector('.bl-select__trigger').getAttribute('aria-label'), 'Mode', 'under the mode control');
    assert.equal(brief.textContent, modeBrief('tdm'));
    assert.equal(host.screen.el.querySelector('.sh-lobby__head').contains(brief), false, 'the header no longer carries it');
    // A mode change rewrites it.
    host.game.room.settings.mode = 'ffa';
    host.events.emit(EV.ROOM_STATE, {});
    assert.equal(brief.textContent, modeBrief('ffa'));
    host.screen.dispose();

    const guest = mountLobby({ host: false });
    const guestBrief = guest.screen.el.querySelector('.sh-lobby__brief');
    assert.ok(guestBrief.parentElement.classList.contains('sh-lobby__fields'), 'non-hosts see it in the same place');
    assert.equal(guestBrief.textContent, modeBrief('tdm'));
    guest.screen.dispose();
  });
});

test('the preview seats Kill Confirmed on alternating teams, the way the server does', opts, () => {
  const stage = () => ({
    overlay: {},
    ctx: { events: createEventBus(), settings: { get: () => DEFAULT_LOADOUT, set() {} }, params: {}, dom: {}, input: {} },
  });
  const kc = createFixture(stage(), { mode: 'killconfirmed', bots: 1 });
  assert.ok(kc.room.players.length >= 2);
  assert.ok(kc.room.players.every((p) => p.team === TEAM.ALPHA || p.team === TEAM.BRAVO), 'Kill Confirmed is a team mode');
  assert.ok(kc.room.players.some((p) => p.team === TEAM.ALPHA) && kc.room.players.some((p) => p.team === TEAM.BRAVO));
  kc.dispose();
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
          el.play = () => Promise.resolve();
          el.pause = () => {};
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
      game.room.settings.mapId = 'sandhaven';
      events.emit(EV.ROOM_STATE, {});
      run();
      assert.equal(playing().length, 1, 'one flyover at a time');
      assert.match(playing()[0].src, /art\/flyover\/sandhaven\.mp4$/);
      game.room.settings.mapId = 'nowhere';
      events.emit(EV.ROOM_STATE, {});
      run();
      assert.equal(playing().length, 0, 'a map without a flyover keeps its still');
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
