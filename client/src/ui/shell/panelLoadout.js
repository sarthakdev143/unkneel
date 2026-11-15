// Loadout editor (CONTRACT 9.12): presets, the three slots, stat bars from
// WeaponDef.ui and a turning 3D preview. Hover or focus inspects a weapon,
// a click equips it. The loadout only ever changes through UI_SET_LOADOUT.
//
// The preview is the engine's (ctx.engine.setPreview draws into a clear window
// of this panel on the main canvas) wherever nothing else is on screen: menu
// and lobby. Over a match the HUD sits between the canvas and this panel, so
// a window onto the canvas would show the crosshair across the weapon: there
// the panel is opaque and draws the weapon on its own small stage instead.

import './loadout.css';
import { EV } from '../../../../shared/events.js';
import { WEAPONS, PRIMARY_IDS, SECONDARY_IDS, TACTICAL_IDS, EQUIPMENT, MELEE, LETHAL_ID } from '../../../../shared/weapons.js';
import { LOADOUT_PRESETS, matchPreset, sanitizeLoadout } from '../../../../shared/loadouts.js';
import { UNLOCKS, CAMO_TINTS } from '../../../../shared/progression.js';
import { h, icon, setText, setClass } from './dom.js';
import { button } from './controls.js';
import { kicker, hint } from './frame.js';
import { weaponGlyph } from './glyphs.js';
import { weaponSpecs, equipmentSpecs, equipmentNotes, OPTIC_NAMES, slotStates, unlockState, slotSaver, createSlotModel } from './model.js';
import { paintCamoSwatch } from './camoSwatch.js';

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
  let stage = null;
  let stageLoading = false;
  let mounted = false;
  let viaEngine = false;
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
  const lists = h('aside.sh-loadout__lists.bl-panel.bl-panel--ticks.sh-block', { style: '--sh-i: 1', data: { nav: 'v' }, 'aria-label': 'Weapons' },
    SLOTS.map(([slot, title, ids]) => h('section.sh-loadout__slot', null, [h('header.sh-loadout__slothead', null, [kicker(title)]), h('div.bl-list', null, ids.map((id) => armRow(slot, id)))])),
  );
  lists.addEventListener('pointerleave', () => inspect(current()[lastSlot], true));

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
  const itemState = h('span.bl-tag');
  const unavailable = h('div.sh-loadout__unavailable', null, [h('span.bl-label', { text: 'Preview unavailable' }), h('p.sh-note', { text: 'The weapon models did not load. The statistics below are still accurate.' })]);
  // The window stays clear of text: the engine fits the weapon to the whole rectangle.
  const viewport = h('div.sh-loadout__viewport.bl-panel.bl-panel--ticks.sh-block', { style: '--sh-i: 2' }, [unavailable]);
  const item = h('header.sh-loadout__item.sh-block', { style: '--sh-i: 2' }, [
    h('div.sh-loadout__title', null, [itemClass, itemName]),
    h('div.sh-loadout__facts', null, [h('div.sh-loadout__tagrow', null, [itemTags, itemState]), itemDesc]),
  ]);

  const bars = STATS.map(([key, label]) => {
    const fill = h('span');
    const mark = h('i.sh-statbar__mark');
    const value = h('span.sh-statbar__value.sh-num');
    const delta = h('span.sh-statbar__delta.sh-num');
    const el = h('div.sh-statbar', null, [h('span.sh-statbar__label', { text: label }), h('div.sh-statbar__track', null, [h('div.bl-bar.bl-bar--neutral.bl-bar--segmented', null, [fill]), mark]), value, delta]);
    return { key, el, fill, mark, value, delta };
  });
  const statBlock = h('div.sh-loadout__stats', null, bars.map((b) => b.el));
  const specs = h('dl.sh-loadout__specs');
  const notes = h('ul.sh-loadout__notes');
  const data = h('section.sh-loadout__data.bl-panel.sh-block', { style: '--sh-i: 3', 'aria-label': 'Statistics' }, [statBlock, specs, notes]);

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
    if (viaEngine) {
      ctx.engine.setPreview(object ? { object, element: viewport, spin: spinRate(), fov: 30 } : null);
      return undefined;
    }
    // Over a match, or without an engine preview: the shell's own small stage.
    if (stage) return stage.set(object);
    if (!object || stageLoading) return undefined;
    stageLoading = true;
    import('./previewStage.js').then(
      (mod) => {
        stageLoading = false;
        try {
          stage = mod.createPreviewStage(viewport);
          // The inspected item may have changed while the module loaded.
          modelFor = '';
          if (mounted) showModel(shown);
        } catch (err) {
          setClass(viewport, 'is-empty', true);
          ctx.debug?.reportError?.('shell:loadout-preview', err);
        }
      },
      (err) => {
        stageLoading = false;
        setClass(viewport, 'is-empty', true);
        ctx.debug?.reportError?.('shell:loadout-preview', err);
      },
    );
    return undefined;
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
    setText(itemState, equipped ? 'Equipped' : 'Click to equip');
    setClass(itemState, 'bl-tag--accent', equipped);
    const weapon = WEAPONS[id];
    if (weapon) {
      const base = WEAPONS[loadout[slot]];
      setText(itemClass, weapon.classLabel);
      setText(itemName, weapon.name);
      setText(itemDesc, weapon.desc);
      itemTags.replaceChildren(...[weapon.caliber, weapon.fireModeLabel, OPTIC_NAMES[weapon.optic] || weapon.optic].map((t) => h('span.bl-tag', { text: t })));
      for (const bar of bars) {
        const v = weapon.ui[bar.key];
        const ref = base ? base.ui[bar.key] : v;
        bar.fill.style.transform = `scaleX(${(v / 100).toFixed(3)})`;
        setText(bar.value, String(v));
        const diff = equipped ? 0 : v - ref;
        setText(bar.delta, diff === 0 ? '' : diff > 0 ? `+${diff}` : `−${-diff}`);
        bar.delta.dataset.sign = diff > 0 ? 'up' : diff < 0 ? 'down' : '';
        bar.mark.style.left = `${ref}%`;
        setClass(bar.mark, 'is-active', diff !== 0);
      }
      setClass(data, 'is-equipment', false);
      paintSpecs(weaponSpecs(weapon));
    } else {
      const item = EQUIPMENT[id];
      setText(itemClass, 'Tactical grenade');
      setText(itemName, item.name);
      setText(itemDesc, item.desc);
      itemTags.replaceChildren(h('span.bl-tag', { text: `x ${item.count}` }), h('span.bl-tag', { text: 'F to throw' }));
      setClass(data, 'is-equipment', true);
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
  const acct = h('div.sh-loadout__acct.sh-block', { style: '--sh-i: 1' }, [
    h('div.sh-loadout__acctgroup', null, [h('span.bl-label', { text: 'Loadout slot' }), slotRow]),
    h('div.sh-loadout__acctgroup.sh-loadout__acctgroup--camo', null, [h('span.bl-label', null, ['Camo ', camoName]), camoRow]),
  ]);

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
    const states = slotStates(profile);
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
      sw.title = st === 'locked' ? `${u.name}: Level ${u.level}` : st === 'held' ? `${u.name}: sign in to keep` : u.name;
      sw.setAttribute('aria-label', sw.title);
    }
    setText(camoName, CAMOS.find((u) => u.id === equipped)?.name || 'Stock');
  }

  // -------------------------------------------------------------- footer ---
  const carried = h('p.sh-loadout__carried', { text: `Always carried: ${EQUIPMENT[LETHAL_ID].name} x ${EQUIPMENT[LETHAL_ID].count}, ${MELEE.name}` });
  const pendingNote = h('p.sh-loadout__pending', { text: 'Applies on your next spawn.' });
  const done = button('Done', { variant: 'primary', size: 'lg', sound: 'back', onClick: () => shell.closePanel(true) });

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

  const el = h('div.sh-modal.sh-loadout', null, [
    h('div.sh-loadout__shade.sh-block'),
    h('header.sh-loadout__head.sh-block', { style: '--sh-i: 0' }, [
      h('div.sh-loadout__titles', null, [kicker('Armoury'), h('h2.bl-title', { text: 'Loadout' })]),
      h('div.sh-loadout__presetblock', null, [h('div.sh-loadout__presetrow', null, [h('span.bl-label', { text: 'Presets' }), presets]), presetNote]),
    ]),
    acct,
    h('div.sh-loadout__body', null, [lists, h('div.sh-loadout__stage', null, [item, viewport, data])]),
    h('footer.sh-loadout__foot.sh-block', { style: '--sh-i: 4' }, [
      h('div.sh-loadout__footnotes', null, [carried, pendingNote]),
      h('div.sh-loadout__footright', null, [hint('Esc', 'Close'), done]),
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
      const overMatch = !!ctx.app?.isInMatch?.();
      viaEngine = !overMatch && typeof ctx.engine?.setPreview === 'function';
      setClass(el, 'sh-loadout--match', overMatch);
      setClass(viewport, 'is-fallback', !viaEngine);
      shell.setHole(viaEngine ? viewport : null);
      paintEquipped();
      paintAccount();
      present(current().primary);
    },
    hide() {
      mounted = false;
      saver.flush();
      clearTimeout(inspectTimer);
      shell.setHole(null);
      modelFor = '';
      if (viaEngine) ctx.engine?.setPreview?.(null);
      stage?.set(null);
      built.clear();
    },
    update(dt) {
      if (stage && !viaEngine) stage.render(dt, spinRate());
    },
    /** The match is over: the panel's own stage (and its WebGL context) is not needed until the next one. */
    release() {
      if (mounted && !viaEngine) return;
      stage?.dispose();
      stage = null;
    },
    dispose() {
      saver.flush();
      off();
      offProfile();
      clearTimeout(inspectTimer);
      stage?.dispose();
      stage = null;
    },
  };
}
