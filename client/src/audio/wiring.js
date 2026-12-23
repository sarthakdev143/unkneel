// Event-driven playback: the table of CONTRACT 9.11 as bus subscriptions.
// Handlers of hot events (fire, footsteps) allocate nothing: every sound
// record they need is resolved once, here, at creation.

import { EV } from '../../../shared/events.js';
import { ANNOUNCE, HIT_KIND, MELEE_KIND, MOVE, RELOAD } from '../../../shared/constants.js';
import { MELEE, WEAPON_LIST, meleeParams } from '../../../shared/weapons.js';
import { heldGunDef } from '../../../shared/playerState.js';
import { FOOTSTEP_CLASSES, IMPACT_CLASSES, SURFACE_LIST } from '../../../shared/materials.js';
import { createRayHit } from '../../../shared/sim/world.js';
import {
  KNIFE_STAB_THRUST, KNIFE_SWING_CUT, SHELL_MAX_PER_SECOND, SHELL_REMOTE_RANGE, SPEED_OF_SOUND, STEP_KIND, explosionLayers, footstepClass, groundKind,
  actionCycleSound, equipFoley, groundKindOfSurface, handlingFamily, knifeImpact, pumpDelay, reloadTimeline, shellDelay, shellShock,
} from './mix.js';
import { GROUP } from './player.js';
import { isHeavy } from '../../../shared/gunFeel.js';
import { medalTier } from '../../../shared/medals.js';

const BIG_MEDALS = new Set(['triple_kill', 'streak_10', 'streak_5']);
/** The medals that earn the heavy sting: the rare tier (the brass, the big stamp). */
/**
 * The kill (`hit:kill`: one recorded hit of a muted triangle, the only sound a kill plays) rises a
 * step for each kill of the local player's life (the kill event's `streak`), in semitones: kills
 * 1..5, the top step from then on, however far apart they are. Only the player's own death (or a new
 * match) starts it again. Gentle (killsound, 2026-11-30): 4 semitones in all, so the top step is still
 * the same recorded triangle, never a chipmunk.
 */
export const KILL_STEPS = Object.freeze([0, 1, 2, 3, 4]);
/**
 * The announcer's voice (the recorded lines, 2026-12-07): the life-streak ladder speaks at 5, 6, 7,
 * 10, 15 and 20 kills of a life, and the match's own moments speak the two lines below. Every line
 * is a real recorded voice (never synthesised, never a tone: without its file the line is silence),
 * and a line never sits on another: it comes a beat after the kill tone, so the two never overlap.
 * `ANNOUNCE.TIED` and `ANNOUNCE.LEAD_LOST` have no line of their own: their lines were cut, and
 * they keep the alert layer's stings below.
 */
export const VOICE_STREAKS = Object.freeze({
  5: 'voice:streak5',
  6: 'voice:streak6',
  7: 'voice:streak7',
  10: 'voice:streak10',
  15: 'voice:streak15',
  20: 'voice:streak20',
});
/** The match's moments the announcer speaks for, by the code the server announces. */
export const VOICE_ANNOUNCES = Object.freeze({
  [ANNOUNCE.ONE_MINUTE]: 'voice:one_minute',
  [ANNOUNCE.NEAR_VICTORY]: 'voice:near_victory',
});
/**
 * The codes that speak with no side to favour (the last minute, the tie): their line reaches the
 * lookup whatever the relation, so a recorded line speaks there the moment it lands. The tie has
 * none yet, so it misses today and keeps its sting.
 */
export const VOICE_NEUTRAL = Object.freeze([ANNOUNCE.ONE_MINUTE, ANNOUNCE.TIED]);
/** Seconds after the kill tone the announcer's line comes: the tone's tail, then the voice. */
export const VOICE_DELAY = 0.28;
/**
 * The medals that have their own sound (the board's six, 2026-12-07): one sound per medal, three
 * recorded takes each, played in the medal's own place of the stamp's ping - the stamp's shared sound
 * is not needed any more. A medal whose sound is not in is silence, never a tone.
 */
export const MEDAL_SOUNDS = Object.freeze({
  headshot: 'medal:headshot',
  longshot: 'medal:longshot',
  revenge: 'medal:revenge',
  first_blood: 'medal:first_blood',
  shutdown: 'medal:shutdown',
});
/**
 * The life-streak ladder's own sounds (the board's five steps, 2026-12-07): one recorded take per
 * step, the board's mass family, so the ladder rises in weight and in level instead of jumping
 * about. Step 6 has no recorded step of its own; it replays step 5 a semitone higher as a quiet
 * bed under its announcer line. Every kill from the 7th on carries the 7th step's sound.
 */
export const STREAK_SOUNDS = Object.freeze({ 2: 'streak:2', 3: 'streak:3', 4: 'streak:4', 5: 'streak:5', 7: 'streak:7' });
/** The ladder's step under the kill tone: an accent, never a second star. */
export const STREAK_STEP_LEVEL = 0.7;
/**
 * Kill 6 has an announcer line but no recorded ladder step of its own. Its escalation is the
 * 5-step accent replayed a semitone higher and a touch quieter, so the beat still rises
 * into the spoken line without masking it.
 */
export const STREAK_SIX_BUMP_SEMITONES = 1;
export const STREAK_SIX_LEVEL = 0.62;
/** Where the announcer's line speaks, the ladder's other sounds drop under it. */
export const LADDER_BED = 0.4;
/** Seconds after a headshot kill's ring (`hit:head`) that its kill is heard. */
export const HEAD_KILL_DELAY = 0.03;
/**
 * The end-of-match stingers start this soon after MATCH_END: on the graph at once (never through
 * the cue queue, which drops a cue the frame loop reaches late, as it may while the results screen
 * builds).
 */
export const OUTCOME_STING_DELAY = 0.06;
const MAX_IMPACTS_PER_SHOT = 3;
/** The local player's slot in the footstep foot table (the others: their id's low byte). */
const FEET_LOCAL = 256;
const EYE_TO_FEET = 1.55;
/** The local stab's strike: its thrust is held through the wind-up so that its peak meets it. */
const stabStrike = () => meleeParams(MELEE_KIND.STAB).strikeDelay;
/**
 * Seconds after the slash's start at which its swing is heard at its loudest (its cut): on the
 * strike, the swing held through the cock-back (2026-11-24: the strike at 0.2 s), never before the
 * sample's own cut.
 */
const slashCut = () => Math.max(KNIFE_SWING_CUT, meleeParams(MELEE_KIND.SLASH).strikeDelay);
/** Seconds after another player's swing starts sounding (its strike) that what the blade met is heard. */
const REMOTE_HIT_DELAY = 0.06;
/** No strike guess waiting for its answer. */
const NO_GUESS = -1;
/** The local player's knife kill: the blade drawn back out, a steel shing (knife:kill) this soon after the answer. */
const KNIFE_KILL_DELAY = 0.06;
/**
 * The local player's knife meeting a body (`knife:flesh`) and its kill (`knife:kill`) play at these
 * gains over their mech category's (0.28), on its own bus (foley: the Effects volume governs them),
 * as loud as the hit marker and the kill confirm that come with them.
 * Measured (2026-11-22: each file's momentary loudness plus the gain it is played at, before the
 * bus dynamics): as mech sounds on the world bus they sat at -32 and -34 LUFS, 10 dB under the hit
 * marker (-22) and 16 under the kill (-19) of the same blow, and under every gun's shot; now -24
 * and -22.
 */
export const KNIFE_FLESH_GAIN = 2.5;
export const KNIFE_KILL_GAIN = 4;
/**
 * Crouch and lean foley (polish 3): the local player's stance changing is heard as `gear`, flat, this
 * quiet (never over the footsteps), at most once per STANCE_FOLEY_GAP seconds.
 */
export const STANCE_FOLEY_GAIN = 0.3;
export const STANCE_FOLEY_GAP = 0.25;

/**
 * @param {{
 *   ctx: any,
 *   bank: ReturnType<typeof import('./bank.js').createBank>,
 *   player: ReturnType<typeof import('./player.js').createPlayer>,
 *   vitals: ReturnType<typeof import('./vitals.js').createVitals>,
 *   graph: ReturnType<typeof import('./graph.js').createGraph>,
 *   playUi: (id: string) => void,
 *   now: () => number,
 *   random?: () => number,
 * }} deps
 * @returns {{update: (dt: number) => void, dispose: () => void}}
 */
export function createWiring(deps) {
  const { ctx, bank, player, vitals, graph } = deps;
  const rnd = deps.random || Math.random;
  const offs = [];
  let disposed = false;
  const on = (name, fn) => offs.push(ctx.events.on(name, fn));
  const rec = (id) => bank.get(id);
  const L = graph.listenerPos;
  const hit = createRayHit();
  const layers = { near: 1, far: 0, delay: 0 };
  const shock = { amount: 0, seconds: 0 };

  // ---- records resolved once ----
  const step = {};
  const land = {};
  for (const c of FOOTSTEP_CLASSES) {
    step[c] = rec(`step:${c}`);
    land[c] = rec(`land:${c}`);
  }
  /** impact record per surface wire index */
  const impactBySurface = SURFACE_LIST.map((s) => rec(`impact:${IMPACT_CLASSES.includes(s.impact) ? s.impact : 'stone'}`));
  const hardSurface = SURFACE_LIST.map((s) => s.impact === 'stone' || s.impact === 'metal');
  const flesh = rec('impact:flesh');
  const ricochet = rec('ricochet');
  const crack = rec('crack');
  const whizz = rec('whizz');
  const gear = rec('gear');
  const ammoLand = rec('ammo:land');
  const shell = {};
  for (const type of ['rifle', 'pistol', 'shotgun']) {
    shell[type] = {};
    for (const g of ['hard', 'metal', 'wood', 'soft']) shell[type][g] = rec(`shell:${type}:${g}`);
  }
  const bounce = { hard: rec('bounce:hard'), metal: rec('bounce:metal'), wood: rec('bounce:wood'), soft: rec('bounce:soft') };
  /** Per weapon: handling records and both reload timelines, with records attached. */
  const handling = {};
  const withRecs = (cues) => cues.map((c) => ({ ...c, rec: rec(c.id) }));
  for (const w of WEAPON_LIST) {
    const fam = handlingFamily(w);
    handling[w.id] = {
      def: w,
      dry: rec(`dry:${fam}`),
      draw: rec(`draw:${fam}`),
      cycle: w.cycleTime > 0 ? rec(`cycle:${w.action}`) : null,
      reload: withRecs(reloadTimeline(w, false)),
      reloadEmpty: withRecs(reloadTimeline(w, true)),
      shell: w.shell !== 'none' ? shell[w.shell] : null,
    };
  }
  /** The knife's hit on each surface (by id), and on one this client does not know: record, gain, rate. */
  const knifeHit = (surfaceId) => {
    const k = knifeImpact(surfaceId);
    return { rec: rec(k.id), gain: k.gain, rate: k.rate };
  };
  const knifeBySurface = new Map(SURFACE_LIST.map((s) => [s.id, knifeHit(s.id)]));
  const knifeUnknown = knifeHit('');
  const sounds = {
    holster: rec('holster'), adsIn: rec('ads:in'), adsOut: rec('ads:out'), swing: rec('knife:swing'), knifeFlesh: rec('knife:flesh'),
    knifeDraw: rec('knife:draw'), stab: rec('knife:stab'), knifeMiss: rec('knife:miss'), knifeKill: rec('knife:kill'),
    pin: rec('pin_pull'), throw: rec('throw'), jump: rec('jump'), vault: rec('vault'), slide: rec('slide'),
    marker: rec('hit:marker'), head: rec('hit:head'), kill: rec('hit:kill'), confirm: rec('hit:confirm'), taken: rec('hit:taken'), bodyFall: rec('body_fall'),
    respawn: rec('respawn'), frag: rec('explosion:frag'), fragFar: rec('explosion:frag_far'), flash: rec('explosion:flash'),
    smoke: rec('explosion:smoke'), pump: rec('cycle:pump'), boltCycle: rec('cycle:bolt_manual'), shellInsert: rec('shell_insert'), landThud: rec('land_thud'),
  };
  const sting = (name) => rec(`sting:${name}`);
  // The announcer's lines: every record resolved once, here (a handler never makes one). A line
  // whose file is not in is silence, never a tone.
  const voice = {};
  for (const id of [...Object.values(VOICE_STREAKS), ...Object.values(VOICE_ANNOUNCES)]) voice[id] = rec(id);
  // The medals that have their own sound (MEDAL_SOUNDS), resolved once, here.
  const medalSounds = {};
  for (const [id, sound] of Object.entries(MEDAL_SOUNDS)) medalSounds[id] = rec(sound);
  // The ladder's five steps (STREAK_SOUNDS), resolved once, here.
  const streakSounds = {};
  for (const [step, id] of Object.entries(STREAK_SOUNDS)) streakSounds[step] = rec(id);

  let lastShellAt = 0;
  let lastKillAt = -10;
  let lifeKills = 0; // the local player's kills in this life (KILL_STEPS): the kill event's `streak`
  let lastSpoken = 0; // the streak the announcer last spoke for: a step is spoken once
  let startHeard = false; // the match-start stinger has played for the match the player is in
  let swingAt = -10; // when the local player's last swing started (deps.now())
  // The local strike's guess of what the blade met (LOCAL_MELEE 'strike'), waiting for its answer:
  // HIT_KIND.*, or NO_GUESS once answered or when a new swing begins. Scalars: nothing is allocated.
  let guessHit = NO_GUESS;
  let guessSurface = '';
  let guessKind = -1;
  let nextMedalAt = 0;
  let localStepCount = 0;
  /** The foot each player lands next (0 / 1), by player id's low byte; the local player's at FEET_LOCAL. */
  const feet = new Uint8Array(FEET_LOCAL + 1);
  let insertAt = 0; // seconds into the local reload at which the ammo went in
  let wasShellEnd = false;
  // The stance last seen (crouched, the lean's side), and whether a living, standing player was seen.
  let wasCrouched = false;
  let wasSide = 0;
  let wasLive = false;
  let stanceAt = -10;

  const localView = () => ctx.game?.getLocalView?.() || null;


  /** Footstep class of the ground under a point (x, y at about eye / chest height, z). */
  function groundUnder(x, y, z) {
    const world = ctx.world;
    if (world && typeof world.groundAt === 'function') {
      try {
        if (world.groundAt(x, y, z, 6, hit)) return groundKind(SURFACE_LIST[hit.surface]?.footstep || 'concrete');
      } catch {
        // fall through to the default
      }
    }
    return 'hard';
  }

  /** A casing landing near the shooter, rate limited (CONTRACT 9.11: at most 4 per second). */
  function casing(h, x, eyeY, z, delay, local) {
    if (!h.shell) return;
    const due = deps.now() + delay;
    if (due - lastShellAt < 1 / SHELL_MAX_PER_SECOND) return;
    lastShellAt = due;
    const r = h.shell[groundUnder(x, eyeY, z)];
    // a pace to the shooter's right-rear, on the ground: the local player's own feet are clear by
    // construction; a remote shooter's casing is a world position and is tested
    player.emit(r, true, x + (rnd() - 0.5) * 1.2, eyeY - EYE_TO_FEET, z + (rnd() - 0.5) * 1.2, local ? 0.8 : 1, 1, delay, 0, 1, local ? 0 : -1, null);
  }

  /** Up to three world or flesh impacts of one shot. */
  function impacts(ev) {
    let n = 0;
    for (let i = 0; i < ev.pelletCount && n < MAX_IMPACTS_PER_SHOT; i++) {
      const p = ev.pellets[i];
      if (p.count > 0) {
        const im = p.impacts[0];
        const dx = im.x - ev.ox;
        const dy = im.y - ev.oy;
        const dz = im.z - ev.oz;
        const travel = Math.sqrt(dx * dx + dy * dy + dz * dz) / 600; // the round takes this long to get there
        // the impact and a ricochet are world positions: their occlusion is tested when they sound
        player.emit(impactBySurface[im.surface] || impactBySurface[0], true, im.x, im.y, im.z, 1, 1, ev.delay + travel, 0, 1, -1, null);
        n++;
        if (hardSurface[im.surface] && im.mul === 0 && rnd() < 0.14) player.emit(ricochet, true, im.x, im.y, im.z, 1, 1, ev.delay + travel + 0.01, 0, 1, -1, null);
      } else if (p.hit === HIT_KIND.PLAYER) {
        player.emit(flesh, true, p.ex, p.ey, p.ez, 1, 1, ev.delay, 0, 1, -1, null);
        n++;
      }
    }
  }

  // ------------------------------------------------------------ firing ----
  on(EV.LOCAL_FIRE, (ev) => {
    const h = handling[ev.weaponId];
    if (!h) return;
    // The gun feel at this round (CONTRACT 7.6): Heavy adds the weapon's low end to the player's own shot.
    player.shotLocal(ev.weaponId, ev.delay, isHeavy(ctx.settings?.get?.('gunFeel')));
    impacts(ev);
    if (h.def.ejectOn === 'fire') casing(h, ev.ox, ev.oy, ev.oz, ev.delay + shellDelay(rnd()), true);
  });

  on(EV.REMOTE_FIRE, remoteShot);
  function remoteShot(ev) {
    const h = handling[ev.weaponId];
    if (!h) return;
    player.shotRemote(ev.weaponId, ev.playerId, ev.ox, ev.oy, ev.oz, ev.delay);
    impacts(ev);
    // a shot ends that player's reload foley
    player.cancelGroup(GROUP.RELOAD_REMOTE + (ev.playerId & 255), 0.05);
    const dx = ev.ox - L.x;
    const dy = ev.oy - L.y;
    const dz = ev.oz - L.z;
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 < SHELL_REMOTE_RANGE * SHELL_REMOTE_RANGE) {
      if (h.def.ejectOn === 'fire') casing(h, ev.ox, ev.oy, ev.oz, ev.delay + shellDelay(rnd()), false);
      else if (h.cycle) {
        // manual actions are heard being worked, and drop their casing then
        player.emit(h.cycle, true, ev.ox, ev.oy - 0.25, ev.oz, 1, 1, ev.delay + h.def.cycleDelay, 0, 1, -1, null);
        if (h.def.ejectOn === 'cycle') casing(h, ev.ox, ev.oy, ev.oz, ev.delay + h.def.cycleDelay + shellDelay(rnd()), false);
      }
    }
  }

  on(EV.NEAR_MISS, (ev) => {
    const supersonic = player.weapons[ev.weaponId]?.mix.supersonic;
    const close = 1 - Math.min(1, (ev.distance || 0) / 2.5) * 0.5;
    // the crack and the whizz are where the round passed: a world position, tested
    if (supersonic) player.emit(crack, true, ev.x, ev.y, ev.z, close, 1, 0, 0, 1, -1, null);
    player.emit(whizz, true, ev.x, ev.y, ev.z, close * (supersonic ? 0.6 : 1), 1, supersonic ? 0.012 : 0, 0, 1, -1, null);
  });

  on(EV.LOCAL_DRY_FIRE, (ev) => player.flat(handling[ev.weaponId]?.dry));

  on(EV.LOCAL_CYCLE, (ev) => {
    const h = handling[ev.weaponId];
    if (!h) return;
    player.flat(h.cycle || rec(`cycle:${ev.action}`));
    const v = localView();
    if (h.def.ejectOn === 'cycle' && v) casing(h, v.x, v.y, v.z, shellDelay(rnd()), true);
  });

  // ------------------------------------------------------------ reload ----
  on(EV.LOCAL_RELOAD, (ev) => {
    const h = handling[ev.weaponId];
    if (!h) return;
    const cues = ev.empty ? h.reloadEmpty : h.reload;
    if (ev.stage === 'start') {
      player.cancelGroup(GROUP.RELOAD_LOCAL, 0.05);
      insertAt = 0;
      for (const c of cues) {
        if (c.phase === 'pre') player.emit(c.rec, false, 0, 0, 0, c.gain, 1, c.t, GROUP.RELOAD_LOCAL, 1, 0, null);
        else if (c.phase === 'insert' && insertAt === 0) insertAt = c.t;
      }
    } else if (ev.stage === 'insert') {
      if (ev.shell) {
        player.flat(sounds.shellInsert);
      } else {
        for (const c of cues) {
          if (c.phase === 'insert') player.emit(c.rec, false, 0, 0, 0, c.gain, 1, 0, GROUP.RELOAD_LOCAL, 1, 0, null);
          else if (c.phase === 'post') player.emit(c.rec, false, 0, 0, 0, c.gain, 1, Math.max(0, c.t - insertAt), GROUP.RELOAD_LOCAL, 1, 0, null);
        }
      }
    } else if (ev.stage === 'end') {
      // A reload ended early by the trigger: what has not started yet never plays, whether still
      // queued or already on the graph; a seat that sounds rings on.
      player.cutGroup(GROUP.RELOAD_LOCAL);
    } else if (ev.stage === 'cancel') {
      player.cancelGroup(GROUP.RELOAD_LOCAL, 0.05, ev.shell);
    }
  });

  on(EV.REMOTE_RELOAD, remoteReload);
  const remoteGun = { x: 0, y: 0, z: 0 }; // scratch for the anchor read, never retained
  function remoteReload(ev) {
    const h = handling[ev.weaponId];
    if (!h) return;
    const group = GROUP.RELOAD_REMOTE + (ev.playerId & 255);
    player.cancelGroup(group, 0.05);
    // At the gun, not a fixed offset over the feet (critique 13.5): the soldier's third-person muzzle
    // when it is drawn, else the event's feet plus the old chest-height point.
    const gun = ctx.characters?.getMuzzleWorld?.(ev.playerId, remoteGun);
    const x = gun ? gun.x : ev.x;
    const y = gun ? gun.y : ev.y + 1.2;
    const z = gun ? gun.z : ev.z;
    // A shell gun seats `ev.shells` shells, one insert per cycle: the def's own timing builds that
    // timeline (the same one the local path's stages follow). A magazine gun keeps its fixed one.
    const cues = h.def.reloadType === 'shell' && ev.shells > 0 ? withRecs(reloadTimeline(h.def, ev.empty, ev.shells)) : ev.empty ? h.reloadEmpty : h.reload;
    for (const c of cues) player.emit(c.rec, true, x, y, z, c.gain, 1, c.t, group, 1, -1, null);
  }

  // ---------------------------------------------------------- handling ----
  on(EV.LOCAL_SWITCH, (ev) => {
    if (ev.stage === 'holster') {
      player.cancelGroup(GROUP.RELOAD_LOCAL, 0.05);
      player.cancelGroup(GROUP.MELEE_LOCAL, 0.05);
      player.flat(sounds.holster);
    } else if (ev.stage === 'draw') {
      player.flat(ev.toId === MELEE.id ? sounds.knifeDraw : handling[ev.toId]?.draw);
    }
  });
  on(EV.LOCAL_ADS, (ev) => player.flat(ev.on ? sounds.adsIn : sounds.adsOut));
  // The local swing sounds from its start: the slash and the quick melee at once, the stab's thrust
  // held through its wind-up so that it peaks on the strike. What the blade met sounds on the
  // strike's own guess (`hit`, `surface`: meleeFeel.js), with the hit-stop and the kick; the
  // server's answer (EV.MELEE below) only corrects it, and brings the kill and a miss's tail.
  /** The local blade in a body: `knife:flesh` at KNIFE_FLESH_GAIN (its own bus: the Effects volume). */
  function localFlesh() {
    player.flat(sounds.knifeFlesh, KNIFE_FLESH_GAIN);
  }
  on(EV.LOCAL_MELEE, (ev) => {
    if (ev.stage === 'start') {
      swingAt = deps.now();
      guessHit = NO_GUESS; // an answer still on its way for the last swing must not meet this one's guess
      if (ev.kind === MELEE_KIND.STAB) player.flat(sounds.stab, 1, 1, Math.max(0, stabStrike() - KNIFE_STAB_THRUST), GROUP.MELEE_LOCAL);
      else if (ev.kind === MELEE_KIND.SLASH) player.flat(sounds.swing, 1, 1, slashCut() - KNIFE_SWING_CUT, GROUP.MELEE_LOCAL);
      else player.flat(sounds.swing);
      return;
    }
    guessHit = typeof ev.hit === 'number' ? ev.hit : HIT_KIND.NONE;
    guessSurface = ev.surface || '';
    guessKind = ev.kind;
    if (guessHit === HIT_KIND.PLAYER) {
      localFlesh();
    } else if (guessHit === HIT_KIND.WORLD) {
      const k = knifeBySurface.get(guessSurface) || knifeUnknown;
      player.flat(k.rec, k.gain, k.rate);
    }
  });
  on(EV.LOCAL_EQUIP, (ev) => {
    if (ev.stage === 'cook') player.flat(sounds.pin);
    else if (ev.stage === 'windup') player.flat(ev.kind === 'frag' ? gear : sounds.pin, ev.kind === 'frag' ? 1.6 : 1);
    else if (ev.stage === 'throw') player.flat(sounds.throw);
  });
  on(EV.MELEE, (ev) => {
    // What the blade met: a body, the world by its surface, or nothing (the miss's airy tail).
    let hitRec = sounds.knifeMiss;
    let gain = 1;
    let rate = 1;
    if (ev.hit === HIT_KIND.PLAYER) {
      hitRec = sounds.knifeFlesh;
    } else if (ev.hit === HIT_KIND.WORLD) {
      const k = knifeBySurface.get(ev.surface) || knifeUnknown;
      hitRec = k.rec;
      gain = k.gain;
      rate = k.rate;
    }
    const stab = ev.kind === MELEE_KIND.STAB;
    if (ev.local) {
      // The answer about the strike the guess is waiting for (same kind, not answered yet, no
      // later swing begun): it is heard only where it differs from the guess. A 'start' forgets
      // the guess and only this swing's own 'strike' makes a new one, so an answer that comes
      // between the two (a held chain's slash N, answered after slash N + 1 began) is never ours.
      const ours = guessHit !== NO_GUESS && ev.kind === guessKind;
      const guessed = guessHit;
      if (ours) guessHit = NO_GUESS;
      if (ours && ev.hit === HIT_KIND.NONE) {
        // A miss (whatever was guessed: a guessed hit cannot be taken back): its tail takes over from
        // the swing's cut (the stab's strike), measured from the swing's start: on time when the
        // answer comes at once (offline, LAN), at once when it is later.
        const cut = stab ? stabStrike() : ev.kind === MELEE_KIND.SLASH ? slashCut() : KNIFE_SWING_CUT;
        player.flat(hitRec, 1, 1, Math.max(0, swingAt + cut - deps.now()));
      } else if (ours && (ev.hit !== guessed || (ev.hit === HIT_KIND.WORLD && ev.surface !== guessSurface))) {
        // The guess was wrong: what the blade really met, late.
        if (ev.hit === HIT_KIND.PLAYER) localFlesh();
        else player.flat(hitRec, gain, rate);
      }
      // An answer whose swing is over (answered already, or a later swing has begun) adds nothing
      // but its kill, which always comes from the answer.
      if (ev.kill && ev.hit === HIT_KIND.PLAYER) player.flat(sounds.knifeKill, KNIFE_KILL_GAIN, 1, KNIFE_KILL_DELAY);
    } else {
      // Another player's strike: its swing where it stands (its own thrust for a stab), sounding from
      // the strike, then what it met (on the thrust for a stab), or the tail of a miss from the cut.
      player.at(stab ? sounds.stab : sounds.swing, ev.x, ev.y, ev.z);
      const late = stab ? KNIFE_STAB_THRUST : ev.hit === HIT_KIND.NONE ? KNIFE_SWING_CUT : REMOTE_HIT_DELAY;
      player.at(hitRec, ev.x, ev.y, ev.z, gain, rate, late);
    }
  });
  on(EV.THROW, (ev) => {
    if (!ev.local) player.at(sounds.throw, ev.x, ev.y, ev.z);
  });

  // ---------------------------------------------------------- grenades ----
  on(EV.PROJECTILE_BOUNCE, (ev) => {
    const g = Math.min(1, Math.max(0.2, (ev.speed || 0) / 9));
    player.at(bounce[groundKindOfSurface(ev.surface)] || bounce.hard, ev.x, ev.y, ev.z, g, ev.kind === 'frag' ? 1 : 1.12);
  });

  on(EV.EXPLOSION, blast);
  function blast(ev) {
    const dx = ev.x - L.x;
    const dy = ev.y - L.y;
    const dz = ev.z - L.z;
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    const late = d / SPEED_OF_SOUND;
    const y = ev.y + 0.4;
    if (ev.kind === 'frag' || ev.kind === 'prop') {
      // A prop that went up is the same recorded blast, a little lower and heavier.
      const rate = ev.kind === 'prop' ? 0.82 : 1;
      const far = ev.kind === 'prop' ? 0.88 : 1;
      explosionLayers(d, layers);
      const occ = player.occluded(ev.x, y, ev.z);
      if (layers.near > 0.01) player.emit(sounds.frag, true, ev.x, y, ev.z, layers.near, rate, late, 0, 1, occ, null);
      if (layers.far > 0.01) player.emit(sounds.fragFar, true, ev.x, y, ev.z, layers.far, far, late, 0, 1, occ, null);
      const v = localView();
      shellShock(d, shock);
      if (shock.amount > 0.05 && v && v.active && v.alive) {
        vitals.setMuffle(shock.amount * (occ ? 0.5 : 1), shock.seconds); // occ: a tier, anything in the way (> 0) muffles more
        vitals.tinnitus(shock.amount * 0.35, shock.seconds);
      }
    } else if (ev.kind === 'flash') {
      player.emit(sounds.flash, true, ev.x, y, ev.z, 1, 1, late, 0, 1, -1, null);
    } else {
      player.emit(sounds.smoke, true, ev.x, y, ev.z, 1, 1, late, 0, 1, -1, null);
    }
  }

  on(EV.FLASHED, (ev) => {
    const k = Math.min(1, Math.max(0, ev.intensity || 0));
    vitals.setMuffle(k, ev.duration || 1);
    vitals.tinnitus(0.25 + 0.75 * k, ev.duration || 1);
  });

  // ---------------------------------------------------------- movement ----
  on(EV.FOOTSTEP, (ev) => {
    const r = step[footstepClass(ev.surface)] || step.concrete;
    const k = STEP_KIND[ev.kind] || STEP_KIND.walk;
    // left, right, left: each player's steps take the other foot's takes of a recorded walk
    const slot = ev.local ? FEET_LOCAL : ev.playerId & 255;
    bank.foot(r, feet[slot]);
    feet[slot] ^= 1;
    if (ev.local) {
      // the player's own steps: half level, not positional
      player.emit(r, false, 0, 0, 0, k.gain * 0.5, k.rate, 0, 0, 1, 0, null);
      if (ev.kind === 'sprint' && (++localStepCount & 1) === 0) player.emit(gear, false, 0, 0, 0, 0.7, 1, 0.04, 0, 1, 0, null);
    } else {
      player.emit(r, true, ev.x, ev.y + 0.1, ev.z, k.gain, k.rate, 0, 0, 1, -1, null);
      // another player's gear is at their body: a world position, tested
      if (ev.kind === 'sprint' && rnd() < 0.5) player.emit(gear, true, ev.x, ev.y + 1, ev.z, 1.6, 1, 0.04, 0, 1, -1, null);
    }
    bank.foot(r, -1); // a step too far away to be heard never picked: its foot must not stick to the next
  });
  on(EV.JUMP, (ev) => {
    const s = ev.mantle ? sounds.vault : sounds.jump;
    if (ev.local) player.flat(s, 0.5);
    else player.at(s, ev.x, ev.y + 0.3, ev.z);
  });
  on(EV.LAND, (ev) => {
    const r = land[footstepClass(ev.surface)] || land.concrete;
    // Full level where a hard landing starts (HARD_LANDING_SPEED): a jump's landing is about 0.72.
    const g = Math.min(1.25, Math.max(0.35, (ev.speed || 0) / MOVE.HARD_LANDING_SPEED)) * (ev.hard ? 1.2 : 1);
    if (ev.local) {
      player.flat(r, g * 0.5);
      // A real landing (faster than 4 m/s) also lands the body: a low thud under the ground's sound.
      if ((ev.speed || 0) > 4) player.flat(sounds.landThud, Math.min(1, 0.4 + (ev.speed - 4) / 8));
    } else {
      player.at(r, ev.x, ev.y + 0.1, ev.z, g);
    }
  });
  on(EV.SLIDE, (ev) => {
    const group = GROUP.SLIDE + (ev.local ? 0 : 1 + (ev.playerId & 255));
    if (ev.stage === 'start') {
      if (ev.local) player.emit(sounds.slide, false, 0, 0, 0, 0.5, 1, 0, group, 1, 0, null);
      else player.emit(sounds.slide, true, ev.x, ev.y + 0.2, ev.z, 1, 1, 0, group, 1, -1, null);
    } else {
      player.cancelGroup(group, 0.14);
    }
  });

  // ------------------------------------------------------------ combat ----
  /**
   * A kill by the local player: its one sound, a step higher for each kill of the life (`streak`:
   * this kill's count in it). Never the body hit's sound, and no tone over it.
   */
  function confirmKill(at, streak) {
    lastKillAt = deps.now();
    lifeKills = streak;
    const step = KILL_STEPS[Math.min(KILL_STEPS.length, Math.max(1, streak)) - 1];
    player.flat(sounds.kill, 1, Math.pow(2, step / 12), at);
    // The announcer's line for the step, once per step, a beat after the tone.
    const line = VOICE_STREAKS[streak];
    const speaking = !!(line && streak !== lastSpoken);
    // The ladder's own sound for this step: an accent under the kill tone, and a bed where the
    // announcer's line speaks at this step (the line is the loudest thing at that moment).
    let ladder = streakSounds[streak] || (streak >= 7 ? streakSounds[7] : null);
    let ladderRate = 1;
    let ladderLevel = speaking ? LADDER_BED : STREAK_STEP_LEVEL;
    if (!ladder && streak === 6) {
      ladder = streakSounds[5];
      ladderRate = Math.pow(2, STREAK_SIX_BUMP_SEMITONES / 12);
      ladderLevel = Math.min(LADDER_BED, STREAK_SIX_LEVEL);
    }
    if (ladder) player.flat(ladder, ladderLevel, ladderRate, at);
    if (speaking) {
      lastSpoken = streak;
      player.flat(voice[line], 1, 1, at + VOICE_DELAY);
    }
  }
  on(EV.HIT_DEALT, (ev) => {
    if (ev.fatal) {
      if (ev.headshot) player.flat(sounds.head);
      // The fatal hit comes just before its kill event: the life's next kill.
      confirmKill(ev.headshot ? HEAD_KILL_DELAY : 0, lifeKills + 1);
    } else {
      player.flat(ev.headshot ? sounds.head : sounds.marker);
    }
  });
  on(EV.LOCAL_DAMAGED, (ev) => player.flat(sounds.taken, Math.min(1.2, 0.55 + (ev.damage || 0) / 90)));
  on(EV.KILL, (ev) => {
    // A kill scored after the death (a frag in the air) is not heard over the killcam (7.5).
    if (ev.killerRelation !== 'self' || ev.victimRelation === 'self' || ctx.game?.getReplay?.()) return;
    // The server's count of the life is the truth: 0 for a kill scored after the player's own death.
    const known = Number.isInteger(ev.streak);
    // kills that produced no hit event for us (the tick it lands on, a cooked frag)
    if (deps.now() - lastKillAt > 0.3) confirmKill(0, known ? ev.streak : lifeKills + 1);
    else if (known) lifeKills = ev.streak;
  });
  on(EV.PLAYER_DIED, (ev) => {
    if (!ev.local) player.at(sounds.bodyFall, ev.x, ev.y + 0.3, ev.z);
    player.cancelGroup(GROUP.RELOAD_REMOTE + (ev.playerId & 255), 0.05);
  });
  on(EV.PLAYER_SPAWNED, (ev) => {
    if (!ev.local) player.at(sounds.respawn, ev.x, ev.y + 1, ev.z, 0.6);
  });
  on(EV.LOCAL_DIED, () => {
    lifeKills = 0;
    lastSpoken = 0;
    player.cancelGroup(GROUP.RELOAD_LOCAL, 0.05);
    player.cancelGroup(GROUP.SLIDE, 0.1);
    player.cancelGroup(GROUP.MELEE_LOCAL, 0.05);
    player.flat(sounds.bodyFall, 0.9, 1, 0.1);
    player.flat(sting('death'));
    vitals.setMuffle(0.75, 3);
  });
  // The killcam (7.5): its sounds are killcam.js's, a chunk loaded with the first online match.
  let killcam = null;
  on(EV.MATCH_INCOMING, () => {
    if (!ctx.session?.offline) killcam ||= import('./killcam.js').then((m) => {
      // A dispose while the chunk was in flight: never wire onto the dead wiring.
      if (disposed) return;
      return m.wireKillcam({ on, player, vitals, handling, sounds, impacts, remoteShot, remoteReload, blast, headKillDelay: HEAD_KILL_DELAY, heavy: () => isHeavy(ctx.settings?.get?.('gunFeel')) });
    }, (err) => ctx.debug?.reportError('audio.killcam', err));
  });
  on(EV.LOCAL_SPAWNED, () => {
    vitals.reset();
    vitals.setMuffle(0, 0.25);
    player.cancelGroup(GROUP.TINNITUS, 0.2);
    player.flat(sounds.respawn);
    wasShellEnd = false;
  });

  // -------------------------------------------------------- match flow ----
  on(EV.MEDAL, (ev) => {
    // The stamp's own sound: the medal the HUD shows, once. A medal with its own sound (the board's
    // six) plays it; a rare medal (the brass, the big stamp) gets the heavy sting; the rest the light one.
    const t = deps.now();
    const delay = Math.max(0.25, nextMedalAt - t);
    nextMedalAt = t + delay + 0.42;
    // Where the announcer's line speaks at this kill, the medal's sound drops to a bed under it:
    // the line is the loudest thing at that moment.
    const level = VOICE_STREAKS[ev.streak] ? LADDER_BED : 1;
    const own = medalSounds[ev.id];
    if (own) {
      player.flat(own, level, 1, delay);
      return;
    }
    player.flat(sting(medalTier(ev.id) === 'rare' ? 'medal_big' : 'medal'), level, 1, delay);
  });
  on(EV.SCORE_POPUP, (ev) => {
    if (ev.label === 'ASSIST') player.flat(sting('score'));
  });
  // A kill's ammo box, taken: the kit's own foley (the same gear rustle the stance uses), flat on the
  // local bus. No new sample and no new bank entry.
  on(EV.RESUPPLY, () => player.flat(gear, 1.6));
  // An ammo box lands where its death left it (serverEvents' AMMO_DROP spawn carries the box's place):
  // the landing thud at the box, positional, so a box heard is a box to find. Take/end stay silent here
  // (the take already rustles the gear above, on the local bus alone).
  on(EV.AMMO_DROP, (ev) => { if (ev.action === 'spawn') player.at(ammoLand, ev.x, ev.y + 0.2, ev.z); });
  on(EV.SWEEP, (ev) => player.flat(sting(ev.friendly ? 'sweep' : 'sweep_enemy')));
  on(EV.ANNOUNCE, (ev) => {
    // MATCH_LIVE binds nothing here on purpose: the APP_STATE 'live' handler below plays sting:match_start once per match, late joiners included, so a branch here would double-play it.
    const ours = ev.relation === 'friendly';
    const theirs = ev.relation === 'hostile';
    // The announcer's own line for the moment, looked up before any sting. It speaks for our
    // side's moments and the neutral ones (VOICE_NEUTRAL): the enemy's keep their sting, because
    // a line of ours would say the wrong thing. A moment with no line recorded yet misses here
    // and keeps the sting it has always had below.
    const line = VOICE_ANNOUNCES[ev.code];
    const neutral = VOICE_NEUTRAL.includes(ev.code);
    if (line && (ours || neutral)) {
      player.flat(voice[line]);
      return;
    }
    // The round that has just ended (6.8): a round taken is a good moment, a round lost a bad one, and
    // a drawn round neither. The alert layer's own recorded stings, never a tone. A friendly
    // round with a line recorded reaches it above; until then this sting is its sound, as before.
    if (ev.code === ANNOUNCE.ROUND_WON) {
      player.flat(sting(ours ? 'announce_good' : theirs ? 'announce_bad' : 'announce'));
      return;
    }
    if (ev.code === ANNOUNCE.LEAD_TAKEN || ev.code === ANNOUNCE.NEAR_VICTORY) player.flat(sting(ours ? 'announce_good' : theirs ? 'announce_bad' : 'announce'));
    else if (ev.code === ANNOUNCE.LEAD_LOST) player.flat(sting(ours ? 'announce_bad' : theirs ? 'announce_good' : 'announce'));
    else if (ev.code === ANNOUNCE.ONE_MINUTE || ev.code === ANNOUNCE.TIED) player.flat(sting('announce'));
  });
  on(EV.COUNTDOWN, (ev) => player.flat(sting(ev.final ? 'countdown_final' : 'countdown')));
  // Action cues (M5): confirmed edges only, played with the recorded stings (no new
  // voice lines in the bank yet); danger cues sound bad, good ones good, streaks good.
  on(EV.ACTION_CUE, (ev) => {
    const good = ev.id === 'revived' || ev.id === 'defused' || ev.id === 'zone_secured' || ev.id.endsWith('_kill') || ev.id === 'rampage';
    const bad = ev.id === 'down' || ev.id === 'defusing' || ev.id === 'zone_contested';
    player.flat(sting(good ? 'announce_good' : bad ? 'announce_bad' : 'announce'));
  });
  // The match begins for the player when the app goes live: the preround running out in front of
  // them, or a match that was already live when its load finished (Quick Play into a running match,
  // a load that outlasted the preround: game events are silent while loading). Once per match.
  on(EV.APP_STATE, (ev) => {
    if (ev.state === 'live') {
      if (!startHeard) {
        startHeard = true;
        player.flat(sting('match_start'));
      }
    } else if (ev.state !== 'preround') {
      startHeard = false;
      lifeKills = 0;
    }
  });
  // The end-of-match moment (7.5): the outcome's hit lands now, with its music, under the replay that
  // leads to the Debrief. A drop-in victory / defeat track is the bed under the results (scene.js plays
  // it) and plays with the sting, not instead of it (CONTRACT 9.11).
  on(EV.MATCH_RESULT, (ev) => {
    const name = ev.outcome === 'victory' ? 'victory' : ev.outcome === 'defeat' ? 'defeat' : 'draw';
    player.flat(sting(name), 1, 1, OUTCOME_STING_DELAY);
  });
  on(EV.MATCH_END, () => {
    player.clear();
  });
  on(EV.UI_SOUND, (ev) => {
    // An equip on the Arsenal Board: the item's own mechanism, at the interface volume; the confirm
    // when it has none (or its sound is not ready yet).
    if (ev.id === 'equip') {
      const foley = equipFoley(ev.item);
      const started = foley ? player.flat(rec(foley), 0.9, 1, 0, 0, 'ui') : -1;
      if (started === -1) deps.playUi('confirm');
      return;
    }
    deps.playUi(ev.id);
  });

  return {
    /**
     * Per-frame polling for what no event announces: the pump that ends an empty shell reload, and the
     * stance foley (crouched, the lean leaving or reaching the centre) of a living player on its feet
     * (the slide has its own sound, a spawn's or a death's change is none).
     */
    update() {
      const st = ctx.game?.getLocalState?.();
      const live = !!st && st.alive && !st.sliding;
      if (live) {
        const crouched = !!st.crouched;
        const side = st.lean > 0 ? 1 : st.lean < 0 ? -1 : 0;
        const t = deps.now();
        if (wasLive && (crouched !== wasCrouched || side !== wasSide) && t - stanceAt >= STANCE_FOLEY_GAP) {
          stanceAt = t;
          player.flat(gear, STANCE_FOLEY_GAIN, crouched !== wasCrouched ? 0.9 : 1.1);
        }
        wasCrouched = crouched;
        wasSide = side;
      }
      wasLive = live;
      const shellEnd = !!st && st.reloadPhase === RELOAD.SHELL_END && !!st.reloadEmpty;
      if (shellEnd && !wasShellEnd) {
        const def = heldGunDef(st);
        // Timed so its slam lands on the first-person rack's (pumpDelay).
        if (def && def.reloadType === 'shell') player.emit(actionCycleSound(def) === 'cycle:pump' ? sounds.pump : sounds.boltCycle, false, 0, 0, 0, 0.9, 1, pumpDelay(def), GROUP.RELOAD_LOCAL, 1, 0, null);
      }
      wasShellEnd = shellEnd;
    },
    dispose() {
      disposed = true;
      for (const off of offs) off();
      offs.length = 0;
    },
  };
}
