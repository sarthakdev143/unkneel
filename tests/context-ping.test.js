// Contextual ping (CONTRACT 4.5 `contextPing`, 9.13): a crosshair point relayed to the sender's
// team only, clamped by the server to 80 m and to the map, rate-limited per connection, and the
// pure label/clamp helpers the world marker and the HUD line share.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { initMaps } from '../shared/maps/index.js';
import { C2S, S2C, validateClientMessage, PROTOCOL_VERSION } from '../shared/protocol.js';
import { PING_MAX_M, PING_ENEMY_M } from '../shared/constants.js';
import { clampPingPoint, pingLabel, pingLine, pingOpacity } from '../shared/ping.js';
import { ACTION_IDS, DEFAULT_BINDINGS, defaultBindings, bindingConflicts, migrateBindingDefaults } from '../client/src/core/bindings.js';
import { gamepadFrame } from '../client/src/input/math.js';
import { TOUCH_GLYPHS } from '../client/src/input/touchControls.js';
import { Connection, PING_LIMIT } from '../server/connection.js';
import { createHarness } from '../server/testkit.js';
import * as THREE from 'three';
import { createPingMarker } from '../client/src/entities/pingMarker.js';
import { RENDER_ORDER } from '../shared/constants.js';
import * as nodeModule from 'node:module';
import { createFakeDom } from '../client/src/ui/hud/dev/fakeDom.js';
import { EV } from '../shared/events.js';

// ping.js imports its style sheet; under Node it is an empty module (as in hud-widgets.test.js).
if (typeof nodeModule.registerHooks === 'function') {
  nodeModule.registerHooks({
    load(url, context, nextLoad) {
      if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true };
      return nextLoad(url, context);
    },
  });
}
const { createPing } = await import('../client/src/ui/hud/ping.js');

before(async () => {
  await initMaps({ build: true });
});

test('wire: contextPing is its own cold type (the RTT `ping` hot message keeps its name), PROTOCOL bumped', () => {
  assert.equal(C2S.CONTEXT_PING, 'contextPing');
  assert.equal(S2C.CONTEXT_PING, 'contextPing');
  // The final number is the coordinator's renumber pass (kit-carried took 35); this lane only
  // pins that the bump past teammate revive (34) happened, against the exported constant.
  assert.ok(PROTOCOL_VERSION > 34, `PROTOCOL_VERSION ${PROTOCOL_VERSION} is past 34`);
  assert.equal(validateClientMessage({ t: C2S.CONTEXT_PING, x: 1, y: 2, z: 3 }), null);
  assert.ok(validateClientMessage({ t: C2S.CONTEXT_PING, x: NaN, y: 2, z: 3 }), 'a NaN coordinate is refused');
  assert.ok(validateClientMessage({ t: C2S.CONTEXT_PING, x: '1', y: 2, z: 3 }), 'a string coordinate is refused');
  assert.ok(validateClientMessage({ t: C2S.CONTEXT_PING, x: 1, y: 2 }), 'a missing coordinate is refused');
});

test('pure helpers: clamp to 80 m then to the bounds; labels and the through-wall opacity', () => {
  const wide = { min: [-500, -10, -500], max: [500, 50, 500] };
  const far = clampPingPoint(0, 0, 0, 200, 0, 0, wide);
  assert.ok(Math.abs(Math.hypot(far.x, far.y, far.z) - PING_MAX_M) < 1e-9, '200 m out is clamped to the 80 m cap');
  const near = clampPingPoint(0, 1, 0, 3, 2, 4, wide);
  assert.deepEqual(near, { x: 3, y: 2, z: 4 }, 'a point in range and in bounds is untouched');
  const out = clampPingPoint(0, 1, 0, 999, 999, -999, { min: [-22, -0.5, -16], max: [22, 14, 16] });
  assert.ok(out.x <= 22 && out.y <= 14 && out.z >= -16, 'inside the map bounds on every axis');
  assert.equal(pingLabel('enemy', 'Ana'), 'Ana — ENEMY HERE');
  assert.equal(pingLabel('point', 'Ana'), 'Ana pinged');
  assert.equal(pingLine('enemy', 'Ana'), 'Ana pinged an enemy');
  assert.equal(pingLine('point', 'Ana'), 'Ana pinged a point');
  assert.equal(pingOpacity(true), 1, 'a clear line of sight is full');
  assert.equal(pingOpacity(false), 0.4, 'through a wall it steps down, never off');
  assert.equal(PING_ENEMY_M, 3);
});

test('the ping action: KeyT by default and free, a touch glyph, and the pad\u2019s D-pad right', () => {
  assert.ok(ACTION_IDS.includes('ping'));
  assert.deepEqual(DEFAULT_BINDINGS.ping, ['Mouse1', 'KeyZ']);
  for (const [action, codes] of Object.entries(DEFAULT_BINDINGS)) {
    if (action !== 'ping') assert.ok(!codes.includes('Mouse1') && !codes.includes('KeyZ'), `the ping keys are free of ${action}`);
  }
  // The v10 one-time move: exact old defaults migrate, a player's own list never does.
  const old = { ...defaultBindings(), ping: ['KeyT'], chat_team: ['KeyY'], inspect: ['KeyI'] };
  const moved = migrateBindingDefaults(old);
  assert.deepEqual([moved.ping, moved.chat_team, moved.inspect], [['Mouse1', 'KeyZ'], ['KeyU'], ['KeyI', 'KeyY']]);
  const own = { ...old, ping: ['KeyT', 'KeyX'], chat_team: [] };
  assert.deepEqual([migrateBindingDefaults(own).ping, migrateBindingDefaults(own).chat_team], [['KeyT', 'KeyX'], []]);
  const blocked = { ...old, reload: ['KeyZ'] };
  assert.deepEqual(migrateBindingDefaults(blocked).ping, ['KeyT'], 'a held new code keeps the old ping key');
  assert.deepEqual(bindingConflicts(defaultBindings()), {}, 'the defaults stay disjoint');
  assert.ok(TOUCH_GLYPHS.ping?.length > 0, 'the touch button has a glyph');
  const buttons = Array.from({ length: 17 }, () => ({ pressed: false, value: 0 }));
  buttons[15].pressed = true; // D-pad right: up/down are lethal/tactical, left is spectateNext
  assert.equal(gamepadFrame({ mapping: 'standard', axes: [0, 0, 0, 0], buttons }).actions.ping, true);
  buttons[15].pressed = false;
  assert.equal(gamepadFrame({ mapping: 'standard', axes: [0, 0, 0, 0], buttons }).actions.ping, false);
});

test('rate limit: the ping class bursts 2 and refills one per 2 s', () => {
  assert.deepEqual({ ...PING_LIMIT }, { rate: 1, windowMs: 2000, burst: 2 });
  const ws = { on() {}, readyState: 1, bufferedAmount: 0, send() {}, ping() {}, close() {}, terminate() {}, pause() {} };
  const conn = new Connection(ws, '', () => 0);
  assert.equal(conn.allow('ping', 0), true);
  assert.equal(conn.allow('ping', 0), true, 'the burst');
  assert.equal(conn.allow('ping', 0), false, 'a third at once is refused');
  assert.equal(conn.allow('ping', 1999), false);
  assert.equal(conn.allow('ping', 2000), true, 'one token back after 2 s');
  assert.equal(conn.allow('ping', 2000), false);
});

/** A TDM harness with bodies on the field, teams read back rather than assumed. */
function field() {
  const h = createHarness({ humans: 3, settings: { botCount: 0 } });
  h.run(0.2);
  const clients = h.clients;
  const byId = new Map(clients.map((c) => [c.id, c]));
  const rec = (c) => h.room.players.get(c.id);
  const sender = clients[0];
  const mate = clients.find((c) => c !== sender && rec(c).team === rec(sender).team);
  const enemy = clients.find((c) => rec(c).team !== rec(sender).team);
  assert.ok(mate && enemy, 'the harness seats a teammate and an enemy');
  const place = (c, x, y, z) => {
    const s = h.player(c).state;
    s.x = x; s.y = y; s.z = z; s.alive = true;
  };
  place(sender, 0, 0, 0);
  place(mate, -5, 0, -5);
  place(enemy, 10, 0, 0);
  for (const c of clients) c.conn.take();
  return { h, sender, mate, enemy, byId };
}

const pingsOf = (c) => c.conn.take().filter((m) => m && m.t === S2C.CONTEXT_PING);

test('relay: the sender\u2019s team sees the ping (kind enemy near an enemy), the enemy side hears nothing', () => {
  const { sender, mate, enemy } = field();
  sender.send(C2S.CONTEXT_PING, { x: 10.5, y: 1, z: 0 });
  const mine = pingsOf(sender);
  const mates = pingsOf(mate);
  const foes = pingsOf(enemy);
  assert.equal(foes.length, 0, 'an enemy connection receives nothing');
  assert.equal(mates.length, 1, 'the teammate receives it');
  assert.equal(mine.length, 1, 'the pinger sees their own ping');
  assert.equal(mates[0].by, sender.id);
  assert.equal(mates[0].name, sender.name);
  assert.equal(mates[0].kind, 'enemy', 'an enemy body within 3 m of the point');
  assert.ok(Math.abs(mates[0].x - 10.5) < 1e-9 && mates[0].y === 1 && mates[0].z === 0);
});

test('relay: a point with no enemy near it is kind point', () => {
  const { sender, mate } = field();
  sender.send(C2S.CONTEXT_PING, { x: -8, y: 1, z: 6 });
  const got = pingsOf(mate);
  assert.equal(got.length, 1);
  assert.equal(got[0].kind, 'point');
});

test('relay: the server clamps a point 200 m away into range and inside the map', () => {
  const { sender, mate } = field();
  sender.send(C2S.CONTEXT_PING, { x: 200, y: 1, z: 0 });
  const got = pingsOf(mate);
  assert.equal(got.length, 1);
  const d = Math.hypot(got[0].x - 0, got[0].y - 0, got[0].z - 0);
  assert.ok(d <= PING_MAX_M + 1e-9, `relayed point is ${d} m out, within the cap`);
  assert.ok(got[0].x <= 22, 'and inside the testrange bounds');
  assert.ok(got[0].x < 200, 'never the client\u2019s word verbatim');
});

test('world marker: a diamond and label at the point, full in sight, stepped down through a wall, gone after its life', () => {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.1, 500);
  camera.position.set(0, 1.6, 0);
  const sight = { clear: true };
  const ctx = { engine: { scene, camera }, world: { sightLine: () => sight.clear } };
  const tex = new THREE.Texture();
  const marker = createPingMarker(ctx, { enemyMap: tex, pointMap: tex, labelMap: tex });
  const ping = { by: 2, name: 'Ana', x: 10, y: 1, z: -5, kind: 'enemy', at: 0 };
  const frames = (n) => { for (let i = 0; i < n; i++) marker.update(1 / 60, [ping]); };
  frames(30);
  assert.equal(scene.children.filter((o) => o.name === 'ping-marker').length, 1, 'one diamond sprite');
  const diamond = scene.children.find((o) => o.name === 'ping-marker');
  assert.equal(diamond.material.depthTest, false, 'drawn through walls, faded (never depth-hidden)');
  assert.equal(diamond.renderOrder, RENDER_ORDER.NAME_TAG);
  assert.equal(diamond.visible, true);
  assert.ok(Math.abs(diamond.position.x - 10) < 1e-9 && Math.abs(diamond.position.y - 1) < 1e-9, 'at the pinged point');
  assert.ok(diamond.material.opacity > 0.95, 'a clear line of sight is full strength');
  sight.clear = false;
  frames(30);
  assert.ok(Math.abs(diamond.material.opacity - 0.4) < 0.01, 'through a wall it steps down to 0.4, not off');
  assert.equal(marker.state().length, 1);
  for (let i = 0; i < 400; i++) marker.update(1 / 60, [ping]);
  assert.equal(marker.state().length, 0, 'gone once its 6 s are up');
  assert.equal(diamond.visible, false);
  marker.dispose();
});

test('hud line: the newest fresh ping shows under the compass for 3 s, with one recorded click', () => {
  const dom = createFakeDom();
  globalThis.document = dom.document;
  const sounds = [];
  const top = dom.document.createElement('div');
  const hud = { top, emit: (name, p) => sounds.push([name, p]) };
  const widget = createPing(hud);
  const el = top.children[0];
  const pings = [{ by: 2, name: 'Ana', x: 1, y: 1, z: 1, kind: 'enemy', at: 900 }];
  const S = (now) => ({ now, game: { getContextPings: () => pings } });
  widget.update(S(1000));
  assert.ok(el.classList.contains('is-on'), 'the line is up');
  assert.ok(el.classList.contains('is-enemy'));
  assert.equal(el.children[1].textContent, 'Ana pinged an enemy');
  assert.deepEqual(sounds, [[EV.UI_SOUND, { id: 'click' }]], 'one UI click for the new ping');
  widget.update(S(1100));
  widget.update(S(1200));
  assert.equal(sounds.length, 1, 'no second click while the same ping shows');
  widget.update(S(900 + 3000));
  assert.ok(!el.classList.contains('is-on'), 'the line is down once its 3 s are up');
  widget.reset();
});

test('relay: a ping from nobody in the match (no body) is dropped, not relayed', () => {
  const { h, sender, mate } = field();
  h.player(sender).state.alive = false;
  sender.send(C2S.CONTEXT_PING, { x: 1, y: 1, z: 1 });
  assert.equal(pingsOf(mate).length, 0);
  assert.equal(pingsOf(sender).length, 0);
});
