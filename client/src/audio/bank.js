// The sound bank: the catalogue plus a cache of rendered sounds. Sounds are
// synthesised lazily: a Web Worker renders the whole catalogue in priority
// order in the background, from the first user gesture on, muted or not (it
// needs neither the main thread nor a running context); a light sound that
// is needed before the worker got to it is rendered on the spot; a heavy one
// (a gunshot, an explosion, seconds of audio) is never rendered inside a
// frame, its first use is simply skipped. Without a worker (old browser,
// blocked, Node) the same queue runs on the main thread in small time
// slices, and only once sound is actually wanted.

import { buildCatalogue } from './synth/catalogue.js';
import { CATEGORY, FALL_STEPS, FALL_STEP_DB } from './mix.js';

/**
 * @typedef {Object} SoundRecord
 * @property {string} id
 * @property {number} index       catalogue index
 * @property {import('./mix.js').Category} cat
 * @property {string} catName
 * @property {number} variants
 * @property {boolean} heavy
 * @property {(variant: number) => import('./synth/dsp.js').Rendered} render
 * @property {Array<import('./synth/dsp.js').Rendered|null>} data   rendered samples waiting to become buffers
 * @property {Array<AudioBuffer|null>} buffers
 * @property {Array<Float32Array|null>} fall   per variant: its fall table (mix.js heardSeconds), filled with the buffer
 * @property {number} last        variant played last (never repeated back to back)
 * @property {boolean} asked      a play already found it missing and moved it to the front of the queue
 * @property {boolean} deferred   a recorded sound is on its way (samples.js): only the first variant of its recipe is rendered meanwhile
 * @property {boolean} sampled    its variants are recorded files, installed by samples.js
 */

/**
 * For each of FALL_STEPS thresholds FALL_STEP_DB apart (from full scale
 * down), the time after which the sound never rises above it again.
 * @param {import('./synth/dsp.js').Rendered} d
 */
function fallTimes(d) {
  const out = new Float32Array(FALL_STEPS);
  const n = d.channels[0].length;
  let k = FALL_STEPS - 1;
  let thr = Math.pow(10, (-FALL_STEP_DB * k) / 20);
  for (let i = n - 1; i >= 0 && k >= 0; i--) {
    let a = 0;
    for (let c = 0; c < d.channels.length; c++) {
      const v = d.channels[c][i];
      if (v > a) a = v;
      else if (-v > a) a = -v;
    }
    while (k >= 0 && a > thr) {
      out[k] = (i + 1) / d.sampleRate;
      k--;
      thr = Math.pow(10, (-FALL_STEP_DB * k) / 20);
    }
  }
  return out;
}

/**
 * A worker that has not said it started by then (bankWorker.js says so the moment it is first asked) is
 * given up on. One that has started is kept however slow its sounds are (a loaded laptop): the main
 * thread would synthesise them a whole sound per slice, 1-2.6 s frames on Home. A blocked module or a
 * CSP fails at once (onerror, a throwing constructor): this only catches a silent one, so it is long;
 * a loaded Intel HD 4000 laptop's worker took 2.9-3.2 s to start, and one never did within 5 s (home-smooth).
 */
export const WORKER_START_MS = 15000;
/**
 * Until then, a worker that has not started by this (main's old watchdog) leaves only the sounds somebody
 * waits for (the menu's music and ambience, a heavy sound asked to play) to be made here meanwhile, a sound a
 * slice: nothing waits longer than it did, and the rest of the catalogue stays the worker's (home-smooth review).
 */
export const WORKER_ASSIST_MS = 5000;

/** Sounds the first screens need, most urgent first; the rest follow in catalogue order. */
const FIRST = ['ui:', 'music:menu', 'amb:', 'hit:', 'sting:countdown', 'sting:match_start', 'step:', 'shot:', 'impact:', 'crack', 'whizz', 'distant:'];

/** The fall table of an AudioBuffer (or anything with `numberOfChannels` and `getChannelData`). */
function fallOfBuffer(buf) {
  const channels = [];
  for (let c = 0; c < buf.numberOfChannels; c++) channels.push(buf.getChannelData(c));
  return fallTimes({ channels, sampleRate: buf.sampleRate });
}

/**
 * @param {{useWorker?: boolean, onError?: (err: any) => void, deferred?: Iterable<string>, workerStartMs?: number}} [opts]
 *   `deferred`: ids whose recorded files samples.js is loading; only the first variant of their
 *   recipes is rendered in the background (so they play meanwhile), the rest once `release(id)` says
 *   the files failed.
 */
export function createBank(opts = {}) {
  const onError = opts.onError || (() => {});
  const deferredIds = new Set(opts.deferred || []);
  /** @type {SoundRecord[]} */
  const records = buildCatalogue().map((e, index) => ({
    id: e.id,
    index,
    cat: CATEGORY[e.cat] || CATEGORY.foley,
    catName: e.cat,
    variants: e.variants,
    heavy: e.heavy,
    render: e.render,
    data: new Array(e.variants).fill(null),
    buffers: new Array(e.variants).fill(null),
    fall: new Array(e.variants).fill(null),
    last: -1,
    asked: false,
    deferred: deferredIds.has(e.id),
    sampled: false,
  }));
  /** @type {Map<string, SoundRecord>} */
  const byId = new Map(records.map((r) => [r.id, r]));
  /** @type {Map<string, Array<() => void>>} */
  const waiting = new Map();
  /** @type {Array<[number, number]>} */
  let pending = [];
  /** @type {Worker|null} */
  let worker = null;
  let workerAlive = false;
  let watchdog = 0;
  /** The worker is late (WORKER_ASSIST_MS): sounds somebody waits for are made here meanwhile. */
  let assist = false;
  /** When the worker was made, and how long it took to say it started (stats: the watchdog's margin). */
  let workerMadeAt = 0;
  let startedMs = null;
  let sliceTimer = 0;
  let disposed = false;
  let warmStarted = false;
  /** May the queue run on the main thread when there is no worker? (not while muted) */
  let mainThread = false;

  function store(rec, variant, rendered) {
    // a recorded sound has replaced the recipe: a late render of it is not needed
    if (rec.sampled || rec.buffers[variant] || rec.data[variant]) return;
    rec.data[variant] = rendered;
    const list = waiting.get(rec.id);
    if (list) {
      waiting.delete(rec.id);
      for (const fn of list) {
        try {
          fn();
        } catch (err) {
          onError(err);
        }
      }
    }
  }

  function has(rec, variant) {
    return !!(rec.buffers[variant] || rec.data[variant]);
  }

  /** Render one variant now, on this thread. */
  function renderNow(rec, variant) {
    if (!has(rec, variant)) store(rec, variant, rec.render(variant));
    return rec.data[variant];
  }

  // ------------------------------------------------ background rendering --
  /** Made here now: everything without a worker; with a late one, only what somebody waits for. */
  const wanted = ([i]) => !worker || records[i].asked || waiting.has(records[i].id);
  function slice() {
    sliceTimer = 0;
    if (disposed || (worker && !assist)) return;
    const t0 = performance.now();
    while (performance.now() - t0 < 4) {
      const k = pending.findIndex(wanted);
      if (k < 0) break;
      const [index, variant] = pending.splice(k, 1)[0];
      const rec = records[index];
      if (has(rec, variant)) continue;
      try {
        renderNow(rec, variant);
      } catch (err) {
        onError(err);
      }
    }
    if (pending.some(wanted)) sliceTimer = setTimeout(slice, 14);
  }

  /** Without a worker, and once allowed, work through the queue in slices. */
  function kick() {
    if ((!worker || assist) && mainThread && !sliceTimer && !disposed && pending.length > 0) sliceTimer = setTimeout(slice, 0);
  }

  function fallBack() {
    if (worker) {
      try {
        worker.terminate();
      } catch {
        // already gone
      }
    }
    worker = null;
    workerAlive = false;
    clearTimeout(watchdog);
    pending = pending.filter(([i, v]) => !has(records[i], v));
    kick();
  }

  function startWorker() {
    if (opts.useWorker === false || typeof Worker === 'undefined') return false;
    try {
      worker = new Worker(new URL('./bankWorker.js', import.meta.url), { type: 'module' });
    } catch {
      worker = null;
      return false;
    }
    workerMadeAt = performance.now();
    worker.onmessage = (e) => {
      const m = e.data;
      workerAlive = true;
      clearTimeout(watchdog);
      assist = false;
      // Running: its sounds follow, however long the first takes.
      if (m && m.started) {
        startedMs = Math.round(performance.now() - workerMadeAt);
        return;
      }
      const rec = records[m.index];
      if (!rec) return;
      if (m.error) onError(new Error(`audio worker: ${rec.id}: ${m.error}`));
      else store(rec, m.variant, { sampleRate: m.sampleRate, channels: m.channels, loop: m.loop });
    };
    worker.onerror = (e) => {
      e.preventDefault?.();
      fallBack();
    };
    // A worker that never starts (blocked module, CSP) must not leave the game silent.
    // Late (WORKER_ASSIST_MS): what somebody waits for is made here meanwhile; still silent, given up on.
    const startMs = opts.workerStartMs ?? WORKER_START_MS;
    const assistMs = Math.min(startMs, opts.workerAssistMs ?? WORKER_ASSIST_MS);
    watchdog = setTimeout(() => {
      assist = true;
      kick();
      watchdog = setTimeout(() => {
        if (!workerAlive) fallBack();
      }, startMs - assistMs);
    }, assistMs);
    return true;
  }

  function enqueue(jobs, urgent) {
    // a deferred id still gets its first variant (it plays until its file is decoded), not the siblings
    const fresh = jobs.filter(([i, v]) => !has(records[i], v) && !records[i].sampled && !(records[i].deferred && v > 0));
    if (fresh.length === 0) return;
    if (worker) {
      worker.postMessage({ type: 'render', jobs: fresh });
      if (!workerAlive) pending = urgent ? fresh.concat(pending) : pending.concat(fresh);
      return;
    }
    pending = urgent ? fresh.concat(pending) : pending.concat(fresh);
    kick();
  }

  return {
    records,
    /** @param {string} id @returns {SoundRecord|undefined} */
    get: (id) => byId.get(id),
    ids: () => records.map((r) => r.id),

    /**
     * Start rendering the whole catalogue in the background (idempotent).
     * Call it on the first gesture: a worker starts at once. `mainThread`
     * says whether the queue may also run on this thread when no worker is
     * available: pass false while muted, call again with true when sound is
     * wanted.
     * @param {boolean} [onMainThread]
     */
    warm(onMainThread = true) {
      if (disposed) return;
      if (onMainThread) mainThread = true;
      if (warmStarted) {
        kick();
        return;
      }
      warmStarted = true;
      const rank = (id) => {
        const i = FIRST.findIndex((p) => id.startsWith(p));
        return i < 0 ? FIRST.length : i;
      };
      const order = records.slice().sort((a, b) => rank(a.id) - rank(b.id) || a.index - b.index);
      const jobs = [];
      // variant 0 of everything first, then the siblings
      for (const r of order) jobs.push([r.index, 0]);
      for (const r of order) for (let v = 1; v < r.variants; v++) jobs.push([r.index, v]);
      startWorker();
      enqueue(jobs, false);
    },

    /** Ask for these ids ahead of everything else (a map's ambience, a loadout's weapons). */
    prioritise(ids) {
      if (!warmStarted) return;
      const jobs = [];
      for (const id of ids) {
        const r = byId.get(id);
        if (r) for (let v = 0; v < r.variants; v++) jobs.push([r.index, v]);
      }
      enqueue(jobs, true);
    },

    /** Run `fn` once any variant of `id` exists (at once if it already does). */
    whenReady(id, fn) {
      const r = byId.get(id);
      if (!r) return;
      for (let v = 0; v < r.variants; v++) {
        if (has(r, v)) {
          fn();
          return;
        }
      }
      const list = waiting.get(id);
      if (list) list.push(fn);
      else waiting.set(id, [fn]);
      this.prioritise([id]);
    },

    /**
     * The AudioBuffer of one variant, or null when it is not available yet
     * (a heavy sound still being rendered).
     * @param {SoundRecord} rec @param {number} variant @param {BaseAudioContext} ac
     * @param {boolean} [force] render even a heavy sound now (offline harness)
     */
    buffer(rec, variant, ac, force = false) {
      const have = rec.buffers[variant];
      if (have) return have;
      let d = rec.data[variant];
      if (!d) {
        if (rec.heavy && !force) {
          // Somebody wants to hear it: move it to the front of the queue, and
          // if there is no worker let the queue run here in slices, whether
          // or not warm() was ever called (a bank in a harness or a test).
          if (!rec.asked) {
            rec.asked = true;
            const jobs = [];
            for (let v = 0; v < rec.variants; v++) jobs.push([rec.index, v]);
            enqueue(jobs, true);
          }
          if (!worker || assist) {
            mainThread = true;
            kick();
          }
          return null;
        }
        try {
          d = renderNow(rec, variant);
        } catch (err) {
          onError(err);
          return null;
        }
      }
      const buf = ac.createBuffer(d.channels.length, d.channels[0].length, d.sampleRate);
      for (let c = 0; c < d.channels.length; c++) buf.copyToChannel(d.channels[c], c);
      rec.buffers[variant] = buf;
      if (!d.loop) rec.fall[variant] = fallTimes(d);
      rec.data[variant] = null;
      return buf;
    },

    /**
     * A recorded sound takes over an id (samples.js): its decoded files become the variants, in
     * place of whatever the recipe rendered. Callers waiting for the id are told.
     * @param {string} id @param {AudioBuffer[]} buffers
     */
    install(id, buffers) {
      const rec = byId.get(id);
      if (!rec || !buffers || buffers.length === 0 || disposed) return false;
      rec.sampled = true;
      rec.deferred = false;
      rec.variants = buffers.length;
      rec.buffers = buffers.slice();
      rec.data = new Array(buffers.length).fill(null);
      rec.fall = buffers.map((b) => fallOfBuffer(b));
      rec.last = -1;
      const list = waiting.get(id);
      if (list) {
        waiting.delete(id);
        for (const fn of list) {
          try {
            fn();
          } catch (err) {
            onError(err);
          }
        }
      }
      return true;
    },

    /** The recorded files of `id` could not be had: its recipe is rendered after all. */
    release(id) {
      const rec = byId.get(id);
      if (!rec || !rec.deferred) return;
      rec.deferred = false;
      // the siblings its first render left out: queued now if anything has asked for this id
      if (!warmStarted && !rec.asked) return;
      const jobs = [];
      for (let v = 0; v < rec.variants; v++) jobs.push([rec.index, v]);
      enqueue(jobs, true);
    },

    /** Any variant that is ready right now, else -1. */
    readyVariant(rec) {
      for (let v = 0; v < rec.variants; v++) if (has(rec, v)) return v;
      return -1;
    },

    /**
     * Choose a variant for the next play: random, never the one played last (unless it is the
     * only one ready), preferring variants that are already rendered.
     * @param {SoundRecord} rec @param {number} r uniform random 0..1
     */
    pickVariant(rec, r) {
      const n = rec.variants;
      if (n <= 1) return 0;
      let v = Math.floor(r * (n - 1));
      if (v >= rec.last && rec.last >= 0) v++;
      if (v >= n) v = n - 1;
      if (!has(rec, v)) {
        for (let k = 1; k < n; k++) {
          const alt = (v + k) % n;
          if (has(rec, alt) && (alt !== rec.last || n === 1)) {
            v = alt;
            break;
          }
        }
        // only the variant played last is ready (a recipe's first variant while its file loads):
        // a repeat is better than silence
        if (!has(rec, v) && rec.last >= 0 && has(rec, rec.last)) v = rec.last;
      }
      rec.last = v;
      return v;
    },

    /** Rendered samples of one variant (viewer preview, dev harness, tests). */
    renderData(id, variant = 0) {
      const r = byId.get(id);
      return r ? r.render(Math.min(variant, r.variants - 1)) : null;
    },

    stats() {
      let ready = 0;
      let total = 0;
      for (const r of records) {
        for (let v = 0; v < r.variants; v++) {
          total++;
          if (has(r, v)) ready++;
        }
      }
      return { ready, total, worker: !!worker && workerAlive, startedMs };
    },

    dispose() {
      disposed = true;
      clearTimeout(watchdog);
      clearTimeout(sliceTimer);
      if (worker) worker.terminate();
      worker = null;
      waiting.clear();
      pending = [];
      for (const r of records) {
        r.data.fill(null);
        r.buffers.fill(null);
      }
    },
  };
}
