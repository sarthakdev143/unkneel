import { BUTTON } from '../../../shared/constants.js';

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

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

/** Standard browser Gamepad mapping, expressed only as accepted BUTTON bits plus discrete actions. */
export function gamepadFrame(pad) {
  const axes = pad?.axes || [];
  const buttons = pad?.buttons || [];
  const moveX = curveAxis(axes[0]);
  const moveY = curveAxis(axes[1]);
  const lookX = curveAxis(axes[2], 0.12, 2);
  const lookY = curveAxis(axes[3], 0.12, 2);
  const held = (index) => isPressed(buttons, index);
  let bits = 0;
  if (moveY < 0) bits |= BUTTON.FORWARD;
  if (moveY > 0) bits |= BUTTON.BACK;
  if (moveX < 0) bits |= BUTTON.LEFT;
  if (moveX > 0) bits |= BUTTON.RIGHT;
  if (held(0)) bits |= BUTTON.JUMP; // A
  if (held(1)) bits |= BUTTON.CROUCH; // B
  if (held(2)) bits |= BUTTON.RELOAD; // X
  if (held(4)) bits |= BUTTON.LEAN_LEFT; // LB
  if (held(5)) bits |= BUTTON.LEAN_RIGHT; // RB
  if (held(6)) bits |= BUTTON.ADS; // LT
  if (held(7)) bits |= BUTTON.FIRE; // RT
  if (held(10)) bits |= BUTTON.SPRINT; // L3
  if (held(11)) bits |= BUTTON.MELEE; // R3
  if (held(12)) bits |= BUTTON.LETHAL; // D-pad up
  if (held(13)) bits |= BUTTON.TACTICAL; // D-pad down
  return {
    moveX, moveY, lookX, lookY, buttons: bits,
    actions: { swap: held(3), scoreboard: held(8), pause: held(9) }, // Y, Back, Start
  };
}
