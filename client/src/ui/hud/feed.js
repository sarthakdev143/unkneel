// Killfeed, top right: killer, the weapon's silhouette, a headshot tag, the
// victim, each line on its own glass row that slides in from the right and
// fades out after 6 s. Names are coloured by their relationship to the local
// player; lines that involve the local player get an amber edge. Joins and
// departures appear in the same list as quiet notes.

import { EV } from '../../../../shared/events.js';
import { h, textCell, flag, variant } from './util.js';
import { createGlyph, setGlyph, GLYPHS } from './glyphs.js';
import { createList } from './list.js';

const ROWS = 6;
const LIFE_MS = 6000;
const NOTE_MS = 4500;
const TONE = { self: 'is-self', friendly: 'is-friendly', hostile: 'is-hostile' };

export function createFeed(hud) {
  const list = createList({
    parent: hud.fade,
    className: 'hud-feed',
    size: ROWS,
    life: LIFE_MS,
    insert: 'end',
    rowVar: 'var(--hud-feed-row)',
    // A new line slides in from the screen edge.
    enter: [{ opacity: 0, transform: 'translate3d(28px,0,0)' }, { opacity: 1, transform: 'translate3d(0,0,0)' }],
    createItem: () => ({ note: '', killer: '', victim: '', cause: 'world', headshot: false, killerTone: '', victimTone: '', own: false }),
    createCells(row) {
      const box = h('div', 'hud-feed__box', row);
      const killer = h('span', 'hud-feed__name', box);
      const glyph = createGlyph('kr7', 'hud-feed__glyph');
      box.append(glyph);
      const head = createGlyph('headshot', 'hud-feed__head');
      box.append(head);
      const victim = h('span', 'hud-feed__name', box);
      return {
        glyph,
        setKiller: textCell(killer),
        setVictim: textCell(victim),
        setKillerTone: variant(killer),
        setVictimTone: variant(victim),
        setNoKiller: flag(killer, 'is-hidden'),
        setHead: flag(head, 'is-on'),
        setOwn: flag(box, 'is-own'),
        setNote: flag(box, 'is-note'),
      };
    },
    render(c, item) {
      const note = item.note !== '';
      c.setNote(note);
      c.setOwn(item.own);
      c.setNoKiller(note || item.killer === '');
      c.setKiller(item.killer);
      c.setKillerTone(item.killerTone);
      c.setVictim(note ? item.note : item.victim);
      c.setVictimTone(note ? '' : item.victimTone);
      c.setHead(!note && item.headshot);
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
    item.killer = solo ? '' : p.killerName;
    item.victim = p.victimName;
    item.cause = GLYPHS[p.cause] ? p.cause : 'world';
    item.headshot = !!p.headshot && !solo;
    item.killerTone = TONE[p.killerRelation] || '';
    item.victimTone = TONE[p.victimRelation] || '';
    item.own = p.victimRelation === 'self' || (!solo && p.killerRelation === 'self');
  };
  let noteText = '';
  const fillNote = (item) => {
    item.note = noteText;
    item.killer = '';
    item.victim = '';
    item.cause = 'world';
    item.headshot = false;
    item.own = false;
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
