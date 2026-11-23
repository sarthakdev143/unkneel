// Private dev harness of the knife's feel (CONTRACT 9.8): the whole first-person rig and the camera's
// feel run headless on the real simulation with a scripted player (driver.js), drawn at `hz` frames a
// second (several frames per fixed step, each with its own interpolation alpha, as a fast display
// draws them). Each frame logs the knife model's frame in camera space (the grip, the point of the
// blade), the swing clock as drawn (a hit-stop holds it back), the camera's offsets (cameraFeel.js:
// pitch, yaw, roll, right, up, FOV) and the player's position. knifeMetrics turns a trace into the
// numbers the smoothness check holds the knife to: the jerk of the blade, its speed toward the lens,
// what a hit adds to the camera. Production code never imports this file.

import * as THREE from 'three';
import { createWorld } from '../../../../shared/sim/world.js';
import { MapBuilder } from '../../../../shared/maps/builder.js';
import { DT } from '../../../../shared/constants.js';
import { EV } from '../../../../shared/events.js';
import { createViewmodel } from '../index.js';
import { createDriver } from './driver.js';
import { createCameraFeel } from '../../game/cameraFeel.js';
import { createMeleeFeel } from '../../game/meleeFeel.js';
import { KNIFE_TIP } from '../actions.js';
import { HIP_FOV } from '../tuning.js';
import { knifeStyle, setKnifeStyle, setOldKnife, setSlashStyles, newKnife, KNIFE_OLD } from '../../core/knifeStyle.js';
import { createOldKnife } from '../knifeOld.js';
import { SLASH_STYLES } from '../../game/knifeStyles.js';
import * as NEW_KNIFE from '../knifeArc.js';
import { setNewKnife } from '../../core/knifeStyle.js';

// The New knife's chunk, in at once (the viewmodel imports it as the page boots).
setNewKnife(NEW_KNIFE);

const DEG = 180 / Math.PI;

function pad() {
  const b = new MapBuilder({ id: 'knife_trace_pad', name: 'Pad', blurb: 'Flat pad for the knife trace.' });
  b.bounds([-20, -0.5, -20], [20, 12, 20]);
  b.ground('concrete');
  b.seal();
  return createWorld(b.finish({ minTeamSpawns: 0, minFfaSpawns: 0 }));
}

/**
 * Trace one driver script (knife_* in driver.js) through the rig and the camera.
 * @param {{script: string, seconds: number, hz?: number, enemy?: boolean, weapon?: string, style?: string, newAt?: number}} opts `enemy`: a body
 *   stands 1.3 m ahead, so the strike's own guess (meleeFeel.js) meets it, as the script's answer says;
 *   `style`: the knife animation (core/knifeStyle.js), the one on when not given
 * @returns {Array<object>} one record per drawn frame
 */
export function traceKnife(opts) {
  const before = knifeStyle();
  if (opts.style) setKnifeStyle(opts.style);
  // The Old knife's code, as Training's lab (or the viewmodel, for its fallback) hands it over.
  setOldKnife(createOldKnife);
  // Training's slash styles, as its lab hands them over.
  setSlashStyles(SLASH_STYLES);
  // `newAt`: the New knife's chunk is not in until that many seconds (Infinity: never), as on a slow link.
  if (opts.newAt !== undefined) setNewKnife(null);
  try {
    return traceRun(opts);
  } finally {
    setKnifeStyle(before);
    setNewKnife(NEW_KNIFE);
  }
}

function traceRun(opts) {
  const hz = opts.hz || 240;
  const per = Math.max(1, Math.round(hz / (1 / DT)));
  const viewCamera = new THREE.PerspectiveCamera(HIP_FOV, 16 / 9, 0.01, 10);
  const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.05, 1000);
  const weaponModels = {
    buildWeaponModel: () => null,
    buildEquipmentModel(id) {
      const g = new THREE.Group();
      g.name = `prop:${id}`;
      g.add(new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.02, 0.02), new THREE.MeshBasicMaterial()));
      return g;
    },
  };
  const world = pad();
  const ctx = { world, engine: { viewCamera, camera, viewScene: new THREE.Scene(), setViewLight() {} }, materials: null, weaponModels };
  const driver = createDriver(ctx, { weapon: opts.weapon || 'kr7', script: opts.script, pressAt: opts.pressAt, lead: opts.lead });
  const vm = createViewmodel();
  vm.init(driver.ctx);
  const rig = vm._dev.rig;
  const S = vm._dev.sample;

  // The camera's feel, kicked and nudged by the game's own melee feel (meleeFeel.js) on the same events.
  const feel = createCameraFeel();
  const views = opts.enemy ? [{ alive: true, enemy: true, flags: 0, x: 0, y: 0, z: -1.3 }] : [];
  const g = { ctx: { world }, remotes: { views }, rig: { feel, getMode: () => 'first' }, local: { hasEntity: () => true, cur: driver.state }, phase: 2 };
  const melee = createMeleeFeel(g);
  driver.ctx.events.on(EV.LOCAL_MELEE, (p) => {
    if (p.stage === 'start') melee.onStart(driver.state);
    else melee.onStrike(driver.state);
  });
  driver.ctx.events.on(EV.MELEE, (p) => melee.onConfirmed({ local: true, hit: p.hit, kind: p.kind }));
  const events = [];
  driver.ctx.events.on(EV.LOCAL_MELEE, (p) => events.push({ t: driver.time, type: p.stage, hit: p.hit, kind: p.kind }));
  driver.ctx.events.on(EV.MELEE, (p) => events.push({ t: driver.time, type: 'answer', hit: p.hit, kill: p.kill, kind: p.kind }));
  const feelIn = { speed: 0, strafe: 0, onGround: true, sprinting: false, sliding: false, crouchT: 0, ads: 0 };

  const frames = [];
  const switched = new Set();
  const tip = new THREE.Vector3();
  const seg = new THREE.Vector3();
  const near = new THREE.Vector3();
  const fi = { alpha: 1, time: 0 };
  driver.stepTo(opts.seconds, () => {
    for (let k = 1; k <= per; k++) {
      const dt = DT / per;
      if (opts.newAt !== undefined && !newKnife() && driver.time - DT + (k * DT) / per >= opts.newAt) setNewKnife(NEW_KNIFE);
      // `styleAt`: [[seconds, style], ...] Training's K at those moments (the view takes it over by its own rule).
      for (const [at, st] of opts.styleAt || []) if (driver.time - DT + (k * DT) / per >= at && !switched.has(at)) {
        switched.add(at);
        setKnifeStyle(st);
      }
      fi.alpha = k / per;
      fi.time = driver.time - DT + (k * DT) / per;
      vm.update(dt, fi);
      const f = feel.update(dt, fi.time, feelIn);
      const knife = rig.children.find((c) => c.name === 'prop:knife');
      const shown = !!(knife && knife.visible && rig.visible);
      if (shown) tip.fromArray(KNIFE_TIP).applyQuaternion(knife.quaternion).add(knife.position);
      // The right forearm as the rig drew it (the arm solver's wrist and elbow): its nearest point to the eye.
      let forearm = null;
      if (shown) {
        const wrist = rig.getObjectByName('arm0:1').position;
        seg.copy(rig.getObjectByName('arm0:0').position).sub(wrist);
        const u = Math.max(0, Math.min(1, -wrist.dot(seg) / Math.max(1e-9, seg.lengthSq())));
        forearm = near.copy(wrist).addScaledVector(seg, u).length();
      }
      frames.push({
        t: fi.time,
        shown,
        act: S.act,
        kind: S.meleeKind,
        side: S.side,
        meleeT: S.meleeT,
        finT: S.finT,
        grip: shown ? [knife.position.x, knife.position.y, knife.position.z] : null,
        quat: shown ? [knife.quaternion.x, knife.quaternion.y, knife.quaternion.z, knife.quaternion.w] : null,
        tip: shown ? [tip.x, tip.y, tip.z] : null,
        forearm,
        /** This frame drew the Old knife (Training's K, or the fallback while the New one is not in). */
        old: !!S.oldKnife,
        fromFinish: S.fromFinish,
        restT: S.arcRestT,
        turn: S.gripTurn,
        style: S.slashStyle,
        cam: { pitch: f.pitch * DEG, yaw: f.yaw * DEG, roll: f.roll * DEG, right: f.right, up: f.up, fovMul: f.fovMul },
        player: [driver.state.x, driver.state.y, driver.state.z],
      });
    }
  });
  vm.dispose();
  return { hz: per / DT, frames, events };
}

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = (v) => Math.hypot(v[0], v[1], v[2]);

/** Where a camera-space point is on the screen of the first-person camera: NDC x, y (16:9). */
function ndc(p) {
  const f = 1 / Math.tan((HIP_FOV * Math.PI) / 360);
  const z = -p[2];
  return [(f / (16 / 9)) * (p[0] / z), f * (p[1] / z)];
}

/**
 * The numbers of a trace (camera space, metres and seconds), over the frames in [from, to):
 * - per point (`grip`, `tip`): the largest speed, acceleration and jerk (finite differences at the
 *   trace's rate: a jump of the velocity reads as a jerk that grows with the rate squared, a smooth
 *   curve's converges), when the jerk peaks, the largest jump of the velocity from one frame to the
 *   next (`dv`: a smooth curve's goes to 0 as the rate goes up, a step's stays), the fastest the
 *   point comes toward the lens (+Z, `toward`) and goes away from it (`away`), how far its depth
 *   ranges, the fastest it heads for the middle of the screen (NDC units a second), the path it
 *   travels across the view (X, Y) against along it (Z), and the largest jump on the screen from one
 *   frame to the next of a 40 Hz display (`screen40`, NDC units: 2 is the width of the screen);
 * - the camera: the largest turn of its offsets (degrees), their angular speed and acceleration;
 * - the right forearm as the rig drew it (blends included): the nearest it comes to the eye;
 * - the drawn swing clock: the slowest and fastest it runs against the sim's, and the largest
 *   change of that rate between two frames (a snap).
 * @param {{hz: number, frames: Array<any>}} trace
 */
export function knifeMetrics(trace, from = -Infinity, to = Infinity) {
  const h = 1 / trace.hz;
  const fr = trace.frames.filter((f) => f.t >= from && f.t < to);
  const out = { frames: fr.length };
  for (const key of ['grip', 'tip']) {
    let vmax = 0;
    let amax = 0;
    let jmax = 0;
    let jAt = 0;
    let toward = 0;
    let towardAt = 0;
    let centre = 0;
    let across = 0;
    let depth = 0;
    let dv = 0;
    let away = 0;
    let zmin = Infinity;
    let zmax = -Infinity;
    for (let i = 0; i + 2 < fr.length; i++) {
      const a = fr[i][key];
      const b = fr[i + 1][key];
      const c = fr[i + 2][key];
      if (!a || !b || !c) continue;
      dv = Math.max(dv, Math.hypot(c[0] - 2 * b[0] + a[0], c[1] - 2 * b[1] + a[1], c[2] - 2 * b[2] + a[2]) / h);
      zmin = Math.min(zmin, b[2]);
      zmax = Math.max(zmax, b[2]);
    }
    for (let i = 1; i + 2 < fr.length; i++) {
      const a = fr[i - 1][key];
      const b = fr[i][key];
      const c = fr[i + 1][key];
      const d = fr[i + 2][key];
      if (!a || !b || !c || !d) continue;
      const v = len(sub(c, a)) / (2 * h);
      const acc = Math.hypot(c[0] - 2 * b[0] + a[0], c[1] - 2 * b[1] + a[1], c[2] - 2 * b[2] + a[2]) / (h * h);
      const j = Math.hypot(d[0] - 3 * c[0] + 3 * b[0] - a[0], d[1] - 3 * c[1] + 3 * b[1] - a[1], d[2] - 3 * c[2] + 3 * b[2] - a[2]) / (h * h * h);
      const vz = (c[2] - a[2]) / (2 * h);
      if (v > vmax) vmax = v;
      if (acc > amax) amax = acc;
      if (j > jmax) {
        jmax = j;
        jAt = fr[i].t;
      }
      if (vz > toward) {
        toward = vz;
        towardAt = fr[i].t;
      }
      if (-vz > away) away = -vz;
      const na = ndc(a);
      const nc = ndc(c);
      const radial = (Math.hypot(nc[0], nc[1]) - Math.hypot(na[0], na[1])) / (2 * h);
      if (-radial > centre) centre = -radial;
      across += Math.hypot(c[0] - b[0], c[1] - b[1]);
      depth += Math.abs(c[2] - b[2]);
    }
    // A 40 Hz display: every (hz / 40)th frame.
    const step = Math.max(1, Math.round(trace.hz / 40));
    let screen40 = 0;
    for (let i = step; i < fr.length; i += step) {
      const a = fr[i - step][key];
      const b = fr[i][key];
      if (!a || !b) continue;
      const na = ndc(a);
      const nb = ndc(b);
      screen40 = Math.max(screen40, Math.hypot(nb[0] - na[0], nb[1] - na[1]));
    }
    out[key] = { vmax, amax, jmax, jAt, dv, toward, towardAt, away, depthRange: zmax - zmin, centre, across, depth, screen40 };
  }
  let camMax = 0;
  let camPitch = 0;
  let camW = 0;
  let camA = 0;
  const ang = (f) => [f.cam.pitch, f.cam.yaw, f.cam.roll];
  for (let i = 1; i + 1 < fr.length; i++) {
    const a = ang(fr[i - 1]);
    const b = ang(fr[i]);
    const c = ang(fr[i + 1]);
    camMax = Math.max(camMax, len(b));
    camPitch = Math.max(camPitch, Math.abs(b[0]));
    camW = Math.max(camW, len(sub(c, a)) / (2 * h));
    camA = Math.max(camA, Math.hypot(c[0] - 2 * b[0] + a[0], c[1] - 2 * b[1] + a[1], c[2] - 2 * b[2] + a[2]) / (h * h));
  }
  out.camera = { maxDeg: camMax, maxPitchDeg: camPitch, maxDegPerS: camW, maxDegPerS2: camA };
  // The right forearm, as drawn: the nearest it comes to the eye (metres).
  out.forearmMin = fr.reduce((m, f) => (f.forearm != null && f.forearm < m ? f.forearm : m), Infinity);
  // The drawn swing clock: d(meleeT)/dt while a swing runs.
  let rmin = Infinity;
  let rmax = -Infinity;
  let snap = 0;
  let prevRate = NaN;
  for (let i = 1; i < fr.length; i++) {
    const a = fr[i - 1];
    const b = fr[i];
    if (a.meleeT <= 0 || b.meleeT < 0 || b.meleeT < a.meleeT - 1e-9 || a.kind !== b.kind) {
      prevRate = NaN;
      continue;
    }
    const rate = (b.meleeT - a.meleeT) / h;
    rmin = Math.min(rmin, rate);
    rmax = Math.max(rmax, rate);
    if (Number.isFinite(prevRate)) snap = Math.max(snap, Math.abs(rate - prevRate));
    prevRate = rate;
  }
  out.clock = { minRate: Number.isFinite(rmin) ? rmin : 1, maxRate: Number.isFinite(rmax) ? rmax : 1, maxRateStep: snap };
  return out;
}

/**
 * What a hit adds to the camera: the largest difference of its offsets (degrees, and metres of
 * position) between a trace whose strikes land and the same script at nothing, frame by frame.
 */
export function cameraOnHit(hitTrace, airTrace) {
  let deg = 0;
  let pitch = 0;
  let metres = 0;
  const n = Math.min(hitTrace.frames.length, airTrace.frames.length);
  for (let i = 0; i < n; i++) {
    const a = hitTrace.frames[i].cam;
    const b = airTrace.frames[i].cam;
    deg = Math.max(deg, Math.hypot(a.pitch - b.pitch, a.yaw - b.yaw, a.roll - b.roll));
    pitch = Math.max(pitch, Math.abs(a.pitch - b.pitch));
    metres = Math.max(metres, Math.hypot(a.right - b.right, a.up - b.up));
  }
  return { deg, pitch, metres };
}
