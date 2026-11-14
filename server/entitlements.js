// Who may peek & fire (lean): one policy, asked per room player. Written to
// the lean plan's interface (docs/superpowers/plans/2026-11-14-lean.md, Task 5)
// so the lean batch takes this file over as it is: it masks LEAN_BUTTONS in
// runCmd when leanAllowed is false and sends roomState.lean per recipient.
// The accounts service installs the real policy (server/accounts/entitlements.js
// installLeanPolicy); without one, everyone may lean.

/** @typedef {(roomPlayer: any) => boolean} LeanPolicy */

/** @type {LeanPolicy} */
const DEFAULT_POLICY = () => true;
let policy = DEFAULT_POLICY;

/**
 * True only when the installed policy returns exactly `true`. A policy that
 * throws, or returns anything else, counts as false and never breaks the tick.
 * @param {any} roomPlayer the Room's player record ({ id, isBot, conn, ... })
 */
export function leanAllowed(roomPlayer) {
  try {
    return policy(roomPlayer) === true;
  } catch {
    return false;
  }
}

/**
 * Install the policy (the accounts service, tests); null restores the default (everyone may lean).
 * @param {LeanPolicy|null} next
 */
export function setLeanPolicy(next) {
  policy = typeof next === 'function' ? next : DEFAULT_POLICY;
}
