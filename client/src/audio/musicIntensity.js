// The reactive music's decisions (CONTRACT 9.11 "Reactive music"), pure: no Web Audio, no DOM, so the unit
// tests pin them. reactiveMusic.js (a chunk of its own) applies them to the tracks.
//
//   calm   normal play (the pre-round too)
//   lift   the local player is on a life streak of LIFT_STREAK or more, or holds the MOST WANTED bounty
//   final  the match's last FINAL_MS, or either side within FINAL_KILLS of the score limit (the
//          snapshot's scoreAlpha); only while LIVE, and it stays for the rest of the match. The score's
//          closeness counts in the mode's own unit (6.4): the kills. A round won (Demolition) or a point
//          held (Stronghold) is not a number of kills - there the clock's rule alone decides.
//
// Going up is at once (on the next bar line); coming down from lift waits LIFT_HOLD_MS after its reason went,
// so a death or a lost bounty never snaps the music. Switches are crossfades: bar-aligned when the playing
// track has a BPM (from its next bar line, one bar long), DEFAULT_FADE_S from now otherwise. Under gunfire
// and the kill and medal sounds the music ducks (duck envelopes, the lowest wins).

import { scoreUnit } from '../ui/modeGoal.js';

export const INTENSITIES = Object.freeze(['calm', 'lift', 'final']);
export const LIFT_STREAK = 3;
export const FINAL_MS = 60000;
export const FINAL_KILLS = 5;
export const LIFT_HOLD_MS = 4000;
export const DEFAULT_FADE_S = 1.5;
export const BEATS_PER_BAR = 4;
/** A bar-aligned fade is one bar, held to this range (a very slow or fast tempo). */
export const BAR_FADE_MIN_S = 0.75;
export const BAR_FADE_MAX_S = 4;
/** A bar line closer than this is too soon to start on (the next track must be under way): the one after. */
export const BAR_LEAD_S = 0.12;
/** BPMs a manifest may give (anything else is no BPM). */
export const BPM_MIN = 40;
export const BPM_MAX = 240;

/**
 * Duck envelopes: down to `level` at once, held `hold` seconds, back to 1 over `release` seconds.
 * fire = a shot of the local player's or one within DUCK_FIRE_M; kill = the local player's kill (and its bounty);
 * medal = a medal sound.
 */
export const DUCKS = Object.freeze({
  fire: Object.freeze({ level: 0.62, hold: 0.18, release: 0.6 }),
  kill: Object.freeze({ level: 0.45, hold: 0.55, release: 0.9 }),
  medal: Object.freeze({ level: 0.5, hold: 0.7, release: 0.9 }),
});
/** Another player's shot this near the listener (metres) ducks as the local player's own. */
export const DUCK_FIRE_M = 20;

/**
 * What the match asks for now.
 * @param {{phase: 'preround'|'live'|'other', mode?: string, timeLimitMs?: number, timeLeftMs?: number, scoreLimit?: number,
 *   teamScores?: number[], streak?: number, wanted?: boolean}} s
 * @returns {'calm'|'lift'|'final'|null} null outside a match (no reactive music)
 */
export function intensityFor(s) {
  if (s.phase !== 'live' && s.phase !== 'preround') return null;
  if (s.phase === 'live' && isFinal(s)) return 'final';
  if ((s.streak || 0) >= LIFT_STREAK || s.wanted === true) return 'lift';
  return 'calm';
}

/** The match's last minute, or a side close to the limit (live only). */
function isFinal(s) {
  if ((s.timeLimitMs || 0) > 0 && s.timeLeftMs > 0 && s.timeLeftMs <= FINAL_MS) return true;
  // The score's closeness counts in the mode's own unit (6.4): the kills (Classic, Deathmatch). A round
  // won (Demolition) or a point held (Stronghold) is not a number of kills - five of them is nothing - so
  // there the clock's rule alone decides.
  if (scoreUnit(s.mode) !== 'kills') return false;
  const limit = s.scoreLimit || 0;
  if (!(limit > 0) || !Array.isArray(s.teamScores)) return false;
  const lead = Math.max(s.teamScores[0] || 0, s.teamScores[1] || 0);
  return lead > 0 && limit - lead <= FINAL_KILLS;
}

/**
 * The state machine: what plays, with the holds. `update(nowMs, sample)` returns the state to play
 * (or null), and `changed` says whether it moved this call.
 */
export function createIntensity() {
  /** @type {'calm'|'lift'|'final'|null} */
  let state = null;
  let finalSticky = false;
  let liftUntil = 0;
  const api = {
    changed: false,
    /**
     * @param {number} now ms (any steady clock)
     * @param {Parameters<typeof intensityFor>[0]} sample
     */
    update(now, sample) {
      let want = intensityFor(sample);
      if (want === null) finalSticky = false;
      else if (want === 'final') finalSticky = true;
      else if (finalSticky && sample.phase === 'live') want = 'final';
      if (want === 'lift') liftUntil = now + LIFT_HOLD_MS;
      else if (want === 'calm' && state === 'lift' && now < liftUntil) want = 'lift';
      api.changed = want !== state;
      state = want;
      return state;
    },
    state: () => state,
    reset() {
      state = null;
      finalSticky = false;
      liftUntil = 0;
      api.changed = false;
    },
  };
  return api;
}

/** A usable BPM, or 0. */
export function cleanBpm(v) {
  const n = Number(v);
  return Number.isFinite(n) && n >= BPM_MIN && n <= BPM_MAX ? n : 0;
}

/**
 * When and how a switch happens, from the playing track's position.
 * @param {number} pos seconds into the playing track (its element's currentTime); <0 = nothing playing
 * @param {number} bpm the playing track's BPM, 0 = none
 * @param {number} [beats] beats in a bar
 * @param {number} [nextBpm] the incoming track's BPM: the same BPM continues at the same place in the bar
 * @returns {{delay: number, fade: number, offset: number, aligned: boolean}} delay: seconds from now to the
 *   start of the fade; fade: its length; offset: where the incoming track starts (seconds into it, at the
 *   fade's start); aligned: on a bar line
 */
export function switchPlan(pos, bpm, beats = BEATS_PER_BAR, nextBpm = 0) {
  const b = cleanBpm(bpm);
  if (!(pos >= 0) || b === 0) return { delay: 0, fade: DEFAULT_FADE_S, offset: 0, aligned: false };
  const bar = (60 / b) * (beats > 0 ? beats : BEATS_PER_BAR);
  let delay = bar - (pos % bar);
  if (delay < BAR_LEAD_S) delay += bar;
  const fade = Math.min(BAR_FADE_MAX_S, Math.max(BAR_FADE_MIN_S, bar));
  // Stems of one piece (the same tempo): the incoming one picks up at the same bar; another piece starts at its top.
  const offset = cleanBpm(nextBpm) === b ? pos + delay : 0;
  return { delay, fade, offset, aligned: true };
}

/** Equal-power crossfade curves of `n` points: [fade in, fade out] (0..1). */
export function crossfadeCurves(n = 32) {
  const up = new Float32Array(n);
  const down = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = n > 1 ? i / (n - 1) : 1;
    up[i] = Math.sin((t * Math.PI) / 2);
    down[i] = Math.cos((t * Math.PI) / 2);
  }
  return [up, down];
}

/**
 * The duck: the lowest of the envelopes still sounding. `hit(kind, now)` starts one; `level(now)` is the gain.
 */
export function createDuck() {
  const until = { fire: -1, kill: -1, medal: -1 };
  return {
    /** @param {'fire'|'kill'|'medal'} kind @param {number} now seconds */
    hit(kind, now) {
      if (DUCKS[kind]) until[kind] = now;
    },
    /** @param {number} now seconds @returns {number} 0..1 */
    level(now) {
      let g = 1;
      for (const kind of Object.keys(DUCKS)) {
        const at = until[kind];
        if (at < 0) continue;
        const d = DUCKS[kind];
        const t = now - at;
        let v;
        if (t < 0) v = 1;
        else if (t <= d.hold) v = d.level;
        else if (t < d.hold + d.release) v = d.level + ((1 - d.level) * (t - d.hold)) / d.release;
        else {
          until[kind] = -1;
          v = 1;
        }
        if (v < g) g = v;
      }
      return g;
    },
    reset() {
      until.fire = until.kill = until.medal = -1;
    },
  };
}

/**
 * The track each state plays: its own, else (going down only) the one under it. calm has none under it.
 * @param {Record<string, any>} tracks slot -> track (or absent)
 * @param {'calm'|'lift'|'final'|null} state
 */
export function trackFor(tracks, state) {
  if (state === 'final') return tracks.final || tracks.lift || tracks.calm || null;
  if (state === 'lift') return tracks.lift || tracks.calm || null;
  if (state === 'calm') return tracks.calm || null;
  return null;
}
