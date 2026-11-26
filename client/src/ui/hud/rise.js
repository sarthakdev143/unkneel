// RISE on the HUD (CONTRACT 6.4, 9.13 "Rise"): what the local player sees on its knees and when it
// gets up, and RISE's killfeed lines. A chunk of its own: index.js loads it with the first Rise match
// (loadRise), so nothing of it is on the first screen.
// - On the knees: a thin arc round the aim point, the time left before the bleed-out, emptying
//   clockwise (game.getDownInfo(): server ms). It is written only when it has moved a step.
// - The first time this browser goes down: one line under it, "Down, not out. Get a kill to rise."
// - A rise: "UNKNEELED" stamps across the screen with the gold Rise mark, then lifts away.
// - The drop confirm (polish 3): a drop the local player made standing plays a white marker in the
//   kill marker's shape round the aim point, in place of the plain hit marker its hit started.
// - The last BLEED_URGENT_MS of a down: the arc blinks once a second (hudRise.css, opacity only).
// - A death clears all of it, a stamp still playing included.
// The grey, the vignette and the heartbeat are fx's and audio's (they read LocalView.downed); the
// drop of the camera is the game's own (localPlayer.js).

import './hudRise.css';
import { EV } from '../../../../shared/events.js';
import { GAME_NAME } from '../../../../shared/constants.js';
import { h, svg, flag, pulse } from './util.js';
import { GLYPHS } from './glyphs.js';

/** The ring: radius and stroke in px at the 1366 x 768 scale (times --hud-px in CSS). */
const RING_R = 30;
/** Steps of the arc: it is written at most this many times over a whole down. */
const ARC_STEPS = 240;
/** The one-time line, and how long it stays. */
export const RISE_HINT = 'Down, not out. Get a kill to rise.';
const HINT_MS = 4200;
const HINT_KEY = 'unkneel.riseHintSeen';
/** The stamp's word and its timing. */
export const RISE_STAMP = `${GAME_NAME}ED`;
const STAMP_MS = 1500;
/** The bleed-out's last stretch, in server ms: the arc blinks (is-urgent). */
export const BLEED_URGENT_MS = 3000;
/** The drop confirm: the kill marker's pulse (crosshair.js killPulse), on a white marker of its shape. */
const KILL_FRAMES = [
  { opacity: 1, transform: 'rotate(45deg) scale(0.8)' },
  { opacity: 1, transform: 'rotate(45deg) scale(1.25)', offset: 0.25 },
  { opacity: 1, transform: 'rotate(45deg) scale(1.2)', offset: 0.6 },
  { opacity: 0, transform: 'rotate(45deg) scale(1.6)' },
];
/** The Rise mark (client/public/brand/logo-mark.svg, direction A), drawn inline in the gold. */
const RISE_MARK = 'M32 4L52 24L52 36L32 16L12 36L12 24ZM12 48L28 32L28 44L12 60ZM36 32L52 48L52 60L36 44Z';

function seenHint() {
  try {
    return globalThis.localStorage?.getItem(HINT_KEY) === '1';
  } catch {
    return false;
  }
}
function markHintSeen() {
  try {
    globalThis.localStorage?.setItem(HINT_KEY, '1');
  } catch {
    // Storage refused: the line may come back next visit.
  }
}

const TONE = { self: 'is-self', friendly: 'is-friendly', hostile: 'is-hostile' };
/** RISE's killfeed words: "A dropped B" (quiet), "A finished B", "B bled out", "B UNKNEELED" (gold). A drop by
 * B's own frag or a fall has no words: "B", then the cause (quiet, `is-selfdrop`). */
export const FEED_VERBS = Object.freeze({ drop: 'dropped', finish: 'finished', bleed: 'bled out', rise: RISE_STAMP });

/**
 * RISE's lines in the killfeed (feed.js): a drop and a rise are rows of their own; a finish and a
 * bleed-out rewrite the elimination's row (EV.KILL `finished`, `bleed`).
 * @param {any} hud @param {any} feed the feed widget (push, decorate)
 */
function feedLines(hud, feed) {
  feed.decorate = (item, p) => {
    if (p.bleed) {
      item.verb = FEED_VERBS.bleed;
      item.kind = 'is-finish';
      item.killer = p.victimName;
      item.killerTone = item.victimTone;
      item.victim = '';
    } else if (p.finished && item.victim) {
      item.verb = FEED_VERBS.finish;
      item.kind = 'is-finish';
    }
  };
  hud.on(EV.PLAYER_DOWNED, (p) =>
    feed.push((item) => {
      const solo = !p.byId || p.byId === p.playerId;
      item.note = '';
      item.mine = false;
      item.verb = solo ? '' : FEED_VERBS.drop;
      item.kind = solo ? 'is-selfdrop' : 'is-drop';
      item.killer = solo ? p.name : p.byName;
      item.killerTone = TONE[solo ? p.relation : p.byRelation] || '';
      item.victim = solo ? '' : p.name;
      item.victimTone = TONE[p.relation] || '';
      item.cause = GLYPHS[p.cause] ? p.cause : 'world';
      item.headshot = false;
    }),
  );
  hud.on(EV.PLAYER_ROSE, (p) =>
    feed.push((item) => {
      item.note = '';
      item.mine = false;
      item.verb = FEED_VERBS.rise;
      item.kind = 'is-rise';
      item.killer = p.name;
      item.killerTone = TONE[p.relation] || '';
      item.victim = '';
      item.victimTone = '';
      item.cause = 'world';
      item.headshot = false;
    }),
  );
}

/** @param {any} hud @param {any} [feed] the feed widget, for RISE's killfeed lines */
export function createRise(hud, feed) {
  if (feed) feedLines(hud, feed);
  const el = h('div', 'hud-rise', hud.fade);

  // ---- the down timer ---------------------------------------------------------------------------
  const ring = svg('svg', { class: 'hud-rise__ring', viewBox: '-36 -36 72 72', 'aria-hidden': 'true' }, el);
  svg('circle', { class: 'hud-rise__track', r: RING_R, cx: 0, cy: 0 }, ring);
  const arc = svg('circle', { class: 'hud-rise__arc', r: RING_R, cx: 0, cy: 0, transform: 'rotate(-90)' }, ring);
  const CIRC = 2 * Math.PI * RING_R;
  arc.setAttribute('stroke-dasharray', CIRC.toFixed(2));
  const setRingOn = flag(ring, 'is-on');
  const setUrgent = flag(ring, 'is-urgent');
  let lastStep = -1;

  // ---- the drop confirm -------------------------------------------------------------------------
  // The crosshair's hit marker (crosshair.js), whose plain pulse the drop's hit started.
  const hitMark = hud.fade.querySelector('.hud-hit');
  const drop = h('div', 'hud-hit hud-rise__drop', el);
  for (const dir of ['r', 'd', 'l', 'u']) h('i', null, h('b', `hud-hit__arm hud-hit__arm--${dir}`, drop));
  const dropIn = pulse(drop, KILL_FRAMES, { duration: 480, easing: 'linear' });

  // ---- the one-time line ------------------------------------------------------------------------
  const hint = h('div', 'hud-rise__hint', el, RISE_HINT);
  const setHintOn = flag(hint, 'is-on');
  let hintUntil = 0;
  let hintShown = seenHint();

  // ---- the stamp --------------------------------------------------------------------------------
  const stamp = h('div', 'hud-rise__stamp', el);
  const lockup = h('div', 'hud-rise__lockup', stamp);
  const mark = svg('svg', { class: 'hud-rise__mark', viewBox: '0 0 64 64', 'aria-hidden': 'true' }, lockup);
  svg('path', { d: RISE_MARK }, mark);
  h('span', 'hud-rise__word', lockup, RISE_STAMP);
  const setStampOn = flag(stamp, 'is-on');
  // While it stamps, the protection line under the aim point steps aside (hudRise.css).
  const setRising = flag(hud.fade, 'is-rising');
  // On the knees no swap is possible: the no-ammo line says "No ammo" alone (hudRise.css).
  const setDowned = flag(hud.fade, 'is-downed');
  const stampIn = pulse(stamp, [
    { opacity: 0, transform: 'translate3d(0, 6%, 0) scale(1.32)' },
    { opacity: 1, transform: 'translate3d(0, 0, 0) scale(0.97)', offset: 0.14 },
    { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)', offset: 0.24 },
    { opacity: 1, transform: 'translate3d(0, -2%, 0) scale(1)', offset: 0.78 },
    { opacity: 0, transform: 'translate3d(0, -10%, 0) scale(1.02)' },
  ], { duration: STAMP_MS, easing: 'linear' });
  let stampUntil = 0;

  hud.on(EV.PLAYER_DOWNED, (p) => {
    if (!p.local) {
      // Dropped standing by the local player: from the knees the drop is the rise's (its stamp).
      if (p.byRelation === 'self' && !p.fromKnees) {
        // The plain hit marker gives way; a kill marker still playing is left alone.
        if (!/kill/.test(hitMark?.className)) for (const a of hitMark?.getAnimations?.() || []) a.cancel();
        dropIn.play();
      }
      return;
    }
    if (!hintShown) {
      hintShown = true;
      markHintSeen();
      hintUntil = hud.now() + HINT_MS;
      setHintOn(true);
    }
  });
  hud.on(EV.PLAYER_ROSE, (p) => {
    if (!p.local) return;
    hintUntil = 0;
    setHintOn(false);
    setStampOn(true);
    setRising(true);
    stampIn.play();
    stampUntil = hud.now() + STAMP_MS;
  });

  const clear = () => {
    setRingOn(false);
    setUrgent(false);
    setDowned(false);
    lastStep = -1;
    hintUntil = 0;
    setHintOn(false);
    stampUntil = 0;
    setStampOn(false);
    setRising(false);
    stampIn.stop();
    dropIn.stop();
  };
  // A death within the stamp's 1.5 s: never UNKNEELED over it.
  hud.on(EV.LOCAL_DIED, clear);

  return {
    update(S) {
      const info = S.alive && S.game && typeof S.game.getDownInfo === 'function' ? S.game.getDownInfo() : null;
      setDowned(!!info);
      if (info) {
        const total = Math.max(1, info.until - info.at);
        const ms = info.until - S.game.getServerTime();
        const left = Math.max(0, Math.min(1, ms / total));
        const step = Math.round(left * ARC_STEPS);
        if (step !== lastStep) {
          lastStep = step;
          arc.setAttribute('stroke-dashoffset', (CIRC * (1 - step / ARC_STEPS)).toFixed(2));
        }
        setRingOn(true);
        setUrgent(ms <= BLEED_URGENT_MS);
      } else if (lastStep !== -1) {
        lastStep = -1;
        setRingOn(false);
        setUrgent(false);
      }
      if (hintUntil !== 0 && (S.now >= hintUntil || !info)) {
        hintUntil = 0;
        setHintOn(false);
      }
      if (stampUntil !== 0 && S.now >= stampUntil) {
        stampUntil = 0;
        setStampOn(false);
        setRising(false);
      }
    },
    reset: clear,
  };
}
