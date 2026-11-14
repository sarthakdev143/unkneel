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

/** @typedef {{kind: 'line'|'bar'|'burst'|'unlock'|'challenge', index: number, at: number, dur: number, sound: 'xp'|'levelup'|'unlock'|'complete'|'', from?: number, to?: number}} Step */
/** @typedef {{steps: Step[], total: number, scale: number}} Timeline */

const clamp01 = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x);
const easeOutCubic = (x) => 1 - (1 - x) ** 3;
/** 0..1 through a step at time t. */
const through = (s, t) => (s.dur > 0 ? clamp01((t - s.at) / s.dur) : t >= s.at ? 1 : 0);

/**
 * @param {import('../../../../shared/types.js').MatchProgress|null} progress
 * @returns {Timeline}
 */
export function buildTimeline(progress) {
  if (!progress) return { steps: [], total: 0, scale: 1 };
  /** @type {Step[]} */
  const steps = [];
  let t = 0;
  // 1. The XP lines, one after another, each counting up.
  const lines = progress.lines || [];
  lines.forEach((_, i) => steps.push({ kind: 'line', index: i, at: i * TIMING.LINE_GAP, dur: TIMING.LINE_COUNT, sound: 'xp' }));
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
  // 4. The challenges ticking to their new value.
  const challenges = progress.challenges || [];
  challenges.forEach((c, i) => {
    const completes = c.done && c.before < c.target;
    steps.push({ kind: 'challenge', index: i, at: t + i * TIMING.CHALLENGE_GAP, dur: TIMING.CHALLENGE, sound: completes ? 'complete' : '' });
  });
  let natural = 0;
  for (const s of steps) natural = Math.max(natural, s.at + s.dur);
  // A long climb is played faster, never longer.
  const scale = natural > TIMING.SEQUENCE_MAX ? TIMING.SEQUENCE_MAX / natural : 1;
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
