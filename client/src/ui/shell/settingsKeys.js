// The Settings panel's keys and focus (panelSettings.js, CONTRACT 9.12): Up / Down walk the lines,
// Left / Right step the selected row, Backspace / Delete (or pad Y, polled) resets it, and the selected
// row says what it does in the tip as it takes the focus. The panel owns the page, the window and the
// levels; it hands this module the page (the element the keydown listens on), the menu and the rows
// window, a live getter for the level it alone writes, and the rows' reset and say helpers — and takes
// back focusedView, which its sync and change handler read to speak for the focused row, plus the pad-Y
// poll (gated by the panel's update, re-armed on show).

import { stepLine, LINE } from './gentle.js';

/** Pad Y (the standard mapping's button 3): puts the selected row back to its default. */
const PAD_RESET_BUTTON = 3;

/**
 * @param {{page: any, win: any, menu: any, getLevel: () => string, resetRow: (view: any) => boolean, sayRow: (view: any) => void}} deps the gentle page, the rows window and the level-1 menu, the panel's live level getter, and the rows' reset-to-default and say-row helpers
 * @returns {{focusedView: () => any, pollPadReset: () => void, armPadReset: () => void}} the view of the row holding the focus, or null outside the rows; the pad-Y poll; and its re-arm for the panel's show
 */
export function createSettingsKeys(deps) {
  const { page, win, menu, getLevel, resetRow, sayRow } = deps;

  // --------------------------------------------------------------- keys ---
  const focusedView = () => {
    const a = document.activeElement;
    return a && win.list.contains(a) ? a.closest?.(`[${LINE}]`)?.__view || null : null;
  };
  // Pad Y puts the selected row back to its default (polled: core/input sends only the d-pad, A and B to menus).
  // This module owns the previous-down state; the panel re-arms it on show (as it disarms the menu's reset).
  let padResetDown = true;
  function pollPadReset() {
    let down = false;
    try {
      for (const p of globalThis.navigator?.getGamepads?.() || []) if (p?.buttons?.[PAD_RESET_BUTTON]?.pressed) down = true;
    } catch {
      down = false;
    }
    if (down && !padResetDown && getLevel() !== 'menu' && getLevel() !== 'controls') resetRow(focusedView());
    padResetDown = down;
  }
  const armPadReset = () => {
    padResetDown = true;
  };
  function onKey(e) {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    // The key list handles its own keys.
    if (getLevel() === 'controls') return;
    const t = e.target instanceof Element ? e.target : null;
    if (t && t.tagName === 'INPUT') return;
    const root = getLevel() === 'menu' ? menu : win.list;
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

  return { focusedView, pollPadReset, armPadReset };
}
