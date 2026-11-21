// The post-match reward loop as one pure timeline (CONTRACT 9.12): XP lines
// count up, the bar fills with a burst per level gained, unlock cards flip in,
// challenges tick. The screen samples it every frame, so any instant can be
// frozen (the viewer's uiSeek), skipped to the end, or shown at once (reduced
// motion). Also the summary's main button (one press, the words on it) and the
// "no progress" rule. Nothing here counts down: the summary stays until the
// player chooses. Pure: no DOM, no clock of its own (tests/uishell-rewards.test.js).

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
 * @param {number} [maxMs] the time there is: the sequence is played faster to fit, within
 *   SEQUENCE_MIN..SEQUENCE_MAX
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
 * at once).
 * @param {Timeline} tl @param {number} seqStart @param {number} now @param {boolean} reduced
 */
export function sequenceFrame(tl, seqStart, now, reduced) {
  let t = now - seqStart;
  if (reduced) t = Math.max(t, tl.total);
  return { t };
}

/**
 * The Debrief (v4, 9.12): its whole sequence lasts at most MAX_MS. The screen is up at once (its
 * entrance ENTER_MS); the XP bar and the total then fill together over XP_MS (a progress that comes
 * late fills in what is left of MAX_MS, never under MIN_FILL_MS); any input skips to the end. The
 * buttons work from the first frame; a key (or a pad's A) counts only GUARD_MS after the screen
 * shows, so a fire or jump key held from the match never presses one.
 */
export const DEBRIEF = Object.freeze({ ENTER_MS: 300, XP_MS: 2500, MAX_MS: 3000, GUARD_MS: 300, MIN_FILL_MS: 600 });

/**
 * The Debrief's XP at time t (ms since the fill started): the bar and the total filling together.
 * levelUp: the bar has crossed into a level above the one the match began at (said once, however
 * many levels).
 * @param {import('../../../../shared/types.js').MatchProgress|null} progress @param {number} t @param {number} [ms]
 */
export function debriefSample(progress, t, ms = DEBRIEF.XP_MS) {
  if (!progress) return null;
  const before = Math.max(0, progress.xpBefore || 0);
  const after = Math.max(before, progress.xpAfter || 0);
  const p = ms > 0 ? clamp01(t / ms) : 1;
  const e = easeOutCubic(p);
  let paid = 0;
  for (const line of progress.lines || []) if (!line.held) paid += line.xp;
  const xp = p >= 1 ? after : before + (after - before) * e;
  const info = levelInfo(Math.floor(xp));
  return {
    xp,
    total: p >= 1 ? paid : Math.round(paid * e),
    level: info.level,
    fraction: info.need > 0 ? info.into / info.need : 1,
    levelUp: info.level > levelInfo(before).level,
    finished: p >= 1,
  };
}

const MODIFIERS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'AltGraph', 'CapsLock', 'OS']);

/**
 * What may skip the slam and then the reward sequence (I1): a fresh key that is not a modifier,
 * Esc (it closes a door), Tab or one of the player's movement keys, or a click, and only
 * SKIP_GRACE_MS after the screen showed or the last skip / the slam's end (the screen arms it then).
 * A key held from the last fight auto-repeats; a mouse spray runs past the end; neither must eat
 * the rewards.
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
 * The summary's main button: PLAY AGAIN (public) or BACK TO ROOM (private). One press sends once;
 * a refusal (the screen hears it as a NET_ERROR) gives the button back. Nothing ever presses it
 * for the player. Pure.
 */
export function createAgainButton() {
  const b = {
    /** @type {'idle'|'sent'} */
    state: 'idle',
    /** The press. @returns {boolean} send now (only the first press) */
    press() {
      if (b.state === 'sent') return false;
      b.state = 'sent';
      return true;
    },
    /** The server refused it: the button is back. */
    refuse() {
      b.state = 'idle';
    },
  };
  return b;
}

/** A press waits for the portal's commercial break, if any; a stale screen can cancel that delayed submit. */
export function createPlayAgainSender({ commercialBreak, onSent, submit }) {
  return (value, isCurrent) => {
    const send = () => {
      if (isCurrent && !isCurrent()) return;
      onSent();
      submit(value);
    };
    if (typeof commercialBreak !== 'function') {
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
 * The words on the summary's main button (L1): the label says what a press does, the line on its
 * right what happens then. Written into `out`, no allocation.
 * Public: PLAY AGAIN, straight into a match (the room's next one, another public match, or a new one).
 * Private: BACK TO ROOM, to the room as it is now: its lobby, or into the match it plays.
 * @param {{label: string, sub: string}} out
 * @param {'public'|'private'} role
 * @param {'idle'|'sent'} state the button's
 * @param {boolean} refused the last press was refused
 * @param {{playing?: boolean, back?: number}} room private: the room plays a match / players back in it
 * @returns {{label: string, sub: string}} out
 */
export function againWords(out, role, state, refused, room = {}) {
  if (role === 'public') {
    out.label = state === 'sent' ? 'Finding match' : 'Play again';
    out.sub = state === 'sent' ? 'Joining the next match' : refused ? "Couldn't join. Try again." : 'Straight into the next match';
    return out;
  }
  out.label = 'Back to room';
  if (state === 'sent') out.sub = room.playing ? 'Joining the match' : 'Going back';
  else if (refused) out.sub = "Couldn't go back. Try again.";
  else if (room.playing) out.sub = 'Your room is playing: join its match';
  else out.sub = room.back > 0 ? `${room.back} ${room.back === 1 ? 'player is' : 'players are'} back` : 'Your room is in its lobby';
  return out;
}
