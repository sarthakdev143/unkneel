// Gun Game's lobby: the score-limit control limits nothing, so the field is hidden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as nodeModule from 'node:module';
import { EV, createEventBus } from '../shared/events.js';
import { DEFAULT_LOADOUT } from '../shared/loadouts.js';
import { MODE_IDS, MODE_NAMES } from '../shared/constants.js';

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

/** Enough of a document for the lobby screen to build and render. */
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

function room(mode) {
  return {
    code: 'GUN1',
    hostId: 1,
    phase: 'lobby',
    maxPlayers: 12,
    settings: {
      mapId: 'testrange',
      mode,
      scoreLimit: mode === 'gungame' ? 9 : 50,
      timeLimit: 10,
      botCount: 0,
      botDifficulty: 'regular',
      isPublic: false,
    },
    players: [{
      id: 1, name: 'You', team: 0, isBot: false, isHost: true, ping: 0, loaded: true, ready: false,
      level: 1, title: '', card: '', supporter: false,
      loadout: DEFAULT_LOADOUT,
    }],
  };
}

function mount(mode) {
  installDocument();
  const events = createEventBus();
  const game = {
    getRoom: () => game.room,
    getLocalId: () => 1,
    getPlayerName: () => 'You',
    isHost: () => true,
    getMatch: () => null,
    getLoadout: () => DEFAULT_LOADOUT,
    getSelectableMaps: () => [{ id: 'testrange', name: 'Test Range', blurb: '' }],
    room: room(mode),
  };
  const ctx = { events, game, settings: { get: () => 'You' } };
  const shell = { toast() {}, openPanel() {} };
  const screen = createLobbyScreen(ctx, shell);
  screen.show();
  return { events, game, screen };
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

test('the lobby stands on its art: no glass panel anywhere in it', opts, () => {
  withGlobals(() => {
    const { screen } = mount('tdm');
    assert.equal(screen.el.querySelectorAll('.bl-panel').length, 0);
    screen.dispose();
  });
});

test('the Mode row steps through every mode the game has (data-driven: a new mode needs no lobby change)', opts, () => {
  withGlobals(() => {
    const { screen } = mount('tdm');
    const row = [...screen.el.querySelectorAll('.sh-set')].find((el) => el.dataset.key === 'mode');
    assert.ok(row, "the mode row is in the host's match setup");
    const labels = [];
    for (let i = 0; i < MODE_IDS.length; i++) {
      labels.push(row.querySelector('.sh-set__value').textContent);
      row.fire('click');
    }
    assert.equal(new Set(labels).size, MODE_IDS.length);
    for (const id of MODE_IDS) assert.ok(labels.some((l) => l.startsWith(MODE_NAMES[id] || id)), `${id} is offered`);
    assert.equal(row.querySelector('.sh-set__value').textContent, labels[0], 'a press on the last goes round to the first');
    screen.dispose();
  });
});

test('open places show as at most two invite rows a team', opts, () => {
  withGlobals(() => {
    const { screen } = mount('tdm');
    const groups = screen.el.querySelectorAll('.sh-roster__group');
    assert.equal(groups.length, 2, 'Alpha and Bravo');
    for (const g of groups) assert.ok(g.querySelectorAll('.sh-roster__invite').length <= 2);
    assert.equal(groups[1].querySelectorAll('.sh-roster__invite').length, 2, 'an empty Bravo offers two invites, not six');
    screen.dispose();
  });
});

function scoreField(screen) {
  return [...screen.el.querySelectorAll('.sh-set')].find((el) => el.dataset.key === 'scoreLimit');
}

test('the Gun Game lobby hides the score limit and Team Deathmatch keeps it', opts, () => {
  const saved = { document: globalThis.document, Image: globalThis.Image, raf: globalThis.requestAnimationFrame, location: globalThis.location };
  try {
    const gun = mount('gungame');
    const hidden = scoreField(gun.screen);
    assert.ok(hidden, 'the score field is still in the lobby');
    assert.ok(hidden.classList.contains('is-hidden'), 'Gun Game has nothing for a score limit to limit');
    gun.screen.dispose();

    const tdm = mount('tdm');
    const shown = scoreField(tdm.screen);
    assert.ok(shown);
    assert.ok(!shown.classList.contains('is-hidden'));
    tdm.game.room = room('gungame');
    tdm.events.emit(EV.ROOM_STATE, {});
    assert.ok(scoreField(tdm.screen).classList.contains('is-hidden'), 'switching the room to Gun Game hides it');
    tdm.screen.dispose();
  } finally {
    globalThis.document = saved.document;
    globalThis.Image = saved.Image;
    globalThis.requestAnimationFrame = saved.raf;
    globalThis.location = saved.location;
  }
});
