// Netcode ack/delta edges (CONTRACT 4.5): what the server does with an ack that names no
// frame it sent (0, the next seq, a future one, a regressed one, an evicted one), and what a
// client's reader does with a delta whose base it never rebuilt (a lost frame, a fresh socket).
// Pinned: one frame per snapshot whatever the ack; a whole frame whenever the ack cannot be a
// baseline; a delta against an older one when it can; a reader that drops its ack to 0 so the
<// next frame comes whole; and a future cmd ack in a snapshot that is taken as truth, never replayed.
// An ack-only input message (no cmds) decodes and refreshes just the baseline; an oversized one
// still fails whole; and a zero-cmd input adopts its ack while queueing nothing.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../server/testkit.js';
import { initMaps, loadMap } from '../shared/maps/index.js';
import { createSnapshotReader, decode, encodeInput, HOT, SNAPSHOT_HISTORY } from '../shared/protocol.js';
import { MAX_CMDS_PER_MESSAGE, SNAPSHOT_EVERY, PREROUND_MS, SPAWN_PROTECTION, TEAM, BUTTON } from '../shared/constants.js';
import { createPrediction, RECONCILE } from '../client/src/game/prediction.js';
import { createPlayerState, clonePlayerState, resetForSpawn, playerStatesEqual } from '../shared/playerState.js';
import { DEFAULT_LOADOUT } from '../shared/loadouts.js';
import { createWorld } from '../shared/sim/world.js';

const LIVE_AFTER = PREROUND_MS / 1000 + SPAWN_PROTECTION + 0.3;

let mapDef = null;
let world = null;
before(async () => {
  await initMaps({ build: true });
  mapDef = await loadMap('testrange');
  world = createWorld(mapDef);
});

const isSnapshotFrame = (f) => typeof f !== 'string' && f[0] === HOT.SNAPSHOT;
/** Frame number and baseline distance of a binary frame (its first two varints after the code). */
function frameHead(f) {
  let pos = 1;
  const uv = () => {
    let out = 0;
    let scale = 1;
    for (;;) {
      const b = f[pos++];
      out += (b & 0x7f) * scale;
      if (b < 0x80) return out;
      scale *= 128;
    }
  };
  const seq = uv();
  return { seq, back: uv() };
}

/** One tick, plus the one that makes it a snapshot tick: exactly one snapshot frame. */
function snapshotTick(h) {
  h.tick();
  if (h.match.tick % SNAPSHOT_EVERY !== 0) h.tick();
}

const framesOf = (c) => c.conn.frames.filter(isSnapshotFrame);
const lastHead = (c) => frameHead(framesOf(c).at(-1));

test('an ack that names no frame this socket was sent is recorded as given and buys a whole frame, never a second one', () => {
  const h = createHarness({ humans: 2 });
  const [a] = h.clients;
  h.run(LIVE_AFTER);
  const p = h.player(a);
  snapshotTick(h);
  const seq = lastHead(a).seq;
  assert.ok(seq > SNAPSHOT_HISTORY, `enough frames to fill the history (${seq})`);
  // The wire takes any safe integer >= 0 as the ack (protocol.js decodeInput), so a future one reaches onInput.
  const cmd = { seq: p.state.lastSeq + 1, buttons: 0, yaw: 0, pitch: 0, slot: 0, rt: 0 };
  assert.equal(decode(encodeInput([cmd], 1, seq + 1000)).ack, seq + 1000);
  for (const [kind, why] of [
    ['zero', 'no ack'],
    ['negative', 'not a frame number'],
    ['next', 'the very next frame, not sent yet'],
    ['future', 'a thousand frames ahead'],
    ['max', 'the largest safe integer'],
  ]) {
    const cur = lastHead(a).seq;
    const ack = kind === 'zero' ? 0 : kind === 'negative' ? -5 : kind === 'next' ? cur + 1 : kind === 'future' ? cur + 1000 : Number.MAX_SAFE_INTEGER;
    a.ackFrom = () => ack;
    const before = framesOf(a).length;
    snapshotTick(h);
    const frames = framesOf(a);
    assert.equal(frames.length, before + 1, `${why}: one frame per snapshot, never a resend`);
    assert.equal(p.snapAck, ack > 0 ? ack : 0, `${why}: recorded as given (match.js onInput clamps nothing)`);
    const head = frameHead(frames.at(-1));
    assert.equal(head.seq, cur + 1, `${why}: exactly the next frame`);
    assert.equal(head.back, 0, `${why}: a whole frame (snapshot.js baselineFor)`);
    assert.ok(decode(frames.at(-1))?.snap, `${why}: the whole frame rebuilds on its own`);
  }
  // The client's own reader ack names a frame this socket was sent: a delta again.
  a.ackFrom = null;
  snapshotTick(h);
  const head = lastHead(a);
  assert.ok(head.back > 0, 'a delta');
  assert.equal(head.seq - head.back, p.snapAck);
});

test('an ack that goes backwards is used as given: a delta against the older frame, one frame per snapshot, whole again only once that frame is evicted', () => {
  const h = createHarness({ humans: 2 });
  const [a] = h.clients;
  h.run(LIVE_AFTER);
  const p = h.player(a);
  for (let i = 0; i < 6; i++) snapshotTick(h);
  const newest = lastHead(a).seq;
  const older = newest - 5;
  a.ackFrom = () => older;
  let before = framesOf(a).length;
  snapshotTick(h);
  const head = lastHead(a);
  assert.equal(p.snapAck, older, 'a regression is not max()ed: the server takes the number it was given');
  assert.equal(head.seq, newest + 1);
  assert.equal(head.seq - head.back, older, 'a delta against the older frame');
  assert.equal(framesOf(a).length, before + 1, 'one frame, no resend of the frames in between');
  // It rebuilds: the whole stream through one reader, the last snapshot on the tick it was built.
  const reader = createSnapshotReader();
  const msgs = framesOf(a).map((f) => decode(f, reader));
  assert.ok(msgs.every((m) => m?.snap), 'every frame rebuilds');
  assert.equal(msgs.at(-1).snap.tick, h.match.tick);
  // The ack never moves again: each snapshot is one frame; whole frames only after the base is evicted.
  const backs = [];
  for (let i = 0; i < SNAPSHOT_HISTORY + 6; i++) {
    before = framesOf(a).length;
    snapshotTick(h);
    const frames = framesOf(a);
    assert.equal(frames.length, before + 1, `snapshot ${i}: one frame, no storm`);
    const hd = frameHead(frames.at(-1));
    backs.push(hd.back);
    if (hd.seq - older <= SNAPSHOT_HISTORY) assert.equal(hd.seq - hd.back, older, `snapshot ${i}: still the older base`);
    else assert.equal(hd.back, 0, `snapshot ${i}: the base is evicted, a whole frame`);
  }
  assert.ok(backs.some((b) => b > 0) && backs.some((b) => b === 0), 'both behaviours seen');
  // A fresh ack: a delta against the newest frame again.
  a.ackFrom = null;
  snapshotTick(h);
  assert.equal(lastHead(a).back, 1);
});

test('a delta whose base this reader never rebuilt is refused, and the reader asks for a whole frame (ack 0)', () => {
  const h = createHarness({ humans: 2 });
  const [a] = h.clients;
  h.run(LIVE_AFTER);
  for (let i = 0; i < 4; i++) snapshotTick(h);
  const frames = framesOf(a);
  const heads = frames.map(frameHead);
  // A delta a few frames in, against the frame just before it, so the frames before the base were rebuilt.
  const at = heads.findIndex((hd, k) => k >= 3 && hd.back === 1 && heads[k + 1]?.back === 1);
  assert.ok(at > 0, 'a delta exists');
  const base = heads[at].seq - heads[at].back;
  // A client that never rebuilt the base (that frame was lost): every frame but the base.
  const reader = createSnapshotReader();
  for (let k = 0; k < at; k++) if (heads[k].seq !== base) decode(frames[k], reader);
  assert.equal(reader.ack(), heads[at - 2].seq, 'older frames were rebuilt');
  assert.equal(decode(frames[at], reader), null, 'a delta against a frame this reader never saw');
  assert.equal(reader.ack(), 0, 'the reader asks for a whole frame');
  assert.equal(decode(frames[at + 1], reader), null, 'and the next delta still has no base');
  assert.equal(reader.ack(), 0);
  // The server sees the 0 and sends a whole frame: it resyncs the reader, and deltas resume.
  a.ackFrom = () => 0;
  snapshotTick(h);
  const full = framesOf(a).at(-1);
  assert.equal(frameHead(full).back, 0);
  assert.ok(decode(full, reader)?.snap, 'a whole frame resyncs the reader');
  assert.equal(reader.ack(), frameHead(full).seq);
  a.ackFrom = null;
  snapshotTick(h);
  const next = framesOf(a).at(-1);
  assert.equal(frameHead(next).back, 1);
  const msg = decode(next, reader);
  assert.ok(msg?.snap, 'the deltas after it rebuild');
  assert.equal(msg.snap.tick, h.match.tick);
});

test('after a reconnect (a reset reader) the next delta of the same stream is refused; a whole frame rebuilds and deltas resume', () => {
  const h = createHarness({ humans: 2 });
  const [a] = h.clients;
  h.run(LIVE_AFTER);
  for (let i = 0; i < 3; i++) snapshotTick(h);
  const reader = createSnapshotReader();
  for (const f of framesOf(a)) assert.ok(decode(f, reader)?.snap);
  const acked = reader.ack();
  assert.ok(acked > 0);
  reader.reset(); // the socket was replaced: the old socket's frames mean nothing
  assert.equal(reader.ack(), 0);
  // The server still holds the frame the old socket acked: the next frame is a delta against it.
  a.ackFrom = () => acked;
  snapshotTick(h);
  const delta = framesOf(a).at(-1);
  assert.ok(frameHead(delta).back > 0);
  assert.equal(decode(delta, reader), null, 'a delta against frames this reader never saw');
  assert.equal(reader.ack(), 0, 'the reader asks for a whole frame');
  a.ackFrom = () => 0;
  snapshotTick(h);
  const full = framesOf(a).at(-1);
  assert.equal(frameHead(full).back, 0);
  assert.ok(decode(full, reader)?.snap, 'a whole frame rebuilds the fresh reader');
  assert.equal(reader.ack(), frameHead(full).seq);
  a.ackFrom = null;
  snapshotTick(h);
  const next = framesOf(a).at(-1);
  assert.equal(frameHead(next).back, 1);
  assert.ok(decode(next, reader)?.snap, 'and deltas resume');
  assert.equal(reader.ack(), frameHead(next).seq);
});

test('an ack-only input message queues no cmd but refreshes the baseline it names; an oversized one is still malformed whole', () => {
  assert.deepEqual(decode(encodeInput([], 0, 42)), { t: 'input', cmds: [], ack: 42 });
  const cmd = { seq: 1, buttons: 0, yaw: 0, pitch: 0, slot: 0, rt: 0 };
  assert.equal(decode(encodeInput(Array(MAX_CMDS_PER_MESSAGE + 1).fill(cmd))), null, 'more than MAX_CMDS_PER_MESSAGE fails whole');
  const h = createHarness({ humans: 2 });
  const [a] = h.clients;
  h.run(LIVE_AFTER);
  const p = h.player(a);
  snapshotTick(h);
  const head = lastHead(a);
  // No cmd is sent: only the ack moves, and the next snapshot is a delta against it.
  assert.equal(h.match.onInput(p.id, [], head.seq), true);
  assert.equal(p.snapAck, head.seq);
  snapshotTick(h);
  assert.equal(lastHead(a).seq - lastHead(a).back, head.seq, 'a delta against the ack-only baseline');
});

test('a snapshot naming a cmd seq the client never sent is applied whole, without replaying the future', () => {
  const s = createPlayerState(1);
  s.team = TEAM.ALPHA;
  const sp = mapDef.spawns.alpha[0];
  resetForSpawn(s, sp.x, sp.y, sp.z, sp.yaw, DEFAULT_LOADOUT);
  const pred = createPrediction();
  pred.adopt(s);
  for (let i = 0; i < 5; i++) pred.step(world, 0.3 + i * 0.1, 0.05, 1000 + i * 16, BUTTON.FORWARD, 0, true);
  const seq = pred.getSeq();
  // A future ack whose state is the prediction: no correction (the fast path is skipped, nothing is replayed).
  assert.equal(pred.reconcile(clonePlayerState(pred.cur), seq + 100, world), RECONCILE.IN_SYNC);
  assert.equal(pred.stats.corrections, 0);
  // A future ack whose state differs: the server state is taken whole; no cmd from the future is replayed.
  const truth = clonePlayerState(pred.cur);
  truth.x += 1;
  assert.equal(pred.reconcile(truth, seq + 1000, world), RECONCILE.CORRECTED);
  assert.ok(playerStatesEqual(pred.cur, truth));
  // A genuine ack after it still reconciles: the future number poisoned nothing.
  for (let i = 0; i < 3; i++) pred.step(world, 0.5, 0.1, 2000 + i, BUTTON.FORWARD, 0, true);
  assert.equal(pred.reconcile(clonePlayerState(pred.cur), pred.getSeq(), world), RECONCILE.IN_SYNC);
  assert.equal(pred.stats.corrections, 1, 'only the future ack that differed');
});

test('a zero-cmd input reaching onInput adopts its ack, queues nothing and counts no gap; a garbage ack never decodes', () => {
  const h = createHarness({ humans: 2 });
  const [a] = h.clients;
  h.run(LIVE_AFTER);
  const p = h.player(a);
  for (let i = 0; i < 4; i++) snapshotTick(h);
  const newest = lastHead(a).seq;
  // ack-only on the wire (DS274 widens decodeInput/CLIENT_CHECKS to 0 cmds): a garbage ack
  // makes the whole frame malformed, so the gateway drops it before onInput and its ack is
  // never adopted (CONTRACT 4.5 malformed rule).
  for (const junk of ['[1,-5]', '[1,1.5]', '[1,"x"]', '[1,null]']) assert.equal(decode(junk), null, junk);
  const queued = p.cmdQueue.cmds.length;
  // Downstream of decode the empty message is already safe: onInput adopts the ack before
  // queueing, pushCmds([]) accepts 0 and bases/gaps nothing.
  assert.equal(h.match.onInput(p.id, [], newest), true, 'no cmds: no sequence gap');
  assert.equal(p.snapAck, newest);
  assert.equal(p.cmdQueue.cmds.length, queued, 'nothing queued');
  // Backwards and future acks are taken as given, exactly as with cmds present.
  assert.equal(h.match.onInput(p.id, [], newest - 3), true);
  assert.equal(p.snapAck, newest - 3);
  assert.equal(h.match.onInput(p.id, [], newest + 1000), true);
  assert.equal(p.snapAck, newest + 1000);
  // A garbage ack handed over directly is sanitized to 0 (the next frame comes whole).
  assert.equal(h.match.onInput(p.id, [], 'x'), true);
  assert.equal(p.snapAck, 0);
  assert.equal(p.cmdQueue.cmds.length, queued, 'still nothing queued');
  // And the adopted ack steers the next snapshot: a delta against the acked frame.
  a.sending = false; // the kit sends no cmd of its own, so the zero-cmd ack is the last word
  try {
    assert.equal(h.match.onInput(p.id, [], newest), true);
    snapshotTick(h);
    const head = lastHead(a);
    assert.equal(head.seq - head.back, newest, 'a delta against the frame the zero-cmd input acked');
  } finally {
    a.sending = true;
  }
});
