// The killcam frame's words (killcam.js; CONTRACT 9.13): pure, so tests read them without the frame's sheet.

/**
 * The plate's line for the moment: the gun, a headshot (once: not when the kill's medals already say it),
 * the health they had left.
 * @param {any} r game.getReplay() @returns {string}
 */
export function momentLine(r) {
  const parts = [r.weapon];
  const saidByMedal = (r.medals || []).some((m) => /headshot/i.test(m));
  if (r.headshot && !saidByMedal) parts.push('Headshot');
  if (r.killerHp > 0) parts.push(`${r.killerHp} HP`);
  return parts.filter(Boolean).join('  ·  ');
}

/** The name on the plate this shot: the killer's. */
export function plateName(r) {
  return r.killerName;
}

/** Play of the Match's words (its card, its plate): what the moment was, its weapon (game/potm.js momentWords). */
export function potmLine(r) {
  return (r.words || []).filter(Boolean).join('  ·  ');
}
