// The name the game plays under (CONTRACT 9.12): the saved callsign, else the profile's, else one
// generated name for the whole visit (a page load), so Home's chip, the Private room and Profile
// never show or save two different made-up names. It is saved only when a room request uses it.

import { EV } from '../../../../shared/events.js';
import { sanitizeName } from '../../../../shared/protocol.js';
import { defaultCallsign } from './model.js';

let visit = '';

/** This visit's generated callsign: made once, the same every time it is asked for. */
export function visitCallsign() {
  if (!visit) visit = defaultCallsign();
  return visit;
}

/** The callsign the game uses: the saved one, the profile's, else the visit's. */
export function playerCallsign(ctx) {
  return sanitizeName(ctx.settings.get('callsign') || '') || sanitizeName(ctx.game?.getProfile?.()?.name || '') || visitCallsign();
}

/** A room request needs a saved name: the one the player was shown is saved (once) and returned. */
export function claimCallsign(ctx) {
  const name = playerCallsign(ctx);
  if (name !== ctx.settings.get('callsign')) ctx.events.emit(EV.UI_SET_SETTING, { key: 'callsign', value: name });
  return name;
}
