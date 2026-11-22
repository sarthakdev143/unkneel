// Aim feel (CONTRACT 7.6): Classic is exactly what was, Steady only draws differently. The
// headline: for the same inputs the bytes sent to the server, the aim, the prediction, the server's
// own state and every bullet are bit-identical in the two feels, and the drawn camera is not.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AIM_FEELS, AIM_FEEL_DEFAULT, aimFeel, otherAimFeel, aimFeelLabel, scopeOverlayFor, scopeAlpha, scopeBlink, scopeZoomActiveFor, lensStepsFor } from '../shared/aimFeel.js';
import { scopeOverlayAmount, scopeZoomActive, SCOPE_IN_FROM } from '../shared/scope.js';
import { createCameraFeel } from '../client/src/game/cameraFeel.js';
import { createRecoil } from '../client/src/view/recoil.js';
import { createScopeZoom } from '../client/src/game/scopeZoom.js';
import { lookScale } from '../client/src/game/aim.js';
import { createGame } from '../client/src/game/index.js';
import { connectClient } from '../client/src/game/dev/harness.js';
import { lensZoom } from '../client/src/entities/remotePlayers.js';
import { WEAPONS, WEAPON_LIST } from '../shared/weapons.js';
import { LOADOUT_PRESETS } from '../shared/loadouts.js';
import { verticalFov, adsFov, zoomedFov } from '../shared/ballistics.js';
import { EV } from '../shared/events.js';
import { BUTTON, TICK_MS } from '../shared/constants.js';
import { loadMap } from '../shared/maps/index.js';
import { createWorld } from '../shared/sim/world.js';
import { simStatus } from '../shared/simStatus.js';

const sim = simStatus();
const needSim = sim.all ? false : `shared/sim placeholder: ${sim.placeholders.join(', ')}`;
const CLASSIC = aimFeel('classic');
const STEADY = aimFeel('steady');
const ROOT = fileURLToPath(new URL('..', import.meta.url));

let mapDef = null;
let world = null;
before(async () => {
  mapDef = await loadMap('testrange');
  world = createWorld(mapDef);
});

// ------------------------------------------------------------------ the feels ---

test('aim feel: Classic is the default and anything unknown is Classic; F8 flips between the two', () => {
  assert.deepEqual(AIM_FEELS, ['classic', 'steady']);
  assert.equal(AIM_FEEL_DEFAULT, 'classic');
  for (const v of [undefined, null, '', 'b', 'STEADY', 1]) assert.equal(aimFeel(v), CLASSIC, String(v));
  assert.equal(aimFeel('steady').id, 'steady');
  assert.equal(otherAimFeel('classic'), 'steady');
  assert.equal(otherAimFeel('steady'), 'classic');
  assert.equal(otherAimFeel(undefined), 'steady');
  assert.equal(aimFeelLabel('steady'), 'Steady');
  assert.equal(aimFeelLabel(undefined), 'Classic');
});

test('aim feel: Classic holds the values the game always had; Steady the calmer ones', () => {
  assert.deepEqual(
    { punch: CLASSIC.punchAds, jolt: [CLASSIC.joltHip, CLASSIC.joltAds], cap: CLASSIC.fireCapAds, fire: CLASSIC.fireAds, gun: { ...CLASSIC.gunAds }, from: CLASSIC.scopeFrom, gain: CLASSIC.scopeGain, blink: CLASSIC.blink, lens: CLASSIC.lens },
    { punch: 0.5, jolt: [0.5, 0.5], cap: 0.5, fire: 1, gun: { back: 0.72, hop: 0.4, rise: 0.36, side: 0.36, roll: 0.55 }, from: SCOPE_IN_FROM, gain: 1, blink: 0.9, lens: null },
  );
  assert.deepEqual(
    { punch: STEADY.punchAds, jolt: [STEADY.joltHip, STEADY.joltAds], cap: STEADY.fireCapAds, fire: STEADY.fireAds, gun: { ...STEADY.gunAds }, from: STEADY.scopeFrom, gain: STEADY.scopeGain, blink: STEADY.blink },
    { punch: 0.25, jolt: [0.5, 0], cap: 0, fire: 0, gun: { back: 0.72, hop: 0.4, rise: 0.2, side: 0.2, roll: 0.3 }, from: 0.5, gain: 2, blink: 0 },
  );
  // About 40% less bounce of the gun while aimed: rise and yaw 44%, roll 45%.
  for (const k of ['rise', 'side', 'roll']) {
    const cut = 1 - STEADY.gunAds[k] / CLASSIC.gunAds[k];
    assert.ok(cut > 0.35 && cut < 0.5, `${k}: ${cut}`);
  }
  assert.deepEqual(lensStepsFor(WEAPONS.longbow, STEADY), { id: 'longbow', zoomSteps: [3.3, 7], adsZoom: 3.3 });
  assert.equal(lensStepsFor(WEAPONS.longbow, CLASSIC), WEAPONS.longbow, 'Classic: the gun itself');
  for (const def of WEAPON_LIST) if (def.id !== 'longbow') assert.equal(lensStepsFor(def, STEADY), def, `${def.id} keeps its own zoom`);
  assert.deepEqual(WEAPONS.longbow.zoomSteps, [4, 6, 8, 10], 'weapons.js (BUILD_ID, the bots) is untouched');
  assert.equal(WEAPONS.longbow.adsZoom, 8);
});

test('aim feel: display only: no server, sim or wire file imports it', () => {
  const files = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (name.endsWith('.js')) files.push(path);
    }
  };
  walk(join(ROOT, 'server'));
  walk(join(ROOT, 'shared'));
  const users = files.filter((f) => /from\s+['"][^'"]*aimFeel\.js['"]/.test(readFileSync(f, 'utf8')));
  assert.deepEqual(users, [], 'only client files read the aim feel');
});

// ------------------------------------------------------------------- scope ---

test('scope: Classic is the shared overlay itself; Steady starts at half the aim, is opaque by its middle, never blinks', () => {
  const lb = WEAPONS.longbow;
  for (let i = 0; i <= 200; i++) {
    const ads = i / 200;
    const o = scopeOverlayFor(lb, ads, CLASSIC);
    assert.ok(Object.is(o, scopeOverlayAmount(lb, ads)), `classic overlay at ${ads}`);
    assert.ok(Object.is(scopeAlpha(o, CLASSIC), o), `classic alpha at ${ads}`);
    assert.ok(Object.is(scopeBlink(o, CLASSIC), o > 0 && o < 1 ? 0.9 * (1 - Math.abs(2 * o - 1)) : 0), `classic blink at ${ads}`);
    assert.equal(scopeZoomActiveFor(lb, ads, CLASSIC), scopeZoomActive(lb, ads));
    const s = scopeOverlayFor(lb, ads, STEADY);
    assert.equal(scopeBlink(s, STEADY), 0, 'Steady has no black blink');
    if (ads <= 0.5) assert.equal(s, 0);
    if (s >= 0.5) assert.equal(scopeAlpha(s, STEADY), 1, 'the lens is opaque before the rifle hides (overlay > 0.5)');
  }
  assert.ok(scopeOverlayFor(lb, 0.6, STEADY) > 0 && scopeOverlayFor(lb, 0.6, CLASSIC) === 0, 'Steady is up earlier');
  assert.equal(scopeOverlayFor(WEAPONS.kr7, 1, STEADY), 0, 'a gun without a scope overlay has none');
  assert.equal(scopeZoomActiveFor(lb, 0.55, STEADY), true);
  assert.equal(scopeZoomActiveFor(lb, 0.55, CLASSIC), false);
  // Name tags follow the lens as it is drawn.
  const game = { getScopeOverlay: () => 0.25, getLocalView: () => ({ fov: 70, scopeFov: 10 }) };
  const mag = Math.tan((70 * Math.PI) / 360) / Math.tan((10 * Math.PI) / 360);
  assert.ok(Math.abs(lensZoom(game, STEADY.scopeGain) - (1 + (mag - 1) * 0.5)) < 1e-9);
  assert.ok(Math.abs(lensZoom(game) - (1 + (mag - 1) * 0.25)) < 1e-9, 'Classic as before');
});

test('scope zoom: Steady gives the Longbow 3.3x and 7x from 3.3x; each feel keeps its own step across flips', () => {
  let feel = 'classic';
  const zoom = createScopeZoom(() => feel);
  const lb = WEAPONS.longbow;
  assert.equal(zoom.zoomFor(lb), 8);
  feel = 'steady';
  assert.equal(zoom.zoomFor(lb), 3.3, 'Steady starts at 3.3x');
  assert.equal(zoom.step(lb, -1), false, 'the lower end stop');
  assert.equal(zoom.step(lb, 1), true);
  assert.equal(zoom.zoomFor(lb), 7);
  assert.equal(zoom.step(lb, 1), false, 'the upper end stop');
  feel = 'classic';
  assert.equal(zoom.zoomFor(lb), 8, 'Classic is where it was');
  zoom.step(lb, 1);
  assert.equal(zoom.zoomFor(lb), 10);
  feel = 'steady';
  assert.equal(zoom.zoomFor(lb), 7, 'and Steady where it was');
  assert.equal(zoom.zoomFor(WEAPONS.warden), WEAPONS.warden.adsZoom, 'other guns are untouched');
  assert.equal(createScopeZoom().zoomFor(lb), 8, 'no feel given: Classic');
});

// ------------------------------------------------------------- camera feel ---

/** Drive a camera feel through shots at `ads`, returning every frame's offsets. */
function feelRun(feelId, ads, shots, frames = 90) {
  const feel = createCameraFeel();
  feel.setAimFeel(aimFeel(feelId));
  const input = { speed: 0, strafe: 0, onGround: true, sprinting: false, sliding: false, crouchT: 0, ads };
  const out = [];
  for (let i = 0; i < frames; i++) {
    for (const s of shots) if (s.frame === i) feel.onShot(s.punch, ads, s.seed, s.interval);
    const o = feel.update(1 / 60, i / 60, input);
    out.push({ ...o });
  }
  return out;
}
const SPRAY = Array.from({ length: 10 }, (_, i) => ({ frame: i * 5, punch: WEAPONS.kr7.recoil.punch, seed: 1000 + i, interval: WEAPONS.kr7.fireInterval }));
const BOLT = [{ frame: 2, punch: WEAPONS.longbow.recoil.punch, seed: 77, interval: WEAPONS.longbow.fireInterval }];

test('camera feel: at the hip Steady is Classic, bit for bit', () => {
  for (const shots of [SPRAY, BOLT]) assert.deepStrictEqual(feelRun('steady', 0, shots), feelRun('classic', 0, shots));
});

test('camera feel: aimed, Steady has no zoom jolt and no vibration, and half the punch', () => {
  for (const shots of [SPRAY, BOLT]) {
    const a = feelRun('classic', 1, shots);
    const b = feelRun('steady', 1, shots);
    assert.ok(a.some((o) => o.fovMul !== 1), 'Classic jolts the zoom');
    assert.ok(b.every((o) => o.fovMul === 1), 'Steady never does');
    assert.ok(a.some((o) => o.right !== 0 || o.up !== 0), 'Classic vibrates');
    assert.ok(b.every((o) => o.right === 0 && o.up === 0), 'Steady does not');
    const peak = (run) => Math.max(...run.map((o) => o.pitch));
    const ratio = peak(b) / peak(a);
    assert.ok(Math.abs(ratio - 0.5) < 1e-9, `punch ${ratio}`);
  }
  // Half way into the aim, half way between.
  const half = feelRun('steady', 0.5, BOLT);
  const hip = feelRun('classic', 0, BOLT);
  assert.ok(Math.max(...half.map((o) => o.fovMul)) > 1 && Math.max(...half.map((o) => o.fovMul)) < Math.max(...hip.map((o) => o.fovMul)));
});

// --------------------------------------------------------- viewmodel recoil ---

function gunRun(shares, ads) {
  const r = createRecoil();
  const kick = { back: 0.014, rise: 1.4, side: 0.3, roll: 2, stiff: 1 };
  const out = [];
  for (let i = 0; i < 60; i++) {
    if (i % 5 === 0 && i < 50) r.fire(WEAPONS.kr7, kick, { seq: 100 + i, burstIndex: i / 5 }, ads, shares);
    r.update(1 / 60);
    out.push({ back: r.back, hop: r.hop, pitch: r.pitch, yaw: r.yaw, roll: r.roll });
  }
  return out;
}

test('gun model: Steady is Classic at the hip and without shares; aimed it bounces about 40% less', () => {
  assert.deepStrictEqual(gunRun(STEADY.gunAds, 0), gunRun(CLASSIC.gunAds, 0), 'the hip');
  assert.deepStrictEqual(gunRun(undefined, 1), gunRun(CLASSIC.gunAds, 1), 'no shares: Classic');
  const a = gunRun(CLASSIC.gunAds, 1);
  const b = gunRun(STEADY.gunAds, 1);
  const peak = (run, k) => Math.max(...run.map((o) => Math.abs(o[k])));
  assert.ok(Math.abs(peak(b, 'pitch') / peak(a, 'pitch') - 0.2 / 0.36) < 1e-9);
  assert.ok(Math.abs(peak(b, 'roll') / peak(a, 'roll') - 0.3 / 0.55) < 1e-9);
  assert.ok(Math.abs(peak(b, 'back') / peak(a, 'back') - 1) < 1e-9, 'the kick back is the same');
});

// ------------------------------------------- the headline: identical bullets ---

/**
 * Run `script` against the real game module and a mini server, the aim feel set per step, and
 * record everything hit-relevant (what goes on the wire, the aim, the prediction, the server's
 * state and events, every bullet) and what is drawn (camera, lens).
 * @param {'recon'|'assault'} preset
 * @param {Array<{n: number, buttons?: number, dx?: number, dy?: number, zoom?: number, feel?: string, ms?: number}>} script
 * @param {(i: number) => string} feelAt the feel of frame i
 */
function play(preset, script, feelAt) {
  const loadout = LOADOUT_PRESETS.find((p) => p.id === preset).loadout;
  const c = connectClient({ createGame, world, mapDef, loadout, settings: { aimFeel: feelAt(0), fov: 103 } });
  const rec = { sent: [], aim: [], pred: [], spread: [], server: [], serverEvents: [], shots: [], cam: [], lens: [], zoom: [], overlay: [], fired: [] };
  const send = c.link.net.send;
  c.link.net.send = (str) => {
    rec.sent.push(str);
    return send(str);
  };
  const emit = c.server.emit;
  c.server.emit = (ev) => {
    emit(ev);
    rec.serverEvents.push(structuredClone(ev));
  };
  c.h.events.on(EV.LOCAL_FIRE, (p) => rec.shots.push(structuredClone(p)));
  let lens = null;
  c.h.ctx.engine.setScopeLens = (amount, fov) => {
    lens = [amount, fov];
  };
  const cam = c.h.ctx.engine.camera;
  let i = 0;
  for (const step of script) {
    for (let k = 0; k < step.n; k++, i++) {
      c.h.settings.aimFeel = feelAt(i);
      c.h.input.buttons = step.buttons || 0;
      c.h.input.dx = step.dx || 0;
      c.h.input.dy = step.dy || 0;
      if (step.zoom && k === 0) c.game.stepScopeZoom(step.zoom);
      lens = null;
      c.frame(step.ms || TICK_MS);
      const view = c.game.getLocalView();
      rec.aim.push([view.yaw, view.pitch]);
      rec.pred.push(structuredClone(c.game.getLocalState()));
      rec.spread.push(c.game.getSpread());
      rec.server.push(structuredClone(c.server.players.get(1).state));
      rec.cam.push([cam.rotation.x, cam.rotation.y, cam.rotation.z, cam.fov, view.pitch]);
      rec.lens.push(lens);
      rec.zoom.push(c.game.getScopeZoom());
      rec.overlay.push(c.game.getScopeOverlay());
      rec.fired.push(rec.shots.length);
    }
  }
  rec.corrections = c.stats().corrections - c.joined.corrections;
  return rec;
}

const { ADS, FIRE } = BUTTON;
/** Frame lengths that do not divide the tick: the render frame and the fixed step drift apart. */
const MS = [TICK_MS, 11, 23, 16, 7];
const vary = (script) => script.flatMap((s) => (s.n > 4 && !s.ms ? Array.from({ length: s.n }, (_, k) => ({ ...s, n: 1, zoom: k === 0 ? s.zoom : 0, ms: MS[k % MS.length] })) : [s]));

/** KR-7: look at the hip, aim, a 10+ round aimed spray pulled down against the climb, a hip burst. */
const RIFLE = vary([
  { n: 20, dx: 3, dy: -1 },
  { n: 24, buttons: ADS, dx: 2 },
  { n: 15, buttons: ADS | FIRE },
  { n: 40, buttons: ADS | FIRE, dy: 3, dx: -1 },
  { n: 40, buttons: ADS },
  { n: 20 },
  { n: 30, buttons: FIRE, dx: -2, dy: 1 },
  { n: 50 },
]);
/** Longbow: look at the hip, scope in, step the zoom in and back, one round, the bolt, scope out, again. */
const SNIPER = vary([
  { n: 15, dx: 4, dy: 1 },
  { n: 40, buttons: ADS },
  { n: 1, buttons: ADS, zoom: 1 },
  { n: 10, buttons: ADS },
  { n: 1, buttons: ADS, zoom: -1 },
  { n: 5, buttons: ADS },
  { n: 3, buttons: ADS | FIRE },
  { n: 90, buttons: ADS },
  { n: 40 },
  { n: 10, dx: -3 },
  { n: 40, buttons: ADS },
  { n: 3, buttons: ADS | FIRE },
  { n: 30, buttons: ADS },
  { n: 30 },
]);

/** Everything that decides where a bullet goes and what it hits: equal in every bit. */
function assertSameHits(a, b, label) {
  assert.ok(a.shots.length > 0 && a.sent.length > 50, `${label}: the run fired and sent`);
  assert.deepStrictEqual(b.sent, a.sent, `${label}: the input messages, byte for byte`);
  assert.deepStrictEqual(b.aim, a.aim, `${label}: the view angles the cmds are built from`);
  assert.deepStrictEqual(b.pred, a.pred, `${label}: the predicted state (spread, bloom, ADS, recoil index, ammo, position)`);
  assert.deepStrictEqual(b.spread, a.spread, `${label}: the spread`);
  assert.deepStrictEqual(b.shots, a.shots, `${label}: every bullet (origin, directions, end points, impacts)`);
  assert.deepStrictEqual(b.server, a.server, `${label}: the server's state of the player`);
  assert.deepStrictEqual(b.serverEvents, a.serverEvents, `${label}: the server's fire events`);
  assert.equal(b.corrections, a.corrections, `${label}: the server agreed as often`);
}

test('identical bullets: an aimed KR-7 spray pulled down against the climb, and a hip burst', { skip: needSim }, () => {
  const a = play('assault', RIFLE, () => 'classic');
  const b = play('assault', RIFLE, () => 'steady');
  assert.ok(a.shots.filter((s) => s.ads).length >= 10, `at least 10 aimed rounds (${a.shots.filter((s) => s.ads).length})`);
  assert.ok(a.shots.filter((s) => !s.ads).length >= 5, 'and a hip burst');
  assertSameHits(a, b, 'KR-7');
  // ...and the camera is not the same: the aimed spray has no zoom jolt in Steady.
  const aimedFovs = (r) => r.cam.slice(70, 110).map((c) => c[3]);
  assert.ok(new Set(aimedFovs(a)).size > 1, 'Classic: the world FOV jolts with the rounds');
  assert.equal(new Set(aimedFovs(b)).size, 1, 'Steady: it holds');
  assert.notDeepStrictEqual(b.cam, a.cam);
});

test('identical bullets: Longbow scoped shots, zoom steps and scope-in / scope-out', { skip: needSim }, (t) => {
  const a = play('recon', SNIPER, () => 'classic');
  const b = play('recon', SNIPER, () => 'steady');
  assert.equal(a.shots.length, 2, 'two rounds');
  assert.ok(a.shots.every((s) => s.ads), 'both scoped');
  assertSameHits(a, b, 'Longbow');
  // What is drawn differs: the lens is 3.3x and comes up earlier.
  assert.ok(a.zoom.includes(8) && a.zoom.includes(10) && !a.zoom.includes(3.3));
  assert.ok(b.zoom.includes(3.3) && b.zoom.includes(7) && !b.zoom.includes(8));
  const firstLens = (r) => r.lens.findIndex((l) => l !== null);
  assert.ok(firstLens(b) >= 0 && firstLens(b) < firstLens(a), `Steady's lens is up earlier (${firstLens(b)} < ${firstLens(a)})`);
  // The lens is opaque in Steady by the time the rifle hides (getScopeOverlay > 0.5).
  for (let i = 0; i < b.lens.length; i++) if (b.overlay[i] > 0.5 && b.lens[i]) assert.equal(b.lens[i][0], 1, `frame ${i}`);
  // The jump of one scoped round, as a share of the lens picture's height (the default 103 degree
  // FOV): about 17% in Steady, 46% in Classic.
  const jump = (r) => {
    const at = r.fired.findIndex((n) => n > 0);
    let peak = 0;
    for (let i = at; i < at + 30; i++) peak = Math.max(peak, r.cam[i][0] - r.cam[at - 1][0]);
    return (peak * 180) / Math.PI / r.lens[at - 1][1];
  };
  const ja = jump(a);
  const jb = jump(b);
  t.diagnostic(`one scoped Longbow round moves the view ${(ja * 100).toFixed(1)}% of the lens height in Classic, ${(jb * 100).toFixed(1)}% in Steady`);
  assert.ok(ja > 0.4 && ja < 0.52, `Classic: ${(ja * 100).toFixed(1)}% of the lens`);
  assert.ok(jb > 0.14 && jb < 0.2, `Steady: ${(jb * 100).toFixed(1)}% of the lens`);
});

test('identical bullets: flipping the feel mid-burst and mid-scope changes nothing that is sent', { skip: needSim }, () => {
  const flip = (i) => (Math.floor(i / 7) % 2 ? 'steady' : 'classic');
  assertSameHits(play('assault', RIFLE, () => 'classic'), play('assault', RIFLE, flip), 'KR-7 flipped');
  assertSameHits(play('recon', SNIPER, () => 'classic'), play('recon', SNIPER, flip), 'Longbow flipped');
});

test('the one difference: through the Longbow lens the mouse turns the view by that lens (the zoom step), as every step does', { skip: needSim }, () => {
  const turn = (feel) => {
    const rec = play('recon', [{ n: 90, buttons: ADS }, { n: 1, buttons: ADS, dx: 10 }], () => feel);
    const n = rec.aim.length;
    return rec.aim[n - 1][0] - rec.aim[n - 2][0];
  };
  const hip = verticalFov(103);
  const lb = WEAPONS.longbow;
  const a = turn('classic');
  const b = turn('steady');
  assert.ok(Math.abs(a - -10 * lookScale(1, 1, hip, adsFov(hip, lb, 1, 8), 1)) < 1e-12, `Classic at 8x: ${a}`);
  assert.ok(Math.abs(b - -10 * lookScale(1, 1, hip, adsFov(hip, lb, 1, 3.3), 1)) < 1e-12, `Steady at 3.3x: ${b}`);
  const ratio = Math.tan((zoomedFov(hip, 3.3) * Math.PI) / 360) / Math.tan((zoomedFov(hip, 8) * Math.PI) / 360);
  assert.ok(Math.abs(b / a - ratio) < 1e-9, 'the picture under the crosshair moves at the same speed in both');
});
