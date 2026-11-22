// Rise: Team Deathmatch where lethal body, limb or blast damage drops a player to the knees with the
// sidearm instead of killing. A kill from the knees rises them; a headshot, the knife, damage past the
// down health or the bleed-out timer eliminates. Only eliminations score (CONTRACT 6.4, Rise). The
// rules themselves live in server/downs.js; this mode only switches them on (`downs`).

import { tdm } from './tdm.js';

export const rise = Object.freeze({
  ...tdm,
  id: 'rise',
  /** Lethal damage may drop instead of kill (combat.js applyDamage -> downs.js). */
  downs: true,
});
