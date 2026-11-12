// Drop-in music. Tracks placed in client/public/music/ under a slot name
// (menu, match, victory, defeat, any of .ogg .opus .m4a .mp3 .webm .flac .wav)
// are listed by the build in music/manifest.json (tools/music.mjs) and play
// here instead of the synthesised menu theme and end-of-match stings:
//
//   menu      main menu and lobby, looped
//   match     under a live match, looped and quiet (optional: silence otherwise)
//   victory   the end screen after a win, looped while it lasts
//   defeat    the end screen after a loss
//
// Files stream through an <audio> element into the music bus, so a three-minute
// track costs a few hundred kilobytes of buffer instead of ~60 MB decoded.
// A missing manifest, a missing file or a decode error falls back silently to
// the synthesised music.

export const MUSIC_SLOTS = Object.freeze(['menu', 'match', 'victory', 'defeat']);
export const MUSIC_EXTENSIONS = Object.freeze(['.ogg', '.opus', '.m4a', '.mp3', '.webm', '.flac', '.wav']);
/** Level of each slot on the music bus: produced tracks are mastered far louder than the synth. */
export const MUSIC_FILE_GAIN = Object.freeze({ menu: 0.42, match: 0.2, victory: 0.5, defeat: 0.5 });

const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._ -]{0,79}$/;
const SAFE_STAMP = /^[a-z0-9]{1,24}$/;

/**
 * Keep only known slots whose value is a plain file name with a known extension; their version
 * stamps (`v`) go along as a URL query, so a replaced file is never served from the cache.
 * @param {any} raw
 * @returns {Record<string, string>} slot -> 'file.ext' or 'file.ext?v=stamp'
 */
export function parseManifest(raw) {
  /** @type {Record<string, string>} */
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  const stamps = raw.v && typeof raw.v === 'object' ? raw.v : {};
  for (const slot of MUSIC_SLOTS) {
    const name = raw[slot];
    if (typeof name !== 'string' || !SAFE_NAME.test(name)) continue;
    const lower = name.toLowerCase();
    if (!MUSIC_EXTENSIONS.some((e) => lower.endsWith(e))) continue;
    const stamp = stamps[slot];
    out[slot] = typeof stamp === 'string' && SAFE_STAMP.test(stamp) ? `${encodeURIComponent(name)}?v=${stamp}` : encodeURIComponent(name);
  }
  return out;
}

/**
 * @param {{
 *   ac: AudioContext,
 *   bus: AudioNode,
 *   base?: string,
 *   fetchImpl?: (url: string, init?: any) => Promise<any>,
 *   createElement?: () => HTMLAudioElement,
 *   onError?: (err: any) => void,
 * }} deps
 */
export function createMusicFiles(deps) {
  const { ac, bus } = deps;
  const base = deps.base ?? 'music/';
  const doFetch = deps.fetchImpl || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
  const makeEl = deps.createElement || (() => new Audio());
  const onError = deps.onError || (() => {});
  /** @type {Record<string, string>|null} null until the manifest is known */
  let manifest = null;
  let started = false;
  /** @type {Array<() => void>} */
  let waiters = [];
  /** @type {Set<string>} slots whose file failed to play: never tried again this session */
  const broken = new Set();
  /** @type {{slot: string, el: HTMLAudioElement, src: AudioNode, gain: GainNode}|null} */
  let current = null;

  function known(m) {
    manifest = m;
    const list = waiters;
    waiters = [];
    for (const fn of list) {
      try {
        fn();
      } catch (err) {
        onError(err);
      }
    }
  }

  function release(c, after) {
    setTimeout(() => {
      try {
        c.el.pause();
        c.el.removeAttribute('src');
        c.el.load();
        c.src.disconnect();
        c.gain.disconnect();
      } catch {
        // already gone
      }
    }, after);
  }

  const api = {
    /** Look for the manifest once (cheap; a missing one means "no files"). */
    start() {
      if (started) return;
      started = true;
      if (!doFetch) {
        known({});
        return;
      }
      doFetch(`${base}manifest.json`, { cache: 'no-cache' })
        .then((r) => (r && r.ok ? r.json() : {}))
        .catch(() => ({}))
        .then((raw) => known(parseManifest(raw)));
    },
    /** Is the manifest known yet? */
    known: () => manifest !== null,
    /** Run `fn` once the manifest is known (now, if it is). */
    onKnown(fn) {
      if (manifest !== null) fn();
      else waiters.push(fn);
    },
    /** A playable file exists for the slot. */
    has: (slot) => !!(manifest && manifest[slot] && !broken.has(slot)),
    /** The slot playing now, or null. */
    playing: () => (current ? current.slot : null),

    /**
     * Fade over to the slot's track (no-op when it is already playing). A slot without a file stops the music.
     * @param {string|null} slot @param {number} [fade] seconds
     */
    play(slot, fade = 1.5) {
      if (current && current.slot === slot) return;
      api.stop(fade);
      if (!slot || !api.has(slot) || typeof ac.createMediaElementSource !== 'function') return;
      try {
        const el = makeEl();
        el.preload = 'auto';
        el.loop = true;
        el.src = base + manifest[slot];
        const src = ac.createMediaElementSource(el);
        const gain = ac.createGain();
        gain.gain.value = 0;
        src.connect(gain);
        gain.connect(bus);
        const t = ac.currentTime;
        gain.gain.setValueAtTime(0, t);
        gain.gain.setTargetAtTime(MUSIC_FILE_GAIN[slot] ?? 0.4, t, Math.max(0.02, fade / 3));
        const c = { slot, el, src, gain };
        current = c;
        el.addEventListener('error', () => {
          broken.add(slot);
          onError(new Error(`music file for "${slot}" could not be played`));
          if (current === c) current = null;
          release(c, 0);
        });
        const p = el.play();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      } catch (err) {
        broken.add(slot);
        onError(err);
      }
    },

    /** Fade the current track out. @param {number} [fade] seconds */
    stop(fade = 1) {
      if (!current) return;
      const c = current;
      current = null;
      try {
        c.gain.gain.cancelScheduledValues(ac.currentTime);
        c.gain.gain.setTargetAtTime(0, ac.currentTime, Math.max(0.01, fade / 3));
      } catch {
        // context closed
      }
      release(c, Math.ceil(fade * 1000) + 200);
    },
  };
  return api;
}
