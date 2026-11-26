// Clock sync filter, reconnect policy and the dev latency simulator: the pure
// files of client/src/net (they import without a DOM).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createClockSync, CLOCK_WINDOW } from '../client/src/net/clockSync.js';
import { isFinalClose, backoffDelayMs, BACKOFF_S } from '../client/src/net/reconnect.js';
import { createLatencySim, parseLatencyParams } from '../client/src/net/latencySim.js';
import { WS_CLOSE } from '../shared/constants.js';
import { mulberry32 } from '../shared/math.js';

/** One ping / pong exchange against a server whose clock is `client + offset`. */
function exchange(clock, t, offset, up, down) {
  const sentAt = t;
  const serverTime = t + up + offset;
  const now = t + up + down;
  clock.addSample(sentAt, serverTime, now);
  return now;
}

test('clock: nothing before the first pong, then server time at the measured offset', () => {
  const clock = createClockSync();
  assert.equal(clock.serverNow(1000), 0, 'unsynced clock reports 0');
  assert.equal(clock.isSynced(), false);
  const now = exchange(clock, 1000, 50000, 20, 20);
  assert.equal(clock.isSynced(), true);
  assert.ok(Math.abs(clock.serverNow(now) - (now + 50000)) < 1e-6);
  assert.equal(clock.getPing(), 40);
});

test('clock: the lowest round trip of the window decides the offset', () => {
  const clock = createClockSync();
  let now = 0;
  // Symmetric 20 / 20 samples, then asymmetric noisy ones whose own offset estimate is off by 40 ms.
  for (let i = 0; i < 4; i++) now = exchange(clock, i * 1000, 7000, 20, 20);
  for (let i = 4; i < 9; i++) now = exchange(clock, i * 1000, 7000, 20, 100);
  assert.ok(Math.abs(clock.getTargetOffset() - 7000) < 1e-6, 'noisy samples do not move the target');
  assert.ok(Math.abs(clock.serverNow(now) - (now + 7000)) < 1e-6);
  assert.equal(clock.getBestRtt(), 40);
  // Once the good samples have left the window the target is the best of what remains.
  for (let i = 9; i < 9 + CLOCK_WINDOW; i++) now = exchange(clock, i * 1000, 7000, 20, 100);
  assert.ok(Math.abs(clock.getTargetOffset() - 6960) < 1e-6);
});

test('clock: ordinary noise slews, serverNow never steps and stays monotonic', () => {
  const clock = createClockSync();
  let now = 0;
  for (let i = 0; i < 5; i++) now = exchange(clock, i * 1000, 3000, 15, 15);
  const before = clock.serverNow(now);
  // The whole window is replaced by samples that estimate the offset 30 ms lower.
  let last = before;
  let lastNow = now;
  for (let i = 5; i < 5 + CLOCK_WINDOW + 2; i++) {
    now = exchange(clock, i * 1000, 3000, 15, 75);
    for (let k = 0; k <= 10; k++) {
      const t = now + k * 16;
      const s = clock.serverNow(t);
      const dt = t - lastNow;
      if (dt > 0) {
        assert.ok(s > last, 'server time always advances');
        assert.ok(Math.abs(s - last - dt) <= dt * 0.031 + 1e-9, `the estimate drifts by at most 3% of real time (dt ${dt}, moved ${s - last})`);
      }
      last = s;
      lastNow = t;
    }
  }
  // Long after the last sample the offset has settled on the target.
  assert.ok(Math.abs(clock.serverNow(lastNow + 5000) - (lastNow + 5000 + clock.getTargetOffset())) < 1e-6);
  assert.ok(Math.abs(clock.getTargetOffset() - 2970) < 1e-6);
});

test('clock: a real discontinuity snaps, a clearly wrong offset is corrected fast', () => {
  const clock = createClockSync();
  let now = 0;
  for (let i = 0; i < 12; i++) now = exchange(clock, i * 1000, 1000, 10, 10);
  // Server restarted: its clock is 90 s elsewhere. Old samples leave the window, then the jump is adopted at once.
  for (let i = 12; i < 12 + CLOCK_WINDOW; i++) now = exchange(clock, i * 1000, 91000, 10, 10);
  assert.ok(Math.abs(clock.serverNow(now) - (now + 91000)) < 1e-6, 'snapped to the new clock');

  // 100 ms off: too far to creep at 3%, not enough to be a discontinuity. It is walked in at 12%, then 3%.
  const b = createClockSync();
  now = 0;
  for (let i = 0; i < 5; i++) now = exchange(b, i * 1000, 500, 80, 80);
  now = exchange(b, 5000, 400, 10, 10);
  assert.ok(Math.abs(b.getTargetOffset() - 400) < 1e-6);
  assert.ok(Math.abs(b.getOffset() - 500) < 1e-6, 'not snapped');
  b.serverNow(now + 250);
  assert.ok(Math.abs(b.getOffset() - 470) < 1e-6, 'fast slew: 12% of 250 ms');
  b.serverNow(now + 500);
  assert.ok(Math.abs(b.getOffset() - 440) < 1e-6);
  b.serverNow(now + 1500);
  assert.ok(Math.abs(b.getOffset() - 410) < 1e-6, 'within 50 ms the slew is the gentle 3%');
  b.serverNow(now + 3000);
  assert.equal(b.getOffset(), 400);
});

test('clock: a first sample taken while the page was stalled does not set the clock by itself', () => {
  const clock = createClockSync();
  // The pong sat in the queue for two seconds: its own estimate is a second off.
  clock.addSample(0, 40000, 2000);
  assert.equal(clock.isSynced(), false, 'not trusted on its own');
  assert.equal(clock.serverNow(2100), 0);
  assert.equal(clock.getPing(), 2000, 'the ping display still shows what was measured');
  const now = exchange(clock, 2200, 40000, 20, 20);
  assert.equal(clock.isSynced(), true, 'a good sample syncs at once');
  assert.ok(Math.abs(clock.serverNow(now) - (now + 40000)) < 1e-6);
  // A link that really is that slow syncs after a few samples anyway.
  const slow = createClockSync();
  let t = 0;
  for (let i = 0; i < 3; i++) t = exchange(slow, i * 300, 9000, 250, 250);
  assert.equal(slow.isSynced(), false);
  t = exchange(slow, 900, 9000, 250, 250);
  assert.equal(slow.isSynced(), true);
  assert.ok(Math.abs(slow.serverNow(t) - (t + 9000)) < 1e-6);
});

test('clock: one late pong does not hold the ping display up', () => {
  // Lag pass: a localhost round trip is about 1 ms, but now and then one pong comes back hundreds
  // of ms late (the page or the machine was busy). An average of 1 Hz samples showed that one
  // sample as 40 ms of "ping" for ten seconds; the display is the median of the last few.
  const clock = createClockSync();
  let t = 0;
  for (let i = 0; i < 6; i++) t = exchange(clock, i * 1000, 500, 1, 1) + 1000;
  exchange(clock, 6000, 500, 200, 200);
  assert.equal(clock.getPing(), 2, 'a single 400 ms sample is not the ping');
  for (let i = 7; i < 9; i++) exchange(clock, i * 1000, 500, 1, 1);
  assert.equal(clock.getPing(), 2);
  // A link that really got slower shows within a few samples.
  for (let i = 9; i < 12; i++) exchange(clock, i * 1000, 500, 60, 60);
  assert.equal(clock.getPing(), 120, 'three slow samples of five move it');
  assert.ok(clock.getJitter() > 10, `and the jitter tells the spread (${clock.getJitter()})`);
  assert.ok(t > 0);
});

test('clock: unusable samples are rejected', () => {
  const clock = createClockSync();
  assert.equal(clock.addSample(1000, 5000, 900), false, 'negative round trip');
  assert.equal(clock.addSample(1000, 5000, 9000), false, 'a stalled tab is not a measurement');
  assert.equal(clock.addSample(1000, NaN, 1040), false);
  assert.equal(clock.isSynced(), false);
  assert.equal(clock.addSample(1000, 5000, 1040), true);
  clock.reset();
  assert.equal(clock.serverNow(2000), 0, 'reset forgets everything');
  assert.equal(clock.getPing(), 0);
});

test('reconnect policy: back-off 1, 2, 4, 8, 8 s and no retry after 4001 / 4008 / disconnect()', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 9].map(backoffDelayMs), [1000, 2000, 4000, 8000, 8000, 8000]);
  assert.deepEqual(BACKOFF_S, [1, 2, 4, 8]);
  assert.equal(isFinalClose(WS_CLOSE.VERSION, false), true);
  assert.equal(isFinalClose(WS_CLOSE.ABUSE, false), true);
  assert.equal(isFinalClose(WS_CLOSE.NORMAL, true), true, 'the client closed it itself');
  assert.equal(isFinalClose(1006, false), false, 'a lost connection is retried');
  assert.equal(isFinalClose(WS_CLOSE.SHUTDOWN, false), false, 'a restarting server is retried');
  assert.equal(isFinalClose(WS_CLOSE.NORMAL, false), false);
});

/** Manual timers for the simulator. */
function fakeTimers() {
  const t = { now: 0, list: [], next: 1 };
  t.setTimer = (fn, ms) => {
    const id = t.next++;
    t.list.push({ id, at: t.now + Math.max(0, ms), fn });
    return id;
  };
  t.clearTimer = (id) => {
    t.list = t.list.filter((x) => x.id !== id);
  };
  t.advance = (ms) => {
    const end = t.now + ms;
    for (;;) {
      t.list.sort((a, b) => a.at - b.at);
      const due = t.list[0];
      if (!due || due.at > end) break;
      t.list.shift();
      t.now = due.at;
      due.fn();
    }
    t.now = end;
  };
  return t;
}

test('latency sim: inactive it is synchronous and arms no timer', () => {
  const t = fakeTimers();
  const sim = createLatencySim({ now: () => t.now, setTimer: t.setTimer, clearTimer: t.clearTimer });
  const got = [];
  sim.push(sim.UP, (x) => got.push(x), 'a');
  sim.push(sim.DOWN, (x) => got.push(x), 'b');
  assert.deepEqual(got, ['a', 'b']);
  assert.equal(t.list.length, 0);
  assert.equal(sim.isActive(), false);
});

test('latency sim: half the lag per direction, order kept under jitter and stalls', () => {
  const t = fakeTimers();
  const sim = createLatencySim({ now: () => t.now, setTimer: t.setTimer, clearTimer: t.clearTimer, random: mulberry32(7) });
  sim.configure({ lag: 200 });
  const got = [];
  sim.push(sim.UP, (x) => got.push([x, t.now]), 'u1');
  t.advance(99);
  assert.equal(got.length, 0);
  t.advance(1);
  assert.deepEqual(got, [['u1', 100]]);

  sim.configure({ lag: 80, jitter: 60, loss: 20 });
  const order = [];
  const times = [];
  for (let i = 0; i < 200; i++) {
    const sentAt = t.now;
    sim.push(sim.DOWN, (x) => {
      order.push(x);
      times.push(t.now - sentAt);
    }, i);
    t.advance(5);
  }
  t.advance(5000);
  assert.deepEqual(order, Array.from({ length: 200 }, (_, i) => i), 'delivery order is send order');
  assert.ok(Math.min(...times) >= 40 - 1e-6, 'never faster than half the lag');
  assert.ok(Math.max(...times) > 200, 'a retransmission stall delays what is behind it');
  assert.equal(sim.pending(), 0);
});

test('latency sim: a lane that is never empty does not keep what it has delivered', () => {
  const t = fakeTimers();
  const sim = createLatencySim({ now: () => t.now, setTimer: t.setTimer, clearTimer: t.clearTimer });
  sim.configure({ lag: 200 });
  let delivered = 0;
  let most = 0;
  // Ten minutes of 30 Hz frames each way at 200 ms: something is always in flight.
  for (let i = 0; i < 18000; i++) {
    sim.push(sim.DOWN, () => { delivered += 1; }, { frame: i });
    sim.push(sim.UP, () => { delivered += 1; }, { frame: i });
    t.advance(1000 / 30);
    most = Math.max(most, sim.retained());
  }
  assert.ok(delivered > 35900, `delivered ${delivered}`);
  assert.ok(sim.pending() <= 8, 'only the frames of the last 100 ms are in flight');
  assert.ok(most < 160, `the lanes never held more than ${most} slots`);
});

test('latency sim: clear drops what is in flight; params parse defensively', () => {
  const t = fakeTimers();
  const sim = createLatencySim({ now: () => t.now, setTimer: t.setTimer, clearTimer: t.clearTimer });
  sim.configure({ lag: 100 });
  let delivered = 0;
  sim.push(sim.UP, () => delivered++, null);
  sim.clear();
  t.advance(1000);
  assert.equal(delivered, 0);
  assert.equal(t.list.length, 0);

  assert.deepEqual(parseLatencyParams('?lag=80&jitter=10&loss=2'), { lag: 80, jitter: 10, loss: 2 });
  assert.deepEqual(parseLatencyParams('?offline=1'), { lag: 0, jitter: 0, loss: 0 });
  assert.deepEqual(parseLatencyParams('?lag=abc&jitter=-5&loss=900'), { lag: 0, jitter: 0, loss: 50 });
  assert.deepEqual(parseLatencyParams('?lag=99999'), { lag: 2000, jitter: 0, loss: 0 });
});

test('clock: resetPing() starts the shown round trip and its jitter over from the best round trip of the window (samples a busy boot inflated go), the offset untouched', () => {
  const clock = createClockSync();
  let now = 0;
  // A boot holding the main thread: pongs handled hundreds of ms late, one prompt.
  for (const late of [400, 300, 5, 500, 450, 350]) now = exchange(clock, now + 200, 9000, 2, 2 + late);
  assert.ok(clock.getPing() > 300, `inflated: ${clock.getPing()}`);
  assert.ok(clock.getJitter() > 50);
  const offset = clock.getOffset();
  const target = clock.getTargetOffset();
  clock.resetPing();
  assert.equal(clock.getPing(), clock.getBestRtt(), 'the best round trip, until fresh samples come');
  assert.equal(clock.getBestRtt(), 9);
  assert.equal(clock.getJitter(), 0);
  assert.equal(clock.getOffset(), offset, 'the clock sync keeps its window');
  assert.equal(clock.getTargetOffset(), target);
  // Fresh samples only from here: the median of what came after the reset.
  now = exchange(clock, now + 1000, 9000, 10, 10);
  assert.equal(clock.getPing(), 20);
  now = exchange(clock, now + 1000, 9000, 12, 12);
  assert.equal(clock.getPing(), 22);
});
