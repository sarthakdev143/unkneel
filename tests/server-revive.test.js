// Teammate revive (CONTRACT 6.4 Revive, PROTOCOL 34): in Classic, Demolition and Stronghold
// (not Deathmatch) a lethal gun/blast body hit drops the victim to the knees instead of
// eliminating them. No self-rise: only a same-team teammate's channel brings them back, once
// per life. Kills are fabricated with applyDamage on a live in-process match.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../server/testkit.js';
import { applyDamage } from '../server/combat.js';
import { initMaps } from '../shared/maps/index.js';
import {
  PHASE, TEAM, ZONE, SPAWN_PROTECTION, PREROUND_MS, DOWNED_HEALTH, DOWNED_BLEED_MS,
  REVIVE_MS, REVIVE_RADIUS_M, REVIVED_HEALTH,
} from '../shared/constants.js';
import { classic } from '../server/modes/classic.js';
import { deathmatch } from '../server/modes/deathmatch.js';
import { demolition } from '../server/modes/demolition.js';
import { stronghold } from '../server/modes/stronghold.js';
import { createPlayerState, resetForSpawn, PLAYER_STATE_FIELDS } from '../shared/playerState.js';
import { stepRevives } from '../server/revive.js';
import { EVENT_CODES, packPlayerState, unpackPlayerState, PLAYER_STATE_WIRE_LENGTH } from '../shared/protocol.js';
import { stepPlayer, createSimOut, resetSimOut, createInputCmd } from '../shared/sim/playerSim.js';
import { BUTTON, DT } from '../shared/constants.js';
import { createWorld } from '../shared/sim/world.js';
import { MapBuilder } from '../shared/maps/builder.js';
import { XP, scoreMatch, liveXp } from '../server/accounts/rules.js';
import { BOMB_STATE, stepBomb } from '../server/bomb.js';

before(async () => {
  await initMaps({ build: true });
});

const LIVE_AFTER = PREROUND_MS / 1000 + SPAWN_PROTECTION + 0.3;

function liveTdm() {
  const h = createHarness({ humans: 4, settings: { mode: 'tdm', botCount: 0 } });
  h.run(LIVE_AFTER);
  assert.equal(h.match.phase, PHASE.LIVE);
  const ps = h.clients.map((c) => h.player(c));
  const victim = ps.find((p) => p.state.team === TEAM.ALPHA);
  const mate = ps.find((p) => p.state.team === TEAM.ALPHA && p !== victim);
  const enemy = ps.find((p) => p.state.team === TEAM.BRAVO);
  assert.ok(victim && mate && enemy, '2v2 seated');
  return { h, match: h.match, victim, mate, enemy };
}

function place(p, x, y, z) {
  Object.assign(p.state, { x, y, z, vx: 0, vy: 0, vz: 0, onGround: true, spawnProt: 0 });
}

/** Fresh life fields on a MatchPlayer (between drop-matrix cases). */
function freshLife(p) {
  p.state.alive = true;
  p.state.downed = false;
  p.state.health = 100;
  p.state.spawnProt = 0;
  p.revivedThisLife = false;
  p.bleedAt = 0;
  p.downBy = 0;
  p.reviveBy = 0;
  p.reviveMs = 0;
}

function hit(match, victim, attackerId, amount, cause, zone = ZONE.TORSO) {
  const at = match.events.length;
  const a = attackerId ? match.players.get(attackerId).state : victim.state;
  applyDamage(match, victim, attackerId, amount, cause, zone, victim.state.x, victim.state.y + 1, victim.state.z, a.x, a.y + 1.6, a.z);
  return match.events.slice(at);
}

test('modes: revive is on in Classic, Demolition and Stronghold, off in Deathmatch', () => {
  assert.equal(classic.revive, true);
  assert.equal(demolition.revive, true);
  assert.equal(stronghold.revive, true);
  assert.ok(!deathmatch.revive);
});

test('wire: downed stays before perks and crouchDown (protocol 42); round-trips; down/revived are events 33/34', () => {
  assert.equal(PLAYER_STATE_FIELDS.at(-3)[0], 'downed', 'downed since protocol 34; perks appended in 40, crouchDown in 42');
  assert.equal(PLAYER_STATE_FIELDS.at(-1)[0], 'crouchDown');
  assert.equal(PLAYER_STATE_WIRE_LENGTH, 76);
  const s = createPlayerState(3);
  s.downed = true;
  const back = unpackPlayerState(packPlayerState(s));
  assert.equal(back.downed, true);
  assert.equal(EVENT_CODES.down, 33);
  assert.equal(EVENT_CODES.revived, 34);
});

test('drop matrix: gun body and blast drop; headshot, knife, fall, world and bomb do not; FFA never', () => {
  const { match, victim, enemy } = liveTdm();
  // Gun body (torso) lethal -> downed at DOWNED_HEALTH, `down` event, no kill, no death counted.
  let ev = hit(match, victim, enemy.id, 999, 'kr7', ZONE.TORSO);
  assert.equal(victim.state.downed, true);
  assert.equal(victim.state.alive, true);
  assert.equal(victim.state.health, DOWNED_HEALTH);
  const down = ev.find((e) => e.type === 'down');
  assert.ok(down && down.id === victim.id && down.by === enemy.id, 'down event names victim and dropper');
  assert.equal(down.bleedEndsAt, victim.bleedAt);
  assert.ok(!ev.some((e) => e.type === 'kill'), 'a drop is not a kill');
  assert.equal(victim.score.deaths, 0);
  // Limb also drops.
  freshLife(victim);
  hit(match, victim, enemy.id, 999, 'kr7', ZONE.LIMB);
  assert.equal(victim.state.downed, true, 'limb lethal drops');
  // Frag and prop blast (zone NONE) drop.
  freshLife(victim);
  hit(match, victim, enemy.id, 999, 'frag', ZONE.NONE);
  assert.equal(victim.state.downed, true, 'frag blast drops');
  freshLife(victim);
  hit(match, victim, enemy.id, 999, 'prop', ZONE.NONE);
  assert.equal(victim.state.downed, true, 'prop blast drops');
  // Instant eliminations.
  for (const [cause, zone, label] of [
    ['kr7', ZONE.HEAD, 'headshot'],
    ['knife', ZONE.TORSO, 'knife'],
    ['fall', ZONE.NONE, 'fall'],
    ['world', ZONE.NONE, 'world'],
    ['bomb', ZONE.HEAD, 'bomb detonation'],
    ['bomb', ZONE.TORSO, 'bomb cause'],
  ]) {
    freshLife(victim);
    ev = hit(match, victim, cause === 'fall' || cause === 'world' ? 0 : enemy.id, 999, cause, zone);
    assert.equal(victim.state.alive, false, `${label} eliminates`);
    assert.equal(victim.state.downed, false, `${label} does not down`);
    assert.ok(ev.some((e) => e.type === 'kill'), `${label} is a kill`);
  }
  // Deathmatch: never.
  const h = createHarness({ humans: 2, settings: { mode: 'ffa', botCount: 0 } });
  h.run(LIVE_AFTER);
  const [a, b] = h.clients.map((c) => h.player(c));
  hit(h.match, a, b.id, 999, 'kr7', ZONE.TORSO);
  assert.equal(a.state.alive, false, 'FFA torso lethal eliminates, no drop');
  assert.equal(a.state.downed, false);
});

test('bleed-out credits the dropper after DOWNED_BLEED_MS, and a downed body does not regenerate', () => {
  const { h, match, victim, enemy } = liveTdm();
  place(victim, 0, victim.state.y, 0);
  hit(match, victim, enemy.id, 999, 'kr7', ZONE.TORSO);
  assert.equal(victim.state.downed, true);
  h.run(6);
  assert.equal(victim.state.health, DOWNED_HEALTH, 'no regeneration on the knees');
  assert.equal(victim.state.downed, true);
  h.run(DOWNED_BLEED_MS / 1000 - 5.5);
  assert.equal(victim.state.alive, false, 'bled out');
  assert.equal(enemy.score.kills, 1, 'the dropper is credited');
  assert.equal(victim.score.deaths, 1);
  const kill = h.clients.flatMap((c) => c.events).find((e) => e.type === 'kill' && e.victim === victim.id);
  assert.equal(kill.killer, enemy.id);
});

test('self-drop bleeds out as a suicide', () => {
  const { h, match, victim, mate, enemy } = liveTdm();
  const y = victim.state.y;
  place(victim, 0, y, 0);
  place(mate, 12, y, 0);
  place(enemy, -12, y, 0);
  hit(match, victim, victim.id, 999, 'frag', ZONE.NONE);
  assert.equal(victim.state.downed, true, 'own frag drops');
  h.run(DOWNED_BLEED_MS / 1000 + 0.5);
  assert.equal(victim.state.alive, false);
  const kill = h.clients.flatMap((c) => c.events).find((e) => e.type === 'kill' && e.victim === victim.id);
  assert.equal(kill.killer, victim.id, 'suicide semantics');
});

test('finishing: a headshot finishes at once, body damage finishes at zero', () => {
  const { match, victim, enemy } = liveTdm();
  hit(match, victim, enemy.id, 999, 'kr7', ZONE.TORSO);
  assert.equal(victim.state.downed, true);
  hit(match, victim, enemy.id, 10, 'kr7', ZONE.HEAD);
  assert.equal(victim.state.alive, false, 'headshot finishes');
  assert.equal(enemy.score.kills, 1);

  freshLife(victim);
  hit(match, victim, enemy.id, 999, 'kr7', ZONE.TORSO);
  assert.equal(victim.state.downed, true);
  hit(match, victim, enemy.id, 10, 'kr7', ZONE.TORSO);
  assert.equal(victim.state.alive, true, 'chip damage does not finish');
  assert.equal(victim.state.health, DOWNED_HEALTH - 10);
  hit(match, victim, enemy.id, 999, 'kr7', ZONE.TORSO);
  assert.equal(victim.state.alive, false, 'lethal damage to a downed player finishes');
});

test('a downed player who eliminates an enemy stays downed (no self-rise)', () => {
  const { match, victim, enemy } = liveTdm();
  hit(match, victim, enemy.id, 999, 'kr7', ZONE.TORSO);
  assert.equal(victim.state.downed, true);
  // The downed victim, sidearm out, drops the dropper with a headshot.
  hit(match, enemy, victim.id, 999, 'p9', ZONE.HEAD);
  assert.equal(enemy.state.alive, false);
  assert.equal(victim.state.downed, true, 'still on the knees');
  assert.equal(victim.state.alive, true);
});

test('channel: a teammate in radius revives after REVIVE_MS; progress pauses out of radius and the owner is sticky', () => {
  const { h, match, victim, mate, enemy } = liveTdm();
  const y = victim.state.y;
  place(victim, 8, y, 8);
  place(mate, 20, y, 8);
  place(enemy, -4, y, 8);
  hit(match, victim, enemy.id, 999, 'kr7', ZONE.TORSO);
  // Enemy in radius cannot channel.
  place(enemy, 9, y, 8);
  h.run(1);
  assert.equal(victim.reviveMs, 0, 'an enemy channels nothing');
  // A floor above cannot channel either (one direct step, before gravity has its say).
  place(enemy, -4, y, 8);
  place(mate, 9, y + 5, 8);
  stepRevives(match);
  assert.equal(victim.reviveMs, 0, 'another floor channels nothing');
  // Teammate channels a second, leaves (progress preserved, owner sticky), comes back, finishes.
  place(mate, 9, y, 8);
  h.run(1);
  assert.ok(victim.reviveMs > 500 && victim.reviveMs < REVIVE_MS, 'channel under way');
  assert.equal(victim.reviveBy, mate.id);
  place(mate, 20, y, 8);
  const held = victim.reviveMs;
  h.run(2);
  assert.equal(victim.state.downed, true, 'paused out of radius');
  assert.equal(victim.reviveMs, held, 'progress preserved');
  assert.equal(victim.reviveBy, mate.id, 'owner is sticky');
  place(mate, 9, y, 8);
  h.run(REVIVE_MS / 1000);
  const ev = h.clients.flatMap((c) => c.events);
  assert.equal(victim.state.downed, false, 'revived');
  assert.ok(victim.state.health >= REVIVED_HEALTH, 'revived at REVIVED_HEALTH (regeneration may already have topped it up)');
  assert.equal(victim.state.slot, 0, 'primary back in the hands');
  assert.equal(victim.state.spawnProt, 0, 'no spawn protection');
  const revived = ev.find((e) => e.type === 'revived');
  assert.ok(revived && revived.id === victim.id && revived.by === mate.id, 'revived event');
  assert.equal(mate.revives, 1);
  assert.equal(mate.reviveXp, XP.REVIVE);
  assert.ok(victim.damageLog.every((e) => e.amount === 0), 'damage log cleared');
  // Once per life: the next lethal body hit eliminates.
  hit(match, victim, enemy.id, 999, 'kr7', ZONE.TORSO);
  assert.equal(victim.state.alive, false, 'a second lethal after a revive eliminates');
  assert.equal(victim.state.downed, false);
});

test('reviver death resets the owner, not the progress; the next teammate finishes it', () => {
  const h = createHarness({ humans: 6, settings: { mode: 'tdm', botCount: 0 } });
  h.run(LIVE_AFTER);
  assert.equal(h.match.phase, PHASE.LIVE);
  const match = h.match;
  const ps = h.clients.map((c) => h.player(c));
  const victim = ps.find((p) => p.state.team === TEAM.ALPHA);
  const mate = ps.find((p) => p.state.team === TEAM.ALPHA && p !== victim);
  const mate2 = ps.find((p) => p.state.team === TEAM.ALPHA && p !== mate && p !== victim);
  const enemy = ps.find((p) => p.state.team === TEAM.BRAVO);
  assert.ok(victim && mate && mate2 && enemy, '3v3 seated');
  const y = victim.state.y;
  place(victim, 8, y, 8);
  place(mate, 9, y, 8);
  place(enemy, -4, y, 8);
  hit(match, victim, enemy.id, 999, 'kr7', ZONE.TORSO);
  h.run(1.5);
  const held = victim.reviveMs;
  assert.ok(held > 0);
  hit(match, mate, enemy.id, 999, 'kr7', ZONE.HEAD);
  assert.equal(mate.state.alive, false);
  h.tick();
  assert.equal(victim.reviveBy, 0, 'owner cleared on death');
  assert.equal(victim.reviveMs, held, 'progress kept');
  place(mate2, 9, y, 8);
  h.run(REVIVE_MS / 1000);
  assert.equal(victim.state.downed, false, 'the next teammate completes it');
  assert.equal(mate2.revives, 1);
});

test('downed leaving the match bleeds out at once, credited to the dropper', () => {
  const { h, match, victim, enemy } = liveTdm();
  hit(match, victim, enemy.id, 999, 'kr7', ZONE.TORSO);
  assert.equal(victim.state.downed, true);
  h.room.removePlayer(victim.id, 'left');
  assert.equal(enemy.score.kills, 1, 'dropper credited on the leave');
  assert.ok(match.events.some((e) => e.type === 'kill' && e.victim === victim.id), 'kill emitted');
});

test('a downed bomb carrier keeps the bomb and the plant does not run', () => {
  const h = createHarness({ humans: 4, settings: { mode: 'bomb', botCount: 0 } });
  h.run(LIVE_AFTER);
  assert.equal(h.match.phase, PHASE.LIVE);
  const match = h.match;
  const bomb = match.bomb;
  const carrier = match.players.get(bomb.carrierId);
  const enemy = [...match.players.values()].find((p) => p.state.team !== carrier.state.team);
  const site = match.mapDef.sites[0];
  const cx = (site.min[0] + site.max[0]) / 2;
  const cz = (site.min[1] + site.max[1]) / 2;
  place(carrier, cx, carrier.state.y, cz);
  hit(match, carrier, enemy.id, 999, 'kr7', ZONE.TORSO);
  assert.equal(carrier.state.downed, true);
  assert.equal(bomb.state, BOMB_STATE.CARRIED, 'the bomb stays carried by the downed player');
  assert.equal(bomb.carrierId, carrier.id);
  h.run(5);
  assert.equal(bomb.plantMs, 0, 'no plant progress while downed');
  assert.equal(bomb.state, BOMB_STATE.CARRIED);
  hit(match, carrier, enemy.id, 999, 'kr7', ZONE.HEAD);
  assert.equal(bomb.state, BOMB_STATE.DROPPED, 'finishing the carrier drops the bomb');
});

test('the bomb stays idle outside Demolition (stepBomb is bomb-mode only)', () => {
  const { h, match } = liveTdm();
  stepBomb(match);
  h.run(1);
  assert.equal(match.bomb.state, BOMB_STATE.IDLE, 'no carrier is ever assigned in Classic');
  assert.equal(match.bomb.carrierId, 0);
});

test('XP: a revive pays XP.REVIVE on its own line, live and in the record', () => {
  assert.equal(XP.REVIVE, 150);
  const tally = {
    kills: 1, deaths: 0, assists: 0, headshots: 0, bestStreak: 1, shots: 2, hits: 1,
    killsBy: { kr7: 1 }, medals: {}, killXp: 100, bounties: 0, revives: 2, reviveXp: 2 * XP.REVIVE,
    won: false, counted: true, botsOnly: false,
  };
  const row = { kind: 'account', lastMatchDay: -1, streakDays: 1, matches: 9 };
  const { lines } = scoreMatch({ row, tally, wallMs: 0, challenges: [] });
  const line = lines.find((l) => l.key === 'revive');
  assert.ok(line, 'a revive line');
  assert.equal(line.count, 2);
  assert.equal(line.xp, 2 * XP.REVIVE);
  assert.equal(liveXp(tally, 1), 100 + 2 * XP.REVIVE, 'the live level counts it too');
});

test('sim rule 2a: a downed player keeps crawl+FIRE|ADS|RELOAD, is forced to crouch and the sidearm', () => {
  const b = new MapBuilder({ id: 'revivesim', name: 'Revive Sim' });
  b.bounds([-50, -0.5, -50], [50, 30, 50]);
  b.ground('concrete');
  const world = createWorld(b.finish({ minTeamSpawns: 0, minFfaSpawns: 0, sealed: false }));
  const s = resetForSpawn(createPlayerState(7), 0, 0, 0, 0, { primary: 'kr7', secondary: 'p9', tactical: 'flash' });
  s.slot = 1;
  s.switchTimer = 0;
  s.prevButtons = 0;
  s.downed = true;
  s.crouched = false;
  const cmd = createInputCmd();
  cmd.seq = 1;
  cmd.buttons = BUTTON.FORWARD | BUTTON.JUMP | BUTTON.SPRINT | BUTTON.FIRE | BUTTON.MELEE | BUTTON.LETHAL | BUTTON.TACTICAL;
  cmd.slot = 0;
  const out = createSimOut();
  let fired = false;
  for (let i = 0; i < 30; i++) {
    resetSimOut(out);
    stepPlayer(s, cmd, world, DT, out);
    fired = fired || out.fired;
    assert.equal(out.jumped, false, 'no jump on the knees');
    assert.equal(out.thrown, false, 'no throw on the knees');
    assert.equal(out.meleeStart, false, 'no knife on the knees');
    cmd.seq++;
  }
  assert.equal(s.x, 0, 'no strafe on the knees (yaw 0, FORWARD held)');
  assert.ok(s.z < -0.3 && s.z > -1.2, `crawls forward at DOWNED_SPEED (z=${s.z.toFixed(2)} after 30 ticks)`);
  assert.equal(s.slot, 1, 'the sidearm stays out');
  assert.equal(s.crouched, true, 'forced crouch (the kneel)');
  assert.ok(fired, 'but it can fire its sidearm');
  assert.ok(REVIVE_RADIUS_M > 0 && REVIVE_MS === 3500);
});
