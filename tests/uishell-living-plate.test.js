// Living plates (client/src/ui/shell/livingPlate.js): a screen's still whose seamless video loop
// (a drone flyover of a map, rendered by tools/flyover) fades in over it once the screen has been
// showing a moment. Players who asked for less motion or less data, a refused autoplay and a
// broken file all keep the still; a hidden screen or tab holds no video at all. The menu flies a
// different map each visit, the lobby the room's map. The flyovers themselves
// (client/public/art/flyover) are budgeted here too.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync, existsSync } from 'node:fs';
import { createFakeDom } from '../client/src/ui/hud/dev/fakeDom.js';
import { createLivingPlate, loopAllowed, LOOP_DELAY_MS, FLYOVERS, FLYOVER_MAX_BYTES, MENU_FLYOVER_MAPS, MENU_FLYOVER_KEY, flyoverFor, menuFlyover } from '../client/src/ui/shell/livingPlate.js';
import { MAP_IDS, getMapMeta } from '../shared/maps/index.js';

/** A fake document whose <video> elements record play/pause/load, plus hand-driven timers. */
function setup({ play = 'resolve', hidden = false } = {}) {
  const fake = createFakeDom();
  const listeners = {};
  const videos = [];
  const doc = {
    hidden,
    createElement(tag) {
      const el = fake.document.createElement(tag);
      if (tag === 'video') {
        el.calls = [];
        el.play = () => {
          el.calls.push('play');
          return play === 'resolve' ? Promise.resolve() : Promise.reject(new Error('NotAllowedError'));
        };
        el.pause = () => el.calls.push('pause');
        el.load = () => el.calls.push('load');
        el.removeAttribute = (name) => {
          el.calls.push(`remove:${name}`);
          if (name === 'src') el.src = '';
        };
        videos.push(el);
      }
      return el;
    },
    addEventListener: (type, fn) => (listeners[type] = listeners[type] || []).push(fn),
    removeEventListener: (type, fn) => (listeners[type] = (listeners[type] || []).filter((f) => f !== fn)),
    fire: (type) => (listeners[type] || []).forEach((fn) => fn({ type })),
    listeners,
  };
  const host = fake.document.createElement('div');
  const saved = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout };
  const timers = new Map();
  let next = 1;
  globalThis.setTimeout = (fn, ms) => {
    const id = next++;
    timers.set(id, { fn, ms });
    return id;
  };
  globalThis.clearTimeout = (id) => timers.delete(id);
  const env = {
    doc,
    host,
    videos,
    timers,
    /** Runs every pending timer (and any they queue). */
    run() {
      while (timers.size) {
        const [id, t] = timers.entries().next().value;
        timers.delete(id);
        t.fn();
      }
    },
    inHost: () => host.children.filter((c) => c.tagName === 'VIDEO' || c.tagName === 'video'),
    restore() {
      globalThis.setTimeout = saved.setTimeout;
      globalThis.clearTimeout = saved.clearTimeout;
    },
  };
  return env;
}

const OK = { reducedMotion: false, saveData: false, effectiveType: '4g' };
const tick = () => new Promise((r) => saved.setImmediate(r));
const saved = { setImmediate: globalThis.setImmediate };

test('living plate: motion and data preferences decide whether a loop may play', () => {
  assert.equal(loopAllowed(OK), true);
  assert.equal(loopAllowed({ ...OK, effectiveType: '' }), true, 'an unknown connection plays');
  assert.equal(loopAllowed({ ...OK, reducedMotion: true }), false, 'prefers-reduced-motion keeps the still');
  assert.equal(loopAllowed({ ...OK, saveData: true }), false, 'Save-Data keeps the still');
  assert.equal(loopAllowed({ ...OK, effectiveType: '2g' }), false);
  assert.equal(loopAllowed({ ...OK, effectiveType: 'slow-2g' }), false);
  assert.equal(loopAllowed(null), false);
});

test('living plate: nothing loads until the screen is showing and has held its still a moment', async () => {
  const e = setup();
  try {
    const lp = createLivingPlate(e.host, { env: OK, doc: e.doc });
    lp.set('art/flyover/drydock.mp4');
    assert.equal(e.videos.length, 0, 'not while the screen is not showing');
    lp.setActive(true);
    assert.equal(e.videos.length, 0, 'not at once: the still shows first');
    const [timer] = [...e.timers.values()];
    assert.equal(timer.ms, LOOP_DELAY_MS);
    e.run();
    assert.equal(e.videos.length, 1);
    const v = e.videos[0];
    assert.match(v.src, /art\/flyover\/drydock\.mp4$/);
    assert.ok(e.inHost().includes(v), 'the video goes into the plate');
    for (const a of ['muted', 'loop', 'playsinline']) assert.ok(a in v.attributes, `${a} is set`);
    assert.equal(v.attributes['aria-hidden'], 'true');
    assert.deepEqual(v.calls, ['play']);
    assert.equal(v.classList.contains('is-on'), false, 'it shows only once it really plays');
    v.fire('playing');
    assert.equal(v.classList.contains('is-on'), true);
    await tick();
  } finally {
    e.restore();
  }
});

test('living plate: reduced motion or Save-Data never creates a video', () => {
  const e = setup();
  try {
    const lp = createLivingPlate(e.host, { env: { ...OK, reducedMotion: true }, doc: e.doc });
    lp.set('art/flyover/drydock.mp4');
    lp.setActive(true);
    e.run();
    assert.equal(e.videos.length, 0);
    const lp2 = createLivingPlate(e.host, { env: { ...OK, saveData: true }, doc: e.doc });
    lp2.set('art/flyover/drydock.mp4');
    lp2.setActive(true);
    e.run();
    assert.equal(e.videos.length, 0);
  } finally {
    e.restore();
  }
});

test('living plate: leaving the screen frees the video (no decoder held through a match)', () => {
  const e = setup();
  try {
    const lp = createLivingPlate(e.host, { env: OK, doc: e.doc });
    lp.set('art/flyover/drydock.mp4');
    lp.setActive(true);
    e.run();
    const v = e.videos[0];
    v.fire('playing');
    lp.setActive(false);
    assert.equal(v.classList.contains('is-on'), false, 'it fades out at once');
    assert.ok(v.calls.includes('pause'));
    e.run();
    assert.ok(v.calls.includes('remove:src'), 'its source is dropped');
    assert.ok(v.calls.includes('load'), 'and the decoder released');
    assert.equal(e.inHost().length, 0, 'and the element is gone');
    lp.setActive(true);
    e.run();
    assert.equal(e.videos.length, 2, 'coming back loads it again (from the cache)');
  } finally {
    e.restore();
  }
});

test('living plate: leaving before the delay is up never creates the video', () => {
  const e = setup();
  try {
    const lp = createLivingPlate(e.host, { env: OK, doc: e.doc });
    lp.set('art/flyover/drydock.mp4');
    lp.setActive(true);
    lp.setActive(false);
    e.run();
    assert.equal(e.videos.length, 0);
  } finally {
    e.restore();
  }
});

test('living plate: a refused autoplay keeps the still, and is not retried', async () => {
  const e = setup({ play: 'reject' });
  try {
    const lp = createLivingPlate(e.host, { env: OK, doc: e.doc });
    lp.set('art/flyover/drydock.mp4');
    lp.setActive(true);
    e.run();
    await tick();
    e.run();
    assert.equal(e.inHost().length, 0, 'the refused video is dropped');
    lp.setActive(false);
    lp.setActive(true);
    e.run();
    assert.equal(e.videos.length, 1, 'no second attempt this session');
  } finally {
    e.restore();
  }
});

test('living plate: a browser without media playback keeps the still, and nothing throws', () => {
  const e = setup();
  try {
    const doc = { ...e.doc, createElement: (tag) => createFakeDom().document.createElement(tag) };
    const lp = createLivingPlate(e.host, { env: OK, doc });
    lp.set('art/flyover/drydock.mp4');
    lp.setActive(true);
    assert.doesNotThrow(() => e.run());
    assert.equal(e.inHost().length, 0, 'no inert video left in the plate');
    lp.setActive(false);
    assert.doesNotThrow(() => e.run());
  } finally {
    e.restore();
  }
});

test('living plate: a broken file keeps the still', () => {
  const e = setup();
  try {
    const lp = createLivingPlate(e.host, { env: OK, doc: e.doc });
    lp.set('art/flyover/drydock.mp4');
    lp.setActive(true);
    e.run();
    e.videos[0].fire('error');
    e.run();
    assert.equal(e.inHost().length, 0);
    lp.setActive(false);
    lp.setActive(true);
    e.run();
    assert.equal(e.videos.length, 1, 'that file is not tried again');
  } finally {
    e.restore();
  }
});

test('living plate: a hidden tab holds no video; it starts when the tab comes back', () => {
  const e = setup({ hidden: true });
  try {
    const lp = createLivingPlate(e.host, { env: OK, doc: e.doc });
    lp.set('art/flyover/drydock.mp4');
    lp.setActive(true);
    e.run();
    assert.equal(e.videos.length, 0, 'not in a background tab');
    e.doc.hidden = false;
    e.doc.fire('visibilitychange');
    e.run();
    assert.equal(e.videos.length, 1);
    e.videos[0].fire('playing');
    e.doc.hidden = true;
    e.doc.fire('visibilitychange');
    e.run();
    assert.equal(e.inHost().length, 0, 'hidden again: freed');
    lp.dispose();
    assert.equal((e.doc.listeners.visibilitychange || []).length, 0, 'dispose drops the listener');
  } finally {
    e.restore();
  }
});

test('living plate: the next map replaces the flyover; none leaves the still', () => {
  const e = setup();
  try {
    const lp = createLivingPlate(e.host, { env: OK, doc: e.doc });
    lp.setActive(true);
    lp.set('art/flyover/sandhaven.mp4');
    e.run();
    assert.match(e.videos[0].src, /sandhaven\.mp4$/);
    lp.set('art/flyover/railyard.mp4');
    e.run();
    assert.equal(e.inHost().length, 1);
    assert.match(e.inHost()[0].src, /railyard\.mp4$/);
    lp.set(null);
    e.run();
    assert.equal(e.inHost().length, 0);
  } finally {
    e.restore();
  }
});

test('flyover: every map players can pick has one, each a small H.264 MP4 under its budget', () => {
  const selectable = MAP_IDS.filter((id) => !getMapMeta(id).devOnly);
  for (const id of selectable) assert.ok(flyoverFor(id), `${id} has a flyover`);
  for (const [id, loop] of Object.entries(FLYOVERS)) {
    assert.ok(MAP_IDS.includes(id), `${id} is a map`);
    assert.equal(loop, `art/flyover/${id}.mp4`);
    const file = new URL(`../client/public/${loop}`, import.meta.url);
    const size = statSync(file).size;
    assert.ok(size <= FLYOVER_MAX_BYTES, `${loop} is ${size} bytes; the budget is ${FLYOVER_MAX_BYTES}`);
    const bytes = readFileSync(file);
    assert.equal(bytes.subarray(4, 8).toString('latin1'), 'ftyp', `${loop} is an MP4`);
    const all = bytes.toString('latin1');
    assert.ok(all.includes('avc1'), `${loop} is H.264 (plays everywhere)`);
    assert.ok(all.indexOf('moov') < all.indexOf('mdat'), `${loop} is faststart (moov before mdat)`);
  }
  assert.ok(FLYOVER_MAX_BYTES <= 8 * 1024 * 1024, 'about 8 MB at most');
  // The key-art loops they replace are gone.
  assert.equal(existsSync(new URL('../client/public/art/loops', import.meta.url)), false, 'no art/loops left to ship');
});

test('flyover: a map without one (or none) leaves the still', () => {
  assert.equal(flyoverFor('drydock'), 'art/flyover/drydock.mp4');
  assert.equal(flyoverFor('nowhere'), null);
  assert.equal(flyoverFor('toString'), null, 'not an inherited key');
  assert.equal(flyoverFor(null), null);
  assert.equal(flyoverFor(undefined), null);
});

/** A storage that keeps strings, like localStorage. */
function memoryStorage(init = {}) {
  const data = { ...init };
  return { data, getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => (data[k] = String(v)) };
}

test('flyover: the menu flies a different map each visit, in turn, over the maps players can pick', () => {
  assert.deepEqual([...MENU_FLYOVER_MAPS], MAP_IDS.filter((id) => !getMapMeta(id).devOnly));
  const store = memoryStorage();
  const seen = [];
  for (let i = 0; i < MENU_FLYOVER_MAPS.length * 2; i++) seen.push(menuFlyover(store));
  const order = MENU_FLYOVER_MAPS.map((id) => FLYOVERS[id]);
  assert.deepEqual(seen, [...order, ...order], 'each visit the next map, round and round');
  assert.equal(store.data[MENU_FLYOVER_KEY], String(MENU_FLYOVER_MAPS.length - 1));
  // Storage from another build, or junk: a valid map, never a throw.
  for (const raw of ['7', '-1', 'x', '1.5', '']) assert.ok(order.includes(menuFlyover(memoryStorage({ [MENU_FLYOVER_KEY]: raw }))), `from ${JSON.stringify(raw)}`);
  const blocked = { getItem() { throw new Error('SecurityError'); }, setItem() { throw new Error('SecurityError'); } };
  assert.equal(menuFlyover(blocked), order[0], 'blocked storage: the first map');
  assert.equal(menuFlyover(null), order[0]);
});

test('living plate: the menu and the lobby fly over a map; victory and defeat keep their stills; no filter on a playing loop', () => {
  const src = (p) => readFileSync(new URL(`../client/src/ui/shell/${p}`, import.meta.url), 'utf8');
  assert.match(src('screenMenu.js'), /createLivingPlate\(/);
  assert.match(src('screenMenu.js'), /\.set\(menuFlyover\(\)\)/);
  assert.match(src('screenLobby.js'), /createLivingPlate\(/);
  assert.match(src('screenLobby.js'), /\.set\(flyoverFor\(/);
  assert.doesNotMatch(src('screenPostmatch.js'), /livingPlate|createLivingPlate/, 'the outcome plates are stills');
  const css = src('shell.css') + src('menu.css') + src('lobby.css') + src('postmatch.css');
  assert.doesNotMatch(css, /\.sh-living[^{]*\{[^}]*(filter|backdrop-filter)\s*:/, 'no per-frame filter on the video');
  assert.doesNotMatch(css, /\.sh-flyover[^{]*\{[^}]*(animation|filter)\s*:/, 'the flyover does not drift (the drone moves) and is never filtered');
});
