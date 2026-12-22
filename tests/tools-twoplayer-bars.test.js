// tools/lib/twoplayerBars.mjs: the bars the two-browser check asserts (tools/twoplayer.mjs,
// CRITIQUE 2.21). Pure so the old weak bars (one kill each, an unasserted killfeed, one visible
// remote of many) fail without a browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { match2Verdict, lateJoinVerdict, MATCH2_KILLS } from '../tools/lib/twoplayerBars.mjs';

test('match 2: the old one-kill-each bar and an unasserted killfeed fail', () => {
  assert.equal(match2Verdict({ killsA: 1, killsB: 1, feeds: ['A KILLED B', 'A KILLED B'] }).ok, false);
  assert.equal(match2Verdict({ killsA: 2, killsB: 1, feeds: ['A KILLED B', 'A KILLED B'] }).ok, false, 'client B behind');
  assert.equal(match2Verdict({ killsA: 2, killsB: 2, feeds: ['', ''] }).ok, false, 'no kill shown');
  assert.equal(match2Verdict({ killsA: 2, killsB: 2, feeds: ['A KILLED B', ''] }).ok, false, 'one feed empty');
});

test('match 2: two kills on both clients with a kill shown in each feed passes', () => {
  const v = match2Verdict({ killsA: MATCH2_KILLS, killsB: MATCH2_KILLS, feeds: ['ALPHA BRAVO', 'CHARLIE DELTA'] });
  assert.equal(v.ok, true, v.why);
  assert.equal(match2Verdict({ killsA: 3, killsB: 3, feeds: ['A B', 'C D'] }).ok, true);
});

test('late join: seeing one of several remotes fails; seeing the whole roster passes', () => {
  assert.equal(lateJoinVerdict({ seen: 1, expected: 6 }).ok, false);
  assert.equal(lateJoinVerdict({ seen: 5, expected: 6 }).ok, false);
  assert.equal(lateJoinVerdict({ seen: 6, expected: 6 }).ok, true);
  assert.equal(lateJoinVerdict({ seen: 0, expected: 0 }).ok, false);
});
