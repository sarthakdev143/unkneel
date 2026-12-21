// Snapshot buffer and remote player interpolation (CONTRACT 7.5): the adaptive
// interpolation delay, bracketing, bounded extrapolation when starved, and the
// bridging of the event timeline (kills, spawns: applied now) with the pose
// timeline (drawn interpDelay in the past). Pure: no DOM, no ctx.

import { PFLAG, MAX_EXTRAPOLATE_MS, INTERP_DELAY_MS, INTERP_DELAY_MAX_MS, SNAPSHOT_RATE, REVIVE_RADIUS_M } from '../../../shared/constants.js';
import { lerp, lerpAngle, clamp } from '../../../shared/math.js';
import { WEAPON_IDS, heldWeaponFromWire } from '../../../shared/weapons.js';
import { createPosture, stepPosture } from '../../../shared/sim/posture.js';

/** @typedef {import('../../../shared/types.js').Snapshot} Snapshot */
/** @typedef {import('../../../shared/types.js').RemotePlayerView} RemotePlayerView */

export const SNAPSHOT_INTERVAL_MS = 1000 / SNAPSHOT_RATE;
/** Snapshots kept (1.6 s at 30 Hz: more than the largest delay plus any stall worth bridging). */
const BUFFER = 48;
/** downLag is smoothed with a time constant of about one second. */
const LAG_SMOOTHING = 1 / SNAPSHOT_RATE;
const JITTER_SMOOTHING = 2 / SNAPSHOT_RATE;
/** Arrival jitter beyond what the two-interval margin already covers widens the delay by this many deviations. */
const JITTER_GAIN = 2.5;
/** The delay moves by at most 5% of real time, so remote motion never jumps. */
const DELAY_SLEW_MS_PER_S = 50;
/** While starved there is no smooth motion left to protect: the delay may grow faster to get back onto data. */
const DELAY_STARVED_SLEW_MS_PER_S = 150;
/** Time constant of the offset that hides the step from an extrapolated pose back onto real data. */
const BLEND_TIME = 0.08;
/** A discontinuity larger than this is a teleport, not an error to smooth. */
const BLEND_MAX = 2;
/**
 * Lag samples the seed is taken from. A match begins while the page builds the world, and a busy
 * main thread makes a snapshot look late by however long it had to wait; it can never make one
 * look early. So the LOWEST lag of the last few samples is the link, and a single one is not.
 */
const SEED_SAMPLES = 10;
/** A `spawn` this close to where a living player stands is a re-equip, not a respawn. */
const REEQUIP_RADIUS = 1.5;
/** Same-floor tolerance for the revive channel (server/bomb.js SAME_FLOOR_TOLERANCE): 2 m. */
const REVIVE_FLOOR_TOLERANCE = 2;

function findById(list, id) {
  for (let i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
  return null;
}

/** Is `a` inside the revive channel of downed `b` (the server's radius and floor, 6.4)? */
function inReviveChannel(a, b) {
  const dx = a.x - b.x;
  const dz = a.z - b.z;
  return dx * dx + dz * dz <= REVIVE_RADIUS_M * REVIVE_RADIUS_M && Math.abs(a.y - b.y) <= REVIVE_FLOOR_TOLERANCE;
}

/**
 * Interpolation delay the connection needs (CONTRACT 7.5): the smoothed
 * downstream lag plus two snapshot intervals, widened when arrival jitter is
 * larger than that margin absorbs, clamped to the contract's range.
 * @param {number} downLag ms @param {number} [jitter] mean absolute deviation of the lag, ms
 */
export function interpDelayTarget(downLag, jitter = 0) {
  const margin = 2 * SNAPSHOT_INTERVAL_MS + Math.max(0, JITTER_GAIN * jitter - SNAPSHOT_INTERVAL_MS);
  return clamp(downLag + margin, INTERP_DELAY_MS, INTERP_DELAY_MAX_MS);
}

/**
 * @param {object} deps
 * @param {(id: number) => boolean} deps.isEnemy
 * @param {(id: number) => ({name:string, team:number, isBot:boolean}|null)} deps.getPlayerInfo
 */
export function createInterpolation({ isEnemy, getPlayerInfo }) {
  /** @type {Snapshot[]} oldest first */
  const snaps = [];
  /** hitbox-pose: each player's posture, stepped on every snapshot row (shared/sim/posture.js). */
  const postures = new Map();
  /** @type {Map<number, any>} */
  const records = new Map();
  /** @type {RemotePlayerView[]} */
  const views = [];
  /** Reused: the rows of the render bracket (no per-frame allocation). */
  const rows = [];
  /** The two snapshots around the render time of the last update (for projectiles). */
  const bracket = { a: /** @type {Snapshot|null} */ (null), b: /** @type {Snapshot|null} */ (null), t: 0, renderTime: 0 };
  /**
   * Dev counters: `starves` = times the render time ran past the newest
   * snapshot, `starvedFrames` = frames drawn extrapolated, `heldFrames` =
   * frames drawn frozen after MAX_EXTRAPOLATE_MS.
   */
  const stats = { snapshots: 0, starves: 0, starvedFrames: 0, heldFrames: 0, late: 0 };
  let interpDelay = INTERP_DELAY_MS;
  let downLag = 0;
  let jitter = 0;
  /** The last SEED_SAMPLES lag measurements (a ring) and how many were ever taken. */
  const recent = new Float64Array(SEED_SAMPLES);
  let lagSamples = 0;
  let starving = false;

  function lowestRecent() {
    const count = Math.min(lagSamples, SEED_SAMPLES);
    let low = recent[0];
    for (let i = 1; i < count; i++) if (recent[i] < low) low = recent[i];
    return low;
  }

  function record(id) {
    let r = records.get(id);
    if (!r) {
      r = {
        /** @type {RemotePlayerView} */
        view: { id, name: '', team: 0, isBot: false, enemy: true, alive: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, flags: 0, weaponId: WEAPON_IDS[0], health: 0, lean: 0, flagsAge: 0, flagsNext: 0, poseAhead: 0, poseRight: 0, poseUp: 0, reviving: false },
        dead: false,
        spawnAt: 0,
        minTime: 0,
        placed: false,
        starved: false,
        offX: 0,
        offY: 0,
        offZ: 0,
      };
      records.set(id, r);
    }
    return r;
  }

  function reset() {
    snaps.length = 0;
    postures.clear();
    records.clear();
    views.length = 0;
    bracket.a = null;
    bracket.b = null;
    interpDelay = INTERP_DELAY_MS;
    downLag = 0;
    jitter = 0;
    lagSamples = 0;
    starving = false;
    stats.snapshots = 0;
    stats.starves = 0;
    stats.starvedFrames = 0;
    stats.heldFrames = 0;
    stats.late = 0;
  }

  /**
   * Buffer one snapshot.
   * @param {Snapshot} snap
   * @param {number} arrivalServerTime estimated server ms when it ARRIVED (0 = clock not synced yet)
   */
  function push(snap, arrivalServerTime) {
    // The transport is ordered, so a time that does not increase is a new timeline (another match on the same socket).
    if (snaps.length > 0 && snap.time <= snaps[snaps.length - 1].time) {
      snaps.length = 0;
      postures.clear();
    }
    stepPostures(snap);
    snaps.push(snap);
    if (snaps.length > BUFFER) snaps.shift();
    stats.snapshots += 1;
    if (arrivalServerTime > 0) {
      const lag = Math.max(0, arrivalServerTime - snap.time);
      recent[lagSamples % SEED_SAMPLES] = lag;
      lagSamples += 1;
      if (lagSamples <= SEED_SAMPLES) {
        // The first measurements of a match: nothing has been drawn yet, so the delay starts where
        // this link needs it, on the best evidence so far (the estimate can only come down here).
        downLag = lowestRecent();
        jitter = 0;
        interpDelay = interpDelayTarget(downLag, 0);
      } else {
        jitter += (Math.abs(lag - downLag) - jitter) * JITTER_SMOOTHING;
        downLag += (lag - downLag) * LAG_SMOOTHING;
      }
      if (lag > interpDelay) stats.late += 1;
    }
  }

  /**
   * hitbox-pose: step every player's posture on its row, as the server stepped it on the same row
   * (shared/sim/posture.js); the row keeps the result for update() to interpolate. A player first seen
   * mid-life is seeded from its first two rows. A row withheld by PVS culling keeps the state: the first
   * row back steps across the gap, as the server stepped every snapshot in between (CONTRACT 5.5).
   * @param {Snapshot} snap
   */
  function stepPostures(snap) {
    const rows = snap.players;
    for (let i = 0; i < rows.length; i++) {
      const row = /** @type {any} */ (rows[i]);
      let pp = postures.get(row.id);
      if (!pp) postures.set(row.id, (pp = createPosture()));
      stepPosture(pp, snap.tick, row.flags, Math.round(row.x * 100), Math.round(row.z * 100), Math.round(row.yaw * 1000), true);
      row.poseAhead = pp.ahead;
      row.poseRight = pp.right;
      row.poseUp = pp.up;
    }
  }

  /** Advance the delay toward its target; call once per frame before update(). */
  function updateDelay(dt) {
    const target = interpDelayTarget(downLag, jitter);
    const down = dt * DELAY_SLEW_MS_PER_S;
    const up = dt * (starving ? DELAY_STARVED_SLEW_MS_PER_S : DELAY_SLEW_MS_PER_S);
    interpDelay += clamp(target - interpDelay, -down, up);
    return interpDelay;
  }

  /**
   * The world is about to be shown (the app left its loading screen): start over from the
   * recent evidence. What was measured while the page was loading is late by the loading, and
   * since nothing was on screen there is no motion that a step of the delay could disturb.
   */
  function settle() {
    if (lagSamples === 0) return;
    downLag = lowestRecent();
    jitter = 0;
    interpDelay = interpDelayTarget(downLag, 0);
  }

  /** A kill event was drained: the body stops where it was last drawn. */
  function markDead(id) {
    // a death whose rows the cull withheld still resets the posture, as the server's dead rows did
    postures.delete(id);
    const r = records.get(id);
    if (!r) return;
    r.dead = true;
    r.spawnAt = 0;
    r.starved = false;
    r.offX = r.offY = r.offZ = 0;
    const v = r.view;
    v.alive = false;
    v.flags &= ~PFLAG.ALIVE;
    v.health = 0;
    v.vx = v.vy = v.vz = 0;
  }

  /**
   * A spawn event arrived in the snapshot stamped `time`: the player stays
   * hidden until the render time reaches it, then appears at the spawn.
   * A spawn of a living player on the spot is a pre-round re-equip: nothing
   * changes for the view.
   */
  function markSpawn(id, time, x, y, z) {
    const r = record(id);
    const v = r.view;
    if (!r.dead && r.placed && v.alive && x !== undefined) {
      const dx = v.x - x;
      const dy = v.y - y;
      const dz = v.z - z;
      if (dx * dx + dy * dy + dz * dz < REEQUIP_RADIUS * REEQUIP_RADIUS) return;
    }
    r.dead = true;
    r.spawnAt = time;
    v.alive = false;
    v.flags &= ~PFLAG.ALIVE;
    // posture is not reset here: a spawn can be a living player teleported for the next round, whose
    // server posture keeps stepping (a dead player's posture was reset by its kill)
  }

  /**
   * The rows to draw at a render time: both bracket snapshots. A row the server omitted from `b`
   * (PVS) is still real at a render time before `b`, so presence follows the bracket, not `newest`;
   * otherwise an enemy vanishes one interpolation delay early. Once the render time reaches `b`,
   * `b` becomes the new `a` and the row is gone.
   */
  function bracketRows(a, b) {
    rows.length = 0;
    const listA = a.players;
    for (let i = 0; i < listA.length; i++) rows.push(listA[i]);
    if (b) {
      const listB = b.players;
      for (let i = 0; i < listB.length; i++) if (!findById(listA, listB[i].id)) rows.push(listB[i]);
    }
    return rows;
  }

  /**
   * Fill `views` for a render time. `renderTime <= 0` (clock not synced yet)
   * draws the newest data without a delay.
   * @param {number} renderTime server ms
   * @param {number} dt seconds since the previous update (smoothing offsets)
   */
  function update(renderTime, dt) {
    views.length = 0;
    const count = snaps.length;
    if (count === 0) {
      bracket.a = null;
      bracket.b = null;
      return views;
    }
    const newest = snaps[count - 1];
    const rt = renderTime > 0 ? renderTime : newest.time;
    // a = the last snapshot at or before the render time, b = the one after it.
    let ia = -1;
    for (let i = count - 1; i >= 0; i--) {
      if (snaps[i].time <= rt) {
        ia = i;
        break;
      }
    }
    const a = ia >= 0 ? snaps[ia] : snaps[0];
    const b = ia >= 0 && ia + 1 < count ? snaps[ia + 1] : null;
    const span = b ? b.time - a.time : 0;
    const t = b && span > 0 ? clamp((rt - a.time) / span, 0, 1) : 0;
    bracket.a = a;
    bracket.b = b;
    bracket.t = t;
    bracket.renderTime = rt;

    // Starved: the render time has run past everything received.
    const ahead = ia >= 0 && !b ? rt - a.time : 0;
    const starvedNow = renderTime > 0 && ia === count - 1 && ahead > 0 && count > 1;
    if (starvedNow) {
      if (!starving) stats.starves += 1;
      if (ahead > MAX_EXTRAPOLATE_MS) stats.heldFrames += 1;
      else stats.starvedFrames += 1;
    }
    starving = starvedNow;
    const before = starvedNow && ia > 0 ? snaps[ia - 1] : null;
    const decay = Math.exp(-dt / BLEND_TIME);

    const draw = bracketRows(a, b);
    for (let i = 0; i < draw.length; i++) {
      const id = draw[i].id;
      const r = record(id);
      const v = r.view;
      const info = getPlayerInfo(id);
      if (info) {
        v.name = info.name;
        v.team = info.team;
        v.isBot = info.isBot;
      }
      v.enemy = isEnemy(id);
      if (r.dead) {
        if (r.spawnAt > 0 && rt >= r.spawnAt) {
          r.dead = false;
          r.minTime = r.spawnAt;
          r.spawnAt = 0;
          r.placed = false;
        } else {
          v.alive = false;
          v.flags &= ~PFLAG.ALIVE;
          if (r.placed) views.push(v);
          continue;
        }
      }
      // Never interpolate across a respawn teleport: only snapshots at or after the spawn count.
      let pa = a.time >= r.minTime ? findById(a.players, id) : null;
      let pb = b && b.time >= r.minTime ? findById(b.players, id) : null;
      // the time of the snapshot pa comes from (flagsAge)
      let paTime = a.time;
      if (!pa && !pb) {
        for (let k = 0; k < count && !pa; k++) {
          if (snaps[k].time >= r.minTime && snaps[k].time >= a.time) {
            pa = findById(snaps[k].players, id);
            paTime = snaps[k].time;
          }
        }
        if (!pa) continue;
      } else if (!pa) {
        pa = pb;
        pb = null;
        paTime = b ? b.time : a.time;
      }
      const lastX = v.x;
      const lastY = v.y;
      const lastZ = v.z;
      const wasStarved = r.starved;
      r.starved = false;
      let x;
      let y;
      let z;
      if (pb) {
        x = lerp(pa.x, pb.x, t);
        y = lerp(pa.y, pb.y, t);
        z = lerp(pa.z, pb.z, t);
        v.yaw = lerpAngle(pa.yaw, pb.yaw, t);
        v.pitch = lerp(pa.pitch, pb.pitch, t);
        v.lean = lerp(pa.lean || 0, pb.lean || 0, t);
        const inv = span > 0 ? 1000 / span : 0;
        v.vx = (pb.x - pa.x) * inv;
        v.vy = (pb.y - pa.y) * inv;
        v.vz = (pb.z - pa.z) * inv;
      } else {
        // Coast on the last known velocity for a moment, then hold.
        let vx = 0;
        let vy = 0;
        let vz = 0;
        const pp = before && before.time >= r.minTime ? findById(before.players, id) : null;
        if (pp && (pa.flags & PFLAG.ALIVE) !== 0) {
          const s = a.time - before.time;
          if (s > 0) {
            vx = ((pa.x - pp.x) * 1000) / s;
            vy = ((pa.y - pp.y) * 1000) / s;
            vz = ((pa.z - pp.z) * 1000) / s;
          }
        }
        const lead = starvedNow ? Math.min(ahead, MAX_EXTRAPOLATE_MS) / 1000 : 0;
        const held = starvedNow && ahead > MAX_EXTRAPOLATE_MS;
        x = pa.x + vx * lead;
        y = pa.y + vy * lead;
        z = pa.z + vz * lead;
        v.yaw = pa.yaw;
        v.pitch = pa.pitch;
        v.lean = pa.lean || 0;
        v.vx = held ? 0 : vx;
        v.vy = held ? 0 : vy;
        v.vz = held ? 0 : vz;
        r.starved = starvedNow;
      }
      if (wasStarved && !r.starved && r.placed) {
        // Back on real data: keep drawing where the guess had put the player and let the difference bleed away.
        const ox = lastX - x;
        const oy = lastY - y;
        const oz = lastZ - z;
        if (ox * ox + oy * oy + oz * oz < BLEND_MAX * BLEND_MAX) {
          r.offX = ox;
          r.offY = oy;
          r.offZ = oz;
        }
      } else if (r.offX !== 0 || r.offY !== 0 || r.offZ !== 0) {
        r.offX *= decay;
        r.offY *= decay;
        r.offZ *= decay;
        if (Math.abs(r.offX) + Math.abs(r.offY) + Math.abs(r.offZ) < 1e-4) r.offX = r.offY = r.offZ = 0;
      }
      v.x = x + r.offX;
      v.y = y + r.offY;
      v.z = z + r.offZ;
      v.flags = pa.flags;
      v.flagsAge = rt > paTime ? (rt - paTime) / 1000 : 0;
      v.flagsNext = pb ? pb.flags : pa.flags;
      // hitbox-pose: the head's posture offset (body frame), between the two rows as the history interpolates it
      const qa = /** @type {any} */ (pa);
      const qb = /** @type {any} */ (pb);
      const pu = pb ? t : 0;
      v.poseAhead = qb ? qa.poseAhead + (qb.poseAhead - qa.poseAhead) * pu : qa.poseAhead || 0;
      v.poseRight = qb ? qa.poseRight + (qb.poseRight - qa.poseRight) * pu : qa.poseRight || 0;
      v.poseUp = qb ? qa.poseUp + (qb.poseUp - qa.poseUp) * pu : qa.poseUp || 0;
      v.alive = (pa.flags & PFLAG.ALIVE) !== 0;
      v.weaponId = heldWeaponFromWire(pa.weapon);
      v.health = pa.health;
      r.placed = true;
      views.push(v);
    }
    // Revive channel state for the animator (CRITIQUE 9.3): exact for the local team from the
    // bracket snapshots' SNAP_REVIVES rows (the owner is sticky, so in radius is what channels);
    // inferred for an enemy from a downed same-team body in channel radius, since enemy rows are
    // never sent to this recipient.
    for (let i = 0; i < views.length; i++) views[i].reviving = false;
    for (let i = 0; i < views.length; i++) {
      const v = views[i];
      if (!v.alive || (v.flags & PFLAG.DOWNED) !== 0) continue;
      let exact = false;
      for (let s = 0; s < 2 && !exact; s++) {
        const rows = (s === 0 ? a : b)?.revives;
        if (!rows) continue;
        for (let r = 0; r < rows.length; r++) {
          if (rows[r].reviveBy !== v.id) continue;
          const down = findById(views, rows[r].id);
          if (!down || inReviveChannel(v, down)) exact = true;
          break;
        }
      }
      if (exact) {
        v.reviving = true;
        continue;
      }
      if (!v.enemy) continue;
      for (let j = 0; j < views.length; j++) {
        const d = views[j];
        if (d !== v && (d.flags & PFLAG.DOWNED) !== 0 && d.team === v.team && inReviveChannel(v, d)) {
          v.reviving = true;
          break;
        }
      }
    }
    // Forget players that are no longer in the match (nothing in the render bracket has them).
    if (records.size > draw.length) {
      for (const id of records.keys()) if (!findById(draw, id)) records.delete(id);
    }
    return views;
  }

  return {
    views,
    bracket,
    stats,
    reset,
    push,
    update,
    updateDelay,
    settle,
    markDead,
    markSpawn,
    /** The view of a player that has been drawn at least once, else null. */
    get(id) {
      const r = records.get(id);
      return r && r.placed ? r.view : null;
    },
    getDelay: () => interpDelay,
    getDownLag: () => downLag,
    getJitter: () => jitter,
    getNewest: () => (snaps.length > 0 ? snaps[snaps.length - 1] : null),
    size: () => snaps.length,
  };
}
