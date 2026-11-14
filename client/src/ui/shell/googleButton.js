// Google's own sign-in button, mounted into an element of the shell (one of
// the two documented exceptions of CONTRACT 10.4: the shell loads Google
// Identity Services itself). The ID token it hands back goes out as
// UI_SIGN_IN; game posts it to the server, which checks it against Google.

import { h } from './dom.js';

const GSI_URL = 'https://accounts.google.com/gsi/client';
const LOAD_TIMEOUT_MS = 6000;
export const NOT_SET_UP = 'Sign-in is not set up on this server';
export const LOAD_FAILED = 'Google sign-in could not load. Allow accounts.google.com and reload.';

let loading = null;
let initializedFor = '';
/** The callback of the most recent mount: every button does the same thing (UI_SIGN_IN). */
let handler = null;

function loadGsi() {
  const g = globalThis.google;
  if (g && g.accounts && g.accounts.id) return Promise.resolve(g);
  if (loading) return loading;
  loading = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = GSI_URL;
    script.async = true;
    const timer = setTimeout(() => reject(new Error('timeout')), LOAD_TIMEOUT_MS);
    script.onload = () => {
      clearTimeout(timer);
      const api = globalThis.google;
      if (api && api.accounts && api.accounts.id) resolve(api);
      else reject(new Error('no api'));
    };
    script.onerror = () => {
      clearTimeout(timer);
      reject(new Error('load'));
    };
    document.head.append(script);
  });
  // A failed load may be retried by the next mount (the player allowed the domain).
  loading.catch(() => {
    loading = null;
  });
  return loading;
}

/** The fixtures' stand-in (client ids ending in `.preview`): a static copy of the dark button. */
function lookalike(onCredential) {
  const logo = h('span.sh-gbtn__logo');
  logo.innerHTML =
    '<svg viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>';
  return h('button.sh-gbtn__fake', { type: 'button', onclick: () => onCredential('preview.credential') }, [logo, h('span', { text: 'Sign in with Google' })]);
}

/**
 * @param {HTMLElement} el where the button goes (emptied)
 * @param {{clientId: string, onCredential: (credential: string) => void, width?: number}} opts width in CSS px (Google caps it at 400)
 * @returns {() => void} unmount
 */
export function mountGoogleButton(el, { clientId, onCredential, width = 280 }) {
  let alive = true;
  el.classList.add('sh-gbtn');
  el.replaceChildren();
  const unmount = () => {
    alive = false;
    if (handler === onCredential) handler = null;
    el.replaceChildren();
  };
  if (!clientId) {
    el.append(h('p.sh-gbtn__note', { text: NOT_SET_UP }));
    return unmount;
  }
  if (clientId.endsWith('.preview')) {
    el.append(lookalike(onCredential));
    return unmount;
  }
  handler = onCredential;
  loadGsi().then(
    (google) => {
      if (!alive) return;
      handler = onCredential;
      if (initializedFor !== clientId) {
        google.accounts.id.initialize({ client_id: clientId, callback: (r) => handler?.(r.credential), ux_mode: 'popup', auto_select: false });
        initializedFor = clientId;
      }
      el.replaceChildren();
      google.accounts.id.renderButton(el, { theme: 'filled_black', size: 'large', text: 'signin_with', shape: 'rectangular', width: Math.max(200, Math.min(400, Math.round(width))) });
    },
    () => {
      if (alive) el.replaceChildren(h('p.sh-gbtn__note.is-error', { text: LOAD_FAILED }));
    },
  );
  return unmount;
}
