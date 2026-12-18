// Play of the Match on the game's side (CONTRACT 7.5 "Play of the Match"): game/killcam.js fed a match, then its
// end (session.onMatchEnd -> matchEnd). The live world's beat, the title card (the lead's warm under it, the cut
// waiting for what is being made), the replay from the star's eyes (the earlier victims fall, the last is held), the
// hold fading out, then MATCH_END once; a skip (the HUD's, or the jump key), a closed match, a new match (flushed
// first), a late joiner (none: MATCH_END at once).
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { EV, createEventBus } from '../shared/events.js';
import { createKillcam, KILLCAM, POTM_SHOW, FINALE } from '../client/src/game/killcam.js';
import { PFLAG, PHASE, BUTTON } from '../shared/constants.js';
import { WEAPONS, causeIndex } from '../shared/weapons.js';
import { eyeHeight } from '../shared/pose.js';
import { initMaps, loadMap } from '../shared/maps/index.js';
import { createWorld } from '../shared/sim/world.js';

let world = null;
before(async () => {
  await initMaps({ build: true });
  world = createWorld(await loadMap('testrange'));
});

const YOU = 1;
const STAR = 5;
const TICK_MS = 1000 / 60;
const KR7 = WEAPONS.kr7.index;
const GUN = causeIndex('kr7');
const T0 = 80_000;
const at = (s) => Math.round(s * 60);
const NAMES = { 1: 'Vasquez', 5: 'Brandt', 7: 'Marlow', 8: 'Okoro', 9: 'Reyes' };

function stub({ panel = null } = {}) {
  const events = createEventBus();
  const seen = [];
  events.on(EV.REPLAY_STATE, (p) => seen.push({ phase: p.phase, kind: p.kind, active: p.active, reason: p.reason, subjectId: p.subjectId, weapons: [...(p.weapons || [])], spares: p.spares, at: clock.wall }));
  const replayed = [];
  events.on(EV.REPLAY_EVENT, (p) => replayed.push({ ...p, at: clock.wall }));
  const ends = [];
  events.on(EV.MATCH_END, (p) => ends.push({ ...p, at: clock.wall }));
  const clock = { wall: 0 };
  const g = {
    ctx: { settings: { get: (k) => (k === 'fov' ? 90 : undefined) }, world, engine: null, shell: { getPanel: () => panel } },
    events, you: YOU, offline: false, match: {}, localDead: false,
    room: { settings: { mode: 'tdm' }, players: Object.keys(NAMES).map(Number).map((id) => ({ id, name: NAMES[id], team: id === YOU || id === STAR ? 1 : 2, isBot: id !== YOU, camo: id === STAR ? 'crimson' : 'stock' })) },
    getPlayerName: (id) => NAMES[id] || '',
    scopeZoom: { zoomFor: (def) => def.adsZoom },
    buttonsNow: 0,
    buttonSteps: 0,
  };
  const kc = createKillcam(g);
  return { g, kc, events, seen, replayed, ends, clock };
}

const kill = (tick, killer, victim, o = {}) => ({ type: 'kill', tick, killer, victim, cause: GUN, headshot: false, assists: [], dist: 12, medals: 0, streak: 1, score: 100, killerHp: 80, x: 0, y: 0, z: 0, dx: 0, dz: 1, lag: 0, ...o });

/**
 * A match: the star at (0, 0, 0) facing +z takes down three enemies standing 12 m ahead (a triple, the last at
 * 13 s), after the local player's single kill at 3 s; it ends on the last kill (its score limit).
 */
function match({ joinAtTick = 2, end = 13.05, firstTakedown = 10 } = {}) {
  const fights = [kill(at(3), YOU, 9), { type: 'spawn', tick: at(7.5), id: 9, x: 6, y: 0, z: 12, yaw: 0, w0: 0, w1: 0, tac: 0 },
    kill(at(firstTakedown), STAR, 7), kill(at(11.5), STAR, 8, { headshot: true }), kill(at(13), STAR, 9, { lag: 90 })];
  for (const k of fights) if (k.type === 'kill' && k.killer === STAR) {
    k.dx = 0;
    k.dz = 1;
  }
  const fire = [];
  for (const k of fights) if (k.type === 'kill' && k.killer === STAR) fire.push({ type: 'fire', tick: k.tick, id: STAR, w: KR7, seq: 1, ox: 0, oy: eyeHeight(0), oz: 0, ends: [0, 1.3, 12, 1] });
  const all = fights.concat(fire);
  const byTick = new Map();
  for (const ev of all) {
    if (!byTick.has(ev.tick)) byTick.set(ev.tick, []);
    byTick.get(ev.tick).push({ ...ev, time: T0 + ev.tick * TICK_MS });
  }
  const dead = new Set();
  const snaps = [];
  let pending = [];
  for (let tick = 1; tick <= at(end); tick++) {
    const evs = byTick.get(tick) || [];
    for (const ev of evs) {
      if (ev.type === 'kill') dead.add(ev.victim);
      if (ev.type === 'spawn') dead.delete(ev.id);
    }
    pending.push(...evs);
    if (tick % 2 !== 0 && tick !== at(end)) continue;
    if (tick < joinAtTick) {
      pending = [];
      continue;
    }
    const row = (id, x, z, yaw) => ({ id, flags: dead.has(id) ? PFLAG.ON_GROUND : PFLAG.ALIVE | PFLAG.ON_GROUND, x, y: 0, z, yaw, pitch: 0, weapon: KR7, health: 100, lean: 0 });
    snaps.push({
      tick, time: T0 + tick * TICK_MS, phase: tick < 60 ? PHASE.PREROUND : PHASE.LIVE,
      players: [row(STAR, 0, 0, 0), row(7, -3, 12, Math.PI), row(8, 3, 12, Math.PI), row(9, 6, 12, Math.PI)],
      self: { id: YOU, alive: !dead.has(YOU), x: 20, y: 0, z: -20, yaw: 0, pitch: 0, health: 100, lean: 0, slot: 0, weapons: ['kr7', 'm9'], onGround: true, crouchT: 0, sliding: false },
      projectiles: [], smokes: [], events: pending, teamScores: [0, 0], scores: null,
    });
    pending = [];
  }
  const kills = new Map();
  for (const k of fights) if (k.type === 'kill') kills.set(k.killer, (kills.get(k.killer) || 0) + 1);
  const result = {
    mode: 'tdm', reason: 'score', draw: false, winnerTeam: 1, winnerId: 0, teamScores: [0, 0],
    rows: Object.keys(NAMES).map(Number).map((id) => ({ id, team: id === YOU || id === STAR ? 1 : 2, kills: kills.get(id) || 0 })),
  };
  return { snaps, result };
}

/** Feed the match, end it, and step frames of 1/60 s until `until` wall seconds (or the end). */
function play(s, m, { frames = 60 * 12, onFrame = () => {} } = {}) {
  for (const snap of m.snaps) s.kc.record(snap);
  const plays = s.kc.matchEnd(m.result, () => s.events.emit(EV.MATCH_END, { result: m.result, outcome: 'victory' }), 'victory');
  for (let i = 0; i < frames && s.ends.length === 0; i++) {
    s.clock.wall = (i + 1) / 60;
    s.kc.update(1 / 60);
    onFrame(i);
  }
  return plays;
}

test('the match ends: beat, title card, the lead\'s warm, the cut, the replay from the star\'s eyes, the hold, the outcome moment, then MATCH_END once', async () => {
  const s = stub();
  const m = match();
  let titleAt = -1;
  let firstView = -1;
  let lastView = -1;
  let outroAt = -1;
  let eye = null;
  let victimId = 0;
  const plays = play(s, m, {
    onFrame: () => {
      const r = s.g.events && s.kc.hud.active ? s.kc.hud : null;
      if (r && r.phase === 'title' && titleAt < 0) { titleAt = s.clock.wall; victimId = r.victimId; }
      if (s.kc.viewing()) {
        if (firstView < 0) firstView = s.clock.wall;
        lastView = s.clock.wall;
        const pose = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, fov: 60 };
        s.kc.cameraPose(pose);
        eye = pose;
      }
      if (r && r.outro && outroAt < 0) outroAt = s.clock.wall;
    },
  });
  assert.equal(plays, true);
  assert.equal(victimId, 9, 'the record names the moment\u2019s held victim (the chain\u2019s last takedown, id 9), from the title card on');
  assert.equal(s.kc.hud.reason, 'done');
  assert.equal(s.ends.length, 1, 'MATCH_END exactly once');
  assert.deepEqual(s.seen.map((e) => `${e.phase}:${e.kind}`), ['lead:potm', 'play:potm', 'end:potm', 'end:finale']);
  const lead = s.seen[0];
  assert.equal(lead.subjectId, STAR);
  assert.ok(lead.weapons.includes(KR7), 'the star\'s gun is warmed');
  assert.ok(lead.spares >= 3, 'a body for each one it may draw');
  // The beat, then the card; the lead once the card is opaque; the cut no sooner than TITLE after the card.
  assert.ok(Math.abs(titleAt - POTM_SHOW.BEAT) < 0.02, `the card at ${titleAt}`);
  assert.ok(lead.at >= titleAt + POTM_SHOW.TITLE_IN - 1e-6 && lead.at < titleAt + POTM_SHOW.TITLE_IN + 0.04, `the lead at ${lead.at}`);
  assert.ok(firstView >= titleAt + POTM_SHOW.TITLE - 1e-6, `the cut at ${firstView}`);
  // The replay: about 5-7 s of it, from the star's eye; its hold fades out at its end; MATCH_END right after.
  const replaySeconds = lastView - firstView;
  assert.ok(replaySeconds > 4.6 && replaySeconds < 7.6, `the replay ran ${replaySeconds.toFixed(2)} s`);
  assert.ok(eye && Math.abs(eye.x) < 0.05 && Math.abs(eye.z) < 0.05 && Math.abs(eye.y - eyeHeight(0)) < 0.05, 'the camera is the star\'s eye');
  assert.ok(Math.abs(lastView - outroAt - POTM_SHOW.OUTRO) < 0.05, 'the last OUTRO seconds fade');
  // The outcome moment comes after the Play of the Match (7.5): the card over the frozen field, then the Debrief.
  const after = s.ends[0].at - lastView;
  assert.ok(after > FINALE.BEAT - 0.1 && after < FINALE.BEAT + 0.8, `the outcome moment, then the Debrief (${after.toFixed(2)} s)`);
  assert.equal(s.ends[0].outcome, 'victory');
});


test('the Play of the Match is over: the outcome moment comes next, the Debrief after it', () => {
  const s = stub();
  const m = match();
  for (const snap of m.snaps) s.kc.record(snap);
  s.kc.matchEnd(m.result, () => s.events.emit(EV.MATCH_END, { result: m.result, outcome: 'victory' }), 'victory');
  let frames = 0;
  while (s.kc.hud.kind === 'potm' && frames < 60 * 20) {
    s.kc.update(1 / 60);
    frames += 1;
  }
  assert.equal(s.ends.length, 0, 'the Debrief still waits for the outcome moment');
  assert.equal(s.kc.hud.kind, 'finale', 'the outcome moment is on');
  assert.equal(s.kc.hud.outcome, 'victory');
  assert.equal(s.kc.hud.cardLabel, 'Match Complete');
  assert.equal(s.kc.hud.cardName, 'CROWN 0 — 0 UNBOWED');
  assert.equal(s.kc.finaleActive(), true, 'the camera flies the map own flight for it');
  frames = 0;
  while (s.ends.length === 0 && frames < 60 * 10) {
    s.kc.update(1 / 60);
    frames += 1;
  }
  assert.equal(s.ends.length, 1, 'MATCH_END came once');
});

test('a skip of the Play of the Match goes straight to the Debrief: no outcome moment', () => {
  const s = stub();
  const m = match();
  for (const snap of m.snaps) s.kc.record(snap);
  s.kc.matchEnd(m.result, () => s.events.emit(EV.MATCH_END, { result: m.result, outcome: 'victory' }), 'victory');
  for (let i = 0; i < 60 * 3; i++) s.kc.update(1 / 60);
  assert.equal(s.kc.hud.kind, 'potm');
  s.g.buttonsNow = 0;
  s.g.buttonSteps = 1;
  s.kc.update(1 / 60);
  s.g.buttonsNow = BUTTON.JUMP;
  s.g.buttonSteps = 2;
  s.kc.update(1 / 60);
  assert.equal(s.ends.length, 1, 'the Debrief came at once');
});
test('the card carries the outcome: the match\'s word while the moment plays, gone with it', () => {
  const s = stub();
  const m = match();
  let onCard = '';
  let duringReplay = '';
  play(s, m, {
    onFrame: () => {
      if (s.kc.hud.phase === 'title' && !onCard) onCard = s.kc.hud.outcome;
      if (s.kc.viewing() && !duringReplay) duringReplay = s.kc.hud.outcome;
    },
  });
  assert.equal(onCard, 'victory', 'the card says how the match ended');
  assert.equal(duringReplay, 'victory', 'and the letterbox keeps it while the moment plays');
  assert.equal(s.kc.hud.outcome, '', 'the Debrief takes it: its own plate says it now');
});

test('the replay: the star\'s shots, the earlier victims fall when it kills them, the last is held as it stood', () => {
  const s = stub();
  const m = match();
  const views = [];
  // The star and its words are read while the replay plays: the outcome moment that follows clears them.
  const card = { name: '', words: [] };
  play(s, m, {
    onFrame: () => {
      if (!s.kc.viewing()) return;
      const v7 = s.kc.getViews().find((v) => v.id === 7);
      const v9 = s.kc.getViews().find((v) => v.id === 9);
      views.push({ t: s.clock.wall, alive7: !!v7 && v7.alive, alive9: !!v9 && v9.alive });
      card.name = s.kc.hud.subjectName;
      card.words = [...s.kc.hud.words];
    },
  });
  const kills = s.replayed.filter((e) => e.type === 'kill');
  assert.deepEqual(kills.map((e) => [e.victimId, e.held]), [[7, false], [8, false], [9, true]]);
  assert.ok(kills.every((e) => e.subject && e.killerId === STAR));
  assert.equal(s.replayed.filter((e) => e.type === 'fire' && e.subject).length, 3, 'its three shots, as its own');
  const fell7 = kills[0].at;
  assert.ok(views.filter((v) => v.t < fell7).every((v) => v.alive7), 'standing until its kill is shown');
  assert.ok(views.filter((v) => v.t > fell7 + 0.02).every((v) => !v.alive7), 'dead (its corpse) after');
  assert.ok(views.every((v) => v.alive9), 'the last victim held through the hold');
  assert.equal(card.name, 'Brandt');
  assert.deepEqual(card.words, ['Triple kill', 'Match winner', 'KR-7']);
});

test('the cut waits for what is being made (the lead\'s wait list), never past WARM_MAX', async () => {
  const s = stub();
  let release = null;
  s.events.on(EV.REPLAY_STATE, (p) => {
    if (p.phase === 'lead') p.wait.push(new Promise((r) => (release = r)));
  });
  const m = match();
  for (const snap of m.snaps) s.kc.record(snap);
  s.kc.matchEnd(m.result, () => s.events.emit(EV.MATCH_END, {}));
  const step = () => {
    s.clock.wall += 1 / 60;
    s.kc.update(1 / 60);
  };
  while (s.clock.wall < POTM_SHOW.BEAT + POTM_SHOW.TITLE + 0.3) step();
  assert.equal(s.kc.viewing(), false, 'held on the card while a link is pending');
  release();
  await new Promise((r) => setTimeout(r, 0));
  for (let i = 0; i < POTM_SHOW.WARM_FRAMES - 1; i++) step();
  assert.equal(s.kc.viewing(), false, 'and a few frames more (the warm draw\'s)');
  step();
  step();
  assert.equal(s.kc.viewing(), true);
  // A link that never comes: the card cuts in at WARM_MAX.
  const t = stub();
  t.events.on(EV.REPLAY_STATE, (p) => {
    if (p.phase === 'lead') p.wait.push(new Promise(() => {}));
  });
  for (const snap of m.snaps) t.kc.record(snap);
  t.kc.matchEnd(m.result, () => t.events.emit(EV.MATCH_END, {}));
  let cut = -1;
  for (let i = 0; i < 60 * 4 && cut < 0; i++) {
    t.clock.wall = (i + 1) / 60;
    t.kc.update(1 / 60);
    if (t.kc.viewing()) cut = t.clock.wall;
  }
  assert.ok(Math.abs(cut - (POTM_SHOW.BEAT + POTM_SHOW.TITLE_IN + POTM_SHOW.WARM_MAX)) < 0.06, `cut at ${cut}`);
});

test('skips: the HUD\'s (a free pointer) and the jump key, never in the first SKIP_GUARD; MATCH_END once, at once', () => {
  for (const how of ['hud', 'jump']) {
    const s = stub();
    const m = match();
    let asked = -1;
    play(s, m, {
      onFrame: () => {
        if (!s.kc.viewing()) return;
        if (s.kc.hud.progress < 0.01 && how === 'hud') s.events.emit(EV.UI_SKIP_REPLAY, {});
        if (s.kc.hud.progress > 0.3 && asked < 0) {
          asked = s.clock.wall;
          if (how === 'hud') s.events.emit(EV.UI_SKIP_REPLAY, {});
          else {
            s.g.buttonsNow = BUTTON.JUMP;
            s.g.buttonSteps++;
          }
        } else if (how === 'jump') {
          s.g.buttonsNow = 0;
          s.g.buttonSteps++;
        }
      },
    });
    assert.equal(s.kc.hud.reason, 'skip', how);
    assert.equal(s.ends.length, 1, `${how}: MATCH_END once`);
    assert.ok(s.ends[0].at - asked < 0.04, `${how}: at once`);
  }
});

test('a match or room that goes away under it: no MATCH_END (no Debrief to go to); a new match flushes it first', () => {
  const s = stub();
  const m = match();
  for (const snap of m.snaps) s.kc.record(snap);
  s.kc.matchEnd(m.result, () => s.events.emit(EV.MATCH_END, {}));
  for (let i = 0; i < 90; i++) s.kc.update(1 / 60);
  s.events.emit(EV.MATCH_CLOSED, {});
  for (let i = 0; i < 600; i++) s.kc.update(1 / 60);
  assert.equal(s.ends.length, 0);
  assert.equal(s.seen.at(-1).phase, 'end');
  assert.equal(s.seen.at(-1).reason, 'abort');
  // flush: the next match's announcement comes after this match's end.
  const f = stub();
  for (const snap of m.snaps) f.kc.record(snap);
  f.kc.matchEnd(m.result, () => f.events.emit(EV.MATCH_END, {}));
  for (let i = 0; i < 120; i++) f.kc.update(1 / 60);
  assert.equal(f.kc.holdsEnd(), true);
  f.kc.flush();
  assert.equal(f.ends.length, 1);
  assert.equal(f.kc.holdsEnd(), false);
  f.kc.flush();
  assert.equal(f.ends.length, 1, 'once');
});

test('none to play: a late joiner plays no replay but gets the outcome moment; a panel up at the end: MATCH_END at once, no moment', () => {
  const late = stub();
  const m = match({ joinAtTick: at(6) });
  for (const snap of m.snaps) late.kc.record(snap);
  const plays = late.kc.matchEnd(m.result, () => late.events.emit(EV.MATCH_END, {}));
  assert.equal(plays, true, 'the outcome moment plays (it is not the replay)');
  assert.equal(late.ends.length, 0, 'the Debrief waits for it');
  assert.equal(late.kc.hud.reason, 'finale');
  assert.equal(late.kc.hud.pickedReason, 'incomplete', 'the decline reason outlives the finale (the whole match was not seen)');
  assert.equal(late.seen.length, 0, 'no replay was played');
  for (let i = 0; i < 60 * 4; i++) late.kc.update(1 / 60);
  assert.equal(late.ends.length, 1, 'MATCH_END came once');
  // The next match starts clean: the old verdict is gone, and stays gone until that match's own end.
  late.events.emit(EV.MATCH_INCOMING, { match: {} });
  assert.equal(late.kc.hud.pickedReason, '', 'cleared when the next match starts');
  const next = match();
  for (const snap of next.snaps) late.kc.record(snap);
  assert.equal(late.kc.hud.pickedReason, '', 'still clear through the next match, until its matchEnd');
  assert.equal(late.kc.matchEnd(next.result, () => late.events.emit(EV.MATCH_END, {}), 'victory'), true);
  assert.equal(late.kc.hud.pickedReason, 'potm', 'its own end sets its own verdict');
  const paused = stub({ panel: 'pause' });
  const n = match();
  for (const snap of n.snaps) paused.kc.record(snap);
  assert.equal(paused.kc.matchEnd(n.result, () => paused.events.emit(EV.MATCH_END, {})), false);
  assert.equal(paused.ends.length, 1);
  assert.equal(paused.kc.hud.reason, 'panel');
});

test('a killcam under way at the end gives way to it; the dev replay plays it again with no MATCH_END', () => {
  const s = stub();
  const m = match();
  for (const snap of m.snaps) s.kc.record(snap);
  // The local player killed on the last tick: its killcam's beat has begun.
  s.g.localDead = true;
  s.kc.record({ tick: at(13.05) + 1, time: T0 + (at(13.05) + 1) * TICK_MS, phase: PHASE.LIVE, players: m.snaps.at(-1).players, self: null, projectiles: [], smokes: [], events: [kill(at(13.05) + 1, STAR, YOU, { time: T0 + (at(13.05) + 1) * TICK_MS })], teamScores: [0, 0], scores: null });
  // The server counted that kill too.
  m.result.rows.find((r) => r.id === STAR).kills += 1;
  assert.notEqual(s.kc.phase(), 'idle', "the killcam's beat");
  const plays = s.kc.matchEnd(m.result, () => s.events.emit(EV.MATCH_END, {}));
  assert.equal(plays, true);
  for (let i = 0; i < 60 * 12 && s.ends.length === 0; i++) s.kc.update(1 / 60);
  assert.equal(s.ends.length, 1);
  const kinds = s.seen.map((e) => e.kind);
  assert.ok(!kinds.slice(kinds.indexOf('potm')).includes('killcam'), 'nothing of the killcam after Play of the Match began');
  // game.killcam again: the last clip (Play of the Match's) plays as one, and MATCH_END is not sent again.
  assert.equal(s.kc.replayLast(), true);
  assert.equal(s.kc.hud.kind, 'potm');
  for (let i = 0; i < 60 * 10 && s.kc.phase() !== 'idle'; i++) s.kc.update(1 / 60);
  assert.equal(s.kc.phase(), 'idle');
  assert.equal(s.ends.length, 1);
});

test('a full 4.9 s Play of the Match keeps its short slow-motion finish and 1.6 s hold', () => {
  const s = stub();
  const m = match({ firstTakedown: 8.2 });
  let cutAt = -1;
  let heldAt = -1;
  play(s, m, {
    onFrame: () => {
      if (s.kc.phase() === 'cut' && cutAt < 0) cutAt = s.clock.wall;
      if (s.kc.phase() === 'play' && s.kc.hud.held && heldAt < 0) heldAt = s.clock.wall;
    },
  });
  const ended = s.seen.find((e) => e.kind === 'potm' && e.phase === 'end');
  assert.equal(ended?.reason, 'done');
  assert.ok(cutAt >= 0 && heldAt > cutAt, 'the replay cut and held the last victim');
  const duration = ended.at - cutAt;
  assert.ok(Math.abs(duration - (6.93 + KILLCAM.CUT)) < 0.035, `the full replay ran ${duration.toFixed(2)} s`);
  assert.ok(Math.abs(ended.at - heldAt - 1.6) < 0.035, 'the held moment lasts 1.6 s');
});

test('a machine too slow to play it in time: the Debrief at MAX_WALL on the wall clock, whatever the replay\'s clock says', () => {
  const s = stub();
  let wall = 0;
  s.g.wallNow = () => wall;
  const m = match();
  for (const snap of m.snaps) s.kc.record(snap);
  assert.equal(s.kc.matchEnd(m.result, () => s.events.emit(EV.MATCH_END, {})), true);
  // Two frames a second, each clamped to 0.1 s of game time: the replay would take a minute.
  for (let i = 0; i < 40 && s.ends.length === 0; i++) {
    wall += 500;
    s.kc.update(0.1);
  }
  assert.equal(s.ends.length, 1);
  assert.equal(s.kc.hud.reason, 'late');
  assert.ok(wall > POTM_SHOW.MAX_WALL * 1000 && wall <= POTM_SHOW.MAX_WALL * 1000 + 500, `the Debrief at ${wall} ms`);
  assert.ok(POTM_SHOW.MAX_WALL >= POTM_SHOW.BEAT + POTM_SHOW.TITLE_IN + POTM_SHOW.WARM_MAX + POTM_SHOW.MAX_SPAN + 1.4, 'never on a machine that keeps up');
});
test('the moment is never cut: the wall clock ends a machine that cannot keep up, but not the held kill', () => {
  const s = stub();
  let wall = 0;
  s.g.wallNow = () => wall;
  const m = match();
  for (const snap of m.snaps) s.kc.record(snap);
  assert.equal(s.kc.matchEnd(m.result, () => s.events.emit(EV.MATCH_END, {})), true);
  // The replay plays until the moment is held.
  let held = false;
  for (let i = 0; i < 60 * 20 && !held; i++) {
    wall += 16.7;
    s.kc.update(1 / 60);
    held = s.kc.phase() === 'play' && s.kc.hud.held;
  }
  assert.ok(held, 'the moment is held at the end of the replay');
  // The wall clock runs past MAX_WALL while the moment is held: the Debrief waits for it.
  wall = POTM_SHOW.MAX_WALL * 1000 + 1000;
  s.kc.update(1 / 60);
  assert.equal(s.ends.length, 0, 'the held moment is not cut');
  assert.equal(s.kc.phase(), 'play', 'the replay is still playing');
  // And it ends when the hold is over: the kill was seen whole.
  for (let i = 0; i < 60 * 10 && s.ends.length === 0; i++) {
    wall += 16.7;
    s.kc.update(1 / 60);
  }
  assert.equal(s.ends.length, 1);
  assert.equal(s.kc.hud.reason, 'done', 'the moment played out');
});

test('the replay clock is the wall clock: a slow machine plays the moment at the pace it was shot', () => {
  const s = stub();
  let now = 0;
  s.g.wallNow = () => now;
  const m = match();
  for (const snap of m.snaps) s.kc.record(snap);
  assert.equal(s.kc.matchEnd(m.result, () => s.events.emit(EV.MATCH_END, {})), true);
  // Five frames a second, each clamped to 0.1 s of game time: with the game's clock the replay would run at
  // half speed (and the Debrief would come before the kill). With the frame's own wall clock it plays in time.
  for (let i = 0; i < 60 * 20 && s.ends.length === 0; i++) {
    now += 200;
    s.kc.update(0.1, { now });
  }
  assert.equal(s.ends.length, 1);
  assert.equal(s.kc.hud.reason, 'done', 'the moment played out, not cut short');
  assert.ok(now < POTM_SHOW.MAX_WALL * 1000, 'the Debrief at ' + now + ' ms, inside the cap');
});
