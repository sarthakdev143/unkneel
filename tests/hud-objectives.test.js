import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { TEAM } from '../shared/constants.js';
import { createFakeDom } from '../client/src/ui/hud/dev/fakeDom.js';

registerHooks({
  load(url, context, next) {
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true };
    return next(url, context);
  },
});
const { createBomb } = await import('../client/src/ui/hud/bomb.js');
const { createSite } = await import('../client/src/ui/hud/site.js');

function fixture(t, widget) {
  const dom = createFakeDom();
  const previous = globalThis.document;
  globalThis.document = dom.document;
  t.after(() => {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  });
  const top = document.createElement('div');
  const site = { min: [-2, -12], max: [2, -8], index: 1, nextIndex: 2, rotatesAt: 140000 };
  const mapDef = { sites: [site], solids: [
    { min: [-3, -1, -13], max: [3, 0, -7] },
    { min: [7, 4, -3], max: [13, 5, 3] },
  ] };
  const bomb = { state: 'carried', carrierId: 1, plantMs: 0, plantMaxMs: 4000, defuseMs: 0 };
  const game = {
    getBombState: () => bomb, getSiteState: () => site, getServerTime: () => 100000,
    getRound: () => 1, isEnemy: (id) => id === 2, getPlayerName: () => 'Private',
  };
  const S = { game, team: TEAM.ALPHA, localId: 1, alive: true, view: { x: 0, z: 0, yaw: 0 }, state: { x: 0, y: 0, z: 0 } };
  const ui = widget({ top, ctx: { mapDef } });
  const find = (name) => dom.byClass(top, name);
  const text = (name) => dom.textOf(find(name));
  const on = (name) => find(name).classList.contains('is-on');
  return { S, site, bomb, dom, ui, find, text, on, draw: () => ui.update(S) };
}

test('carrier arrow starts pointing up, follows yaw and stops at the site, without steady DOM writes', (t) => {
  const { S, draw, dom, text, find, on } = fixture(t, createBomb);
  draw();
  assert.ok(on('hud-objective__bearing'));
  const arrow = find('hud-objective__arrow');
  assert.match(arrow.querySelector('path').getAttribute('d'), /^M8 1 /, 'the tip is at the top centre');
  assert.equal(arrow.style.transform, 'rotate(0deg)');
  assert.equal(text('hud-objective__range'), '10');
  const writes = dom.total();
  draw();
  assert.equal(dom.total(), writes);
  S.view.yaw = -Math.PI / 2;
  draw();
  assert.equal(arrow.style.transform, 'rotate(-90deg)');
  S.state.z = S.view.z = -9;
  draw();
  assert.ok(!on('hud-objective__bearing'));
  assert.match(text('hud-bomb__word'), /stay.*plant/i);
  S.state.y = 5;
  draw();
  assert.doesNotMatch(text('hud-bomb__word'), /stay/i);
});

test('Demolition gives each side its own task and never guides a defender to a hidden carrier', (t) => {
  const { S, bomb, draw, text, on, ui } = fixture(t, createBomb);
  S.team = TEAM.BRAVO;
  bomb.carrierId = 2;
  bomb.x = 40;
  bomb.z = 30;
  draw();
  assert.match(text('hud-bomb__word'), /defend site A/i);
  assert.equal(text('hud-objective__range'), '10');
  bomb.state = 'dropped';
  bomb.carrierId = 0;
  draw();
  assert.match(text('hud-bomb__word'), /guard.*bomb/i);
  assert.equal(text('hud-objective__range'), '50');
  S.game.getRound = () => 2;
  draw();
  assert.match(text('hud-bomb__word'), /recover.*bomb/i);
  Object.assign(bomb, { state: 'planted', endsAt: 112000, x: 1, y: 0, z: 0 });
  draw();
  assert.match(text('hud-bomb__word'), /protect/i);
  assert.equal(text('hud-bomb__clock'), '0:12');
  S.team = TEAM.ALPHA;
  draw();
  assert.match(text('hud-bomb__word'), /stay.*defuse/i);
  assert.ok(!on('hud-objective__bearing'));
  S.state.y = 4;
  draw();
  assert.doesNotMatch(text('hud-bomb__word'), /stay/i);
  assert.ok(on('hud-objective__bearing'));
  S.alive = false;
  draw();
  assert.ok(!on('hud-objective__bearing'));
  ui.reset();
  assert.ok(!on('hud-bomb'));
});

test('Stronghold still names the scoring hill during a move, then follows the new floor and centre', (t) => {
  const { S, site, draw, on, text, dom, ui } = fixture(t, createSite);
  draw();
  assert.equal(text('hud-objective__range'), '10');
  assert.equal(text('hud-site__clock'), '0:40');
  S.state.z = S.view.z = -10;
  Object.assign(site, { inRelocation: true, rotatesAt: 107500 });
  draw();
  assert.match(text('hud-site__word'), /on site B/i);
  assert.match(text('hud-site__clock'), /next C.*8s/i);
  assert.ok(!on('hud-objective__bearing'));
  const writes = dom.total();
  draw();
  assert.equal(dom.total(), writes);
  Object.assign(site, { min: [8, -2], max: [12, 2], index: 2, nextIndex: 0, inRelocation: false, rotatesAt: 160000 });
  draw();
  assert.ok(on('hud-objective__bearing'));
  assert.match(text('hud-site__word'), /hold site C/i);
  S.state.x = S.view.x = 9;
  S.state.z = S.view.z = 0;
  draw();
  assert.match(text('hud-site__word'), /hold site C/i, 'under the hill');
  S.state.y = 5;
  draw();
  assert.match(text('hud-site__word'), /on site C/i);
  S.state.downed = true;
  draw();
  assert.doesNotMatch(text('hud-site__word'), /on site/i);
  assert.ok(!on('hud-objective__bearing'));
  ui.hidden();
  assert.ok(!on('hud-site'));
});

test('the radial gauge shows the defuse channel from server progress, paused when it stalls', (t) => {
  const { bomb, draw, find, text, on } = fixture(t, createBomb);
  bomb.state = 'planted';
  bomb.carrierId = 0;
  bomb.defuseBy = 2;
  bomb.defuseMs = 3500;
  bomb.defuseMaxMs = 7000;
  bomb.endsAt = 0;
  draw();
  assert.ok(on('hud-action'), 'the gauge is up during a defuse');
  assert.equal(text('hud-action__label'), 'DEFUSING');
  assert.equal(text('hud-action__time'), '3.5s');
  assert.equal(find('hud-action').getAttribute('aria-valuenow'), '50');
  draw();
  assert.ok(find('hud-action').classList.contains('is-paused'), 'unchanged server ms reads paused');
  bomb.defuseMs = 4200;
  draw();
  assert.ok(!find('hud-action').classList.contains('is-paused'), 'advancing progress clears the pause');
  assert.equal(text('hud-action__time'), '2.8s');
});
