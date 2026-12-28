// Recorded sounds (CONTRACT 9.11): the catalogue ids listed in sampleFiles.js are played from
// recorded, processed files in client/public/audio/ instead of their synthesised recipes. Each
// id's files are fetched and decoded (decodeAudioData decodes off the main thread) and installed
// into the sound bank as that id's variants. Until then the synthesised recipe plays (its first
// variant at least: a gun is never silent), and for good when a file can neither be fetched nor
// decoded in time; an id of recordedOnly.js plays nothing instead. Everything starts loading at the
// first gesture, or when the menu has been idle a few seconds: the player's loadout guns first, then
// the interface, hits and stingers, then the other guns, then the world's sounds of a fight, a few
// ids at a time, each request with a timeout; a match load moves the guns to the front of whatever
// is still waiting, and a loaded map adds the sounds of its place (its beds, emitters and far
// one-shots) at the end.

import { SAMPLE_FILES } from './sampleFiles.js';
import { AFTER_GUNS, PER_MAP, FOREGROUND_LATER } from './recordedOnly.js';
import { footstepClass, handlingFamily, reloadTimeline } from './mix.js';
import { WEAPONS } from '../../../shared/weapons.js';

/**
 * Opus in WebM where the browser plays it, else the MP3 copy. An entry may narrow this with its
 * own `formats` (the voice lines ship MP3 only: fetchId intersects the two, so a browser without
 * WebM is unaffected and a WebM browser never asks for a file that does not exist).
 */
const SAMPLE_FORMATS = Object.freeze(['webm', 'mp3']);
/**
 * Files are built with 3 ms of silence before their attack (the codecs' pre-echo goes there);
 * a decoder's priming silence beyond this (MP3: 20 ms or more) is cut.
 */
export const LEAD_TRIM_SECONDS = 0.01;
const SILENT = 0.003; // -50 dBFS

/** Ids loaded at once (each id's files together). */
export const LOAD_CONCURRENCY = 3;
/**
 * How long a request (fetch, body and decode) holds its place among the LOAD_CONCURRENCY at most.
 * After it the next id starts, but the late one is never abandoned: its file is installed, and plays,
 * the moment it lands (a sound is its recording or silence: there is nothing to fall back to).
 */
export const REQUEST_TIMEOUT_MS = 8000;
/** The same for a critical id (`load(ids, {critical: true})`: the loadout's shots, the hit feedback, the map's footsteps while a match loads). */
const CRITICAL_TIMEOUT_MS = 30000;
/** Requests in flight at most, late ones included (a slow network keeps them all coming). */
const MAX_IN_FLIGHT = 12;
/** A request still unanswered after this is aborted and counts as failed (a dead connection). */
const GIVE_UP_MS = 90000;
/** A failed id (an HTTP or network error, or given up) is asked for again after this, MAX_ATTEMPTS in all; a later load() asks too. */
const RETRY_MS = 4000;
export const MAX_ATTEMPTS = 3;

const LATER = new Set(AFTER_GUNS);

/** Ids that every screen may need: the interface, the hit feedback and the stingers. */
export function frontSampleIds(table = SAMPLE_FILES) {
  return Object.keys(table).filter((id) => !id.startsWith('shot:') && !LATER.has(id) && !PER_MAP.has(id));
}

/** The world's sounds of a fight (recordedOnly.js AFTER_GUNS) that have files, in that order. */
export function afterGunSampleIds(table = SAMPLE_FILES) {
  return AFTER_GUNS.filter((id) => table[id]);
}

/** What a loaded map wants of the per-map ids (scene.js wantedIds) that has files, each once. */
export function mapSampleIds(wanted, table = SAMPLE_FILES) {
  return [...new Set(wanted)].filter((id) => table[id]);
}

/** The guns, the given weapons first. */
export function gunSampleIds(first = [], table = SAMPLE_FILES) {
  const all = Object.keys(table).filter((id) => id.startsWith('shot:'));
  const lead = first.map((w) => `shot:${w}`).filter((id) => all.includes(id));
  return [...lead, ...all.filter((id) => !lead.includes(id))];
}

/**
 * The foley a match needs from its first second, asked for while it loads (ahead of the hold on the
 * rest of the foley): the steps and landings of every footstep class its map is built of (its
 * solids' surfaces), the spawn, the jump, the vault, the slide and the kit, the knife's draw, and the
 * handling of the loadout's guns (draw, dry fire, the manual cycle, every reload step). Only ids with files.
 * @param {{solids?: ArrayLike<{surface: string}>}|null} mapDef @param {string[]} loadout weapon ids
 * @param {Record<string, any>} [table]
 */
export function matchFoleyIds(mapDef, loadout = [], table = SAMPLE_FILES) {
  const ids = [];
  const classes = new Set();
  const solids = mapDef && mapDef.solids ? mapDef.solids : [];
  for (let i = 0; i < solids.length; i++) classes.add(footstepClass(solids[i].surface));
  for (const c of classes) ids.push(`step:${c}`);
  for (const c of classes) ids.push(`land:${c}`);
  ids.push('respawn', 'jump', 'vault', 'slide', 'gear', 'ammo:land', 'holster', 'ads:in', 'ads:out', 'knife:draw');
  for (const w of loadout) {
    const def = WEAPONS[w];
    if (!def) continue;
    const fam = handlingFamily(def);
    ids.push(`draw:${fam}`, `dry:${fam}`);
    if (def.cycleTime > 0) ids.push(`cycle:${def.action}`);
    for (const empty of [false, true]) for (const c of reloadTimeline(def, empty)) ids.push(c.id);
  }
  return [...new Set(ids)].filter((id) => table[id]);
}

/**
 * Everything but the per-map ids, in loading order: the loadout's guns, then the front ids, then the
 * other guns, then the world's sounds of a fight. The place (PER_MAP) loads with its map.
 */
export function sampleOrder(loadout = [], table = SAMPLE_FILES) {
  const guns = gunSampleIds(loadout, table);
  const own = loadout.map((w) => `shot:${w}`).filter((id) => guns.includes(id));
  return [...own, ...frontSampleIds(table), ...guns.filter((id) => !own.includes(id)), ...afterGunSampleIds(table)];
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
 * sample above -50 dBFS when that is later than LEAD_TRIM_SECONDS. A file whose own content starts
 * `lead` seconds in (a reload sound whose first stroke comes after silence, so its hit lands on its
 * beat: the table's `leads`) keeps that much silence: only what the decoder added beyond it is cut.
 * @param {BaseAudioContext} ac @param {AudioBuffer} buf @param {number} [lead]
 */
export function trimLead(ac, buf, lead = 0) {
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
  const keep = Math.max(Math.round(0.001 * buf.sampleRate), Math.round(lead * buf.sampleRate));
  const from = first - keep;
  if (first >= n || first <= Math.round((LEAD_TRIM_SECONDS + lead) * buf.sampleRate)) return buf;
  const out = ac.createBuffer(chans.length, n - from, buf.sampleRate);
  for (let c = 0; c < chans.length; c++) out.copyToChannel(chans[c].subarray(from), c);
  return out;
}

/**
 * @param {{
 *   ac: BaseAudioContext,
 *   bank: ReturnType<typeof import('./bank.js').createBank>,
 *   table?: Record<string, {files: readonly string[], v: string, formats?: readonly string[], loop?: readonly number[], loops?: readonly (readonly number[])[]}>,
 *   base?: string,
 *   fetchImpl?: (url: string) => Promise<any>,
 *   canPlayType?: ((type: string) => string)|null,
 *   onError?: (err: any) => void,
 *   onSettle?: (id: string, ok: boolean) => void,
 *   timeoutMs?: number,
 *   criticalMs?: number,
 *   giveUpMs?: number,
 *   retryMs?: number,
 *   concurrency?: number,
 * }} deps
 */
export function createSamples(deps) {
  const { ac, bank } = deps;
  const table = deps.table || SAMPLE_FILES;
  const base = deps.base ?? 'audio/';
  const doFetch = deps.fetchImpl || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
  const onError = deps.onError || (() => {});
  const onSettle = deps.onSettle || (() => {});
  const first = pickFormat(deps.canPlayType ?? null);
  const formats = first === 'webm' ? SAMPLE_FORMATS : ['mp3'];
  const timeoutMs = deps.timeoutMs ?? REQUEST_TIMEOUT_MS;
  const criticalMs = deps.criticalMs ?? CRITICAL_TIMEOUT_MS;
  const giveUpMs = deps.giveUpMs ?? GIVE_UP_MS;
  const retryMs = deps.retryMs ?? RETRY_MS;
  const concurrency = deps.concurrency ?? LOAD_CONCURRENCY;
  /** @type {Map<string, {promise: Promise<boolean>, resolve: (ok: boolean) => void}>} */
  const jobs = new Map();
  /** @type {Map<string, 'loading'|'late'|'ready'|'failed'>} 'late': past its patience, still coming */
  const state = new Map();
  /** @type {string[]} ids waiting for a slot, the next first */
  const waiting = [];
  /** requests holding a slot (at most `concurrency`), and all in flight (late ones too) */
  let running = 0;
  let inFlight = 0;
  /** ids asked for as critical: they hold their slot for criticalMs */
  const criticalIds = new Set();
  /** @type {Map<string, number>} requests made per id */
  const attempts = new Map();
  /** @type {Set<AbortController>} */
  const controllers = new Set();
  const retries = new Set();
  let disposed = false;
  let paused = false;
  /** ids asked for as urgent: they start even while paused */
  const urgentIds = new Set();
  /** The foley (recordedOnly.js FOREGROUND_LATER): it waits while a match loads, and asks for its files at low priority. */
  const background = (id) => FOREGROUND_LATER.has(id) || table[id]?.synth === false;

  /** Fetch, read and decode one file; aborted only when unanswered after giveUpMs (or on dispose). */
  function fetchDecode(file, ext, v, low = false, lead = 0) {
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    if (ctl) controllers.add(ctl);
    const work = (async () => {
      // the foley asks at low priority (fetch priority hints: the browser serves the match's assets first)
      const init = ctl ? (low ? { signal: ctl.signal, priority: 'low' } : { signal: ctl.signal }) : low ? { priority: 'low' } : undefined;
      const res = await doFetch(`${base}${file}.${ext}?v=${v}`, init);
      if (!res || !res.ok) throw new Error(`audio file ${file}.${ext}: HTTP ${res ? res.status : 'none'}`);
      const data = await res.arrayBuffer();
      return trimLead(ac, await decodeWith(ac, data), lead);
    })();
    work.catch(() => {}); // settles after giving up: not an unhandled rejection
    let timer = 0;
    const gone = new Promise((_, reject) => {
      timer = setTimeout(() => {
        if (ctl) ctl.abort();
        reject(new Error(`audio file ${file}.${ext}: no answer in ${giveUpMs} ms`));
      }, giveUpMs);
    });
    return Promise.race([work, gone]).finally(() => {
      clearTimeout(timer);
      if (ctl) controllers.delete(ctl);
    });
  }

  /** One id's files, both formats in turn; installed the moment they are decoded, however late. */
  async function fetchId(id) {
    const entry = table[id];
    if (!entry || !doFetch) return false;
    // a per-entry `formats` narrows the global choice (the voice lines: MP3 only); none: unchanged
    const entryFormats = entry.formats ? formats.filter((x) => entry.formats.includes(x)) : formats;
    for (const ext of entryFormats) {
      try {
        // an id's files together (three or four small requests)
        // the foley always asks at low priority, even when a match asks for it while it loads
        const low = background(id);
        // a file that starts after silence of its own (`leads`, seconds) keeps it: its hit is timed from its start
        const buffers = await Promise.all(entry.files.map((f, i) => fetchDecode(f, ext, entry.v, low, entry.leads ? entry.leads[i] : 0)));
        if (disposed) return false;
        // a multi-take loop's pairs align with its files (DS295); a one-take loop keeps its single pair
        bank.install(id, buffers, entry.loops ? { loops: entry.loops.map((p) => [p[0], p[1]]) } : entry.loop ? { loop: [entry.loop[0], entry.loop[1]] } : undefined);
        state.set(id, 'ready');
        return true;
      } catch (err) {
        if (disposed) return false;
        if (ext === entryFormats[entryFormats.length - 1]) onError(err);
      }
    }
    // neither format: silent (a bank with recipes, in the tests and the tools, renders the recipe)
    state.set(id, 'failed');
    bank.release(id);
    return false;
  }

  /**
   * Start one id: `work` settles when its files are installed (or failed), `slot` when it gives its
   * place up: then, or once it is late (its patience, longer for a critical id, is over).
   */
  function loadOne(id) {
    state.set(id, 'loading');
    attempts.set(id, (attempts.get(id) || 0) + 1);
    const work = fetchId(id).catch(() => false);
    let timer = 0;
    const slot = new Promise((resolve) => {
      timer = setTimeout(() => {
        if (state.get(id) === 'loading') state.set(id, 'late');
        resolve();
      }, criticalIds.has(id) ? criticalMs : timeoutMs);
      work.then(resolve);
    }).finally(() => clearTimeout(timer));
    return { work, slot };
  }

  /** An id's request has settled: its waiters are told; a failed one is asked for again later (bounded). */
  function settle(id, ok) {
    const job = jobs.get(id);
    if (!ok && !disposed && (attempts.get(id) || 0) < MAX_ATTEMPTS) {
      // a later load() (the next match's) asks again, and so does a timer
      jobs.delete(id);
      const t = setTimeout(() => {
        retries.delete(t);
        if (!disposed && !jobs.has(id)) api.load([id], { urgent: criticalIds.has(id), critical: criticalIds.has(id) });
      }, retryMs);
      retries.add(t);
    }
    if (job) job.resolve(ok);
    // Every settle, success included: a success can drop `retrying` to 0 behind another id's final
    // failure, and timer retries have no caller-side load() promise for anyone to re-check from.
    onSettle(id, ok);
  }

  /** The next id that may start: while paused (a match loading), none of the recorded-only ids but an urgent one. */
  function nextIndex() {
    if (!paused) return waiting.length > 0 ? 0 : -1;
    for (let i = 0; i < waiting.length; i++) if (!background(waiting[i]) || urgentIds.has(waiting[i])) return i;
    return -1;
  }

  function pump() {
    while (!disposed && running < concurrency && inFlight < MAX_IN_FLIGHT) {
      const i = nextIndex();
      if (i < 0) break;
      const id = waiting.splice(i, 1)[0];
      running++;
      inFlight++;
      const { work, slot } = loadOne(id);
      slot.then(() => {
        running--;
        pump();
      });
      work.then((ok) => {
        inFlight--;
        settle(id, ok);
        pump();
      });
    }
  }

  const api = {
    format: first,
    /**
     * Load these ids, once each, in this order, `concurrency` ids at a time. `urgent`: ahead of
     * every id still waiting (those of them already waiting move up too). `critical`: each holds its
     * place for CRITICAL_TIMEOUT_MS. Resolves when all have settled (installed, or failed).
     * @param {string[]} ids @param {{urgent?: boolean, critical?: boolean}} [o]
     */
    load(ids, o = {}) {
      const list = ids.filter((id) => table[id]);
      if (o.critical) for (const id of list) criticalIds.add(id);
      const add = [];
      for (const id of list) {
        if (!jobs.has(id)) {
          let resolve = () => {};
          const promise = new Promise((r) => {
            resolve = r;
          });
          jobs.set(id, { promise, resolve });
          add.push(id);
        } else if (o.urgent && waiting.includes(id)) {
          waiting.splice(waiting.indexOf(id), 1);
          add.push(id);
        }
      }
      if (o.urgent) {
        waiting.unshift(...add);
        for (const id of add) urgentIds.add(id);
      } else waiting.push(...add);
      pump();
      return Promise.all(list.map((id) => jobs.get(id).promise)).then(() => undefined);
    },
    /** 'loading' | 'late' (past its patience, still coming) | 'ready' | 'failed' | undefined (never asked for). */
    state: (id) => state.get(id),
    /**
     * While a match loads (`on`), the recorded-only ids (their table entry's `synth: false`: the
     * foley, which is silent until its files come) start no request unless asked for as urgent, so
     * they never take bandwidth from the match's own assets; they go on when it is over.
     * @param {boolean} on
     */
    pause(on) {
      paused = !!on;
      if (!paused) pump();
    },
    stats() {
      const out = { ready: 0, loading: 0, late: 0, failed: 0, retrying: 0, total: Object.keys(table).length, format: first };
      for (const s of state.values()) out[s]++;
      // `retrying`: ids in `failed` state under MAX_ATTEMPTS (a retry scheduled or queued; settle()
      // schedules one whenever attempts remain, and a later load() re-asks). An id whose retry is in
      // flight reads `loading`/`late`, not `failed`, so it is not counted here.
      for (const [id, s] of state) if (s === 'failed' && (attempts.get(id) || 0) < MAX_ATTEMPTS) out.retrying++;
      return out;
    },
    dispose() {
      disposed = true;
      waiting.length = 0;
      for (const t of retries) clearTimeout(t);
      retries.clear();
      for (const ctl of controllers) ctl.abort();
      controllers.clear();
    },
  };
  return api;
}
