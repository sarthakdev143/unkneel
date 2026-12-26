// The fake audio graph the audio suites drive (Tier 5.4 consolidation: was byte-identical
// local copies in audio-medal-sounds / audio-streak-ladder / audio-voice). Fresh arrays per
// call; consumers read started[] and poke ac.currentTime. The recording superset in
// audio-engine.test.js and the start(){return 0} stub in audio-wiring-dispose.test.js stay
// local on purpose (different shapes).
export function createFakeGraph() {
  const g = {
    ac: { currentTime: 10, sampleRate: 48000, createBuffer: (ch, len, sr) => ({ numberOfChannels: ch, length: len, sampleRate: sr, duration: len / sr, copyToChannel() {} }) },
    listenerPos: { x: 0, y: 1.6, z: 0 },
    started: [],
    released: [],
    start(buffer, bus, when, gain, rate, lpHz, send, prio, spatial, x, y, z, group, fall, low = null) {
      g.started.push({ buffer, bus, when, gain, rate, lpHz, send, prio, spatial, x, y, z, group, fall, low });
      return g.started.length - 1;
    },
    release() {},
    releaseGroup() {},
    dropPending() {},
    releaseAll() {},
  };
  return g;
}
