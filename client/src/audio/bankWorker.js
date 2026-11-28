// Web Worker entry: renders catalogue sounds off the main thread so the menu
// and the loading screen never hitch while the sound bank is synthesised.
// Protocol: { type: 'render', jobs: [[catalogueIndex, variant], ...] } puts
// jobs at the FRONT of the queue (the newest request is the most urgent);
// every finished job is posted back as { index, variant, sampleRate, loop,
// channels } with the sample arrays transferred, or { index, variant, error }.
// The first request is answered at once with { started: true }.

import { buildCatalogue } from './synth/catalogue.js';

const catalogue = buildCatalogue();
/** @type {Array<[number, number]>} */
const queue = [];
const done = new Set();
let pumping = false;

function step() {
  const job = queue.shift();
  if (!job) {
    pumping = false;
    return;
  }
  const [index, variant] = job;
  const key = index * 64 + variant;
  const entry = catalogue[index];
  if (entry && !done.has(key)) {
    done.add(key);
    try {
      const r = entry.render(variant);
      self.postMessage({ index, variant, sampleRate: r.sampleRate, loop: !!r.loop, channels: r.channels }, r.channels.map((c) => c.buffer));
    } catch (err) {
      self.postMessage({ index, variant, error: String((err && err.message) || err) });
    }
  }
  // One job per task, so a newer, more urgent request can jump the queue.
  setTimeout(step, 0);
}

let started = false;

self.onmessage = (e) => {
  const m = e.data;
  if (!m || m.type !== 'render' || !Array.isArray(m.jobs)) return;
  // Running: the page keeps this worker however long its first sound takes (bank.js WORKER_START_MS).
  if (!started) {
    started = true;
    self.postMessage({ started: true });
  }
  queue.unshift(...m.jobs);
  if (!pumping) {
    pumping = true;
    setTimeout(step, 0);
  }
};
