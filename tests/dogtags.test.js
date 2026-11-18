// A Kill Confirmed tag event becomes a plate, and the live list on the match
// stays in step with it, including while the app is still loading.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EV, createEventBus } from '../shared/events.js';
import { SCORE, TEAM } from '../shared/constants.js';
import { createDogTags } from '../client/src/entities/dogtags.js';
import { createServerEvents } from '../client/src/game/serverEvents.js';

test('a tag event becomes a dog tag, and a take or an end removes it', () => {
  const events = createEventBus();
  const seen = [];
  events.on(EV.DOG_TAG, (e) => seen.push({ ...e }));
  const match = { tags: [] };
  const popups = [];
  events.on(EV.SCORE_POPUP, (e) => popups.push({ ...e }));
  const g = { ctx: {}, events, match, you: 3 };
  const se = createServerEvents(g);
  const snap = { tick: 1, time: 0 };

  se.handle({ type: 'tag', id: 7, x: 1.25, y: 0.55, z: -3.5, team: TEAM.BRAVO }, snap, false);
  assert.deepEqual(seen[0], { action: 'spawn', id: 7, x: 1.25, y: 0.55, z: -3.5, team: TEAM.BRAVO });
  assert.equal(match.tags.length, 1, 'a tag that arrives while loading is remembered for match start');
  assert.equal(match.tags[0].id, 7);

  const plates = createDogTags();
  plates.spawn(seen[0]);
  plates.update(0.016, TEAM.ALPHA);
  assert.equal(plates.object.children[1].count, 1, 'an enemy tag is the hostile plate');
  assert.equal(plates.object.children[0].count, 0);

  se.handle({ type: 'tagtake', id: 7, by: 3, confirm: true }, snap, true);
  assert.equal(popups[0].points, SCORE.CONFIRM, 'a confirm is worth the confirm score, not 1');
  assert.equal(popups[0].label, 'KILL CONFIRMED');
  assert.equal(match.tags.length, 0, 'a taken tag is forgotten, so match start does not put it back');
  assert.equal(seen[1].action, 'take');
  plates.remove(seen[1].id);
  plates.update(0.016, TEAM.ALPHA);
  assert.equal(plates.object.children[1].count, 0);

  se.handle({ type: 'tag', id: 8, x: 0, y: 0.5, z: 0, team: TEAM.ALPHA }, snap, true);
  plates.spawn(seen.at(-1));
  plates.update(0.016, TEAM.ALPHA);
  assert.equal(plates.object.children[0].count, 1, 'a tag of the viewer\'s team is the friendly plate');
  se.handle({ type: 'tagtake', id: 8, by: 3, confirm: false }, snap, true);
  assert.equal(popups[1].points, SCORE.DENY, 'a deny is worth the deny score');
  assert.equal(popups[1].label, 'KILL DENIED');
  assert.equal(match.tags.length, 0);

  se.handle({ type: 'tag', id: 9, x: 1, y: 0.5, z: 1, team: TEAM.BRAVO }, snap, true);
  se.handle({ type: 'tagend', id: 9 }, snap, false);
  assert.equal(seen.at(-1).action, 'end');
  assert.equal(seen.at(-1).id, 9);
  assert.equal(match.tags.length, 0, 'an expired tag is forgotten even while loading');
  plates.dispose();
});
