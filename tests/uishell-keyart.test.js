// The key art layer (client/src/ui/shell/keyart.js) on the HUD's fake DOM: what it shows, when,
// and that a stale, failed or cleared load never leaves the wrong map's still on screen.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeDom } from '../client/src/ui/hud/dev/fakeDom.js';
import { createKeyArt } from '../client/src/ui/shell/keyart.js';
import { readFileSync } from 'node:fs';

/** Runs `body` with a fake document, frames, timers and Image, all driven by hand. */
function withEnv(body) {
  const saved = { document: globalThis.document, raf: globalThis.requestAnimationFrame, timeout: globalThis.setTimeout, Image: globalThis.Image };
  const frames = [];
  const timers = [];
  const images = [];
  globalThis.document = createFakeDom().document;
  globalThis.requestAnimationFrame = (fn) => frames.push(fn);
  globalThis.setTimeout = (fn) => timers.push(fn);
  globalThis.Image = class {
    constructor() {
      images.push(this);
    }
  };
  const env = {
    images,
    /** Runs every queued frame, and any frames those queue. */
    frames() {
      while (frames.length) frames.shift()();
    },
    timers() {
      while (timers.length) timers.shift()();
    },
    layers: (art) => art.el.children.filter((c) => c.classList?.contains('sh-art__img')),
    on: (art) => env.layers(art).filter((c) => c.classList.contains('is-on')),
  };
  try {
    body(env);
  } finally {
    globalThis.document = saved.document;
    globalThis.requestAnimationFrame = saved.raf;
    globalThis.setTimeout = saved.timeout;
    globalThis.Image = saved.Image;
  }
}

// firstmin-1: the first match's loading screen stood on a dark ground for seconds: the still (warmed by the
// boot splash) was in, but its fade waited for two frames the match load held back. A still the browser
// already has is up at once, with no frame to wait for (the loading screen's own fade carries it in).
test('key art: a still the browser already has (warmed) is up at once, with no frame to wait for; once', () => {
  withEnv((env) => {
    globalThis.Image = class {
      constructor() {
        env.images.push(this);
        this.complete = false;
        this.naturalWidth = 0;
      }
      set src(v) {
        this._src = v;
        // In the document's list of available images: complete as soon as it is named.
        this.complete = true;
        this.naturalWidth = 1600;
      }
      get src() {
        return this._src;
      }
    };
    const art = createKeyArt();
    art.set('drydock');
    assert.equal(env.on(art).length, 1, 'up at once');
    env.images[0].onload?.();
    env.frames();
    assert.equal(env.layers(art).length, 1, 'its load event later adds no second layer');
  });
});

// ...and one that loads while the page draws no frame (a match load) is up at its load: it fades in by a CSS
// animation from its insertion, which needs no frame of the page's (shell.css .sh-art__img.is-in).
test('key art: a still that loads is up at its load, fading in by an animation that needs no frame', () => {
  withEnv((env) => {
    const art = createKeyArt({ drift: true });
    art.set('drydock');
    env.images[0].onload();
    const [layer] = env.layers(art);
    assert.ok(layer.classList.contains('is-on') && layer.classList.contains('is-in'), 'on, and fading in, with no frame run');
    const css = readFileSync(new URL('../client/src/ui/shell/shell.css', import.meta.url), 'utf8');
    assert.match(css, /\.sh-art__img\.is-in\s*\{[^}]*animation:\s*sh-art-in [^;]*backwards/);
    assert.match(css, /\.sh-art--drift \.sh-art__img\.is-in\s*\{[^}]*sh-art-in[^}]*sh-art-drift/, 'the drift goes on beside it');
  });
});

test('key art: nothing until the still has loaded, then it fades in', () => {
  withEnv((env) => {
    const art = createKeyArt();
    art.set('drydock');
    assert.equal(env.images.length, 1);
    assert.match(env.images[0].src, /keyart\/drydock\.webp$/);
    assert.equal(env.layers(art).length, 0, 'not before it loads');
    env.images[0].onload();
    assert.equal(env.layers(art).length, 1);
    env.frames();
    assert.equal(env.on(art).length, 1);
    art.set('drydock');
    assert.equal(env.images.length, 1, 'the same map again: no new load');
  });
});

test('key art: cleared within the fade-in frames, it stays off and its layer goes', () => {
  withEnv((env) => {
    const art = createKeyArt({ drift: true });
    art.set('drydock');
    env.images[0].onload();
    art.set(null);
    env.frames();
    assert.equal(env.on(art).length, 0, 'the queued fade-in must not bring it back');
    env.timers();
    assert.equal(env.layers(art).length, 0, 'no hidden layer left drifting');
  });
});

test('key art: a new map takes the old still down at once; a stale load is ignored', () => {
  withEnv((env) => {
    const art = createKeyArt();
    art.set('drydock');
    env.images[0].onload();
    env.frames();
    art.set('sandhaven');
    assert.equal(env.on(art).length, 0, 'Drydock is not left under "Sandhaven" while it downloads');
    art.set('testrange');
    env.images[1].onload(); // sandhaven arrives late
    env.frames();
    assert.equal(env.on(art).length, 0, 'the stale Sandhaven load shows nothing');
    env.images[2].onload();
    env.frames();
    const shown = env.on(art);
    assert.equal(shown.length, 1);
    assert.match(shown[0].style.backgroundImage, /testrange/);
  });
});

test('key art: a failed load leaves nothing up and the same map can try again', () => {
  withEnv((env) => {
    const art = createKeyArt();
    art.set('drydock');
    env.images[0].onerror();
    assert.equal(env.layers(art).length, 0);
    art.set('drydock');
    assert.equal(env.images.length, 2, 'retried');
    art.set('nowhere');
    env.frames();
    assert.equal(env.on(art).length, 0, 'an unknown map shows no art');
  });
});
