// server/bots/senses.js notice delay (Tier 3.3): the distance term saturates at the
// sightline cap — past 1.5x spot range a figure is a speck however far the map lets it
// be seen from, so recruit delay stops growing with distance² alone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Senses } from '../server/bots/senses.js';
import { Bot } from '../server/bots/brain.js';
import { getSkill } from '../server/bots/skill.js';

const TARGET = { id: 9, firing: false, vx: 0, vz: 0, crouchT: 0 };

/** A fake match for Senses: id 2 is an enemy, every other id a team-mate; in view with a clear line unless canSee says no. */
function fakeSensesApi(views) {
  return {
    players: () => views,
    isEnemy: (_a, b) => b === 2,
    canSee: () => true,
    heard: () => [],
    random: () => 0.5,
  };
}

test('notice delay: distance saturates at the cap, reaction still scales below it', () => {
  const recruit = new Senses({}, 1, getSkill('recruit'));
  const at = (flat) => recruit._noticeDelay(TARGET, flat, 1, 0);
  assert.ok(at(36) > at(12), 'delay still grows with distance inside the cap (spotRange 24)');
  assert.equal(at(72), at(36), 'past 1.5x spot range the delay no longer grows (72 m == 36 m)');
  assert.equal(at(200), at(36), '...however far the sightline runs');
  const veteran = new Senses({}, 1, getSkill('veteran'));
  assert.equal(veteran._noticeDelay(TARGET, 126, 1, 0), veteran._noticeDelay(TARGET, 63, 1, 0), 'the cap follows each tier spot range (42 m)');
  assert.ok(at(36) < 3.2, 'the saturated recruit delay sits under NOTICE_MAX');
});

test('team-mates: last seen in the cone with a clear line (staggered, no awareness) and remembered at that spot', () => {
  const mate = { id: 3, team: 1, alive: true, downed: false, x: 0, y: 0, z: -6, vx: 0, vz: 0, crouchT: 0 };
  const api = fakeSensesApi([mate]);
  const sense = new Senses(api, 1, getSkill('regular'));
  assert.equal(sense.allyMemoryMs, getSkill('regular').memory * 1000);
  const me = { x: 0, y: 0, z: 0, crouchT: 0 };
  // yaw 0 faces -z: the mate ahead at 6 m, tick 0 tests id 3 ((3 + 0) % 3 === 0).
  sense.update(me, 1000, 0, 0, 0, false, 0);
  assert.equal(sense.allySeenAt[3], 1000);
  assert.deepEqual([sense.allyX[3], sense.allyY[3], sense.allyZ[3]], [0, 0, -6]);
  assert.equal(sense.allyDowned[3], 0);
  assert.equal(sense.allies, 1, 'the living team-mate is counted, not engaged');
  // Seen downed: the remembered state follows the sight.
  mate.downed = true;
  mate.z = -8;
  sense.update(me, 1048, 3, 0, 0, false, 0);
  assert.equal(sense.allySeenAt[3], 1048);
  assert.equal(sense.allyZ[3], -8);
  assert.equal(sense.allyDowned[3], 1);
  // Moved out of the cone: the memory keeps the last-seen spot, not the live one.
  mate.x = 20;
  mate.z = 20;
  sense.update(me, 1096, 6, 0, 0, false, 0);
  assert.equal(sense.allySeenAt[3], 1048);
  assert.deepEqual([sense.allyX[3], sense.allyZ[3]], [0, -8]);
  // Flashed, or no clear line: not seen either.
  mate.x = 0;
  mate.z = -6;
  sense.update(me, 1144, 9, 0, 0, true, 0);
  api.canSee = () => false;
  sense.update(me, 1192, 12, 0, 0, false, 0);
  assert.equal(sense.allySeenAt[3], 1048, 'no memory update without sight');
  api.canSee = () => true;
  // A dead team-mate is forgotten.
  mate.alive = false;
  sense.update(me, 1240, 15, 0, 0, false, 0);
  assert.equal(sense.allySeenAt[3], 0);
  assert.equal(sense.allies, 0);
  // reset() forgets it too.
  mate.alive = true;
  sense.update(me, 1288, 18, 0, 0, false, 0);
  assert.ok(sense.allySeenAt[3] > 0);
  sense.allyDowned[3] = 1;
  sense.reset();
  assert.equal(sense.allySeenAt[3], 0);
  assert.equal(sense.allyDowned[3], 0);
  assert.equal(sense.allies, 0);
});

test('down/revived/kill events update a brain\'s ally memory (team-mates only, never a throw)', () => {
  const sense = new Senses(fakeSensesApi([]), 1, getSkill('regular'));
  sense.allySeenAt[3] = 5000;
  sense.allyDowned[3] = 0;
  const brain = Object.create(Bot.prototype);
  brain.id = 1;
  brain.senses = sense;
  brain.api = { isEnemy: (_a, id) => id === 2 };
  brain.side = null;
  brain.targetId = 0;
  brain.huntId = 0;
  brain.watchId = 0;
  brain.onEvent(/** @type {any} */ ({ type: 'down', id: 3, by: 2, bleedEndsAt: 9000 }));
  assert.equal(sense.allyDowned[3], 1, 'a downed team-mate is marked');
  brain.onEvent(/** @type {any} */ ({ type: 'down', id: 2, by: 1, bleedEndsAt: 9000 }));
  assert.equal(sense.allyDowned[2], 0, 'an enemy going down is not an ally');
  brain.onEvent(/** @type {any} */ ({ type: 'revived', id: 3, by: 1 }));
  assert.equal(sense.allyDowned[3], 0, 'revived clears the mark');
  brain.onEvent(/** @type {any} */ ({ type: 'kill', victim: 3, killer: 2, tick: 2, x: 0, y: 0, z: 0 }));
  assert.equal(sense.allySeenAt[3], 0, 'a dead team-mate is forgotten');
  assert.doesNotThrow(() => brain.onEvent(/** @type {any} */ ({ type: 'kill', victim: 88, killer: 2, tick: 2, x: 0, y: 0, z: 0 })));
  assert.doesNotThrow(() => brain.onEvent(/** @type {any} */ ({ type: 'down', id: 999, by: 2, bleedEndsAt: 1 })));
});
