// ctx.session (CONTRACT 7.2): what kind of session the page runs now, online or offline (Training,
// and the `?offline=1` dev mode), and the offline match's options. The one source of truth for "is
// this Training": read at use time, never latched at init, since a page goes into Training and out
// of it any number of times (training-inline). Only the app changes it (7.1: Home's TRAINING, LEAVE
// TRAINING); the URL only seeds it at boot.

/** Training's range (Home's TRAINING, CONTRACT 9.3): the test range, five moving hostile targets, the knife targets. */
export const TRAINING = Object.freeze({ map: 'testrange', dummies: 5, moving: true, hostile: true, knife: true });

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
    /** @param {{map?: string|null, dummies?: number, moving?: boolean, hostile?: boolean, knife?: boolean}} o */
    begin(o) {
      options = Object.freeze({ map: o.map || null, dummies: o.dummies || 0, moving: !!o.moving, hostile: !!o.hostile, knife: !!o.knife });
    },
    end() {
      options = null;
    },
  };
  if (params?.offline) session.begin(params);
  return session;
}
