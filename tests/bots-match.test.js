// Real bots in the real server Match on the test range, through the bots'
// own measurement harness (server/bots/dev/harness.js): two simulated minutes
// a run, on a synthetic clock. They fight, nobody gets stuck, no trigger is
// pressed without line of sight, the difficulties shoot differently, and the
// brains stay inside their time budget. Skips while server/match.js is absent
// or the simulation has placeholders.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { initMaps, loadMap } from '../shared/maps/index.js';
import { simStatus } from '../shared/simStatus.js';

let runMatch = null;
let why = '';
try {
  await import('../server/match.js');
  ({ runMatch } = await import('../server/bots/dev/harness.js'));
} catch (err) {
  why = `server/match.js not usable yet (${String((err && err.message) || err).split('\n')[0]})`;
}
const status = simStatus();
const skip = !runMatch ? why : !status.all ? `shared/sim placeholders: ${status.placeholders.join(', ')}` : false;

let mapDef;
/** @type {Record<string, any>} */
const runs = {};

before(async () => {
  await initMaps({ build: true });
  mapDef = await loadMap('testrange');
});

async function run(key, opts) {
  if (!runs[key]) runs[key] = (await runMatch({ mapDef, mode: 'tdm', difficulty: 'regular', bots: 8, minutes: 2, seed: 1, ...opts })).result;
  return runs[key];
}

function assertHealthy(r, label) {
  assert.deepEqual(r.errors, [], `${label}: no brain threw`);
  assert.equal(r.faults, 0, `${label}: no brain swallowed an internal error`);
  assert.equal(r.fireBlind, 0, `${label}: no trigger tick without canSee`);
  assert.equal(r.stuckLongestSeconds, 0, `${label}: no bot walked a route without getting a metre in five seconds`);
  assert.equal(r.suicides, 0, `${label}: nobody blew itself up`);
  assert.ok(r.kills > 0, `${label}: there were kills (${r.kills})`);
  assert.ok(r.shots > 100, `${label}: there was shooting (${r.shots} shots)`);
  assert.ok(r.thinkUsPerBotTick < 300, `${label}: think time ${r.thinkUsPerBotTick} us per bot per tick`);
  assert.ok(r.planner && r.planner.solved > 20, `${label}: routes were planned (${r.planner && r.planner.solved})`);
  assert.ok(r.planner.failed <= r.planner.solved * 0.05, `${label}: few route requests failed (${r.planner.failed} of ${r.planner.solved})`);
}

test('eight regular bots, team deathmatch: a healthy two minutes', { skip }, async () => {
  const r = await run('tdm', { coldNav: true });
  assertHealthy(r, 'TDM');
  assert.ok(r.navReadyTick > 0, 'the nav grid was built during the match, by the brains, a slice a tick');
  assert.ok(r.accuracy > 3 && r.accuracy < 40, `nobody is an aimbot and nobody shoots at the sky (${r.accuracy} %)`);
  assert.ok(r.killsPerMinute > 2 && r.killsPerMinute < 30, `a believable pace (${r.killsPerMinute} kills a minute)`);
  const shooters = r.perBot.filter((bot) => bot.shots > 0).length;
  assert.ok(shooters >= 6, `nearly every bot got into a fight (${shooters} of 8 fired)`);
  // Every weapon class in the roster got used.
  assert.ok(Object.keys(r.weapons).length >= 5, `weapons fired: ${Object.keys(r.weapons).join(', ')}`);
});

test('eight regular bots, free-for-all: a healthy two minutes', { skip }, async () => {
  const r = await run('ffa', { mode: 'ffa', seed: 2 });
  assertHealthy(r, 'FFA');
});

test('difficulties feel different: recruits miss more than veterans, and kill more slowly', { skip }, async () => {
  const recruit = await run('recruit', { difficulty: 'recruit', seed: 3 });
  const veteran = await run('veteran', { difficulty: 'veteran', seed: 3 });
  assertHealthy(recruit, 'recruit');
  assertHealthy(veteran, 'veteran');
  assert.ok(recruit.accuracy < veteran.accuracy * 0.7, `recruit ${recruit.accuracy} % against veteran ${veteran.accuracy} %`);
  assert.ok(recruit.accuracy < 16, `recruits are poor shots (${recruit.accuracy} %)`);
  assert.ok(veteran.accuracy > 14 && veteran.accuracy < 45, `veterans are good, not perfect (${veteran.accuracy} %)`);
  assert.ok(recruit.killsPerMinute < veteran.killsPerMinute, `recruits ${recruit.killsPerMinute}, veterans ${veteran.killsPerMinute} kills a minute`);
});

test('twelve bots (a full room) stay inside the time budget', { skip }, async () => {
  const r = await run('full', { bots: 12, seed: 4, minutes: 1 });
  assertHealthy(r, 'twelve bots');
  // The match step itself: the contract allows 2 ms for twelve players on a mid-range CPU.
  assert.ok(r.tickMsMean < 2, `mean tick ${r.tickMsMean} ms with twelve bots`);
});
