// The controls card (CONTRACT 9.13, UX journey A8; v4): in the pre-round of a player's first three
// matches (the local match count, ui/matchCount.js), small at the bottom left, what does what.
// Keyboard and mouse: a compact key list read from the player's own bindings (ctx.input.keyFor).
// Touch: each button's icon with its name, and where to drag. A gamepad: the fixed pad buttons
// (CONTRACT 7.8), the same essentials. It stands through the pre-round and the
// first CONTROLS_LIVE_MS of the live play after it, moving or not (a fresh Quick Play room's pre-round is 2 s; the
// guided prompts never teach jump, lean or the menu: firstrun-1), then goes for that match. An
// automated run gets nothing.

import { EV } from '../../../../shared/events.js';
import { PHASE } from '../../../../shared/constants.js';
import { h, flag, boundKey } from './util.js';
import { touchGlyph } from '../../input/touchControls.js';
import { padButton } from '../../core/bindings.js';
import { matchCount, CONTROLS_MATCHES } from '../matchCount.js';

/** The card stays this long into live play (ms), then goes for that match. */
export const CONTROLS_LIVE_MS = 5000;

/**
 * [label, the actions whose keys it lists, their default keys (shown where there are no bindings to ask)].
 * The essentials only (firstmin-1: a 9-row card read as a wall in a 2 s pre-round): sprint, jump, lean,
 * the menu and the gear are on Settings > Controls.
 */
const KEY_ROWS = [
  ['Move', ['forward', 'left', 'back', 'right'], ['W', 'A', 'S', 'D']],
  ['Aim', ['ads'], ['RMB']],
  ['Fire', ['fire'], ['LMB']],
  ['Reload', ['reload'], ['R']],
  ['Crouch', ['crouch'], ['C']],
];
/** [the touch actions whose icons it shows, label] */
const TOUCH_ROWS = [
  [['fire'], 'Fire'],
  [['ads'], 'Aim'],
  [['reload'], 'Reload'],
  [['crouch'], 'Crouch'],
  // The pre-round loadout line is not shown on touch (it would sit on the weapon cluster): the
  // card says where the loadout is instead.
  [['pause'], 'Menu & loadout'],
];
const TOUCH_NOTE = 'Drag left to move, right to look';
/**
 * [label, action]: the button shown is padButton's (core/bindings.js, CONTRACT 7.8's table, the
 * same one the Controls list reads), the same essentials as the keys and never more than six
 * rows: a pad player has one screen of pre-round too.
 */
const PAD_ROWS = [
  ['Move', 'forward'],
  ['Fire', 'fire'],
  ['Aim', 'ads'],
  ['Reload', 'reload'],
  ['Crouch', 'crouch'],
  ['Menu', 'pause'],
];

/** The one-time card's old flag (before v4): a player who saw it is past the first matches. */
function seenBefore() {
  try {
    return globalThis.localStorage?.getItem('unkneel.controlsSeen') === '1';
  } catch {
    return false;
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

  // The pad's list: the key list's shape and sheet (`.hud-intro__keys`), hidden row by row unless a
  // pad is the device. Its own class, so the key list keeps its query and its touch rule.
  const padList = h('div', 'hud-intro__keys hud-intro__pad', el);
  const padRows = PAD_ROWS.map(([label, action]) => {
    const row = h('div', 'hud-intro__row', padList);
    h('span', 'hud-intro__label', row, label);
    h('span', 'hud-key', h('span', 'hud-intro__keyset', row), padButton({ id: action }));
    return { setHidden: flag(row, 'is-hidden', true) };
  });

  const setOn = flag(el, 'is-on');
  const setTouch = flag(el, 'is-touch');
  const setPad = flag(el, 'is-pad');
  /** The match count, read when the card could first show in a match (null until then). */
  let count = null;
  /** Put away for this match (CONTROLS_LIVE_MS of live play, or past the first matches). */
  let done = false;
  /** Shown in this match's pre-round: only then does it stay into live play. */
  let shown = false;
  /** Wall-clock ms (S.now) of the first live-and-shown frame; null until then. */
  let liveAt = null;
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

  /** On or off, and said on the HUD for the guide (hud.controlsUp: it holds its prompts behind the card). */
  function put(on) {
    setOn(on);
    hud.controlsUp = on;
  }

  function finish() {
    done = true;
    put(false);
  }

  return {
    update(S) {
      if (done) return;
      // A death puts it away for the match: a quick respawn does not bring it back (review).
      if (shown && !S.alive) {
        finish();
        return;
      }
      const live = S.phase === PHASE.LIVE;
      if (live && shown) {
        // Wall clock, not summed dt: the loop caps a frame's dt at 0.1 s, so summing it needed 50 live
        // frames and stretched the 5 s to ~100 s at 0.5 FPS (SwiftShader), starving the guided prompts' wait.
        if (liveAt === null) liveAt = S.now;
        if (S.now - liveAt >= CONTROLS_LIVE_MS) {
          finish();
          return;
        }
      }
      // The pre-round, and the first CONTROLS_LIVE_MS of the live play that follows it (a match joined
      // live gets nothing, as before).
      const pre = (S.phase === PHASE.LOADING || S.phase === PHASE.PREROUND || (live && shown)) && S.alive;
      const device = S.device;
      let want = pre && !hud.ctx.params?.autoplay && (device === 'kbm' || device === 'touch' || device === 'gamepad');
      if (want) {
        if (count === null) count = seenBefore() ? Infinity : matchCount();
        if (count > CONTROLS_MATCHES) {
          done = true;
          want = false;
        }
      }
      if (want) {
        if (device === 'kbm' && keysDirty) fillKeys();
        setTouch(device === 'touch');
        setPad(device === 'gamepad');
        // The pad rows start hidden; the sheet hides the other lists, these are row by row.
        for (const row of padRows) row.setHidden(device !== 'gamepad');
        shown = true;
      }
      put(want);
    },
    hidden() {
      put(false);
    },
    reset() {
      shown = false;
      liveAt = null;
      done = false;
      count = null;
      keysDirty = true;
    },
  };
}
