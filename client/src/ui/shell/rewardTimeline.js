// The post-match reward loop as one pure timeline (CONTRACT 9.12): XP lines
// count up, the bar fills with a burst per level gained, unlock cards flip in,
// challenges tick. The screen samples it every frame, so any instant can be
// frozen (the viewer's uiSeek), skipped to the end, or shown at once (reduced
// motion). Also the PLAY AGAIN state machine and the "no progress" rule.
// Pure: no DOM, no clock of its own (tests/uishell-rewards.test.js).

import { levelInfo, totalXpFor } from '../../../../shared/progression.js';

export const TIMING = Object.freeze({
  LINE_GAP: 380,
  LINE_COUNT: 320,
  TOTAL_GAP: 200,
  BAR: 1100,
  BURST: 900,
  UNLOCK: 700,
  CHALLENGE_GAP: 250,
  CHALLENGE: 450,
  MAX_BURSTS: 3,
  MAX_UNLOCK_CARDS: 4,
  SEQUENCE_MAX: 9000,
  REQUEUE: 8000,
});
/** With no progress, the rewards column waits this long before it says so. */
export const PENDING_MS = 3000;
/** A sequence squeezed into a short window (M2) still plays at least this long. */
export const SEQUENCE_MIN = 2500;
/** After the screen shows, and again after each accepted skip or the slam's end, a press waits this long before it skips (I1). */
export const SKIP_GRACE_MS = 400;

/** @typedef {{kind: 'line'|'bar'|'burst'|'unlock'|'challenge', index: number, at: number, dur: number, sound: 'xp'|'levelup'|'unlock'|'complete'|'', from?: number, to?: number}} Step */
/** @typedef {{steps: Step[], total: number, scale: number}} Timeline */

const clamp01 = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x);
const easeOutCubic = (x) => 1 - (1 - x) ** 3;
/** 0..1 through a step at time t. */
const through = (s, t) => (s.dur > 0 ? clamp01((t - s.at) / s.dur) : t >= s.at ? 1 : 0);

/**
 * @param {import('../../../../shared/types.js').MatchProgress|null} progress
 * @param {number} [maxMs] the time there is (a private room's lobby comes back 10 s after the end):
 *   the sequence is played faster to fit, within SEQUENCE_MIN..SEQUENCE_MAX
 * @returns {Timeline}
 */
export function buildTimeline(progress, maxMs = TIMING.SEQUENCE_MAX) {
  if (!progress) return { steps: [], total: 0, scale: 1 };
  /** @type {Step[]} */
  const steps = [];
  let t = 0;
  // 1. The XP lines, one after another, each counting up. A challenge completed this match ticks
  // with its own line (B10): no frame shows its XP counted while its card is still short.
  const lines = progress.lines || [];
  const challenges = progress.challenges || [];
  /** challenge index -> the line that pays it */
  const paidBy = new Map();
  lines.forEach((line, i) => {
    let sound = 'xp';
    if (line.key === 'challenge') {
      const c = challenges.findIndex((x, ci) => !paidBy.has(ci) && x.label === line.label && x.done && x.before < x.target);
      if (c >= 0) {
        paidBy.set(c, i);
        // One chime per completion: the line carries it.
        sound = 'complete';
      }
    }
    steps.push({ kind: 'line', index: i, at: i * TIMING.LINE_GAP, dur: TIMING.LINE_COUNT, sound });
  });
  if (lines.length > 0) t = (lines.length - 1) * TIMING.LINE_GAP + TIMING.LINE_COUNT + TIMING.TOTAL_GAP;
  // 2. The bar: one segment per level it passes through; a burst after each level gained (the first MAX_BURSTS).
  const xpBefore = progress.xpBefore;
  const xpAfter = Math.max(xpBefore, progress.xpAfter);
  const span = xpAfter - xpBefore;
  if (span > 0) {
    let level = levelInfo(xpBefore).level;
    let from = xpBefore;
    let bursts = 0;
    let segment = 0;
    while (from < xpAfter) {
      const end = Math.min(xpAfter, totalXpFor(level + 1) > from ? totalXpFor(level + 1) : xpAfter);
      const dur = TIMING.BAR * ((end - from) / span);
      steps.push({ kind: 'bar', index: segment++, at: t, dur, sound: '', from, to: end });
      t += dur;
      if (end < xpAfter || levelInfo(end).level > level) {
        level = levelInfo(end).level;
        if (bursts < TIMING.MAX_BURSTS) {
          steps.push({ kind: 'burst', index: bursts++, at: t, dur: TIMING.BURST, sound: 'levelup' });
          t += TIMING.BURST;
        }
      }
      if (end <= from) break;
      from = end;
    }
  }
  // 3. The unlock cards, flipping in one after another.
  const unlocked = progress.unlocked || [];
  const cards = Math.min(unlocked.length, TIMING.MAX_UNLOCK_CARDS);
  for (let i = 0; i < cards; i++) steps.push({ kind: 'unlock', index: i, at: t + i * TIMING.UNLOCK, dur: TIMING.UNLOCK, sound: 'unlock' });
  if (cards > 0) t += cards * TIMING.UNLOCK;
  // 4. The challenges ticking to their new value (those paid by a line already ticked with it).
  let k = 0;
  challenges.forEach((c, i) => {
    if (paidBy.has(i)) {
      const line = paidBy.get(i);
      steps.push({ kind: 'challenge', index: i, at: line * TIMING.LINE_GAP, dur: TIMING.LINE_COUNT, sound: '' });
      return;
    }
    const completes = c.done && c.before < c.target;
    steps.push({ kind: 'challenge', index: i, at: t + k++ * TIMING.CHALLENGE_GAP, dur: TIMING.CHALLENGE, sound: completes ? 'complete' : '' });
  });
  let natural = 0;
  for (const s of steps) natural = Math.max(natural, s.at + s.dur);
  // A long climb is played faster, never longer; a short window, faster still.
  const cap = Math.min(TIMING.SEQUENCE_MAX, Math.max(SEQUENCE_MIN, Number.isFinite(maxMs) ? maxMs : TIMING.SEQUENCE_MAX));
  const scale = natural > cap ? cap / natural : 1;
  if (scale !== 1) {
    for (const s of steps) {
      s.at *= scale;
      s.dur *= scale;
    }
  }
  return { steps, total: natural * scale, scale };
}

/**
 * What the rewards column shows at time t (ms since the sequence started).
 * @param {Timeline} tl
 * @param {import('../../../../shared/types.js').MatchProgress|null} progress
 * @param {number} t
 */
export function sampleTimeline(tl, progress, t) {
  const view = {
    /** @type {Array<{shown: boolean, value: number, t: number}>} t: 0..1 of the line's count */
    lines: [],
    total: 0,
    level: 1,
    fraction: 0,
    xp: 0,
    bursts: 0,
    /** 0..1 through the burst playing now, -1 for none */
    burstT: -1,
    unlocks: 0,
    /** 0..1 of each unlock card's flip */
    unlockT: /** @type {number[]} */ ([]),
    more: 0,
    /** @type {Array<{value: number, done: boolean, t: number}>} */
    challenges: [],
    finished: t >= tl.total,
  };
  if (!progress) return view;
  for (const s of tl.steps) {
    if (s.kind === 'line') {
      const line = progress.lines[s.index];
      const p = through(s, t);
      const value = Math.round(easeOutCubic(p) * line.xp);
      view.lines[s.index] = { shown: t >= s.at, value, t: p };
      if (!line.held) view.total += value;
    } else if (s.kind === 'burst') {
      if (t >= s.at) view.bursts += 1;
      if (t >= s.at && t < s.at + s.dur) view.burstT = through(s, t);
    } else if (s.kind === 'unlock') {
      if (t >= s.at) view.unlocks += 1;
      view.unlockT[s.index] = through(s, t);
    } else if (s.kind === 'challenge') {
      const c = progress.challenges[s.index];
      const p = through(s, t);
      view.challenges[s.index] = { value: c.before + Math.round(easeOutCubic(p) * (c.after - c.before)), done: c.done && p >= 1, t: p };
    }
  }
  // The bar: XP at t, through the segment playing now.
  let xp = progress.xpBefore;
  for (const s of tl.steps) {
    if (s.kind !== 'bar' || t < s.at) continue;
    xp = s.from + easeOutCubic(through(s, t)) * (s.to - s.from);
  }
  if (t >= tl.total) xp = Math.max(progress.xpBefore, progress.xpAfter);
  const info = levelInfo(xp);
  view.xp = xp;
  view.level = info.level;
  view.fraction = info.need > 0 ? info.into / info.need : 1;
  // Unlocks past the cards shown come out as "+N more" with the last card.
  const cards = tl.steps.filter((s) => s.kind === 'unlock').length;
  const extra = Math.max(0, (progress.unlocked || []).length - cards);
  view.more = cards > 0 && view.unlocks >= cards ? extra : 0;
  return view;
}

/**
 * One frame of the sequence on the screen clock (I3): the time to sample (reduced motion: the end,
 * at once) and, once it is finished, when the PLAY AGAIN countdown starts: the sequence's end, or
 * now if that lies ahead (a sequence shown at once still counts the full REQUEUE from the first
 * frame). -1 while it plays.
 * @param {Timeline} tl @param {number} seqStart @param {number} now @param {boolean} reduced
 */
export function sequenceFrame(tl, seqStart, now, reduced) {
  let t = now - seqStart;
  if (reduced) t = Math.max(t, tl.total);
  return { t, countFrom: t >= tl.total ? Math.min(now, seqStart + tl.total) : -1 };
}

const MODIFIERS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'AltGraph', 'CapsLock', 'OS']);

/**
 * What may skip the slam and then the reward sequence (I1): a fresh key that is not a modifier,
 * Esc, Tab or one of the player's movement keys, or a click, and only SKIP_GRACE_MS after the
 * screen showed or the last skip / the slam's end (the screen arms it then). A key held from the
 * last fight auto-repeats; a mouse spray runs past the end; neither must eat the rewards.
 */
export function createSkipGate() {
  let armedAt = 0;
  return {
    /** @param {number} now */
    arm(now) {
      armedAt = Math.max(armedAt, now);
    },
    /**
     * @param {{key?: string, code?: string, repeat?: boolean}} e a keydown, or {} for a click
     * @param {number} now @param {Set<string>} [movement] codes bound to movement
     * @returns {boolean} skip now (and re-armed)
     */
    allow(e, now, movement) {
      if (e.repeat) return false;
      if (e.key && (MODIFIERS.has(e.key) || e.key === 'Escape' || e.key === 'Tab')) return false;
      if (e.code && movement && movement.has(e.code)) return false;
      if (now - armedAt < SKIP_GRACE_MS) return false;
      armedAt = now;
      return true;
    },
    /** Still inside the grace of the last arm (the slam's end, a skip)? @param {number} now */
    settling(now) {
      return now - armedAt < SKIP_GRACE_MS;
    },
    reset() {
      armedAt = 0;
    },
  };
}

/**
 * Sounds of the steps that start in (t0, t1]: the screen plays them as it moves from one
 * frame to the next. A skip moves the mark to the end without asking.
 * @param {Timeline} tl @param {number} t0 @param {number} t1
 * @returns {string[]}
 */
export function soundsBetween(tl, t0, t1) {
  const out = [];
  if (!(t1 > t0)) return out;
  for (const s of tl.steps) if (s.sound && s.at > t0 && s.at <= t1) out.push(s.sound);
  return out;
}

/**
 * The note over the rewards when the XP was scaled: from `xpFactor` (a player's first 3 counted
 * matches are exempt, so `botsOnly` alone does not mean x0.25); `botsOnly` for an older server.
 * @param {{botsOnly?: boolean, xpFactor?: number}|null} progress
 */
export function factorNote(progress) {
  if (!progress) return '';
  const factor = typeof progress.xpFactor === 'number' ? progress.xpFactor : progress.botsOnly ? 0.25 : 1;
  return factor < 1 ? `Bots only: XP ×${factor}` : '';
}

/**
 * What the rewards column is doing.
 * @param {any} progress @param {{degraded?: boolean}|null} profile @param {number} msSinceShow
 * @returns {'pending'|'play'|'none'|'degraded'}
 */
export function rewardsState(progress, profile, msSinceShow) {
  if (progress) return 'play';
  if (msSinceShow < PENDING_MS) return 'pending';
  return profile && profile.degraded ? 'degraded' : 'none';
}

/**
 * PLAY AGAIN: the countdown of a public room and the one send it allows. Pure: the screen
 * calls it with its clock and emits UI_PLAY_AGAIN when it says so.
 * @param {{auto: boolean}} opts auto: count down and send at 0 (public rooms)
 */
export function createRequeue({ auto }) {
  let startedAt = 0;
  const r = {
    /** @type {'idle'|'counting'|'cancelled'|'sent'} */
    state: 'idle',
    /** Begin counting (only when auto and still idle). @param {number} now */
    start(now) {
      if (!auto || r.state !== 'idle') return;
      r.state = 'counting';
      startedAt = now;
    },
    /** Esc: stop the countdown. @returns {boolean} consumed (only while counting) */
    cancel() {
      if (r.state !== 'counting') return false;
      r.state = 'cancelled';
      return true;
    },
    /** The button. @param {number} now @returns {boolean} send now */
    press(now) {
      if (r.state === 'sent') return false;
      void now;
      r.state = 'sent';
      return true;
    },
    /** Each frame. @param {number} now @returns {boolean} send now (once, at 0) */
    tick(now) {
      if (r.state !== 'counting' || now - startedAt < TIMING.REQUEUE) return false;
      r.state = 'sent';
      return true;
    },
    /** @param {number} now @returns {number} ms left, 0 unless counting */
    left(now) {
      return r.state === 'counting' ? Math.max(0, TIMING.REQUEUE - (now - startedAt)) : 0;
    },
  };
  return r;
}

/** Automatic requeues submit immediately; a stale screen can cancel a delayed user submit. */
export function createPlayAgainSender({ commercialBreak, onSent, submit }) {
  return (userInitiated, value, isCurrent) => {
    const send = () => {
      if (isCurrent && !isCurrent()) return;
      onSent();
      submit(value);
    };
    if (!userInitiated || typeof commercialBreak !== 'function') {
      send();
      return;
    }
    let ad;
    try {
      ad = commercialBreak();
    } catch {
      send();
      return;
    }
    if (!ad) return send();
    Promise.resolve(ad).then(send, send);
  };
}

/**
 * The words on PLAY AGAIN (L1): the label always says what a press does. After a Cancel in a
 * public room it is PLAY AGAIN, as everyone's, while the room is on the end screen (a press moves
 * the whole room on, this player included), and JOIN MATCH once the room plays a match this
 * player sits out (`sittingOut`: a press seats them in it). Written into `out`, no allocation.
 * @param {{label: string, sub: string}} out
 * @param {'public'|'host'|'member'} role @param {string} state the requeue's
 * @param {boolean} ready @param {boolean} refused @param {number} left ms of the countdown
 * @param {boolean} sittingOut
 * @returns {{label: string, sub: string}} out
 */
export function againWords(out, role, state, ready, refused, left, sittingOut) {
  out.label = 'Play again';
  if (role === 'member') {
    out.label = ready ? 'Ready' : 'Ready up';
    out.sub = ready ? 'Ready, waiting for the host' : 'Tell the host you are in';
  } else if (state === 'sent') {
    out.label = role === 'public' ? 'Joining' : 'Starting';
    out.sub = 'The next match is loading';
  } else if (role === 'public' && sittingOut) {
    out.label = 'Join match';
    out.sub = 'The match is under way without you';
  } else if (state === 'counting') {
    out.sub = `Next match in ${Math.ceil(left / 1000)}`;
  } else if (role === 'public' && state === 'cancelled') {
    out.sub = 'Cancelled: you sit the next one out';
  } else if (refused) {
    out.sub = "Couldn't start. Try again.";
  } else {
    out.sub = role === 'public' ? 'Same room, next map' : 'Start the next match';
  }
  return out;
}
