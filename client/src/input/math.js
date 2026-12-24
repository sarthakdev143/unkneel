import { BUTTON } from '../../../shared/constants.js';
import { clamp } from '../../../shared/math.js';


export function joystickVector(dx, dy, radius, deadzone = 0.12) {
  const distance = radius > 0 ? Math.hypot(dx, dy) / radius : 0;
  if (distance <= deadzone || distance === 0) return { x: 0, y: 0, magnitude: 0, sprint: false };
  const raw = Math.min(1, distance);
  const magnitude = (raw - deadzone) / (1 - deadzone);
  const scale = magnitude / distance;
  return { x: dx / radius * scale, y: dy / radius * scale, magnitude, sprint: distance >= 0.9 };
}

export function touchLookDelta(dx, dy, sensitivity = 1) {
  return { dx: dx * sensitivity, dy: dy * sensitivity };
}

export function curveAxis(value, deadzone = 0.18, exponent = 2) {
  const axis = clamp(Number.isFinite(value) ? value : 0, -1, 1);
  const magnitude = Math.abs(axis);
  if (magnitude <= deadzone) return 0;
  return Math.sign(axis) * ((magnitude - deadzone) / (1 - deadzone)) ** exponent;
}

const isPressed = (buttons, index) => {
  const button = buttons?.[index];
  return !!button && (button.pressed === true || (Number(button.value) || 0) >= 0.5);
};

/** One stick, written in place. Deadzone and curve are radial, so a diagonal is not shortened twice. */
function curveStick(x, y, deadzone, exponent, out) {
  const ax = clamp(Number.isFinite(x) ? x : 0, -1, 1);
  const ay = clamp(Number.isFinite(y) ? y : 0, -1, 1);
  const mag = Math.hypot(ax, ay);
  if (!(mag > deadzone)) {
    out.x = 0;
    out.y = 0;
    return out;
  }
  const limited = mag > 1 ? 1 : mag;
  const scaled = ((limited - deadzone) / (1 - deadzone)) ** exponent;
  const k = scaled / mag;
  out.x = ax * k;
  out.y = ay * k;
  return out;
}

const moveStick = { x: 0, y: 0 };
const lookStick = { x: 0, y: 0 };
const frameOut = {
  moveX: 0, moveY: 0, lookX: 0, lookY: 0, buttons: 0,
  actions: { swap: false, scoreboard: false, pause: false, spectateNext: false, ping: false, interact: false, loadout: false, chat_all: false, chat_team: false, voice: false, zoomIn: false, zoomOut: false },
};

// Every action key is zeroed here: core/input keeps the last frame's actions for its rising edges,
// so one left true by an unplugged pad would never read as a fresh press again.
function zeroFrame(out) {
  out.moveX = 0;
  out.moveY = 0;
  out.lookX = 0;
  out.lookY = 0;
  out.buttons = 0;
  out.actions.swap = false;
  out.actions.scoreboard = false;
  out.actions.pause = false;
  out.actions.spectateNext = false;
  out.actions.ping = false;
  out.actions.interact = false;
  out.actions.loadout = false;
  out.actions.chat_all = false;
  out.actions.chat_team = false;
  out.actions.voice = false;
  out.actions.zoomIn = false;
  out.actions.zoomOut = false;
  return out;
}

/**
 * Standard browser Gamepad mapping, expressed only as accepted BUTTON bits plus discrete actions.
 * The returned object is reused. A pad whose mapping is not `'standard'` contributes nothing:
 * a throttle or pedal resting at -1 must not spin the view.
 */
/** A stick deadzone from settings: bad values keep the old default, and 0.9 is the ceiling so 1 - dz never hits 0. */
const cleanDeadzone = (v, fallback) => (Number.isFinite(v) ? clamp(v, 0, 0.9) : fallback);

export function gamepadFrame(pad, deadzones) {
  const out = frameOut;
  if (!pad || pad.mapping !== 'standard') return zeroFrame(out);
  const axes = pad.axes || [];
  const buttons = pad.buttons || [];
  curveStick(axes[0], axes[1], cleanDeadzone(deadzones?.move, 0.18), 2, moveStick);
  curveStick(axes[2], axes[3], cleanDeadzone(deadzones?.look, 0.12), 2, lookStick);
  out.moveX = moveStick.x;
  out.moveY = moveStick.y;
  out.lookX = lookStick.x;
  out.lookY = lookStick.y;
  let bits = 0;
  if (out.moveY < 0) bits |= BUTTON.FORWARD;
  if (out.moveY > 0) bits |= BUTTON.BACK;
  if (out.moveX < 0) bits |= BUTTON.LEFT;
  if (out.moveX > 0) bits |= BUTTON.RIGHT;
  if (isPressed(buttons, 0)) bits |= BUTTON.JUMP; // A
  if (isPressed(buttons, 1)) bits |= BUTTON.CROUCH; // B
  if (isPressed(buttons, 2)) bits |= BUTTON.RELOAD; // X
  if (isPressed(buttons, 4)) bits |= BUTTON.LEAN_LEFT; // LB
  if (isPressed(buttons, 5)) bits |= BUTTON.LEAN_RIGHT; // RB
  if (isPressed(buttons, 6)) bits |= BUTTON.ADS; // LT
  if (isPressed(buttons, 7)) bits |= BUTTON.FIRE; // RT
  if (isPressed(buttons, 10)) bits |= BUTTON.SPRINT; // L3
  if (isPressed(buttons, 11)) bits |= BUTTON.MELEE; // R3
  if (isPressed(buttons, 12)) bits |= BUTTON.LETHAL; // D-pad up
  if (isPressed(buttons, 13)) bits |= BUTTON.TACTICAL; // D-pad down
  out.buttons = bits;
  out.actions.swap = isPressed(buttons, 3); // Y
  out.actions.scoreboard = isPressed(buttons, 8); // Back
  out.actions.pause = isPressed(buttons, 9); // Start
  out.actions.spectateNext = isPressed(buttons, 14); // D-pad left (free: up/down are the grenades, lean is LB/RB)
  out.actions.ping = isPressed(buttons, 15); // D-pad right (spectate took left at integration; right is free in-match)
  // Scoped, the D-pad's left/right zoom the scope and core/input drops the spectate/ping they
  // would also have sent (CONTRACT 7.8).
  out.actions.zoomIn = out.actions.spectateNext;
  out.actions.zoomOut = out.actions.ping;
  // Interact (Graveyard vending) and chat ride Back chords, the loadout chord's mechanism:
  // every standard button 0-15 is already assigned, and button 16 is the pad's Home button
  // (opens system UI, often absent), so it must never carry a game action. The partner button
  // keeps its own action, exactly as Back+Y co-fires swap and scoreboard.
  out.actions.interact = isPressed(buttons, 8) && isPressed(buttons, 10);
  out.actions.chat_all = isPressed(buttons, 8) && isPressed(buttons, 12);
  out.actions.chat_team = isPressed(buttons, 8) && isPressed(buttons, 13);
  // Voice is a level here, not an edge: core/input's virtual-source edge turns the held chord into
  // voice:true on press and voice:false on release, exactly as it holds the scoreboard.
  out.actions.voice = isPressed(buttons, 8) && isPressed(buttons, 14);
  // The loadout chord: Back + Y (the death card's and the pre-round's key, on a pad).
  out.actions.loadout = isPressed(buttons, 8) && isPressed(buttons, 3);
  return out;
}
