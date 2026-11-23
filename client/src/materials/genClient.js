// The main thread's side of genWorker.js: one module worker, made on first use, with requests
// matched to answers by sequence number. No worker (Node, a browser without module workers, a
// worker that failed to start, died or went silent) means `available()` is false and the library
// generates on the main thread as it always could.

/**
 * While anything is asked, an answer must come at least this often (one texture is well under a
 * second even at 1024 px on an Intel HD 4000 laptop): a worker silent for longer (a blocked
 * script, a CSP, a worker that died without an error event) is given up on, and everything it
 * held is made on the main thread instead.
 */
export const ANSWER_MS = 8000;

/**
 * @param {{create?: () => Worker, report?: (source: string, err: unknown) => void, answerMs?: number}} [opts]
 */
export function createGenClient(opts = {}) {
  /** @type {Worker|null} */
  let worker = null;
  let broken = false;
  let seq = 0;
  let watchdog = 0;
  const answerMs = opts.answerMs ?? ANSWER_MS;
  /** @type {Map<number, {resolve: (m: any) => void, reject: (e: Error) => void}>} */
  const waiting = new Map();

  function fail(err) {
    broken = true;
    clearTimeout(watchdog);
    watchdog = 0;
    for (const w of waiting.values()) w.reject(err);
    waiting.clear();
    try {
      worker?.terminate();
    } catch {
      // gone already
    }
    worker = null;
  }

  /** (Re)start the silence clock while anything is outstanding; stop it when nothing is. */
  function arm() {
    clearTimeout(watchdog);
    watchdog = 0;
    if (waiting.size === 0) return;
    watchdog = setTimeout(() => {
      opts.report?.('materials: texture worker', new Error(`no answer for ${answerMs} ms; textures are made on the main thread`));
      fail(new Error('the texture worker went silent'));
    }, answerMs);
  }

  function start() {
    if (worker || broken) return worker;
    // ?texworker=0: every texture made on the main thread (a dev switch, the A/B of tools/load-timing).
    if (/[?&]texworker=0(?:&|$)/.test(/** @type {any} */ (globalThis).location?.search || '')) broken = true;
    if (broken) return null;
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
      const w = waiting.get(m.seq);
      if (w) {
        waiting.delete(m.seq);
        if (m.ok) w.resolve(m);
        else w.reject(new Error(m.error));
      }
      arm();
    };
    worker.onerror = (e) => {
      e?.preventDefault?.();
      opts.report?.('materials: texture worker', new Error(e?.message || 'the worker failed'));
      fail(new Error('the texture worker failed'));
    };
    return worker;
  }

  /**
   * Hand a stale record of a store (library.js, finishes.js) to the worker. Its `job` stands for
   * the worker's until the answer comes; a cold getMaterial meanwhile makes the textures itself, and
   * the answer is then dropped.
   * @returns {Promise<boolean>|null} true once the worker's textures are in; false when it could not
   *   make them (the caller does); null when there was nothing to send
   */
  function send(store, rec) {
    // Already with the worker (another warm-up asked first): wait for the same answer.
    if (rec.job?.remote) return rec.job.promise;
    const ask = store.workerRequest(rec);
    if (!ask) return null;
    /** @type {any} */
    const job = { label: `remote:${rec.id || rec.name}`, remote: true, done: false, result: undefined, error: null, steps: 0, ms: 0, longest: 0, def: ask.def, promise: null };
    rec.job = job;
    job.promise = client.request(ask.req).then(
      (answer) => {
        if (rec.job !== job) return true; // made here meanwhile
        job.done = true;
        job.result = answer.result;
        job.ms = answer.ms;
        store.complete(rec, job);
        return true;
      },
      () => {
        if (rec.job === job) rec.job = null;
        return false;
      },
    );
    return job.promise;
  }

  const client = {
    send,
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
        const idle = waiting.size === 0;
        waiting.set(id, { resolve, reject });
        if (idle) arm();
        try {
          w.postMessage({ ...req, seq: id });
        } catch (err) {
          waiting.delete(id);
          arm();
          reject(err);
        }
      });
    },
    dispose() {
      fail(new Error('disposed'));
      broken = false;
    },
  };
  return client;
}
