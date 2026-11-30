// MOST WANTED on the HUD (CONTRACT 6.4 "Bounty", 9.13 "Most wanted"). A chunk of its own: index.js loads it with
// every online match (loadBounty), so nothing of it is on the first screen.
// - The killfeed: "NAME is MOST WANTED" when a player takes the bounty, "BY ended NAME's bounty" when an
//   elimination ends it (the quiet ends, an unpaid death, a leave, being overtaken, the match's end, say nothing).
// - The minimap: every BOUNTY.PING_EVERY seconds of server time (the same instant on every screen) an enemy
//   holder is pinged where it stands (minimap.pingWanted: a brass diamond, a double ring); not while it is on its
//   knees (RISE: the map never leads a hunt to a kneeling player; its marker over the head stays).
// - The holder's own screen: one quiet line under the minimap, "YOU ARE MOST WANTED", whose mark blinks once at
//   each of those pings (it has just been shown on the enemies' maps), while it is alive.
// The marker over the holder's head is the characters' (entities/bountyMarker.js).

import './hudBounty.css';
import { EV } from '../../../../shared/events.js';
import { BOUNTY, PFLAG } from '../../../../shared/constants.js';
import { h, flag, pulse } from './util.js';

/** The holder's own line (the brief's words). */
export const WANTED_LINE = 'You are most wanted';
/** The killfeed's words: "A is MOST WANTED", "B ended A's bounty". */
export const FEED_WORDS = Object.freeze({ is: 'is', wanted: 'MOST WANTED', ended: 'ended', bounty: 'bounty' });
const PING_MS = BOUNTY.PING_EVERY * 1000;
const TONE = { self: 'is-self', friendly: 'is-friendly', hostile: 'is-hostile' };

/** The possessive of a name for the feed ("Brandt's", "Rhys'"). */
export function possessive(name) {
  const n = String(name || '');
  return /s$/i.test(n) ? `${n}'` : `${n}'s`;
}

/**
 * The killfeed rows a `bounty` change writes, in order: the end of one by an elimination, then the new holder;
 * none for a quiet change (an unpaid end, a leave, the match's end; being overtaken writes the new holder only).
 * @param {any} p the EV.BOUNTY payload
 * @returns {Array<{killer: string, killerTone: string, verb: string, victim: string, victimTone: string, tail: string, mine: boolean}>}
 */
export function feedRows(p) {
  const rows = [];
  if (p.prevId && p.byId) {
    rows.push({
      killer: p.byName, killerTone: TONE[p.byRelation] || '', verb: FEED_WORDS.ended, victim: possessive(p.prevName), victimTone: TONE[p.prevRelation] || '',
      tail: FEED_WORDS.bounty, mine: p.byRelation === 'self',
    });
  }
  if (p.playerId && p.playerId !== p.prevId) {
    rows.push({ killer: p.name, killerTone: TONE[p.relation] || '', verb: FEED_WORDS.is, victim: '', victimTone: '', tail: FEED_WORDS.wanted, mine: false });
  }
  return rows;
}

/**
 * @param {any} hud @param {any} feed the killfeed (push) @param {any} minimap the minimap (pingWanted)
 */
export function createBounty(hud, feed, minimap) {
  // ---- the killfeed -------------------------------------------------------------------------------
  /** @type {any} the row being written */
  let row = null;
  const fill = (item) => {
    item.note = '';
    item.killer = row.killer;
    item.killerTone = row.killerTone;
    item.verb = row.verb;
    item.victim = row.victim;
    item.victimTone = row.victimTone;
    item.tail = row.tail;
    item.kind = 'is-bounty';
    item.cause = 'world';
    item.headshot = false;
    item.mine = row.mine;
    item.drawn = false;
  };
  hud.on(EV.BOUNTY, (p) => {
    if (!feed) return;
    for (const r of feedRows(p)) {
      row = r;
      feed.push(fill);
    }
    row = null;
  });

  // ---- the holder's own line ------------------------------------------------------------------------
  const line = h('div', 'hud-wanted', hud.fade);
  line.setAttribute('aria-live', 'polite');
  const mark = h('i', 'hud-wanted__mark', line);
  h('span', 'hud-wanted__text', line, WANTED_LINE);
  const setOn = flag(line, 'is-on');
  // Something else under the minimap (the challenge toast) steps down while the line is up (hudBounty.css).
  const setRoom = flag(hud.fade, 'is-wanted');
  const blink = pulse(mark, [{ opacity: 1 }, { opacity: 0.15, offset: 0.35 }, { opacity: 1 }], { duration: 700, easing: 'linear' });

  /** The server-time slot of the last ping (pings fall on the same instant on every screen). */
  let slot = -1;
  /** The holder those slots are of: a new holder is pinged at once. */
  let pinged = 0;
  let on = false;
  /** Dev (hud.bounty): pings made, and why the last slot made none. */
  const dev = { pings: 0, last: '', at: 0 };
  hud.ctx.debug?.registerCommand?.('hud.bounty', () => ({ holder: pinged, slot, line: on, ...dev }));

  return {
    update(S) {
      const game = S.game;
      const holder = game.getMostWanted?.() || 0;
      const mine = holder !== 0 && holder === S.localId;
      const show = mine && S.alive;
      if (show !== on) {
        on = show;
        setOn(show);
        setRoom(show);
      }
      if (holder !== pinged) {
        pinged = holder;
        slot = -1;
      }
      if (holder === 0) return;
      const now = game.getServerTime?.() || 0;
      const at = Math.floor(now / PING_MS);
      if (at === slot) return;
      const first = slot === -1;
      slot = at;
      dev.at = now;
      if (mine) {
        dev.last = 'mine';
        if (on && !first && !S.view?.downed) blink.play();
        return;
      }
      if (!game.isEnemy?.(holder)) {
        dev.last = 'teammate';
        return;
      }
      const v = game.getRemotePlayer?.(holder);
      // On its knees no ping (its marker stays): RISE's comeback is not a hunt.
      if (!v || !v.alive || (v.flags & PFLAG.DOWNED) !== 0) {
        dev.last = !v ? 'no view' : !v.alive ? 'dead' : 'downed';
        return;
      }
      dev.last = minimap ? 'pinged' : 'no minimap';
      if (minimap) dev.pings++;
      minimap?.pingWanted(holder, v.x, v.z);
    },
    reset() {
      slot = -1;
      pinged = 0;
      on = false;
      setOn(false);
      setRoom(false);
      blink.stop();
    },
    hidden() {
      on = false;
      setOn(false);
      setRoom(false);
    },
  };
}
