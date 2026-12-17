// The DOM-sink XSS census (CRITIQUE §15.4 / §26 remaining work item 3): client/src has no HTML
// parsing sink fed by anything but a literal, and the player-controlled strings it does render
// (chat callsign + message, roster callsign) reach the page as text nodes only. A new sink fails
// the census; a sink change on the lobby chat or roster paths fails the behavioural tests below.
import { canStubCss } from './support/cssStub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, relative, sep } from 'node:path';
import { EV, createEventBus } from '../shared/events.js';
import { DEFAULT_LOADOUT, botLoadout } from '../shared/loadouts.js';
import { TEAM } from '../shared/constants.js';

const opts = canStubCss ? {} : { skip: 'node:module registerHooks is not available in this Node version' };
const { createLobbyScreen } = canStubCss ? await import('../client/src/ui/shell/screenLobby.js') : { createLobbyScreen: null };
const { createRoster } = canStubCss ? await import('../client/src/ui/shell/lobbyRoster.js') : { createRoster: null };
const { createChat } = await import('../client/src/ui/hud/chat.js');

const ROOT = fileURLToPath(new URL('../client/src/', import.meta.url));
/** The HTML-parsing sink classes of §15.4 (innerHTML family, document.write, DOMParser, contextual fragment). */
const SINK = /\b(?:innerHTML|outerHTML)\b|insertAdjacentHTML|document\.write(?:ln)?|\bDOMParser\b|createContextualFragment/g;

test('census: no HTML-parsing sink in client/src takes a non-literal string', opts, () => {
  const hits = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(?:m?js)$/.test(entry.name)) {
        const src = readFileSync(full, 'utf8');
        for (const m of src.matchAll(SINK)) {
          hits.push({
            file: relative(ROOT, full).split(sep).join('/'),
            line: src.slice(0, m.index).split('\n').length,
            rhs: src.slice(m.index, src.indexOf(';', m.index) === -1 ? undefined : src.indexOf(';', m.index)),
          });
        }
      }
    }
  };
  walk(ROOT);
  assert.equal(hits.length, 1, `unexpected HTML sinks: ${hits.map((x) => `${x.file}:${x.line}`).join(', ')}`);
  const [only] = hits;
  assert.equal(only.file, 'ui/shell/googleButton.js', 'the only allowed HTML sink is the constant Google logo SVG');
  assert.equal(only.line, 49);
  assert.match(only.rhs, /=\s*'[^'`$]*'$/, 'the allowed sink must assign a single-quoted literal with no interpolation');
});

// ------------------------------------------------------------------- fake DOM ---
// Enough of a browser for the lobby screen and roster (as tests/uishell-lobby-review.test.js
// builds), plus an innerHTML setter that records the write and builds an element per tag in the
// value: an injection would then show as a real element in the tree instead of vanishing.
function installDocument() {
  const doc = { activeElement: null, created: [] };
  function element(tag) {
    const classes = new Set();
    const listeners = {};
    let html = null;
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
      hidden: false,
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
      get innerHTML() {
        return html ?? '';
      },
      set innerHTML(value) {
        html = String(value);
        node.children.length = 0;
        // A browser would parse the value: build an element per tag so injection is visible.
        for (const m of html.matchAll(/<([a-zA-Z][\w-]*)/g)) node.append(element(m[1]));
      },
      get textContent() {
        if (node.children.length) return node.children.map((c) => (c.nodeType === 3 ? c.data : c.textContent)).join('');
        return node._text || '';
      },
      set textContent(value) {
        node.children.length = 0;
        node._text = String(value);
        if (value !== '') node.children.push({ nodeType: 3, data: String(value), parentElement: node });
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
          kid.parentElement = node;
          node.children.push(kid);
        }
      },
      prepend(...kids) {
        for (const kid of kids.reverse()) {
          if (kid == null || kid === false) continue;
          kid.parentElement = node;
          node.children.unshift(kid);
        }
      },
      replaceChildren(...kids) {
        node.children.length = 0;
        node.append(...kids);
      },
      remove() {
        const p = node.parentElement;
        if (p) p.children.splice(p.children.indexOf(node), 1);
        node.parentElement = null;
      },
      contains(other) {
        for (let n = other; n; n = n.parentElement) if (n === node) return true;
        return false;
      },
      focus() {
        doc.activeElement = node;
      },
      querySelectorAll(selector) {
        const out = [];
        const cls = /^\.[\w-]+$/.test(selector) ? selector.slice(1) : '';
        const walk = (n) => {
          for (const c of n.children) {
            if (c.nodeType !== 1) continue;
            if (cls && c.classList.contains(cls)) out.push(c);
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
        return null;
      },
      getClientRects: () => [],
    };
    return node;
  }
  const make = (tag) => {
    const el = element(tag);
    doc.created.push(el);
    return el;
  };
  doc.createElement = make;
  doc.createElementNS = (_ns, tag) => make(tag);
  doc.createTextNode = (data) => ({ nodeType: 3, data: String(data), parentElement: null });
  globalThis.document = doc;
  globalThis.location = { hostname: 'play.example', origin: 'https://play.example' };
  globalThis.Image = class {
    set src(_v) {}
  };
  globalThis.requestAnimationFrame = (fn) => fn;
  return doc;
}

function withGlobals(run) {
  const saved = { document: globalThis.document, Image: globalThis.Image, raf: globalThis.requestAnimationFrame, location: globalThis.location };
  try {
    return run();
  } finally {
    globalThis.document = saved.document;
    globalThis.Image = saved.Image;
    globalThis.requestAnimationFrame = saved.raf;
    globalThis.location = saved.location;
  }
}

/** Every node in `root`, depth first. */
function allNodes(root) {
  const out = [];
  const walk = (n) => {
    out.push(n);
    for (const c of n.children || []) walk(c);
  };
  walk(root);
  return out;
}

const PAYLOAD = '<img src=x onerror=window.__xss=1><script>window.__xss=2</script>';

/** The injection assertions: the payload is text, and no element was built from it. */
function assertTextOnly(root, payload) {
  const nodes = allNodes(root);
  for (const n of nodes) {
    if (n.nodeType !== 1) continue;
    assert.ok(!['IMG', 'SCRIPT'].includes(n.tagName), `injected <${n.tagName.toLowerCase()}> element`);
    assert.equal(n.innerHTML, '', 'innerHTML written on an element');
  }
  assert.ok(nodes.some((n) => n.nodeType === 3 && n.data === payload), 'the payload is present as a text node, verbatim');
}

// ------------------------------------------------------------------ chat ---

function mountLobby() {
  const doc = installDocument();
  const events = createEventBus();
  const room = {
    code: 'K7M2Q',
    hostId: 1,
    phase: 'lobby',
    maxPlayers: 12,
    settings: { mapId: 'drydock', mode: 'tdm', scoreLimit: 50, timeLimit: 10, botCount: 0, botDifficulty: 'regular', isPublic: false },
    players: [{ id: 1, name: 'Operator-0042', team: TEAM.ALPHA, isBot: false, isHost: true, ping: 24, loaded: true, ready: false, level: 14, title: 'Marksman', card: 'card_dusk', supporter: false, loadout: DEFAULT_LOADOUT }],
  };
  const game = {
    getRoom: () => room,
    getLocalId: () => 1,
    getPlayerName: (id) => room.players.find((p) => p.id === id)?.name || '',
    isHost: () => true,
    getMatch: () => null,
    getLoadout: () => DEFAULT_LOADOUT,
    getProfile: () => null,
    getSelectableMaps: () => [{ id: 'drydock', name: 'Drydock', blurb: 'Container port at golden hour.' }],
    room,
  };
  const ctx = { events, game, settings: { get: () => 'Operator-0042' }, portal: null };
  const shell = { toast() {}, openPanel() {}, sound() {}, getPanel: () => null };
  const screen = createLobbyScreen(ctx, shell);
  screen.show();
  return { doc, events, screen };
}

test('lobby chat: a callsign and message carrying markup render as literal text', opts, () => {
  withGlobals(() => {
    const { doc, events, screen } = mountLobby();
    events.emit(EV.CHAT, { name: PAYLOAD, text: PAYLOAD, relation: 'friendly' });
    events.emit(EV.CHAT, { name: '', text: PAYLOAD, relation: 'system' });
    const log = screen.el.querySelector('.sh-chat__log');
    assert.ok(log, 'the chat log is in the lobby screen');
    const names = screen.el.querySelectorAll('.sh-chat__name');
    const texts = screen.el.querySelectorAll('.sh-chat__text');
    assert.equal(names[0].textContent, PAYLOAD);
    assert.equal(texts[0].textContent, PAYLOAD);
    // The system line keeps only its text span: h('div', { text }).
    const lines = log.querySelectorAll('.sh-chat__line');
    const system = lines.find((l) => l.classList.contains('sh-chat__line--system') && l.textContent === PAYLOAD);
    assert.ok(system, 'the system line carries the payload verbatim');
    assertTextOnly(screen.el, PAYLOAD);
    // The only IMG/SCRIPT-free tree: the created-tag ledger agrees.
    assert.ok(!doc.created.some((e) => ['IMG', 'SCRIPT'].includes(e.tagName)));
  });
});

// ------------------------------------------------------------- hud chat ---

test('in-match HUD chat: a callsign and message carrying markup render as literal text', opts, () => {
  withGlobals(() => {
    const doc = installDocument();
    const handlers = new Map();
    const hud = {
      fade: doc.createElement('div'),
      ctx: { portal: null, input: null, params: null },
      isShown: () => true,
      now: () => 0,
      on: (ev, fn) => {
        handlers.set(ev, fn);
        return () => handlers.delete(ev);
      },
      emit() {},
    };
    createChat(hud);
    handlers.get(EV.CHAT)({ name: PAYLOAD, text: PAYLOAD, relation: 'friendly' });
    assert.equal(hud.fade.querySelector('.hud-chat__name').textContent, PAYLOAD);
    assert.equal(hud.fade.querySelector('.hud-chat__text').textContent, PAYLOAD);
    assertTextOnly(hud.fade, PAYLOAD);
    assert.ok(!doc.created.some((e) => ['IMG', 'SCRIPT'].includes(e.tagName)));
  });
});


// ---------------------------------------------------------------- roster ---

test('lobby roster: a callsign carrying markup renders as literal text', opts, () => {
  withGlobals(() => {
    const doc = installDocument();
    const events = createEventBus();
    const roster = createRoster({ events });
    const room = {
      settings: { mode: 'tdm', botDifficulty: 'regular' },
      maxPlayers: 12,
      players: [
        { id: 1, name: PAYLOAD, team: TEAM.ALPHA, isBot: false, isHost: true, ping: 20, ready: true, level: 14, title: 'Marksman', card: 'card_dusk', supporter: false, loadout: DEFAULT_LOADOUT },
        { id: 2, name: 'Rook', team: TEAM.BRAVO, isBot: true, ping: 0, ready: true, level: 0, title: '', card: 'card_basic', supporter: false, loadout: botLoadout(2) },
      ],
    };
    roster.render(room, { you: 1, host: true, canSwitch: true });
    const nameText = roster.el.querySelector('.sh-roster__nametext');
    assert.equal(nameText.textContent, PAYLOAD);
    assertTextOnly(roster.el, PAYLOAD);
    assert.ok(!doc.created.some((e) => ['IMG', 'SCRIPT'].includes(e.tagName)));
  });
});
