// Living plates (client/src/ui/shell/livingPlate.js): a key-art still whose seamless video loop
// fades in over it once the screen has been showing a moment. Players who asked for less motion
// or less data, a refused autoplay and a broken file all keep the still; a hidden screen or tab
// holds no video at all. The loops themselves (client/public/art/loops) are budgeted here too.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { createFakeDom } from '../client/src/ui/hud/dev/fakeDom.js';
import { createLivingPlate, loopAllowed, PLATE_LOOPS, LOOP_DELAY_MS, LOOP_MAX_BYTES } from '../client/src/ui/shell/livingPlate.js';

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
    lp.set('art/loops/menu.mp4');
    assert.equal(e.videos.length, 0, 'not while the screen is not showing');
    lp.setActive(true);
    assert.equal(e.videos.length, 0, 'not at once: the still shows first');
    const [timer] = [...e.timers.values()];
    assert.equal(timer.ms, LOOP_DELAY_MS);
    e.run();
    assert.equal(e.videos.length, 1);
    const v = e.videos[0];
    assert.match(v.src, /art\/loops\/menu\.mp4$/);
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
    lp.set('art/loops/menu.mp4');
    lp.setActive(true);
    e.run();
    assert.equal(e.videos.length, 0);
    const lp2 = createLivingPlate(e.host, { env: { ...OK, saveData: true }, doc: e.doc });
    lp2.set('art/loops/menu.mp4');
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
    lp.set('art/loops/menu.mp4');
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
    lp.set('art/loops/menu.mp4');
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
    lp.set('art/loops/menu.mp4');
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
    lp.set('art/loops/menu.mp4');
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
    lp.set('art/loops/menu.mp4');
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
    lp.set('art/loops/menu.mp4');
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

test('living plate: a new loop replaces the old; none (a draw) leaves the still', () => {
  const e = setup();
  try {
    const lp = createLivingPlate(e.host, { env: OK, doc: e.doc });
    lp.setActive(true);
    lp.set('art/loops/victory.mp4');
    e.run();
    assert.match(e.videos[0].src, /victory\.mp4$/);
    lp.set('art/loops/defeat.mp4');
    e.run();
    assert.equal(e.inHost().length, 1);
    assert.match(e.inHost()[0].src, /defeat\.mp4$/);
    lp.set(null);
    e.run();
    assert.equal(e.inHost().length, 0);
  } finally {
    e.restore();
  }
});

test('living plate: each loop is a small H.264 MP4 under its budget', () => {
  assert.deepEqual(Object.keys(PLATE_LOOPS).sort(), ['art/defeat.webp', 'art/lobby.webp', 'art/menu.webp', 'art/victory.webp']);
  for (const loop of Object.values(PLATE_LOOPS)) {
    const file = new URL(`../client/public/${loop}`, import.meta.url);
    const size = statSync(file).size;
    assert.ok(size <= LOOP_MAX_BYTES, `${loop} is ${size} bytes; the budget is ${LOOP_MAX_BYTES}`);
    const head = readFileSync(file).subarray(0, 64 * 1024).toString('latin1');
    assert.equal(head.slice(4, 8), 'ftyp', `${loop} is an MP4`);
    const all = readFileSync(file).toString('latin1');
    assert.ok(all.includes('avc1'), `${loop} is H.264 (plays everywhere)`);
    assert.ok(all.indexOf('moov') < all.indexOf('mdat'), `${loop} is faststart (moov before mdat)`);
  }
});

test('living plate: the menu and post-match plates use it; the CSS never filters a playing loop', () => {
  const src = (p) => readFileSync(new URL(`../client/src/ui/shell/${p}`, import.meta.url), 'utf8');
  assert.match(src('screenMenu.js'), /createLivingPlate\(/);
  assert.match(src('screenPostmatch.js'), /createLivingPlate\(/);
  const css = src('shell.css') + src('menu.css') + src('postmatch.css');
  assert.doesNotMatch(css, /\.sh-living[^{]*\{[^}]*(filter|backdrop-filter)\s*:/, 'no per-frame filter on the video');
});
