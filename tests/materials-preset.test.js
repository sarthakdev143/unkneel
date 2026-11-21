// The materials' side of a quality preset change (CONTRACT 9.4 / 9.5): the engine compiles the new
// preset's programs before it goes in, through the hook materials registers (camo materials show the
// shader that preset gives them for the length of each compile, and nothing else changes), and the
// textures' new anisotropy is uploaded one texture per scheduler step after it goes in, never all of
// them in the frame that follows the change.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createEventBus, EV } from '../shared/events.js';
import { createMaterials } from '../client/src/materials/index.js';
import { camoKindIndex } from '../client/src/materials/camo.js';

const debugInto = (errors) => ({ reportError: (source, err) => errors.push(`${source}: ${err && err.message}`), registerCommand() {} });
const macrotask = () => new Promise((r) => setTimeout(r, 0));

test('preset hook: a preset being prepared sees the camo shader it will draw with; after the compile the material is exactly as before', async () => {
  const errors = [];
  const hooks = [];
  const quality = { preset: 'high', params: { textureSize: 128, anisotropy: 8 } };
  const engine = {
    getQuality: () => quality,
    getMaxAnisotropy: () => 16,
    addPresetHook(hook) {
      hooks.push(hook);
      return () => hooks.splice(hooks.indexOf(hook), 1);
    },
  };
  const m = createMaterials({ textureSize: 128 });
  await m.init({ engine, events: createEventBus(), debug: debugInto(errors) });
  assert.equal(hooks.length, 1, 'materials registers one preset hook');
  const [hook] = hooks;
  const olive = m.getFinish('paint', { tint: 0x2f3236, wear: 0.22, camo: 'olive' });
  const plain = m.getFinish('paint', { tint: 0x2f3236 });
  const procedural = `bl:finish:tk${camoKindIndex('woodland')}`;
  assert.equal(olive.customProgramCacheKey(), procedural);
  const version = olive.version;
  const plainKey = plain.customProgramCacheKey();

  hook.enter('low');
  assert.equal(olive.customProgramCacheKey(), 'bl:finish:tkL', 'compiled for low: the bake program');
  assert.ok(olive.blUniforms.blCamoMap?.value?.isTexture, 'with the bake it samples');
  assert.equal(plain.customProgramCacheKey(), plainKey, 'a material without camo is untouched');
  hook.exit();
  assert.equal(olive.customProgramCacheKey(), procedural, 'back to the program in force');
  assert.notEqual(olive.blFeatures.camoLite, true);
  assert.equal(olive.version, version, 'nothing marked for update: the frame in between draws what it drew');

  // Another preset with the same camo shader as the one in force: nothing to show.
  hook.enter('medium');
  assert.equal(olive.customProgramCacheKey(), procedural);
  hook.exit();

  m.dispose();
  assert.equal(hooks.length, 0, 'dispose removes the hook');
  assert.deepEqual(errors, []);
});

test('anisotropy: a preset change uploads no texture in the task that announced it; the scheduler uploads each one after', async () => {
  const errors = [];
  const uploads = [];
  const quality = { preset: 'low', params: { textureSize: 128, anisotropy: 2 } };
  const engine = {
    getQuality: () => quality,
    getMaxAnisotropy: () => 16,
    renderer: { initTexture: (tex) => uploads.push(tex) },
  };
  const events = createEventBus();
  const m = createMaterials({ textureSize: 128 });
  await m.init({ engine, events, debug: debugInto(errors) });
  const rec = m.dev.surface('concrete');
  const textures = Object.values(rec.textures);
  assert.ok(textures.length >= 3);
  for (const tex of textures) tex.needsUpdate = false;
  const versions = textures.map((t) => t.version);

  quality.preset = 'ultra';
  quality.params = { textureSize: 128, anisotropy: 16 };
  events.emit(EV.QUALITY_CHANGED, { preset: 'ultra', auto: false, params: quality.params });
  assert.equal(uploads.length, 0, 'no upload in the announcing task (its frame would pay for every texture)');
  assert.deepEqual(textures.map((t) => t.version), versions, 'and nothing marked for the next draw either');

  for (let i = 0; i < 50 && uploads.length < textures.length; i++) await macrotask();
  assert.deepEqual(textures.map((t) => t.anisotropy), textures.map(() => 16));
  for (const tex of textures) assert.equal(uploads.filter((u) => u === tex).length, 1, `${tex.name} uploaded once`);
  assert.deepEqual(errors, []);
  m.dispose();
});
