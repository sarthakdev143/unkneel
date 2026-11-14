// Progression tables both sides read (CONTRACT 5.7): the level curve, the
// catalogue of unlocks by level, the camo tints and the loadout slots. The
// server decides who owns what; the client only shows it. Pure data and math.

/** @typedef {'camo'|'card'|'title'|'badge'|'slot'} UnlockKind */
/** @typedef {{id: string, kind: UnlockKind, level: number, name: string, tint?: number|null}} Unlock */

export const LEVEL_MAX = 100;

/**
 * XP from `level` to the next one: quick at first (about a match per level),
 * then a smooth quadratic climb; 0 at LEVEL_MAX.
 * @param {number} level
 */
export function xpToNext(level) {
  if (!(level >= 1) || level >= LEVEL_MAX) return 0;
  const n = level - 1;
  return 10 * Math.round((800 + 120 * n + 3 * n * n) / 10);
}

const TOTAL = [0, 0];
for (let l = 1; l < LEVEL_MAX; l++) TOTAL.push(TOTAL[l] + xpToNext(l));

/** XP needed to reach `level` from nothing. @param {number} level */
export function totalXpFor(level) {
  const l = Math.max(1, Math.min(LEVEL_MAX, Math.floor(level) || 1));
  return TOTAL[l];
}

/**
 * @param {number} xp total XP
 * @returns {{level: number, into: number, need: number}} into = XP past the level's start, need = xpToNext(level) (0 at the top)
 */
export function levelInfo(xp) {
  const x = Number.isFinite(xp) && xp > 0 ? xp : 0;
  let level = 1;
  while (level < LEVEL_MAX && TOTAL[level + 1] <= x) level++;
  if (level === LEVEL_MAX) return { level, into: 0, need: 0 };
  return { level, into: x - TOTAL[level], need: xpToNext(level) };
}

/** The level each loadout slot opens at: the first at 1, a second at 5, a third at 15. */
export const LOADOUT_SLOT_LEVELS = Object.freeze([1, 5, 15]);

/** Loadout slots a level gives. @param {number} level */
export function loadoutSlotsFor(level) {
  let n = 0;
  for (const at of LOADOUT_SLOT_LEVELS) if (level >= at) n++;
  return Math.max(1, n);
}

const camo = (id, level, name, tint) => ({ id, kind: 'camo', level, name, tint });
const item = (kind) => (id, level, name) => ({ id, kind, level, name });
const card = item('card');
const title = item('title');
const slot = item('slot');
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];

/** @type {ReadonlyArray<Readonly<Unlock>>} in table order: camos, cards, titles, badges, slots */
export const UNLOCKS = Object.freeze([
  camo('stock', 1, 'Stock', null),
  camo('sand', 3, 'Sand', 0xc8b48a),
  camo('olive', 6, 'Olive Drab', 0x7f8a5a),
  camo('slate', 9, 'Slate', 0x6d7a86),
  camo('arctic', 12, 'Arctic', 0xdfe6ea),
  camo('crimson', 18, 'Crimson', 0xa8443c),
  camo('cobalt', 24, 'Cobalt', 0x3f63a8),
  camo('ember', 32, 'Ember', 0xd0773a),
  camo('jade', 40, 'Jade', 0x4f9a7e),
  camo('obsidian', 50, 'Obsidian', 0x2a2b30),
  camo('gilded', 75, 'Gilded', 0xd8b25a),
  camo('apex', 100, 'Apex', 0xf2b84b),
  card('card_basic', 1, 'Field'),
  card('card_grid', 4, 'Grid'),
  card('card_stripes', 8, 'Hazard Stripe'),
  card('card_dusk', 14, 'Dusk'),
  card('card_topo', 20, 'Topo'),
  card('card_carbon', 28, 'Carbon'),
  card('card_aurora', 36, 'Aurora'),
  card('card_blueprint', 45, 'Blueprint'),
  card('card_ember', 60, 'Ember'),
  card('card_gold', 80, 'Gold Leaf'),
  title('t_recruit', 1, 'Recruit'),
  title('t_rifleman', 2, 'Rifleman'),
  title('t_operator', 5, 'Operator'),
  title('t_pointman', 7, 'Pointman'),
  title('t_breacher', 10, 'Breacher'),
  title('t_marksman', 13, 'Marksman'),
  title('t_vanguard', 16, 'Vanguard'),
  title('t_specialist', 22, 'Specialist'),
  title('t_veteran', 26, 'Veteran'),
  title('t_ghost', 30, 'Ghost'),
  title('t_warden', 35, 'Warden'),
  title('t_commander', 42, 'Commander'),
  title('t_legend', 55, 'Legend'),
  title('t_mythic', 70, 'Mythic'),
  title('t_apex', 90, 'Apex'),
  title('t_centurion', 100, 'Centurion'),
  // The badge always shows the level; the tier is its frame.
  ...ROMAN.map((r, i) => ({ id: `badge_${(i + 1) * 10}`, kind: 'badge', level: (i + 1) * 10, name: `Tier ${r}` })),
  slot('slot_2', 5, 'Loadout slot 2'),
  slot('slot_3', 15, 'Loadout slot 3'),
].map((u) => Object.freeze(u)));

/** @type {Readonly<Record<string, Readonly<Unlock>>>} */
export const UNLOCK_BY_ID = Object.freeze(Object.fromEntries(UNLOCKS.map((u) => [u.id, u])));

/** Camo id -> tint (0xRRGGBB) for the weapon models; null = the model's own colours. */
export const CAMO_TINTS = Object.freeze(Object.fromEntries(UNLOCKS.filter((u) => u.kind === 'camo').map((u) => [u.id, u.tint ?? null])));

/**
 * Unlock ids with fromLevel < level <= toLevel, by level, ties in table order.
 * @param {number} fromLevel @param {number} toLevel @returns {string[]}
 */
export function unlocksBetween(fromLevel, toLevel) {
  const out = [];
  for (const u of UNLOCKS) if (u.level > fromLevel && u.level <= toLevel) out.push(u);
  // Array.prototype.sort is stable: equal levels keep table order.
  return out.sort((a, b) => a.level - b.level).map((u) => u.id);
}
