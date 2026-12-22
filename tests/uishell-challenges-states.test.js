// Challenges dialog empty line (CRITIQUE 1.17): the panel can tell apart loading, waiting for the
// server, offline and a fetched profile with nothing active, and says each in its own line.
import { canStubCss } from './support/cssStub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EV, createEventBus } from '../shared/events.js';
import { installDom, textOf } from './support/v3dom.js';
import { createSessionKind } from '../client/src/core/sessionKind.js';

const opts = canStubCss ? {} : { skip: 'node:module registerHooks is not available in this Node version' };
const { createChallengesPanel } = canStubCss ? await import('../client/src/ui/shell/panelChallenges.js') : {};

const DAY = 24 * 3600e3;
const NOW = Date.UTC(2026, 10, 21, 12, 0);
const PROFILE = {
  kind: 'guest',
  name: 'Vik',
  level: 3,
  xp: 900,
  challenges: [
    { id: 'd1', period: 'daily', label: 'Get 25 kills', progress: 17, target: 25, xp: 600, done: false, endsAt: NOW + DAY / 2 },
    { id: 'w1', period: 'weekly', label: 'Get 150 kills', progress: 3, target: 150, xp: 3000, done: false, endsAt: NOW + 3 * DAY + 4 * 3600e3 },
  ],
};

async function withPanel({ profile = PROFILE, status = 'open', offline = false }, fn) {
  const dom = installDom();
  const events = createEventBus();
  const state = { profile, status };
  const ctx = {
    events,
    settings: { get: () => '' },
    params: { offline },
    session: createSessionKind({ offline }),
    net: { getStatus: () => state.status },
    game: { getProfile: () => state.profile },
  };
  const panel = createChallengesPanel(ctx, { closePanel() {}, toast() {}, sound() {} });
  dom.doc.body.append(panel.el);
  const q = (sel) => panel.el.querySelector(sel);
  try {
    panel.show();
    await fn({ panel, q, state, events, empty: q('.sh-chl__empty') });
  } finally {
    panel.dispose();
    dom.restore();
  }
}

test('Challenges empty line: offline, waiting, loading and fetched-empty each say their own line', opts, async () => {
  const realNow = Date.now;
  Date.now = () => NOW;
  try {
    await withPanel({ profile: null, offline: true, status: 'closed' }, ({ empty, q }) => {
      assert.equal(textOf(empty), 'Challenges need a server.');
      assert.equal(empty.classList.contains('is-hidden'), false);
      assert.notEqual(textOf(q('.sh-kicker')), textOf(q('.sh-dialog__title')), 'kicker is not the title again');
    });
    await withPanel({ profile: null, offline: false, status: 'connecting' }, ({ empty }) => {
      assert.equal(textOf(empty), 'Waiting for the server.');
      assert.equal(empty.classList.contains('is-hidden'), false);
    });
    await withPanel({ profile: null, offline: false, status: 'open' }, ({ empty }) => {
      assert.equal(textOf(empty), 'Loading challenges…');
      assert.equal(empty.classList.contains('is-hidden'), false);
    });
    await withPanel({ profile: { ...PROFILE, challenges: [] }, offline: false, status: 'open' }, ({ empty }) => {
      assert.equal(textOf(empty), 'No challenges today.');
      assert.equal(empty.classList.contains('is-hidden'), false);
    });
    const ended = { ...PROFILE, challenges: PROFILE.challenges.map((c) => ({ ...c, endsAt: NOW - 1 })) };
    await withPanel({ profile: ended, offline: false, status: 'open' }, ({ empty }) => {
      assert.equal(textOf(empty), 'No challenges today.', 'an ended period is gone, not loading');
      assert.equal(empty.classList.contains('is-hidden'), false);
    });
    await withPanel({ profile: PROFILE, offline: false, status: 'open' }, ({ empty }) => {
      assert.equal(empty.classList.contains('is-hidden'), true, 'with challenges there is no line');
    });
  } finally {
    Date.now = realNow;
  }
});

test('Challenges empty line follows the profile arriving, and a live update', opts, async () => {
  const realNow = Date.now;
  Date.now = () => NOW;
  try {
    await withPanel({ profile: null, offline: false, status: 'open' }, ({ empty, state, events }) => {
      assert.equal(textOf(empty), 'Loading challenges…');
      state.profile = { ...PROFILE, challenges: [] };
      events.emit(EV.PROFILE, { profile: state.profile });
      assert.equal(textOf(empty), 'No challenges today.', 'profile arrived empty: no longer loading');
      state.profile = PROFILE;
      events.emit(EV.PROFILE, { profile: state.profile });
      assert.equal(empty.classList.contains('is-hidden'), true, 'profile arrived with challenges');
    });
    await withPanel({ profile: null, offline: false, status: 'connecting' }, ({ panel, empty, state, events }) => {
      assert.equal(textOf(empty), 'Waiting for the server.');
      state.status = 'open';
      events.emit(EV.PROFILE, { profile: null });
      assert.equal(textOf(empty), 'Loading challenges…', 'server open, profile still pending');
      panel.update();
    });
  } finally {
    Date.now = realNow;
  }
});
