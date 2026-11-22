// "Update available · Refresh" (CONTRACT 9.12): one calm line, a button, on Home and the Debrief,
// when the server serves a newer client than the one this page runs (`welcome.client`,
// shared/clientBuild.js): a tab left open across a ship. Never in a match: only these two screens
// carry it. A press reloads the page. This page's own bundle is the built entry script it loaded,
// read from its document once ('' in vite dev, where the entry is /src/main.js: never a prompt).

import { h, setClass } from './dom.js';
import { entryAssetName, updateAvailable } from '../../../../shared/clientBuild.js';

export const UPDATE_LINE = 'Update available · Refresh';

/** @param {{querySelectorAll?: (s: string) => ArrayLike<{getAttribute(n: string): string|null}>}|null|undefined} doc */
export function ownClientBuild(doc = typeof document !== 'undefined' ? document : null) {
  const scripts = doc?.querySelectorAll?.('script[type="module"][src]') || [];
  for (let i = 0; i < scripts.length; i++) {
    const name = entryAssetName(scripts[i].getAttribute('src'));
    if (name) return name;
  }
  return '';
}

/** This page's own bundle, read once; null: not read yet. */
let own = null;
/** Tests and the dev viewer: pretend this page runs `name` (null: read the document again). */
export function setOwnClientBuild(name) {
  own = name;
}
/**
 * A newer client is served than the one this page runs: the server's welcome names another bundle.
 * @param {any} net ctx.net (getWelcome), or null offline
 */
export function clientUpdateDue(net) {
  if (own === null) own = ownClientBuild();
  return updateAvailable(net?.getWelcome?.()?.client, own);
}

/**
 * @param {any} ctx
 * @param {string} cls the screen's own class for it
 * @param {{due?: (net: any) => boolean, reload?: () => void}} [deps] for tests
 */
export function createUpdateLine(ctx, cls, deps = {}) {
  const due = deps.due || clientUpdateDue;
  const reload = deps.reload || (() => location.reload());
  const el = h(`button.sh-update.${cls}`, { type: 'button', text: UPDATE_LINE, data: { id: 'update', sound: 'click' } });
  // Hidden both ways the screens use: the attribute (the Debrief) and the class (Home).
  el.hidden = true;
  setClass(el, 'is-hidden', true);
  el.addEventListener('click', () => reload());
  return {
    el,
    /** Show or hide it for the welcome as it is now: true when shown. */
    sync() {
      const on = !!due(ctx.net);
      if (el.hidden === on) el.hidden = !on;
      setClass(el, 'is-hidden', !on);
      return on;
    },
  };
}
