// Play of the Match (CONTRACT 7.5 "Play of the Match"): the match's best moment, chosen by every client from the
// same kill stream and kept as it happens, so it can be replayed from its player's eyes before the Debrief. Pure:
// no DOM, no ctx, no bus. Fed every snapshot after the killcam's recorder has it (killcam.js), it
//   - follows each player's chain of takedowns (a kill, or RISE's drop), scores a chain when it closes (POTM, in
//     shared/constants.js: hashed into BUILD_ID) and keeps the best one's frames and events out of the recorder's
//     ring in ONE saved slot (a better moment overwrites it: the memory never grows with the match);
//   - knows whether it saw the whole match (from before LIVE, every snapshot, its kills, drops and rises the same
//     as MatchResult's rows): a client that did not (a late joiner, a reconnect, a chunk that came late) plays none.
// The choice is the stream's best (score, then the earlier tick, then the lower id), tracked apart from the saved
// slot: a slot that does not hold exactly that moment is never played instead of it.

import { POTM, PHASE, SNAPSHOT_EVERY, MULTIKILL_WINDOW, LONGSHOT_DISTANCE, ZONE, MEDAL, TEAM } from '../../../shared/constants.js';
import { causeIndex, heldWeaponFromWire, WEAPON_IDS, WEAPONS } from '../../../shared/weapons.js';
import { createTrack } from './replayRecorder.js';

/** What the replay shows of a moment (client presentation: the choice above never reads these). */
export const POTM_SHOW = Object.freeze({
  /** The chain's first takedown, this long before it (server s)... */
  LEAD_IN: 1.0,
  /** ...but the replay is at least MIN_SPAN and at most MAX_SPAN of server time before the moment (its last takedown). */
  MIN_SPAN: 3.4,
  MAX_SPAN: 4.9,
  /** The live world after the last kill, before the title card. */
  BEAT: 0.4,
  /** The title card: in over TITLE_IN, on screen TITLE at least (the replay's guns and bodies are made under it). */
  TITLE_IN: 0.15,
  TITLE: 0.5,
  /** The longest the card waits for what the replay draws to be ready (then it cuts in anyway). */
  WARM_MAX: 2.0,
  /** Frames drawn under the card after the warm is ready (the warm draw's own frames). */
  WARM_FRAMES: 4,
  /** The moment held at the end; its last OUTRO seconds fade to black. */
  HOLD: 1.6,
  OUTRO: 0.55,
  /**
   * The most wall-clock time it may take, from the match's end to the Debrief: a machine that cannot keep up ends
   * there, never holding the Debrief back longer. The replay's clock is the wall clock's own, so a slow machine plays
   * the moment at the pace it was shot (its picture judders, its timing does not drift) - and the held moment itself
   * is never cut: the kill the player came to see is always seen.
   */
  MAX_WALL: 12,
});

/** Server ms of frames and events kept past the moment (the interpolation margin; KILLCAM.POST_ROLL_MS). */
const POST_ROLL_MS = 250;
/** Frames the saved slot holds: MAX_SPAN + the largest lag (LAG_COMP_MAX_MS 300) + margins, at 30 Hz, and a spare. */
export const POTM_FRAMES = 210;
/** Decoded events the saved slot keeps by reference (the window's ~7 s at a full room's worst, ~370 a second). */
export const POTM_EVENTS = 2600;

const KNIFE = causeIndex('knife');
/** The causes that are guns: a gun kill's cause is the gun's own wire index (CAUSE_IDS holds the guns first). */
const GUN_CAUSES = WEAPON_IDS.length;
const GAP_MS = MULTIKILL_WINDOW * 1000;
const SPAN_MS = POTM.CHAIN_SPAN * 1000;

/** The multi-takedown bonus for a chain of `n`. */
export function multiBonus(n) {
  if (n >= 5) return POTM.FIVE + (n - 5) * POTM.MORE;
  return n === 4 ? POTM.QUAD : n === 3 ? POTM.TRIPLE : n === 2 ? POTM.DOUBLE : 0;
}

/**
 * A chain's points (integers only: every client adds them up alike).
 * @param {ReturnType<typeof newChain>} c
 */
export function scoreChain(c) {
  return (
    POTM.TAKEDOWN * c.n + multiBonus(c.n) + POTM.CLEANUP * c.cleanups + POTM.HEADSHOT * c.headshots + POTM.LONGSHOT * c.longshots +
    POTM.KNIFE * c.knives + POTM.RISE * c.rises + POTM.BOUNTY * c.bounties + (c.clutch ? POTM.CLUTCH : 0) + (c.decider ? POTM.DECIDER : 0) +
    POTM.REVENGE * c.revenges
  );
}

/** Is moment `a` better than `b` (score, then the earlier tick, then the lower id)? */
export function better(a, b) {
  if (!b) return true;
  if (a.score !== b.score) return a.score > b.score;
  if (a.tick !== b.tick) return a.tick < b.tick;
  return a.subject < b.subject;
}

/**
 * The gun in the player's hands at `time` (server ms): the recorder's row for it (its weapon field).
 * -1 when it cannot be read.
 */
function heldWire(rec, id, time) {
  const ring = rec?.ring;
  if (!ring || !(time >= 0)) return -1;
  const i = ring.indexAt(time);
  if (i < 0) return -1;
  const o = ring.rowOf(i, id);
  if (o < 0) return -1;
  const w = ring.rows[o + 7] | 0;
  return w >= 0 ? w : -1;
}

/** The wire index of the gun a cause names (-1 when it is not a gun: the knife, a grenade, a fall). */
function causeWire(cause) {
  return cause >= 0 && cause < GUN_CAUSES ? cause : -1;
}

/** The player's camo now (the room): the gun the replay draws is made in it. */
function camoOf(infoNow, id) {
  const info = infoNow ? infoNow() : null;
  return info?.get(id)?.camo || 'stock';
}

function newChain(subject, time, tick) {
  return {
    subject, first: time, last: time, tick, open: true, n: 0, drops: 0, kills: 0, cleanups: 0, headshots: 0, longshots: 0, knives: 0, rises: 0,
    bounties: 0, revenges: 0, clutch: false, decider: false, lag: 0, cause: -1, dist: 0, hp: 0, score: 0,
    /** The last takedown's victim (held in its last living pose through the replay's hold). */
    victim: 0,
    /** @type {number[]} the enemies taken down (a handful: an array, never a Set per chain) */
    victims: [],
    /** @type {number[]} the guns the subject held at its takedowns (wire indices: its gun can change between them) */
    guns: [],
    /** @type {number[]} the guns of those whose rig has been made already */
    made: [],
  };
}

/**
 * The words of a moment for its title card and plate (the HUD's): the multi or the one thing it is, the rest that
 * made it, the weapon of its last takedown. Up to three parts.
 * @param {any} c a chain (saved) @param {(cause: number) => string} weaponWords
 * @returns {string[]}
 */
export function momentWords(c, weaponWords) {
  const parts = [];
  if (c.n >= 2) {
    const noun = c.drops > 0 ? 'takedown' : 'kill';
    const multi = c.n === 2 ? 'Double' : c.n === 3 ? 'Triple' : c.n === 4 ? 'Quad' : '';
    parts.push(multi ? `${multi} ${noun}` : `${c.n} ${noun}s`);
  }
  if (c.rises > 0) parts.push('Risen');
  if (c.bounties > 0) parts.push('Bounty ended');
  if (c.decider) parts.push('Match winner');
  if (c.longshots > 0) parts.push(`Longshot ${Math.round(c.dist)} m`);
  if (c.clutch) parts.push(`${c.hp} HP left`);
  if (c.n < 2 && c.headshots > 0) parts.push('Headshot');
  const out = parts.slice(0, 2);
  const weapon = c.cause >= 0 ? weaponWords(c.cause) : '';
  if (weapon) out.push(weapon);
  return out;
}

/**
 * The tracker. `observe(snap, rec, infoNow)` after the recorder recorded `snap`; `finish(result)` at the match's
 * end (MatchResult) returns the moment to play, or none and why.
 * @param {{frames?: number, events?: number, prepare?: (id: string, camo: string) => void}} [opts] `prepare` makes
 *   the gun a replay subject will draw (the viewmodel's rig): it is called as the moment happens, never in the
 *   replay, so the card's lead finds the gun ready.
 */
export function createPotmTracker({ frames = POTM_FRAMES, events: eventCap = POTM_EVENTS, prepare = null } = {}) {
  /** The one saved slot: a better moment overwrites it. */
  const slot = {
    track: createTrack(frames),
    /** @type {any[]} */
    events: [],
    /** @type {any} the chain it holds (a copy), or null */
    chain: null,
    /** Who was who when it was saved (name, team, camo: the star may have left by the end). @type {Map<number, any>} */
    info: new Map(),
    from: 0,
    to: 0,
  };
  /** @type {Map<number, ReturnType<typeof newChain>>} each player's open chain */
  const open = new Map();
  /** The best moment of the stream ({score, tick, subject}), apart from what the slot holds. */
  let best = null;
  /** The tally MatchResult's rows are checked against: kills, drops and rises per player. */
  const kills = new Map();
  const drops = new Map();
  const rises = new Map();
  /** Players dead now (a takedown by a dead hand, a frag after its thrower died, makes no moment). */
  const dead = new Set();
  /** RISE: who dropped each downed player. */
  const downedBy = new Map();
  let lastHit = null;
  let lastFinish = null;
  /** The last `kill` of the stream: a takedown? whose chain? (the deciding kill's bonus) */
  let lastKill = null;
  let sawStart = false;
  let gap = false;
  let lastTick = -1;
  let lastTime = -Infinity;
  let snaps = 0;
  const stats = { chains: 0, saves: 0, dropped: 0 };

  function reset() {
    open.clear();
    best = null;
    kills.clear();
    drops.clear();
    rises.clear();
    dead.clear();
    downedBy.clear();
    lastHit = null;
    lastFinish = null;
    lastKill = null;
    sawStart = false;
    gap = false;
    lastTick = -1;
    lastTime = -Infinity;
    snaps = 0;
    slot.chain = null;
    slot.events.length = 0;
    slot.info.clear();
    slot.track.clear();
    stats.chains = 0;
    stats.saves = 0;
    stats.dropped = 0;
  }

  const bump = (map, id) => map.set(id, (map.get(id) || 0) + 1);

  /** The window a chain replays (server ms): [from, moment]. */
  function windowOf(c) {
    const moment = c.last;
    const S = POTM_SHOW;
    const from = Math.min(moment - S.MIN_SPAN * 1000, Math.max(moment - S.MAX_SPAN * 1000, c.first - S.LEAD_IN * 1000));
    return { from, moment };
  }

  /** Could this chain still hold the best slot? Its points so far against the best closed chain's. */
  function candidate(c) {
    if (!best) return true;
    return scoreChain(c) >= best.score;
  }

  /** A chain is over: scored, and saved when it is the best yet. */
  function close(c, rec, infoNow) {
    if (!c.open) return;
    c.open = false;
    open.delete(c.subject);
    if (c.n === 0 && c.cleanups === 0) return;
    stats.chains++;
    c.score = scoreChain(c);
    const key = { score: c.score, tick: c.tick, subject: c.subject };
    if (!better(key, best)) return;
    best = key;
    save(c, rec, infoNow);
  }

  /** Copy the chain's window out of the recorder's ring into the slot (it is the best so far). */
  function save(c, rec, infoNow) {
    const { from, moment } = windowOf(c);
    const lag = c.lag;
    slot.chain = { ...c, victims: c.victims.slice() };
    slot.from = from;
    slot.to = moment;
    slot.track.copyFrom(rec.ring, from - lag - 100, moment + POST_ROLL_MS);
    rec.eventsBetween(from - lag - 400, moment + POST_ROLL_MS, slot.events);
    if (slot.events.length > eventCap) {
      // The newest kept (nearest the moment): a burst at the window's start goes first.
      stats.dropped += slot.events.length - eventCap;
      slot.events.splice(0, slot.events.length - eventCap);
    }
    slot.info.clear();
    const info = infoNow ? infoNow() : null;
    if (info) for (const [id, v] of info) slot.info.set(id, v);
    stats.saves++;
  }

  /**
   * A takedown (or a cleanup) by `subject` of `victim` at `ev` (its time, tick).
   * @returns {any} the chain it went into
   */
  function takedown(subject, victim, ev, o, rec, infoNow) {
    let c = open.get(subject);
    if (c && (ev.time - c.last > GAP_MS || ev.time - c.first > SPAN_MS)) {
      close(c, rec, infoNow);
      c = null;
    }
    if (!c) {
      c = newChain(subject, ev.time, ev.tick | 0);
      open.set(subject, c);
    }
    c.last = ev.time;
    c.tick = ev.tick | 0;
    c.lag = Math.max(0, ev.lag | 0);
    c.cause = o.cause;
    c.victim = victim;
    if (o.cleanup) {
      c.cleanups++;
      return c;
    }
    // Each enemy once: RISE's drop and its finish by the same hand are one takedown.
    if (c.victims.includes(victim)) return c;
    c.victims.push(victim);
    c.n++;
    if (o.drop) c.drops++;
    else c.kills++;
    if (o.headshot) c.headshots++;
    if (o.dist >= LONGSHOT_DISTANCE) {
      c.longshots++;
      if (o.dist > c.dist) c.dist = o.dist;
    }
    if (o.cause === KNIFE) c.knives++;
    if (o.revenge) c.revenges++;
    if (o.hp > 0 && o.hp <= POTM.CLUTCH_HP && !c.clutch) {
      c.clutch = true;
      c.hp = o.hp;
    }
    // The gun the subject held at this takedown: its rig is made during the match (the viewmodel), so
    // the card's lead finds it ready and nothing is compiled inside the replay.
    const wire = heldWire(rec, subject, ev.time);
    const gun = wire >= 0 ? wire : causeWire(o.cause);
    if (gun >= 0 && !c.guns.includes(gun)) c.guns.push(gun);
    // A chain that could still hold the slot: its points so far against the best closed chain's.
    if (candidate(c)) {
      const camo = camoOf(infoNow, subject);
      for (const g of c.guns) {
        if (c.made.includes(g)) continue;
        c.made.push(g);
        const id = heldWeaponFromWire(g);
        if (!WEAPONS[id]) continue;
        try {
          prepare?.(id, camo);
        } catch {
          // Best effort: the preparation never breaks the match (the caller says what went wrong).
        }
      }
    }
    return c;
  }

  /**
   * One snapshot, after the recorder recorded it.
   * @param {any} snap decoded Snapshot (tick, time, phase, events)
   * @param {any} rec the killcam's recorder (ring, eventsBetween)
   * @param {() => Map<number, any>} [infoNow] who is who now (the room): kept with a saved moment
   */
  function observe(snap, rec, infoNow) {
    // A time that does not increase is a new timeline (another match on the same socket): start over.
    if (snaps > 0 && snap.time <= lastTime) reset();
    if (snaps === 0) sawStart = snap.phase !== undefined && snap.phase < PHASE.LIVE;
    else if (snap.tick - lastTick > SNAPSHOT_EVERY || snap.tick <= lastTick) gap = true;
    snaps++;
    lastTick = snap.tick;
    lastTime = snap.time;
    // Chains whose window has passed close first (by the stream's own time: never the frame's).
    for (const c of open.values()) if (snap.time - c.last > GAP_MS) close(c, rec, infoNow);
    lastHit = null;
    lastFinish = null;
    const list = snap.events;
    for (let i = 0; i < list.length; i++) handle(list[i], rec, infoNow);
  }

  /** The scorer's table, by event type (MOST WANTED's `bounty` is one more entry: no other change). */
  const HANDLERS = {
    spawn(ev) {
      dead.delete(ev.id);
      downedBy.delete(ev.id);
    },
    hit(ev) {
      lastHit = ev;
    },
    down(ev, rec, infoNow) {
      const by = ev.by;
      if (by && by !== ev.id) bump(drops, by);
      downedBy.set(ev.id, by);
      if (!by || by === ev.id || dead.has(by)) return;
      const h = lastHit && lastHit.victim === ev.id && lastHit.attacker === by ? lastHit : null;
      const dist = h ? Math.hypot(h.x - h.sx, h.y - h.sy, h.z - h.sz) : 0;
      takedown(by, ev.id, ev, { drop: true, headshot: !!h && h.zone === ZONE.HEAD, dist, cause: ev.cause, hp: 0, revenge: false }, rec, infoNow);
    },
    finish(ev) {
      lastFinish = ev;
    },
    kill(ev, rec, infoNow) {
      const killer = ev.killer;
      const victim = ev.victim;
      const credited = !!killer && killer !== victim;
      if (credited) bump(kills, killer);
      const fin = lastFinish && lastFinish.id === victim ? lastFinish : null;
      const dropper = downedBy.get(victim) || 0;
      let chain = null;
      // A takedown by a living hand: never a bleed-out's credit, nor a kill scored after its killer died.
      if (credited && !(fin && fin.bleed) && ev.streak > 0 && !dead.has(killer)) {
        const cleanup = !!fin && dropper !== 0 && dropper !== killer && dropper !== victim;
        chain = takedown(killer, victim, ev, {
          drop: false, cleanup, headshot: !!ev.headshot, dist: ev.dist || 0, cause: ev.cause, hp: ev.killerHp | 0, revenge: (ev.medals & MEDAL.REVENGE) !== 0,
        }, rec, infoNow);
      }
      lastKill = { killer, chain };
      dead.add(victim);
      downedBy.delete(victim);
      // Its own chain is over with it.
      const own = open.get(victim);
      if (own) close(own, rec, infoNow);
    },
    rise(ev) {
      bump(rises, ev.id);
      const c = open.get(ev.id);
      if (c) c.rises++;
    },
    bounty(ev) {
      if (!ev.by || !ev.prev || ev.by === ev.prev) return;
      const c = open.get(ev.by);
      if (c) c.bounties++;
    },
  };

  function handle(ev, rec, infoNow) {
    const fn = HANDLERS[ev.type];
    if (fn) fn(ev, rec, infoNow);
  }

  /** Is `id` on the side that won (MatchResult)? */
  function won(id, result) {
    if (!result || result.draw) return false;
    if (result.winnerId) return id === result.winnerId;
    const row = (result.rows || []).find((r) => r.id === id);
    return !!row && result.winnerTeam !== TEAM.NONE && row.team === result.winnerTeam;
  }

  /** Did this client see exactly what the server counted (its rows' kills, drops and rises)? */
  function reconciles(result) {
    for (const r of result?.rows || []) {
      if ((kills.get(r.id) || 0) !== (r.kills | 0)) return false;
      if (Number.isFinite(r.drops) && (drops.get(r.id) || 0) !== r.drops) return false;
      if (Number.isFinite(r.rises) && (rises.get(r.id) || 0) !== r.rises) return false;
    }
    return true;
  }

  /**
   * The match is over (MatchResult): every open chain closes (the deciding kill's bonus first), and the moment to
   * play is chosen. The same on every client that saw the whole match.
   * @param {any} result MatchResult
   * @returns {{pick: typeof slot | null, reason: string}} reason: 'potm', 'incomplete' (not the whole match), 'mismatch'
   *   (its tally is not the server's), 'none' (no takedown), 'missing' (the best moment's frames are not held)
   */
  function finish(result, rec, infoNow) {
    // The deciding kill: where kills are the score (Kill Confirmed's is its confirms: no kill decides it).
    const killsScore = result?.mode !== 'killconfirmed';
    if (killsScore && result?.reason === 'score' && lastKill && lastKill.chain && lastKill.chain.open && won(lastKill.killer, result)) lastKill.chain.decider = true;
    for (const c of [...open.values()]) close(c, rec, infoNow);
    if (!sawStart || gap) return { pick: null, reason: 'incomplete' };
    if (!reconciles(result)) return { pick: null, reason: 'mismatch' };
    if (!best) return { pick: null, reason: 'none' };
    const c = slot.chain;
    // The slot must hold exactly the best moment, from its window's start (a ring that lost its frames saved less).
    const held = !!c && c.score === best.score && c.tick === best.tick && c.subject === best.subject;
    if (!held || slot.track.size < 2 || slot.track.oldest() > slot.from) return { pick: null, reason: 'missing' };
    return { pick: slot, reason: 'potm' };
  }

  return {
    observe,
    finish,
    reset,
    stats,
    slot,
    windowOf,
    /** The stream's best so far ({score, tick, subject}), or null. */
    getBest: () => best,
    /** Did it see the match from before LIVE with no snapshot missing? */
    complete: () => sawStart && !gap,
    /** Bytes of typed arrays it holds (the saved slot's track: fixed, whatever the match's length). */
    bytes() {
      const t = slot.track;
      return t.times.byteLength + t.counts.byteLength + t.rows.byteLength + t.pcounts.byteLength + t.projs.byteLength;
    },
  };
}
