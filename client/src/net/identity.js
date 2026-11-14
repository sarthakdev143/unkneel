// The guest token (CONTRACT 9.2): the server-signed token that names this
// browser's guest. It rides every hello, so the server keeps one guest row per
// browser instead of one per socket. Kept in memory as well as in storage: a
// browser that blocks storage still holds its minted token for the whole page
// session (signing in merges the guest by that token).

/** The localStorage key of the guest token. */
export const GUEST_KEY = 'unkneel.guest';

/**
 * @param {{getItem(k: string): string|null, setItem(k: string, v: string): void}|null|undefined} storage
 * @returns {{get(): string|null, set(token: string): void}}
 */
export function createGuestStore(storage) {
  let memory = null;
  try {
    const saved = storage ? storage.getItem(GUEST_KEY) : null;
    if (typeof saved === 'string' && saved.length > 0) memory = saved;
  } catch {
    // Blocked storage: memory only.
  }
  return {
    get: () => memory,
    set(token) {
      if (typeof token !== 'string' || token.length === 0) return;
      memory = token;
      try {
        storage?.setItem(GUEST_KEY, token);
      } catch {
        // As above.
      }
    },
  };
}

/** The page's localStorage, or null when the browser blocks it. */
export function browserStorage() {
  try {
    return globalThis.localStorage || null;
  } catch {
    return null;
  }
}
