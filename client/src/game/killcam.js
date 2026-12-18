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
//
// Play of the Match (7.5 "Play of the Match") is this same player with `kind` 'potm': potm.js keeps the match's best
// moment as it happens (fed here, after the recorder), and at the match's end (session.onMatchEnd -> matchEnd) it plays
// before the Debrief: the live world's beat, a title card (the replay's guns and bodies made under it), the replay from
// its player's eyes, a hold on the moment that fades out, then MATCH_END (held back until then) takes the app to the
// Debrief. The star's guns are made as the moment happens (the viewmodel's rig, through the tracker), so the card's
// lead finds them ready. No clip (a late joiner, nothing scored): MATCH_END at once, as before.

import { EV } from '../../../shared/events.js';
import { BUTTON, MODE, PFLAG, MEDALS, medalIds } from '../../../shared/constants.js';
import { WEAPONS, WEAPON_IDS, MELEE, EQUIPMENT, EQUIPMENT_IDS, CAUSE_IDS, causeName } from '../../../shared/weapons.js';
import { verticalFov, adsFov } from '../../../shared/ballistics.js';
import { aimFeel, scopeOverlayFor, scopeAlpha } from '../../../shared/aimFeel.js';
import { leanRoll } from '../../../shared/pose.js';
import { createShotEvent, fillRemoteShot } from '../../../shared/simEvents.js';
import { createRecorder, ROW, MAX_ROWS } from './replayRecorder.js';
import { KILLCAM, chooseClip, buildTimeline, sampleTimeline, createSkipGate } from './replayClip.js';
import { createShotStore, freezeShot, subjectView, ghostState, otherViews, projectileViews, shownAt, createGhost } from './replay.js';
import { createPotmTracker, momentWords, POTM_SHOW, POTM_FRAMES } from './potm.js';
import { timeScaleAt, slowAmountAt } from './slowmo.js';
import { outcomeCard, FINALE } from './outcomeMoment.js';

export { KILLCAM, POTM_SHOW, FINALE };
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
  /** Play of the Match: the match's best moment (potm.js) and the store its replay plays from (made at its first use). */
  const potm = createPotmTracker({ prepare: prepareSubjectRig });
  let potmStores = null;
  /** The saved slot as freezeShot reads a recorder (its track as the ring, its events). */
  const slotSource = {
    ring: potm.slot.track,
    eventsBetween(t0, t1, out) {
      out.length = 0;
      for (const ev of potm.slot.events) if (ev.time >= t0 && ev.time <= t1) out.push(ev);
      return out;
    },
  };
  const ghost = createGhost();
  const subject = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, lean: 0, crouchT: 0, adsProgress: 0, weaponId: '', speed: 0, vx: 0, vy: 0, vz: 0, onGround: true, sprinting: false, sliding: false, health: 100, alive: true, active: true, firstPerson: true, flags: 0, feetX: 0, feetY: 0, feetZ: 0, fov: 60, scopeFov: 60 };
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
    active: false, phase: 'idle', kind: 'killcam', shot: 0, shots: 0, label: 'killed', subjectId: 0, subjectName: '', killerId: 0, killerName: '', victimId: 0,
    cause: '', weapon: '', headshot: false, killerHp: 0, medals: NONE, progress: 0, held: false, rate: 1, scoped: false,
    /** The slow-motion beat (7.5): how far the time is bent (0..1) under the outcome's card. */
    slow: 0,
    /** The world's time factor under the outcome's card (1, or the bend's rate). */
    scale: 1,
    hits: 0, reason: '',
    /** The Play of the Match's own verdict at the match's end ('potm', or why it declined: potm.js finish), kept under the finale's `reason`. */
    pickedReason: '',
    /** Play of the Match: the moment's words (momentWords), and its hold's last OUTRO seconds (the fade to black). */
    words: NONE, outro: false,
    /** The match's outcome ('victory' | 'defeat' | 'draw'), for the end-of-match card. */
    outcome: '',
    /** The outcome moment's card: its label, the score line and the MVP's line. */
    cardLabel: '', cardName: '', cardWords: '',
  };
  const stateEv = {
    active: false, phase: 'idle', kind: 'killcam', subjectId: 0, victimId: 0, label: '', shot: 0, shots: 0, reason: '', weapons: NONE, camos: NONE, team: 0,
    /** `lead`: soldiers the replay may draw (the roster makes spares for them), and promises a consumer adds that the card waits for. */
    spares: 2, wait: [],
  };

  /** killcam (a local death) | potm (Play of the Match) */
  let kind = 'killcam';
  /** Play of the Match's MATCH_END, held back until its replay is over (null: none waits). */
  let pendingEnd = null;
  /** The match's result and outcome, kept for the outcome moment that follows the Play of the Match. */
  let finaleResult = null;
  let finaleOutcome = '';
  /** Play of the Match's warm: the lead sent, its consumers' promises settled, frames drawn since. */
  let leadSent = false;
  let warmReady = false;
  let warmFrames = 0;
  let titleAt = 0;
  let cutAt = 0;
  /** Play of the Match's start on the wall clock (performance.now ms; a tool's lockstep drives that clock too). */
  let wallStart = 0;
  const wallNow = () => (g.wallNow ? g.wallNow() : performance.now());
  /** The frame's own wall clock (ms): the replay's clock follows it, not the game's clamped frame time. */
  let frameNow = 0;
  /** idle | lead | cut | play; Play of the Match: beat | title | cut | play */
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
    if (mode === MODE.DEATHMATCH) return true;
    const ia = infoOf(a);
    const ib = infoOf(b);
    return !ia || !ib || ia.team !== ib.team;
  }
  const who = { you: 0, info: infoOf, enemies };

  /**
   * The first server ms from t0 at which `id` is on record alive, through to t1; -1 when it is not alive at t1.
   * `ring`: the recorder's (a death), or Play of the Match's saved track.
   */
  function availableFrom(id, t0, t1, ring = rec.ring) {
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
    stateEv.kind = kind;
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
    // Play of the Match has the screen (no kill comes after the match's end; a dev replay of one only).
    if (kind === 'potm' && phase !== 'idle') return;
    end('');
    if (!setting() || g.offline) return;
    // A panel up at the death (the spawn swap's board, the Pause): the player is in it, and a killcam would
    // play unseen behind it (only a panel opened later says so: UI_PANEL_CHANGED).
    if (ctx.shell?.getPanel?.()) {
      hud.reason = 'panel';
      return;
    }
    const cause = CAUSE_IDS[ev.cause] || 'world';
    const picked = chooseClip({
      you: g.you, killer: ev.killer, cause, time: ev.time, lag: ev.lag | 0,
      throwBefore: (id, before) => rec.lastEvent((e) => e.type === 'throw' && e.id === id, before, before - 4000)?.time ?? -1,
      availableFrom,
    });
    hud.reason = picked.reason;
    if (picked.shots.length === 0) return;
    const info = new Map();
    for (const p of g.room?.players || []) info.set(p.id, { name: p.name, team: p.team, isBot: !!p.isBot, camo: p.camo || 'stock' });
    clip = { shots: picked.shots, timeline: buildTimeline(picked.shots), info, kill: ev, mode: g.room?.settings?.mode || '', kind: 'killcam', stores, source: rec, victim: g.you };
    lastClip = clip;
    const first = picked.shots[0];
    hud.killerId = ev.killer;
    hud.killerName = info.get(ev.killer)?.name || g.getPlayerName(ev.killer);
    hud.cause = cause;
    hud.weapon = weaponWords(cause);
    hud.headshot = !!ev.headshot;
    hud.killerHp = ev.killerHp | 0;
    hud.medals = medalsOnYou(ev);
    hud.kind = 'killcam';
    hud.words = NONE;
    hud.subjectName = '';
    hud.shots = picked.shots.length;
    hud.shot = 0;
    hud.label = first.label;
    hud.subjectId = first.subject;
    hud.victimId = g.you;
    hud.hits = 0;
    phase = 'lead';
    since = 0;
    forced = false;
    lead(picked.shots, rec.ring, info, 2);
  }

  /**
   * The lead's record: the guns the subjects hold in the clip, each in its holder's camo, built during the beat
   * (viewmodel, characters): `weapons[i]` in `camos[i]`; the soldiers the roster may need (`spares`); a fresh
   * `wait` list for the promises of what is being made.
   */
  function lead(shots, ring, info, spares) {
    const weapons = [];
    const camos = [];
    for (const s of shots) {
      const camo = info.get(s.subject)?.camo || 'stock';
      const i = ring.indexAt(s.moment);
      for (let k = Math.max(0, ring.indexAt(s.from)); k <= i && k >= 0; k++) {
        const o = ring.rowOf(k, s.subject);
        if (o < 0) continue;
        const w = ring.rows[o + 7];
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
    stateEv.team = info.get(shots[shots.length - 1].subject)?.team || 0;
    stateEv.spares = spares;
    stateEv.wait = [];
    emitState('lead');
    warmReady = stateEv.wait.length === 0;
    if (!warmReady) {
      const beat = clip;
      Promise.allSettled(stateEv.wait).then(() => {
        if (clip === beat) warmReady = true;
      });
    }
  }

  /** Into the replay: the shots frozen out of the ring (not again for a dev replay), the flash, the first frame held. */
  function begin(fresh = true) {
    const shots = clip.shots;
    const into = clip.stores;
    for (let i = 0; i < shots.length; i++) {
      if (fresh) freezeShot(into[i], shots[i], clip.source, KILLCAM.POST_ROLL_MS);
      if (into[i].track.size < 2 || into[i].shot !== shots[i]) {
        end('missing');
        return;
      }
    }
    phase = 'cut';
    cutAt = since;
    wall = 0;
    frameNow = 0;
    shotIndex = 0;
    lastTime = shots[0].from - 1;
    prevTime = shots[0].from;
    skip.reset();
    // Held in its last living pose through the hold: the local player (a death), the moment's last victim (Play of the Match).
    who.you = clip.victim;
    hud.active = true;
    hud.phase = 'cut';
    // Nothing of the last killcam on its first frame (its progress, its moment, its lens).
    hud.progress = 0;
    hud.outro = false;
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
    const store = clip.stores[index];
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
        // An absorbed hit (spawn protection) dealt nothing: no hit tick and no flinch or flash.
        if (own(ev.attacker) && ev.victim !== ev.attacker && !ev.absorbed) hud.hits++;
        out = {
          type: 'hit', subject: own(ev.attacker), victimId: ev.victim, attackerId: ev.attacker, damage: ev.dmg, zone: ev.zone, x: ev.x, y: ev.y, z: ev.z,
          fatal: ev.fatal, cause: CAUSE_IDS[ev.cause] || 'world', victimHp: ev.hp, sx: ev.sx, sy: ev.sy, sz: ev.sz, victimSubject: own(ev.victim),
          absorbed: ev.absorbed === true,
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
      case 'kill':
        // A body the replay drew falls (characters' replay corpses); the held victim stays as it stood.
        if (ev.victim === shot.subject) return;
        out = { type: 'kill', subject: own(ev.killer), killerId: ev.killer, victimId: ev.victim, dx: ev.dx || 0, dz: ev.dz || 0, headshot: !!ev.headshot, held: ev.victim === who.you };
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
    const wasLead = kind === 'potm' && leadSent;
    const wasPotm = kind === 'potm';
    phase = 'idle';
    forced = false;
    hud.active = false;
    hud.phase = 'idle';
    hud.reason = reason;
    hud.outro = false;
    hud.outcome = '';
    views.length = 0;
    projs.length = 0;
    if (wasPlaying || wasLead || reason) emitState('end');
    leadSent = false;
    // Play of the Match: the MATCH_END it held back goes now (once), and the Debrief follows; never when the match
    // or the room went away under it (abort): there is no Debrief to go to then.
    const after = pendingEnd;
    pendingEnd = null;
    kind = 'killcam';
    if (after && reason !== 'abort') {
      // The Play of the Match is over: the outcome moment comes now (CONTRACT 7.5), the Debrief after it.
      // A skip, a panel, a flush or a late end go straight to the Debrief: the player asked for no more.
      if (wasPotm && reason === 'done' && finaleResult) startFinale(finaleResult, after, finaleOutcome);
      else after();
    }
  }

  /** Play of the Match's frames before its replay: the live world's beat, then the title card and the warm under it. */
  function potmIntro() {
    const S = POTM_SHOW;
    if (phase === 'beat') {
      if (since < S.BEAT) return;
      phase = 'title';
      titleAt = since;
      hud.active = true;
      hud.phase = 'title';
      return;
    }
    const t = since - titleAt;
    if (!leadSent && t >= S.TITLE_IN) {
      // The card is opaque now: what the replay draws is made under it (the subject's guns, the bodies), and
      // the cut waits for its consumers' promises (stateEv.wait) and a few frames more.
      leadSent = true;
      warmFrames = 0;
      const slot = potm.slot;
      lead(clip.shots, slot.track, clip.info, clip.spares);
      return;
    }
    if (!leadSent) return;
    if (warmReady) warmFrames++;
    const ready = warmReady && warmFrames >= S.WARM_FRAMES;
    if (t >= S.TITLE && (ready || t >= S.TITLE_IN + S.WARM_MAX)) begin();
  }

  /**
   * The step the replay's clock takes: the wall clock's own, not the game's clamped frame time. A machine that
   * draws a few frames a second plays the moment at the pace it was shot (its picture judders, its timing does
   * not drift); a tab that was in the background does not jump it (the step is bounded).
   * @param {number} dt the game's clamped frame time @param {any} [frame] the frame (its `now`)
   */
  function stepOf(dt, frame) {
    if (!frame || typeof frame.now !== 'number') return dt;
    if (!frameNow) {
      frameNow = frame.now;
      return 0;
    }
    const d = (frame.now - frameNow) / 1000;
    frameNow = frame.now;
    return Math.min(0.25, Math.max(0, d));
  }

  /**
   * The wall clock's cap: a machine that cannot keep up ends here, whatever the replay's clock says. It never
   * ends the held moment (the kill the player came to see is always seen): that is the one thing the cap may
   * not take away.
   * @returns {boolean}
   */
  function tooLate() {
    return kind === 'potm' && !forced && wallNow() - wallStart > POTM_SHOW.MAX_WALL * 1000;
  }

  /** Per frame (game.update, before the camera rig decides). */
  function update(dt, frame) {
    // Sample even while idle so a later death never spends the gap between replays on its first frame.
    const step = stepOf(dt, frame);
    if (phase === 'idle') return;
    // The outcome moment: the card is up, the camera drifts over the frozen field, the Debrief waits for it.
    if (phase === 'finale') {
      since += step;
      hud.progress = FINALE.BEAT > 0 ? Math.min(1, since / FINALE.BEAT) : 1;
      hud.outro = since >= FINALE.BEAT - FINALE.OUTRO;
      // The slow-motion beat (CONTRACT 7.5): the world bends time for the card, then runs on.
      hud.scale = timeScaleAt(since);
      hud.slow = slowAmountAt(since);
      // A fresh jump press skips it (the killcam's own gate: a key held down is no press).
      if (g.buttonSteps !== steps) {
        steps = g.buttonSteps;
        if (skip.update(((g.buttonsNow || 0) & BUTTON.JUMP) !== 0, since)) {
          end('skip');
          return;
        }
      }
      if (since >= FINALE.BEAT) {
        end('done');
        return;
      }
      if (wallNow() - wallStart > FINALE.MAX_WALL * 1000) {
        end('late');
        return;
      }
      return;
    }
    if (kind === 'potm') {
      // Play of the Match plays while its match is still the game's (no death, no spawn ends it).
      if (!g.match) {
        end('abort');
        return;
      }
    } else if (!forced && (!g.match || !g.localDead)) {
      end(g.match ? 'spawn' : 'abort');
      return;
    }
    since += step;
    if (phase === 'beat' || phase === 'title') {
      potmIntro();
      if (tooLate()) {
        end('late');
        return;
      }
      return;
    }
    if (phase === 'lead') {
      if (since >= KILLCAM.LEAD && (warmReady || since >= KILLCAM.LEAD + KILLCAM.WARM_GRACE)) begin();
      if (tooLate()) {
        end('late');
        return;
      }
      return;
    }
    if (phase === 'cut') {
      hud.held = true;
      hud.progress = 0;
      if (since < cutAt + KILLCAM.CUT) {
        if (tooLate()) {
          end('late');
          return;
        }
        return;
      }
      phase = 'play';
      hud.phase = 'play';
    }
    wall += step;
    sampleTimeline(clip.timeline, wall, at);
    // The cap: the machine gives up here, whatever the replay's clock says - but never on the held moment
    // (the kill the player came to see is always seen) and never on a replay that played out (a 'done').
    if (!at.held && !at.done && tooLate()) {
      end('late');
      return;
    }
    if (at.done) {
      // Dispatch the moment's own events (the hit stamped at the kill) before ending:
      // a clip with no freeze segment never samples its final time otherwise.
      if (shotIndex >= 0) sample(shotIndex, at.time, step);
      end('done');
      return;
    }
    // Play of the Match fades to black over the hold's last seconds (the HUD's card), then the Debrief.
    if (kind === 'potm') hud.outro = wall >= clip.timeline.duration - POTM_SHOW.OUTRO;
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
    sample(shotIndex, at.time, step);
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

  /**
   * The star's gun, made as the moment happens (the viewmodel's rig): the card's lead then finds it
   * ready, so nothing is compiled inside the replay. Best effort: it never breaks the match.
   * @param {string} id a weapon id @param {string} camo the holder's camo
   */
  function prepareSubjectRig(id, camo) {
    try {
      ctx.viewmodel?.prepareSubject?.(id, camo);
    } catch (err) {
      ctx.debug?.reportError?.('potm.prepare', err);
    }
  }

  /** Who is who now (the room), as a moment is saved with it. */
  function infoNow() {
    const info = new Map();
    for (const p of g.room?.players || []) info.set(p.id, { name: p.name, team: p.team, isBot: !!p.isBot, camo: p.camo || 'stock' });
    return info;
  }

  /**
   * The match is over (session.onMatchEnd, MatchResult): Play of the Match, if this client holds the moment every
   * client chose. `emitEnd` emits MATCH_END: now when there is none, after the replay when there is.
   * @param {any} result MatchResult @param {() => void} emitEnd @param {string} [outcome] the match's outcome, for the card
   * @returns {boolean} a replay plays (MATCH_END waits for it)
   */
  function matchEnd(result, emitEnd, outcome) {
    // A killcam still under way gives way (the match is over).
    end('');
    const picked = potm.finish(result, rec, infoNow);
    hud.reason = picked.reason;
    // The pick's verdict survives the decline (hud.reason says 'panel'/'missing') and the finale's 'finale'.
    hud.pickedReason = picked.reason;
    const none = () => {
      emitEnd();
      return false;
    };
    if (g.offline) return none();
    // A panel up at the end (the Pause): the player is in it; the Debrief comes as ever.
    if (ctx.shell?.getPanel?.()) {
      hud.reason = 'panel';
      return none();
    }
    // The outcome moment (CONTRACT 7.5): every player gets it, not only the one who holds the Play of the
    // Match. The Debrief waits for it.
    finaleResult = result;
    finaleOutcome = outcome || '';
    if (!picked.pick) return startFinale(result, emitEnd, outcome);
    const slot = picked.pick;
    const c = slot.chain;
    const lagMs = Math.max(0, c.lag | 0);
    const at = availableFrom(c.subject, slot.from, slot.to, slot.track);
    const start = at < 0 ? -1 : Math.max(slot.from, at);
    if (start < 0 || slot.to - start < KILLCAM.MIN_SHOT * 1000) {
      hud.reason = 'missing';
      return none();
    }
    const shot = { subject: c.subject, from: start, to: slot.to, moment: slot.to, lag: lagMs, slow: true, freeze: true, hold: POTM_SHOW.HOLD, label: 'potm' };
    potmStores ||= [createShotStore(POTM_FRAMES)];
    // The soldiers the replay may draw: everyone in its frames (the roster makes spares for those with no live body).
    const ids = new Set();
    const tr = slot.track;
    for (let i = 0; i < tr.size; i++) {
      const s = tr.slot(i);
      for (let k = 0; k < tr.counts[s]; k++) ids.add(tr.rows[(s * MAX_ROWS + k) * ROW]);
    }
    ids.delete(c.subject);
    const info = slot.info;
    clip = {
      shots: [shot], timeline: buildTimeline([shot], POTM_SHOW), info, kill: null, mode: g.room?.settings?.mode || result?.mode || '', kind: 'potm',
      stores: potmStores, source: slotSource, victim: c.victim, spares: Math.min(8, ids.size),
    };
    lastClip = clip;
    kind = 'potm';
    pendingEnd = emitEnd;
    const name = info.get(c.subject)?.name || g.getPlayerName?.(c.subject) || '';
    hud.kind = 'potm';
    hud.outcome = outcome || '';
    hud.killerId = c.subject;
    hud.killerName = name;
    hud.subjectName = name;
    hud.cause = CAUSE_IDS[c.cause] || '';
    hud.weapon = c.cause >= 0 ? weaponWords(CAUSE_IDS[c.cause]) : '';
    hud.headshot = c.headshots > 0;
    hud.killerHp = 0;
    hud.medals = NONE;
    hud.words = momentWords(c, (cause) => weaponWords(CAUSE_IDS[cause]));
    hud.shots = 1;
    hud.shot = 0;
    hud.label = 'potm';
    hud.subjectId = c.subject;
    // The held victim (the chain's last takedown, clip.victim above): the freeze's body, which is not always
    // the subject's last kill of the match (a later chain can start after the best one closes).
    hud.victimId = c.victim;
    hud.hits = 0;
    hud.progress = 0;
    hud.held = true;
    hud.outro = false;
    phase = 'beat';
    wallStart = wallNow();
    since = 0;
    forced = false;
    leadSent = false;
    return true;
  }

  /**
   * The outcome moment (CONTRACT 7.5 "The outcome moment"): the card over the frozen battlefield, the
   * camera on the map's own flight, the Debrief after it. Every player gets it; the one client that holds
   * the Play of the Match plays that instead (its card carries the outcome's word too).
   * @param {any} result MatchResult @param {() => void} emitEnd @param {string} [outcome]
   * @returns {boolean} true (the Debrief waits for it)
   */
  function startFinale(result, emitEnd, outcome) {
    const card = outcomeCard(result, g.you);
    kind = 'finale';
    pendingEnd = emitEnd;
    hud.kind = 'finale';
    hud.active = true;
    hud.phase = 'finale';
    hud.outcome = outcome || '';
    hud.cardLabel = card.label;
    hud.cardName = card.name;
    hud.cardWords = card.words;
    hud.victimId = 0;
    hud.subjectId = 0;
    hud.subjectName = '';
    hud.killerId = 0;
    hud.killerName = '';
    hud.medals = NONE;
    hud.words = NONE;
    hud.shots = 0;
    hud.shot = 0;
    hud.label = '';
    hud.progress = 0;
    hud.held = true;
    hud.outro = false;
    hud.reason = 'finale';
    hud.scale = 1;
    hud.slow = 0;
    phase = 'finale';
    since = 0;
    wallStart = wallNow();
    forced = false;
    leadSent = false;
    steps = g.buttonSteps;
    skip.reset();
    return true;
  }

  const on = (name, fn) => offs.push(g.events.on(name, fn));
  on(EV.UI_PANEL_CHANGED, (p) => {
    if (!p || !p.panel) return;
    // The kit board: the Arsenal, or the buy board in an economy match (6.9, where the kit is bought).
    // Either way the player is dealing with their kit, so the replay is over.
    if (p.panel === 'loadout' || p.panel === 'buy') end('loadout');
    // Play of the Match: a panel (the Pause) takes the screen; the Debrief comes next, as after a skip.
    else if (kind === 'potm') end('panel');
  });
  // The HUD's skip (a key or a tap while the pointer is free: the jump key is read from the devices only in game mode).
  on(EV.UI_SKIP_REPLAY, () => {
    if (kind === 'potm' && phase === 'play' && wall >= KILLCAM.SKIP_GUARD) end('skip');
    // The outcome moment: a key or a tap skips it too (the same guard, so a trigger finger cannot).
    else if (kind === 'finale' && since >= KILLCAM.SKIP_GUARD) end('skip');
    // A regular killcam: a touch tap (the jump button is hidden while dead on touch) skips it.
    else if (kind === 'killcam' && phase === 'play' && wall >= KILLCAM.SKIP_GUARD) end('skip');
  });
  // MATCH_END ends a killcam; Play of the Match emits it itself, once its replay is over.
  on(EV.MATCH_END, () => {
    if (kind !== 'potm') end('abort');
  });
  on(EV.MATCH_CLOSED, () => {
    end('abort');
    rec.clear();
    potm.reset();
  });
  on(EV.ROOM_LEFT, () => end('abort'));
  // A new match: its moments are its own, and the last match's pick verdict goes with it.
  on(EV.MATCH_INCOMING, () => {
    potm.reset();
    hud.pickedReason = '';
  });

  const api = {
    recorder: rec,
    hud,
    /** One snapshot (session.onSnapshot, before its events are handled). */
    record(snap) {
      if (rec.getLocalId() !== g.you) rec.setLocalId(g.you);
      rec.record(snap);
      // Play of the Match's moments, from the same snapshot (after the ring has it: a moment closing now is saved from it).
      potm.observe(snap, rec, infoNow);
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
    potm,
    matchEnd,
    /** A new match is coming (session.beginMatch): Play of the Match still playing gives way, its MATCH_END first. */
    flush() {
      if ((kind === 'potm' || kind === 'finale') && phase !== 'idle') end('flush');
    },
    /** Play of the Match or the outcome moment is under way: MATCH_END waits for it. */
    holdsEnd: () => (kind === 'potm' || kind === 'finale') && phase !== 'idle',
    /** The outcome moment is on (CONTRACT 7.5): the camera flies the map's own flight for it. */
    finaleActive: () => kind === 'finale' && phase === 'finale',
    /** The world's time factor right now: 1, or the slow-motion beat's rate (CONTRACT 7.5). */
    timeScale: () => (kind === 'finale' && phase === 'finale' ? timeScaleAt(since) : 1),
    /** The slow-motion beat right now: how far the time is bent (0..1) and the rate it runs at. */
    slowMo: () => (kind === 'finale' && phase === 'finale' ? { amount: hud.slow, rate: hud.scale } : null),
    /** The camera shows the replay (its cut or its play). */
    viewing: () => phase === 'cut' || phase === 'play',
    /** A killcam is under way (its beat included): live world fx are held back from the cut on. */
    phase: () => phase,
    getViews: () => (phase === 'cut' || phase === 'play' ? views : NONE),
    getProjectiles: () => projs,
    getSubject: () => (phase === 'cut' || phase === 'play' ? subjectRecord : null),
    /** Dev (game.killcam): replay the last clip (a killcam's or Play of the Match's) again from its cut, while alive too. */
    replayLast() {
      if (!lastClip || phase !== 'idle') return false;
      clip = lastClip;
      // A Play of the Match again plays as one (its frame, its hold), with no MATCH_END to hold back.
      kind = clip.kind || 'killcam';
      hud.kind = kind;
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

