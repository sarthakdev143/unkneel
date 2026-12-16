// Profile leaderboards (6.7 "Leaderboards"): a compact Top rated list under the
// Career figures, fetched once from GET /api/leaderboard, your row highlighted,
// and "Be the first legend" while the board holds fewer than ten.
import { canStubCss } from './support/cssStub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EV, createEventBus } from '../shared/events.js';
import { installDom, textOf } from './support/v3dom.js';

const opts = canStubCss ? {} : { skip: 'node:module registerHooks is not available in this Node version' };
const mod = canStubCss
  ? {
      profile: await import('../client/src/ui/shell/panelProfile.js'),
      fixtures: await import('../client/src/ui/shell/dev/fixtures.js'),
    }
  : null;

// Microtasks only: the fake DOM owns setTimeout (its queue runs on dom.flush()).
const tick = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

async function withBoard(entries, fn, { name = 'Vik' } = {}) {
  const dom = installDom();
  const events = createEventBus();
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    return { ok: true, json: async () => ({ board: 'level', entries }) };
  };
  const prof = mod.fixtures.makeProfile({});
  const ctx = { events, portal: null, settings: { get: () => name }, game: { getProfile: () => prof, getAccountConfig: () => ({ google: 'g', support: '' }) } };
  const panel = mod.profile.createProfilePanel(ctx, { closePanel() {}, openPanel() {}, toast() {} });
  dom.doc.body.append(panel.el);
  const q = (sel) => panel.el.querySelector(sel);
  try {
    panel.show();
    await tick();
    await tick();
    await fn({ dom, panel, q, calls, profile: prof });
  } finally {
    globalThis.fetch = realFetch;
    panel.dispose();
    dom.restore();
  }
}

test('leaderRows: your row is highlighted by the server flag, else by your callsign; Guest matches nobody', opts, () => {
  const rows = mod.profile.leaderRows([
    { rank: 1, callsign: 'Ace', level: 12, value: 9000, you: false },
    { rank: 2, callsign: 'vik', level: 9, value: 5000 },
    { rank: 3, callsign: 'Guest', level: 4, value: 1000 },
  ], 'Vik');
  assert.deepEqual(rows.map((r) => r.you), [false, true, false]);
  assert.deepEqual(rows[0], { rank: 1, callsign: 'Ace', level: 12, value: 9000, you: false });
  const flagged = mod.profile.leaderRows([{ rank: 1, callsign: 'Ace', level: 1, value: 1, you: true }], '');
  assert.equal(flagged[0].you, true, 'the server flag stands on its own');
  assert.deepEqual(mod.profile.leaderRows(null, 'Vik'), []);
});

test('profile leaderboard: Career shows the top rated fetched from the API, your row marked, no new page', opts, async () => {
  const entries = [
    { rank: 1, callsign: 'Ace', level: 12, value: 9000, you: false },
    { rank: 2, callsign: 'Vik', level: 37, value: 50000, you: true },
  ];
  await withBoard(entries, async ({ q, calls }) => {
    assert.deepEqual(calls, ['/api/leaderboard?board=level&n=10', '/api/leaderboard?board=weekly&n=1']);
    const rows = [...q('.sh-prof__board').querySelectorAll('.sh-prof__brow')];
    assert.equal(rows.length, 2);
    assert.match(textOf(rows[0]), /^1Ace/);
    assert.match(textOf(rows[0]), /Level 12/);
    assert.ok(rows[1].classList.contains('is-you'), 'your row is highlighted');
    assert.equal(textOf(q('.sh-prof__boardnote')), 'Be the first legend', 'fewer than ten on the board');
    assert.equal(textOf(q('.sh-prof__page[data-page="career"] .sh-v3__kicker') || q('.sh-prof__boardhead')), 'Leaderboards');
    const weekRows = [...q('.sh-prof__weekboard').querySelectorAll('.sh-prof__brow')];
    assert.equal(weekRows.length, 1, 'one line: the week\'s top earner');
    assert.match(textOf(weekRows[0]), /^1Ace.*Level 12/);
    assert.equal(q('.sh-prof__weekboard').hidden, false);
  });
});

test('profile leaderboard: an empty board is the first legend, with no rows', opts, async () => {
  await withBoard([], async ({ q }) => {
    assert.equal(q('.sh-prof__board').querySelectorAll('.sh-prof__brow').length, 0);
    assert.equal(textOf(q('.sh-prof__boardnote')), 'Be the first legend');
    assert.equal(q('.sh-prof__weekboard').hidden, true, 'no weekly line while nobody played this week');
  });
});
