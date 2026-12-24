// Settings v3, "a gentle flow" (CONTRACT 9.12; gentle.js, gentle.css, settingsModel.js), after the
// 2026-11-21 friction pass. Seven categories first, like the Pause (each says what it holds as it is
// selected); a category opens on all its rows at once, its essentials first: no fold, two levels at
// most. Controls is one of them and shows the key list (panelControls.createKeyList). The selected
// row's one explanation stands in the page's tip under the rows, so no row grows. A slider's number
// can be clicked and typed; a row that is not at its default shows a reset mark. The crosshair preview
// stands at the centre of the screen; the HUD size is drawn on the HUD's corners. Every persisted
// setting except the callsign, the loadout, the keys and hold or toggle (Controls) is here. Values
// are written only by emitting UI_SET_SETTING; the rows follow SETTINGS_CHANGED.
//
// Keys: Up / Down (d-pad) walk the lines, Left / Right step the selected row's value, Enter (pad A)
// opens a category, cycles a choice or (a keyboard) types a slider's value, Backspace or Delete (pad
// Y) puts the selected row back to its default, Esc (pad B) steps back one level.

import { EV } from '../../../../shared/events.js';
import { CROSSHAIR_KEYS, readCrosshair } from '../../../../shared/crosshair.js';
import { h, focusEl } from './dom.js';
import { requestSound } from './controls.js';
import { createGentlePage, stepLine, linesOf, createWindow, createSelection, LINE, padPresent, watchPads, nextFrame, dropFrame, inIdle } from './gentle.js';
import { createKeyList } from './panelControls.js';
import { SETTINGS_CATEGORIES, visibleRows } from './settingsModel.js';
import { createCrosshairPreview } from './crosshairPreview.js';
import { createHudPreview } from './hudPreview.js';
import { styleIconSvg } from './settingsIcons.js';

export { styleIconSvg };
import { createSettingsRows } from './settingsRows.js';
import { createSettingsMenu } from './settingsMenu.js';
import { portalOwnsFullscreen } from './model.js';

/** Pad Y (the standard mapping's button 3): puts the selected row back to its default. */
const PAD_RESET_BUTTON = 3;

// The tile figures and the reset mark are settingsIcons.js's (styleIcon / resetIcon), used by the
// row builders in settingsRows.js; the panel re-exports styleIconSvg below the imports. The rows
// themselves are settingsRows.js's (createSettingsRows) and level 1 is settingsMenu.js's
// (createSettingsMenu): the panel owns the page, the window and the levels, and delegates both.

export function createSettingsPanel(ctx, shell) {
  const set = (key, value) => ctx.events.emit(EV.UI_SET_SETTING, { key, value });
  const get = (key) => ctx.settings?.get?.(key);
  const defaults = () => ctx.settings?.defaults || {};
  const inMatch = () => {
    const s = ctx.app?.getState?.();
    return s === 'preround' || s === 'live';
  };
  // A pad cannot type, nor drive the browser's colour dialog.
  const padDrives = () => ctx.input?.getDevice?.() === 'gamepad';

  /** 'menu', or the open category's id. */
  let level = 'menu';
  let lastCat = SETTINGS_CATEGORIES[0].id;
  const devices = { touch: false, gamepad: false };
  // What the platform provides itself here: a portal that gives fullscreen does not let the game
  // ask for it (9.14), so the Settings row for it is not shown.
  const platformProvides = portalOwnsFullscreen(ctx.portal) ? 'fullscreen' : null;

  const page = createGentlePage({ name: 'settings', label: 'Settings', onBack: back });

  // ------------------------------------------------------------ level 1 ---
  const { items, menu, menuLevel, disarm, sayCategory } = createSettingsMenu({ ctx, shell, page, devices, platformProvides, openCategory, syncAll });

  // ------------------------------------------------------------- rows ---
  const win = createWindow();
  const selection = createSelection(win.list);
  const rowsApi = createSettingsRows({ ctx, shell, get, set, defaults, padDrives, page, win });
  const { rows, cats, field, picker, sayRow, paintReset, resetRow, buildCategory, closeField, endDrags, prepText, presetNote } = rowsApi;

  /** Shows the rows the category has now (devices, the switches of sub-rows). */
  function paintVisible(state) {
    const shown = new Set(visibleRows(state.id, { devices, get, platformProvides }).map((r) => r.key));
    for (const v of state.views) {
      const hide = !shown.has(v.key);
      if (v.el.hidden !== hide) v.el.hidden = hide;
      if (hide && v.closeField) v.closeField(false);
    }
    win.sync();
  }

  // ------------------------------------------------------------ previews ---
  const xhair = createCrosshairPreview();
  page.xp.append(xhair.el, h('span.sh-gentle__xpk', { text: 'Preview' }));
  const refreshCrosshair = () => {
    xhair.update(readCrosshair(get));
    rowsApi.codeView?.sync();
  };

  // The HUD preview (hudPreview.js): the corners at the chosen size, from the match itself in a match.
  const paintHud = createHudPreview({ hud: page.hud, ctx, get, inMatch }).paint;
  let hudTick = 0;

  // ------------------------------------------------------------- levels ---
  const level2 = h('div', { data: { level: 'category' } }, [win.el, picker]);
  let previewFrame = 0;
  /** The key list of the Controls category, built on its first visit (or in idle time before it). */
  let keyList = null;
  // After the page opens, every category's rows are built in idle time, one category a step, so a
  // click on one only shows it (building Crosshair's thirteen rows on the click made a long frame).
  let cancelPrebuild = () => {};
  function prebuild() {
    cancelPrebuild();
    const steps = SETTINGS_CATEGORIES.filter((c) => !(c.keys ? keyList : cats[c.id])).map((c) => () => {
      if (c.keys) {
        keyList = keyList || createKeyList(ctx, shell, page);
        keyList.prepare();
      }
      else if (!cats[c.id]) buildCategory(c.id);
    });
    cancelPrebuild = inIdle(steps);
  }

  function showMenu(focus) {
    endDrags();
    closeField(false, false);
    keyList?.hide();
    level = 'menu';
    page.setHead(page.homeKicker(inMatch()), 'Settings');
    page.setLevel(menuLevel);
    page.xp.hidden = true;
    page.hud.hidden = true;
    for (const i of items) delete i.dataset.navFirst;
    const item = items.find((i) => i.dataset.id === lastCat) || items[0];
    item.dataset.navFirst = '';
    if (focus) focusEl(item);
  }

  function openCategory(id) {
    const cat = SETTINGS_CATEGORIES.find((c) => c.id === id);
    if (!cat) return;
    endDrags();
    level = id;
    lastCat = id;
    disarm();
    page.setHead('Settings', cat.label);
    // A preview comes in one frame after its rows (it fades in over 220 ms anyway), so the first open
    // of Crosshair or HUD never lays out and draws both in one frame.
    page.xp.hidden = true;
    page.hud.hidden = true;
    if (id === 'crosshair' || id === 'hud') {
      dropFrame(previewFrame);
      previewFrame = nextFrame(() => {
        previewFrame = 0;
        if (level !== id) return;
        page.xp.hidden = id !== 'crosshair';
        page.hud.hidden = id !== 'hud';
      });
    }
    if (cat.keys) {
      keyList = keyList || createKeyList(ctx, shell, page);
      page.setLevel(keyList.el);
      keyList.show();
      focusEl(keyList.first());
      return;
    }
    const state = cats[id] || buildCategory(id);
    for (const v of state.views) {
      v.sync();
      paintReset(v);
    }
    win.list.replaceChildren(...state.nodes, field);
    paintVisible(state);
    page.setLevel(level2);
    win.reset();
    if (id === 'crosshair') refreshCrosshair();
    if (id === 'hud') paintHud();
    const first = linesOf(win.list)[0];
    if (first) focusEl(first);
  }

  /** Esc, pad B and the foot: one level up; false at the top (the shell then closes the page). */
  function stepBack() {
    if (rowsApi.fieldView) {
      closeField(false, true);
      return true;
    }
    if (rowsApi.codeView && !rowsApi.codeView.fieldBox.hidden && rowsApi.codeView.fieldBox.contains(document.activeElement)) {
      rowsApi.codeView.closeField(true);
      return true;
    }
    if (level === 'controls' && keyList?.onEscape()) return true;
    if (level === 'menu') return false;
    showMenu(true);
    return true;
  }
  function back() {
    if (!stepBack()) shell.closePanel(true);
  }

  // --------------------------------------------------------------- keys ---
  const focusedView = () => {
    const a = document.activeElement;
    return a && win.list.contains(a) ? a.closest?.(`[${LINE}]`)?.__view || null : null;
  };
  function onKey(e) {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    // The key list handles its own keys.
    if (level === 'controls') return;
    const t = e.target instanceof Element ? e.target : null;
    if (t && t.tagName === 'INPUT') return;
    const root = level === 'menu' ? menu : win.list;
    const line = t && root.contains(t) ? t.closest(`[${LINE}]`) : null;
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      e.stopPropagation();
      stepLine(root, line, e.key === 'ArrowDown' ? 1 : -1);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      const view = line?.__view;
      if (!view?.step) return;
      e.preventDefault();
      e.stopPropagation();
      view.step(e.key === 'ArrowRight' ? 1 : -1);
    } else if ((e.key === 'Backspace' || e.key === 'Delete') && line?.__view) {
      e.preventDefault();
      e.stopPropagation();
      resetRow(line.__view);
    }
  }
  page.el.addEventListener('keydown', onKey);

  // The selected row says what it does, in the tip, as it takes the focus.
  win.list.addEventListener('focusin', (e) => {
    const view = e.target instanceof Element ? e.target.closest(`[${LINE}]`)?.__view : null;
    if (view) sayRow(view);
  });

  // --------------------------------------------------------- the devices ---
  // Touch rows only where touch controls are on; gamepad rows only while a pad is present.
  const offPads = watchPads(() => paintDevices());
  function paintDevices() {
    devices.touch = ctx.input?.isTouchEnabled?.() === true;
    devices.gamepad = padPresent(ctx);
    if (level === 'menu' && items.some((item) => item.dataset.id === 'mouse' && item === document.activeElement)) sayCategory('mouse');
    const state = cats[level];
    if (state) paintVisible(state);
  }

  function syncAll() {
    for (const v of Object.values(rows)) {
      v.sync();
      paintReset(v);
    }
    const state = cats[level];
    if (state) paintVisible(state);
    refreshCrosshair();
    if (level === 'hud') paintHud();
    const fv = focusedView();
    if (fv) sayRow(fv);
  }

  const off = ctx.events.on(EV.SETTINGS_CHANGED, (p) => {
    if (!p) return;
    const view = rows[p.key];
    if (view) {
      view.sync();
      paintReset(view);
      if (focusedView() === view) sayRow(view);
    }
    if (CROSSHAIR_KEYS.includes(p.key)) refreshCrosshair();
    if (p.key === 'hudSize' && level === 'hud') paintHud();
    // A switch with a row under it (Outline, Centre dot, Team voice): that row comes and goes with it.
    const state = cats[level];
    if (state && (p.key === 'crosshairOutline' || p.key === 'crosshairDot' || p.key === 'voice')) paintVisible(state);
  });

  // Pad Y puts the selected row back to its default (polled: core/input sends only the d-pad, A and B to menus).
  let padResetDown = true;
  function pollPadReset() {
    let down = false;
    try {
      for (const p of globalThis.navigator?.getGamepads?.() || []) if (p?.buttons?.[PAD_RESET_BUTTON]?.pressed) down = true;
    } catch {
      down = false;
    }
    if (down && !padResetDown && level !== 'menu' && level !== 'controls') resetRow(focusedView());
    padResetDown = down;
  }

  return {
    el: page.el,
    focusTarget: () => (level === 'menu' ? items.find((i) => i.dataset.id === lastCat) || items[0] : level === 'controls' && keyList ? keyList.first() : linesOf(win.list)[0] || page.column),
    show() {
      page.ground.show(ctx);
      disarm();
      paintDevices();
      lastCat = SETTINGS_CATEGORIES[0].id;
      padResetDown = true;
      showMenu(false);
      syncAll();
      prebuild();
    },
    hide() {
      presetNote();
      endDrags();
      cancelPrebuild();
      page.ground.hide();
      disarm();
      closeField(false, false);
      rowsApi.codeView?.closeField(false);
      keyList?.hide();
    },
    update() {
      if (rows.quality) prepText();
      // Pad Y is read only while a pad is known to be there (no getGamepads() call every frame otherwise).
      if (devices.gamepad || ctx.input?.getDevice?.() === 'gamepad') pollPadReset();
      // In a match the HUD preview's clock follows the match, a few times a second.
      if (level !== 'hud' || !inMatch()) return;
      hudTick += 1;
      if (hudTick % 15 === 0) paintHud();
    },
    /** Esc (pad B): back one level, or close the field a value or the code is typed in. */
    onEscape() {
      if (!stepBack()) return false;
      requestSound(page.column, 'back');
      return true;
    },
    /** Dev and previews: open a category. */
    openCategory,
    dispose() {
      endDrags();
      rowsApi.dispose();
      cancelPrebuild();
      off();
      win.dispose();
      selection.dispose();
      keyList?.dispose();
      page.ground.dispose();
      offPads();
    },
  };
}
