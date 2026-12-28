// The profile view (CONTRACT 6.7): what a stored row looks like to the client
// — level, owned and equipped cosmetics, mastery, challenges, stats, the
// visible skill tier — plus the lobby card and skill the rooms read off a
// socket. Pure shaping over the store's reads: the accounts service owns the
// writes, the sockets and the degraded-mode guarding; this module only reads
// a row (or a row-less guest's virtual one) and shapes it. The match recorder
// reuses a few of the shaping reads (mastery, owned, supply grants).

import { WEAPON_IDS } from '../../shared/weapons.js';
import { levelInfo, UNLOCKS, UNLOCK_BY_ID, loadoutSlotsFor } from '../../shared/progression.js';
import { drawFor, periods, streakBonus } from './rules.js';
import { RATING, skillTier } from './rating.js';

export const DEFAULT_EQUIPPED = Object.freeze({ camo: 'stock', card: 'card_basic', title: '' });

/** The lobby card of a human the store knows nothing about. */
const PLAIN_CARD = Object.freeze({ level: 1, title: '', card: 'card_basic', camo: 'stock', supporter: false, guest: true });

/**
 * What seeds a profile's challenge draw: a guest's id for guests (the same before and after it
 * has a row), the profile id for accounts.
 */
export function seedOf(row) {
  return row.kind === 'guest' && row.guestId ? row.guestId : row.id;
}

/** The challenge ids a profile has stored for one period key (drawFor keeps a day begun under the old draw). */
export function storedIds(stored, key) {
  return stored.filter((x) => x.periodKey === key).map((x) => x.challengeId);
}

function emptyStats() {
  return { matches: 0, wins: 0, kills: 0, deaths: 0, assists: 0, headshots: 0, shots: 0, hits: 0, favWeapon: '' };
}

/**
 * @param {{store: import('./store.js').Store|null, wallNow: () => number}} opts
 */
export function createProfileView({ store, wallNow }) {
  /** Weapon mastery tiers (playbook M7): 50 bronze, 150 silver, 500 gold per gun. */
  function masteryTier(kills) {
    return kills >= 500 ? 3 : kills >= 150 ? 2 : kills >= 50 ? 1 : 0;
  }

  function masteryOf(row) {
    if (!row || row.id <= 0) return [];
    const by = new Map(store.weaponKills(row.id).map((r) => [r.weapon, r.kills]));
    return WEAPON_IDS.filter((id) => by.has(id)).map((id) => ({ weapon: id, kills: by.get(id), tier: masteryTier(by.get(id)) }));
  }

  function supplyIdsOf(row) {
    return row && row.id > 0 ? store.supplyUnlocks(row.id) : [];
  }

  /** Level grants plus supply-drop grants: the one entitlement every surface reads. */
  function ownedIdsOf(row, level) {
    const ids = new Set(UNLOCKS.filter((u) => u.level <= level && (row.id > 0 || DEFAULT_EQUIPPED[u.kind] === u.id)).map((u) => u.id));
    for (const id of supplyIdsOf(row)) ids.add(id);
    return ids;
  }

  /** What a row wears, kept only while its level (or a supply grant) still allows it. */
  function equippedOf(row, level) {
    const supply = new Set(supplyIdsOf(row));
    const pick = (kind, fallback) => {
      const id = row.equipped && row.equipped[kind];
      const u = typeof id === 'string' ? UNLOCK_BY_ID[id] : null;
      return u && u.kind === kind && (u.level <= level || supply.has(id)) ? id : fallback;
    };
    return { camo: pick('camo', 'stock'), card: pick('card', 'card_basic'), title: pick('title', '') };
  }

  function challengeViews(row, now) {
    const p = periods(now);
    const stored = row.id > 0 ? store.getChallenges(row.id, [p.daily.key, p.weekly.key]) : [];
    const out = [];
    for (const [period, info] of /** @type {const} */ ([['daily', p.daily], ['weekly', p.weekly]])) {
      for (const def of drawFor(seedOf(row), info.key, period, storedIds(stored, info.key))) {
        const s = stored.find((x) => x.periodKey === info.key && x.challengeId === def.id);
        out.push({
          id: def.id, period, label: def.label, progress: s ? Math.min(s.progress, def.target) : 0, target: def.target, xp: def.xp, done: !!(s && s.doneAt > 0), endsAt: info.endsAt,
        });
      }
    }
    return out;
  }

  /**
   * The invite link of an account: its code and path, nothing counted (an invite earns nothing).
   * @returns {import('../../shared/types.js').ReferralView|null}
   */
  function referralOf(row) {
    return row.referralCode ? { code: row.referralCode, path: `/r/${row.referralCode}` } : null;
  }

  function statsOf(row) {
    const top = row.id > 0 ? store.weaponKills(row.id)[0] : null;
    return {
      matches: row.matches, wins: row.wins, kills: row.kills, deaths: row.deaths, assists: row.assists, headshots: row.headshots,
      shots: row.shots, hits: row.hits, favWeapon: top && top.kills > 0 ? top.weapon : '',
    };
  }

  /** The view of a profile nobody can save for (no store, a failing store, a vanished row). */
  function degradedView(identity) {
    return {
      kind: identity && identity.kind === 'account' ? 'account' : 'guest', name: '', xp: 0, ...levelInfo(0), prestige: 0, heldXp: 0, equipped: { ...DEFAULT_EQUIPPED },
      owned: [], mastery: [], loadouts: [], loadoutSlots: 1, challenges: [], streak: { days: 0, bonusXp: 0 }, stats: emptyStats(),
      // The visible tier of the (unknowable, degraded) rating: the first band, label only.
      ...skillTier(RATING.START),
      referral: null, supporter: false, degraded: true,
    };
  }

  /** A guest that has no row yet, as a row of defaults (for its view and its challenge draw). */
  function virtualGuestRow(guestId) {
    return {
      id: 0, kind: 'guest', guestId, googleSub: null, email: null, name: '', mergedInto: null, createdAt: wallNow(), xp: 0, heldXp: 0, matches: 0,
      humanMatches: 0, wins: 0, kills: 0, deaths: 0, assists: 0, headshots: 0, shots: 0, hits: 0, lastMatchDay: -1, streakDays: 0, lastLoginDay: -1,
      sessionEpoch: 0, referralCode: null, referredBy: null, leanUntil: 0, supporter: 0, equipped: {}, loadouts: [],
      rating: RATING.START, ratingRd: RATING.START_RD, ratedMatches: 0, ratedDay: -1, weekKey: '', weekXp: 0, prestige: 0,
    };
  }

  /** The ProfileView of a row (a real one, or a row-less guest's virtual one). */
  function buildView(row) {
    const now = wallNow();
    const info = levelInfo(row.xp);
    const account = row.kind === 'account';
    // A guest owns, wears and keeps loadouts by its level as an account does: its row is the server's
    // (keyed by its signed guest token) and so is its XP. Only the invite link is an account's.
    return {
      kind: row.kind, name: row.name, xp: row.xp, level: info.level, into: info.into, need: info.need, prestige: row.prestige || 0, heldXp: row.heldXp,
      equipped: equippedOf(row, info.level),
      // A guest with no row yet (it has earned nothing: I1) has nothing to keep a pick in, so it owns
      // only what it wears; its first match that earns something makes the row.
      owned: [...ownedIdsOf(row, info.level)],
      mastery: masteryOf(row),
      loadouts: row.loadouts || [],
      loadoutSlots: loadoutSlotsFor(info.level),
      challenges: challengeViews(row, now),
      streak: { days: row.streakDays, bonusXp: streakBonus(row.streakDays) },
      // The visible tier label derived from the hidden rating (rating.js skillTier): never the number.
      ...skillTier(row.rating),
      stats: statsOf(row),
      referral: account ? referralOf(row) : null,
      supporter: row.supporter > 0,
      degraded: false,
    };
  }

  /** The lobby card of a row (or of a human the store knows nothing about). */
  function cardOf(row, identity) {
    if (!row) return { ...PLAIN_CARD, guest: !identity || identity.kind !== 'account' };
    const level = levelInfo(row.xp).level;
    const eq = equippedOf(row, level);
    return { level, title: eq.title ? UNLOCK_BY_ID[eq.title].name : '', card: eq.card, camo: eq.camo, supporter: row.supporter > 0, guest: row.kind !== 'account' };
  }

  /** The Skill of a socket from its row (or a row-less guest's start); null when nothing can be known. */
  function skillOf(row, identity, failing) {
    if (row) return { rating: row.rating, rd: row.ratingRd, matches: row.matches };
    if (store && !failing && identity && identity.kind === 'guest' && identity.guestId && !(identity.profileId > 0)) {
      return { rating: RATING.START, rd: RATING.START_RD, matches: 0 };
    }
    return null;
  }

  return { buildView, degradedView, cardOf, skillOf, virtualGuestRow, masteryTier, masteryOf, supplyIdsOf, ownedIdsOf };
}
