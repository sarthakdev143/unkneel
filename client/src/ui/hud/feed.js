// Killfeed, top right: killer, the weapon's silhouette, a headshot tag, the
// victim. Names are coloured by their relationship to the local player; your own
// name is set off in full ink (hud.css .hud-feed__name.is-self). Joins and departures appear in
// the same list as quiet notes.
// RISE (CONTRACT 6.4) writes words instead of the weapon: "A dropped B" (subtle), "A finished B",
// "B bled out", and "B UNKNEELED" in the Rise gold.

import { EV } from '../../../../shared/events.js';
import { h, textCell, flag, variant } from './util.js';
import { createGlyph, setGlyph, GLYPHS } from './glyphs.js';
import { createList } from './list.js';

const ROWS = 6;
/** With touch the top-right corner is the buttons': three rows fit under them (hudTouch.css, A5). */
const TOUCH_ROWS = 3;
const LIFE_MS = 6500;
const NOTE_MS = 4500;
const TONE = { self: 'is-self', friendly: 'is-friendly', hostile: 'is-hostile' };
/** RISE rows: what the verb says, and the row's own look (hud.css). */
export const FEED_VERBS = Object.freeze({ drop: 'dropped', finish: 'finished', bleed: 'bled out', rise: 'UNKNEELED' });
const KIND_CLASS = { '': '', drop: 'is-drop', finish: 'is-finish', bleed: 'is-finish', rise: 'is-rise' };

export function createFeed(hud) {
  const list = createList({
    parent: hud.fade,
    className: 'hud-feed',
    size: hud.ctx.input?.isTouchEnabled?.() === true ? TOUCH_ROWS : ROWS,
    life: LIFE_MS,
    insert: 'end',
    rowVar: 'var(--hud-feed-row)',
    createItem: () => ({ note: '', kind: '', killer: '', victim: '', cause: 'world', headshot: false, killerTone: '', victimTone: '' }),
    createCells(row) {
      const box = h('div', 'hud-feed__box', row);
      const killer = h('span', 'hud-feed__name', box);
      const glyph = createGlyph('kr7', 'hud-feed__glyph');
      box.append(glyph);
      const head = createGlyph('headshot', 'hud-feed__head');
      box.append(head);
      const verb = h('span', 'hud-feed__verb', box);
      const victim = h('span', 'hud-feed__name', box);
      return {
        glyph,
        setVerb: textCell(verb),
        setKind: variant(box),
        setNoVictim: flag(victim, 'is-hidden'),
        setKiller: textCell(killer),
        setVictim: textCell(victim),
        setKillerTone: variant(killer),
        setVictimTone: variant(victim),
        setNoKiller: flag(killer, 'is-hidden'),
        setHead: flag(head, 'is-on'),
        setNote: flag(box, 'is-note'),
      };
    },
    render(c, item) {
      const note = item.note !== '';
      const kind = note ? '' : item.kind;
      c.setNote(note);
      c.setKind(KIND_CLASS[kind] || '');
      c.setVerb(kind ? FEED_VERBS[kind] : '');
      c.setNoKiller(note || item.killer === '');
      c.setKiller(item.killer);
      c.setKillerTone(item.killerTone);
      c.setNoVictim(!note && item.victim === '');
      c.setVictim(note ? item.note : item.victim);
      c.setVictimTone(note ? '' : item.victimTone);
      c.setHead(!note && !kind && item.headshot);
      setGlyph(c.glyph, item.cause);
    },
  });

  // Payloads are pooled by their producer: copy the fields inside the fill callback, synchronously.
  let pending = null;
  const fillKill = (item) => {
    const p = pending;
    // A death without a killer (fall, kill plane) or by one's own grenade shows the victim alone.
    const solo = !p.killerId || p.killerId === p.victimId;
    item.note = '';
    item.kind = '';
    item.killer = solo ? '' : p.killerName;
    item.victim = p.victimName;
    item.cause = GLYPHS[p.cause] ? p.cause : 'world';
    item.headshot = !!p.headshot && !solo;
    item.killerTone = TONE[p.killerRelation] || '';
    item.victimTone = TONE[p.victimRelation] || '';
    if (p.bleed) {
      // "B bled out": the down timer ran out (the dropper is credited on the scoreboard).
      item.kind = 'bleed';
      item.killer = p.victimName;
      item.killerTone = item.victimTone;
      item.victim = '';
      item.victimTone = '';
    } else if (p.finished && !solo) {
      item.kind = 'finish';
    }
  };
  /** RISE: "A dropped B". */
  const fillDrop = (item) => {
    const p = pending;
    const solo = !p.byId || p.byId === p.playerId;
    item.note = '';
    item.kind = 'drop';
    item.killer = solo ? '' : p.byName;
    item.killerTone = TONE[p.byRelation] || '';
    item.victim = p.name;
    item.victimTone = TONE[p.relation] || '';
    item.cause = GLYPHS[p.cause] ? p.cause : 'world';
    item.headshot = false;
  };
  /** RISE: "B UNKNEELED". */
  const fillRise = (item) => {
    const p = pending;
    item.note = '';
    item.kind = 'rise';
    item.killer = p.name;
    item.killerTone = TONE[p.relation] || '';
    item.victim = '';
    item.victimTone = '';
    item.cause = 'world';
    item.headshot = false;
  };
  let noteText = '';
  const fillNote = (item) => {
    item.note = noteText;
    item.kind = '';
    item.killer = '';
    item.victim = '';
    item.cause = 'world';
    item.headshot = false;
  };
  function note(text) {
    noteText = text;
    list.push(fillNote, hud.now(), NOTE_MS);
  }

  hud.on(EV.KILL, (p) => {
    pending = p;
    list.push(fillKill, hud.now());
    pending = null;
  });
  hud.on(EV.PLAYER_DOWNED, (p) => {
    pending = p;
    list.push(fillDrop, hud.now());
    pending = null;
  });
  hud.on(EV.PLAYER_ROSE, (p) => {
    pending = p;
    list.push(fillRise, hud.now());
    pending = null;
  });
  hud.on(EV.PLAYER_JOINED, (p) => {
    if (hud.isShown()) note(`${p.name} joined`);
  });
  hud.on(EV.PLAYER_LEFT, (p) => {
    if (hud.isShown()) note(`${p.name} left`);
  });

  return {
    update(S) {
      list.update(S.now);
    },
    reset() {
      list.clear();
    },
  };
}
