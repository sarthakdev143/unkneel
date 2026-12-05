// The killcam frame's words (killcam.js; CONTRACT 9.13): pure, so tests read them without the frame's sheet.

/**
 * The plate's line for the moment: the gun, a headshot (once: not when the kill's medals already say it),
 * the health they had left; a bleed-out says so; a DROPPED shot has none.
 * @param {any} r game.getReplay() @returns {string}
 */
export function momentLine(r) {
  if (r.label === 'bled') return 'Bled out';
  if (r.label === 'dropped') return '';
  const parts = [r.weapon];
  const saidByMedal = (r.medals || []).some((m) => /headshot/i.test(m));
  if (r.headshot && !saidByMedal) parts.push('Headshot');
  if (r.killerHp > 0) parts.push(`${r.killerHp} HP`);
  return parts.filter(Boolean).join('  ·  ');
}

/** The name on the plate this shot: the dropper's in a DROPPED shot (and a bleed-out's), else the killer's. */
export function plateName(r) {
  return r.label === 'dropped' || r.label === 'bled' ? r.dropperName || r.killerName : r.killerName;
}

/** Play of the Match's words (its card, its plate): what the moment was, its weapon (game/potm.js momentWords). */
export function potmLine(r) {
  return (r.words || []).filter(Boolean).join('  ·  ');
}
