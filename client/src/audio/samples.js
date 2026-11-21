// Recorded sounds (CONTRACT 9.11): the catalogue ids listed in sampleFiles.js are played from
// recorded, processed files in client/public/audio/ instead of their synthesised recipes. Each
// id's files are fetched and decoded (decodeAudioData decodes off the main thread) and installed
// into the sound bank as that id's variants; the synthesised recipe stays as the fallback, used
// only when a file can neither be fetched nor decoded. The interface, hit and stinger sounds load
// at the first gesture; the guns load when a match starts loading, the player's loadout first,
// so nothing is fetched or decoded during play.

import { SAMPLE_FILES } from './sampleFiles.js';

/** Opus in WebM where the browser plays it, else the MP3 copy. */
export const SAMPLE_FORMATS = Object.freeze(['webm', 'mp3']);
/**
 * Files are built with 3 ms of silence before their attack (the codecs' pre-echo goes there);
 * a decoder's priming silence beyond this (MP3: 20 ms or more) is cut.
 */
export const LEAD_TRIM_SECONDS = 0.01;
const SILENT = 0.003; // -50 dBFS

/** Ids that every screen may need: the interface, the hit feedback and the stingers. */
export function frontSampleIds(table = SAMPLE_FILES) {
  return Object.keys(table).filter((id) => !id.startsWith('shot:'));
}

/** The guns, the given weapons first. */
export function gunSampleIds(first = [], table = SAMPLE_FILES) {
  const all = Object.keys(table).filter((id) => id.startsWith('shot:'));
  const lead = first.map((w) => `shot:${w}`).filter((id) => all.includes(id));
  return [...lead, ...all.filter((id) => !lead.includes(id))];
}

/**
 * Which format to fetch.
 * @param {((type: string) => string)|null} canPlayType  e.g. `(t) => new Audio().canPlayType(t)`
 */
export function pickFormat(canPlayType) {
  try {
    if (canPlayType && /probably|maybe/.test(canPlayType('audio/webm; codecs="opus"'))) return 'webm';
  } catch {
    // no media element: MP3 is the safe guess
  }
  return 'mp3';
}

/** decodeAudioData in its promise form, with the callback form of older Safari as a fallback. */
function decodeWith(ac, data) {
  return new Promise((resolve, reject) => {
    try {
      const p = ac.decodeAudioData(data, resolve, reject);
      if (p && typeof p.then === 'function') p.then(resolve, reject);
    } catch (err) {
      reject(err);
    }
  });
}

/**
 * Drop the leading silence a decoder adds (MP3 priming): the buffer starts 1 ms before the first
 * sample above -50 dBFS when that is later than LEAD_TRIM_SECONDS.
 * @param {BaseAudioContext} ac @param {AudioBuffer} buf
 */
export function trimLead(ac, buf) {
  const n = buf.length;
  const chans = [];
  for (let c = 0; c < buf.numberOfChannels; c++) chans.push(buf.getChannelData(c));
  let first = n;
  for (const ch of chans) {
    for (let i = 0; i < Math.min(first, n); i++) {
      if (ch[i] > SILENT || ch[i] < -SILENT) {
        first = i;
        break;
      }
    }
  }
  const from = first - Math.round(0.001 * buf.sampleRate);
  if (first >= n || first <= Math.round(LEAD_TRIM_SECONDS * buf.sampleRate)) return buf;
  const out = ac.createBuffer(chans.length, n - from, buf.sampleRate);
  for (let c = 0; c < chans.length; c++) out.copyToChannel(chans[c].subarray(from), c);
  return out;
}

/**
 * @param {{
 *   ac: BaseAudioContext,
 *   bank: ReturnType<typeof import('./bank.js').createBank>,
 *   table?: Record<string, {files: readonly string[], v: string}>,
 *   base?: string,
 *   fetchImpl?: (url: string) => Promise<any>,
 *   canPlayType?: ((type: string) => string)|null,
 *   onError?: (err: any) => void,
 * }} deps
 */
export function createSamples(deps) {
  const { ac, bank } = deps;
  const table = deps.table || SAMPLE_FILES;
  const base = deps.base ?? 'audio/';
  const doFetch = deps.fetchImpl || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
  const onError = deps.onError || (() => {});
  const first = pickFormat(deps.canPlayType ?? null);
  const formats = first === 'webm' ? SAMPLE_FORMATS : ['mp3'];
  /** @type {Map<string, Promise<boolean>>} */
  const jobs = new Map();
  /** @type {Map<string, 'loading'|'ready'|'failed'>} */
  const state = new Map();
  let disposed = false;

  async function fetchDecode(file, ext, v) {
    const res = await doFetch(`${base}${file}.${ext}?v=${v}`);
    if (!res || !res.ok) throw new Error(`audio file ${file}.${ext}: HTTP ${res ? res.status : 'none'}`);
    const data = await res.arrayBuffer();
    return trimLead(ac, await decodeWith(ac, data));
  }

  async function loadOne(id) {
    const entry = table[id];
    if (!entry || !doFetch) return false;
    state.set(id, 'loading');
    for (const ext of formats) {
      try {
        const buffers = [];
        // one file after another: a burst of parallel decodes would compete with the page
        for (const f of entry.files) buffers.push(await fetchDecode(f, ext, entry.v));
        if (disposed) return false;
        bank.install(id, buffers);
        state.set(id, 'ready');
        return true;
      } catch (err) {
        if (disposed) return false;
        if (ext === formats[formats.length - 1]) onError(err);
      }
    }
    // neither format: the synthesised recipe takes over for good
    state.set(id, 'failed');
    bank.release(id);
    return false;
  }

  return {
    format: first,
    /**
     * Load these ids (in order, one at a time), once each. Resolves when all have settled.
     * @param {string[]} ids
     */
    load(ids) {
      const list = ids.filter((id) => table[id]);
      let chain = Promise.resolve(true);
      const mine = [];
      for (const id of list) {
        if (!jobs.has(id)) {
          const job = chain.then(() => (disposed ? false : loadOne(id)));
          jobs.set(id, job);
          chain = job.catch(() => false);
        }
        mine.push(jobs.get(id));
      }
      return Promise.all(mine).then(() => undefined);
    },
    /** 'loading' | 'ready' | 'failed' | undefined (never asked for). */
    state: (id) => state.get(id),
    stats() {
      const out = { ready: 0, loading: 0, failed: 0, total: Object.keys(table).length, format: first };
      for (const s of state.values()) out[s]++;
      return out;
    },
    dispose() {
      disposed = true;
    },
  };
}
