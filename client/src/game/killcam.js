// The killcam (CONTRACT 7.5 "Killcam", 9.3): see how you died, from your killer's eyes. A chunk of its own,
// loaded with a match (serverEvents.js), as `g.killcam`. It records every snapshot (replayRecorder.js);
// at the local player's death it picks the clip (replayClip.js), lets the death camera play its beat
// (KILLCAM.LEAD) while the killer's gun and the bodies are prepared, freezes the clip's shots out of the
// ring, flashes into the replay (replay.js) and plays it until its end, a skip (a fresh jump press), the
// loadout board ([L], the death card's button) or the respawn, whichever comes first. It never delays the
// respawn and never writes the local player's angles, renderTime or cmds.
//
// The game's seams (all optional-chained): session.onSnapshot -> record; game.update -> update; the camera
// rig's 'replay' mode -> cameraPose; the getters getReplay / getReplayViews / getViewSubject /
// getProjectiles / getScopeOverlay; serverEvents holds the live world's fx and sounds back while it plays.

import { EV } from '../../../shared/events.js';
import { BUTTON, PFLAG, MEDALS, medalIds } from '../../../shared/constants.js';
import { WEAPONS, WEAPON_IDS, MELEE, EQUIPMENT, EQUIPMENT_IDS, CAUSE_IDS, causeName } from '../../../shared/weapons.js';
import { verticalFov, adsFov } from '../../../shared/ballistics.js';
import { aimFeel, scopeOverlayFor, scopeAlpha } from '../../../shared/aimFeel.js';
import { leanRoll } from '../../../shared/pose.js';
import { createShotEvent, fillRemoteShot } from '../../../shared/simEvents.js';
import { createRecorder } from './replayRecorder.js';
import { KILLCAM, chooseClip, buildTimeline, sampleTimeline, createSkipGate } from './replayClip.js';
import { createShotStore, freezeShot, subjectView, ghostState, otherViews, projectileViews, shownAt, createGhost } from './replay.js';

export { KILLCAM };
const MEDAL_NAMES = Object.fromEntries(MEDALS.map((m) => [m.id, m.name]));
const NONE = Object.freeze([]);

/**
 * The medals the killer earned on you, by name, from the kill's `medals` bits (streaks' medal work adds
 * to them; absent or 0: none).
 * @param {any} kill the decoded `kill` @returns {string[]}
 */
export function medalsOnYou(kill) {
  const bits = kill && Number.isFinite(kill.medals) ? kill.medals : 0;
  if (!bits) return [];
  return medalIds(bits).map((id) => MEDAL_NAMES[id] || String(id).toUpperCase());
}

/** What killed you, in the plate's words: the gun's name, the knife, the frag. */
export function weaponWords(cause) {
  if (WEAPONS[cause]) return WEAPONS[cause].name;
  if (cause === MELEE.id) return 'Knife';
  if (EQUIPMENT[cause]) return EQUIPMENT[cause].name || causeName(cause);
  return causeName(cause);
}

/** @param {any} g the game's shared state (game/index.js) */
export function createKillcam(g) {
  const ctx = g.ctx;
  const rec = createRecorder();
  const stores = [createShotStore(), createShotStore()];
  const ghost = createGhost();
  const subject = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, lean: 0, crouchT: 0, adsProgress: 0, weaponId: '', speed: 0, vx: 0, vy: 0, vz: 0, onGround: true, sprinting: false, sliding: false, downed: false, health: 100, alive: true, active: true, firstPerson: true, flags: 0, feetX: 0, feetY: 0, feetZ: 0, fov: 60, scopeFov: 60 };
  const subjectRecord = { id: 0, view: subject, state: ghost, team: 0, camo: 'stock' };
  const views = [];
  const viewPool = [];
  const projs = [];
  const projPool = [];
  const skip = createSkipGate();
  const at = { shot: 0, time: 0, held: false, done: false };
  const shotEv = createShotEvent();
  const offs = [];
  /** The HUD's record (getReplay): kept current while a killcam runs, `active` false otherwise. */
  const hud = {
    active: false, phase: 'idle', kind: 'killcam', shot: 0, shots: 0, label: 'killed', subjectId: 0, subjectName: '', killerId: 0, killerName: '',
    dropperId: 0, dropperName: '', cause: '', weapon: '', headshot: false, killerHp: 0, medals: NONE, progress: 0, held: false, rate: 1, scoped: false,
    hits: 0, reason: '',
  };
  const stateEv = { active: false, phase: 'idle', kind: 'killcam', subjectId: 0, victimId: 0, label: '', shot: 0, shots: 0, reason: '', weapons: NONE, camos: NONE, team: 0 };

  /** idle | lead | cut | play */
  let phase = 'idle';
  let since = 0;
  let wall = 0;
  /** @type {{shots: any[], timeline: any, info: Map<number, any>, kill: any, mode: string} | null} */
  let clip = null;
  let shotIndex = -1;
  let lastTime = 0;
  let prevTime = 0;
  let steps = -1;
  /** A dev replay of the last clip (game.killcam): the camera shows it even while alive. */
  let forced = false;
  let lastClip = null;

  const setting = () => ctx.settings?.get?.('killcam') !== false;

  function infoOf(id) {
    return clip ? clip.info.get(id) || null : null;
  }
  function enemies(a, b) {
    if (a === b) return false;
    const mode = clip ? clip.mode : '';
    if (mode === 'ffa' || mode === 'gungame') return true;
    const ia = infoOf(a);
    const ib = infoOf(b);
    return !ia || !ib || ia.team !== ib.team;
  }
  const who = { you: 0, info: infoOf, enemies };

  /** The first server ms from t0 at which `id` is on record alive, through to t1; -1 when it is not alive at t1. */
  function availableFrom(id, t0, t1) {
    const ring = rec.ring;
    let i = ring.indexAt(t1);
    if (i < 0) return -1;
    const alive = (k) => {
      const o = ring.rowOf(k, id);
      return o >= 0 && (ring.rows[o + 1] & PFLAG.ALIVE) !== 0;
    };
    if (!alive(i)) return -1;
    let first = ring.timeAt(i);
    while (i > 0 && ring.timeAt(i - 1) >= t0 - 40 && alive(i - 1)) {
      i--;
      first = ring.timeAt(i);
    }
    return first <= t0 ? t0 : first;
  }

  function emitState(p) {
    stateEv.active = p === 'play';
    stateEv.phase = p;
    stateEv.subjectId = hud.subjectId;
    stateEv.victimId = g.you;
    stateEv.label = hud.label;
    stateEv.shot = hud.shot;
    stateEv.shots = hud.shots;
    stateEv.reason = hud.reason;
    g.events.emit(EV.REPLAY_STATE, stateEv);
  }

  /** The local player was killed (its `kill` drained): choose the clip, start the beat. */
  function onLocalKill(ev, snap) {
    end('');
    if (!setting() || g.offline) return;
    // A panel up at the death (the spawn swap's board, the Pause): the player is in it, and a killcam would
    // play unseen behind it (only a panel opened later says so: UI_PANEL_CHANGED).
    if (ctx.shell?.getPanel?.()) {
      hud.reason = 'panel';
      return;
    }
    let fin = 0;
    for (const e of snap.events) if (e.type === 'finish' && e.id === g.you) fin = e.bleed ? 2 : 1;
    const cause = CAUSE_IDS[ev.cause] || 'world';
    const picked = chooseClip({
      you: g.you, killer: ev.killer, cause, time: ev.time, lag: ev.lag | 0, fin, down: rec.getDown(),
      throwBefore: (id, before) => rec.lastEvent((e) => e.type === 'throw' && e.id === id, before, before - 4000)?.time ?? -1,
      availableFrom,
    });
    hud.reason = picked.reason;
    if (picked.shots.length === 0) return;
    const info = new Map();
    for (const p of g.room?.players || []) info.set(p.id, { name: p.name, team: p.team, isBot: !!p.isBot, camo: p.camo || 'stock' });
    clip = { shots: picked.shots, timeline: buildTimeline(picked.shots), info, kill: ev, mode: g.room?.settings?.mode || '' };
    lastClip = clip;
    const first = picked.shots[0];
    const last = picked.shots[picked.shots.length - 1];
    hud.killerId = ev.killer;
    hud.killerName = info.get(ev.killer)?.name || g.getPlayerName(ev.killer);
    hud.dropperId = picked.shots.length > 1 || first.label === 'bled' ? first.subject : 0;
    hud.dropperName = hud.dropperId ? info.get(hud.dropperId)?.name || '' : '';
    hud.cause = cause;
    hud.weapon = weaponWords(cause);
    hud.headshot = !!ev.headshot;
    hud.killerHp = ev.killerHp | 0;
    hud.medals = medalsOnYou(ev);
    hud.shots = picked.shots.length;
    hud.shot = 0;
    hud.label = first.label;
    hud.subjectId = first.subject;
    hud.hits = 0;
    phase = 'lead';
    since = 0;
    forced = false;
    // The guns the subjects hold in the clip, each in its holder's camo (a two-shot's dropper and finisher
    // can differ), built during the beat (viewmodel, characters): `weapons[i]` in `camos[i]`.
    const weapons = [];
    const camos = [];
    for (const s of picked.shots) {
      const camo = info.get(s.subject)?.camo || 'stock';
      const i = rec.ring.indexAt(s.moment);
      for (let k = Math.max(0, rec.ring.indexAt(s.from)); k <= i && k >= 0; k++) {
        const o = rec.ring.rowOf(k, s.subject);
        if (o < 0) continue;
        const w = rec.ring.rows[o + 7];
        let seen = false;
        for (let j = 0; j < weapons.length && !seen; j++) seen = weapons[j] === w && camos[j] === camo;
        if (!seen) {
          weapons.push(w);
          camos.push(camo);
        }
      }
    }
    stateEv.weapons = weapons;
    stateEv.camos = camos;
    stateEv.team = info.get(last.subject)?.team || 0;
    emitState('lead');
  }

  /** Into the replay: the shots frozen out of the ring (not again for a dev replay), the flash, the first frame held. */
  function begin(fresh = true) {
    const shots = clip.shots;
    for (let i = 0; i < shots.length; i++) {
      if (fresh) freezeShot(stores[i], shots[i], rec, KILLCAM.POST_ROLL_MS);
      if (stores[i].track.size < 2 || stores[i].shot !== shots[i]) {
        end('missing');
        return;
      }
    }
    phase = 'cut';
    wall = 0;
    shotIndex = 0;
    lastTime = shots[0].from - 1;
    prevTime = shots[0].from;
    skip.reset();
    who.you = g.you;
    hud.active = true;
    hud.phase = 'cut';
    // Nothing of the last killcam on its first frame (its progress, its moment, its lens).
    hud.progress = 0;
    hud.held = true;
    hud.rate = 0;
    hud.scoped = false;
    hud.shot = 0;
    hud.label = shots[0].label;
    hud.subjectId = shots[0].subject;
    setSubject(0);
    sample(0, shots[0].from, 0);
    emitState('play');
  }

  function setSubject(index) {
    const s = clip.shots[index];
    const info = infoOf(s.subject);
    subjectRecord.id = s.subject;
    subjectRecord.team = info ? info.team : 0;
    subjectRecord.camo = info ? info.camo : 'stock';
    ghost.id = s.subject;
    ghost.team = subjectRecord.team;
  }

  /** The shot `index` at server time `t`: the subject's eye and ghost, everyone else, the grenades, the events since the last frame. */
  function sample(index, t, dt) {
    const store = stores[index];
    if (!subjectView(store, t, subject)) return;
    ghostState(store, t, subject, ghost);
    otherViews(store, t, who, views, viewPool);
    projectileViews(store, t, projs, projPool);
    hud.rate = dt > 0 ? Math.max(0, (t - prevTime) / (dt * 1000)) : 0;
    prevTime = t;
    if (t <= lastTime) return;
    const events = store.events;
    const shot = store.shot;
    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      const when = shownAt(ev, shot);
      if (when > lastTime && when <= t) present(ev, shot);
    }
    lastTime = t;
  }

  /** An event of the replay, to the bus as REPLAY_EVENT (fx, audio, characters, viewmodel and the HUD draw it). */
  function present(ev, shot) {
    const own = (id) => id === shot.subject;
    let out = null;
    switch (ev.type) {
      case 'fire': {
        if (!ctx.world) return;
        const v = own(ev.id) ? null : findView(ev.id);
        fillRemoteShot(shotEv, ev, ctx.world, own(ev.id) ? subject.adsProgress > 0.5 : !!v && (v.flags & PFLAG.ADS) !== 0, 0);
        out = { type: 'fire', playerId: ev.id, subject: own(ev.id), shot: shotEv, weaponId: shotEv.weaponId };
        break;
      }
      case 'hit':
        if (own(ev.attacker) && ev.victim !== ev.attacker) hud.hits++;
        out = {
          type: 'hit', subject: own(ev.attacker), victimId: ev.victim, attackerId: ev.attacker, damage: ev.dmg, zone: ev.zone, x: ev.x, y: ev.y, z: ev.z,
          fatal: ev.fatal, cause: CAUSE_IDS[ev.cause] || 'world', victimHp: ev.hp, sx: ev.sx, sy: ev.sy, sz: ev.sz, victimSubject: own(ev.victim),
        };
        break;
      case 'reload': {
        const v = own(ev.id) ? subject : findView(ev.id);
        out = { type: 'reload', subject: own(ev.id), playerId: ev.id, weaponId: WEAPON_IDS[ev.w] || '', empty: !!ev.empty, x: v ? v.x : 0, y: v ? v.y : 0, z: v ? v.z : 0 };
        break;
      }
      case 'melee':
        out = { type: 'melee', subject: own(ev.id), playerId: ev.id, hit: ev.hit, x: ev.x, y: ev.y, z: ev.z, surface: '', victimId: ev.victim, kill: ev.kill === true, kind: ev.kind };
        break;
      case 'throw':
        out = { type: 'throw', subject: own(ev.id), playerId: ev.id, kind: EQUIPMENT_IDS[ev.kind] || 'frag', projId: ev.projId, x: ev.x, y: ev.y, z: ev.z, vx: ev.vx, vy: ev.vy, vz: ev.vz, fuse: ev.fuse };
        break;
      case 'explode': {
        const d = Math.hypot(ev.x - subject.x, ev.y - subject.y, ev.z - subject.z);
        out = { type: 'explode', subject: own(ev.owner), kind: EQUIPMENT_IDS[ev.kind] || 'frag', x: ev.x, y: ev.y, z: ev.z, ownerId: ev.owner, projId: ev.projId, distance: d };
        break;
      }
      case 'bounce':
        out = { type: 'bounce', subject: false, kind: EQUIPMENT_IDS[ev.kind] || 'frag', projId: ev.projId, x: ev.x, y: ev.y, z: ev.z, speed: ev.speed, surface: '' };
        break;
      default:
        return;
    }
    g.events.emit(EV.REPLAY_EVENT, out);
  }

  function findView(id) {
    for (let i = 0; i < views.length; i++) if (views[i].id === id) return views[i];
    return null;
  }

  /**
   * The killcam ends: `done` (it played out), `skip`, `loadout` (the board), `spawn`, `abort` (the match or
   * the room is gone), `missing` (its frames were not there). The death camera takes over (a hard cut).
   */
  function end(reason) {
    if (phase === 'idle') return;
    const wasPlaying = phase === 'cut' || phase === 'play';
    phase = 'idle';
    forced = false;
    hud.active = false;
    hud.phase = 'idle';
    hud.reason = reason;
    views.length = 0;
    projs.length = 0;
    if (wasPlaying || reason) emitState('end');
  }

  /** Per frame (game.update, before the camera rig decides). */
  function update(dt) {
    if (phase === 'idle') return;
    if (!forced && (!g.match || !g.localDead)) {
      end(g.match ? 'spawn' : 'abort');
      return;
    }
    since += dt;
    if (phase === 'lead') {
      if (since >= KILLCAM.LEAD) begin();
      return;
    }
    if (phase === 'cut') {
      hud.held = true;
      hud.progress = 0;
      if (since < KILLCAM.LEAD + KILLCAM.CUT) return;
      phase = 'play';
      hud.phase = 'play';
    }
    wall += dt;
    sampleTimeline(clip.timeline, wall, at);
    if (at.done) {
      end('done');
      return;
    }
    if (at.shot !== shotIndex) {
      shotIndex = at.shot;
      const s = clip.shots[shotIndex];
      lastTime = s.from - 1;
      prevTime = s.from;
      hud.shot = shotIndex;
      hud.label = s.label;
      hud.subjectId = s.subject;
      setSubject(shotIndex);
      emitState('play');
    }
    hud.held = at.held;
    hud.progress = clip.timeline.duration > 0 ? Math.min(1, wall / clip.timeline.duration) : 1;
    sample(shotIndex, at.time, dt);
    // Skip: a fresh press of the jump key (localPlayer reads the devices every fixed step, even while dead).
    if (g.buttonSteps !== steps) {
      steps = g.buttonSteps;
      if (skip.update(((g.buttonsNow || 0) & BUTTON.JUMP) !== 0, wall)) end('skip');
    }
  }

  /**
   * The world camera of the replay (the rig's 'replay' mode): the subject's eye, its lean's roll, the FOV the
   * subject's gun and ADS would give this player's own settings; the scope lens armed as in play.
   * @param {any} pose the rig's
   */
  function cameraPose(pose) {
    pose.x = subject.x;
    pose.y = subject.y;
    pose.z = subject.z;
    pose.yaw = subject.yaw;
    pose.pitch = subject.pitch;
    pose.roll = leanRoll(subject.lean || 0);
    const def = WEAPONS[subject.weaponId] || null;
    const hip = verticalFov(ctx.settings?.get?.('fov') || 90);
    const aim = def ? adsFov(hip, def, subject.adsProgress, g.scopeZoom.zoomFor(def)) : hip;
    pose.fov = def && def.scopeOverlay ? hip : aim;
    subject.fov = pose.fov;
    subject.scopeFov = aim;
    const feel = aimFeel(ctx.settings?.get?.('aimFeel'));
    const amount = def ? scopeAlpha(scopeOverlayFor(def, subject.adsProgress, feel), feel) : 0;
    hud.scoped = amount > 0.5;
    if (amount > 0) ctx.engine?.setScopeLens?.(amount, aim);
  }

  const on = (name, fn) => offs.push(g.events.on(name, fn));
  on(EV.UI_PANEL_CHANGED, (p) => {
    if (p && p.panel === 'loadout') end('loadout');
  });
  on(EV.MATCH_END, () => end('abort'));
  on(EV.MATCH_CLOSED, () => {
    end('abort');
    rec.clear();
  });
  on(EV.ROOM_LEFT, () => end('abort'));

  const api = {
    recorder: rec,
    hud,
    /** One snapshot (session.onSnapshot, before its events are handled). */
    record(snap) {
      if (rec.getLocalId() !== g.you) rec.setLocalId(g.you);
      rec.record(snap);
      const list = snap.events;
      for (let i = 0; i < list.length; i++) {
        const ev = list[i];
        if (ev.type === 'kill' && ev.victim === g.you && g.you) onLocalKill(ev, snap);
        else if (ev.type === 'spawn' && ev.id === g.you && phase !== 'idle' && !forced) end('spawn');
      }
    },
    update,
    end,
    cameraPose,
    /** The camera shows the replay (its cut or its play). */
    viewing: () => phase === 'cut' || phase === 'play',
    /** A killcam is under way (its beat included): live world fx are held back from the cut on. */
    phase: () => phase,
    getViews: () => (phase === 'cut' || phase === 'play' ? views : NONE),
    getProjectiles: () => projs,
    getSubject: () => (phase === 'cut' || phase === 'play' ? subjectRecord : null),
    /** Dev (game.killcam): replay the last clip again from its cut, while alive too. */
    replayLast() {
      if (!lastClip || phase !== 'idle') return false;
      clip = lastClip;
      phase = 'lead';
      since = KILLCAM.LEAD;
      begin(false);
      if (phase !== 'idle') forced = true;
      return phase !== 'idle';
    },
    dispose() {
      for (const off of offs) off();
      offs.length = 0;
    },
  };
  // The last killcam again (screenshots, clips): `game.killcam`, registered by this chunk when it loads.
  ctx.debug?.registerCommand?.('game.killcam', () => api.replayLast());
  return api;
}

