// Who may use what (CONTRACT 6.1, 6.3): the peek & fire access hook. The server clears the lean
// bits of a refused player's cmds before the sim (matchPlayers.runCmd), and roomState tells each
// human the answer so its prediction masks the same bits. Everyone may lean until the accounts
// batch installs a policy through setLeanPolicy.

/** @typedef {(roomPlayer: any) => boolean} LeanPolicy */

/** @type {LeanPolicy} */
const EVERYONE = () => true;
/** @type {LeanPolicy} */
let policy = EVERYONE;
/** A throwing policy is logged once per installed policy (it would otherwise lock lean for everyone, silently). */
let failureLogged = false;

/**
 * May this room player lean? Fails closed: only a policy answer of exactly `true` allows it; a
 * policy that throws or answers anything else locks the lean, and never breaks the tick.
 * @param {{id: number, isBot?: boolean, conn?: any}} roomPlayer the Room's player record (MatchPlayer.room)
 * @returns {boolean}
 */
export function leanAllowed(roomPlayer) {
  try {
    return policy(roomPlayer) === true;
  } catch (err) {
    if (!failureLogged) {
      failureLogged = true;
      console.error('[entitlements] the lean policy threw; lean stays locked while it does', err);
    }
    return false;
  }
}

/**
 * Install the lean policy (the accounts batch; tests). `null` restores the default: everyone.
 * @param {LeanPolicy | null} next
 */
export function setLeanPolicy(next) {
  policy = typeof next === 'function' ? next : EVERYONE;
  failureLogged = false;
}
