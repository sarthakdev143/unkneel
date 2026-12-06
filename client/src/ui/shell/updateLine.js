// "Update available · Refresh" (CONTRACT 9.12): one calm line, a button, on Home and the Debrief,
// when a refresh would load a newer client than the one this page runs: a tab left open across a
// ship. Never in a match: only these two screens carry it. A press reloads the page. This page's own
// bundle is the built entry script it loaded, read from its document once ('' in vite dev, where
// the entry is /src/main.js: never a prompt).
//
// The server's `welcome.client` (shared/clientBuild.js) is only the trigger: when it names another
// bundle, the page fetches its own index.html again (cache: 'no-store', from where it was loaded) and
// shows the line only if that page names another entry than the running one. So a copy hosted
// elsewhere (a portal), or a dist rebuilt under a running server, never shows a prompt that a
// refresh would not clear. One fetch per bundle the server names; a failed one shows nothing.

import { h, setClass } from './dom.js';
import { entryAssetName, entryOfHtml, updateAvailable } from '../../../../shared/clientBuild.js';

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

/** This page's own index.html as a refresh would load it now: never from a cache. */
function fetchOwnPage() {
  const url = typeof location !== 'undefined' ? location.pathname || '/' : '/';
  return fetch(url, { cache: 'no-store', credentials: 'same-origin' }).then((r) => (r.ok ? r.text() : ''));
}

/** How often the page asks what a refresh would load (ms). */
export const POLL_MS = 60000;

/** This page's own bundle, read once; null: not read yet. */
let own = null;
/** The bundle the server named that the last fetch was for, and the entry that page named ('' until it answers). */
let asked = '';
let served = '';
/** The entry the page a refresh would load named at the last poll ('' until it answers). */
let polled = '';
/** When the page was last asked (ms). */
let polledAt = -Infinity;
let fetchPage = fetchOwnPage;
/**
 * Tests and the dev viewer: pretend this page runs `name` (null: read the document again), and fetch
 * its own page with `fetcher` (null: the real fetch). Forgets any fetch made.
 * @param {string|null} name @param {(() => Promise<string>)|null} [fetcher]
 */
export function setOwnClientBuild(name, fetcher = null) {
  own = name;
  fetchPage = fetcher || fetchOwnPage;
  asked = '';
  served = '';
  polled = '';
  polledAt = -Infinity;
}

/**
 * What a refresh would load now, asked at most once a minute: the page's own `index.html`, fetched
 * afresh. The welcome is the first hint that a ship happened; this is the standing one, so a tab left
 * open across a ship learns of it without the socket having to reconnect (the owner, 2026-12-29: "i see
 * no diff" - the tab was running the client of the morning). Nothing in a match, and never a prompt a
 * refresh cannot clear: the page read is the very page a refresh would load.
 * @param {number} [now] ms (the clock of the caller)
 * @returns {boolean} true when a fetch was started
 */
export function pollClientUpdate(now = Date.now()) {
  if (own === null) own = ownClientBuild();
  if (!own) return false;
  if (now - polledAt < POLL_MS) return false;
  polledAt = now;
  const mine = own;
  Promise.resolve()
    .then(() => fetchPage())
    .then((html) => {
      if (own === mine) polled = entryOfHtml(html);
    })
    .catch(() => {});
  return true;
}
/**
 * A refresh would load a newer client: the server's welcome names another bundle (the trigger), and
 * this page's own index.html, fetched afresh, names another entry than the running one.
 * @param {any} net ctx.net (getWelcome), or null offline
 */
export function clientUpdateDue(net) {
  if (own === null) own = ownClientBuild();
  const named = net?.getWelcome?.()?.client;
  if (updateAvailable(named, own)) {
    if (named !== asked) {
      asked = named;
      served = '';
      const mine = named;
      Promise.resolve()
        .then(() => fetchPage())
        .then((html) => {
          if (asked === mine) served = entryOfHtml(html);
        })
        .catch(() => {});
    }
  } else {
    // The server serves what this page runs: nothing to show (the poll's answer still counts).
    served = '';
  }
  // The poll's answer counts too: the page a refresh would load names another bundle (the ship).
  return updateAvailable(served, own) || updateAvailable(polled, own);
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
