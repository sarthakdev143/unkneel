// The staged lobby and post-match (CONTRACT 9.12): the pure helpers in client/src/ui/shell/model.js
// that decide who stands on the stage, what the plates and the side strip say, and the podium; and
// the nameplate layer (stagePlates.js) on the HUD's fake DOM.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as nodeModule from 'node:module';
import { readFileSync } from 'node:fs';
import { TEAM } from '../shared/constants.js';
import { createFakeDom } from '../client/src/ui/hud/dev/fakeDom.js';
import { LINEUP_SIZE, lobbySides, sideStrip, sideRow, lineupPlate, plateKick, podiumOf, lobbySetup } from '../client/src/ui/shell/model.js';

// stagePlates.js reaches progressKit.js, which imports its style sheet; under Node it is an empty module.
const canStubCss = typeof nodeModule.registerHooks === 'function';
if (canStubCss) {
  nodeModule.registerHooks({
    load(url, context, nextLoad) {
      if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true };
      return nextLoad(url, context);
    },
  });
}
const domOpts = canStubCss ? {} : { skip: 'node:module registerHooks is not available in this Node version' };

const human = (id, name, team, more = {}) => ({ id, name, team, isBot: false, isHost: false, level: 4, ready: false, ping: 40, title: '', card: 'card_basic', ...more });
const bot = (id, name, team) => ({ id, name, team, isBot: true, isHost: false, level: 0, ready: false, ping: 0, title: '', card: 'card_basic' });
const room = (mode, players, maxPlayers = 12) => ({ code: 'ABCDE', hostId: players.find((p) => p.isHost)?.id ?? 0, phase: 'lobby', settings: { mode, mapId: 'drydock' }, players, maxPlayers });
const ids = (list) => list.map((p) => p.id);

// ------------------------------------------------------------- the lineup ---

test('lobby sides, TDM: your team stands, you first then room order; the other team is the strip', () => {
  const players = [human(1, 'Halden', TEAM.BRAVO, { isHost: true }), human(2, 'Vik', TEAM.ALPHA), bot(3, 'Osei', TEAM.ALPHA), bot(4, 'Holt', TEAM.BRAVO), human(5, 'Mira', TEAM.ALPHA)];
  const s = lobbySides(room('tdm', players), 5);
  assert.equal(s.tdm, true);
  assert.equal(s.me, players[4]);
  assert.equal(s.myTeam, TEAM.ALPHA);
  assert.deepEqual(ids(s.lineup), [5, 2, 3], 'you, then your team in room order');
  assert.deepEqual(ids(s.others), [1, 4]);
  assert.equal(s.otherTeam, TEAM.BRAVO);
  assert.equal(lobbySides(room('tdm', players), 1).otherTeam, TEAM.ALPHA);
});

test('lobby sides, FFA: everyone is on your side; the lineup stands the first six, the strip lists the rest', () => {
  const players = Array.from({ length: 9 }, (_, i) => human(i + 1, `P${i + 1}`, TEAM.NONE));
  const s = lobbySides(room('ffa', players), 4);
  assert.equal(s.tdm, false);
  assert.equal(LINEUP_SIZE, 6);
  assert.deepEqual(ids(s.lineup), [4, 1, 2, 3, 5, 6]);
  assert.deepEqual(ids(s.others), [7, 8, 9]);
  assert.equal(s.otherTeam, TEAM.NONE);
});

test('lobby sides: a client missing from the room stands nobody of its own; a room without players is empty', () => {
  const players = [human(1, 'A', TEAM.ALPHA), human(2, 'B', TEAM.BRAVO)];
  const s = lobbySides(room('tdm', players), 9);
  assert.equal(s.me, null);
  assert.deepEqual(ids(s.lineup), [], 'no team to stand');
  assert.deepEqual(ids(s.others), [1, 2]);
  const f = lobbySides(room('ffa', players), 9);
  assert.deepEqual(ids(f.lineup), [1, 2]);
  assert.deepEqual(lobbySides(null, 1).lineup, []);
});

test('lobby sides, TDM: teammates beyond the six on stage are kept as the overflow (the server caps no team)', () => {
  const players = [
    ...Array.from({ length: 9 }, (_, i) => human(i + 1, `A${i + 1}`, TEAM.ALPHA)),
    human(20, 'B1', TEAM.BRAVO),
  ];
  const s = lobbySides(room('tdm', players), 3);
  assert.deepEqual(ids(s.lineup), [3, 1, 2, 4, 5, 6]);
  assert.deepEqual(ids(s.extra), [7, 8, 9], 'players 7 and up are somewhere');
  assert.deepEqual(ids(s.others), [20]);
  assert.deepEqual(lobbySides(room('tdm', players.slice(0, 6)), 3).extra, [], 'six fit');
  // FFA: the rest of the room is the strip itself, nobody is overflow.
  assert.deepEqual(lobbySides(room('ffa', players), 3).extra, []);
  assert.deepEqual(lobbySides(room('tdm', players), 99).extra, [], 'not in the room: no team of yours');
});

test('side strip, TDM: the other team counted without a cap, the switch whenever the server allows it, open places from the room', () => {
  const alpha = Array.from({ length: 3 }, (_, i) => human(i + 1, `A${i + 1}`, TEAM.ALPHA));
  const bravo = Array.from({ length: 7 }, (_, i) => human(i + 10, `B${i + 1}`, TEAM.BRAVO));
  const r = room('tdm', [...alpha, ...bravo], 12);
  const strip = sideStrip(r, lobbySides(r, 1));
  assert.deepEqual([strip.name, strip.vs, strip.count, strip.empty], ['Bravo', 'VS', '7', false]);
  assert.equal(strip.canSwitch, true, 'seven on the other side: still a switch (no team cap)');
  assert.equal(strip.switchTeam, TEAM.BRAVO);
  assert.equal(strip.switchLabel, 'Join Bravo');
  assert.equal(strip.open, 0, 'two seats left in the room, none shown past six rows');
  const small = room('tdm', [human(1, 'A', TEAM.ALPHA), human(2, 'B', TEAM.BRAVO)], 12);
  assert.equal(sideStrip(small, lobbySides(small, 1)).open, 5, 'up to six rows, while the room has seats');
  const full = room('tdm', [human(1, 'A', TEAM.ALPHA), human(2, 'B', TEAM.BRAVO), human(3, 'C', TEAM.ALPHA)], 3);
  assert.equal(sideStrip(full, lobbySides(full, 1)).open, 0, 'a full room has no open place');
  const ending = { ...r, phase: 'match' };
  assert.equal(sideStrip(ending, lobbySides(ending, 1)).canSwitch, false, 'teams are locked during a match');
  const away = lobbySides(r, 99);
  assert.equal(sideStrip(r, away).canSwitch, false, 'not in the room');
  const ffa = room('ffa', [human(1, 'A', 0)], 12);
  assert.equal(sideStrip(ffa, lobbySides(ffa, 1)).canSwitch, false);
});

test('side strip, TDM: your team section lists the overflow, counted, with the host kick', () => {
  const players = Array.from({ length: 8 }, (_, i) => human(i + 1, `A${i + 1}`, TEAM.ALPHA, i === 0 ? { isHost: true } : {}));
  const r = room('tdm', players, 12);
  const sides = lobbySides(r, 1);
  const strip = sideStrip(r, sides);
  assert.deepEqual([strip.mates, strip.matesCount], [true, '+2']);
  const rows = sides.extra.map((p) => sideRow(p, { you: 1, host: true }));
  assert.deepEqual(rows.map((x) => [x.id, x.kick]), [[7, true], [8, true]]);
  const few = room('tdm', players.slice(0, 4), 12);
  assert.equal(sideStrip(few, lobbySides(few, 1)).mates, false);
});

test('lobby sides: a TDM player still on TEAM.NONE stands with the others on no team', () => {
  const players = [human(1, 'A', TEAM.NONE), human(2, 'B', TEAM.NONE), human(3, 'C', TEAM.BRAVO)];
  const s = lobbySides(room('tdm', players), 1);
  assert.deepEqual(ids(s.lineup), [1, 2]);
  assert.deepEqual(ids(s.others), [3]);
});

// ------------------------------------------------------------- the strip ---

test('side strip: FFA counts the room against its cap and hides when nobody is left over', () => {
  const players = [human(1, 'A', 0), human(2, 'B', 0)];
  const r = room('ffa', players, 12);
  const strip = sideStrip(r, lobbySides(r, 1));
  assert.deepEqual([strip.name, strip.vs, strip.count, strip.open, strip.empty, strip.canSwitch], ['Also in', '', '2 / 12', 0, true, false]);
});

test('side strip rows: level, bot, host, ready, ping bars, and the kick for the host only, never on yourself', () => {
  const p = human(7, 'Rook', TEAM.BRAVO, { level: 0, ready: true, ping: 120 });
  assert.deepEqual(sideRow(p, { you: 1, host: true }), { id: 7, name: 'Rook', level: 1, bot: false, host: false, ready: true, bars: 2, kick: true });
  assert.equal(sideRow(p, { you: 1, host: false }).kick, false);
  assert.equal(sideRow(p, { you: 7, host: true }).kick, false);
  const b = sideRow(bot(8, 'Holt', TEAM.BRAVO), { you: 1, host: true });
  assert.deepEqual([b.bot, b.ready, b.bars], [true, null, null], 'a bot has no ready state and no ping');
  const h = sideRow(human(9, 'Host', TEAM.BRAVO, { isHost: true }), { you: 1, host: false });
  assert.deepEqual([h.host, h.ready], [true, null], 'the host has no ready state');
});

// ------------------------------------------------------------- the plates ---

test('lineup plates: you, host, bot, ready; in FFA everyone else is an enemy', () => {
  const me = human(2, 'Vik', TEAM.ALPHA, { level: 12, title: 'Warden', card: 'card_dusk' });
  assert.deepEqual(lineupPlate(me, 2, true), { id: 2, name: 'Vik', level: 12, title: 'Warden', card: 'card_dusk', you: true, host: false, bot: false, ready: false, side: 'ally' });
  assert.equal(lineupPlate(human(3, 'M', 1, { ready: true }), 2, true).ready, true);
  assert.equal(lineupPlate(human(3, 'M', 1, { isHost: true }), 2, true).ready, null);
  assert.equal(lineupPlate(bot(4, 'O', 1), 2, true).ready, null);
  assert.equal(lineupPlate(human(3, 'M', 0), 2, false).side, 'enemy');
  assert.equal(lineupPlate(me, 2, false).side, 'ally');
});

test('plate kick: only the host sees it, and never on their own plate', () => {
  assert.equal(plateKick({ you: false }, true), true);
  assert.equal(plateKick({ you: true }, true), false);
  assert.equal(plateKick({ you: false }, false), false);
});

// ------------------------------------------------------------- the podium ---

const row = (id, name, team, score, kills = 0, deaths = 0, more = {}) => ({ id, name, team, score, kills, deaths, assists: 0, headshots: 0, isBot: false, ...more });

test('podium: the top three by score, #1 first; ranks, sides and stat lines', () => {
  const result = { mode: 'tdm', mvpId: 3, rows: [row(3, 'Mira', 1, 900, 9, 3), row(1, 'Vik', 1, 700, 7, 2), row(5, 'Holt', 2, 400, 4, 5), row(6, 'Osei', 2, 100, 1, 6)] };
  const p = podiumOf(result, 1);
  assert.deepEqual(p.map((s) => s.row.id), [3, 1, 5]);
  assert.deepEqual(p.map((s) => s.rank), ['#1', '#2', '#3']);
  assert.deepEqual(p.map((s) => s.side), ['ally', 'ally', 'enemy']);
  assert.deepEqual(p.map((s) => s.you), [false, true, false]);
  assert.equal(p[0].stat, '9 kills  /  3.00 K/D');
});

test('podium: the server\'s order stands (score, then kills, deaths, id); the gold MVP plate is the match MVP, nobody when nobody scored', () => {
  // Tied on score: the server put Holt first on kills.
  const tied = { mode: 'ffa', mvpId: 5, rows: [row(5, 'Holt', 0, 300, 6, 2), row(1, 'Vik', 0, 300, 3, 2), row(2, 'Mira', 0, 100, 1, 1)] };
  const p = podiumOf(tied, 1);
  assert.deepEqual(p.map((s) => s.row.id), [5, 1, 2]);
  assert.deepEqual(p.map((s) => s.mvp), [true, false, false]);
  const nobody = podiumOf({ mode: 'ffa', mvpId: 0, rows: [row(1, 'Vik', 0, 0), row(2, 'Mira', 0, 0)] }, 1);
  assert.deepEqual(nobody.map((s) => s.rank), ['#1', '#2']);
  assert.deepEqual(nobody.map((s) => s.mvp), [false, false], 'no MVP on the board, none on the podium');
});

test('podium: fewer than three players stand fewer soldiers; no rows, nobody', () => {
  const two = podiumOf({ mode: 'ffa', mvpId: 1, rows: [row(1, 'Vik', 0, 50, 5, 1), row(2, 'Rook', 0, 20, 2, 5)] }, 2);
  assert.deepEqual(two.map((s) => [s.row.id, s.rank, s.side]), [[1, '#1', 'enemy'], [2, '#2', 'ally']]);
  assert.equal(podiumOf({ mode: 'ffa', mvpId: 1, rows: [row(1, 'Vik', 0, 50)] }, 1).length, 1);
  assert.deepEqual(podiumOf({ mode: 'ffa', mvpId: 0, rows: [] }, 1), []);
  assert.deepEqual(podiumOf(null, 1), []);
});

// --------------------------------------------------- the plate layer (DOM) ---

/** The HUD's fake DOM, plus the two things the shell's builders use that the HUD never needs. */
function withDom(body) {
  const saved = globalThis.document;
  const dom = createFakeDom();
  const make = dom.document.createElement;
  dom.document.createElement = (tag) => {
    const el = make(tag);
    el.dataset = {};
    const props = {};
    const write = (n, v) => {
      props[n] = String(v);
      dom.writes.style++;
    };
    const style = { setProperty: write, removeProperty: (n) => void delete props[n], getPropertyValue: (n) => props[n] || '' };
    el.style = new Proxy(style, { get: (t, k) => (k in t ? t[k] : props[k] || ''), set: (t, k, v) => (write(k, v), true) });
    el.replaceChildren = (...kids) => {
      for (const k of [...el.children]) if (k.nodeType === 1) k.remove();
      el.children.length = 0;
      el.append(...kids);
    };
    return el;
  };
  dom.document.createElementNS = (ns, tag) => dom.document.createElement(tag);
  globalThis.document = dom.document;
  return Promise.resolve()
    .then(() => body(dom))
    .finally(() => {
      globalThis.document = saved;
    });
}

/** A stage and an engine that project x straight to the screen; z < 0 is behind the camera. */
function fakeStage() {
  const state = { anchors: [], free: [] };
  const ctx = {
    game: {
      stage: {
        anchors(out) {
          out.length = 0;
          out.push(...state.anchors);
          return out;
        },
        freeSlots(out) {
          out.length = 0;
          out.push(...state.free);
          return out;
        },
      },
    },
    engine: {
      project(x, y, z, at) {
        at.x = x * 100;
        at.y = (10 - y) * 100;
        at.behind = z < 0;
        return at;
      },
    },
  };
  return { state, ctx };
}

const plateOf = (dom, layer, name) => layer.children.find((el) => dom.byClass(el, 'st-plate__name') && dom.textOf(dom.byClass(el, 'st-plate__name')) === name);
const off = (el) => el.classList.contains('is-off');

test('plates: one per soldier at its anchor; off when its anchor is missing or behind the camera', domOpts, async () => {
  const { createStagePlates } = await import('../client/src/ui/shell/stagePlates.js');
  await withDom((dom) => {
    const { state, ctx } = fakeStage();
    const plates = createStagePlates(ctx);
    plates.set([{ id: 1, name: 'Vik', you: true, level: 3 }, { id: 2, name: 'Mira', level: 5 }, { id: 3, name: 'Osei', bot: true }]);
    state.anchors = [{ id: 2, x: 1, y: 2, z: 1 }, { id: 1, x: 3, y: 4, z: 1 }, { id: 3, x: 5, y: 6, z: -1 }];
    plates.update();
    const vik = plateOf(dom, plates.el, 'Vik');
    const mira = plateOf(dom, plates.el, 'Mira');
    const osei = plateOf(dom, plates.el, 'Osei');
    assert.ok(vik.style.transform.startsWith('translate3d(300.0px, 600.0px, 0)'), vik.style.transform);
    assert.ok(mira.style.transform.startsWith('translate3d(100.0px, 800.0px, 0)'), 'each id follows its own anchor');
    assert.equal(off(osei), true, 'behind the camera');
    assert.equal(off(vik) || off(mira), false);
    state.anchors = [{ id: 2, x: 1, y: 2, z: 1 }];
    plates.update();
    assert.equal(off(vik), true, 'no anchor (not standing yet)');
    // A plate the list drops goes; clear empties the layer.
    plates.set([{ id: 2, name: 'Mira' }]);
    assert.ok(plateOf(dom, plates.el, 'Vik') === undefined);
    plates.clear();
    assert.equal(plates.el.children.length, 0);
  });
});

test('plates: a frame where nothing moved writes nothing (no style, class or tree write)', domOpts, async () => {
  const { createStagePlates } = await import('../client/src/ui/shell/stagePlates.js');
  await withDom((dom) => {
    const { state, ctx } = fakeStage();
    const plates = createStagePlates(ctx, { onInvite() {} });
    plates.set([{ id: 1, name: 'Vik' }, { id: 2, name: 'Mira' }]);
    state.anchors = [{ id: 1, x: 1, y: 2, z: 1 }, { id: 2, x: 3, y: 4, z: 1 }];
    state.free = [{ index: 4, x: 5, y: 2, z: 1 }];
    plates.update();
    plates.update();
    const before = { ...dom.writes };
    plates.update();
    assert.deepEqual(dom.writes, before, 'a still frame');
    state.anchors[0] = { id: 1, x: 1.0004, y: 2, z: 1 };
    plates.update();
    assert.deepEqual(dom.writes, before, 'under a tenth of a pixel is still');
    state.anchors[0] = { id: 1, x: 1.5, y: 2, z: 1 };
    plates.update();
    assert.equal(dom.writes.style - before.style, 1, 'one plate moved: one write');
    assert.ok(plateOf(dom, plates.el, 'Vik').style.transform.startsWith('translate3d(150.0px'));
  });
});

test('plates: ghost invites over free slots only when the screen offers invites', domOpts, async () => {
  const { createStagePlates } = await import('../client/src/ui/shell/stagePlates.js');
  await withDom((dom) => {
    const { state, ctx } = fakeStage();
    state.free = [{ index: 4, x: 1, y: 2, z: 1 }, { index: 5, x: 2, y: 2, z: -1 }];
    const quiet = createStagePlates(ctx);
    quiet.update();
    assert.equal(quiet.el.children.filter((el) => el.classList.contains('st-ghost')).length, 0, 'the podium has none');
    let invited = 0;
    const lobby = createStagePlates(ctx, { onInvite: () => invited++ });
    lobby.update();
    const ghosts = lobby.el.children.filter((el) => el.classList.contains('st-ghost'));
    assert.equal(ghosts.length, 1, 'the slot behind the camera gets none');
    assert.equal(off(ghosts[0]), false);
    ghosts[0].fire('click');
    assert.equal(invited, 1);
    state.free = [];
    lobby.update();
    assert.equal(off(ghosts[0]), true);
  });
});

test('plates: an empty slot\'s stand-in spans a soldier\'s height there, from its ground to a helmet\'s top, at any screen size', domOpts, async () => {
  const { createStagePlates, GHOST_TOP_M } = await import('../client/src/ui/shell/stagePlates.js');
  await withDom((dom) => {
    const { state, ctx } = fakeStage();
    // The fake projection puts y metres at (10 - y) * 100 px (screen y grows down): a slot on ground 0.5 m.
    state.free = [{ index: 4, x: 2, y: 0.5 + 1.98, z: 1, ground: 0.5 }];
    const plates = createStagePlates(ctx, { onInvite() {} });
    plates.update();
    const g = plates.el.children.find((el) => el.classList.contains('st-ghost'));
    assert.ok(g.style.transform.startsWith(`translate3d(200.0px, ${((10 - 0.5 - GHOST_TOP_M) * 100).toFixed(1)}px, 0)`), g.style.transform);
    assert.equal(g.style.height, `${(GHOST_TOP_M * 100).toFixed(1)}px`, 'a projected height, not a fixed one');
    assert.equal(g.classList.contains('is-sized'), true);
    assert.ok(GHOST_TOP_M > 1.6 && GHOST_TOP_M < 2);
  });
});

test('plates: the kick follows a host change even when no plate changed (HOST_CHANGED re-renders the same list)', domOpts, async () => {
  const { createStagePlates } = await import('../client/src/ui/shell/stagePlates.js');
  await withDom((dom) => {
    const { ctx } = fakeStage();
    let amHost = false;
    const kicked = [];
    const plates = createStagePlates(ctx, { onKick: (id) => kicked.push(id), canKick: (info) => plateKick(info, amHost) });
    const list = [{ id: 1, name: 'Vik', you: true }, { id: 2, name: 'Mira' }, { id: 3, name: 'Osei', bot: true }];
    const kickOf = (name) => dom.byClass(plateOf(dom, plates.el, name), 'st-plate__kick');
    plates.set(list);
    for (const name of ['Vik', 'Mira', 'Osei']) assert.equal(kickOf(name).classList.contains('is-hidden'), true, `${name}: not the host`);
    amHost = true; // the host left: you inherit it
    plates.set(list.map((x) => ({ ...x })));
    assert.equal(kickOf('Vik').classList.contains('is-hidden'), true, 'never on your own plate');
    assert.equal(kickOf('Mira').classList.contains('is-hidden'), false, 'every teammate, not only plates that changed');
    assert.equal(kickOf('Osei').classList.contains('is-hidden'), false);
    kickOf('Mira').fire('click');
    assert.deepEqual(kicked, [2]);
    amHost = false;
    plates.set(list);
    assert.equal(kickOf('Mira').classList.contains('is-hidden'), true);
  });
});

test('plates: the MVP style and the rank line come from the plate info', domOpts, async () => {
  const { createStagePlates } = await import('../client/src/ui/shell/stagePlates.js');
  await withDom((dom) => {
    const { ctx } = fakeStage();
    const plates = createStagePlates(ctx);
    plates.set([{ id: 1, name: 'Mira', rank: '#1', mvp: true, stat: '9 kills' }, { id: 2, name: 'Vik', rank: '#2', mvp: false }]);
    const mira = plateOf(dom, plates.el, 'Mira');
    const vik = plateOf(dom, plates.el, 'Vik');
    assert.equal(mira.classList.contains('st-plate--mvp'), true);
    assert.equal(vik.classList.contains('st-plate--mvp'), false);
    assert.equal(dom.textOf(dom.byClass(mira, 'st-plate__rank')), '#1');
    assert.equal(dom.textOf(dom.byClass(mira, 'st-plate__sub')), '9 kills');
  });
});

// ------------------------------------------------- the end screen (DOM) ---

/** A finished FFA match, a room, and the end screen on the fake DOM, seeked to its end. */
async function endScreen(dom, { profile = { kind: 'guest', degraded: false }, progress = null } = {}) {
  const { createPostmatchScreen } = await import('../client/src/ui/shell/screenPostmatch.js');
  const { createEventBus } = await import('../shared/events.js');
  const result = {
    matchId: 1, mode: 'ffa', reason: 'score', mapId: 'drydock', durationMs: 60000, draw: false, winnerId: 1, winnerTeam: 0, teamScores: [0, 0], mvpId: 1, returnAt: 20000,
    rows: [row(1, 'Mira', 0, 900, 9, 3), row(2, 'Vik', 0, 700, 7, 2), row(3, 'Holt', 0, 400, 4, 5)],
  };
  const shown = [];
  const ctx = {
    events: createEventBus(),
    params: { uiSeek: 'end' },
    settings: { get: () => '' },
    input: null,
    engine: { project: (x, y, z, at) => at },
    game: {
      getResult: () => result,
      getLocalId: () => 2,
      getPlayer: () => null,
      getProgress: () => progress,
      getProfile: () => profile,
      getAccountConfig: () => null,
      getRoom: () => ({ settings: { isPublic: false }, players: [] }),
      isHost: () => true,
      getServerTime: () => 0,
      stage: { show: (kind, roster) => shown.push([kind, roster.map((r) => r.id)]), hide() {}, anchors: (out) => ((out.length = 0), out), freeSlots: (out) => ((out.length = 0), out) },
    },
  };
  const screen = createPostmatchScreen(ctx, { sound() {}, toast() {} });
  screen.show();
  screen.update(1 / 60, { time: 0 });
  const main = dom.byClass(screen.el, 'st-post__main');
  const tabs = dom.byClass(screen.el, 'st-tabs');
  const [summary, scoreboard] = tabs.children;
  return { screen, main, tabs, summary, scoreboard, shown, quiet: dom.byClass(screen.el, 'sh-post__quiet') };
}

/** A window the screens can listen on. */
function withWindow(body) {
  const saved = globalThis.window;
  globalThis.window = { addEventListener() {}, removeEventListener() {} };
  return Promise.resolve(body()).finally(() => {
    globalThis.window = saved;
  });
}

test('post-match without progress: the podium and your match stay; the tabs stay, and the scoreboard is never forced', domOpts, async () => {
  await withWindow(() =>
    withDom(async (dom) => {
      const s = await endScreen(dom);
      assert.equal(s.main.classList.contains('is-quiet'), true, 'nothing to reward');
      assert.equal(s.main.classList.contains('is-board'), false, 'the summary (podium, your match) stays up');
      assert.equal(s.tabs.classList.contains('is-hidden'), false, 'the tabs stay');
      assert.deepEqual(s.shown.at(-1), ['podium', [1, 2, 3]]);
      s.scoreboard.fire('click');
      assert.equal(s.main.classList.contains('is-board'), true);
      assert.equal(s.screen.el.classList.contains('is-board'), true, 'the header\'s tally and your match step aside for the sheet');
      assert.match(rulesFor('postmatchStage.css', '.st-post.is-board .st-post__head .sh-post__tally'), /visibility:\s*hidden/);
      s.screen.update(1 / 60, { time: 0 });
      s.summary.fire('click');
      s.screen.update(1 / 60, { time: 0 });
      assert.equal(s.main.classList.contains('is-board'), false, 'and the player can get back');
      assert.equal(s.screen.el.classList.contains('is-board'), false);
      s.screen.hide();
      s.screen.dispose();
      const d = await endScreen(dom, { profile: { kind: 'account', degraded: true } });
      assert.equal(dom.textOf(d.quiet), 'Progress is not being saved right now.');
      assert.equal(d.main.classList.contains('is-board'), false);
      assert.equal(d.tabs.classList.contains('is-hidden'), false);
      d.screen.hide();
      d.screen.dispose();
    }),
  );
});

test('the scoreboard sheet shows only on its tab', () => {
  const sheet = (sel) => rulesFor('postmatchStage.css', sel);
  assert.match(sheet('.st-post .st-post__main.is-board .sh-post__boards'), /display:\s*grid/);
  assert.equal(sheet('.st-post .st-post__main.is-quiet:not(.is-board) .sh-post__boards'), '', 'never on the quiet state alone');
});

// ---------------------------------------------------- the lobby (DOM) ---

/** A host's TDM lobby on the fake DOM. */
async function lobbyScreen(dom, { host = true, phase = 'lobby' } = {}) {
  const { createLobbyScreen } = await import('../client/src/ui/shell/screenLobby.js');
  const { createEventBus, EV } = await import('../shared/events.js');
  const players = [human(1, 'Vik', TEAM.ALPHA, { isHost: host }), human(2, 'Mira', TEAM.ALPHA, { isHost: !host }), bot(3, 'Holt', TEAM.BRAVO)];
  const r = { ...room('tdm', players), phase, settings: { mode: 'tdm', mapId: 'drydock', scoreLimit: 50, timeLimit: 10, botCount: 1, botDifficulty: 'regular', isPublic: false } };
  const events = createEventBus();
  const sent = [];
  for (const name of [EV.UI_KICK, EV.UI_SET_TEAM, EV.UI_UPDATE_ROOM_SETTINGS]) events.on(name, (p) => sent.push([name, p]));
  const ctx = {
    events,
    params: {},
    settings: { get: (k) => (k === 'loadout' ? { primary: 'kr7', secondary: 'p9', tactical: 'flashbang' } : '') },
    engine: { project: (x, y, z, at) => at },
    game: {
      getRoom: () => r,
      getLocalId: () => 1,
      isHost: () => host,
      getMatch: () => null,
      getPlayerName: (id) => players.find((p) => p.id === id)?.name || '',
      getSelectableMaps: () => [{ id: 'drydock', name: 'Drydock', blurb: '' }],
      getLoadout: () => null,
      getProfile: () => null,
      stage: { show() {}, hide() {}, anchors: (out) => ((out.length = 0), out), freeSlots: (out) => ((out.length = 0), out) },
    },
  };
  const screen = createLobbyScreen(ctx, { openPanel() {}, toast() {} });
  return { screen, room: r, sent, events, roomState: () => events.emit(EV.ROOM_STATE, r), find: (cls) => dom.byClass(screen.el, cls) };
}

/** A browser-ish global scope for a screen: window, location, the keyboard. */
function withPage(body) {
  const saved = { window: globalThis.window, location: globalThis.location };
  globalThis.window = { addEventListener() {}, removeEventListener() {} };
  globalThis.location = { hostname: 'unkneel.test', origin: 'https://unkneel.test' };
  return Promise.resolve(body()).finally(() => Object.assign(globalThis, saved));
}

const inside = (node, root) => {
  for (let n = node; n; n = n.parentElement) if (n === root) return true;
  return false;
};

test('lobby keys: the strip, the menu and the call to action are arrow groups; the primary does not claim the focus', domOpts, async () => {
  await withPage(() =>
    withDom(async (dom) => {
      const l = await lobbyScreen(dom);
      l.screen.show();
      assert.equal(l.find('st-nav').dataset.nav, 'h');
      assert.equal(l.find('st-cta__row').dataset.nav, 'h');
      const lists = l.find('st-side').children.flatMap((c) => (c.classList.contains('st-side__list') ? [c] : c.children.filter((k) => k.classList?.contains('st-side__list'))));
      assert.equal(lists.length, 2, 'your team and the other side');
      for (const list of lists) assert.equal(list.dataset.nav, 'v');
      assert.equal('autofocus' in l.find('st-btn--primary').dataset, false, 'Enter is chat, never START');
      assert.equal(l.find('st-nav__btn--leave').dataset.sound, 'back', 'leaving sounds like going back');
      assert.ok(dom.document.activeElement === null, 'showing the lobby moves no focus');
      l.screen.hide();
      l.screen.dispose();
    }),
  );
});

test('lobby drawer: closed it is inert; open, the strip and the menu are, and the focus goes in and comes back to GAME SETUP', domOpts, async () => {
  await withPage(() =>
    withDom(async (dom) => {
      for (const host of [true, false]) {
        const l = await lobbyScreen(dom, { host });
        l.screen.show();
        const drawer = l.find('st-drawer');
        const side = l.find('st-side');
        const nav = l.find('st-nav');
        const setup = l.find('st-btn--ghost');
        assert.deepEqual([drawer.inert, side.inert, nav.inert], [true, false, false], 'closed: out of the Tab order');
        setup.fire('click');
        assert.deepEqual([drawer.inert, side.inert, nav.inert], [false, true, true], 'open: only what can be seen');
        assert.ok(inside(dom.document.activeElement, drawer), `${host ? 'host' : 'guest'}: the focus goes into the drawer`);
        l.find('st-drawer__close').fire('click');
        assert.equal(drawer.inert, true);
        assert.ok(dom.document.activeElement === setup, 'and back to the button that opened it');
        // Left with the drawer open (a match started): showing again closes it without a focus jump.
        setup.fire('click');
        l.screen.hide();
        dom.document.activeElement = null;
        l.screen.show();
        assert.equal(drawer.inert, true);
        assert.ok(dom.document.activeElement === null, 'the drawer reset on show moves nothing');
        l.screen.hide();
        l.screen.dispose();
      }
    }),
  );
});

test('lobby setup: the host edits it in the lobby only; while the room ends a match it reads as the rules', () => {
  assert.deepEqual(lobbySetup({ host: true, isEnding: false, sittingOut: false }).editable, true);
  assert.equal(lobbySetup({ host: true, isEnding: false }).label, 'Game setup');
  const ending = lobbySetup({ host: true, isEnding: true, sittingOut: false });
  assert.deepEqual([ending.editable, ending.label, ending.bannerTitle], [false, 'Match rules', 'Match ending']);
  assert.equal(lobbySetup({ host: true, isEnding: true, sittingOut: true }).bannerTitle, 'Match in progress');
  const guest = lobbySetup({ host: false, isEnding: false });
  assert.deepEqual([guest.editable, guest.label, guest.tag], [false, 'Match rules', 'Host only']);
});

/** Every control of the match setup, by the classes the controls carry. */
function setupControls(dom, drawer) {
  const out = [];
  const walk = (n) => {
    if (n.nodeType !== 1) return;
    if (['bl-seg__opt', 'bl-select__trigger', 'bl-stepper__btn'].some((c) => n.classList.contains(c))) out.push(n);
    n.children.forEach(walk);
  };
  walk(drawer);
  return out;
}

test('lobby setup while the room ends a match: the host\'s controls are locked, the drawer says why, the button reads MATCH RULES', domOpts, async () => {
  await withPage(() =>
    withDom(async (dom) => {
      const open = await lobbyScreen(dom, { host: true });
      open.screen.show();
      const live = setupControls(dom, open.find('st-drawer'));
      assert.ok(live.length > 10);
      assert.ok(live.some((c) => !c.disabled), 'the host edits the lobby\'s setup');
      assert.equal(dom.textOf(open.find('st-btn--ghost')), 'Game setup');
      open.screen.hide();
      open.screen.dispose();
      const l = await lobbyScreen(dom, { host: true, phase: 'match' });
      l.screen.show();
      const drawer = l.find('st-drawer');
      for (const c of setupControls(dom, drawer)) assert.equal(c.disabled, true, 'updateSettings is lobby-only: no edit the server refuses');
      assert.equal(dom.textOf(l.find('st-btn--ghost')), 'Match rules');
      assert.match(dom.textOf(dom.byClass(drawer, 'st-drawer__ending')), /Match ending.*wrapping up/);
      l.screen.hide();
      l.screen.dispose();
    }),
  );
});

test('lobby strip: a ping change patches the bars in place (no rebuild: a focused kick keeps its focus); the ready meter only rebuilds on a ready change', domOpts, async () => {
  await withPage(() =>
    withDom(async (dom) => {
      const l = await lobbyScreen(dom);
      l.room.players.push(human(4, 'Rook', TEAM.BRAVO, { ping: 40 }));
      l.screen.show();
      const list = l.find('st-side').children.find((c) => c.classList.contains('st-side__list'));
      const rook = list.children.find((row) => dom.textOf(row).includes('Rook'));
      const bars = dom.byClass(rook, 'st-ping');
      assert.equal(bars.dataset.level, '4');
      const meter = l.find('st-meter');
      const ticks = meter.children.slice();
      l.room.players[3] = { ...l.room.players[3], ping: 200 };
      l.roomState();
      const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
      assert.ok(list.children.find((row) => dom.textOf(row).includes('Rook')) === rook, 'the same row');
      assert.equal(bars.dataset.level, '1', 'its bars patched');
      assert.equal(bars.title, '200 ms', 'and its tooltip (the property: in a browser it is the attribute)');
      assert.ok(same(meter.children, ticks), 'nobody\'s readiness changed: the meter is not rebuilt');
      l.room.players[3] = { ...l.room.players[3], ready: true };
      l.roomState();
      assert.ok(!same(meter.children, ticks));
      assert.equal(meter.children.filter((i) => i.classList.contains('on')).length, 1);
      l.screen.hide();
      l.screen.dispose();
    }),
  );
});

test('focusables: nothing under an inert ancestor (the closed drawer) is in the Tab order', async () => {
  const { focusables } = await import('../client/src/ui/shell/dom.js');
  const el = (inert) => ({ getAttribute: () => null, offsetParent: {}, getClientRects: () => [1], closest: (sel) => (sel === '[inert]' && inert ? {} : null) });
  const a = el(false);
  const b = el(true);
  const c = el(false);
  assert.deepEqual(focusables({ querySelectorAll: () => [a, b, c] }), [a, c]);
});

test('a focused plate kick is visible (it is 0 wide until hovered)', () => {
  assert.match(rulesFor('stageKit.css', '.st-plate:focus-within .st-plate__kick'), /width:\s*calc\(18/);
  assert.match(rulesFor('stageKit.css', '.st-plate__kick:focus-visible'), /width:\s*calc\(18/);
});

// ------------------------------------------------------- the style sheets ---

/** The declarations of every rule whose selector list holds exactly `selector` (comments dropped). */
function rulesFor(file, selector) {
  const css = readFileSync(new URL(`../client/src/ui/shell/${file}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const out = [];
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) if (m[1].trim().split(/\s*,\s*/).includes(selector)) out.push(m[2]);
  return out.join(';');
}

test('the stage gold is the CTA token: home, lobby and end screen derive it, none hard-codes it', () => {
  for (const file of ['stageKit.css', 'lobby.css', 'postmatchStage.css', 'menuStage.css']) {
    const css = readFileSync(new URL(`../client/src/ui/shell/${file}`, import.meta.url), 'utf8');
    assert.doesNotMatch(css, /245,\s*184,\s*63|#f5b83f\s*;|#ffd47a/i, `${file}: a hard-coded gold`);
  }
  assert.match(rulesFor('stageKit.css', '.st-screen'), /--st-gold:\s*var\(--bl-color-cta/);
});

test('the stage glass is a gradient only: no backdrop blur re-blurring the live world every frame', () => {
  const glass = rulesFor('stageKit.css', '.st-glass');
  assert.match(glass, /background:\s*var\(--st-glass\)/);
  assert.doesNotMatch(glass, /backdrop-filter/);
  // The sheets up only while opened keep theirs: what they cover must not read through.
  assert.match(rulesFor('lobby.css', '.st-lobby.is-setup .st-drawer'), /backdrop-filter:\s*blur/);
  assert.match(rulesFor('postmatchStage.css', '.st-post .st-post__main.is-board .sh-post__boards'), /backdrop-filter:\s*blur/);
});

test('the end screen scales by --u alone: no tall-window rules enlarging the reward strip a second time', () => {
  const css = readFileSync(new URL('../client/src/ui/shell/postmatch.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /@media\s*\(min-height:\s*900px\)/);
});

test('the podium\'s plates wait under the outcome slam, like every block of the end screen', () => {
  assert.match(rulesFor('postmatchStage.css', '.sh-post.is-slam .st-plates'), /opacity:\s*0/);
});

test('post-match takes the pointer: a click anywhere on the end screen reaches its skip (the stage kit lets clicks through)', () => {
  assert.match(rulesFor('stageKit.css', '.st-screen'), /pointer-events:\s*none/, 'the kit default');
  assert.match(rulesFor('postmatchStage.css', '.st-post.sh-post'), /pointer-events:\s*auto/);
});
