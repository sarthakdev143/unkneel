// Toasts belong to the screen they were raised on (CONTRACT 9.12): a root screen change clears
// the ones already up, so "Invite link copied" does not follow the player from the lobby into the
// match. A notice raised in the same turn as the change stays: a kick and the state change it
// causes arrive together, in either order, and the player must still read why.

/**
 * @param {{push(text: string, kind?: string, ms?: number): void, clear?: () => void}} toasts
 * @param {(fn: () => void) => void} [later] runs `fn` once this turn is over (default queueMicrotask)
 */
export function createNoticeGate(toasts, later = queueMicrotask) {
  /** @type {Array<[string, string|undefined, number|undefined]>} notices raised in this turn */
  let recent = [];
  let armed = false;

  return {
    /** Show a toast (every notice of the shell goes through here). */
    push(text, kind, ms) {
      toasts.push(text, kind, ms);
      recent.push([text, kind, ms]);
      if (armed) return;
      armed = true;
      later(() => {
        recent = [];
        armed = false;
      });
    },
    /** A root screen came up: clear what the last one left, keep this turn's notices. */
    screenChanged() {
      if (typeof toasts.clear !== 'function') return;
      toasts.clear();
      for (const [text, kind, ms] of recent) toasts.push(text, kind, ms);
    },
  };
}
