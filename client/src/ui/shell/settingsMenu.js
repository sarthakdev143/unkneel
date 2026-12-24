// The Settings panel's level 1 (panelSettings.js, CONTRACT 9.12): the seven categories, the
// two-press reset line and the About / Licences foot, as one level of the gentle page. The panel
// owns the page, the window and the levels; it hands this module the page (the tip a selection
// speaks into), the shared devices object and the platformFullscreen fact, plus the two hoisted
// panel callbacks a line here needs — opening a category, and re-syncing every row after a reset —
// and takes back the items, the menu and its level element, with sayCategory and disarm.

import { EV } from '../../../../shared/events.js';
import { GAME_VERSION } from '../../../../shared/constants.js';
import { LICENSES_PAGE } from './licenses.js';
import { h, setText, focusEl } from './dom.js';
import { menuItem, LINE, keepInView } from './gentle.js';
import { SETTINGS_CATEGORIES, categoryTip } from './settingsModel.js';

const RESET_ARM_MS = 5000;

/**
 * @param {{ctx: any, shell: any, page: any, devices: {touch: boolean, gamepad: boolean}, platformProvides: string | null, openCategory: (id: string) => void, syncAll: () => void}} deps the panel ctx and shell, the gentle page, the devices the panel writes as pads come and go, the fullscreen fact, and the panel's open-category and sync-all callbacks
 * @returns {{items: any[], menu: any, menuLevel: any, disarm: () => void, sayCategory: (id: string) => void}} the category items, the menu and level element, and the reset disarm and category tip helpers
 */
export function createSettingsMenu(deps) {
  const { ctx, shell, page, devices, platformProvides, openCategory, syncAll } = deps;
  let armedTimer = null;

  // ------------------------------------------------------------ level 1 ---
  const sayCategory = (id) => page.say(categoryTip(id, devices, platformProvides));
  const items = SETTINGS_CATEGORIES.map((c) => {
    const item = menuItem(c.label, () => openCategory(c.id));
    item.dataset.id = c.id;
    item.addEventListener('pointermove', () => {
      if (document.activeElement !== item) focusEl(item);
    });
    item.addEventListener('focus', () => sayCategory(c.id));
    return item;
  });
  const resetLabel = h('span', { text: 'Reset to defaults' });
  const resetItem = h('button.sh-gentle__item.sh-gentle__item--quiet', { type: 'button', [LINE]: '', data: { id: 'reset', sound: 'click' }, onclick: onReset }, [resetLabel]);
  resetItem.addEventListener('pointermove', () => {
    if (document.activeElement !== resetItem) focusEl(resetItem);
  });
  const RESET_WHY = 'Resets settings and keys. Keeps your callsign and loadout.';
  resetItem.addEventListener('focus', () => page.say(RESET_WHY));
  // About and the version (moved off Home, v4), one quiet line at the foot of the list. LICENCES is a
  // line of the menu like the rest: the arrows and the d-pad reach it, Enter, a click or pad A open
  // the licences of what the game bundles (a page the build writes, licenses.js) in a new tab. A tab
  // asked for by a pad alone may be refused (a pad press is no user activation): the tip gives the address.
  const LICENCES_WHY = 'The licences of the fonts and icons the game ships. Opens in a new tab.';
  const licences = h('button.sh-gentle__licences', { type: 'button', [LINE]: '', data: { id: 'licences', sound: 'click', href: LICENSES_PAGE }, text: 'Licences' });
  licences.addEventListener('click', () => {
    let tab = null;
    try {
      // (With 'noopener' open() returns null even when the tab opens: the opener is cut by hand.)
      tab = globalThis.window?.open?.(LICENSES_PAGE, '_blank') ?? null;
      if (tab) tab.opener = null;
    } catch {
      tab = null;
    }
    if (!tab) page.say(`The licences: ${new URL(LICENSES_PAGE, globalThis.location?.href || 'http://localhost/').href}`);
  });
  licences.addEventListener('pointermove', () => {
    if (document.activeElement !== licences) focusEl(licences);
  });
  licences.addEventListener('focus', () => page.say(LICENCES_WHY));
  const about = h('p.sh-gentle__about.sh-num', null, [`About · v${GAME_VERSION} · `, licences]);
  const menu = h('nav.sh-gentle__menu', { 'aria-label': 'Settings categories' }, [...items, h('hr.sh-gentle__rule'), resetItem, about]);
  const menuLevel = h('div.sh-gentle__level--scroll', { data: { level: 'menu' } }, [menu]);
  keepInView(menuLevel);

  function disarm() {
    clearTimeout(armedTimer);
    armedTimer = null;
    setText(resetLabel, 'Reset to defaults');
    resetItem.classList.remove('is-armed');
    resetItem.dataset.sound = 'click';
  }
  function onReset() {
    if (!armedTimer) {
      // Two presses: the first one only arms it (and sounds a click).
      setText(resetLabel, 'Press again to reset');
      resetItem.classList.add('is-armed');
      armedTimer = setTimeout(disarm, RESET_ARM_MS);
      return;
    }
    // The shell reads data-sound once this handler returns: this press is the confirmation.
    clearTimeout(armedTimer);
    armedTimer = null;
    resetItem.dataset.sound = 'confirm';
    setTimeout(disarm, 0);
    ctx.events.emit(EV.UI_RESET_SETTINGS, {});
    syncAll();
    shell.toast('Settings and keys are back to their defaults. Callsign and loadout were kept.', 'info');
  }

  return { items, menu, menuLevel, disarm, sayCategory };
}
