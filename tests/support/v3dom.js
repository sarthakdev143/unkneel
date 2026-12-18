// A small DOM for the v3 screen tests (Post-match, Loadout, Profile): enough of a browser for the
// shell's own code to run as it does on a page. Events take a browser's path (window capture, the
// ancestors' capture, the target, the ancestors' bubble), so keys.js on window in the capture phase
// and a screen's own handlers see a key in the right order; a key on a focused button presses it
// (Enter, Space), as a browser does; a pad's d-pad and B are the same keydowns, untrusted, on the
// focused element (core/input.js dispatchMenuKey), and pad A is an untrusted click() on it with
// detail 0. `hidden` (the property), the `is-hidden` class and a caller's own rule hide an element
// from focus, as CSS would. A `<video>` is a playable HTMLMediaElement (play() resolves, pause()
// and load() exist; `paused` says which), and a timer can be cancelled with clearTimeout.
// An event object a caller made is dispatched as it is (its clientX, pointerId, isTrusted reach the
// listeners, and the return says whether the page left it alone), and a listener on the document or
// the window hears an event fired at it (doc.fire, window.fire). `realTimers` keeps the page's own
// clock: a browser's timers and frames, for the screens whose tests wait in real time.
// Not a test file: tests/*.test.js import it.
import assert from 'node:assert/strict';

class FakeElement {}
class FakeInput extends FakeElement {}
class FakeTextArea extends FakeElement {}

/** One compound selector (tag, .class, [attr], [attr="v"], [attr~="v"], :disabled, :not(...)). */
function matchCompound(node, sel) {
  const nots = [];
  let rest = sel.trim().replace(/:not\(([^)]*)\)/g, (_, inner) => {
    nots.push(inner);
    return '';
  });
  let wantDisabled = false;
  rest = rest.replace(/:disabled/g, () => {
    wantDisabled = true;
    return '';
  });
  const tag = rest.match(/^[a-zA-Z][\w-]*/);
  if (tag && node.tagName !== tag[0].toUpperCase()) return false;
  for (const c of rest.replace(/\[[^\]]*\]/g, '').matchAll(/\.([\w-]+)/g)) if (!node.classList.contains(c[1])) return false;
  for (const a of rest.matchAll(/\[([\w-]+)(?:(~?=)"([^"]*)")?\]/g)) {
    const v = node.getAttribute(a[1]);
    if (v === null) return false;
    if (a[2] === '=' && v !== a[3]) return false;
    if (a[2] === '~=' && !v.split(/\s+/).includes(a[3])) return false;
  }
  if (wantDisabled && !node.disabled) return false;
  for (const n of nots) if (matchCompound(node, n)) return false;
  return true;
}
/** A selector list; a descendant chain (`.a .b`) matches its last compound inside the first. */
function matchList(node, selector) {
  for (const part of selector.split(',')) {
    const chain = part.trim().split(/\s+(?![^[(]*[\])])/);
    if (chain.length === 1) {
      if (matchCompound(node, chain[0])) return true;
      continue;
    }
    if (!matchCompound(node, chain[chain.length - 1])) continue;
    let ok = true;
    let n = node.parentElement;
    for (let i = chain.length - 2; i >= 0 && ok; i--) {
      while (n && !matchCompound(n, chain[i])) n = n.parentElement;
      if (!n) ok = false;
      else n = n.parentElement;
    }
    if (ok) return true;
  }
  return false;
}
const dataKey = (name) => name.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());

/** Sets an event property in place: a plain assignment when writable, else shadows a getter-only one on the instance; false if neither works. */
function setEventProp(ev, key, value) {
  try {
    if (ev[key] !== value) ev[key] = value;
    if (ev[key] === value) return true;
  } catch {}
  try {
    Object.defineProperty(ev, key, { value, configurable: true, writable: true });
    return true;
  } catch {
    return false;
  }
}
/** Last resort for a frozen or non-configurable event: listeners hear this derived plain object, not the caller's. */
function derivedEvent(ev, node) {
  const e = {
    ...ev,
    type: ev.type,
    bubbles: !!ev.bubbles,
    cancelable: !!ev.cancelable,
    target: node,
    currentTarget: node,
    defaultPrevented: !!ev.defaultPrevented,
    stopped: !!ev.stopped,
    preventDefault() {
      e.defaultPrevented = true;
      try {
        ev.preventDefault?.();
      } catch {}
    },
    stopPropagation() {
      e.stopped = true;
      try {
        ev.stopPropagation?.();
      } catch {}
    },
  };
  return e;
}

/**
 * @param {{hiddenBy?: (node: any) => boolean, now?: number, realTimers?: boolean}} [opts] hiddenBy: the screen's own CSS that hides a node; realTimers: the page's own clock (a browser's timers and frames)
 */
export function installDom(opts = {}) {
  const timers = new Map();
  let nextTimer = 0;
  let clock = opts.now ?? 1000;
  const windowListeners = [];
  const docListeners = [];
  const doc = {
    activeElement: null,
    hidden: false,
    addEventListener(type, fn, capture) {
      docListeners.push({ type, fn, capture: capture === true || capture?.capture === true });
    },
    removeEventListener(type, fn) {
      const i = docListeners.findIndex((l) => l.type === type && l.fn === fn);
      if (i >= 0) docListeners.splice(i, 1);
    },
    /** An event at the document (a visibility change), as a browser sends it. */
    fire(type, init = {}) {
      const e = event(type, init, false);
      e.target = doc;
      for (const l of docListeners.slice()) if (l.type === type) l.fn(e);
      return e;
    },
  };
  function hiddenByCss(n) {
    if (n.hidden === true) return true;
    if (n.classList.contains('is-hidden')) return true;
    return !!opts.hiddenBy?.(n);
  }
  function element(tag) {
    const listeners = [];
    const classes = new Set();
    const attrs = {};
    let tabIndex = null;
    const node = {
      nodeType: 1,
      tagName: String(tag).toUpperCase(),
      children: [],
      parentElement: null,
      dataset: {},
      style: {
        setProperty(k, v) {
          this[k] = String(v);
        },
        getPropertyValue(k) {
          return this[k] || '';
        },
        removeProperty(k) {
          delete this[k];
        },
      },
      value: '',
      disabled: false,
      hidden: false,
      type: '',
      title: '',
      href: '',
      scrollTop: 0,
      scrollHeight: 0,
      clientHeight: 0,
      get className() {
        return [...classes].join(' ');
      },
      set className(v) {
        classes.clear();
        for (const c of String(v).split(/\s+/)) if (c) classes.add(c);
      },
      classList: {
        add: (...n) => n.forEach((c) => classes.add(c)),
        remove: (...n) => n.forEach((c) => classes.delete(c)),
        contains: (c) => classes.has(c),
        toggle(c, on = !classes.has(c)) {
          if (on) classes.add(c);
          else classes.delete(c);
          return on;
        },
      },
      get tabIndex() {
        return tabIndex ?? (node.tagName === 'BUTTON' || node.tagName === 'INPUT' || node.tagName === 'A' ? 0 : -1);
      },
      set tabIndex(v) {
        tabIndex = Number(v);
        attrs.tabindex = String(v);
      },
      get textContent() {
        return node.children.map((c) => (c.nodeType === 3 ? c.data : c.textContent)).join('');
      },
      set textContent(v) {
        node.children.length = 0;
        if (v !== '') node.children.push({ nodeType: 3, data: String(v), parentElement: node });
      },
      get firstChild() {
        return node.children[0] || null;
      },
      get lastChild() {
        return node.children[node.children.length - 1] || null;
      },
      get isConnected() {
        let n = node;
        while (n.parentElement) n = n.parentElement;
        return n === doc.body;
      },
      setAttribute(name, value) {
        if (name === 'class') node.className = value;
        else if (name === 'tabindex') node.tabIndex = value;
        else if (name.startsWith('data-')) node.dataset[dataKey(name)] = String(value);
        else attrs[name] = String(value);
        if (name === 'src' && node.tagName === 'VIDEO') node.src = String(value);
      },
      getAttribute(name) {
        if (name.startsWith('data-')) {
          const v = node.dataset[dataKey(name)];
          return v === undefined ? null : String(v);
        }
        if (name === 'disabled') return node.disabled ? '' : null;
        if (name === 'hidden') return node.hidden ? '' : null;
        return name in attrs ? attrs[name] : null;
      },
      hasAttribute: (name) => node.getAttribute(name) !== null,
      removeAttribute(name) {
        if (name === 'disabled') node.disabled = false;
        if (name === 'hidden') node.hidden = false;
        if (name.startsWith('data-')) delete node.dataset[dataKey(name)];
        delete attrs[name];
        if (name === 'src' && node.tagName === 'VIDEO') node.src = '';
      },
      addEventListener(type, fn, capture) {
        listeners.push({ type, fn, capture: capture === true || capture?.capture === true });
      },
      removeEventListener(type, fn) {
        const i = listeners.findIndex((l) => l.type === type && l.fn === fn);
        if (i >= 0) listeners.splice(i, 1);
      },
      _run(e, phase) {
        for (const l of listeners.slice()) {
          if (l.type !== e.type) continue;
          if (phase === 'capture' && !l.capture) continue;
          if (phase === 'bubble' && l.capture) continue;
          e.currentTarget = node;
          l.fn(e);
        }
      },
      append(...kids) {
        for (const kid of kids) {
          if (kid == null || kid === false) continue;
          const k = typeof kid === 'string' ? { nodeType: 3, data: kid, parentElement: null } : kid;
          k.parentElement?._drop?.(k);
          k.parentElement = node;
          node.children.push(k);
        }
      },
      prepend(...kids) {
        for (const kid of kids.reverse()) {
          kid.parentElement?._drop?.(kid);
          kid.parentElement = node;
          node.children.unshift(kid);
        }
      },
      insertBefore(kid, ref) {
        kid.parentElement?._drop?.(kid);
        kid.parentElement = node;
        const i = node.children.indexOf(ref);
        if (i < 0) node.children.push(kid);
        else node.children.splice(i, 0, kid);
        return kid;
      },
      _drop(kid) {
        const i = node.children.indexOf(kid);
        if (i >= 0) node.children.splice(i, 1);
      },
      replaceChildren(...kids) {
        for (const k of node.children) if (k.nodeType === 1) k.parentElement = null;
        node.children.length = 0;
        node.append(...kids);
      },
      replaceWith(next) {
        const parent = node.parentElement;
        if (!parent) return;
        parent.children.splice(parent.children.indexOf(node), 1, next);
        next.parentElement = parent;
        node.parentElement = null;
      },
      remove() {
        node.parentElement?._drop(node);
        node.parentElement = null;
      },
      contains(other) {
        for (let n = other; n; n = n.parentElement) if (n === node) return true;
        return false;
      },
      compareDocumentPosition(other) {
        const order = [];
        let root = node;
        while (root.parentElement) root = root.parentElement;
        const walk = (n) => {
          order.push(n);
          for (const c of n.children) if (c.nodeType === 1) walk(c);
        };
        walk(root);
        return order.indexOf(other) > order.indexOf(node) ? 4 : 2;
      },
      matches: (selector) => matchList(node, selector),
      closest(selector) {
        for (let n = node; n; n = n.parentElement) if (n.nodeType === 1 && matchList(n, selector)) return n;
        return null;
      },
      querySelectorAll(selector) {
        const out = [];
        const walk = (n) => {
          for (const c of n.children) {
            if (c.nodeType !== 1) continue;
            if (matchList(c, selector)) out.push(c);
            walk(c);
          }
        };
        walk(node);
        return out;
      },
      querySelector: (selector) => node.querySelectorAll(selector)[0] || null,
      get offsetParent() {
        for (let n = node; n; n = n.parentElement) if (n.nodeType === 1 && hiddenByCss(n)) return null;
        return {};
      },
      getClientRects: () => [],
      getBoundingClientRect: () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }),
      focus() {
        if (doc.activeElement === node || node.offsetParent === null || node.disabled) return;
        const old = doc.activeElement;
        doc.activeElement = node;
        if (old) {
          dispatch(old, 'blur', {}, false);
          dispatch(old, 'focusout', { relatedTarget: node }, true);
        }
        dispatch(node, 'focus', {}, false);
        dispatch(node, 'focusin', {}, true);
      },
      blur() {
        if (doc.activeElement !== node) return;
        doc.activeElement = null;
        dispatch(node, 'blur', {}, false);
        dispatch(node, 'focusout', { relatedTarget: null }, true);
      },
      /** A pointer capture (a shell press handler captures the pointer when it can). */
      setPointerCapture(id) {
        node.captured = id;
      },
      /** A script's click (pad A: core/input.js), untrusted, detail 0. */
      click() {
        if (node.disabled) return;
        dispatch(node, 'click', { button: 0, detail: 0, isTrusted: false }, true);
      },
      dispatchEvent(ev) {
        // The object given is the event its listeners see, as a browser's dispatch hands it over.
        let e = ev;
        const put = (key, value) => setEventProp(e, key, value);
        const ok =
          (ev.preventDefault || put('preventDefault', () => put('defaultPrevented', true))) &&
          (ev.stopPropagation || put('stopPropagation', () => put('stopped', true))) &&
          (ev.defaultPrevented !== undefined || put('defaultPrevented', false)) &&
          (ev.stopped !== undefined || put('stopped', false)) &&
          (ev.target || put('target', node)) &&
          put('currentTarget', node);
        if (!ok) e = derivedEvent(ev, node);
        run(node, e, !!e.bubbles);
        return !e.defaultPrevented;
      },
      /** Test helper: this node's own listeners only. */
      fire(type, init = {}) {
        return dispatch(node, type, init, false);
      },
    };
    if (node.tagName === 'VIDEO') {
      node.paused = true;
      node.src = '';
      node.play = () => {
        node.paused = false;
        return Promise.resolve();
      };
      node.pause = () => {
        node.paused = true;
      };
      node.load = () => {};
    }
    const proto = node.tagName === 'INPUT' ? FakeInput : node.tagName === 'TEXTAREA' ? FakeTextArea : FakeElement;
    Object.setPrototypeOf(node, proto.prototype);
    return node;
  }
  /** An event as a browser makes one: its fields, and its own preventDefault and stopPropagation. */
  function event(type, init, bubbles) {
    const e = {
      type,
      target: null,
      key: '',
      code: '',
      button: 0,
      detail: 1,
      repeat: false,
      isTrusted: true,
      shiftKey: false,
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      isComposing: false,
      bubbles,
      defaultPrevented: false,
      stopped: false,
      preventDefault() {
        e.defaultPrevented = true;
      },
      stopPropagation() {
        e.stopped = true;
      },
      ...init,
    };
    return e;
  }
  /** The event's path: the window's capture listeners, the ancestors' capture, the target, the ancestors' bubble, the window's. */
  function run(target, e, bubbles) {
    const path = [];
    for (let n = target.parentElement; n; n = n.parentElement) path.unshift(n);
    const stopped = (e) => e.stopped || e.cancelBubble === true;
    if (bubbles) for (const l of windowListeners.filter((x) => x.type === e.type && x.capture)) if (!stopped(e)) l.fn(e);
    if (bubbles) for (const n of path) if (!stopped(e)) n._run(e, 'capture');
    if (!stopped(e)) target._run(e, 'all');
    if (bubbles) for (const n of path.slice().reverse()) if (!stopped(e)) n._run(e, 'bubble');
    if (bubbles) for (const l of windowListeners.filter((x) => x.type === e.type && !x.capture)) if (!stopped(e)) l.fn(e);
    return e;
  }
  function dispatch(target, type, init, bubbles) {
    // The target first, so a `fire` naming the element under the pointer keeps it (as HEAD's spread did).
    return run(target, event(type, { target, ...init }, bubbles), bubbles);
  }
  doc.createElement = element;
  doc.createElementNS = (_ns, tag) => {
    const n = element(tag);
    return n;
  };
  doc.createTextNode = (t) => ({ nodeType: 3, data: String(t) });
  doc.body = element('body');
  const saved = {};
  const KEYS = ['document', 'window', 'Element', 'HTMLInputElement', 'HTMLTextAreaElement', 'Image', 'location', 'requestAnimationFrame', 'cancelAnimationFrame', 'setTimeout', 'clearTimeout', 'setInterval', 'CustomEvent', 'performance', 'matchMedia', 'navigator', 'ResizeObserver', 'MutationObserver'];
  for (const k of KEYS) saved[k] = Object.getOwnPropertyDescriptor(globalThis, k);
  const set = (k, v) => Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  set('document', doc);
  set('Element', FakeElement);
  set('HTMLInputElement', FakeInput);
  set('HTMLTextAreaElement', FakeTextArea);
  const opened = [];
  const win = {
    addEventListener: (type, fn, capture) => windowListeners.push({ type, fn, capture: capture === true || capture?.capture === true }),
    removeEventListener: (type, fn) => {
      const i = windowListeners.findIndex((l) => l.type === type && l.fn === fn);
      if (i >= 0) windowListeners.splice(i, 1);
    },
    open: (url, target) => {
      opened.push([url, target]);
      return null;
    },
    /** An event at the window itself (a pad plugged in, the wheel with no page under the pointer): its listeners, in the order they were added, as a browser runs them on the target. */
    fire(type, init = {}) {
      const e = event(type, init, false);
      for (const l of windowListeners.slice()) if (l.type === type) l.fn(e);
      return e;
    },
  };
  set('window', win);
  set('Image', class {
    set src(v) {
      this._src = v;
    }
  });
  set('location', { hostname: 'play.example', origin: 'https://play.example', pathname: '/' });
  if (opts.realTimers) {
    // The page's own clock (a browser's): the test waits in real time and a frame comes as it does.
    set('requestAnimationFrame', (fn) => globalThis.setTimeout(() => fn(globalThis.performance.now()), 16));
    set('cancelAnimationFrame', (id) => globalThis.clearTimeout(id));
    // An interval a failed test never cleared (it skips the page's hide) must not hold the run open: the
    // test's own awaits keep the process alive, so it still fires while the test waits.
    const realSetInterval = globalThis.setInterval;
    set('setInterval', (fn, ms, ...a) => {
      const id = realSetInterval(fn, ms, ...a);
      id.unref?.();
      return id;
    });
  } else {
    set('requestAnimationFrame', () => 0);
    set('cancelAnimationFrame', () => {});
    set('setTimeout', (fn) => {
      timers.set(++nextTimer, fn);
      return nextTimer;
    });
    set('clearTimeout', (id) => {
      timers.delete(id);
    });
    set('performance', { now: () => clock });
  }
  set('CustomEvent', class {
    constructor(type, init) {
      this.type = type;
      this.detail = init?.detail;
      this.bubbles = !!init?.bubbles;
    }
  });
  set('matchMedia', undefined);
  set('navigator', { clipboard: { writeText: () => Promise.resolve() } });
  set('ResizeObserver', undefined);
  set('MutationObserver', undefined);

  /** What a browser's own Tab walks: the visible, enabled controls in document order. */
  function tabbables() {
    const out = [];
    const walk = (n) => {
      for (const c of n.children) {
        if (c.nodeType !== 1) continue;
        const control = (c.tagName === 'BUTTON' || c.tagName === 'INPUT' || c.tagName === 'A' || c.getAttribute('tabindex') !== null) && c.tabIndex >= 0;
        if (control && !c.disabled && c.offsetParent !== null) out.push(c);
        walk(c);
      }
    };
    walk(doc.body);
    return out;
  }
  /**
   * A key on the focused element, as a keyboard sends it: Enter or Space on a focused button
   * presses it, and a Tab nobody took moves the focus as a browser does.
   */
  function press(key, init = {}) {
    const target = doc.activeElement;
    assert.ok(target, `something has the focus before ${key}`);
    const e = dispatch(target, 'keydown', { key, code: init.code ?? key, ...init }, true);
    if (!e.defaultPrevented && (key === 'Enter' || key === ' ') && target.tagName === 'BUTTON' && !target.disabled) dispatch(target, 'click', { button: 0, detail: 0, isTrusted: true }, true);
    if (!e.defaultPrevented && key === 'Tab') {
      const list = tabbables();
      const at = list.indexOf(target);
      const next = list[at + (init.shiftKey ? -1 : 1)];
      next?.focus();
    }
    return e;
  }
  /** A key with nothing focused (the page itself), as a keyboard sends it. */
  function key(k, init = {}) {
    return dispatch(doc.activeElement || doc.body, 'keydown', { key: k, code: init.code ?? k, ...init }, true);
  }
  /** A pad's d-pad or B: core/input.js dispatchMenuKey, an untrusted keydown on the focused element. */
  function pad(key) {
    const target = doc.activeElement || doc.body;
    return dispatch(target, 'keydown', { key, code: key, isTrusted: false }, true);
  }
  /** Pad A: core/input.js clicks the focused button. */
  function padA() {
    const a = doc.activeElement;
    if (a && a.tagName === 'BUTTON') a.click();
  }
  /** A pointer's click on a node (detail 1, trusted). */
  function tap(node) {
    if (node.disabled) return null;
    dispatch(node, 'pointerdown', { button: 0 }, true);
    return dispatch(node, 'click', { button: 0, detail: 1 }, true);
  }
  return {
    doc,
    window: win,
    /** The window's listeners, in the order they were added (for a check that a screen took its own back). */
    windowListeners,
    press,
    key,
    pad,
    padA,
    tap,
    opened,
    /** Moves the clock on (the fake clock; with realTimers the page keeps its own). */
    advance(ms) {
      clock += ms;
    },
    now: () => clock,
    flush() {
      while (timers.size) {
        const [id, fn] = timers.entries().next().value;
        timers.delete(id);
        fn();
      }
    },
    restore() {
      for (const [k, d] of Object.entries(saved)) {
        if (d === undefined) delete globalThis[k];
        else Object.defineProperty(globalThis, k, d);
      }
    },
  };
}

export const textOf = (n) => (!n ? '' : n.nodeType === 3 ? n.data : n.children.map(textOf).join(''));
/** The control that has the focus, named the way a player would say it. */
export function focusName(dom) {
  const a = dom.doc.activeElement;
  if (!a) return 'none';
  const label = a.querySelector?.('.sh-vi__label');
  return a.dataset.id || a.getAttribute('aria-label') || (label ? textOf(label) : '') || textOf(a).trim() || a.className;
}
