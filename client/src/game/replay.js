// The killcam's player (CONTRACT 7.5 "Killcam"): a clip of frozen shots played back. Per frame, the
// subject's eye (its 30 Hz rows, the aim linear the short way round and held at its own shots, the
// crouch and ADS eased from their flags), the ghost PlayerState the viewmodel draws the subject's gun
// from (ADS, reload, bolt or pump, switch, knife, grenade, rebuilt from the rows and the events), the
// views of everyone else `lag` ms behind (as the subject saw them when it fired), the grenades in
// flight, and the events crossed since the last frame. Pure: no DOM, no ctx, no bus.

import { PFLAG, MOVE, RELOAD, EQUIP_PHASE, EQUIP_KIND, MELEE_KIND, KNIFE_SLOT, THROW_WINDUP, THROW_RECOVER } from '../../../shared/constants.js';
import { WEAPONS, MELEE, meleeParams, heldWeaponFromWire, LETHAL_ID, EQUIPMENT_IDS, EQUIPMENT } from '../../../shared/weapons.js';
import { createPlayerState } from '../../../shared/playerState.js';
import { lerp, lerpAngle, clamp, smoothstep } from '../../../shared/math.js';
import { eyeHeight, leanOffset } from '../../../shared/pose.js';
import { createTrack, ROW, MAX_ROWS, MAX_PROJ, PROJ } from './replayRecorder.js';

/** Frames a shot's frozen copy holds (3.4 s at 30 Hz: the longest shot plus its lag and margins). */
export const SHOT_FRAMES = 104;
/** A step between two rows longer than this is a teleport (a spawn), never interpolated. */
const TELEPORT = 2;
/** The trend the aim is held along before a shot between rows may turn at most this fast (rad/s). */
const HOLD_RATE_MAX = 12;
/** A row's yaw jump larger than this is a cut, not a turn: never extrapolated. */
const HOLD_JUMP_MAX = 1.2;

const ALIVE = PFLAG.ALIVE;

/**
 * Position, angles and flags of `id` at `t` in a track: linear between the rows around `t` (the yaw the
 * short way round), held at the ends, never across a teleport or a death. False when `id` has no row near `t`.
 * @param {ReturnType<typeof createTrack>} track @param {number} id @param {number} t server ms
 * @param {any} out {x, y, z, yaw, pitch, lean, flags, weapon, health, vx, vy, vz}
 */
export function sampleRow(track, id, t, out) {
  if (track.size === 0) return false;
  let i = track.indexAt(t);
  if (i < 0) i = 0;
  const a = track.rowOf(i, id);
  const b = i + 1 < track.size ? track.rowOf(i + 1, id) : -1;
  const r = track.rows;
  if (a < 0 && b < 0) return false;
  let from = a;
  let to = b;
  let k = 0;
  if (a >= 0 && b >= 0) {
    const ta = track.timeAt(i);
    const tb = track.timeAt(i + 1);
    k = tb > ta ? clamp((t - ta) / (tb - ta), 0, 1) : 0;
    const dx = r[b + 2] - r[a + 2];
    const dy = r[b + 3] - r[a + 3];
    const dz = r[b + 4] - r[a + 4];
    const cut = dx * dx + dy * dy + dz * dz > TELEPORT * TELEPORT || ((r[a + 1] ^ r[b + 1]) & ALIVE) !== 0;
    if (cut) {
      // A spawn or a death between the rows: the nearer one, as it is.
      if (k >= 0.5) from = b;
      to = -1;
      k = 0;
    }
    if (to >= 0) {
      const inv = tb > ta ? 1000 / (tb - ta) : 0;
      out.vx = dx * inv;
      out.vy = dy * inv;
      out.vz = dz * inv;
    }
  } else if (a < 0) {
    // Not yet in this frame (joined, or the next frame's spawn): only from the next row on.
    if (t < track.timeAt(i + 1) - 1) return false;
    from = b;
    to = -1;
  } else to = -1;
  if (to < 0) {
    out.vx = out.vy = out.vz = 0;
    out.x = r[from + 2];
    out.y = r[from + 3];
    out.z = r[from + 4];
    out.yaw = r[from + 5];
    out.pitch = r[from + 6];
    out.lean = r[from + 9];
  } else {
    out.x = lerp(r[from + 2], r[to + 2], k);
    out.y = lerp(r[from + 3], r[to + 3], k);
    out.z = lerp(r[from + 4], r[to + 4], k);
    out.yaw = lerpAngle(r[from + 5], r[to + 5], k);
    out.pitch = lerp(r[from + 6], r[to + 6], k);
    out.lean = lerp(r[from + 9], r[to + 9], k);
  }
  out.flags = r[from + 1];
  out.weapon = r[from + 7];
  out.health = r[from + 8];
  return true;
}

/**
 * One shot of a clip, frozen (`frames` long: a killcam's SHOT_FRAMES, Play of the Match's POTM_FRAMES): its frames
 * copied out of the recorder's ring (or Play of the Match's saved slot), its events, and the subject's eased crouch and ADS per frame (with the time its rows show each weapon change, the reloads, swings and
 * throws the ghost is rebuilt from).
 */
export function createShotStore(frames = SHOT_FRAMES) {
  const track = createTrack(frames);
  const crouch = new Float32Array(frames);
  const ads = new Float32Array(frames);
  return {
    track,
    crouch,
    ads,
    /** @type {any} the ReplayShot */
    shot: null,
    /** @type {any[]} the events from the shot's first frame (less its lag) to its end, in time order */
    events: [],
    /** Server ms of the subject's own shots (for the hold of its aim). */
    fires: [],
    /** The subject's weapon changes as its rows show them: [{t, from, to}] (wire indices). */
    swaps: [],
    /**
     * The deaths of the shot by their `kill` (not by the rows, which flip `lag` later for the subject's own): [{id, at, until}],
     * `at` the replay's time it shows the kill (shownAt), `until` the server ms of the next spawn (Infinity). A body the
     * replay drew alive becomes a corpse at `at` (REPLAY_EVENT `kill`) and is drawn dead from then.
     */
    deaths: [],
  };
}

/**
 * Freeze a shot out of the recorder: its frames (from `from - lag` to `to` plus the post-roll), its
 * events, the subject's eased crouch and ADS per frame, its own fire times and weapon changes.
 * @param {ReturnType<typeof createShotStore>} store @param {any} shot ReplayShot
 * @param {ReturnType<import('./replayRecorder.js').createRecorder>} rec @param {number} postRoll ms
 */
export function freezeShot(store, shot, rec, postRoll) {
  store.shot = shot;
  const track = store.track;
  track.copyFrom(rec.ring, shot.from - shot.lag - 100, shot.to + postRoll);
  rec.eventsBetween(shot.from - shot.lag - 400, shot.to + postRoll, store.events);
  store.fires.length = 0;
  store.swaps.length = 0;
  store.deaths.length = 0;
  for (const ev of store.events) {
    if (ev.type === 'fire' && ev.id === shot.subject) store.fires.push(ev.time);
    else if (ev.type === 'kill' && ev.victim !== shot.subject) store.deaths.push({ id: ev.victim, at: shownAt(ev, shot), time: ev.time, until: Infinity });
    else if (ev.type === 'spawn') {
      for (const d of store.deaths) if (d.id === ev.id && d.until === Infinity && ev.time > d.time) d.until = ev.time;
    }
  }
  const r = track.rows;
  let c = -1;
  let a = -1;
  let lastT = 0;
  let lastW = -1;
  for (let i = 0; i < track.size; i++) {
    const o = track.rowOf(i, shot.subject);
    const t = track.timeAt(i);
    if (o < 0) {
      store.crouch[i] = c < 0 ? 0 : c;
      store.ads[i] = a < 0 ? 0 : a;
      continue;
    }
    const flags = r[o + 1];
    const wantC = flags & (PFLAG.CROUCHED | PFLAG.DOWNED) ? 1 : 0;
    const wantA = flags & PFLAG.ADS ? 1 : 0;
    const w = r[o + 7];
    const def = WEAPONS[heldWeaponFromWire(w)];
    const dt = c < 0 ? 0 : (t - lastT) / 1000;
    c = c < 0 ? wantC : moveToward(c, wantC, dt / MOVE.CROUCH_TIME);
    a = a < 0 ? wantA : moveToward(a, wantA, def ? dt / def.adsTime : 1);
    if (lastW >= 0 && w !== lastW) store.swaps.push({ t, from: lastW, to: w });
    lastW = w;
    lastT = t;
    store.crouch[i] = c;
    store.ads[i] = a;
  }
  return store;
}

function moveToward(v, target, step) {
  if (v < target) return Math.min(target, v + step);
  return Math.max(target, v - step);
}

/** A track's per-frame value at `t`, linear between frames. */
function frameValue(track, values, t) {
  let i = track.indexAt(t);
  if (i < 0) return values[0];
  if (i + 1 >= track.size) return values[i];
  const ta = track.timeAt(i);
  const tb = track.timeAt(i + 1);
  return lerp(values[i], values[i + 1], tb > ta ? clamp((t - ta) / (tb - ta), 0, 1) : 0);
}

const _a = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, lean: 0, flags: 0, weapon: 0, health: 0, vx: 0, vy: 0, vz: 0 };
const _b = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, lean: 0, flags: 0, weapon: 0, health: 0, vx: 0, vy: 0, vz: 0 };
const _c = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, lean: 0, flags: 0, weapon: 0, health: 0, vx: 0, vy: 0, vz: 0 };
const _lean = { x: 0, y: 0, z: 0 };

/**
 * The subject's aim at `t`, with the hold rule (CONTRACT 7.5): a human's rows carry its recoil kick from
 * the cmd after a shot, so a shot between two rows would draw the aim half kicked. From the row before
 * such a shot the aim is held on (along the turn it was making) until the shot, then eased to the next
 * row: at the shot the crosshair is where the bullet went (less its spread).
 * @param {ReturnType<typeof createShotStore>} store @param {number} t @param {{yaw:number, pitch:number}} out
 * @returns {boolean} false without a row
 */
export function subjectAim(store, t, out) {
  const track = store.track;
  const id = store.shot.subject;
  if (!sampleRow(track, id, t, _a)) return false;
  out.yaw = _a.yaw;
  out.pitch = _a.pitch;
  const i = track.indexAt(t);
  if (i < 0 || i + 1 >= track.size) return true;
  const t0 = track.timeAt(i);
  const t1 = track.timeAt(i + 1);
  let f = -1;
  for (let k = 0; k < store.fires.length; k++) {
    const ft = store.fires[k];
    if (ft > t0 + 0.5 && ft < t1 - 0.5) {
      f = ft;
      break;
    }
  }
  if (f < 0) return true;
  const r = track.rows;
  const o0 = track.rowOf(i, id);
  const o1 = track.rowOf(i + 1, id);
  if (o0 < 0 || o1 < 0) return true;
  // The trend into the row before the shot (the frame before it), else none.
  let yawRate = 0;
  let pitchRate = 0;
  const op = i > 0 ? track.rowOf(i - 1, id) : -1;
  if (op >= 0) {
    const dt = (t0 - track.timeAt(i - 1)) / 1000;
    const dy = wrapPi(r[o0 + 5] - r[op + 5]);
    if (dt > 0 && Math.abs(dy) < HOLD_JUMP_MAX) {
      yawRate = clamp(dy / dt, -HOLD_RATE_MAX, HOLD_RATE_MAX);
      pitchRate = clamp((r[o0 + 6] - r[op + 6]) / dt, -HOLD_RATE_MAX, HOLD_RATE_MAX);
    }
  }
  const atShotYaw = r[o0 + 5] + yawRate * ((f - t0) / 1000);
  const atShotPitch = r[o0 + 6] + pitchRate * ((f - t0) / 1000);
  if (t <= f) {
    out.yaw = r[o0 + 5] + yawRate * ((t - t0) / 1000);
    out.pitch = r[o0 + 6] + pitchRate * ((t - t0) / 1000);
  } else {
    const k = clamp((t - f) / (t1 - f), 0, 1);
    out.yaw = lerpAngle(atShotYaw, r[o1 + 5], k);
    out.pitch = lerp(atShotPitch, r[o1 + 6], k);
  }
  return true;
}

function wrapPi(a) {
  let x = a;
  while (x > Math.PI) x -= 2 * Math.PI;
  while (x < -Math.PI) x += 2 * Math.PI;
  return x;
}

/**
 * The subject's eye: a LocalView-shaped record (x, y, z the eye; yaw, pitch, lean; crouchT, adsProgress,
 * weaponId, speed, onGround, sprinting, sliding, downed, flags). False without a row at `t`.
 * @param {ReturnType<typeof createShotStore>} store @param {number} t server ms @param {any} out
 */
export function subjectView(store, t, out) {
  const track = store.track;
  const id = store.shot.subject;
  if (!sampleRow(track, id, t, _b)) return false;
  subjectAim(store, t, out);
  const crouchT = frameValue(track, store.crouch, t);
  out.crouchT = crouchT;
  out.adsProgress = frameValue(track, store.ads, t);
  out.lean = _b.lean;
  leanOffset(_lean, out.yaw, _b.lean);
  out.x = _b.x + _lean.x;
  out.y = _b.y + eyeHeight(smoothstep(0, 1, crouchT));
  out.z = _b.z + _lean.z;
  out.feetX = _b.x;
  out.feetY = _b.y;
  out.feetZ = _b.z;
  out.flags = _b.flags;
  out.weaponId = heldWeaponFromWire(_b.weapon);
  out.speed = Math.hypot(_b.vx, _b.vz);
  out.vx = _b.vx;
  out.vy = _b.vy;
  out.vz = _b.vz;
  out.onGround = (_b.flags & PFLAG.ON_GROUND) !== 0;
  out.sprinting = (_b.flags & PFLAG.SPRINTING) !== 0;
  out.sliding = (_b.flags & PFLAG.SLIDING) !== 0;
  out.downed = (_b.flags & PFLAG.DOWNED) !== 0;
  out.health = _b.health;
  out.alive = true;
  out.active = true;
  out.firstPerson = true;
  return true;
}

/**
 * The ghost PlayerState of the subject at `t` (the viewmodel's sampleState reads it as the local player's
 * predicted state): what is in the hands, ADS, the reload in progress (from its `reload` event), the bolt
 * or pump after a shot, the holster and draw around a weapon change, the knife swing (from its `melee`
 * strike), the grenade (from its `throw`). Timers are as the sim keeps them (up or down), so sample.js
 * needs no replay path of its own.
 * @param {ReturnType<typeof createShotStore>} store @param {number} t @param {any} view subjectView's
 * @param {any} st a PlayerState (createPlayerState), filled
 */
export function ghostState(store, t, view, st) {
  const id = store.shot.subject;
  const held = view.weaponId;
  const knife = held === MELEE.id;
  st.alive = true;
  st.downed = view.downed;
  st.yaw = view.yaw;
  st.pitch = view.pitch;
  st.vx = view.vx;
  st.vy = view.vy;
  st.vz = view.vz;
  st.onGround = view.onGround;
  st.crouchT = view.crouchT;
  st.adsProgress = view.adsProgress;
  st.sprinting = view.sprinting;
  st.tacSprinting = false;
  st.sliding = view.sliding;
  st.slideTimer = 0;
  st.mantleTimer = 0;
  st.sprintOutTimer = 0;
  st.lean = view.lean;
  if (knife) st.slot = KNIFE_SLOT;
  else {
    st.slot = 0;
    st.weapons[0] = held;
  }
  const def = WEAPONS[held] || null;
  if (def) {
    st.ammo[0] = def.magSize;
    st.reserve[0] = def.reserve;
  }
  st.reloadPhase = RELOAD.NONE;
  st.reloadTimer = 0;
  st.reloadEmpty = false;
  st.reloadInserted = false;
  st.cycleTimer = 0;
  st.switchTimer = 0;
  st.nextSlot = -1;
  st.meleeTimer = 0;
  st.meleeKind = MELEE_KIND.QUICK;
  st.equipPhase = EQUIP_PHASE.NONE;
  st.equipTimer = 0;
  st.cookTimer = 0;
  st.equipKind = EQUIP_KIND.NONE;
  const events = store.events;
  // The newest reload, swing and throw of the subject at or before `t` (and a swing's strike just after it).
  let reload = null;
  let fire = null;
  let strike = null;
  let thrown = null;
  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    if (ev.id !== id) continue;
    if (ev.type === 'melee') {
      // A strike within its swing's lead after `t` is the swing now playing.
      if (ev.time - meleeParams(ev.kind).strikeDelay * 1000 <= t) strike = ev;
      continue;
    }
    if (ev.time > t) continue;
    if (ev.type === 'reload') reload = ev;
    else if (ev.type === 'fire') fire = ev;
    else if (ev.type === 'throw') thrown = ev;
  }
  // The holster before a change and the draw after it (the rows show the new weapon once it is in the hands).
  for (let i = 0; i < store.swaps.length; i++) {
    const s = store.swaps[i];
    const next = heldWeaponFromWire(s.to);
    const prev = heldWeaponFromWire(s.from);
    const drawTime = (WEAPONS[next] || MELEE).drawTime;
    const holsterTime = (WEAPONS[prev] || MELEE).holsterTime;
    if (t >= s.t && t < s.t + drawTime * 1000 && next === held) {
      st.switchTimer = drawTime - (t - s.t) / 1000;
      st.nextSlot = -1;
    } else if (t < s.t && t >= s.t - holsterTime * 1000 && prev === held) {
      st.switchTimer = (s.t - t) / 1000;
      st.nextSlot = 1;
    }
  }
  if (def && reload && WEAPONS[heldWeaponFromWire(reloadWire(reload))] === def) {
    const e = (t - reload.time) / 1000;
    if (def.reloadType === 'shell') {
      // A shell at a time: the start, then a loop per shell, the end once the rows stop showing it.
      const ends = reloadEnd(store, reload.time);
      if (ends >= 0 && t >= ends) {
        const into = (t - ends) / 1000;
        if (into < (def.reloadEndTime || 0.3)) {
          st.reloadPhase = RELOAD.SHELL_END;
          st.reloadTimer = into;
        }
      } else if (e < def.reloadStartTime) {
        st.reloadPhase = RELOAD.SHELL_START;
        st.reloadTimer = e;
      } else {
        st.reloadPhase = RELOAD.SHELL_LOOP;
        st.reloadTimer = (e - def.reloadStartTime) % def.shellTime;
        st.reloadInserted = st.reloadTimer >= def.shellAmmoAt;
      }
    } else {
      const total = reload.empty ? def.reloadEmptyTime : def.reloadTime;
      const ends = reloadEnd(store, reload.time);
      if (e < total && (ends < 0 || t < ends)) {
        st.reloadPhase = RELOAD.MAG;
        st.reloadTimer = e;
        st.reloadEmpty = !!reload.empty;
        st.reloadInserted = e >= (reload.empty ? def.reloadEmptyAmmoAt : def.reloadAmmoAt);
      }
    }
  }
  if (def && fire && def.cycleTime > 0) {
    const left = def.cycleDelay + def.cycleTime - (t - fire.time) / 1000;
    if (left > 0) st.cycleTimer = left;
  }
  if (strike) {
    const p = meleeParams(strike.kind);
    const since = (t - (strike.time - p.strikeDelay * 1000)) / 1000;
    if (since >= 0 && since < p.cooldown) {
      st.meleeKind = strike.kind;
      st.meleeTimer = p.cooldown - since;
    }
  }
  if (thrown) {
    const since = (t - thrown.time) / 1000;
    if (since < THROW_RECOVER) {
      st.equipPhase = EQUIP_PHASE.RECOVER;
      st.equipTimer = since;
      st.equipKind = thrownKind(thrown);
      if (st.equipKind === EQUIP_KIND.TACTICAL) st.tactical = EQUIPMENT_IDS[thrown.kind] || st.tactical;
    }
  }
  if (st.equipPhase === EQUIP_PHASE.NONE && view.flags & PFLAG.EQUIP) {
    // Cooking or winding up: the throw to come (if the clip has it) says which and how far along.
    const next = nextThrow(store, id, t);
    const windupFrom = next ? next.time - THROW_WINDUP * 1000 : Infinity;
    st.equipKind = next ? thrownKind(next) : EQUIP_KIND.LETHAL;
    if (next && st.equipKind === EQUIP_KIND.TACTICAL) st.tactical = EQUIPMENT_IDS[next.kind] || st.tactical;
    if (t >= windupFrom) {
      st.equipPhase = EQUIP_PHASE.WINDUP;
      st.equipTimer = (t - windupFrom) / 1000;
    } else {
      st.equipPhase = st.equipKind === EQUIP_KIND.LETHAL ? EQUIP_PHASE.COOK : EQUIP_PHASE.WINDUP;
      st.equipTimer = 0;
    }
    st.cookTimer = st.equipTimer;
  }
  return st;
}

const reloadWire = (ev) => ev.w;
function thrownKind(ev) {
  const id = EQUIPMENT_IDS[ev.kind];
  return id && id !== LETHAL_ID && EQUIPMENT[id] ? EQUIP_KIND.TACTICAL : EQUIP_KIND.LETHAL;
}
function nextThrow(store, id, t) {
  for (const ev of store.events) if (ev.type === 'throw' && ev.id === id && ev.time > t) return ev;
  return null;
}
/** When the subject's rows stop showing the reload begun at `from` (server ms), -1 if not within the shot. */
function reloadEnd(store, from) {
  const track = store.track;
  const id = store.shot.subject;
  let i = Math.max(0, track.indexAt(from));
  let seen = false;
  for (; i < track.size; i++) {
    const o = track.rowOf(i, id);
    if (o < 0) continue;
    const on = (track.rows[o + 1] & PFLAG.RELOADING) !== 0;
    if (on) seen = true;
    else if (seen) return track.timeAt(i);
  }
  return -1;
}

/**
 * The views of everyone but the subject at `t - lag` (RemotePlayerView-shaped, in `views`, from `pool`):
 * the subject's enemies flagged `enemy` as the subject saw them; the victim (`you`, from its own `self`
 * rows) held in its last living pose once it falls, so the freeze shows the kill, not an empty spot.
 * @param {ReturnType<typeof createShotStore>} store @param {number} t @param {object} who
 * @param {number} who.you @param {(id:number) => any} who.info {name, team, isBot} at the clip's start
 * @param {(a:number, b:number) => boolean} who.enemies
 * @param {any[]} views @param {any[]} pool
 */
export function otherViews(store, t, who, views, pool) {
  views.length = 0;
  const track = store.track;
  const shot = store.shot;
  if (track.size === 0) return views;
  const at = t - shot.lag;
  let i = track.indexAt(at);
  if (i < 0) i = 0;
  const s = track.slot(i);
  const n = track.counts[s];
  const base = s * MAX_ROWS * ROW;
  for (let k = 0; k < n; k++) {
    const id = track.rows[base + k * ROW];
    if (id === shot.subject) continue;
    if (!sampleRow(track, id, at, _c)) continue;
    let alive = (_c.flags & ALIVE) !== 0;
    if (!alive && id === who.you && heldAlive(track, id, at, _c)) alive = true;
    // Dead from the moment the replay shows its kill (its corpse falls then), until its next spawn; the held victim never.
    else if (alive && id !== who.you && diedBy(store, id, t, at)) alive = false;
    const v = pool[views.length] || (pool[views.length] = { id: 0, name: '', team: 0, isBot: false, enemy: false, alive: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, flags: 0, weaponId: '', health: 0, lean: 0 });
    const info = who.info(id);
    v.id = id;
    v.name = info ? info.name : '';
    v.team = info ? info.team : 0;
    v.isBot = info ? !!info.isBot : false;
    v.enemy = who.enemies(shot.subject, id);
    v.alive = alive;
    v.x = _c.x;
    v.y = _c.y;
    v.z = _c.z;
    v.vx = _c.vx;
    v.vy = _c.vy;
    v.vz = _c.vz;
    v.yaw = _c.yaw;
    v.pitch = _c.pitch;
    v.lean = _c.lean;
    v.flags = alive ? _c.flags | ALIVE : _c.flags;
    v.weaponId = heldWeaponFromWire(_c.weapon);
    v.health = _c.health;
    views.push(v);
  }
  return views;
}

/** Has the replay shown `id`'s kill by `t` (and its rows at `at` not yet its next life)? */
function diedBy(store, id, t, at) {
  const list = store.deaths;
  for (let i = 0; i < list.length; i++) {
    const d = list[i];
    if (d.id === id && t >= d.at && at < d.until) return true;
  }
  return false;
}

/** The victim's last living row before `at` (it is drawn there through the freeze). */
function heldAlive(track, id, at, out) {
  for (let i = track.indexAt(at); i >= 0; i--) {
    const o = track.rowOf(i, id);
    if (o < 0 || (track.rows[o + 1] & ALIVE) === 0) continue;
    const r = track.rows;
    out.x = r[o + 2];
    out.y = r[o + 3];
    out.z = r[o + 4];
    out.yaw = r[o + 5];
    out.pitch = r[o + 6];
    out.lean = r[o + 9];
    out.flags = r[o + 1];
    out.weapon = r[o + 7];
    out.health = r[o + 8];
    out.vx = out.vy = out.vz = 0;
    return true;
  }
  return false;
}

/**
 * The grenades in flight at `t` (getProjectiles-shaped, {id, kind, x, y, z, vx, vy, vz, owner}).
 * @param {ReturnType<typeof createShotStore>} store @param {number} t @param {any[]} views @param {any[]} pool
 */
export function projectileViews(store, t, views, pool) {
  views.length = 0;
  const track = store.track;
  if (track.size === 0) return views;
  let i = track.indexAt(t);
  if (i < 0) return views;
  const sa = track.slot(i);
  const j = i + 1 < track.size ? i + 1 : i;
  const sb = track.slot(j);
  const ta = track.timeAt(i);
  const tb = track.timeAt(j);
  const k = tb > ta ? clamp((t - ta) / (tb - ta), 0, 1) : 0;
  const p = track.projs;
  for (let m = 0; m < track.pcounts[sa]; m++) {
    const o = (sa * MAX_PROJ + m) * PROJ;
    const id = p[o];
    let ob = -1;
    for (let q = 0; q < track.pcounts[sb]; q++) if (p[(sb * MAX_PROJ + q) * PROJ] === id) ob = (sb * MAX_PROJ + q) * PROJ;
    const v = pool[views.length] || (pool[views.length] = { id: 0, kind: 'frag', x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, owner: 0 });
    v.id = id;
    v.kind = EQUIPMENT_IDS[p[o + 1]] || 'frag';
    v.owner = p[o + 5];
    if (ob >= 0 && j !== i) {
      v.x = lerp(p[o + 2], p[ob + 2], k);
      v.y = lerp(p[o + 3], p[ob + 3], k);
      v.z = lerp(p[o + 4], p[ob + 4], k);
      const inv = 1000 / (tb - ta);
      v.vx = (p[ob + 2] - p[o + 2]) * inv;
      v.vy = (p[ob + 3] - p[o + 3]) * inv;
      v.vz = (p[ob + 4] - p[o + 4]) * inv;
    } else {
      v.x = p[o + 2];
      v.y = p[o + 3];
      v.z = p[o + 4];
      v.vx = v.vy = v.vz = 0;
    }
    views.push(v);
  }
  return views;
}

/**
 * When an event of the shot is shown (server ms on the replay's clock): the subject's own and its hits at
 * their time; everyone else's `lag` later (they are drawn `lag` behind); a blast and a bounce at theirs
 * (the grenades are drawn on the server's clock).
 */
export function shownAt(ev, shot) {
  switch (ev.type) {
    case 'fire':
    case 'reload':
    case 'melee':
    case 'throw':
      return ev.id === shot.subject ? ev.time : ev.time + shot.lag;
    case 'hit':
      return ev.attacker === shot.subject ? ev.time : ev.time + shot.lag;
    case 'kill':
      return ev.killer === shot.subject ? ev.time : ev.time + shot.lag;
    case 'explode':
    case 'bounce':
      return ev.time;
    default:
      return -1;
  }
}

/** The ghost PlayerState's record (one per player of the killcam). */
export function createGhost() {
  return createPlayerState(0);
}
