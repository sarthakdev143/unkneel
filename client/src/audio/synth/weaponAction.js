// What the mechanism of a self-loading weapon adds to its shot, inside one
// firing interval: the moving mass going back, hitting its stop, running
// home and locking. Each action is built differently because the machines
// are: a rifle's light carrier on a long spring, a battle rifle's heavy one,
// a sub-machine gun's open bolt slamming, a pistol's slide, a belt-fed gun's
// feed tray and links. Manual actions (pump, bolt, revolver) add nothing
// here: working them is a separate sound.

import { jit, rr, mixInto } from './dsp.js';
import { click, thunk, rattle, ringNoise, scrape } from './parts.js';

/**
 * @typedef {(out: Float32Array, gap: number, own: () => number, rnd: () => number, level: number) => void} Action
 * `gap` is the firing interval in seconds (capped), `level` the action's
 * level against a blast of unit peak. `own` builds the parts (the weapon's
 * own generator: the same steel every round), `rnd` is this round: when the
 * parts meet and how hard.
 */

/** @type {Record<string, Action>} */
export const ACTIONS = {
  /** Light carrier, buffer and a long recoil spring in a tube: clack, a wiry twang, clack. */
  ar(out, gap, own, rnd, level) {
    const back = gap * 0.38 * jit(rnd, 0.05);
    const home = gap * 0.74 * jit(rnd, 0.04);
    mixInto(out, click(own, 2350, 0.005, 0.7), level * 0.8 * jit(rnd, 0.08), back);
    mixInto(out, ringNoise(own, 1180, 16, 0.03), level * 0.45, back + 0.002);
    mixInto(out, ringNoise(own, 1790, 20, 0.022), level * 0.25, back + 0.004);
    mixInto(out, click(own, 1950, 0.006, 0.8), level * jit(rnd, 0.08), home);
    mixInto(out, thunk(own, 330, 0.012), level * 0.5, home);
  },

  /** Heavy carrier and operating rod: slower, lower, with a knock of mass at both ends. */
  br(out, gap, own, rnd, level) {
    const back = gap * 0.42 * jit(rnd, 0.05);
    const home = gap * 0.8 * jit(rnd, 0.04);
    mixInto(out, thunk(own, 250, 0.018), level * 0.9, back);
    mixInto(out, click(own, 1650, 0.007, 0.6), level * 0.7 * jit(rnd, 0.08), back);
    mixInto(out, scrape(own, Math.max(0.012, gap * 0.34), 900, 1500, 1.2, 0.5), level * 0.22, back + 0.003);
    mixInto(out, thunk(own, 210, 0.022), level * 1.1, home);
    mixInto(out, click(own, 1380, 0.008, 0.7), level * 0.9 * jit(rnd, 0.08), home);
  },

  /** Blowback bolt: nothing locks, a block of steel slams back and forward. Loud for the size of the round. */
  smg(out, gap, own, rnd, level) {
    const back = gap * 0.3 * jit(rnd, 0.06);
    const home = gap * 0.7 * jit(rnd, 0.05);
    mixInto(out, thunk(own, 430, 0.01), level * 1.0, back);
    mixInto(out, click(own, 2900, 0.004, 0.9), level * 0.9 * jit(rnd, 0.08), back);
    mixInto(out, thunk(own, 520, 0.008), level * 1.1, home);
    mixInto(out, click(own, 3300, 0.0035, 1), level * 1.0 * jit(rnd, 0.08), home);
  },

  /** A slide on rails: a sharp crack at the rear, a scrape, a ringing slap as it goes into battery. */
  pistol(out, gap, own, rnd, level) {
    const back = Math.min(gap * 0.22, 0.024) * jit(rnd, 0.06);
    const home = Math.min(gap * 0.5, 0.058) * jit(rnd, 0.05);
    mixInto(out, click(own, 3500, 0.004, 0.9), level * 0.9 * jit(rnd, 0.08), back);
    mixInto(out, scrape(own, 0.028, 2600, 3800, 1.6, 0.4), level * 0.25, back + 0.002);
    mixInto(out, click(own, 2850, 0.007, 0.8), level * 1.1 * jit(rnd, 0.08), home);
    mixInto(out, ringNoise(own, 4300, 18, 0.014), level * 0.3, home + 0.001);
    mixInto(out, thunk(own, 640, 0.008), level * 0.5, home);
  },

  /** Belt-fed: a heavy bolt, the feed pawl dragging the belt across, links and brass leaving. */
  lmg(out, gap, own, rnd, level) {
    const back = gap * 0.36 * jit(rnd, 0.05);
    const home = gap * 0.78 * jit(rnd, 0.04);
    mixInto(out, thunk(own, 190, 0.024), level * 1.2, back);
    mixInto(out, click(own, 1450, 0.008, 0.6), level * 0.7 * jit(rnd, 0.08), back);
    mixInto(out, rattle(own, Math.max(0.02, gap * 0.55), 5, rr(own, 4300, 5600), 0.003), level * 0.7 * jit(rnd, 0.2), gap * rr(rnd, 0.16, 0.24));
    mixInto(out, click(own, rr(own, 5800, 7200), 0.006, 0.4), level * 0.5, gap * rr(rnd, 0.5, 0.66));
    mixInto(out, thunk(own, 170, 0.028), level * 1.3, home);
    mixInto(out, click(own, 1200, 0.009, 0.7), level * 0.9 * jit(rnd, 0.08), home);
  },
};
