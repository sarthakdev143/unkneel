// The killcam check's staged kill (tools/killcam-check.mjs): the rig stages a death — a bot a
// few metres off, aimed at the player, its gun ready — and waits for the round that kills the
// player. This pins the staging that makes that round certain, and the reason it has to be.
//
// The cause of the CI failure ("gun-low: the player was not killed", "board-low: the same"): the
// rig's killer fired from the hip, with the gun its bot happened to carry (a bot's own primary, so
// a different one every run). The hip spread of a rifle is a cone of a few degrees — wider than a
// man at the staged distance — and where the round goes inside that cone is seeded by the command
// sequence the shot was fired on (shotSeed, shared/ballistics.js): the same round in the same run,
// a different one in the next. So the round landed only by luck (the first round on target in one
// staging out of five), and in one staging out of ten every round in the window missed.
//
// The fix, in the rig: the sights stay up — the aim button is held, not pressed with the trigger's
// cadence, so the sim blends them in and the round carries the weapon's aimed spread — and the gun
// is one the rig chooses and knows: the Warden-H, 55 damage inside its 35 m (one round kills the
// staged 45 hp) and 0.04 degrees of aimed spread (the round goes where the rig aims it). The rig
// also takes a killer that can kill (alive, on the other team), holds the staged health while the
// round is waited for, and says what was missing when the kill does not come.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHarness } from '../server/testkit.js';
import { IDLE_BRAIN } from '../server/botApi.js';
import * as botsModule from '../server/bots/index.js';
import { initMaps } from '../shared/maps/index.js';
import { createRayHit } from '../shared/sim/world.js';
import { BUTTON, PHASE, RAY, RELOAD, EQUIP_PHASE, HITBOX, PREROUND_MS, SPAWN_PROTECTION } from '../shared/constants.js';
import { WEAPONS } from '../shared/weapons.js';
import { eyeHeight, chestHeight, headHeight } from '../shared/pose.js';
import { yawFromDir, pitchFromDir } from '../shared/math.js';
import { heldGunDef } from '../shared/playerState.js';
import { shotSeed, computeSpread, damageAtDistance } from '../shared/ballistics.js';

const RIG = new URL('../tools/killcam-check.mjs', import.meta.url);
const rig = readFileSync(RIG, 'utf8');

/** The staged distance of the rig's gun kills, and the health it gives the player. */
const DIST = 11;
const HEALTH = 45;
/** The gun the rig stages: 55 damage inside its 35 m, one round kills the staged 45 hp. */
const STAGE_WEAPON = 'warden';

before(async () => {
  await initMaps({ build: true });
});

// ---- the rig's staging, mirrored --------------------------------------------------
// The rig is a script that starts a server and a browser when it is imported, so its staging is
// mirrored here: the same rules, on the same server, with the same shared simulation. The rules
// the rig itself runs are pinned by the source assertions at the end of this file.

/** The rig's standSpot/ringSpot/spotNear, mirrored: the same rules, on the same server. */
const _rayHit = createRayHit();
/** The floor under (x, z), found from just above the feet (the rig's groundBelow). */
function groundBelow(world, x, y, z, maxDrop = 12) {
  if (world.raycast(x, y, z, 0, -1, 0, maxDrop, RAY.ALL, _rayHit)) return _rayHit.y;
  return null;
}
/** A place to stand: free of solids, on the floor under it, in clear sight of the origin's eye. */
function free(world, x, y, z) {
  return !world.overlapBox(x - 0.45, y + 0.05, z - 0.45, x + 0.45, y + 1.85, z + 0.45, RAY.ALL);
}
function standSpot(match, from, dist, angle, { lane = false, fire = false, ignore = null } = {}) {
  const w = match.world;
  const s = from.state;
  const x = s.x + Math.sin(angle) * dist;
  const z = s.z + Math.cos(angle) * dist;
  // The floor of the spot itself: the player's floor is not the map's floor.
  const gy = groundBelow(w, x, s.y + 0.25, z);
  if (gy === null || gy > s.y + 1.2 || gy < s.y - 1.5) return null;
  if (!free(w, x, gy, z)) return null;
  // The line of fire is a shot's line: a wall stops it, a body does not.
  if (!w.lineOfSight(s.x, s.y + 1.6, s.z, x, gy + 1.6, z, RAY.SHOT)) return null;
  if (!w.lineOfSight(s.x, s.y + 1.0, s.z, x, gy + 1.0, z, RAY.SHOT)) return null;
  if (lane) {
    for (let d = 0.5; d < dist; d += 0.5) {
      const px = s.x + Math.sin(angle) * d;
      const pz = s.z + Math.cos(angle) * d;
      const py = groundBelow(w, px, s.y + 0.25, pz);
      if (!free(w, px, py === null ? s.y : py, pz)) return null;
    }
  }
  if (fire) {
    for (const other of match.players.values()) {
      if (other === from || other === ignore || !other.state.alive) continue;
      const px = other.state.x - s.x;
      const pz = other.state.z - s.z;
      const along = px * Math.sin(angle) + pz * Math.cos(angle);
      if (along > 0.5 && along < dist - 0.5 && Math.abs(px * Math.cos(angle) - pz * Math.sin(angle)) < 0.9) return null;
    }
  }
  return { x, y: gy, z };
}
/** The first place on the ring around `from` that stands. */
function ringSpot(match, from, dist, opts) {
  for (let k = 0; k < 36; k++) {
    const at = standSpot(match, from, dist, (k / 36) * Math.PI * 2, opts);
    if (at) return at;
  }
  return null;
}
/**
 * A clear spot `dist` m from `from` (the rig's spotNear): the lane and the line of fire first, the
 * line of fire alone next, and only then the distance.
 */
function spotNear(match, from, want, ignore = null) {
  const distances = [want, want * 0.8, want * 0.6, want * 1.3, want * 0.45, want * 1.6];
  for (const d of distances) {
    const at = ringSpot(match, from, d, { lane: true, fire: true, ignore }) || ringSpot(match, from, d, { ignore });
    if (at) return at;
  }
  return null;
}

/** Put a player somewhere, standing still and out of its protection. */
function place(p, at) {
  Object.assign(p.state, { x: at.x, y: at.y, z: at.z, vx: 0, vy: 0, vz: 0, spawnProt: 0 });
}

/** The trigger of a gun that fires on a press: the press is made fresh every other tick. */
function pressTrigger() {
  let up = true;
  return (s, want, buttons) => {
    if (!want || !buttons) {
      up = true;
      return 0;
    }
    const def = heldGunDef(s);
    if (def && def.fireMode !== 'auto') {
      if (s.switchTimer > 0) {
        up = true;
        return 0;
      }
      if (up) {
        up = false;
        return buttons;
      }
      up = true;
      return 0;
    }
    return buttons;
  };
}

/**
 * The rig's aimBrain. `old` stages it the way the rig did before the fix: the aim button went
 * with the trigger's press, so it flickered and the sights never came up.
 */
function aimBrain(bot, target, { buttons = BUTTON.FIRE, zone = 'chest', old = false } = {}) {
  const trigger = pressTrigger();
  const sights = buttons & BUTTON.ADS;
  bot.brain = {
    think() {
      const s = bot.state;
      const t = target.state;
      const ey = s.y + eyeHeight(s.crouchT, s.downed);
      // A downed target is finished at the head (the rig's rule): the prone head sphere centre is
      // 0.55 m with radius 0.16 m, and 0.65 m is inside it while near the rendered kneel chest.
      const ty = t.downed ? t.y + 0.65 : t.y + (zone === 'head' ? headHeight(t.crouchT, t.downed) : chestHeight(t.crouchT, t.downed));
      const want = t.alive ? buttons : 0;
      const fire = old ? trigger(s, want, buttons) : trigger(s, want, buttons & BUTTON.FIRE);
      const held = old ? 0 : (want ? sights : 0);
      return { buttons: fire | held, yaw: yawFromDir(t.x - s.x, t.z - s.z), pitch: pitchFromDir(t.x - s.x, ty - ey, t.z - s.z), slot: 0 };
    },
    onEvent() {},
    dispose() {},
  };
}

/** The rig's readyGun: the staged weapon, a full magazine, and nothing of the last death running. */
function readyGun(state, weapon) {
  const def = WEAPONS[weapon];
  state.weapons[0] = weapon;
  state.ammo[0] = def.magSize;
  state.reserve[0] = def.reserve;
  state.slot = 0;
  state.nextSlot = -1;
  state.switchTimer = 0;
  state.reloadPhase = RELOAD.NONE;
  state.reloadTimer = 0;
  state.reloadEmpty = false;
  state.reloadInserted = false;
  state.equipPhase = EQUIP_PHASE.NONE;
  state.equipTimer = 0;
  state.cookTimer = 0;
  state.meleeTimer = 0;
  state.fireBuffer = 0;
  state.sprintOutTimer = 0;
  state.adsProgress = 0;
  state.aiming = false;
  state.bloom = 0;
  state.burstShots = 0;
  state.burstTimer = 0;
  state.cycleTimer = 0;
  state.fireCooldown = 0;
}

/**
 * How long the rig waits for the match to go live: the pre-round (PREROUND_MS, the time the kit
 * is chosen in), then the spawn protection, then a moment of the live phase. The rig used to wait
 * a flat 8 s, which was the pre-round (5 s) plus the live phase; the pre-round is longer now
 * (10 s), so the wait follows the constant instead of the number (the owner, 2026-12-08).
 */
const LIVE_AFTER = PREROUND_MS / 1000 + SPAWN_PROTECTION + 0.3;

/** A live match of one player and three bots, the bots standing still. */
function liveMatch(mode = 'tdm', seed = 7) {
  const h = createHarness({ humans: 1, settings: { mapId: 'drydock', botCount: 3, mode }, bots: botsModule, seed });
  h.run(LIVE_AFTER);
  assert.equal(h.match.phase, PHASE.LIVE);
  const me = h.player(h.clients[0]);
  assert.equal(me.state.alive, true);
  const bots = [...h.match.players.values()].filter((p) => p.room?.isBot);
  for (const b of bots) b.brain = IDLE_BRAIN;
  return { h, me, bots };
}

/**
 * One staged death on the real server. `offset` shifts the staging in time, which shifts the
 * command sequence the round is fired on, and with it the seed of the round's direction.
 * `old` stages it the way the rig did before the fix.
 */
function stagedDeath({ old = false, offset = 0 } = {}) {
  const { h, me, bots } = liveMatch();
  const killer = bots.find((b) => b.state.team !== me.state.team && b.state.alive);
  assert.ok(killer, 'a living enemy bot to stage the kill with');
  const at = spotNear(h.match, me, DIST, killer);
  assert.ok(at, `a clear spot ${DIST} m from the player`);
  place(killer, at);
  if (!old) readyGun(killer.state, STAGE_WEAPON);
  h.run(offset / 60);
  // The settle: the sights come up in it (the old staging kept them down).
  aimBrain(killer, me, { buttons: old ? 0 : BUTTON.ADS, old });
  h.run(2.5);
  me.state.health = HEALTH;
  me.state.spawnProt = 0;
  killer.state.spawnProt = 0;
  // Revive (6.4, PROTOCOL 34): in Classic a lethal chest round only DOWNs the player (no kill,
  // no killcam); a lethal headshot eliminates at once. The staged kill therefore aims at the head
  // (the rig's headshot death, tools/killcam-check.mjs gunDeath zone:'head'), so the first-round
  // pin below still measures the aimed round landing where it is aimed. The old staging stays
  // chest-and-hip, as the rig was.
  aimBrain(killer, me, { buttons: old ? BUTTON.FIRE : BUTTON.FIRE | BUTTON.ADS, zone: old ? 'chest' : 'head', old });
  h.run(6);
  const events = h.clients[0].events;
  const killAt = events.findIndex((e) => e.type === 'kill' && e.victim === me.id);
  const rounds = killAt < 0 ? -1 : events.slice(0, killAt).filter((e) => e.type === 'fire' && e.id === killer.id).length;
  return { killed: killAt >= 0, rounds, gun: killer.state.weapons[killer.state.slot], health: Math.round(me.state.health) };
}

test('the staged kill lands on the first round, whatever the round is fired on', () => {
  for (let offset = 0; offset < 12; offset++) {
    const r = stagedDeath({ offset });
    assert.equal(r.killed, true, `offset ${offset}: the player was not killed`);
    assert.equal(r.rounds, 1, `offset ${offset}: the kill took ${r.rounds} rounds`);
    assert.equal(r.gun, STAGE_WEAPON, `offset ${offset}: the killer carried ${r.gun}`);
  }
});

/**
 * The torso staging (the rig's default gun deaths: gun-, skip-, board-low): staged at HEALTH hp
 * and aimed at the chest. In Classic the first lethal round only DOWNs the player (no kill, no
 * killcam — Revive, 6.4); the kill the rig waits for is the NEXT aimed round finishing the prone
 * body. This is the CI failure "skip-low: the player was not killed (the shot never landed)":
 * the rig then overwrote the downed pool every frame and kept aiming at standing chest height
 * (~0.75 m) over the prone body (~0.31 m), so the finishing rounds flew over it. The mirrored
 * staging here ticks one frame at a time so the down is observed before the kill.
 */
function stagedDownFinish({ offset = 0 } = {}) {
  const { h, me, bots } = liveMatch();
  const killer = bots.find((b) => b.state.team !== me.state.team && b.state.alive);
  assert.ok(killer, 'a living enemy bot to stage the kill with');
  const at = spotNear(h.match, me, DIST, killer);
  assert.ok(at, `a clear spot ${DIST} m from the player`);
  place(killer, at);
  readyGun(killer.state, STAGE_WEAPON);
  h.run(offset / 60);
  aimBrain(killer, me, { buttons: BUTTON.ADS });
  h.run(2.5);
  me.state.health = HEALTH;
  me.state.spawnProt = 0;
  killer.state.spawnProt = 0;
  aimBrain(killer, me, { buttons: BUTTON.FIRE | BUTTON.ADS, zone: 'chest' });
  let downedAt = -1;
  let killAt = -1;
  let downedHp = -1;
  for (let tick = 0; tick < 60 * 8 && killAt < 0; tick++) {
    h.run(1 / 60);
    if (downedAt < 0 && me.state.downed) { downedAt = tick; downedHp = Math.round(me.state.health); }
    const events = h.clients[0].events;
    if (events.some((e) => e.type === 'kill' && e.victim === me.id)) killAt = tick;
  }
  const rounds = h.clients[0].events.filter((e) => e.type === 'fire' && e.id === killer.id).length;
  return { downed: downedAt >= 0, downedHp, downBeforeKill: downedAt >= 0 && killAt > downedAt, killed: killAt >= 0, rounds };
}

test('a lethal torso round downs the player first, and the aimed finish kills the prone body', () => {
  for (let offset = 0; offset < 6; offset++) {
    const r = stagedDownFinish({ offset });
    assert.equal(r.downed, true, `offset ${offset}: the lethal torso round never downed the player`);
    assert.ok(r.downedHp > 0 && r.downedHp < HEALTH, `offset ${offset}: the downed pool was ${r.downedHp} hp, expected the sim's downed pool under the staged ${HEALTH}`);
    assert.equal(r.downBeforeKill, true, `offset ${offset}: the player was killed without a down in between (downed=${r.downed}, rounds=${r.rounds})`);
    assert.equal(r.killed, true, `offset ${offset}: the finishing round never landed on the prone body (${r.rounds} rounds fired)`);
  }
});

test('the staging before the fix landed the first round on the man only by luck', () => {
  let firstRoundOnTarget = 0;
  const rounds = [];
  const offsets = 12;
  for (let offset = 0; offset < offsets; offset++) {
    const r = stagedDeath({ old: true, offset });
    rounds.push(r.rounds);
    if (r.rounds === 1) firstRoundOnTarget++;
  }
  // The hip cone at 11 m is wider than a man: which round killed the player was a lottery on the
  // run's timing (the command sequence the round was fired on seeds where it goes), and a run that
  // lost every round in the window is the failure the CI saw.
  //
  // The lottery is the property, and it is stated as the property, not as a count of stagings: the
  // seed of every round rides on the command sequence it was fired on, and that sequence moves with
  // the match's own timing (the pre-round grew from 5 s to 10 s, and with it every seed here). A
  // threshold on "how many of the twelve landed on the first round" was a number fitted to one
  // sample: at this cone the count is near a coin flip, so the same test failed on a seed that had
  // nothing to do with the rig. What must hold under any seed is that the old staging does NOT
  // reliably kill on the first round (it is a lottery: the killing round varies, and some stagings
  // needed more than one round). How wide the cone is, against the aimed one, is the other test's
  // claim, measured from the weapon table rather than from a sample.
  assert.ok(firstRoundOnTarget < offsets, `the first round landed on the man in every staging (${rounds.join(',')})`);
  assert.ok(new Set(rounds).size >= 3, `the round that killed the player was the same in every staging (${rounds.join(',')})`);
});

test('the round goes where the rig aims it: the aimed spread fits a man, the hip spread does not', () => {
  const def = WEAPONS[STAGE_WEAPON];
  const aimed = computeSpread(def, 1, 0, true, false, 0);
  const hip = computeSpread(def, 0, 0, true, false, 0);
  const reach = (rad) => DIST * Math.tan(rad);
  assert.ok(reach(aimed) < HITBOX.TORSO_RADIUS, `the aimed spread reaches ${reach(aimed).toFixed(3)} m, the man is ${HITBOX.TORSO_RADIUS} m`);
  assert.ok(reach(hip) > HITBOX.TORSO_RADIUS, `the hip spread reaches only ${reach(hip).toFixed(3)} m`);
  assert.ok(damageAtDistance(def, DIST) >= HEALTH, `the ${def.id} does ${damageAtDistance(def, DIST)} at ${DIST} m, the player has ${HEALTH} hp`);
});

test('where the round goes inside the cone is seeded by the command sequence it was fired on', () => {
  // Two rounds fired a tick apart are two different rounds: the old staging's outcome was a
  // lottery on the run's timing, not on the rig.
  assert.notEqual(shotSeed(2, 100), shotSeed(2, 101));
  assert.equal(shotSeed(2, 100), shotSeed(2, 100));
});


test('the rig stages the kill the way this test stages it', () => {
  // The rig's own rules, pinned on its source (the tool is a script: it cannot be imported).
  assert.match(rig, /const sights = slot === KNIFE_SLOT \? 0 : buttons & BUTTON\.ADS;/, 'the rig must keep the aim button separate from the trigger');
  assert.match(rig, /const fire = trigger\(s, want, buttons & BUTTON\.FIRE\);/, 'the trigger must press the fire alone');
  assert.match(rig, /const STAGE_WEAPON = 'warden';/, 'the rig must stage a gun it knows');
  assert.match(rig, /readyGun\(killer\.state, weapon\)/, 'the rig must ready the staged gun');
  assert.match(rig, /weapon = STAGE_WEAPON/, 'the staged gun must be the default');
  assert.match(rig, /bots\.find\(\(b\) => b\.state\.team !== me\.state\.team && b\.state\.alive\);\n  if \(!killer\)/, 'the rig must take a living enemy, not fall back to a teammate');
  assert.match(rig, /no living enemy bot to stage the kill with/, 'the rig must say that no killer was there');
  assert.match(rig, /the player was not killed \(\$\{stagedWhy/, 'the rig must say why the kill did not come');
  assert.match(rig, /function stagedWhy\(/, 'the rig must name the missing condition');
  assert.match(rig, /if \(me\.state\.alive && !me\.state\.downed\) me\.state\.health = health;/, 'the rig must hold the staged health while the round is waited for, but never overwrite a downed player\'s pool');
  assert.match(rig, /chestHeight\(t\.crouchT, t\.downed\)/, 'the rig must aim at the prone body of a downed player, not at standing chest height');
  assert.match(rig, /the player was downed \(prone/, 'the rig must say when the first round only downed the player');
  assert.match(rig, /groundBelow\(w, x, s\.y \+ 0\.25, z\)/, 'the rig must stand the killer on the floor the map has under the spot');
  assert.match(rig, /RAY\.SHOT/, 'the sight must be a shot\'s line: a wall stops it, a body does not');
  assert.match(rig, /lane: true, fire: true, ignore/, 'the rig must ask for a clear lane and a clear line of fire');
  assert.match(rig, /function openSpotFor\(/, 'the rig must have a last resort for a player that spawned out of sight');
});
