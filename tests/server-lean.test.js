// Peek & fire on the server (CONTRACT 5.2 rule 14, 6.3): free for every player. The lean bits a
// client sends reach the sim as sent, roomState carries no lean flag, and held lean keys are a
// steady hand to the AFK clock. (Before 2026-11-20 an access hook masked them; it is gone.)
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../server/testkit.js';
import { initMaps } from '../shared/maps/index.js';
import { simStatus } from '../shared/simStatus.js';
import { BUTTON, LEAN_BUTTONS, PHASE, PREROUND_MS, SPAWN_PROTECTION } from '../shared/constants.js';
import { S2C, decode } from '../shared/protocol.js';

const status = simStatus();
const needsSim = { skip: status.all ? false : `shared/sim placeholders: ${status.placeholders.join(', ')}` };
const LIVE_AFTER = PREROUND_MS / 1000 + SPAWN_PROTECTION + 0.3;

before(async () => {
  await initMaps({ build: true });
});

/** A live two-human match. */
function live() {
  const h = createHarness({ humans: 2 });
  h.run(LIVE_AFTER);
  assert.equal(h.match.phase, PHASE.LIVE);
  return h;
}

test('lean: every human leans with the bits it sends, and a held lean key blocks its sprint', needsSim, () => {
  const h = live();
  const [a, b] = h.clients;
  a.buttons = BUTTON.LEAN_RIGHT;
  b.buttons = BUTTON.FORWARD | BUTTON.SPRINT | BUTTON.LEAN_LEFT;
  h.run(30 / 60);
  assert.equal(h.player(a).state.lean, 1);
  const sb = h.player(b).state;
  assert.equal(sb.lean, -1);
  assert.ok(!sb.sprinting, 'a lean key blocks the sprint (5.2 rule 14)');
  assert.equal(sb.prevButtons & LEAN_BUTTONS, BUTTON.LEAN_LEFT, 'the sim saw the bits as sent');
});

test('lean: roomState carries no lean flag', needsSim, () => {
  const h = live();
  const frames = h.clients[0].conn.frames.map(decode).filter((m) => m && m.t === S2C.ROOM_STATE);
  assert.ok(frames.length > 0);
  for (const m of frames) assert.deepEqual(Object.keys(m).sort(), ['room', 't', 'you']);
});

test('lean: held lean keys are not fresh input on every tick (the AFK clock sees a steady hand)', needsSim, () => {
  const h = live();
  const [a] = h.clients;
  a.buttons = BUTTON.LEAN_RIGHT;
  h.run(0.2);
  const since = h.player(a).lastInputChangeAt;
  h.run(1);
  assert.equal(h.player(a).lastInputChangeAt, since, 'the same held keys are no new input');
  assert.equal(h.player(a).state.lean, 1);
});

test('lean: a mid-match joiner leans from its first live ticks', needsSim, () => {
  const h = live();
  const c = h.join('Late One');
  h.runUntil(() => !!h.player(c)?.state.alive && h.player(c).state.spawnProt === 0, 10);
  c.buttons = BUTTON.LEAN_LEFT;
  h.run(0.5);
  assert.equal(h.player(c).state.lean, -1);
});
