// The HUD preview of Settings (CONTRACT 9.12): the HUD corners the player knows, at the chosen
// size — in a match from the match itself (the score, the clock, the gun in the hands and its
// live ammo and kit), else the loadout's primary full. It stands in the gentle page's hud slot
// (gentle.js), shown while the HUD category is open.

import { TEAM_NAMES, isTeamMode } from '../../../../shared/constants.js';
import { hudSizeScale } from '../../../../shared/hudSize.js';
import { WEAPONS } from '../../../../shared/weapons.js';
import { goalLine } from '../modeGoal.js';
import { h, setText } from './dom.js';
import { weaponGlyph } from './glyphs.js';
import { formatClock } from './model.js';

/**
 * @param {{hud: HTMLElement, ctx: any, get: (key: string) => any, inMatch: () => boolean}} deps the page's hud slot, the panel ctx, the settings getter and the in-match check
 * @returns {{paint: () => void}} paint redraws the preview from the match (or the loadout) as it now stands
 */
export function createHudPreview({ hud, ctx, get, inMatch }) {
  const hudA = h('span.sh-gentle__hud-m');
  const hudB = h('span.sh-gentle__hud-m');
  const hudClock = h('span.sh-gentle__hud-m');
  const hudLimit = h('span.sh-gentle__hudcap');
  const hudTop = h('div.sh-gentle__hudtop', null, [
    h('span.sh-gentle__hudcap.sh-gentle__hudcap--alpha', { text: TEAM_NAMES[1] }),
    hudA,
    h('span.sh-gentle__hudclock', null, [hudClock, hudLimit]),
    hudB,
    h('span.sh-gentle__hudcap.sh-gentle__hudcap--bravo', { text: TEAM_NAMES[2] }),
  ]);
  const gunGlyph = h('span');
  const gunName = h('span.sh-gentle__hudname');
  const gunMode = h('span.sh-gentle__hudcap');
  const gunMag = h('span.sh-gentle__hud-l');
  const gunReserve = h('span.sh-gentle__hudsmall');
  const lethalN = h('span.sh-gentle__hudsmall', { text: '1' });
  const tacticalN = h('span.sh-gentle__hudsmall', { text: '2' });
  const lethalK = h('span.sh-gentle__hudcap', { text: 'G' });
  const tacticalK = h('span.sh-gentle__hudcap', { text: 'F' });
  const kit = (n, k) => h('span.sh-gentle__hudline', null, [n, k]);
  const hudGun = h('div.sh-gentle__hudgun', null, [
    h('div.sh-gentle__hudline', null, [gunGlyph, gunName, gunMode]),
    h('div.sh-gentle__hudline.sh-gentle__hudline--ammo', null, [gunMag, gunReserve]),
    h('div.sh-gentle__hudline.sh-gentle__hudline--kit', null, [kit(lethalN, lethalK), kit(tacticalN, tacticalK)]),
  ]);
  hud.append(hudTop, hudGun);
  let hudWeapon = '';
  function paint() {
    hud.style.setProperty('--g-hud', String(hudSizeScale(get('hudSize'))));
    const match = inMatch() ? ctx.game?.getMatch?.() : null;
    const teams = match ? isTeamMode(match.mode) : true;
    hudTop.hidden = !teams;
    if (match && teams) {
      const s = ctx.game.getTeamScores?.() || [0, 0];
      setText(hudA, String(s[0]));
      setText(hudB, String(s[1]));
      const left = ctx.game.getPhaseTimeLeft?.() || 0;
      setText(hudClock, left > 0 ? formatClock(left) : '');
      setText(hudLimit, match.scoreLimit ? goalLine(match.mode, match.scoreLimit) : '');
    } else if (!match) {
      setText(hudA, '3');
      setText(hudB, '2');
      setText(hudClock, '4:12');
      setText(hudLimit, 'First to 5 rounds');
    }
    // The gun: in a match the one in the hands with its live ammo and kit (getLocalState), else the
    // loadout's primary, full.
    const st = match ? ctx.game?.getLocalState?.() : null;
    // (The knife has no ammo: with it out, the primary's count shows, as the HUD keeps it.)
    const gunSlot = st ? (st.slot === 1 ? 1 : 0) : -1;
    const held = gunSlot >= 0 ? st.weapons?.[gunSlot] : match ? ctx.game?.getLocalView?.()?.weaponId : null;
    const id = held && WEAPONS[held] ? held : ctx.game?.getLoadout?.()?.primary || get('loadout')?.primary || 'kr7';
    const w = WEAPONS[id] || WEAPONS.kr7;
    if (id !== hudWeapon) {
      hudWeapon = id;
      gunGlyph.replaceChildren(weaponGlyph(w.id) || '');
      setText(gunName, w.name);
      setText(gunMode, w.fireMode === 'auto' ? 'Auto' : w.fireMode === 'semi' ? 'Semi' : w.fireMode || '');
    }
    const live = gunSlot >= 0 && Array.isArray(st.ammo);
    setText(gunMag, String(live ? st.ammo[gunSlot] : w.magSize || 30));
    setText(gunReserve, `/ ${live ? st.reserve?.[gunSlot] ?? 0 : w.reserve || 90}`);
    setText(lethalN, String(st && Number.isFinite(st.lethalCount) ? st.lethalCount : 1));
    setText(tacticalN, String(st && Number.isFinite(st.tacticalCount) ? st.tacticalCount : 2));
    setText(lethalK, ctx.input?.keyFor?.('lethal') || 'G');
    setText(tacticalK, ctx.input?.keyFor?.('tactical') || 'F');
  }
  return { paint };
}
