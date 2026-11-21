// The progression kit (CONTRACT 9.12): the level badge, the XP bar, the player
// card, the challenge card, the streak flame and the unlock tile. Every builder
// returns { el, update(...) } and writes the DOM only when something changed,
// so screens can call update every frame.

import './progress.css';
import { CAMO_TINTS } from '../../../../shared/progression.js';
import { h, icon, setText, setClass } from './dom.js';
import { paintCamoSwatch } from './camoSwatch.js';
import { badgeTier, formatXp, timeLeftLabel, unlockNote } from './model.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
/** Pointy-top hexagons in a 40 x 46 box: the frame, and the plate inside it. */
const HEX_OUTER = '20,1.5 38,11.75 38,34.25 20,44.5 2,34.25 2,11.75';
const HEX_INNER = '20,6 34,14 34,32 20,40 6,32 6,14';

function svg(tag, attrs) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}

/** `#rrggbb` for a 0xRRGGBB tint. */
export const hexColor = (tint) => `#${(tint >>> 0).toString(16).padStart(6, '0').slice(-6)}`;

// ---------------------------------------------------------------- badge ---

/** The level badge: a hexagon whose frame shows the tier (every 10 levels), the level inside. */
export function levelBadge() {
  const art = svg('svg', { viewBox: '0 0 40 46', class: 'sh-badge__art', 'aria-hidden': 'true', focusable: 'false' });
  art.append(
    svg('polygon', { points: HEX_OUTER, class: 'sh-badge__frame' }),
    svg('polygon', { points: HEX_INNER, class: 'sh-badge__plate' }),
    svg('polygon', { points: HEX_INNER, class: 'sh-badge__ring' }),
  );
  const num = h('span.sh-badge__num.sh-num');
  const el = h('span.sh-badge', null, [art, num]);
  let shown = -1;
  return {
    el,
    update(level) {
      const l = Math.max(0, Math.floor(Number(level) || 0));
      if (l === shown) return;
      shown = l;
      setText(num, String(l));
      el.dataset.tier = String(badgeTier(l));
      el.title = `Level ${l}`;
    },
  };
}

// --------------------------------------------------------------- xp bar ---

/** The XP bar: one fill scaled on X (transform only). */
export function xpBar(cls = '') {
  const fill = h('i.sh-xpbar__fill');
  const el = h(`span.sh-xpbar${cls ? `.${cls}` : ''}`, { role: 'presentation' }, [fill]);
  let shown = -1;
  const api = {
    el,
    /** @param {number} f 0..1 */
    setFraction(f) {
      const v = Math.min(1, Math.max(0, Number(f) || 0));
      if (Math.abs(v - shown) < 0.0005) return;
      shown = v;
      fill.style.transform = `scaleX(${v.toFixed(4)})`;
    },
    /** @param {number} into @param {number} need 0 at the top level: full */
    update(into, need) {
      api.setFraction(need > 0 ? into / need : 1);
    },
  };
  return api;
}

// ---------------------------------------------------------------- flame ---

/** The login streak: a flame and the day count. */
export function streakFlame() {
  const days = h('span.sh-flame__days.sh-num');
  const el = h('span.sh-flame', null, [icon('flame', 'sh-flame__icon'), days]);
  let key = '';
  return {
    el,
    update(n, bonusXp = 0) {
      const d = Math.max(0, Math.floor(Number(n) || 0));
      const next = `${d}|${bonusXp}`;
      if (next === key) return;
      key = next;
      setText(days, String(d));
      setClass(el, 'is-hot', d >= 7);
      el.title = bonusXp > 0 ? `Day ${d} streak: +${formatXp(bonusXp)} XP on your first match today` : `Day ${d} streak`;
      el.setAttribute('aria-label', `${d} day streak`);
    },
  };
}

// ---------------------------------------------------------- player card ---

/**
 * The player card: the card background, an avatar initial, the badge, the callsign, the title,
 * the XP bar, the Supporter mark and the streak flame (from day 2).
 * @param {{compact?: boolean, nameEl?: HTMLElement|null, cls?: string}} [opts] nameEl: an element
 *   shown in place of the callsign text (the home screen keeps its editable field there)
 */
export function playerCard(opts = {}) {
  const bg = h('span.sh-pcard__bg.sh-card--card_basic', { 'aria-hidden': 'true' });
  const initial = h('span.sh-pcard__initial');
  const avatar = h('span.sh-pcard__avatar.sh-card--card_basic', { 'aria-hidden': 'true' }, [initial]);
  const badge = levelBadge();
  const name = opts.nameEl || h('span.sh-pcard__name');
  const title = h('span.sh-pcard__title');
  const supporter = h('span.sh-pcard__supporter', { title: 'Supports the game' }, [icon('coffee'), h('span', { text: 'Supporter' })]);
  const flame = streakFlame();
  const bar = xpBar('sh-pcard__bar');
  const xpText = h('span.sh-pcard__xptext.sh-num');
  const el = h(`div.sh-pcard${opts.compact ? '.sh-pcard--compact' : ''}${opts.cls ? `.${opts.cls}` : ''}`, null, [
    bg,
    avatar,
    h('div.sh-pcard__main', null, [
      h('div.sh-pcard__top', null, [badge.el, h('div.sh-pcard__namebox', null, [name]), flame.el]),
      h('div.sh-pcard__sub', null, [title, supporter]),
      h('div.sh-pcard__xp', null, [bar.el, xpText]),
    ]),
  ]);
  let cardId = 'card_basic';
  let key = '';
  return {
    el,
    badge,
    bar,
    /** @param {{name: string, level: number, into?: number, need?: number, title?: string, card?: string, supporter?: boolean, guest?: boolean, streakDays?: number, bonusXp?: number}} v */
    update(v) {
      const level = Math.max(0, Math.floor(Number(v.level) || 0));
      const next = [v.name, level, v.into, v.need, v.title, v.card, v.supporter, v.guest, v.streakDays, v.bonusXp].join('|');
      if (next === key) return;
      key = next;
      const card = v.card || 'card_basic';
      if (card !== cardId) {
        for (const node of [bg, avatar]) {
          node.classList.remove(`sh-card--${cardId}`);
          node.classList.add(`sh-card--${card}`);
        }
        cardId = card;
      }
      const shownName = String(v.name || '');
      setText(initial, (shownName.trim()[0] || '?').toUpperCase());
      if (!opts.nameEl) setText(name, shownName);
      // Without a profile (offline, connecting) the card is the callsign only.
      const bare = level <= 0;
      setClass(el, 'is-bare', bare);
      badge.update(level);
      setText(title, v.title || (v.guest ? 'Guest' : 'Operator'));
      setClass(title, 'is-guest', !v.title && !!v.guest);
      setClass(supporter, 'is-hidden', !v.supporter);
      const days = Math.floor(Number(v.streakDays) || 0);
      setClass(flame.el, 'is-hidden', days < 2);
      flame.update(days, v.bonusXp || 0);
      const need = Number(v.need) || 0;
      const into = Number(v.into) || 0;
      bar.update(into, need);
      setText(xpText, need > 0 ? `${formatXp(into)} / ${formatXp(need)} XP` : 'Max level');
    },
  };
}

// ------------------------------------------------------- challenge card ---

/** One challenge: label, progress / target, a bar, the XP and the time left; done shows a check. */
export function challengeCard() {
  const label = h('span.sh-chal__label');
  const xp = h('span.sh-chal__xp.sh-num');
  const bar = xpBar('sh-chal__bar');
  const count = h('span.sh-chal__count.sh-num');
  const time = h('span.sh-chal__time.sh-num');
  const mark = h('span.sh-chal__mark', { 'aria-hidden': 'true' }, [icon('check')]);
  // Flat children on named grid areas: a screen rearranges them with CSS alone (the home strip).
  const el = h('div.sh-chal', null, [mark, label, xp, bar.el, count, time]);
  let key = '';
  return {
    el,
    /** @param {import('../../../../shared/types.js').ChallengeView} view @param {number} nowMs wall clock */
    update(view, nowMs) {
      if (!view) return;
      const left = timeLeftLabel(view.endsAt - nowMs);
      const progress = Math.min(view.progress, view.target);
      const next = `${view.id}|${view.label}|${progress}|${view.target}|${view.xp}|${view.done}|${left}`;
      if (next === key) return;
      key = next;
      setText(label, view.label);
      setText(xp, `+${formatXp(view.xp)} XP`);
      setText(count, `${progress} / ${view.target}`);
      setText(time, view.done ? 'Complete' : left);
      bar.update(progress, view.target);
      setClass(el, 'is-done', !!view.done);
      el.dataset.period = view.period;
    },
  };
}

// ----------------------------------------------------------- unlock tile ---

const KIND_LABEL = { camo: 'Finish', card: 'Player card', title: 'Title', badge: 'Badge', slot: 'Loadout' };
/** The name a tile shows: a slot is `Slot 2` under its `Loadout` kind. */
const tileName = (u) => (u.kind === 'slot' ? u.name.replace(/^Loadout slot/, 'Slot') : u.name);

/** The picture of an unlock: a camo swatch, a card, a title plate, a badge or a slot. */
function thumbFor(unlock) {
  if (unlock.kind === 'camo') {
    const tint = CAMO_TINTS[unlock.id];
    const sw = h(`span.sh-swatch${tint === null || tint === undefined ? '.sh-swatch--stock' : ''}`);
    paintCamoSwatch(sw, unlock.id);
    return sw;
  }
  if (unlock.kind === 'card') return h(`span.sh-utile__card.sh-card--${unlock.id}`);
  if (unlock.kind === 'title') return h('span.sh-utile__plate', null, [icon('star')]);
  if (unlock.kind === 'badge') {
    const b = levelBadge();
    b.update(unlock.level);
    return b.el;
  }
  return h('span.sh-utile__slot', null, [icon('grid')]);
}

/**
 * An unlock as a tile: its picture, its name and what it takes.
 * @param {{button?: boolean, onClick?: () => void, status?: boolean, focusable?: boolean}} [opts] status: the note reads NEW or EQUIPPED
 *   (the post-match list); focusable: a locked or held button tile keeps the focus (aria-disabled), so the
 *   keys and a pad reach it and see what it takes (its onClick decides what a press does)
 */
export function unlockTile(opts = {}) {
  const thumb = h('span.sh-utile__thumb');
  const name = h('span.sh-utile__name');
  const kind = h('span.sh-utile__kind');
  const note = h('span.sh-utile__note');
  const flag = h('span.sh-utile__flag', { 'aria-hidden': 'true' });
  const tag = opts.button ? 'button.sh-utile' : 'div.sh-utile';
  const el = h(tag, opts.button ? { type: 'button', onclick: opts.onClick } : null, [thumb, flag, h('span.sh-utile__text', null, [kind, name, note])]);
  let id = '';
  let shownState = '';
  return {
    el,
    /** @param {import('../../../../shared/progression.js').Unlock} unlock @param {'owned'|'equipped'|'held'|'locked'} state @param {{google?: string}|null} [config] */
    update(unlock, state, config) {
      if (!unlock) return;
      const shown = `${state}|${config && config.google === '' ? 'local' : 'auth'}`;
      if (unlock.id !== id) {
        id = unlock.id;
        thumb.replaceChildren(thumbFor(unlock));
        setText(name, tileName(unlock));
        setText(kind, KIND_LABEL[unlock.kind] || '');
        el.dataset.kind = unlock.kind;
        el.dataset.id = unlock.id;
        shownState = '';
      }
      if (shown === shownState) return;
      shownState = shown;
      el.dataset.state = state;
      const ask = !(config && config.google === '');
      flag.replaceChildren(state === 'locked' || (state === 'held' && ask) ? icon('lock') : state === 'equipped' ? icon('check') : '');
      // Post-match (B11): what it is now, NEW or EQUIPPED. Where progress is kept is said once, in the guest box.
      setText(note, opts.status ? (state === 'equipped' ? 'Equipped' : state === 'held' ? 'Held' : 'New') : unlockNote(state, unlock.level, config));
      if (opts.button && opts.focusable) el.setAttribute('aria-disabled', String(state === 'locked' || state === 'held'));
      else if (opts.button) el.disabled = state === 'locked' || state === 'held';
    },
  };
}

/**
 * The next unlock and how far it is (B6): "NEXT [thumb] Crimson finish  3,400 XP", the real item's
 * picture. Fed `nextUnlock(xp)` from model.js (server XP, shared table); null hides it.
 * @param {string} [cls]
 */
export function nextChip(cls = '') {
  const thumb = h('span.sh-next__thumb', { 'aria-hidden': 'true' });
  const label = h('span.sh-next__label');
  const xp = h('span.sh-next__xp.sh-num');
  const el = h(`div.sh-next${cls ? `.${cls}` : ''}`, null, [h('span.sh-next__kicker', { text: 'Next' }), thumb, label, xp]);
  let id = '';
  return {
    el,
    /** @param {{unlock: any, label: string, level: number, xp: number}|null} next */
    update(next) {
      setClass(el, 'is-hidden', !next);
      if (!next) return;
      if (next.unlock.id !== id) {
        id = next.unlock.id;
        thumb.replaceChildren(thumbFor(next.unlock));
        setText(label, next.label);
        el.dataset.kind = next.unlock.kind;
      }
      setText(xp, `${formatXp(next.xp)} XP`);
      el.title = `${next.label}: unlocks at level ${next.level}, ${formatXp(next.xp)} XP to go`;
    },
  };
}
