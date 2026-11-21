// Loadout, v3 "gentle" (CONTRACT 9.12, owner-approved 2026-11-20): the kit is the menu and the weapon
// is the picture. The column on the left holds the slot row, LOADOUT, and the kit you carry as a short
// list (Primary, Sidearm, Tactical, Camo, Presets; Done); the selected item stands large on the right,
// turning on the panel's own stage, with its name, its tags, a line about it and five hairline bars.
// A slot's choices, the specs, the camos and the presets come only when asked for, in the same
// places: Enter on PRIMARY lists the primaries in place of the kit (each previewed against the one
// equipped, its specs under the bars; a press equips it), Enter on CAMO opens the camo row under the
// bars, Enter on PRESETS lists the presets. The loadout only ever changes through UI_SET_LOADOUT.
//
// The plate is opaque everywhere (over a match the HUD must not read through), so the weapon is drawn
// on the panel's own transparent stage (previewStage.js) and floats on the plate; stageHost.js keeps
// that stage: its caps, its lifetime, a lost WebGL context.

import './loadout.css';
import { EV } from '../../../../shared/events.js';
import { WEAPONS, PRIMARY_IDS, SECONDARY_IDS, TACTICAL_IDS, EQUIPMENT, MELEE, LETHAL_ID } from '../../../../shared/weapons.js';
import { LOADOUT_PRESETS, matchPreset, sanitizeLoadout } from '../../../../shared/loadouts.js';
import { UNLOCKS, CAMO_TINTS } from '../../../../shared/progression.js';
import { h, setText, setClass, focusEl } from './dom.js';
import { requestSound } from './controls.js';
import { ground } from './frame.js';
import { line, foot, bar, keepInView } from './v3.js';
import { weaponSpecs, equipmentSpecs, equipmentNotes, OPTIC_NAMES, slotStates, unlockState, unlockNote, statDeltaText, statCompareLabel, slotSaver, createSlotModel, PANEL_PLATES } from './model.js';
import { paintCamoSwatch } from './camoSwatch.js';
import { createStageHost } from './stageHost.js';

const CAMOS = UNLOCKS.filter((u) => u.kind === 'camo');

const STATS = [
  ['damage', 'Damage'],
  ['range', 'Range'],
  ['fireRate', 'Fire rate'],
  ['mobility', 'Mobility'],
  ['control', 'Control'],
];
/** The kit's slots: what each holds and the list a press opens. */
const SLOTS = [
  ['primary', 'Primary', PRIMARY_IDS],
  ['secondary', 'Sidearm', SECONDARY_IDS],
  ['tactical', 'Tactical', TACTICAL_IDS],
];
const SLOT_OF = Object.fromEntries(SLOTS.flatMap(([slot, , ids]) => ids.map((id) => [id, slot])));
const INSPECT_DELAY_MS = 90;
const itemName = (id) => (WEAPONS[id] ? WEAPONS[id].name : EQUIPMENT[id]?.name || id);

export function createLoadoutPanel(ctx, shell) {
  const current = () => sanitizeLoadout(ctx.game?.getLoadout?.() || ctx.settings.get('loadout'));
  /** What the column shows: the kit, a slot's list, the presets, or the kit with the camo row open. */
  let view = 'kit';
  let shown = '';
  let modelFor = '';
  let pending = false;
  let inspectTimer = null;
  let mounted = false;
  const reduceMotion = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  const spinRate = () => (reduceMotion && reduceMotion.matches ? 0 : 0.5);

  // ------------------------------------------------------------- the kit ---
  const kitLines = {};
  function kitLine(key, label, onClick) {
    const name = h('span.sh-vi__label');
    const el = h('button.sh-vi.sh-kit', { type: 'button', data: { kit: key, sound: 'click' }, onclick: onClick }, [h('span.sh-kit__slot', { text: label }), name]);
    el.addEventListener('pointermove', () => {
      if (document.activeElement !== el) focusEl(el);
    });
    el.addEventListener('focus', () => onKitFocus(key));
    kitLines[key] = { el, name };
    return el;
  }
  const done = line('Done', () => shell.closePanel(true), { quiet: true, sound: 'back', cls: 'sh-loadout__done' });
  const kit = h('nav.sh-v3__menu.sh-loadout__kit', { 'aria-label': 'Your kit' }, [
    ...SLOTS.map(([slot, label]) => kitLine(slot, label, () => openList(slot))),
    kitLine('camo', 'Camo', () => openCamo()),
    kitLine('presets', 'Presets', () => openPresets()),
    h('hr.sh-v3__rule'),
    done.el,
  ]);

  // ----------------------------------------------------- a slot's choices ---
  /** @type {Record<string, {el: HTMLElement, value: HTMLElement}>} */
  const rows = {};
  const listHead = h('div.sh-v3__kicker.sh-loadout__listhead');
  const back = line('Back', () => closeView(), { quiet: true, sound: 'back', cls: 'sh-loadout__back' });
  const lists = SLOTS.map(([slot, , ids]) => {
    const group = h('div.sh-loadout__group', { data: { slot } }, ids.map((id) => {
      const l = line(itemName(id), () => equip(slot, id), { cls: 'sh-arm', sound: 'confirm', value: true, data: { id, slot } });
      l.el.setAttribute('aria-pressed', 'false');
      l.el.addEventListener('pointerenter', () => inspect(id, true));
      l.el.addEventListener('focus', () => inspect(id, false));
      rows[id] = { el: l.el, value: l.value };
      return l.el;
    }));
    group.hidden = true;
    return group;
  });
  const list = h('nav.sh-v3__menu.sh-loadout__list', { 'aria-label': 'Choices' }, [listHead, ...lists, h('hr.sh-v3__rule'), back.el]);
  list.hidden = true;

  // ------------------------------------------------------------ presets ---
  const presetLines = LOADOUT_PRESETS.map((preset) => {
    const l = line(preset.name, () => applyPreset(preset), { cls: 'sh-preset', sound: 'confirm', value: true, data: { id: preset.id } });
    l.el.setAttribute('aria-pressed', 'false');
    l.el.addEventListener('focus', () => {
      setText(why, preset.desc);
      present(preset.loadout.primary, { compare: false });
    });
    return { preset, ...l };
  });
  const presetBack = line('Back', () => closeView(), { quiet: true, sound: 'back', cls: 'sh-loadout__back' });
  const presets = h('nav.sh-v3__menu.sh-loadout__presets', { 'aria-label': 'Presets' }, [h('div.sh-v3__kicker.sh-loadout__listhead', { text: 'Presets' }), ...presetLines.map((p) => p.el), h('hr.sh-v3__rule'), presetBack.el]);
  presets.hidden = true;

  /** One quiet line under the menu: a preset's desc, a slot's note, "Applies on your next spawn." */
  const why = h('p.sh-v3__note.sh-loadout__why', { 'aria-live': 'polite' });

  // ------------------------------------------------------- the slot row ---
  // Loadout slots: 1 always, 2 at level 5, 3 at level 15. An account's slots live on the server
  // (UI_SAVE_LOADOUT); a guest's one slot is the loadout kept on this browser. Which slot is being
  // edited, and whether a change may be saved into it, is the shell's slot model (I2).
  const slots = shell.loadoutSlots || createSlotModel();
  // One save per burst of changes: the server allows 6 account writes per 3 s.
  const saver = slotSaver((slot, loadout) => ctx.events.emit(EV.UI_SAVE_LOADOUT, { slot, loadout }));
  let slotNotes = ['', '', ''];
  const slotTabs = [0, 1, 2].map((i) => {
    // A locked or held slot keeps the focus (aria-disabled): the keys reach it and the line under the
    // menu says why it is shut.
    const b = h('button.sh-slot', { type: 'button', role: 'tab', data: { sound: 'toggle', slot: String(i) }, onclick: () => pickSlot(i) }, [h('span', { text: `Slot ${i + 1}` })]);
    b.addEventListener('focus', () => setText(why, slotNotes[i] || (i === slots.index ? 'The loadout you are editing.' : `Switch to loadout slot ${i + 1}.`)));
    b.addEventListener('blur', () => paintWhy());
    return b;
  });
  const slotRow = h('div.sh-loadout__slots', null, [h('span.sh-v3__kicker', { text: 'Loadout slot' }), h('div.sh-loadout__slottabs', { role: 'tablist', 'aria-label': 'Loadout slots' }, slotTabs)]);

  // ----------------------------------------------------------- the item ---
  const itemClass = h('div.sh-v3__kicker');
  const itemTitle = h('h3.sh-loadout__name');
  const itemTags = h('div.sh-v3__kicker.sh-loadout__tags');
  const itemDesc = h('p.sh-v3__note.sh-loadout__desc');
  const item = h('section.sh-loadout__item.sh-block', { style: '--sh-i: 1', 'aria-live': 'polite' }, [itemClass, itemTitle, itemTags, itemDesc]);
  const unavailable = h('div.sh-loadout__unavailable', null, [h('span.sh-v3__kicker', { text: 'Preview unavailable' }), h('p.sh-v3__note', { text: 'The weapon models did not load. The statistics below are still accurate.' })]);
  // The window stays clear of text: the stage fits the weapon to the whole rectangle.
  const viewport = h('div.sh-loadout__viewport.sh-block', { style: '--sh-i: 2' }, [unavailable]);
  const stage = createStageHost({
    host: viewport,
    load: () => import('./previewStage.js'),
    quality: () => ctx.engine?.getQuality?.() || null,
    inMatch: () => !!ctx.app?.isInMatch?.(),
    onEmpty: (on) => setClass(viewport, 'is-empty', on),
    report: (err) => ctx.debug?.reportError?.('shell:loadout-preview', err),
  });

  const bars = STATS.map(([key, label]) => {
    const b = bar('sh-statbar__bar');
    const mark = h('i.sh-statbar__mark', { 'aria-hidden': 'true' });
    b.el.append(mark);
    const value = h('b.sh-statbar__value.sh-num');
    const delta = h('em.sh-statbar__delta.sh-num');
    const el = h('div.sh-statbar', null, [h('div.sh-statbar__top', null, [h('span', { text: label }), value, delta]), b.el]);
    return { key, el, bar: b, mark, value, delta };
  });
  const vsEquipped = h('div.sh-v3__kicker.sh-loadout__vs');
  const barRow = h('div.sh-loadout__bars', null, bars.map((b) => b.el));
  const specs = h('dl.sh-loadout__specs');
  const notes = h('ul.sh-loadout__notes');

  // ------------------------------------------------------------- camos ---
  const camoName = h('b');
  const swatches = CAMOS.map((u) => {
    const sw = h(`button.sh-camo${CAMO_TINTS[u.id] === null ? '.sh-camo--stock' : ''}`, { type: 'button', data: { sound: 'confirm', id: u.id }, onclick: () => pickCamo(u) });
    // A small picture of the camo's own pattern (camoSwatch.js), not a flat colour.
    paintCamoSwatch(sw, u.id);
    sw.addEventListener('focus', () => paintCamoWhy(u));
    sw.addEventListener('pointerenter', () => paintCamoWhy(u));
    return { u, sw };
  });
  const camoRow = h('div.sh-loadout__camorow', { role: 'group', 'aria-label': 'Camo' }, swatches.map((x) => x.sw));
  const camos = h('div.sh-loadout__camos', null, [h('div.sh-v3__kicker.sh-loadout__camohead', null, [h('span', { text: 'Camo' }), camoName]), camoRow]);
  camos.hidden = true;
  const statBlock = h('section.sh-loadout__stats.sh-block', { style: '--sh-i: 3', 'aria-label': 'Statistics' }, [vsEquipped, barRow, specs, notes, camos]);

  // ---------------------------------------------------------------- page ---
  const carried = h('p.sh-v3__kicker.sh-loadout__carried.sh-block', { style: '--sh-i: 4', text: `Always carried: ${EQUIPMENT[LETHAL_ID].name} x ${EQUIPMENT[LETHAL_ID].count}, ${MELEE.name}` });
  const column = h('section.sh-loadout__col.sh-block', { style: '--sh-i: 0' }, [slotRow, h('h2.sh-v3__title.sh-loadout__heading', { text: 'Loadout' }), kit, list, presets, why]);
  const el = h('div.sh-modal.sh-loadout.sh-v3', { data: { view: 'kit' } }, [
    ground({ plate: PANEL_PLATES.loadout, always: true, cls: 'sh-loadout__ground' }),
    h('div.sh-loadout__veil', { 'aria-hidden': 'true' }),
    item,
    viewport,
    statBlock,
    column,
    foot('Done', () => shell.closePanel(true)),
    carried,
  ]);
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-label', 'Loadout');
  // Below 1000 px wide the page is one scrolling column: the focused line stays in view.
  keepInView(el);

  // ------------------------------------------------------------ preview ---
  /** One instance per item while the panel is open: inspecting back and forth builds nothing new. */
  const built = new Map();
  /** The equipped camo the preview shows (accounts; a guest's is stock). */
  function previewCamo() {
    const p = ctx.game?.getProfile?.();
    return p && p.kind === 'account' ? p.equipped?.camo || 'stock' : 'stock';
  }
  function modelOf(id) {
    const camo = previewCamo();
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
    if (!mounted || modelFor === id) return;
    modelFor = id;
    const object = modelOf(id);
    setClass(viewport, 'is-empty', !object);
    stage.set(object);
  }

  function paintSpecs(pairs) {
    specs.replaceChildren(...pairs.map(([label, value]) => h('div.sh-loadout__spec', null, [h('dt', { text: label }), h('dd.sh-num', { text: value })])));
  }

  /**
   * Shows one weapon or piece of equipment large: its name and tags, its bars (against the equipped
   * one while a list is open: `compare`), its specs (in a list, and always for equipment).
   */
  function present(id, { compare = view !== 'kit' && view !== 'camo' } = {}) {
    const loadout = current();
    const slot = SLOT_OF[id];
    if (!slot) return;
    shown = id;
    const equipped = loadout[slot] === id;
    for (const key of Object.keys(rows)) rows[key].el.dataset.shown = String(key === id);
    const weapon = WEAPONS[id];
    setClass(statBlock, 'is-equipment', !weapon);
    if (weapon) {
      const base = WEAPONS[loadout[slot]];
      setText(itemClass, weapon.classLabel);
      setText(itemTitle, weapon.name);
      setText(itemDesc, weapon.desc);
      setText(itemTags, [weapon.caliber, weapon.fireModeLabel, OPTIC_NAMES[weapon.optic] || weapon.optic].join(' · '));
      const diffs = [];
      for (const b of bars) {
        const v = weapon.ui[b.key];
        const ref = base ? base.ui[b.key] : v;
        b.bar.set(v / 100);
        setText(b.value, String(v));
        const diff = compare && !equipped ? v - ref : 0;
        diffs.push(diff);
        setText(b.delta, statDeltaText(diff));
        b.delta.dataset.sign = diff > 0 ? 'up' : diff < 0 ? 'down' : '';
        b.mark.style.left = `${ref}%`;
        setClass(b.mark, 'is-active', diff !== 0);
      }
      setText(vsEquipped, statCompareLabel(diffs));
      paintSpecs(weaponSpecs(weapon));
      notes.replaceChildren();
    } else {
      const eq = EQUIPMENT[id];
      setText(itemClass, 'Tactical grenade');
      setText(itemTitle, eq.name);
      setText(itemDesc, eq.desc);
      setText(itemTags, `x ${eq.count} · F to throw`);
      setText(vsEquipped, '');
      paintSpecs(equipmentSpecs(eq));
      notes.replaceChildren(...equipmentNotes(eq).map((t) => h('li', { text: t })));
    }
    // The specs are on demand: in a list (with the comparison), and for a grenade, which has no bars.
    setClass(statBlock, 'has-specs', compare || !weapon);
    showModel(id);
  }

  function inspect(id, delayed) {
    clearTimeout(inspectTimer);
    if (!id || (id === shown && view !== 'kit')) return;
    if (!delayed) return present(id);
    inspectTimer = setTimeout(() => present(id), INSPECT_DELAY_MS);
    return undefined;
  }

  /** A kit line took the focus: its item is the picture (the camo and the presets lines show the primary). */
  function onKitFocus(key) {
    if (view !== 'kit' && view !== 'camo') return;
    if (view === 'camo' && key !== 'camo') closeView(false);
    const loadout = current();
    present(SLOT_OF[loadout[key]] ? loadout[key] : loadout.primary, { compare: false });
  }

  // ------------------------------------------------------------- views ---
  /** Where the focus goes back to when a view closes. */
  let openedFrom = 'primary';
  function setView(next) {
    view = next;
    el.dataset.view = next;
    const listSlot = SLOTS.some(([slot]) => slot === next) ? next : null;
    kit.hidden = next !== 'kit' && next !== 'camo';
    list.hidden = !listSlot;
    presets.hidden = next !== 'presets';
    camos.hidden = next !== 'camo';
    for (const g of lists) g.hidden = g.dataset.slot !== listSlot;
    for (const [key, k] of Object.entries(kitLines)) setClass(k.el, 'is-open', key === next);
    if (listSlot) setText(listHead, SLOTS.find(([slot]) => slot === listSlot)[1]);
    paintWhy();
  }
  function openList(slot) {
    openedFrom = slot;
    setView(slot);
    const id = current()[slot];
    present(id);
    focusEl(rows[id]?.el);
  }
  function openCamo() {
    openedFrom = 'camo';
    setView('camo');
    const on = swatches.find((x) => x.sw.dataset.state === 'equipped') || swatches[0];
    focusEl(on.sw);
  }
  function openPresets() {
    openedFrom = 'presets';
    setView('presets');
    const preset = matchPreset(current());
    const line0 = presetLines.find((p) => preset && p.preset.id === preset.id) || presetLines[0];
    focusEl(line0.el);
  }
  /** Back to the kit, the focus on the line the view came from. */
  function closeView(focus = true) {
    const from = openedFrom;
    setView('kit');
    present(SLOT_OF[current()[from]] ? current()[from] : current().primary, { compare: false });
    if (focus) focusEl(kitLines[from]?.el);
  }

  function equip(slot, id) {
    clearTimeout(inspectTimer);
    const loadout = current();
    if (loadout[slot] !== id) ctx.events.emit(EV.UI_SET_LOADOUT, { loadout: { ...loadout, [slot]: id } });
    closeView();
  }
  function applyPreset(preset) {
    ctx.events.emit(EV.UI_SET_LOADOUT, { loadout: { ...preset.loadout } });
    closeView();
  }

  /** Put a slot's saved loadout in use (not a change to save: it is the saved copy). */
  function applySaved(loadout) {
    if (loadout) ctx.events.emit(EV.UI_SET_LOADOUT, { loadout: { ...loadout } });
  }
  function pickSlot(i) {
    const profile = ctx.game?.getProfile?.() || null;
    if (slotTabs[i].getAttribute('aria-disabled') === 'true') {
      requestSound(slotTabs[i], 'error');
      return;
    }
    saver.flush();
    const picked = slots.pick(i, profile);
    if (!picked) return;
    applySaved(picked.apply);
    paintAccount();
  }
  function pickCamo(u) {
    const profile = ctx.game?.getProfile?.() || null;
    if (unlockState(u.id, profile) === 'owned') ctx.events.emit(EV.UI_EQUIP, { kind: 'camo', id: u.id });
  }
  function paintCamoWhy(u) {
    const profile = ctx.game?.getProfile?.() || null;
    const config = ctx.game?.getAccountConfig?.() || null;
    const st = unlockState(u.id, profile);
    const note = st === 'owned' ? 'Press to equip.' : unlockNote(st, u.level, config);
    setText(why, `${u.name}${note ? `: ${note}` : ''}`);
  }

  /** The line under the menu when nothing in particular is focused. */
  function paintWhy() {
    if (view === 'presets') {
      const preset = matchPreset(current());
      setText(why, preset ? preset.desc : 'Custom loadout. Pick a preset to start from a proven kit.');
      return;
    }
    setText(why, pending ? 'Applies on your next spawn.' : '');
  }

  function paintAccount() {
    const profile = ctx.game?.getProfile?.() || null;
    const config = ctx.game?.getAccountConfig?.() || null;
    const states = slotStates(profile, config);
    slotNotes = states.map((st) => st.note);
    slotTabs.forEach((b, i) => {
      const st = states[i];
      setClass(b, 'is-active', i === slots.index);
      b.setAttribute('aria-selected', String(i === slots.index));
      b.setAttribute('aria-disabled', String(st.state !== 'open'));
      setClass(b, 'is-locked', st.state !== 'open');
      b.title = st.state === 'open' ? `Loadout slot ${i + 1}` : st.note;
    });
    let equipped = 'stock';
    for (const { u, sw } of swatches) {
      const st = unlockState(u.id, profile);
      if (st === 'equipped') equipped = u.id;
      sw.dataset.state = st;
      // A locked or held camo keeps the focus too: the line under the menu says what it takes.
      sw.setAttribute('aria-disabled', String(st === 'locked' || st === 'held'));
      sw.title = st === 'locked' || st === 'held' ? `${u.name}: ${unlockNote(st, u.level, config)}` : u.name;
      sw.setAttribute('aria-label', sw.title);
    }
    const name = CAMOS.find((u) => u.id === equipped)?.name || 'Stock';
    setText(camoName, name);
    setText(kitLines.camo.name, name);
  }

  function paintKit() {
    const loadout = current();
    for (const [slot, , ids] of SLOTS) {
      setText(kitLines[slot].name, itemName(loadout[slot]));
      for (const id of ids) {
        const on = loadout[slot] === id;
        setClass(rows[id].el, 'is-equipped', on);
        rows[id].el.setAttribute('aria-pressed', String(on));
        setText(rows[id].value, on ? 'Equipped' : '');
      }
    }
    const preset = matchPreset(loadout);
    setText(kitLines.presets.name, preset ? preset.name : 'Custom');
    for (const p of presetLines) {
      const on = !!preset && p.preset.id === preset.id;
      p.el.setAttribute('aria-pressed', String(on));
      setText(p.value, on ? 'In use' : '');
    }
    paintWhy();
  }

  // --------------------------------------------------------------- keys ---
  // The page takes its own arrows (no line sits in a keys.js data-nav group): Up / Down walk the
  // shown menu and stop at its ends; Up from its first line reaches the slot row, Down from the slot
  // row comes back; Left / Right walk the slot row and the camo row; Right on a kit line opens it,
  // Left in a list goes back. A pad's d-pad arrives as the same keys (core/input dispatchMenuKey).
  function menuLines() {
    const menu = view === 'presets' ? presets : view === 'kit' || view === 'camo' ? kit : list;
    return [...menu.querySelectorAll('button')].filter((b) => !b.hidden && !b.closest('[hidden]') && !b.disabled);
  }
  function move(target) {
    if (!target) return;
    focusEl(target);
    requestSound(target, 'hover');
  }
  function onKey(e) {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    const k = e.key;
    if (k !== 'ArrowUp' && k !== 'ArrowDown' && k !== 'ArrowLeft' && k !== 'ArrowRight') return;
    const at = document.activeElement;
    const lines = menuLines();
    const consume = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    const tab = slotTabs.indexOf(at);
    if (tab >= 0) {
      consume();
      if (k === 'ArrowLeft' || k === 'ArrowRight') move(slotTabs[tab + (k === 'ArrowRight' ? 1 : -1)]);
      else if (k === 'ArrowDown') move(lines[0]);
      return;
    }
    const sw = swatches.findIndex((x) => x.sw === at);
    if (sw >= 0) {
      consume();
      if (k === 'ArrowLeft' || k === 'ArrowRight') move(swatches[sw + (k === 'ArrowRight' ? 1 : -1)]?.sw);
      else if (k === 'ArrowUp') closeView();
      return;
    }
    const i = lines.indexOf(at);
    if (i < 0) {
      // Nothing of the page has the focus: the first arrow lands on the first line.
      consume();
      move(lines[0]);
      return;
    }
    consume();
    if (k === 'ArrowDown') move(lines[i + 1]);
    else if (k === 'ArrowUp') move(i === 0 && (view === 'kit' || view === 'camo') ? slotTabs[slots.index] : lines[i - 1]);
    else if (k === 'ArrowRight' && at.classList.contains('sh-kit')) at.click();
    else if (k === 'ArrowLeft' && view !== 'kit' && view !== 'camo') closeView();
  }
  el.addEventListener('keydown', onKey);

  // ------------------------------------------------------------- events ---
  const offProfile = ctx.events.on(EV.PROFILE, () => {
    if (!mounted) return;
    paintAccount();
    // A new camo shows on the gun being looked at at once.
    modelFor = '';
    if (shown) showModel(shown);
  });
  const off = ctx.events.on(EV.LOADOUT_CHANGED, (p) => {
    pending = !!p.pending;
    // An account's change goes into the slot being edited, once that slot is known (a guest's
    // slot 1 is never sent); back to the saved copy, nothing is saved.
    const profile = ctx.game?.getProfile?.();
    if (slots.shouldSave(profile, p.loadout)) saver.change(slots.index, p.loadout);
    else saver.drop(slots.index);
    if (!mounted) return;
    paintKit();
    // A preset may have replaced the item being looked at.
    const focusKey = document.activeElement?.dataset?.kit;
    const loadout = current();
    present(focusKey && SLOT_OF[loadout[focusKey]] ? loadout[focusKey] : loadout.primary, { compare: false });
  });

  return {
    el,
    focusTarget: () => kitLines.primary.el,
    show() {
      mounted = true;
      pending = false;
      shown = '';
      modelFor = '';
      openedFrom = 'primary';
      // A profile the shell has not synced yet (a test, the viewer): the slot is picked now.
      applySaved(slots.sync(ctx.game?.getProfile?.() || null, current()));
      setClass(el, 'sh-loadout--match', !!ctx.app?.isInMatch?.());
      stage.show();
      setView('kit');
      paintKit();
      paintAccount();
      present(current().primary, { compare: false });
    },
    hide() {
      mounted = false;
      saver.flush();
      clearTimeout(inspectTimer);
      modelFor = '';
      built.clear();
      // The weapon fades out with the page; then the stage goes (over a match it is kept, empty).
      stage.hide();
    },
    /** Esc (a pad's B): a list, the presets or the camo row close back to the kit; at the kit the shell closes the page. */
    onEscape() {
      if (view === 'kit') return false;
      requestSound(el, 'back');
      closeView();
      return true;
    },
    update(dt) {
      stage.render(dt, spinRate());
    },
    /** The match is over: the panel's own stage (and its WebGL context) is not needed until the panel opens again. */
    release() {
      stage.release();
    },
    dispose() {
      saver.flush();
      off();
      offProfile();
      clearTimeout(inspectTimer);
      stage.dispose();
    },
  };
}
