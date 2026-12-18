// Offline-vs-server parity pins (Training / ?offline=1, CONTRACT 9.3 "Offline sessions"):
// the four places where the client's own authority deliberately or accidentally differs
// from the server's rules. Each test asserts today's behaviour and cites the lines that
// cause the divergence; no production code is changed here.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createGame } from '../client/src/game/index.js';
import { createFakeCtx } from '../client/src/game/dev/harness.js';
import { createClipResults, clipShotOnPlayers } from '../client/src/game/tracerClip.js';
import { createHarness } from '../server/testkit.js';
import { resolveShot, applyDamage, damageProp } from '../server/combat.js';
import { initMaps, loadMap } from '../shared/maps/index.js';
import { createWorld } from '../shared/sim/world.js';
import { EV } from '../shared/events.js';
import {
  BUTTON, DT, PHASE, HIT_KIND, REGEN_DELAY, MEDAL, SPAWN_PROTECTION, HEALTH_MAX, PREROUND_MS, ZONE,
  SCORE, RAY, PROP_BLAST, PERK_BIT,
} from '../shared/constants.js';
import { WEAPONS } from '../shared/weapons.js';
import { PROPS } from '../shared/props.js';
import { computeDamage, maxHealth, explosionDamage, shotSeed } from '../shared/ballistics.js';
import { currentSpread } from '../shared/sim/weaponSim.js';
import { createKillFacts, decideMedals } from '../shared/medals.js';
import { eyeHeight, chestHeight } from '../shared/pose.js';
import { yawFromDir, pitchFromDir } from '../shared/math.js';

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

let mapDef = null;
before(async () => {
  await initMaps({ build: true });
  mapDef = await loadMap('testrange');
});

/** Boot an offline game the way the app does: boot -> menu -> (room, match) -> world -> live. */
async function offline(params = { dummies: 4 }, settings = {}) {
  const w = createWorld(mapDef);
  const h = createFakeCtx({ params: { offline: true, map: 'testrange', ...params }, settings, state: 'boot' });
  const game = createGame();
  h.ctx.game = game;
  game.init(h.ctx);
  h.setState('menu');
  h.frame();
  for (let i = 0; i < 8 && h.getState() !== 'loading'; i++) await tick();
  assert.equal(h.getState(), 'loading', 'the fabricated match is incoming');
  h.finishLoading(w, mapDef);
  const run = (frames, buttons = 0, dt = DT) => {
    for (let i = 0; i < frames; i++) {
      h.input.buttons = buttons;
      h.frame(dt);
    }
  };
  /** Stand `dist` metres from a target (toward the middle of the map), facing it, aiming at `aimY`. */
  const face = (target, dist = 4, aimY = 1.25) => {
    const side = target.x > 0 ? -1 : 1; // approach from the inside of the map
    game.teleport(target.x + side * dist, target.y, target.z, side * (Math.PI / 2), Math.atan2(aimY - 1.62, dist));
    run(2);
  };
  run(2);
  return { h, game, world: w, run, face, exec: (name, ...args) => h.commands.get(name)(...args) };
}

// Server-side helpers, matching tests/server-combat.test.js and tests/server-medals.test.js.
const LIVE_AFTER = PREROUND_MS / 1000 + SPAWN_PROTECTION + 0.3;
function live(opts) {
  const h = createHarness(opts);
  h.run(LIVE_AFTER);
  assert.equal(h.match.phase, PHASE.LIVE);
  return h;
}
function place(p, x, y, z, yaw = 0) {
  Object.assign(p.state, { x, y, z, vx: 0, vy: 0, vz: 0, crouchT: 0, crouched: false, spawnProt: 0, yaw, pitch: 0 });
}
function revive(p) {
  p.state.alive = true;
  p.state.downed = false;
  p.state.health = HEALTH_MAX;
  p.state.spawnProt = 0;
  p.hasEntity = true;
  p.bleedAt = 0;
  p.revivedThisLife = false;
}
function capture(match, fn) {
  const start = match.events.length;
  fn();
  return match.events.slice(start);
}
function kill(match, killer, victim, cause = 'kr7', zone = ZONE.TORSO) {
  revive(victim);
  const k = killer.state;
  const ev = capture(match, () => {
    applyDamage(match, victim, killer.id, 300, cause, zone, victim.state.x, victim.state.y + 1, victim.state.z, k.x, k.y + 1.6, k.z);
    if (victim.state.downed) applyDamage(match, victim, killer.id, 300, cause, zone, victim.state.x, victim.state.y + 1, victim.state.z, k.x, k.y + 1.6, k.z);
  });
  return ev.find((e) => e.type === 'kill') || null;
}
function shotAt(shooter, tx, ty, tz, weapon = 'kr7', seq = 1) {
  const s = shooter.state;
  const ox = s.x;
  const oy = s.y + eyeHeight(s.crouchT);
  const oz = s.z;
  const def = WEAPONS[weapon];
  return {
    weapon, weaponIndex: def.index, seq, seed: 12345 + seq, ox, oy, oz,
    yaw: yawFromDir(tx - ox, tz - oz), pitch: pitchFromDir(tx - ox, ty - oy, tz - oz), spread: 0, pellets: def.pellets || 1, burstIndex: 0, subTick: 0,
  };
}
function findLane(match, length) {
  const w = match.world;
  const free = (x, y, z) => !w.overlapBox(x - 0.45, y + 0.05, z - 0.45, x + 0.45, y + 1.85, z + 0.45, RAY.ALL);
  for (const sp of match.mapDef.spawns.ffa) {
    if (Math.abs(sp.y) > 0.01) continue;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      let ok = true;
      for (let d = 0; d <= length && ok; d += 0.5) {
        const x = sp.x + dx * d;
        const z = sp.z + dz * d;
        ok = free(x, sp.y, z) && free(x - dz * 1.2, sp.y, z + dx * 1.2) && free(x + dz * 1.2, sp.y, z - dx * 1.2);
        for (const hgt of [0.2, 1.0, 1.7]) ok = ok && w.lineOfSight(sp.x, sp.y + 1.62, sp.z, x, sp.y + hgt, z, RAY.ALL);
      }
      if (ok) return { x: sp.x, y: sp.y, z: sp.z, dx, dz };
    }
  }
  throw new Error(`no open lane of ${length} m on ${match.mapDef.id}`);
}

test('offline shot parity: static and moving old-tick hits match the server history retrace', async () => {
  // Offline static target: the predicted shot is clipped against the live dummy views for the
  // cosmetic tracer (localPlayer.js:76, index.js:238), and the authority retraces it against its
  // tick history (offline.js resolveShot, mirroring server/combat.js gatherTargets/resolveShot).
  const o = await offline({ dummies: 4, hostile: true });
  const { game, h } = o;
  const enemy = game.getRemotePlayers()[0];
  o.run(40);
  o.face(enemy);
  o.run(25, BUTTON.ADS);
  o.run(1, BUTTON.ADS | BUTTON.FIRE);
  o.run(3, BUTTON.ADS);
  const hit = h.last(EV.HIT);
  assert.deepEqual([hit.victimId, hit.attackerId, hit.fatal, hit.cause], [enemy.id, 1, false, 'kr7']);
  assert.equal(hit.damage, WEAPONS.kr7.dmgNear);
  assert.equal(h.last(EV.LOCAL_FIRE).pellets[0].hit, HIT_KIND.PLAYER, 'the tracer was clipped on the dummy');

  // Server static target: the same shot through the world trace and history retrace
  // (combat.js:84-126,148,174-181,216) deals the same damage.
  const sh = live({ humans: 2, settings: { mode: 'ffa' } });
  const match = sh.match;
  const [ca, cb] = sh.clients;
  const shooter = sh.player(ca);
  const target = sh.player(cb);
  const lane = findLane(match, 9);
  place(shooter, lane.x, lane.y, lane.z);
  place(target, lane.x + lane.dx * 4, lane.y, lane.z + lane.dz * 4);
  match.history.record(match.time, match.players);
  const staticEvs = capture(match, () => resolveShot(match, shooter, shotAt(shooter, target.state.x, lane.y + chestHeight(0), target.state.z), match.time));
  const sHit = staticEvs.find((e) => e.type === 'hit');
  assert.ok(sHit, 'the server retrace hits the static target');
  assert.equal(sHit.dmg, hit.damage, 'offline clip damage equals the server retrace for a static target');

  // Server rewind: the target side-stepped 1.1 m after the recorded tick, so a shot aimed
  // at the old spot misses at the live time and hits when rewound to where it was.
  const t0 = match.time;
  revive(target);
  const wasX = lane.x + lane.dx * 8;
  const wasZ = lane.z + lane.dz * 8;
  place(target, wasX, lane.y, wasZ);
  match.history.record(t0 + 100, match.players);
  place(target, wasX - lane.dz * 1.1, lane.y, wasZ + lane.dx * 1.1);
  match.history.record(t0 + 300, match.players);
  match.time = t0 + 300;
  const missedNow = capture(match, () => resolveShot(match, shooter, shotAt(shooter, wasX, lane.y + chestHeight(0), wasZ, 'kr7', 2), t0 + 300));
  assert.equal(missedNow.some((e) => e.type === 'hit'), false, 'no rewind: the target moved out of the round');
  revive(target);
  const rewound = capture(match, () => resolveShot(match, shooter, shotAt(shooter, wasX, lane.y + chestHeight(0), wasZ, 'kr7', 3), t0 + 100));
  const rHit = rewound.find((e) => e.type === 'hit');
  assert.ok(rHit, 'the server resolves at rewindTime from history (combat.js:84-126,148,174-181,216)');
  assert.equal(rHit.dmg, Math.round(computeDamage(WEAPONS.kr7, 8, ZONE.TORSO, 1)));

  // Offline moving target at an old tick: the recorded tick pose is what the authority rewinds
  // to, so a round aimed at where the target was still hits after the target moves off that
  // spot, and matches the server retrace against the same old pose.
  const mo = await offline({ dummies: 4, hostile: true, moving: true });
  const mg = mo.game;
  const oh = mo.h;
  const mover = mg.getRemotePlayers()[0];
  mo.run(40);
  mo.run(30, BUTTON.ADS);
  const side = mover.x > 0 ? -1 : 1;
  mg.teleport(mover.x + side * 4, mover.y, mover.z, side * (Math.PI / 2), Math.atan2(1.25 - 1.62, 4));
  mo.run(1, BUTTON.ADS);
  const old = { x: mover.x, y: mover.y, z: mover.z, yaw: mover.yaw };
  const st = mg.getLocalState();
  const shotYaw = st.yaw;
  const shotPitch = st.pitch;
  const shotSpread = currentSpread(st);
  // Move the dummy off its recorded tick without recording a new frame: the predicted clip
  // sees the moved view and misses, while the authority rewinds to the old tick and hits it.
  mover.z += 2.5;
  mo.run(1, BUTTON.ADS | BUTTON.FIRE);
  const mfire = oh.last(EV.LOCAL_FIRE);
  assert.ok(mfire, 'the moving-target shot fired');
  assert.equal(mfire.pellets[0].hit, HIT_KIND.WORLD, 'the cosmetic clip, taken against the moved view, missed and stopped on the wall');
  const mhit = oh.last(EV.HIT);
  assert.ok(mhit, 'offline retraces the shot against the old-tick history');
  assert.equal(mhit.victimId, mover.id);
  assert.ok(Math.hypot(mover.x - old.x, mover.z - old.z) > 2, 'the target had moved off the recorded tick');
  const mstate = mg.getLocalState();
  const action = {
    weapon: 'kr7', weaponIndex: WEAPONS.kr7.index, seq: mstate.lastSeq, seed: shotSeed(1, mstate.lastSeq),
    ox: mfire.ox, oy: mfire.oy, oz: mfire.oz, yaw: shotYaw, pitch: shotPitch, spread: shotSpread,
    pellets: mfire.pelletCount, burstIndex: 0, subTick: 0,
  };
  // Server: the same shot against the target at that old tick pose.
  const sh2 = live({ humans: 2, settings: { mode: 'ffa' } });
  const sm2 = sh2.match;
  const [c2a, c2b] = sh2.clients;
  const s2 = sh2.player(c2a);
  const t2 = sh2.player(c2b);
  place(s2, mstate.x, mstate.y, mstate.z, shotYaw);
  place(t2, old.x, old.y, old.z, old.yaw);
  sm2.history.record(sm2.time, sm2.players);
  const oldEvs = capture(sm2, () => resolveShot(sm2, s2, action, sm2.time));
  const oldHit = oldEvs.find((e) => e.type === 'hit');
  assert.ok(oldHit, 'the server retrace hits the target at the same old tick');
  assert.deepEqual([mhit.damage, mhit.zone], [oldHit.dmg, oldHit.zone], 'offline old-tick retrace equals the server retrace');

  // The predicted clip itself is still a frozen cosmetic record, never the authority's hit list.
  const dy = 1.291 - 1.62;
  const dz = -4;
  const len = Math.hypot(dy, dz);
  const dir = { dx: 0, dy: dy / len, dz: dz / len };
  const clip = {
    ox: 0, oy: 1.62, oz: 4, pelletCount: 1,
    pellets: [{ dx: dir.dx, dy: dir.dy, dz: dir.dz, ex: dir.dx * 10, ey: 1.62 + dir.dy * 10, ez: 4 + dir.dz * 10, hit: HIT_KIND.NONE, count: 0, impacts: [] }],
  };
  const view = { id: 7, alive: true, enemy: true, flags: 0, x: 0, y: 0, z: 0, yaw: 0, lean: 0, poseAhead: 0, poseRight: 0, poseUp: 0 };
  const clipRes = createClipResults();
  assert.equal(clipShotOnPlayers(clip, [view], clipRes), 1);
  assert.deepEqual([clipRes[0].id, clipRes[0].zone], [7, ZONE.TORSO]);
  const pinned = { ...clipRes[0] };
  view.x += 3; // the target moves after the clip was taken
  assert.deepEqual(clipRes[0], pinned, 'the predicted clip is a one-shot cosmetic record; the authority retraces history instead');
  const reclip = createClipResults();
  const movedShot = { ...clip, pellets: [{ ...clip.pellets[0], hit: HIT_KIND.NONE }] };
  assert.equal(clipShotOnPlayers(movedShot, [view], reclip), 0, 'the moved target is not on the round any more');
});

test('offline scoring and medals: KILL+HEADSHOT and QUICK_DRAW match the server; reduced facts keep their defaults', async () => {
  // Offline headshot kill with the Longbow: SCORE.KILL + SCORE.HEADSHOT (offline.js:241-245).
  const o = await offline({ dummies: 4, hostile: true }, { loadout: { primary: 'longbow', secondary: 'p9', tactical: 'flash' } });
  const { game, h } = o;
  const enemy = game.getRemotePlayers()[0];
  o.run(40);
  o.face(enemy, 4, 1.64);
  o.run(30, BUTTON.ADS);
  o.run(1, BUTTON.ADS | BUTTON.FIRE);
  o.run(10, BUTTON.ADS);
  assert.equal(h.last(EV.HIT).zone, ZONE.HEAD, 'the aimed round hit the head');
  const okill = h.last(EV.KILL);
  assert.equal(okill.headshot, true);
  assert.ok((okill.medals & MEDAL.HEADSHOT) !== 0 && (okill.medals & MEDAL.FIRST_BLOOD) !== 0);
  assert.equal(game.getScore(1).score, SCORE.KILL + SCORE.HEADSHOT);

  // Server headshot kill: the same points formula (scoring.js:225).
  const sh = live({ humans: 3, settings: { mode: 'ffa' } });
  const sm = sh.match;
  const [sa, sb, sc] = sh.clients.map((c) => sh.player(c));
  place(sa, 0, 0, 0);
  place(sb, 0, 0, 15);
  place(sc, 0, 0, 30);
  const sk = kill(sm, sa, sb, 'longbow', ZONE.HEAD);
  assert.deepEqual([sk.headshot, sk.score], [true, SCORE.KILL + SCORE.HEADSHOT]);
  assert.equal(sa.score.score, SCORE.KILL + SCORE.HEADSHOT);
  assert.ok((sk.medals & MEDAL.HEADSHOT) !== 0, 'server HEADSHOT medal matches offline');

  // Server QUICK_DRAW: a chosen switch to the P9, then a kill inside the 1 s window
  // (scoring.js:113-114 sets drawnAgo; shared/medals.js:64 decides QUICK_DRAW).
  const qh = live({ humans: 3, settings: { mode: 'ffa' } });
  const qm = qh.match;
  const [qa, qb] = qh.clients;
  const killer = qh.player(qa);
  const victim = qh.player(qb);
  qa.slot = 1;
  qh.run(WEAPONS.kr7.holsterTime + WEAPONS.p9.drawTime + 0.1);
  assert.equal(killer.state.slot, 1);
  assert.ok(killer.drawnAt > 0 && qm.time - killer.drawnAt < 200, 'the chosen switch stamped drawnAt');
  place(killer, 0, 0, 0);
  place(victim, 0, 0, 15);
  const qev = kill(qm, killer, victim, 'p9');
  assert.ok((qev.medals & MEDAL.QUICK_DRAW) !== 0, 'server: chosen draw within QUICK_DRAW_WINDOW earns QUICK_DRAW');

  // Offline: the same chosen switch and a P9 kill well inside the window. The offline authority
  // stamps drawnAt from its predicted step's switchStart/switchEnd events (offline.js afterStep,
  // mirroring runCmd) and fills facts.drawnAgo in damageDummy; the other reduced facts (savior,
  // blind, timeLeft, victimStreak) still keep their shared/medals.js:34-39 defaults.
  const d = await offline({ dummies: 4, hostile: true });
  const dg = d.game;
  const dh = d.h;
  const victimD = dg.getRemotePlayers()[0];
  d.run(40);
  dh.input.slot = 1;
  d.run(30);
  assert.equal(dg.getLocalState().slot, 1);
  assert.equal(dg.getLocalView().weaponId, 'p9');
  d.face(victimD);
  d.run(12, BUTTON.ADS);
  victimD.health = 1; // a dummy regenerates at once (hurtAt = -1e9, offline.js:593), so hurt it just before the shot
  d.run(1, BUTTON.ADS | BUTTON.FIRE);
  d.run(8, BUTTON.ADS);
  const dkill = dh.last(EV.KILL);
  assert.deepEqual([dkill.killerId, dkill.victimId, dkill.cause], [1, victimD.id, 'p9']);
  // Parity: offline earns QUICK_DRAW for the chosen draw inside QUICK_DRAW_WINDOW, as the server does.
  assert.ok((dkill.medals & MEDAL.QUICK_DRAW) !== 0, 'offline: chosen draw within QUICK_DRAW_WINDOW earns QUICK_DRAW');
  assert.ok((dkill.medals & MEDAL.FIRST_BLOOD) !== 0);
  const base = createKillFacts();
  assert.deepEqual([base.drawnAgo, base.savior, base.blind, base.timeLeft, base.victimStreak], [Infinity, false, false, Infinity, 0]);
  assert.equal(decideMedals({ ...base, cause: 'p9', drawnAgo: 0.2 }) & MEDAL.QUICK_DRAW, MEDAL.QUICK_DRAW);
});

test('offline prop blast LOS: exposure uses RAY.SHOT after the wreck is hollowed like the server', async () => {
  const idx = mapDef.props.findIndex((p) => p.type === 'burning_barrel');
  assert.ok(idx >= 0, 'the range has a burning barrel');
  const prop = mapDef.props[idx];
  const def = PROPS.burning_barrel;
  const blastY = prop.y + Math.min(def.size[1], 2.2) * 0.5;
  const off = 2.2 / Math.SQRT2;
  const target = { x: prop.x - off, y: prop.y, z: prop.z - off };
  const blast = {
    radius: PROP_BLAST.radius * def.blast,
    innerRadius: PROP_BLAST.innerRadius * def.blast,
    maxDamage: PROP_BLAST.maxDamage * def.blast,
    minDamage: PROP_BLAST.minDamage * def.blast,
  };
  const dist = Math.hypot(target.x - prop.x, target.y + chestHeight(0) - blastY, target.z - prop.z);
  assert.ok(dist < blast.radius, 'the target is inside the barrel blast');

  // Offline: blow the barrel with the Longbow (110 * 0.4 = 44 >= 40 hp) while a dummy stands
  // behind it. blowProp emits propblown first (offline.js:384), serverEvents hollows the world's
  // barrel solids (serverEvents.js:525-528), then exposure() asks lineOfSight with RAY.SHOT
  // (offline.js blowProp: same mask as server propBlastOne, combat.js:470-476), which includes
  // HOLLOW (shared/constants.js:685-686), so the barrel's own wreck does not shield the blast.
  const o = await offline({ dummies: 4, hostile: true }, { loadout: { primary: 'longbow', secondary: 'p9', tactical: 'flash' } });
  const { game, h, world: w } = o;
  const enemy = game.getRemotePlayers().find((d) => d.enemy);
  Object.assign(enemy, { x: target.x, y: target.y, z: target.z, vx: 0, vz: 0 });
  o.run(40);
  game.teleport(prop.x + 5, prop.y, prop.z, Math.PI / 2, Math.atan2(prop.y + 0.5 - 1.62, 5));
  o.run(2);
  o.run(30, BUTTON.ADS);
  o.run(1, BUTTON.ADS | BUTTON.FIRE);
  o.run(10, BUTTON.ADS);
  const blown = h.log.find((e) => e.name === EV.EXPLOSION && e.payload.kind === 'prop');
  assert.ok(blown, 'the barrel blew up');
  // The offline world's wreck is hollow: RAY.SHOT skips it, the default RAY.BULLET does not.
  assert.equal(w.lineOfSight(prop.x, blastY, prop.z, target.x, target.y + 0.2, target.z), false, 'RAY.BULLET default still sees the wreck');
  assert.equal(w.lineOfSight(prop.x, blastY, prop.z, target.x, target.y + 0.2, target.z, RAY.SHOT), true, 'RAY.SHOT passes through the hollow wreck');
  assert.equal(explosionDamage(blast, dist, 0), 0);
  // CONTRACT 6.4b (docs/CONTRACT.md:3941-3943: the hollow prop does not shield the blast, a
  // wreck is a shell): offline now sees through the wreck like the server, so the dummy takes
  // the full blast (open = 1).
  const fullAmount = Math.round(explosionDamage(blast, dist, 1));
  assert.ok(fullAmount > 0);
  assert.equal(enemy.health, HEALTH_MAX - fullAmount, 'offline: RAY.SHOT sees through the wreck and the blast hurts');
  const hit = h.last(EV.HIT);
  assert.deepEqual([hit.victimId, hit.attackerId, hit.damage, hit.cause], [enemy.id, 1, fullAmount, 'prop']);

  // Server: propBlastOne uses RAY.SHOT (server/combat.js:470-476), so after blowProp hollows
  // the wreck (combat.js:490) the same target takes the full blast.
  const sh = live({ humans: 3, settings: { mode: 'ffa' } });
  const sm = sh.match;
  const [ca, cb] = sh.clients;
  const attacker = sh.player(ca);
  const victim = sh.player(cb);
  place(attacker, prop.x + 5, prop.y, prop.z);
  place(victim, target.x, target.y, target.z);
  const sevs = capture(sm, () => damageProp(sm, idx, 1000, attacker.id));
  assert.ok(sevs.some((e) => e.type === 'propblown' && e.prop === idx), 'the server blew the same prop');
  const serverAmount = Math.round(explosionDamage(blast, dist, 1));
  assert.equal(serverAmount, fullAmount, 'offline full blast equals the server blast');
  assert.equal(victim.state.health, HEALTH_MAX - serverAmount, 'server: RAY.SHOT sees through the wreck and the blast hurts');
});

test('offline regen parity: Training has no perks, so the hardcoded cap equals the server maxHealth(0) = 100', async () => {
  assert.equal(maxHealth(0), HEALTH_MAX);
  assert.equal(maxHealth(PERK_BIT.TITAN_TONIC), 150);
  // Offline hardcodes HEALTH_MAX in both regen paths (offline.js:581 local, :593 dummies;
  // initial/respawn at :156, :169, :602) and imports HEALTH_MAX, not maxHealth (offline.js:16).
  // In Training/casual offline (no perks) the server's maxHealth(0) is the same 100.
  const o = await offline({ dummies: 4, hostile: true });
  const { game, h } = o;
  const enemy = game.getRemotePlayers()[0];
  o.run(40);
  o.face(enemy);
  o.run(25, BUTTON.ADS);
  o.run(1, BUTTON.ADS | BUTTON.FIRE);
  o.run(3, BUTTON.ADS);
  assert.ok(enemy.health < HEALTH_MAX);
  o.exec('game.hurt', 60);
  assert.equal(game.getLocalState().health, HEALTH_MAX - 60);
  o.run(Math.round((REGEN_DELAY + 3) * 60));
  assert.equal(enemy.health, HEALTH_MAX, 'dummy regen stops at HEALTH_MAX');
  assert.equal(game.getLocalState().health, HEALTH_MAX, 'local regen stops at HEALTH_MAX');
  o.run(120);
  assert.equal(enemy.health, HEALTH_MAX, 'dummy stays capped at 100');
  assert.equal(game.getLocalState().health, HEALTH_MAX, 'local stays capped at 100');

  // Server: stepRegenAndRespawn caps at maxHealth(perks || 0) (server/matchPlayers.js:632-633;
  // shared/ballistics.js:474-476 returns 150 only with PERK_BIT.TITAN_TONIC, else HEALTH_MAX).
  // DIVERGENCE condition: a player with TITAN_TONIC (Graveyard) caps at 150 on the server;
  // offline has no perks and always caps at 100 — equivalent only while perks stay 0 (Training).
  const sh = live({ humans: 2, settings: { mode: 'ffa' } });
  const sm = sh.match;
  const [sa, sb] = sh.clients;
  const hurt = sh.player(sa);
  const other = sh.player(sb);
  place(hurt, 0, 0, 0);
  place(other, 0, 0, 15);
  applyDamage(sm, hurt, other.id, 60, 'kr7', ZONE.TORSO, 0, 1, 0, 0, 1.6, 15);
  assert.equal(hurt.state.health, 40);
  assert.equal(hurt.state.perks, 0);
  hurt.lastDamageAt = sm.time - REGEN_DELAY * 1000 - 1000;
  sh.run(3);
  assert.equal(hurt.state.health, maxHealth(hurt.state.perks || 0));
  assert.equal(hurt.state.health, HEALTH_MAX, 'server regen cap matches offline at 0 perks');
  sh.run(1);
  assert.equal(hurt.state.health, HEALTH_MAX, 'server stays capped at 100');
});
