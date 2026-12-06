// The medal stamp (CONTRACT 6.4 Medals, 9.13 "Medals"): a chunk of its own, loaded with the first match
// (index.js loadMedals), never on the first screen. A kill of yours that earned anything stamps it under
// the crosshair, below the score lines: ONE stamp at a time, the best of the kill's medals and its life
// streak step in big Archivo capitals (by tier: common small and white, skill bigger, rare big and in the
// brass), the rest of them as small chips in one row under it ("HEADSHOT · LONGSHOT · REVENGE"). It snaps
// in (130 ms) and out (180 ms) on transform and opacity alone; under reduced motion it only fades.
// - A stamp of a higher tier replaces the one standing; a lower one joins its chips instead.
// - UNKNEELED takes over from RISEN in the rise's one beat: it lands as RISEN starts lifting away
//   (RISE_HANDOFF_MS, RISE_LIFT of RISE_BEAT_MS), below it, so RISEN goes up as UNKNEELED comes down,
//   with no dead air and no flash of its own (the flash and the duck are the rise's).
// - The killfeed: a kill that earned a rare medal (or a streak word from 5 up) carries its word after
//   the victim, in the brass, for everyone (feed.addDecorator). UNKNEELED gets none: RISE's own line
//   "B UNKNEELED" already says it.
// - A death clears the stamp.

import './hudMedals.css';
import { EV } from '../../../../shared/events.js';
import { RISE_BEAT_MS, RISE_LIFT } from '../../../../shared/riseBeat.js';
import { killMedals, medalInfo, medalTier, streakLine } from '../../../../shared/medals.js';
import { h, textCell, flag, variant, pulse } from './util.js';

/** How long a stamp stands by its tier (ms), its way in and out. */
export const STAMP_MS = Object.freeze({ common: 1400, skill: 1800, rare: 2400 });
export const STAMP_IN_MS = 170;
export const STAMP_OUT_MS = 180;
/** Chips under the stamp at most (the rest are dropped: the stamp stays one read). */
export const MAX_CHIPS = 3;
/** UNKNEELED lands this long after its kill: as RISEN lifts away (shared/riseBeat.js RISE_LIFT). */
export const RISE_HANDOFF_MS = Math.round(RISE_BEAT_MS * RISE_LIFT);
const RANK = Object.freeze({ common: 1, skill: 2, rare: 3 });
const TIER_CLASS = Object.freeze({ common: 'is-common', skill: 'is-skill', rare: 'is-rare' });

/** The killfeed word of a kill: its best rare medal or rare streak step, never UNKNEELED (RISE's line says it). */
export function feedTag(bits, streak) {
  const k = killMedals(bits, streak);
  const rare = k.ids.filter((id) => id !== 'unkneeled' && medalTier(id) === 'rare');
  let best = null;
  for (const id of rare) if (!best || medalInfo(id).rank < medalInfo(best).rank) best = id;
  if (!best) return '';
  // A life-streak step carries its count in the word ("RELENTLESS ×7"): the name alone says nothing
  // about what it counted, and the board's other streak counts a different thing again.
  if (best.startsWith('streak_')) return `${medalInfo(best).name} ×${k.streak}`;
  return medalInfo(best).name;
}

/** @param {any} hud @param {any} [feed] the killfeed widget (addDecorator) */
export function createMedals(hud, feed) {
  const el = h('div', 'hud-stamp', hud.fade);
  const name = h('div', 'hud-stamp__name', el);
  const rule = h('div', 'hud-stamp__rule', el);
  const count = h('div', 'hud-stamp__count', el);
  const chips = h('div', 'hud-stamp__chips', el);
  const setName = textCell(name);
  const setCount = textCell(count);
  const setChips = textCell(chips);
  const setOn = flag(el, 'is-on');
  const setTier = variant(el);
  const enter = pulse(el, [{ opacity: 0, transform: 'scale(1.28)' }, { opacity: 1, transform: 'scale(1)' }], { duration: STAMP_IN_MS });
  const leave = pulse(el, [{ opacity: 1, transform: 'scale(1)' }, { opacity: 0, transform: 'scale(0.94)' }], { duration: STAMP_OUT_MS, fill: 'forwards' });
  // The rule under a rare medal: it wipes in with the stamp (a transform, no layout).
  const ruleIn = pulse(rule, [{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], { duration: 300 });

  /** The stamp standing: its tier, its best id and chips; 0 = nothing. */
  let rank = 0;
  let until = 0;
  let leaving = 0;
  let bestId = '';
  const chipIds = [];
  /** A stamp waiting (UNKNEELED during the rise's beat): its kill's medals and when it is due. */
  let due = null;

  function chipText() {
    let s = '';
    for (let i = 0; i < chipIds.length && i < MAX_CHIPS; i++) s += (i ? ' · ' : '') + medalInfo(chipIds[i]).name;
    return s;
  }

  /**
   * The count line under the stamp: only a life-streak step says what it counts, because the ladder's
   * names (BACK TO BACK, ON A ROLL) read like the kill medals' names (DOUBLE KILL, TRIPLE KILL) and
   * the two count different things. The count is spelled out, never left to be guessed.
   */
  function countLine(k) {
    return k.best && k.best.startsWith('streak_') ? streakLine(k.streak) : '';
  }

  function show(k, now) {
    const r = RANK[k.tier] || 0;
    if (rank > 0 && now < until && r < rank) {
      // a lower stamp joins the chips of the one standing
      for (const id of k.ids) if (!chipIds.includes(id)) chipIds.push(id);
      setChips(chipText());
      return;
    }
    chipIds.length = 0;
    for (const id of k.ids) if (id !== k.best) chipIds.push(id);
    bestId = k.best;
    setName(medalInfo(k.best).name);
    setCount(countLine(k));
    setChips(chipText());
    setTier(TIER_CLASS[k.tier] || '');
    setOn(true);
    leave.stop();
    enter.play();
    if (k.tier === 'rare') ruleIn.play();
    rank = r;
    until = now + STAMP_MS[k.tier];
    leaving = 0;
  }

  function clear() {
    rank = 0;
    until = 0;
    leaving = 0;
    bestId = '';
    due = null;
    chipIds.length = 0;
    enter.stop();
    leave.stop();
    setOn(false);
    setCount('');
  }

  hud.on(EV.KILL, (p) => {
    if (p.killerRelation !== 'self' || p.victimRelation === 'self') return;
    const k = killMedals(p.medals | 0, p.streak | 0);
    if (!k.best) return;
    const now = hud.now();
    if (k.unkneeled) {
      due = { k, at: now + RISE_HANDOFF_MS };
      return;
    }
    show(k, now);
  });
  hud.on(EV.LOCAL_DIED, clear);

  if (feed && typeof feed.addDecorator === 'function') {
    feed.addDecorator((item, p) => {
      if (!p.killerId || p.killerId === p.victimId) return;
      item.tag = feedTag(p.medals | 0, p.streak | 0);
    });
  }

  return {
    update(S) {
      const now = S.now;
      if (due && now >= due.at) {
        const k = due.k;
        due = null;
        show(k, now);
      }
      if (rank > 0 && now >= until && leaving === 0) {
        leaving = now + STAMP_OUT_MS;
        leave.play();
      }
      if (leaving > 0 && now >= leaving) {
        rank = 0;
        leaving = 0;
        setOn(false);
      }
    },
    reset: clear,
    /** The standing stamp's id ('' when none), for the tests and the HUD preview. */
    shown: () => (rank > 0 ? bestId : ''),
  };
}
