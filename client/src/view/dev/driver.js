// Private dev harness of the viewmodel owner: a scripted local player on the
// real shared simulation, stepped tick by tick to an exact time, so a pose of
// any animation can be frozen and looked at (preview.js: `vm=`, `at=`,
// `sheet=`). It emits the local events through shared/simEvents.js on its own
// bus; for the knife scripts it also stands in for the server and announces
// each strike's outcome (EV.MELEE: a hit, a miss or a kill, by script).
// Production code never imports this file.

import { createEventBus, EV } from '../../../../shared/events.js';
import { BUTTON, DT, EQUIP_PHASE, HIT_KIND, KNIFE_SLOT } from '../../../../shared/constants.js';
import { stepPlayer } from '../../../../shared/sim/playerSim.js';
import { createPlayerState, copyPlayerState, resetForSpawn, createInputCmd, createSimOut, resetSimOut, heldWeaponId } from '../../../../shared/playerState.js';
import { createSimEventEmitter } from '../../../../shared/simEvents.js';
import { WEAPONS, EQUIPMENT, MELEE } from '../../../../shared/weapons.js';
import { DEFAULT_LOADOUT, sanitizeLoadout } from '../../../../shared/loadouts.js';
import { eyeHeight } from '../../../../shared/pose.js';
import { scopeOverlayAmount } from '../../../../shared/scope.js';
import { createKnifeChain } from '../../game/knifeChain.js';

export const SCRIPTS = Object.freeze([
  'idle', 'walk', 'strafe', 'sprint', 'sprintfire', 'jump', 'crouch', 'slide', 'look', 'fire', 'tap', 'ads', 'adsfire', 'reload', 'reload_empty',
  'empty', 'dry', 'cycle', 'adscycle', 'switch', 'draw', 'melee', 'throw', 'tactical', 'smoke', 'cancel',
  // A reload cut short by the trigger: after the insert on a magazine gun, mid-loop on a shell gun.
  'reload_fire',
  // With the knife in the hands (weapon 3).
  'knife_draw', 'knife_idle', 'knife_slash', 'knife_stab', 'knife_kill', 'knife_slashkill', 'knife_miss', 'knife_quick',
  'knife_combo', 'knife_walk', 'knife_sprint', 'knife_sprintstop', 'knife_sprintslash', 'knife_throw', 'knife_switch',
  'knife_predicted', 'knife_hold', 'knife_holdair',
  // A second slash pressed while the forehand's knife is still on its way home (inside the chain's window).
  'knife_late',
  // FIRE held for three seconds at nothing: six slashes, forehand and backhand by turns.
  'knife_hold3',
  // A slash, then another slash (knife_homeslash) or a stab (knife_homestab) pressed after the chain's
  // window, while the forehand's knife is on its way home.
  'knife_homeslash', 'knife_homestab',
]);

/**
 * What each strike of a knife script meets, in order: 'hit' a body, 'wall', 'kill', or 'miss'.
 * Strikes past the list miss. The strike's own prediction (LOCAL_MELEE 'strike' `hit`, as the
 * game makes it) agrees, and the server's answer (EV.MELEE) follows on the same tick, except
 * for the scripts in UNCONFIRMED, whose answer the caller sends (or not) when it likes.
 */
const OUTCOMES = {
  knife_slash: ['hit', 'hit'],
  knife_stab: ['hit', 'hit'],
  knife_kill: ['kill', 'kill'],
  knife_slashkill: ['kill', 'kill'],
  knife_miss: ['miss', 'miss'],
  knife_quick: ['hit', 'hit'],
  knife_combo: ['hit', 'miss', 'kill', 'wall'],
  knife_sprintslash: ['hit'],
  knife_predicted: ['hit', 'hit'],
  knife_hold: ['hit', 'hit', 'hit', 'hit'],
};
const UNCONFIRMED = new Set(['knife_predicted', 'knife_holdair']);
const hitOf = (outcome) => (outcome === 'miss' ? HIT_KIND.NONE : outcome === 'wall' ? HIT_KIND.WORLD : HIT_KIND.PLAYER);
/** The scripted wall is concrete, in the guess (LOCAL_MELEE 'strike' `surface`) and the answer alike. */
const surfaceOf = (outcome) => (outcome === 'wall' ? 'concrete' : '');

/** Knife scripts start with the knife out; these two with its draw running. */
const KNIFE_DRAWN = new Set(['knife_draw', 'knife_combo']);

const within = (t, a, b) => t >= a && t < b;

/** Buttons, slot and view angles of a script at time t. */
function scriptInput(name, t, out) {
  out.buttons = 0;
  out.slot = out.homeSlot;
  out.yaw = 0;
  out.pitch = 0;
  switch (name) {
    case 'walk':
      out.buttons = BUTTON.FORWARD;
      break;
    case 'strafe':
      out.buttons = t % 2 < 1 ? BUTTON.RIGHT : BUTTON.LEFT;
      break;
    case 'sprint':
      if (t > 0.1) out.buttons = BUTTON.FORWARD | BUTTON.SPRINT;
      break;
    case 'sprintfire':
      out.buttons = BUTTON.FORWARD | (t < 0.8 ? BUTTON.SPRINT : 0) | (within(t, 0.8, 0.85) ? BUTTON.SPRINT | BUTTON.FIRE : 0);
      break;
    case 'jump':
      if (within(t, 0.1, 0.15)) out.buttons = BUTTON.JUMP;
      break;
    case 'crouch':
      if (within(t, 0.1, 0.8)) out.buttons = BUTTON.CROUCH;
      break;
    case 'slide':
      out.buttons = BUTTON.FORWARD | (t < 0.7 ? BUTTON.SPRINT : 0) | (within(t, 0.7, 1.6) ? BUTTON.SPRINT | BUTTON.CROUCH : 0);
      break;
    case 'look':
      out.yaw = Math.sin(t * 4) * 0.5;
      out.pitch = Math.sin(t * 2.6) * 0.2;
      break;
    case 'fire':
      // Bursts for automatics, a string of single shots for everything else.
      if (t > 0.1 && (t - 0.1) % 0.5 < 0.3) out.buttons = BUTTON.FIRE;
      break;
    case 'tap':
      if (within(t, 0.1, 0.14)) out.buttons = BUTTON.FIRE;
      break;
    case 'ads':
      if (within(t, 0.1, 1.4)) out.buttons = BUTTON.ADS;
      break;
    case 'adsfire':
      out.buttons = BUTTON.ADS | (t > 0.7 ? BUTTON.FIRE : 0);
      break;
    case 'reload':
    case 'reload_empty':
      if (within(t, 0.02, 0.07)) out.buttons = BUTTON.RELOAD;
      break;
    case 'reload_fire':
      if (within(t, 0.02, 0.07)) out.buttons = BUTTON.RELOAD;
      if (within(t, out.fireAt, out.fireAt + 0.04)) out.buttons = BUTTON.FIRE;
      break;
    case 'cancel':
      if (within(t, 0.02, 0.07)) out.buttons = BUTTON.RELOAD;
      if (within(t, 0.9, 0.95)) out.buttons = BUTTON.MELEE;
      break;
    case 'dry':
      if (within(t, 0.1, 0.14) || within(t, 0.5, 0.54)) out.buttons = BUTTON.FIRE;
      break;
    case 'cycle':
      if (within(t, 0.02, 0.06)) out.buttons = BUTTON.FIRE;
      break;
    case 'adscycle':
      out.buttons = BUTTON.ADS | (within(t, 0.6, 0.64) ? BUTTON.FIRE : 0);
      break;
    case 'switch':
      out.slot = t < 0.05 ? out.homeSlot : 1 - out.homeSlot;
      break;
    case 'melee':
      if (within(t, 0.02, 0.06)) out.buttons = BUTTON.MELEE;
      break;
    case 'throw':
      if (within(t, 0.02, 0.9)) out.buttons = BUTTON.LETHAL;
      break;
    case 'tactical':
    case 'smoke':
      if (within(t, 0.02, 0.06)) out.buttons = BUTTON.TACTICAL;
      break;
    // ---- the knife: fire is the slash, ADS the stab, V the quick melee ----
    case 'knife_slash':
    case 'knife_slashkill':
      if (within(t, 0.1, 0.13) || within(t, 1.1, 1.13)) out.buttons = BUTTON.FIRE;
      break;
    case 'knife_stab':
    case 'knife_kill':
      if (within(t, 0.1, 0.13) || within(t, 1.4, 1.43)) out.buttons = BUTTON.ADS;
      break;
    case 'knife_miss':
      if (within(t, 0.1, 0.13)) out.buttons = BUTTON.ADS;
      if (within(t, 1.3, 1.33)) out.buttons = BUTTON.FIRE;
      break;
    case 'knife_quick':
      if (within(t, 0.1, 0.13) || within(t, 1.2, 1.23)) out.buttons = BUTTON.MELEE;
      break;
    case 'knife_combo':
      // Draw, a slash that lands, a slash at nothing, a stab that kills, a slash into a wall.
      if (within(t, 0.7, 0.73) || within(t, 1.4, 1.43) || within(t, 3.2, 3.23)) out.buttons = BUTTON.FIRE;
      if (within(t, 2.0, 2.03)) out.buttons = BUTTON.ADS;
      break;
    case 'knife_walk':
      out.buttons = BUTTON.FORWARD;
      break;
    case 'knife_sprint':
      if (t > 0.1) out.buttons = BUTTON.FORWARD | BUTTON.SPRINT;
      break;
    case 'knife_sprintstop':
      // A run, then letting go of it.
      if (within(t, 0.1, 1.2)) out.buttons = BUTTON.FORWARD | BUTTON.SPRINT;
      break;
    case 'knife_sprintslash':
      // A run, let go of into a slash.
      if (within(t, 0.1, 1.2)) out.buttons = BUTTON.FORWARD | BUTTON.SPRINT;
      if (within(t, 1.2, 1.23)) out.buttons = BUTTON.FIRE;
      break;
    case 'knife_predicted':
      if (within(t, 0.1, 0.13)) out.buttons = BUTTON.ADS;
      break;
    case 'knife_hold':
    case 'knife_holdair':
      // FIRE held through four slashes (hold-to-repeat: one each slash cooldown): knife_hold's
      // each land; knife_holdair's meet nothing and their answers are the caller's to send.
      if (within(t, 0.1, 0.25 + 3 * MELEE.slash.cooldown)) out.buttons = BUTTON.FIRE;
      break;
    case 'knife_homeslash':
      if (within(t, 0.1, 0.13) || within(t, 0.9, 0.93)) out.buttons = BUTTON.FIRE;
      break;
    case 'knife_homestab':
      if (within(t, 0.1, 0.13)) out.buttons = BUTTON.FIRE;
      if (within(t, 0.9, 0.93)) out.buttons = BUTTON.ADS;
      break;
    case 'knife_hold3':
      if (within(t, 0.1, 3.1)) out.buttons = BUTTON.FIRE;
      break;
    case 'knife_late':
      if (within(t, 0.1, 0.13) || within(t, 0.72, 0.75)) out.buttons = BUTTON.FIRE;
      break;
    case 'knife_throw':
      if (within(t, 0.1, 0.5)) out.buttons = BUTTON.LETHAL;
      break;
    case 'knife_switch':
      if (within(t, 0.6, 1.6)) out.slot = 0;
      break;
    default:
  }
  return out;
}

/**
 * @param {any} stageCtx the viewer's stage ctx (world, engine, materials, ... are shared)
 * @param {{weapon: string, script: string}} opts
 */
export function createDriver(stageCtx, opts) {
  const events = createEventBus({ onError: (err, name) => console.log(`VIEWER ERROR handler for ${name}: ${err && err.message}`) });
  const cur = createPlayerState(1);
  const prev = createPlayerState(1);
  const chain = createKnifeChain();
  const cmd = createInputCmd();
  const out = createSimOut();
  const emitter = createSimEventEmitter((name, payload) => {
    // The strike's own prediction, as the game adds it (here: what the script says it meets).
    if (name === EV.LOCAL_MELEE) {
      // The side of the swing, as the game latches it (meleeFeel.js): forehand, backhand.
      if (payload.stage === 'start') chain.start(cur.meleeKind, cur.slot === KNIFE_SLOT, cur.lastSeq);
      const outcome = payload.stage === 'strike' && knife ? (OUTCOMES[script] || [])[strikes] || 'miss' : 'miss';
      payload.kind = cur.meleeKind;
      payload.hit = hitOf(outcome);
      payload.surface = surfaceOf(outcome);
    }
    events.emit(name, payload);
  });
  const def = WEAPONS[opts.weapon] || WEAPONS.kr7;
  const script = SCRIPTS.includes(opts.script) ? opts.script : 'idle';
  const knife = script.startsWith('knife_');
  const loadout = sanitizeLoadout({ ...DEFAULT_LOADOUT, ...(def.slotType === 'primary' ? { primary: def.id } : { secondary: def.id }), tactical: script === 'smoke' ? 'smoke' : 'flash' });
  // reload_fire's trigger pull: just after the insert on a magazine gun, half way through the second shell on a shell gun.
  const fireAt = def.reloadType === 'shell' ? def.reloadStartTime + 1.5 * def.shellTime : def.reloadAmmoAt + 0.15;
  const input = { buttons: 0, slot: 0, yaw: 0, pitch: 0, homeSlot: knife ? KNIFE_SLOT : def.slotType === 'secondary' ? 1 : 0, fireAt };
  let time = 0;
  let seq = 0;
  let strikes = 0;
  /** The server's answer to a strike of the local player (CONTRACT EV.MELEE), by script. */
  const pMelee = { playerId: 1, local: true, hit: HIT_KIND.NONE, x: 0, y: 1.5, z: -1, surface: '', victimId: 0, kill: false, kind: 0 };
  function strike() {
    const outcome = (OUTCOMES[script] || [])[strikes++] || 'miss';
    if (UNCONFIRMED.has(script)) return;
    pMelee.hit = hitOf(outcome);
    pMelee.surface = surfaceOf(outcome);
    pMelee.victimId = pMelee.hit === HIT_KIND.PLAYER ? 2 : 0;
    pMelee.kill = outcome === 'kill';
    pMelee.kind = cur.meleeKind;
    events.emit(EV.MELEE, pMelee);
  }
  /** @type {import('../../../../shared/types.js').LocalView} */
  const view = {
    active: true, alive: true, firstPerson: true, x: 0, y: 1.62, z: 0, yaw: 0, pitch: 0, fov: 60, scopeFov: 60, speed: 0,
    adsProgress: 0, crouchT: 0, onGround: true, sprinting: false, sliding: false, weaponId: def.id, health: 100,
  };
  const frame = { now: 0, dt: DT, time: 0, frame: 0, alpha: 1, serverTime: 0, renderTime: 0, state: 'live' };

  function spawn() {
    chain.reset();
    cur.team = Number(opts.team) || 1;
    resetForSpawn(cur, 0, 0, 0, 0, loadout);
    // A special-slot weapon (the Hydra) is no loadout pick: like the Graveyard vending, it
    // replaces the primary in hand directly, past the sanitizer.
    if (def.slotType === 'special') {
      cur.weapons[0] = def.id;
      cur.ammo[0] = def.magSize;
      cur.reserve[0] = def.reserve;
    }
    cur.spawnProt = 0;
    cur.slot = input.homeSlot;
    cur.switchTimer = script === 'draw' ? def.drawTime : KNIFE_DRAWN.has(script) ? MELEE.drawTime : 0;
    strikes = 0;
    if (script === 'reload' || script === 'reload_fire' || script === 'cancel') cur.ammo[cur.slot] = Math.max(1, Math.floor(def.magSize / 3));
    if (script === 'reload_empty' || script === 'empty' || script === 'dry') cur.ammo[cur.slot] = 0;
    if (script === 'empty' || script === 'dry') cur.reserve[cur.slot] = 0;
    copyPlayerState(prev, cur);
    time = 0;
    view.weaponId = heldWeaponId(cur);
  }
  spawn();

  function tick() {
    copyPlayerState(prev, cur);
    scriptInput(script, time, input);
    seq += 1;
    cmd.seq = seq;
    cmd.buttons = input.buttons;
    cmd.slot = input.slot;
    cmd.yaw = input.yaw;
    cmd.pitch = input.pitch;
    cmd.rt = 0;
    resetSimOut(out);
    stepPlayer(cur, cmd, stageCtx.world, DT, out);
    emitter.emitStep(out, prev, cur, stageCtx.world);
    if (knife && out.meleeStrike) strike();
    // Treadmill, like the viewer's mock: animate, but stay on the mark.
    cur.x = 0;
    cur.z = 0;
    prev.x = 0;
    prev.z = 0;
    if (cur.lethalCount === 0 && cur.equipPhase === EQUIP_PHASE.NONE) cur.lethalCount = EQUIPMENT.frag.count;
    time += DT;
    view.y = cur.y + eyeHeight(cur.crouchT);
    view.yaw = input.yaw;
    view.pitch = input.pitch;
    view.speed = Math.hypot(cur.vx, cur.vz);
    view.adsProgress = cur.adsProgress;
    view.crouchT = cur.crouchT;
    view.onGround = cur.onGround;
    view.sprinting = cur.sprinting;
    view.sliding = cur.sliding;
    view.weaponId = heldWeaponId(cur);
    frame.time = time;
    frame.now = time * 1000;
    frame.frame += 1;
  }

  const game = {
    getLocalState: () => cur,
    getLocalView: () => view,
    getScopeOverlay: () => scopeOverlayAmount(WEAPONS[view.weaponId], view.adsProgress),
    getKnifeSide: () => chain.side,
  };
  /** The stage ctx with this driver as the game and its own event bus. */
  const ctx = Object.create(stageCtx);
  ctx.events = events;
  ctx.game = game;

  return {
    ctx,
    frame,
    state: cur,
    view,
    get time() {
      return time;
    },
    /** Start the script again from a fresh spawn (looping previews). */
    restart: spawn,
    /** Step the simulation up to `t` seconds, calling `each(DT, frame)` after every tick. */
    stepTo(t, each) {
      let guard = 0;
      while (time + DT * 0.5 < t && guard++ < 6000) {
        tick();
        each(DT, frame);
      }
    },
  };
}
