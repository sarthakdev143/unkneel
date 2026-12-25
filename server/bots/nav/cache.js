// One navigation build per map, shared by every match on it and warmed up
// without ever holding the server loop: the work runs in slices of well under
// 2 ms, driven by a timer chain while the process is idle and, where timers
// never fire (a synthetic clock, a loop that never yields), by one slice per
// match tick from the brains' think() calls.

import { NavBuilder } from './build.js';
import { Planner } from './planner.js';

/** Wall time one slice may take. */
export const SLICE_MS = 0.7;
/** Gap between timer-driven slices, so the match loop always gets its turn. */
const SLICE_GAP_MS = 1;
/** Builds kept alive; the oldest is dropped beyond this (a server only ever has a handful of maps). */
const MAX_CACHED = 8;
/**
 * Route planning a map's matches get per tick, in planner work units (about
 * 0.4 microseconds each), and the most one think() call spends of it: the
 * cost of planning does not grow with the number of bots.
 */
const PLAN_UNITS_PER_TICK = 480;
const PLAN_UNITS_PER_CALL = 160;

/**
 * @typedef {Object} NavEntry
 * @property {string} key
 * @property {import('./grid.js').NavGrid} grid
 * @property {NavBuilder|null} builder  null once the grid is ready
 * @property {Planner|null} planner     created when the grid is ready
 * @property {number} lastTick          the match tick that last paid for a slice
 * @property {number} planTick          the match tick the planning allowance below belongs to
 * @property {number} planLeft          planner work units left this tick
 * @property {any} timer
 * @property {boolean} tested           true once a blocking build (buildNavNow) has completed
 *                                      this entry: an untested cached grid may be evicted first
 */

/** @type {Map<string, NavEntry>} */
const CACHE = new Map();

function keyOf(mapDef) {
  return `${mapDef.id}:${mapDef.hash >>> 0}:${mapDef.solids.length}`;
}

function finish(entry) {
  entry.builder = null;
  entry.planner = new Planner(entry.grid);
  if (entry.timer) clearTimeout(entry.timer);
  entry.timer = null;
}

function slice(entry, budgetMs) {
  if (!entry.builder) return true;
  if (entry.builder.step(budgetMs)) finish(entry);
  return !entry.builder;
}

function arm(entry) {
  entry.timer = setTimeout(() => {
    entry.timer = null;
    if (!slice(entry, SLICE_MS)) arm(entry);
  }, SLICE_GAP_MS);
  // Never keep a process (a test run) alive just to finish a warm-up.
  entry.timer.unref?.();
}

/**
 * The navigation entry of a map; starts its warm-up on first use. Costs
 * microseconds: all real work happens in later slices.
 * @param {import('../../../shared/sim/world.js').CollisionWorld} world
 * @param {import('../../../shared/types.js').MapDef} mapDef
 * @returns {NavEntry}
 */
export function ensureNav(world, mapDef) {
  const key = keyOf(mapDef);
  let entry = CACHE.get(key);
  if (entry) return entry;
  const builder = new NavBuilder(world, mapDef);
  entry = { key, grid: builder.grid, builder, planner: null, lastTick: -1, planTick: -1, planLeft: 0, timer: null, tested: false };
  CACHE.set(key, entry);
  if (CACHE.size > MAX_CACHED) {
    // Evict the oldest UNTESTED entry first (a grid only warmed by slices has proven nothing);
    // a tested entry (built to completion by buildNavNow) is kept while any untested one remains.
    let victim = null;
    for (const [k, e] of CACHE) {
      if (k === key) continue;
      if (!e.tested) { victim = k; break; }
    }
    if (victim === null) victim = CACHE.keys().next().value;
    const dropped = CACHE.get(victim);
    if (dropped?.timer) clearTimeout(dropped.timer);
    CACHE.delete(victim);
  }
  arm(entry);
  return entry;
}

/**
 * Called by every brain every tick. While the grid is not ready, the first
 * caller of a tick pays for one build slice; once it is, each caller carries
 * the route planner a little further, within the tick's allowance.
 * @param {NavEntry} entry @param {number} tick the match tick
 */
export function pumpNav(entry, tick) {
  if (entry.builder) {
    if (entry.lastTick === tick) return;
    entry.lastTick = tick;
    slice(entry, SLICE_MS);
    return;
  }
  const planner = entry.planner;
  if (!planner || planner.queue.length === 0) return;
  if (entry.planTick !== tick) {
    entry.planTick = tick;
    entry.planLeft = PLAN_UNITS_PER_TICK;
  }
  if (entry.planLeft <= 0) return;
  const before = planner.stats.units;
  planner.pump(entry.planLeft < PLAN_UNITS_PER_CALL ? entry.planLeft : PLAN_UNITS_PER_CALL);
  entry.planLeft -= planner.stats.units - before;
}

/**
 * Build a map's navigation to completion, blocking. Tests and the dev harness
 * only: the server never calls this.
 * @returns {NavEntry}
 */
export function buildNavNow(world, mapDef) {
  const entry = ensureNav(world, mapDef);
  while (!slice(entry, 50)) {
    // keep slicing
  }
  entry.tested = true;
  return entry;
}

/** Forget every cached build (tests). */
export function clearNavCache() {
  for (const entry of CACHE.values()) if (entry.timer) clearTimeout(entry.timer);
  CACHE.clear();
}
