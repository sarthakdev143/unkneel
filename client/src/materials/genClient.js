// The main thread's side of genWorker.js: one module worker, made on first use, with requests
// matched to answers by sequence number. No worker (Node, a browser without module workers, a
// worker that failed to start or died) means `available()` is false and the library generates on
// the main thread as it always could.

/** A worker that has not answered its first request by then is given up on (a blocked script, a CSP). */
const FIRST_ANSWER_MS = 8000;

/**
 * @param {{create?: () => Worker, report?: (source: string, err: unknown) => void}} [opts]
 */
export function createGenClient(opts = {}) {
  /** @type {Worker|null} */
  let worker = null;
  let broken = false;
  let answered = false;
  let seq = 0;
  let watchdog = 0;
  /** @type {Map<number, {resolve: (m: any) => void, reject: (e: Error) => void}>} */
  const waiting = new Map();

  function fail(err) {
    broken = true;
    clearTimeout(watchdog);
    for (const w of waiting.values()) w.reject(err);
    waiting.clear();
    try {
      worker?.terminate();
    } catch {
      // gone already
    }
    worker = null;
  }

  function start() {
    if (worker || broken) return worker;
    try {
      if (opts.create) worker = opts.create();
      else if (typeof Worker === 'undefined') throw new Error('no Worker here');
      else worker = new Worker(new URL('./genWorker.js', import.meta.url), { type: 'module' });
    } catch {
      broken = true;
      worker = null;
      return null;
    }
    worker.onmessage = (e) => {
      const m = e.data;
      answered = true;
      clearTimeout(watchdog);
      const w = waiting.get(m.seq);
      if (!w) return;
      waiting.delete(m.seq);
      if (m.ok) w.resolve(m);
      else w.reject(new Error(m.error));
    };
    worker.onerror = (e) => {
      e?.preventDefault?.();
      opts.report?.('materials: texture worker', new Error(e?.message || 'the worker failed'));
      fail(new Error('the texture worker failed'));
    };
    return worker;
  }

  return {
    available: () => !!start(),
    /**
     * @param {any} req without seq
     * @returns {Promise<{result: any, ms: number}>} rejects when the worker cannot do it (the caller generates itself)
     */
    request(req) {
      const w = start();
      if (!w) return Promise.reject(new Error('no texture worker'));
      const id = ++seq;
      return new Promise((resolve, reject) => {
        waiting.set(id, { resolve, reject });
        if (!answered && !watchdog) watchdog = setTimeout(() => !answered && fail(new Error('the texture worker never answered')), FIRST_ANSWER_MS);
        try {
          w.postMessage({ ...req, seq: id });
        } catch (err) {
          waiting.delete(id);
          reject(err);
        }
      });
    },
    dispose() {
      fail(new Error('disposed'));
      broken = false;
    },
  };
}
