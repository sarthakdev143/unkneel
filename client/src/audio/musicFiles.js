// Drop-in music. Tracks placed in client/public/music/ under a slot name
// (menu, match, victory, defeat, any of .ogg .opus .m4a .mp3 .webm .flac .wav)
// are listed by the build in music/manifest.json (tools/music.mjs) and play
// here instead of the synthesised menu theme and end-of-match stings:
//
//   menu      main menu and lobby, looped
//   match     under a live match, looped and quiet (optional: silence otherwise)
//   victory   the end screen after a win: a short sting (4.4 s, tools/music/measured.json),
//             played once, then the menu bed takes over (STING_SLOTS)
//   defeat    the end screen after a loss: a 40 s bed, looped
//   calm, lift, final   the reactive in-match music (CONTRACT 9.11 "Reactive music", reactiveMusic.js: a chunk
//             loaded only when one of them is listed): normal play, a streak or the bounty, the match's end.
//             Their BPM and beats per bar come from client/public/music/tempo.json ({"calm": 96} or
//             {"calm": {"bpm": 96, "beats": 4}}), listed in the manifest as `tempo`; a track without one
//             crossfades over 1.5 s instead of on a bar line.
//
// Files stream through an <audio> element into the music bus, so a three-minute
// track costs a few hundred kilobytes of buffer instead of ~60 MB decoded.
// A missing manifest, a missing file or a decode error falls back silently to
// the synthesised music.

export const MUSIC_SLOTS = Object.freeze(['menu', 'match', 'victory', 'defeat', 'calm', 'lift', 'final']);
/** The reactive in-match slots (musicIntensity.js INTENSITIES). */
export const REACTIVE_SLOTS = Object.freeze(['calm', 'lift', 'final']);
/**
 * Slots that play once, then hand back to the menu bed: `victory` is a 4.4 s sting
 * (tools/music/measured.json), so looping it over the podium is a 4 s loop forever.
 * `defeat` is not one: at 40 s (the menu bed is 40.6 s) it is a long ending bed, and loops.
 */
export const STING_SLOTS = Object.freeze(['victory']);
export const MUSIC_EXTENSIONS = Object.freeze(['.ogg', '.opus', '.m4a', '.mp3', '.webm', '.flac', '.wav']);
/**
 * Level of each slot on the music bus: the balance between the moments, not the loudness.
 * The tracks are mastered loud (their peaks are about -1.5 dBFS), so 1.0 is the reference: the
 * menu, the victory and the end of a match sit at it, the beds of a match a little under it.
 * The loudness in the mix is the Music slider (a straight line, mix.js musicGain) and the master.
 */
export const MUSIC_FILE_GAIN = Object.freeze({ menu: 1.0, match: 0.85, victory: 1.0, defeat: 0.9, calm: 0.8, lift: 0.9, final: 1.0 });

/** How often a track the browser refuses is tried again before it is left to the fallback. */
const REFUSALS = 3;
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
 * The tempo of the reactive slots (the manifest's `tempo`): slot -> { bpm, beats }, only sane values.
 * @param {any} raw the manifest
 * @returns {Record<string, {bpm: number, beats: number}>}
 */
export function parseTempo(raw) {
  /** @type {Record<string, {bpm: number, beats: number}>} */
  const out = {};
  const t = raw && typeof raw === 'object' && raw.tempo && typeof raw.tempo === 'object' ? raw.tempo : null;
  if (!t) return out;
  for (const slot of REACTIVE_SLOTS) {
    const v = t[slot];
    const bpm = Number(v && typeof v === 'object' ? v.bpm : v);
    const beats = Number(v && typeof v === 'object' ? v.beats : 4);
    if (!(bpm >= 40 && bpm <= 240)) continue;
    out[slot] = { bpm, beats: Number.isInteger(beats) && beats >= 2 && beats <= 12 ? beats : 4 };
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
  /** @type {Record<string, {bpm: number, beats: number}>} the reactive slots' tempo */
  let tempo = {};
  let started = false;
  /** @type {Array<() => void>} */
  let waiters = [];
  /** @type {Set<string>} slots whose file failed to play twice: never tried again this session */
  const broken = new Set();
  /** @type {Set<string>} slots whose file failed once: one more try on a later selection change */
  const failedOnce = new Set();
  /** Count a load or decode failure; the second one leaves the slot to the fallback. */
  function markFailed(slot) {
    if (failedOnce.has(slot)) broken.add(slot);
    else failedOnce.add(slot);
  }
  /** @type {Map<string, number>} slot -> how often the browser refused to play its file */
  const refusedCount = new Map();
  /** Sting slots that have played out: the podium still names the outcome, so a re-ask must not replay one. */
  const spentStings = new Set();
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

  /**
   * Start (or start again) a track's element: the fade up and the play. A play the browser refuses
   * (its autoplay policy) is not a broken file: the element is kept and tried again, so a music
   * refused once is not silent for the rest of the session.
   * @param {{slot: string, el: HTMLAudioElement, src: AudioNode, gain: GainNode}} c
   * @param {number} fade seconds
   */
  function startElement(c, fade) {
    const t = ac.currentTime;
    try {
      c.gain.gain.cancelScheduledValues(t);
      c.gain.gain.setValueAtTime(c.gain.gain.value, t);
      c.gain.gain.setTargetAtTime(MUSIC_FILE_GAIN[c.slot] ?? 0.4, t, Math.max(0.02, fade / 3));
    } catch {
      // the context is closed
    }
    let p = null;
    try {
      p = c.el.play();
    } catch (err) {
      refused(c, err);
      return;
    }
    if (p && typeof p.then === 'function') p.then(() => refusedCount.delete(c.slot), (err) => refused(c, err));
  }

  /** The browser refused to play the track: try again a few times, then leave it to the fallback. */
  function refused(c, err) {
    const n = (refusedCount.get(c.slot) || 0) + 1;
    refusedCount.set(c.slot, n);
    onError(new Error(`the browser refused to play the music for "${c.slot}" (${err && err.name ? err.name : err})`));
    if (n > REFUSALS) {
      // it is not going to play: the slot is left to the fallback (the synthesised theme)
      broken.add(c.slot);
      if (current === c) current = null;
      release(c, 0);
      return;
    }
    setTimeout(() => {
      if (current !== c) return;
      startElement(c, 0.5);
    }, 400);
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
        .then((raw) => {
          tempo = parseTempo(raw);
          known(parseManifest(raw));
        });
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
    /** Any reactive in-match slot is listed (then the reactive engine plays the match, not `match`). */
    reactive: () => REACTIVE_SLOTS.some((s) => api.has(s)),
    /** The reactive slots: slot -> { url, bpm, beats } for each listed one. */
    reactiveTracks() {
      /** @type {Record<string, {url: string, bpm: number, beats: number}>} */
      const out = {};
      for (const s of REACTIVE_SLOTS) if (api.has(s)) out[s] = { url: base + manifest[s], bpm: tempo[s]?.bpm || 0, beats: tempo[s]?.beats || 4 };
      return out;
    },
    /** The slot playing now, or null. */
    playing: () => (current ? current.slot : null),

    /**
     * The world's time factor (the slow-motion beat, 7.5): the track runs at that speed, and so at
     * that pitch. 1 is the track's own speed.
     * @param {number} rate
     */
    setRate(rate) {
      if (!current) return;
      const r = Math.min(2, Math.max(0.05, Number(rate) || 1));
      try {
        current.el.playbackRate = r;
      } catch {
        // the element is gone
      }
    },

    /**
     * Fade over to the slot's track (no-op when it is already playing). A slot without a file stops the music.
     * @param {string|null} slot @param {number} [fade] seconds
     */
    play(slot, fade = 1.5) {
      if (slot && spentStings.has(slot)) return;
      for (const s of spentStings) if (s !== slot) spentStings.delete(s);
      if (current && current.slot === slot) {
        // The same track. It plays unless the browser refused it (its autoplay policy) or the element
        // stopped: then it is started again on the same element, so a music refused once is not
        // silent for the rest of the session.
        if (!current.el.paused) return;
        startElement(current, fade);
        return;
      }
      api.stop(fade);
      if (!slot || !api.has(slot) || typeof ac.createMediaElementSource !== 'function') return;
      try {
        const el = makeEl();
        el.preload = 'auto';
        el.loop = !STING_SLOTS.includes(slot);
        el.src = base + manifest[slot];
        const src = ac.createMediaElementSource(el);
        const gain = ac.createGain();
        gain.gain.value = 0;
        src.connect(gain);
        gain.connect(bus);
        const c = { slot, el, src, gain };
        current = c;
        if (STING_SLOTS.includes(slot)) {
          el.addEventListener('ended', () => {
            if (current !== c) return;
            api.play('menu', fade);
            spentStings.add(slot);
          });
        }
        el.addEventListener('error', () => {
          markFailed(slot);
          onError(new Error(`music file for "${slot}" could not be played`));
          if (current === c) current = null;
          release(c, 0);
        });
        startElement(c, fade);
      } catch (err) {
        markFailed(slot);
        onError(err);
      }
    },

    /** Fade the current track out. @param {number} [fade] seconds */
    stop(fade = 1) {
      spentStings.clear();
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
