// server/bots/senses.js notice delay (Tier 3.3): the distance term saturates at the
// sightline cap — past 1.5x spot range a figure is a speck however far the map lets it
// be seen from, so recruit delay stops growing with distance² alone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Senses } from '../server/bots/senses.js';
import { getSkill } from '../server/bots/skill.js';

const TARGET = { id: 9, firing: false, vx: 0, vz: 0, crouchT: 0 };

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
