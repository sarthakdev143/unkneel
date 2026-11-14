// The peek & fire access hook (CONTRACT 6.1, 6.3): leanAllowed decides per room player, the
// server clears refused lean bits before the sim, and roomState tells each human the answer.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../server/testkit.js';
import { leanAllowed, setLeanPolicy } from '../server/entitlements.js';
import { initMaps } from '../shared/maps/index.js';
import { simStatus } from '../shared/simStatus.js';
import { BUTTON, LEAN_BUTTONS, PHASE, PREROUND_MS, SPAWN_PROTECTION, POSTMATCH_MS } from '../shared/constants.js';
import { C2S } from '../shared/protocol.js';

const status = simStatus();
const needsSim = { skip: status.all ? false : `shared/sim placeholders: ${status.placeholders.join(', ')}` };
const LIVE_AFTER = PREROUND_MS / 1000 + SPAWN_PROTECTION + 0.3;

before(async () => {
  await initMaps({ build: true });
});

/** A live two-human match. */
function live() {
  const h = createHarness({ humans: 2 });
  h.run(LIVE_AFTER);
  assert.equal(h.match.phase, PHASE.LIVE);
  return h;
}

test('lean access: every human is told it may lean, and leans', needsSim, () => {
  setLeanPolicy(null);
  const h = live();
  const [a, b] = h.clients;
  assert.equal(a.lean, true);
  assert.equal(b.lean, true);
  a.buttons = BUTTON.LEAN_RIGHT;
  h.run(20 / 60);
  assert.equal(h.player(a).state.lean, 1);
});

test('lean access: a refused player has the lean bits cleared before the sim, is told so, and still sprints', needsSim, () => {
  const h = live();
  const [a, b] = h.clients;
  try {
    setLeanPolicy((rp) => rp.id !== a.id);
    h.room.broadcastState();
    h.drain();
    assert.equal(a.lean, false, 'the refused human is told');
    assert.equal(b.lean, true);
    // A modified client that ignores lean: false and sends the bits anyway.
    a.buttons = BUTTON.FORWARD | BUTTON.SPRINT | BUTTON.LEAN_RIGHT;
    b.buttons = BUTTON.FORWARD | BUTTON.SPRINT | BUTTON.LEAN_RIGHT;
    h.run(30 / 60);
    const sa = h.player(a).state;
    assert.equal(sa.lean, 0, 'never leans');
    assert.ok(sa.sprinting, 'and its sprint is not blocked by bits the server threw away');
    assert.equal(sa.prevButtons & LEAN_BUTTONS, 0, 'the sim never saw them');
    const sb = h.player(b).state;
    assert.equal(sb.lean, 1, 'the allowed player leans');
    assert.ok(!sb.sprinting, 'and a lean key blocks its sprint');
  } finally {
    setLeanPolicy(null);
  }
});

test('lean access: held lean bits that are refused are not fresh input on every tick (the AFK clock sees a steady hand)', needsSim, () => {
  const h = live();
  const [a] = h.clients;
  try {
    setLeanPolicy((rp) => rp.id !== a.id);
    a.buttons = BUTTON.LEAN_RIGHT;
    h.run(0.2);
    const since = h.player(a).lastInputChangeAt;
    h.run(1);
    assert.equal(h.player(a).lastInputChangeAt, since, 'the same held keys, refused or not, are no new input');
  } finally {
    setLeanPolicy(null);
  }
});

test('lean access: a mid-match joiner is told the access the match froze for it, never a live answer that already changed', needsSim, () => {
  const h = live();
  // An accounts stand-in: the freeze in match.addPlayer asks leanAllowed, and here the access window
  // ends at exactly that moment. The policy reads the frozen value first, else the live one (as
  // server/accounts/entitlements.js installLeanPolicy does).
  let open = true;
  h.manager.accounts = {
    leanAllowed() {
      open = false;
      return false;
    },
    liveChallenges: () => null,
    bindHello: () => ({}),
    sendProfile() {},
    config: () => ({}),
    recordMatch() {},
    wallNow: () => 0,
  };
  try {
    setLeanPolicy((rp) => !!rp && (rp.isBot || !rp.conn || (rp.conn.leanFrozen ?? open) === true));
    const c = h.join('Late One', { loaded: false });
    const record = h.room.players.get(c.id);
    assert.equal(record.conn.leanFrozen, false, 'the match froze the access at the join');
    assert.equal(c.lean, leanAllowed(record), 'the roomState it was sent says what the cmd mask will do');
    assert.equal(c.lean, false);
  } finally {
    h.manager.accounts = null;
    setLeanPolicy(null);
  }
});

test('lean access: a policy that throws or answers anything but true locks the lean and never breaks the tick', needsSim, () => {
  const rp = { id: 1, isBot: false, conn: null };
  const logged = [];
  const error = console.error;
  console.error = (...args) => logged.push(args.map(String).join(' '));
  try {
    setLeanPolicy(() => {
      throw new Error('x');
    });
    assert.equal(leanAllowed(rp), false);
    assert.equal(leanAllowed(rp), false);
    assert.equal(logged.length, 1, 'a failing policy is logged, once');
    assert.match(logged[0], /lean policy/);
    setLeanPolicy(() => 1);
    assert.equal(leanAllowed(rp), false);
    setLeanPolicy(() => 'yes');
    assert.equal(leanAllowed(rp), false);
    setLeanPolicy(null);
    assert.equal(leanAllowed(rp), true, 'null restores the default: everyone');
    setLeanPolicy(() => {
      throw new Error('x');
    });
    const h = live();
    const [a] = h.clients;
    const tick = h.match.tick;
    a.buttons = BUTTON.LEAN_LEFT;
    h.run(20 / 60);
    assert.ok(h.match.tick > tick, 'the match keeps ticking');
    assert.equal(h.player(a).state.lean, 0);
    assert.equal(logged.length, 2, 'a newly installed policy logs its own first failure, once');
  } finally {
    console.error = error;
    setLeanPolicy(null);
  }
});

test('lean access with the accounts service: a guest leans in its first 3 matches; in the 4th it is told so and its held lean bits never reach the sim', needsSim, async () => {
  const { testAccounts } = await import('../server/accounts/testkit.js');
  const { installLeanPolicy } = await import('../server/accounts/entitlements.js');
  const t = await testAccounts();
  installLeanPolicy(t.accounts);
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  try {
    const h = createHarness({ humans: 2, accounts: t.accounts });
    const [a] = h.clients;
    for (let match = 1; match <= 3; match++) {
      h.run(LIVE_AFTER);
      assert.equal(h.match.phase, PHASE.LIVE);
      if (match === 1) {
        a.buttons = BUTTON.LEAN_RIGHT;
        h.run(0.3);
        assert.equal(a.lean, true, 'match 1: told it may lean');
        assert.equal(h.player(a).state.lean, 1, 'match 1: it leans');
        a.buttons = 0;
      }
      // A counted match (as server-accounts-access.test.js plays one), then back to the lobby.
      h.match.liveStartedAt -= 130000;
      for (const p of h.match.players.values()) p.joinedAt -= 130000;
      h.match.phaseEndsAt = h.match.time + 20;
      h.runUntil(() => h.match.phase === PHASE.POST, 2);
      await settle();
      h.drain();
      h.run(POSTMATCH_MS / 1000 + 0.5);
      assert.equal(h.room.phase, 'lobby');
      h.clients[0].send(C2S.START_MATCH);
      for (const c of h.clients) c.send(C2S.LOADED);
      h.drain();
    }
    h.run(LIVE_AFTER);
    assert.equal(h.match.phase, PHASE.LIVE);
    assert.equal(a.conn.leanFrozen, false, 'match 4: frozen closed');
    assert.equal(a.lean, false, 'match 4: roomState says no');
    a.buttons = BUTTON.FORWARD | BUTTON.SPRINT | BUTTON.LEAN_RIGHT;
    h.run(0.5);
    const s = h.player(a).state;
    assert.equal(s.lean, 0, 'the server masked the bits');
    assert.ok(s.sprinting, 'and the refused bits do not block the sprint');
    assert.equal(s.prevButtons & LEAN_BUTTONS, 0);
  } finally {
    setLeanPolicy(null);
    await t.close?.();
  }
});
