// The owner's pass (2026-12-07). Four things the owner found in a real match:
//   - the board's team number and the players' kills did not add up (Kill Confirmed's team score
//     counts confirms, the K column counts kills, and nothing said so);
//   - the medals were text and nothing else: one stamp, no count, no sound of its own;
//   - two different streaks were called streaks and the player could not tell them apart;
//   - the game never asked for the whole screen.
// These are the pure parts of that pass: what each number counts, and the fullscreen ask.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EV, createEventBus } from '../shared/events.js';
import { streakLine, medalGroup, reelPlan, MEDAL_GROUPS } from '../shared/medals.js';
import { boardColumns } from '../client/src/ui/shell/reportModel.js';
import { MODE_IDS } from '../shared/constants.js';
import {
  canFullscreen, isFullscreen, setFullscreen, wireFullscreen,
} from '../client/src/core/fullscreen.js';

test('a life streak says what it counts, in words', () => {
  assert.equal(streakLine(0), '', 'no streak, no line');
  assert.equal(streakLine(1), '', 'one kill is not a streak');
  assert.equal(streakLine(5), '5 KILLS WITHOUT DYING');
  assert.equal(streakLine(12), '12 KILLS WITHOUT DYING');
  assert.equal(streakLine(25), '25 KILLS WITHOUT DYING');
});

test('the two streaks are told apart, and only those two', () => {
  assert.equal(MEDAL_GROUPS.length, 2, 'the game counts two streaks');
  for (const id of ['double_kill', 'triple_kill', 'quad_kill', 'massacre']) {
    assert.equal(medalGroup(id), 'in-a-row', `${id} counts kills in a row`);
  }
  for (const id of ['streak_2', 'streak_5', 'streak_25']) {
    assert.equal(medalGroup(id), 'without-dying', `${id} counts kills in one life`);
  }
  assert.equal(medalGroup('headshot'), '', 'a single kill is neither streak');
  assert.equal(medalGroup('lonkshot'), '');
});

test('the reel says what the two streaks count, and leaves the other medals alone', () => {
  const plan = reelPlan({ headshot: 3, double_kill: 7, streak_5: 2 });
  const by = Object.fromEntries(plan.map((p) => [p.id, p]));
  assert.equal(by.headshot.desc, '', 'a headshot needs no explanation');
  assert.equal(by.headshot.group, '');
  assert.match(by.double_kill.desc, /within 4 s/, 'the row of kills says its window');
  assert.equal(by.double_kill.group, 'in-a-row');
  assert.match(by.streak_5.desc, /without dying/, 'the ladder says what it counts');
  assert.equal(by.streak_5.group, 'without-dying');
  assert.equal(by.streak_5.count, 2, 'how many times it was earned');
});

test('the board says which number is the team score: the columns every mode has', () => {
  const tdm = boardColumns(false, 'tdm').map(([, long]) => long);
  assert.ok(tdm.includes('Kills'), 'the kills have a column of their own');
  assert.deepEqual(tdm, ['Kills', 'Deaths', 'Assists', 'Damage dealt', 'Score']);
  // The confirms are gone with their mode: no mode has that column now.
  for (const mode of MODE_IDS) assert.ok(!boardColumns(false, mode).map(([, long]) => long).includes('Confirms'), `${mode}: no confirms column`);
});

// No fullscreen key of its own any more (2026-12-10): the bound `fullscreen` action (INPUT_ACTION,
// default unbound) drives the toggle, so F stays the tactical. Typing guards live in core/input.

test('a browser that cannot go fullscreen is never asked', () => {
  assert.equal(canFullscreen({ documentElement: {} }), false);
  assert.equal(canFullscreen(null), false);
  assert.equal(isFullscreen({}), false);
});

/** A document that answers the fullscreen ask the way a browser does. */
function fakeDoc() {
  const doc = {
    documentElement: {
      requestFullscreen: async () => {
        doc.asked++;
        doc.fullscreenElement = doc.documentElement;
      },
    },
    exitFullscreen: async () => {
        doc.fullscreenElement = null;
      },
    addEventListener() {},
    removeEventListener() {},
    activeElement: null,
    asked: 0,
  };
  return doc;
}

test('asking for fullscreen asks the browser, and a refusal is not an error', async () => {
  const doc = fakeDoc();
  assert.equal(await setFullscreen(true, doc), true);
  assert.equal(doc.asked, 1);
  assert.equal(await setFullscreen(false, doc), false);
  const refused = { documentElement: { requestFullscreen: async () => { throw new Error('no gesture'); } } };
  assert.equal(await setFullscreen(true, refused), false, 'the browser said no; the page stays as it is');
});

test('the game asks for the whole screen when a match starts, and the fullscreen action toggles it', async () => {
  const events = createEventBus();
  const doc = fakeDoc();
  const settings = { get: (k) => (k === 'fullscreen' ? true : undefined) };
  const fs = wireFullscreen({ events, settings, doc });
  assert.ok(fs.can(), 'this browser can');
  events.emit(EV.UI_QUICK_PLAY, {});
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(doc.asked, 1, 'the match start asked for the screen');
  assert.equal(fs.isOn(), true);
  events.emit(EV.UI_START_MATCH, {});
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(doc.asked, 1, 'a second match start does not ask again while it is already fullscreen');
  events.emit(EV.INPUT_ACTION, { action: 'fullscreen', down: true });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(fs.isOn(), false, 'a fullscreen action press toggles it back off');
  events.emit(EV.INPUT_ACTION, { action: 'fullscreen', down: false });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(fs.isOn(), false, 'a release does nothing');
  fs.dispose();
});

test('a match going live without fullscreen says to bind Fullscreen, naming no key', async () => {
  const events = createEventBus();
  const doc = fakeDoc();
  const toasts = [];
  events.on(EV.TOAST, (p) => toasts.push(p));
  const fs = wireFullscreen({ events, settings: { get: () => true }, doc });
  events.emit(EV.APP_STATE, { state: 'live' });
  assert.deepEqual(toasts.map((t) => t.text), ['Fullscreen is off — bind Fullscreen in Controls or allow auto-fullscreen']);
  events.emit(EV.APP_STATE, { state: 'live' });
  assert.equal(toasts.length, 1, 'said once');
  fs.dispose();
});

test('the automatic ask is off when the player turned it off', async () => {
  const events = createEventBus();
  const doc = fakeDoc();
  const settings = { get: (k) => (k === 'fullscreen' ? false : undefined) };
  const fs = wireFullscreen({ events, settings, doc });
  events.emit(EV.UI_QUICK_PLAY, {});
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(doc.asked, 0, 'the player said no to it');
  fs.dispose();
});
