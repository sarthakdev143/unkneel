import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  WEAPON_LIST, WEAPON_IDS, WEAPONS, PRIMARY_IDS, SECONDARY_IDS, getWeapon, getWeaponByIndex, weaponIndex,
  EQUIPMENT_LIST, EQUIPMENT_IDS, EQUIPMENT, TACTICAL_IDS, LETHAL_ID, getEquipment, getEquipmentByIndex, equipmentIndex,
  MELEE, CAUSE_IDS, causeIndex, causeName, meleeParams,
} from '../shared/weapons.js';
import {
  shotSeed, computeSpread, spreadDirection, damageAtDistance, zoneMultiplier, computeDamage, penetrationCost, penetrationDamageMul,
  recoilKick, verticalFov, zoomedFov, adsFov, nextZoomStep, zoomSensitivityScale, throwVelocity, throwOrigin, explosionDamage, flashEffect, smokeRadiusAt, moveSpeed, fallDamage,
} from '../shared/ballistics.js';
import { scopeOverlayAmount, scopeZoomActive, SCOPE_IN_FROM } from '../shared/scope.js';
import { ZONE, MOVE, HEALTH_MAX, PEN_MIN_DAMAGE_MUL, DT, KNIFE_SLOT, MELEE_KIND } from '../shared/constants.js';
import { SURFACES } from '../shared/materials.js';
import { PROPS } from '../shared/props.js';
import { dirFromAngles, v3, v3dot, v3len } from '../shared/math.js';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} !~ ${b}`);
const DEG = Math.PI / 180;

test('arsenal matches the spec table', () => {
  assert.deepEqual(WEAPON_IDS, ['kr7', 'warden', 'vesper', 'hammer', 'longbow', 'bulwark', 'p9', 'judge', 'meridian', 'cinder', 'mantis', 'hydra']);
  assert.deepEqual(PRIMARY_IDS, ['kr7', 'warden', 'vesper', 'hammer', 'longbow', 'bulwark', 'meridian', 'cinder']);
  assert.deepEqual(SECONDARY_IDS, ['p9', 'judge', 'mantis']);
  const spec = {
    kr7: ['auto', 30, 720, 30, 22, 1],
    warden: ['semi', 20, 380, 55, 44, 1],
    vesper: ['auto', 32, 920, 24, 14, 1],
    hammer: ['pump', 6, 70, 17, 5, 8],
    longbow: ['bolt', 5, 45, 110, 95, 1],
    bulwark: ['auto', 75, 640, 32, 26, 1],
    p9: ['semi', 15, 420, 34, 20, 1],
    judge: ['semi', 6, 180, 70, 45, 1],
    meridian: ['semi', 10, 240, 62, 46, 1],
    cinder: ['semi', 6, 180, 16, 4, 8],
    mantis: ['auto', 20, 900, 22, 16, 1],
    hydra: ['semi', 1, 60, 260, 60, 1],
  };
  for (const [id, [mode, mag, rpm, near_, far, pellets]] of Object.entries(spec)) {
    const w = WEAPONS[id];
    assert.equal(w.fireMode, mode, id);
    assert.equal(w.magSize, mag, id);
    assert.equal(w.rpm, rpm, id);
    assert.equal(w.dmgNear, near_, id);
    assert.equal(w.dmgFar, far, id);
    assert.equal(w.pellets, pellets, id);
  }
  assert.equal(WEAPONS.longbow.scopeOverlay, true);
  assert.equal(WEAPONS.meridian.scopeOverlay, false, 'the marksman rifle keeps its own scope, no full-screen overlay');
  assert.equal(WEAPONS.meridian.adsZoom, 4);
  assert.equal(WEAPONS.meridian.optic, 'scope4x');
  assert.equal(WEAPONS.longbow.adsZoom, 8);
  assert.equal(WEAPONS.warden.adsZoom, 3);
  assert.equal(WEAPONS.longbow.headMult, 2);
  assert.equal(WEAPONS.warden.headMult, 2);
  assert.equal(WEAPONS.kr7.headMult, 1.5);
  assert.equal(WEAPONS.kr7.limbMult, 0.9);
});

test('hydra: an RPG of its own — launcher hold and reload, no cycling action, no magazine or bolt', () => {
  const w = WEAPONS.hydra;
  assert.equal(w.class, 'launcher');
  assert.equal(w.holdPose, 'launcher');
  assert.equal(w.reloadStyle, 'launcher');
  assert.equal(w.action, 'none');
  assert.deepEqual(w.parts, ['trigger']);
  assert.deepEqual([w.reloadTime, w.reloadAmmoAt, w.reloadEmptyTime, w.reloadEmptyAmmoAt], [2.1, 1.7, 2.1, 1.7], 'the reload timings are unchanged');
});

test('every weapon def is complete and internally consistent', () => {
  const numeric = ['magSize', 'reserve', 'rpm', 'fireInterval', 'pellets', 'pelletSpread', 'dmgNear', 'dmgFar', 'rangeNear', 'rangeFar', 'maxRange', 'headMult', 'limbMult', 'penPower', 'adsTime', 'adsZoom', 'adsMoveMult', 'mobility', 'sprintOutTime', 'drawTime', 'holsterTime', 'reloadTime', 'reloadAmmoAt', 'reloadEmptyTime', 'reloadEmptyAmmoAt', 'reloadStartTime', 'shellTime', 'shellAmmoAt', 'reloadEndTime', 'reloadEndEmptyTime', 'cycleTime', 'cycleDelay', 'hipSpread', 'adsSpread', 'moveSpread', 'adsMoveSpread', 'airSpread', 'crouchSpreadMult', 'bloomPerShot', 'bloomMax', 'bloomDecay', 'adsBloomMult', 'tracerEvery', 'loudness', 'length', 'weight'];
  const strings = ['id', 'name', 'class', 'classLabel', 'slotType', 'desc', 'caliber', 'fireMode', 'fireModeLabel', 'optic', 'reloadType', 'shell', 'ejectOn', 'soundClass', 'holdPose', 'reloadStyle', 'action'];
  const keys = Object.keys(WEAPON_LIST[0]).sort();
  WEAPON_LIST.forEach((w, i) => {
    assert.deepEqual(Object.keys(w).sort(), keys, `${w.id} has the same field set as every other weapon`);
    assert.equal(w.index, i);
    assert.equal(weaponIndex(w.id), i);
    assert.equal(getWeaponByIndex(i), w);
    assert.equal(getWeapon(w.id), w);
    for (const k of numeric) assert.ok(Number.isFinite(w[k]) && w[k] >= 0, `${w.id}.${k}`);
    for (const k of strings) assert.ok(typeof w[k] === 'string' && w[k].length > 0, `${w.id}.${k}`);
    assert.equal(typeof w.scopeOverlay, 'boolean');
    near(w.fireInterval, 60 / w.rpm);
    assert.ok(w.fireInterval >= DT, `${w.id} never fires more than once per tick`);
    assert.ok(w.dmgNear >= w.dmgFar && w.rangeFar > w.rangeNear && w.maxRange >= w.rangeFar, `${w.id} damage curve`);
    assert.ok(w.adsSpread <= w.hipSpread && w.adsMoveSpread <= w.moveSpread, `${w.id} ADS is tighter than hip`);
    assert.ok(w.adsZoom >= 1 && w.adsMoveMult > 0 && w.adsMoveMult <= 1 && w.mobility > 0.5 && w.mobility < 1.3);
    assert.ok(w.adsTime > 0 && w.drawTime > 0 && w.holsterTime > 0 && w.sprintOutTime > 0);
    if (w.reloadType === 'mag') {
      assert.ok(w.reloadAmmoAt > 0 && w.reloadAmmoAt < w.reloadTime, `${w.id} ammo-in before the end`);
      assert.ok(w.reloadEmptyAmmoAt > 0 && w.reloadEmptyAmmoAt < w.reloadEmptyTime + 1e-9);
      assert.ok(w.reloadEmptyTime >= w.reloadTime);
    } else {
      assert.ok(w.reloadStartTime > 0 && w.shellTime > 0 && w.shellAmmoAt > 0 && w.shellAmmoAt < w.shellTime && w.reloadEndTime > 0 && w.reloadEndEmptyTime >= w.reloadEndTime);
    }
    if (w.fireMode === 'bolt' || w.fireMode === 'pump') {
      assert.ok(w.cycleTime > 0 && w.cycleDelay + w.cycleTime <= w.fireInterval + 1e-9, `${w.id} cycle fits in the fire interval`);
    } else {
      assert.equal(w.cycleTime, 0);
    }
    const r = w.recoil;
    for (const k of ['vertical', 'horizontal', 'adsMult', 'crouchMult', 'recovery', 'resetTime', 'punch']) assert.ok(Number.isFinite(r[k]) && r[k] > 0, `${w.id}.recoil.${k}`);
    assert.ok(r.climb.length > 0 && r.pattern.length > 0);
    for (const p of r.pattern) assert.ok(p >= -1 && p <= 1);
    for (const k of ['damage', 'range', 'fireRate', 'mobility', 'control']) assert.ok(w.ui[k] >= 0 && w.ui[k] <= 100, `${w.id}.ui.${k}`);
    assert.ok(Array.isArray(w.parts) && w.parts.includes('trigger'));
    assert.ok(Object.isFrozen(w) && Object.isFrozen(w.recoil) && Object.isFrozen(w.ui));
    assert.ok(w.name.length <= 14);
  });
  assert.equal(getWeapon('nope'), null);
  assert.equal(weaponIndex('nope'), -1);
  assert.equal(getWeaponByIndex(99), null);
});

test('time to kill sits in the intended bands', () => {
  const shots = (w, dist, zone) => Math.ceil(HEALTH_MAX / Math.round(computeDamage(w, dist, zone, 1) * w.pellets));
  assert.equal(shots(WEAPONS.kr7, 10, ZONE.TORSO), 4);
  assert.equal(shots(WEAPONS.kr7, 80, ZONE.TORSO), 5);
  assert.equal(shots(WEAPONS.vesper, 5, ZONE.TORSO), 5);
  assert.ok(shots(WEAPONS.vesper, 40, ZONE.TORSO) >= 7);
  assert.equal(shots(WEAPONS.warden, 20, ZONE.TORSO), 2);
  assert.equal(shots(WEAPONS.warden, 100, ZONE.TORSO), 3);
  assert.equal(shots(WEAPONS.warden, 100, ZONE.HEAD), 2);
  assert.equal(shots(WEAPONS.bulwark, 10, ZONE.TORSO), 4);
  assert.equal(shots(WEAPONS.longbow, 100, ZONE.TORSO), 1, 'sniper kills chest-up inside 100 m');
  assert.equal(shots(WEAPONS.longbow, 200, ZONE.TORSO), 2);
  assert.equal(shots(WEAPONS.longbow, 200, ZONE.HEAD), 1);
  assert.equal(shots(WEAPONS.longbow, 30, ZONE.LIMB), 2);
  assert.equal(shots(WEAPONS.hammer, 5, ZONE.TORSO), 1, 'all 8 pellets kill inside 7 m');
  assert.ok(shots(WEAPONS.hammer, 25, ZONE.TORSO) >= 3);
  assert.equal(shots(WEAPONS.cinder, 5, ZONE.TORSO), 1, 'all 8 pellets kill inside 8 m');
  assert.ok(shots(WEAPONS.cinder, 25, ZONE.TORSO) >= 3);
  assert.equal(shots(WEAPONS.p9, 5, ZONE.TORSO), 3);
  assert.equal(shots(WEAPONS.judge, 5, ZONE.TORSO), 2);
  assert.equal(shots(WEAPONS.judge, 5, ZONE.HEAD), 1);
});

test('weapon descs claim only one-shot kills the damage tables deliver (CRITIQUE 19)', () => {
  const volley = (w, dist, zone) => Math.round(computeDamage(w, dist, zone, 1) * w.pellets);
  const kills = (w, dist, zone) => volley(w, dist, zone) >= HEALTH_MAX;
  // Furthest distance one shot (all pellets) still kills in `zone`; Infinity when it kills to maxRange.
  const bound = (w, zone) => {
    if (kills(w, w.maxRange, zone)) return Infinity;
    let lo = 0;
    let hi = w.maxRange;
    for (let i = 0; i < 40; i++) {
      const mid = (lo + hi) / 2;
      if (kills(w, mid, zone)) lo = mid;
      else hi = mid;
    }
    return lo;
  };
  const WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
  const num = (s) => (/^\d/.test(s) ? Number(s) : WORDS[s.toLowerCase()]);
  const checked = [];
  for (const w of WEAPON_LIST) {
    const d = w.desc;
    // Only promises of a single-round kill count ("one shell a pull" is a fire mode, not a kill).
    if (!/\bone round\b|\bdecisive inside\b/i.test(d)) continue;
    checked.push(w.id);
    const zones = /chest or higher/i.test(d) ? [ZONE.TORSO, ZONE.HEAD] : /\bhead\b/i.test(d) ? [ZONE.HEAD] : [ZONE.TORSO];
    const inside = [...d.matchAll(/\binside\s+(\d+(?:\.\d+)?|[a-z]+)\s*(?:m\b|metres?|meters?)/gi)];
    for (const [, raw] of inside) {
      const n = num(raw);
      assert.ok(Number.isFinite(n), `${w.id}: unreadable one-shot range "${raw}"`);
      const limit = Math.min(...zones.map((z) => bound(w, z)));
      assert.ok(n <= limit + 1e-6, `${w.id}: claims one-shot inside ${n} m but the table stops at ${limit.toFixed(2)} m`);
    }
    // "any range" must hold out to maxRange for the zone it names.
    if (/\bany range\b/i.test(d)) {
      const headOnly = /\bhead\b[^.;]*\bany range\b/i.test(d);
      for (const z of headOnly ? [ZONE.HEAD] : zones) assert.equal(bound(w, z), Infinity, `${w.id}: claims any-range one-shot for zone ${z}`);
    }
    assert.ok(inside.length > 0 || /\bany range\b/i.test(d), `${w.id}: unqualified one-shot claim "${d}"`);
  }
  assert.deepEqual(checked.sort(), ['hammer', 'longbow', 'meridian']);
  // Bounds the current copy is qualified against (server rounds per-shot damage, so 99.5 still kills).
  assert.ok(bound(WEAPONS.longbow, ZONE.TORSO) >= 100 && bound(WEAPONS.longbow, ZONE.TORSO) < WEAPONS.longbow.rangeFar);
  assert.equal(bound(WEAPONS.longbow, ZONE.HEAD), Infinity);
  assert.ok(bound(WEAPONS.meridian, ZONE.HEAD) >= 115 && bound(WEAPONS.meridian, ZONE.HEAD) < WEAPONS.meridian.rangeFar);
});

test('damage falloff is monotonic and clamped', () => {
  for (const w of WEAPON_LIST) {
    let prev = Infinity;
    for (let d = 0; d <= w.maxRange; d += 2.5) {
      const dmg = damageAtDistance(w, d);
      assert.ok(dmg <= prev + 1e-12 && dmg >= w.dmgFar && dmg <= w.dmgNear, `${w.id} @${d}`);
      prev = dmg;
    }
    assert.equal(damageAtDistance(w, 0), w.dmgNear);
    assert.equal(damageAtDistance(w, w.rangeFar + 1), w.dmgFar);
    near(damageAtDistance(w, (w.rangeNear + w.rangeFar) / 2), (w.dmgNear + w.dmgFar) / 2, 1e-9);
    assert.equal(zoneMultiplier(w, ZONE.TORSO), 1);
    assert.equal(zoneMultiplier(w, ZONE.NONE), 1);
    assert.equal(zoneMultiplier(w, ZONE.HEAD), w.headMult);
    assert.equal(zoneMultiplier(w, ZONE.LIMB), w.limbMult);
  }
});

test('spread: deterministic, unit length, inside the cone, tighter when aiming', () => {
  const out = v3();
  const fwd = v3();
  const seed = shotSeed(3, 77);
  assert.equal(seed, 2835469404);
  spreadDirection(out, 0.5, 0.1, 0.05, seed, 2);
  near(out.x, -0.463845746, 1e-9);
  near(out.y, 0.136012092, 1e-9);
  near(out.z, -0.875412951, 1e-9);
  for (const [yaw, pitch] of [[0, 0], [1.3, 0.6], [-2.8, -1.2], [3.1, 1.5]]) {
    dirFromAngles(fwd, yaw, pitch);
    for (const spread of [0, 0.002, 0.05, 0.15]) {
      for (let p = 0; p < 16; p++) {
        spreadDirection(out, yaw, pitch, spread, shotSeed(9, 1000 + p), p);
        near(v3len(out), 1, 1e-12);
        const ang = Math.acos(Math.min(1, v3dot(out, fwd)));
        assert.ok(ang <= spread + 1e-9, `angle ${ang} > spread ${spread}`);
        if (spread === 0) near(v3dot(out, fwd), 1, 1e-12);
      }
    }
  }
  const a = spreadDirection(v3(), 0.2, 0.1, 0.05, shotSeed(1, 5), 0);
  const b = spreadDirection(v3(), 0.2, 0.1, 0.05, shotSeed(1, 6), 0);
  const c = spreadDirection(v3(), 0.2, 0.1, 0.05, shotSeed(1, 5), 1);
  assert.ok(a.x !== b.x && a.x !== c.x, 'seq and pellet index both change the direction');
  assert.notEqual(shotSeed(1, 5), shotSeed(5, 1));
  for (const w of WEAPON_LIST) {
    if (w.id === 'hydra') continue; // zero-spread launcher by design (playbook M12): every cone is 0
    const hip = computeSpread(w, 0, 0, true, false, 0);
    const ads = computeSpread(w, 1, 0, true, false, 0);
    near(hip, w.hipSpread + w.pelletSpread, 1e-12);
    assert.ok(ads < hip, w.id);
    const sprintFrac = MOVE.SPRINT_SPEED / MOVE.WALK_SPEED;
    assert.ok(computeSpread(w, 0, 1, true, false, 0) > hip);
    if (w.moveSpread > 0) assert.ok(computeSpread(w, 0, sprintFrac, true, false, 0) > computeSpread(w, 0, 1, true, false, 0), 'a sprint is wider than a walk');
    assert.ok(computeSpread(w, 0, 5, true, false, 0) === computeSpread(w, 0, sprintFrac, true, false, 0), 'speed factor clamps at the sprint');
    assert.ok(computeSpread(w, 0, 0, false, false, 0) > hip);
    assert.ok(computeSpread(w, 0, 0, true, true, 0) < hip);
    assert.ok(computeSpread(w, 0, 0, true, false, 0.01) > hip);
    assert.ok(computeSpread(w, 0.5, 0, true, false, 0) < hip && computeSpread(w, 0.5, 0, true, false, 0) > ads);
    // Lean (owner 2026-11-21): fully leaned stationary fire pays the moving penalty; no lean (the
    // default) is exactly the old cone, and the term clamps like the speed fraction.
    const moveTerm = (adsF) => (computeSpread(w, adsF, 1, true, false, 0) - computeSpread(w, adsF, 0, true, false, 0));
    assert.equal(computeSpread(w, 0, 0, true, false, 0, 1), computeSpread(w, 0, 1, true, false, 0), `${w.id}: full lean = full move at the hip`);
    assert.equal(computeSpread(w, 1, 0, true, false, 0, 1), computeSpread(w, 1, 1, true, false, 0), `${w.id}: full lean = full move aiming`);
    assert.ok(Math.abs(computeSpread(w, 0, 0, true, false, 0, 0.5) - (hip + moveTerm(0) * 0.5)) < 1e-12, `${w.id}: half lean pays half the move term`);
    assert.ok(computeSpread(w, 0, 0, true, false, 0, 1) > hip && computeSpread(w, 0, 0, true, false, 0, 2) === computeSpread(w, 0, 0, true, false, 0, 1), `${w.id}: lean factor clamps to 1`);
    assert.ok(computeSpread(w, 0, 0, true, false, 0, -1) === hip, `${w.id}: a negative lean amount clamps to 0`);
  }
  assert.equal(computeSpread(WEAPONS.longbow, 1, 0, true, false, 0), 0, 'a steady scoped sniper is perfectly accurate');
  assert.ok(computeSpread(WEAPONS.longbow, 1, 0, true, false, 0, 1) > 0, 'but leaned, a scoped sniper pays the move penalty instead of leaning for free accuracy');
});

test('penetration: thin wood, sheet metal and plaster pass; concrete never; crates are hollow', () => {
  const wood = SURFACES.wood_planks;
  assert.ok(penetrationCost(wood, 0.1, -1) <= WEAPONS.hammer.penPower, 'every weapon passes 10 cm of planks');
  assert.ok(penetrationCost(wood, 0.25, -1) <= WEAPONS.kr7.penPower);
  assert.ok(penetrationCost(wood, 0.25, -1) > WEAPONS.vesper.penPower);
  assert.equal(penetrationCost(wood, 0.31, -1), Infinity, 'too thick');
  assert.ok(penetrationCost(SURFACES.metal_corrugated, 0.05, -1) <= WEAPONS.hammer.penPower);
  assert.ok(penetrationCost(SURFACES.plaster, 0.2, -1) <= WEAPONS.p9.penPower);
  assert.ok(penetrationCost(SURFACES.plaster, 0.2, -1) > WEAPONS.hammer.penPower);
  for (const id of ['concrete', 'concrete_dark', 'brick', 'sandstone', 'asphalt', 'sandbag', 'tile', 'dirt', 'sand', 'gravel']) {
    assert.equal(penetrationCost(SURFACES[id], 0.05, -1), Infinity, id);
  }
  assert.equal(penetrationCost(SURFACES.concrete, 0.05, 0.2), 0.2, 'a fixed solid cost overrides the surface');
  assert.equal(penetrationCost(wood, 0.05, Infinity), Infinity);
  const crate = PROPS.crate_wood_m.boxes[0];
  assert.ok(crate.pen <= WEAPONS.hammer.penPower, 'shotgun pellets go through a wooden crate');
  assert.equal(penetrationDamageMul(1, 1), 1);
  assert.equal(penetrationDamageMul(0, 1), PEN_MIN_DAMAGE_MUL);
  const left = WEAPONS.hammer.penPower - crate.pen;
  const mul = penetrationDamageMul(left, WEAPONS.hammer.penPower);
  assert.ok(mul > PEN_MIN_DAMAGE_MUL && mul < 1);
  assert.ok(computeDamage(WEAPONS.hammer, 3, ZONE.TORSO, mul) < WEAPONS.hammer.dmgNear);
});

test('recoil kicks up, is deterministic and softer when aiming or crouched', () => {
  const a = { pitch: 0, yaw: 0 };
  const b = { pitch: 0, yaw: 0 };
  for (const w of WEAPON_LIST) {
    for (let i = 0; i < 40; i++) {
      recoilKick(a, w, i, shotSeed(2, i + 1), 0, false);
      recoilKick(b, w, i, shotSeed(2, i + 1), 0, false);
      assert.deepEqual(a, b);
      assert.ok(a.pitch > 0, `${w.id} shot ${i} kicks up`);
      assert.ok(Math.abs(a.yaw) <= w.recoil.horizontal * 2 + 1e-12);
      // Horizontal follows the weapon's pattern by burst index; the seeded jitter may move it by
      // at most 15% of the pattern kick (it used to be an additive +-0.6 on a +-1.4 pattern).
      const bias = w.recoil.pattern[i % w.recoil.pattern.length];
      const patternYaw = w.recoil.horizontal * bias * 1.4;
      assert.ok(Math.abs(a.yaw - patternYaw) <= Math.abs(patternYaw) * 0.15 + 1e-12, `${w.id} shot ${i}: yaw ${a.yaw} vs pattern ${patternYaw}`);
      assert.ok(a.pitch <= w.recoil.vertical * 1.1 * Math.max(...w.recoil.climb) + 1e-12);
      recoilKick(b, w, i, shotSeed(2, i + 1), 1, true);
      assert.ok(b.pitch < a.pitch);
    }
  }
});

test('fov helpers', () => {
  near(verticalFov(90), 58.7155, 1e-3);
  near(zoomedFov(60, 1), 60, 1e-9);
  assert.ok(zoomedFov(60, 8) < 8.5 && zoomedFov(60, 8) > 7.5);
  near(adsFov(60, WEAPONS.longbow, 0), 60);
  near(adsFov(60, WEAPONS.longbow, 1), zoomedFov(60, 8), 1e-9);
  assert.ok(adsFov(60, WEAPONS.kr7, 0.5) < 60 && adsFov(60, WEAPONS.kr7, 0.5) > adsFov(60, WEAPONS.kr7, 1));
  near(zoomSensitivityScale(60, 60), 1);
  near(zoomSensitivityScale(60, zoomedFov(60, 4)), 0.25, 1e-9);
  // The lens steps: the zoom argument replaces adsZoom, which stays the default.
  const L = WEAPONS.longbow;
  for (const z of L.zoomSteps) near(adsFov(60, L, 1, z), zoomedFov(60, z), 1e-9);
  assert.equal(adsFov(60, L, 0.5), adsFov(60, L, 0.5, L.adsZoom), 'without a zoom it is adsZoom');
  const steps = [
    [L, 8, -1, 6], [L, 8, 1, 10], [L, 10, 1, 10], [L, 4, -1, 4], [L, 9.5, -1, 8], [WEAPONS.kr7, 1.25, 1, 1.25],
    // A tie goes to the lower step.
    [L, 7, 1, 8], [L, 7, -1, 4],
  ];
  for (const [def, zoom, dir, want] of steps) assert.equal(nextZoomStep(def, zoom, dir), want, `${def.id} from ${zoom} by ${dir}`);
  // The scope picture rises over the last 30% of the aim: up before the scope's dark eyepiece fills the screen.
  assert.equal(SCOPE_IN_FROM, 0.7);
  assert.equal(scopeOverlayAmount(L, 0.7), 0);
  assert.ok(Math.abs(scopeOverlayAmount(L, 0.85) - 0.5) < 1e-9, 'half up half way through the last 30%');
  assert.equal(scopeOverlayAmount(L, 1), 1);
  assert.equal(scopeOverlayAmount(WEAPONS.warden, 1), 0);
  assert.equal(scopeOverlayAmount(undefined, 1), 0);
  assert.equal(scopeZoomActive(L, 0.71), true);
  assert.equal(scopeZoomActive(L, 0.7), false);
  assert.equal(scopeZoomActive(WEAPONS.warden, 1), false);
  assert.equal(scopeZoomActive(null, 1), false);
});

test('zoom steps: only the Longbow has them, ascending, including its adsZoom', () => {
  assert.deepEqual(WEAPONS.longbow.zoomSteps, [4, 6, 8, 10]);
  assert.ok(Object.isFrozen(WEAPONS.longbow.zoomSteps));
  for (const w of WEAPON_LIST) {
    assert.ok(Array.isArray(w.zoomSteps) && Object.isFrozen(w.zoomSteps), `${w.id}.zoomSteps is a frozen list`);
    if (w.id !== 'longbow') assert.deepEqual(w.zoomSteps, [], `${w.id} has no zoom steps`);
    if (w.zoomSteps.length === 0) continue;
    for (let i = 1; i < w.zoomSteps.length; i++) assert.ok(w.zoomSteps[i] > w.zoomSteps[i - 1], `${w.id} steps ascend`);
    assert.ok(w.zoomSteps.includes(w.adsZoom), `${w.id} steps include its adsZoom`);
  }
});

test('equipment, melee and kill causes', () => {
  assert.deepEqual(EQUIPMENT_IDS, ['frag', 'flash', 'smoke']);
  assert.deepEqual(TACTICAL_IDS, ['flash', 'smoke']);
  assert.equal(LETHAL_ID, 'frag');
  const keys = Object.keys(EQUIPMENT_LIST[0]).sort();
  EQUIPMENT_LIST.forEach((e, i) => {
    assert.deepEqual(Object.keys(e).sort(), keys);
    assert.equal(e.index, i);
    assert.equal(equipmentIndex(e.id), i);
    assert.equal(getEquipmentByIndex(i), e);
    assert.equal(getEquipment(e.id), e);
    for (const [k, v] of Object.entries(e)) if (typeof v === 'number') assert.ok(Number.isFinite(v) && v >= 0, `${e.id}.${k}`);
  });
  assert.equal(EQUIPMENT.frag.count, 1);
  assert.equal(EQUIPMENT.frag.fuse, 3.2);
  assert.equal(EQUIPMENT.frag.radius, 6.5);
  assert.equal(EQUIPMENT.frag.maxDamage, 160);
  assert.equal(EQUIPMENT.frag.cookable, true);
  assert.equal(EQUIPMENT.flash.count, 2);
  assert.equal(EQUIPMENT.flash.fuse, 1.6);
  assert.equal(EQUIPMENT.smoke.radius, 5);
  assert.equal(EQUIPMENT.smoke.duration, 14);
  assert.equal(MELEE.reach, 2.0);
  assert.equal(MELEE.cooldown, 0.9);
  // The quick melee is a fast two-hit poke, not the one-hit kill (CRITIQUE 8.2): the lethal melee
  // is the knife's own — the stab, and any back-stab (backstabDamage).
  assert.ok(MELEE.damage < HEALTH_MAX && MELEE.damage * 2 >= HEALTH_MAX, 'two quick melee hits kill, one does not');
  assert.ok(MELEE.stab.damage >= HEALTH_MAX && MELEE.backstabDamage >= HEALTH_MAX, 'the stab and any back-stab still kill in one hit');
  assert.ok(MELEE.strikeDelay < MELEE.swingTime && MELEE.swingTime < MELEE.cooldown);
  assert.deepEqual(CAUSE_IDS, [...WEAPON_IDS, 'knife', 'frag', 'fall', 'world', 'prop', 'bomb', 'zombie']);
  assert.equal(causeIndex('hydra'), 11, 'the Hydra is the eleventh gun cause');
  assert.equal(causeIndex('knife'), 12);
  assert.equal(causeIndex('zombie'), 18, 'the infected are the last kill cause');
  assert.equal(causeIndex('mantis'), 10, 'the Mantis is the tenth kill cause');
  assert.equal(causeIndex('cinder'), 9, 'the Cinder-12 is the ninth kill cause');
  assert.equal(causeIndex('meridian'), 8, 'the Meridian is the eighth kill cause');
  assert.equal(causeIndex('nope'), -1);
  assert.equal(causeName('kr7'), 'KR-7');
  assert.equal(causeName('knife'), MELEE.name);
  assert.equal(causeName('frag'), 'Frag Grenade');
  assert.equal(causeName('???'), 'Unknown');
});

test('the knife: quick, slash and stab parameters, its draw, speed and back-stab cone', () => {
  assert.equal(KNIFE_SLOT, 2);
  assert.deepEqual({ ...MELEE_KIND }, { QUICK: 0, SLASH: 1, STAB: 2 });
  assert.ok(Object.isFrozen(MELEE_KIND));
  const fields = ['damage', 'reach', 'halfAngle', 'cooldown', 'swingTime', 'strikeDelay'];
  const pick = (o) => Object.fromEntries(fields.map((k) => [k, o[k]]));
  // QUICK is the V melee: the top-level numbers (the damage re-tuned 2026-12-21, CRITIQUE 8.2:
  // a fast two-hit poke, so the knife slot keeps the one-hit kill).
  assert.deepEqual({ ...meleeParams(MELEE_KIND.QUICK) }, pick(MELEE));
  assert.deepEqual(pick(MELEE), { damage: 55, reach: 2.0, halfAngle: MELEE.halfAngle, cooldown: 0.9, swingTime: 0.55, strikeDelay: 0.14 });
  near(MELEE.halfAngle, 28 * DEG, 1e-12);
  // The table (re-tuned against the quick melee 2026-12-21, CRITIQUE 8.2; never silently).
  const slash = meleeParams(MELEE_KIND.SLASH);
  const stab = meleeParams(MELEE_KIND.STAB);
  const quick = meleeParams(MELEE_KIND.QUICK);
  assert.deepEqual(Object.keys(slash).sort(), [...fields].sort());
  assert.deepEqual(Object.keys(stab).sort(), [...fields].sort());
  // The slash reads at 30-40 fps (2026-11-24): its strike 0.2 s in (6 frames at 30 fps), held FIRE every 0.6 s.
  assert.deepEqual({ ...slash, halfAngle: 0 }, { damage: 55, reach: 2.0, halfAngle: 0, cooldown: 0.6, swingTime: 0.48, strikeDelay: 0.2 });
  assert.ok(slash.strikeDelay * 30 >= 6 - 1e-9 && slash.strikeDelay * 40 >= 8 - 1e-9, 'six frames to the cut at 30 fps, eight at 40');
  assert.deepEqual({ ...stab, halfAngle: 0 }, { damage: 150, reach: 2.4, halfAngle: 0, cooldown: 0.95, swingTime: 0.68, strikeDelay: 0.24 });
  near(slash.halfAngle, 32 * DEG, 1e-12);
  near(stab.halfAngle, 20 * DEG, 1e-12);
  assert.equal(slash, MELEE.slash, 'meleeParams hands out the definitions themselves');
  assert.equal(stab, MELEE.stab);
  // Two slashes kill, one stab kills; the stab out-reaches the slash.
  assert.ok(slash.damage < HEALTH_MAX && slash.damage * 2 >= HEALTH_MAX && stab.damage >= HEALTH_MAX && stab.reach > slash.reach);
  // The stab against V (CRITIQUE 8.2: the stab is the one-hit kill, V the two-hit poke): slower to
  // land and narrower, but the longer reach and the lethal damage.
  assert.ok(stab.strikeDelay > quick.strikeDelay && stab.halfAngle < quick.halfAngle && stab.reach > quick.reach && stab.damage > quick.damage);
  // Its follow-through, contact to the hold, keeps about the length it had at the starting values (0.43 s).
  near(stab.swingTime - stab.strikeDelay, 0.44, 1e-12);
  // Every cone, widened by the body at point-blank range (meleeTarget), stops at 60 degrees.
  near(MELEE.coneMax, 60 * DEG, 1e-12);
  for (const p of [quick, slash, stab]) assert.ok(p.halfAngle < MELEE.coneMax);
  // Every kind strikes inside its swing, and the swing ends before the cooldown does.
  for (const k of Object.values(MELEE_KIND)) {
    const p = meleeParams(k);
    assert.ok(p.strikeDelay > 0 && p.strikeDelay < p.swingTime && p.swingTime < p.cooldown, `kind ${k}: strikeDelay < swingTime < cooldown`);
    assert.ok(Object.isFrozen(p));
    assert.equal(meleeParams(k), p, 'no allocation per call');
  }
  // Junk kinds (a stale or hostile state) read as the quick melee.
  for (const junk of [3, -1, 0.5, NaN, undefined]) assert.equal(meleeParams(junk), meleeParams(MELEE_KIND.QUICK), `kind ${junk}`);
  // The rest of the weapon.
  assert.deepEqual([MELEE.drawTime, MELEE.holsterTime, MELEE.speedMult, MELEE.backstabCos], [0.3, 0.15, 1.08, 0.5]);
  near(Math.acos(MELEE.backstabCos), 60 * DEG, 1e-12);
  assert.ok(MELEE.holsterTime > 0 && MELEE.holsterTime < MELEE.drawTime);
  // Movement with the knife: the knife's speed in every stance, no ADS slow-down.
  near(moveSpeed(null, false, false, 0), MOVE.WALK_SPEED * MELEE.speedMult);
  near(moveSpeed(null, true, false, 0), MOVE.SPRINT_SPEED * MELEE.speedMult);
  near(moveSpeed(null, false, true, 1), MOVE.CROUCH_SPEED * MELEE.speedMult);
});

test('explosion, flash, smoke, throw and movement helpers', () => {
  const frag = EQUIPMENT.frag;
  assert.equal(explosionDamage(frag, 0, 1), 160);
  assert.equal(explosionDamage(frag, frag.innerRadius, 1), 160);
  assert.equal(explosionDamage(frag, frag.radius, 1), 0);
  assert.equal(explosionDamage(frag, 3, 0), 0);
  assert.ok(explosionDamage(frag, 4, 1) < explosionDamage(frag, 2, 1));
  near(explosionDamage(frag, 3, 0.5), explosionDamage(frag, 3, 1) * 0.5);
  assert.ok(explosionDamage(frag, 6.4, 1) >= frag.minDamage);
  const flash = EQUIPMENT.flash;
  const o = { intensity: 0, duration: 0 };
  flashEffect(o, flash, 3, 1, true);
  assert.equal(o.intensity, 1);
  near(o.duration, flash.maxDuration);
  const facing = o.intensity;
  flashEffect(o, flash, 3, -1, true);
  near(o.intensity, flash.behindMult, 1e-9);
  assert.ok(o.intensity < facing && o.duration < flash.maxDuration && o.duration > flash.minDuration, 'looking away softens it');
  flashEffect(o, flash, 3, 1, false);
  assert.deepEqual(o, { intensity: 0, duration: 0 });
  flashEffect(o, flash, flash.radius + 1, 1, true);
  assert.deepEqual(o, { intensity: 0, duration: 0 });
  const smoke = EQUIPMENT.smoke;
  assert.equal(smokeRadiusAt(smoke, 0), 0);
  assert.equal(smokeRadiusAt(smoke, smoke.duration), 0);
  near(smokeRadiusAt(smoke, 5), smoke.radius);
  assert.ok(smokeRadiusAt(smoke, 0.5) < smoke.radius && smokeRadiusAt(smoke, 13.5) < smoke.radius);
  const v = throwVelocity(v3(), 0, 0, frag, 0, 0);
  assert.ok(v.z < -17 && v.y > 2 && Math.abs(v.x) < 1e-9, 'thrown forward (-Z) with loft');
  near(Math.hypot(v.x, v.y, v.z), frag.throwSpeed, 1e-9);
  const v2 = throwVelocity(v3(), 0, 0, frag, 5, 0);
  near(v2.x, 5 * frag.inheritVelocity);
  const origin = throwOrigin(v3(), 0, 1.62, 0, 0);
  assert.ok(origin.z < 0 && origin.x > 0 && origin.y < 1.62, 'ahead, to the right, below the eye');
  near(moveSpeed(WEAPONS.kr7, false, false, 0), MOVE.WALK_SPEED);
  near(moveSpeed(WEAPONS.kr7, true, false, 0), MOVE.SPRINT_SPEED);
  near(moveSpeed(WEAPONS.kr7, false, true, 0), MOVE.CROUCH_SPEED);
  near(moveSpeed(WEAPONS.kr7, false, false, 1), MOVE.WALK_SPEED * WEAPONS.kr7.adsMoveMult);
  assert.ok(moveSpeed(WEAPONS.bulwark, true, false, 0) < moveSpeed(WEAPONS.vesper, true, false, 0));
  assert.equal(fallDamage(MOVE.FALL_SAFE), 0);
  assert.equal(fallDamage(MOVE.FALL_LETHAL), 100);
  assert.equal(fallDamage(30), 100);
  near(fallDamage((MOVE.FALL_SAFE + MOVE.FALL_LETHAL) / 2), 50);
  const apex = (MOVE.JUMP_VELOCITY * MOVE.JUMP_VELOCITY) / (2 * MOVE.GRAVITY);
  assert.ok(apex > 1.0 && apex < 1.2, `jump apex ${apex} clears 1.0 m cover`);
});

test('recoil signatures: each class kicks its own way (playbook M3)', () => {
  const sig = (id) => [WEAPONS[id].recoil.vertical / DEG, WEAPONS[id].recoil.horizontal / DEG, WEAPONS[id].recoil.punch / DEG];
  assert.deepEqual(sig('vesper').map((v) => Math.round(v * 100) / 100), [0.32, 0.25, 0.28]);
  assert.deepEqual(sig('mantis').map((v) => Math.round(v * 100) / 100), [0.55, 0.35, 0.48]);
  assert.deepEqual(WEAPONS.vesper.recoil.climb, [1.15, 1.05, 1, 0.95, 0.9]);
  assert.deepEqual(WEAPONS.mantis.recoil.pattern, WEAPONS.vesper.recoil.pattern.map((v) => -v), 'Mantis mirrors the Vesper pattern');
  assert.deepEqual(WEAPONS.kr7.recoil.climb, [1, 1.16, 1.32, 1.05, 0.98, 0.95], 'three-shot rifle climb');
  assert.deepEqual(WEAPONS.warden.recoil.climb, WEAPONS.kr7.recoil.climb);
  assert.deepEqual(sig('hammer').map((v) => Math.round(v * 100) / 100), [3.4, 0.8, 1.8]);
  assert.deepEqual(sig('cinder').map((v) => Math.round(v * 100) / 100), [2.9, 0.7, 1.6]);
  assert.deepEqual(WEAPONS.bulwark.recoil.climb, [1, 1.08, 1.16, 1.24, 1.32, 1.4, 1.12, 1.05], 'LMG climb settles after round six');
  assert.equal(Math.round(WEAPONS.hammer.adsSpread / DEG * 100) / 100, 0.6);
  assert.equal(Math.round(WEAPONS.cinder.adsSpread / DEG * 100) / 100, 0.45);
});
