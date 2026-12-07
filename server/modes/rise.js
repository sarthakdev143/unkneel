// Rise: Team Deathmatch where lethal body, limb or blast damage drops a player to the knees with the
// sidearm instead of killing. A kill from the knees rises them; a headshot, the knife, damage past the
// down health or the bleed-out timer eliminates. Only eliminations score (CONTRACT 6.4, Rise). The
// rules themselves live in server/downs.js; this mode only switches them on (`downs`).
//
// The match is a series of rounds (6.8) and the round rules are TDM's (this mode is TDM with the
// downs on): the round's score is the eliminations scored inside it, and the round ends when one
// side is wiped out or its clock runs out. A downed player is alive and still on the field, so a
// side with a player on its knees is not wiped out - only an elimination takes a player out.

import { tdm } from './tdm.js';

export const rise = Object.freeze({
  ...tdm,
  id: 'rise',
  /** Lethal damage may drop instead of kill (combat.js applyDamage -> downs.js). */
  downs: true,
  /** The match is a series of rounds (6.8): the score limit counts the rounds won. */
  rounds: true,
});
