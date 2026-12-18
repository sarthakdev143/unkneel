// The shell's form controls, built on the shared bl- components: button, text
// field, cycler and tabs. Every factory returns plain DOM (or `{ el, ... }`
// with setters); none of them is a default browser control. Sounds are
// requested with a bubbling `sh:sound` event or a `data-sound` attribute,
// which the shell turns into EV.UI_SOUND.

import { h, icon, focusEl } from './dom.js';

/** Ask the shell for a UI sound from inside a control. */
export function requestSound(el, id) {
  el.dispatchEvent(new CustomEvent('sh:sound', { bubbles: true, detail: id }));
}

/**
 * @param {string} label
 * @param {{variant?: string, size?: string, block?: boolean, sound?: string, onClick?: (e: Event) => void,
 *   icon?: string, iconEnd?: string, kbd?: string, title?: string, cls?: string}} [opts]
 */
export function button(label, opts = {}) {
  const cls = ['bl-btn', opts.variant && `bl-btn--${opts.variant}`, opts.size && `bl-btn--${opts.size}`, opts.block && 'bl-btn--block', !label && 'bl-btn--icon', opts.cls]
    .filter(Boolean)
    .join('.');
  return h(`button.${cls}`, { type: 'button', onclick: opts.onClick, title: opts.title, 'aria-label': label ? null : opts.title, data: opts.sound ? { sound: opts.sound } : null }, [
    opts.icon ? icon(opts.icon) : null,
    label ? h('span', { text: label }) : null,
    opts.iconEnd ? icon(opts.iconEnd) : null,
    opts.kbd ? h('span.bl-kbd', { text: opts.kbd }) : null,
  ]);
}

/**
 * A text field that keeps its keys away from the game input (CONTRACT 10.4).
 * @param {{value?: string, maxLength?: number, placeholder?: string, label?: string, cls?: string,
 *   onEnter?: (value: string) => void, onInput?: (value: string) => void, onCommit?: (value: string) => void,
 *   filter?: (value: string) => string}} opts
 */
export function textField(opts) {
  const el = h(`input.bl-input${opts.cls ? `.${opts.cls}` : ''}`, {
    type: 'text',
    autocomplete: 'off',
    spellcheck: false,
    maxLength: opts.maxLength,
    placeholder: opts.placeholder || '',
    value: opts.value || '',
    'aria-label': opts.label,
  });
  el.setAttribute('autocorrect', 'off');
  el.setAttribute('autocapitalize', 'off');
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      if (opts.onEnter) opts.onEnter(el.value);
    }
    e.stopPropagation();
  });
  el.addEventListener('keyup', (e) => e.stopPropagation());
  el.addEventListener('input', () => {
    if (opts.filter) {
      const clean = opts.filter(el.value);
      if (clean !== el.value) el.value = clean;
    }
    el.classList.remove('is-invalid');
    if (opts.onInput) opts.onInput(el.value);
  });
  if (opts.onCommit) el.addEventListener('change', () => opts.onCommit(el.value));
  return el;
}

/**
 * One setting on a tile (CONTRACT 10.3, `.bl-cycler`): the value, then its arrows on the right,
 * ‹ › through a list of options or − + for a count. Left / Right step it too. It stops at both
 * ends. Read-only (`setDisabled`), the arrows go and the value stays.
 * @param {{options: Array<{value: any, label: string, unit?: string}>, value: any, label?: string, count?: boolean,
 *   cls?: string, onChange?: (value: any) => void}} opts
 */
export function cycler(opts) {
  let options = opts.options;
  let current = opts.value;
  let disabled = false;
  const value = h('output.bl-cycler__value', { 'aria-live': 'polite' });
  const prev = h('button.bl-cycler__btn', { type: 'button', 'aria-label': opts.count ? 'Decrease' : 'Previous', data: { sound: 'tick' }, onclick: () => step(-1) }, [icon(opts.count ? 'minus' : 'chevronLeft')]);
  const next = h('button.bl-cycler__btn', { type: 'button', 'aria-label': opts.count ? 'Increase' : 'Next', data: { sound: 'tick' }, onclick: () => step(1) }, [icon(opts.count ? 'plus' : 'chevron')]);
  const el = h(`div.bl-cycler${opts.cls ? `.${opts.cls}` : ''}`, { role: 'group', 'aria-label': opts.label }, [value, h('span.bl-cycler__arrows', null, [prev, next])]);
  const at = () => options.findIndex((o) => o.value === current);

  function sync() {
    const i = at();
    const o = options[i];
    value.textContent = o ? o.label : '';
    if (o && o.unit) value.append(h('span.bl-cycler__unit', { text: o.unit }));
    prev.disabled = disabled || i <= 0;
    next.disabled = disabled || i < 0 || i >= options.length - 1;
    el.classList.toggle('is-disabled', disabled);
  }
  function step(dir) {
    if (disabled) return;
    const i = at();
    const n = Math.min(options.length - 1, Math.max(0, (i < 0 ? 0 : i) + dir));
    if (n === i) return;
    const focused = document.activeElement;
    current = options[n].value;
    sync();
    // The arrow under the finger may just have become disabled: keep the focus in the control.
    if (focused === prev && prev.disabled) focusEl(next);
    if (focused === next && next.disabled) focusEl(prev);
    if (opts.onChange) opts.onChange(current);
  }
  el.addEventListener('keydown', (e) => {
    const dir = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!dir || disabled) return;
    e.preventDefault();
    e.stopPropagation();
    step(dir);
    requestSound(el, 'tick');
  });
  sync();
  return {
    el,
    get value() {
      return current;
    },
    set(v) {
      if (v === current) return;
      current = v;
      sync();
    },
    setOptions(list, v) {
      options = list;
      current = v;
      sync();
    },
    setDisabled(on) {
      if (disabled === !!on) return;
      disabled = !!on;
      sync();
    },
  };
}

/**
 * A tab strip. Left / Right move between tabs; a vertical strip (a page's category list) also
 * takes Up / Down.
 * @param {{items: Array<{id: string, label: string}>, value: string, label?: string, vertical?: boolean, onChange?: (id: string) => void}} opts
 */
export function tabs(opts) {
  let current = opts.value;
  const back = opts.vertical ? ['ArrowLeft', 'ArrowUp'] : ['ArrowLeft'];
  const forward = opts.vertical ? ['ArrowRight', 'ArrowDown'] : ['ArrowRight'];
  const cells = opts.items.map((item) =>
    h('button.bl-tabs__tab', { type: 'button', role: 'tab', data: { sound: 'toggle' }, onclick: () => pick(item.id) }, [
      opts.vertical ? h('span.bl-tabs__chev', { 'aria-hidden': 'true' }) : null,
      h('span.bl-tabs__label', { text: item.label }),
    ]),
  );
  const el = h(`div.bl-tabs${opts.vertical ? '.bl-tabs--vertical' : ''}`, { role: 'tablist', 'aria-label': opts.label, 'aria-orientation': opts.vertical ? 'vertical' : null }, cells);
  function sync() {
    cells.forEach((cell, i) => {
      const on = opts.items[i].id === current;
      cell.setAttribute('aria-selected', String(on));
      cell.tabIndex = on ? 0 : -1;
    });
  }
  function pick(id) {
    if (id === current) return;
    current = id;
    sync();
    if (opts.onChange) opts.onChange(id);
  }
  el.addEventListener('keydown', (e) => {
    const dir = forward.includes(e.key) ? 1 : back.includes(e.key) ? -1 : 0;
    if (!dir) return;
    e.preventDefault();
    e.stopPropagation();
    const at = opts.items.findIndex((item) => item.id === current);
    const next = (at + dir + cells.length) % cells.length;
    pick(opts.items[next].id);
    focusEl(cells[next]);
    requestSound(el, 'toggle');
  });
  sync();
  return {
    el,
    get value() {
      return current;
    },
    set(id) {
      pick(id);
    },
  };
}
