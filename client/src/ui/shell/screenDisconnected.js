// Disconnected overlay (CONTRACT 9.12), mounted in #layer-overlay: the
// connection dropped, or the server runs a newer build than this tab.

import { EV } from '../../../../shared/events.js';
import { h, icon, setText, setClass, focusEl } from './dom.js';
import { button } from './controls.js';
import { kicker } from './frame.js';

const LOST = 'The server stopped answering, so the match could not be kept. Your callsign, loadout and settings are saved on this device.';
const UPDATED = 'The game was updated while this tab was open. Reload the page to get the current build.';

export function createDisconnectedScreen(ctx) {
  let versionMessage = '';
  /** The match's world could not load (LOAD_FAILED): Reload is the retry. */
  let loadFailed = false;
  const label = kicker('Session ended');
  const title = h('h2.bl-title', { text: 'Connection lost' });
  const detail = h('p.sh-lost__detail');
  const reload = button('Reload page', { variant: 'primary', icon: 'reload', sound: 'confirm', onClick: () => window.location.reload() });
  const back = button('Return to menu', { variant: 'primary', sound: 'confirm', onClick: () => ctx.events.emit(EV.UI_RETURN_TO_MENU, {}) });
  const box = h('section.sh-lost__box.bl-panel.bl-panel--ticks.sh-block', { role: 'alertdialog', 'aria-modal': 'true', 'aria-label': 'Connection lost', tabindex: -1 }, [
    h('div.sh-lost__mark', { 'aria-hidden': 'true' }, [icon('unlink')]),
    h('div.sh-lost__copy', null, [label, title, detail]),
    h('div.sh-lost__actions', { data: { nav: 'h' } }, [reload, back]),
  ]);
  const el = h('div.sh-screen.sh-lost', null, [h('div.sh-lost__shade.sh-block'), box]);

  function paint() {
    const stale = versionMessage !== '';
    setText(label, loadFailed ? 'Load failed' : stale ? 'New build available' : 'Session ended');
    const heading = loadFailed ? "Couldn't load the map" : stale ? 'Update required' : 'Connection lost';
    setText(title, heading);
    box.setAttribute('aria-label', heading);
    setText(detail, stale ? versionMessage : LOST);
    setClass(reload, 'is-hidden', !stale);
    // With a stale build the menu cannot reach the server either: reloading is the way forward.
    back.classList.toggle('bl-btn--primary', !stale);
    back.classList.toggle('bl-btn--ghost', stale);
    focusEl(stale ? reload : back);
  }

  // The app enters `disconnected` from inside its own NET_ERROR handler, so this
  // screen is usually already up when the version error reaches it: repaint then.
  const off = ctx.events.on(EV.NET_ERROR, (p) => {
    if (p.code !== 'VERSION' && p.code !== 'LOAD_FAILED') return;
    loadFailed = p.code === 'LOAD_FAILED';
    versionMessage = p.message || UPDATED;
    if (el.isConnected) paint();
  });

  return {
    el,
    show: paint,
    hide() {
      versionMessage = '';
      loadFailed = false;
    },
    dispose: off,
  };
}
