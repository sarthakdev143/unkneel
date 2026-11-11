// Cooperative job runner for texture generation. A job wraps a generator
// (function*) whose `yield`s are safe points; the runner steps it for a few
// milliseconds, then gives the frame back to the browser. The same job can be
// finished synchronously at any moment (a cold getMaterial() call), so the
// time-sliced path and the blocking path are one code path.

/** Work this long, then yield to the event loop (CONTRACT 9.5: never more than 12 ms). */
export const SLICE_MS = 6;

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/**
 * @template T
 * @param {string} label
 * @param {Generator<void, T>} iterator
 * @param {() => void} [afterStep] runs after every step (the toolkit's "forgot yield*" check)
 */
export function createJob(label, iterator, afterStep) {
  const job = {
    label,
    done: false,
    /** @type {T | undefined} */
    result: undefined,
    /** @type {unknown} */
    error: null,
    steps: 0,
    /** CPU time spent inside the generator, in ms. */
    ms: 0,
    /** Longest single step in ms (a step is the unit that cannot be interrupted). */
    longest: 0,
    step() {
      if (job.done) return;
      const t0 = now();
      try {
        const r = iterator.next();
        if (afterStep) afterStep();
        if (r.done) {
          job.done = true;
          job.result = r.value;
        }
      } catch (err) {
        job.done = true;
        job.error = err;
      }
      const dt = now() - t0;
      job.ms += dt;
      if (dt > job.longest) job.longest = dt;
      job.steps++;
    },
    /** Run to completion without yielding. */
    finish() {
      while (!job.done) job.step();
      return job;
    },
  };
  return job;
}

/** A macrotask hop that background tabs do not throttle (timers are clamped to 1 s there). */
function createYielder() {
  if (typeof window === 'undefined' || typeof MessageChannel === 'undefined') {
    return { hop: () => new Promise((resolve) => setTimeout(resolve, 0)), close() {} };
  }
  /** @type {MessageChannel | null} */
  let channel = null;
  /** @type {(() => void) | null} */
  let waiting = null;
  return {
    hop() {
      if (!channel) {
        channel = new MessageChannel();
        channel.port1.onmessage = () => {
          const fn = waiting;
          waiting = null;
          if (fn) fn();
        };
      }
      return new Promise((resolve) => {
        waiting = resolve;
        channel.port2.postMessage(0);
      });
    },
    close() {
      if (channel) {
        channel.port1.close();
        channel.port2.close();
        channel = null;
      }
    },
  };
}

/**
 * Runs jobs one after another, time-sliced.
 * @returns {{run: (job: ReturnType<typeof createJob>, onStep?: () => void) => Promise<void>, idle: () => boolean, dispose: () => void}}
 */
export function createScheduler() {
  const yielder = createYielder();
  let chain = Promise.resolve();
  let active = 0;

  async function drive(job, onStep) {
    while (!job.done) {
      const t0 = now();
      do {
        job.step();
      } while (!job.done && now() - t0 < SLICE_MS);
      if (onStep) onStep();
      if (!job.done) await yielder.hop();
    }
  }

  return {
    run(job, onStep) {
      active++;
      const p = chain
        .then(() => drive(job, onStep))
        .finally(() => {
          active--;
          if (active === 0) yielder.close();
        });
      chain = p.catch(() => {});
      return p;
    },
    idle: () => active === 0,
    dispose() {
      yielder.close();
    },
  };
}
