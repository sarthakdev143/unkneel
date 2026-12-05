// The unlock reveal (CONTRACT 9.12, progression 2026-11-29): when a match's levels unlock something,
// the Debrief shows it, in the column where the one unlock line stood, as the reward it is: the
// picture of the thing itself, "UNLOCKED" over its name and its kind ("Camo · +1 more"), and one button
// that puts it to use for the next match: EQUIP (a camo, a player card, a title: UI_EQUIP, one press),
// SET UP for a loadout slot (opens Loadout), nothing for a badge (the level shows it). A camo is drawn
// on the gun the player uses: the engine's render of that weapon (art/arsenal/<id>.webp) under the
// finish the engine bakes (art/arsenal/finish-<id>.webp), masked to the gun and shaded by it.
//
// A chunk of its own: the Debrief import()s it when a progress unlocks something (its one unlock line
// stands meanwhile, and stays should the chunk not come). EQUIP says EQUIPPING while the request is out
// and EQUIPPED only once a PROFILE wears it; a refusal (NET_ERROR) or no answer in REVEAL_EQUIP_MS gives
// the button back, with "Couldn't equip. Try again." for a refusal. Nothing is automatic, nothing
// waits on it: PLAY AGAIN works throughout.

import './reveal.css';
import { EV } from '../../../../shared/events.js';
import { ERR } from '../../../../shared/constants.js';
import { UNLOCK_BY_ID } from '../../../../shared/progression.js';
import { sanitizeLoadout } from '../../../../shared/loadouts.js';
import { h, setText, setClass, focusEl } from './dom.js';
import { uiIcon } from './phosphor.js';
import { levelBadge } from './progressKit.js';
import { formatXp } from './model.js';

/** An EQUIP the server has not answered in this long gives the button back. */
export const REVEAL_EQUIP_MS = 5000;
/** The refusals of an equip (6.7 `equip`): the button comes back, saying so. */
const REFUSED = new Set([ERR.NOT_ALLOWED, ERR.RATE_LIMIT]);
/** Which unlock leads: the picture worth seeing first (as Home's next unlock and the level stamp). */
const ORDER = { camo: 0, card: 1, slot: 2, title: 3, badge: 4 };
const KIND = { camo: 'Camo', card: 'Player card', title: 'Title', slot: 'Loadout', badge: 'Badge' };
const EQUIPPABLE = new Set(['camo', 'card', 'title']);

/**
 * The unlock the reveal shows among a match's, and how many more came with it.
 * @param {string[]|null|undefined} ids progress.unlocked
 * @returns {{unlock: import('../../../../shared/progression.js').Unlock, more: number}|null}
 */
export function revealPick(ids) {
  const list = (ids || []).filter((id) => Object.hasOwn(UNLOCK_BY_ID, id)).map((id) => UNLOCK_BY_ID[id]);
  if (!list.length) return null;
  const lead = list.slice().sort((a, b) => (ORDER[a.kind] ?? 9) - (ORDER[b.kind] ?? 9) || a.level - b.level)[0];
  return { unlock: lead, more: list.length - 1 };
}

/**
 * The Debrief's one "daily done" line (progression): the match finished the daily set ("Daily set complete ·
 * +1,000 XP"), else a challenge ("Daily done · Win 2 matches · +800 XP", a daily before a weekly, "+N more"
 * for the rest); '' for none. A win or a match played never ticks live, so this is where they are said.
 * @param {any} progress
 */
export function dailyDoneLine(progress) {
  if (!progress) return '';
  const set = (progress.lines || []).find((l) => l.key === 'dailySet');
  if (set) return `Daily set complete · +${formatXp(set.xp)} XP`;
  const done = (progress.challenges || []).filter((c) => c.done && c.before < c.target);
  if (!done.length) return '';
  const c = done.find((x) => x.period === 'daily') || done[0];
  const more = done.length - 1;
  return `${c.period === 'weekly' ? 'Weekly' : 'Daily'} done · ${c.label} · +${formatXp(c.xp)} XP${more > 0 ? ` +${more} more` : ''}`;
}

/** What the reveal's button does: 'equip' (camo, card, title), 'loadout' (a slot: set it up), '' (a badge). */
export function revealAction(unlock) {
  if (!unlock) return '';
  if (EQUIPPABLE.has(unlock.kind)) return 'equip';
  return unlock.kind === 'slot' ? 'loadout' : '';
}

/** The kind's word over the name: "Camo", "Player card", "Title", "Loadout", "Badge". */
export function revealKind(unlock) {
  return (unlock && KIND[unlock.kind]) || '';
}

/**
 * @param {{ctx: any, openPanel: (panel: string) => void, sound?: (id: string) => void, base?: string, now?: () => number}} opts
 */
export function createUnlockReveal({ ctx, openPanel, base = './', now = () => performance.now() }) {
  const art = h('div.sh-rv__art', { 'aria-hidden': 'true' });
  const sweep = h('i.sh-rv__sweep', { 'aria-hidden': 'true' });
  const kicker = h('span.sh-rv__kicker');
  const name = h('span.sh-rv__name');
  const more = h('span.sh-rv__more');
  const note = h('span.sh-rv__note', { role: 'status' });
  note.hidden = true;
  const label = h('span.sh-rv__label');
  const button = h('button.sh-rv__equip', { type: 'button', data: { sound: 'confirm' } }, [label]);
  button.addEventListener('click', () => press());
  // The pointer moves the focus with it, as on the Debrief's other buttons (one selection for the mouse, the keys and a pad).
  button.addEventListener('pointermove', () => {
    if (!button.disabled && document.activeElement !== button) focusEl(button);
  });
  const el = h('section.sh-rv', { 'aria-label': 'Unlocked' }, [
    h('div.sh-rv__pic', null, [art, sweep]),
    h('div.sh-rv__text', null, [kicker, name, more, note]),
    button,
  ]);

  /** @type {import('../../../../shared/progression.js').Unlock|null} */
  let unlock = null;
  let action = '';
  /** @type {'idle'|'pending'|'done'} */
  let state = 'idle';
  let pendingAt = 0;

  function wears(profile) {
    const eq = profile && profile.equipped;
    return !!unlock && !!eq && eq[unlock.kind] === unlock.id;
  }

  function paint() {
    const words = action === 'loadout' ? 'Set up' : state === 'done' ? 'Equipped' : state === 'pending' ? 'Equipping' : 'Equip';
    setText(label, words);
    button.disabled = action === 'equip' && state !== 'idle';
    button.hidden = !action;
    setClass(el, 'is-equipped', action === 'equip' && state === 'done');
    setClass(el, 'is-pending', state === 'pending');
    button.setAttribute('aria-label', action === 'loadout' ? `Set up ${unlock ? unlock.name : ''}` : `${words} ${unlock ? unlock.name : ''}`);
  }

  function setNote(text) {
    setText(note, text);
    note.hidden = !text;
  }

  /** The picture of the thing unlocked. */
  function picture(u) {
    if (u.kind === 'camo') {
      const l = sanitizeLoadout(ctx.game?.getLoadout?.() || ctx.settings?.get?.('loadout'));
      const render = `${base}art/arsenal/${l.primary}.webp`;
      const paintLayer = h('i.sh-rv__paint');
      paintLayer.style.backgroundImage = `url("${base}art/arsenal/finish-${u.id}.webp")`;
      paintLayer.style.setProperty?.('--sh-rv-mask', `url("${render}")`);
      return h('div.sh-rv__gun', null, [h('img.sh-rv__render', { src: render, alt: '', draggable: false, decoding: 'async' }), paintLayer]);
    }
    if (u.kind === 'card') return h(`span.sh-rv__card.sh-card--${u.id}`);
    if (u.kind === 'title') return h('span.sh-rv__plate', { text: u.name });
    if (u.kind === 'badge') {
      const b = levelBadge();
      b.update(u.level);
      return b.el;
    }
    return h('span.sh-rv__slot', null, [uiIcon('loadout'), h('b.sh-num', { text: u.name.replace(/^\D+/, '') })]);
  }

  function press() {
    if (!unlock) return;
    if (action === 'loadout') {
      openPanel('loadout');
      return;
    }
    if (action !== 'equip') return;
    // One request at a time: a press that reached it anyway only repaints what it is.
    if (state !== 'idle') return paint();
    state = 'pending';
    pendingAt = now();
    setNote('');
    ctx.events.emit(EV.UI_EQUIP, { kind: unlock.kind, id: unlock.id });
    paint();
  }

  const offs = [
    ctx.events.on(EV.PROFILE, (p) => {
      if (action !== 'equip' || !wears(p && p.profile)) return;
      state = 'done';
      setNote('');
      paint();
    }),
    ctx.events.on(EV.NET_ERROR, (p) => {
      if (state !== 'pending' || !p || !REFUSED.has(p.code) || now() - pendingAt > REVEAL_EQUIP_MS) return;
      state = 'idle';
      setNote("Couldn't equip. Try again.");
      paint();
    }),
  ];

  return {
    el,
    /**
     * The progress whose unlocks to show (its lead one, "+N more"); false when it unlocked nothing.
     * @param {{unlocked?: string[]}|null} progress
     */
    set(progress) {
      const pick = revealPick(progress && progress.unlocked);
      unlock = pick ? pick.unlock : null;
      if (!pick) return false;
      action = revealAction(unlock);
      state = action === 'equip' && wears(ctx.game?.getProfile?.()) ? 'done' : 'idle';
      el.dataset.kind = unlock.kind;
      art.replaceChildren(picture(unlock));
      // Three short lines, so the words never reach the button in the column's 380 u.
      setText(kicker, 'Unlocked');
      setText(name, unlock.name);
      setText(more, `${revealKind(unlock)}${pick.more > 0 ? ` · +${pick.more} more` : ''}`);
      setNote('');
      setClass(el, 'is-in', false);
      paint();
      return true;
    },
    /** The entrance (the Debrief at rest): the card rises, the art's sweep, the rule; at once when `animate` is false. */
    reveal(animate) {
      setClass(el, 'is-playing', !!animate);
      setClass(el, 'is-in', true);
    },
    /** Per frame: an EQUIP left unanswered gives the button back. */
    update() {
      if (state === 'pending' && now() - pendingAt > REVEAL_EQUIP_MS) {
        state = 'idle';
        paint();
      }
    },
    dispose() {
      for (const off of offs) off();
    },
  };
}
