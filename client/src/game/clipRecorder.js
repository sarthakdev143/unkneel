// The saveable Play of the Match clip (CONTRACT 7.5 "Play of the Match"): while the replay plays, the game
// canvas is filmed (captureStream + MediaRecorder) so the moment can be kept instead of evaporating. Best
// effort all the way down: no canvas stream, no MediaRecorder, a hidden page, a throwing encoder — every
// failure is silent and the replay is unaffected. The pure parts (the mime ladder, the file name) are
// exported for tests; the recorder's seams (canvas, MediaRecorder, object URLs, hidden) are injected.

/** The containers to try, best first: vp9 webm, webm, then mp4 (Safari's MediaRecorder). */
export const CLIP_MIMES = Object.freeze(['video/webm;codecs=vp9', 'video/webm', 'video/mp4;codecs=avc1', 'video/mp4']);

/**
 * The first mime in the ladder `isSupported` claims, or '' for the recorder's own default (no supported
 * claim, or a checker that throws or is missing).
 * @param {(mime: string) => boolean} [isSupported]
 * @returns {string}
 */
export function pickClipMime(isSupported) {
  if (typeof isSupported !== 'function') return '';
  for (const mime of CLIP_MIMES) {
    try {
      if (isSupported(mime)) return mime;
    } catch {
      return '';
    }
  }
  return '';
}

/** The download name for a clip of `mime`'s container (mp4 for Safari's recorder, webm otherwise). */
export function clipFilename(mime) {
  return typeof mime === 'string' && mime.includes('mp4') ? 'unkneel-potm.mp4' : 'unkneel-potm.webm';
}

/**
 * One canvas recording at a time. `start()` at the replay's play phase, `stop()` for the clip to keep,
 * `abort()` to throw a recording away (a skip, a spike), `dispose()` to release the held blob URL.
 * @param {{canvas?: any, MediaRecorder?: any, urls?: {createObjectURL?: Function, revokeObjectURL?: Function}, hidden?: () => boolean}} [opts]
 *   `canvas` the stream source (or a factory for it); every seam defaults to the page's own globals.
 */
export function createClipRecorder(opts = {}) {
  let recorder = null;
  let stream = null;
  let chunks = [];
  let keep = true;
  /** @type {{blob: Blob, url: string, mime: string, filename: string} | null} */
  let clip = null;
  let settle = null;

  const urls = opts.urls || {
    createObjectURL: (b) => URL.createObjectURL(b),
    revokeObjectURL: (u) => URL.revokeObjectURL(u),
  };
  const isHidden = () => {
    try {
      return typeof opts.hidden === 'function' ? !!opts.hidden() : typeof document !== 'undefined' && !!document.hidden;
    } catch {
      return false;
    }
  };

  function releaseStream() {
    try {
      for (const t of stream?.tracks || []) t.stop();
    } catch {
      // A stream that will not release never breaks the replay.
    }
    stream = null;
  }

  function finish() {
    const done = settle;
    settle = null;
    const rec = recorder;
    recorder = null;
    releaseStream();
    let out = null;
    try {
      if (keep && chunks.length) {
        const mime = rec?.mimeType || '';
        const blob = new Blob(chunks, { type: mime || 'video/webm' });
        if (blob.size > 0 && typeof urls.createObjectURL === 'function') {
          if (clip) {
            try { urls.revokeObjectURL?.(clip.url); } catch { /* replaced below */ }
          }
          clip = { blob, url: urls.createObjectURL(blob), mime, filename: clipFilename(mime) };
          out = clip;
        }
      }
    } catch {
      out = null;
    }
    chunks = [];
    done?.(out);
  }

  /** Begin filming `canvas` at 30 fps. False (silently) when there is nothing to film with. */
  function start() {
    if (recorder) return true;
    try {
      const canvas = typeof opts.canvas === 'function' ? opts.canvas() : opts.canvas;
      const MR = opts.MediaRecorder || (typeof MediaRecorder !== 'undefined' ? MediaRecorder : null);
      if (!canvas || typeof canvas.captureStream !== 'function' || !MR || isHidden()) return false;
      const mime = pickClipMime((m) => typeof MR.isTypeSupported === 'function' && MR.isTypeSupported(m));
      stream = canvas.captureStream(30);
      if (!stream) return false;
      const rec = mime ? new MR(stream, { mimeType: mime }) : new MR(stream);
      chunks = [];
      keep = true;
      settle = null;
      rec.ondataavailable = (e) => {
        if (e?.data?.size) chunks.push(e.data);
      };
      rec.onerror = () => {
        // A dying encoder ends the recording with nothing kept beyond what arrived: never an error to the game.
        if (recorder === rec) {
          try { rec.stop(); } catch { finish(); }
        }
      };
      rec.onstop = () => { if (recorder === rec) finish(); };
      recorder = rec;
      rec.start(250);
      return true;
    } catch {
      recorder = null;
      releaseStream();
      return false;
    }
  }

  /** Stop and keep: resolves the clip ({blob, url, mime, filename}) or null when nothing was captured. */
  function stop() {
    keep = true;
    return endRecording();
  }

  /** Stop and throw away (a skip, a frame spike): resolves null, keeps no URL. */
  function abort() {
    keep = false;
    return endRecording();
  }

  function endRecording() {
    const rec = recorder;
    if (!rec) return Promise.resolve(keep ? clip : null);
    const pending = new Promise((resolve) => { settle = resolve; });
    try {
      if (rec.state !== 'inactive') rec.stop();
      else finish();
    } catch {
      finish();
    }
    return pending;
  }

  /** Abort any recording and release the held clip's URL. */
  function dispose() {
    abort();
    if (clip) {
      try { urls.revokeObjectURL?.(clip.url); } catch { /* already gone */ }
      clip = null;
    }
  }

  return {
    start,
    stop,
    abort,
    dispose,
    get recording() { return !!recorder; },
    get clip() { return clip; },
  };
}
