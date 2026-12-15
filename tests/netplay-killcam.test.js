// The killcam on the game's side (CONTRACT 7.5 "Killcam", 9.3): game/killcam.js fed real-shaped
// snapshots and frames. A death plays its beat, cuts into the killer's eyes and plays out; the killer's
// crosshair is on the victim as the killer saw it (everyone drawn `lag` behind); the respawn ends it the
// same frame and is never held; a fresh jump press skips it, [L] (the loadout board) ends it; a fall has
// none; the replay's events come at the time the replay shows them, never as live events.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { EV, createEventBus } from '../shared/events.js';
import { createKillcam, medalsOnYou, weaponWords, KILLCAM } from '../client/src/game/killcam.js';
import { createPlayerState } from '../shared/playerState.js';
import { PFLAG, BUTTON, MEDAL, DT } from '../shared/constants.js';
import { WEAPONS, causeIndex } from '../shared/weapons.js';
import { yawFromDir, pitchFromDir, dirFromAngles } from '../shared/math.js';
import { eyeHeight, chestHeight } from '../shared/pose.js';
import { initMaps, loadMap } from '../shared/maps/index.js';
import { createWorld } from '../shared/sim/world.js';

let world = null;
before(async () => {
  await initMaps({ build: true });
  world = createWorld(await loadMap('testrange'));
});

const YOU = 1;
const KILLER = 5;
const DROPPER = 7;
const SNAP_MS = 1000 / 30;
const KR7 = WEAPONS.kr7.index;

function stub({ mode = 'tdm', killcam = true } = {}) {
  const events = createEventBus();
  const seen = [];
  events.on(EV.REPLAY_STATE, (p) => seen.push({ ...p }));
  const replayed = [];
  events.on(EV.REPLAY_EVENT, (p) => replayed.push({ type: p.type, subject: p.subject, playerId: p.playerId ?? p.attackerId ?? p.ownerId, at: clock.server }));
  const live = [];
  for (const name of [EV.REMOTE_FIRE, EV.HIT, EV.KILL]) events.on(name, () => live.push(name));
  const names = { [YOU]: 'Vasquez', [KILLER]: 'Brandt', [DROPPER]: 'Marlow', 9: 'Okoro' };
  const clock = { server: 0 };
  const g = {
    ctx: { settings: { get: (k) => (k === 'fov' ? 90 : k === 'killcam' ? killcam : undefined) }, world, engine: null },
    events, you: YOU, offline: false, match: {}, localDead: false,
    room: { settings: { mode }, players: [YOU, KILLER, DROPPER, 9].map((id) => ({ id, name: names[id], team: id === YOU || id === 9 ? 1 : 2, isBot: id !== YOU, camo: id === KILLER ? 'crimson' : 'stock' })) },
    getPlayerName: (id) => names[id] || '',
    scopeZoom: { zoomFor: (def) => def.adsZoom },
    buttonsNow: 0,
    buttonSteps: 0,
  };
  const kc = createKillcam(g);
  return { g, kc, events, seen, replayed, live, clock };
}

const row = (id, x, y, z, yaw, pitch, over = {}) => ({ id, flags: PFLAG.ALIVE | PFLAG.ON_GROUND, x, y, z, yaw, pitch, weapon: KR7, health: 100, lean: 0, ...over });

/**
 * A fight on a flat lane: the killer at (0, 0, 10) faces the victim, who strafes along x at 5 m/s at z 0.
 * The killer (a human `lag` ms behind) aims at where it SAW the victim: its position `lag` ago. It fires
 * every 100 ms; the shot at `T` kills.
 */
function fight({ T = 20_000, lag = 150, t0 = 16_000, speed = 5, extra = () => [] } = {}) {
  const victimX = (t) => -3 + speed * ((t - t0) / 1000);
  const eye = eyeHeight(0);
  const aimAt = (t) => {
    const x = victimX(t - lag);
    return { yaw: yawFromDir(x - 0, 0 - 10), pitch: pitchFromDir(x, chestHeight(0) - eye, -10) };
  };
  const snaps = [];
  for (let i = 0; ; i++) {
    const time = t0 + i * SNAP_MS;
    if (time > T + 1500) break;
    const tick = Math.round(time / (1000 / 60));
    const dead = time >= T;
    const self = createPlayerState(YOU);
    self.alive = !dead;
    self.onGround = true;
    self.x = victimX(Math.min(time, T));
    self.y = 0;
    self.z = 0;
    self.health = dead ? 0 : 100;
    const a = aimAt(time);
    const events = [];
    // Fire events of this snapshot interval (on the 60 Hz ticks), the last one at T.
    for (let f = T; f > time - SNAP_MS; f -= 100) {
      if (f <= time && f > time - SNAP_MS) {
        const fa = aimAt(f);
        events.push({ type: 'fire', id: KILLER, w: KR7, seq: 1, ox: 0, oy: eye, oz: 10, ends: [victimX(f - lag), chestHeight(0), 0, 1], time: f, tick: Math.round(f / (1000 / 60)), yaw: fa.yaw });
      }
    }
    if (T <= time && T > time - SNAP_MS) {
      events.push({ type: 'hit', victim: YOU, attacker: KILLER, dmg: 30, zone: 1, x: victimX(T - lag), y: 1.3, z: 0, hp: 0, fatal: true, cause: causeIndex('kr7'), sx: 0, sy: eye, sz: 10, time: T, tick: 0 });
      events.push({ type: 'kill', killer: KILLER, victim: YOU, cause: causeIndex('kr7'), headshot: false, assists: [], dist: 10, medals: 0, streak: 1, score: 100, killerHp: 64, x: victimX(T), y: 0, z: 0, dx: 0, dz: -1, lag, time: T, tick: 0 });
    }
    events.push(...extra(time));
    snaps.push({ tick, time, self, players: [row(KILLER, 0, 0, 10, a.yaw, a.pitch), row(9, 30, 0, 30, 0, 0)], projectiles: [], smokes: [], events, teamScores: [0, 0], scores: null });
  }
  return { snaps, victimX, T, lag, t0 };
}

/**
 * Play the snapshots in at their time and step frames of 1/60 s; the local player dies with its kill and
 * respawns at `respawnAt` (server ms, a spawn event). `onFrame(t)` runs after each frame. `frameClock` passes
 * the game's frame (`now` in ms, increasing as performance.now does) to update, as game/index.js does.
 */
function run(s, f, { respawnAt = f.T + 4000, until = f.T + 4500, onFrame = () => {}, frameClock = false } = {}) {
  let next = 0;
  for (let t = f.t0; t <= until; t += 1000 / 60) {
    s.clock.server = t;
    while (next < f.snaps.length && f.snaps[next].time <= t) {
      const snap = f.snaps[next++];
      if (snap.events.some((e) => e.type === 'kill' && e.victim === YOU)) s.g.localDead = true;
      s.kc.record(snap);
    }
    if (t >= respawnAt && s.g.localDead) {
      s.g.localDead = false;
      s.kc.record({ tick: 0, time: t + 0.5, self: null, players: [], projectiles: [], smokes: [], events: [{ type: 'spawn', id: YOU, x: 0, y: 0, z: 0, yaw: 0, w0: 0, w1: 0, tac: 0, time: t, tick: 0 }], teamScores: [0, 0], scores: null });
    }
    s.kc.update(1 / 60, frameClock ? { now: t } : undefined);
    onFrame(t);
  }
}

const pose = () => ({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, fov: 60 });

test('a death: the death camera\'s beat, the cut into the killer\'s eyes, the replay, then back; lead -> play -> end(done)', () => {
  const s = stub();
  const f = fight();
  let firstView = -1;
  let lastView = -1;
  let killAt = -1;
  run(s, f, {
    onFrame: (t) => {
      if (killAt < 0 && s.g.localDead) killAt = t;
      if (s.kc.viewing()) {
        if (firstView < 0) firstView = t;
        lastView = t;
      }
    },
  });
  assert.deepEqual(s.seen.map((e) => e.phase), ['lead', 'play', 'end']);
  assert.equal(s.seen[0].subjectId, KILLER);
  assert.deepEqual(s.seen[0].weapons, [KR7], 'the killer\'s gun, to build during the beat');
  assert.deepEqual(s.seen[0].camos, ['crimson'], "in the killer's camo");
  assert.equal(s.seen[2].reason, 'done');
  const lead = (firstView - killAt) / 1000;
  assert.ok(Math.abs(lead - KILLCAM.LEAD) < 0.03, `the cut ${lead} s after the death`);
  const shown = (lastView - firstView) / 1000;
  assert.ok(Math.abs(shown - (KILLCAM.CUT + KILLCAM.WINDOW / KILLCAM.SLOW)) < 0.08, `on screen ${shown} s`);
  assert.ok(lastView < f.T + 4000, 'over before the respawn');
  assert.deepEqual(s.live, [], 'no live event from the replay');
});

test('late replay assets get a short grace period, never a stalled cut or a shortened first frame', async () => {
  for (const stalled of [false, true]) {
    const s = stub();
    const f = fight();
    const ready = Promise.withResolvers();
    s.events.on(EV.REPLAY_STATE, (p) => {
      if (p.phase === 'lead') p.wait.push(ready.promise);
    });
    run(s, f, { until: f.T + 400 });
    assert.equal(s.kc.viewing(), false, 'assets still preparing inside the grace window');
    if (!stalled) {
      ready.resolve();
      await new Promise((resolve) => setImmediate(resolve));
      s.kc.update(DT);
    } else {
      for (let i = 0; i < 7 && !s.kc.viewing(); i++) s.kc.update(DT);
    }
    assert.equal(s.kc.hud.phase, 'cut', 'the replay starts once ready or by the grace deadline');
    for (let i = 0; i < 4; i++) s.kc.update(DT);
    assert.equal(s.kc.hud.phase, 'cut', 'the first frame still gets its full cut');
    for (let i = 0; i < 4; i++) s.kc.update(DT);
    assert.equal(s.kc.hud.phase, 'play');
  }
});

test('the truth: at the kill the killer\'s crosshair is on the victim as it saw it (everyone drawn lag behind)', () => {
  const s = stub();
  const f = fight({ lag: 150 });
  let checked = 0;
  const cam = pose();
  const dir = { x: 0, y: 0, z: 0 };
  run(s, f, {
    onFrame: () => {
      const hud = s.kc.hud;
      if (!s.kc.viewing() || hud.phase !== 'play' || hud.progress < 0.9) return;
      s.kc.cameraPose(cam);
      const victim = s.kc.getViews().find((v) => v.id === YOU);
      assert.ok(victim && victim.alive, 'the victim is drawn, alive, through the final approach');
      dirFromAngles(dir, cam.yaw, cam.pitch);
      const px = victim.x - cam.x;
      const py = victim.y + chestHeight(0) - cam.y;
      const pz = victim.z - cam.z;
      const along = px * dir.x + py * dir.y + pz * dir.z;
      const off = Math.hypot(px - dir.x * along, py - dir.y * along, pz - dir.z * along);
      assert.ok(off < 0.12, `the crosshair ${off.toFixed(3)} m off the victim's chest`);
      checked++;
    },
  });
  assert.ok(checked > 3, 'checked through the final approach');
});

test('the camera is the killer\'s eye: its rows, its eye height; the subject is never one of the drawn bodies', () => {
  const s = stub();
  const f = fight();
  const cam = pose();
  let n = 0;
  run(s, f, {
    onFrame: () => {
      if (!s.kc.viewing()) return;
      s.kc.cameraPose(cam);
      assert.ok(Math.abs(cam.x) < 1e-6 && Math.abs(cam.z - 10) < 1e-6);
      assert.ok(Math.abs(cam.y - eyeHeight(0)) < 1e-6);
      assert.ok(cam.fov > 50 && cam.fov < 90);
      assert.ok(!s.kc.getViews().some((v) => v.id === KILLER));
      const subj = s.kc.getSubject();
      assert.equal(subj.id, KILLER);
      assert.equal(subj.camo, 'crimson');
      assert.equal(subj.view.weaponId, 'kr7');
      assert.equal(subj.state.weapons[subj.state.slot], 'kr7', 'the ghost holds the killer\'s gun');
      n++;
    },
  });
  assert.ok(n > 100);
});

test('the respawn ends it the same frame, wherever it is; nothing holds the respawn', () => {
  const s = stub();
  const f = fight();
  let after = 0;
  run(s, f, {
    respawnAt: f.T + 1800,
    onFrame: (t) => {
      if (t >= f.T + 1800 && s.kc.viewing()) after++;
    },
  });
  assert.equal(after, 0);
  assert.equal(s.seen.at(-1).phase, 'end');
  assert.equal(s.seen.at(-1).reason, 'spawn');
});

test('skip: a fresh jump press after 0.3 s ends it; a jump held since the death does not', () => {
  const held = stub();
  const f = fight();
  held.g.buttonsNow = BUTTON.JUMP;
  run(held, f, { onFrame: () => held.g.buttonSteps++ });
  assert.equal(held.seen.at(-1).reason, 'done', 'held all along: it plays out');

  const s = stub();
  let pressedAt = -1;
  run(s, fight(), {
    onFrame: (t) => {
      s.g.buttonSteps++;
      if (s.kc.viewing() && s.kc.hud.progress > 0.4 && pressedAt < 0) {
        pressedAt = t;
        s.g.buttonsNow = BUTTON.JUMP;
      }
    },
  });
  assert.equal(s.seen.at(-1).reason, 'skip');
});

test('skip: the HUD tap (UI_SKIP_REPLAY) ends a regular killcam after the guard', () => {
  const s = stub();
  let tapped = false;
  run(s, fight(), {
    onFrame: () => {
      if (!tapped && s.kc.viewing() && s.kc.hud.progress > 0.4) {
        tapped = true;
        s.events.emit(EV.UI_SKIP_REPLAY, {});
      }
    },
  });
  assert.equal(s.seen.at(-1).reason, 'skip', 'a touch tap skips the regular killcam, not only potm/finale');
});

test('[L]: the kit board opening ends it at once (the board takes the screen; the respawn hold is the board\'s as ever)', () => {
  // The kit board is the Arsenal, or the buy board in an economy match (6.9): either one ends the replay.
  for (const panel of ['loadout', 'buy']) {
    const s = stub();
    const f = fight();
    let sent = false;
    run(s, f, {
      onFrame: () => {
        if (!sent && s.kc.viewing() && s.kc.hud.progress > 0.2) {
          sent = true;
          s.events.emit(EV.UI_PANEL_CHANGED, { panel });
          assert.equal(s.kc.viewing(), false);
        }
      },
    });
    assert.equal(s.seen.at(-1).reason, 'loadout', `the ${panel} board ends it`);
  }
});

test("no killcam when a panel is up at the death (the spawn swap's board): it would play unseen behind it", () => {
  const s = stub();
  s.g.ctx.shell = { getPanel: () => 'loadout' };
  let viewed = false;
  run(s, fight(), { onFrame: () => (viewed ||= s.kc.viewing()) });
  assert.equal(viewed, false);
  assert.deepEqual(s.seen.map((e) => e.phase), [], 'no beat, no cut');
  assert.equal(s.kc.hud.reason, 'panel');
  // The panel closed: the next death has its killcam.
  const t = stub();
  t.g.ctx.shell = { getPanel: () => null };
  run(t, fight());
  assert.deepEqual(t.seen.map((e) => e.phase), ['lead', 'play', 'end']);
});

test('no killcam for a fall or with the setting off; the match ending aborts one', () => {
  const s = stub();
  const f = fight();
  for (const snap of f.snaps) for (const e of snap.events) if (e.type === 'kill') Object.assign(e, { killer: 0, cause: causeIndex('fall') });
  run(s, f);
  assert.deepEqual(s.seen, []);
  assert.equal(s.kc.hud.reason, 'world');

  const off = stub({ killcam: false });
  run(off, fight());
  assert.deepEqual(off.seen, []);

  const ended = stub();
  run(ended, fight(), {
    onFrame: () => {
      if (ended.kc.viewing() && ended.kc.hud.progress > 0.3 && ended.seen.at(-1).phase === 'play') ended.events.emit(EV.MATCH_END, {});
    },
  });
  assert.equal(ended.seen.at(-1).reason, 'abort');
});

test('the replay\'s events: the killer\'s shots at their time, as its own (subject); hits counted; nothing live', () => {
  const s = stub();
  const f = fight({ lag: 150 });
  run(s, f);
  const fires = s.replayed.filter((e) => e.type === 'fire');
  assert.equal(fires.length, 23, 'every shot inside the window (T - 2.275 s to T, one each 100 ms), each once');
  assert.ok(fires.every((e) => e.subject && e.playerId === KILLER));
  const hits = s.replayed.filter((e) => e.type === 'hit');
  assert.equal(hits.length, 1);
  assert.equal(hits[0].subject, true);
  assert.equal(s.kc.hud.hits, 1);
  // Shown in the shot's window only (from T - 2.275 s), never twice.
  const times = s.replayed.map((e) => e.at);
  for (let i = 1; i < times.length; i++) assert.ok(times[i] >= times[i - 1]);
});

test('the plate: the killer\'s weapon in words; the medals it earned on you, none when the kill has none', () => {
  assert.equal(weaponWords('kr7'), WEAPONS.kr7.name);
  assert.equal(weaponWords('knife'), 'Knife');
  assert.deepEqual(medalsOnYou({ medals: 0 }), []);
  assert.deepEqual(medalsOnYou({}), []);
  const bits = MEDAL.HEADSHOT | MEDAL.FIRST_BLOOD;
  assert.equal(medalsOnYou({ medals: bits }).length, 2);
});

test('the dev replay (game.killcam) plays the last clip again from its frozen copy, after the ring moved on', () => {
  const s = stub();
  const f = fight();
  run(s, f);
  assert.equal(s.kc.viewing(), false);
  // A minute later, alive.
  for (let i = 0; i < 1800; i++) s.kc.record({ tick: 0, time: f.T + 5000 + i * SNAP_MS, self: createPlayerState(YOU), players: [row(KILLER, 50, 0, 50, 0, 0)], projectiles: [], smokes: [], events: [], teamScores: [0, 0], scores: null });
  assert.equal(s.kc.replayLast(), true);
  assert.equal(s.kc.viewing(), true);
  const cam = pose();
  s.kc.update(DT);
  s.kc.cameraPose(cam);
  assert.ok(Math.abs(cam.z - 10) < 1e-6, 'from the frozen clip, not the ring');
});

test('a second death starts clean: its cut shows none of the last killcam (its progress, its moment)', () => {
  const s = stub();
  run(s, fight());
  const firsts = [];
  run(s, fight({ T: 30_000, t0: 26_000 }), {
    onFrame: () => {
      if (s.kc.viewing() && firsts.length < 3) firsts.push({ progress: s.kc.hud.progress, phase: s.kc.hud.phase });
    },
  });
  assert.ok(firsts.length === 3);
  for (const f of firsts) assert.ok(f.progress < 0.05, `the cut at progress ${f.progress}`);
});

test("the beat is the same on every death with the game's frame clock: no death inherits the last one's frame time", () => {
  const s = stub();
  const leads = [];
  let from = -1;
  const death = (f) => {
    run(s, f, {
      frameClock: true,
      onFrame: (t) => {
        if (from < 0) {
          if (s.kc.phase() === 'lead') from = t;
        } else if (s.kc.viewing()) {
          leads.push((t - from) / 1000);
          from = -1;
        }
      },
    });
  };
  death(fight());
  death(fight({ T: 30_000, t0: 26_000 }));
  death(fight({ T: 40_000, t0: 36_000 }));
  assert.equal(leads.length, 3, 'three deaths, three beats');
  for (const lead of leads) assert.ok(Math.abs(lead - KILLCAM.LEAD) < 0.05, `a beat of ${lead.toFixed(3)} s, not ${KILLCAM.LEAD}`);
});

test("the killer leaves mid-replay (its rows gone from the snapshots, its name from the room): the replay plays out from its frozen copy, from its eyes, named", () => {
  const s = stub();
  const f = fight();
  // Gone from the server 0.3 s after the kill: no row of it in the snapshots after that.
  for (const snap of f.snaps) if (snap.time > f.T + 300) snap.players = snap.players.filter((p) => p.id !== KILLER);
  let left = false;
  const eyes = [];
  run(s, f, {
    onFrame: () => {
      if (!s.kc.viewing()) return;
      if (!left && s.kc.hud.progress > 0.3) {
        left = true;
        s.g.room.players = s.g.room.players.filter((p) => p.id !== KILLER);
      }
      const subj = s.kc.getSubject();
      eyes.push([subj.id, subj.view.z, s.kc.hud.killerName]);
    },
  });
  assert.ok(left, 'it left while the replay played');
  assert.deepEqual(s.seen.map((e) => e.phase), ['lead', 'play', 'end']);
  assert.equal(s.seen.at(-1).reason, 'done', 'played out');
  assert.ok(eyes.length > 100);
  for (const [id, z, name] of eyes) {
    assert.equal(id, KILLER);
    assert.ok(Math.abs(z - 10) < 1e-6, 'from its recorded eyes');
    assert.equal(name, 'Brandt');
  }
});
