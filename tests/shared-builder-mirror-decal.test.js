// Focused: mirror() must reflect a WALL decal's rot as well as its normal
// (shared/maps/builder.js, decal()). DS149's census found wall decals' rot was
// not reflected while ground decals' rot was.
//
// The renderer frames every decal from (normal, rot): v0 = +Y on walls, -Z on
// floors/ceilings; u0 = cross(v0, normal); rot turns (u0, v0) counter-clockwise
// about the normal (client/src/world/decals.js, CONTRACT 9.7). A mirror M maps
// the exact frame to (M u, M v), which is left-handed for an axis mirror and so
// not storable in the Decal model. The builder's rule (already used for ground
// decals) keeps the letter-up axis on the reflection, v' = M v, and lets the
// width axis absorb the unrepresentable flip, u' = -M u; for line-shaped
// content (streaks, cracks, stripes) that is the exact reflection. 'point' is a
// proper 180 degree turn, so it is exact for every normal.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MapBuilder } from '../shared/maps/builder.js';

const DEG = Math.PI / 180;
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} !~ ${b}`);
const nearV = (a, b, msg) => a.forEach((v, i) => { if (Math.abs(v - b[i]) > 1e-9) assert.fail(`${msg}: [${a}] !~ [${b}]`); });

function cross(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

/** The renderer's frame for a stored (normal, rot) — client/src/world/decals.js. */
function basis(normal, rotRad) {
  const v0 = Math.abs(normal[1]) > 0.5 ? [0, 0, -1] : [0, 1, 0];
  const u0 = cross(v0, normal);
  const c = Math.cos(rotRad);
  const s = Math.sin(rotRad);
  return {
    u: [u0[0] * c + v0[0] * s, u0[1] * c + v0[1] * s, u0[2] * c + v0[2] * s],
    v: [-u0[0] * s + v0[0] * c, -u0[1] * s + v0[1] * c, -u0[2] * s + v0[2] * c],
  };
}

/** The mirror M of each builder mode (fixtures mirror about cx = cz = 0). */
const reflect = (v, mode) => (mode === 'x' ? [-v[0], v[1], v[2]] : mode === 'z' ? [v[0], v[1], -v[2]] : [-v[0], v[1], -v[2]]);

const CASES = [
  // The audit's example: a rust_streak rot=90 on an east wall.
  { kind: 'rust_streak', pos: [8, 2, 3], opts: { normal: [1, 0, 0], size: [0.5, 2], rot: 90 } },
  // Non-cardinal wall rot: the tilt must mirror (a "/" crack must not stay "/").
  { kind: 'stencil_text', pos: [-4, 1.6, -9], opts: { normal: [0, 0, 1], size: [3, 0.4], rot: 45, text: 'A' } },
  // Rot 0 wall text must stay upright on the mirrored side (sandhaven's convention).
  { kind: 'poster', pos: [5, 1.5, 9], opts: { normal: [0, 0, -1], size: [0.7, 1], rot: 0, text: 'B' } },
  // Ground decal: existing rule, unchanged by this fix.
  { kind: 'crack', pos: [2, 0.02, -3], opts: { rot: 30 } },
];

/** Tiny sealed arena with the four decals authored once, then mirrored. */
function mirrored(mode) {
  const b = new MapBuilder({ id: 'unit', name: 'Unit' });
  b.bounds([-10, -0.5, -10], [10, 8, 10]);
  b.ground('concrete');
  b.seal();
  b.mirror(mode, (m) => {
    for (const c of CASES) m.decal(c.kind, c.pos, c.opts);
  });
  const map = b.finish({ minTeamSpawns: 0, minFfaSpawns: 0 });
  // Authored and mirrored copies, located by position (mirror about the origin).
  const pair = (c) => {
    const mpos = reflect(c.pos, mode);
    const hit = (p) => map.decals.find((d) => d.pos[0] === p[0] && d.pos[1] === p[1] && d.pos[2] === p[2]);
    return [hit(c.pos), hit(mpos)];
  };
  return { map, pair };
}

test('mirror(): wall decal rot reflects for an axis mirror (worked examples)', () => {
  const { pair } = mirrored('x');
  // rust_streak rot=90 on the east wall -> west wall, rot = -90 (tilt mirrored).
  const [e0, e1] = pair(CASES[0]);
  nearV(e1.normal, [-1, 0, 0], 'e1.normal');
  near(e1.rot, -90 * DEG);
  // rot=45 on a south wall -> rot = -45; the mirrored u axis is the reflected line.
  const [s0, s1] = pair(CASES[1]);
  nearV(s1.normal, [0, 0, 1], 's1.normal');
  near(s1.rot, -45 * DEG);
  // rot=0 text on a north wall stays upright (rot 0 is its own reflection).
  const [n0, n1] = pair(CASES[2]);
  nearV(n1.normal, [0, 0, -1], 'n1.normal');
  near(n1.rot, 0);
  // Ground decal keeps the pre-existing rule: rot 30 -> -30 about +Y.
  const [g0, g1] = pair(CASES[3]);
  nearV(g1.normal, [0, 1, 0], 'g1.normal');
  near(g1.rot, -30 * DEG);
  // The authored copies are untouched by the mirrored pass.
  near(e0.rot, 90 * DEG);
  near(s0.rot, 45 * DEG);
});

test('mirror(): z and point modes reflect wall decal rot', () => {
  // 'z': walls negate rot (same rule as 'x'); ground uses the yaw-style rule 180 - r.
  const z = mirrored('z');
  const [zw0, zw1] = z.pair(CASES[0]);
  nearV(zw1.normal, [1, 0, 0], 'zw1.normal');
  near(zw1.rot, -90 * DEG);
  const [, zg1] = z.pair(CASES[3]);
  near(zg1.rot, 150 * DEG);
  // 'point' is a proper turn: the wall base frame is invariant, rot stands; ground gains 180.
  const p = mirrored('point');
  const [pw0, pw1] = p.pair(CASES[0]);
  nearV(pw1.normal, [-1, 0, 0], 'pw1.normal');
  near(pw1.rot, 90 * DEG);
  const [, pg1] = p.pair(CASES[3]);
  near(Math.abs(pg1.rot), 180 * DEG - 30 * DEG);
});

test('mirror(): every mirrored decal frame follows the geometric reflection', () => {
  for (const mode of ['x', 'z', 'point']) {
    const { map, pair } = mirrored(mode);
    for (const c of CASES) {
      const [a, m] = pair(c);
      assert.ok(a && m, `${mode} ${c.kind}: both copies exist`);
      const ba = basis(a.normal, a.rot);
      const bm = basis(m.normal, m.rot);
      // The normal mirrors in every mode.
      nearV(m.normal, reflect(a.normal, mode), `${mode} ${c.kind}: normal`);
      if (mode === 'point') {
        // Exact: a proper 180 degree turn maps the frame onto itself.
        nearV(bm.u, reflect(ba.u, mode), `${mode} ${c.kind}: u exact`);
        nearV(bm.v, reflect(ba.v, mode), `${mode} ${c.kind}: v exact`);
      } else {
        // Axis mirror: v follows the reflection; u absorbs the unrepresentable flip.
        nearV(bm.v, reflect(ba.v, mode), `${mode} ${c.kind}: v follows the reflection`);
        nearV(bm.u, reflect(ba.u, mode).map((x) => -x), `${mode} ${c.kind}: u is the flipped axis`);
      }
    }
  }
});
