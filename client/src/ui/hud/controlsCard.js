// The controls card (CONTRACT 9.13, UX journey A8; v4): in the pre-round of a player's first three
// matches (the local match count, ui/matchCount.js), small at the bottom left, what does what.
// Keyboard and mouse: a compact key list read from the player's own bindings (ctx.input.keyFor).
// Touch: each button's icon with its name, and where to drag. It stands through the pre-round and the
// first CONTROLS_LIVE_MS of the live play after it, moving or not (a fresh Quick Play room's pre-round is 2 s; the
// guided prompts never teach jump, lean or the menu: firstrun-1), then goes for that match. A gamepad
// gets nothing (there is no pad legend yet), and neither does an automated run.

import { EV } from '../../../../shared/events.js';
import { PHASE } from '../../../../shared/constants.js';
import { h, flag, boundKey } from './util.js';
import { touchGlyph } from '../../input/touchControls.js';
import { matchCount, CONTROLS_MATCHES } from '../matchCount.js';

/** The card stays this long into live play (ms), then goes for that match. */
export const CONTROLS_LIVE_MS = 5000;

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

  const setOn = flag(el, 'is-on');
  const setTouch = flag(el, 'is-touch');
  /** The match count, read when the card could first show in a match (null until then). */
  let count = null;
  /** Put away for this match (CONTROLS_LIVE_MS of live play, or past the first matches). */
  let done = false;
  /** Shown in this match's pre-round: only then does it stay into live play. */
  let shown = false;
  /** ms of live play since then. */
  let liveMs = 0;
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
        liveMs += S.dt * 1000;
        if (liveMs >= CONTROLS_LIVE_MS) {
          finish();
          return;
        }
      }
      // The pre-round, and the first CONTROLS_LIVE_MS of the live play that follows it (a match joined
      // live gets nothing, as before).
      const pre = (S.phase === PHASE.LOADING || S.phase === PHASE.PREROUND || (live && shown)) && S.alive;
      const device = S.device;
      let want = pre && !hud.ctx.params?.autoplay && (device === 'kbm' || device === 'touch');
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
        shown = true;
      }
      put(want);
    },
    hidden() {
      put(false);
    },
    reset() {
      shown = false;
      liveMs = 0;
      done = false;
      count = null;
      keysDirty = true;
    },
  };
}
