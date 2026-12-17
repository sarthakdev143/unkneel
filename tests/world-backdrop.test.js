// The backdrop's painted tree atlas (client/src/world/backdropCards.js) and the
// stand-in prop builder used when a prop's own file is missing or throws
// (client/src/world/props/lib/standin.js). Both run under plain Node: the atlas
// against a counting 2D-canvas stub, the stand-in through the real prop toolkit.

import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { addCard, createCardAtlas } from '../client/src/world/backdropCards.js';
import { buildStandin } from '../client/src/world/props/lib/standin.js';
import { createPropKit } from '../client/src/world/props/toolkit.js';
import { measureFit } from '../client/src/world/propFit.js';
import { PROPS } from '../shared/props.js';

// ------------------------------------------------------------------ backdrop

const SIZE = 1024;
const HOT = ['beginPath', 'moveTo', 'quadraticCurveTo', 'lineTo', 'closePath', 'fill', 'stroke', 'ellipse', 'save', 'restore', 'clearRect', 'rect', 'clip', 'translate', 'scale', 'fillRect'];

/** A DOM whose canvases hand out counting 2D contexts (pixels start transparent). */
function createCanvasDoc() {
  const doc = { failContexts: [], canvases: [], drawImages: [], ops: 0, seedPixels: null };
  doc.createElement = (tag) => {
    assert.equal(tag, 'canvas');
    const index = doc.canvases.length;
    const canvas = {
      width: 0,
      height: 0,
      getContext(type) {
        assert.equal(type, '2d');
        if (doc.failContexts.includes(index)) return null;
        if (canvas._ctx) return canvas._ctx;
        const ctx = {
          drawImage(...args) {
            doc.ops++;
            doc.drawImages.push({ from: canvas, args });
          },
          getImageData(x, y, w, h) {
            assert.deepEqual([x, y, w, h], [0, 0, SIZE, SIZE]);
            const data = new Uint8ClampedArray(w * h * 4);
            doc.seedPixels?.(data);
            return { data, width: w, height: h };
          },
        };
        for (const name of HOT) ctx[name] = () => doc.ops++;
        return (canvas._ctx = ctx);
      },
    };
    doc.canvases.push(canvas);
    return canvas;
  };
  return doc;
}

/**
 * @param {{due?: (s: any) => boolean, cancel?: (stage: string, n: number) => boolean, stage?: string}} [opts]
 *   due: whether the slice budget is spent at a check; cancel: stop at a given pause
 *   (stage = slicer.stage, n = 1-based pause count within that stage).
 */
function makeSlicer({ due = () => false, cancel = null, stage = '' } = {}) {
  const counts = new Map();
  let pauses = 0;
  const slicer = {
    stage,
    cancelled: false,
    stageCounts: counts,
    pauses: () => pauses,
    due: () => due(slicer),
    async pause() {
      pauses++;
      const n = (counts.get(slicer.stage) || 0) + 1;
      counts.set(slicer.stage, n);
      if (cancel && cancel(slicer.stage, n)) slicer.cancelled = true;
      return slicer.cancelled;
    },
  };
  return slicer;
}

async function withDocument(doc, fn) {
  const previous = globalThis.document;
  globalThis.document = doc;
  try {
    return await fn(doc);
  } finally {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  }
}

test('backdrop atlas: nothing wanted, no DOM, or no 2D context gives null', async () => {
  const slicer = makeSlicer();
  assert.equal(await createCardAtlas(1, slicer, []), null, 'no kinds wanted');
  assert.equal(slicer.pauses(), 0, 'nothing to wait for');

  // Node has no document: no canvas, no atlas.
  const noDom = await createCardAtlas(1, slicer, ['conifer']);
  assert.equal(noDom, null, 'no DOM');

  await withDocument(createCanvasDoc(), async (doc) => {
    doc.failContexts = [0];
    assert.equal(await createCardAtlas(1, makeSlicer(), ['conifer']), null, 'atlas canvas refused a 2D context');
  });
});

test('backdrop atlas: paints every wanted portrait, fringes transparent texels, and returns its uv cells', async () => {
  const doc = createCanvasDoc();
  doc.seedPixels = (d) => {
    // Three texels of row 0: transparent, alpha 7 (fringed), alpha 8 with colour (kept).
    d[7] = 7;
    d[8] = 9; d[9] = 8; d[10] = 7; d[11] = 8;
  };
  await withDocument(doc, async () => {
    const slicer = makeSlicer();
    const atlas = await createCardAtlas(7, slicer, ['conifer', 'broadleaf', 'scrub', 'palm', 'dead', 'treeline']);
    assert.ok(atlas, 'atlas built');
    const { texture, cells } = atlas;

    // Texture: software-backed RGBA at the atlas resolution, mipmapped, sRGB, 4x anisotropy.
    assert.ok(texture instanceof THREE.DataTexture);
    assert.equal(texture.name, 'environment:backdrop-cards');
    assert.equal(texture.image.width, SIZE);
    assert.equal(texture.image.height, SIZE);
    assert.equal(texture.colorSpace, THREE.SRGBColorSpace);
    assert.equal(texture.anisotropy, 4);
    assert.equal(texture.minFilter, THREE.LinearMipmapLinearFilter);
    assert.equal(texture.magFilter, THREE.LinearFilter);
    assert.equal(texture.generateMipmaps, true);

    // Fringe pass: alpha < 8 takes the foliage colour, alpha >= 8 keeps its own.
    const d = texture.image.data;
    assert.deepEqual([d[0], d[1], d[2]], [74, 88, 58], 'transparent texel fringed');
    assert.deepEqual([d[4], d[5], d[6]], [74, 88, 58], 'alpha 7 fringed');
    assert.deepEqual([d[8], d[9], d[10], d[11]], [9, 8, 7, 8], 'opaque texel untouched');

    // Cells: every kind painted, one rect per cell; spruce/pine and broadleaf have four each.
    assert.deepEqual(Object.keys(cells).sort(), ['broadleaf', 'conifer', 'dead', 'palm', 'scrub', 'treeline']);
    for (const [kind, count] of [['conifer', 4], ['broadleaf', 4], ['scrub', 1], ['palm', 2], ['dead', 1], ['treeline', 2]]) {
      assert.equal(cells[kind].length, count, `${kind} cells`);
      for (const [u0, v0, u1, v1] of cells[kind]) {
        assert.ok(u0 > 0 && v0 > 0 && u1 < 1 && v1 < 1, `${kind} uv inside the atlas`);
        assert.ok(u1 > u0 && v1 > v0, `${kind} uv ordered`);
      }
    }
    // First conifer portrait (column 0, row 0) leaves a 2.5 px inset, as does its bottom edge.
    const first = cells.conifer[0];
    assert.ok(Math.abs(first[0] - 2.5 / SIZE) < 1e-9);
    assert.ok(Math.abs(first[1] - 2.5 / SIZE) < 1e-9);
    assert.ok(Math.abs(first[2] - (256 - 2.5) / SIZE) < 1e-9);
    assert.ok(Math.abs(first[3] - (256 - 1.5) / SIZE) < 1e-9);
    // The tree-line cells are two cells wide.
    for (const rect of cells.treeline) assert.ok(rect[2] - rect[0] > 0.49, 'treeline cell spans two columns');

    // Two canvases: the atlas and the portrait copy the tree lines stamp from.
    assert.equal(doc.canvases.length, 2, 'atlas + portrait copy');
    const copy = doc.drawImages.find((c) => c.args.length === 3);
    assert.ok(copy, 'atlas copied onto the portrait canvas');
    assert.equal(copy.from, doc.canvases[1]);
    assert.equal(copy.args[0], doc.canvases[0]);
    // Every painter painted something; the tree lines stamped portraits from the copy.
    const stamps = doc.drawImages.filter((c) => c.args.length === 9);
    assert.ok(stamps.length > 10, `${stamps.length} portrait stamps`);
    assert.ok(stamps.every((c) => c.args[0] === doc.canvases[1]), 'stamped from the copy');
    assert.ok(doc.ops > 1000, 'the painters drew');
    assert.equal(slicer.stage, 'backdrop: trees (texture)');
    assert.equal(slicer.cancelled, false);
  });
});

test('backdrop atlas: a tree line alone paints the single-tree portraits it composes from', async () => {
  await withDocument(createCanvasDoc(), async () => {
    const atlas = await createCardAtlas(3, makeSlicer(), ['treeline']);
    assert.ok(atlas);
    assert.deepEqual(Object.keys(atlas.cells).sort(), ['broadleaf', 'conifer', 'treeline']);
    assert.equal(atlas.cells.conifer.length, 4, 'two spruce and two pine');
    assert.equal(atlas.cells.treeline.length, 2);
  });
});

test('backdrop atlas: a refused portrait copy does not break the atlas', async () => {
  const doc = createCanvasDoc();
  doc.failContexts = [1]; // the offscreen copy canvas (sprites is set before the copy check)
  await withDocument(doc, async () => {
    const atlas = await createCardAtlas(9, makeSlicer(), ['conifer', 'treeline']);
    assert.ok(atlas, 'still returns the atlas');
    assert.equal(atlas.cells.conifer.length, 4);
    assert.equal(atlas.cells.broadleaf.length, 4, 'broadleaf is still pulled in for the line');
    assert.equal(doc.canvases.length, 2, 'one copy canvas, refused');
    assert.equal(doc.drawImages.filter((c) => c.args.length === 3).length, 0, 'the atlas was never copied');
  });
});

test('backdrop atlas: cancellation at any pause point returns null', async () => {
  await withDocument(createCanvasDoc(), async () => {
    // One full painted build with the slice budget always spent: count the pauses per stage.
    const probe = makeSlicer({ due: () => true });
    const built = await createCardAtlas(5, probe, ['treeline']);
    assert.ok(built);
    const stages = [...probe.stageCounts.entries()];
    assert.ok(stages.length > 5, `stages: ${stages.map(([s]) => s).join(', ')}`);

    // Before the canvas (stage ''), after the clear, during and after a painter, after the
    // portrait copy, after the read back, and inside and after the fringe loop.
    const sites = [
      ['', 1],
      ['backdrop: trees (canvas)', 1],
      ['backdrop: trees (portrait copy)', 1],
      ['backdrop: trees (spruce)', 1],
      ['backdrop: trees (spruce)', probe.stageCounts.get('backdrop: trees (spruce)')],
      ['backdrop: trees (read back)', 1],
      ['backdrop: trees (fringe)', 1],
      ['backdrop: trees (fringe)', probe.stageCounts.get('backdrop: trees (fringe)')],
    ];
    for (const [stage, at] of sites) {
      assert.ok(at >= 1, `${stage}: never paused`);
      const slicer = makeSlicer({ due: () => true, cancel: (s, n) => s === stage && n === at });
      const atlas = await createCardAtlas(5, slicer, ['treeline']);
      assert.equal(atlas, null, `cancelled at ${stage || 'start'} pause ${at}`);
      assert.equal(slicer.cancelled, true);
    }

    // The same with a never-spent budget: the painter checks due() between steps but does not pause.
    const lazy = makeSlicer({ due: () => false });
    const atlas = await createCardAtlas(5, lazy, ['dead']);
    assert.ok(atlas, 'no yields spent: completes');
    assert.equal(lazy.stageCounts.get('backdrop: trees (dead)'), 1, 'only the end-of-kind pause');
  });
});

function meshStub() {
  const mesh = {
    verts: [],
    colors: [],
    uvs: [],
    quads: [],
    vertex(x, y, z, nx, ny, nz) {
      mesh.verts.push([x, y, z, nx, ny, nz]);
      return mesh.verts.length - 1;
    },
    setColor(i, r, g, b) {
      mesh.colors[i] = [r, g, b];
    },
    setUv(i, u, v) {
      mesh.uvs[i] = [u, v];
    },
    quad(a, b, c, d) {
      mesh.quads.push([a, b, c, d]);
    },
  };
  return mesh;
}

test('addCard: one upright quad facing the map, uv inset, tint shaded bottom to top', () => {
  const mesh = meshStub();
  const uv = [0.1, 0.2, 0.9, 0.8];
  const tint = [1, 0.5, 0.25];
  addCard(mesh, 10, 2, -4, 6, 9, uv, tint, 0, [0, -1]);
  assert.equal(mesh.quads.length, 1);
  assert.deepEqual(mesh.quads[0], [0, 1, 2, 3]);
  assert.equal(mesh.verts.length, 4);
  // yaw 0: width runs along X, centred on x = 10; base at y = 2, top at y = 11.
  assert.deepEqual(mesh.verts[0].slice(0, 3), [7, 2, -4], 'bottom left');
  assert.deepEqual(mesh.verts[1].slice(0, 3), [13, 2, -4], 'bottom right');
  assert.deepEqual(mesh.verts[2].slice(0, 3), [13, 11, -4], 'top right');
  assert.deepEqual(mesh.verts[3].slice(0, 3), [7, 11, -4], 'top left');
  // Normal tipped up toward the sky on the side that faces the map: [0, -1] * 0.66, 0.75.
  for (const v of mesh.verts) assert.deepEqual(v.slice(3), [0, 0.75, -0.66]);
  // Tint: the base row in shade (0.66), the top row lifted (1.08).
  for (const i of [0, 1]) assert.deepEqual(mesh.colors[i], [tint[0] * 0.66, tint[1] * 0.66, tint[2] * 0.66]);
  for (const i of [2, 3]) assert.deepEqual(mesh.colors[i], [tint[0] * 1.08, tint[1] * 1.08, tint[2] * 1.08]);
  // UVs: u across, v from uv[3] (bottom) to uv[1] (top).
  assert.deepEqual(mesh.uvs[0], [uv[0], uv[3]]);
  assert.deepEqual(mesh.uvs[1], [uv[2], uv[3]]);
  assert.deepEqual(mesh.uvs[2], [uv[2], uv[1]]);
  assert.deepEqual(mesh.uvs[3], [uv[0], uv[1]]);
});

test('addCard: crossed trees add a second quad at right angles with the portrait mirrored', () => {
  const mesh = meshStub();
  const uv = [0.1, 0.2, 0.9, 0.8];
  addCard(mesh, 1, 0, 2, 4, 5, uv, [1, 1, 1], 0, [1, 0], true);
  assert.equal(mesh.quads.length, 2);
  assert.deepEqual(mesh.quads[1], [4, 5, 6, 7]);
  assert.equal(mesh.verts.length, 8);
  // First quad still runs along X; the second turns 90 degrees onto Z.
  const near = (actual, expected, what) => {
    assert.equal(actual.length, 3, what);
    for (let k = 0; k < 3; k++) assert.ok(Math.abs(actual[k] - expected[k]) < 1e-9, `${what}[${k}]: ${actual[k]} vs ${expected[k]}`);
  };
  near(mesh.verts[0].slice(0, 3), [-1, 0, 2], 'first bottom left');
  near(mesh.verts[4].slice(0, 3), [1, 0, 0], 'second bottom left');
  near(mesh.verts[5].slice(0, 3), [1, 0, 4], 'second bottom right');
  near(mesh.verts[6].slice(0, 3), [1, 5, 4], 'second top right');
  // Second quad: u mirrored (left takes uv[2], right uv[0]).
  assert.deepEqual(mesh.uvs[4], [uv[2], uv[3]]);
  assert.deepEqual(mesh.uvs[5], [uv[0], uv[3]]);
  assert.deepEqual(mesh.uvs[6], [uv[0], uv[1]]);
  assert.deepEqual(mesh.uvs[7], [uv[2], uv[1]]);
});

// ------------------------------------------------------------------- standin

const UNIFORMS = { time: { value: 0 }, windDir: { value: { x: 1, y: 0 } }, windStrength: { value: 0.3 } };

/** A stand-in model for a catalogue prop, built through the real prop toolkit. */
function standinOf(id, variant = PROPS[id].variants[0]) {
  const def = PROPS[id];
  const kit = createPropKit({ def, variant, text: '', seed: 7, shape: 0, uniforms: UNIFORMS, tileSize: () => 2 });
  buildStandin(kit, { def, variant });
  const model = kit.finalize();
  return { def, model };
}

function modelOf(def, variant = 'default') {
  const kit = createPropKit({ def, variant, text: '', seed: 7, shape: 0, uniforms: UNIFORMS, tileSize: () => 2 });
  buildStandin(kit, { def, variant });
  return kit.finalize();
}

test('standin: a boxed prop is carried by its body, posts, rim and skid inside its collision boxes', () => {
  const { def, model } = standinOf('jersey_barrier');
  assert.equal(model.parts.length, 1);
  assert.equal(model.parts[0].desc.kind, 'surface');
  assert.ok(model.triangles > 100, `${model.triangles} triangles`);
  // Bevels may pull corners in a few millimetres, never out past the box.
  const box = def.boxes[0];
  for (let k = 0; k < 3; k++) {
    assert.ok(model.bounds.min[k] >= box.min[k] - 1e-3, `min[${k}] ${model.bounds.min[k]}`);
    assert.ok(model.bounds.max[k] <= box.max[k] + 1e-3, `max[${k}] ${model.bounds.max[k]}`);
  }
  // And the stand-in matches the collision: fit reports no solid outside and no open air.
  const fit = measureFit(def, model);
  assert.deepEqual(fit.problems, []);
  assert.deepEqual(fit.air, [], 'no face stands in open air');
});

test('standin: thin panels are one bevelled slab and a player clip is never drawn', () => {
  const { def, model } = standinOf('railing');
  assert.equal(model.parts.length, 1);
  // Railing boxes: steel panel 0..1.05, then a clip 1.05..2.25. Only the panel is drawn.
  assert.ok(model.bounds.max[1] <= 1.05 + 1e-3, `max y ${model.bounds.max[1]} stays under the clip`);
  assert.ok(model.bounds.min[1] >= -1e-3);
  const fit = measureFit(def, model);
  assert.deepEqual(fit.problems, []);
  assert.deepEqual(fit.air, []);

  // The same for a container: walls, ends and roof are all thin slabs, none clipped.
  const container = standinOf('container_20_open');
  assert.ok(container.model.triangles > 100);
  assert.deepEqual(measureFit(container.def, container.model).problems, []);
});

test('standin: a box whose only volume is a clip draws nothing', () => {
  const def = {
    id: 'test_clip', index: 0, name: 'Clip', category: 'industrial', size: [1, 1, 1], surface: 'concrete',
    collide: true, bulletPass: false, penetrable: false, pen: 1, sight: [], variants: ['default'],
    anyYaw: false, emitter: null, light: null, sway: false, decals: false, hp: 0, blast: 0, desc: 'test', kit: null,
    boxes: [{ min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5], surface: 'concrete', pen: Infinity, decals: false, clip: true }],
  };
  const model = modelOf(def);
  assert.equal(model.parts.length, 0);
  assert.equal(model.triangles, 0);
});

test('standin: a decorative nature prop is a cluster of leaf pillows in the fabric finish', () => {
  const { def, model } = standinOf('bush');
  assert.equal(def.boxes.length, 0);
  assert.equal(model.parts.length, 1);
  assert.ok(model.parts[0].key.startsWith('finish:fabric:'), model.parts[0].key);
  assert.equal(model.parts[0].shadow, false, 'leaf cards cast no shadow');
  assert.equal(model.parts[0].desc.sway, false);
  assert.ok(model.triangles > 100, `${model.triangles} triangles`);
  // Five overlapping pillows around the origin, within a little of the def size.
  assert.ok(model.bounds.min[0] < 0 && model.bounds.max[0] > 0);
  assert.ok(model.bounds.max[1] > 0.2 && model.bounds.max[1] < def.size[1] * 1.3);
});

test('standin: a tall slim decorative prop is a post with a head, a squat one is a single box', () => {
  const antenna = standinOf('antenna');
  assert.equal(antenna.model.parts.length, 1);
  assert.equal(antenna.model.parts[0].desc.kind, 'surface');
  assert.ok(Math.abs(antenna.model.bounds.max[1] - 5) < 0.011, `antenna head reaches the top: ${antenna.model.bounds.max[1]}`);
  assert.ok(Math.abs(antenna.model.bounds.min[1]) < 1e-3);
  assert.ok(antenna.model.bounds.max[0] <= 0.151 && antenna.model.bounds.min[0] >= -0.151);

  const cone = standinOf('traffic_cone');
  assert.equal(cone.model.parts.length, 1);
  // Squat: one box 94% of the footprint, full height, centres [0, sy/2, 0].
  assert.ok(Math.abs(cone.model.bounds.max[1] - 0.7) < 1e-3);
  assert.ok(Math.abs(cone.model.bounds.max[0] - 0.36 * 0.94 / 2) < 1e-3);
  assert.ok(cone.model.triangles < antenna.model.triangles, 'a single box is lighter than a post and head');
});

test('standin: a paint-named variant colours the prop, any other variant falls back to the surface tint', () => {
  const red = standinOf('awning', 'red');
  const blue = standinOf('awning', 'blue');
  const plain = standinOf('awning', 'default'); // not a paint name: paintOf gives 0 -> surface tint
  assert.equal(red.model.parts.length, 1);
  const mean = (m) => {
    const c = m.parts[0].mesh.color;
    const n = m.parts[0].mesh.count;
    let r = 0, b = 0;
    for (let i = 0; i < n; i++) {
      r += c[i * 3];
      b += c[i * 3 + 2];
    }
    return [r / n, b / n];
  };
  const [rr, rb] = mean(red.model);
  const [br, bb] = mean(blue.model);
  const [pr, pb] = mean(plain.model);
  assert.ok(rr > rb * 2, `red variant is red-dominant: r ${rr.toFixed(3)} b ${rb.toFixed(3)}`);
  assert.ok(bb > br * 2, `blue variant is blue-dominant: r ${br.toFixed(3)} b ${bb.toFixed(3)}`);
  assert.ok(pr > 0 && pb > 0, 'surface-tint fallback is still coloured');
  assert.notEqual(pr / pb, rr / rb);
});
