// A counting stand-in for the DOM, for tests/hud-*.test.js under Node (never
// imported by production code). It implements exactly what the HUD widgets
// touch and counts every write (text, class, style, attribute, tree change,
// canvas call), so a test can assert that a steady state writes nothing.

/** @typedef {{text: number, cls: number, style: number, attr: number, tree: number, canvas: number, anim: number}} Writes */

export function createFakeDom() {
  /** @type {Writes} */
  const writes = { text: 0, cls: 0, style: 0, attr: 0, tree: 0, canvas: 0, anim: 0 };
  /** Every canvas element created, in order — including off-tree bake strips a widget keeps private. */
  const canvases = [];
  const doc = { activeElement: null };

  function classList(node) {
    const set = new Set();
    const sync = () => {
      node._class = [...set].join(' ');
    };
    return {
      _set: set,
      add(...names) {
        for (const n of names) {
          if (!set.has(n)) {
            set.add(n);
            writes.cls++;
          }
        }
        sync();
      },
      remove(...names) {
        for (const n of names) {
          if (set.delete(n)) writes.cls++;
        }
        sync();
      },
      toggle(name, force) {
        const want = force === undefined ? !set.has(name) : !!force;
        if (want !== set.has(name)) {
          if (want) set.add(name);
          else set.delete(name);
          writes.cls++;
          sync();
        }
        return want;
      },
      contains: (name) => set.has(name),
    };
  }

  function styleOf() {
    const props = {};
    const target = {
      setProperty(name, value) {
        props[name] = String(value);
        writes.style++;
      },
      getPropertyValue: (name) => props[name] || '',
    };
    return new Proxy(target, {
      get: (t, key) => (key in t ? t[key] : props[key] || ''),
      set(t, key, value) {
        props[key] = String(value);
        writes.style++;
        return true;
      },
    });
  }

  function context2d() {
    // Method calls and property sets are recorded (ctx._calls) so a test can pin what was
    // drawn (a blip's place, a shadow's blur, a token's ink), not just that drawing happened.
    const calls = [];
    const fns = {};
    const target = { _calls: calls };
    return new Proxy(target, {
      get: (t, key) => {
        if (key in t) return t[key];
        return (fns[key] ??= (...args) => {
          calls.push([key, ...args]);
          writes.canvas++;
        });
      },
      set(t, key, value) {
        t[key] = value;
        calls.push([key, '=', value]);
        return true;
      },
    });
  }

  function matches(node, simple) {
    if (simple.startsWith('.')) return node.classList.contains(simple.slice(1));
    return node.tagName === simple.toUpperCase() || node.tagName === simple;
  }

  function element(tag) {
    const listeners = {};
    const node = {
      nodeType: 1,
      tagName: String(tag).toUpperCase(),
      children: [],
      parentElement: null,
      attributes: {},
      _class: '',
      _text: '',
      value: '',
      width: 0,
      height: 0,
      get className() {
        return node._class;
      },
      set className(value) {
        node.classList._set.clear();
        for (const n of String(value).split(/\s+/).filter(Boolean)) node.classList._set.add(n);
        node._class = [...node.classList._set].join(' ');
      },
      get textContent() {
        return node.children.length ? node.children.map((c) => (c.nodeType === 3 ? c.data : c.textContent)).join('') : node._text;
      },
      set textContent(value) {
        node.children.length = 0;
        if (value !== '') node.children.push(textNode(String(value), node));
        writes.text++;
      },
      get firstChild() {
        return node.children[0] || null;
      },
      append(...kids) {
        for (const kid of kids) {
          kid.parentElement?._drop(kid);
          kid.parentElement = node;
          node.children.push(kid);
          writes.tree++;
        }
      },
      prepend(...kids) {
        for (const kid of kids.reverse()) {
          kid.parentElement?._drop(kid);
          kid.parentElement = node;
          node.children.unshift(kid);
          writes.tree++;
        }
      },
      _drop(kid) {
        const i = node.children.indexOf(kid);
        if (i >= 0) node.children.splice(i, 1);
      },
      remove() {
        node.parentElement?._drop(node);
        node.parentElement = null;
        writes.tree++;
      },
      setAttribute(name, value) {
        node.attributes[name] = String(value);
        if (name === 'class') node.className = String(value);
        writes.attr++;
      },
      getAttribute: (name) => (name in node.attributes ? node.attributes[name] : null),
      addEventListener(type, fn) {
        (listeners[type] = listeners[type] || []).push(fn);
      },
      removeEventListener(type, fn) {
        listeners[type] = (listeners[type] || []).filter((f) => f !== fn);
      },
      /** Test helper: dispatch a synthetic event to this node's listeners. */
      fire(type, event = {}) {
        const e = {
          type, target: node, defaultPrevented: false, stopped: false,
          preventDefault() { e.defaultPrevented = true; },
          stopPropagation() { e.stopped = true; },
          ...event,
        };
        for (const fn of listeners[type] || []) fn(e);
        return e;
      },
      focus() {
        doc.activeElement = node;
      },
      blur() {
        if (doc.activeElement === node) doc.activeElement = null;
        node.fire('blur');
      },
      getContext: () => (node._ctx = node._ctx || context2d()),
      /**
       * A Web Animation stand-in (util.js pulse): `node._plays` counts its starts (and `writes.anim`),
       * `node._anims` keeps each with its keyframes and options; getAnimations() lists the running ones.
       */
      animate(frames, options) {
        const anim = {
          frames, options, playState: 'idle',
          play() {
            anim.playState = 'running';
            node._plays = (node._plays || 0) + 1;
            writes.anim++;
          },
          cancel() {
            anim.playState = 'idle';
          },
        };
        (node._anims = node._anims || []).push(anim);
        return anim;
      },
      getAnimations: () => (node._anims || []).filter((a) => a.playState === 'running'),
      /** `.a > b`, `.a`, `b` and descendant chains of those: enough for the HUD. */
      querySelectorAll(selector) {
        const parts = selector.split('>').map((s) => s.trim());
        let level = [];
        const walk = (n, out) => {
          for (const c of n.children) {
            if (c.nodeType !== 1) continue;
            if (matches(c, parts[0])) out.push(c);
            walk(c, out);
          }
        };
        walk(node, level);
        for (let i = 1; i < parts.length; i++) {
          const next = [];
          for (const n of level) for (const c of n.children) if (c.nodeType === 1 && matches(c, parts[i])) next.push(c);
          level = next;
        }
        return level;
      },
      querySelector: (selector) => node.querySelectorAll(selector)[0] || null,
    };
    node.classList = classList(node);
    node.style = styleOf();
    if (node.tagName === 'CANVAS') canvases.push(node);
    return node;
  }

  function textNode(initial, parent = null) {
    let data = String(initial);
    return {
      nodeType: 3,
      parentElement: parent,
      get data() {
        return data;
      },
      set data(value) {
        data = String(value);
        writes.text++;
      },
    };
  }

  doc.createElement = element;
  doc.createElementNS = (ns, tag) => element(tag);
  doc.createTextNode = (text) => textNode(text);

  /** All text under `node`, in document order, single-spaced. */
  function textOf(node) {
    if (node.nodeType === 3) return node.data;
    return node.children.map(textOf).filter((s) => s !== '').join(' ');
  }
  /** First descendant (or the node itself) carrying class `name`. */
  function byClass(node, name) {
    if (node.nodeType !== 1) return null;
    if (node.classList.contains(name)) return node;
    for (const c of node.children) {
      const hit = byClass(c, name);
      if (hit) return hit;
    }
    return null;
  }
  const total = () => writes.text + writes.cls + writes.style + writes.attr + writes.tree + writes.canvas;

  return { document: doc, writes, total, textOf, byClass, canvases, getComputedStyle: (el) => el.style };
}
