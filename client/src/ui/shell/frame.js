// Shared chrome for the shell's views: the modal dialog frame (a small centred
// dialog, or a full-screen page on its own ground), labelled fields, key hints
// and the tracked section kicker.

import { GAME_NAME } from '../../../../shared/constants.js';
import { h } from './dom.js';
import { button } from './controls.js';
import { PANEL_PLATES } from './model.js';

// The public folder sits at the app's base, wherever the page itself is (the dev viewer lives
// under /dev/). Outside Vite (Node tests) there is no base and the path stays relative.
const BASE = (import.meta.env && import.meta.env.BASE_URL) || './';

/** Tracked section label with a leading tick. */
export function kicker(text, plain = false) {
  return h(`div.sh-kicker${plain ? '.sh-kicker--plain' : ''}`, { text });
}

/** `[KEY] LABEL` */
export function hint(key, label) {
  return h('span.sh-hint', null, [h('span.bl-kbd', { text: key }), h('span', { text: label })]);
}

/**
 * What a full-screen page stands on: a key-art plate (faded in once it has loaded) under a
 * shade that darkens it where the type sits. Over a running match (`data-ground="match"` on the
 * panel, which index.js stamps when it mounts) a page shows the match through a dark scrim instead,
 * unless `always`.
 * The blur is in the plate itself: nothing here uses backdrop-filter.
 * @param {{plate: string, always?: boolean, cls?: string}} opts plate: a PANEL_PLATES path
 */
export function ground(opts) {
  const plate = h('div.sh-ground__plate');
  if (typeof Image === 'function' && opts.plate) {
    const still = new Image();
    still.decoding = 'async';
    still.onload = () => {
      plate.style.backgroundImage = `url("${still.src}")`;
      plate.classList.add('is-ready');
    };
    still.src = BASE + opts.plate;
  }
  const cls = `${opts.always ? '.sh-ground--always' : ''}${opts.cls ? `.${opts.cls}` : ''}`;
  return h(`div.sh-ground${cls}`, { 'aria-hidden': 'true' }, [plate, h('div.sh-ground__shade')]);
}

/**
 * A modal dialog (one fading block). The element with class `sh-dialog` takes focus when the
 * panel opens, so Esc and Tab work at once.
 * - By default a small dialog centred on a solid dark field: the kicker over a thin title.
 * - `page`: a full-screen page on its own ground (the Settings plate, or the match behind a
 *   scrim): the game's name over a large thin title at the top left, the body under it, the
 *   foot along the bottom as key hints.
 * @param {{name: string, kicker: string, title: string, sub?: string, width?: number, page?: boolean, body: Array<Node|null>,
 *   foot?: Array<Node|null>, footNote?: Node|null, onClose?: () => void}} opts
 */
export function dialog(opts) {
  const page = !!opts.page;
  const title = h('h2.sh-dialog__title', { text: opts.title });
  const sub = opts.sub ? h('p.sh-dialog__sub', { text: opts.sub }) : null;
  const body = h('div.sh-dialog__body', null, opts.body);
  const close = opts.onClose
    ? button('', { variant: 'ghost', size: 'sm', icon: 'close', title: 'Close (Esc)', sound: 'back', cls: 'sh-dialog__close', onClick: opts.onClose })
    : null;
  const foot = opts.foot || opts.footNote ? h('div.sh-dialog__foot', null, [opts.footNote || null, h('div.sh-dialog__actions', null, opts.foot || [])]) : null;
  const titles = h('div.sh-dialog__titles', null, [page ? h('div.sh-dialog__brand', { text: GAME_NAME }) : kicker(opts.kicker), title, sub]);
  const head = h('header.sh-dialog__head', null, [titles, close]);
  const box = h(`section.sh-dialog.sh-dialog--${opts.name}${page ? '.sh-dialog--page' : ''}.sh-block`, { role: 'dialog', 'aria-modal': 'true', 'aria-label': opts.title, tabindex: -1 }, [
    head,
    body,
    foot,
  ]);
  if (opts.width && !page) box.style.setProperty('--sh-dialog-w', String(opts.width));
  const el = h(`div.sh-modal.sh-modal--${opts.name}${page ? '.sh-modal--page' : ''}`, null, page ? [ground({ plate: PANEL_PLATES.settings }), box] : [box]);
  return { el, box, head, close, body, title, sub };
}
