// The New knife's choreography (knifeArc.js, a chunk imported as the page boots), armed here:
// fetched with a backing-off retry, and its parts made once it is in — the soft hit-stop (the
// swing's clock slows through the contact and eases back), the arc rest (the tail of the last
// attack) and the inertial blend of the hands across a cut. Until the chunk lands the knife
// slot draws the hold. No three.js: it runs under Node.

import { newKnife, setNewKnife } from '../core/knifeStyle.js';

/** A knife chunk that failed is fetched again after this long (ms), then after twice as long, up to KNIFE_RETRY_MAX. */
const KNIFE_RETRY_FIRST = 2000;
const KNIFE_RETRY_MAX = 30000;

/**
 * @param {{reportError?: (err: any) => void}} deps the viewmodel's error sink, called with the error (it reports as 'viewmodel')
 */
export function createKnifeLoader(deps) {
  /** The New knife's parts, made once its chunk is in; null before. */
  let arcParts = null;
  let arcLoading = null;
  /** The next try after a failed fetch of a knife chunk (ms), doubling up to KNIFE_RETRY_MAX. */
  let retryIn = KNIFE_RETRY_FIRST;
  let retryTimer = null;
  let disposed = false;

  /** Fetch a knife chunk not in yet; a failure is said and tried again in the background (backing off). */
  function fetchKnife(load, done) {
    return load().then(done, (err) => {
      deps?.reportError?.(err);
      if (!disposed && !retryTimer) {
        retryTimer = setTimeout(() => {
          retryTimer = null;
          loadKnives();
        }, retryIn);
        retryIn = Math.min(KNIFE_RETRY_MAX, retryIn * 2);
      }
    });
  }
  /**
   * Bring the knife's chunk in, fetched as the page boots (and again at a match start, a spawn,
   * or a retry, if one failed): the New knife (knifeArc.js). Resolves true once it is in.
   */
  function loadKnives() {
    if (newKnife()) return Promise.resolve(true);
    if (!arcLoading) {
      arcLoading = fetchKnife(
        () => import('./knifeArc.js'),
        (m) => setNewKnife(m),
      ).finally(() => {
        arcLoading = null;
      });
    }
    return arcLoading.then(() => !!newKnife());
  }

  return {
    /** Bring the New knife's chunk in (see loadKnives above). */
    load: loadKnives,
    /**
     * For the match load (app.js, the Deploying step): resolves true once the New knife is in, or
     * false after `maxMs` (the knife slot then draws the hold until the chunk lands).
     */
    whenReady(maxMs) {
      if (newKnife()) return Promise.resolve(true);
      return Promise.race([loadKnives(), new Promise((r) => setTimeout(() => r(!!newKnife()), maxMs))]);
    },
    /** The New knife's parts, made the first time they are needed once its chunk is in; null before. */
    arc() {
      const N = newKnife();
      if (N && !arcParts) arcParts = { soft: N.createSoftStop(), rest: N.createArcRest(), inertia: [N.createKnifeInertia(), N.createKnifeInertia()] };
      return N ? arcParts : null;
    },
    /** The parts made so far, or null before the chunk is in (the reset paths read them without arming). */
    cached: () => arcParts,
    /** The viewmodel disposed: no retry outlives it. */
    dispose() {
      disposed = true;
      if (retryTimer) clearTimeout(retryTimer);
      retryTimer = null;
    },
  };
}
