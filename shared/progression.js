// Progression tables both sides read (CONTRACT 5.7): the level curve, the
// catalogue of unlocks by level, the camo tints and the loadout slots. The
// server decides who owns what; the client only shows it. Pure data and math.

/** @typedef {'camo'|'card'|'title'|'badge'|'slot'} UnlockKind */
/**
 * @typedef {{id: string, kind: UnlockKind, level: number, name: string, tint?: number|null, pattern?: string|null, palette?: ReadonlyArray<number>|null}} Unlock
 *   a camo carries `pattern` (CAMO_PATTERN_KINDS), `palette` (2-4 sRGB colours) and `tint` (their mean); stock's are null
 */

export const LEVEL_MAX = 100;

/**
 * XP from `level` to the next one: quick at first (about a match per level), then a steady climb
 * flattened by (1 + n/15), so the late levels are a grind that ends: `totalXpFor(LEVEL_MAX)` is
 * 319,660, about 200 typical counted matches (1,600 XP: a kill, the win, the completion and the
 * first of the day). 0 at LEVEL_MAX.
 * @param {number} level
 */
export function xpToNext(level) {
  if (!(level >= 1) || level >= LEVEL_MAX) return 0;
  const n = level - 1;
  return 10 * Math.round((800 + 120 * n + 3 * n * n) / (1 + n / 15) / 10);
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

/**
 * The daily set bonus (CONTRACT 6.7): all three of the day's challenges done pays this once, in the
 * match that finishes the set. The server pays it (server/accounts/rules.js XP.DAILY_SET); the
 * client only names it (Home, Challenges).
 */
export const DAILY_SET_XP = 1000;

/** The level each loadout slot opens at: the first at 1, a second at 5, a third at 15. */
export const LOADOUT_SLOT_LEVELS = Object.freeze([1, 5, 15]);

/** Loadout slots a level gives. @param {number} level */
export function loadoutSlotsFor(level) {
  let n = 0;
  for (const at of LOADOUT_SLOT_LEVELS) if (level >= at) n++;
  return Math.max(1, n);
}

/**
 * The pattern kinds a camo is drawn in (the weapon finish shader, client/src/materials/camo.js),
 * in the shader's order (kind 1..5):
 *   woodland  organic blotches, the darkest colour in thin branch-like shapes
 *   digital   the same kind of blotches built of square pixels
 *   tiger     long tapered brush strokes along the barrel
 *   splinter  angular shards, cut by straight planes
 *   metal     a premium solid: polished metal in the first colour, a soft flow of the second, veins of the third
 */
export const CAMO_PATTERN_KINDS = Object.freeze(['woodland', 'digital', 'tiger', 'splinter', 'metal']);

/**
 * How much of a gun each palette slot covers, per kind (4 slots in palette order; a palette shorter
 * than 4 repeats its last colour, which takes the remaining slots). Measured on the shader's own
 * output by /dev/camoCover.html (re-run it after changing a pattern); the mean colour a camo fades
 * to at range is weighted by it, so the fade shows no shift of colour.
 * @type {Readonly<Record<string, Readonly<{cover: ReadonlyArray<number>}>>>}
 */
export const CAMO_PATTERNS = Object.freeze({
  woodland: Object.freeze({ cover: Object.freeze([0.363, 0.267, 0.233, 0.137]) }),
  digital: Object.freeze({ cover: Object.freeze([0.353, 0.27, 0.236, 0.141]) }),
  tiger: Object.freeze({ cover: Object.freeze([0.42, 0.255, 0.212, 0.113]) }),
  splinter: Object.freeze({ cover: Object.freeze([0.338, 0.272, 0.225, 0.165]) }),
  metal: Object.freeze({ cover: Object.freeze([0.585, 0.356, 0.059, 0]) }),
});
/**
 * The pattern source the cover above was measured on: the FNV-1a hash of CAMO_FRAG_PARS
 * (client/src/materials/camo.js). A test fails when the shader changes and this does not: re-run
 * /dev/camoCover.html (it prints both), update the cover, then this.
 */
export const CAMO_COVER_SHADER = '2d29b70a';

/**
 * No painted camo colour is lighter than this (its brightest channel, 0..1): a white camo would
 * blow out in the sun.
 */
export const CAMO_MAX_VALUE = 0.75;
/** A metal camo's colours are its reflectance (a metal has no diffuse colour to blow out): gold may be bright. */
export const CAMO_METAL_MAX = 0.95;

const toLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toSrgb = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);

/**
 * The colour a camo averages to: its palette weighted by the kind's cover, taken in linear light (the
 * way the eye sees a distant gun). Third-person guns fade to it at range; it is also CAMO_TINTS.
 * @param {string} pattern a CAMO_PATTERN_KINDS id @param {ReadonlyArray<number>} palette sRGB 0xRRGGBB
 * @returns {number} sRGB 0xRRGGBB
 */
export function camoMean(pattern, palette) {
  const cover = (CAMO_PATTERNS[pattern] || CAMO_PATTERNS.woodland).cover;
  const sum = [0, 0, 0];
  cover.forEach((w, i) => {
    const hex = palette[Math.min(i, palette.length - 1)];
    [16, 8, 0].forEach((s, k) => (sum[k] += w * toLinear(((hex >> s) & 255) / 255)));
  });
  return sum.reduce((hex, v) => (hex << 8) | Math.round(Math.min(1, Math.max(0, toSrgb(v))) * 255), 0);
}

/** A camo: its pattern kind and 2-4 sRGB colours, and the mean colour (`tint`) they average to. Stock has none. */
const camo = (id, level, name, pattern, palette) => ({
  id, kind: 'camo', level, name,
  tint: pattern ? camoMean(pattern, palette) : null,
  pattern: pattern || null,
  palette: palette ? Object.freeze([...palette]) : null,
});
const item = (kind) => (id, level, name) => ({ id, kind, level, name });
const card = item('card');
const title = item('title');
const slot = item('slot');
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];

/** @type {ReadonlyArray<Readonly<Unlock>>} in table order: camos, cards, titles, badges, slots */
export const UNLOCKS = Object.freeze([
  camo('stock', 1, 'Stock', null, null),
  camo('sand', 3, 'Sand', 'woodland', [0xb59d72, 0x8e7550, 0x6a5539, 0x3b3126]),
  camo('olive', 6, 'Olive Drab', 'woodland', [0x767a4e, 0x4a5a33, 0x5c4630, 0x1f201b]),
  camo('slate', 9, 'Slate', 'splinter', [0x6f7c88, 0x4b5660, 0x99a2aa, 0x262b31]),
  camo('arctic', 12, 'Arctic', 'digital', [0xb6bdbf, 0x8e98a0, 0x64707a, 0x384149]),
  camo('crimson', 18, 'Crimson', 'splinter', [0x8e2b25, 0x561b19, 0x2b2c30, 0x8f8a84]),
  camo('cobalt', 24, 'Cobalt', 'digital', [0x3f63a8, 0x27427c, 0x7290bb, 0x151c2b]),
  camo('ember', 32, 'Ember', 'tiger', [0xbf7438, 0x8a3e1d, 0x191411]),
  camo('jade', 40, 'Jade', 'tiger', [0x5c9f85, 0x2f6654, 0x101a16]),
  camo('obsidian', 50, 'Obsidian', 'metal', [0x131418, 0x24222d, 0x6b6589]),
  camo('gilded', 75, 'Gilded', 'metal', [0xe6bc62, 0xc89a48, 0xb8893a]),
  camo('apex', 100, 'Apex', 'metal', [0x141317, 0x232129, 0xf2b84b]),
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
  title('t_warden', 35, 'Sentinel'),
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

/** Camo id -> its mean colour (0xRRGGBB, `camoMean`); null = the model's own colours (stock). */
export const CAMO_TINTS = Object.freeze(Object.fromEntries(UNLOCKS.filter((u) => u.kind === 'camo').map((u) => [u.id, u.tint ?? null])));

/**
 * One camo per pattern kind (the first of each in table order). The weapon shader compiles one
 * program per kind (and three one per mesh kind, plain or skinned), shared by every camo of it:
 * weaponModels.buildCamoWarmup draws these on both mesh kinds, and the view and the characters
 * compile that at their init, so a camo equipped or seen mid-match compiles nothing.
 */
export const CAMO_WARMUP = Object.freeze(CAMO_PATTERN_KINDS.map((kind) => UNLOCKS.find((u) => u.kind === 'camo' && u.pattern === kind).id));

/**
 * The camo an id names, when it draws a pattern: its Unlock (`pattern`, `palette`, `tint`); null for
 * stock, an unknown id or another kind of unlock (the model's own finishes).
 * @param {string|null|undefined} id @returns {Readonly<Unlock>|null}
 */
export function camoSpec(id) {
  const u = typeof id === 'string' && Object.hasOwn(UNLOCK_BY_ID, id) ? UNLOCK_BY_ID[id] : null;
  return u && u.kind === 'camo' && u.pattern ? u : null;
}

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
