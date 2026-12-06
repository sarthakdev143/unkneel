// Killfeed, top right: killer, the weapon's silhouette, a headshot tag, the
// victim. Names are coloured by their relationship to the local player; your own
// name is set off in full ink (hud.css .hud-feed__name.is-self). Joins and departures appear in
// the same list as quiet notes. A row may carry words in place of the weapon (`verb`, its look
// `kind`): RISE's lines, written by its own module (rise.js) through push() and decorate, and MOST WANTED's
// (bounty.js), whose last words (`tail`: "MOST WANTED", "bounty") follow the second name. Your own kill
// (`mine`) carries a brass hairline under its row, drawn in with scaleX as the row comes in, once.
// A kill that earned a rare medal carries its word after the victim, in brass, for everyone (`tag`:
// "SHUTDOWN", "MASSACRE", "UNSTOPPABLE"), written by the medal HUD (medals.js) through addDecorator.

import { EV } from '../../../../shared/events.js';
import { h, textCell, flag, variant, pulse } from './util.js';
import { createGlyph, setGlyph, GLYPHS } from './glyphs.js';
import { createList } from './list.js';

const ROWS = 6;
/** With touch the top-right corner is the buttons': three rows fit under them (hudTouch.css, A5). */
const TOUCH_ROWS = 3;
const LIFE_MS = 6500;
const NOTE_MS = 4500;
const TONE = { self: 'is-self', friendly: 'is-friendly', hostile: 'is-hostile' };

export function createFeed(hud) {
  const list = createList({
    parent: hud.fade,
    className: 'hud-feed',
    size: hud.ctx.input?.isTouchEnabled?.() === true ? TOUCH_ROWS : ROWS,
    life: LIFE_MS,
    insert: 'end',
    rowVar: 'var(--hud-feed-row)',
    createItem: () => ({ note: '', killer: '', victim: '', cause: 'world', headshot: false, killerTone: '', victimTone: '', verb: '', kind: '', tail: '', tag: '', mine: false, drawn: true }),
    createCells(row) {
      const box = h('div', 'hud-feed__box', row);
      const killer = h('span', 'hud-feed__name', box);
      const glyph = createGlyph('kr7', 'hud-feed__glyph');
      box.append(glyph);
      const head = createGlyph('headshot', 'hud-feed__head');
      box.append(head);
      const verb = h('span', 'hud-feed__verb', box);
      const victim = h('span', 'hud-feed__name', box);
      const tail = h('span', 'hud-feed__tail', box);
      const tag = h('span', 'hud-feed__tag', box);
      const line = h('i', 'hud-feed__line', box);
      return {
        draw: pulse(line, [{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], { duration: 320 }),
        setMine: flag(box, 'is-mine'),
        drawFor: null,
        glyph,
        setVerb: textCell(verb),
        setTail: textCell(tail),
        setKind: variant(box),
        setNoVictim: flag(victim, 'is-hidden'),
        setKiller: textCell(killer),
        setVictim: textCell(victim),
        setKillerTone: variant(killer),
        setVictimTone: variant(victim),
        setNoKiller: flag(killer, 'is-hidden'),
        setHead: flag(head, 'is-on'),
        setNote: flag(box, 'is-note'),
        setTag: textCell(tag),
        setTagOn: flag(tag, 'is-on'),
      };
    },
    render(c, item) {
      const note = item.note !== '';
      c.setNote(note);
      c.setNoKiller(note || item.killer === '');
      c.setKiller(item.killer);
      c.setKillerTone(item.killerTone);
      c.setVictim(note ? item.note : item.victim);
      c.setVictimTone(note ? '' : item.victimTone);
      c.setNoVictim(!note && !item.victim);
      c.setVerb(note ? '' : item.verb);
      c.setTail(note ? '' : item.tail);
      c.setKind(note ? '' : item.kind);
      c.setHead(!note && !item.verb && item.headshot);
      c.setTag(note ? '' : item.tag);
      c.setTagOn(!note && item.tag !== '');
      setGlyph(c.glyph, item.cause);
      c.setMine(item.mine);
      // Drawn in once, as the row comes in: a shift moves it to another row already drawn, and a row
      // repainted with another item stops a draw still running in it (no line under another's row).
      if (!item.mine || c.drawFor !== item) {
        c.draw.stop();
        c.drawFor = null;
      }
      if (item.mine && !item.drawn) {
        c.draw.play();
        c.drawFor = item;
      }
      item.drawn = true;
    },
  });

  // Payloads are pooled by their producer: copy the fields inside the fill callback, synchronously.
  let pending = null;
  /** More writers of a kill's row, after `decorate` (RISE's): the medal HUD's tag. */
  const decorators = [];
  const fillKill = (item) => {
    const p = pending;
    // A death without a killer (fall, kill plane) or by one's own grenade: the name, then the cause.
    const solo = !p.killerId || p.killerId === p.victimId;
    item.note = '';
    item.killer = solo ? p.victimName : p.killerName;
    item.victim = solo ? '' : p.victimName;
    item.cause = GLYPHS[p.cause] ? p.cause : 'world';
    item.headshot = !!p.headshot && !solo;
    item.killerTone = TONE[solo ? p.victimRelation : p.killerRelation] || '';
    item.victimTone = TONE[p.victimRelation] || '';
    item.verb = '';
    item.kind = '';
    item.tail = '';
    item.mine = p.killerRelation === 'self' && !solo;
    item.drawn = false;
    item.tag = '';
    if (api.decorate) api.decorate(item, p);
    for (let i = 0; i < decorators.length; i++) decorators[i](item, p);
  };
  let noteText = '';
  const fillNote = (item) => {
    item.note = noteText;
    item.tag = '';
    item.killer = '';
    item.victim = '';
    item.cause = 'world';
    item.headshot = false;
    item.verb = '';
    item.tail = '';
    item.mine = false;
  };
  /** Another module's row: a reused item's tail and tag never carry over into a row that says none. */
  let extFill = null;
  const fillExt = (item) => {
    item.tail = '';
    item.tag = '';
    extFill(item);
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

  const api = {
    update(S) {
      list.update(S.now);
    },
    reset() {
      list.clear();
    },
    /** Another writer of every kill row, after `decorate`: `fn(item, killPayload)` (the medal HUD's tag). */
    addDecorator(fn) {
      decorators.push(fn);
    },
    /** A row of another module's (RISE, MOST WANTED): `fill(item)` writes it, synchronously (its `tail` and `tag` start empty). */
    push(fill) {
      // a pooled row may still hold a kill's tag: another module's row starts without one
      extFill = fill;
      list.push(fillExt, hud.now());
      extFill = null;
    },
    /** @type {((item: any, kill: any) => void)|null} rewrites a kill row (RISE: a finish, a bleed-out) */
    decorate: null,
  };
  return api;
}
