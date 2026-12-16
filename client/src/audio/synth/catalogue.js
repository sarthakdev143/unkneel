// The sound catalogue: every sound id the engine can play, with the recipe
// that renders it. Pure data and pure functions (Node and browser). For the tests, the tools and the
// dev pages only (synth/recipes.js): the game holds no recipe (bank.js), only soundIndex.js.
//
// Ids: `shot:<weapon>` (the shot; its tail is the engine's reverb),
// `distant:<weapon>` (the far report), the announcer's voice lines (`voice:*`), and the ids of
// the mechanism, foley, impact, explosion, interface, ambience and body tables.

import { WEAPON_LIST } from '../../../../shared/weapons.js';
import { renderShot, renderDistant } from './weapons.js';
import { mechSounds } from './mech.js';
import { foleySounds } from './foley.js';
import { impactSounds } from './impacts.js';
import { explosionSounds } from './explosions.js';
import { uiSounds } from './ui.js';
import { ambienceSounds } from './ambience.js';
import { bodySounds } from './body.js';
import { voiceSounds } from './voice.js';
import { medalSounds } from './medals.js';
import { streakSounds } from './streaks.js';
import { zombieSounds } from './zombies.js';

/**
 * @typedef {Object} SoundEntry
 * @property {string} id
 * @property {string} cat        key of CATEGORY in mix.js
 * @property {number} variants   how many different renders exist
 * @property {boolean} heavy     too slow to render inside a frame: never rendered on demand
 * @property {(variant: number) => import('./dsp.js').Rendered} render
 */

/** Rounds of a burst are drawn from this many sibling renders. */
export const SHOT_VARIANTS = 6;

/** @returns {SoundEntry[]} in a stable order */
export function buildCatalogue() {
  /** @type {SoundEntry[]} */
  const list = [];
  for (const w of WEAPON_LIST) {
    // heavy: a first shot must never cost a frame; the bank renders these ahead (bank.js)
    list.push({ id: `shot:${w.id}`, cat: 'shot', variants: SHOT_VARIANTS, heavy: true, render: (v) => renderShot(w.id, v) });
    list.push({ id: `distant:${w.id}`, cat: 'distant', variants: 2, heavy: true, render: (v) => renderDistant(w.id, v) });
  }
  for (const group of [mechSounds(), foleySounds(), impactSounds(), explosionSounds(), uiSounds(), ambienceSounds(), bodySounds(), voiceSounds(), medalSounds(), streakSounds(), zombieSounds()]) {
    for (const e of group) list.push({ id: e.id, cat: e.cat, variants: e.variants, heavy: !!e.heavy, render: e.render });
  }
  // (this message is also how tests/build-size.test.js finds the recipes in a built file: never in the game's)
  if (list.length === 0) throw new Error('synth catalogue: no recipes');
  return list;
}

/** All sound ids, in catalogue order. */
export function soundIds() {
  return buildCatalogue().map((e) => e.id);
}
