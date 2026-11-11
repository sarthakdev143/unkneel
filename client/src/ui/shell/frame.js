// Shared chrome for the shell's views: the modal dialog frame, labelled
// fields, key hints and the tracked section kicker.

import { h } from './dom.js';
import { button } from './controls.js';

/** Tracked section label with a leading tick. */
export function kicker(text, plain = false) {
  return h(`div.sh-kicker${plain ? '.sh-kicker--plain' : ''}`, { text });
}

/** `[KEY] LABEL` */
export function hint(key, label) {
  return h('span.sh-hint', null, [h('span.bl-kbd', { text: key }), h('span', { text: label })]);
}

/**
 * A centred modal dialog (one fading block). The element with class
 * `sh-dialog` takes focus when the panel opens, so Esc and Tab work at once.
 * @param {{name: string, kicker: string, title: string, sub?: string, width?: number, body: Array<Node|null>,
 *   foot?: Array<Node|null>, footNote?: Node|null, onClose?: () => void}} opts
 */
export function dialog(opts) {
  const title = h('h2.bl-title.sh-dialog__title', { text: opts.title });
  const sub = opts.sub ? h('p.sh-dialog__sub', { text: opts.sub }) : null;
  const body = h('div.sh-dialog__body', null, opts.body);
  const close = opts.onClose
    ? button('', { variant: 'ghost', size: 'sm', icon: 'close', title: 'Close (Esc)', sound: 'back', onClick: opts.onClose })
    : null;
  const foot = opts.foot || opts.footNote ? h('div.sh-dialog__foot', null, [opts.footNote || null, h('div.sh-dialog__actions', null, opts.foot || [])]) : null;
  const box = h(`section.sh-dialog.sh-dialog--${opts.name}.bl-panel.bl-panel--ticks.sh-block`, { role: 'dialog', 'aria-modal': 'true', 'aria-label': opts.title, tabindex: -1 }, [
    h('header.sh-dialog__head', null, [h('div.sh-dialog__titles', null, [kicker(opts.kicker), title, sub]), close]),
    body,
    foot,
  ]);
  if (opts.width) box.style.setProperty('--sh-dialog-w', String(opts.width));
  const el = h(`div.sh-modal.sh-modal--${opts.name}`, null, [box]);
  return { el, box, body, title, sub };
}
