// The spawn swap (CONTRACT 4.2 `setLoadout`, 4.3 `spawnSwap`, 6.2): for SPAWN_SWAP_MS after a spawn, a
// loadout change re-equips the living player where it stands, at once. The window is the server's: it
// opens at the spawn, closes for good on the first shot, throw, knife, or damage taken or dealt, and at
// SPAWN_SWAP_MS; a change after that waits for the next spawn, as before. A swap never extends the
// window, never refreshes the spawn protection, and never gives more than the new kit's spawn ammo.

import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, fakeConn } from '../server/testkit.js';
import { RoomManager } from '../server/roomManager.js';
import { testAccounts } from '../server/accounts/testkit.js';
import { mulberry32 } from '../shared/math.js';
import { applyDamage } from '../server/combat.js';
import { initMaps } from '../shared/maps/index.js';
import { C2S, S2C, decode, encode } from '../shared/protocol.js';
import {
  TICK_MS, PHASE, ZONE, BUTTON, RESPAWN_DELAY, PREROUND_MS, SPAWN_PROTECTION, SPAWN_SWAP_MS, PROTOCOL_VERSION, KNIFE_SLOT, RELOAD, EQUIP_PHASE,
} from '../shared/constants.js';
import { WEAPONS, EQUIPMENT, LETHAL_ID, weaponIndex } from '../shared/weapons.js';
import { createPlayerState, resetForSpawn, reequipInPlace, clonePlayerState, PLAYER_STATE_FIELDS } from '../shared/playerState.js';
import { DEFAULT_LOADOUT } from '../shared/loadouts.js';

before(() => initMaps());

const LONGBOW = Object.freeze({ primary: 'longbow', secondary: 'judge', tactical: 'smoke' });
const HAMMER = Object.freeze({ primary: 'hammer', secondary: 'p9', tactical: 'flash' });

/** Every spawnSwap `ms` a client was sent, in order. */
const swaps = (c) => c.conn.frames.map((f) => decode(f)).filter((m) => m && m.t === S2C.SPAWN_SWAP).map((m) => m.ms);

/**
 * Two humans on the test range, the match live, `b` (the second) killed and respawned in the live
 * phase: its spawn swap window has just opened. `a` is the other player.
 */
function respawned(settings = {}) {
  // A still bot sits on BRAVO: the kill must not wipe the side, or the round would end and the
  // break would bring the player back before its own respawn (6.8).
  const h = createHarness({ humans: 2, settings: { botCount: 1, ...settings } });
  h.run(PREROUND_MS / 1000 + 0.5);
  assert.equal(h.match.phase, PHASE.LIVE);
  const [a, b] = h.clients;
  const pa = h.player(a);
  const pb = h.player(b);
  // Out of reach of each other's spawn protection rules: kill b in the live phase and wait out its respawn.
  pb.state.spawnProt = 0;
  const aSwaps = swaps(a).length;
  applyDamage(h.match, pb, pa.id, 1000, 'kr7', ZONE.HEAD, pb.state.x, pb.state.y + 1.6, pb.state.z, pa.state.x, pa.state.y + 1.6, pa.state.z);
  assert.equal(pb.state.alive, false);
  h.runUntil(() => pb.state.alive, RESPAWN_DELAY + 2);
  h.tick();
  return { h, a, b, pa, pb, sb: pb.state, aSwaps };
}

const setLoadout = (c, loadout) => c.send(C2S.SET_LOADOUT, { loadout });

test('the wire: spawnSwap is a server message of its own, protocol 22, and the window is a shared constant (BUILD_ID)', () => {
  assert.equal(S2C.SPAWN_SWAP, 'spawnSwap');
  assert.deepEqual(decode(encode(S2C.SPAWN_SWAP, { ms: 5000 })), { t: 'spawnSwap', ms: 5000 });
  assert.ok(PROTOCOL_VERSION >= 22, 'the spawn swap window came with protocol 22');
  assert.equal(SPAWN_SWAP_MS, 5000);
});

test('reequipInPlace: the new kit with its spawn ammo, the held gun drawn; everything that is not the weapon side stays', () => {
  const s = resetForSpawn(createPlayerState(3), 4, 1, -2, 0.7, DEFAULT_LOADOUT);
  // A life under way: moved, hurt, crouched, aiming, a reload running, a grenade cooking.
  Object.assign(s, { x: 5.5, vx: 2, vy: -1, vz: 0.5, pitch: 0.2, crouched: true, crouchT: 0.6, sprinting: false, health: 64, spawnProt: 0.4, stamina: 0.5, prevButtons: BUTTON.ADS, lastSeq: 99, adsProgress: 0.7, aiming: true, sprintOutTimer: 0.05 });
  s.ammo[0] = 7;
  s.reserve[0] = 30;
  s.reloadPhase = RELOAD.MAG;
  s.reloadTimer = 0.4;
  s.switchTimer = 0;
  s.equipPhase = EQUIP_PHASE.COOK;
  s.cookTimer = 1.2;
  s.lethalCount = 0;
  s.bloom = 0.3;
  const before = clonePlayerState(s);
  reequipInPlace(s, LONGBOW);
  assert.deepEqual([...s.weapons], ['longbow', 'judge']);
  assert.equal(s.tactical, 'smoke');
  assert.deepEqual([...s.ammo], [WEAPONS.longbow.magSize, WEAPONS.judge.magSize]);
  assert.deepEqual([...s.reserve], [WEAPONS.longbow.reserve, WEAPONS.judge.reserve]);
  assert.equal(s.lethalCount, EQUIPMENT[LETHAL_ID].count);
  assert.equal(s.tacticalCount, EQUIPMENT.smoke.count);
  assert.equal(s.slot, 0);
  assert.equal(s.switchTimer, WEAPONS.longbow.drawTime, 'the new primary is drawn');
  assert.equal(s.reloadPhase, RELOAD.NONE);
  assert.equal(s.equipPhase, EQUIP_PHASE.NONE, 'a cook in progress is put away, not thrown');
  assert.equal(s.cookTimer, 0);
  assert.equal(s.bloom, 0);
  const weaponSide = new Set(['weapons', 'tactical', 'slot', 'nextSlot', 'switchTimer', 'ammo', 'reserve', 'fireCooldown', 'fireBuffer', 'bloom', 'burstShots', 'burstTimer', 'cycleTimer',
    'reloadPhase', 'reloadTimer', 'reloadEmpty', 'reloadInserted', 'lethalCount', 'tacticalCount', 'equipPhase', 'equipKind', 'equipTimer', 'cookTimer', 'meleeTimer', 'meleeKind', 'meleeBuffer']);
  for (const [name] of PLAYER_STATE_FIELDS) {
    if (weaponSide.has(name)) continue;
    assert.deepEqual(s[name], before[name], `${name} is not the weapon's: it stays`);
  }
});

test('reequipInPlace keeps the slot in the hands (cmds on their way name it): the sidearm out draws the new sidearm; a switch under way lands', () => {
  const s = resetForSpawn(createPlayerState(1), 0, 0, 0, 0, DEFAULT_LOADOUT);
  s.slot = 1;
  s.switchTimer = 0;
  reequipInPlace(s, LONGBOW);
  assert.equal(s.slot, 1);
  assert.equal(s.switchTimer, WEAPONS.judge.drawTime);
  s.slot = 0;
  s.nextSlot = 1;
  s.switchTimer = 0.1;
  reequipInPlace(s, HAMMER);
  assert.deepEqual([s.slot, s.nextSlot, s.switchTimer], [1, -1, WEAPONS.p9.drawTime], 'the switch lands on its target, drawn');
  s.slot = KNIFE_SLOT;
  s.nextSlot = -1;
  s.switchTimer = 0;
  reequipInPlace(s, LONGBOW);
  assert.deepEqual([s.slot, s.switchTimer], [KNIFE_SLOT, 0], 'the knife stays up: the guns change in their holsters');
});

test('a respawn opens the window: the server says so to that player alone, for SPAWN_SWAP_MS', () => {
  const { a, b, aSwaps } = respawned();
  assert.deepEqual(swaps(b).slice(-1), [SPAWN_SWAP_MS]);
  assert.equal(swaps(a).length, aSwaps, 'nothing for the other player');
});

test('inside the window a change re-equips at once: the new guns with full ammo, the same place, health and facing; no spawn, no new protection', () => {
  const { h, b, pb, sb } = respawned();
  h.run(0.5);
  const spawnedAt = pb.spawnedAt;
  const at = { x: sb.x, y: sb.y, z: sb.z, yaw: sb.yaw, health: sb.health, prot: sb.spawnProt };
  const events = b.events.length;
  setLoadout(b, LONGBOW);
  assert.deepEqual(b.conn.errors, []);
  assert.deepEqual([...sb.weapons], ['longbow', 'judge'], 'in the hands at once, not at the next spawn');
  assert.equal(sb.tactical, 'smoke');
  assert.deepEqual([...sb.ammo], [WEAPONS.longbow.magSize, WEAPONS.judge.magSize]);
  assert.deepEqual({ x: sb.x, y: sb.y, z: sb.z, yaw: sb.yaw, health: sb.health, prot: sb.spawnProt }, at);
  assert.equal(pb.spawnedAt, spawnedAt, 'the protection is not restarted');
  assert.ok(swaps(b).slice(-1)[0] > 0 && swaps(b).slice(-1)[0] < SPAWN_SWAP_MS, 'confirmed with the time the window still has');
  h.run(0.2);
  assert.equal(b.events.slice(events).filter((e) => e.type === 'spawn').length, 0, 'an in-place swap is no spawn (others see the gun change in the players row)');
  assert.equal(b.self.weapons[0], 'longbow', 'the snapshot carries the new kit');
  h.run(SPAWN_PROTECTION);
  assert.equal(sb.spawnProt, 0, 'the protection ran out on the first spawn\'s clock');
});

test('one life, several swaps: each inside the window applies, none moves its end', () => {
  const { h, b, sb } = respawned();
  h.run(1);
  setLoadout(b, LONGBOW);
  assert.equal(sb.weapons[0], 'longbow');
  h.run(2);
  setLoadout(b, HAMMER);
  assert.equal(sb.weapons[0], 'hammer');
  const left = swaps(b).slice(-1)[0];
  assert.ok(left > 0 && left <= SPAWN_SWAP_MS - 3000 + TICK_MS * 3, `the window is not extended (${left} ms left)`);
  h.run((SPAWN_SWAP_MS - 3000) / 1000 + 0.1);
  setLoadout(b, LONGBOW);
  assert.equal(sb.weapons[0], 'hammer', 'past SPAWN_SWAP_MS after the spawn: next life');
});

test('the window closes at SPAWN_SWAP_MS: a later change waits for the next spawn, and the server says it is closed', () => {
  const { h, b, pa, pb, sb } = respawned();
  h.run(SPAWN_SWAP_MS / 1000 + 0.1);
  setLoadout(b, LONGBOW);
  assert.deepEqual([...sb.weapons], [DEFAULT_LOADOUT.primary, DEFAULT_LOADOUT.secondary], 'not now');
  assert.equal(swaps(b).slice(-1)[0], 0, 'the change was taken for the next spawn: closed');
  assert.deepEqual(b.conn.errors, []);
  // The next life takes it.
  applyDamage(h.match, pb, pa.id, 1000, 'kr7', ZONE.HEAD, sb.x, sb.y + 1.6, sb.z, sb.x + 3, sb.y + 1.6, sb.z);
  h.runUntil(() => sb.alive, RESPAWN_DELAY + 2);
  assert.equal(sb.weapons[0], 'longbow');
});

/** Past any draw (the longest is 0.54 s), well inside the window. */
const READY = 0.6;
/** Fire, throw, knife, take damage, deal damage: each closes the window for good. */
const CLOSERS = {
  fire(h, b) {
    h.run(READY);
    b.buttons = BUTTON.FIRE;
    h.run(0.1);
    b.buttons = 0;
    assert.ok(h.player(b).shots > 0, 'it fired');
  },
  throw(h, b) {
    h.run(READY);
    b.buttons = BUTTON.LETHAL;
    h.run(0.1);
    b.buttons = 0;
    h.runUntil(() => h.player(b).state.lethalCount === 0 && h.player(b).state.equipPhase === EQUIP_PHASE.NONE, 3);
  },
  knife(h, b) {
    h.run(READY);
    b.buttons = BUTTON.MELEE;
    h.tick();
    b.buttons = 0;
    h.tick();
    assert.ok(h.player(b).state.meleeTimer > 0, 'a swing started');
  },
  damageTaken(h, b, a) {
    const pb = h.player(b);
    const s = pb.state;
    s.spawnProt = 0;
    applyDamage(h.match, pb, h.player(a).id, 10, 'kr7', ZONE.TORSO, s.x, s.y + 1.2, s.z, s.x + 3, s.y + 1.6, s.z);
    assert.equal(s.health, 90);
  },
  damageDealt(h, b, a) {
    const pa = h.player(a);
    const s = pa.state;
    s.spawnProt = 0;
    applyDamage(h.match, pa, h.player(b).id, 10, 'kr7', ZONE.TORSO, s.x, s.y + 1.2, s.z, s.x + 3, s.y + 1.6, s.z);
    assert.equal(s.health, 90);
  },
};

for (const [name, close] of Object.entries(CLOSERS)) {
  test(`the window closes on ${name}: the server says so once, and the next change waits for the next spawn`, () => {
    const { h, a, b, sb } = respawned();
    const before = swaps(b).length;
    close(h, b, a);
    assert.deepEqual(swaps(b).slice(before), [0], 'closed, said once');
    h.tick();
    const weapons = [...sb.weapons];
    setLoadout(b, LONGBOW);
    assert.deepEqual([...sb.weapons], weapons, 'pending: the hands keep what they have');
    assert.equal(swaps(b).slice(-1)[0], 0);
    assert.equal(h.player(b).room.loadout.primary, 'longbow', 'kept for the next spawn');
  });
}

test('no ammo farming: a swap gives the new kit its spawn ammo and grenades, never more, and a spent grenade closes the window', () => {
  const { h, b, sb } = respawned();
  h.run(0.3);
  setLoadout(b, LONGBOW);
  setLoadout(b, HAMMER);
  setLoadout(b, LONGBOW);
  assert.deepEqual([...sb.ammo, ...sb.reserve], [WEAPONS.longbow.magSize, WEAPONS.judge.magSize, WEAPONS.longbow.reserve, WEAPONS.judge.reserve]);
  assert.deepEqual([sb.lethalCount, sb.tacticalCount], [EQUIPMENT[LETHAL_ID].count, EQUIPMENT.smoke.count]);
  // Throw the frag: the window is gone, so the next change cannot hand it back.
  CLOSERS.throw(h, b);
  setLoadout(b, HAMMER);
  assert.equal(sb.lethalCount, 0, 'the frag stays spent');
  assert.equal(sb.weapons[0], 'longbow');
});

test('the sidearm out: a swap keeps it in the hands, and the cmds on their way (slot 1) start no switch back and forth', () => {
  const { h, b, sb } = respawned();
  h.run(0.5);
  b.slot = 1;
  h.runUntil(() => sb.slot === 1 && sb.switchTimer <= 0, 2);
  setLoadout(b, LONGBOW);
  assert.equal(sb.weapons[1], 'judge');
  assert.equal(sb.slot, 1);
  h.run(0.6);
  assert.deepEqual([sb.slot, sb.nextSlot], [1, -1], 'no holster to another slot');
});

test('the pre-round keeps its own rule: a change re-equips in place with a spawn, as before', () => {
  const h = createHarness({ humans: 1 });
  h.run(0.5);
  assert.equal(h.match.phase, PHASE.PREROUND);
  const [a] = h.clients;
  const events = a.events.length;
  setLoadout(a, LONGBOW);
  assert.equal(h.player(a).state.weapons[0], 'longbow');
  h.run(0.2);
  assert.equal(a.events.slice(events).filter((e) => e.type === 'spawn').length, 1);
});

test('a spawn before the round is live opens a window only as long as its spawn protection: none of it is left, unprotected, into the live round', () => {
  const h = createHarness({ humans: 1 });
  const [a] = h.clients;
  h.runUntil(() => h.player(a).hasEntity, 2);
  const p = h.player(a);
  assert.notEqual(h.match.phase, PHASE.LIVE);
  assert.deepEqual(swaps(a), [SPAWN_PROTECTION * 1000], 'the pre-round spawn: the protection\'s length, not SPAWN_SWAP_MS');
  assert.ok(p.swapUntil > 0 && p.swapUntil <= h.match.time + SPAWN_PROTECTION * 1000);
  // A late loader: spawned just before the round goes live, its window ends with its protection.
  h.runUntil(() => h.match.phase === PHASE.LIVE, PREROUND_MS / 1000 + 1);
  const late = h.join('Late One');
  const pl = h.player(late);
  const opened = swaps(late).filter((ms) => ms > 0);
  assert.deepEqual(opened, [SPAWN_SWAP_MS], 'a spawn in the live round: the whole window');
  assert.ok(pl.swapUntil > h.match.time + SPAWN_PROTECTION * 1000, 'live: longer than the protection');
  // The first player's pre-round window is long over in the live round: a change waits.
  setLoadout(a, LONGBOW);
  assert.equal(p.state.weapons[0], DEFAULT_LOADOUT.primary);
  assert.equal(swaps(a).slice(-1)[0], 0);
});

test('a RISE match (the guided first match is one) has the same window; Gun Game has none, and bots never get one', () => {
  const rise = respawned({ mode: 'rise' });
  assert.deepEqual(swaps(rise.b).slice(-1), [SPAWN_SWAP_MS]);
  rise.h.run(0.5);
  setLoadout(rise.b, LONGBOW);
  assert.equal(rise.sb.weapons[0], 'longbow');

  const gun = respawned({ mode: 'gungame' });
  assert.equal(swaps(gun.b).filter((ms) => ms > 0).length, 0, 'Gun Game chooses the weapon: no window');

  const bots = createHarness({ humans: 1, settings: { botCount: 3 } });
  bots.run(PREROUND_MS / 1000 + 0.5);
  for (const p of bots.match.players.values()) if (p.room.isBot) assert.equal(p.swapUntil, 0, 'bots are unchanged');
});

test('each window is its own player\'s: a change from one whose window closed long ago re-equips nobody', () => {
  const { h, a, pa, sb } = respawned();
  h.run(0.3);
  const aWeapons = [...pa.state.weapons];
  setLoadout(a, LONGBOW);
  assert.deepEqual([...pa.state.weapons], aWeapons, 'a spawned before the round went live: its window is over');
  assert.equal(swaps(a).slice(-1)[0], 0);
  assert.equal(weaponIndex(sb.weapons[0]), weaponIndex(DEFAULT_LOADOUT.primary), 'and the other player\'s kit is untouched');
});

test('the guided first match (a newcomer\'s first PLAY) has the same window', async () => {
  const t = await testAccounts();
  const clock = { t: 5000.01 };
  const manager = new RoomManager({ now: () => clock.t, random: mulberry32(77), accounts: t.accounts });
  const pump = (seconds) => {
    for (let i = 0, n = Math.round((seconds * 1000) / TICK_MS); i < n; i++) {
      clock.t += TICK_MS;
      manager.pump(clock.t);
    }
  };
  const conn = fakeConn();
  t.accounts.bindHello(conn);
  manager.handle(conn, { t: C2S.QUICK_PLAY, name: 'Newcomer' });
  const room = manager.get(conn.roomCode);
  assert.equal(room.match.guided, true);
  manager.handle(conn, { t: C2S.LOADED });
  pump(PREROUND_MS / 1000 + 0.5);
  const me = room.match.players.get(conn.playerId);
  me.state.spawnProt = 0;
  applyDamage(room.match, me, 0, 1000, 'world', ZONE.NONE, me.state.x, me.state.y, me.state.z, me.state.x, me.state.y, me.state.z);
  for (let i = 0; i < 600 && !me.state.alive; i++) pump(TICK_MS / 1000);
  assert.equal(me.state.alive, true);
  assert.deepEqual(swaps({ conn }).slice(-1), [SPAWN_SWAP_MS]);
  manager.handle(conn, { t: C2S.SET_LOADOUT, loadout: LONGBOW });
  assert.equal(me.state.weapons[0], 'longbow', 'in the hands at once');
});
