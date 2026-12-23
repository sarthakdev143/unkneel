// Movement foley: footsteps per footstep class, landings, jump, slide, gear
// rustle, body fall and respawn. A footstep is two contacts (heel, then the
// ball of the foot) with the surface answering under the roll between them;
// everything is shaped noise, because nothing about a boot has a pitch.

import { FOOTSTEP_CLASSES } from '../../../../shared/materials.js';
import {
  SR, makeRng, jit, rr, white, biquad, biquadSweep, lp1, hp1, decay, decay2, grains, drive, mixInto, normalize,
  trimTail, rendered, dcBlock, swell, fadeOut,
} from './dsp.js';
import { cloth, rattle, scrape, assemble, whoosh } from './parts.js';

const len = (s) => Math.ceil(s * SR);

/** A short band of noise: one contact of a boot. */
function contact(rnd, hz, q, tau, attack = 0.0015) {
  const x = white(len(Math.max(0.04, tau * 8)), rnd);
  biquad(x, 'bp', hz * jit(rnd, 0.12), q);
  decay2(x, tau * 0.35, tau, 0.45, attack);
  return normalize(x, 1);
}

/** The weight behind a contact: low noise with no pitch of its own. */
function weight(rnd, hz, tau) {
  const x = white(len(tau * 8), rnd);
  lp1(x, hz);
  lp1(x, hz * 1.4);
  hp1(x, 55);
  decay2(x, tau * 0.4, tau, 0.5, 0.003);
  return normalize(x, 1);
}

/** Noise ringing in a narrow band: sheet metal or a hollow floor answering, never a pure tone. */
function ringNoise(rnd, hz, q, tau) {
  const x = white(len(tau * 7), rnd);
  biquad(x, 'bp', hz * jit(rnd, 0.06), q);
  biquad(x, 'bp', hz * jit(rnd, 0.06), q * 0.6);
  decay(x, tau);
  return normalize(x, 1);
}

/**
 * @typedef {Object} Ground  how one footstep class answers a boot
 * @property {number} hz       centre of the contact noise
 * @property {number} q
 * @property {number} tau      seconds a contact lasts
 * @property {number} low      level of the low weight under the heel
 * @property {number} lowHz
 * @property {number} toe      level of the ball of the foot against the heel
 * @property {(rnd: () => number, weight: number) => Float32Array|null} texture  what the surface adds
 * @property {number} tex      level of the texture
 */

/** @type {Record<string, Ground>} keyed by footstep class */
const GROUND = {
  concrete: {
    hz: 950, q: 0.7, tau: 0.011, low: 0.2, lowHz: 170, toe: 0.6, tex: 0.4,
    texture: (rnd) => {
      const g = grains(len(0.16), rnd, 9, 0.11, 0.0018, SR, 1.2, 0.004);
      biquad(g, 'bp', 2600, 0.6);
      mixInto(g, scrape(rnd, 0.07, 1800, 1100, 0.7, 0.9), 0.5, 0.01);
      return normalize(g, 1);
    },
  },
  tile: {
    hz: 1900, q: 0.9, tau: 0.007, low: 0.14, lowHz: 200, toe: 0.65, tex: 0.3,
    texture: (rnd) => contact(rnd, 3600, 1.2, 0.004),
  },
  dirt: {
    hz: 430, q: 0.6, tau: 0.02, low: 0.32, lowHz: 150, toe: 0.55, tex: 0.5,
    texture: (rnd) => {
      const g = grains(len(0.2), rnd, 12, 0.13, 0.004, SR, 1.1, 0.006);
      biquad(g, 'bp', 1500, 0.6);
      return normalize(g, 1);
    },
  },
  sand: {
    hz: 380, q: 0.5, tau: 0.02, low: 0.2, lowHz: 140, toe: 0.5, tex: 1,
    texture: (rnd) => {
      const n = len(0.2);
      const x = white(n, rnd);
      biquadSweep(x, 'bp', (t) => 1900 - 4000 * t, 0.5);
      swell(x, 0.025, 0.03, 0.04);
      lp1(x, 3200);
      return normalize(x, 1);
    },
  },
  gravel: {
    hz: 700, q: 0.6, tau: 0.012, low: 0.18, lowHz: 160, toe: 0.4, tex: 1.1,
    texture: (rnd, w) => {
      const n = len(0.24);
      const x = grains(n, rnd, Math.round(22 * w), 0.16, 0.003, SR, 1.1, 0.002);
      biquad(x, 'bp', 2500 * jit(rnd, 0.1), 0.5);
      const lowG = grains(n, rnd, 7, 0.12, 0.007, SR, 1.1, 0.004);
      biquad(lowG, 'bp', 750, 0.8);
      mixInto(x, lowG, 0.6);
      return normalize(x, 1);
    },
  },
  metal: {
    hz: 800, q: 0.8, tau: 0.01, low: 0.2, lowHz: 180, toe: 0.55, tex: 0.75,
    texture: (rnd, w) => {
      const x = new Float32Array(len(0.4));
      mixInto(x, ringNoise(rnd, 310, 9, 0.05 * w), 1);
      mixInto(x, ringNoise(rnd, 820, 12, 0.04), 0.7);
      mixInto(x, ringNoise(rnd, 1730, 14, 0.028), 0.5);
      mixInto(x, ringNoise(rnd, 3100, 14, 0.016), 0.3);
      return normalize(x, 1);
    },
  },
  wood: {
    hz: 520, q: 0.7, tau: 0.014, low: 0.28, lowHz: 160, toe: 0.55, tex: 0.8,
    texture: (rnd) => {
      const x = new Float32Array(len(0.25));
      mixInto(x, ringNoise(rnd, 190, 5, 0.03), 1);
      mixInto(x, ringNoise(rnd, 410, 6, 0.02), 0.5);
      return normalize(x, 1);
    },
  },
  soft: {
    hz: 300, q: 0.5, tau: 0.024, low: 0.4, lowHz: 130, toe: 0.5, tex: 0.3,
    texture: (rnd) => {
      const x = white(len(0.14), rnd);
      lp1(x, 700);
      swell(x, 0.012, 0.02, 0.03);
      return normalize(x, 1);
    },
  },
};

/**
 * One footstep on `cls`: heel, the surface under the roll of the foot, then
 * the ball of the foot. `w` 1 = a walking step; a landing is heavier.
 */
function step(cls, rnd, w = 1) {
  const g = GROUND[cls] || GROUND.concrete;
  const roll = 0.085 * jit(rnd, 0.25) / Math.sqrt(w);
  const items = [
    [contact(rnd, g.hz, g.q, g.tau * w), 0, 1],
    [weight(rnd, g.lowHz, 0.022 * w), 0, g.low * w],
    [contact(rnd, g.hz * 1.35, g.q, g.tau * 0.8), roll, g.toe * rr(rnd, 0.7, 1)],
    [weight(rnd, g.lowHz * 1.2, 0.015), roll, g.low * 0.4],
  ];
  const tex = g.texture(rnd, w);
  if (tex) {
    items.push([tex, 0.004, g.tex]);
    if (cls === 'gravel' || cls === 'sand' || cls === 'dirt') items.push([g.texture(rnd, w), roll, g.tex * 0.6]);
  }
  return assemble(0.6, items);
}

/** Both boots arriving from a fall, plus the gear on the body settling. */
function land(cls, rnd) {
  const x = new Float32Array(len(0.75));
  mixInto(x, step(cls, rnd, 1.6), 1, 0);
  mixInto(x, step(cls, rnd, 1.4), 0.8, 0.03 * jit(rnd, 0.3));
  mixInto(x, cloth(rnd, 0.2, 700), 0.35, 0.02);
  mixInto(x, rattle(rnd, 0.12, 4, 2400, 0.004), 0.16, 0.03);
  return x;
}

function jump(rnd) {
  return assemble(0.4, [
    [contact(rnd, 1700, 0.6, 0.02, 0.01), 0, 0.6],
    [weight(rnd, 220, 0.02), 0.01, 0.5],
    [cloth(rnd, 0.24, 800), 0.03, 0.8],
    [rattle(rnd, 0.1, 3, 2600, 0.003), 0.08, 0.18],
  ]);
}

/** A mantle: both hands slap onto the ledge, the body is hauled up, the kit scrapes over the edge. */
function vault(rnd) {
  return assemble(0.6, [
    [contact(rnd, 1250, 0.7, 0.012, 0.002), 0, 0.75],
    [contact(rnd, 1100, 0.7, 0.012, 0.002), 0.035 * jit(rnd, 0.3), 0.65],
    [weight(rnd, 190, 0.03), 0.01, 0.55],
    [cloth(rnd, 0.32, 750), 0.06, 0.85],
    [scrape(rnd, 0.14, 1400, 700, 0.75, 0.8), 0.16, 0.3],
    [rattle(rnd, 0.14, 4, 2500, 0.004), 0.2, 0.22],
  ]);
}

/** Sliding on the hip: a long gritty scrape that slows down, with fabric over it. */
function slide(rnd) {
  const dur = 0.9;
  const n = len(dur);
  const x = white(n, rnd);
  const tex = white(n, rnd);
  lp1(tex, 180);
  normalize(tex, 1);
  for (let i = 0; i < n; i++) x[i] *= 0.35 + 0.65 * Math.min(1, Math.abs(tex[i]) * 2.2);
  biquadSweep(x, 'bp', (t) => 1900 - 1100 * (t / dur), 0.55);
  swell(x, 0.05, 0.3, 0.2);
  normalize(x, 1);
  const grit = grains(n, rnd, 40, 0.7, 0.003, SR, 1.2, 0.02);
  biquad(grit, 'bp', 3000, 0.6);
  mixInto(x, grit, 0.3);
  mixInto(x, cloth(rnd, 0.6, 600), 0.6, 0.02);
  mixInto(x, weight(rnd, 200, 0.035), 0.6, 0);
  fadeOut(x, 0.15);
  return x;
}

/** Webbing, sling and fabric moving on a running body. */
function gear(rnd) {
  return assemble(0.3, [
    [cloth(rnd, 0.2, rr(rnd, 600, 1000)), 0, 0.9],
    [rattle(rnd, 0.12, 3, rr(rnd, 2200, 3400), 0.003), 0.04, 0.3],
  ]);
}

/** A body going down in its kit. */
function bodyFall(rnd) {
  return assemble(0.9, [
    [cloth(rnd, 0.25, 650), 0, 0.5],
    [weight(rnd, 170, 0.06), 0.16, 1],
    [contact(rnd, 500, 0.6, 0.02), 0.16, 0.5],
    [weight(rnd, 210, 0.04), 0.3, 0.6],
    [rattle(rnd, 0.3, 8, 2300, 0.005), 0.16, 0.35],
    [scrape(rnd, 0.12, 900, 500, 0.8, 0.7), 0.22, 0.25],
  ]);
}

/** Kit settling on fresh shoulders: straps, a sling swivel, a breath of air. */
function respawn(rnd) {
  return assemble(0.8, [
    [whoosh(rnd, 0.5, 200, 900, 0.7, 0.6), 0, 0.35],
    [cloth(rnd, 0.3, 800), 0.12, 0.8],
    [rattle(rnd, 0.2, 5, 2600, 0.004), 0.2, 0.35],
    [weight(rnd, 240, 0.02), 0.42, 0.35],
  ]);
}

/** An ammo box dropped on the ground: a dull thump and its contents settling (the synth fallback). */
function ammoLand(rnd) {
  return assemble(0.4, [
    [weight(rnd, 240, 0.05), 0, 1],
    [contact(rnd, 700, 0.5, 0.02), 0, 0.5],
    [rattle(rnd, 0.18, 5, 2600, 0.004), 0.05, 0.35],
  ]);
}

/** @returns {Array<{id: string, cat: string, variants: number, render: (variant: number) => import('./dsp.js').Rendered}>} */
export function foleySounds() {
  const list = [];
  const add = (id, cat, variants, peak, make) => {
    const index = list.length;
    list.push({
      id,
      cat,
      variants,
      render(variant) {
        const rnd = makeRng(0xf01e7 ^ Math.imul(index + 1, 0x9e3779b1) ^ Math.imul(variant + 1, 0x85ebca6b));
        const x = make(rnd);
        dcBlock(x, 35);
        drive(x, 1.2);
        const [t] = trimTail([x], -60);
        return rendered(normalize(t, peak));
      },
    });
  };
  for (const cls of FOOTSTEP_CLASSES) {
    add(`step:${cls}`, 'step', 4, 0.6, (rnd) => step(cls, rnd, 1));
    add(`land:${cls}`, 'land', 2, 0.85, (rnd) => land(cls, rnd));
  }
  add('jump', 'foley', 2, 0.4, jump);
  add('vault', 'foley', 2, 0.45, vault);
  add('slide', 'foley', 2, 0.55, slide);
  add('gear', 'foley', 4, 0.22, gear);
  add('body_fall', 'foley', 2, 0.7, bodyFall);
  add('respawn', 'foley', 1, 0.45, respawn);
  add('ammo:land', 'foley', 2, 0.7, ammoLand);
  return list;
}
