// The medal family in the match (CONTRACT 6.4 Medals, 9.11): a chunk of its own, loaded by wiring.js
// with the first match (never on the first screen). It registers the family's ids in the bank, loads
// their files (client/public/audio-medals/, medalFiles.js) after the match has started, and plays them:
// - a kill of yours: ONE stinger, the best of its medals and its life streak step (medalMix.killMedals);
//   one of a higher tier replaces a stinger still sounding, a lower one never cuts it; the music and the
//   ambience held under it (graph.duck), never the gunfight;
// - the announcer: only on a voiced id (the rare medals named for it, FIRST BLOOD, the streak words from
//   5 up), after the stinger's hit; one line at a time, a better one replacing a worse;
// - UNKNEELED: its layer starts on the rise stinger's hit (MEDAL_RISE_LAG on the audio clock: the kill and
//   the rise share a tick), with no duck of its own (the rise holds the world: audio/rise.js), its word
//   after the rise's beat;
// - the barks: positional, short, a player at most once every BARK_GAP; your side hears its own, an enemy
//   only a frag or a reload within BARK_ENEMY_RANGE; bots bark too.
// Until a file is in, a stinger falls back to the synthesised medal stings; a voice line or a bark stays
// silent.

import { EV } from '../../../shared/events.js';
import { MEDAL_FILES } from './medalFiles.js';
import { createSamples } from './samples.js';
import { sliderGain } from './mix.js';
import {
  killMedals, barkHeard, killBarks, barkVoice, reelPlan, MEDAL_RISE_LAG, ANNOUNCE_AFTER, RISE_WORD_AFTER, TIER_RANK, DUCK, BARK_GAP,
} from './medalMix.js';

/** Voice groups of the family (player.js GROUP is 2000+): one stinger, one announcer line at a time. */
export const MEDAL_GROUP = Object.freeze({ STINGER: 3100, ANNOUNCER: 3200, BARK: 3300, REEL: 3400 });
/** The family's categories in the mix (mix.js CATEGORY): stingers and the announcer on the interface bus, barks in the world. */
const CAT = (id) => (id.startsWith('bark:') ? 'bark' : id.startsWith('voice:') ? 'announcer' : 'medal');
/** Loading order once the match has started: the stingers, then the announcer, then the barks. */
export function medalLoadOrder(table = MEDAL_FILES) {
  const ids = Object.keys(table);
  return [...ids.filter((id) => id.startsWith('medal:')), ...ids.filter((id) => id.startsWith('voice:')), ...ids.filter((id) => id.startsWith('bark:'))];
}

/**
 * @param {{
 *   on: (name: string, fn: (p: any) => void) => void,
 *   ctx: any, ac: any, bank: any, player: any, graph: any,
 *   fallback: {skill: any, rare: any, common: any},
 *   now: () => number,
 *   settings: () => Record<string, any>,
 *   samples?: any, fetchImpl?: any, canPlayType?: any, onError?: (err: any) => void,
 * }} deps
 */
export function wireMedals(deps) {
  const { on, ctx, bank, player, graph, now } = deps;
  for (const id of Object.keys(MEDAL_FILES)) bank.register(id, CAT(id));
  const samples = deps.samples || (deps.ac ? createSamples({ ac: deps.ac, bank, table: MEDAL_FILES, base: 'audio-medals/', fetchImpl: deps.fetchImpl, canPlayType: deps.canPlayType, onError: deps.onError }) : null);
  let loading = false;
  /** Start loading once a match is on (and at once if one already is). */
  function load() {
    if (loading || !samples) return;
    loading = true;
    samples.load(medalLoadOrder()).catch(() => {});
  }
  const vol = (key) => sliderGain(deps.settings()?.[key] ?? 0.8);
  const ready = (id) => {
    const rec = bank.get(id);
    return !!rec && rec.sampled;
  };

  // ---------------------------------------------------------------- stingers ----
  let stingRank = 0;
  let stingUntil = 0;
  /** Play the kill's stinger (its best id); a fallback sting until the file is in. Returns whether it played. */
  function stinger(id, tier, delay = 0, exact = false) {
    const t = now();
    const rank = TIER_RANK[tier] || 0;
    if (t < stingUntil && rank < stingRank) return false; // a lower one never cuts what is sounding
    if (t < stingUntil) player.cancelGroup(MEDAL_GROUP.STINGER, 0.08);
    const rec = ready(`medal:${id}`) ? bank.get(`medal:${id}`) : deps.fallback[tier] || null;
    const played = exact ? player.flatExact(rec, 1, 1, delay, MEDAL_GROUP.STINGER) : player.flat(rec, 1, 1, delay, MEDAL_GROUP.STINGER);
    stingRank = rank;
    stingUntil = t + delay + (tier === 'rare' ? 1.6 : tier === 'skill' ? 0.8 : 0.3);
    return played !== -1;
  }

  // --------------------------------------------------------------- announcer ----
  let voiceRank = Infinity;
  let voiceUntil = 0;
  /** The announcer's word for `id`, `delay` from now: one line at a time, a better one replacing a worse. */
  function announce(id, rank, delay) {
    const t = now();
    const rec = bank.get(`voice:${id}`);
    if (!rec || !rec.sampled) return false;
    if (t < voiceUntil && rank >= voiceRank) return false;
    if (t < voiceUntil) player.cancelGroup(MEDAL_GROUP.ANNOUNCER, 0.06);
    player.flatExact(rec, vol('volAnnouncer'), 1, delay, MEDAL_GROUP.ANNOUNCER);
    voiceRank = rank;
    voiceUntil = t + delay + 1.1;
    // the barks give way to the announcer: none starts while it speaks
    barkHushUntil = Math.max(barkHushUntil, voiceUntil);
    graph.duck?.(DUCK.announcer.level, delay + DUCK.announcer.hold);
    return true;
  }

  on(EV.KILL, (ev) => {
    if (ev.killerRelation !== 'self' || ev.victimRelation === 'self') return;
    const k = killMedals(ev.medals | 0, ev.streak | 0);
    if (!k.best) return;
    if (k.unkneeled) {
      // On the rise stinger's hit, on the audio clock; no duck (the rise holds the world), the word after the beat.
      stinger('unkneeled', 'rare', MEDAL_RISE_LAG, true);
      if (k.voice) announce(k.voice, 0, RISE_WORD_AFTER);
      return;
    }
    stinger(k.best, k.tier);
    if (k.tier === 'rare' || k.tier === 'skill') graph.duck?.(DUCK[k.tier].level, DUCK[k.tier].hold);
    if (k.voice) announce(k.voice, 0, ANNOUNCE_AFTER[k.tier] || ANNOUNCE_AFTER.rare);
  });

  // ------------------------------------------------------------------- barks ----
  /** Server-time-free rate limit: the local clock of each player's last bark. */
  const lastBark = new Map();
  let barkHushUntil = 0;
  /** What the barks did this page (tools/bark-rate.mjs): played, by line and by whose; and why others were not. */
  const tally = { barks: {}, by: { self: 0, friendly: 0, hostile: 0 }, hushed: 0, gap: 0, unheard: 0 };
  /** Kills per killer this match (the deterministic "Got one!"). */
  const kills = new Map();
  function where(playerId) {
    const game = ctx.game;
    if (playerId === game?.getLocalId?.()) {
      const v = game.getLocalView?.();
      return v ? { x: v.x, y: v.y, z: v.z, self: true } : null;
    }
    const r = game?.getRemotePlayer?.(playerId);
    return r ? { x: r.x, y: r.y + 1.5, z: r.z, self: false } : null;
  }
  function bark(playerId, line, pos) {
    const t = now();
    if (t < barkHushUntil) return tally.hushed++, false;
    if (t - (lastBark.get(playerId) ?? -Infinity) < BARK_GAP) return tally.gap++, false;
    const game = ctx.game;
    const self = playerId === game?.getLocalId?.();
    const relation = self ? 'self' : game?.isEnemy?.(playerId) ? 'hostile' : 'friendly';
    const p = pos || where(playerId);
    if (!p) return false;
    const L = graph.listenerPos || { x: 0, y: 0, z: 0 };
    const dist = self ? 0 : Math.hypot(p.x - L.x, p.y - L.y, p.z - L.z);
    if (!barkHeard(line, relation, dist)) return tally.unheard++, false;
    const rec = bank.get(`bark:${line}:${barkVoice(playerId)}`);
    if (!rec || !rec.sampled) return false;
    lastBark.set(playerId, t);
    tally.barks[line] = (tally.barks[line] || 0) + 1;
    tally.by[relation]++;
    const g = vol('volVoice');
    if (self) player.flat(rec, g * 0.8, 1, 0, MEDAL_GROUP.BARK, 'foley');
    else player.at(rec, p.x, p.y, p.z, g);
    graph.duck?.(DUCK.bark.level, DUCK.bark.hold);
    return true;
  }
  on(EV.LOCAL_RELOAD, (ev) => {
    if (ev.stage === 'start') bark(ctx.game?.getLocalId?.(), 'reload', null);
  });
  on(EV.REMOTE_RELOAD, (ev) => bark(ev.playerId, 'reload', { x: ev.x, y: ev.y + 1.5, z: ev.z }));
  on(EV.THROW, (ev) => {
    if (ev.kind === 'frag') bark(ev.playerId, 'frag', ev.local ? null : { x: ev.x, y: ev.y, z: ev.z });
  });
  on(EV.PLAYER_DOWNED, (ev) => bark(ev.playerId, 'down', ev.local ? null : { x: ev.x, y: ev.y + 0.9, z: ev.z }));
  on(EV.PLAYER_ROSE, (ev) => bark(ev.playerId, 'rise', null));
  on(EV.KILL, (ev) => {
    if (!ev.killerId || ev.killerId === ev.victimId) return;
    const n = (kills.get(ev.killerId) || 0) + 1;
    kills.set(ev.killerId, n);
    if (killBarks(ev.killerId, n)) bark(ev.killerId, 'kill', null);
  });
  on(EV.MATCH_INCOMING, () => {
    kills.clear();
    lastBark.clear();
    load();
  });
  on(EV.LOCAL_SPAWNED, load);

  // -------------------------------------------------------------------- reel ----
  /**
   * The match report's medal reel (9.12): every medal lands on its own beat; each new one cuts the one
   * before it short (a quick fade), only the last (the rarest) rings out. Nothing is queued: each is on
   * the audio clock, so a busy frame loop cannot drop one.
   * @param {Record<string, number>} medals @returns {number} seconds until the last has landed
   */
  function playReel(medals) {
    const plan = reelPlan(medals);
    player.cancelGroup(MEDAL_GROUP.REEL, 0.05);
    plan.forEach((r, i) => {
      const rec = ready(`medal:${r.id}`) ? bank.get(`medal:${r.id}`) : deps.fallback[r.tier] || null;
      const last = i === plan.length - 1;
      player.flatExact(rec, last ? 1 : 0.8, 1, r.at, MEDAL_GROUP.REEL + (last ? 1 : 0));
    });
    return plan.length ? plan[plan.length - 1].at : 0;
  }
  function stopReel() {
    player.cancelGroup(MEDAL_GROUP.REEL, 0.08);
    player.cancelGroup(MEDAL_GROUP.REEL + 1, 0.15);
  }

  if (ctx.game?.getMatch?.()) load();
  return { load, playReel, stopReel, stinger, announce, bark, samples, stats: () => JSON.parse(JSON.stringify(tally)) };
}
