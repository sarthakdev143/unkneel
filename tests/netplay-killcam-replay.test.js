// The killcam's player (CONTRACT 7.5 "Killcam"): game/replay.js on frozen shots. The aim between 30 Hz rows,
// held at a human's shot (its rows carry the kick from the cmd after it); never a lerp across a spawn; the
// ghost PlayerState the viewmodel draws from (ADS eased from its flag, the reload from its event, the
// holster and draw around a weapon change, the bolt after a shot, the knife swing from its strike, the
// grenade); everyone else `lag` behind; the grenades in flight; when each event is shown.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRecorder } from '../client/src/game/replayRecorder.js';
import { createShotStore, freezeShot, subjectAim, subjectView, ghostState, otherViews, projectileViews, shownAt, sampleRow, createGhost } from '../client/src/game/replay.js';
import { PFLAG, RELOAD, MELEE_KIND, EQUIP_PHASE, KNIFE_SLOT } from '../shared/constants.js';
import { WEAPONS, KNIFE_WIRE_INDEX, meleeParams } from '../shared/weapons.js';
import { createPlayerState } from '../shared/playerState.js';
import { sampleState, createSample, ACT } from '../client/src/view/sample.js';

const YOU = 1;
const S = 5;
const MS = 1000 / 30;
const T0 = 10_000;
const ALIVE = PFLAG.ALIVE | PFLAG.ON_GROUND;
const tAt = (i) => T0 + i * MS;

/** Frames 0..n of the subject `S` (and the local player): `rowOf(i)` gives S's row fields; `events(i)` the frame's events. */
function record({ n = 90, rowOf = () => ({}), events = () => [], you = () => ({}), projectiles = () => [] } = {}) {
  const rec = createRecorder();
  rec.setLocalId(YOU);
  for (let i = 0; i <= n; i++) {
    const self = createPlayerState(YOU);
    self.alive = true;
    self.onGround = true;
    Object.assign(self, { x: 0, y: 0, z: 0 }, you(i));
    const r = { id: S, flags: ALIVE, x: 0, y: 0, z: 10, yaw: 0, pitch: 0, weapon: WEAPONS.kr7.index, health: 100, lean: 0, ...rowOf(i) };
    rec.record({ tick: i * 2, time: tAt(i), self, players: [r], projectiles: projectiles(i), smokes: [], events: events(i).map((e) => ({ time: tAt(i), tick: i * 2, ...e })), teamScores: [0, 0], scores: null });
  }
  return rec;
}
function frozen(rec, shot) {
  return freezeShot(createShotStore(), { subject: S, from: tAt(5), to: tAt(80), moment: tAt(80), lag: 0, slow: true, freeze: true, label: 'killed', ...shot }, rec, 250);
}

test('the aim between rows is linear the short way round; across a spawn it never slides', () => {
  const rec = record({ rowOf: (i) => ({ yaw: i === 40 ? 3.1 : i === 41 ? -3.1 : 0.01 * i, x: i >= 60 ? 40 : 0 }) });
  const store = frozen(rec, {});
  const aim = { yaw: 0, pitch: 0 };
  subjectAim(store, tAt(20) + MS / 2, aim);
  assert.ok(Math.abs(aim.yaw - 0.205) < 1e-6);
  subjectAim(store, tAt(40) + MS / 2, aim);
  assert.ok(Math.abs(Math.abs(aim.yaw) - Math.PI) < 0.01, `through pi, not through 0: ${aim.yaw}`);
  const out = {};
  sampleRow(store.track, S, tAt(59) + MS * 0.6, out);
  assert.equal(out.x, 40, 'a 40 m step is a teleport: the nearer row, as it is');
  sampleRow(store.track, S, tAt(59) + MS * 0.3, out);
  assert.equal(out.x, 0);
});

test('the hold rule: a shot between two rows holds the aim on its trend until the shot (the next row carries the kick)', () => {
  const KICK = 0.07; // a Longbow's 4 degrees
  // The subject turns at 0.3 rad/s; it fires at frame 30 + half a frame; from frame 31 on its rows carry the kick.
  const fireAt = tAt(30) + MS / 2;
  const rec = record({
    rowOf: (i) => ({ yaw: 0.3 * ((tAt(i) - T0) / 1000), pitch: i >= 31 ? KICK : 0 }),
    events: (i) => (i === 31 ? [{ type: 'fire', id: S, w: WEAPONS.longbow.index, seq: 1, ox: 0, oy: 1.6, oz: 10, ends: [0, 1, 0, 0], time: fireAt }] : []),
  });
  const store = frozen(rec, {});
  assert.deepEqual(store.fires, [fireAt]);
  const aim = { yaw: 0, pitch: 0 };
  subjectAim(store, fireAt, aim);
  assert.ok(Math.abs(aim.pitch) < 1e-6, `at the shot the kick has not come: ${aim.pitch}`);
  assert.ok(Math.abs(aim.yaw - 0.3 * ((fireAt - T0) / 1000)) < 1e-4, 'and the turn went on');
  subjectAim(store, tAt(30) + MS / 4, aim);
  assert.ok(Math.abs(aim.pitch) < 1e-6, 'held before it');
  subjectAim(store, tAt(31), aim);
  assert.ok(Math.abs(aim.pitch - KICK) < 1e-6, 'the next row: kicked');
  subjectAim(store, fireAt + MS / 4, aim);
  assert.ok(aim.pitch > 0 && aim.pitch < KICK, 'eased to it after the shot');
});

test('the eye: the feet, the eye height of the eased crouch, the lean; ADS eased from its flag at the gun\'s adsTime', () => {
  const def = WEAPONS.kr7;
  const rec = record({ rowOf: (i) => ({ flags: ALIVE | (i >= 30 ? PFLAG.ADS | PFLAG.CROUCHED : 0), x: 2, y: 1 }) });
  const store = frozen(rec, {});
  const v = {};
  subjectView(store, tAt(29), v);
  assert.equal(v.adsProgress, 0);
  assert.equal(v.crouchT, 0);
  assert.ok(Math.abs(v.y - (1 + 1.62)) < 1e-6);
  subjectView(store, tAt(30) + def.adsTime * 500, v);
  assert.ok(v.adsProgress > 0.3 && v.adsProgress < 0.7, `half way: ${v.adsProgress}`);
  subjectView(store, tAt(45), v);
  assert.equal(v.adsProgress, 1);
  assert.equal(v.crouchT, 1);
  assert.ok(Math.abs(v.y - (1 + 1.05)) < 1e-6);
  assert.equal(v.weaponId, 'kr7');
});

test('the ghost: a reload from its event, as the sim keeps it (sample.js draws it as the local player\'s)', () => {
  const def = WEAPONS.kr7;
  const rec = record({
    rowOf: (i) => ({ flags: ALIVE | (i >= 20 && i < 20 + Math.round(def.reloadTime * 30) ? PFLAG.RELOADING : 0) }),
    events: (i) => (i === 20 ? [{ type: 'reload', id: S, w: def.index, empty: false }] : []),
  });
  const store = frozen(rec, {});
  const v = {};
  const st = createGhost();
  const t = tAt(20) + 1000;
  subjectView(store, t, v);
  ghostState(store, t, v, st);
  assert.equal(st.reloadPhase, RELOAD.MAG);
  assert.ok(Math.abs(st.reloadTimer - 1) < 1e-6);
  assert.equal(st.reloadInserted, 1 >= def.reloadAmmoAt);
  const sample = sampleState(createSample(), st, { ...v, weaponId: 'kr7' }, 1);
  assert.equal(sample.act, ACT.RELOAD, 'the viewmodel plays the reload');
  // Over with its rows: no reload drawn after it.
  const after = tAt(20) + def.reloadTime * 1000 + 100;
  subjectView(store, after, v);
  ghostState(store, after, v, st);
  assert.equal(st.reloadPhase, RELOAD.NONE);
});

test('the ghost: the holster before a weapon change and the draw after it; the bolt after a Longbow shot', () => {
  const kr7 = WEAPONS.kr7;
  const p9 = WEAPONS.p9;
  const lb = WEAPONS.longbow;
  const rec = record({
    rowOf: (i) => ({ weapon: i < 30 ? kr7.index : i < 60 ? p9.index : lb.index }),
    events: (i) => (i === 70 ? [{ type: 'fire', id: S, w: lb.index, seq: 1, ox: 0, oy: 1.6, oz: 10, ends: [0, 1, 0, 0] }] : []),
  });
  const store = frozen(rec, {});
  const v = {};
  const st = createGhost();
  const S2 = createSample();
  const holster = tAt(30) - kr7.holsterTime * 500;
  subjectView(store, holster, v);
  ghostState(store, holster, v, st);
  assert.equal(v.weaponId, 'kr7');
  assert.equal(sampleState(S2, st, v, 1).act, ACT.HOLSTER);
  const draw = tAt(30) + p9.drawTime * 500;
  subjectView(store, draw, v);
  ghostState(store, draw, v, st);
  assert.equal(v.weaponId, 'p9');
  assert.equal(sampleState(S2, st, v, 1).act, ACT.DRAW);
  assert.ok(Math.abs(S2.switchU - 0.5) < 0.05, `half drawn: ${S2.switchU}`);
  const idle = tAt(45);
  subjectView(store, idle, v);
  ghostState(store, idle, v, st);
  assert.equal(sampleState(S2, st, v, 1).act, ACT.IDLE);
  if (lb.cycleTime > 0) {
    const bolt = tAt(70) + (lb.cycleDelay + lb.cycleTime / 2) * 1000;
    subjectView(store, bolt, v);
    ghostState(store, bolt, v, st);
    assert.equal(sampleState(S2, st, v, 1).act, ACT.CYCLE, 'the bolt works');
  }
});

test('the ghost: a knife swing from its strike (its kind, its lead), a grenade from its throw', () => {
  const kind = MELEE_KIND.SLASH;
  const p = meleeParams(kind);
  const rec = record({
    rowOf: (i) => ({ weapon: KNIFE_WIRE_INDEX, flags: ALIVE | (i >= 40 && i < 70 ? PFLAG.EQUIP : 0) }),
    events: (i) => [
      ...(i === 20 ? [{ type: 'melee', id: S, hit: 1, x: 0, y: 1, z: 9, surface: -1, victim: YOU, kill: true, kind }] : []),
      ...(i === 70 ? [{ type: 'throw', id: S, kind: 0, projId: 3, x: 0, y: 1.5, z: 10, vx: 0, vy: 5, vz: -10, fuse: 2 }] : []),
    ],
  });
  const store = frozen(rec, {});
  const v = {};
  const st = createGhost();
  const swing = tAt(20) - p.strikeDelay * 500;
  subjectView(store, swing, v);
  ghostState(store, swing, v, st);
  assert.equal(st.slot, KNIFE_SLOT);
  assert.equal(st.meleeKind, kind);
  assert.ok(Math.abs(p.cooldown - st.meleeTimer - p.strikeDelay / 2) < 1e-6, 'half way to the strike');
  assert.equal(sampleState(createSample(), st, v, 1).act, ACT.MELEE);
  const cook = tAt(50);
  subjectView(store, cook, v);
  ghostState(store, cook, v, st);
  assert.equal(st.equipPhase, EQUIP_PHASE.COOK);
  const recover = tAt(70) + 100;
  subjectView(store, recover, v);
  ghostState(store, recover, v, st);
  assert.equal(st.equipPhase, EQUIP_PHASE.RECOVER);
});

test('everyone else lag behind, enemies flagged as the subject saw them; the victim held alive through its death', () => {
  const rec = record({ n: 100, you: (i) => ({ x: i * 0.1, alive: i < 80, health: i < 80 ? 100 : 0 }) });
  const store = freezeShot(createShotStore(), { subject: S, from: tAt(40), to: tAt(80), moment: tAt(80), lag: 200, slow: true, freeze: true, label: 'killed' }, rec, 250);
  const who = { you: YOU, info: (id) => ({ name: `p${id}`, team: id === YOU ? 1 : 2 }), enemies: (a, b) => a !== b };
  const views = otherViews(store, tAt(60), who, [], []);
  assert.equal(views.length, 1);
  assert.equal(views[0].id, YOU);
  assert.equal(views[0].enemy, true);
  assert.ok(Math.abs(views[0].x - 0.1 * (60 - 6)) < 1e-3, `drawn 200 ms (6 frames) back: ${views[0].x}`);
  const dead = otherViews(store, tAt(86) + 210, who, [], []);
  assert.equal(dead[0].alive, true, 'held in its last living pose');
  assert.ok(Math.abs(dead[0].x - 7.9) < 1e-3);
});

test('grenades in flight between their rows; the shown time of each event', () => {
  const rec = record({ projectiles: (i) => (i >= 10 && i < 40 ? [{ id: 9, kind: 0, x: i, y: 2, z: 0, owner: S }] : []) });
  const store = frozen(rec, {});
  const p = projectileViews(store, tAt(20) + MS / 2, [], []);
  assert.equal(p.length, 1);
  assert.equal(p[0].kind, 'frag');
  assert.ok(Math.abs(p[0].x - 20.5) < 1e-4);
  assert.ok(Math.abs(p[0].vx - 30) < 1e-3, 'a metre a frame');
  assert.equal(projectileViews(store, tAt(50), [], []).length, 0);
  const shot = { subject: S, lag: 120 };
  assert.equal(shownAt({ type: 'fire', id: S, time: 1000 }, shot), 1000);
  assert.equal(shownAt({ type: 'fire', id: 9, time: 1000 }, shot), 1120, 'another\'s shot when its body is drawn');
  assert.equal(shownAt({ type: 'hit', attacker: S, time: 1000 }, shot), 1000);
  assert.equal(shownAt({ type: 'explode', owner: 9, time: 1000 }, shot), 1000);
  // A kill is shown to the replay's bodies (its corpse falls: REPLAY_EVENT `kill`), when its body is drawn; never to the feed.
  assert.equal(shownAt({ type: 'kill', killer: S, time: 1000 }, shot), 1000);
  assert.equal(shownAt({ type: 'kill', killer: 9, time: 1000 }, shot), 1120);
  assert.equal(shownAt({ type: 'spawn', id: 9, time: 1000 }, shot), -1, 'never re-shown');
});
