#!/usr/bin/env node
// Do the bots' bodies fold, twist or wrap? The real client animator (createSoldier) driven two ways,
// every frame measured by client/src/models/character/dev/poseCheck.js:
//
//   --replay=a.json,b.json  what a client receives: the snapshot frames tools/bot-motion.mjs --capture
//                           saved from an all-bot match, through the client's own decode and
//                           interpolation (createInterpolation, with a link latency and jitter), the
//                           events turned into the animator calls the entities module makes (fire,
//                           reload, melee, throw, flinch, death into a corpse, respawn), the lifecycle of
//                           remotePlayers.js (reset on reappearing, the half-rate pose beyond 45 m), and
//                           the feet probing the map's real collision world.
//   --synthetic             random sequences of every state and transition (stances, speeds, turns,
//                           snaps, lean, pitch, gestures, deaths), --seconds per sequence.
//
//   node tools/pose-sanity.mjs --replay=.shots/capture/drydock-1.json [--fps=60] [--latency=40] [--jitter=10]
//   node tools/pose-sanity.mjs --synthetic [--soldiers=40] [--seconds=60] [--seed=1]
//   [--list] [--json=out.json] [--examples=12]
//
// Output: per measure, the frames past its limit (living soldiers and corpses apart), the episodes
// (runs of such frames), the worst value and what the soldier was doing at its worst moments.
import { readFileSync, writeFileSync } from 'node:fs';
import * as THREE from 'three';
import { PFLAG, MOVE, TEAM, MELEE_KIND } from '../shared/constants.js';
import { WEAPON_IDS, WEAPONS, EQUIPMENT_IDS } from '../shared/weapons.js';
import { decode, S2C, createSnapshotReader } from '../shared/protocol.js';
import { mulberry32 } from '../shared/math.js';
import { createSoldier } from '../client/src/models/character/soldier.js';
import { createKitMaterials } from '../client/src/models/character/kitMaterial.js';
import { createWeaponRack } from '../client/src/models/character/weaponRack.js';
import { measure, createRecord, createPrev, violations, LIMITS } from '../client/src/models/character/dev/poseCheck.js';
import { createInterpolation } from '../client/src/game/interp.js';
import { Pose } from '../client/src/models/character/pose.js';
import { BONE_COUNT } from '../client/src/models/character/rig.js';
import { posesPng, jointsOf } from './lib/stickfig.mjs';

const flags = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => {
  const i = a.indexOf('=');
  return i === -1 ? [a.slice(2), true] : [a.slice(2, i), a.slice(i + 1)];
}));
const SEED = Number(flags.seed || 1);
// die() draws its variant from Math.random: seeded, so a finding can be replayed.
Math.random = mulberry32(SEED * 7919 + 13);
const EXAMPLES = Number(flags.examples || 12);

// --real: the game's own weapon models (their sight and grip anchors), as in the browser; else stand-ins.
const realModels = flags.real
  ? await (async () => {
      const mod = await import('../client/src/models/weapons/index.js');
      const models = mod.createWeaponModels({ prewarm: false });
      await models.init({ materials: null, debug: { reportError() {} } });
      return models;
    })()
  : null;
const env = { ctx: null, materials: createKitMaterials(null), weapons: createWeaponRack(realModels ? { weaponModels: realModels } : null) };
const MEASURES = ['nan', ...Object.keys(LIMITS)];

function createTally() {
  const t = { frames: 0, corpseFrames: 0, live: {}, dead: {}, worst: {}, examples: [] };
  for (const k of MEASURES) {
    t.live[k] = { frames: 0, episodes: 0, max: 0 };
    t.dead[k] = { frames: 0, episodes: 0, max: 0 };
  }
  return t;
}

/** One soldier's measuring state: the last frame's joints and which measures were already over. */
function createWatch() {
  return { prev: createPrev(), over: new Set(), rec: createRecord() };
}

function describe(animator, view) {
  const S = animator.state;
  const f = S.flags;
  const names = [];
  for (const [k, v] of Object.entries(PFLAG)) if (f & v && k !== 'ALIVE') names.push(k.toLowerCase());
  return {
    flags: names.join(','), speed: +S.speed.toFixed(2), dyawRate: +((S.dyaw / Math.max(1e-3, animator.lastDt || 1 / 60))).toFixed(1), pitch: +S.pitch.toFixed(2), lean: +S.lean.toFixed(2),
    crouch: +S.crouch.toFixed(2), slide: +S.slide.toFixed(2), air: +S.air.toFixed(2), sprint: +S.sprint.toFixed(2), gait: animator.loco.gait, kneel: +animator.loco.kneel.toFixed(2),
    hipYaw: +animator.loco.hipYaw.toFixed(2), footYaw: animator.loco.feet.map((ft) => +ft.yaw.toFixed(2)), planted: animator.loco.feet.map((ft) => ft.planted),
    weapon: view?.weaponId, dead: animator.dead, deathT: animator.dead ? +animator.death.t.toFixed(2) : undefined, variant: animator.dead ? animator.death.variant : undefined,
  };
}

/** The pose as drawn: forward kinematics from the local rotations the bones get (a death blend leaves mp unblended). */
const drawn = new Pose();
function drawnPose(pose) {
  for (let i = 0; i < BONE_COUNT; i++) drawn.lq[i].copy(pose.lq[i]);
  drawn.pelvis.copy(pose.pelvis);
  drawn.fkRange(0, BONE_COUNT - 1);
  return drawn;
}

/** Measure one soldier's pose this frame into the tally. */
function check(tally, watch, animator, dt, label, view) {
  const rec = createRecord();
  const pose = drawnPose(animator.pose);
  measure(pose, rec, { prev: watch.prev, dt, dead: animator.dead });
  const dead = animator.dead;
  if (dead) tally.corpseFrames++;
  else tally.frames++;
  const bucket = dead ? tally.dead : tally.live;
  const bad = violations(rec);
  const now = new Set();
  for (const [k, v, where] of bad) {
    // The first frames of a death blend from the living pose: its own measure (jump) is the blend's business.
    now.add(k);
    const b = bucket[k];
    b.frames++;
    if (!watch.over.has(k)) b.episodes++;
    if (v > b.max) b.max = v;
    const key = `${dead ? 'dead' : 'live'}:${k}`;
    const w = tally.worst[key] || (tally.worst[key] = []);
    if (w.length < EXAMPLES || v > w[w.length - 1].value) {
      w.push({ value: +v.toFixed(3), where, label, ...describe(animator, view), J: jointsOf(pose).map((p) => p.map((n) => +n.toFixed(3))) });
      w.sort((a, b2) => b2.value - a.value);
      if (w.length > EXAMPLES) w.length = EXAMPLES;
    }
  }
  for (const k of MEASURES) {
    const v = k === 'nan' ? rec.nan : rec[k];
    if (v > bucket[k].max && !now.has(k)) bucket[k].max = Math.max(bucket[k].max, v);
  }
  watch.over = now;
  if (flags.diag && !dead) diag(animator, rec, dt);
  return bad;
}

/** --diag: living frames binned by what the legs are doing, with how often each measure is over its limit. */
const DIAG = new Map();
function diag(animator, rec, dt) {
  const S = animator.state;
  const L = animator.loco;
  const rate = Math.abs(S.dyaw) / Math.max(1e-3, dt);
  const travel = S.speed > 0.5 ? Math.abs(Math.atan2(S.mvx, -S.mvz)) * 57.3 : -1;
  const key = [
    S.speed < 0.5 ? 'still' : L.gait ? 'gait' : 'steps',
    rate < 1 ? 'turn<1' : rate < 3 ? 'turn1-3' : rate < 6 ? 'turn3-6' : 'turn6+',
    travel < 0 ? '-' : travel < 30 ? 'fwd' : travel < 75 ? 'diag' : travel < 115 ? 'side' : travel < 150 ? 'diagback' : 'back',
    L.back ? 'B' : 'F',
  ].join(' ');
  let d = DIAG.get(key);
  if (!d) DIAG.set(key, (d = { frames: 0, legCross: 0, legCross2: 0, footHip: 0, kneeTwist: 0, spineTwist: 0, boneTwist: 0, jump: 0, armTorso: 0 }));
  d.frames++;
  if (rec.legCross > LIMITS.legCross) d.legCross++;
  if (rec.legCross > 0.25) d.legCross2++;
  for (const k of ['footHip', 'kneeTwist', 'spineTwist', 'boneTwist', 'jump', 'armTorso']) if (rec[k] > LIMITS[k]) d[k]++;
}
function diagReport() {
  const rows = [...DIAG.entries()].sort((a, b) => b[1].frames - a[1].frames);
  console.log('\nstate (motion, turn rad/s, travel vs facing, back)   frames   legCross>0.06  >0.25   footHip  kneeTwist  spineTwist  boneTwist  jump  armTorso');
  for (const [k, d] of rows) {
    const p = (n) => (n ? ((100 * n) / d.frames).toFixed(1) + '%' : '-').padStart(9);
    console.log(k.padEnd(48) + String(d.frames).padStart(8) + p(d.legCross) + p(d.legCross2) + p(d.footHip) + p(d.kneeTwist) + p(d.spineTwist) + p(d.boneTwist) + p(d.jump) + p(d.armTorso));
  }
}

// ------------------------------------------------------------------------------------- synthetic
function synthetic() {
  const soldiers = Number(flags.soldiers || 40);
  const seconds = Number(flags.seconds || 60);
  const fpsList = String(flags.fps || '60,144,30').split(',').map(Number);
  const tally = createTally();
  const rnd = mulberry32(SEED);
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const guns = WEAPON_IDS.filter((id) => WEAPONS[id]);
  for (let n = 0; n < soldiers; n++) {
    const fps = fpsList[n % fpsList.length];
    const dt = 1 / fps;
    const weaponId = pick(guns);
    const s = createSoldier(env, { team: n & 1 ? TEAM.ALPHA : TEAM.BRAVO, weaponId });
    const a = s.animator;
    const watch = createWatch();
    const view = { x: 0, y: 0, z: 0, yaw: rnd() * 6.28 - 3.14, pitch: 0, vx: 0, vy: 0, vz: 0, flags: PFLAG.ALIVE | PFLAG.ON_GROUND, weaponId, lean: 0 };
    let seg = 0;
    let fwd = 0;
    let side = 0;
    let wantF = 0;
    let wantS = 0;
    let turn = 0;
    let stance = 0;
    let wantPitch = 0;
    let wantLean = 0;
    let air = -1;
    let deadFor = -1;
    let label = '';
    const frames = Math.round(seconds * fps);
    for (let i = 0; i < frames; i++) {
      const t = i * dt;
      if (deadFor >= 0) {
        deadFor += dt;
        a.update(dt);
        check(tally, watch, a, dt, label, view);
        if (deadFor > 3.5) {
          deadFor = -1;
          a.reset();
          watch.prev[0] = NaN;
        }
        continue;
      }
      if (t >= seg) {
        seg = t + 0.15 + rnd() * 1.4;
        const move = pick(['still', 'still', 'fwd', 'back', 'strafeL', 'strafeR', 'diag', 'diagBack', 'sprint']);
        const speed = move === 'sprint' ? MOVE.SPRINT_SPEED : MOVE.WALK_SPEED * (0.3 + 0.7 * rnd());
        wantF = { still: 0, fwd: speed, back: -speed * 0.85, strafeL: 0, strafeR: 0, diag: speed * 0.7, diagBack: -speed * 0.6, sprint: speed }[move];
        wantS = { still: 0, fwd: 0, back: 0, strafeL: -speed * 0.92, strafeR: speed * 0.92, diag: speed * 0.7 * (rnd() < 0.5 ? -1 : 1), diagBack: speed * 0.6 * (rnd() < 0.5 ? -1 : 1), sprint: 0 }[move];
        turn = pick([0, 0, 0, 1, -1, 3, -3, 6, -6, 10, -10]);
        if (rnd() < 0.08) view.yaw += (rnd() < 0.5 ? -1 : 1) * (Math.PI * (0.5 + rnd()));
        stance = move === 'sprint' ? (rnd() < 0.2 ? 3 : 2) : pick([0, 0, 0, 1, 1, 4]);
        wantPitch = (rnd() - 0.5) * 2.2;
        wantLean = rnd() < 0.15 ? pick([-1, 1]) : 0;
        if (rnd() < 0.12 && stance !== 3) air = 0;
        label = `${move}${turn ? ` turn ${turn}` : ''} stance ${['stand', 'crouch', 'sprint', 'slide', 'ads'][stance]}`;
        if (rnd() < 0.15) a.fire();
        if (rnd() < 0.08) a.reload(rnd() < 0.5);
        if (rnd() < 0.05) a.melee(pick([MELEE_KIND.QUICK, MELEE_KIND.SLASH, MELEE_KIND.STAB]));
        if (rnd() < 0.04) a.throwEquip(pick(EQUIPMENT_IDS));
        if (rnd() < 0.05) a.flinch(rnd() - 0.5, rnd() - 0.5);
        if (rnd() < 0.04) view.weaponId = pick([...guns, 'knife']);
        if (rnd() < 0.03) {
          a.die(rnd() - 0.5, rnd() - 0.5, rnd() < 0.3);
          deadFor = 0;
          label = `death from ${label}`;
          continue;
        }
      }
      const k = Math.min(1, dt * 10);
      fwd += (wantF - fwd) * k;
      side += (wantS - side) * k;
      view.yaw += turn * dt;
      view.pitch += (wantPitch - view.pitch) * k;
      view.lean += Math.max(-dt / 0.16, Math.min(dt / 0.16, wantLean - view.lean));
      const c = Math.cos(view.yaw);
      const sn = Math.sin(view.yaw);
      view.vx = side * c - fwd * sn;
      view.vz = -side * sn - fwd * c;
      view.x += view.vx * dt;
      view.z += view.vz * dt;
      let f = PFLAG.ALIVE | PFLAG.ON_GROUND;
      if (stance === 1) f |= PFLAG.CROUCHED;
      if (stance === 2) f |= PFLAG.SPRINTING;
      if (stance === 3) f |= PFLAG.SLIDING | PFLAG.CROUCHED;
      if (stance === 4) f |= PFLAG.ADS;
      view.vy = 0;
      view.y = 0;
      if (air >= 0) {
        air += dt;
        const tAir = (2 * MOVE.JUMP_VELOCITY) / MOVE.GRAVITY;
        if (air < tAir) {
          f &= ~PFLAG.ON_GROUND;
          view.vy = MOVE.JUMP_VELOCITY - MOVE.GRAVITY * air;
          view.y = MOVE.JUMP_VELOCITY * air - 0.5 * MOVE.GRAVITY * air * air;
        } else air = -1;
      }
      view.flags = f;
      a.setPose(view);
      a.lastDt = dt;
      a.update(dt);
      check(tally, watch, a, dt, `${label} @${fps}fps`, view);
    }
    s.dispose();
  }
  return tally;
}

// ---------------------------------------------------------------------------------------- replay
async function replay(file) {
  const cap = JSON.parse(readFileSync(file, 'utf8'));
  const fps = Number(flags.fps || 60);
  const latency = Number(flags.latency ?? 40);
  const jitter = Number(flags.jitter ?? 10);
  const hitchEvery = Number(flags.hitch || 0);
  const tally = createTally();
  const rnd = mulberry32(SEED + 101);
  // The map's collision world: the feet probe real stairs and kerbs.
  let world = null;
  try {
    const { initMaps, loadMap } = await import('../shared/maps/index.js');
    const { createWorld } = await import('../shared/sim/world.js');
    await initMaps({ build: true });
    world = createWorld(await loadMap(cap.map));
  } catch (err) {
    console.log(`(no collision world: ${err.message})`);
  }
  const ctx = { world };
  const local = { ctx, materials: env.materials, weapons: env.weapons };
  const you = cap.you;
  const team = (id) => (id % 2 === 1 ? TEAM.ALPHA : TEAM.BRAVO);
  const interp = createInterpolation({ isEnemy: (id) => team(id) !== team(you), getPlayerInfo: (id) => ({ name: `p${id}`, team: team(id), isBot: true }) });
  const snaps = [];
  const reader = createSnapshotReader();
  for (const raw of cap.frames) {
    // A text frame, or a binary snapshot kept as base64 (tools/bot-motion.mjs --capture).
    const msg = decode(typeof raw === 'string' ? raw : Buffer.from(raw.b64, 'base64'), reader);
    if (msg && msg.t === S2C.SNAPSHOT) snaps.push(msg.snap);
  }
  if (snaps.length === 0) throw new Error(`${file}: no snapshots`);
  // Arrival times: the link's latency plus jitter, never out of order (the transport is ordered).
  const arrive = [];
  let last = 0;
  for (const s of snaps) {
    last = Math.max(last, s.time + latency + (rnd() - 0.5) * 2 * jitter);
    arrive.push(last);
  }
  /** @type {Map<number, {soldier: any, shown: boolean, watch: any, owed: number}>} */
  const entries = new Map();
  /** @type {{soldier: any, watch: any, age: number, id: number}[]} */
  const corpses = [];
  const dtBase = 1 / fps;
  let now = snaps[0].time;
  let next = 0;
  let frame = 0;
  let cam = { x: 0, y: 0, z: 0 };
  const end = snaps[snaps.length - 1].time;
  const entryOf = (id) => {
    let e = entries.get(id);
    if (!e) {
      e = { soldier: null, shown: false, watch: createWatch(), owed: 0 };
      entries.set(id, e);
    }
    return e;
  };
  while (now < end) {
    let dt = dtBase * (1 + (rnd() - 0.5) * 0.1);
    if (hitchEvery > 0 && frame % hitchEvery === hitchEvery - 1) dt = 0.1;
    now += dt * 1000;
    frame++;
    while (next < snaps.length && arrive[next] <= now) {
      const snap = snaps[next];
      interp.push(snap, arrive[next]);
      if (snap.self) cam = { x: snap.self.x, y: snap.self.y + 1.6, z: snap.self.z };
      for (const ev of snap.events) {
        if (ev.type === 'kill') {
          interp.markDead(ev.victim);
          if (ev.victim === you) continue;
          const e = entries.get(ev.victim);
          if (e && e.soldier) {
            // PLAYER_DIED: the soldier becomes the corpse (entities/index.js, corpses.js).
            const s = e.soldier;
            if (!e.shown) {
              const v = interp.get(ev.victim);
              if (v) {
                s.animator.setPose(v);
                s.animator.reset();
              }
            }
            e.soldier = null;
            e.shown = false;
            let dx = ev.dx || 0;
            let dz = ev.dz || 0;
            const len = Math.hypot(dx, dz);
            if (len < 1e-4) {
              dx = Math.sin(s.object.rotation.y);
              dz = Math.cos(s.object.rotation.y);
            }
            s.animator.die(dx, dz, !!ev.headshot);
            if (world) {
              const p = s.object.position;
              s.animator.setGround(p.y, 0);
            }
            corpses.push({ soldier: s, watch: e.watch, age: 0, id: ev.victim });
            e.watch = createWatch();
          }
        } else if (ev.type === 'spawn') {
          if (ev.id === you) continue;
          interp.markSpawn(ev.id, snap.time, ev.x, ev.y, ev.z);
          const e = entryOf(ev.id);
          e.shown = false;
          if (e.soldier) {
            e.soldier.object.visible = false;
            e.soldier.animator.setWeapon(WEAPON_IDS[ev.w0] || WEAPON_IDS[0]);
          }
        } else if (ev.type === 'fire') {
          if (ev.id !== you) entries.get(ev.id)?.soldier?.animator.fire();
        } else if (ev.type === 'reload') {
          if (ev.id !== you) entries.get(ev.id)?.soldier?.animator.reload(!!ev.empty);
        } else if (ev.type === 'melee') {
          if (ev.id !== you) entries.get(ev.id)?.soldier?.animator.melee(ev.kind);
        } else if (ev.type === 'throw') {
          if (ev.id !== you) entries.get(ev.id)?.soldier?.animator.throwEquip(EQUIPMENT_IDS[ev.kind] || 'frag');
        } else if (ev.type === 'hit') {
          if (!ev.fatal && ev.victim !== you) entries.get(ev.victim)?.soldier?.animator.flinch(ev.x - ev.sx, ev.z - ev.sz);
        }
      }
      next++;
    }
    const renderTime = now - interp.updateDelay(dt);
    const views = interp.update(renderTime, dt);
    for (const view of views) {
      if (view.id === you) continue;
      const e = entryOf(view.id);
      if (!view.alive) {
        e.shown = false;
        continue;
      }
      if (!e.soldier) {
        e.soldier = createSoldier(local, { team: view.team, weaponId: view.weaponId });
        e.shown = false;
      }
      const a = e.soldier.animator;
      const dist = Math.hypot(view.x - cam.x, view.y + 1 - cam.y, view.z - cam.z);
      a.setPose(view);
      if (!e.shown) {
        a.reset();
        e.owed = 0;
        e.watch.prev[0] = NaN;
      }
      let step = dt;
      if (dist >= 45 && e.shown && ((frame + view.id) & 1) !== 0) {
        e.owed += dt;
        e.shown = true;
        continue;
      } else if (e.owed > 0) {
        step = dt + e.owed;
        e.owed = 0;
      }
      a.lastDt = step;
      a.update(step);
      e.shown = true;
      check(tally, e.watch, a, step, `${cap.map}#${cap.seed} p${view.id} t=${((now - snaps[0].time) / 1000).toFixed(2)}s`, view);
    }
    for (let i = corpses.length - 1; i >= 0; i--) {
      const c = corpses[i];
      c.age += dt;
      c.soldier.animator.update(dt);
      check(tally, c.watch, c.soldier.animator, dt, `${cap.map}#${cap.seed} corpse p${c.id} age ${c.age.toFixed(2)}s`, null);
      if (c.age > c.soldier.animator.death.duration + 0.6) {
        c.soldier.dispose();
        corpses.splice(i, 1);
      }
    }
  }
  for (const e of entries.values()) e.soldier?.dispose();
  for (const c of corpses) c.soldier.dispose();
  return tally;
}

function merge(into, t) {
  into.frames += t.frames;
  into.corpseFrames += t.corpseFrames;
  for (const side of ['live', 'dead']) {
    for (const k of MEASURES) {
      into[side][k].frames += t[side][k].frames;
      into[side][k].episodes += t[side][k].episodes;
      into[side][k].max = Math.max(into[side][k].max, t[side][k].max);
    }
  }
  for (const [k, list] of Object.entries(t.worst)) {
    const w = into.worst[k] || (into.worst[k] = []);
    w.push(...list);
    w.sort((a, b) => b.value - a.value);
    if (w.length > EXAMPLES) w.length = EXAMPLES;
  }
  return into;
}

function report(t, title) {
  console.log(`\n${title}: ${t.frames} living soldier-frames, ${t.corpseFrames} corpse-frames`);
  console.log('measure        limit    living: frames  episodes  per 1000   max      corpses: frames  episodes  max');
  for (const k of MEASURES) {
    const l = t.live[k];
    const d = t.dead[k];
    const lim = k === 'nan' ? 0 : LIMITS[k];
    console.log(`${k.padEnd(13)} ${String(lim).padStart(6)}   ${String(l.frames).padStart(14)}  ${String(l.episodes).padStart(8)}  ${((1000 * l.frames) / Math.max(1, t.frames)).toFixed(2).padStart(8)}  ${l.max.toFixed(2).padStart(7)}   ${String(d.frames).padStart(14)}  ${String(d.episodes).padStart(8)}  ${d.max.toFixed(2).padStart(6)}`);
  }
  if (flags.list) {
    for (const [k, list] of Object.entries(t.worst)) {
      console.log(`\n  worst ${k}:`);
      for (const e of list) console.log(`    ${JSON.stringify({ ...e, J: undefined })}`);
    }
  }
}

const total = createTally();
if (flags.synthetic) {
  const t = synthetic();
  report(t, `synthetic (seed ${SEED})`);
  merge(total, t);
}
if (flags.replay) {
  for (const file of String(flags.replay).split(',')) {
    const t = await replay(file);
    report(t, `replay ${file}`);
    merge(total, t);
  }
  if (String(flags.replay).includes(',')) report(total, 'all replays');
}
if (flags.json) writeFileSync(String(flags.json), JSON.stringify(total, null, 1));
if (flags.diag) diagReport();
if (flags.png) {
  const { mkdirSync } = await import('node:fs');
  mkdirSync(String(flags.png), { recursive: true });
  for (const [k, list] of Object.entries(total.worst)) {
    // Distinct moments: the worst frame of each soldier-moment label prefix.
    const seen = new Set();
    const picks = [];
    for (const e of list) {
      const key = e.label.replace(/t=([0-9]+)\.[0-9]+s/, 't=$1');
      if (seen.has(key)) continue;
      seen.add(key);
      picks.push(e);
      if (picks.length >= 6) break;
    }
    posesPng(`${flags.png}/${k.replace(':', '-')}.png`, picks.map((e) => e.J));
    writeFileSync(`${flags.png}/${k.replace(':', '-')}.txt`, picks.map((e, i) => `${i}: ${JSON.stringify({ ...e, J: undefined })}`).join('\n'));
  }
}
