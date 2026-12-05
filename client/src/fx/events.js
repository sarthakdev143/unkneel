// Bus events -> effects (the table of CONTRACT 9.10), and the screen effects
// fx drives on ctx.engine.screenFx. Handlers copy what they need from the
// (pooled) payloads and allocate nothing.

import { EV } from '../../../shared/events.js';
import { HIT_KIND, RAY, PFLAG } from '../../../shared/constants.js';
import { RISE_BEAT_MS } from '../../../shared/riseBeat.js';
import { WEAPONS, MELEE } from '../../../shared/weapons.js';
import { getSurface, getSurfaceByIndex } from '../../../shared/materials.js';
import { createRayHit } from '../../../shared/sim/world.js';
import { eyeHeight, hitboxLayout } from '../../../shared/pose.js';
import { smoothstep } from '../../../shared/math.js';
import { isHeavy, HEAVY_TRACER_PELLETS } from '../../../shared/gunFeel.js';

const DUSTY = { dirt: 1, sand: 1.15, gravel: 0.75 };
const STEP_STRENGTH = { walk: 0.32, sprint: 0.55, crouch: 0.18 };
const DUST_RANGE = 30;
const CASING_RANGE = 40;
const NEAR_MISS_RANGE = 6;
const LOW_HEALTH = 40;
/**
 * RISE: on the knees the world goes nearly grey and the rim closes in, whatever the down health
 * (LocalView.downed); a rise lets go of it at once (screenFx follows its target in ~0.12 s).
 */
export const DOWNED_DESAT = 0.82;
export const DOWNED_RIM = 0.62;
/**
 * RISE (firstmin-2): on the knees the rim throbs with the heart (audio's DOWNED_BEAT); the local rise
 * flashes a soft white with the kneeling frame burned in behind it (screenFx.flash's afterimage), gone
 * inside the rise's beat.
 */
export const DOWNED_PULSE = Object.freeze({ every: 0.82, amount: 0.14 });
export const RISE_FLASH = Object.freeze({ intensity: 0.22, seconds: (RISE_BEAT_MS / 1000) * 0.85 });
/** The killcam (7.5): its replay a little drained of colour, the cut into it and out of it a short soft flash. */
export const KILLCAM_GRADE = Object.freeze({ desaturation: 0.2, vignette: 0 });
export const KILLCAM_CUT = Object.freeze({ intensity: 0.24, seconds: 0.2 });
/** Play of the Match (7.5): a lighter grade (a celebration, not a death); its end goes to black (the HUD's), no flash. */
export const POTM_GRADE = Object.freeze({ desaturation: 0.08, vignette: 0 });
const PENDING = 12;
const SLIDE_PUFF_SECONDS = 0.07;
const clamp01 = (v) => (v > 0 ? (v < 1 ? v : 1) : 0);
/** The torso band a knife wound bleeds from: the hitbox's legs-top to torso-top, inset by these (m). */
const WOUND_INSET_LOW = 0.08;
const WOUND_INSET_HIGH = 0.12;
/** How far in front of the body axis a knife wound is drawn, toward the attacker (inside HITBOX.TORSO_RADIUS). */
const WOUND_DEPTH = 0.2;
const _band = { legsTop: 0, torsoTop: 0, headY: 0 };

/**
 * Where a knife wound bleeds (CONTRACT 9.10, `HIT`). A knife's hit point is on the victim's body
 * axis at the height it was aimed (shared meleeTarget): face high when two players stand toe to
 * toe. The blood goes on the torso: that height clamped into the torso band (hitboxLayout at the
 * victim's stance, inset so it lands on the chest, not on the collar or the belt), and the point
 * brought out from the axis to the front of the body, on the attacker's side.
 * @param {{x: number, y: number, z: number}} out
 * @param {number} x @param {number} y @param {number} z the hit point
 * @param {number} sx @param {number} sz where the attacker struck from (horizontal)
 * @param {number} feetY @param {number} crouchT the victim's feet height and crouch fraction
 */
export function knifeWound(out, x, y, z, sx, sz, feetY, crouchT) {
  hitboxLayout(_band, crouchT);
  const lo = feetY + _band.legsTop + WOUND_INSET_LOW;
  const hi = feetY + _band.torsoTop - WOUND_INSET_HIGH;
  out.y = y < lo ? lo : y > hi ? hi : y;
  const dx = sx - x;
  const dz = sz - z;
  const d = Math.sqrt(dx * dx + dz * dz);
  // Never past the attacker (bodies pressed together).
  const k = d > 1e-4 ? Math.min(WOUND_DEPTH, d * 0.5) / d : 0;
  out.x = x + dx * k;
  out.z = z + dz * k;
  return out;
}

/**
 * @param {any} ctx
 * @param {any} fx the public module object
 * @param {{peers: ReturnType<import('./peers.js').createPeers>, applyQuality: Function, ambient: any, eye: {x: number, y: number, z: number}}} parts
 */
export function wireEvents(ctx, fx, parts) {
  const { eye, peers } = parts;
  const screen = peers.screen;
  const offs = [];
  const hit = createRayHit();
  const muzzle = { x: 0, y: 0, z: 0 };
  const wound = { x: 0, y: 0, z: 0 };
  const port = { x: 0, y: 0, z: 0 };
  const portDir = { x: 1, y: 0, z: 0 };
  /** Shots fired per weapon id, for WeaponDef.tracerEvery. */
  const shotCount = {};
  for (const id of Object.keys(WEAPONS)) shotCount[id] = 0;
  /** Casings that leave later (bolt and pump actions of other players). */
  const pending = [];
  for (let i = 0; i < PENDING; i++) pending.push({ at: -1, x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 0, shell: 'rifle' });
  let clock = 0;
  let lastDesat = -1;
  let slideTimer = 0;
  /** Seconds to the next heartbeat throb of the rim on the knees (0: the first comes at once). */
  let beatTimer = 0;
  const on = (name, fn) => offs.push(ctx.events.on(name, fn));
  const near = (x, y, z, range) => {
    const dx = x - eye.x;
    const dy = y - eye.y;
    const dz = z - eye.z;
    return dx * dx + dy * dy + dz * dz < range * range;
  };

  /** `heavy`: the local player's shot under the Heavy gun feel (7.6): a tracer to each of its first pellets, the counter still counted. */
  function tracersAndImpacts(shot, def, fromX, fromY, fromZ, heavy) {
    const count = ++shotCount[def.id];
    const tracer = def.tracerEvery > 0 && count % def.tracerEvery === 0;
    for (let i = 0; i < shot.pelletCount; i++) {
      const p = shot.pellets[i];
      if (heavy ? i < HEAVY_TRACER_PELLETS : tracer) fx.spawnTracer(fromX, fromY, fromZ, p.ex, p.ey, p.ez, def.id);
      for (let k = 0; k < p.count; k++) fx.spawnImpact(p.impacts[k], def.id);
    }
  }

  /** The casing of the local weapon, from the viewmodel's port (fallback: beside the eye). */
  function localCasing(def) {
    if (def.shell === 'none') return;
    if (peers.ejectionWorld(port, portDir)) {
      fx.spawnShell(port.x, port.y, port.z, portDir.x, portDir.y, portDir.z, def.shell);
      return;
    }
    const view = peers.localView();
    if (!view || !view.active || !view.firstPerson) return;
    const rx = Math.cos(view.yaw);
    const rz = -Math.sin(view.yaw);
    fx.spawnShell(view.x + rx * 0.16 + rz * 0.35, view.y - 0.14, view.z + rz * 0.16 - rx * 0.35, rx, 0.3, rz, def.shell);
  }

  /** The killcam's grade (7.5): a slight drain of colour while its replay plays; the cut in and out is a flash. */
  let replaying = false;
  let grade = KILLCAM_GRADE;
  on(EV.REPLAY_STATE, (p) => {
    if (p.phase === 'lead') return;
    replaying = !!p.active;
    grade = p.kind === 'potm' ? POTM_GRADE : KILLCAM_GRADE;
    lastDesat = -1;
    if (!p.active && p.kind === 'potm') return;
    screen.flash(p.active ? KILLCAM_CUT.intensity : KILLCAM_CUT.intensity * 0.7, KILLCAM_CUT.seconds);
  });
  // The replay's shots, hits, blasts and strikes: the subject's own as the local player's (its muzzle is the
  // viewmodel's), everyone else's as a remote player's.
  const replayFx = {
    fire: (ev) => (ev.subject ? ownShot(ev.shot, false) : remoteShot(ev.shot)),
    hit: (ev) => blood(ev, false),
    explode: blast,
    melee: strikeDust,
    bounce: bounceDust,
  };
  on(EV.REPLAY_EVENT, (ev) => replayFx[ev.type]?.(ev));

  on(EV.LOCAL_FIRE, (shot) => ownShot(shot, isHeavy(ctx.settings?.get?.('gunFeel'))));
  function ownShot(shot, heavy) {
    const def = WEAPONS[shot.weaponId];
    if (!def || shot.pelletCount < 1) return;
    const p0 = shot.pellets[0];
    const m = peers.muzzleWorld(muzzle);
    const mx = m ? muzzle.x : shot.ox + p0.dx * 0.5;
    const my = m ? muzzle.y : shot.oy + p0.dy * 0.5 - 0.12;
    const mz = m ? muzzle.z : shot.oz + p0.dz * 0.5;
    fx.spawnMuzzleFlash(mx, my, mz, p0.dx, p0.dy, p0.dz, def.id, true);
    tracersAndImpacts(shot, def, mx, my, mz, heavy);
    if (def.ejectOn === 'fire') localCasing(def);
  }

  // The viewmodel opens a pump or bolt a moment after LOCAL_CYCLE; the case
  // leaves when the port is open, read from the port at that moment.
  let localCycleAt = -1;
  let localCycleDef = null;
  on(EV.LOCAL_CYCLE, (ev) => {
    const def = WEAPONS[ev.weaponId];
    if (!def || def.ejectOn !== 'cycle') return;
    localCycleDef = def;
    localCycleAt = clock + def.cycleTime * (def.action === 'pump' ? 0.15 : 0.2);
  });

  on(EV.REMOTE_FIRE, (shot) => remoteShot(shot));
  function remoteShot(shot) {
    const def = WEAPONS[shot.weaponId];
    if (!def || shot.pelletCount < 1) return;
    const p0 = shot.pellets[0];
    const m = peers.characterMuzzle(shot.playerId, muzzle);
    const mx = m ? muzzle.x : shot.ox + p0.dx * 0.6;
    const my = m ? muzzle.y : shot.oy + p0.dy * 0.6;
    const mz = m ? muzzle.z : shot.oz + p0.dz * 0.6;
    fx.spawnMuzzleFlash(mx, my, mz, p0.dx, p0.dy, p0.dz, def.id, false);
    tracersAndImpacts(shot, def, mx, my, mz);
    if (def.shell === 'none' || def.ejectOn === 'none' || !near(mx, my, mz, CASING_RANGE)) return;
    // The port is about 0.3 m behind the muzzle; brass leaves to the shooter's right.
    const hl = Math.hypot(p0.dx, p0.dz) || 1;
    const rx = -p0.dz / hl;
    const rz = p0.dx / hl;
    const cx = mx - p0.dx * 0.3;
    const cy = my - p0.dy * 0.3;
    const cz = mz - p0.dz * 0.3;
    if (def.ejectOn === 'fire') {
      fx.spawnShell(cx, cy, cz, rx, 0.3, rz, def.shell);
      return;
    }
    for (let i = 0; i < pending.length; i++) {
      const slot = pending[i];
      if (slot.at >= 0) continue;
      slot.at = clock + def.cycleDelay;
      slot.x = cx;
      slot.y = cy;
      slot.z = cz;
      slot.dx = rx;
      slot.dy = 0.3;
      slot.dz = rz;
      slot.shell = def.shell;
      break;
    }
  }

  /** A knife wound's point (knifeWound), when the victim's stance is known; false leaves the hit point. */
  function woundOf(ev) {
    let feetY = 0;
    let crouchT = 0;
    if (ev.victimLocal) {
      // The local view's y is the eye.
      const view = peers.localView();
      if (!view) return false;
      crouchT = view.crouchT || 0;
      // The same easing localPlayer gives the eye (view.y = feet + eyeHeight(smoothstep(crouchT)) + step smoothing).
      feetY = view.y - eyeHeight(smoothstep(0, 1, crouchT));
    } else {
      const view = peers.remoteView(ev.victimId);
      if (!view) return false;
      crouchT = view.flags & (PFLAG.CROUCHED | PFLAG.SLIDING) ? 1 : 0;
      feetY = view.y;
    }
    knifeWound(wound, ev.x, ev.y, ev.z, ev.sx, ev.sz, feetY, crouchT);
    return true;
  }
  on(EV.HIT, (ev) => blood(ev, true));
  function blood(ev, live) {
    if (ev.cause === 'fall' || ev.cause === 'world') return;
    // The local player's own blood would be inside the camera.
    if (live && ev.victimLocal && peers.localView()?.firstPerson) return;
    let x = ev.x;
    let y = ev.y;
    let z = ev.z;
    if (ev.cause === MELEE.id && woundOf(ev)) {
      x = wound.x;
      y = wound.y;
      z = wound.z;
    }
    fx.spawnBlood(x, y, z, x - ev.sx, y - ev.sy, z - ev.sz);
    if (ev.fatal) fx.spawnBlood(x, y, z, x - ev.sx, y - ev.sy + 0.4, z - ev.sz);
  }

  on(EV.EXPLOSION, blast);
  function blast(ev) {
    fx.spawnExplosion(ev.kind, ev.x, ev.y, ev.z);
    if (ev.kind === 'frag') screen.shock(clamp01(1 - ev.distance / 14), 0.5);
  }
  on(EV.FLASHED, (ev) => screen.flash(ev.intensity, ev.duration));
  on(EV.LOCAL_DAMAGED, (ev) => screen.pulseDamage(clamp01(ev.damage / 50)));
  on(EV.PLAYER_ROSE, (ev) => {
    if (ev.local) screen.flash(RISE_FLASH.intensity, RISE_FLASH.seconds);
  });
  on(EV.SMOKE_START, (ev) => fx.addSmoke(ev.id, ev.x, ev.y, ev.z, ev.radius, ev.until, ev.age));
  on(EV.SMOKE_END, (ev) => fx.removeSmoke(ev.id));

  on(EV.FOOTSTEP, (ev) => {
    const dusty = DUSTY[getSurface(ev.surface).footstep];
    if (dusty && near(ev.x, ev.y, ev.z, DUST_RANGE)) fx.spawnDust(ev.x, ev.y, ev.z, (STEP_STRENGTH[ev.kind] || 0.3) * dusty, ev.surface);
  });
  on(EV.LAND, (ev) => {
    const dusty = DUSTY[getSurface(ev.surface).footstep];
    if (dusty && near(ev.x, ev.y, ev.z, DUST_RANGE)) fx.spawnDust(ev.x, ev.y, ev.z, (ev.hard ? 1.7 : 0.85) * dusty, ev.surface);
  });

  /** Dusty ground under a point: its strength factor (0: none), with the surface id in `hit`. */
  function dustyGround(x, y, z) {
    const world = ctx.world;
    if (!world || !world.groundAt(x, y + 0.3, z, 2.5, hit, RAY.OBJECT)) return 0;
    return DUSTY[getSurfaceByIndex(hit.surface).footstep] || 0;
  }
  on(EV.SLIDE, (ev) => {
    if (ev.stage !== 'start' || !near(ev.x, ev.y, ev.z, DUST_RANGE)) return;
    const dusty = dustyGround(ev.x, ev.y, ev.z);
    if (dusty) fx.spawnDust(ev.x, hit.y, ev.z, 1.2 * dusty, getSurfaceByIndex(hit.surface).id);
  });

  /** A sharp kick of dust and chips where a near miss landed (also the dev command fx.nearmiss). */
  function nearMissAt(x, y, z) {
    const world = ctx.world;
    const dx = x - eye.x;
    const dy = y - eye.y;
    const dz = z - eye.z;
    const d = Math.hypot(dx, dy, dz);
    let nx = d > 1e-3 ? -dx / d : 0;
    let ny = d > 1e-3 ? -dy / d : 1;
    let nz = d > 1e-3 ? -dz / d : 0;
    let surface = 0;
    let solid = -1;
    // Look at the point from the eye to learn which face and surface it is on.
    if (world && d > 1e-3 && world.raycast(eye.x, eye.y, eye.z, dx / d, dy / d, dz / d, d + 0.3, RAY.BULLET, hit) && hit.t > d - 0.4) {
      nx = hit.nx;
      ny = hit.ny;
      nz = hit.nz;
      surface = hit.surface;
      solid = hit.solid;
    }
    const env = fx.dev.env();
    const e = env.sample(x + nx * 0.08, y + ny * 0.08, z + nz * 0.08, 6);
    env.dustColorOfImpact(surface, solid);
    fx.dev.particles().setEnv(e.sun, e.sky, e.ground, e.lamp);
    fx.dev.emitters().nearMissKick(x, y, z, nx, ny, nz);
  }
  on(EV.NEAR_MISS, (ev) => {
    if (ev.impact && near(ev.ix, ev.iy, ev.iz, NEAR_MISS_RANGE)) nearMissAt(ev.ix, ev.iy, ev.iz);
  });

  on(EV.MELEE, strikeDust);
  function strikeDust(ev) {
    if (ev.hit !== HIT_KIND.WORLD || !near(ev.x, ev.y, ev.z, DUST_RANGE)) return;
    const d = Math.hypot(eye.x - ev.x, eye.y - ev.y, eye.z - ev.z) || 1;
    puffAt(ev.x, ev.y, ev.z, (eye.x - ev.x) / d, (eye.y - ev.y) / d + 0.3, (eye.z - ev.z) / d, ev.surface, 0.8);
  }
  on(EV.PROJECTILE_BOUNCE, bounceDust);
  function bounceDust(ev) {
    if (ev.speed > 1.5 && near(ev.x, ev.y, ev.z, DUST_RANGE * 1.5)) puffAt(ev.x, ev.y, ev.z, 0, 1, 0, ev.surface, Math.min(1.3, 0.5 + ev.speed * 0.06));
  }
  function puffAt(x, y, z, nx, ny, nz, surfaceId, k) {
    const l = Math.hypot(nx, ny, nz) || 1;
    const env = fx.dev.env();
    const e = env.sample(x, y + 0.1, z, 3);
    env.dustColor(getSurface(surfaceId).id);
    fx.dev.particles().setEnv(e.sun, e.sky, e.ground, e.lamp);
    fx.dev.emitters().puff(x, y, z, nx / l, ny / l, nz / l, k);
  }

  /** Clear every gameplay screen effect; the health levels are re-sent on the next frame. */
  const resetScreen = () => {
    screen.reset();
    lastDesat = -1;
  };
  on(EV.LOCAL_DIED, resetScreen);
  on(EV.LOCAL_SPAWNED, resetScreen);
  on(EV.WORLD_UNLOADED, () => {
    resetScreen();
    parts.ambient.setMap(null);
    fx.clear();
  });
  on(EV.WORLD_LOADED, (ev) => {
    fx.clear();
    parts.ambient.setMap(ev.mapDef || ctx.mapDef);
  });
  on(EV.QUALITY_CHANGED, (ev) => parts.applyQuality(ev.params));

  return {
    nearMissAt,

    update(dt) {
      clock += dt;
      if (localCycleAt >= 0 && localCycleAt <= clock) {
        localCycleAt = -1;
        localCasing(localCycleDef);
      }
      for (let i = 0; i < pending.length; i++) {
        const slot = pending[i];
        if (slot.at < 0 || slot.at > clock) continue;
        slot.at = -1;
        fx.spawnShell(slot.x, slot.y, slot.z, slot.dx, slot.dy, slot.dz, slot.shell);
      }

      const view = peers.localView();
      // Colour drains and the vignette closes in below 40 hp; nothing when dead or absent.
      const living = view && view.active && view.alive;
      const hp = living ? view.health : LOW_HEALTH;
      // On the knees (RISE) the level is past any health's: 2 marks it apart from a full 1; the killcam's grade is 3.
      const level = replaying ? 3 : living && view.downed ? 2 : clamp01((LOW_HEALTH - hp) / LOW_HEALTH);
      if (level === 2) {
        beatTimer -= dt;
        if (beatTimer <= 0) {
          beatTimer += DOWNED_PULSE.every;
          if (beatTimer <= 0) beatTimer = DOWNED_PULSE.every;
          screen.pulseDamage(DOWNED_PULSE.amount);
        }
      } else beatTimer = 0;
      if (Math.abs(level - lastDesat) > 0.004) {
        lastDesat = level;
        if (level === 3) {
          screen.setDesaturation(grade.desaturation);
          screen.setDamage(grade.vignette);
        } else if (level === 2) {
          screen.setDesaturation(DOWNED_DESAT);
          screen.setDamage(DOWNED_RIM);
        } else {
          screen.setDesaturation(level * 0.85);
          screen.setDamage(level * level * 0.5 + level * 0.4);
        }
      }

      // The local slide drags a trail of dust for as long as it lasts.
      if (view && view.active && view.alive && view.sliding && view.onGround) {
        slideTimer -= dt;
        if (slideTimer <= 0) {
          slideTimer = SLIDE_PUFF_SECONDS;
          const feet = view.y - eyeHeight(view.crouchT || 0);
          const dusty = dustyGround(view.x, feet, view.z);
          if (dusty) fx.spawnDust(view.x, hit.y, view.z, 0.7 * dusty, getSurfaceByIndex(hit.surface).id);
        }
      } else {
        slideTimer = 0;
      }
    },

    clear() {
      for (const slot of pending) slot.at = -1;
      localCycleAt = -1;
    },

    dispose() {
      for (const off of offs) off();
      offs.length = 0;
    },
  };
}
