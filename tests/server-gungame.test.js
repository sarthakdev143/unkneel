// Gun Game: a free-for-all ladder. Kills are fabricated with applyDamage, so
// nothing here depends on aiming. The ladder, the forced loadout and the win
// are server decisions (CONTRACT 6.1).
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../server/testkit.js';
import { applyDamage } from '../server/combat.js';
import { initMaps } from '../shared/maps/index.js';
import { PHASE, ZONE, HEALTH_MAX, PREROUND_MS, SPAWN_PROTECTION, RESPAWN_DELAY, ERR, KNIFE_SLOT } from '../shared/constants.js';
import { C2S, applyRoomSettings, defaultRoomSettings } from '../shared/protocol.js';
import { heldWeaponId } from '../shared/playerState.js';
import { GUN_GAME_LENGTH } from '../shared/gungame.js';

before(async () => {
  await initMaps({ build: true });
});

const LIVE_AFTER = PREROUND_MS / 1000 + SPAWN_PROTECTION + 0.3;

function live(extra = {}) {
  const h = createHarness({
    humans: 2,
    settings: { mode: 'gungame', botCount: 0, timeLimit: 10, ...extra.settings },
    ...extra.harness,
  });
  h.run(LIVE_AFTER);
  assert.equal(h.match.phase, PHASE.LIVE);
  return h;
}

/** Revive `victim` and kill them. Returns the events that kill produced. */
function kill(match, killer, victim, cause = 'p9') {
  victim.state.alive = true;
  victim.state.health = HEALTH_MAX;
  victim.state.spawnProt = 0;
  const start = match.events.length;
  applyDamage(
    match, victim, killer.id, 400, cause, ZONE.TORSO,
    victim.state.x, victim.state.y + 1, victim.state.z,
    killer.state.x, killer.state.y + 1.6, killer.state.z,
  );
  return match.events.slice(start);
}

test('gun game is an accepted room mode with the ladder as its score setting', () => {
  const result = applyRoomSettings(defaultRoomSettings('testrange'), { mode: 'gungame' });
  assert.equal(result.ok, true, result.ok ? '' : result.error);
  assert.equal(result.settings.mode, 'gungame');
  assert.equal(result.settings.scoreLimit, GUN_GAME_LENGTH, 'the ladder is the mode\'s score setting');
});

test('a kill promotes the killer one rung and switches the weapon at once', () => {
  const h = live();
  const killer = h.player(h.clients[0]);
  const victim = h.player(h.clients[1]);
  assert.equal(killer.rung, 1);
  assert.equal(heldWeaponId(killer.state), 'p9');
  assert.equal(killer.state.weapons[0], 'p9');
  assert.equal(killer.state.weapons[1], 'p9');
  assert.equal(killer.state.tacticalCount, 0);
  assert.equal(killer.state.lethalCount, 0, 'the ladder spawn carries no frags');
  assert.ok(killer.state.reserve[0] >= 999, 'reserve is generous on the ladder gun');
  killer.state.health = 40;
  const ev = kill(h.match, killer, victim, 'p9');
  assert.equal(killer.rung, 2);
  assert.equal(heldWeaponId(killer.state), 'judge');
  assert.equal(killer.state.weapons[0], 'judge');
  assert.equal(killer.state.health, 40, 'promotion does not respawn the killer');
  const rung = ev.find((e) => e.type === 'rung');
  assert.ok(rung, 'the client hears the promotion');
  assert.equal(rung.id, killer.id);
  assert.equal(rung.rung, 2);
  assert.equal(rung.up, true);
  assert.equal(h.match.phase, PHASE.LIVE, 'the score setting does not end the match');
  assert.equal(h.match.teamScores[0], 1, 'the header still tracks the leader kill count');
  h.run(0.1);
  assert.ok(h.clients[0].events.some((e) => e.type === 'rung' && e.up === true && e.rung === 2));
});

test('a knife kill demotes the victim one rung', () => {
  const h = live();
  const killer = h.player(h.clients[0]);
  const victim = h.player(h.clients[1]);
  kill(h.match, victim, killer, 'p9');
  assert.equal(victim.rung, 2);
  const ev = kill(h.match, killer, victim, 'knife');
  assert.equal(victim.rung, 1);
  assert.equal(killer.rung, 2, 'the knife kill still promotes the killer');
  const down = ev.find((e) => e.type === 'rung' && e.id === victim.id);
  assert.ok(down, 'the client hears the demotion');
  assert.equal(down.rung, 1);
  assert.equal(down.up, false);
});

test('a knife kill cannot drop a player below rung 1', () => {
  const h = live();
  const killer = h.player(h.clients[0]);
  const victim = h.player(h.clients[1]);
  assert.equal(victim.rung, 1);
  const ev = kill(h.match, killer, victim, 'knife');
  assert.equal(victim.rung, 1);
  assert.equal(ev.filter((e) => e.type === 'rung' && e.id === victim.id && e.up === false).length, 0);
  assert.equal(killer.rung, 2);
});

test('a kill on the knife rung wins the match and does not climb past it', () => {
  const h = live();
  const killer = h.player(h.clients[0]);
  const victim = h.player(h.clients[1]);
  for (let i = 0; i < GUN_GAME_LENGTH - 1; i++) kill(h.match, killer, victim, 'p9');
  assert.equal(killer.rung, GUN_GAME_LENGTH, 'the knife is the last rung');
  assert.equal(killer.state.slot, KNIFE_SLOT);
  assert.equal(heldWeaponId(killer.state), 'knife');
  assert.equal(h.match.phase, PHASE.LIVE);
  const ev = kill(h.match, killer, victim, 'knife');
  assert.equal(killer.rung, GUN_GAME_LENGTH, 'the knife is the last rung');
  assert.equal(ev.filter((e) => e.type === 'rung' && e.id === killer.id && e.up === true).length, 0);
  h.tick();
  assert.equal(h.match.phase, PHASE.POST);
  assert.equal(h.match.result.winnerId, killer.id);
  assert.equal(h.match.result.reason, 'score');
  assert.equal(h.match.result.draw, false);
  assert.equal(h.match.result.mode, 'gungame');
});

test('when time runs out the highest rung wins, then kills, otherwise a draw', () => {
  const expire = (h) => {
    h.match.phaseEndsAt = h.match.time;
    h.tick();
    assert.equal(h.match.phase, PHASE.POST);
    assert.equal(h.match.result.reason, 'time');
    return h.match.result;
  };

  const none = live();
  const drawn = expire(none);
  assert.equal(drawn.draw, true);
  assert.equal(drawn.winnerId, 0);

  const tied = live();
  const ta = tied.player(tied.clients[0]);
  const tb = tied.player(tied.clients[1]);
  kill(tied.match, ta, tb, 'p9');
  kill(tied.match, tb, ta, 'p9');
  assert.equal(ta.rung, 2);
  assert.equal(tb.rung, 2);
  assert.equal(ta.score.kills, 1);
  assert.equal(tb.score.kills, 1);
  const tie = expire(tied);
  assert.equal(tie.draw, true);
  assert.equal(tie.winnerId, 0);

  const kills = live();
  const ka = kills.player(kills.clients[0]);
  const kb = kills.player(kills.clients[1]);
  kill(kills.match, ka, kb, 'p9');
  kill(kills.match, ka, kb, 'p9');
  kill(kills.match, kb, ka, 'knife');
  assert.equal(ka.rung, 2);
  assert.equal(kb.rung, 2);
  assert.equal(ka.score.kills, 2);
  assert.equal(kb.score.kills, 1);
  const byKills = expire(kills);
  assert.equal(byKills.draw, false);
  assert.equal(byKills.winnerId, ka.id);

  const rungs = live();
  const ra = rungs.player(rungs.clients[0]);
  const rb = rungs.player(rungs.clients[1]);
  for (let i = 0; i < 4; i++) kill(rungs.match, ra, rb, 'p9');
  for (let i = 0; i < 3; i++) kill(rungs.match, rb, ra, 'knife');
  assert.equal(ra.rung, 2);
  assert.equal(rb.rung, 4);
  assert.ok(ra.score.kills > rb.score.kills);
  const byRung = expire(rungs);
  assert.equal(byRung.draw, false);
  assert.equal(byRung.winnerId, rb.id);
});

test('the server forces the ladder gun and rejects a loadout change during the match', () => {
  const h = createHarness({ humans: 2, start: false, settings: { mode: 'gungame', botCount: 0 } });
  const client = h.clients[0];
  client.conn.errors.length = 0;
  client.send(C2S.SET_LOADOUT, { loadout: { primary: 'longbow', secondary: 'judge', tactical: 'smoke' } });
  assert.equal(client.conn.errors.length, 0, 'the lobby may store a loadout; spawn ignores it');
  client.send(C2S.START_MATCH);
  for (const c of h.clients) c.send(C2S.LOADED);
  h.run(LIVE_AFTER);
  const player = h.player(client);
  assert.equal(h.match.phase, PHASE.LIVE);
  assert.equal(player.rung, 1);
  assert.equal(player.state.weapons[0], 'p9');
  assert.equal(player.state.weapons[1], 'p9');
  assert.equal(heldWeaponId(player.state), 'p9');
  assert.equal(player.state.tacticalCount, 0);
  assert.equal(player.state.lethalCount, 0, 'the ladder spawn carries no frags');
  assert.ok(player.state.reserve[0] >= 999);

  client.conn.errors.length = 0;
  client.send(C2S.SET_LOADOUT, { loadout: { primary: 'bulwark', secondary: 'judge', tactical: 'flash' } });
  assert.ok(client.conn.errors.some((e) => e.code === ERR.NOT_ALLOWED));
  assert.equal(player.state.weapons[0], 'p9');

  const other = h.player(h.clients[1]);
  kill(h.match, other, player, 'p9');
  h.run(RESPAWN_DELAY + SPAWN_PROTECTION + 0.5);
  assert.equal(player.state.alive, true);
  assert.equal(player.rung, 1);
  assert.equal(player.state.weapons[0], 'p9');
  assert.equal(player.state.weapons[1], 'p9');
  assert.equal(player.state.tacticalCount, 0);
  assert.equal(player.state.lethalCount, 0);

  // Both slots hold the pistol, so asking for slot 1 proves nothing. The knife is the other weapon.
  client.slot = KNIFE_SLOT;
  h.run(0.3);
  assert.equal(player.state.slot, 0, 'a gun rung ignores a knife request');
  assert.equal(heldWeaponId(player.state), 'p9');
});

test('a player on the knife cannot switch back to a gun', () => {
  const h = live();
  const killer = h.player(h.clients[0]);
  const victim = h.player(h.clients[1]);
  for (let i = 0; i < GUN_GAME_LENGTH - 1; i++) kill(h.match, killer, victim, 'p9');
  assert.equal(killer.state.slot, KNIFE_SLOT);
  h.clients[0].slot = 0;
  h.run(0.3);
  assert.equal(killer.state.slot, KNIFE_SLOT);
  assert.equal(heldWeaponId(killer.state), 'knife');
  assert.equal(h.match.phase, PHASE.LIVE);
});

test('a kill that is not the knife does not win the last rung', () => {
  const h = live();
  const killer = h.player(h.clients[0]);
  const victim = h.player(h.clients[1]);
  for (let i = 0; i < GUN_GAME_LENGTH - 1; i++) kill(h.match, killer, victim, 'p9');
  assert.equal(killer.rung, GUN_GAME_LENGTH, 'the knife is the last rung');
  assert.equal(heldWeaponId(killer.state), 'knife');
  kill(h.match, killer, victim, 'frag');
  assert.equal(killer.rung, GUN_GAME_LENGTH, 'the knife is the last rung');
  assert.equal(killer.gunWin, false);
  assert.ok(!h.match.gunWinnerId);
  h.tick();
  assert.equal(h.match.phase, PHASE.LIVE, 'the match is still live');
  const won = kill(h.match, killer, victim, 'knife');
  assert.equal(won.filter((e) => e.type === 'rung' && e.id === killer.id && e.up === true).length, 0);
  h.tick();
  assert.equal(h.match.phase, PHASE.POST);
  assert.equal(h.match.result.winnerId, killer.id);
});

test('a suicide or a fall leaves the rung unchanged', () => {
  const h = live();
  const a = h.player(h.clients[0]);
  const b = h.player(h.clients[1]);
  kill(h.match, a, b, 'p9');
  assert.equal(a.rung, 2);
  applyDamage(h.match, a, a.id, 400, 'p9', ZONE.TORSO, a.state.x, a.state.y + 1, a.state.z, a.state.x, a.state.y + 1.6, a.state.z);
  assert.equal(a.state.alive, false);
  assert.equal(a.rung, 2, 'a suicide does not promote or demote');
  kill(h.match, b, a, 'p9');
  assert.equal(b.rung, 2);
  applyDamage(h.match, b, 0, 400, 'fall', ZONE.TORSO, b.state.x, b.state.y + 1, b.state.z, b.state.x, b.state.y, b.state.z);
  assert.equal(b.state.alive, false);
  assert.equal(b.rung, 2, 'a fall does not promote or demote');
});

test('a mid-match joiner is armed at rung 1', () => {
  const h = live();
  const late = h.join('Late');
  const player = h.player(late);
  assert.ok(player, 'the joiner has a body');
  assert.equal(player.rung, 1);
  assert.equal(player.state.weapons[0], 'p9');
  assert.equal(player.state.weapons[1], 'p9');
  assert.equal(heldWeaponId(player.state), 'p9');
  assert.equal(player.state.tacticalCount, 0);
  assert.equal(player.state.lethalCount, 0);
});

test('a bot climbs the ladder when it is credited with a kill', () => {
  const h = live({ harness: { humans: 1 }, settings: { botCount: 1 } });
  const bot = [...h.match.players.values()].find((p) => p.room.isBot);
  const human = h.player(h.clients[0]);
  assert.ok(bot, 'the room spawned a bot');
  assert.equal(bot.rung, 1);
  assert.equal(bot.state.weapons[0], 'p9');
  kill(h.match, bot, human, 'p9');
  assert.equal(bot.rung, 2);
  assert.equal(heldWeaponId(bot.state), 'judge');
  assert.equal(bot.state.weapons[0], 'judge');
});
