import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCmdQueue, flushCmdQueue, rebaseCmdQueue, pushCmds, planTick, shiftCmd, TICK_WAIT, TICK_IDLE } from '../shared/cmdQueue.js';
import {
  CMD_QUEUE_MAX, CMD_STARVE_GRACE_TICKS, CMD_STALL_GRACE_TICKS, CMD_STALL_REFILL_TICKS, CMD_CREDIT_PER_TICK, CMD_CREDIT_MAX, CMD_CREDIT_STALL_MAX,
} from '../shared/constants.js';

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

/** Steady play, then nothing for `stall` ticks, then every held cmd at once with the next one. */
function stallThenBurst(stall, steady = 120) {
  const q = createCmdQueue();
  let seq = 1;
  simulate(q, steady, () => [cmd(seq++)]);
  const held = [];
  const log = simulate(q, stall, () => {
    held.push(cmd(seq++));
    return [];
  });
  let after = -1;
  for (let t = 0; t < 120 && after < 0; t++) {
    simulate(q, 1, () => (t === 0 ? [...held.splice(0), cmd(seq++)] : [cmd(seq++)]));
    if (q.cmds.length <= 1) after = t;
  }
  return { q, log, after };
}

test('a Wi-Fi stall of 250 / 400 / 500 ms: waited out to 300 ms, then caught up within a quarter second', () => {
  // The hosting laptop's Wi-Fi stalls the link for 150-730 ms about once a minute (lag pass,
  // 2026-11-20): every cmd of the stall arrives at once afterwards. Coasting the body meanwhile is a
  // step the client never predicted (a snap back), and a backlog the credit cannot absorb drains at
  // 0.05 cmds per tick: seconds of late input after every hiccup.
  for (const stall of [15, 24, 30]) {
    const { q, log, after } = stallThenBurst(stall);
    assert.equal(log.idle, Math.max(0, stall - CMD_STALL_GRACE_TICKS), `${stall} ticks: coasted only beyond the stall grace`);
    assert.ok(after >= 0 && after <= 15, `${stall} ticks: the backlog is gone ${after} ticks after the burst (${q.cmds.length} still queued)`);
    assert.equal(q.dropped, 0, `${stall} ticks: the documented stall drops no cmd`);
  }
});

test('the documented stalls (1.3-2.6 s and 3 s) are held whole; only a flood above the cap drops', () => {
  // The public link stalls 1.3-2.6 s now and then and a busy server loop 1.7 s
  // (server-stall-burst.test.js): 78-156 cmds at 60 Hz, up to 180 for a 3 s stall, all
  // arriving at once. Every one must stay queued: a dropped cmd is one the server never
  // simulates, so its reload/switch/cook timer comes up short and its press edges are lost.
  for (const stall of [78, 156, 180]) {
    const q = createCmdQueue();
    let seq = 1;
    simulate(q, 120, () => [cmd(seq++)]);
    const held = [];
    simulate(q, stall, () => {
      held.push(cmd(seq++));
      return [];
    });
    assert.equal(pushCmds(q, [...held, cmd(seq++)]), stall + 1);
    assert.equal(q.dropped, 0, `${stall} ticks: every cmd was queued`);
    assert.equal(q.cmds.length, stall + 1, `${stall} ticks: the whole burst waits`);
  }
  // Above the cap only the excess goes, and it is the oldest: the newest cap cmds are kept.
  const q = createCmdQueue();
  const total = CMD_QUEUE_MAX + 80;
  for (let i = 0; i < total; i += 8) pushCmds(q, range(1 + i, Math.min(8, total - i)));
  assert.equal(q.cmds.length, CMD_QUEUE_MAX);
  assert.equal(q.dropped, total - CMD_QUEUE_MAX);
  assert.equal(q.cmds[0].seq, total - CMD_QUEUE_MAX + 1);
});

test('lag switching is not free: only an occasional stall is forgiven, repeated holds are coasted as on main', () => {
  // A client that holds its cmds for 17 ticks out of every 24 (a lag switch): the first hold may be
  // a real stall, the next ones are coasted after the base grace, as before the stall grace existed.
  const q = createCmdQueue();
  let seq = 1;
  simulate(q, 600, () => [cmd(seq++)]);
  const held = [];
  const pulse = (t) => {
    if (t % 24 < 17) {
      held.push(cmd(seq++));
      return [];
    }
    return [...held.splice(0), cmd(seq++)];
  };
  const first = simulate(q, 24, pulse);
  assert.equal(first.idle, 0, 'the first hold is forgiven');
  const rest = simulate(q, 6000, (t) => pulse(t + 24));
  assert.ok(rest.idle >= 200, `repeated holds are coasted (${rest.idle} idle steps; main: 260)`);
  // An honest link: the same 17-tick stall once a minute is forgiven every time.
  const honest = createCmdQueue();
  let s2 = 1;
  const h = [];
  const wifi = simulate(honest, 3600 * 3, (t) => {
    if (t % 3600 >= 600 && t % 3600 < 617) {
      h.push(cmd(s2++));
      return [];
    }
    return [...h.splice(0), cmd(s2++)];
  });
  assert.equal(wifi.idle, 0, 'a stall a minute is always forgiven');
  assert.ok(CMD_STALL_REFILL_TICKS >= 300 && CMD_STALL_REFILL_TICKS <= 3600);
});

test('a respawn does not keep the stall bank', () => {
  // Silent while dead (no cmds for 4 s), then a flood the moment the body is back.
  const q = createCmdQueue();
  let seq = 1;
  simulate(q, 600, () => [cmd(seq++)]);
  simulate(q, 240, () => []);
  flushCmdQueue(q);
  assert.ok(q.credit <= CMD_CREDIT_MAX, `credit at the spawn ${q.credit.toFixed(2)}`);
  pushCmds(q, range(seq, CMD_QUEUE_MAX));
  seq += CMD_QUEUE_MAX;
  const flood = simulate(q, 12, () => [cmd(seq++)]);
  assert.ok(flood.steps <= 12 * CMD_CREDIT_PER_TICK + CMD_CREDIT_MAX, `${flood.steps} steps in the first 12 ticks`);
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
  assert.equal(stalled.wait, CMD_STALL_GRACE_TICKS, 'a full stall budget waits the stall grace out');
  assert.equal(stalled.idle, 120 - CMD_STALL_GRACE_TICKS, 'the stalled body is coasted by idle steps');
  assert.ok(CMD_STARVE_GRACE_TICKS < CMD_STALL_GRACE_TICKS);
  pushCmds(q, range(seq, 8));
  pushCmds(q, range(seq + 8, 8));
  pushCmds(q, range(seq + 16, 8));
  pushCmds(q, range(seq + 24, 6));
  const burst = simulate(q, 10, () => []);
  assert.ok(burst.steps <= 10 * CMD_CREDIT_PER_TICK + CMD_CREDIT_STALL_MAX, `burst is bounded (${burst.steps})`);
});

test('sequence rule: duplicates are ignored, a gap is rejected and never re-based', () => {
  const q = createCmdQueue();
  assert.equal(pushCmds(q, range(50, 3)), 3);
  assert.equal(pushCmds(q, range(50, 3)), 0, 'a resent message adds nothing');
  assert.equal(pushCmds(q, [cmd(52), cmd(53)]), 1, 'only the new one');
  assert.equal(q.lastQueuedSeq, 53);
  // gap: 54 is missing. The base must not move (re-basing let a client skip
  // seqs and pick its (playerId, seq) spread seeds); only filling the hole does.
  assert.equal(pushCmds(q, [cmd(55), cmd(56)]), -1);
  assert.equal(q.cmds.length, 4, 'neither cmd of the offending message was queued');
  assert.equal(q.lastQueuedSeq, 53, 'not re-based to the offending seq');
  assert.equal(pushCmds(q, [cmd(56), cmd(57)]), -1, 'still gapped: 54 is still missing');
  assert.equal(q.lastQueuedSeq, 53);
  assert.equal(pushCmds(q, [cmd(54), cmd(55), cmd(56)]), 3, 'resending from the missing seq recovers');
  assert.equal(q.lastQueuedSeq, 56);
  // a jump far ahead (seed picking) is a gap as well, and moves nothing
  assert.equal(pushCmds(q, [cmd(900000)]), -1);
  assert.equal(q.lastQueuedSeq, 56);
});

test('sequence rule: a rebind re-bases the queue (dead-socket loss), a gap alone never does', () => {
  const q = createCmdQueue();
  assert.equal(pushCmds(q, range(50, 3)), 3);
  // INPUT in flight on the dead socket is lost: the rejoined client's next seq
  // (55) has already advanced past the loss (53, 54 never arrive).
  assert.equal(pushCmds(q, [cmd(55)]), -1, 'still gapped before the rebind');
  rebaseCmdQueue(q);
  assert.equal(q.cmds.length, 3, 'cmds already queued are kept');
  assert.equal(pushCmds(q, [cmd(55), cmd(56)]), 2, 'the first cmd after the rebind fixes the new base');
  assert.equal(q.lastQueuedSeq, 56);
  assert.equal(pushCmds(q, [cmd(58)]), -1, 'a later gap on the live socket is refused again');
});

test('overflow drops the oldest only above the cap; a respawn flush keeps the sequence position', () => {
  const q = createCmdQueue();
  const total = CMD_QUEUE_MAX + 80;
  for (let i = 0; i < total; i += 8) pushCmds(q, range(1 + i, 8));
  assert.equal(q.cmds.length, CMD_QUEUE_MAX);
  assert.equal(q.dropped, 80);
  assert.equal(q.cmds[0].seq, total - CMD_QUEUE_MAX + 1);
  flushCmdQueue(q);
  assert.equal(q.cmds.length, 0);
  assert.equal(q.lastQueuedSeq, total);
  assert.equal(pushCmds(q, [cmd(total + 1)]), 1);
  assert.equal(pushCmds(q, [cmd(5)]), 0);
});
