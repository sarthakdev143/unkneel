// The beats of the weapon handling: when, from its start, each reload and cycle sound hits what it
// depicts (a charging handle home, a bolt locked, a pump's slam). The reload timeline starts each sound
// that far ahead of its first-person beat (mix.js reloadTimeline); the recordings put their loudest
// point there (tools/sfx/foley.mjs), and so do the recipes (synth/mech.js: tests and tools only).
// Plain data: the client needs these without any recipe.

import { WEAPONS } from '../../../shared/weapons.js';

/** Sizes of the magazine-fed families: pitch of the small parts, body resonance, weight. */
export const FAMILY = {
  rifle: { hz: 2600, body: 240, weight: 1 },
  smg: { hz: 3300, body: 330, weight: 0.8 },
  pistol: { hz: 4200, body: 460, weight: 0.6 },
  bolt: { hz: 2200, body: 200, weight: 1.15 },
  lmg: { hz: 1900, body: 170, weight: 1.4 },
};

// The hit of each reload sound (seconds from its start to what it depicts): the reload timeline
// starts a sound that much ahead of its first-person beat (mix.js reloadTimeline, accentOf below).
/** Charging handle: drawn back over 0.085 s per unit of weight, let go, home this long after its start. */
export const chargeHome = (f) => 0.085 * f.weight + 0.07 + 0.05 * f.weight;
/** Bolt or slide let go off its catch: no pull, a short run home. */
export const releaseHome = (f) => 0.022 + 0.014 * f.weight;
/** The longbow's bolt: drawn fully back (bolt:open), its handle turned down and locked (bolt:close). */
export const BOLT_OPEN_BACK = 0.26;
export const BOLT_CLOSE_PUSHED = 0.17;
export const BOLT_CLOSE_LOCK = 0.26;
/**
 * The pump's back stroke stopping and its forward slam, as shares of the hammer's cycle time: the
 * view's (view/actions.js PUMP, from LOCAL_CYCLE, which comes once cycleDelay is over), and the
 * recorded pump's (tools/sfx/foley.mjs).
 */
export const PUMP_BACK = 0.3;
export const PUMP_FWD = 0.7;
/** The belt box's feed cover hits its stop open, and is slammed shut. */
export const BELT_HIT = Object.freeze({ open: 0.15, close: 0.07 });
/** The cylinder's crane hits its stop, the ejector rod bottoms, the cylinder latches. */
export const CYL_HIT = Object.freeze({ open: 0.09, eject: 0.05, close: 0.045 });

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
