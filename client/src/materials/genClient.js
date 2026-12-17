// The main thread's side of genWorker.js: module workers (one, or two from four threads on: workerCount),
// made on first use, each request sent to the one with the fewest outstanding and matched to its answer by
// sequence number. No worker (Node, a browser without module workers, a worker that failed to start,
// died or went silent) means `available()` is false and the library generates on the main thread as it
// always could; one of two failing gives up both, and only for the warm-up that was running: the next
// one starts a worker again (a failure is not poison).

/**
 * While anything is asked, an answer must come at least this often (one texture is well under a
 * second even at 1024 px on an Intel HD 4000 laptop). A main thread busy enough can hold a finished
 * answer past this clock, so the clock's expiry only asks the workers for a word ({kind: 'ping'},
 * PROBE_MS) and gives up on one that cannot even answer that; any answer re-arms it.
 */
export const ANSWER_MS = 8000;

/** How long a worker has to answer the watchdog's ping before it is given up on. */
const PROBE_MS = 1000;

/**
 * Texture workers for a machine with `threads` hardware threads (navigator.hardwareConcurrency): two
 * from four on, else one (load-2: on a four-thread HD 4000 laptop the textures are the long pole of a
 * cold match load, and one worker gets a fraction of a core beside the main thread). Never more: each
 * holds its scratch fields while it works (15 MB at 512 px).
 * @param {number|undefined} threads
 */
export function workerCount(threads) {
  return Number.isFinite(threads) && /** @type {number} */ (threads) >= 4 ? 2 : 1;
}

/**
 * @param {{create?: () => Worker, report?: (source: string, err: unknown) => void, answerMs?: number, workers?: number}} [opts]
 *   workers: how many (default workerCount(navigator.hardwareConcurrency))
 */
export function createGenClient(opts = {}) {
  const count = Math.max(1, Math.min(2, opts.workers ?? workerCount(/** @type {any} */ (globalThis).navigator?.hardwareConcurrency)));
  /** @type {Worker[]} the workers, once started */
  let workers = [];
  /** Requests each worker has not answered yet (parallel to `workers`). */
  let outstanding = [];
  /** No worker to be had on this machine at all (no Worker, ?texworker=0, one that would not start): not
   * retried per texture. A worker that failed is not this (watchdog O4): the next warm-up starts one again. */
  let unusable = false;
  let seq = 0;
  let watchdog = 0;
  /** When a worker last said anything (a job answered or a ping); diagnostics only. */
  let lastAnswer = 0;
  const answerMs = opts.answerMs ?? ANSWER_MS;
  /** @type {Map<number, {resolve: (m: any) => void, reject: (e: Error) => void}>} */
  const waiting = new Map();

  function fail(err) {
    clearTimeout(watchdog);
    watchdog = 0;
    for (const w of waiting.values()) w.reject(err);
    waiting.clear();
    for (const w of workers) {
      try {
        w.terminate();
      } catch {
        // gone already
      }
    }
    workers = [];
    outstanding = [];
  }

  /** (Re)start the silence clock while anything is outstanding; stop it when nothing is. */
  function arm() {
    clearTimeout(watchdog);
    watchdog = 0;
    if (waiting.size === 0) return;
    watchdog = setTimeout(probe, answerMs);
  }

  /**
   * The silence clock ran out. A main thread busy enough can hold a finished answer, so the workers are
   * asked for a word first: any answer re-arms the clock, none within PROBE_MS gives up on them (O1).
   */
  function probe() {
    for (const w of workers) {
      try {
        w.postMessage({ kind: 'ping' });
      } catch {
        // gone: the second clock gives up on it
      }
    }
    watchdog = setTimeout(() => {
      opts.report?.(
        'materials: texture worker',
        new Error(
          `no answer for ${answerMs} ms, nor to a ping in ${PROBE_MS} ms (${waiting.size} outstanding, last answer ${Date.now() - lastAnswer} ms ago); textures are made on the main thread`,
        ),
      );
      fail(new Error('the texture worker went silent'));
    }, PROBE_MS);
  }

  /** @returns {boolean} whether the workers run */
  function start() {
    if (workers.length > 0) return true;
    // ?texworker=0: every texture made on the main thread (a dev switch, the A/B of tools/load-timing).
    if (/[?&]texworker=0(?:&|$)/.test(/** @type {any} */ (globalThis).location?.search || '')) unusable = true;
    if (unusable) return false;
    lastAnswer = Date.now();
    try {
      for (let i = 0; i < count; i++) {
        /** @type {Worker} */
        let worker;
        if (opts.create) worker = opts.create();
        else if (typeof Worker === 'undefined') throw new Error('no Worker here');
        else worker = new Worker(new URL('./genWorker.js', import.meta.url), { type: 'module' });
        const at = workers.length;
        workers.push(worker);
        outstanding.push(0);
        worker.onmessage = (e) => {
          const m = e.data;
          lastAnswer = Date.now();
          // The watchdog's ping, answered: the worker is alive, and takes no place in the accounting.
          if (m.pong) {
            arm();
            return;
          }
          if (outstanding[at] > 0) outstanding[at]--;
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
      }
    } catch {
      unusable = true;
      fail(new Error('no texture worker'));
      return false;
    }
    return true;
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
    available: () => start(),
    /**
     * @param {any} req without seq
     * @returns {Promise<{result: any, ms: number}>} rejects when the worker cannot do it (the caller generates itself)
     */
    request(req) {
      if (!start()) return Promise.reject(new Error('no texture worker'));
      // The worker with the fewest outstanding requests (the first on a tie).
      let at = 0;
      for (let i = 1; i < workers.length; i++) if (outstanding[i] < outstanding[at]) at = i;
      const w = workers[at];
      const id = ++seq;
      return new Promise((resolve, reject) => {
        const idle = waiting.size === 0;
        waiting.set(id, { resolve, reject });
        if (idle) arm();
        try {
          w.postMessage({ ...req, seq: id });
          outstanding[at]++;
        } catch (err) {
          waiting.delete(id);
          arm();
          reject(err);
        }
      });
    },
    /**
     * Drop what the workers hold and have not started (a world build that was cancelled, load-2): each is
     * answered "dropped" and its request rejects, so the next build's textures are not behind them.
     */
    drop() {
      for (const w of workers) {
        try {
          w.postMessage({ kind: 'drop' });
        } catch {
          // gone: fail() follows
        }
      }
    },
    dispose() {
      fail(new Error('disposed'));
    },
  };
  return client;
}
