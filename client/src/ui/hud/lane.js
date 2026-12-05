// The progression lane (CONTRACT 9.13, progression 2026-11-29): the challenge toast and the level stamp, one
// chunk the HUD import()s with the first CHALLENGE_TICK or LEVEL_UP of a session (index.js loadLane), so the
// first screen carries neither. Each takes the HUD's DOM helpers from index.js (imported here, util.js would
// be split out of the HUD's first-load chunk into one of its own).
export { createProgressToast, toastWorthy, TOAST_MS, SET_MS } from './progressToast.js';
export { createLevelStamp, levelUnlockLine, STAMP_MS } from './levelStamp.js';
