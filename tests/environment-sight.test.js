// Sight blockers against what is drawn (CONTRACT 13.5, 5.6). Every catalogue
// prop that draws something a bullet does not stop is either a sight prop
// (its PropDef.sight boxes become MapDef.sightBlockers, which stop the eye of
// a bot) or named here as one you see through, with the reason. And every
// sight box is backed by the prop's own geometry, in every shape the visual
// builds: rays through the box meet the model inside it, and the box never
// sticks out of the model. Runs under plain Node (three.js geometry, no WebGL).

import test from 'node:test';
import assert from 'node:assert/strict';
import { PROPS, PROP_IDS } from '../shared/props.js';
import { createEnvironment, kitsOf } from '../client/src/world/index.js';

/** Props that draw parts no bullet-stopping box covers, which a player sees through. */
const SEE_THROUGH = {
  fence_chainlink: 'chain-link mesh',
  railing: 'open tubular rails',
  sedan: 'mirrors and trim beside the cabin glass',
  pickup: 'mirrors and cab trim',
  forklift: 'the open overhead guard and mast frame',
  pipe_run: 'three pipes on a wall face',
  gantry_crane: 'open lattice legs; girders and trolley 11 m up',
  street_light: 'the lamp head, 6 m up',
  power_pole: 'the crossarm and transformer, 6 m up',
  traffic_cone: 'below the knee (0.7 m)',
  flag_pole: 'a pennant, 6 m up',
  table: 'papers and a mug on top',
  desk: 'a monitor and keyboard on top',
  antenna: 'an open lattice mast and a small dish, on a roof',
  dead_tree: 'bare branches',
  // Kit props (Cordon): wall fixtures over a wall that stops what they would, and low soft dressing.
  kit_aircon: 'a condenser on a wall, 2.5 m up',
  kit_shutter_door: 'a shutter on a wall face',
  kit_shutter_wide: 'a shutter on a wall face',
  kit_shutter_low: 'a shutter on a wall face',
  kit_security_light: 'a lamp on a wall',
  kit_wall_lamp: 'a lamp on a wall',
  kit_trash_bags: 'soft rubbish bags below the knee (0.57 m)',
  kit_fire_escape: 'open steel grating and rails; the map floors and clips it',
  kit_window: 'a glazed window on a wall face',
  kit_shopfront: 'a shop window on a wall face',
  kit_door: 'a door on a wall face',
  kit_door_glass: 'a door on a wall face',
  kit_pipe: 'a downpipe on a wall',
  kit_pipe_head: 'a downpipe hopper on a wall, under the eaves',
  kit_camera: 'a camera on a wall, 2.2 m up',
  kit_fuse_box: 'a fuse box on a wall',
  kit_shutter_graffiti: 'a shutter on a wall face',
  kit_manhole: 'a cover flat in the road (4 cm)',
  kit_tyres: 'dumped tyres below the knee (0.6 m)',
  kit_crates_plastic: 'a plastic crate below the knee (0.25 m)',
  kit_boxes: 'cardboard boxes (0.68 m): a kneeling head stays above them',
  // Kit props (Bluestone): an open tripod light, low cans and bottles, a hoist overhead.
  kit_flood_tower: 'an open tripod with two lamp heads',
  kit_crane_winch: 'a hoist under the crane girder, its hook 2.6 m up and more',
  // Kit props (Bluestone): rock skins on the quarry faces, whose boxes stop what they would; talus, rubble and stores below the knee.
  kit_cliff_big: 'a rock skin on a quarry face',
  kit_cliff: 'a rock skin on a quarry face',
  kit_rockface: 'a rock skin on a quarry face',
  kit_rockface_small: 'a rock skin on a quarry face',
  kit_talus: 'rubble below the knee (0.46 m) against a face',
  kit_rubble: 'stones ankle high (0.22 m)',
  kit_cement_bags: 'sacks below the knee (0.36 m)',
  kit_wood_crates: 'crates below the knee (0.35 m)',
  kit_power_box: 'a box on a wall',
  kit_pipes: 'pipes on a wall face',
  kit_rack: 'open steel shelves against a wall',
};
/** Props whose drawn-only parts hide what is behind them. */
const SIGHT = ['sign_board', 'market_stall', 'awning', 'clothesline', 'bush', 'palm_tree', 'kit_chalkboard'];

/**
 * Share of rays through a sight box that must meet the model inside it, along its thinnest axis
 * (from every side for a volume). Cards count as solid: alpha is not read. The loosest box is the
 * washing line's (80 to 86%: the pieces hang with small gaps between them).
 */
const BACKED = 0.75;
/** How far outside a box the geometry it stands for may lie, and a box outside the model (metres). */
const SLACK = 0.03;

async function make() {
  const env = createEnvironment();
  env.init({ debug: { reportError: (source, err) => assert.fail(`${source}: ${(err && err.message) || err}`), registerCommand() {} } });
  await env.dev.ready();
  // Kit props are their packs' meshes (CONTRACT 9.7): every kit's, checked as drawn, not as stand-ins.
  await env.dev.kits(kitsOf({ props: PROP_IDS.map((type) => ({ type })) }));
  return env;
}

/** Every triangle of one built shape, flat [ax, ay, az, bx, ..., cz] per triangle. */
function trianglesOf(model) {
  const out = [];
  for (const p of model.parts) {
    const P = p.mesh.position;
    const I = p.mesh.index;
    for (let i = 0; i < p.mesh.indexCount; i += 3) {
      const t = [];
      for (let k = 0; k < 3; k++) t.push(P[I[i + k] * 3], P[I[i + k] * 3 + 1], P[I[i + k] * 3 + 2]);
      out.push(t);
    }
  }
  return out;
}

/** Coordinates along `axis` at which the axis-aligned ray through (u, w) crosses the triangle, or NaN. */
function crossAt(t, axis, pu, pw) {
  const u = (axis + 1) % 3;
  const w = (axis + 2) % 3;
  const au = t[u] - pu;
  const aw = t[w] - pw;
  const bu = t[3 + u] - pu;
  const bw = t[3 + w] - pw;
  const cu = t[6 + u] - pu;
  const cw = t[6 + w] - pw;
  const d0 = bu * cw - bw * cu;
  const d1 = cu * aw - cw * au;
  const d2 = au * bw - aw * bu;
  const sum = d0 + d1 + d2;
  if (Math.abs(sum) < 1e-12) return NaN;
  if ((d0 < 0 || d1 < 0 || d2 < 0) && (d0 > 0 || d1 > 0 || d2 > 0)) return NaN;
  return (d0 * t[axis] + d1 * t[3 + axis] + d2 * t[6 + axis]) / sum;
}

/** Share of a 7 x 7 grid of rays along `axis` through the box that meet a triangle inside it. */
function coverage(tris, box, axis) {
  const u = (axis + 1) % 3;
  const w = (axis + 2) % 3;
  const N = 7;
  let hit = 0;
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < N; j++) {
      const pu = box.min[u] + ((i + 0.5) / N) * (box.max[u] - box.min[u]);
      const pw = box.min[w] + ((j + 0.5) / N) * (box.max[w] - box.min[w]);
      for (const t of tris) {
        const c = crossAt(t, axis, pu, pw);
        if (c >= box.min[axis] - SLACK && c <= box.max[axis] + SLACK) {
          hit++;
          break;
        }
      }
    }
  }
  return hit / (N * N);
}

test('every prop that draws more than its bullet-stopping boxes is a sight prop or named as seen through', async () => {
  const env = await make();
  const reg = env.dev.registry;
  const inBoxes = (def, x, y, z) => !def.bulletPass && def.boxes.some((b) => !b.clip && x > b.min[0] - SLACK && x < b.max[0] + SLACK && y > b.min[1] - SLACK && y < b.max[1] + SLACK && z > b.min[2] - SLACK && z < b.max[2] + SLACK);
  const drawnOnly = [];
  for (const id of PROP_IDS) {
    const def = PROPS[id];
    let outside = 0;
    for (let shape = 0; shape < (reg.meta(id)?.shapes || 1); shape++) {
      const model = reg.model(id, def.variants[0], shape, { seed: 4242, text: 'SECTOR 7' });
      for (const p of model.parts) {
        const P = p.mesh.position;
        for (let v = 0; v < p.mesh.count; v++) if (!inBoxes(def, P[v * 3], P[v * 3 + 1], P[v * 3 + 2])) outside++;
      }
    }
    if (outside > 0) drawnOnly.push(id);
  }
  for (const id of drawnOnly) {
    const sight = PROPS[id].sight.length > 0;
    assert.ok(sight || SEE_THROUGH[id], `${id} draws parts nothing stops: give it sight boxes or name it in SEE_THROUGH`);
    assert.ok(!(sight && SEE_THROUGH[id]), `${id} cannot be both`);
  }
  assert.deepEqual(PROP_IDS.filter((id) => PROPS[id].sight.length > 0), SIGHT, 'the sight props');
  for (const id of [...SIGHT, ...Object.keys(SEE_THROUGH)]) assert.ok(drawnOnly.includes(id), `${id} is listed but draws nothing beyond its boxes`);
  env.dispose();
});

test('every sight box is backed by its prop\'s geometry, in every shape, and stays inside the model', async () => {
  const env = await make();
  const reg = env.dev.registry;
  for (const id of SIGHT) {
    const def = PROPS[id];
    const shapes = reg.meta(id)?.shapes || 1;
    for (let shape = 0; shape < shapes; shape++) {
      const tris = trianglesOf(reg.model(id, def.variants[0], shape, { seed: 4242, text: 'SECTOR 7' }));
      const lo = [Infinity, Infinity, Infinity];
      const hi = [-Infinity, -Infinity, -Infinity];
      for (const t of tris) {
        for (let k = 0; k < 9; k++) {
          lo[k % 3] = Math.min(lo[k % 3], t[k]);
          hi[k % 3] = Math.max(hi[k % 3], t[k]);
        }
      }
      def.sight.forEach((box, i) => {
        const tag = `${id} shape ${shape} sight box ${i}`;
        for (let a = 0; a < 3; a++) {
          assert.ok(box.min[a] >= lo[a] - SLACK && box.max[a] <= hi[a] + SLACK, `${tag} sticks out of the model on axis ${a}: ${box.min[a]}..${box.max[a]} vs ${lo[a].toFixed(3)}..${hi[a].toFixed(3)}`);
        }
        const size = [0, 1, 2].map((a) => box.max[a] - box.min[a]);
        const thin = size.indexOf(Math.min(...size));
        // A slab is looked through across its thin axis; a volume (the bush, the palm's crown) from every side.
        const axes = Math.min(...size) * 2 < Math.max(...size) ? [thin] : [0, 1, 2];
        for (const a of axes) {
          const c = coverage(tris, box, a);
          assert.ok(c >= BACKED, `${tag}: only ${(c * 100).toFixed(0)}% of rays along axis ${a} meet the model inside it`);
        }
      });
    }
  }
  env.dispose();
});
