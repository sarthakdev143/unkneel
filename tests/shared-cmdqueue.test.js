import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCmdQueue, flushCmdQueue, pushCmds, planTick, shiftCmd, TICK_WAIT, TICK_IDLE } from '../shared/cmdQueue.js';
import { CMD_QUEUE_MAX, CMD_STARVE_GRACE_TICKS, CMD_CREDIT_PER_TICK, CMD_CREDIT_MAX, CMD_CREDIT_STALL_MAX } from '../shared/constants.js';

const cmd = (seq) => ({ seq, buttons: 0, yaw: 0, pitch: 0, slot: 0, rt: 0 });
const range = (from, n) => Array.from({ length: n }, (_, i) => cmd(from + i));

/** Run `ticks` server ticks; `arrive(tick)` returns the cmds that arrive before that tick. */
function simulate(q, ticks, arrive) {
  const log = { steps: 0, idle: 0, wait: 0, applied: [], maxQueue: 0 };
  for (let t = 0; t < ticks; t++) {
    const incoming = arrive(t);
    if (incoming && incoming.length) pushCmds(q, incoming);
    log.maxQueue = Math.max(log.maxQueue, q.cmds.length);
    const plan = planTick(q);
    if (plan === TICK_WAIT) log.wait++;
    else if (plan === TICK_IDLE) log.idle++;
    else {
      for (let i = 0; i < plan; i++) log.applied.push(shiftCmd(q).seq);
      log.steps += plan;
    }
  }
  return log;
}

test('a steady 60 Hz client is simulated one cmd per tick, in order', () => {
  const q = createCmdQueue();
  const log = simulate(q, 300, (t) => [cmd(1000 + t)]);
  assert.equal(log.steps, 300);
  assert.equal(log.idle + log.wait, 0);
  assert.deepEqual(log.applied.slice(0, 3), [1000, 1001, 1002], 'the first cmd may carry any seq');
  assert.equal(log.applied[299], 1299);
  assert.ok(log.maxQueue <= 1);
});

test('a late cmd is waited for, then caught up: never an invented step', () => {
  const q = createCmdQueue();
  let seq = 1;
  // 60 Hz with a 3-tick hitch at tick 20: the three missing cmds arrive together with the next one.
  const log = simulate(q, 60, (t) => {
    if (t >= 20 && t < 23) return [];
    if (t === 23) return [cmd(seq++), cmd(seq++), cmd(seq++), cmd(seq++)];
    return [cmd(seq++)];
  });
  assert.equal(log.wait, 3, 'three ticks of grace');
  assert.equal(log.idle, 0, 'no idle step for a short hitch');
  assert.ok(q.cmds.length <= 1, 'the backlog is gone (at most the one-cmd jitter buffer remains)');
  assert.equal(log.steps + q.cmds.length, 60, 'every cmd was simulated exactly once or is still waiting');
  assert.deepEqual(log.applied, range(1, log.steps).map((c) => c.seq), 'in order, none skipped, none repeated');
  assert.equal(q.dropped, 0);
});

test('a 250 ms link stall (a Wi-Fi hiccup) is waited out, then caught up within a few ticks', () => {
  // The hosting laptop's Wi-Fi and the tunnel stall a few times a minute for 150-500 ms (lag pass,
  // 2026-11-20): every cmd of the stall arrives at once afterwards. Coasting the body meanwhile is a
  // step the client never predicted (a snap back), and a backlog the credit cannot absorb drains at
  // 0.05 cmds per tick: seconds of late input after every hiccup.
  const STALL = 15;
  const q = createCmdQueue();
  let seq = 1;
  simulate(q, 120, () => [cmd(seq++)]);
  const held = [];
  const log = simulate(q, 60, (t) => {
    if (t < STALL) {
      held.push(cmd(seq++));
      return [];
    }
    if (t === STALL) return [...held.splice(0), cmd(seq++)];
    return [cmd(seq++)];
  });
  assert.equal(log.idle, 0, 'no idle step: the body is not coasted through a stall it will be told about');
  assert.equal(log.wait, STALL);
  assert.equal(log.steps + q.cmds.length, seq - 1 - 120, 'every cmd simulated once or still waiting');
  const drained = simulate(q, 1, () => [cmd(seq++)]);
  assert.ok(q.cmds.length <= 1, `the backlog is gone a few ticks after the burst (${q.cmds.length} still queued)`);
  assert.equal(drained.idle, 0);
  assert.equal(q.dropped, 0);
});

test('low frame rates (cmds in bursts) never trigger idle steps or drops', () => {
  for (const perFrame of [2, 3, 5]) {
    const q = createCmdQueue();
    let seq = 1;
    const log = simulate(q, 600, (t) => (t % perFrame === 0 ? range((seq += perFrame) - perFrame, perFrame) : []));
    assert.equal(log.idle, 0, `${perFrame} cmds per frame`);
    assert.equal(q.dropped, 0);
    assert.ok(log.steps >= 600 - perFrame, `all cmds simulated (${log.steps})`);
    assert.ok(log.maxQueue <= perFrame + 2);
  }
});

test('flooding cmds cannot speed a player up beyond the credit rate', () => {
  const q = createCmdQueue();
  let seq = 1;
  const ticks = 600;
  const log = simulate(q, ticks, () => range((seq += 3) - 3, 3)); // 180 cmds per second
  assert.ok(log.steps <= ticks * CMD_CREDIT_PER_TICK + CMD_CREDIT_MAX, `at most 1.05 steps per tick (${log.steps})`);
  assert.ok(log.steps >= ticks, 'but never starved either');
  assert.ok(q.cmds.length <= CMD_QUEUE_MAX);
  assert.ok(q.dropped > 0, 'the surplus was discarded unsimulated');
  // The applied cmds are still strictly increasing (drops only skip forward).
  for (let i = 1; i < log.applied.length; i++) assert.ok(log.applied[i] > log.applied[i - 1]);
});

test('steady play banks at most CMD_CREDIT_MAX: a client that never stalled cannot burst further ahead', () => {
  // The headroom banks 0.05 a tick: after ten seconds of steady play a flood may only spend the
  // steady bank, not the larger one a stall the server waited out earns.
  const q = createCmdQueue();
  let seq = 1;
  simulate(q, 600, () => [cmd(seq++)]);
  assert.ok(q.credit <= CMD_CREDIT_MAX + 1e-9, `banked ${q.credit.toFixed(2)}`);
  pushCmds(q, range(seq, CMD_QUEUE_MAX));
  seq += CMD_QUEUE_MAX;
  const flood = simulate(q, 7, () => [cmd(seq++)]);
  assert.ok(flood.steps <= 7 * CMD_CREDIT_PER_TICK + CMD_CREDIT_MAX, `${flood.steps} steps in 7 ticks`);
  assert.ok(flood.steps <= 15, `a steady client stays within a 130 ms burst (${flood.steps} steps in 7 ticks)`);
  assert.ok(CMD_CREDIT_STALL_MAX > CMD_CREDIT_MAX);
});

test('stall-then-burst gains nothing: banked credit is capped', () => {
  const q = createCmdQueue();
  // 2 seconds of normal play, then nothing for 2 seconds, then a burst of 30 withheld cmds.
  let seq = 1;
  simulate(q, 120, () => [cmd(seq++)]);
  const stalled = simulate(q, 120, () => []);
  assert.equal(stalled.wait, CMD_STARVE_GRACE_TICKS);
  assert.equal(stalled.idle, 120 - CMD_STARVE_GRACE_TICKS, 'the stalled body is coasted by idle steps');
  pushCmds(q, range(seq, 8));
  pushCmds(q, range(seq + 8, 8));
  pushCmds(q, range(seq + 16, 8));
  pushCmds(q, range(seq + 24, 6));
  const burst = simulate(q, 10, () => []);
  assert.ok(burst.steps <= 10 * CMD_CREDIT_PER_TICK + CMD_CREDIT_STALL_MAX, `burst is bounded (${burst.steps})`);
});

test('sequence rule: duplicates are ignored, a gap is rejected and re-based', () => {
  const q = createCmdQueue();
  assert.equal(pushCmds(q, range(50, 3)), 3);
  assert.equal(pushCmds(q, range(50, 3)), 0, 'a resent message adds nothing');
  assert.equal(pushCmds(q, [cmd(52), cmd(53)]), 1, 'only the new one');
  assert.equal(q.lastQueuedSeq, 53);
  // gap: 54 is missing
  assert.equal(pushCmds(q, [cmd(55), cmd(56)]), -1);
  assert.equal(q.cmds.length, 4, 'neither cmd of the offending message was queued');
  assert.equal(q.lastQueuedSeq, 55, 're-based so the honest client recovers');
  assert.equal(pushCmds(q, [cmd(56), cmd(57)]), 2);
  // a jump far ahead (seed picking) is a gap as well
  assert.equal(pushCmds(q, [cmd(900000)]), -1);
});

test('overflow drops the oldest; a respawn flush keeps the sequence position', () => {
  const q = createCmdQueue();
  for (let i = 0; i < 10; i++) pushCmds(q, range(1 + i * 8, 8));
  assert.equal(q.cmds.length, CMD_QUEUE_MAX);
  assert.equal(q.dropped, 80 - CMD_QUEUE_MAX);
  assert.equal(q.cmds[0].seq, 80 - CMD_QUEUE_MAX + 1);
  flushCmdQueue(q);
  assert.equal(q.cmds.length, 0);
  assert.equal(q.lastQueuedSeq, 80);
  assert.equal(pushCmds(q, [cmd(81)]), 1);
  assert.equal(pushCmds(q, [cmd(5)]), 0);
});
