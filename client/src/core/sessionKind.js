// ctx.session (CONTRACT 7.2): what kind of session the page runs now, online or offline (Training,
// and the `?offline=1` dev mode), and the offline match's options. The one source of truth for "is
// this Training": read at use time, never latched at init, since a page goes into Training and out
// of it any number of times (training-inline). Only the app changes it (7.1: Home's TRAINING, LEAVE
// TRAINING); the URL only seeds it at boot. Training's own options ({training: true}) are resolved by
// the authority's chunk (game/offline.js TRAINING), so the first load carries none of them.

/** What Home and the toast say when Training did not open (CONTRACT 9.12, 9.3): one line for both. */
export const TRAINING_FAILED = 'Training did not open. Try again.';

/**
 * @param {{offline?: boolean, map?: string|null, dummies?: number, moving?: boolean, hostile?: boolean, knife?: boolean}|null} [params]
 *   ctx.params: a `?offline=1…` deep link starts offline with the URL's options
 */
export function createSessionKind(params) {
  /** The offline match's options; null online. */
  let options = null;
  const session = {
    get kind() {
      return options ? 'offline' : 'online';
    },
    get offline() {
      return !!options;
    },
    get options() {
      return options;
    },
    /** @param {{training?: boolean, map?: string|null, dummies?: number, moving?: boolean, hostile?: boolean, knife?: boolean}} o */
    begin(o) {
      options = Object.freeze({ ...o });
    },
    end() {
      options = null;
    },
  };
  // A deep link's options are its URL's (map, dummies, moving, hostile, knife: offline.js reads them).
  if (params?.offline) session.begin(params);
  return session;
}
