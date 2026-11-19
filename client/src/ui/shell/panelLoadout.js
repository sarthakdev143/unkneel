// Loadout editor (CONTRACT 9.12): presets, the three slots, stat bars from
// WeaponDef.ui and a turning 3D preview. Hover or focus inspects a weapon,
// a click equips it. The loadout only ever changes through UI_SET_LOADOUT.
//
// A full-screen page on the armoury plate: the weapons as a numbered list down
// the left, the inspected weapon large on the right with its numbers on
// hairlines under it, the camos as a row of small swatches. The plate is
// opaque everywhere (over a match the HUD must not read through), so the
// weapon is drawn on the panel's own transparent stage (previewStage.js) and
// floats on the plate; a window onto the main canvas would only show the
// plate's hole. stageHost.js keeps that stage: its caps, its lifetime, a lost
// WebGL context.

import './loadout.css';
import { EV } from '../../../../shared/events.js';
import { WEAPONS, PRIMARY_IDS, SECONDARY_IDS, TACTICAL_IDS, EQUIPMENT, MELEE, LETHAL_ID } from '../../../../shared/weapons.js';
import { LOADOUT_PRESETS, matchPreset, sanitizeLoadout } from '../../../../shared/loadouts.js';
import { UNLOCKS, CAMO_TINTS } from '../../../../shared/progression.js';
import { h, icon, setText, setClass } from './dom.js';
import { button } from './controls.js';
import { GAME_NAME } from '../../../../shared/constants.js';
import { kicker, ground, bindScrollFade } from './frame.js';
import { weaponGlyph } from './glyphs.js';
import { equipButtonState, weaponSpecs, equipmentSpecs, equipmentNotes, OPTIC_NAMES, slotStates, unlockState, unlockNote, statDeltaText, statCompareLabel, slotSaver, createSlotModel, PANEL_PLATES } from './model.js';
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
const SLOTS = [
  ['primary', 'Primary', PRIMARY_IDS],
  ['secondary', 'Sidearm', SECONDARY_IDS],
  ['tactical', 'Tactical', TACTICAL_IDS],
];
const SLOT_OF = Object.fromEntries(SLOTS.flatMap(([slot, , ids]) => ids.map((id) => [id, slot])));
const INSPECT_DELAY_MS = 90;

export function createLoadoutPanel(ctx, shell) {
  const current = () => sanitizeLoadout(ctx.game?.getLoadout?.() || ctx.settings.get('loadout'));
  let shown = '';
  let modelFor = '';
  let lastSlot = 'primary';
  let pending = false;
  let inspectTimer = null;
  let mounted = false;
  const reduceMotion = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  const spinRate = () => (reduceMotion && reduceMotion.matches ? 0 : 0.5);

  // --------------------------------------------------------------- lists ---
  /** @type {Record<string, HTMLElement>} */
  const rows = {};
  function armRow(slot, id) {
    const weapon = WEAPONS[id];
    const name = weapon ? weapon.name : EQUIPMENT[id].name;
    const sub = weapon ? `${weapon.classLabel}  /  ${weapon.fireModeLabel}` : `Tactical  /  x ${EQUIPMENT[id].count}`;
    const row = h('button.bl-list__row.bl-list__row--action.sh-arm', { type: 'button', data: { sound: 'confirm', id }, 'aria-pressed': 'false', onclick: () => equip(slot, id) }, [
      weaponGlyph(id),
      h('span.sh-arm__text', null, [h('span.sh-arm__name', { text: name }), h('span.sh-arm__sub', { text: sub })]),
      h('span.bl-tag.bl-tag--accent.sh-arm__tag', { text: 'Equipped' }),
    ]);
    row.addEventListener('pointerenter', () => inspect(id, true));
    row.addEventListener('focus', () => inspect(id, false));
    rows[id] = row;
    return row;
  }
  const lists = h('aside.sh-loadout__lists.sh-block', { style: '--sh-i: 1', data: { nav: 'v' }, 'aria-label': 'Weapons' },
    SLOTS.map(([slot, title, ids]) => h('section.sh-loadout__slot', null, [h('header.sh-loadout__slothead', null, [kicker(title)]), h('div.bl-list', null, ids.map((id) => armRow(slot, id)))])),
  );
  // The inspected weapon stays on show when the pointer leaves the list: the EQUIP button by its
  // name is on the way (B5), and it must still be that weapon's when the pointer gets there.

  // -------------------------------------------------------------- presets ---
  const presetNote = h('p.sh-loadout__presetnote');
  const presetButtons = LOADOUT_PRESETS.map((preset) => {
    const b = h('button.sh-preset', { type: 'button', text: preset.name, 'aria-pressed': 'false', data: { sound: 'confirm' }, onclick: () => ctx.events.emit(EV.UI_SET_LOADOUT, { loadout: { ...preset.loadout } }) });
    b.addEventListener('pointerenter', () => setText(presetNote, preset.desc));
    b.addEventListener('focus', () => setText(presetNote, preset.desc));
    return b;
  });
  const presets = h('div.sh-loadout__presets', { data: { nav: 'h' }, role: 'group', 'aria-label': 'Presets' }, presetButtons);
  presets.addEventListener('pointerleave', paintPresets);

  // ------------------------------------------------------------- preview ---
  const itemClass = h('div.sh-kicker');
  const itemName = h('h3.sh-loadout__name');
  const itemTags = h('div.sh-loadout__tags');
  const itemDesc = h('p.sh-loadout__desc');
  // The EQUIP button by the weapon's name (B5): EQUIPPED and disabled when it is the one in use.
  const equipBtn = h('button.bl-btn.bl-btn--primary.bl-btn--sm.sh-loadout__equip', { type: 'button', data: { sound: 'confirm' }, onclick: () => shown && SLOT_OF[shown] && equip(SLOT_OF[shown], shown) });
  const unavailable = h('div.sh-loadout__unavailable', null, [h('span.bl-label', { text: 'Preview unavailable' }), h('p.sh-note', { text: 'The weapon models did not load. The statistics below are still accurate.' })]);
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
  const item = h('header.sh-loadout__item.sh-block', { style: '--sh-i: 2' }, [
    h('div.sh-loadout__title', null, [itemClass, h('div.sh-loadout__namerow', null, [itemName, equipBtn])]),
    h('div.sh-loadout__facts', null, [h('div.sh-loadout__tagrow', null, [itemTags]), itemDesc]),
  ]);

  const bars = STATS.map(([key, label]) => {
    const fill = h('span');
    const mark = h('i.sh-statbar__mark');
    const value = h('span.sh-statbar__value.sh-num');
    const delta = h('span.sh-statbar__delta.sh-num');
    const el = h('div.sh-statbar', null, [h('span.sh-statbar__label', { text: label }), h('div.sh-statbar__track', null, [h('div.bl-bar.bl-bar--neutral.bl-bar--segmented', null, [fill]), mark]), value, delta]);
    return { key, el, fill, mark, value, delta };
  });
  const vsEquipped = h('p.sh-loadout__vs');
  const statBlock = h('div.sh-loadout__stats', null, [vsEquipped, ...bars.map((b) => b.el)]);
  const specs = h('dl.sh-loadout__specs');
  const notes = h('ul.sh-loadout__notes');
  const data = h('section.sh-loadout__data.sh-block', { style: '--sh-i: 3', 'aria-label': 'Statistics' }, [specs, statBlock, notes]);

  function paintSpecs(pairs) {
    specs.replaceChildren(...pairs.map(([label, value]) => h('div.sh-loadout__spec', null, [h('dt', { text: label }), h('dd.sh-num', { text: value })])));
  }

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

  /** Fills the preview and data panels for one weapon or piece of equipment. */
  function present(id) {
    const loadout = current();
    const slot = SLOT_OF[id];
    if (!slot) return;
    shown = id;
    lastSlot = slot;
    const equipped = loadout[slot] === id;
    for (const key of Object.keys(rows)) rows[key].dataset.shown = String(key === id);
    const state = equipButtonState(equipped);
    setText(equipBtn, state.label);
    equipBtn.disabled = state.disabled;
    const weapon = WEAPONS[id];
    if (weapon) {
      const base = WEAPONS[loadout[slot]];
      setText(itemClass, weapon.classLabel);
      setText(itemName, weapon.name);
      setText(itemDesc, weapon.desc);
      itemTags.replaceChildren(...[weapon.caliber, weapon.fireModeLabel, OPTIC_NAMES[weapon.optic] || weapon.optic].map((t) => h('span.bl-tag', { text: t })));
      const diffs = [];
      for (const bar of bars) {
        const v = weapon.ui[bar.key];
        const ref = base ? base.ui[bar.key] : v;
        bar.fill.style.transform = `scaleX(${(v / 100).toFixed(3)})`;
        setText(bar.value, String(v));
        const diff = equipped ? 0 : v - ref;
        diffs.push(diff);
        setText(bar.delta, statDeltaText(diff));
        bar.delta.dataset.sign = diff > 0 ? 'up' : diff < 0 ? 'down' : '';
        bar.mark.style.left = `${ref}%`;
        setClass(bar.mark, 'is-active', diff !== 0);
      }
      setText(vsEquipped, statCompareLabel(diffs));
      setClass(data, 'is-equipment', false);
      paintSpecs(weaponSpecs(weapon));
    } else {
      const item = EQUIPMENT[id];
      setText(itemClass, 'Tactical grenade');
      setText(itemName, item.name);
      setText(itemDesc, item.desc);
      itemTags.replaceChildren(h('span.bl-tag', { text: `x ${item.count}` }), h('span.bl-tag', { text: 'F to throw' }));
      setClass(data, 'is-equipment', true);
      setText(vsEquipped, '');
      for (const bar of bars) {
        setText(bar.delta, '');
        bar.delta.dataset.sign = '';
        setClass(bar.mark, 'is-active', false);
      }
      paintSpecs(equipmentSpecs(item));
      notes.replaceChildren(...equipmentNotes(item).map((line) => h('li', { text: line })));
    }
    showModel(id);
  }

  function inspect(id, delayed) {
    clearTimeout(inspectTimer);
    if (!id || id === shown) return;
    if (!delayed) return present(id);
    inspectTimer = setTimeout(() => present(id), INSPECT_DELAY_MS);
    return undefined;
  }

  function equip(slot, id) {
    clearTimeout(inspectTimer);
    const loadout = current();
    if (loadout[slot] !== id) ctx.events.emit(EV.UI_SET_LOADOUT, { loadout: { ...loadout, [slot]: id } });
    shown = '';
    present(id);
  }

  // ------------------------------------------------- slots and camo (accounts) ---
  // Loadout slots: 1 always, 2 at level 5, 3 at level 15. An account's slots live on the server
  // (UI_SAVE_LOADOUT); a guest's one slot is the loadout kept on this browser. Which slot is being
  // edited, and whether a change may be saved into it, is the shell's slot model (I2).
  const slots = shell.loadoutSlots || createSlotModel();
  // One save per burst of changes: the server allows 6 account writes per 3 s.
  const saver = slotSaver((slot, loadout) => ctx.events.emit(EV.UI_SAVE_LOADOUT, { slot, loadout }));
  const slotTabs = [0, 1, 2].map((i) => {
    const note = h('span.sh-slot__note');
    const b = h('button.sh-slot', { type: 'button', role: 'tab', data: { sound: 'toggle' }, onclick: () => pickSlot(i) }, [h('span.sh-slot__label', { text: `Slot ${i + 1}` }), note]);
    return { b, note };
  });
  const slotRow = h('div.sh-loadout__slots', { role: 'tablist', 'aria-label': 'Loadout slots', data: { nav: 'h' } }, slotTabs.map((t) => t.b));
  const camoName = h('span.sh-loadout__camoname');
  const swatches = CAMOS.map((u) => {
    const sw = h(`button.sh-camo${CAMO_TINTS[u.id] === null ? '.sh-camo--stock' : ''}`, { type: 'button', data: { sound: 'confirm' }, onclick: () => pickCamo(u) });
    // A small picture of the camo's own pattern (camoSwatch.js), not a flat colour.
    paintCamoSwatch(sw, u.id);
    sw.append(h('span.sh-camo__lock', { 'aria-hidden': 'true' }, [icon('lock')]));
    return { u, sw };
  });
  const camoRow = h('div.sh-loadout__camos', { data: { nav: 'h' }, role: 'group', 'aria-label': 'Camo' }, swatches.map((x) => x.sw));
  // The slots stand under the page title; the camos under the weapon's numbers.
  const slotGroup = h('div.sh-loadout__slotgroup', null, [h('span.bl-label', { text: 'Loadout slot' }), slotRow]);
  const camoGroup = h('div.sh-loadout__camogroup.sh-block', { style: '--sh-i: 3' }, [h('span.bl-label', null, ['Camo ', camoName]), camoRow]);

  /** Put a slot's saved loadout in use (not a change to save: it is the saved copy). */
  function applySaved(loadout) {
    if (loadout) ctx.events.emit(EV.UI_SET_LOADOUT, { loadout: { ...loadout } });
  }

  function pickSlot(i) {
    const profile = ctx.game?.getProfile?.() || null;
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

  function paintAccount() {
    const profile = ctx.game?.getProfile?.() || null;
    const config = ctx.game?.getAccountConfig?.() || null;
    const states = slotStates(profile, config);
    slotTabs.forEach((t, i) => {
      const st = states[i];
      setClass(t.b, 'is-active', i === slots.index);
      t.b.setAttribute('aria-selected', String(i === slots.index));
      t.b.disabled = st.state !== 'open';
      setClass(t.b, 'is-held', st.state === 'held');
      setText(t.note, st.note);
      t.b.title = st.state === 'open' ? `Loadout slot ${i + 1}` : st.note;
    });
    let equipped = 'stock';
    for (const { u, sw } of swatches) {
      const st = unlockState(u.id, profile);
      if (st === 'equipped') equipped = u.id;
      sw.dataset.state = st;
      sw.disabled = st === 'locked' || st === 'held';
      sw.title = st === 'locked' || st === 'held' ? `${u.name}: ${unlockNote(st, u.level, config)}` : u.name;
      sw.setAttribute('aria-label', sw.title);
    }
    setText(camoName, CAMOS.find((u) => u.id === equipped)?.name || 'Stock');
  }

  // -------------------------------------------------------------- footer ---
  const carried = h('p.sh-loadout__carried', { text: `Always carried: ${EQUIPMENT[LETHAL_ID].name} x ${EQUIPMENT[LETHAL_ID].count}, ${MELEE.name}` });
  const pendingNote = h('p.sh-loadout__pending', { text: 'Applies on your next spawn.' });
  // One way out (B5): DONE, with the Esc hint folded into it.
  const done = button('Done', { variant: 'primary', kbd: 'Esc', sound: 'back', onClick: () => shell.closePanel(true) });

  function paintPresets() {
    const preset = matchPreset(current());
    presetButtons.forEach((b, i) => {
      const on = !!preset && LOADOUT_PRESETS[i].id === preset.id;
      setClass(b, 'is-active', on);
      b.setAttribute('aria-pressed', String(on));
    });
    setText(presetNote, preset ? preset.desc : 'Custom loadout. Pick a preset to start from a proven kit.');
  }

  function paintEquipped() {
    const loadout = current();
    for (const [slot, , ids] of SLOTS) {
      for (const id of ids) {
        const on = loadout[slot] === id;
        setClass(rows[id], 'is-active', on);
        rows[id].setAttribute('aria-pressed', String(on));
      }
    }
    paintPresets();
    setClass(pendingNote, 'is-active', pending);
  }

  const stageCol = h('div.sh-loadout__stage', null, [item, viewport, data, camoGroup]);
  bindScrollFade(lists);
  bindScrollFade(stageCol);

  const el = h('div.sh-modal.sh-loadout', null, [
    ground({ plate: PANEL_PLATES.loadout, always: true, cls: 'sh-loadout__ground' }),
    h('header.sh-loadout__head.sh-block', { style: '--sh-i: 0' }, [
      h('div.sh-loadout__titles', null, [h('div.sh-dialog__brand', { text: GAME_NAME }), h('h2.sh-loadout__heading', { text: 'Loadout' }), slotGroup]),
      h('div.sh-loadout__presetblock', null, [h('div.sh-loadout__presetrow', null, [h('span.bl-label', { text: 'Presets' }), presets]), presetNote]),
    ]),
    h('div.sh-loadout__body', null, [lists, stageCol]),
    h('footer.sh-loadout__foot.sh-block', { style: '--sh-i: 4' }, [
      h('div.sh-loadout__footnotes', null, [carried, pendingNote]),
      h('div.sh-loadout__footright', null, [done]),
    ]),
  ]);
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-label', 'Loadout');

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
    paintEquipped();
    // A preset may have replaced the slot being looked at.
    shown = '';
    present(current()[lastSlot]);
  });

  return {
    el,
    focusTarget: () => rows[current().primary],
    show() {
      mounted = true;
      pending = false;
      shown = '';
      modelFor = '';
      lastSlot = 'primary';
      // A profile the shell has not synced yet (a test, the viewer): the slot is picked now.
      applySaved(slots.sync(ctx.game?.getProfile?.() || null, current()));
      setClass(el, 'sh-loadout--match', !!ctx.app?.isInMatch?.());
      stage.show();
      paintEquipped();
      paintAccount();
      present(current().primary);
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
