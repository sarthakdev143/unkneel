// The server's reload event carries `shells` (CONTRACT 4.5, PROTOCOL 44): the number of shells a
// shell gun's reload will seat (magSize - ammo, capped by the reserve), 0 for a magazine gun, so a
// remote client schedules one insert cue per shell from the weapon def's own timing.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../server/testkit.js';
import { initMaps } from '../shared/maps/index.js';
import { PHASE, BUTTON, PREROUND_MS, SPAWN_PROTECTION } from '../shared/constants.js';

before(async () => {
  await initMaps({ build: true });
});

const LIVE_AFTER = PREROUND_MS / 1000 + SPAWN_PROTECTION + 0.3;

/** A live match with the first client holding `primary`; the second client hears its events. */
function live(primary, setup) {
  const h = createHarness({ humans: 2 });
  const [a, b] = h.clients;
  h.run(0.2);
  h.chooseKit(a, { primary, secondary: 'p9', tactical: 'flash' });
  h.run(LIVE_AFTER);
  assert.equal(h.match.phase, PHASE.LIVE);
  setup(h.player(a).state);
  b.events.length = 0;
  return { h, a, b, s: h.player(a).state };
}

/** Press RELOAD for one tick, then run a little so the reload event reaches the other client. */
function reloadEvent({ h, a, b }) {
  a.buttons = BUTTON.RELOAD;
  h.tick();
  a.buttons = 0;
  h.run(0.1);
  const reloads = b.events.filter((e) => e.type === 'reload' && e.id === a.id);
  assert.equal(reloads.length, 1, 'one reload event');
  return reloads[0];
}

test('server: a tactical shotgun reload carries the shells it will seat (magSize - ammo)', () => {
  const m = live('hammer', (s) => { s.ammo[0] = 2; s.reserve[0] = 20; });
  const ev = reloadEvent(m);
  assert.equal(ev.w, 3, 'the Hammer-12 wire index');
  assert.equal(ev.empty, false);
  assert.equal(ev.shells, 4, '6 - 2 rounds left');
});

test('server: an empty shotgun reload is capped by the reserve', () => {
  const m = live('hammer', (s) => { s.ammo[0] = 0; s.reserve[0] = 3; });
  // An empty gun reloads by itself on the tick; no button needed.
  m.h.run(0.1);
  const reloads = m.b.events.filter((e) => e.type === 'reload' && e.id === m.a.id);
  assert.equal(reloads.length, 1, 'one reload event');
  assert.equal(reloads[0].empty, true);
  assert.equal(reloads[0].shells, 3, 'only the three shells in the reserve');
});

test('server: a magazine gun reload carries shells 0', () => {
  const m = live('kr7', (s) => { s.ammo[0] = 10; });
  const ev = reloadEvent(m);
  assert.equal(ev.empty, false);
  assert.equal(ev.shells, 0, 'a magazine gun has no shells');
});
