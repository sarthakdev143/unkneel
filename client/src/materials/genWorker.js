// Texture generation off the main thread (CONTRACT 9.5): the material library hands this worker
// the surfaces and finish packs a warm-up needs and gets their bytes back, so the main thread can
// build the rest of the map meanwhile. The jobs are generate.js's, the ones the library runs
// itself when there is no worker, so the bytes are the same either way (tests/materials-worker).
//
// Request:  {seq, kind: 'surface', id, size, source: 'file'|'generic'} | {seq, kind: 'pack', name, size}
// Answer:   {seq, ok: true, result, ms} (the result's arrays transferred) | {seq, ok: false, error}

import { createFieldPool } from './texkit/index.js';
import { genericSurface } from './generic.js';
import { META_DEFAULTS, packJob, resultBuffers, surfaceDefFromModule, surfaceJob } from './generate.js';

/**
 * @param {{loaders: Record<string, () => Promise<any>>}} env the surface modules by './surfaces/<id>.js'
 * @returns {((req: any) => Promise<{result: any, ms: number}>) & {release: () => void, heldBytes: () => number}}
 */
export function createGenerator(env) {
  const pool = createFieldPool();
  /** @type {Map<string, Promise<any>>} */
  const fileDefs = new Map();
  const fileDef = (id) => {
    let p = fileDefs.get(id);
    if (!p) {
      const load = env.loaders[`./surfaces/${id}.js`];
      p = load ? load().then((mod) => surfaceDefFromModule(id, mod)) : Promise.reject(new Error(`no surfaces/${id}.js`));
      fileDefs.set(id, p);
    }
    return p;
  };
  async function generate(req) {
    let job;
    if (req.kind === 'surface') {
      // The library's own choice of definition: its file, or the generic generator (defOf).
      const def = req.source === 'file' ? await fileDef(req.id) : (() => {
        const g = genericSurface(req.id);
        return { ...g, meta: { ...META_DEFAULTS, ...g.meta } };
      })();
      job = surfaceJob(def, req.id, req.size, pool);
    } else if (req.kind === 'pack') {
      job = packJob(req.name, req.size, pool);
    } else throw new Error(`unknown request ${req.kind}`);
    job.finish();
    if (job.error) throw job.error;
    return { result: job.result, ms: job.ms };
  }
  /** Let go of the scratch fields (the main thread does the same when its scheduler is idle). */
  generate.release = () => pool.clear();
  generate.heldBytes = () => pool.bytes();
  return generate;
}

/**
 * The worker's message handler: one job at a time, in the order asked (the library awaits them in
 * that order), each answer posted with its arrays transferred; the scratch fields are let go once
 * nothing is queued, so an idle worker holds none (15 MB at 512 px, about 60 MB at 1024).
 * @param {ReturnType<typeof createGenerator>} generate
 * @param {(msg: any, transfer?: Transferable[]) => void} post
 */
export function createWorkerLoop(generate, post) {
  let chain = Promise.resolve();
  let queued = 0;
  /** The newest request received, and the newest a drop applies to (load-2: a cancelled world build's). */
  let lastSeq = 0;
  let droppedUpTo = 0;
  const onmessage = (e) => {
    const req = e.data;
    // {kind: 'ping'}: the main thread's watchdog asking whether the worker is alive (genClient.js). Answered
    // at once, ahead of the queue, and no job: it must take no place in it.
    if (req && req.kind === 'ping') {
      post({ pong: true });
      return;
    }
    // {kind: 'drop'}: every request received so far and not started is answered "dropped", unmade.
    if (req && req.kind === 'drop') {
      droppedUpTo = lastSeq;
      return;
    }
    if (req.seq > lastSeq) lastSeq = req.seq;
    queued++;
    chain = chain.then(async () => {
      if (req.seq <= droppedUpTo) {
        post({ seq: req.seq, ok: false, error: 'dropped' });
        if (--queued === 0) generate.release();
        return;
      }
      try {
        const { result, ms } = await generate(req);
        post({ seq: req.seq, ok: true, result, ms }, /** @type {any} */ (resultBuffers(result)));
      } catch (err) {
        post({ seq: req.seq, ok: false, error: String((err && err.message) || err) });
      }
      if (--queued === 0) generate.release();
    });
  };
  /** Resolves when everything asked so far is answered (tests). */
  onmessage.idle = () => chain;
  return onmessage;
}

const inWorker = typeof self !== 'undefined' && typeof (/** @type {any} */ (globalThis).WorkerGlobalScope) !== 'undefined' && self instanceof /** @type {any} */ (globalThis).WorkerGlobalScope;
if (inWorker) {
  /** @type {Record<string, () => Promise<any>>} */
  let loaders = {};
  try {
    loaders = import.meta.glob(['./surfaces/*.js', '!./surfaces/README-FORMAT.js']);
  } catch {
    loaders = {};
  }
  self.onmessage = createWorkerLoop(createGenerator({ loaders }), (msg, transfer) => self.postMessage(msg, /** @type {any} */ (transfer || [])));
}
