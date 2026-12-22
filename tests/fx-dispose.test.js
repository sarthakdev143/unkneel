// fx dispose (CRITIQUE 24.3 residual): the Graveyard cue chunk (zombiesFx.js) is a lazy
// import inside setup(). A dispose while that import is in flight must not wire it or add
// anything to the scenes afterwards.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createEventBus, EV } from '../shared/events.js';
import { createFx } from '../client/src/fx/index.js';

function fxCtx(disposeOnAnisotropyCall = 0) {
  const errors = [];
  const events = createEventBus();
  let anisotropyCalls = 0;
  let fx = null;
  const ctx = {
    errors,
    events,
    debug: { reportError: (s, e) => errors.push(`${s}: ${e?.message}`), registerCommand: () => {} },
    engine: {
      scene: new THREE.Scene(),
      viewScene: new THREE.Scene(),
      camera: new THREE.PerspectiveCamera(),
      getQuality: () => ({ preset: 'low', params: { particleScale: 1, decalMax: 256, textureSize: 512 } }),
      getMaxAnisotropy: () => {
        anisotropyCalls++;
        // The second call is after setup's paint guard: dispose while the chunk import is next.
        if (disposeOnAnisotropyCall && anisotropyCalls === disposeOnAnisotropyCall) fx.dispose();
        return 4;
      },
    },
  };
  return { ctx, errors, setFx: (f) => { fx = f; } };
}

test('a dispose while the zombiesFx chunk is in flight leaves fx unwired and adds nothing to the scene', async () => {
  await import('../client/src/fx/zombiesFx.js'); // warm the chunk so the import settles in the next microtask
  const { ctx, errors, setFx } = fxCtx(2);
  const fx = createFx();
  setFx(fx);
  const watched = [EV.ZOMBIE_CUE, EV.MATCH_END, EV.MATCH_INCOMING, EV.EXPLOSION];
  const before = Object.fromEntries(watched.map((name) => [name, ctx.events.listenerCount(name)]));
  fx.init(ctx);
  assert.equal(await fx.whenReady(), false, 'never becomes ready after dispose');
  for (const name of watched) assert.equal(ctx.events.listenerCount(name), before[name], `${name} not subscribed`);
  assert.equal(ctx.engine.scene.children.length, 0, 'nothing added to the scene');
  assert.equal(ctx.engine.viewScene.children.length, 0, 'nothing added to the view scene');
  assert.deepEqual(errors, []);
  fx.dispose();
});

test('a dispose after the zombiesFx chunk is loaded releases its subscriptions, and a second dispose is safe', async () => {
  await import('../client/src/fx/zombiesFx.js');
  const { ctx, errors, setFx } = fxCtx();
  const fx = createFx();
  setFx(fx);
  const watched = [EV.ZOMBIE_CUE, EV.MATCH_END, EV.MATCH_INCOMING, EV.EXPLOSION];
  const before = Object.fromEntries(watched.map((name) => [name, ctx.events.listenerCount(name)]));
  fx.init(ctx);
  assert.equal(await fx.whenReady(), true, 'fx becomes ready');
  for (const name of watched) assert.equal(ctx.events.listenerCount(name), before[name] + 1, `${name} subscribed`);
  fx.dispose();
  for (const name of watched) assert.equal(ctx.events.listenerCount(name), before[name], `${name} released on dispose`);
  assert.doesNotThrow(() => fx.dispose(), 'second dispose is safe');
  assert.deepEqual(errors, []);
});
