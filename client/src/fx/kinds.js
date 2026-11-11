// How each family of particle moves and fades. Recipes (emitters.js) choose a
// kind and give position, velocity, size, colour and life per particle.
//
// cell / cells   first atlas cell and the number of variants picked at random
// drag           velocity lost per second (exponential)
// gravity        multiples of 9.81 m/s2 (negative: buoyant)
// fadeIn/fadeOut fractions of the life: alpha ramps up until fadeIn and down from fadeOut
// growPow        2 = steady swelling, 3 = most of the growth early (blast)
// cool           heat lost per second (hot sprites are emissive and additive)
// turbulence     wandering acceleration, m/s2
// wind           0..1 how much of the map wind carries it
// bounce         restitution on the ground (0: no collision)
// stretch        seconds of velocity drawn as a streak (0: camera-facing)
// spin           maximum spin, rad/s
// volume         0 flat .. 1 shaded like a ball, with a soft contact on the ground;
//                for a hot sprite: how much it hides what is behind it (0 = pure light)

import { CELL } from './atlas.js';

/** @typedef {typeof KIND.DUST} ParticleKind */

const base = { cell: CELL.SMOKE0, cells: 1, drag: 0, gravity: 0, fadeIn: 0, fadeOut: 0, growPow: 2, cool: 0, turbulence: 0, wind: 0, bounce: 0, stretch: 0, spin: 0, volume: 0 };
const kind = (over) => Object.freeze({ ...base, ...over });

export const KIND = Object.freeze({
  /** Impact and footstep dust: a quick burst that stalls and hangs. */
  DUST: kind({ cell: CELL.SMOKE0, cells: 3, drag: 3.4, gravity: -0.015, fadeIn: 0.06, fadeOut: 0.3, growPow: 3, turbulence: 0.5, wind: 0.6, spin: 0.5, volume: 1 }),
  /** Thin haze left behind by the dust. */
  HAZE: kind({ cell: CELL.WISP0, cells: 2, drag: 2.2, gravity: -0.01, fadeIn: 0.2, fadeOut: 0.35, turbulence: 0.35, wind: 0.9, spin: 0.25, volume: 0.6 }),
  /** Grey gun smoke and the dark column after a blast. */
  SMOKE: kind({ cell: CELL.SMOKE0, cells: 3, drag: 1.3, gravity: -0.055, fadeIn: 0.12, fadeOut: 0.4, turbulence: 0.6, wind: 1, spin: 0.3, volume: 1 }),
  /** Fireball lobes: hot and additive at first, cooling into smoke of their own colour. */
  FIREBALL: kind({ cell: CELL.FIRE0, cells: 2, drag: 3.2, gravity: -0.16, fadeIn: 0.03, fadeOut: 0.5, growPow: 3, cool: 2.7, turbulence: 1.2, wind: 0.7, spin: 0.8, volume: 1 }),
  /**
   * A burning barrel: rolling masses of flame drawn along their rise, the bed of fire in the mouth
   * of the barrel under them, and the thin licks that tear off the top.
   */
  FLAME: kind({ cell: CELL.FIRE0, cells: 2, drag: 0.5, gravity: -0.07, fadeIn: 0.22, fadeOut: 0.45, cool: 1.5, turbulence: 1.4, wind: 0.5, stretch: 0.38, volume: 0.5 }),
  FLAMEBODY: kind({ cell: CELL.FIRE0, cells: 2, drag: 1.2, gravity: -0.1, fadeIn: 0.25, fadeOut: 0.4, cool: 0.9, turbulence: 1.2, wind: 0.3, spin: 1.6, volume: 0.5 }),
  LICK: kind({ cell: CELL.TONGUE, drag: 0.8, gravity: -0.2, fadeIn: 0.2, fadeOut: 0.4, cool: 2, turbulence: 2.2, wind: 0.5, stretch: 0.16, volume: 0.3 }),
  /** Soft additive bloom of a flash; alpha falls for the whole (very short) life. */
  GLOW: kind({ cell: CELL.GLOW }),
  FLARE: kind({ cell: CELL.FLARE }),
  /** Muzzle gas seen end-on and from the side (the side jet is a streak along the bore). */
  STAR: kind({ cell: CELL.STAR0, cells: 3, growPow: 3 }),
  JET: kind({ cell: CELL.JET0, stretch: 1 }),
  /** Burning metal: streaks that fall, bounce once or twice and die out. */
  SPARK: kind({ cell: CELL.SPARK, drag: 1.4, gravity: 1, fadeOut: 0.55, cool: 1.9, bounce: 0.42, stretch: 0.03 }),
  /** Embers above a fire: slow, wandering, long-lived. */
  EMBER: kind({ cell: CELL.DOT, drag: 0.9, gravity: -0.2, fadeIn: 0.1, fadeOut: 0.5, cool: 0.45, turbulence: 3.2, wind: 1 }),
  /** Masonry chips. */
  CHIP: kind({ cell: CELL.CHIP0, cells: 3, drag: 0.5, gravity: 1, fadeOut: 0.8, bounce: 0.34, spin: 18 }),
  SPLINTER: kind({ cell: CELL.SPLINTER0, cells: 2, drag: 1.1, gravity: 1, fadeOut: 0.8, bounce: 0.25, spin: 14 }),
  SHARD: kind({ cell: CELL.SHARD0, cells: 2, drag: 0.5, gravity: 1, fadeOut: 0.8, bounce: 0.3, spin: 20 }),
  /** Sand grains and clods: thrown up, fall back, vanish at the ground. */
  GRAIN: kind({ cell: CELL.DOT, drag: 0.9, gravity: 1, fadeOut: 0.75 }),
  /** Fine red mist and the droplets inside it. */
  MIST: kind({ cell: CELL.SPRAY0, cells: 2, drag: 4.6, gravity: 0.22, fadeIn: 0.05, fadeOut: 0.2, growPow: 3, spin: 0.5, volume: 0.3 }),
  BLOODHAZE: kind({ cell: CELL.WISP0, cells: 2, drag: 4, gravity: 0.1, fadeIn: 0.1, fadeOut: 0.15, growPow: 3, wind: 0.5, spin: 0.4, volume: 0.5 }),
  DROPLET: kind({ cell: CELL.DOT, drag: 0.6, gravity: 1, fadeOut: 0.7, stretch: 0.018 }),
  /** Heat haze over a fire. */
  SHIMMER: kind({ cell: CELL.SHIMMER, drag: 0.3, gravity: -0.12, fadeIn: 0.3, fadeOut: 0.4, turbulence: 1.2, wind: 0.6, spin: 0.4 }),
});
