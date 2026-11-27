// The sound bank's worker (audio/bank.js, bankWorker.js): the catalogue is synthesised off the main
// thread. A worker that never answers (a blocked module, a CSP) is given up on after the watchdog and
// the queue runs on the main thread; but a worker that is running and only slow (a loaded laptop: its
// first sound takes seconds) is kept. Its first answer used to be its first finished sound, so a slow
// machine fell back after 5 s and synthesised the menu's ambience on the main thread, a whole bed per
// slice: 1.0-2.6 s frames on Home (home-smooth). It now says it has started as soon as it is asked.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createBank } from '../client/src/audio/bank.js';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** A Worker as the browser makes one: it says it has started (or not), and renders nothing in time. */
function fakeWorker({ starts = true } = {}) {
  const made = [];
  class FakeWorker {
    constructor(url, opts) {
      this.url = String(url);
      this.opts = opts;
      this.terminated = false;
      this.jobs = [];
      made.push(this);
    }
    postMessage(msg) {
      this.jobs.push(msg);
      if (starts && this.jobs.length === 1) setTimeout(() => this.onmessage?.({ data: { started: true } }), 5);
    }
    terminate() {
      this.terminated = true;
    }
  }
  return { FakeWorker, made };
}

async function withWorker(Fake, fn) {
  const saved = globalThis.Worker;
  globalThis.Worker = Fake;
  try {
    return await fn();
  } finally {
    globalThis.Worker = saved;
  }
}

test('a bank worker that has started is kept past the watchdog, however long its first sound takes: nothing is synthesised on the main thread', async () => {
  const { FakeWorker, made } = fakeWorker({ starts: true });
  await withWorker(FakeWorker, async () => {
    const bank = createBank({ workerStartMs: 40 });
    bank.warm(true);
    await wait(200);
    assert.equal(made.length, 1);
    assert.equal(made[0].terminated, false, 'the worker was given up on');
    assert.equal(bank.stats().worker, true);
    assert.equal(bank.stats().ready, 0, 'sounds were rendered on the main thread');
    bank.dispose();
  });
});

test('a bank worker that never says it started is given up on after the watchdog: the queue runs on the main thread', async () => {
  const { FakeWorker, made } = fakeWorker({ starts: false });
  await withWorker(FakeWorker, async () => {
    const bank = createBank({ workerStartMs: 40 });
    bank.warm(true);
    await wait(200);
    assert.equal(made[0].terminated, true);
    assert.equal(bank.stats().worker, false);
    assert.ok(bank.stats().ready > 0, 'the main thread took the queue over');
    bank.dispose();
  });
});

test('the bank worker says it has started the moment it is first asked, before it renders anything', async () => {
  const posted = [];
  const saved = globalThis.self;
  globalThis.self = { postMessage: (m) => posted.push(m) };
  try {
    await import(`../client/src/audio/bankWorker.js?scope=${Date.now()}`);
    assert.equal(typeof globalThis.self.onmessage, 'function');
    // (No jobs: nothing renders after the test, on a scope it no longer has.)
    globalThis.self.onmessage({ data: { type: 'render', jobs: [] } });
    assert.deepEqual(posted, [{ started: true }], 'said it started, synchronously, before any render');
    globalThis.self.onmessage({ data: { type: 'render', jobs: [] } });
    assert.equal(posted.filter((m) => m.started).length, 1, 'once');
  } finally {
    globalThis.self = saved;
  }
});
