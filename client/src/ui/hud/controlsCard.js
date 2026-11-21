// The one-time controls card (CONTRACT 9.13, UX journey A8): in a player's first pre-round, what
// does what. Keyboard and mouse: a compact key list read from the player's own bindings
// (ctx.input.keyFor). Touch: each button's icon with its name, and where to drag. It goes on the
// first move or when the round goes live, and a local flag keeps it from ever coming back. A
// gamepad gets nothing (there is no pad legend yet), and neither does an automated run.

import { EV } from '../../../../shared/events.js';
import { PHASE } from '../../../../shared/constants.js';
import { h, flag, boundKey } from './util.js';
import { touchGlyph } from '../../input/touchControls.js';

/** localStorage key: '1' once the card has been shown and put away. */
export const CONTROLS_SEEN_KEY = 'unkneel.controlsSeen';
/** Horizontal speed (m/s) that counts as the first move. A fresh spawn stands still. */
const MOVE_SPEED = 0.5;
/** The pre-round holds the player still (the server zeroes the buttons until LIVE): a move key or the joystick held in play is the first move. */
const MOVE_ACTIONS = ['forward', 'back', 'left', 'right'];

/**
 * [label, the actions whose keys it lists, their default keys (shown where there are no bindings to ask)].
 * The gear is named as the loadout names it (CONTRACT 9.12): Primary, Sidearm, Tactical, Frag, Knife.
 */
const KEY_ROWS = [
  ['Move', ['forward', 'left', 'back', 'right'], ['W', 'A', 'S', 'D']],
  ['Aim', ['ads'], ['RMB']],
  ['Fire', ['fire'], ['LMB']],
  ['Reload', ['reload'], ['R']],
  ['Sprint', ['sprint'], ['Shift']],
  ['Crouch / slide', ['crouch'], ['C']],
  ['Jump', ['jump'], ['Space']],
  ['Lean', ['leanLeft', 'leanRight'], ['Q', 'E']],
  ['Frag', ['lethal'], ['G']],
  ['Scoreboard', ['scoreboard'], ['Tab']],
  ['Menu', ['pause'], ['Esc']],
];
/** [the touch actions whose icons it shows, label] */
const TOUCH_ROWS = [
  [['fire'], 'Fire'],
  [['ads'], 'Aim'],
  [['reload'], 'Reload'],
  [['jump'], 'Jump'],
  [['crouch'], 'Crouch / slide'],
  [['melee'], 'Knife'],
  [['tactical'], 'Tactical'],
  [['lethal'], 'Frag'],
  [['leanLeft', 'leanRight'], 'Lean'],
  // The pre-round loadout line is not shown on touch (it would sit on the weapon cluster): the
  // card says where the loadout is instead.
  [['pause'], 'Menu & loadout'],
];
const TOUCH_NOTE = 'Drag left to move, right to look';

function storage() {
  try {
    return globalThis.localStorage || null;
  } catch {
    return null; // storage can be blocked outright
  }
}

function readSeen() {
  try {
    return storage()?.getItem(CONTROLS_SEEN_KEY) === '1';
  } catch {
    return false;
  }
}

function writeSeen() {
  try {
    storage()?.setItem(CONTROLS_SEEN_KEY, '1');
  } catch {
    // Blocked: it shows again next time, which is better than never showing it.
  }
}

export function createControlsCard(hud) {
  const el = h('div', 'hud-intro', hud.fade);
  h('div', 'hud-intro__kicker', el, 'Controls');
  h('i', 'hud-intro__rule', el);

  const keyList = h('div', 'hud-intro__keys', el);
  const keyRows = KEY_ROWS.map(([label, actions, defaults]) => {
    const row = h('div', 'hud-intro__row', keyList);
    h('span', 'hud-intro__label', row, label);
    const set = h('span', 'hud-intro__keyset', row);
    const caps = actions.map(() => h('span', 'hud-key', set));
    return { actions, defaults, caps, setHidden: flag(row, 'is-hidden'), unbound: caps.map((cap) => flag(cap, 'is-unbound')) };
  });

  const touchList = h('div', 'hud-intro__touch', el);
  const grid = h('div', 'hud-intro__grid', touchList);
  for (const [actions, label] of TOUCH_ROWS) {
    const row = h('div', 'hud-intro__row', grid);
    const icons = h('span', 'hud-intro__icons', row);
    for (const action of actions) touchGlyph(action, icons);
    h('span', 'hud-intro__label', row, label);
  }
  h('div', 'hud-intro__note', touchList, TOUCH_NOTE);

  const setOn = flag(el, 'is-on');
  const setTouch = flag(el, 'is-touch');
  /** null until first asked (lazily: the storage is read once, when the card could first show). */
  let seen = null;
  /** Put away for good (seen, or dismissed this session). */
  let done = false;
  /** Shown in this pre-round: the round going live or a move now counts as having seen it. */
  let shown = false;
  /** The key caps are read again when the card appears and after a bindings change. */
  let keysDirty = true;

  hud.on(EV.SETTINGS_CHANGED, (p) => {
    if (p && p.key === 'bindings') keysDirty = true;
  });

  function fillKeys() {
    keysDirty = false;
    for (const row of keyRows) {
      let any = false;
      for (let i = 0; i < row.actions.length; i++) {
        const key = boundKey(hud.ctx, row.actions[i], row.defaults[i]);
        if (row.caps[i].textContent !== key) row.caps[i].textContent = key;
        row.unbound[i](key === '');
        if (key !== '') any = true;
      }
      row.setHidden(!any);
    }
  }

  function finish() {
    done = true;
    setOn(false);
    writeSeen();
  }

  function moved(S) {
    const input = hud.ctx.input;
    if (input && typeof input.isDown === 'function') {
      for (let i = 0; i < MOVE_ACTIONS.length; i++) if (input.isDown(MOVE_ACTIONS[i])) return true;
    }
    const s = S.state;
    return !!s && s.vx * s.vx + s.vz * s.vz > MOVE_SPEED * MOVE_SPEED;
  }

  return {
    update(S) {
      if (done) return;
      if (shown && (S.phase === PHASE.LIVE || moved(S))) {
        finish();
        return;
      }
      const pre = (S.phase === PHASE.LOADING || S.phase === PHASE.PREROUND) && S.alive;
      const device = S.device;
      let want = pre && !hud.ctx.params?.autoplay && (device === 'kbm' || device === 'touch');
      if (want) {
        if (seen === null) seen = readSeen();
        if (seen) {
          done = true;
          want = false;
        }
      }
      if (want) {
        if (device === 'kbm' && keysDirty) fillKeys();
        setTouch(device === 'touch');
        shown = true;
      }
      setOn(want);
    },
    hidden() {
      setOn(false);
    },
    reset() {
      shown = false;
      keysDirty = true;
    },
  };
}
