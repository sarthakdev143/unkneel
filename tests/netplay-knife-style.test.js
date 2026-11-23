// One knife (CONTRACT 9.3 "Knife targets", 9.8 "The knife's motion"; 2026-11-24): Training's K and
// its variants (Old, A, B, C) are gone; every match, Training included, draws the New knife (the Old
// one only as a match's fallback while the New one's chunk is not in). The knife every match plays:
// its damage, reach and timings (the slash's strike at 0.2 s since 2026-11-24, so that it reads at
// 30-40 fps), the same in Training as online, with no lunge.

import { test, before, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { createGame } from '../client/src/game/index.js';
import { createFakeCtx } from '../client/src/game/dev/harness.js';
import { KNIFE_PIT } from '../client/src/game/knifeLab.js';
import { knifeStyle, setKnifeStyle, KNIFE_NEW } from '../client/src/core/knifeStyle.js';
import { EV } from '../shared/events.js';
import { BUTTON, DT, HIT_KIND, KNIFE_SLOT } from '../shared/constants.js';
import { MELEE } from '../shared/weapons.js';
import { loadMap } from '../shared/maps/index.js';
import { createWorld } from '../shared/sim/world.js';
import { simStatus } from '../shared/simStatus.js';

const sim = simStatus();
const needSim = sim.all ? false : `shared/sim placeholder: ${sim.placeholders.join(', ')}`;
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

let mapDef = null;
let world = null;
before(async () => {
  mapDef = await loadMap('testrange');
  world = createWorld(mapDef);
});
afterEach(() => {
  setKnifeStyle(KNIFE_NEW);
  delete globalThis.window;
});

/** A keydown as the page sends it. */
function key(code, extra = {}) {
  const e = new Event('keydown');
  return Object.assign(e, { code, ...extra });
}

async function boot({ offline = true, params = {} } = {}) {
  globalThis.window = new EventTarget();
  const h = createFakeCtx({ params: { offline, map: 'testrange', ...params }, state: 'boot' });
  const game = createGame();
  h.ctx.game = game;
  game.init(h.ctx);
  h.setState('menu');
  h.frame();
  if (offline) {
    // The knife targets are a chunk of their own, imported as the match starts: a few more turns.
    for (let i = 0; i < 200 && h.getState() !== 'loading'; i++) await tick();
    h.finishLoading(world, mapDef);
  }
  const run = (frames, buttons = 0) => {
    for (let i = 0; i < frames; i++) {
      h.input.buttons = buttons;
      h.frame(DT);
    }
  };
  run(2);
  const pressK = () => globalThis.window.dispatchEvent(key('KeyK'));
  return { h, game, run, pressK };
}

test('one knife: K does nothing, in Training or online; the knife is New everywhere', { skip: needSim }, async () => {
  for (const offline of [true, false]) {
    const o = await boot(offline ? { params: { dummies: 0, hostile: true, knife: true } } : { offline: false });
    o.pressK();
    o.run(3);
    o.pressK();
    o.run(3);
    assert.equal(knifeStyle(), KNIFE_NEW, offline ? 'Training: New' : 'online: New');
    o.game.dispose();
  }
});

test('display only, and one knife: nothing on the server, in the sim or in the shared rules knows the style; no player can set it; no lunge; the knife every match plays', () => {
  const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  const jsIn = (dir) => readdirSync(new URL(`../${dir}`, import.meta.url), { recursive: true }).filter((f) => String(f).endsWith('.js')).map((f) => `${dir}/${String(f).replace(/\\/g, '/')}`);
  for (const f of [...jsIn('server'), ...jsIn('shared')]) {
    assert.doesNotMatch(src(f), /knifeStyle|knifeVariants|setMeleeOverride|knifeLab/, `${f} never touches the knife's look`);
  }
  assert.equal(existsSync(new URL('../shared/knifeVariants.js', import.meta.url)), false, 'the variants registry is gone');
  assert.equal(existsSync(new URL('../client/src/game/knifeStyles.js', import.meta.url)), false, 'the slash styles are gone');
  assert.doesNotMatch(src('shared/weapons.js'), /meleeOverride|meleeBaseParams/, 'meleeParams is the knife, always');
  for (const f of jsIn('client/src')) {
    const s = src(f);
    // Only the dev tools force the Old knife (its own motion is checked by tests); no player ever can.
    if (/setKnifeStyle\(/.test(s) && !f.endsWith('core/knifeStyle.js')) assert.equal(f, 'client/src/view/dev/knifeTrace.js', `${f} sets the style`);
    assert.doesNotMatch(s, /KeyK|knifeStyleLabel|KNIFE_HINT|KNIFE_TOAST/, `${f}: no K, no knife toast or hint`);
    assert.doesNotMatch(s, /\blunge/i, `${f}: no lunge`);
  }
  // The targets are a chunk of their own: only Training's authority imports it, and only dynamically.
  for (const f of jsIn('client/src')) {
    const s = src(f);
    assert.doesNotMatch(s, /from\s*['"][^'"]*knifeLab\.js['"]/, `${f} never imports the knife targets statically`);
    if (/import\(\s*['"][^'"]*knifeLab\.js['"]\s*\)/.test(s)) assert.equal(f, 'client/src/game/offline.js', `${f} loads the knife targets`);
  }
  assert.deepEqual(
    [MELEE.slash.damage, MELEE.slash.reach, MELEE.slash.strikeDelay, MELEE.slash.swingTime, MELEE.slash.cooldown, MELEE.stab.damage, MELEE.stab.reach, MELEE.stab.strikeDelay, MELEE.stab.swingTime, MELEE.stab.cooldown, MELEE.damage, MELEE.strikeDelay],
    [55, 2.0, 0.2, 0.48, 0.6, 150, 2.4, 0.24, 0.68, 0.95, 150, 0.14],
    'the knife every match plays (the slash retimed 2026-11-24: 0.1 / 0.38 / 0.5 before)',
  );
});

// ------------------------------------------------------------- Training ---
async function training() {
  const o = await boot({ params: { dummies: 0, hostile: true, knife: true } });
  o.h.input.slot = KNIFE_SLOT;
  o.run(40);
  assert.equal(o.game.getLocalState().slot, KNIFE_SLOT, 'the knife is out');
  const pit = o.game.getRemotePlayers().filter((d) => d.enemy);
  assert.equal(pit.length, KNIFE_PIT.length, 'the knife targets');
  return { ...o, pit };
}
/** One press of `button`: ticks from the swing's start to its strike, the server's answer, the damage, how far the player moved. */
function swing(o, button) {
  const { h, run } = o;
  const from = h.log.length;
  const s = o.game.getLocalState();
  const x0 = s.x;
  const z0 = s.z;
  run(1, button);
  let ticks = 0;
  for (; ticks < 80; ticks++) {
    if (h.log.slice(from).some((e) => e.name === EV.LOCAL_MELEE && e.payload.stage === 'strike')) break;
    run(1);
  }
  run(70);
  const answers = h.log.slice(from).filter((e) => e.name === EV.MELEE).map((e) => e.payload);
  assert.equal(answers.length, 1, 'one strike');
  const after = o.game.getLocalState();
  return { ticks, hit: answers[0].hit, kill: answers[0].kill, dealt: h.log.slice(from).filter((e) => e.name === EV.HIT_DEALT).map((e) => e.payload.damage), moved: Math.hypot(after.x - x0, after.z - z0) };
}

test('Training: the near target stands in reach, and the knife lands its blows on its own ticks, with no lunge', { skip: needSim }, async () => {
  const o = await training();
  const s = o.game.getLocalState();
  const near = o.pit[0];
  assert.ok(Math.hypot(near.x - s.x, near.z - s.z) < MELEE.slash.reach, 'the near one within the knife\'s 2 m');
  near.health = 1e6;
  const results = [swing(o, BUTTON.FIRE), swing(o, BUTTON.ADS)];
  for (const r of results) {
    assert.equal(r.hit, HIT_KIND.PLAYER);
    assert.ok(r.moved < 1e-6, 'no lunge');
  }
  // The slash strikes 12 ticks in (0.2 s), the stab 15 (0.24 s, as approved).
  assert.deepEqual(results.map((r) => [r.ticks, r.dealt]), [[12, [55]], [15, [150]]], 'the knife\'s own timing and damage');
  o.game.dispose();
});
