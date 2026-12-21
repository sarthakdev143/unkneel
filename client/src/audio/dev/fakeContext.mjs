// Dev / test only: a stand-in for a Web Audio context that makes no sound
// and records everything it is asked to do, so the graph, the voice
// allocator and the engine's run state can be unit-tested in Node
// (tests/audio-graph.test.js). Only what client/src/audio uses is here.

/** An AudioParam that keeps its automation timeline and can be asked for its value at a time. */
export class FakeParam {
  constructor(value = 0) {
    this.value = value;
    /** @type {Array<{type: 'set'|'target', value: number, time: number, tc?: number}>} every event still scheduled */
    this.events = [];
    /** @type {Array<any[]>} every call, in order */
    this.calls = [];
  }

  setValueAtTime(value, time) {
    this.calls.push(['setValueAtTime', value, time]);
    this.events.push({ type: 'set', value, time });
    return this;
  }

  setTargetAtTime(value, time, tc) {
    this.calls.push(['setTargetAtTime', value, time, tc]);
    this.events.push({ type: 'target', value, time, tc });
    return this;
  }

  cancelScheduledValues(time) {
    this.calls.push(['cancelScheduledValues', time]);
    this.events = this.events.filter((e) => e.time < time);
    return this;
  }

  /** The value the automation gives at `time` (events in time order; `.value` before the first). */
  valueAt(time) {
    let v = this.value;
    const list = this.events.slice().sort((a, b) => a.time - b.time);
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (e.time > time) break;
      if (e.type === 'set') v = e.value;
      else {
        const until = i + 1 < list.length && list[i + 1].time <= time ? list[i + 1].time : time;
        v = e.value + (v - e.value) * Math.exp(-(until - e.time) / e.tc);
      }
    }
    return v;
  }
}

class FakeNode {
  constructor(ctx, kind) {
    this.context = ctx;
    this.kind = kind;
    /** @type {FakeNode[]} */
    this.outputs = [];
    this.disconnects = 0;
    ctx.nodes.push(this);
  }

  connect(dst) {
    this.outputs.push(dst);
    return dst;
  }

  disconnect() {
    this.outputs = [];
    this.disconnects++;
  }
}

class FakeSource extends FakeNode {
  constructor(ctx) {
    super(ctx, 'source');
    this.buffer = null;
    this.loop = false;
    this.loopStart = 0;
    this.loopEnd = 0;
    /** @type {number} the offset into the buffer it was started at */
    this.offset = 0;
    this.playbackRate = new FakeParam(1);
    this.onended = null;
    /** @type {number|null} */
    this.startedAt = null;
    /** @type {number|null} */
    this.stoppedAt = null;
  }

  start(when = 0, offset = 0) {
    this.startedAt = when;
    this.offset = offset;
  }

  stop(when = 0) {
    this.stoppedAt = when;
  }
}

/** A BaseAudioContext that only keeps books. `currentTime` is set by the test. */
export class FakeAudioContext {
  constructor() {
    this.currentTime = 0;
    this.sampleRate = 48000;
    this.state = 'suspended';
    /** @type {FakeNode[]} */
    this.nodes = [];
    this.destination = new FakeNode(this, 'destination');
    const p = () => new FakeParam(0);
    this.listener = { positionX: p(), positionY: p(), positionZ: p(), forwardX: p(), forwardY: p(), forwardZ: p(), upX: p(), upY: p(), upZ: p() };
    FakeAudioContext.last = this;
  }

  /** Every buffer source created so far. */
  get sources() {
    return this.nodes.filter((n) => n.kind === 'source');
  }

  createGain() {
    const n = new FakeNode(this, 'gain');
    n.gain = new FakeParam(1);
    return n;
  }

  createBiquadFilter() {
    const n = new FakeNode(this, 'biquad');
    n.type = 'lowpass';
    n.frequency = new FakeParam(350);
    n.Q = new FakeParam(1);
    n.gain = new FakeParam(0);
    return n;
  }

  createPanner() {
    const n = new FakeNode(this, 'panner');
    n.positionX = new FakeParam(0);
    n.positionY = new FakeParam(0);
    n.positionZ = new FakeParam(0);
    return n;
  }

  createConvolver() {
    const n = new FakeNode(this, 'convolver');
    n.buffer = null;
    n.normalize = true;
    return n;
  }

  createDynamicsCompressor() {
    const n = new FakeNode(this, 'compressor');
    for (const k of ['threshold', 'knee', 'ratio', 'attack', 'release']) n[k] = new FakeParam(0);
    return n;
  }

  createWaveShaper() {
    const n = new FakeNode(this, 'shaper');
    n.curve = null;
    return n;
  }

  createBufferSource() {
    return new FakeSource(this);
  }

  createMediaStreamSource(stream) {
    const n = new FakeNode(this, 'media-source');
    n.stream = stream;
    return n;
  }

  createAnalyser() {
    const n = new FakeNode(this, 'analyser');
    n.fftSize = 2048;
    n.getByteTimeDomainData = (arr) => arr.fill(128);
    return n;
  }

  createBuffer(channels, length, sampleRate) {
    const data = [];
    for (let c = 0; c < channels; c++) data.push(new Float32Array(length));
    return {
      numberOfChannels: channels, length, sampleRate, duration: length / sampleRate,
      copyToChannel(src, c) {
        data[c].set(src);
      },
      getChannelData: (c) => data[c],
    };
  }

  resume() {
    if (this.state !== 'closed') this.state = 'running';
    return Promise.resolve();
  }

  suspend() {
    if (this.state !== 'closed') this.state = 'suspended';
    return Promise.resolve();
  }

  close() {
    this.state = 'closed';
    return Promise.resolve();
  }
}
/** @type {FakeAudioContext|null} the context created last (the engine makes its own) */
FakeAudioContext.last = null;
