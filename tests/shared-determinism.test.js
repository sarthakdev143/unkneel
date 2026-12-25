// The server and every browser must compute the very same floats, or client
// prediction disagrees with the authority. Math.sin / cos / tan / atan2 /
// hypot / exp / log differ in the last bit between JavaScript engines (Node 24
// and Chrome 151 were measured), so the simulation path is restricted to
// + - * /, Math.sqrt and the det* functions of shared/math.js. These tests
// pin that; tools/simparity.mjs compares Node with a real browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { detSin, detCos, detTan, detSinCos, dirFromAngles, rightFromYaw, forwardFromYaw, roundTo, wrapAngle } from '../shared/math.js';
import { spreadDirection, throwVelocity, throwOrigin } from '../shared/ballistics.js';
import { EQUIPMENT } from '../shared/weapons.js';
import { MAP_IDS, loadMap } from '../shared/maps/index.js';
import { simProbe } from '../shared/simProbe.js';

const root = new URL('../shared/', import.meta.url);
const read = (rel) => readFileSync(new URL(rel, root), 'utf8');
/** Source without comments (so prose may still name the forbidden functions). */
const code = (rel) => read(rel).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');

/** Hash of the detSinCos sweep below, identical on every engine (verified: Node 24 / V8 13.6 and Chrome 151). */
const TRIG_HASH = 399423349;

const ENGINE_DEPENDENT = /Math\.(sin|cos|tan|asin|acos|atan|atan2|sinh|cosh|tanh|asinh|acosh|atanh|hypot|exp|expm1|pow|log|log2|log10|log1p|cbrt)\b|\*\*/g;
const NON_DETERMINISTIC = /Math\.random|Date\.now|new Date|performance\.now/g;

const _f64 = new Float64Array(1);
const _u32 = new Uint32Array(_f64.buffer);
function mixer() {
  let h = 0x811c9dc5;
  return {
    add(v) {
      _f64[0] = v;
      h = Math.imul(h ^ _u32[0], 0x01000193);
      h = Math.imul(h ^ _u32[1], 0x01000193);
    },
    value: () => h >>> 0,
  };
}

test('the simulation path uses no engine-dependent Math function and no clock or random source', () => {
  const files = [
    ...readdirSync(new URL('sim/', root)).filter((f) => f.endsWith('.js')).map((f) => `sim/${f}`),
    'simProbe.js', 'pose.js', 'playerState.js', 'cmdQueue.js', 'simEvents.js', 'constants.js', 'weapons.js', 'materials.js', 'props.js', 'loadouts.js',
    'maps/builder.js', 'maps/shapes.js', 'maps/validate.js', 'maps/testrange.js',
  ];
  for (const f of files) {
    const src = code(f);
    assert.deepEqual(src.match(ENGINE_DEPENDENT) || [], [], `shared/${f} uses an engine-dependent function: use detSinCos / Math.sqrt / plain arithmetic`);
    assert.deepEqual(src.match(NON_DETERMINISTIC) || [], [], `shared/${f} reads a clock or Math.random`);
  }
  // Map files that exist are held to the same rule: their solids are simulated on both sides.
  // Placeholder hygiene (Tier 6.1 conversion, ex-six map-validity pins) lives here once: no
  // SKELETON header, no TODO/FIXME/lorem, LF only — the same census, not six copies.
  for (const id of MAP_IDS) {
    let src = null;
    try {
      src = code(`maps/${id}.js`);
    } catch {
      continue; // not written yet
    }
    assert.deepEqual(src.match(ENGINE_DEPENDENT) || [], [], `shared/maps/${id}.js uses an engine-dependent Math function: the collision data would differ between browser and server`);
    assert.deepEqual(src.match(NON_DETERMINISTIC) || [], [], `shared/maps/${id}.js is not deterministic`);
    const raw = read(`maps/${id}.js`);
    assert.ok(!/SKELETON/.test(raw), `shared/maps/${id}.js: skeleton header removed`);
    assert.ok(!/\bTODO\b|\bFIXME\b|lorem/i.test(raw), `shared/maps/${id}.js: no placeholder text`);
    assert.ok(!raw.includes('\r'), `shared/maps/${id}.js: LF only`);
  }
});

test('ballistics.js and math.js keep engine-dependent calls out of everything the simulation uses', () => {
  // Only these helpers may call the engine's own functions: view / camera maths
  // on the client and bot aiming on the server, whose results never have to
  // match another machine bit for bit.
  const allowed = {
    'ballistics.js': ['verticalFov', 'zoomedFov', 'zoomSensitivityScale'],
    'math.js': ['damp', 'dampAngle', 'yawFromDir', 'pitchFromDir'],
  };
  for (const [file, names] of Object.entries(allowed)) {
    let src = code(file);
    for (const name of names) {
      const start = src.indexOf(`export function ${name}(`);
      assert.ok(start >= 0, `${file} exports ${name}`);
      const end = src.indexOf('\n}\n', start);
      src = src.slice(0, start) + src.slice(end + 3);
    }
    assert.deepEqual(src.match(ENGINE_DEPENDENT) || [], [], `shared/${file}: only ${names.join(', ')} may use engine-dependent functions`);
  }
});

test('detSinCos is accurate to an ulp, exact at 0 and pinned bit for bit', () => {
  const sc = new Float64Array(2);
  let worst = 0;
  const mix = mixer();
  for (let i = -700000; i <= 700000; i += 7) {
    const a = i / 100000;
    detSinCos(a, sc);
    worst = Math.max(worst, Math.abs(sc[0] - Math.sin(a)), Math.abs(sc[1] - Math.cos(a)));
    mix.add(sc[0]);
    mix.add(sc[1]);
  }
  assert.ok(worst < 2.3e-16, `largest difference from the engine's sin / cos: ${worst}`);
  assert.equal(detSin(0), 0);
  assert.equal(detCos(0), 1);
  assert.equal(detSin(Math.PI / 2), 1);
  assert.equal(detCos(Math.PI), -1);
  assert.equal(detTan(0), 0);
  assert.ok(Math.abs(detTan(0.5) - Math.tan(0.5)) < 3e-16);
  assert.ok(Number.isNaN(detSin(NaN)) && Number.isNaN(detCos(Infinity)));
  assert.ok(Math.abs(detSin(12345.678) - Math.sin(12345.678)) < 1e-12, 'large arguments stay accurate');
  // The same sweep must give this hash on EVERY JavaScript engine. If it ever
  // changes, the algorithm changed: bump PROTOCOL_VERSION, because old clients
  // would then predict different floats than the server.
  assert.equal(mix.value(), TRIG_HASH, `detSinCos bit pattern changed: ${mix.value()}`);
});

test('everything derived from angles is built on detSinCos', () => {
  const v = { x: 0, y: 0, z: 0 };
  const sc = new Float64Array(2);
  const yaw = roundTo(wrapAngle(2.34567), 5);
  const pitch = -0.4321;
  detSinCos(yaw, sc);
  const sy = sc[0];
  const cy = sc[1];
  detSinCos(pitch, sc);
  dirFromAngles(v, yaw, pitch);
  assert.deepEqual([v.x, v.y, v.z], [-sy * sc[1], sc[0], -cy * sc[1]]);
  rightFromYaw(v, yaw);
  assert.deepEqual([v.x, v.y, v.z], [cy, 0, -sy]);
  forwardFromYaw(v, yaw);
  assert.deepEqual([v.x, v.y, v.z], [-sy, 0, -cy]);
  throwOrigin(v, 1, 2, 3, yaw);
  assert.deepEqual([v.x, v.y, v.z], [1 - sy * 0.35 + cy * 0.18, 2 - 0.12, 3 - cy * 0.35 - sy * 0.18]);
  // Unit length and inside the cone, for every pellet of a wide shot.
  for (let k = 0; k < 16; k++) {
    spreadDirection(v, yaw, pitch, 0.08, 123456, k);
    assert.ok(Math.abs(Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z) - 1) < 1e-12);
    const aim = dirFromAngles({ x: 0, y: 0, z: 0 }, yaw, pitch);
    assert.ok(v.x * aim.x + v.y * aim.y + v.z * aim.z >= Math.cos(0.08) - 1e-9);
  }
  throwVelocity(v, yaw, 0.2, EQUIPMENT.frag, 0, 0);
  assert.ok(Math.abs(Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z) - EQUIPMENT.frag.throwSpeed) < 1e-9);
});

test('simProbe is repeatable and exercises movement, shots and throws', async (t) => {
  const def = await loadMap('testrange');
  const a = simProbe(def);
  const b = simProbe(def);
  assert.deepEqual(a, b, 'the same script on the same map gives the same hash');
  assert.ok(a.shots > 20 && a.throws > 3, `the probe must be busy: ${JSON.stringify(a)}`);
  assert.notEqual(simProbe(def, { seed: 2 }).hash, a.hash);
  // Not pinned (tuning a weapon legitimately changes it); a browser must report
  // the same value: node tools/simparity.mjs --url=<running client>.
  t.diagnostic(`simProbe(testrange) = ${a.hash} (${a.shots} shots, ${a.throws} throws)`);
});
