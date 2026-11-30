// Weapon handling foley: dry fire, magazines, charging handles, the manual
// actions (pump, bolt), shotgun shells, the belt box, the revolver cylinder,
// holster / draw, aiming, grenade handling and the knife. Every sound is put
// together from the physical parts in parts.js on a short timeline.

import { WEAPONS } from '../../../../shared/weapons.js';
import { KNIFE_STAB_THRUST } from '../mix.js';
import { SR, makeRng, jit, rr, biquad, lp1, mixInto, normalize, trimTail, rendered, modal, white, decay, dcBlock, grains } from './dsp.js';
import { click, thunk, scrape, rattle, cloth, whoosh, thud, ringNoise, assemble } from './parts.js';

/** Sizes of the magazine-fed families: pitch of the small parts, body resonance, weight. */
const FAMILY = {
  rifle: { hz: 2600, body: 240, weight: 1 },
  smg: { hz: 3300, body: 330, weight: 0.8 },
  pistol: { hz: 4200, body: 460, weight: 0.6 },
  bolt: { hz: 2200, body: 200, weight: 1.15 },
  lmg: { hz: 1900, body: 170, weight: 1.4 },
};

function magOut(rnd, f) {
  return assemble(0.32, [
    [click(rnd, f.hz * 1.2, 0.004), 0, 0.7],
    [scrape(rnd, 0.09 * f.weight, f.hz * 0.9, f.hz * 0.5, 1.2, 0.5), 0.018, 0.5],
    [thunk(rnd, f.body * 1.3, 0.018), 0.03, 0.45],
    [rattle(rnd, 0.06, 2, f.hz * 1.4), 0.1 * f.weight, 0.25],
  ]);
}

function magIn(rnd, f) {
  return assemble(0.34, [
    [scrape(rnd, 0.06 * f.weight, f.hz * 0.5, f.hz * 0.85, 1.2, 0.5), 0, 0.45],
    [thunk(rnd, f.body, 0.03 * f.weight), 0.055 * f.weight, 1],
    [click(rnd, f.hz, 0.006), 0.06 * f.weight, 0.75],
    [click(rnd, f.hz * 1.35, 0.004), 0.06 * f.weight + 0.034, 0.5],
  ]);
}

// The hit of each reload sound (seconds from its start to what it depicts): the reload timeline
// starts a sound that much ahead of its first-person beat (mix.js reloadTimeline, accentOf below).
/** Charging handle: drawn back over 0.085 s per unit of weight, let go, home this long after its start. */
const chargeHome = (f) => 0.085 * f.weight + 0.07 + 0.05 * f.weight;
/** Bolt or slide let go off its catch: no pull, a short run home. */
const releaseHome = (f) => 0.022 + 0.014 * f.weight;
/** The longbow's bolt: drawn fully back (bolt:open), its handle turned down and locked (bolt:close). */
const BOLT_OPEN_BACK = 0.26;
const BOLT_CLOSE_PUSHED = 0.17;
const BOLT_CLOSE_LOCK = 0.26;
/**
 * The pump's back stroke stopping and its forward slam, as shares of the hammer's cycle time: the
 * view's (view/actions.js PUMP, from LOCAL_CYCLE, which comes once cycleDelay is over), and the
 * recorded pump's (tools/sfx/foley.mjs).
 */
const PUMP_BACK = 0.3;
const PUMP_FWD = 0.7;
/** The belt box's feed cover hits its stop open, and is slammed shut. */
const BELT_HIT = Object.freeze({ open: 0.15, close: 0.07 });
/** The cylinder's crane hits its stop, the ejector rod bottoms, the cylinder latches. */
const CYL_HIT = Object.freeze({ open: 0.09, eject: 0.05, close: 0.045 });

/**
 * Seconds from the start of a reload sound to the hit it depicts. 0 for the sounds whose hit is
 * their start (magazine out, magazine in, the box hooking on, the loader's rounds, a shell).
 * @param {string} id
 */
export function accentOf(id) {
  const c = id.indexOf(':');
  const kind = c < 0 ? id : id.slice(0, c);
  const sub = c < 0 ? '' : id.slice(c + 1);
  switch (kind) {
    case 'charge':
      return FAMILY[sub] ? chargeHome(FAMILY[sub]) : 0;
    case 'release':
      return FAMILY[sub] ? releaseHome(FAMILY[sub]) : 0;
    case 'bolt':
      return sub === 'open' ? BOLT_OPEN_BACK : sub === 'close' ? BOLT_CLOSE_LOCK : 0;
    case 'cycle':
      return sub === 'pump' ? PUMP_FWD * (WEAPONS.hammer?.cycleTime || 0.62) : 0;
    case 'belt':
      return BELT_HIT[sub] ?? 0;
    case 'cyl':
      return CYL_HIT[sub] ?? 0;
    default:
      return 0;
  }
}

/** Charging handle / slide: pulled back against the spring, released, slams home. */
function charge(rnd, f) {
  const back = 0.085 * f.weight;
  const home = chargeHome(f);
  return assemble(home + 0.25, [
    [scrape(rnd, back, f.hz * 0.45, f.hz * 0.8, 1.6, 0.7), 0, 0.6],
    [click(rnd, f.hz * 0.8, 0.007), back, 0.7],
    [scrape(rnd, 0.035, f.hz * 0.9, f.hz * 0.5, 1.4, 0.4), home - 0.035, 0.45],
    [thunk(rnd, f.body * 1.1, 0.03 * f.weight), home, 0.9],
    [click(rnd, f.hz * 0.7, 0.009 * f.weight), home, 1],
    [modal(Math.ceil(0.12 * SR), [[f.hz * 0.55, 0.03, 1], [f.hz * 0.83, 0.02, 0.6]], SR, rnd), home + 0.004, 0.16],
  ]);
}

/** A bolt carrier or slide let go off its catch (bolt release, slide stop): the catch, a short run, the slam. */
function release(rnd, f) {
  const home = releaseHome(f);
  return assemble(home + 0.25, [
    [click(rnd, f.hz * 1.15, 0.004), 0, 0.5],
    [scrape(rnd, home, f.hz * 0.9, f.hz * 0.55, 1.4, 0.4), 0.002, 0.3],
    [thunk(rnd, f.body * 1.1, 0.03 * f.weight), home, 0.95],
    [click(rnd, f.hz * 0.7, 0.009 * f.weight), home, 1],
    [modal(Math.ceil(0.12 * SR), [[f.hz * 0.55, 0.03, 1], [f.hz * 0.83, 0.02, 0.6]], SR, rnd), home + 0.004, 0.16],
  ]);
}

/** The longbow's bolt opened for a reload: the handle lifted off its lug, the bolt drawn back to its stop. */
function boltOpen(rnd) {
  const back = BOLT_OPEN_BACK;
  return assemble(back + 0.2, [
    [click(rnd, 2400, 0.006), 0, 0.6],
    [thunk(rnd, 300, 0.015), 0, 0.3],
    [scrape(rnd, back - 0.1, 700, 1500, 1.8, 0.75), 0.08, 0.7],
    [click(rnd, 1700, 0.009), back, 0.9],
    [thunk(rnd, 230, 0.025), back, 0.5],
  ]);
}

/** ... and closed: the bolt pushed home over the fresh round, the handle turned down and locked. */
function boltClose(rnd) {
  const pushed = BOLT_CLOSE_PUSHED;
  const locked = BOLT_CLOSE_LOCK;
  return assemble(locked + 0.2, [
    [scrape(rnd, pushed - 0.01, 1500, 800, 1.8, 0.75), 0, 0.7],
    [click(rnd, 1500, 0.009), pushed, 0.85],
    [thunk(rnd, 210, 0.03), pushed, 0.6],
    [click(rnd, 2100, 0.007), locked, 0.75],
    [thunk(rnd, 260, 0.02), locked, 0.5],
  ]);
}

/** Pump action over the weapon's own cycle time: back (shuck), forward (clack). */
function pump(rnd) {
  const total = WEAPONS.hammer?.cycleTime || 0.62;
  const back = total * PUMP_BACK;
  const fwd = total * PUMP_FWD;
  return assemble(total + 0.2, [
    [scrape(rnd, 0.1, 900, 1700, 1.3, 0.8), back - 0.1, 0.75],
    [thunk(rnd, 210, 0.035), back, 0.85],
    [click(rnd, 1700, 0.008), back, 0.9],
    [rattle(rnd, 0.05, 2, 2600), back + 0.03, 0.25],
    [scrape(rnd, 0.085, 1700, 1000, 1.3, 0.8), fwd - 0.085, 0.75],
    [thunk(rnd, 180, 0.04), fwd, 1],
    [click(rnd, 1450, 0.011), fwd, 1],
  ]);
}

/** Manual bolt over the weapon's own cycle time: lift, pull, push, lock. */
function boltManual(rnd, total) {
  const lift = total * 0.07;
  const pulled = total * 0.3;
  const pushed = total * 0.68;
  const locked = total * 0.82;
  return assemble(total + 0.15, [
    [click(rnd, 2400, 0.006), lift, 0.6],
    [thunk(rnd, 300, 0.015), lift, 0.3],
    [scrape(rnd, pulled - lift - 0.04, 700, 1500, 1.8, 0.75), lift + 0.03, 0.7],
    [click(rnd, 1700, 0.009), pulled, 0.9],
    [thunk(rnd, 230, 0.025), pulled, 0.5],
    [scrape(rnd, Math.max(0.08, pushed - pulled - 0.16), 1500, 800, 1.8, 0.75), pulled + 0.14, 0.7],
    [click(rnd, 1500, 0.009), pushed, 0.85],
    [thunk(rnd, 210, 0.03), pushed, 0.6],
    [click(rnd, 2100, 0.007), locked, 0.75],
    [thunk(rnd, 260, 0.02), locked, 0.5],
  ]);
}

function shellInsert(rnd) {
  return assemble(0.3, [
    [scrape(rnd, 0.07, 1200, 2000, 1.2, 0.5), 0, 0.5],
    [thunk(rnd, 380, 0.018), 0.07, 0.7],
    [click(rnd, 2900, 0.005), 0.075, 0.8],
    [modal(Math.ceil(0.1 * SR), [[3300 * jit(rnd, 0.05), 0.022, 1], [5100, 0.014, 0.5]], SR, rnd), 0.08, 0.12],
  ]);
}

const BELT = {
  open: (rnd) => assemble(0.4, [
    [click(rnd, 2600, 0.006), 0, 0.7],
    [scrape(rnd, 0.11, 600, 1100, 1.2, 0.6), 0.03, 0.4],
    [thunk(rnd, 260, 0.03), BELT_HIT.open, 0.7],
    [click(rnd, 1500, 0.012), BELT_HIT.open, 0.8],
  ]),
  box_off: (rnd) => assemble(0.5, [
    [click(rnd, 2000, 0.007), 0, 0.6],
    [scrape(rnd, 0.14, 500, 900, 1.2, 0.8), 0.02, 0.6],
    [thunk(rnd, 150, 0.05), 0.16, 0.8],
    [rattle(rnd, 0.2, 7, 4200, 0.003), 0.08, 0.45],
  ]),
  box_on: (rnd) => assemble(0.5, [
    [scrape(rnd, 0.1, 500, 800, 1.2, 0.8), 0, 0.5],
    [thunk(rnd, 130, 0.06), 0.1, 1],
    [click(rnd, 1700, 0.01), 0.11, 0.8],
    [rattle(rnd, 0.16, 5, 4200, 0.003), 0.14, 0.35],
  ]),
  lay: (rnd) => assemble(0.45, [
    [rattle(rnd, 0.28, 12, 4600, 0.003), 0, 0.8],
    [click(rnd, 3000, 0.005), 0.3, 0.5],
  ]),
  close: (rnd) => assemble(0.4, [
    [scrape(rnd, 0.07, 1000, 600, 1.2, 0.5), 0, 0.35],
    [thunk(rnd, 190, 0.045), BELT_HIT.close, 1],
    [click(rnd, 1300, 0.014), BELT_HIT.close, 1],
    [click(rnd, 2700, 0.006), 0.1, 0.6],
  ]),
};

const CYLINDER = {
  open: (rnd) => assemble(0.32, [
    [click(rnd, 3400, 0.005), 0, 0.7],
    [scrape(rnd, 0.06, 1600, 2600, 1.6, 0.4), 0.02, 0.3],
    [click(rnd, 2300, 0.009), CYL_HIT.open, 0.8],
    [thunk(rnd, 420, 0.016), CYL_HIT.open, 0.4],
  ]),
  eject(rnd) {
    // ejector rod, then six empties ringing off each other
    const x = assemble(0.75, [
      [scrape(rnd, 0.05, 2000, 3200, 1.6, 0.4), 0, 0.4],
      [click(rnd, 2800, 0.005), CYL_HIT.eject, 0.7],
    ]);
    for (let i = 0; i < 6; i++) {
      const f = 3900 * rr(rnd, 0.85, 1.2);
      const brass = modal(Math.ceil(0.1 * SR), [[f, 0.012, 1], [f * 1.52, 0.009, 0.6], [f * 2.31, 0.006, 0.35]], SR, rnd);
      const at = 0.1 + rr(rnd, 0, 0.3);
      mixInto(x, brass, rr(rnd, 0.15, 0.35), at);
      mixInto(x, click(rnd, f * 0.7, 0.003, 1), rr(rnd, 0.2, 0.45), at);
    }
    return x;
  },
  load: (rnd) => assemble(0.4, [
    [rattle(rnd, 0.07, 6, 3800, 0.006), 0, 0.7],
    [thunk(rnd, 520, 0.014), 0.075, 0.6],
    [scrape(rnd, 0.06, 2600, 1800, 1.4, 0.3), 0.12, 0.3],
    [click(rnd, 4200, 0.004), 0.19, 0.5],
  ]),
  close: (rnd) => assemble(0.3, [
    [scrape(rnd, 0.04, 2600, 1700, 1.6, 0.4), 0, 0.3],
    [click(rnd, 2100, 0.01), CYL_HIT.close, 1],
    [thunk(rnd, 380, 0.02), CYL_HIT.close, 0.6],
    [click(rnd, 3600, 0.005), 0.08, 0.5],
  ]),
};

function dryFire(rnd, f) {
  return assemble(0.2, [
    [click(rnd, f.hz * 1.1, 0.005), 0, 1],
    [thunk(rnd, f.body * 2.2, 0.01), 0, 0.45],
    [click(rnd, f.hz * 0.7, 0.007), 0.012, 0.4],
  ]);
}

function holster(rnd) {
  return assemble(0.4, [
    [cloth(rnd, 0.28, 700), 0, 0.9],
    [rattle(rnd, 0.14, 3, 2600), 0.08, 0.25],
    [thunk(rnd, 260, 0.02), 0.22, 0.3],
  ]);
}

function draw(rnd, f) {
  return assemble(0.45, [
    [cloth(rnd, 0.24, 850), 0, 0.8],
    [rattle(rnd, 0.16, 4, f.hz), 0.1, 0.35],
    [thunk(rnd, f.body * 1.2, 0.022), 0.26, 0.5],
    [click(rnd, f.hz * 0.9, 0.006), 0.265, 0.4],
  ]);
}

function ads(rnd, raise) {
  return assemble(0.26, [
    [cloth(rnd, 0.16, raise ? 1000 : 750), 0, 0.8],
    [rattle(rnd, 0.06, 2, raise ? 3200 : 2600, 0.003), raise ? 0.09 : 0.03, 0.3],
  ]);
}

function pinPull(rnd) {
  const ring = modal(Math.ceil(0.25 * SR), [[4700 * jit(rnd, 0.04), 0.05, 1], [7300, 0.03, 0.6], [2900, 0.04, 0.4]], SR, rnd);
  return assemble(0.4, [
    [scrape(rnd, 0.05, 3000, 5000, 2, 0.5), 0, 0.5],
    [click(rnd, 4400, 0.006), 0.05, 0.9],
    [ring, 0.052, 0.35],
    // the safety lever flying off
    [click(rnd, 3100, 0.012), 0.2, 0.55],
    [modal(Math.ceil(0.12 * SR), [[2300, 0.035, 1], [3700, 0.02, 0.5]], SR, rnd), 0.2, 0.25],
  ]);
}

function throwWhoosh(rnd) {
  return assemble(0.42, [
    [cloth(rnd, 0.2, 800), 0, 0.6],
    [whoosh(rnd, 0.3, 300, 1500, 1, 0.5), 0.06, 1],
  ]);
}

function knifeSwing(rnd) {
  const x = assemble(0.36, [
    [cloth(rnd, 0.18, 900), 0, 0.5],
    [whoosh(rnd, 0.2, 800, 5200, 1.6, 0.55), 0.04, 1],
    [whoosh(rnd, 0.16, 400, 1800, 1, 0.5), 0.05, 0.6],
  ]);
  return x;
}

function knifeFlesh(rnd) {
  const wet = white(Math.ceil(0.12 * SR), rnd);
  biquad(wet, 'bp', 1900, 0.8);
  lp1(wet, 3500);
  decay(wet, 0.025);
  return assemble(0.4, [
    [thud(rnd, 110, 0.045, 320), 0, 1],
    [normalize(wet, 1), 0.004, 0.55],
    [scrape(rnd, 0.07, 2600, 1400, 1.2, 0.3), 0.01, 0.22],
    [cloth(rnd, 0.16, 600), 0.03, 0.4],
  ]);
}

function knifeWorld(rnd) {
  const ring = modal(Math.ceil(0.3 * SR), [[2900 * jit(rnd, 0.05), 0.06, 1], [4600, 0.04, 0.7], [7100, 0.025, 0.45], [1300, 0.03, 0.4]], SR, rnd);
  return assemble(0.4, [
    [click(rnd, 2600, 0.01), 0, 1],
    [ring, 0.001, 0.5],
    [scrape(rnd, 0.06, 3200, 2000, 1.6, 0.8), 0.01, 0.35],
    [thunk(rnd, 320, 0.02), 0, 0.5],
  ]);
}

/**
 * Weapon 3 coming out, inside its draw (MELEE.drawTime, 0.3 s): the sheath's catch lets go, the
 * blade hisses out past the throat ("shhk", rising as the edge clears), a thin ring of free steel
 * while it turns over in the fingers, and the grip seating in the palm as the hand closes on it
 * (the catch of the viewmodel's draw, 0.72 of the way through).
 */
function knifeDraw(rnd) {
  const ring = modal(Math.ceil(0.18 * SR), [[4100 * jit(rnd, 0.04), 0.05, 1], [6300 * jit(rnd, 0.03), 0.032, 0.55], [9200, 0.018, 0.25]], SR, rnd);
  const caught = 0.216 * jit(rnd, 0.03);
  return assemble(0.3, [
    [click(rnd, 2300, 0.004, 0.5), 0, 0.4],
    [scrape(rnd, 0.1, 2400, 6400, 2.4, 0.3), 0.006, 1],
    [scrape(rnd, 0.08, 1100, 2100, 1.4, 0.6), 0.01, 0.3],
    [ring, 0.098, 0.16],
    [thunk(rnd, 480, 0.014), caught, 0.4],
    [cloth(rnd, 0.05, 1300), caught - 0.012, 0.2],
    [click(rnd, 3300, 0.003, 0.4), caught + 0.002, 0.14],
  ]);
}

/**
 * The stab's thrust: heavier and lower than the slash. A short coil, then the arm driving the
 * point out, accelerating to its loudest at KNIFE_STAB_THRUST and stopping dead there (the
 * strike), a body of low air under it, and the snap back out.
 */
function knifeStab(rnd) {
  const T = KNIFE_STAB_THRUST;
  const push = 0.1;
  const peakAt = 0.75;
  return assemble(0.32, [
    [cloth(rnd, 0.07, 650), 0, 0.3],
    [whoosh(rnd, push, 260, 2300, 1.3, peakAt), T - push * peakAt, 1],
    [whoosh(rnd, push, 110, 650, 0.9, peakAt), T - push * peakAt, 0.9],
    [thunk(rnd, 140, 0.03), T - 0.004, 0.25],
    [whoosh(rnd, 0.12, 240, 1300, 1.1, 0.35), T + 0.06, 0.28],
  ]);
}

/**
 * The edge striking steel: a bright clank, the blade skating a hair along the plate, and a short
 * ring of plate and blade together.
 */
function knifeMetal(rnd) {
  const f = rr(rnd, 1800, 2300);
  const ring = new Float32Array(Math.ceil(0.3 * SR));
  for (const [ratio, tau, g] of [[1, 0.055, 1], [1.53, 0.045, 0.8], [2.31, 0.032, 0.65], [3.17, 0.022, 0.5], [4.4, 0.015, 0.35]]) {
    mixInto(ring, ringNoise(rnd, f * ratio * jit(rnd, 0.03), 26, tau), g);
  }
  mixInto(ring, modal(Math.ceil(0.25 * SR), [[f * 1.53 * jit(rnd, 0.02), 0.07, 1], [f * 3.17, 0.04, 0.45]], SR, rnd), 0.3);
  return assemble(0.34, [
    [click(rnd, 3300, 0.008, 1), 0, 1],
    [normalize(ring, 1), 0.0008, 0.55],
    [scrape(rnd, 0.035, 4400, 2800, 1.8, 0.7), 0.004, 0.25],
    [thunk(rnd, 430, 0.016), 0, 0.4],
  ]);
}

/** The blade biting into wood: a dull, dry thock, the edge sinking in, the grain giving; no ring. */
function knifeWood(rnd) {
  const f = rr(rnd, 190, 250);
  const knock = modal(Math.ceil(0.16 * SR), [[f, 0.024, 1], [f * 2.35, 0.012, 0.45], [f * 3.9, 0.007, 0.22]], SR, rnd);
  const bite = white(Math.ceil(0.04 * SR), rnd);
  biquad(bite, 'bp', 1300 * jit(rnd, 0.1), 0.9);
  lp1(bite, 2400);
  decay(bite, 0.006);
  return assemble(0.26, [
    [thud(rnd, f * 0.85, 0.026, 800), 0, 0.85],
    [knock, 0, 0.75],
    [normalize(bite, 1), 0, 0.35],
    [scrape(rnd, 0.03, 1500, 800, 1.3, 0.9), 0.006, 0.14],
  ]);
}

/** The point glancing off concrete: a hard tick, a gritty scrape as the edge skids, grit falling. */
function knifeConcrete(rnd) {
  const grit = grains(Math.ceil(0.2 * SR), rnd, 16, 0.1, 0.0012, SR, 1.6, 0.008);
  biquad(grit, 'bp', 3800 * jit(rnd, 0.1), 0.7);
  return assemble(0.28, [
    [click(rnd, 3000, 0.003, 1), 0, 0.9],
    [thunk(rnd, 340, 0.014), 0, 0.6],
    [scrape(rnd, 0.075, 2900, 1500, 1.1, 0.95), 0.005, 0.7],
    [normalize(grit, 1), 0.01, 0.3],
  ]);
}

/**
 * A swing that meets nothing: the blade carries on through the air. Loudest early, then a breathy
 * tail that falls in pitch and flutters as the arm slows, where the swing builds to its cut.
 */
function knifeMiss(rnd) {
  const x = assemble(0.3, [
    [whoosh(rnd, 0.26, 650, 3400, 0.7, 0.14), 0, 1],
    [whoosh(rnd, 0.22, 240, 900, 0.8, 0.18), 0, 0.45],
  ]);
  // turbulence off the blade: a flutter that slows with it
  let ph = rr(rnd, 0, Math.PI * 2);
  for (let i = 0; i < x.length; i++) {
    const u = i / x.length;
    ph += (2 * Math.PI * (38 - 24 * u)) / SR;
    x[i] *= 0.8 + 0.2 * Math.sin(ph);
  }
  return x;
}

/**
 * A knife kill: the blade drawn back out, steel on steel, a bright "shing" that rings a moment
 * (the fallback of the recorded knife:kill).
 */
function knifeKill(rnd) {
  const ring = modal(Math.ceil(0.36 * SR), [[3900 * jit(rnd, 0.04), 0.09, 1], [5800 * jit(rnd, 0.03), 0.06, 0.6], [8300, 0.04, 0.35]], SR, rnd);
  return assemble(0.4, [
    [scrape(rnd, 0.12, 3200, 7600, 2.2, 0.35), 0, 1],
    [ring, 0.05, 0.45],
    [click(rnd, 4200, 0.003, 0.5), 0.05, 0.3],
  ]);
}

/** @type {Record<string, {variants: number, peak: number, make: (rnd: () => number) => Float32Array}>} */
const TABLE = {
  'dry:rifle': { variants: 2, peak: 0.5, make: (r) => dryFire(r, FAMILY.rifle) },
  'dry:pistol': { variants: 2, peak: 0.42, make: (r) => dryFire(r, FAMILY.pistol) },
  'mag_out:rifle': { variants: 2, peak: 0.6, make: (r) => magOut(r, FAMILY.rifle) },
  'mag_in:rifle': { variants: 2, peak: 0.8, make: (r) => magIn(r, FAMILY.rifle) },
  'charge:rifle': { variants: 2, peak: 0.85, make: (r) => charge(r, FAMILY.rifle) },
  'mag_out:smg': { variants: 2, peak: 0.55, make: (r) => magOut(r, FAMILY.smg) },
  'mag_in:smg': { variants: 2, peak: 0.72, make: (r) => magIn(r, FAMILY.smg) },
  'charge:smg': { variants: 2, peak: 0.75, make: (r) => charge(r, FAMILY.smg) },
  'mag_out:pistol': { variants: 2, peak: 0.45, make: (r) => magOut(r, FAMILY.pistol) },
  'mag_in:pistol': { variants: 2, peak: 0.62, make: (r) => magIn(r, FAMILY.pistol) },
  'charge:pistol': { variants: 2, peak: 0.7, make: (r) => charge(r, FAMILY.pistol) },
  'mag_out:bolt': { variants: 2, peak: 0.6, make: (r) => magOut(r, FAMILY.bolt) },
  'mag_in:bolt': { variants: 2, peak: 0.8, make: (r) => magIn(r, FAMILY.bolt) },
  'charge:lmg': { variants: 2, peak: 0.9, make: (r) => charge(r, FAMILY.lmg) },
  'cycle:pump': { variants: 3, peak: 0.85, make: pump },
  'cycle:bolt_manual': { variants: 2, peak: 0.8, make: (r) => boltManual(r, WEAPONS.longbow?.cycleTime || 1.1) },
  'shell_insert': { variants: 4, peak: 0.6, make: shellInsert },
  'belt:open': { variants: 1, peak: 0.7, make: BELT.open },
  'belt:box_off': { variants: 1, peak: 0.7, make: BELT.box_off },
  'belt:box_on': { variants: 1, peak: 0.8, make: BELT.box_on },
  'belt:lay': { variants: 1, peak: 0.5, make: BELT.lay },
  'belt:close': { variants: 1, peak: 0.85, make: BELT.close },
  'cyl:open': { variants: 1, peak: 0.6, make: CYLINDER.open },
  'cyl:eject': { variants: 1, peak: 0.5, make: CYLINDER.eject },
  'cyl:load': { variants: 1, peak: 0.6, make: CYLINDER.load },
  'cyl:close': { variants: 1, peak: 0.7, make: CYLINDER.close },
  'holster': { variants: 2, peak: 0.4, make: holster },
  'draw:rifle': { variants: 2, peak: 0.5, make: (r) => draw(r, FAMILY.rifle) },
  'draw:pistol': { variants: 2, peak: 0.42, make: (r) => draw(r, FAMILY.pistol) },
  'ads:in': { variants: 3, peak: 0.26, make: (r) => ads(r, true) },
  'ads:out': { variants: 3, peak: 0.22, make: (r) => ads(r, false) },
  'pin_pull': { variants: 1, peak: 0.55, make: pinPull },
  'throw': { variants: 2, peak: 0.5, make: throwWhoosh },
  'knife:swing': { variants: 3, peak: 0.6, make: knifeSwing },
  'knife:flesh': { variants: 2, peak: 0.85, make: knifeFlesh },
  'knife:world': { variants: 2, peak: 0.7, make: knifeWorld },
  // Appended: a recipe's seed is its place in this table, so the ones above keep their samples.
  'knife:draw': { variants: 2, peak: 0.5, make: knifeDraw },
  'knife:stab': { variants: 3, peak: 0.72, make: knifeStab },
  'knife:metal': { variants: 3, peak: 0.75, make: knifeMetal },
  'knife:wood': { variants: 3, peak: 0.8, make: knifeWood },
  'knife:concrete': { variants: 3, peak: 0.8, make: knifeConcrete },
  'knife:miss': { variants: 3, peak: 0.42, make: knifeMiss },
  // Appended, never inserted: a sound's random seed is its index in this table.
  'release:rifle': { variants: 2, peak: 0.8, make: (r) => release(r, FAMILY.rifle) },
  'release:pistol': { variants: 2, peak: 0.65, make: (r) => release(r, FAMILY.pistol) },
  'bolt:open': { variants: 2, peak: 0.7, make: boltOpen },
  'bolt:close': { variants: 2, peak: 0.75, make: boltClose },
  // Appended (a sound's seed is its index in this table): the knife kill's shing.
  'knife:kill': { variants: 2, peak: 0.6, make: knifeKill },
};

/** @returns {Array<{id: string, cat: string, variants: number, render: (variant: number) => import('./dsp.js').Rendered}>} */
export function mechSounds() {
  return Object.entries(TABLE).map(([id, e], index) => ({
    id,
    cat: 'mech',
    variants: e.variants,
    render(variant) {
      const rnd = makeRng(0x3ec4a11 ^ Math.imul(index + 1, 0x9e3779b1) ^ Math.imul(variant + 1, 0x85ebca6b));
      const x = e.make(rnd);
      dcBlock(x, 60);
      const [t] = trimTail([x], -60);
      return rendered(normalize(t, e.peak));
    },
  }));
}
