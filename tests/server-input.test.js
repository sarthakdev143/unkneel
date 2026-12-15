// The server's input policy as a client experiences it (CONTRACT 6.3 step 3):
// a short starve changes nothing, flooding cmds buys no extra simulation, a
// stalled client coasts, and a respawn is not disturbed by what was queued.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../server/testkit.js';
import { applyDamage } from '../server/combat.js';
import { initMaps } from '../shared/maps/index.js';
import { simStatus } from '../shared/simStatus.js';
import { C2S } from '../shared/protocol.js';
import {
  PHASE, BUTTON, ZONE, EQUIP_PHASE, PREROUND_MS, RESPAWN_DELAY, SPAWN_PROTECTION, TICK_MS, CMD_QUEUE_MAX, CMD_CREDIT_PER_TICK,
  CMD_CREDIT_STALL_MAX, CMD_STARVE_GRACE_TICKS, MOVE, MAX_CMDS_PER_MESSAGE, RELOAD,
} from '../shared/constants.js';
import { WEAPONS } from '../shared/weapons.js';

before(async () => {
  await initMaps({ build: true });
});

const status = simStatus();
const needsSim = { skip: status.all ? false : `shared/sim placeholders: ${status.placeholders.join(', ')}` };
const LIVE_AFTER = PREROUND_MS / 1000 + SPAWN_PROTECTION + 0.3;

function live(loadout, settings = {}) {
  const h = createHarness({ humans: 2, settings });
  // The economy (6.9) is Demolition's alone: the kit is bought there. In the other modes the kit is
  // chosen, and a change in the pre-round re-equips the player where it stands (a tick first: the
  // match is out of LOADING).
  h.run(0.2);
  if (loadout) h.chooseKit(h.clients[0], loadout);
  h.run(LIVE_AFTER);
  assert.equal(h.match.phase, PHASE.LIVE);
  return h;
}

/** Three server ticks pass without a cmd from `c`, then the late cmds arrive in one message. */
function hitch(h, c, ticks = 3) {
  c.sending = false;
  for (let i = 0; i < ticks; i++) h.tick();
  const cmds = [];
  for (let i = 0; i < ticks; i++) {
    c.seq += 1;
    cmds.push({ seq: c.seq, buttons: c.buttons, yaw: c.yaw, pitch: c.pitch, slot: c.slot, rt: Math.round(c.time) });
  }
  assert.equal(h.manager.handle(c.conn, { t: C2S.INPUT, cmds }), true);
  c.sending = true;
}

test('a 3-tick starve with FIRE held on a semi-automatic causes no second shot', needsSim, () => {
  const h = live({ primary: 'warden', secondary: 'p9', tactical: 'flash' });
  const [a, b] = h.clients;
  assert.equal(WEAPONS[a.self.weapons[0]].fireMode, 'semi');
  b.events.length = 0;
  a.buttons = BUTTON.FIRE;
  h.run(0.5);
  const shots = () => b.events.filter((e) => e.type === 'fire' && e.id === a.id).length;
  assert.equal(shots(), 1, 'one press, one round');
  const ammo = a.self.ammo[0];
  const acked = a.ack;
  hitch(h, a);
  assert.equal(h.player(a).state.lastSeq, acked, 'nothing was simulated while the cmds were late');
  h.run(0.5);
  assert.equal(shots(), 1, 'the starve was not seen as a release and a new press');
  assert.equal(a.self.ammo[0], ammo);
  assert.ok(a.seq - a.ack <= 2, `the late cmds were all simulated (seq ${a.seq}, ack ${a.ack})`);
  // A real release and press still fires.
  a.buttons = 0;
  h.run(0.3);
  a.buttons = BUTTON.FIRE;
  h.run(0.3);
  assert.equal(shots(), 2);
});

test('auto-reload: the server reloads a magazine emptied with FIRE held without the trigger being let go, and a held automatic fires again after it', needsSim, () => {
  for (const primary of ['warden', 'kr7']) {
    const h = live({ primary, secondary: 'p9', tactical: 'flash' });
    const [a, b] = h.clients;
    const def = WEAPONS[primary];
    const s = h.player(a).state;
    s.ammo[0] = 1;
    const reserve = s.reserve[0];
    b.events.length = 0;
    a.buttons = BUTTON.FIRE;
    h.run(0.5);
    const shots = () => b.events.filter((e) => e.type === 'fire' && e.id === a.id).length;
    assert.equal(shots(), 1, `${primary}: the last round`);
    assert.equal(a.buttons, BUTTON.FIRE, 'never let go');
    assert.ok(s.reloadPhase !== RELOAD.NONE && s.reloadEmpty, `${primary}: the server is reloading with the trigger held`);
    assert.equal(s.reserve[0] + s.ammo[0], reserve, 'nothing fired or lost meanwhile');
    h.run(def.reloadEmptyTime + 0.2);
    assert.equal(s.reloadPhase, RELOAD.NONE);
    // Still held: an automatic resumes, a semi-automatic waits for a fresh press.
    assert.equal(shots() > 1, def.fireMode === 'auto', `${primary}: ${shots()} rounds after the reload with the trigger held`);
    h.drain();
    assert.deepEqual(a.conn.errors, []);
  }
});

test('a 3-tick starve while cooking a grenade does not throw it, and ADS stays up', needsSim, () => {
  const h = live();
  const [a, b] = h.clients;
  b.events.length = 0;
  a.buttons = BUTTON.LETHAL;
  h.run(0.6);
  assert.equal(a.self.equipPhase, EQUIP_PHASE.COOK, 'held: aiming, pin in');
  assert.equal(a.self.cookTimer, 0, 'holding LETHAL does not cook (aim)');
  a.buttons = BUTTON.LETHAL | BUTTON.CROUCH; // C while aiming cooks
  h.run(0.4);
  assert.equal(a.self.equipPhase, EQUIP_PHASE.COOK, 'cooking while aiming after C');
  const cooked = a.self.cookTimer;
  assert.ok(cooked > 0.3);
  hitch(h, a);
  h.run(0.2);
  assert.equal(a.self.equipPhase, EQUIP_PHASE.COOK, 'still cooking after the hitch');
  assert.ok(a.self.cookTimer > cooked);
  assert.ok(!b.events.some((e) => e.type === 'throw'), 'no throw');
  a.buttons = 0; // release after the hold throws the cooked frag
  h.run(0.5);
  const thrown = b.events.filter((e) => e.type === 'throw' && e.id === a.id);
  assert.equal(thrown.length, 1, 'second press: thrown once');
  assert.ok(thrown[0].fuse < 3.2 - 0.7, `the fuse kept burning through the hitch (${thrown[0].fuse.toFixed(2)} s left)`);

  a.buttons = BUTTON.ADS;
  h.run(0.8);
  assert.equal(a.self.adsProgress, 1);
  assert.equal(a.self.aiming, true);
  hitch(h, a);
  assert.equal(h.player(a).state.adsProgress, 1, 'aim held while the cmds were late');
  for (let i = 0; i < 20; i++) {
    h.tick();
    assert.equal(a.self.adsProgress, 1, 'and no dip afterwards');
  }
});

test('180 cmds a second are simulated at no more than 1.05 steps per tick', needsSim, () => {
  const h = live();
  const [a] = h.clients;
  const p = h.player(a);
  a.sending = false;
  h.run(0.5); // drain the queue and let the body come to rest
  const startSeq = p.state.lastSeq;
  const start = { x: p.state.x, z: p.state.z };
  const ticks = 180; // three seconds
  let gaps = 0;
  for (let i = 0; i < ticks; i++) {
    const cmds = [];
    for (let k = 0; k < 3; k++) {
      a.seq += 1;
      cmds.push({ seq: a.seq, buttons: BUTTON.FORWARD | BUTTON.SPRINT, yaw: a.yaw, pitch: 0, slot: 0, rt: 0 });
    }
    if (!h.manager.handle(a.conn, { t: C2S.INPUT, cmds })) gaps++;
    h.clock.t += TICK_MS;
    h.manager.pump(h.clock.t);
  }
  h.drain();
  const steps = p.state.lastSeq - startSeq;
  // lastSeq also jumps over cmds the full queue discarded, so count what was really simulated.
  const simulated = steps - p.cmdQueue.dropped;
  assert.equal(gaps, 0, 'consecutive seqs are never a violation');
  // The half second of silence before the flood was waited out, so it banked the stall credit.
  assert.ok(simulated <= ticks * CMD_CREDIT_PER_TICK + CMD_CREDIT_STALL_MAX + 1, `simulated ${simulated} steps in ${ticks} ticks`);
  assert.ok(simulated >= ticks, 'but the allowance is used');
  assert.ok(p.cmdQueue.cmds.length <= CMD_QUEUE_MAX, 'the queue is capped');
  assert.ok(p.cmdQueue.dropped > 200, `the excess was discarded unsimulated (${p.cmdQueue.dropped})`);
  const moved = Math.hypot(p.state.x - start.x, p.state.z - start.z);
  // Over the silence and the flood together, no further than an honest sprint over both.
  const honest = MOVE.SPRINT_SPEED * 1.15 * ((ticks + 30) / 60) * CMD_CREDIT_PER_TICK + 1.5;
  assert.ok(moved <= honest, `flooding does not buy speed: moved ${moved.toFixed(2)} m, an honest sprint covers at most ${honest.toFixed(2)} m`);
});

test('a sequence gap is refused and never re-based, duplicates are ignored, bad batches never reach the queue', () => {
  const h = live();
  const [a] = h.clients;
  const p = h.player(a);
  a.sending = false;
  h.run(0.2);
  const cmd = (seq) => ({ seq, buttons: 0, yaw: 0, pitch: 0, slot: 0, rt: 0 });
  const base = a.seq;
  assert.equal(h.manager.handle(a.conn, { t: C2S.INPUT, cmds: [cmd(base + 1), cmd(base + 1), cmd(base)] }), true, 'duplicates and old cmds are ignored');
  assert.equal(p.cmdQueue.cmds.length, 1);
  assert.equal(h.manager.handle(a.conn, { t: C2S.INPUT, cmds: [cmd(base + 2), cmd(base + 9), cmd(base + 10)] }), false, 'a skipped number is a violation');
  assert.equal(p.cmdQueue.cmds.length, 2, 'the cmd before the gap is kept, the rest of the message is dropped');
  assert.equal(p.cmdQueue.lastQueuedSeq, base + 2, 'a gap never re-bases the queue (spread-seed shopping)');
  assert.equal(h.manager.handle(a.conn, { t: C2S.INPUT, cmds: [cmd(base + 10)] }), false, 'a later seq is still a gap until the missing one is resent');
  assert.equal(h.manager.handle(a.conn, { t: C2S.INPUT, cmds: [cmd(base + 3)] }), true, 'resending the missing seq is accepted again');
  h.run(0.2);
  assert.equal(p.state.lastSeq, base + 3);
  // Input for somebody without a body, or after leaving, is dropped quietly.
  const late = h.join('Late One', { loaded: false });
  assert.equal(h.manager.handle(late.conn, { t: C2S.INPUT, cmds: [cmd(5)] }), true);
  assert.equal(h.player(late).cmdQueue.cmds.length, 0);
  h.manager.leave(late.conn);
  assert.equal(h.manager.handle(late.conn, { t: C2S.INPUT, cmds: [cmd(6)] }), true);
  assert.deepEqual(late.conn.errors, []);
  assert.equal(MAX_CMDS_PER_MESSAGE, 8);
});

test('a stalled client coasts: the body stops, spawn protection runs out, nothing is acknowledged', needsSim, () => {
  // A still bot on each side: the death must not wipe ALPHA, or the round would end and the break
  // would bring the player back before its own respawn (6.8).
  const h = createHarness({ humans: 2, settings: { botCount: 2 } });
  const [a] = h.clients;
  h.run(PREROUND_MS / 1000 + 0.1);
  // Die and respawn so the stall starts under fresh spawn protection.
  const p = h.player(a);
  p.state.spawnProt = 0;
  applyDamage(h.match, p, 0, 500, 'fall', ZONE.NONE, 0, 0, 0, 0, 0, 0);
  h.run(RESPAWN_DELAY + 0.1);
  assert.ok(a.self.alive && a.self.spawnProt > 1);
  // Walk the way the spawn faces (into the map), like the client that adopts the spawn yaw.
  a.yaw = Math.round(a.events.filter((e) => e.type === 'spawn' && e.id === a.id).pop().yaw * 1e5) / 1e5;
  a.buttons = BUTTON.FORWARD;
  h.run(0.4);
  assert.ok(Math.hypot(a.self.vx, a.self.vz) > 3, 'walking');
  const acked = a.ack;
  a.sending = false; // the tab went to the background
  for (let i = 0; i < CMD_STARVE_GRACE_TICKS; i++) h.tick();
  assert.ok(Math.hypot(p.state.vx, p.state.vz) > 3, 'inside the grace nothing is touched');
  h.run(2);
  assert.equal(Math.hypot(p.state.vx, p.state.vz), 0, 'then the body decelerates to a stop');
  assert.equal(p.state.spawnProt, 0, 'and loses its protection instead of standing invulnerable');
  assert.equal(p.state.lastSeq, acked, 'idle steps acknowledge nothing');
  assert.equal(a.ack, acked);
  // The tab comes back: its cmds are simulated again.
  a.sending = true;
  a.buttons = 0;
  h.run(0.3);
  assert.ok(a.ack > acked);
  assert.ok(a.seq - a.ack <= 2);
});

test('dying on the secondary: the respawn draws the primary once, with no weapon switch in the first second', needsSim, () => {
  // A still bot on each side: the death must not wipe ALPHA, or the round would end and the break
  // would bring the player back before its own respawn (6.8).
  const h = live(null, { botCount: 2 });
  const [a, b] = h.clients;
  const p = h.player(a);
  a.slot = 1;
  h.run(1);
  assert.equal(a.self.slot, 1, 'the secondary is out');
  applyDamage(h.match, p, h.player(b).id, 500, 'kr7', ZONE.HEAD, 0, 1, 0, 1, 1.6, 1); // HEAD: eliminated (a torso hit only drops them now, revive 34)
  // The client learns about its death a few ticks later; until then its cmds still say slot 1.
  for (let i = 0; i < 6; i++) h.tick();
  assert.equal(a.self.alive, false);
  a.slot = 0; // dead cmds carry buttons 0 / slot 0 (CONTRACT 7.5)
  a.buttons = 0;
  h.runUntil(() => a.self.alive, RESPAWN_DELAY + 1);
  assert.equal(a.self.slot, 0);
  assert.equal(a.self.nextSlot, -1);
  const draw = WEAPONS[a.self.weapons[0]].drawTime;
  assert.ok(a.self.switchTimer > 0 && a.self.switchTimer <= draw, 'the primary is being drawn');
  let timer = a.self.switchTimer;
  for (let i = 0; i < 60; i++) {
    h.tick();
    assert.equal(a.self.slot, 0, 'still on the primary');
    assert.equal(a.self.nextSlot, -1, 'no switch was started');
    assert.ok(a.self.switchTimer <= timer, 'the draw timer only runs down');
    timer = a.self.switchTimer;
  }
  assert.equal(timer, 0);
});

test('a client predicting with the shared sim agrees with every acknowledged state, through jitter and hitches', needsSim, async () => {
  const { createWorld } = await import('../shared/sim/world.js');
  const { stepPlayer } = await import('../shared/sim/playerSim.js');
  const { clonePlayerState, playerStatesEqual, createSimOut, resetSimOut, PLAYER_STATE_FIELDS } = await import('../shared/playerState.js');
  const { getMap } = await import('../shared/maps/index.js');
  const { mulberry32, roundTo, wrapAngle } = await import('../shared/math.js');
  const { DT } = await import('../shared/constants.js');

  const h = createHarness({ humans: 1 });
  const [a] = h.clients;
  h.run(LIVE_AFTER);
  // Let everything in flight be acknowledged, then adopt the server state once.
  a.sending = false;
  h.run(0.5);
  assert.equal(a.ack, a.seq);
  const world = createWorld(getMap('testrange'));
  const local = clonePlayerState(a.self);
  const out = createSimOut();
  const predicted = new Map();
  const rng = mulberry32(4242);
  let buttons = 0;
  let yaw = a.self.yaw;
  let pitch = 0;
  let slot = 0;
  let compared = 0;
  let pending = []; // cmds produced but not sent yet (a client hitch)
  const describe = (server, mine) => PLAYER_STATE_FIELDS.map(([name]) => name).filter((name) => JSON.stringify(server[name]) !== JSON.stringify(mine[name]))
    .map((name) => `${name}: server ${JSON.stringify(server[name])} predicted ${JSON.stringify(mine[name])}`).join('; ');

  const total = 60 * 40; // forty seconds
  let holdUntil = 0;
  for (let i = 0; i < total; i++) {
    if (i % 23 === 0) {
      // A new intention every third of a second: move, look, jump, crouch, sprint, aim, fire, reload, switch, smoke.
      buttons = 0;
      if (rng() < 0.8) buttons |= BUTTON.FORWARD;
      if (rng() < 0.25) buttons |= rng() < 0.5 ? BUTTON.LEFT : BUTTON.RIGHT;
      if (rng() < 0.15) buttons |= BUTTON.BACK;
      if (rng() < 0.35) buttons |= BUTTON.SPRINT;
      if (rng() < 0.2) buttons |= BUTTON.JUMP;
      if (rng() < 0.2) buttons |= BUTTON.CROUCH;
      if (rng() < 0.3) buttons |= BUTTON.ADS;
      if (rng() < 0.4) buttons |= BUTTON.FIRE;
      if (rng() < 0.15) buttons |= BUTTON.RELOAD;
      if (rng() < 0.1) buttons |= BUTTON.TACTICAL;
      if (rng() < 0.1) buttons |= BUTTON.MELEE;
      if (rng() < 0.2) slot = slot ? 0 : 1;
      yaw = roundTo(wrapAngle(yaw + (rng() - 0.5) * 2.5), 5);
      pitch = roundTo((rng() - 0.5) * 0.8, 5);
    }
    // The client: one fixed step, predicted at once.
    a.seq += 1;
    const cmd = { seq: a.seq, buttons, yaw, pitch, slot, rt: Math.round(a.time) };
    resetSimOut(out);
    stepPlayer(local, cmd, world, DT, out);
    predicted.set(cmd.seq, clonePlayerState(local));
    pending.push(cmd);
    // Hitches: now and then the cmds of up to five ticks leave together (inside the starve grace).
    if (i >= holdUntil) {
      while (pending.length > 0) h.manager.handle(a.conn, { t: C2S.INPUT, cmds: pending.splice(0, MAX_CMDS_PER_MESSAGE) });
      if (rng() < 0.08) holdUntil = i + 2 + Math.floor(rng() * 4); // the next 1 to 4 ticks send nothing
    }
    h.clock.t += TICK_MS;
    h.manager.pump(h.clock.t);
    a.drain();
    const mine = predicted.get(a.ack);
    if (a.self && mine) {
      compared++;
      if (!playerStatesEqual(a.self, mine)) assert.fail(`tick ${i}, ack ${a.ack}: the server state differs from the prediction (${describe(a.self, mine)})`);
      for (const seq of predicted.keys()) {
        if (seq >= a.ack) break;
        predicted.delete(seq);
      }
    }
  }
  assert.ok(compared > total * 0.9, `almost every tick was compared (${compared} of ${total})`);
  assert.ok(a.seq - a.ack <= 8, 'and the server kept up');
  assert.deepEqual(a.conn.errors, []);
  assert.equal(h.player(a).cmdQueue.dropped, 0, 'nothing was discarded');
});
