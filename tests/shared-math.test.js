import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  clamp, lerp, damp, approach, wrapAngle, angleDiff, dirFromAngles, rightFromYaw, yawFromDir, pitchFromDir,
  mulberry32, hash32, hash2, hash3, hashToUnit, hashString, roundTo, v3, v3cross, v3normalize, v3len, distPointSegment, smoothstep,
} from '../shared/math.js';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} !~ ${b}`);

test('scalar helpers', () => {
  assert.equal(clamp(5, 0, 1), 1);
  assert.equal(clamp(-5, 0, 1), 0);
  assert.equal(lerp(2, 4, 0.5), 3);
  assert.equal(approach(0, 1, 0.3), 0.3);
  assert.equal(approach(0.9, 1, 0.3), 1);
  assert.equal(approach(1, 0, 0.3), 0.7);
  assert.equal(roundTo(1.234567, 5), 1.23457);
  assert.equal(smoothstep(0, 1, 0.5), 0.5);
  const d = damp(0, 10, 5, 1 / 60);
  assert.ok(d > 0 && d < 10);
});

test('angle helpers wrap to (-PI, PI]', () => {
  near(wrapAngle(3 * Math.PI), Math.PI);
  near(wrapAngle(-3 * Math.PI), Math.PI);
  assert.equal(wrapAngle(0.3), 0.3, 'in-range angles come back bit-for-bit');
  assert.equal(wrapAngle(-3.14159), -3.14159);
  assert.equal(wrapAngle(Math.PI), Math.PI);
  near(angleDiff(3, -3), 2 * Math.PI - 6);
  for (let a = -20; a < 20; a += 0.37) {
    const w = wrapAngle(a);
    assert.ok(w > -Math.PI - 1e-12 && w <= Math.PI + 1e-12);
    near(Math.sin(w), Math.sin(a), 1e-9);
  }
});

test('yaw / pitch convention: yaw 0 looks at -Z, yaw grows turning left, pitch up is +Y', () => {
  const f = v3();
  dirFromAngles(f, 0, 0);
  near(f.x, 0); near(f.y, 0); near(f.z, -1);
  dirFromAngles(f, Math.PI / 2, 0);
  near(f.x, -1, 1e-12); near(f.z, 0, 1e-12);
  dirFromAngles(f, 0, Math.PI / 4);
  assert.ok(f.y > 0.7 && f.z < -0.7);
  const r = rightFromYaw(v3(), 0);
  near(r.x, 1); near(r.z, 0);
  // right x forward = up... check handedness: forward x up = right
  const c = v3cross(v3(), dirFromAngles(v3(), 0.7, 0), { x: 0, y: 1, z: 0 });
  const rr = rightFromYaw(v3(), 0.7);
  near(c.x, rr.x, 1e-12); near(c.z, rr.z, 1e-12);
  near(yawFromDir(-1, 0), Math.PI / 2, 1e-12);
  near(pitchFromDir(0, 1, -1), Math.PI / 4, 1e-12);
  for (const [yaw, pitch] of [[0.3, 0.2], [-2.5, -1.1], [3.0, 1.2]]) {
    dirFromAngles(f, yaw, pitch);
    near(v3len(f), 1, 1e-12);
    near(yawFromDir(f.x, f.z), yaw, 1e-9);
    near(pitchFromDir(f.x, f.y, f.z), pitch, 1e-9);
  }
});

test('seeded random is deterministic and well distributed', () => {
  const a = mulberry32(1234);
  const b = mulberry32(1234);
  const seq = [];
  for (let i = 0; i < 5; i++) {
    const v = a();
    assert.equal(v, b());
    assert.ok(v >= 0 && v < 1);
    seq.push(v);
  }
  // Pinned values: any engine must reproduce them or client / server spread diverges.
  assert.deepEqual(seq.map((v) => Math.floor(v * 1e6)), [73294, 703411, 902856, 970549, 40963]);
  assert.equal(hash2(1, 2), 397432430);
  assert.equal(hash3(1, 2, 3), 3372719935);
  assert.equal(hashString('kr7'), 2922118381);
  assert.equal(hash32(1), 1364076727);
  assert.equal(hash32(0), 0);
  assert.notEqual(hash2(1, 2), hash2(2, 1));
  assert.notEqual(hash3(1, 2, 3), hash3(3, 2, 1));
  assert.equal(hash2(7, 99), hash2(7, 99));
  assert.equal(hashString('kr7'), hashString('kr7'));
  assert.notEqual(hashString('kr7'), hashString('p9'));
  let sum = 0;
  const n = 20000;
  for (let i = 0; i < n; i++) sum += hashToUnit(hash2(42, i));
  assert.ok(Math.abs(sum / n - 0.5) < 0.01, `mean ${sum / n}`);
});

test('vector helpers', () => {
  const n = v3normalize(v3(), { x: 3, y: 0, z: 4 });
  near(n.x, 0.6); near(n.z, 0.8);
  const z = v3normalize(v3(), { x: 0, y: 0, z: 0 });
  assert.deepEqual(z, { x: 0, y: 0, z: 0 });
  const t = [0];
  near(distPointSegment(0, 1, 0, -1, 0, 0, 1, 0, 0, t), 1);
  near(t[0], 0.5);
  near(distPointSegment(5, 0, 0, -1, 0, 0, 1, 0, 0, t), 4);
  near(t[0], 1);
});
