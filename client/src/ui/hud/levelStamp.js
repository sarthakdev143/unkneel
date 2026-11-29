// The level stamp (CONTRACT 9.13, progression 2026-11-29): the XP this match is sure to pay reached a
// new level (EV.LEVEL_UP, the server's `challenge { level }`). Part of the lane chunk (lane.js): the HUD
// import()s it with the first tick or level of a session and the stamp shows the level that came meanwhile
// (`hud.levelDue`), so the first screen never carries it.
//
// In the progression lane under the minimap (the challenge toast's place: medals stand over the
// crosshair, the score lines under it, RISE's UNKNEELED across the middle, so nothing here ever
// covers the aim or another stamp), for STAMP_MS: the new level in the emblem's notched frame, "LEVEL
// UP" over what it unlocks ("Crimson camo unlocked", the lead unlock of that level), a brass rule
// drawing across and one light sweep over the frame; the levelup sting once. It holds the lane
// (`hud.laneUntil`): the challenge toast waits. Transform and opacity only, no layout per frame;
// hidden while the scoreboard is held; writes nothing when nothing changes.

import './hudLevel.css';
import { EV } from '../../../../shared/events.js';
import { unlocksBetween, UNLOCK_BY_ID } from '../../../../shared/progression.js';

export const STAMP_MS = 2800;
/** Which unlock of a level the stamp names: the picture worth having first (model.js nextUnlock's order). */
const ORDER = { camo: 0, card: 1, slot: 2, title: 3, badge: 4 };
const NOUN = { camo: 'camo', card: 'player card', title: 'title', badge: 'badge', slot: '' };

/**
 * What the stamp says a level unlocks: its lead unlock, "Crimson camo unlocked"; '' for a level that
 * unlocks nothing.
 * @param {number} level
 */
export function levelUnlockLine(level) {
  const list = unlocksBetween(level - 1, level).map((id) => UNLOCK_BY_ID[id]).filter(Boolean);
  if (!list.length) return '';
  list.sort((a, b) => (ORDER[a.kind] ?? 9) - (ORDER[b.kind] ?? 9));
  const u = list[0];
  const noun = NOUN[u.kind];
  return `${u.name}${noun ? ` ${noun}` : ''} unlocked`;
}

/**
 * @param {any} hud
 * @param {{h: Function, flag: Function, textCell: Function, pulse: Function}} kit the HUD's own DOM helpers (util.js), handed in by
 *   index.js: imported here, util.js would be split out of the HUD's first-load chunk into one of its own
 */
export function createLevelStamp(hud, { h, flag, textCell, pulse }) {
  const el = h('div', 'hud-lvl', hud.fade);
  el.setAttribute('role', 'status');
  const frame = h('div', 'hud-lvl__frame', el);
  const setN = textCell(h('b', 'hud-lvl__n', frame), '');
  const sweep = h('i', 'hud-lvl__sweep', frame);
  const words = h('div', 'hud-lvl__words', el);
  h('div', 'hud-lvl__kicker', words, 'Level up');
  const unlock = h('div', 'hud-lvl__unlock', words);
  const setUnlock = textCell(unlock, '');
  const rule = h('i', 'hud-lvl__rule', el);
  const setActive = flag(el, 'is-active');
  const setHeld = flag(el, 'is-held');
  const enter = pulse(el, [
    { opacity: 0, transform: 'translate3d(-18px, 0, 0)' },
    { opacity: 1, transform: 'none' },
  ], { duration: 420 });
  const numIn = pulse(frame, [{ transform: 'scale(1.28)' }, { transform: 'scale(0.96)', offset: 0.7 }, { transform: 'none' }], { duration: 520 });
  const sweepRun = pulse(sweep, [{ transform: 'translate3d(-120%, 0, 0) skewX(-18deg)' }, { transform: 'translate3d(260%, 0, 0) skewX(-18deg)' }], { duration: 900, delay: 220, easing: 'ease-in-out' });
  const ruleIn = pulse(rule, [{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], { duration: 640, delay: 120 });
  let until = 0;
  let shownLevel = 0;
  let held = false;
  let unlockShown = null;

  hud.on(EV.INPUT_ACTION, (p) => {
    if (p.action === 'scoreboard') held = !!p.down;
  });

  function show(level, now) {
    const fresh = until <= now;
    shownLevel = level;
    until = now + STAMP_MS;
    hud.laneUntil = until;
    setN(String(level));
    const line = levelUnlockLine(level);
    setUnlock(line);
    if (unlockShown !== !!line) {
      unlockShown = !!line;
      unlock.hidden = !line;
    }
    setActive(true);
    el.setAttribute('aria-label', line ? `Level ${level}. ${line}` : `Level ${level}`);
    if (fresh) {
      enter.play();
      ruleIn.play();
    }
    numIn.play();
    sweepRun.play();
    hud.emit(EV.UI_SOUND, { id: 'levelup' });
  }

  return {
    update(S) {
      const due = hud.levelDue || 0;
      if (due > 0) {
        hud.levelDue = 0;
        if (due > shownLevel || S.now >= until) show(due, S.now);
      }
      if (until > 0 && S.now >= until) {
        until = 0;
        setActive(false);
      }
      setHeld(held);
    },
    reset() {
      until = 0;
      shownLevel = 0;
      held = false;
      hud.levelDue = 0;
      hud.laneUntil = 0;
      setActive(false);
      setHeld(false);
    },
  };
}
