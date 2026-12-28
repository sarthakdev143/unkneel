// Account writes (CONTRACT 6.7 equip/saveLoadout/prestige path): the row a write lands
// on, the per-profile write budget (I2), and the equip/loadout checks and
// saves themselves. The accounts service owns the guard (the outage state
// behind it), the socket adoption a row-less guest gets on its first write,
// the profile view's supply-unlock lookup and the coalesced profile push
// (push.js); those arrive here as deps, and this module owns only the write
// budget (including forgetting a deleted profile's budget) and the writes.

import { ERR } from '../../shared/constants.js';
import { sanitizeLoadout } from '../../shared/loadouts.js';
import { LEVEL_MAX, levelInfo, UNLOCK_BY_ID, loadoutSlotsFor, LOADOUT_SLOT_LEVELS } from '../../shared/progression.js';
import { SlidingWindow } from '../limits.js';
import { DEFAULT_EQUIPPED } from './view.js';

/**
 * Who is on a socket (`conn.identity`). profileId 0 = nothing is saved (degraded).
 * @typedef {{kind: 'guest'|'account', profileId: number, guestId: string}} Identity
 */

const EQUIP_KINDS = new Set(['camo', 'card', 'title']);
const notAllowed = (message) => ({ code: ERR.NOT_ALLOWED, message });
/** Account writes (equip, saveLoadout, prestige) a profile may make: [writes, window ms] across all its sockets (I2). */
export const ACCOUNT_WRITES = Object.freeze([6, 3000]);
const TOO_MANY_WRITES = Object.freeze({ code: ERR.RATE_LIMIT, message: 'Too many changes. Wait a moment.' });

/**
 * @param {{store: import('./store.js').Store|null, guard: (site: string, fn: () => any, fallback: any) => any, view: ReturnType<import('./view.js').createProfileView>, adoptGuestRow: (guestId: string, profileId: number) => void, profilePush: ReturnType<import('./push.js').createProfilePush>}} opts
 */
export function createAccountWrites({ store, guard, view, adoptGuestRow, profilePush }) {
  /** @type {Map<number, SlidingWindow>} profile id -> its account-write budget */
  const writeBudget = new Map();

  /**
   * The row an equip or a loadout save writes to: an account's, or a guest's (adopted by its sockets
   * when they did not know it yet). null: a guest that has earned nothing yet (no row: level 1), a
   * merged guest, or a store that cannot answer.
   * @param {Identity} identity @param {string} site
   */
  function writableRow(identity, site) {
    if (identity.profileId > 0) return guard(site, () => store.getProfile(identity.profileId), null);
    if (identity.kind !== 'guest' || !identity.guestId) return null;
    const row = guard(site, () => store.getByGuest(identity.guestId), null);
    if (!row || row.mergedInto) return null;
    adoptGuestRow(identity.guestId, row.id);
    return row;
  }

  /** One account write by a profile (equip, saveLoadout, prestige), unless it used up ACCOUNT_WRITES (I2). */
  function takeWrite(profileId) {
    let w = writeBudget.get(profileId);
    if (!w) {
      if (writeBudget.size >= 4096) writeBudget.delete(writeBudget.keys().next().value);
      w = new SlidingWindow(ACCOUNT_WRITES[0], ACCOUNT_WRITES[1]);
      writeBudget.set(profileId, w);
    }
    return w.allow(performance.now());
  }

  /** A deleted profile's write budget goes with it (deleteAccount/deleteGuest). @param {number} profileId */
  function forgetWrite(profileId) {
    writeBudget.delete(profileId);
  }

  /**
   * Equip an owned finish (camo), card or title (`id: ''` takes it off). Accounts and guests alike:
   * what the profile's level has unlocked, nothing above it.
   * @param {Identity|null|undefined} identity @param {string} kind @param {string} id
   * @returns {null|{code: string, message: string}}
   */
  function equip(identity, kind, id) {
    if (!identity) return notAllowed('Your progress cannot be saved right now.');
    if (!EQUIP_KINDS.has(kind) || typeof id !== 'string') return notAllowed('Not unlocked yet.');
    const row = writableRow(identity, 'equip');
    if (!row && identity.kind === 'account') return notAllowed('Your progress cannot be saved right now.');
    const level = row ? levelInfo(row.xp).level : 1;
    const u = id && Object.hasOwn(UNLOCK_BY_ID, id) ? UNLOCK_BY_ID[id] : null;
    if (id && (!u || u.kind !== kind || (u.level > level && !view.supplyIdsOf(row).includes(id)))) return notAllowed('Not unlocked yet.');
    // A guest that has earned nothing yet has no row to keep a pick in (I1): what it wears already is
    // fine, anything else waits for its first match.
    if (!row) return (DEFAULT_EQUIPPED[kind] || '') === id ? null : notAllowed('Play a match first to wear that.');
    // Already so: nothing to write, nothing to tell anyone (I2).
    if ((row.equipped[kind] || '') === id) return null;
    if (!takeWrite(row.id)) return TOO_MANY_WRITES;
    const equipped = { ...row.equipped };
    if (id) equipped[kind] = id;
    else delete equipped[kind];
    if (!guard('equip', () => (store.updateProfile(row.id, { equipped }), true), false)) return notAllowed('Your progress cannot be saved right now.');
    profilePush.schedule(row.id, true);
    return null;
  }

  /**
   * Keep a loadout in one of the profile's slots (1, a 2nd at level 5, a 3rd at 15): an account's or
   * a guest's, by its level.
   * @param {Identity|null|undefined} identity @param {number} slot @param {any} loadout (sanitised here)
   * @returns {null|{code: string, message: string}}
   */
  function saveLoadout(identity, slot, loadout) {
    if (!identity) return notAllowed('Your progress cannot be saved right now.');
    const row = writableRow(identity, 'save loadout');
    if (!row && identity.kind === 'account') return notAllowed('Your progress cannot be saved right now.');
    if (!Number.isInteger(slot) || slot < 0 || slot >= loadoutSlotsFor(row ? levelInfo(row.xp).level : 1)) {
      return notAllowed(Number.isInteger(slot) && slot > 0 && slot < LOADOUT_SLOT_LEVELS.length ? `That loadout slot unlocks at level ${LOADOUT_SLOT_LEVELS[slot]}.` : 'No such loadout slot.');
    }
    // A guest that has earned nothing yet has one slot: the kit its browser keeps. Nothing to save.
    if (!row) return null;
    const loadouts = row.loadouts.slice(0, LOADOUT_SLOT_LEVELS.length);
    while (loadouts.length < slot) loadouts.push(sanitizeLoadout(undefined));
    loadouts[slot] = sanitizeLoadout(loadout);
    if (JSON.stringify(loadouts) === JSON.stringify(row.loadouts)) return null;
    if (!takeWrite(row.id)) return TOO_MANY_WRITES;
    if (!guard('save loadout', () => (store.updateProfile(row.id, { loadouts }), true), false)) return notAllowed('Your progress cannot be saved right now.');
    profilePush.schedule(row.id, false);
    return null;
  }

  /**
   * Prestige at level 100 (CONTRACT 6.7 "Prestige"): opt-in, and it only counts. XP (the overflow past
   * level 100 included), stats, equipped and supply grants are untouched, so nothing unlocks or re-locks;
   * the count goes up by one each time. Accounts and guests alike, like equip; a row-less guest is
   * level 1 and refused below 100 like anyone else.
   * @param {Identity|null|undefined} identity
   * @returns {null|{code: string, message: string}}
   */
  function prestige(identity) {
    if (!identity) return notAllowed('Your progress cannot be saved right now.');
    const row = writableRow(identity, 'prestige');
    if (!row && identity.kind === 'account') return notAllowed('Your progress cannot be saved right now.');
    if (!row || levelInfo(row.xp).level < LEVEL_MAX) return notAllowed(`Prestige unlocks at level ${LEVEL_MAX}.`);
    if (!takeWrite(row.id)) return TOO_MANY_WRITES;
    if (!guard('prestige', () => (store.updateProfile(row.id, { prestige: (row.prestige || 0) + 1 }), true), false)) return notAllowed('Your progress cannot be saved right now.');
    profilePush.schedule(row.id, false);
    return null;
  }

  return { equip, saveLoadout, prestige, forgetWrite };
}
