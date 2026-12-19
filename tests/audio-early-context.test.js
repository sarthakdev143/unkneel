// The Web Audio context is opened as the page starts (main.js) and handed to the audio subsystem (coldstart):
// `new AudioContext()` waits synchronously on the browser's audio service, 1.3 s at the audio init of a cold boot on
// the HD 4000 laptop (every core busy), about 60 ms when the page starts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { openAudioContext, takeAudioContext, resetAudioContext } from '../client/src/core/audioContext.js';
import { createAudio } from '../client/src/audio/index.js';
import { createEventBus } from '../shared/events.js';
import { FakeAudioContext } from '../client/src/audio/dev/fakeContext.mjs';

const source = (path) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');

function fakeWindow({ state = 'suspended', throws = false } = {}) {
  const made = [];
  class AC {
    constructor(opts) {
      if (throws) throw new Error('no audio device');
      this.opts = opts;
      this.state = state;
      this.suspended = 0;
      made.push(this);
    }
    suspend() {
      this.suspended++;
      this.state = 'suspended';
      return Promise.resolve();
    }
  }
  return { win: { AudioContext: AC }, made };
}

test('opened once, interactive, suspended at once when it starts running (a page with activation); handed over once', () => {
  resetAudioContext();
  const { win, made } = fakeWindow({ state: 'running' });
  openAudioContext(win);
  openAudioContext(win);
  assert.equal(made.length, 1, 'once');
  assert.deepEqual(made[0].opts, { latencyHint: 'interactive' });
  assert.equal(made[0].suspended, 1, 'nothing runs before a gesture');
  assert.equal(takeAudioContext(), made[0]);
  assert.equal(takeAudioContext(), null, 'handed over once');
  openAudioContext(win);
  assert.equal(made.length, 1, 'never again once taken');
});

test('no Web Audio, or a context that throws: nothing to hand over (the audio subsystem decides alone)', () => {
  resetAudioContext();
  openAudioContext({});
  assert.equal(takeAudioContext(), null);
  resetAudioContext();
  openAudioContext(fakeWindow({ throws: true }).win);
  assert.equal(takeAudioContext(), null);
  resetAudioContext();
  assert.equal(takeAudioContext(), null, 'never opened');
});

test('the audio subsystem takes the early context when there is one, else makes its own interactive one', () => {
  const made = [];
  class CountingAC extends FakeAudioContext {
    constructor(opts) { super(opts); made.push(this); this.opts = opts; }
  }
  const win = { AudioContext: CountingAC };
  const ctx = () => ({ events: createEventBus(), settings: { get: () => undefined }, debug: { registerCommand() {}, reportError() {} } });
  globalThis.window = win;
  try {
    resetAudioContext();
    openAudioContext(win);
    const taken = createAudio({ idleMs: 60000 });
    taken.init(ctx());
    assert.equal(made.length, 1, 'the early context is the one used: the subsystem constructs none');
    assert.equal(takeAudioContext(), null, 'and it is spent');
    taken.dispose();
    resetAudioContext();
    const own = createAudio({ idleMs: 60000 });
    own.init(ctx());
    assert.equal(made.length, 2, 'with nothing opened early, the subsystem makes its own');
    assert.deepEqual(made[1].opts, { latencyHint: 'interactive' });
    own.dispose();
  } finally {
    delete globalThis.window;
    resetAudioContext();
  }
});

// Kept as a pin: main.js only runs by booting the whole app (createApp, fonts, sheets), so the
// open-before-app ordering has no headless seam; the take/else-make half is driven above.
test('wiring: main.js opens it before the app is made', () => {
  const main = source('../client/src/main.js');
  const open = main.indexOf('openAudioContext();');
  assert.ok(open >= 0 && open < main.indexOf('const app = createApp();'), 'before the app');
});
