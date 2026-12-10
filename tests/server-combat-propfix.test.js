// Wave18 F3 (CONTRACT 6.4b): a prop blast hurts like a frag does - enemies and the player who
// set it off, never a teammate - and the credit is the finishing shooter's, never an earlier
// hitter's, and never scored on a teammate. The server decides all of it.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../server/testkit.js';
import { applyDamage, damageProp } from '../server/combat.js';
import { initMaps } from '../shared/maps/index.js';
import { PHASE, PREROUND_MS, SPAWN_PROTECTION, TEAM, ZONE, RAY, DOWNED_HEALTH } from '../shared/constants.js';
import { PROPS } from '../shared/props.js';
import { CAUSE_IDS } from '../shared/weapons.js';

before(async () => {
  await initMaps({ build: true });
});

const LIVE_AFTER = PREROUND_MS / 1000 + SPAWN_PROTECTION + 0.3;

/** A live team match (Classic) with two on ALPHA and two on BRAVO. */
function live4() {
  const h = createHarness({ humans: 4, settings: { mode: 'tdm', botCount: 0 } });
  h.run(LIVE_AFTER);
  assert.equal(h.match.phase, PHASE.LIVE);
  return h;
}

function place(p, x, y, z) {
  Object.assign(p.state, { x, y, z, vx: 0, vy: 0, vz: 0, crouchT: 0, crouched: false, spawnProt: 0, yaw: 0, pitch: 0 });
}

/** A clear stand-off point beside a prop (same search the prop-damage tests use). */
function spotAt(match, index, dist) {
  const w = match.world;
  const prop = match.mapDef.props[index];
  const def = PROPS[prop.type];
  const free = (x, y, z) => !w.overlapBox(x - 0.45, y + 0.05, z - 0.45, x + 0.45, y + 1.85, z + 0.45, RAY.ALL);
  for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const sx = prop.x + dx * dist;
    const sz = prop.z + dz * dist;
    if (!free(sx, prop.y, sz)) continue;
    return { sx, sy: prop.y, sz, dx, dz };
  }
  throw new Error('no clear spot');
}

test('F3: the prop blast spares the shooter\'s teammates, hurts the shooter, and credits the finisher', () => {
  const h = live4();
  const match = h.match;
  const players = h.clients.map((c) => h.player(c));
  const alpha = players.filter((p) => p.state.team === TEAM.ALPHA);
  const bravo = players.filter((p) => p.state.team === TEAM.BRAVO);
  assert.ok(alpha.length >= 2 && bravo.length >= 1, 'two ALPHA against BRAVO');
  const [shooter, teammate] = alpha;
  const [enemy] = bravo;
  const index = match.mapDef.props.findIndex((p) => p.type === 'cargo_truck');
  assert.ok(index >= 0);
  const def = PROPS.cargo_truck;
  const prop = match.mapDef.props[index];
  const spot = spotAt(match, index, 8);
  // An enemy hitter first takes the truck to 1 hp: the earlier credit must not survive the finish.
  damageProp(match, index, def.hp - 1, enemy.id);
  assert.equal(match.propHp.get(index), 1);
  // Everyone stands in the blast: the shooter at its flank, the enemy low beside it, the
  // teammate on the far flank.
  const px = -spot.dz;
  const pz = spot.dx;
  place(shooter, prop.x + spot.dx * 2.4, prop.y, prop.z + spot.dz * 2.4);
  place(enemy, prop.x + spot.dx * 2.4 + px * 2.4, prop.y, prop.z + spot.dz * 2.4 + pz * 2.4);
  enemy.state.health = 10;
  place(teammate, prop.x - spot.dx * 2.4 - px * 2.4, prop.y, prop.z - spot.dz * 2.4 - pz * 2.4);
  const at = match.events.length;
  damageProp(match, index, 999, shooter.id);
  const evs = match.events.slice(at);
  const blown = evs.find((e) => e.type === 'propblown');
  assert.ok(blown, 'the prop went up');
  assert.equal(blown.by, shooter.id, 'the finishing shooter is credited, not the earlier hitter');
  // Revive (6.4, PROTOCOL 34, Classic): the lethal blast DOWNs the enemy at DOWNED_HEALTH; the
  // drop is credited to the finishing shooter, not the earlier hitter.
  const down = evs.find((e) => e.type === 'down');
  assert.ok(down, 'the blast downed the enemy beside it');
  assert.equal(down.id, enemy.id);
  assert.equal(down.by, shooter.id, 'the drop is the finishing shooter\'s, not the earlier hitter\'s');
  assert.equal(enemy.state.downed, true);
  assert.equal(enemy.state.alive, true, 'a drop is not a death');
  assert.equal(enemy.state.health, DOWNED_HEALTH);
  // A second lethal hit finishes the downed enemy: the kill is the finisher's, cause prop.
  const at2 = match.events.length;
  applyDamage(match, enemy, shooter.id, 999, 'prop', ZONE.NONE, enemy.state.x, enemy.state.y + 1, enemy.state.z, shooter.state.x, shooter.state.y + 1.6, shooter.state.z);
  const kill = match.events.slice(at2).find((e) => e.type === 'kill');
  assert.ok(kill, 'the finishing hit eliminated the downed enemy');
  assert.equal(kill.victim, enemy.id);
  assert.equal(kill.killer, shooter.id);
  assert.equal(kill.cause, CAUSE_IDS.indexOf('prop'));
  assert.equal(teammate.state.health, 100, 'a teammate of the shooter takes no prop blast at all');
  assert.equal(teammate.state.alive, true);
  assert.ok(shooter.state.health < 100, 'the shooter is not spared their own blast (as with a frag)');
  assert.equal(shooter.score.kills, 1, 'the finisher\'s kill is scored');
  assert.equal(enemy.score.kills, 0, 'the earlier hitter gets no credit for the finisher\'s blast');
});

test('F3: no score is credited for a same-team kill, however the damage arrives', () => {
  const h = live4();
  const match = h.match;
  const players = h.clients.map((c) => h.player(c));
  const alpha = players.filter((p) => p.state.team === TEAM.ALPHA);
  assert.ok(alpha.length >= 2);
  const [shooter, teammate] = alpha;
  place(shooter, 0, 0, 0);
  place(teammate, 1, 0, 0);
  const at = match.events.length;
  applyDamage(match, teammate, shooter.id, 999, 'prop', ZONE.NONE, teammate.state.x, 1, teammate.state.z, shooter.state.x, 1, shooter.state.z);
  const evs = match.events.slice(at);
  assert.ok(evs.some((e) => e.type === 'down' && e.id === teammate.id), 'the blast dropped the teammate');
  // Revive (6.4, PROTOCOL 34): the health still went (applyDamage is not the gate for the blast),
  // but in Classic a lethal hit on a standing player now DOWNs at DOWNED_HEALTH instead.
  assert.equal(teammate.state.downed, true, 'the health still went (applyDamage is not the gate for the blast): dropped, not eliminated');
  assert.equal(teammate.state.health, DOWNED_HEALTH);
  assert.equal(teammate.state.alive, true, 'a drop is not a death');
  assert.equal(shooter.score.kills, 0, 'but no kill is scored on a teammate');
  // A second lethal hit finishes the downed teammate: the death stands, scored to nobody.
  const at2 = match.events.length;
  applyDamage(match, teammate, shooter.id, 999, 'prop', ZONE.NONE, teammate.state.x, teammate.state.y + 1, teammate.state.z, shooter.state.x, shooter.state.y + 1.6, shooter.state.z);
  const fin = match.events.slice(at2);
  assert.equal(teammate.state.alive, false, 'the finishing hit eliminated the downed teammate');
  assert.equal(shooter.score.kills, 0, 'and still no kill is scored on a teammate');
  const kill = fin.find((e) => e.type === 'kill');
  assert.ok(kill);
  assert.equal(kill.killer, 0, 'and the kill is nobody\'s');
});
