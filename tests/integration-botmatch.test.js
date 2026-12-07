// Integration: the real bots module playing a real match on the test range,
// in process on a synthetic clock. Sixty simulated seconds must produce
// kills, no exception and no NaN. Skips while server/bots/index.js is absent
// or any part of the simulation is a placeholder.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../server/testkit.js';
import { initMaps } from '../shared/maps/index.js';
import { simStatus } from '../shared/simStatus.js';
import { PHASE, BUTTON, PREROUND_MS, TICK_MS, MAX_PLAYERS } from '../shared/constants.js';
import { PLAYER_STATE_FIELDS } from '../shared/playerState.js';
import { CAUSE_IDS, WEAPON_IDS } from '../shared/weapons.js';

let bots = null;
let botsError = '';
try {
  bots = await import('../server/bots/index.js');
} catch (err) {
  botsError = String((err && err.message) || err).split('\n')[0];
}
const status = simStatus();
const skip = !bots
  ? `server/bots/index.js not present yet (${botsError})`
  : !status.all ? `shared/sim placeholders: ${status.placeholders.join(', ')}` : false;

before(async () => {
  await initMaps({ build: true });
});

function assertFiniteStates(match, when) {
  for (const p of match.players.values()) {
    if (!p.hasEntity) continue;
    for (const [name, kind] of PLAYER_STATE_FIELDS) {
      const v = p.state[name];
      if (kind === 'n') assert.ok(Number.isFinite(v), `state.${name} of player ${p.id} (${p.room.name}) is ${v} ${when}`);
      else if (kind === 'n2') assert.ok(Number.isFinite(v[0]) && Number.isFinite(v[1]), `state.${name} of player ${p.id} is not finite ${when}`);
    }
    const b = match.mapDef.bounds;
    assert.ok(p.state.x >= b.min[0] - 1 && p.state.x <= b.max[0] + 1 && p.state.z >= b.min[2] - 1 && p.state.z <= b.max[2] + 1, `player ${p.id} is inside the map ${when}`);
  }
}

for (const mode of ['tdm', 'ffa']) {
  test(`real bots play 60 simulated seconds of ${mode.toUpperCase()} on testrange: kills, no exception, no NaN`, { skip }, (t) => {
    const h = createHarness({ humans: 1, bots, settings: { mode, botCount: 7, botDifficulty: 'regular' } });
    const [me] = h.clients;
    const match = h.match;
    assert.equal(match.players.size, 8);
    const names = h.room.getState().players.filter((p) => p.isBot).map((p) => p.name);
    assert.ok(names.every((n) => bots.BOT_NAMES.includes(n)), `bots carry callsigns of the bots module (${names.join(', ')})`);
    // Any error inside the match or a brain fails the test instead of being logged.
    const errors = [];
    h.room.logError = (message, err) => errors.push(`${message}: ${(err && err.stack) || err}`);
    let brainFailures = 0;
    const brainFailed = match.brainFailed.bind(match);
    match.brainFailed = (p, err) => {
      brainFailures++;
      errors.push(`brain ${p.id}: ${(err && err.stack) || err}`);
      brainFailed(p, err);
    };

    const started = performance.now();
    let worst = 0;
    for (let second = 0; second < 60; second++) {
      // The human strolls about and fires now and then, like the client's botplay script.
      me.buttons = second % 5 < 3 ? BUTTON.FORWARD | (second % 2 ? BUTTON.FIRE : 0) : BUTTON.LEFT;
      me.yaw = Math.round((((second * 0.9) % 6.2) - 3.1) * 1e5) / 1e5;
      for (let i = 0; i < 60; i++) {
        const t0 = performance.now();
        h.tick();
        worst = Math.max(worst, performance.now() - t0);
      }
      assertFiniteStates(match, `after ${second + 1} s`);
      assert.deepEqual(errors, [], 'no exception in the match loop or a brain');
    }
    const wall = performance.now() - started;

    assert.equal(match.phase, PHASE.LIVE, `the match is live after ${PREROUND_MS / 1000} s of pre-round`);
    assert.equal(brainFailures, 0);
    assert.equal(match.players.size, 8, 'nobody was lost');
    const kills = me.events.filter((e) => e.type === 'kill');
    const fires = me.events.filter((e) => e.type === 'fire');
    const byBots = kills.filter((e) => e.killer !== 0 && e.killer !== me.id && e.killer !== e.victim);
    assert.ok(fires.length > 20, `the bots use their weapons (${fires.length} shots)`);
    assert.ok(kills.length >= 1, `at least one kill in a minute (${kills.length})`);
    assert.ok(byBots.length >= 1, `at least one of them by a bot (${byBots.length})`);
    for (const k of kills) {
      assert.ok(CAUSE_IDS[k.cause], 'a known kill cause');
      assert.ok(Number.isFinite(k.dist) && Number.isFinite(k.x) && Number.isFinite(k.dx));
    }
    for (const f of fires) assert.ok(WEAPON_IDS[f.w] && f.ends.every(Number.isFinite), 'fire events are well-formed');
    // The scoreboard adds up with the event stream.
    const credited = kills.filter((e) => e.killer !== 0 && e.killer !== e.victim).length;
    const rows = match.getInfo().scores;
    assert.equal(rows.reduce((n, r) => n + r.kills, 0), credited);
    assert.equal(rows.reduce((n, r) => n + r.deaths, 0), kills.length);
    // The score a side holds counts the rounds it has won (6.8): the kills are the score of the
    // round in play, and the rounds won are what the header shows.
    const roundScore = [...match.players.values()].reduce((n, p) => n + (p.roundScore || 0), 0);
    assert.equal(roundScore, credited, 'the kills are the score of the round in play');
    if (mode === 'tdm') {
      const won = [...match.players.values()].reduce((n, p) => n + (p.roundsWon || 0), 0);
      assert.equal(match.teamScores[0] + match.teamScores[1], won, 'the side\'s score counts the rounds won');
    } else {
      assert.equal(match.teamScores[0], Math.max(...rows.map((r) => r.score)), 'the header carries the leader\'s rounds won');
    }
    assert.ok(me.snapshots > 1700, `snapshots kept flowing (${me.snapshots})`);
    assert.ok(me.seq - me.ack <= 3, 'and the human stayed in sync');
    assert.ok(match.players.size <= MAX_PLAYERS);

    const ticks = Math.round(60000 / TICK_MS);
    t.diagnostic(`${mode}: ${kills.length} kills (${byBots.length} by bots), ${fires.length} shots; ${(wall / ticks).toFixed(3)} ms per tick with 7 real bots (worst ${worst.toFixed(1)} ms), ${Math.round(wall)} ms wall for 60 s`);
  });
}
