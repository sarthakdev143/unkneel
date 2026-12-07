// The guided first match on the client (CONTRACT 9.13 "Guide", 9.12): the pure prompt sequencer
// (hud/guideSteps.js), the first-session state (ui/onboarding.js), and the HUD widget driven frame
// by frame in the fake DOM (one prompt at a time, gone once done, nothing written in a steady state).
import { createSessionKind } from '../client/src/core/sessionKind.js';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { STEPS, ACTIONS, MAX_SHOW, DONE_BEAT, GAP, SPACING, createGuide } from '../client/src/ui/hud/guideSteps.js';
import * as onb from '../client/src/ui/onboarding.js';
import * as nodeModule from 'node:module';
import { readFileSync } from 'node:fs';
import { EV, createEventBus } from '../shared/events.js';
import { PHASE, TEAM } from '../shared/constants.js';
import { DEFAULT_LOADOUT } from '../shared/loadouts.js';
import { createPlayerState, resetForSpawn } from '../shared/playerState.js';
import { loadMap } from '../shared/maps/index.js';
import { createFakeDom } from '../client/src/ui/hud/dev/fakeDom.js';
import { CONTROLS_LIVE_MS } from '../client/src/ui/hud/controlsCard.js';

/** A frame of a live, alive player with a full magazine; override what a test needs. */
const frame = (t, o = {}) => ({ t, live: true, alive: true, canLoadout: true, mag: 30, magSize: 30, reserve: 90, reloading: false, lethal: 1, liveFor: t, ...o });

/** Run the guide from t0 to t1 in 1/30 s frames; returns every (id, state) change seen. */
function run(g, t0, t1, o = {}, onFrame = null) {
  const seen = [];
  let last = '';
  for (let t = t0; t <= t1 + 1e-9; t += 1 / 30) {
    if (onFrame) onFrame(t);
    const out = g.update(frame(t, typeof o === 'function' ? o(t) : o));
    const key = `${out.id}:${out.state}`;
    if (key !== last) {
      seen.push(key);
      last = key;
    }
  }
  return seen;
}

// firstmin-1 (the first-minute review): seven prompts in 43 s taught keys, and "G Throw a frag" downed a
// newcomer with their own frag. The first match teaches the essentials and stops: no sprint, sidearm,
// frag or scoreboard prompt (Settings > Controls lists them); no CHANGE LOADOUT (the death card says it).
test('steps (firstmin-1): the five essentials, in teaching order, and nothing after them; never the frag', () => {
  assert.deepEqual(STEPS.map((s) => s.id), ['move', 'look', 'fire', 'ads', 'reload']);
  assert.deepEqual(ACTIONS, ['move', 'look', 'fire', 'ads', 'reload']);
  for (const gone of ['frag', 'sidearm', 'sprint', 'crouch', 'scoreboard', 'loadout']) assert.equal(ACTIONS.includes(gone), false, gone);
});

test('spacing (firstmin-1): one prompt every SPACING seconds at most, however quickly the player answers each; then nothing', () => {
  assert.equal(SPACING, 8);
  const g = createGuide();
  const starts = [];
  for (let t = 0; t <= 90; t += 1 / 30) {
    const out = g.update(frame(t, { mag: 12 }));
    if (out.state === 'show' && starts.at(-1)?.[0] !== out.id) starts.push([out.id, t]);
    // A quick learner: each prompt answered 0.3 s after it shows.
    if (out.state === 'show' && t - starts.at(-1)[1] >= 0.3) g.observe(out.id);
  }
  assert.deepEqual(starts.map(([id]) => id), ['move', 'look', 'fire', 'ads', 'reload']);
  for (let i = 1; i < starts.length; i++) {
    const gap = starts[i][1] - starts[i - 1][1];
    assert.ok(gap >= SPACING - 1e-6, `${starts[i][0]} ${gap.toFixed(2)} s after ${starts[i - 1][0]}`);
  }
  assert.equal(g.pending(), false, 'the essentials done: nothing left to say');
});

test('nothing in the pre-round (the controls card has it); the first prompt comes after its wait, one at a time', () => {
  const g = createGuide();
  assert.deepEqual(run(g, 0, 5, { live: false }), [':'], 'pre-round: no prompt');
  const seen = run(g, 5, 7.5);
  assert.equal(seen[0], ':');
  assert.equal(seen[1], 'move:show', 'move, after its 2 s');
  assert.equal(seen.length, 2, 'only one prompt at a time: look waits behind move');
});

// firstrun-1 review: the controls card stands into the first seconds of live play; MOVE (at 2 s) repeated
// its "MOVE WASD". While the card is up nothing is prompted; each prompt's wait starts when it goes.
test('nothing is prompted while the controls card is up; MOVE comes its wait after the card goes', () => {
  const g = createGuide();
  assert.deepEqual(run(g, 0, 5, { card: true }), [':'], 'the card has the screen');
  const seen = run(g, 5, 7.5, { card: false });
  assert.deepEqual(seen, [':', 'move:show']);
  const firstAt = (() => {
    const h = createGuide();
    run(h, 0, 5, { card: true });
    for (let t = 5; t < 9; t += 0.05) if (h.update(frame(t, { card: false })).id === 'move') return t;
    return Infinity;
  })();
  assert.ok(firstAt >= 7 - 0.06, `MOVE ${(firstAt - 5).toFixed(2)} s after the card went`);
});

test('a prompt goes the moment its action is done (a short done beat), and the next waits a gap', () => {
  const g = createGuide();
  run(g, 0, 2.1);
  assert.equal(g.update(frame(2.1)).id, 'move');
  g.observe('move');
  assert.deepEqual(g.update(frame(2.15)), { id: 'move', state: 'done' });
  const seen = run(g, 2.2, 2.15 + DONE_BEAT + GAP + 0.2);
  assert.deepEqual(seen, ['move:done', ':'], 'gone after its beat; the next waits its turn');
  assert.deepEqual(run(g, 3, 2 + SPACING + 0.2), [':', 'look:show'], 'SPACING after the last one began');
});

test('an action done before its prompt showed means it never shows; a player who knows the keys sees nothing', () => {
  const g = createGuide();
  for (const a of ACTIONS) g.observe(a);
  assert.deepEqual(run(g, 0, 120, (t) => ({ alive: t < 60 || t > 70, mag: 10 })), [':']);
  assert.equal(g.pending(), false);
});

test('done is kept across matches: a guide made with the done set skips those prompts', () => {
  const g = createGuide({ done: ['move', 'look'] });
  const seen = run(g, 0, 3);
  assert.deepEqual(seen, [':', 'fire:show'], 'fire is the first prompt left');
});

test('relevance: reload only for a partly spent magazine with reserve; ads after fire; a frag in hand teaches nothing', () => {
  const g = createGuide({ done: ['move', 'look', 'fire', 'ads'] });
  assert.deepEqual(run(g, 0, 3, { mag: 30 }), [':'], 'a full magazine: no reload prompt, and nothing else is left');
  const h = createGuide({ done: ['move', 'look', 'fire', 'ads'] });
  assert.deepEqual(run(h, 0, 3, { mag: 0 }), [':'], 'an empty one has its own line (hints.js): no reload prompt');
  const k = createGuide({ done: ['move', 'look', 'fire', 'ads'] });
  assert.deepEqual(run(k, 0, 1, { mag: 12 }), [':', 'reload:show']);
  const r = createGuide({ done: ['move', 'look', 'fire', 'ads'] });
  assert.deepEqual(run(r, 0, 3, { mag: 12, reserve: 0 }), [':'], 'no reserve: nothing to reload with');
  const a = createGuide({ done: ['move', 'look'] });
  assert.deepEqual(run(a, 0, 1.5), [':', 'fire:show'], 'fire before ads');
  const f = createGuide({ done: ACTIONS });
  assert.deepEqual(run(f, 0, 60, (t) => ({ lethal: 1, liveFor: t })), [':'], 'frags, a sidearm, the scoreboard: never prompted');
});

// firstrun-1: dead, the guide's "[L] CHANGE LOADOUT" stood over the death card's own "[L] CHANGE LOADOUT".
test("dead, nothing is prompted: the death card's own loadout line is the only one", () => {
  const g = createGuide();
  assert.deepEqual(run(g, 0, 8, { alive: false }), [':']);
  const almost = createGuide({ done: ACTIONS.filter((a) => a !== 'reload') });
  assert.deepEqual(run(almost, 0, 8, { alive: false, mag: 10 }), [':'], 'not even a step that is due');
});

test('RISE (the guided first match is Rise): on the knees nothing is prompted; a prompt on screen goes and comes back after the rise', () => {
  const g = createGuide();
  assert.deepEqual(run(g, 0, 3), [':', 'move:show']);
  assert.deepEqual(run(g, 3.05, 12, { downed: true }), [':'], 'downed: no MOVE (it cannot), no other prompt either');
  assert.deepEqual(run(g, 12.05, 16, { downed: false }), [':', 'move:show'], 'risen: still relevant, so it comes back after its wait');
});

test('a prompt nobody acts on rests after MAX_SHOW seconds on screen, and the next one gets its turn', () => {
  const g = createGuide();
  const seen = run(g, 0, 2 + MAX_SHOW + GAP + 3);
  assert.deepEqual(seen, [':', 'move:show', ':', 'look:show']);
  assert.equal(g.isDone('move'), false, 'resting is not done: a later match teaches it again');
  assert.equal(g.pending(), true);
});

test('skipAll (Pause, Skip tips): every prompt goes at once and nothing is pending', () => {
  const g = createGuide();
  run(g, 0, 2.5);
  assert.equal(g.update(frame(2.5)).id, 'move');
  g.skipAll();
  assert.deepEqual(g.update(frame(2.6)), { id: '', state: '' });
  assert.deepEqual(run(g, 2.7, 60), [':']);
  assert.equal(g.pending(), false);
});

test('a step that does not apply is passed over', () => {
  const g = createGuide({ done: ACTIONS.filter((a) => a !== 'reload'), skip: ['reload'] });
  assert.deepEqual(run(g, 0, 5, { mag: 10 }), [':']);
  assert.equal(g.pending(), false);
});

// ------------------------------------------------------------ onboarding.js ---
function fakeStorage() {
  const m = new Map();
  return {
    m,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
}
let store;
beforeEach(() => {
  store = fakeStorage();
  globalThis.localStorage = store;
  onb.resetOnboardingForTests();
});

const newProfile = { degraded: false, stats: { matches: 0 } };
const played = { degraded: false, stats: { matches: 1 } };

test('onboarding: a first match is a new profile\'s online match; a played, degraded or missing profile, or Training, is not', () => {
  assert.equal(onb.noteMatchStart(newProfile), true);
  assert.equal(onb.inFirstMatch(), true);
  assert.equal(onb.noteMatchStart(newProfile, { offline: true }), false);
  assert.equal(onb.noteMatchStart(played), false);
  assert.equal(onb.noteMatchStart({ degraded: true, stats: { matches: 0 } }), false);
  assert.equal(onb.noteMatchStart(null), false);
});

test('onboarding: tips done are kept; SKIP TIPS ends them for good; the Pause item shows only while tips are active in a first match', () => {
  onb.saveTipsDone(['move', 'look', 'move']);
  assert.deepEqual(onb.tipsDone(), ['look', 'move']);
  onb.noteMatchStart(played);
  onb.setTipsActive(true);
  assert.equal(onb.tipsActive(), false, 'not a first match: no SKIP TIPS');
  onb.noteMatchStart(newProfile);
  onb.setTipsActive(true);
  assert.equal(onb.tipsActive(), true);
  onb.skipTips();
  assert.equal(onb.tipsActive(), false);
  assert.equal(onb.tipsSkipped(), true);
  onb.setTipsActive(true);
  assert.equal(onb.tipsActive(), false, 'skipped stays skipped');
  onb.saveTipsDone(['fire']);
  assert.equal(onb.tipsSkipped(), true, 'a late save does not undo the skip');
});

test('onboarding: the first Debrief says READY_LINE once, only for a counted first match; a rough one sets the Training line for Home, once', () => {
  onb.noteMatchStart(newProfile, { guided: true });
  assert.equal(onb.firstDebrief(null, 0), false, 'no progress yet');
  assert.equal(onb.firstDebrief({ counted: false }, 0), false, 'not counted: the next PLAY is a first match again');
  assert.equal(onb.firstDebrief({ counted: true }, 1, 3), true);
  assert.equal(onb.firstDebrief({ counted: true }, 1, 3), false, 'once');
  assert.equal(onb.takeTrainingHint(), true, 'a rough match (one hit, three deaths): Home suggests Training');
  assert.equal(onb.takeTrainingHint(), false, 'once');
});

// firstrun-1: the Debrief said "You're ready" and Home then said "Rough start?" after the same match
// (1 kill, 2 deaths). The two now come from one rule (roughMatch), so they always agree.
test('onboarding: the Debrief and Home agree: "You\'re ready" is never followed by "Rough start?"; Home suggests Training only after a genuinely rough match', () => {
  assert.equal(onb.roughMatch(1, 2), false, 'the cold-eyes match: 1 kill, 2 deaths is no rough start');
  assert.equal(onb.roughMatch(1, 3), true);
  assert.equal(onb.roughMatch(2, 5), false);
  assert.equal(onb.roughMatch(2, 6), true);
  assert.equal(onb.roughMatch(onb.ROUGH_KILLS, 20), false, 'ROUGH_KILLS hits landed is never rough');
  assert.equal(onb.roughMatch(0, 9), false, 'no hit landed: the Debrief itself names Training (WARMUP_LINE)');
  assert.equal(onb.readyLine(1, 3), onb.NEXT_LINE);
  assert.doesNotMatch(onb.NEXT_LINE, /ready/i);
  assert.ok(onb.WARMUP_LINE.startsWith(onb.NEXT_LINE));
  for (let landed = 0; landed <= 5; landed++) {
    for (let deaths = 0; deaths <= 12; deaths++) {
      onb.resetOnboardingForTests();
      globalThis.localStorage = fakeStorage();
      onb.noteMatchStart(newProfile, { guided: true });
      assert.equal(onb.firstDebrief({ counted: true }, landed, deaths), true);
      const line = onb.readyLine(landed, deaths);
      const home = onb.takeTrainingHint();
      const at = `${landed} hits, ${deaths} deaths`;
      if (line === onb.READY_LINE) assert.equal(home, false, `${at}: "You're ready" and no "Rough start?"`);
      if (home) assert.equal(line, onb.NEXT_LINE, `${at}: Home's Training line follows a Debrief that did not say ready`);
      assert.equal(home, onb.roughMatch(landed, deaths), at);
      if (line === onb.WARMUP_LINE) assert.equal(home, false, `${at}: the Debrief named Training already`);
    }
  }
});

test('onboarding: the Debrief line by result: a kill earns READY_LINE; none says the next match has other players and names Training', () => {
  assert.equal(onb.readyLine(1), onb.READY_LINE);
  assert.equal(onb.readyLine(onb.ROUGH_KILLS + 4), onb.READY_LINE);
  assert.equal(onb.readyLine(0), onb.WARMUP_LINE);
  assert.match(onb.WARMUP_LINE, /^Next match has other players\./);
  assert.match(onb.WARMUP_LINE, /Training/);
  assert.doesNotMatch(onb.WARMUP_LINE, /ready/i, 'no "you\'re ready" after a match without a kill');
  assert.ok(onb.WARMUP_LINE.length <= onb.READY_LINE.length + 6, 'about as long as the line it stands in for (one line in the column)');
});

test('onboarding: a first match with no kill suggests Training on the Debrief, so Home does not suggest it again', () => {
  onb.noteMatchStart(newProfile, { guided: true });
  assert.equal(onb.firstDebrief({ counted: true }, 0), true);
  assert.equal(onb.takeTrainingHint(), false, 'the Debrief already named Training');
  assert.equal(onb.takeTrainingHint(), false);
});

test('onboarding: a good first match sets no Training line; a played profile\'s Debrief says nothing', () => {
  onb.noteMatchStart(newProfile, { guided: true });
  assert.equal(onb.firstDebrief({ counted: true }, onb.ROUGH_KILLS), true);
  assert.equal(onb.takeTrainingHint(), false);
  onb.resetOnboardingForTests();
  globalThis.localStorage = fakeStorage();
  onb.noteMatchStart(played);
  assert.equal(onb.firstDebrief({ counted: true }, 0), false);
});

test('onboarding: the ready line only when the server says the match was guided; a first match on the fallback (an ordinary match) still teaches, but says nothing', () => {
  assert.equal(onb.noteMatchStart(newProfile, { guided: false }), true, 'a first match: the prompts run');
  assert.equal(onb.firstDebrief({ counted: true }, 0), false, 'not guided: other players may have been there all along');
  assert.equal(onb.takeTrainingHint(), false);
  onb.noteMatchStart(newProfile, { guided: true });
  assert.equal(onb.firstDebrief({ counted: true }, 0), true);
});

test('onboarding: PLAY pulses once, for a browser that has never loaded a match', () => {
  assert.equal(onb.takePlayPulse(3), false);
  assert.equal(onb.takePlayPulse(0), true);
  assert.equal(onb.takePlayPulse(0), false);
});

test('onboarding: blocked storage still remembers for the page', () => {
  globalThis.localStorage = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
  onb.noteMatchStart(newProfile, { guided: true });
  assert.equal(onb.firstDebrief({ counted: true }, 0), true);
  assert.equal(onb.firstDebrief({ counted: true }, 0), false);
  assert.equal(onb.takePlayPulse(0), true);
  assert.equal(onb.takePlayPulse(0), false);
});

// ------------------------------------------------------------- the widget ---
// The real createHud() in the counting fake DOM, as tests/hud-widgets.test.js drives it.
const canStubCss = typeof nodeModule.registerHooks === 'function';
if (canStubCss) {
  nodeModule.registerHooks({
    load(url, context, nextLoad) {
      if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true };
      return nextLoad(url, context);
    },
  });
}
const opts = canStubCss ? {} : { skip: 'node:module registerHooks is not available in this Node version' };
const { createHud } = canStubCss ? await import('../client/src/ui/hud/index.js') : { createHud: null };
const { START_CARD_MS } = canStubCss ? await import('../client/src/ui/hud/rise.js') : { START_CARD_MS: 0 };
const mapDef = await loadMap('testrange');

// Team Deathmatch by default: a Rise match opens on its start card (rise.js, firstmin-1), which holds the prompts
// until it goes; the Rise test below loads it and lets it go first.
function hudHarness({ profile = { degraded: false, stats: { matches: 0 } }, params = {}, device = 'kbm', guided = true, mode = 'tdm' } = {}) {
  const dom = createFakeDom();
  globalThis.document = dom.document;
  globalThis.window = { innerWidth: 1280, innerHeight: 720, devicePixelRatio: 1 };
  const events = createEventBus();
  const state = resetForSpawn(createPlayerState(1), 0, 0, 0, 0, DEFAULT_LOADOUT);
  state.spawnProt = 0;
  state.team = TEAM.ALPHA;
  const match = { matchId: 1, mapId: 'testrange', mode, scoreLimit: 50, timeLimitMs: 600000, phase: PHASE.LIVE, phaseEndsAt: 0, teamScores: [0, 0], scores: [], sweeps: [], guided };
  const game = {
    state, phase: PHASE.PREROUND, profile, round: 0,
    view: { active: true, alive: true, firstPerson: true, x: 0, y: 1.62, z: 0, yaw: 0, pitch: 0, fov: 74, scopeFov: 74, speed: 0, adsProgress: 0, crouchT: 0, onGround: true, sprinting: false, sliding: false, weaponId: state.weapons[0], health: 100 },
    getProfile: () => game.profile, getRoom: () => ({ code: 'X', hostId: 1, phase: 'match', settings: {}, maxPlayers: 12, players: [] }), getLocalId: () => 1,
    getPlayer: () => null, getPlayerName: () => '', getTeamOf: () => TEAM.ALPHA, isEnemy: () => false, getLoadout: () => DEFAULT_LOADOUT,
    getMatch: () => match, getPhase: () => game.phase, getPhaseTimeLeft: () => 300000, getTeamScores: () => [0, 0], getScores: () => [], getScore: () => null,
    getRound: () => game.round,
    isSweepActive: () => false, getServerTime: () => 0, getLocalState: () => game.state, getLocalView: () => game.view, getSpread: () => 0.02,
    getScopeOverlay: () => 0, getScopeZoom: () => 8, getCrosshairTarget: () => null, getDeathInfo: () => null, getRemotePlayers: () => [], getRemotePlayer: () => null,
  };
  const errors = [];
  const ctx = {
    events, game, mapDef, params, session: createSessionKind(params),
    debug: { frame: { now: 10000, dt: 0.016, time: 10 }, reportError: (s, e) => errors.push(`${s}: ${e && e.stack ? e.stack : e}`), registerCommand() {}, stats: () => ({ fps: 60 }) },
    dom: { hud: dom.document.createElement('div'), canvas: { clientWidth: 1280, clientHeight: 720 } },
    app: { getState: () => 'live' },
    input: { getMode: () => 'game', isPointerLocked: () => true, getDevice: () => device },
    settings: { get: () => undefined },
    net: { getPing: () => 20 },
    shell: { getPanel: () => null },
    viewmodel: { getSway: (o) => o },
    engine: null,
  };
  const hud = createHud();
  hud.init(ctx);
  events.emit(EV.MATCH_INCOMING, { match });
  hud.onMatchStart(match, mapDef);
  const root = ctx.dom.hud.children[0];
  const h = {
    dom, ctx, game, events, errors, root, hud,
    frames(n = 1, ms = 1000 / 30) {
      for (let i = 0; i < n; i++) {
        ctx.debug.frame.now += ms;
        hud.update(ms / 1000, ctx.debug.frame);
      }
    },
    seconds(s) {
      h.frames(Math.round(s * 30));
    },
    guide: () => dom.byClass(root, 'hud-guide'),
    on: () => dom.byClass(root, 'hud-guide').classList.contains('is-on'),
    done: () => dom.byClass(root, 'hud-guide').classList.contains('is-done'),
    words: () => dom.textOf(dom.byClass(root, 'hud-guide')),
  };
  return h;
}

test('widget: in a new player\'s first match, nothing in the pre-round, then MOVE with the player\'s keys after two still seconds', opts, () => {
  const h = hudHarness();
  h.seconds(4);
  assert.equal(h.on(), false, 'pre-round: the controls card has this moment');
  h.game.phase = PHASE.LIVE;
  h.seconds(2.5);
  assert.equal(h.on(), false, 'the controls card is still up (its first CONTROLS_LIVE_MS of live play): no MOVE over it');
  h.seconds(CONTROLS_LIVE_MS / 1000 - 2.5 + 1);
  assert.equal(h.on(), false, 'not at once after it: the player gets a chance first');
  h.seconds(1.5);
  assert.equal(h.on(), true);
  assert.equal(h.words(), 'W A S D Move');
  assert.deepEqual(h.errors, []);
});

test('widget: a brand-new player who pressed TEAM DEATHMATCH first plays Team Deathmatch (no guided room) and still gets the first-match prompts', opts, () => {
  const h = hudHarness({ mode: 'tdm', guided: false });
  h.game.phase = PHASE.LIVE;
  h.seconds(2.5);
  assert.equal(h.on(), true, 'the first prompt, as in a guided match');
  assert.equal(h.words(), 'W A S D Move');
  assert.deepEqual(h.errors, []);
});

test('widget: in the guided Rise match, going down puts the prompt away, and the kneel (crouched, the sidearm in hand) teaches nothing; firing from the knees counts', opts, async () => {
  const h = hudHarness({ mode: 'rise' });
  await h.hud.loadRise();
  h.game.phase = PHASE.LIVE;
  h.seconds(2.5);
  assert.equal(h.on(), false, 'the start card first (firstmin-1): the prompts wait for it');
  h.seconds(START_CARD_MS / 1000);
  assert.equal(h.on(), true);
  assert.equal(h.words(), 'W A S D Move');
  // Dropped: the sim kneels the player (CROUCH held) with the sidearm in hand.
  Object.assign(h.game.state, { downed: true, crouched: true, slot: 1 });
  h.seconds(0.2);
  assert.equal(h.on(), false, 'on the knees: the HUD\'s own Rise line has the screen');
  h.seconds(8);
  assert.equal(h.on(), false, 'and nothing comes while down');
  h.events.emit(EV.LOCAL_FIRE, {});
  assert.deepEqual(onb.tipsDone(), ['fire'], 'firing is the player\'s own; the kneel\'s crouch and sidearm are not');
  assert.deepEqual(h.errors, []);
  // Risen: up, the primary back; the prompts come back (fire was done on the knees, so AIM DOWN SIGHTS,
  // the shorter wait, comes before MOVE).
  Object.assign(h.game.state, { downed: false, crouched: false, slot: 0 });
  h.seconds(2.5);
  assert.equal(h.on(), true);
  assert.equal(h.words(), 'RMB Aim down sights');
});

test('widget: a steady prompt writes nothing; moving puts it away (done beat, then gone) and the done set is kept', opts, () => {
  const h = hudHarness();
  h.game.phase = PHASE.LIVE;
  h.seconds(3);
  assert.equal(h.on(), true);
  const before = { ...h.dom.writes };
  h.seconds(2);
  assert.deepEqual(h.dom.writes, before, 'two seconds of the same prompt touch nothing');
  h.game.state.vx = 3;
  h.seconds(0.7);
  assert.equal(h.done(), true, 'moved: it acknowledges');
  h.game.state.vx = 0;
  h.seconds(1);
  assert.equal(h.on(), false, 'and goes');
  assert.deepEqual(onb.tipsDone(), ['move']);
  h.seconds(2.5);
  assert.equal(h.on(), false, 'not yet: one prompt every SPACING seconds');
  h.seconds(SPACING - 8 + 2);
  assert.equal(h.on(), true);
  assert.equal(h.words(), 'Mouse Look around', 'then the next one');
});

test('widget (polish 3): a prompt flipping to done plays the UI tick, once; a steady or a fresh prompt is silent', opts, () => {
  const h = hudHarness();
  const ticks = [];
  h.events.on(EV.UI_SOUND, (p) => ticks.push(p.id));
  h.game.phase = PHASE.LIVE;
  h.seconds(3);
  assert.equal(h.on(), true);
  assert.deepEqual(ticks, [], 'a prompt showing says nothing');
  h.game.state.vx = 3;
  h.seconds(0.7);
  assert.equal(h.done(), true);
  assert.deepEqual(ticks, ['tick'], 'done: one tick');
  h.game.state.vx = 0;
  h.seconds(SPACING - 1);
  assert.equal(h.on(), true, 'the next prompt (SPACING after the first began)');
  assert.deepEqual(ticks, ['tick'], 'its showing is silent; the done beat ticked once');
  assert.deepEqual(h.errors, []);
});

test('widget: one at a time, never a wall: with nothing done, a minute shows one line at any moment', opts, () => {
  const h = hudHarness();
  h.game.phase = PHASE.LIVE;
  for (let i = 0; i < 60 * 30; i++) {
    h.frames(1);
    assert.ok(h.guide().children[0].children.length <= 2, 'at most the parts of one prompt');
  }
});

test('widget: an action the player already knows is never prompted (looking around at once: no LOOK line)', opts, () => {
  const h = hudHarness();
  h.game.phase = PHASE.LIVE;
  h.game.state.vx = 3;
  for (let i = 0; i < 30; i++) {
    h.game.state.yaw += 0.08;
    h.frames(1);
  }
  h.game.state.vx = 0;
  h.seconds(4);
  assert.deepEqual(onb.tipsDone().sort(), ['look', 'move']);
  assert.equal(h.words(), 'LMB Fire', 'straight on to firing');
  h.events.emit(EV.LOCAL_FIRE, { local: true });
  h.frames(2);
  assert.equal(h.done(), true);
});

test('widget: Pause\'s SKIP TIPS puts the line away at once and for good; the Pause item is offered only while tips are pending', opts, () => {
  const h = hudHarness();
  h.game.phase = PHASE.LIVE;
  h.seconds(3);
  assert.equal(h.on(), true);
  assert.equal(onb.tipsActive(), true);
  onb.skipTips();
  h.frames(1);
  assert.equal(h.on(), false);
  assert.equal(onb.tipsActive(), false);
  h.seconds(30);
  assert.equal(h.on(), false);
  const next = hudHarness();
  next.game.phase = PHASE.LIVE;
  next.seconds(10);
  assert.equal(next.on(), false, 'the next first match teaches nothing either');
});

test('widget: no prompts for a played profile, a degraded one, an automated run, Training or a gamepad', opts, () => {
  for (const setup of [
    { profile: { degraded: false, stats: { matches: 2 } } },
    { profile: { degraded: true, stats: { matches: 0 } } },
    { params: { autoplay: true } },
    { params: { offline: true } },
    { device: 'gamepad' },
  ]) {
    onb.resetOnboardingForTests();
    globalThis.localStorage = fakeStorage();
    const h = hudHarness(setup);
    h.game.phase = PHASE.LIVE;
    h.seconds(8);
    assert.equal(h.on(), false, JSON.stringify(setup));
  }
});

test('widget: dead, no guide line over the death card (its own [L] CHANGE LOADOUT is the one)', opts, () => {
  const g = hudHarness();
  g.game.phase = PHASE.LIVE;
  g.game.view.alive = false;
  g.game.state.alive = false;
  g.seconds(4);
  assert.equal(g.on(), false);
  assert.doesNotMatch(g.words(), /loadout/i);
});

test('widget: a guided match\'s scoreboard shows no room code (nobody can join it by code); an ordinary one does', opts, () => {
  for (const guided of [true, false]) {
    onb.resetOnboardingForTests();
    globalThis.localStorage = fakeStorage();
    const h = hudHarness({ guided });
    h.game.phase = PHASE.LIVE;
    h.events.emit(EV.INPUT_ACTION, { action: 'scoreboard', down: true });
    h.frames(3);
    const code = h.dom.textOf(h.dom.byClass(h.root, 'hud-board__room'));
    assert.equal(code, guided ? '' : 'Room X', guided ? 'guided: hidden' : 'ordinary: shown');
  }
});

test('widget: the guide latches the server\'s guided flag at MATCH_INCOMING, for the Debrief: a first match on the fallback teaches but says no ready line', opts, () => {
  for (const guided of [false, true]) {
    onb.resetOnboardingForTests();
    globalThis.localStorage = fakeStorage();
    const h = hudHarness({ guided });
    assert.equal(onb.inFirstMatch(), true, 'a first match either way');
    h.game.phase = PHASE.LIVE;
    h.seconds(3);
    assert.equal(h.on(), true, 'the prompts run either way');
    assert.equal(onb.firstDebrief({ counted: true }, 5), guided);
  }
});

test('widget CSS: the line sits low in the middle (never on the crosshair), takes no pointer, and moves by opacity and transform', () => {
  const css = readFileSync(new URL('../client/src/ui/hud/hudStatus.css', import.meta.url), 'utf8');
  const rule = (sel) => {
    const at = css.indexOf(`\n${sel} {`);
    return at < 0 ? '' : css.slice(at, css.indexOf('}', at));
  };
  const box = rule('.hud-guide');
  assert.match(box, /pointer-events: none/);
  assert.match(box, /bottom: calc\(var\(--hud-px\) \* 176\)/, 'anchored to the bottom, well under the crosshair and the score popups');
  assert.doesNotMatch(box, /top:/);
  assert.match(rule('.hud-guide__line'), /transition: opacity [^;]*transform/);
});
