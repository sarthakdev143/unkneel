// The loadout board in the spawn swap window (CONTRACT 9.12, 4.2): the board is opaque and the player
// behind it is alive, with its spawn protection gone after 1.5 s. So the board taken up in the window
// lasts only as long as the window: the moment it closes, for any reason (damage taken or dealt, the
// end of SPAWN_SWAP_MS; a pick closes it already), every panel closes and the pointer is asked back
// (CLICK TO RESUME if the browser refuses), so a hit, or the death that follows, is seen at once. The
// shell as a whole on the small DOM of tests/support/v3dom.js.
import { canStubCss } from './support/cssStub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EV, createEventBus } from '../shared/events.js';
import { PHASE } from '../shared/constants.js';
import { installDom } from './support/v3dom.js';

const opts = canStubCss ? {} : { skip: 'node:module registerHooks is not available in this Node version' };
const mod = canStubCss ? { shell: await import('../client/src/ui/shell/index.js') } : null;

/** The whole shell in a running match, the local player alive; `at` is what the game says (the window, life, phase). */
function withShell(fn) {
  const dom = installDom();
  const events = createEventBus();
  const shellLayer = dom.doc.createElement('div');
  const overlay = dom.doc.createElement('div');
  dom.doc.body.append(shellLayer, overlay);
  const errors = [];
  const at = { swap: 4000, alive: true, phase: PHASE.LIVE };
  const room = { code: 'ABCDE', phase: 'match', settings: { isPublic: true, mode: 'tdm', mapId: 'drydock' }, players: [{ id: 1, name: 'Vik', team: 1, isBot: false }] };
  const match = { matchId: 1, mode: 'tdm', mapId: 'drydock', scoreLimit: 50, timeLimitMs: 600000, phase: PHASE.LIVE, teamScores: [0, 0] };
  const ctx = {
    events,
    params: {},
    dom: { shell: shellLayer, overlay },
    debug: { reportError: (s, e) => errors.push(`${s}: ${e && e.message}`), registerCommand() {} },
    settings: { get: (k) => (k === 'callsign' ? 'Vik' : k === 'loadout' ? { primary: 'kr7', secondary: 'p9', tactical: 'flash' } : undefined), set() {} },
    app: { getState: () => (at.phase === PHASE.PREROUND ? 'preround' : 'live'), getPrevState: () => 'live', isInMatch: () => true },
    game: {
      getRoom: () => room, getLocalId: () => 1, getLocalView: () => ({ active: true, alive: at.alive }), getProfile: () => null, getAccountConfig: () => null,
      getLoadout: () => ({ primary: 'kr7', secondary: 'p9', tactical: 'flash' }), getMatch: () => match, getResult: () => null, getPhase: () => at.phase,
      getTeamOf: () => 1, getPlayerName: () => 'Vik', getScores: () => [], getTeamScores: () => [0, 0], getPhaseTimeLeft: () => 60000,
      getSpawnSwap: () => (at.alive ? at.swap : 0),
    },
    engine: null,
  };
  const locks = [];
  events.on(EV.UI_REQUEST_POINTER_LOCK, () => locks.push(1));
  const shell = mod.shell.createShell();
  shell.init(ctx);
  const frame = () => shell.update(0.016, { now: 0, dt: 0.016 });
  try {
    return fn({ shell, at, frame, locks, errors });
  } finally {
    shell.dispose();
    dom.restore();
  }
}

test('the board taken up in the window closes with the window: damage (the window shut), every panel, the pointer asked back', opts, () => {
  withShell(({ shell, at, frame, locks, errors }) => {
    shell.openPanel('loadout');
    frame();
    assert.equal(shell.getPanel(), 'loadout');
    // Hit behind the board: game.getSpawnSwap() is 0 from that frame on.
    at.swap = 0;
    frame();
    assert.equal(shell.getPanel(), null, 'the board is gone the frame the window shuts');
    assert.equal(shell.isBlocking(), false);
    assert.equal(locks.length, 1, 'the pointer is asked back (no click needed where the browser allows; CLICK TO RESUME where not)');
    assert.deepEqual(errors, []);
  });
});

// The latch is taken at the open, not on the next frame: a hit on the opening frame, or a slow frame,
// shuts the window before one samples it, and a board that never latched would stay up past it.
test('the window shut between the open and the next frame still closes the board', opts, () => {
  withShell(({ shell, at, frame, locks, errors }) => {
    shell.openPanel('loadout');
    // The hit lands before any frame ran (60 fps: the opening frame is the hit's).
    at.swap = 0;
    frame();
    assert.equal(shell.getPanel(), null, 'up in the window at the open, the board closes with it');
    assert.equal(shell.isBlocking(), false);
    assert.equal(locks.length, 1, 'the pointer is asked back');
    assert.deepEqual(errors, []);
  });
  withShell(({ shell, at, frame }) => {
    shell.openPanel('loadout');
    // The lethal hit instead: the life, and the window with it, end before a frame samples either.
    at.alive = false;
    frame();
    assert.equal(shell.getPanel(), null, 'no dead board over a death nobody saw');
  });
});

test('a board opened with no window does not latch; one the window opens under still closes with it', opts, () => {
  withShell(({ shell, at, frame }) => {
    at.swap = 0;
    shell.openPanel('loadout');
    frame();
    frame();
    assert.equal(shell.getPanel(), 'loadout', 'opened outside the window: as before');
  });
  withShell(({ shell, at, frame, locks }) => {
    // Dead behind the board with no window, then a spawn under it (the hold's cap, or a release that
    // lost the race): the observed respawn closes it at once, with no pointer ask.
    at.alive = false;
    shell.openPanel('loadout');
    frame();
    assert.equal(shell.getPanel(), 'loadout');
    at.alive = true;
    at.swap = 4000;
    frame();
    assert.equal(shell.getPanel(), null, 'alive again behind the board: closed on the frame, inside the window');
    assert.equal(locks.length, 0, 'no pointer ask (the expiry closeEvery(true) is the only lock-asker)');
    at.swap = 0;
    frame();
    assert.equal(shell.getPanel(), null);
  });
});

test('from the Pause too, and at the end of SPAWN_SWAP_MS; killed behind it, the death is what shows', opts, () => {
  withShell(({ shell, at, frame }) => {
    shell.openPanel('pause');
    shell.openPanel('loadout');
    frame();
    at.swap = 0;
    frame();
    assert.equal(shell.getPanel(), null, 'the Pause it came from goes too: back to the match');
  });
  withShell(({ shell, at, frame }) => {
    shell.openPanel('loadout');
    frame();
    // A lethal hit: dead, the window gone with the life.
    at.alive = false;
    frame();
    assert.equal(shell.getPanel(), null, 'no dead board over a death nobody saw: the death card is the screen');
  });
});

// LOCAL_DIED/LOCAL_SPAWNED ride snapshots, and the net queue drops the oldest snapshots past 2 s of
// backlog (net/index.js MAX_QUEUED_FRAMES): at a >2 s frame the pair can be lost whole, leaving
// deathSeen false (or stale) and the board latched over a living player until the window ends —
// the expiry close asks for the lock, and no frame paints CLICK TO RESUME beside the prompt
// (CI 51551215979 spawnswap resume leg). The state every snapshot carries (alive) must close it.
test('a respawn whose death/spawn snapshots were dropped still closes the dead board at once, with no pointer ask', opts, () => {
  withShell(({ shell, at, frame, locks, errors }) => {
    at.alive = false; // dead; no LOCAL_DIED reaches the shell (its snapshot was dropped)
    shell.openPanel('loadout');
    frame();
    assert.equal(shell.getPanel(), 'loadout', 'the dead board holds the respawn');
    at.alive = true;
    at.swap = 5000; // the spawn's state arrives; LOCAL_SPAWNED was dropped with it
    frame();
    assert.equal(shell.getPanel(), null, 'alive again behind the board: closed on the observed respawn');
    assert.equal(locks.length, 0, 'no pointer ask, unlike the window-expiry close');
    assert.deepEqual(errors, []);
  });
  withShell(({ shell, at, frame, locks }) => {
    // A stale boardDead from a previous life must not close a fresh alive board at its open.
    at.alive = false;
    shell.openPanel('loadout');
    frame();
    shell.closeAll(true); // a pick/back while dead
    const asked = locks.length;
    at.alive = true;
    at.swap = 4000;
    shell.openPanel('loadout');
    frame();
    assert.equal(shell.getPanel(), 'loadout', 'a fresh alive board in its window stays');
    at.swap = 0;
    frame();
    assert.equal(shell.getPanel(), null, 'and closes with its window');
    assert.equal(locks.length, asked + 1, 'the window close asks once');
  });
});

test('a board up while no window is open stays: the Pause\'s LOADOUT later in the life, a board taken up dead, the pre-round', opts, () => {
  withShell(({ shell, at, frame }) => {
    at.swap = 0;
    shell.openPanel('pause');
    shell.openPanel('loadout');
    frame();
    frame();
    assert.equal(shell.getPanel(), 'loadout', 'alive with no window: as before');
  });
  withShell(({ shell, at, frame }) => {
    at.alive = false;
    shell.openPanel('loadout');
    frame();
    frame();
    assert.equal(shell.getPanel(), 'loadout', 'the dead board holds the respawn, as before');
  });
  withShell(({ shell, at, frame }) => {
    at.phase = PHASE.PREROUND;
    at.swap = 1500;
    shell.openPanel('loadout');
    frame();
    at.swap = 0;
    frame();
    assert.equal(shell.getPanel(), 'loadout', 'the pre-round board stays until the round goes live (its own rule)');
  });
  withShell(({ shell, at, frame }) => {
    // A window that closed with the board down, then the board opened later (no window): it stays.
    shell.openPanel('loadout');
    frame();
    shell.closeAll();
    at.swap = 0;
    frame();
    shell.openPanel('pause');
    shell.openPanel('loadout');
    frame();
    assert.equal(shell.getPanel(), 'loadout');
  });
});
