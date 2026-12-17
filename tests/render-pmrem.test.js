// The engine's environment captures share one PMREMGenerator per renderer (render/pmrem.js, coldstart): a
// generator made and disposed per capture released its GGX and integration programs, so every setLighting
// linked them again, twice (the lighting sky and the first-person studio), on the main thread.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { DEFAULT_LIGHTING } from '../shared/maps/builder.js';
import { pmremFor, releasePmrem } from '../client/src/render/pmrem.js';
import { createSky } from '../client/src/render/sky.js';

/** A renderer as far as the real PMREM generator's capture touches it: the cube faces it draws into. */
function fakeRenderer() {
  let target = null;
  return {
    coordinateSystem: THREE.WebGLCoordinateSystem,
    reversedDepthBuffer: false,
    isWebGLRenderer: false,
    xr: { enabled: true },
    autoClear: false,
    autoClearColor: false,
    autoClearDepth: false,
    autoClearStencil: false,
    getRenderTarget: () => target,
    setRenderTarget(t) {
      target = t;
    },
    getActiveCubeFace: () => 0,
    getActiveMipmapLevel: () => 0,
    getClearColor: (c) => c,
    clear() {},
    render() {},
  };
}

test('pmremFor: one generator per renderer, kept until released; released with dispose it is disposed, without (a lost context) only dropped', () => {
  const a = {};
  const b = {};
  const first = pmremFor(a);
  assert.ok(first instanceof THREE.PMREMGenerator);
  assert.equal(pmremFor(a), first, 'the same generator for the same renderer');
  assert.notEqual(pmremFor(b), first, 'another renderer has its own');
  let disposed = 0;
  first.dispose = () => disposed++;
  releasePmrem(a);
  assert.equal(disposed, 0, 'a lost context: dropped, not disposed');
  const second = pmremFor(a);
  assert.notEqual(second, first, 'the next capture makes a new one');
  second.dispose = () => disposed++;
  releasePmrem(a, true);
  assert.equal(disposed, 1);
  releasePmrem(a, true);
  assert.equal(disposed, 1, 'releasing nothing is a no-op');
});

test('the sky and the first-person studio capture through the renderer\'s one shared generator and never dispose it after a capture; the sky releases it on forget and dispose', () => {
  const renderer = fakeRenderer();
  const sky = createSky(/** @type {any} */ (renderer));
  // The instance pmremFor hands out: every capture must go through it, or a generator was made per capture.
  const generator = pmremFor(renderer);
  const captures = [];
  const fromScene = generator.fromScene.bind(generator);
  generator.fromScene = (scene, ...rest) => {
    const target = fromScene(scene, ...rest);
    captures.push(target);
    return target;
  };
  let disposed = 0;
  generator.dispose = () => disposed++;

  const env = sky.apply(DEFAULT_LIGHTING, new THREE.Color(0.5, 0.55, 0.6));
  assert.equal(captures.length, 2, 'the lighting sky and the studio, in one setLighting');
  assert.equal(env.texture, captures[0].texture, 'the world environment is the lighting sky\'s capture');
  assert.equal(env.viewTexture, captures[1].texture, 'the first-person layer takes the studio\'s');
  assert.equal(pmremFor(renderer), generator, 'one generator per renderer');

  sky.apply(DEFAULT_LIGHTING, new THREE.Color(0.5, 0.55, 0.6));
  assert.equal(captures.length, 4, 'the next setLighting captures through the same generator');
  assert.equal(disposed, 0, 'never disposed after a capture');

  sky.forget();
  assert.equal(disposed, 0, 'a lost context drops it without deleting');
  assert.notEqual(pmremFor(renderer), generator, 'the next capture makes a new one');

  const next = pmremFor(renderer);
  let nextDisposed = 0;
  next.dispose = () => nextDisposed++;
  sky.dispose();
  assert.equal(nextDisposed, 1, 'the sky\'s dispose frees the generator');
  assert.equal(disposed, 0, 'and only the one it holds');
});
