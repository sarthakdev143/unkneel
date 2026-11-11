// Private dev harness of the viewmodel owner: a scripted local player on the
// real shared simulation, stepped tick by tick to an exact time, so a pose of
// any animation can be frozen and looked at (preview.js: `vm=`, `at=`,
// `sheet=`). It emits the local events through shared/simEvents.js on its own
// bus. Production code never imports this file.

import { createEventBus } from '../../../../shared/events.js';
import { BUTTON, DT, EQUIP_PHASE } from '../../../../shared/constants.js';
import { stepPlayer } from '../../../../shared/sim/playerSim.js';
import { createPlayerState, copyPlayerState, resetForSpawn, createInputCmd, createSimOut, resetSimOut } from '../../../../shared/playerState.js';
import { createSimEventEmitter } from '../../../../shared/simEvents.js';
import { WEAPONS, EQUIPMENT } from '../../../../shared/weapons.js';
import { DEFAULT_LOADOUT, sanitizeLoadout } from '../../../../shared/loadouts.js';
import { eyeHeight } from '../../../../shared/pose.js';
import { smoothstep } from '../../../../shared/math.js';

export const SCRIPTS = Object.freeze([
  'idle', 'walk', 'strafe', 'sprint', 'sprintfire', 'jump', 'crouch', 'slide', 'look', 'fire', 'tap', 'ads', 'adsfire', 'reload', 'reload_empty',
  'empty', 'dry', 'cycle', 'adscycle', 'switch', 'draw', 'melee', 'throw', 'tactical', 'smoke', 'cancel',
]);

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
  const cmd = createInputCmd();
  const out = createSimOut();
  const emitter = createSimEventEmitter((name, payload) => events.emit(name, payload));
  const def = WEAPONS[opts.weapon] || WEAPONS.kr7;
  const script = SCRIPTS.includes(opts.script) ? opts.script : 'idle';
  const loadout = sanitizeLoadout({ ...DEFAULT_LOADOUT, ...(def.slotType === 'primary' ? { primary: def.id } : { secondary: def.id }), tactical: script === 'smoke' ? 'smoke' : 'flash' });
  const input = { buttons: 0, slot: 0, yaw: 0, pitch: 0, homeSlot: def.slotType === 'primary' ? 0 : 1 };
  let time = 0;
  let seq = 0;
  /** @type {import('../../../../shared/types.js').LocalView} */
  const view = {
    active: true, alive: true, firstPerson: true, x: 0, y: 1.62, z: 0, yaw: 0, pitch: 0, fov: 60, speed: 0,
    adsProgress: 0, crouchT: 0, onGround: true, sprinting: false, sliding: false, weaponId: def.id, health: 100,
  };
  const frame = { now: 0, dt: DT, time: 0, frame: 0, alpha: 1, serverTime: 0, renderTime: 0, state: 'live' };

  function spawn() {
    cur.team = Number(opts.team) || 1;
    resetForSpawn(cur, 0, 0, 0, 0, loadout);
    cur.spawnProt = 0;
    cur.slot = input.homeSlot;
    cur.switchTimer = script === 'draw' ? def.drawTime : 0;
    if (script === 'reload' || script === 'cancel') cur.ammo[cur.slot] = Math.max(1, Math.floor(def.magSize / 3));
    if (script === 'reload_empty' || script === 'empty' || script === 'dry') cur.ammo[cur.slot] = 0;
    if (script === 'empty' || script === 'dry') cur.reserve[cur.slot] = 0;
    copyPlayerState(prev, cur);
    time = 0;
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
    // Treadmill, like the viewer's mock: animate, but stay on the mark.
    cur.x = 0;
    cur.z = 0;
    prev.x = 0;
    prev.z = 0;
    if (cur.lethalCount === 0 && cur.equipPhase === EQUIP_PHASE.NONE) cur.lethalCount = EQUIPMENT.frag.count;
    time += DT;
    const d = WEAPONS[cur.weapons[cur.slot]];
    view.y = cur.y + eyeHeight(cur.crouchT);
    view.yaw = input.yaw;
    view.pitch = input.pitch;
    view.speed = Math.hypot(cur.vx, cur.vz);
    view.adsProgress = cur.adsProgress;
    view.crouchT = cur.crouchT;
    view.onGround = cur.onGround;
    view.sprinting = cur.sprinting;
    view.sliding = cur.sliding;
    view.weaponId = d.id;
    frame.time = time;
    frame.now = time * 1000;
    frame.frame += 1;
  }

  const game = {
    getLocalState: () => cur,
    getLocalView: () => view,
    getScopeOverlay() {
      const d = WEAPONS[view.weaponId];
      return d.scopeOverlay ? smoothstep(0.85, 1, view.adsProgress) : 0;
    },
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
