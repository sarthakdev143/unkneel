// Small Web Audio helpers shared by the one-shot strips (graph.js) and the
// loop strips (loops.js).

/** A panner that only places its source: distance is applied by the mix table. */
export function makePanner(ac, hrtf) {
  const p = ac.createPanner();
  p.panningModel = hrtf ? 'HRTF' : 'equalpower';
  p.distanceModel = 'inverse';
  p.rolloffFactor = 0;
  p.refDistance = 1;
  p.channelCount = 1;
  p.channelCountMode = 'explicit';
  return p;
}

/** Stop a source at `at`, whatever state it is in. */
export function stopSource(src, at) {
  if (!src) return;
  try {
    src.stop(at);
  } catch {
    // never started or already stopped
  }
}

/** `onended` of every source: it unhooks itself, however it ended (played out, released, stolen). */
export function onSourceEnded() {
  this.disconnect();
}
