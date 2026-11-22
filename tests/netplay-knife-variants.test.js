// Training's knife variants (CONTRACT 9.3 "Knife variants"): A Current, B Snappy, C Heavy, cycled
// live with K in an offline session (Training) and nowhere else. The variants may change the knife's
// timing, reach, lunge and damage there, where the client is its own authority; every online match
// keeps the knife as it is: meleeParams' override stays null, BUILD_ID does not hash the variants,
// nothing on the server or in the sim imports them (and tests/netplay-knife-identity stays green).
import { test, before, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createGame } from '../client/src/game/index.js';
import { createFakeCtx } from '../client/src/game/dev/harness.js';
import {
  createKnifeLab, KNIFE_PIT, KNIFE_VARIANTS, knifeVariantIndex, knifeLunge, knifeVariantDamage, lungeSchedule, strikeTicks,
} from '../client/src/game/knifeLab.js';
import { EV } from '../shared/events.js';
import { BUTTON, DT, HIT_KIND, KNIFE_SLOT, MELEE_KIND, HEALTH_MAX } from '../shared/constants.js';
import { MELEE, meleeParams, meleeBaseParams } from '../shared/weapons.js';
import { meleeDamage } from '../shared/ballistics.js';
import { RULES_HASH } from '../shared/build.js';
import { setKnifeVariant, knifeVariant, knifeVariantLabel, knifeFeel, knifeTrackTime } from '../shared/knifeVariants.js';
import { loadMap } from '../shared/maps/index.js';
import { createWorld } from '../shared/sim/world.js';
import { simStatus } from '../shared/simStatus.js';
import { createPlayerState, heldWeaponId } from '../shared/playerState.js';
import { createSample, sampleState, ACT } from '../client/src/view/sample.js';

const sim = simStatus();
const needSim = sim.all ? false : `shared/sim placeholder: ${sim.placeholders.join(', ')}`;
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const [A, B, C] = KNIFE_VARIANTS;
/** Put variant `i` of KNIFE_VARIANTS on (what K does; anything out of range is A). */
const useVariant = (i) => setKnifeVariant(KNIFE_VARIANTS[i]);
const { SLASH, STAB, QUICK } = MELEE_KIND;

let mapDef = null;
let world = null;
before(async () => {
  mapDef = await loadMap('testrange');
  world = createWorld(mapDef);
});
afterEach(() => {
  useVariant(0);
  delete globalThis.window;
});

// ------------------------------------------------------------------ data ---
test('three variants, A the knife as it is; B and C clearly different from it', () => {
  assert.deepEqual(KNIFE_VARIANTS.map(knifeVariantLabel), ['A Current', 'B Snappy', 'C Heavy']);
  // A changes nothing.
  assert.deepEqual([A.attacks, A.lunge, A.frontDamage, A.feel], [{}, {}, {}, {}]);
  // B: the slash winds up in 0.06 s and repeats every 0.42 s, lunges 0.6 m onto a body within 2.6 m.
  const bs = B.attacks.slash;
  assert.deepEqual([bs.strikeDelay, bs.cooldown, bs.damage, bs.reach, bs.halfAngle], [0.06, 0.42, MELEE.slash.damage, MELEE.slash.reach, MELEE.slash.halfAngle]);
  assert.deepEqual(B.lunge.slash, { dist: 0.6, time: 0.1, range: 2.6, always: false });
  assert.equal(B.feel.slash.hitStopMs, 70);
  assert.ok(B.feel.slash.kick > 1.5 && B.feel.slash.missKick > 0, 'a big kick on a hit, a small one on a miss');
  assert.ok(B.feel.slash.missKick < 1.2 * B.feel.slash.kick, 'the miss kicks less than the hit (1.2 deg is the knife\'s hit kick)');
  assert.ok(B.feel.slash.flinch > 1 && B.feel.slash.puffs > 1 && B.feel.slash.thumpGain > 0, 'a flinch, blood and a low thump');
  assert.equal(B.attacks.stab, undefined, 'B\'s stab keeps its timing');
  // C: the slash is A's; the stab a heavy blow: a longer wind-up, a 1.2 m lunge, 150 / 75 front.
  assert.equal(C.attacks.slash, undefined);
  assert.equal(C.feel.slash, undefined, 'C\'s slash is A\'s, look and sound too');
  const cs = C.attacks.stab;
  assert.ok(cs.strikeDelay >= MELEE.stab.strikeDelay + 0.1, `a longer wind-up: ${cs.strikeDelay} s`);
  assert.equal(cs.damage, 150);
  assert.equal(C.frontDamage.stab, 75);
  assert.ok(2 * 75 >= HEALTH_MAX && 75 < HEALTH_MAX, 'two from the front, one from the side or behind');
  assert.equal(C.lunge.stab.dist, 1.2);
  assert.equal(C.lunge.stab.always, true, 'a committed blow: it lunges at the air too');
  assert.equal(C.feel.stab.hitStopMs, 90);
  assert.ok(C.feel.stab.flinch > B.feel.slash.flinch && C.feel.stab.thumpRate < B.feel.slash.thumpRate, 'harder and deeper than B');
  // Every variant keeps the knife's own follow-through, so the drawn swing only re-times its wind-up.
  for (const v of KNIFE_VARIANTS) {
    for (const [k, a] of Object.entries(v.attacks)) {
      const base = MELEE[k];
      assert.ok(Math.abs(a.swingTime - a.strikeDelay - (base.swingTime - base.strikeDelay)) < 1e-9, `${v.id} ${k}: follow-through`);
      assert.ok(a.cooldown >= a.swingTime, `${v.id} ${k}: the hands are free before the next attack`);
    }
  }
  assert.ok(Object.isFrozen(B.attacks.slash) && Object.isFrozen(KNIFE_VARIANTS), 'frozen');
});

test('a variant goes into meleeParams and only there; A is the knife itself, object for object', () => {
  for (const k of [QUICK, SLASH, STAB]) assert.equal(meleeParams(k), meleeBaseParams(k));
  assert.equal(meleeParams(SLASH), MELEE.slash);
  assert.equal(meleeParams(STAB), MELEE.stab);
  useVariant(1);
  assert.equal(knifeVariant().id, 'B');
  assert.equal(meleeParams(SLASH), B.attacks.slash);
  assert.equal(meleeParams(STAB), MELEE.stab);
  assert.equal(meleeParams(QUICK).strikeDelay, MELEE.strikeDelay, 'V is never a variant\'s');
  assert.equal(meleeBaseParams(SLASH), MELEE.slash, 'the tracks stay keyed to the knife');
  assert.equal(knifeFeel(QUICK), null);
  useVariant(2);
  assert.equal(meleeParams(SLASH), MELEE.slash);
  assert.equal(meleeParams(STAB), C.attacks.stab);
  assert.equal(knifeFeel(SLASH), null);
  assert.equal(knifeLunge(STAB), C.lunge.stab);
  useVariant(0);
  assert.equal(meleeParams(SLASH), MELEE.slash);
  assert.equal(knifeFeel(SLASH), null);
  assert.equal(knifeLunge(SLASH), null);
  useVariant(7);
  assert.equal(knifeVariantIndex(), 0, 'out of range is A');
});

test('the drawn swing runs a variant\'s wind-up onto the knife\'s own contact pose; A maps to itself', () => {
  for (const t of [0, 0.03, 0.1, 0.2, 0.37]) assert.equal(knifeTrackTime(SLASH, t), t);
  assert.equal(knifeTrackTime(SLASH, -1), -1);
  useVariant(1);
  const b = B.attacks.slash;
  assert.ok(Math.abs(knifeTrackTime(SLASH, b.strikeDelay) - MELEE.slash.strikeDelay) < 1e-12, 'B\'s strike is the contact pose');
  assert.ok(Math.abs(knifeTrackTime(SLASH, b.swingTime) - MELEE.slash.swingTime) < 1e-12, 'and its end the hold');
  assert.ok(Math.abs(knifeTrackTime(SLASH, b.strikeDelay + 0.1) - (MELEE.slash.strikeDelay + 0.1)) < 1e-12, 'the follow-through runs 1:1 (a hit-stop lasts what it says)');
  let last = -1;
  for (let t = 0; t <= b.swingTime; t += 0.005) {
    const m = knifeTrackTime(SLASH, t);
    assert.ok(m > last, 'monotonic');
    last = m;
  }
  useVariant(2);
  assert.ok(Math.abs(knifeTrackTime(STAB, C.attacks.stab.strikeDelay) - MELEE.stab.strikeDelay) < 1e-12, 'C\'s slower wind-up meets the thrust');
  assert.equal(knifeTrackTime(SLASH, 0.07), 0.07, 'C\'s slash is the knife\'s');
});

test('the first-person view draws a variant\'s swing on the knife\'s own tracks: the blade at its contact pose on the strike', () => {
  const st = createPlayerState(1);
  st.alive = true;
  st.slot = KNIFE_SLOT;
  st.switchTimer = 0;
  const view = { yaw: 0, pitch: 0, speed: 0, adsProgress: 0, crouchT: 0, onGround: true, sprinting: false, sliding: false, weaponId: heldWeaponId(st) };
  assert.equal(view.weaponId, 'knife');
  const S = createSample();
  /** S.meleeT for an attack `t` seconds old (alpha 1: the state as it is). */
  const at = (kind, t) => {
    st.meleeKind = kind;
    st.meleeTimer = meleeParams(kind).cooldown - t;
    sampleState(S, st, view, 1);
    assert.equal(S.act, ACT.MELEE);
    return S.meleeT;
  };
  assert.ok(Math.abs(at(SLASH, 0.1) - 0.1) < 1e-9, 'A: as it is');
  useVariant(1);
  assert.ok(Math.abs(at(SLASH, 0.06) - MELEE.slash.strikeDelay) < 1e-9, 'B: its 0.06 s strike is the knife\'s contact pose (0.10)');
  assert.ok(Math.abs(at(SLASH, 0.2) - (0.2 + MELEE.slash.strikeDelay - 0.06)) < 1e-9, 'its follow-through 1:1');
  useVariant(2);
  assert.ok(Math.abs(at(STAB, 0.36) - MELEE.stab.strikeDelay) < 1e-9, 'C: the thrust lands on its 0.36 s strike');
});

test('C\'s stab: 75 from the front, 150 from the side or behind; everything else as the knife\'s own rule', () => {
  const v = { x: 0, z: 0, yaw: 0 }; // faces -z
  const front = [0, -1.5];
  const side = [1.5, 0];
  const back = [0, 1.5];
  for (const k of [QUICK, SLASH, STAB]) {
    for (const [ax, az] of [front, side, back]) assert.equal(knifeVariantDamage(k, ax, az, v.x, v.z, v.yaw), meleeDamage(k, ax, az, v.x, v.z, v.yaw), 'A');
  }
  useVariant(2);
  assert.equal(knifeVariantDamage(STAB, ...front, v.x, v.z, v.yaw), 75);
  assert.equal(knifeVariantDamage(STAB, ...side, v.x, v.z, v.yaw), 150);
  assert.equal(knifeVariantDamage(STAB, ...back, v.x, v.z, v.yaw), 150);
  assert.equal(knifeVariantDamage(SLASH, ...front, v.x, v.z, v.yaw), 55, 'C\'s slash is the knife\'s');
  // 60 degrees either side of its facing is the front: 59 is, 61 is the side.
  const at = (deg) => [Math.sin((deg * Math.PI) / 180) * -1.5, Math.cos((deg * Math.PI) / 180) * -1.5];
  assert.equal(knifeVariantDamage(STAB, ...at(59), v.x, v.z, v.yaw), 75);
  assert.equal(knifeVariantDamage(STAB, ...at(61), v.x, v.z, v.yaw), 150);
  useVariant(1);
  assert.equal(knifeVariantDamage(STAB, ...front, v.x, v.z, v.yaw), 150, 'B\'s stab is the knife\'s');
});

test('a lunge is fixed steps that end on the tick before the strike and add up to its length', () => {
  const b = lungeSchedule(B.lunge.slash, B.attacks.slash);
  assert.equal(strikeTicks(B.attacks.slash), 4, '0.06 s: the strike on the 4th tick');
  assert.deepEqual([b.first, b.steps.length], [0, 4], 'B: from the start, the whole wind-up (shorter than 0.1 s)');
  const c = lungeSchedule(C.lunge.stab, C.attacks.stab);
  assert.equal(strikeTicks(C.attacks.stab), 22);
  assert.deepEqual([c.first, c.steps.length], [12, 10], 'C: the last 10 ticks (0.16 s) of its wind-up');
  for (const s of [b, c]) {
    assert.ok(Math.abs(s.steps.reduce((x, y) => x + y, 0) - 1) < 1e-12);
    for (let i = 1; i < s.steps.length; i++) assert.ok(s.steps[i] < s.steps[i - 1], 'fast off the mark, settling');
  }
  assert.equal(strikeTicks(MELEE.slash), Math.round(MELEE.slash.strikeDelay / DT));
});

// ---------------------------------------------------------------- K key ---
/** A keydown as the page sends it. */
function key(code, extra = {}) {
  const e = new Event('keydown');
  return Object.assign(e, { code, ...extra });
}

test('K cycles A -> B -> C -> A; never while typing, never on auto-repeat; a swing finishes first', () => {
  const target = new EventTarget();
  const lab = createKnifeLab(target);
  const idle = { meleeTimer: 0 };
  target.dispatchEvent(key('KeyK'));
  lab.step(idle);
  assert.equal(knifeVariant().id, 'B');
  target.dispatchEvent(key('KeyK'));
  lab.step(idle);
  assert.equal(knifeVariant().id, 'C');
  target.dispatchEvent(key('KeyK'));
  lab.step(idle);
  assert.equal(knifeVariant().id, 'A');
  target.dispatchEvent(key('KeyK', { repeat: true }));
  target.dispatchEvent(key('KeyJ'));
  target.dispatchEvent(key('KeyK', { ctrlKey: true }));
  const field = new EventTarget();
  field.tagName = 'INPUT';
  const typed = key('KeyK');
  Object.defineProperty(typed, 'target', { value: field });
  lab.onKey(typed);
  lab.step(idle);
  assert.equal(knifeVariant().id, 'A', 'nothing took');
  // A press during a swing waits for its cooldown: the swing never changes its numbers half way.
  lab.onKey(key('KeyK'));
  lab.step({ meleeTimer: 0.3 });
  assert.equal(knifeVariant().id, 'A');
  assert.equal(lab.pending(), 1);
  lab.onKey(key('KeyK'));
  assert.equal(lab.pending(), 2, 'two presses before it lands: two steps');
  lab.step(idle);
  assert.equal(knifeVariant().id, 'C');
  lab.dispose();
  assert.equal(knifeVariant().id, 'A', 'disposed: the knife as it is');
  target.dispatchEvent(key('KeyK'));
  lab.step(idle);
  assert.equal(knifeVariant().id, 'A', 'no longer listening');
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

test('K works in Training only: online it is never heard and the knife stays the knife', { skip: needSim }, async () => {
  const on = await boot({ offline: false });
  on.pressK();
  on.run(3);
  assert.equal(knifeVariantIndex(), 0, 'online: A');
  assert.equal(meleeParams(SLASH), MELEE.slash);
  on.game.dispose();
  const off = await boot({ params: { dummies: 0, hostile: true, knife: true } });
  off.pressK();
  off.run(1);
  assert.equal(knifeVariant().id, 'B', 'Training: K takes');
  off.pressK();
  off.run(1);
  assert.equal(knifeVariant().id, 'C');
  off.game.dispose();
  assert.equal(knifeVariantIndex(), 0, 'leaving Training puts the knife back');
  assert.equal(meleeParams(STAB), MELEE.stab);
});

test('only Training can change the knife: nothing on the server, in the sim or in BUILD_ID knows the variants', () => {
  const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  const jsIn = (dir) => readdirSync(new URL(`../${dir}`, import.meta.url), { recursive: true }).filter((f) => String(f).endsWith('.js')).map((f) => `${dir}/${String(f).replace(/\\/g, '/')}`);
  for (const f of [...jsIn('server'), ...jsIn('shared/sim'), 'shared/build.js', 'shared/ballistics.js', 'shared/playerState.js', 'shared/protocol.js']) {
    assert.doesNotMatch(src(f), /knifeVariants|setMeleeOverride|setKnifeVariant/, `${f} never touches the variants`);
  }
  // The one writer of the variant in the client is Training's lab, made by the offline authority alone.
  for (const f of jsIn('client/src')) {
    const s = src(f);
    if (/setKnifeVariant\(/.test(s)) assert.equal(f, 'client/src/game/knifeLab.js', `${f} sets the variant`);
    if (/createKnifeLab\(/.test(s)) assert.ok(['client/src/game/knifeLab.js', 'client/src/game/offline.js'].includes(f), `${f} makes a knife lab`);
    assert.doesNotMatch(s, /setMeleeOverride/, `${f} goes through setKnifeVariant`);
  }
  // The offline authority (and so the lab it imports) exists offline only: imported, lazily, only there.
  const gameIndex = src('client/src/game/index.js');
  assert.match(gameIndex, /if \(g\.offline\) \{[\s\S]{0,400}?import\('\.\/offline\.js'\)/, 'the authority is imported offline only');
  assert.doesNotMatch(gameIndex, /from\s*'\.\/offline\.js'/, 'never statically');
  // The lab is a chunk of its own: only Training's authority imports it, and only dynamically.
  for (const f of jsIn('client/src')) {
    const s = src(f);
    assert.doesNotMatch(s, /from\s*['"][^'"]*knifeLab\.js['"]/, `${f} never imports the knife lab statically`);
    if (/import\(\s*['"][^'"]*knifeLab\.js['"]\s*\)/.test(s)) assert.equal(f, 'client/src/game/offline.js', `${f} loads the knife lab`);
  }
  // The rules hash does not move when Training puts a variant on.
  const before = RULES_HASH;
  useVariant(2);
  return import(`../shared/build.js?again=${Date.now()}`).then((m) => {
    assert.equal(m.RULES_HASH, before, 'BUILD_ID hashes MELEE, never the override');
    assert.deepEqual(
      [MELEE.slash.damage, MELEE.slash.reach, MELEE.slash.strikeDelay, MELEE.slash.cooldown, MELEE.stab.damage, MELEE.stab.strikeDelay, MELEE.stab.cooldown, MELEE.damage, MELEE.strikeDelay],
      [55, 2.0, 0.1, 0.5, 150, 0.24, 0.95, 150, 0.14],
      'the knife every match plays',
    );
  });
});

// ------------------------------------------------------------- Training ---
/** Training's knife lab: the pit in front of the spawn, the knife out. */
async function training() {
  const o = await boot({ params: { dummies: 0, hostile: true, knife: true } });
  o.h.input.slot = KNIFE_SLOT;
  o.run(40);
  assert.equal(o.game.getLocalState().slot, KNIFE_SLOT, 'the knife is out');
  const pit = o.game.getRemotePlayers().filter((d) => d.enemy);
  assert.equal(pit.length, KNIFE_PIT.length, 'the knife lab\'s targets');
  return { ...o, pit };
}
/** Stand `dist` metres from `target` (horizontal), facing it, level; `turn` the target's yaw off facing the player. */
function standOff(o, target, dist, turn = 0) {
  const s = o.game.getLocalState();
  const sp = mapDef.spawns.alpha[0];
  const fx = -Math.sin(sp.yaw);
  const fz = -Math.cos(sp.yaw);
  o.game.teleport(target.x - fx * dist, s.y, target.z - fz * dist, sp.yaw, 0);
  target.yaw = sp.yaw + Math.PI + turn;
  o.run(2);
}
/** One press of `button`; ticks from the swing's start to its strike, and the server's answer. */
function swing(o, button) {
  const { h, run } = o;
  const from = h.log.length;
  run(1, button);
  let ticks = 0;
  for (; ticks < 80; ticks++) {
    if (h.log.slice(from).some((e) => e.name === EV.LOCAL_MELEE && e.payload.stage === 'strike')) break;
    run(1);
  }
  run(90);
  const answers = h.log.slice(from).filter((e) => e.name === EV.MELEE).map((e) => e.payload);
  assert.equal(answers.length, 1, 'one strike');
  return { ticks, m: answers[0], dealt: h.log.slice(from).filter((e) => e.name === EV.HIT_DEALT).map((e) => e.payload.damage) };
}
const flat = (s) => ({ x: s.x, z: s.z });

test('Training has the knife lab: a target 2.4 m ahead (out of the knife\'s reach), one turned away, one side on, a slow walker', { skip: needSim }, async () => {
  const o = await training();
  const sp = mapDef.spawns.alpha[0];
  const [near, back, side, walker] = o.pit;
  const s = o.game.getLocalState();
  assert.ok(Math.abs(Math.hypot(near.x - s.x, near.z - s.z) - 2.4) < 0.05, 'the near one 2.4 m from the spawn');
  assert.ok(Math.abs(Math.cos(back.yaw - sp.yaw) - 1) < 1e-9, 'its back to the spawn');
  assert.ok(Math.abs(Math.cos(side.yaw - sp.yaw)) < 1e-9, 'side on');
  const x0 = walker.x;
  const z0 = walker.z;
  let most = 0;
  let fastest = 0;
  for (let i = 0; i < 240; i++) {
    const px = walker.x;
    const pz = walker.z;
    o.run(1);
    most = Math.max(most, Math.hypot(walker.x - x0, walker.z - z0));
    fastest = Math.max(fastest, Math.hypot(walker.x - px, walker.z - pz) / DT);
  }
  assert.ok(most > 0.5, `the walker walks (${most.toFixed(2)} m)`);
  assert.ok(fastest < 1.5, `slowly: ${fastest.toFixed(2)} m/s`);
  for (const d of [near, back, side]) assert.equal(d.vx, 0, 'the others stand still');
  o.game.dispose();
});

test('A from 2.4 m misses; B lunges 0.6 m onto it and lands on the 4th tick (A on the 6th)', { skip: needSim }, async () => {
  const o = await training();
  const near = o.pit[0];
  standOff(o, near, 2.4);
  const a = swing(o, BUTTON.FIRE);
  assert.equal(a.m.hit, HIT_KIND.NONE, 'out of the knife\'s 2 m');
  assert.equal(a.ticks, strikeTicks(MELEE.slash));
  standOff(o, near, 1.2);
  const a2 = swing(o, BUTTON.FIRE);
  assert.equal(a2.ticks, 6);
  assert.deepEqual(a2.dealt, [55]);
  near.health = HEALTH_MAX;
  o.pressK();
  o.run(1);
  assert.equal(knifeVariant().id, 'B');
  standOff(o, near, 2.4);
  const p0 = flat(o.game.getLocalState());
  const b = swing(o, BUTTON.FIRE);
  const p1 = flat(o.game.getLocalState());
  assert.equal(b.m.hit, HIT_KIND.PLAYER, 'the lunge brings it into reach');
  assert.equal(b.ticks, 4, 'B strikes after 0.06 s');
  assert.deepEqual(b.dealt, [55]);
  const moved = Math.hypot(p1.x - p0.x, p1.z - p0.z);
  assert.ok(Math.abs(moved - 0.6) < 0.02, `lunged ${moved.toFixed(3)} m`);
  // No body in range (turned away from the pit, the wall out of reach behind): no lunge.
  standOff(o, near, 1.6);
  const back = o.game.getLocalState();
  o.game.teleport(back.x, back.y, back.z, mapDef.spawns.alpha[0].yaw + Math.PI, 0);
  o.run(2);
  const q0 = flat(o.game.getLocalState());
  const miss = swing(o, BUTTON.FIRE);
  const q1 = flat(o.game.getLocalState());
  assert.equal(miss.m.hit, HIT_KIND.NONE);
  assert.ok(Math.hypot(q1.x - q0.x, q1.z - q0.z) < 1e-6, 'B lunges only at a body within 2.6 m');
  // B repeats every 0.42 s: a held FIRE slashes again 26 ticks after the last (the knife's 0.5 s: 30).
  standOff(o, near, 1.2);
  near.health = 1e6;
  const startsAt = (n) => {
    const at = [];
    for (let t = 0; t < n; t++) {
      const from = o.h.log.length;
      o.run(1, BUTTON.FIRE);
      if (o.h.log.slice(from).some((e) => e.name === EV.LOCAL_MELEE && e.payload.stage === 'start')) at.push(t);
    }
    o.run(60);
    return at.slice(1).map((t, i) => t - at[i]);
  };
  assert.deepEqual(startsAt(90), [26, 26, 26], 'B: every 0.42 s');
  o.pressK();
  o.pressK();
  o.run(1);
  assert.equal(knifeVariant().id, 'A');
  assert.deepEqual(startsAt(90), [30, 30], 'A: every 0.5 s');
  o.game.dispose();
});

test('C: the stab winds up for 0.36 s and lunges 1.2 m; 75 from the front (two to kill), one from the side', { skip: needSim }, async () => {
  const o = await training();
  const [near, , side] = o.pit;
  o.pressK();
  o.run(1);
  o.pressK();
  o.run(1);
  assert.equal(knifeVariant().id, 'C');
  standOff(o, near, 3.0);
  const p0 = flat(o.game.getLocalState());
  const first = swing(o, BUTTON.ADS);
  const p1 = flat(o.game.getLocalState());
  assert.equal(first.ticks, 22, 'the heavy wind-up');
  assert.equal(first.m.hit, HIT_KIND.PLAYER, 'from 3 m: the lunge closes it');
  assert.deepEqual(first.dealt, [75], 'from the front');
  assert.equal(first.m.kill, false);
  const moved = Math.hypot(p1.x - p0.x, p1.z - p0.z);
  assert.ok(Math.abs(moved - 1.2) < 0.02, `lunged ${moved.toFixed(3)} m`);
  standOff(o, near, 1.5);
  const second = swing(o, BUTTON.ADS);
  assert.deepEqual(second.dealt, [75]);
  assert.equal(second.m.kill, true, 'the second from the front kills');
  // Side on: the target faces across the player's line.
  standOff(o, side, 1.5, Math.PI / 2);
  const s1 = swing(o, BUTTON.ADS);
  assert.deepEqual(s1.dealt, [150], 'from the side');
  assert.equal(s1.m.kill, true);
  // C's slash is the knife's: the 6th tick, 55, no lunge.
  const back = o.pit[1];
  standOff(o, back, 1.2, 0);
  const q0 = flat(o.game.getLocalState());
  const slash = swing(o, BUTTON.FIRE);
  assert.equal(slash.ticks, 6);
  assert.ok(Math.hypot(flat(o.game.getLocalState()).x - q0.x, flat(o.game.getLocalState()).z - q0.z) < 1e-6, 'no lunge');
  o.game.dispose();
});

test('A in Training is the knife every match plays: no lunge, the knife\'s timing and damage', { skip: needSim }, async () => {
  const o = await training();
  const near = o.pit[0];
  standOff(o, near, 1.5);
  const p0 = flat(o.game.getLocalState());
  const stab = swing(o, BUTTON.ADS);
  const p1 = flat(o.game.getLocalState());
  assert.equal(stab.ticks, strikeTicks(MELEE.stab));
  assert.deepEqual(stab.dealt, [150]);
  assert.ok(Math.hypot(p1.x - p0.x, p1.z - p0.z) < 1e-6, 'no lunge');
  o.game.dispose();
});
