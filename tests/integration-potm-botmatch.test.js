// Play of the Match on a real match (CONTRACT 7.5 "Play of the Match"): the real bots play the four modes
// (Classic, Deathmatch, Demolition and Stronghold) in process on the synthetic clock, two human clients take the snapshots their sockets get (each its
// own `self`, the others' rows), and each feeds them to its own recorder and tracker, as killcam.record does. At the
// match's end both saw the whole match (their tallies are the server's rows: kills), both
// choose the same moment, and both hold its frames.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../server/testkit.js';
import { initMaps } from '../shared/maps/index.js';
import { simStatus } from '../shared/simStatus.js';
import { S2C, C2S } from '../shared/protocol.js';
import { PHASE, MODE_IDS } from '../shared/constants.js';
import { createRecorder } from '../client/src/game/replayRecorder.js';
import { createPotmTracker } from '../client/src/game/potm.js';

let bots = null;
try {
  bots = await import('../server/bots/index.js');
} catch {
  bots = null;
}
const status = simStatus();
const skip = !bots ? 'server/bots/index.js not present' : !status.all ? `shared/sim placeholders: ${status.placeholders.join(', ')}` : false;

before(async () => {
  await initMaps({ build: true });
});

/** A client's own recorder and tracker, fed what its socket decodes (before the testkit's client reads it). */
function watch(c, h) {
  const rec = createRecorder();
  const potm = createPotmTracker();
  const info = () => new Map((h.room.getState().players || []).map((p) => [p.id, { name: p.name, team: p.team, isBot: !!p.isBot, camo: 'stock' }]));
  const take = c.conn.take;
  c.conn.take = () => {
    const out = take();
    for (const msg of out) {
      if (!msg || msg.t !== S2C.SNAPSHOT) continue;
      if (rec.getLocalId() !== c.id) rec.setLocalId(c.id);
      rec.record(msg.snap);
      potm.observe(msg.snap, rec, info);
    }
    return out;
  };
  return { rec, potm, info };
}

// Graveyard has no Play of the Match by design (M14): AI kills never arrive as kill events,
// there is no human POV to replay, and a co-op room takes no bots — the loop skips it.
for (const mode of MODE_IDS.filter((m) => m !== 'zombies')) {
  test(`${mode}: two clients of a real bot match see the whole match and choose the same moment`, { skip }, () => {
    const h = createHarness({ humans: 2, bots, start: false, settings: { mode, botCount: 6, botDifficulty: 'veteran' } });
    // Watched from the start: the snapshots of the match's LOADING on.
    const watched = h.clients.map((c) => watch(c, h));
    h.clients[0].send(C2S.START_MATCH);
    for (const c of h.clients) c.send(C2S.LOADED);
    h.drain();
    // A minute of play, then its time runs out (the score limits are long).
    h.runUntil(() => h.match.phase === PHASE.LIVE, 30);
    h.run(60);
    // The match's own clock ends it (6.8): the phase's clock is the round's, and in the modes that
    // are not played in rounds it is the match's own.
    h.match.matchEndsAt = h.match.time + 50;
    if (!h.match.mode.rounds) h.match.phaseEndsAt = h.match.matchEndsAt;
    h.runUntil(() => h.clients.every((c) => c.result), 30);
    const picks = h.clients.map((c, i) => {
      const w = watched[i];
      const got = w.potm.finish(c.result, w.rec, w.info);
      return { reason: got.reason, pick: got.pick ? { subject: got.pick.chain.subject, tick: got.pick.chain.tick, score: got.pick.chain.score, from: got.pick.from, to: got.pick.to, frames: got.pick.track.size } : null };
    });
    assert.equal(picks[0].reason, 'potm', `${mode}: the first client's tally is the server's (${JSON.stringify(picks[0])})`);
    assert.deepEqual(picks[1], picks[0], `${mode}: the same moment on both`);
    assert.ok(picks[0].pick.frames > 60, 'its frames are held');
    assert.equal(h.match.phase, PHASE.POST);
  });
}
