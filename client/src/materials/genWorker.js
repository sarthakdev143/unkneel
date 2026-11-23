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
 * @returns {(req: any) => Promise<{result: any, ms: number}>}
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
  return async function generate(req) {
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
  };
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
  const generate = createGenerator({ loaders });
  // One job at a time, in the order asked: the library awaits them in that order.
  let chain = Promise.resolve();
  self.onmessage = (e) => {
    const req = e.data;
    chain = chain.then(async () => {
      try {
        const { result, ms } = await generate(req);
        self.postMessage({ seq: req.seq, ok: true, result, ms }, /** @type {any} */ (resultBuffers(result)));
      } catch (err) {
        self.postMessage({ seq: req.seq, ok: false, error: String((err && err.message) || err) });
      }
    });
  };
}
