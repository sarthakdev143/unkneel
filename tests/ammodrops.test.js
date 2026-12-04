// An ammo drop event becomes a box in the world, and the live list on the match
// stays in step with it, including while the app is still loading.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EV, createEventBus } from '../shared/events.js';
import { createAmmoDrops } from '../client/src/entities/ammodrops.js';
import { createServerEvents } from '../client/src/game/serverEvents.js';

test('an ammo event becomes a box, and a take or an end removes it', () => {
  const events = createEventBus();
  const seen = [];
  events.on(EV.AMMO_DROP, (e) => seen.push({ ...e }));
  const resupply = [];
  events.on(EV.RESUPPLY, (e) => resupply.push({ ...e }));
  const popups = [];
  events.on(EV.SCORE_POPUP, (e) => popups.push({ ...e }));
  const match = { ammoDrops: [] };
  const g = { ctx: {}, events, match, you: 3 };
  const se = createServerEvents(g);
  const snap = { tick: 1, time: 0 };

  se.handle({ type: 'ammo', id: 7, x: 1.25, y: 0.12, z: -3.5 }, snap, false);
  assert.deepEqual(seen[0], { action: 'spawn', id: 7, x: 1.25, y: 0.12, z: -3.5 });
  assert.equal(match.ammoDrops.length, 1, 'a box that arrives while loading is remembered for match start');

  const drops = createAmmoDrops();
  drops.spawn(seen[0]);
  drops.update(0.016);
  assert.equal(drops.object.children[0].count, 1, 'the box is drawn');

  se.handle({ type: 'ammotake', id: 7, by: 3, slot: 0, rounds: 30 }, snap, true);
  assert.equal(match.ammoDrops.length, 0, 'a taken box is forgotten, so match start does not put it back');
  assert.equal(seen[1].action, 'take');
  assert.deepEqual(resupply[0], { local: true, slot: 0, rounds: 30 }, 'the local collector is told what it gained');
  assert.deepEqual(popups[0], { points: 0, label: '+30 AMMO', medals: [] }, 'and sees it as a popup row');
  drops.remove(seen[1].id);
  drops.update(0.016);
  assert.equal(drops.object.children[0].count, 0);

  se.handle({ type: 'ammo', id: 8, x: 0, y: 0.1, z: 0 }, snap, true);
  drops.spawn(seen.at(-1));
  drops.update(0.016);
  assert.equal(drops.object.children[0].count, 1);
  se.handle({ type: 'ammotake', id: 8, by: 9, slot: 1, rounds: 12 }, snap, true);
  assert.equal(resupply.length, 1, 'someone else taking one is not a local resupply');
  assert.equal(popups.length, 1, 'nor a popup');
  se.handle({ type: 'ammoend', id: 8 }, snap, true);
  assert.equal(seen.at(-1).action, 'end');
  drops.remove(seen.at(-1).id);
  drops.update(0.016);
  assert.equal(drops.object.children[0].count, 0);
});

test('the box list is capped and the oldest is dropped', () => {
  const drops = createAmmoDrops();
  for (let i = 1; i <= 20; i++) drops.spawn({ id: i, x: i, y: 0.1, z: 0 });
  drops.update(0.016);
  assert.equal(drops.object.children[0].count, 16);
  drops.clear();
  drops.update(0.016);
  assert.equal(drops.object.children[0].count, 0);
  assert.equal(drops.object.visible, false);
});
