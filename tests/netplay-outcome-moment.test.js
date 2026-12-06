// The outcome moment (CONTRACT 7.5 "The outcome moment"): the card every player sees when the match ends,
// over the frozen battlefield. game/killcam.js fed a match and its end (session.onMatchEnd -> matchEnd):
// the client that holds the Play of the Match plays that, every other client gets the outcome moment - the
// card (the outcome's word, the score, the MVP) and the Debrief after it.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { EV, createEventBus } from '../shared/events.js';
import { createKillcam, FINALE } from '../client/src/game/killcam.js';
import { outcomeCard, scoreLine, mvpLine, CARD_LABEL } from '../client/src/game/outcomeMoment.js';
import { debriefScore } from '../client/src/ui/shell/model.js';
import { BUTTON } from '../shared/constants.js';
import { initMaps, loadMap } from '../shared/maps/index.js';
import { createWorld } from '../shared/sim/world.js';

let world = null;
before(async () => {
  await initMaps({ build: true });
  world = createWorld(await loadMap('testrange'));
});

const YOU = 1;
const NAMES = { 1: 'Vasquez', 5: 'Brandt', 7: 'Marlow', 8: 'Okoro' };

function stub({ panel = null, offline = false, mode = 'tdm' } = {}) {
  const events = createEventBus();
  const ends = [];
  events.on(EV.MATCH_END, (p) => ends.push({ ...p }));
  const g = {
    ctx: { settings: { get: (k) => (k === 'fov' ? 90 : undefined) }, world, engine: null, shell: { getPanel: () => panel } },
    events, you: YOU, offline, match: {}, localDead: false,
    room: { settings: { mode }, players: Object.keys(NAMES).map(Number).map((id) => ({ id, name: NAMES[id], team: id === YOU ? 1 : 2, isBot: id !== YOU, camo: 'stock' })) },
    getPlayerName: (id) => NAMES[id] || '',
    scopeZoom: { zoomFor: (def) => def.adsZoom },
    buttonsNow: 0, buttonSteps: 0,
  };
  const kc = createKillcam(g);
  return { g, kc, events, ends };
}

/** A finished team match: CROWN 13 - 9 UNBOWED, the local player the match's best. */
const RESULT = {
  mode: 'tdm', reason: 'score', draw: false, winnerTeam: 1, winnerId: 0, teamScores: [13, 9],
  rows: [
    { id: 1, name: 'Vasquez', team: 1, kills: 8, deaths: 4, score: 800 },
    { id: 5, name: 'Brandt', team: 1, kills: 5, deaths: 6, score: 500 },
    { id: 7, name: 'Marlow', team: 2, kills: 6, deaths: 5, score: 600 },
  ],
  mvpId: 1,
};

/** End the match: the killcam holds the Debrief and lets it go when the moment is over. */
function end(s, result = RESULT, outcome = 'victory') {
  const plays = s.kc.matchEnd(result, () => s.events.emit(EV.MATCH_END, { result, outcome }), outcome);
  return plays;
}

test('the match ends for a player who does not hold the Play of the Match: the card is up, the Debrief waits, then MATCH_END once', () => {
  const s = stub();
  assert.equal(end(s), true, 'the Debrief waits for the moment');
  assert.equal(s.ends.length, 0, 'MATCH_END has not come yet');
  assert.equal(s.kc.hud.kind, 'finale');
  assert.equal(s.kc.hud.active, true);
  assert.equal(s.kc.hud.outcome, 'victory');
  assert.equal(s.kc.hud.cardLabel, CARD_LABEL);
  assert.equal(s.kc.hud.cardName, 'CROWN 13 — 9 UNBOWED');
  assert.equal(s.kc.hud.cardWords, 'MVP · Vasquez · 8 KILLS');
  assert.equal(s.kc.finaleActive(), true, 'the camera flies the map own flight for it');
  assert.equal(s.kc.holdsEnd(), true, 'MATCH_END waits for it');
  let frames = 0;
  while (s.ends.length === 0 && frames < 60 * 30) {
    s.kc.update(1 / 60);
    frames += 1;
  }
  assert.equal(s.ends.length, 1, 'MATCH_END came once');
  assert.equal(s.ends[0].outcome, 'victory');
  assert.ok(frames >= Math.round(FINALE.BEAT * 60), 'the card was up for its beat (' + frames + ' frames)');
  assert.ok(frames <= Math.round(FINALE.BEAT * 60) + 3, 'and no longer (' + frames + ' frames)');
  assert.equal(s.kc.hud.active, false, 'the card is gone');
});

test('the card is the Debrief own score line, and says the match best', () => {
  assert.equal(scoreLine(RESULT, YOU), debriefScore(RESULT, YOU).text);
  const ffa = { ...RESULT, mode: 'ffa', teamScores: [0, 0] };
  assert.equal(scoreLine(ffa, YOU), debriefScore(ffa, YOU).text);
  assert.equal(scoreLine(ffa, YOU), '1st of 3');
  assert.equal(scoreLine(ffa, 7), '2nd of 3');
  assert.equal(mvpLine(RESULT), 'MVP · Vasquez · 8 KILLS');
  assert.equal(mvpLine({ ...RESULT, rows: [{ id: 1, name: 'Vasquez', kills: 1 }] }), 'MVP · Vasquez · 1 KILL');
  assert.equal(outcomeCard(RESULT, YOU).name, scoreLine(RESULT, YOU));
});

test('a fresh jump press skips the moment (a key held down is no press)', () => {
  const s = stub();
  end(s);
  for (let i = 0; i < 60; i++) s.kc.update(1 / 60);
  assert.equal(s.ends.length, 0, 'the card is still up');
  s.g.buttonsNow = 0;
  s.g.buttonSteps = 1;
  s.kc.update(1 / 60);
  s.g.buttonsNow = BUTTON.JUMP;
  s.g.buttonSteps = 2;
  s.kc.update(1 / 60);
  assert.equal(s.ends.length, 1, 'the moment was skipped');
});

test('a panel up at the end (the Pause): the Debrief comes at once, no moment', () => {
  const s = stub({ panel: 'pause' });
  assert.equal(end(s), false);
  assert.equal(s.ends.length, 1);
  assert.equal(s.kc.hud.kind, 'killcam');
});

test('the training range (offline): no moment', () => {
  const s = stub({ offline: true });
  assert.equal(end(s), false);
  assert.equal(s.ends.length, 1);
});
