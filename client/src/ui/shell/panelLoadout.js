// Loadout v4, the Arsenal Board (CONTRACT 9.12): every choice visible at once as a picture, one
// click to equip. At the top ‹ HOME, a small LOADOUT and the three loadout tabs, each named by its
// number and its primary (the selected one is the kit you take into the match; a shut one dims with a
// lock and the level that opens it). In the
// middle the gun in use (or the card under the mouse or the focus) turning on the panel's own stage,
// its name, its class and range, four bars with their real numbers (gain and loss against the one in
// use, in green and red, the bars and the numbers alike) and DETAILS for the rest of the numbers; beside
// it the FINISH strip, one finish for every weapon. Below, PRIMARY (six
// engine-baked weapon cards), then SIDEARM, TACTICAL and ALWAYS (the frag and the knife, carried by
// everyone: plain tiles, no lock, nothing to press). A press on a card equips it and saves at once (UI_SET_LOADOUT, the only way the loadout
// changes); nothing else changes with it. Over a match the board drops the gun and the finishes and
// says when a pick applies: "Applies at next spawn", "Applies now" (the pre-round, Training), "Applies
// now · 4" in the spawn swap window (counting down; a pick there closes the board), or, dead, "Pick a
// weapon to respawn with it".
//
// The plate is opaque everywhere (over a match the HUD must not read through), so the gun is drawn
// on the panel's own transparent stage (previewStage.js), kept by stageHost.js; over a match no stage
// is made. What the bars, finishes and tabs say is arsenalModel.js (pure, tested under Node).

import './loadout.css';
import { EV } from '../../../../shared/events.js';
import { WEAPONS, PRIMARY_IDS, SECONDARY_IDS, TACTICAL_IDS, EQUIPMENT, LETHAL_ID } from '../../../../shared/weapons.js';
import { UNLOCK_BY_ID } from '../../../../shared/progression.js';
import { sanitizeLoadout, primaryRole } from '../../../../shared/loadouts.js';
import { h, setText, setClass, focusEl } from './dom.js';
import { requestSound } from './controls.js';
import { ground } from './frame.js';
import { slotSaver, createSlotModel, PANEL_PLATES, boardPick } from './model.js';
import {
  ARSENAL_STATS, ARSENAL_FINISHES, CARD_NOTES, SHORT_CLASS, statBars, statNumbers, classLine, detailRows, recoilChartPoints, finishView, finishCaption, tabView, spatialNext, logicalRect,
  arsenalArt, finishArt, RECOIL_CHART,
} from './arsenalModel.js';
import { phosphor } from './phosphor.js';
import { createStageHost } from './stageHost.js';
import { createSoldierPreview } from './soldierPreview.js';

const BASE = (import.meta.env && import.meta.env.BASE_URL) || './';
/** The kit's slots and what each holds. */
const SLOTS = [
  ['primary', PRIMARY_IDS],
  ['secondary', SECONDARY_IDS],
  ['tactical', TACTICAL_IDS],
];
const SLOT_OF = Object.fromEntries(SLOTS.flatMap(([slot, ids]) => ids.map((id) => [id, slot])));
const DIRS = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };
/** The accent frame's draw-on (loadout.css sh-arsenal-draw: 300 ms, the sides 40 ms later), a little longer. */
const DRAW_MS = 360;
const MATCH_NOTE = 'Applies at next spawn';
/** The pre-round, Training, and the spawn swap window (with its seconds): the living player is re-equipped at once. */
const NOW_NOTE = 'Applies now';
/** Dead (the respawn is held while the board is up, CONTRACT 9.12): a pick spawns the player with it. */
const DEAD_NOTE = 'Pick a weapon to respawn with it';
const sentence = (caps) => caps.charAt(0) + caps.slice(1).toLowerCase();

/**
 * Scrolls the screen's own column so `target` stands inside it (the focus moves without scrolling,
 * and scrollIntoView could move the page layers too). Nothing happens where the screen does not
 * scroll on its own (a laptop: everything is on the screen).
 * @param {HTMLElement} scroller @param {Element} target
 */
function reveal(scroller, target) {
  if (!target || !(scroller.scrollHeight > scroller.clientHeight + 2)) return;
  const y = typeof getComputedStyle === 'function' ? getComputedStyle(scroller).overflowY : '';
  if (y !== 'auto' && y !== 'scroll') return;
  const box = scroller.getBoundingClientRect();
  const r = target.getBoundingClientRect();
  const pad = Math.min(48, box.height / 6);
  if (r.top < box.top + pad) scroller.scrollTop += r.top - (box.top + pad);
  else if (r.bottom > box.bottom - pad) scroller.scrollTop += Math.min(r.bottom - (box.bottom - pad), r.top - (box.top + pad));
}

/** Scrolls a sideways strip so the target stands inside it (the focus moves without scrolling). */
function revealAcross(strip, target) {
  if (!(strip.scrollWidth > strip.clientWidth + 2) || typeof target?.getBoundingClientRect !== 'function') return;
  const box = strip.getBoundingClientRect();
  const r = target.getBoundingClientRect();
  if (r.left < box.left) strip.scrollLeft += r.left - box.left - 16;
  else if (r.right > box.right) strip.scrollLeft += r.right - box.right + 16;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
/** One SVG node with attributes (the recoil chart; icons come from phosphor.js). */
function svgEl(tag, attrs) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const k of Object.keys(attrs)) el.setAttribute(k, String(attrs[k]));
  return el;
}

/** An engine-baked picture: decorative (the card names it), never dragged. */
function picture(path, cls) {
  const img = h(`img.${cls}`, { alt: '', decoding: 'async', draggable: false });
  img.setAttribute('src', BASE + path);
  return img;
}

export function createLoadoutPanel(ctx, shell) {
  const current = () => sanitizeLoadout(ctx.game?.getLoadout?.() || ctx.settings.get('loadout'));
  const profileOf = () => ctx.game?.getProfile?.() || null;
  const configOf = () => ctx.game?.getAccountConfig?.() || null;
  let mounted = false;
  let inMatch = false;
  /** The item the hero shows, and the card a mouse is over. */
  let shown = '';
  let hoverId = '';
  /** A finish tried on the gun (a locked or held one), and one pressed until the server wears it. Never saved. */
  let tryFinish = null;
  // Follow the available choices until the player opens or closes the strip.
  let browseOpen = null;
  let pendingFinish = null;
  let detailsOpen = false;
  let modelKey = '';
  const reduceMotion = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  const spinRate = () => (reduceMotion && reduceMotion.matches ? 0 : 0.45);

  // ---------------------------------------------------------- the head ---
  const backWord = h('span', { text: 'Home' });
  const back = h('button.sh-arsenal__back', { type: 'button', data: { sound: 'back' }, onclick: () => shell.closePanel(true) }, [phosphor('caret-left', 'sh-arsenal__chev'), backWord]);
  // Loadout slots: 1 always, 2 at level 5, 3 at 15. An account's slots live on the server
  // (UI_SAVE_LOADOUT); a guest's one slot is the loadout kept on this browser. Which slot is in use,
  // and whether a change may be saved into it, is the shell's slot model (I2).
  const slots = shell.loadoutSlots || createSlotModel();
  // One save per burst of changes: the server allows 6 account writes per 3 s.
  const saver = slotSaver((slot, loadout) => ctx.events.emit(EV.UI_SAVE_LOADOUT, { slot, loadout }));
  let tabNotes = ['', '', ''];
  const tabs = [0, 1, 2].map((i) => {
    const img = picture(arsenalArt('kr7'), 'sh-tab__img');
    const name = h('span.sh-tab__name');
    const tag = h('span.sh-tab__tag');
    const el = h('button.sh-tab', { type: 'button', role: 'tab', data: { slot: String(i), sound: 'none' }, onclick: () => pickSlot(i) }, [
      h('span.sh-tab__num', { text: String(i + 1) }),
      h('span.sh-tab__text', null, [name, tag]),
      h('span.sh-tab__pic', null, [img]),
      phosphor('lock-simple', 'sh-tab__lock'),
      phosphor('check', 'sh-tab__check'),
    ]);
    return { el, img, name, tag };
  });
  /** One quiet line under the tabs: a shut tab's note; over a match, when a change applies. */
  const note = h('p.sh-arsenal__note', { 'aria-live': 'polite' });
  const head = h('header.sh-arsenal__head', null, [
    back,
    h('h2.sh-arsenal__title', { text: 'Loadout' }),
    h('div.sh-arsenal__tabs', { role: 'tablist', 'aria-label': 'Loadouts' }, tabs.map((t) => t.el)),
    note,
  ]);

  // ---------------------------------------------------------- the hero ---
  const nameEl = h('h3.sh-arsenal__name');
  const classEl = h('div.sh-arsenal__class');
  const bars = ARSENAL_STATS.map(([key, label]) => {
    const fill = h('i.sh-bar__fill');
    const gain = h('i.sh-bar__gain');
    const loss = h('i.sh-bar__loss');
    // Its real number ("Body 30 · Head 45", "720 RPM") and, for a gun previewed against the one in its
    // slot, the difference in green or red (arsenalModel.js statNumbers).
    const value = h('span.sh-bar__value.sh-num');
    const delta = h('span.sh-bar__delta.sh-num', { data: { sign: '' } });
    const el = h('div.sh-bar', { data: { stat: key } }, [
      h('span.sh-bar__label', { text: label }),
      h('span.sh-bar__num', null, [value, delta]),
      h('span.sh-bar__track', { 'aria-hidden': 'true' }, [fill, loss, gain]),
    ]);
    return { key, el, fill, gain, loss, value, delta };
  });
  const barsEl = h('div.sh-arsenal__bars', null, bars.map((b) => b.el));
  const gearNote = h('p.sh-arsenal__gearnote');
  const details = h('dl.sh-arsenal__details');
  const detailsBtn = h('button.sh-arsenal__detailsbtn', { type: 'button', 'aria-expanded': 'false', data: { sound: 'toggle' }, onclick: () => setDetails(!detailsOpen) }, [
    h('span', { text: 'Details' }),
    phosphor('caret-down', 'sh-arsenal__detailschev'),
  ]);
  const info = h('div.sh-arsenal__info', { 'aria-live': 'polite' }, [nameEl, classEl, barsEl, gearNote, details, detailsBtn]);
  const unavailable = h('p.sh-v3__note.sh-arsenal__unavailable', { text: "The 3D preview couldn't load. Everything else works — reopen Loadout to try again." });
  const viewport = h('div.sh-arsenal__stage', null, [h('span.sh-arsenal__hint', { text: 'Drag to rotate' }), unavailable]);
  const stage = createStageHost({
    host: viewport,
    load: () => import('./previewStage.js'),
    quality: () => ctx.engine?.getQuality?.() || null,
    inMatch: () => !!ctx.app?.isInMatch?.(),
    onEmpty: (on) => setClass(viewport, 'is-empty', on),
    report: (err) => ctx.debug?.reportError?.('shell:loadout-preview', err),
  });

  // ------------------------------------------------------- the finishes ---
  const finishName = h('b.sh-arsenal__finishname');
  const finishChip = picture(finishArt('stock'), 'sh-arsenal__current');
  const browseLabel = h('span');
  const browse = h('button.sh-arsenal__browse', { type: 'button', data: { sound: 'toggle' }, onclick: toggleBrowse }, [
    browseLabel, phosphor('caret-down', 'sh-arsenal__detailschev'),
  ]);
  const finishCap = h('p.sh-arsenal__finishcap');
  const finishNote = h('p.sh-arsenal__finishnote', { 'aria-live': 'polite' });
  const swatches = ARSENAL_FINISHES.map((id) => {
    const mark = h('span.sh-sw__marks');
    const tag = h('span.sh-sw__tag');
    const el = h('button.sh-sw', { type: 'button', data: { id, sound: 'none' }, onclick: () => pressFinish(id) }, [h('span.sh-sw__chip', null, [picture(finishArt(id), 'sh-sw__img'), mark]), tag]);
    el.addEventListener('pointerenter', () => paintFinishName(id));
    el.addEventListener('pointerleave', () => paintFinishName(null));
    el.addEventListener('focus', () => paintFinishName(id));
    el.addEventListener('blur', () => paintFinishName(null));
    return { id, el, mark, tag, state: '' };
  });
  const swatchRow = h('div.sh-arsenal__swatches', { role: 'group', 'aria-label': 'Camo' }, swatches.map((s) => s.el));
  const finish = h('section.sh-arsenal__finish', { 'aria-label': 'Camo' }, [
    h('div.sh-arsenal__finishhead', { text: 'Camo · All weapons' }),
    h('div.sh-arsenal__summary', null, [finishChip, finishName, browse]),
    swatchRow,
    finishCap,
    finishNote,
  ]);
  const hero = h('section.sh-arsenal__hero', { data: { finish: 'stock' } }, [info, viewport, finish]);

  // ----------------------------------------------------------- the cards ---
  /** @type {Array<{id: string, slot: string, el: HTMLButtonElement, frame: HTMLElement}>} */
  const cards = [];
  function makeCard(slot, id) {
    const weapon = WEAPONS[id];
    const def = weapon || EQUIPMENT[id];
    const kicker = weapon ? sentence(weapon.classLabel) : 'Tactical';
    const sub = slot === 'primary' ? primaryRole(id) : CARD_NOTES[id] || '';
    const frame = h('i.sh-card__frame', { 'aria-hidden': 'true' });
    const el = h(`button.sh-card.sh-card--${slot}`, { type: 'button', 'aria-pressed': 'false', 'aria-label': `${def.name}. ${kicker}. ${sub}`, data: { id, slot, sound: 'none' }, onclick: () => equip(slot, id) }, [
      h('span.sh-card__class', { text: kicker }),
      h('span.sh-card__short', { 'aria-hidden': 'true', text: SHORT_CLASS[id] || kicker }),
      phosphor('check', 'sh-card__check'),
      h('span.sh-card__pic', null, [picture(arsenalArt(id), 'sh-card__img')]),
      h('span.sh-card__name', { text: def.name }),
      h('span.sh-card__sub', { text: sub }),
      frame,
    ]);
    // A mouse previews what it is over; a finger has no hover (a tap equips).
    el.addEventListener('pointerenter', (e) => {
      if (e.pointerType !== 'mouse') return;
      hoverId = id;
      refreshHero();
    });
    el.addEventListener('pointerleave', (e) => {
      if (e.pointerType !== 'mouse' || hoverId !== id) return;
      hoverId = '';
      refreshHero();
    });
    cards.push({ id, slot, el, frame });
    return el;
  }
  const group = (key, label, children) => h('section.sh-arsenal__group', { data: { group: key }, 'aria-label': label }, [h('div.sh-arsenal__label', { text: label }), h('div.sh-arsenal__cards', null, children)]);
  // Carried by everyone: a plain tile, not a choice and not locked (a padlock read as "locked").
  const tile = (id, label, title) => h('div.sh-always', { data: { id }, title }, [h('span.sh-always__pic', null, [picture(arsenalArt(id), 'sh-always__img')]), h('span.sh-always__name', { text: label })]);
  const frag = EQUIPMENT[LETHAL_ID];
  const primaryRow = h('section.sh-arsenal__row', { data: { row: 'primary' }, 'aria-label': 'Primary' }, [
    h('div.sh-arsenal__label', { text: 'Primary' }),
    h('div.sh-arsenal__cards', null, PRIMARY_IDS.map((id) => makeCard('primary', id))),
  ]);
  // One column per primary: the row grows with the guns (seven today), so a new one never
  // strands a card of its own on a second row.
  primaryRow.style.setProperty('--cols', String(PRIMARY_IDS.length));
  const secondRow = h('section.sh-arsenal__row.sh-arsenal__row--second', { data: { row: 'second' } }, [
    group('secondary', 'Sidearm', SECONDARY_IDS.map((id) => makeCard('secondary', id))),
    group('tactical', 'Tactical', TACTICAL_IDS.map((id) => makeCard('tactical', id))),
    group('always', 'Always', [
      tile('frag', `Frag ×${frag.count}`, 'Everyone carries one frag. Thrown with G.'),
      tile('knife', 'Knife', 'Everyone carries the knife.'),
    ]),
  ]);

  // ---------------------------------------------------------------- page ---
  const picks = h('div.sh-arsenal__picks', null, [primaryRow, secondRow]);
  const board = h('div.sh-arsenal__board', null, [head, hero, picks]);
  const el = h('div.sh-modal.sh-loadout.sh-arsenal.sh-v3', null, [
    ground({ plate: PANEL_PLATES.loadout, always: true, cls: 'sh-loadout__ground' }),
    h('div.sh-loadout__veil', { 'aria-hidden': 'true' }),
    board,
  ]);
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-label', 'Loadout');
  // On a phone the board (held upright) or its two halves (held sideways) scroll: the focused control
  // stays in view; in the primaries' snap strip, sideways too. The page opens at its top: the first
  // focus (the shell's, on the primary in use) scrolls nothing.
  const scrollers = [board, hero, picks];
  const strip = primaryRow.querySelector('.sh-arsenal__cards');
  let opening = false;
  el.addEventListener('focusin', (e) => {
    if (opening) {
      opening = false;
      return;
    }
    if (!(e.target instanceof Element)) return;
    for (const scroller of scrollers) if (scroller.contains(e.target)) reveal(scroller, e.target);
    for (const row of [strip, swatchRow]) if (row.contains(e.target)) revealAcross(row, e.target);
  });

  // ------------------------------------------------------------ preview ---
  /** One instance per item and finish while the panel is open: looking back and forth builds nothing new. */
  const built = new Map();
  /** The one cached soldier for weapon previews (built on first show, kept across hide/release). */
  let soldierPreview = null;
  /** buildSoldier threw once: never retry it on every hover. */
  let soldierFailed = false;
  function wornFinish() {
    const p = profileOf();
    return (p && p.equipped && p.equipped.camo) || 'stock';
  }
  const finishOnGun = () => tryFinish || pendingFinish || wornFinish();
  /** The soldier wearing weapon `id` and `camo`, or null when unavailable (fallback to the model). */
  function soldierFor(id, camo) {
    if (soldierFailed || !ctx.characters?.buildSoldier) return null;
    try {
      if (!soldierPreview) soldierPreview = createSoldierPreview(ctx);
      soldierPreview.show(id, camo);
      return soldierPreview.object;
    } catch (err) {
      soldierFailed = true;
      ctx.debug?.reportError?.('shell:loadout-preview', err);
      soldierPreview?.dispose();
      soldierPreview = null;
      return null;
    }
  }
  function modelOf(id, camo) {
    const key = `${id}|${camo}`;
    if (built.has(key)) return built.get(key);
    let object = null;
    try {
      const models = ctx.weaponModels;
      object = (WEAPONS[id] ? models?.buildWeaponModel?.(id, { lod: 0, camo }) : models?.buildEquipmentModel?.(id, { lod: 0 })) || null;
    } catch (err) {
      ctx.debug?.reportError?.('shell:loadout-preview', err);
    }
    built.set(key, object);
    return object;
  }
  function showModel(id) {
    const camo = finishOnGun();
    hero.dataset.finish = camo;
    if (!mounted || inMatch) return;
    const key = `${id}|${camo}`;
    if (modelKey === key) return;
    modelKey = key;
    const object = (WEAPONS[id] ? soldierFor(id, camo) : null) || modelOf(id, camo);
    setClass(viewport, 'is-empty', !object && !!(ctx.weaponModels || ctx.characters?.buildSoldier));
    stage.set(object);
  }

  function paintBar(b, v) {
    b.el.dataset.fill = v.fill.toFixed(2);
    b.el.dataset.gain = v.gain.toFixed(2);
    b.el.dataset.loss = v.loss.toFixed(2);
    b.fill.style.transform = `scaleX(${v.fill.toFixed(4)})`;
    b.gain.style.transform = `translateX(${(v.fill * 100).toFixed(2)}%) scaleX(${v.gain.toFixed(4)})`;
    b.loss.style.transform = `translateX(${(v.fill * 100).toFixed(2)}%) scaleX(${v.loss.toFixed(4)})`;
  }
  function paintNumber(b, n) {
    setText(b.value, n.text);
    setText(b.delta, n.delta);
    if (b.delta.dataset.sign !== n.sign) b.delta.dataset.sign = n.sign;
  }
  function paintDetails(def) {
    details.replaceChildren(...detailRows(def).map(([label, value]) => h('div.sh-arsenal__detail', null, [h('dt', { text: label }), h('dd.sh-num', { text: value })])));
    // Preview where the aim walks with one trigger pull.
    const pts = recoilChartPoints(def);
    if (!pts.length) return;
    const num = (n) => Math.round(n * 10) / 10;
    const { width, height } = RECOIL_CHART;
    const shots = pts.length - 1;
    const chart = svgEl('svg', {
      class: 'sh-arsenal__pattern-svg', viewBox: `0 0 ${width} ${height}`, role: 'img',
      'aria-label': 'Nominal aim climb and sideways drift, starting at the bottom dot', focusable: 'false',
    });
    chart.append(svgEl('line', { class: 'sh-arsenal__pattern-guide', x1: pts[0].x, x2: pts[0].x, y1: 5, y2: pts[0].y }));
    chart.append(svgEl('polyline', { class: 'sh-arsenal__pattern-line', points: pts.map((p) => `${num(p.x)},${num(p.y)}`).join(' '), fill: 'none' }));
    chart.append(svgEl('circle', { class: 'sh-arsenal__pattern-origin', cx: num(pts[0].x), cy: num(pts[0].y), r: 2 }));
    chart.append(svgEl('circle', { class: 'sh-arsenal__pattern-end', cx: num(pts[pts.length - 1].x), cy: num(pts[pts.length - 1].y), r: 2 }));
    details.append(h('div.sh-arsenal__pattern', null, [
      h('dt.sh-arsenal__pattern-label', { text: 'Recoil pattern' }),
      h('dd', null, [
        chart,
        h('span.sh-arsenal__pattern-caption', null, [
          h('span', { text: shots === 1 ? 'First shot' : `${shots} shots` }),
          h('span', { text: 'Hip fire' }),
        ]),
      ]),
    ]));
  }
  /** The hero shows one item: its name, class and range, its bars against the one in its slot (a grenade: its line). */
  function present(id) {
    const slot = SLOT_OF[id];
    if (!slot) return;
    const loadout = current();
    shown = id;
    const weapon = WEAPONS[id];
    const def = weapon || EQUIPMENT[id];
    setText(nameEl, def.name);
    setText(classEl, classLine(def));
    setClass(info, 'is-gear', !weapon);
    if (weapon) {
      const base = WEAPONS[loadout[slot]];
      statBars(weapon, base).forEach((v, i) => paintBar(bars[i], v));
      statNumbers(weapon, base).forEach((n, i) => paintNumber(bars[i], n));
    }
    setText(gearNote, weapon ? '' : def.desc);
    paintDetails(def);
    setClass(info, 'is-compare', loadout[slot] !== id);
    showModel(id);
  }
  /** What the hero shows now: the card under the mouse, else the focused card, else the primary in use. */
  function refreshHero() {
    if (!mounted) return;
    const at = typeof document !== 'undefined' ? document.activeElement : null;
    const focused = cards.find((c) => c.el === at);
    present(hoverId || focused?.id || current().primary);
  }

  function setDetails(open) {
    detailsOpen = open;
    details.hidden = !open;
    barsEl.hidden = open;
    detailsBtn.setAttribute('aria-expanded', String(open));
    setClass(detailsBtn, 'is-open', open);
  }

  // -------------------------------------------------------------- equip ---
  function equip(slot, id) {
    const loadout = current();
    const applies = pick();
    const card = cards.find((c) => c.id === id);
    // The pressed card keeps the focus (a tap too): the hero shows what was just equipped.
    if (card && document.activeElement !== card.el) focusEl(card.el);
    if (loadout[slot] === id) {
      if (card) requestSound(card.el, 'tick');
      return;
    }
    ctx.events.emit(EV.UI_SET_LOADOUT, { loadout: { ...loadout, [slot]: id } });
    // The item's own mechanism (audio: a charging handle, a bolt, a pin), and the accent frame drawn on.
    ctx.events.emit(EV.UI_SOUND, { id: 'equip', item: id });
    if (card) drawFrame(card);
    if (inMatch) writeNote();
    // Dead: the respawn waits for this board; the pick is made, so the board closes and the player
    // spawns with it (the click takes the mouse back: closed by the player). In the spawn swap window
    // the gun is in the hands at once: every panel closes the same way, back to the match.
    if (applies === 'dead') shell.closePanel(true);
    else if (applies === 'swap') shell.closeAll(true);
  }
  /** In a match with the local player dead: the respawn is held while the board is up. */
  function dead() {
    return inMatch && ctx.game?.getLocalView?.()?.alive === false;
  }
  /** What a pick does now (model.boardPick); '' outside a match. */
  function pick() {
    if (!inMatch) return '';
    const game = ctx.game;
    return boardPick({ dead: dead(), phase: game?.getPhase?.() ?? -1, offline: !!ctx.session?.offline, swapLeft: game?.getSpawnSwap?.() || 0 });
  }
  function matchNote() {
    const p = pick();
    if (p === 'dead') return DEAD_NOTE;
    if (p === 'swap') return `${NOW_NOTE} · ${Math.ceil((ctx.game.getSpawnSwap() || 0) / 1000)}`;
    return p === 'now' ? NOW_NOTE : MATCH_NOTE;
  }
  /**
   * The line over a match says when a pick applies (none elsewhere). It follows the window as it runs
   * and closes while the board is up, written only when that changes: a shut tab's note stays till then.
   */
  let noteShown = '';
  function writeNote() {
    noteShown = inMatch ? matchNote() : '';
    setText(note, noteShown);
  }
  function paintNote() {
    if (matchNote() !== noteShown) writeNote();
  }
  function drawFrame(card) {
    card.frame.classList.remove('is-drawing');
    void card.frame.offsetWidth;
    card.frame.classList.add('is-drawing');
    setTimeout(() => card.frame.classList.remove('is-drawing'), DRAW_MS);
  }

  function toggleBrowse() {
    browseOpen = swatchRow.hidden;
    if (!browseOpen) {
      tryFinish = null;
      setText(finishNote, '');
      refreshHero();
    }
    paintFinish();
    const currentSwatch = swatches.find((s) => s.id === finishOnGun());
    focusEl(browseOpen ? (currentSwatch || swatches[0]).el : browse);
  }
  function pressFinish(id) {
    const sw = swatches.find((s) => s.id === id);
    const v = finishView(UNLOCK_BY_ID[id], profileOf(), configOf());
    if (v.wearable) {
      if (v.state !== 'equipped') ctx.events.emit(EV.UI_EQUIP, { kind: 'camo', id });
      requestSound(sw.el, 'confirm');
      tryFinish = null;
      pendingFinish = v.state === 'equipped' ? null : id;
      setText(finishNote, '');
    } else {
      // Try it on: the gun wears it while the page is open; nothing is sent.
      requestSound(sw.el, 'tick');
      tryFinish = id;
      setText(finishNote, `${v.name}: ${v.note}`);
    }
    paintFinish();
    refreshHero();
  }
  function paintFinishName(id) {
    const show = id || finishOnGun();
    setText(finishName, UNLOCK_BY_ID[show]?.name || 'Stock');
  }
  function paintFinish() {
    const profile = profileOf();
    const config = configOf();
    let choices = 0;
    for (const s of swatches) {
      const v = finishView(UNLOCK_BY_ID[s.id], profile, config);
      if (v.wearable) choices++;
      s.el.dataset.state = v.state;
      s.el.setAttribute('aria-disabled', String(!v.wearable));
      s.el.setAttribute('aria-label', `${v.name}${v.note ? `. ${v.note}` : ''}`);
      setClass(s.el, 'is-trying', s.id === tryFinish || (s.id === pendingFinish && v.state !== 'equipped'));
      if (s.state !== v.mark) {
        s.state = v.mark;
        const glyph = v.mark === 'check' ? 'check' : v.mark === 'lock' ? 'lock-simple' : v.mark === 'account' ? 'user' : null;
        s.mark.replaceChildren(...(glyph ? [phosphor(glyph, `sh-sw__mark sh-sw__mark--${v.mark}`)] : []));
      }
      setText(s.tag, v.tag);
    }
    const open = browseOpen ?? (choices > 1);
    swatchRow.hidden = !open;
    finishChip.hidden = open;
    if (!open) finishChip.setAttribute('src', BASE + finishArt(finishOnGun()));
    browse.setAttribute('aria-expanded', String(open));
    setText(browseLabel, open ? 'Hide camo' : 'Browse camo');
    setText(finishCap, finishCaption(profile, config));
    paintFinishName(null);
  }

  // --------------------------------------------------------------- tabs ---
  function applySaved(loadout) {
    if (loadout) ctx.events.emit(EV.UI_SET_LOADOUT, { loadout: { ...loadout } });
  }
  function pickSlot(i) {
    const t = tabs[i];
    if (t.el.getAttribute('aria-disabled') === 'true') {
      requestSound(t.el, 'error');
      setText(note, tabNotes[i]);
      return;
    }
    if (i === slots.index) {
      requestSound(t.el, 'tick');
      writeNote();
      return;
    }
    saver.flush();
    const picked = slots.pick(i, profileOf());
    if (!picked) return;
    requestSound(t.el, 'toggle');
    writeNote();
    applySaved(picked.apply);
    paintTabs();
  }
  function paintTabs() {
    const profile = profileOf();
    const config = configOf();
    const inUse = current();
    tabs.forEach((t, i) => {
      const v = tabView(i, { profile, config, inUse, selected: slots.index });
      tabNotes[i] = v.note;
      const on = i === slots.index;
      t.el.dataset.state = v.state;
      t.el.setAttribute('aria-selected', String(on));
      t.el.setAttribute('aria-disabled', String(v.state !== 'open'));
      t.el.setAttribute('aria-label', `Loadout ${v.label}${v.note ? `. ${v.note}` : ''}`);
      t.el.title = v.note || `Loadout ${i + 1}`;
      setClass(t.el, 'is-on', on);
      setText(t.name, v.name);
      setText(t.tag, v.tag);
      const src = BASE + arsenalArt(v.primary);
      if (t.img.getAttribute('src') !== src) t.img.setAttribute('src', src);
    });
  }

  function paintCards() {
    const loadout = current();
    for (const c of cards) {
      const on = loadout[c.slot] === c.id;
      setClass(c.el, 'is-on', on);
      c.el.setAttribute('aria-pressed', String(on));
    }
  }

  // --------------------------------------------------------------- keys ---
  // The page takes its own arrows (no control sits in a keys.js data-nav group): they walk the board
  // as it is laid out (spatialNext over the controls' boxes; rows by proportion where nothing is laid
  // out), stop at the ends of a row; Enter and pad A press the focused control (it is a button);
  // 1 / 2 / 3 pick a loadout tab. A pad's d-pad arrives as the same keys (core/input dispatchMenuKey).
  function navRows() {
    const rows = [[back, ...tabs.map((t) => t.el)]];
    if (!inMatch) rows.push([detailsBtn, browse, ...(swatchRow.hidden ? [] : swatches.map((s) => s.el))]);
    else rows.push([detailsBtn]);
    rows.push(cards.filter((c) => c.slot === 'primary').map((c) => c.el));
    rows.push(cards.filter((c) => c.slot !== 'primary').map((c) => c.el));
    return rows;
  }
  function move(target) {
    if (!target) return;
    focusEl(target);
    requestSound(target, 'hover');
  }
  function onKey(e) {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === '1' || e.key === '2' || e.key === '3') {
      e.preventDefault();
      e.stopPropagation();
      pickSlot(Number(e.key) - 1);
      return;
    }
    const dir = DIRS[e.key];
    if (!dir) return;
    e.preventDefault();
    e.stopPropagation();
    const rows = navRows();
    const list = [];
    rows.forEach((row, r) => row.forEach((node, c) => list.push({ node, r, c, n: row.length })));
    const live = list.filter((x) => x.node.offsetParent !== null);
    const at = live.findIndex((x) => x.node === document.activeElement);
    if (at < 0) {
      move(focusTarget());
      return;
    }
    let rects = live.map((x) => x.node.getBoundingClientRect());
    if (rects.every((r) => !(r.width > 0))) rects = live.map((x) => logicalRect(x.r, x.c, x.n));
    else rects = rects.map((r) => ({ x: r.left, y: r.top, w: r.width, h: r.height }));
    const next = spatialNext(rects, at, dir);
    if (next >= 0) move(live[next].node);
  }
  el.addEventListener('keydown', onKey);
  // Focus moves the hero: a card shows itself; anything else, the primary in use.
  el.addEventListener('focusin', () => refreshHero());
  // The focus leaves the page (a click on nothing): the hero goes back to the primary in use.
  el.addEventListener('focusout', (e) => {
    if (mounted && !(e.relatedTarget && el.contains(e.relatedTarget))) present(hoverId || current().primary);
  });

  function focusTarget() {
    const id = current().primary;
    return cards.find((c) => c.id === id)?.el || cards[0].el;
  }

  // ------------------------------------------------------------- events ---
  const offProfile = ctx.events.on(EV.PROFILE, () => {
    if (!mounted) return;
    if (pendingFinish && wornFinish() === pendingFinish) pendingFinish = null;
    paintFinish();
    paintTabs();
    modelKey = '';
    refreshHero();
  });
  const off = ctx.events.on(EV.LOADOUT_CHANGED, (p) => {
    // An account's change goes into the slot in use, once that slot is known (a guest's slot 1 is
    // never sent); back to the saved copy, nothing is saved.
    const profile = profileOf();
    if (slots.shouldSave(profile, p.loadout)) saver.change(slots.index, p.loadout);
    else saver.drop(slots.index);
    if (!mounted) return;
    paintCards();
    paintTabs();
    refreshHero();
  });

  return {
    el,
    focusTarget,
    show() {
      mounted = true;
      opening = true;
      requestAnimationFrame(() => (opening = false));
      for (const scroller of [...scrollers, strip, swatchRow]) {
        scroller.scrollTop = 0;
        scroller.scrollLeft = 0;
      }
      inMatch = !!ctx.app?.isInMatch?.();
      browseOpen = null;
      hoverId = '';
      tryFinish = null;
      pendingFinish = null;
      modelKey = '';
      const state = ctx.app?.getState?.();
      setText(backWord, inMatch ? 'Back' : state === 'lobby' ? 'Room' : 'Home');
      setClass(el, 'sh-arsenal--match', inMatch);
      viewport.hidden = inMatch;
      finish.hidden = inMatch;
      writeNote();
      setText(finishNote, '');
      setDetails(false);
      // A profile the shell has not synced yet (a test, the viewer): the slot is picked now.
      applySaved(slots.sync(profileOf(), current()));
      stage.show();
      paintCards();
      paintTabs();
      paintFinish();
      present(current().primary);
    },
    hide() {
      mounted = false;
      saver.flush();
      hoverId = '';
      tryFinish = null;
      pendingFinish = null;
      modelKey = '';
      built.clear();
      // The gun fades out with the page; then the stage goes (over a match none was made).
      stage.hide();
    },
    /** Esc (a pad's B) is the shell's: it closes the page. */
    onEscape() {
      return false;
    },
    update(dt) {
      if (!inMatch) stage.render(dt, spinRate());
      else paintNote();
    },
    /** The match is over: the panel's own stage (and its WebGL context) is not needed until the panel opens again. */
    release() {
      stage.release();
    },
    dispose() {
      saver.flush();
      off();
      offProfile();
      stage.dispose();
      soldierPreview?.dispose();
      soldierPreview = null;
    },
  };
}
