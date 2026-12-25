// The guide window's prompts (CONTRACT 9.13 "Guide"): in a new player's first GUIDE_MATCHES counted
// matches (ui/onboarding.js), one short line at a time low in the middle of the screen, clear of the
// crosshair and of the lines under it: the key and the word, "[R] RELOAD". Which line and when is
// guideSteps.js; this file reads the predicted state and the bus into it and paints what it says.
// A line goes the moment the player does its action and is never taught again (the done set is kept
// in this browser); Pause's SKIP TIPS ends them for good. It never takes input (pointer-events:
// none) and never shows in the pre-round (the controls card's), in Training or for an automated run.
// Each line shows the device's own control: the player's keys, the touch button's icon, or the pad's
// fixed button (CONTRACT 7.8). Writes to the DOM only when the line changes.

import { EV } from '../../../../shared/events.js';
import { PHASE, RELOAD, PFLAG, REVIVE_RADIUS_M } from '../../../../shared/constants.js';
import { LETHAL_ID } from '../../../../shared/weapons.js';
import { h, flag, boundKey } from './util.js';
import { touchGlyph } from '../../input/touchControls.js';
import { createGuide } from './guideSteps.js';
import * as onboarding from '../onboarding.js';

/**
 * What each prompt says, part by part: the actions whose keys it shows (with the default keys where
 * there are no bindings to ask), a fixed cap (the mouse), the pad's fixed button, the touch button's
 * icon, and the words (`touch` words where a touch screen does it differently).
 * @type {Record<string, Array<{keys?: string[], defaults?: string[], cap?: string, pad?: string, glyph?: string, text: string, touch?: string}>>}
 */
export const GUIDE_LINES = Object.freeze({
  move: [{ keys: ['forward', 'left', 'back', 'right'], defaults: ['W', 'A', 'S', 'D'], pad: 'Left stick', text: 'Move', touch: 'Drag on the left to move' }],
  look: [{ cap: 'Mouse', pad: 'Right stick', text: 'Look around', touch: 'Drag on the right to look' }],
  fire: [{ keys: ['fire'], defaults: ['LMB'], pad: 'RT', glyph: 'fire', text: 'Fire' }],
  ads: [{ keys: ['ads'], defaults: ['RMB'], pad: 'LT', glyph: 'ads', text: 'Aim down sights' }],
  reload: [{ keys: ['reload'], defaults: ['R'], pad: 'X', glyph: 'reload', text: 'Reload' }],
  sprint: [{ keys: ['sprint'], defaults: ['Shift'], pad: 'L3', text: 'Sprint', touch: 'Push the stick all the way to sprint' }],
  crouch: [{ keys: ['crouch'], defaults: ['C'], pad: 'B', glyph: 'crouch', text: 'Crouch or slide' }],
  lean: [
    { keys: ['leanLeft'], defaults: ['Q'], pad: 'LB', glyph: 'leanLeft', text: 'Lean left' },
    { keys: ['leanRight'], defaults: ['E'], pad: 'RB', glyph: 'leanRight', text: 'Lean right' },
  ],
  switch: [{ keys: ['weapon2'], defaults: ['2'], pad: 'Y', glyph: 'swap', text: 'Switch to sidearm', touch: 'Tap the sidearm' }],
  frag: [{ keys: ['lethal'], defaults: ['G'], pad: 'D-pad up', glyph: 'lethal', text: 'Throw a frag' }],
  scoreboard: [{ keys: ['scoreboard'], defaults: ['Tab'], pad: 'Back', glyph: 'scoreboard', text: 'Scoreboard' }],
  revive: [{ text: 'Reach a downed teammate' }],
});
/** Speed (m/s) that counts as moving, and how long it must last. */
const MOVE_SPEED = 1;
const MOVE_SECONDS = 0.5;
/** Sprint held (while moving, above) that counts as having sprinted. */
const SPRINT_SECONDS = 1;
/** Float dust at the sprint threshold: ten clamped 0.1 s frames sum to 0.9999999999999999, one
 *  frame short of a full second at ≤10 fps (the onboarding audit's 11-frame quirk). */
const SPRINT_EPSILON = 1e-9;
/** |lean| (the blend toward a side, CONTRACT 5.2 rule 14) that counts as leaning. */
const LEAN_MIN = 0.25;
/** Same-floor tolerance for standing by a downed ally (server/bomb.js, as hud/revive.js). */
const FLOOR_TOL = 2;
/** Radians of turning (yaw and pitch together) that count as having looked around; a frame's share is capped (a spawn's turn is not a look). */
const LOOK_RADIANS = 1.2;
const LOOK_STEP_MAX = 0.35;
const TWO_PI = Math.PI * 2;

/** The smallest signed difference between two angles. */
function turn(a, b) {
  let d = (a - b) % TWO_PI;
  if (d > Math.PI) d -= TWO_PI;
  else if (d < -Math.PI) d += TWO_PI;
  return d;
}

export function createGuidePrompt(hud) {
  const el = h('div', 'hud-guide', hud.fade);
  el.setAttribute('aria-live', 'polite');
  const line = h('div', 'hud-guide__line', el);
  const setOn = flag(el, 'is-on');
  const setDone = flag(el, 'is-done');
  const setTouch = flag(el, 'is-touch');

  /** @type {ReturnType<typeof createGuide>|null} */
  let guide = null;
  let shownId = '';
  let shownDevice = '';
  let keysDirty = false;
  let moveTime = 0;
  let sprintTime = 0;
  let looked = 0;
  let lastYaw = 0;
  let lastPitch = 0;
  let wasAlive = false;
  let liveFor = 0;
  let pending = null;
  const frame = { t: 0, live: false, alive: false, card: false, mag: -1, magSize: 1, reserve: 0, reloading: false, liveFor: 0, lethal: 0 };

  /** In this match, for this player and device, the prompts run. */
  function wanted(S) {
    const ctx = hud.ctx;
    if (!onboarding.inGuideMatch() || ctx.params?.autoplay || ctx.session?.offline) return false;
    return S.device === 'kbm' || S.device === 'touch' || S.device === 'gamepad';
  }

  function observe(action) {
    if (!guide || !guide.observe(action)) return;
    onboarding.saveTipsDone(guide.done());
  }

  hud.on(EV.MATCH_INCOMING, (p) => {
    // Latched here, as the match starts: the profile says whether this is the first one, the server
    // whether it made it guided.
    onboarding.noteMatchStart(hud.ctx.game?.getProfile?.() || null, { offline: !!hud.ctx.session?.offline, guided: !!p?.match?.guided });
  });
  hud.on(EV.LOCAL_FIRE, () => observe('fire'));
  hud.on(EV.LOCAL_ADS, (p) => {
    if (p && p.on) observe('ads');
  });
  hud.on(EV.LOCAL_RELOAD, (p) => {
    if (p && p.stage === 'start') observe('reload');
  });
  // The sidearm reached (the predicted switch names its slot; 1 is the secondary, CONTRACT 5.3).
  hud.on(EV.LOCAL_SWITCH, (p) => {
    if (p && p.slot === 1) observe('switch');
  });
  // The lethal press, as the predicted equip starts cooking it.
  hud.on(EV.LOCAL_EQUIP, (p) => {
    if (p && p.stage === 'cook' && p.kind === LETHAL_ID) observe('frag');
  });
  hud.on(EV.INPUT_ACTION, (p) => {
    if (p && p.action === 'scoreboard' && p.down) observe('scoreboard');
  });
  hud.on(EV.SETTINGS_CHANGED, (p) => {
    if (p && p.key === 'bindings') keysDirty = true;
  });

  /** The line for a step, for this device: rebuilt only when the step (or the device, or a binding) changes. */
  function paint(id, device) {
    shownId = id;
    shownDevice = device;
    keysDirty = false;
    line.textContent = '';
    const touch = device === 'touch';
    const gamepad = device === 'gamepad';
    setTouch(touch);
    for (const part of GUIDE_LINES[id] || []) {
      const span = h('span', 'hud-guide__part', line);
      if (touch) {
        if (part.glyph) touchGlyph(part.glyph, h('span', 'hud-guide__glyph', span));
      } else if (gamepad) {
        // The pad's own button: a keyboard key means nothing to a pad player (and the other way).
        if (part.pad) h('span', 'hud-key', span, part.pad);
      } else if (part.cap) {
        h('span', 'hud-key', span, part.cap);
      } else if (part.keys) {
        for (let i = 0; i < part.keys.length; i++) {
          const key = boundKey(hud.ctx, part.keys[i], part.defaults?.[i] || '');
          // A key removed in Controls: no cap, the words alone (never "[]").
          if (key) h('span', 'hud-key', span, key);
        }
      }
      h('span', 'hud-guide__text', span, touch && part.touch ? part.touch : part.text);
    }
  }

  function hide() {
    setOn(false);
    setDone(false);
  }

  /** What the frame tells the sequencer, and the actions read from the predicted state. */
  function read(S) {
    const s = S.state;
    frame.t = S.now / 1000;
    frame.live = S.phase === PHASE.LIVE;
    frame.alive = !!S.alive && !!s;
    // The controls card has the screen.
    frame.card = !!hud.controlsUp;
    if (frame.live) liveFor += S.dt;
    frame.liveFor = liveFor;
    if (!frame.alive) {
      wasAlive = false;
      frame.mag = -1;
      return;
    }
    if (!wasAlive) {
      // A (re)spawn: the view starts where the spawn faces; that turn is not a look.
      wasAlive = true;
      lastYaw = s.yaw;
      lastPitch = s.pitch;
    }
    if (frame.live) {
      const step = Math.abs(turn(s.yaw, lastYaw)) + Math.abs(s.pitch - lastPitch);
      looked += Math.min(step, LOOK_STEP_MAX);
      if (looked >= LOOK_RADIANS) observe('look');
      const moving = s.vx * s.vx + s.vz * s.vz > MOVE_SPEED * MOVE_SPEED;
      if (moving) moveTime += S.dt;
      if (moveTime >= MOVE_SECONDS) observe('move');
      // Sprint: held a second while moving (the predicted state says sprinting only at a run).
      if (s.sprinting && moving) sprintTime += S.dt;
      else sprintTime = 0;
      if (sprintTime >= SPRINT_SECONDS - SPRINT_EPSILON) observe('sprint');
      // Crouch (a slide is crouching out of a sprint, so the state covers both; a downed player is
      // crouched by the server and taught nothing by it) and lean either way, read off the state.
      if (!s.downed) {
        if (s.crouched || s.sliding) observe('crouch');
        if (Math.abs(s.lean) > LEAN_MIN) observe('lean');
        // Revive: standing by a downed teammate (the channel radius, ground plane, same floor:
        // hud/revive.js reads the same from the same remote list).
        for (const r of S.game?.getRemotePlayers?.() || []) {
          if (r.id === s.id || r.enemy || !r.alive || (r.flags & PFLAG.DOWNED) === 0) continue;
          const dx = r.x - s.x;
          const dz = r.z - s.z;
          if (dx * dx + dz * dz <= REVIVE_RADIUS_M * REVIVE_RADIUS_M && Math.abs(r.y - s.y) <= FLOOR_TOL) {
            observe('revive');
            break;
          }
        }
      }
    }
    lastYaw = s.yaw;
    lastPitch = s.pitch;
    const def = S.def;
    frame.mag = def ? s.ammo[s.slot] : -1;
    frame.magSize = def ? def.magSize : 1;
    frame.reserve = def ? s.reserve[s.slot] : 0;
    frame.reloading = s.reloadPhase !== RELOAD.NONE;
    frame.lethal = s.lethalCount || 0;
  }

  return {
    update(S) {
      if (!wanted(S)) {
        if (shownId) {
          shownId = '';
          hide();
        }
        return;
      }
      if (!guide) {
        guide = createGuide({ done: onboarding.tipsDone() });
        if (onboarding.tipsSkipped()) guide.skipAll();
      }
      if (onboarding.skipRequested()) guide.skipAll();
      read(S);
      const out = guide.update(frame);
      const now = guide.pending();
      if (now !== pending) {
        pending = now;
        onboarding.setTipsActive(now);
      }
      if (!out.id) {
        if (shownId) {
          shownId = '';
          hide();
        }
        return;
      }
      if (out.id !== shownId || S.device !== shownDevice || keysDirty) paint(out.id, S.device);
      // A prompt turning done says so with the UI tick (polish 3).
      if (setDone(out.state === 'done') && out.state === 'done') hud.emit(EV.UI_SOUND, { id: 'tick' });
      setOn(true);
    },
    hidden() {
      shownId = '';
      hide();
    },
    /** For `hud.guide` (a dev command): the line up, the actions done, whether more is left. */
    describe() {
      return { first: onboarding.inFirstMatch(), guide: onboarding.inGuideMatch(), shown: shownId, done: guide ? guide.done() : onboarding.tipsDone(), pending: !!guide && guide.pending(), liveFor: Math.round(liveFor), looked: Math.round(looked * 100) / 100 };
    },
    reset() {
      guide = null;
      shownId = '';
      pending = null;
      moveTime = 0;
      sprintTime = 0;
      looked = 0;
      wasAlive = false;
      liveFor = 0;
      hide();
    },
  };
}
