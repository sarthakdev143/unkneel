// The first session (CONTRACT 9.12, 9.13): what a new player is shown once, kept in this browser.
//   - the guide window: the first GUIDE_MATCHES counted matches (the server's `profile.stats.matches`
//     0, 1, 2 at match start; the first of them is also the server's guided match, recruit bots only,
//     6.1). Its prompts (hud/guide.js) are taught once each across those matches: the actions done
//     are kept here, and Pause's SKIP TIPS ends them for good;
//   - the first Debrief of a counted guided match (the server says so: MatchInfo.guided): one line by
//     its result (readyLine): READY_LINE after a kill, WARMUP_LINE (the next match has other players,
//     Training warms up) after none, NEXT_LINE alone after a rough one. A first match the server could
//     not make guided (MAX_GUIDED_ROOMS) still teaches, and its Debrief says nothing;
//   - after a genuinely rough first match (roughMatch: a hit landed, fewer than ROUGH_KILLS, and at least
//     ROUGH_DEATHS deaths for each): Home suggests Training once, one quiet line (TRAINING_LINE), never a
//     modal. The Debrief and Home read the one rule, so "You're ready" is never followed by "Rough
//     start?" (firstrun-1). After none the Debrief named Training already, and Home says nothing;
//   - PLAY pulses once, the first time Home shows to a browser that has never loaded a match.
// The server decides nothing here and is told nothing: the rating and the bots are its own (6.7).
// Storage that is blocked keeps the state for this page only.

export const TIPS_KEY = 'unkneel.tips';
export const READY_KEY = 'unkneel.readyShown';
export const TRAINING_KEY = 'unkneel.trainingHint';
export const PULSE_KEY = 'unkneel.playPulsed';
/** Counted matches in which the guide prompts may still run (CONTRACT 9.13), mirroring the controls
 * card's first CONTROLS_MATCHES (ui/matchCount.js): the server's counted-match count at match start
 * (0, 1, 2) decides, so a browser that abandons a match uncounted simply stays in its first. */
export const GUIDE_MATCHES = 3;
/** A first match with fewer hits landed than this, and ROUGH_DEATHS deaths for each, was rough. */
export const ROUGH_KILLS = 3;
export const ROUGH_DEATHS = 3;
export const READY_LINE = "You're ready. Matches now include other players.";
/** The first Debrief's line after a rough match: no "ready" (Home then suggests Training). */
export const NEXT_LINE = 'Next match has other players.';
/** The first Debrief's line after a guided match without a kill: honest, and a way to warm up. */
export const WARMUP_LINE = `${NEXT_LINE} Warm up in Training.`;
export const TRAINING_LINE = 'Rough start? Training lets you try every gun, no pressure.';
/** What TIPS_KEY holds once Pause's SKIP TIPS was pressed. */
const SKIPPED = 'skip';

/** Values written while storage refused them, so this page still remembers. */
const memory = new Map();

function storage() {
  try {
    return globalThis.localStorage || null;
  } catch {
    return null;
  }
}
function read(key) {
  if (memory.has(key)) return memory.get(key);
  try {
    return storage()?.getItem(key) ?? null;
  } catch {
    return null;
  }
}
function write(key, value) {
  memory.set(key, value);
  try {
    storage()?.setItem(key, value);
  } catch {
    // Blocked: this page remembers (memory).
  }
}

/** True for a profile the server says has no counted match yet (a degraded profile says nothing). */
export function isNewProfile(profile) {
  return !!profile && !profile.degraded && !!profile.stats && profile.stats.matches === 0;
}

let firstMatch = false;
/** The match started last is inside the guide window (its first GUIDE_MATCHES counted matches). */
let guideMatch = false;
/** The server made the match started last a guided one (MatchInfo.guided). */
let guidedMatch = false;
let tipsOn = false;
/** SKIP TIPS was pressed on this page (read every frame by the guide: no storage read). */
let skipFlag = false;

/**
 * A match is starting (MATCH_INCOMING): latch whether it is this player's first match (the prompts run)
 * and whether the server made it guided (the Debrief's line). Training (offline) never is.
 * @param {any} profile @param {{offline?: boolean, guided?: boolean}} [opts] guided: MatchInfo.guided
 * @returns {boolean} a first match
 */
export function noteMatchStart(profile, { offline = false, guided = false } = {}) {
  firstMatch = !offline && isNewProfile(profile);
  guideMatch = !offline && !!profile && !profile.degraded && !!profile.stats && profile.stats.matches >= 0 && profile.stats.matches < GUIDE_MATCHES;
  guidedMatch = firstMatch && !!guided;
  tipsOn = false;
  return firstMatch;
}
/** The match started last was the player's guided first match. */
export function inFirstMatch() {
  return firstMatch;
}
/** The match started last is one of the player's first GUIDE_MATCHES counted matches (the prompts run). */
export function inGuideMatch() {
  return guideMatch;
}

// ---------------------------------------------------------------- tips ---
/** The actions already taught (hud/guideSteps ACTIONS ids). */
export function tipsDone() {
  const raw = read(TIPS_KEY);
  if (!raw || raw === SKIPPED) return [];
  try {
    const list = JSON.parse(raw);
    return Array.isArray(list) ? list.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}
export function tipsSkipped() {
  return read(TIPS_KEY) === SKIPPED;
}
/** Keep the actions done so far. @param {string[]} list */
export function saveTipsDone(list) {
  if (tipsSkipped()) return;
  write(TIPS_KEY, JSON.stringify([...new Set(list)].sort()));
}
/** Pause's SKIP TIPS: every prompt off, for good. */
export function skipTips() {
  write(TIPS_KEY, SKIPPED);
  skipFlag = true;
  tipsOn = false;
}
/** SKIP TIPS was pressed on this page: memory only, cheap enough for every frame. */
export function skipRequested() {
  return skipFlag;
}
/** The guide says whether it still has something to teach in this match (Pause shows SKIP TIPS then). */
export function setTipsActive(on) {
  tipsOn = !!on && guideMatch && !tipsSkipped();
}
export function tipsActive() {
  return tipsOn && guideMatch && !tipsSkipped();
}

// ------------------------------------------------------------- debrief ---
/**
 * A genuinely rough first match: a hit landed, fewer than ROUGH_KILLS, and ROUGH_DEATHS deaths or more for
 * each (1 kill and 2 deaths is not; 1 and 3 is). None landed is its own case (WARMUP_LINE).
 * @param {number} landed @param {number} deaths
 */
export function roughMatch(landed, deaths) {
  return landed > 0 && landed < ROUGH_KILLS && deaths >= landed * ROUGH_DEATHS;
}
/**
 * The Debrief of the match that just ended, once its progress is in: true (once ever) when it was
 * the guided first match (as the server said) and it counted. A rough one (roughMatch) also sets the
 * Training line due for Home; one without a kill does not, its Debrief line (WARMUP_LINE) named Training already.
 * @param {{counted?: boolean}|null} progress @param {number} landed @param {number} [deaths]
 */
export function firstDebrief(progress, landed, deaths = 0) {
  if (!guidedMatch || !progress || !progress.counted || read(READY_KEY) === '1') return false;
  write(READY_KEY, '1');
  if (read(TRAINING_KEY) === null && (landed === 0 || roughMatch(landed, deaths))) write(TRAINING_KEY, landed > 0 ? 'due' : 'shown');
  return true;
}
/**
 * What the first Debrief counts as hits landed: the kills.
 * @param {{kills: number}|null|undefined} row the player's ResultRow
 */
export function landedHits(row) {
  return row ? row.kills : 0;
}
/** The first Debrief's one line: READY_LINE once the player scored, NEXT_LINE after a rough match, WARMUP_LINE before. */
export function readyLine(landed, deaths = 0) {
  return landed === 0 ? WARMUP_LINE : roughMatch(landed, deaths) ? NEXT_LINE : READY_LINE;
}

// ----------------------------------------------------------------- home ---
/** Home is showing: true once, when the Training line is due (it is then spent). */
export function takeTrainingHint() {
  if (read(TRAINING_KEY) !== 'due') return false;
  write(TRAINING_KEY, 'shown');
  return true;
}
/** PLAY pulses once: the first Home of a browser that has never loaded a match. Spent when it says so. */
export function takePlayPulse(matchesLoaded) {
  if (matchesLoaded > 0 || read(PULSE_KEY) === '1') return false;
  write(PULSE_KEY, '1');
  return true;
}

/** Tests and the viewer: forget the page's memory and the latches (storage is the caller's). */
export function resetOnboardingForTests() {
  memory.clear();
  firstMatch = false;
  guideMatch = false;
  guidedMatch = false;
  tipsOn = false;
  skipFlag = false;
}
