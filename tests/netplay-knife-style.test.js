// Training's K (CONTRACT 9.3 "Knife style"): the knife's animation, New (everyone's) or Old (the knife
// before 2026-11-23), flipped live in an offline session (Training) and nowhere else. Display only:
// the knife's damage, reach, timings and every hit are the same either way and the same as every
// online match's (tests/netplay-knife-identity stays green); the variants B and C and their lunge
// are gone.
import { test, before, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { createGame } from '../client/src/game/index.js';
import { createFakeCtx } from '../client/src/game/dev/harness.js';
import { createKnifeLab, KNIFE_PIT, KNIFE_CYCLE } from '../client/src/game/knifeLab.js';
import { knifeStyle, knifeStyleLabel, setKnifeStyle, slashStyleData, KNIFE_NEW, KNIFE_OLD } from '../client/src/core/knifeStyle.js';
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

test('Training starts on A; K cycles A -> B -> C -> Old -> A; never while typing, never on auto-repeat; a swing finishes first; leaving puts New back', () => {
  assert.equal(knifeStyle(), KNIFE_NEW, 'New by default (every online match)');
  assert.deepEqual(['new', 'old', 'A', 'B', 'C'].map((s) => knifeStyleLabel(s)), ['New', 'Old', 'A Diagonal', 'B Reverse', 'C Flat']);
  assert.deepEqual(KNIFE_CYCLE, ['A', 'B', 'C', KNIFE_OLD]);
  const target = new EventTarget();
  const lab = createKnifeLab(target);
  assert.equal(knifeStyle(), 'A', 'Training starts on A');
  assert.ok(slashStyleData('A') && slashStyleData('B') && slashStyleData('C'), 'the styles handed over');
  const idle = { meleeTimer: 0 };
  for (const want of ['B', 'C', KNIFE_OLD, 'A']) {
    target.dispatchEvent(key('KeyK'));
    lab.step(idle);
    assert.equal(knifeStyle(), want);
  }
  target.dispatchEvent(key('KeyK', { repeat: true }));
  target.dispatchEvent(key('KeyJ'));
  target.dispatchEvent(key('KeyK', { ctrlKey: true }));
  const field = new EventTarget();
  field.tagName = 'INPUT';
  const typed = key('KeyK');
  Object.defineProperty(typed, 'target', { value: field });
  lab.onKey(typed);
  lab.step(idle);
  assert.equal(knifeStyle(), 'A', 'nothing took');
  // A press during a swing waits for it to end: a swing never changes its look half way.
  lab.onKey(key('KeyK'));
  lab.step({ meleeTimer: 0.3 });
  assert.equal(knifeStyle(), 'A');
  assert.equal(lab.pending(), 'B');
  lab.onKey(key('KeyK'));
  assert.equal(lab.pending(), 'C', 'two presses before it lands: two steps');
  lab.step(idle);
  assert.equal(knifeStyle(), 'C');
  // The dev tools can put New on (for side-by-side clips); nothing else.
  lab.set(KNIFE_NEW);
  lab.step(idle);
  assert.equal(knifeStyle(), KNIFE_NEW);
  lab.set('Z');
  lab.step(idle);
  assert.equal(knifeStyle(), KNIFE_NEW);
  lab.dispose();
  assert.equal(knifeStyle(), KNIFE_NEW, 'disposed: New');
  assert.equal(slashStyleData('A'), null, 'and the styles gone');
  target.dispatchEvent(key('KeyK'));
  lab.step(idle);
  assert.equal(knifeStyle(), KNIFE_NEW, 'no longer listening');
});

/** Boot an offline game (Training) or an online one, with a page `window` to send keys to. */
async function boot({ offline = true, params = {} } = {}) {
  globalThis.window = new EventTarget();
  const h = createFakeCtx({ params: { offline, map: 'testrange', ...params }, state: 'boot' });
  const game = createGame();
  h.ctx.game = game;
  game.init(h.ctx);
  h.setState('menu');
  h.frame();
  if (offline) {
    // The knife lab is a chunk of its own, imported as the match starts: a few more turns.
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

test('K works in Training only: online it is never heard and the knife is New', { skip: needSim }, async () => {
  const on = await boot({ offline: false });
  on.pressK();
  on.run(3);
  assert.equal(knifeStyle(), KNIFE_NEW, 'online: New');
  on.game.dispose();
  const off = await boot({ params: { dummies: 0, hostile: true, knife: true } });
  assert.equal(knifeStyle(), 'A', 'Training starts on A');
  off.pressK();
  off.run(1);
  assert.equal(knifeStyle(), 'B', 'Training: K takes');
  off.game.dispose();
  assert.equal(knifeStyle(), KNIFE_NEW, 'leaving Training puts New back');
});

test('display only: nothing on the server, in the sim or in the shared rules knows the style; only the lab sets it; B, C and the lunge are gone', () => {
  const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  const jsIn = (dir) => readdirSync(new URL(`../${dir}`, import.meta.url), { recursive: true }).filter((f) => String(f).endsWith('.js')).map((f) => `${dir}/${String(f).replace(/\\/g, '/')}`);
  for (const f of [...jsIn('server'), ...jsIn('shared')]) {
    assert.doesNotMatch(src(f), /knifeStyle|knifeVariants|setMeleeOverride|knifeLab/, `${f} never touches the knife's look`);
  }
  assert.equal(existsSync(new URL('../shared/knifeVariants.js', import.meta.url)), false, 'the variants registry is gone');
  assert.doesNotMatch(src('shared/weapons.js'), /meleeOverride|meleeBaseParams/, 'meleeParams is the knife, always');
  for (const f of jsIn('client/src')) {
    const s = src(f);
    if (/setKnifeStyle\(/.test(s) && !f.endsWith('core/knifeStyle.js')) assert.ok(['client/src/game/knifeLab.js', 'client/src/view/dev/knifeTrace.js'].includes(f), `${f} sets the style`);
    if (/createKnifeLab\(/.test(s)) assert.ok(['client/src/game/knifeLab.js', 'client/src/game/offline.js'].includes(f), `${f} makes a knife lab`);
    assert.doesNotMatch(s, /\blunge/i, `${f}: no lunge`);
  }
  // The lab is a chunk of its own: only Training's authority imports it, and only dynamically.
  for (const f of jsIn('client/src')) {
    const s = src(f);
    assert.doesNotMatch(s, /from\s*['"][^'"]*knifeLab\.js['"]/, `${f} never imports the knife lab statically`);
    if (/import\(\s*['"][^'"]*knifeLab\.js['"]\s*\)/.test(s)) assert.equal(f, 'client/src/game/offline.js', `${f} loads the knife lab`);
  }
  assert.deepEqual(
    [MELEE.slash.damage, MELEE.slash.reach, MELEE.slash.strikeDelay, MELEE.slash.swingTime, MELEE.slash.cooldown, MELEE.stab.damage, MELEE.stab.reach, MELEE.stab.strikeDelay, MELEE.stab.swingTime, MELEE.stab.cooldown, MELEE.damage, MELEE.strikeDelay],
    [55, 2.0, 0.1, 0.38, 0.5, 150, 2.4, 0.24, 0.68, 0.95, 150, 0.14],
    'the knife every match plays',
  );
});

// ------------------------------------------------------------- Training ---
async function training() {
  const o = await boot({ params: { dummies: 0, hostile: true, knife: true } });
  o.h.input.slot = KNIFE_SLOT;
  o.run(40);
  assert.equal(o.game.getLocalState().slot, KNIFE_SLOT, 'the knife is out');
  const pit = o.game.getRemotePlayers().filter((d) => d.enemy);
  assert.equal(pit.length, KNIFE_PIT.length, 'the knife lab\'s targets');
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

test('Training: the near target stands in reach, and every style (A, B, C, Old, New) lands the same blows on the same ticks, with no lunge', { skip: needSim }, async () => {
  const o = await training();
  const s = o.game.getLocalState();
  const near = o.pit[0];
  assert.ok(Math.hypot(near.x - s.x, near.z - s.z) < MELEE.slash.reach, 'the near one within the reach of the knife (2 m)');
  const lab = o.game.getKnifeLab();
  assert.ok(lab, 'the lab, for the dev tools');
  const results = {};
  for (const style of ['A', 'B', 'C', KNIFE_OLD, KNIFE_NEW]) {
    lab.set(style);
    o.run(1);
    assert.equal(knifeStyle(), style);
    near.health = 1e6;
    results[style] = [swing(o, BUTTON.FIRE), swing(o, BUTTON.ADS)];
  }
  for (const r of Object.values(results).flat()) {
    assert.equal(r.hit, HIT_KIND.PLAYER);
    assert.ok(r.moved < 1e-6, 'no lunge');
  }
  for (const style of ['A', 'B', 'C', KNIFE_OLD]) assert.deepEqual(results[style], results[KNIFE_NEW], `${style}: the same blows as New`);
  assert.deepEqual(results[KNIFE_NEW].map((r) => [r.ticks, r.dealt]), [[6, [55]], [15, [150]]], 'the timing and damage of the knife');
  o.game.dispose();
});
