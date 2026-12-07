// RISE (CONTRACT 6.4, Rise): lethal body, limb or blast damage drops a player to the knees with the
// sidearm; a lethal headshot, the knife, a fall or the kill plane eliminate. On the knees: a grace,
// the down health, the bleed-out (credited to the dropper), and a rise on any drop or elimination
// made from the knees. Only eliminations score. Damage below is fabricated with applyDamage.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../server/testkit.js';
import { applyDamage, resolveShot } from '../server/combat.js';
import { validateMessage } from '../server/validate.js';
import { initMaps, defaultMapId } from '../shared/maps/index.js';
import {
  PHASE, TEAM, HEALTH_MAX, PREROUND_MS, SPAWN_PROTECTION, RISE, ZONE, PFLAG, BUTTON, DT, MODE_IDS, MODE_NAMES, isTeamMode,
  DEFAULT_SCORE_LIMIT, KNIFE_SLOT, REGEN_DELAY, TICK_MS, HIT_KIND, RELOAD,
} from '../shared/constants.js';
import { applyRoomSettings, defaultRoomSettings, EVENT_CODES, packPlayerState, unpackPlayerState, C2S } from '../shared/protocol.js';
import { stepPlayer, createSimOut, createInputCmd, createPlayerState, resetForSpawn, playerFlags, downPlayerState, risePlayerState } from '../shared/sim/playerSim.js';
import { WEAPONS } from '../shared/weapons.js';
import { DEFAULT_LOADOUT } from '../shared/loadouts.js';
import { loadMap } from '../shared/maps/index.js';
import { createWorld } from '../shared/sim/world.js';

before(async () => {
  await initMaps({ build: true });
});

const LIVE_AFTER = PREROUND_MS / 1000 + SPAWN_PROTECTION + 0.3;

function start(extra = {}) {
  const settings = { mode: 'rise', botCount: 0, timeLimit: 10, scoreLimit: 5, ...extra.settings };
  const h = createHarness({ humans: extra.humans ?? 2, settings, bots: extra.bots ?? null });
  if (extra.live !== false) {
    h.run(LIVE_AFTER);
    assert.equal(h.match.phase, PHASE.LIVE);
    assert.equal(h.match.mode.id, 'rise');
  }
  return h;
}

/** Two players of opposite teams: [a, b] MatchPlayers. With 3+ humans, c is b's enemy too (a's teammate). */
function sides(h) {
  const players = h.clients.map((c) => h.player(c));
  const a = players[0];
  const enemies = players.filter((p) => p.state.team !== a.state.team);
  const mates = players.filter((p) => p !== a && p.state.team === a.state.team);
  return { a, b: enemies[0], c: mates[0] || null, d: enemies[1] || null };
}

/** `attacker` deals `amount` of `cause` to `victim` in `zone`; returns the events it produced. */
function hurt(match, attacker, victim, amount, cause = 'kr7', zone = ZONE.TORSO) {
  const at = match.events.length;
  const a = attacker ? attacker.state : victim.state;
  applyDamage(match, victim, attacker ? attacker.id : 0, amount, cause, zone, victim.state.x, victim.state.y + 1, victim.state.z, a.x, a.y + 1.6, a.z);
  return match.events.slice(at);
}

const types = (evs) => evs.map((e) => e.type);
const teamScore = (match, team) => match.teamScores[team - 1];

/** Step the match forward `seconds` (the clients send idle cmds). */
function wait(h, seconds) {
  h.run(seconds);
}

test('rise is a team mode played in rounds: the limit counts the rounds won (3, 5, 7 or 9); its events are on the wire', () => {
  assert.ok(MODE_IDS.includes('rise'));
  assert.equal(MODE_NAMES.rise, 'Rise');
  assert.equal(isTeamMode('rise'), true);
  const result = applyRoomSettings(defaultRoomSettings('testrange'), { mode: 'rise' });
  assert.equal(result.ok, true, result.ok ? '' : result.error);
  assert.equal(result.settings.scoreLimit, DEFAULT_SCORE_LIMIT.rise);
  assert.equal(DEFAULT_SCORE_LIMIT.rise, 5);
  for (const n of [3, 5, 7, 9]) assert.equal(applyRoomSettings(result.settings, { scoreLimit: n }).ok, true);
  assert.equal(applyRoomSettings(result.settings, { scoreLimit: 50 }).ok, false, 'no other limit');
  assert.equal(EVENT_CODES.down, 16);
  assert.equal(EVENT_CODES.finish, 17);
  assert.equal(EVENT_CODES.rise, 18);
});

test('lethal body damage drops the victim to its knees with the sidearm: no kill, no score', () => {
  const h = start();
  const { a, b } = sides(h);
  b.state.slot = 0;
  b.state.ammo[1] = 7;
  const evs = hurt(h.match, a, b, 150, 'kr7', ZONE.TORSO);
  assert.deepEqual(types(evs), ['hit', 'down']);
  const hit = evs[0];
  assert.equal(hit.fatal, false, 'a drop is not fatal');
  assert.equal(hit.hp, RISE.DOWN_HEALTH, 'the hit reports the down health');
  const down = evs[1];
  assert.equal(down.id, b.id);
  assert.equal(down.by, a.id);
  assert.equal(down.ms, RISE.BLEED_OUT * 1000);
  const s = b.state;
  assert.equal(s.alive, true);
  assert.equal(s.downed, true);
  assert.equal(s.health, RISE.DOWN_HEALTH);
  assert.equal(s.slot, 1, 'the sidearm');
  assert.equal(s.ammo[1], 7, 'with its current magazine');
  assert.equal(s.crouched, true);
  assert.ok((playerFlags(s, false) & PFLAG.DOWNED) !== 0);
  assert.equal(a.score.kills, 0);
  assert.equal(b.score.deaths, 0);
  assert.equal(teamScore(h.match, a.state.team), 0);
  assert.equal(b.downs, 1);
  assert.equal(a.drops, 1);
});

test('limbs and blasts drop too; a lethal headshot, the knife, a fall and the kill plane eliminate', () => {
  const h = start();
  const { a, b } = sides(h);
  assert.deepEqual(types(hurt(h.match, a, b, 150, 'kr7', ZONE.LIMB)), ['hit', 'down']);
  const revive = () => {
    if (!b.state.alive || b.state.downed) {
      b.state.alive = true;
      b.state.downed = false;
    }
    b.state.health = HEALTH_MAX;
    b.state.spawnProt = 0;
  };
  revive();
  assert.deepEqual(types(hurt(h.match, a, b, 150, 'frag', ZONE.NONE)), ['hit', 'down']);
  revive();
  for (const [cause, zone, attacker] of [['kr7', ZONE.HEAD, a], ['knife', ZONE.TORSO, a], ['fall', ZONE.NONE, null], ['world', ZONE.NONE, null]]) {
    revive();
    const evs = hurt(h.match, attacker, b, 150, cause, zone);
    assert.equal(evs[0].type, 'hit');
    assert.equal(evs[0].fatal, true, `${cause} eliminates`);
    assert.ok(types(evs).includes('kill'), `${cause}: a kill`);
    assert.ok(!types(evs).includes('down'), `${cause}: no drop`);
    assert.equal(b.state.alive, false);
    assert.equal(b.state.downed, false);
  }
});

test('the grace: for RISE.GRACE after the drop nothing but a fall or the kill plane hurts', () => {
  const h = start();
  const { a, b } = sides(h);
  hurt(h.match, a, b, 150);
  assert.deepEqual(hurt(h.match, a, b, 100), [], 'immune: no hit at all');
  assert.equal(b.state.health, RISE.DOWN_HEALTH);
  wait(h, RISE.GRACE - 0.1);
  assert.deepEqual(hurt(h.match, a, b, 100, 'kr7', ZONE.HEAD), [], 'still immune, even to a headshot');
  wait(h, 0.15);
  const evs = hurt(h.match, a, b, 10);
  assert.deepEqual(types(evs), ['hit'], 'after the grace it hurts');
  assert.equal(b.state.health, RISE.DOWN_HEALTH - 10);
  assert.equal(b.state.downed, true, 'below the down health it is still down');
});

test('damage past the down health finishes: finish, then the kill, credited to the finisher; the dropper assists', () => {
  // Four humans: BRAVO keeps a player, so the elimination does not wipe the side and end the
  // round (6.8) - the break would put the body back on its feet.
  const h = start({ humans: 4 });
  const { a, b, c } = sides(h);
  assert.ok(c, 'a has a teammate');
  hurt(h.match, a, b, 150);
  wait(h, RISE.GRACE + 0.05);
  const evs = hurt(h.match, c, b, RISE.DOWN_HEALTH + 5);
  assert.deepEqual(types(evs), ['hit', 'finish', 'ammo', 'kill']);
  assert.equal(evs[0].fatal, true);
  const finish = evs.find((e) => e.type === 'finish');
  assert.equal(finish.id, b.id);
  assert.equal(finish.by, c.id);
  assert.equal(finish.bleed, false);
  const kill = evs.find((e) => e.type === 'kill');
  assert.equal(kill.killer, c.id);
  assert.deepEqual(kill.assists, [a.id], 'the drop earns the dropper the assist');
  assert.equal(c.score.kills, 1);
  assert.equal(c.finishes, 1);
  assert.equal(a.score.kills, 0);
  assert.equal(b.score.deaths, 1);
  // The elimination is the score of the round in play (6.8); the side's own score counts the
  // rounds it has won, and no round is over.
  assert.equal(c.roundScore, 1, 'the elimination is the score of the round in play');
  assert.equal(teamScore(h.match, a.state.team), 0, 'and the side\'s score counts the rounds won: none is over');
  assert.equal(b.state.alive, false);
  assert.equal(b.state.downed, false);
});

test('any headshot finishes a downed player, whatever its damage', () => {
  const h = start();
  const { a, b } = sides(h);
  hurt(h.match, a, b, 150);
  wait(h, RISE.GRACE + 0.05);
  const evs = hurt(h.match, a, b, 5, 'p9', ZONE.HEAD);
  assert.deepEqual(types(evs), ['hit', 'finish', 'ammo', 'kill']);
  assert.equal(evs.find((e) => e.type === 'kill').headshot, true);
  assert.equal(a.score.kills, 1);
});

test('the bleed-out: after RISE.BLEED_OUT on the knees the dropper is credited with the elimination', () => {
  // Four humans: BRAVO keeps a player, so the bleed-out does not wipe the side and end the
  // round (6.8) - the break would put the body back on its feet.
  const h = start({ humans: 4 });
  const { a, b } = sides(h);
  for (const c of h.clients) c.events.length = 0;
  hurt(h.match, a, b, 150);
  wait(h, RISE.BLEED_OUT - 0.2);
  assert.equal(b.state.downed, true, 'still on the knees');
  assert.equal(b.state.alive, true);
  wait(h, 0.4);
  assert.equal(b.state.alive, false, 'bled out');
  const evs = h.clients[0].events;
  const finish = evs.find((e) => e.type === 'finish');
  const kill = evs.find((e) => e.type === 'kill');
  assert.ok(finish && kill);
  assert.equal(finish.bleed, true);
  assert.equal(finish.by, a.id);
  assert.equal(kill.killer, a.id);
  assert.equal(kill.victim, b.id);
  assert.equal(a.score.kills, 1);
  assert.equal(a.finishes, 0, 'a bleed-out is not a finish by hand');
  // The elimination is the score of the round in play (6.8); the side's own score counts the
  // rounds it has won, and no round is over.
  assert.equal(a.roundScore, 1, 'the elimination is the score of the round in play');
  assert.equal(teamScore(h.match, a.state.team), 0, 'and the side\'s score counts the rounds won: none is over');
  assert.ok(evs.indexOf(finish) < evs.indexOf(kill));
});

test('a bleed-out after the dropper left credits nobody; a self-inflicted drop bleeds out as a suicide', () => {
  // Four humans: the dropper's side keeps a player, so two bleed-outs fit before a forfeit.
  const h = start({ humans: 4 });
  const { a, b, c } = sides(h);
  hurt(h.match, b, a, 150);
  h.clients[1].send(C2S.LEAVE_ROOM);
  for (const cl of h.clients) cl.events.length = 0;
  wait(h, RISE.BLEED_OUT + 0.2);
  assert.equal(a.state.alive, false);
  const kill = h.clients[0].events.find((e) => e.type === 'kill');
  assert.ok(kill);
  assert.equal(kill.killer, 0, 'the dropper is gone');
  assert.equal(teamScore(h.match, TEAM.ALPHA) + teamScore(h.match, TEAM.BRAVO), 0);

  // Its own grenade.
  const self = c;
  self.state.spawnProt = 0;
  const evs = hurt(h.match, self, self, 150, 'frag', ZONE.NONE);
  assert.deepEqual(types(evs), ['hit', 'down']);
  assert.equal(evs[1].by, self.id);
  for (const cl of h.clients) cl.events.length = 0;
  wait(h, RISE.BLEED_OUT + 0.2);
  const suicide = h.clients[0].events.find((e) => e.type === 'kill' && e.victim === self.id);
  assert.ok(suicide);
  assert.equal(suicide.killer, self.id, 'a suicide');
  assert.equal(self.score.kills, 0);
});

test('a drop made from the knees rises: health, the primary, a short protection; the rise denies the kill', () => {
  const h = start({ humans: 3 });
  const { a, b, c } = sides(h);
  hurt(h.match, b, a, 150);
  assert.equal(a.state.downed, true);
  // a (downed) drops b.
  const evs = hurt(h.match, a, b, 150);
  assert.deepEqual(types(evs), ['hit', 'down', 'rise']);
  const rose = evs[2];
  assert.equal(rose.id, a.id);
  assert.equal(rose.by, b.id);
  assert.equal(rose.hp, RISE.RISE_HEALTH);
  const s = a.state;
  assert.equal(s.downed, false);
  assert.equal(s.alive, true);
  assert.equal(s.health, RISE.RISE_HEALTH);
  assert.equal(s.slot, 0, 'the primary in the hands');
  assert.equal(s.switchTimer, WEAPONS[s.weapons[0]].drawTime);
  assert.equal(s.spawnProt, RISE.RISE_PROTECTION);
  assert.equal(a.rises, 1);
  assert.equal(b.score.kills, 0, 'the rise denies the kill');
  assert.equal(a.score.deaths, 0);
  assert.equal(teamScore(h.match, TEAM.ALPHA) + teamScore(h.match, TEAM.BRAVO), 0);
  // The protection is real, the spawn cap does not cut it short, and the server's clock ends it.
  assert.deepEqual(hurt(h.match, b, a, 10), []);
  wait(h, 0.1);
  assert.ok(a.state.spawnProt > 0, 'still protected a tick later');
  assert.deepEqual(hurt(h.match, b, a, 10), []);
  wait(h, RISE.RISE_PROTECTION + 0.3);
  assert.equal(a.state.spawnProt, 0, 'over by the server clock');
  assert.ok(c);
});

test('a rise brings the primary back as it was; an empty one reloads by itself the moment it is up (firstrun-2: the 0/120 of coldeyes-4 033)', () => {
  // The primary keeps its magazine through the down and the rise (CONTRACT 6.4): the rise is no reload.
  // coldeyes-4's "0 / 120" after UNKNEELED was a magazine already empty at the drop (its own empty
  // reload under way, which the drop cut: downPlayerState stops the hands). Once the draw is over
  // the sim's empty-magazine rule (5.3 rule 6) starts its reload with no input at all.
  const cases = [
    ['empty before the drop', (s) => {
      s.ammo[0] = 0;
    }],
    ['its empty reload under way when the drop came', (s) => {
      s.ammo[0] = 0;
      s.reloadPhase = RELOAD.MAG;
      s.reloadEmpty = true;
      s.reloadTimer = 1.2;
    }],
  ];
  for (const [name, before] of cases) {
    const h = start();
    const { a, b } = sides(h);
    const def = WEAPONS[a.state.weapons[0]];
    a.state.slot = 0;
    a.state.reserve[0] = 90;
    before(a.state);
    hurt(h.match, b, a, 150);
    assert.equal(a.state.downed, true, name);
    assert.equal(a.state.reloadPhase, RELOAD.NONE, `${name}: the drop stops the hands`);
    hurt(h.match, a, b, 150, a.state.weapons[1]);
    assert.equal(a.state.downed, false, `${name}: risen`);
    assert.deepEqual([a.state.slot, a.state.ammo[0], a.state.reserve[0]], [0, 0, 90], `${name}: the primary, as it was`);
    assert.equal(a.state.switchTimer, def.drawTime, `${name}: coming up`);
    wait(h, def.drawTime + 3 * DT);
    assert.notEqual(a.state.reloadPhase, RELOAD.NONE, `${name}: reloading by itself once up`);
    assert.equal(a.state.reloadEmpty, true);
    wait(h, def.reloadEmptyTime + 0.1);
    assert.equal(a.state.ammo[0], def.magSize, `${name}: a full magazine ${(def.drawTime + def.reloadEmptyTime).toFixed(2)} s after the rise`);
    assert.equal(a.state.reserve[0], 90 - def.magSize);
  }
  // No rounds left at all: up as it was, empty, no reload (the HUD says NO AMMO, 9.13).
  const h = start();
  const { a, b } = sides(h);
  a.state.slot = 0;
  a.state.ammo[0] = 0;
  a.state.reserve[0] = 0;
  hurt(h.match, b, a, 150);
  hurt(h.match, a, b, 150, a.state.weapons[1]);
  wait(h, WEAPONS[a.state.weapons[0]].drawTime + 0.3);
  assert.deepEqual([a.state.slot, a.state.ammo[0], a.state.reloadPhase], [0, 0, RELOAD.NONE]);
});

test('an elimination from the knees (a headshot) rises too', () => {
  const h = start();
  const { a, b } = sides(h);
  hurt(h.match, b, a, 150);
  const evs = hurt(h.match, a, b, 150, 'p9', ZONE.HEAD);
  assert.deepEqual(types(evs), ['hit', 'ammo', 'kill', 'rise']);
  assert.equal(a.score.kills, 1);
  assert.equal(a.state.downed, false);
  assert.equal(a.rises, 1);
});

test('only a drop or elimination made on the knees rises: a bleed-out credited to a downed dropper does not', () => {
  // a drops b; then d (b's teammate) drops a; b bleeds out first, so a is credited from its knees,
  // but that drop was made standing: a stays down.
  const h2 = start({ humans: 4 });
  const p = sides(h2);
  hurt(h2.match, p.a, p.b, 150); // a dropped b
  wait(h2, 0.5);
  hurt(h2.match, p.d, p.a, 150); // d dropped a
  assert.equal(p.a.state.downed, true);
  assert.equal(p.b.state.downed, true);
  for (const cl of h2.clients) cl.events.length = 0;
  wait(h2, RISE.BLEED_OUT - 0.5 + 0.1);
  assert.equal(p.b.state.alive, false, 'b bled out');
  assert.equal(p.a.score.kills, 1, 'a is credited');
  assert.equal(p.a.state.alive, true);
  assert.equal(p.a.state.downed, true, 'but stays on its knees');
  assert.ok(!h2.clients[0].events.some((e) => e.type === 'rise' && e.id === p.a.id), 'no rise');
  // A finish made on the knees still rises.
  hurt(h2.match, p.a, p.d, 150);
  assert.equal(p.a.state.downed, false, 'a drop from the knees: risen');
});

test('on the knees nothing heals and the idle clock stands still', () => {
  const h = start();
  const { a, b } = sides(h);
  hurt(h.match, a, b, 150);
  wait(h, RISE.GRACE + 0.05);
  hurt(h.match, a, b, 10);
  const idleFrom = b.lastInputChangeAt;
  const t0 = h.match.time;
  // Even long after the last damage (as if the down timer were tuned past REGEN_DELAY).
  b.lastDamageAt = -1e9;
  wait(h, 1);
  assert.equal(b.state.health, RISE.DOWN_HEALTH - 10, 'no regeneration');
  assert.ok(b.lastInputChangeAt - idleFrom >= h.match.time - t0 - TICK_MS * 2, 'the idle clock moved with the time');
  assert.ok(REGEN_DELAY > 0);
});

test('eliminations alone score: the team limit counts kills, never drops', () => {
  const h = start({ settings: { scoreLimit: 3 } });
  const { a, b } = sides(h);
  for (let i = 0; i < 3; i++) {
    if (!b.state.alive) {
      b.state.alive = true;
      b.state.health = HEALTH_MAX;
    }
    b.state.downed = false;
    b.state.spawnProt = 0;
    hurt(h.match, a, b, 150);
  }
  assert.equal(teamScore(h.match, a.state.team), 0);
  assert.equal(a.score.score, 0);
});

test('result rows carry rises and finishes', () => {
  const h = start({ humans: 3 });
  const { a, b, c } = sides(h);
  hurt(h.match, b, a, 150);
  hurt(h.match, a, b, 150); // a rises
  wait(h, RISE.GRACE + 0.05);
  hurt(h.match, c, b, 200); // c finishes b
  h.match.teamScores[0] = 50; // end it
  h.run(0.2);
  const result = h.match.result;
  assert.ok(result, 'the match ended');
  const rowA = result.rows.find((r) => r.id === a.id);
  const rowC = result.rows.find((r) => r.id === c.id);
  assert.equal(rowA.rises, 1);
  assert.equal(rowC.finishes, 1);
  assert.equal(rowA.finishes, 0);
});

test('the sim on the knees: no moving, jumping, leaning, knife or grenades; the sidearm fires and reloads', async () => {
  const mapDef = await loadMap('testrange');
  const world = createWorld(mapDef);
  const sp = mapDef.spawns.alpha[0];
  const s = createPlayerState(1);
  resetForSpawn(s, sp.x, sp.y, sp.z, sp.yaw, DEFAULT_LOADOUT);
  s.spawnProt = 0;
  const out = createSimOut();
  const cmd = createInputCmd();
  cmd.yaw = sp.yaw;
  // Settle on the ground with the primary up.
  for (let i = 0; i < 60; i++) {
    cmd.seq++;
    stepPlayer(s, cmd, world, DT, out);
  }
  s.ammo[1] = 5;
  downPlayerState(s, RISE.DOWN_HEALTH);
  const x = s.x;
  const z = s.z;
  let meleeStarts = 0;
  let equipStarts = 0;
  let fired = 0;
  let reloads = 0;
  const run = (buttons, ticks, slot = 0) => {
    for (let i = 0; i < ticks; i++) {
      cmd.seq++;
      cmd.buttons = buttons;
      cmd.slot = slot;
      Object.assign(out, { meleeStart: false, equipStart: 0, fired: false, reloadStart: false });
      stepPlayer(s, cmd, world, DT, out);
      if (out.meleeStart) meleeStarts++;
      if (out.equipStart) equipStarts++;
      if (out.fired) fired++;
      if (out.reloadStart) reloads++;
    }
  };
  run(BUTTON.FORWARD | BUTTON.SPRINT | BUTTON.LEFT, 60);
  run(BUTTON.JUMP, 2);
  run(0, 2);
  run(BUTTON.JUMP | BUTTON.LEAN_LEFT, 30);
  assert.ok(Math.hypot(s.x - x, s.z - z) < 0.01, 'it does not move');
  assert.equal(s.lean, 0, 'no lean');
  assert.ok(s.onGround);
  assert.equal(s.crouchT, 1, 'kneeling');
  run(BUTTON.MELEE, 2);
  run(0, 2);
  run(BUTTON.LETHAL, 2);
  run(0, 2);
  run(BUTTON.TACTICAL, 2);
  run(0, 30, KNIFE_SLOT);
  assert.equal(meleeStarts, 0, 'no knife');
  assert.equal(equipStarts, 0, 'no grenade');
  assert.equal(s.slot, 1, 'no switch away from the sidearm');
  run(BUTTON.FIRE, 1);
  run(0, 30);
  assert.equal(fired, 1, 'the sidearm fires');
  assert.equal(s.ammo[1], 4);
  run(BUTTON.RELOAD, 1);
  assert.equal(reloads, 1, 'and reloads');
  // The downed flag travels in self exactly.
  const back = unpackPlayerState(packPlayerState(s));
  assert.equal(back.downed, true);
  // Back on the feet: the primary, and a shot ends the protection at once.
  risePlayerState(s, RISE.RISE_HEALTH, RISE.RISE_PROTECTION);
  assert.equal(s.slot, 0);
  run(0, Math.ceil(WEAPONS[s.weapons[0]].drawTime / DT) + 2);
  assert.ok(s.spawnProt === 0 || s.spawnProt < RISE.RISE_PROTECTION);
  s.spawnProt = RISE.RISE_PROTECTION;
  run(BUTTON.FIRE, 1);
  assert.equal(s.spawnProt, 0, 'firing gives the protection up');
  run(BUTTON.FORWARD, 30);
  assert.ok(Math.hypot(s.x - x, s.z - z) > 0.3, 'it moves again');
});

test('Quick Play pools (RISE first): PLAY, which sends no mode, is the Rise pool; TEAM DEATHMATCH (mode tdm) never seats in a Rise match', () => {
  const h = createHarness({ humans: 1, settings: { mode: 'tdm', isPublic: true, botCount: 0 } });
  h.run(0.1);
  const manager = h.manager;
  const conns = [];
  const mk = () => {
    const conn = { id: 900 + conns.length, ip: `10.0.0.${conns.length + 1}`, name: '', roomCode: null, playerId: 0, rtt: 10, frames: [], errors: [], closed: 0, identity: null, sessionProfileId: 0,
      send(s) { conn.frames.push(s); }, sendMsg() {}, error(code, message) { conn.errors.push({ code, message }); }, close() {} };
    conns.push(conn);
    return conn;
  };
  // PLAY sends no mode (as an older client does too): a new Rise room, never the public TDM match.
  const p1 = mk();
  manager.handle(p1, { t: C2S.QUICK_PLAY, name: 'Player' });
  const riseRoom = manager.get(p1.roomCode);
  assert.ok(riseRoom, p1.errors.map((e) => e.code).join());
  assert.equal(riseRoom.settings.mode, 'rise', 'PLAY is RISE');
  assert.equal(riseRoom.settings.scoreLimit, DEFAULT_SCORE_LIMIT.rise);
  assert.equal(riseRoom.match.mode.id, 'rise');
  assert.notEqual(riseRoom, h.room, 'PLAY never seats in a Team Deathmatch match');
  // mode: 'rise' is the same pool: it joins PLAY's Rise match; so does another PLAY.
  const r2 = mk();
  manager.handle(r2, { t: C2S.QUICK_PLAY, name: 'Riser', mode: 'rise' });
  assert.equal(r2.roomCode, p1.roomCode);
  const p2 = mk();
  manager.handle(p2, { t: C2S.QUICK_PLAY, name: 'Player Two' });
  assert.equal(p2.roomCode, p1.roomCode);
  // TEAM DEATHMATCH: the public TDM match, never the Rise one.
  const t1 = mk();
  manager.handle(t1, { t: C2S.QUICK_PLAY, name: 'Tdm', mode: 'tdm' });
  assert.ok(t1.roomCode, t1.errors.map((e) => e.code).join());
  assert.notEqual(t1.roomCode, p1.roomCode, 'TEAM DEATHMATCH never seats in a Rise match');
  assert.equal(manager.get(t1.roomCode).settings.mode, 'tdm');
  // A mode outside QUICK_PLAY_MODES never reaches the rooms: the gateway answers BAD_MESSAGE.
  assert.ok(validateMessage({ t: C2S.QUICK_PLAY, name: 'Bad', mode: 'nope' }));
  assert.equal(validateMessage({ t: C2S.QUICK_PLAY, name: 'Good', mode: 'tdm' }), null);
  assert.equal(validateMessage({ t: C2S.QUICK_PLAY, name: 'Good' }), null);
});

test('Quick Play pools: with no Team Deathmatch match to join, TEAM DEATHMATCH opens a Team Deathmatch room; PLAY AGAIN there stays in its pool', () => {
  const h = createHarness({ humans: 1, settings: { mode: 'rise', isPublic: true, botCount: 0 } });
  h.run(0.1);
  const manager = h.manager;
  let n = 0;
  const mk = () => {
    n++;
    const conn = { id: 980 + n, ip: `10.2.0.${n}`, name: '', roomCode: null, playerId: 0, rtt: 10, frames: [], errors: [], closed: 0, identity: null, sessionProfileId: 0,
      send(s) { conn.frames.push(s); }, sendMsg() {}, error(code, message) { conn.errors.push({ code, message }); }, close() {} };
    return conn;
  };
  const t1 = mk();
  manager.handle(t1, { t: C2S.QUICK_PLAY, name: 'Tdm', mode: 'tdm' });
  const room = manager.get(t1.roomCode);
  assert.ok(room && room !== h.room, 'not the public Rise match');
  assert.equal(room.settings.mode, 'tdm');
  assert.equal(room.settings.scoreLimit, DEFAULT_SCORE_LIMIT.tdm);
  manager.handle(t1, { t: C2S.LOADED });
  h.run(PREROUND_MS / 1000 + 0.5);
  room.match.teamScores[0] = 1000;
  for (let i = 0; i < 6; i++) h.tick();
  assert.ok(!room.openMatch(), 'on its summary');
  manager.handle(t1, { t: C2S.PLAY_AGAIN, name: 'Tdm' });
  assert.notEqual(t1.roomCode, h.room.code, 'PLAY AGAIN from a Team Deathmatch summary never lands in Rise');
  assert.equal(manager.get(t1.roomCode).settings.mode, 'tdm');
});

test('the grace: a downed body is no target, bullets pass it; after the grace a shot hits it', () => {
  const h = start();
  const { a, b } = sides(h);
  const plantAt = (p, x, z) => Object.assign(p.state, { x, y: 0, z, vx: 0, vy: 0, vz: 0, onGround: true });
  plantAt(a, -16, -6);
  plantAt(b, -10, -6);
  h.tick();
  h.tick();
  hurt(h.match, a, b, 150);
  assert.equal(b.state.downed, true);
  const shoot = (h0) => {
    const s = a.state;
    const ox = s.x;
    const oy = s.y + 1.62;
    const oz = s.z;
    const dx = b.state.x - ox;
    const dz = b.state.z - oz;
    const dy = b.state.y + h0 - oy;
    const shot = { weapon: 'kr7', weaponIndex: 0, seq: 1, seed: 7, ox, oy, oz, yaw: Math.atan2(-dx, -dz), pitch: Math.atan2(dy, Math.hypot(dx, dz)), spread: 0, pellets: 1, burstIndex: 0, subTick: 0 };
    const at = h.match.events.length;
    resolveShot(h.match, a, shot, h.match.time);
    return h.match.events.slice(at);
  };
  const inGrace = shoot(1.2);
  assert.deepEqual(types(inGrace), ['fire'], 'no hit in the grace');
  assert.notEqual(inGrace[0].ends[3], HIT_KIND.PLAYER, 'the bullet passes the body');
  assert.equal(b.state.health, RISE.DOWN_HEALTH);
  wait(h, RISE.GRACE + 0.1);
  plantAt(a, -16, -6);
  plantAt(b, -10, -6);
  h.tick();
  const after = shoot(0.7);
  assert.ok(types(after).includes('hit'), 'after the grace the kneeling body is hit');
});

test('Quick Play pools: PLAY AGAIN on a Rise summary finds another Rise match, never a Team Deathmatch one; the guided first match is PLAY\'s, and Rise', () => {
  const h = createHarness({ humans: 1, settings: { mode: 'tdm', isPublic: true, botCount: 0 } });
  h.run(0.1);
  const manager = h.manager;
  let n = 0;
  const mk = (skill = null) => {
    n++;
    const conn = { id: 950 + n, ip: `10.1.0.${n}`, name: '', roomCode: null, playerId: 0, rtt: 10, frames: [], errors: [], closed: 0, identity: null, sessionProfileId: 0, skill,
      send(s) { conn.frames.push(s); }, sendMsg() {}, error(code, message) { conn.errors.push({ code, message }); }, close() {} };
    return conn;
  };
  // A Rise match, played to its end.
  const r1 = mk();
  manager.handle(r1, { t: C2S.QUICK_PLAY, name: 'Riser', mode: 'rise' });
  const roomA = manager.get(r1.roomCode);
  assert.equal(roomA.settings.mode, 'rise');
  // Another Rise match under way, and PLAY's public room (the harness's) open too.
  const r3 = mk();
  manager.handle(r1, { t: C2S.LOADED });
  h.run(PREROUND_MS / 1000 + 0.5);
  assert.equal(roomA.match.phase, PHASE.LIVE);
  roomA.match.teamScores[0] = 1000;
  for (let i = 0; i < 6; i++) h.tick();
  assert.ok(!roomA.openMatch(), 'room A is on its summary');
  manager.handle(r3, { t: C2S.QUICK_PLAY, name: 'Riser Three', mode: 'rise' });
  const roomB = manager.get(r3.roomCode);
  assert.ok(roomB && roomB !== roomA && roomB.settings.mode === 'rise', 'a second Rise room');
  manager.handle(r1, { t: C2S.PLAY_AGAIN, name: 'Riser' });
  assert.equal(r1.roomCode, roomB.code, 'PLAY AGAIN from a Rise summary: the other Rise match');
  // A newcomer: PLAY (no mode) is the guided first match, and it is Rise, on the default map with
  // recruit bots; TEAM DEATHMATCH is an ordinary Team Deathmatch Quick Play.
  const fresh = mk({ matches: 0, rating: 1000 });
  manager.handle(fresh, { t: C2S.QUICK_PLAY, name: 'Newcomer' });
  const gr = manager.get(fresh.roomCode);
  assert.ok(gr && gr !== roomA && gr !== roomB, 'a room of its own');
  assert.equal(!!gr.match.guided, true, 'PLAY: the guided first match');
  assert.equal(gr.settings.mode, 'rise', 'the guided first match is RISE');
  assert.equal(gr.match.mode.id, 'rise');
  assert.equal(gr.settings.scoreLimit, DEFAULT_SCORE_LIMIT.rise);
  assert.equal(gr.settings.mapId, defaultMapId(), 'on the default map');
  const fresh2 = mk({ matches: 0, rating: 1000 });
  manager.handle(fresh2, { t: C2S.QUICK_PLAY, name: 'Newcomer Two', mode: 'tdm' });
  const tr = manager.get(fresh2.roomCode);
  assert.equal(tr.settings.mode, 'tdm');
  assert.equal(!!tr.match.guided, false, 'never a guided Team Deathmatch');
});

test('a downed player who leaves bleeds out on the spot: the dropper keeps the elimination (a leave, a dropped socket)', () => {
  for (const how of ['leave', 'disconnect']) {
    const h = start({ humans: 3 });
    const { a, b } = sides(h);
    hurt(h.match, a, b, 150);
    assert.equal(b.state.downed, true);
    const client = h.clients.find((c) => c.id === b.id);
    if (how === 'leave') client.send(C2S.LEAVE_ROOM);
    else h.manager.leave(client.conn); // what a closed socket does
    assert.ok(!h.match.players.has(b.id), `${how}: gone`);
    assert.equal(a.score.kills, 1, `${how}: the dropper keeps the elimination`);
    // The elimination is the score of the round in play (6.8); the side's own score counts the
    // rounds it has won, and no round is over.
    assert.equal(a.roundScore, 1, `${how}: the elimination is the score of the round in play`);
    assert.equal(teamScore(h.match, a.state.team), 0, `${how}: and the side\'s score counts the rounds won: none is over`);
  }
});

test('a downed bot that makes room for a joining human bleeds out on the spot', () => {
  const h = start({ humans: 1, settings: { botCount: 11 } });
  const human = h.player(h.clients[0]);
  const bots = [...h.match.players.values()].filter((p) => p.room.isBot);
  assert.equal(h.match.players.size, 12, 'a full room');
  // Every enemy bot of the human down: whichever bot the room sends away for the newcomer is downed
  // or a teammate; drop the teammates too, by an enemy bot.
  const enemy = bots.find((p) => p.state.team !== human.state.team);
  for (const p of bots) {
    const by = p.state.team !== human.state.team ? human : enemy;
    if (p === enemy) continue;
    hurt(h.match, by, p, 150);
  }
  hurt(h.match, human, enemy, 150);
  assert.ok(bots.every((p) => p.state.downed), 'every bot on its knees');
  const before = h.match.teamScores[0] + h.match.teamScores[1];
  const beforeRound = [...h.match.players.values()].reduce((n, p) => n + (p.roundScore || 0), 0);
  const ids = new Set(h.match.players.keys());
  h.join('Newcomer');
  const gone = [...ids].filter((id) => !h.match.players.has(id));
  assert.equal(gone.length, 1, 'one bot made room');
  // A drop is no score at all, and the elimination that came with it is the score of the round in
  // play (6.8): the side's own score counts the rounds it has won, and no round is over.
  assert.equal(h.match.teamScores[0] + h.match.teamScores[1], before, 'the side\'s score counts the rounds won: none is over');
  assert.equal([...h.match.players.values()].reduce((n, p) => n + (p.roundScore || 0), 0), beforeRound + 1, 'the elimination is the score of the round in play');
});

test('a bleed-out never lands on the tick the match ends: the live score stays the result\'s', () => {
  const h = start({ settings: { scoreLimit: 3 } });
  const { a, b } = sides(h);
  hurt(h.match, a, b, 150);
  // The other side reaches the limit on the next tick, the same tick b's timer runs out.
  b.bleedAt = h.match.time + TICK_MS;
  h.match.teamScores[b.state.team - 1] = 25;
  const kills = a.score.kills;
  h.tick();
  h.tick();
  assert.equal(h.match.phase, PHASE.POST);
  assert.equal(a.score.kills, kills, 'no elimination after the result');
  assert.deepEqual(h.match.teamScores, h.match.result.teamScores, 'the live score is the result\'s');
});

test('the grace ends the moment the downed player fires (as the rise protection does)', () => {
  const h = start();
  const { a, b } = sides(h);
  hurt(h.match, a, b, 150);
  const droppedAt = h.match.time;
  const client = h.clients.find((c) => c.id === b.id);
  // Still drawing the sidearm: nothing fired, still immune.
  h.tick();
  assert.deepEqual(hurt(h.match, a, b, 5), [], 'in the grace');
  // It fires as soon as the sidearm is up.
  let fired = false;
  for (let i = 0; i < 30 && !fired; i++) {
    client.buttons = i % 2 === 0 ? BUTTON.FIRE : 0; // a semi-automatic: taps
    h.tick();
    fired = b.shots > 0;
  }
  client.buttons = 0;
  assert.ok(fired, 'the downed player fired');
  assert.ok(h.match.time - droppedAt < RISE.GRACE * 1000, 'well inside what was its grace');
  assert.deepEqual(types(hurt(h.match, a, b, 5)), ['hit'], 'firing gave the grace up');
  assert.equal(b.state.health, RISE.DOWN_HEALTH - 5);
});
