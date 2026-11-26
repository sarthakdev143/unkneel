// Gun feel (CONTRACT 7.6 "Gun feel"): Current is exactly what was, Heavy only changes what the local
// player sees and hears of their own gun. The feel itself, who may read it (no server, sim, wire or
// camera file), Training's F9 (9.3 "Gun feel key"), and the headline: for the same inputs the bytes
// sent, the prediction, the server's state and every bullet are bit-identical in the two feels.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GUN_FEELS, GUN_FEEL_DEFAULT, GUN_FEEL_LABELS, HEAVY_STIFF, HEAVY_TRACER_PELLETS, isHeavy, gunFeelLabel, otherGunFeel } from '../shared/gunFeel.js';
import { createGunFeelKey, GUN_FEEL_KEY } from '../client/src/game/gunFeelKey.js';
import { DEFAULT_BINDINGS } from '../client/src/core/bindings.js';
import { tuningFor } from '../client/src/view/tuning.js';
import { createRecoil } from '../client/src/view/recoil.js';
import { aimFeel } from '../shared/aimFeel.js';
import { createGame } from '../client/src/game/index.js';
import { connectClient, createFakeCtx } from '../client/src/game/dev/harness.js';
import { WEAPONS } from '../shared/weapons.js';
import { LOADOUT_PRESETS } from '../shared/loadouts.js';
import { EV, createEventBus } from '../shared/events.js';
import { BUTTON, TICK_MS } from '../shared/constants.js';
import { loadMap } from '../shared/maps/index.js';
import { createWorld } from '../shared/sim/world.js';
import { simStatus } from '../shared/simStatus.js';

const sim = simStatus();
const needSim = sim.all ? false : `shared/sim placeholder: ${sim.placeholders.join(', ')}`;
const ROOT = fileURLToPath(new URL('..', import.meta.url));
/** The five guns Heavy changes (the brief's measured six minus Hammer, the control case). */
const FIVE = ['kr7', 'vesper', 'p9', 'judge', 'warden'];
const STEADY = aimFeel('steady');

let mapDef = null;
let world = null;
before(async () => {
  mapDef = await loadMap('testrange');
  world = createWorld(mapDef);
});

// ------------------------------------------------------------------ the feel ---

test('gun feel: Current (the default) and Heavy; anything but "heavy" is Current', () => {
  assert.deepEqual([...GUN_FEELS], ['current', 'heavy']);
  assert.equal(GUN_FEEL_DEFAULT, 'current', 'nothing changes for players until the owner picks');
  assert.deepEqual({ ...GUN_FEEL_LABELS }, { current: 'Current', heavy: 'Heavy' });
  assert.equal(isHeavy('heavy'), true);
  for (const v of [undefined, null, '', 'current', 'Heavy', 'HEAVY', 1, true, {}]) assert.equal(isHeavy(v), false, String(v));
  assert.equal(gunFeelLabel('heavy'), 'Heavy');
  assert.equal(gunFeelLabel('current'), 'Current');
  assert.equal(gunFeelLabel('junk'), 'Current');
  assert.equal(otherGunFeel('current'), 'heavy');
  assert.equal(otherGunFeel(undefined), 'heavy', 'unset is Current: the key flips it to Heavy');
  assert.equal(otherGunFeel('heavy'), 'current');
  assert.equal(HEAVY_TRACER_PELLETS, 3, 'the Hammer draws 3 of its 8 pellets');
});

test('gun feel: Heavy softens the five disliked guns\' springs to the brief\'s values, and only theirs', () => {
  assert.deepEqual({ ...HEAVY_STIFF }, { kr7: 0.75, p9: 0.95, vesper: 0.9, warden: 0.7, judge: 0.75 });
  assert.deepEqual(Object.keys(HEAVY_STIFF).sort(), [...FIVE].sort());
  for (const id of FIVE) assert.ok(HEAVY_STIFF[id] < tuningFor(id).kick.stiff, `${id}: softer than its own ${tuningFor(id).kick.stiff}`);
  // What Current draws is the tuning itself (KR-7 and P9 are their class defaults).
  assert.deepEqual(FIVE.map((id) => tuningFor(id).kick.stiff), [1, 1.25, 1.3, 0.85, 0.85]);
  for (const id of ['bulwark', 'longbow', 'hammer']) assert.equal(HEAVY_STIFF[id], undefined, id);
});

/** One round on a gun model's springs, then 0.5 s of settling in frames of `dt` (the springs sub-step at 240 Hz): every spring per frame. */
function oneRound(id, stiff, dt = 1 / 240) {
  const r = createRecoil();
  r.fire(WEAPONS[id], tuningFor(id).kick, { seq: 11, burstIndex: 0 }, 0, undefined, stiff);
  const out = [];
  for (let i = 0; i < Math.round(0.5 / dt); i++) {
    r.update(dt);
    out.push({ back: r.back, hop: r.hop, pitch: r.pitch, yaw: r.yaw, roll: r.roll });
  }
  return out;
}

test('gun model: Heavy\'s softer spring keeps each round\'s peak and only settles slower; none passed is the gun\'s own', () => {
  const peak = (run, k) => Math.max(...run.map((o) => Math.abs(o[k])));
  for (const id of FIVE) {
    const own = tuningFor(id).kick.stiff;
    assert.deepStrictEqual(oneRound(id, undefined), oneRound(id, own), `${id}: no stiff is the kick's own (Current)`);
    const a = oneRound(id, undefined);
    const b = oneRound(id, HEAVY_STIFF[id]);
    // stiff scales the impulse as it scales the spring: the same peak (within 1% on fine steps). At the
    // springs' own 240 Hz sub-steps the stiffer spring loses a little more of it to the integrator (under 5%).
    const fa = oneRound(id, undefined, 1 / 2000);
    const fb = oneRound(id, HEAVY_STIFF[id], 1 / 2000);
    for (const k of ['back', 'hop', 'pitch', 'yaw', 'roll']) {
      if (peak(fa, k) < 1e-6) continue;
      assert.ok(Math.abs(peak(fb, k) / peak(fa, k) - 1) < 0.01, `${id} ${k}: peak ${peak(fb, k)} against ${peak(fa, k)}`);
      assert.ok(Math.abs(peak(b, k) / peak(a, k) - 1) < 0.05, `${id} ${k} in game: peak ${peak(b, k)} against ${peak(a, k)}`);
    }
    // When the muzzle rise has come back under a tenth of its peak: later on the softer spring, by about own / heavy.
    const settle = (run) => {
      const peak = Math.max(...run.map((o) => Math.abs(o.pitch)));
      const top = run.findIndex((o) => Math.abs(o.pitch) === peak);
      return run.findIndex((o, i) => i > top && Math.abs(o.pitch) < peak * 0.1);
    };
    const ratio = settle(b) / settle(a);
    assert.ok(ratio > 1.1 && Math.abs(ratio - own / HEAVY_STIFF[id]) < 0.15, `${id}: settles ${ratio.toFixed(2)}x slower (own / heavy ${(own / HEAVY_STIFF[id]).toFixed(2)})`);
  }
});

/**
 * A 10-round spray on a gun model's springs at the gun's own fire interval, aimed `ads` (0..1) with
 * Steady's shares (the default aim feel), at 240 Hz frames: every spring per frame.
 */
function spray(id, soft, ads, rounds = 10) {
  const r = createRecoil();
  const def = WEAPONS[id];
  const out = [];
  let next = 0;
  let k = 0;
  for (let i = 0; i < Math.round((rounds * def.fireInterval + 0.4) * 240); i++) {
    const t = i / 240;
    if (k < rounds && t >= next - 1e-9) {
      r.fire(def, tuningFor(id).kick, { seq: 40 + k, burstIndex: k }, ads, STEADY.gunAds, soft);
      k++;
      next += def.fireInterval;
    }
    r.update(1 / 240);
    out.push({ back: r.back, hop: r.hop, pitch: r.pitch, yaw: r.yaw, roll: r.roll });
  }
  return out;
}

test('gun model: aimed, Heavy is the gun\'s own spring (a 10-round aimed spray rides within 3% of Current); at the hip it is Heavy\'s', () => {
  const peak = (run, k) => Math.max(...run.map((o) => Math.abs(o[k])));
  for (const id of FIVE) {
    const cur = spray(id, undefined, 1);
    const heavy = spray(id, HEAVY_STIFF[id], 1);
    for (const k of ['back', 'hop', 'pitch', 'yaw', 'roll']) {
      if (peak(cur, k) < 1e-6) continue;
      const ratio = peak(heavy, k) / peak(cur, k);
      assert.ok(Math.abs(ratio - 1) <= 0.03, `${id} ${k} aimed: Heavy rides ${ratio.toFixed(3)}x Current`);
    }
    // Half way in, half way between; at the hip a single round settles on Heavy's spring (see above).
    const settleAt = (run) => {
      const p = peak(run, 'pitch');
      const top = run.findIndex((o) => Math.abs(o.pitch) === p);
      return run.findIndex((o, i) => i > top && Math.abs(o.pitch) < p * 0.1);
    };
    const own = tuningFor(id).kick.stiff;
    const hip = settleAt(spray(id, HEAVY_STIFF[id], 0, 1)) / settleAt(spray(id, undefined, 0, 1));
    const half = settleAt(spray(id, HEAVY_STIFF[id], 0.5, 1)) / settleAt(spray(id, undefined, 0.5, 1));
    assert.ok(Math.abs(hip - own / HEAVY_STIFF[id]) < 0.15, `${id}: at the hip a round settles ${hip.toFixed(2)}x slower`);
    assert.ok(half > 1.02 && half < hip, `${id}: half aimed, in between (${half.toFixed(2)}x)`);
  }
});

test('only the client reads the gun feel: no server, shared sim, wire or camera file imports it', () => {
  const files = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (name.endsWith('.js')) files.push(path);
    }
  };
  for (const dir of ['server', 'shared', 'client/src']) walk(join(ROOT, dir));
  const users = files
    .filter((f) => /from\s+['"][^'"]*gunFeel\.js['"]/.test(readFileSync(f, 'utf8')))
    .map((f) => relative(ROOT, f).split(sep).join('/'))
    .sort();
  assert.deepEqual(users, [
    'client/src/audio/wiring.js',
    'client/src/core/settings.js',
    'client/src/fx/events.js',
    'client/src/game/gunFeelKey.js',
    'client/src/ui/hud/status.js',
    'client/src/ui/shell/settingsModel.js',
    'client/src/view/index.js',
  ], 'the fx, the audio, the gun model, the setting, its row, its status line and Training\'s key: nothing that aims, moves the camera or goes on the wire');
});

// --------------------------------------------------------- Training's F9 ---

/** A window stand-in: `press(code, extra)` dispatches a keydown to its listeners. */
function fakeWindow() {
  const listeners = new Set();
  return {
    listeners,
    addEventListener: (type, fn) => type === 'keydown' && listeners.add(fn),
    removeEventListener: (type, fn) => type === 'keydown' && listeners.delete(fn),
    press(code, extra = {}) {
      const e = { code, repeat: false, defaultPrevented: false, ctrlKey: false, altKey: false, metaKey: false, target: null, preventDefault() { e.defaultPrevented = true; }, ...extra };
      for (const fn of [...listeners]) fn(e);
      return e;
    },
  };
}

test('F9 flips the gun feel through the setting itself, only while playing, never for a held, modified, typed or taken press', () => {
  assert.equal(GUN_FEEL_KEY, 'F9');
  const used = Object.values(DEFAULT_BINDINGS).flat();
  assert.ok(!used.includes(GUN_FEEL_KEY), 'no action is on F9 by default');
  const events = createEventBus();
  const values = {};
  const asked = [];
  events.on(EV.UI_SET_SETTING, (p) => {
    asked.push({ ...p });
    values[p.key] = p.value;
  });
  let mode = 'game';
  const ctx = { events, settings: { get: (k) => values[k] }, input: { getMode: () => mode } };
  const win = fakeWindow();
  const key = createGunFeelKey(ctx, win);
  assert.equal(win.listeners.size, 1, 'one window listener');
  const e = win.press('F9');
  assert.deepEqual(asked, [{ key: 'gunFeel', value: 'heavy' }], 'asked of core, as Settings does (unset is Current)');
  assert.equal(e.defaultPrevented, true, 'the key is taken');
  win.press('F9');
  assert.equal(values.gunFeel, 'current', 'and back');
  const n = asked.length;
  for (const extra of [{ repeat: true }, { ctrlKey: true }, { altKey: true }, { metaKey: true }, { defaultPrevented: true }, { target: { tagName: 'input' } }, { target: { tagName: 'TEXTAREA' } }, { target: { isContentEditable: true } }]) {
    const ev = win.press('F9', extra);
    assert.equal(asked.length, n, JSON.stringify(extra));
    if (!extra.defaultPrevented) assert.equal(ev.defaultPrevented, false, `${JSON.stringify(extra)}: not taken`);
  }
  win.press('F8');
  win.press('KeyF');
  assert.equal(asked.length, n, 'other keys do nothing');
  for (const m of ['ui', 'menu', undefined]) {
    mode = m;
    assert.equal(win.press('F9').defaultPrevented, false, `mode ${m}: behind a panel, in chat or out of a match`);
  }
  assert.equal(asked.length, n);
  mode = 'game';
  key.dispose();
  assert.equal(win.listeners.size, 0, 'dispose lets go of the key');
  assert.equal(createGunFeelKey(ctx, null).dispose(), undefined, 'no window (a test, a worker): nothing to listen to');
});

test('polish 4: F9 says the UI toggle with each flip it makes, and nothing for a press it leaves alone', () => {
  const events = createEventBus();
  const values = {};
  const heard = [];
  events.on(EV.UI_SET_SETTING, (p) => (values[p.key] = p.value));
  events.on(EV.UI_SOUND, (p) => heard.push(p.id));
  let mode = 'game';
  const win = fakeWindow();
  const key = createGunFeelKey({ events, settings: { get: (k) => values[k] }, input: { getMode: () => mode } }, win);
  win.press('F9');
  win.press('F9');
  assert.deepEqual(heard, ['toggle', 'toggle'], 'one toggle a flip');
  win.press('F9', { repeat: true });
  mode = 'ui';
  win.press('F9');
  assert.deepEqual(heard, ['toggle', 'toggle'], 'a held key or a panel: nothing flips, nothing said');
  key.dispose();
});

test('Training\'s authority listens for F9 from when it is made and lets go when it is disposed; online there is no key', async () => {
  const saved = globalThis.window;
  const win = fakeWindow();
  globalThis.window = win;
  try {
    const tick = () => new Promise((r) => setTimeout(r, 0));
    // Online: the game module adds no key listener.
    const online = createFakeCtx({ params: { offline: false } });
    const g1 = createGame();
    online.ctx.game = g1;
    g1.init(online.ctx);
    for (let i = 0; i < 6; i++) await tick();
    assert.equal(win.listeners.size, 0, 'an online match has no gun feel key');
    g1.dispose();
    // Training: the authority's chunk lands and listens.
    const h = createFakeCtx({ params: { offline: true, map: 'testrange' }, state: 'boot' });
    h.ctx.input.getMode = () => 'game';
    const asked = [];
    h.events.on(EV.UI_SET_SETTING, (p) => asked.push({ ...p }));
    const game = createGame();
    h.ctx.game = game;
    game.init(h.ctx);
    for (let i = 0; i < 20 && win.listeners.size === 0; i++) await tick();
    assert.equal(win.listeners.size, 1, 'Training listens');
    win.press('F9');
    assert.deepEqual(asked, [{ key: 'gunFeel', value: 'heavy' }]);
    game.dispose();
    assert.equal(win.listeners.size, 0, 'leaving Training lets go of it');
  } finally {
    globalThis.window = saved;
  }
});

// ------------------------------------------- the headline: identical bullets ---

/**
 * The same script against the real game module and a mini server, the gun feel set per frame; what
 * decides hits is recorded (the input messages, the aim, the prediction, the server's state and
 * events, every bullet).
 */
function play(script, feelAt) {
  const loadout = LOADOUT_PRESETS.find((p) => p.id === 'assault').loadout;
  const c = connectClient({ createGame, world, mapDef, loadout, settings: { gunFeel: feelAt(0), fov: 103 } });
  const rec = { sent: [], aim: [], pred: [], server: [], serverEvents: [], shots: [] };
  const send = c.link.net.send;
  c.link.net.send = (str) => {
    rec.sent.push(str);
    return send(str);
  };
  const emit = c.server.emit;
  c.server.emit = (ev) => {
    emit(ev);
    rec.serverEvents.push(structuredClone(ev));
  };
  c.h.events.on(EV.LOCAL_FIRE, (p) => rec.shots.push(structuredClone(p)));
  let i = 0;
  for (const step of script) {
    for (let k = 0; k < step.n; k++, i++) {
      c.h.settings.gunFeel = feelAt(i);
      c.h.input.buttons = step.buttons || 0;
      c.h.input.dx = step.dx || 0;
      c.h.input.dy = step.dy || 0;
      c.frame(step.ms || TICK_MS);
      const view = c.game.getLocalView();
      rec.aim.push([view.yaw, view.pitch]);
      rec.pred.push(structuredClone(c.game.getLocalState()));
      rec.server.push(structuredClone(c.server.players.get(1).state));
    }
  }
  return rec;
}

const { ADS, FIRE } = BUTTON;
/** KR-7: look at the hip, an aimed spray pulled down against the climb, a hip burst; frames that do not divide the tick. */
const RIFLE = [
  { n: 20, dx: 3, dy: -1 },
  { n: 24, buttons: ADS, dx: 2 },
  { n: 15, buttons: ADS | FIRE },
  { n: 30, buttons: ADS | FIRE, dy: 3, dx: -1, ms: 11 },
  { n: 30, buttons: ADS, ms: 23 },
  { n: 30, buttons: FIRE, dx: -2, dy: 1, ms: 7 },
  { n: 40 },
];

test('bullets: the same inputs send the same bytes and make the same prediction, server state and bullets in both feels, flipped mid-burst', { skip: needSim }, () => {
  const current = play(RIFLE, () => 'current');
  const heavy = play(RIFLE, () => 'heavy');
  const flipped = play(RIFLE, (i) => (Math.floor(i / 9) % 2 ? 'heavy' : 'current'));
  assert.ok(current.shots.length >= 8 && current.sent.length > 50, `the run fired (${current.shots.length}) and sent (${current.sent.length})`);
  assert.equal(current.shots[0].weaponId, 'kr7');
  for (const [label, b] of [['heavy', heavy], ['flipped', flipped]]) {
    assert.deepStrictEqual(b.sent, current.sent, `${label}: the input messages, byte for byte`);
    assert.deepStrictEqual(b.aim, current.aim, `${label}: the view angles`);
    assert.deepStrictEqual(b.pred, current.pred, `${label}: the prediction (ammo, recoil, spread, position)`);
    assert.deepStrictEqual(b.shots, current.shots, `${label}: every bullet`);
    assert.deepStrictEqual(b.server, current.server, `${label}: the server's state`);
    assert.deepStrictEqual(b.serverEvents, current.serverEvents, `${label}: the server's events`);
  }
  assert.ok(WEAPONS.kr7.tracerEvery === 3, 'the weapon table is untouched (BUILD_ID)');
});
