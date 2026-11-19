// The shell's form controls, built on the shared bl- components: button, text
// field, segmented control, stepper, slider, toggle, list box and tabs. Every
// factory returns plain DOM (or `{ el, ... }` with setters); none of them is a
// default browser control. Sounds are requested with a bubbling `sh:sound`
// event or a `data-sound` attribute, which the shell turns into EV.UI_SOUND.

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
 * One-of-n choice as a row of cells. Left / Right move the selection.
 * @param {{options: Array<{value: any, label: string}>, value: any, label?: string, cls?: string, onChange?: (value: any) => void}} opts
 */
export function segmented(opts) {
  let options = opts.options;
  let current = opts.value;
  let disabled = false;
  const el = h(`div.bl-seg${opts.cls ? `.${opts.cls}` : ''}`, { role: 'radiogroup', 'aria-label': opts.label });
  /** @type {HTMLButtonElement[]} */
  let cells = [];

  function sync() {
    const hasCurrent = options.some((o) => o.value === current);
    cells.forEach((cell, i) => {
      const on = options[i].value === current;
      cell.setAttribute('aria-checked', String(on));
      cell.tabIndex = on || (!hasCurrent && i === 0) ? 0 : -1;
      cell.disabled = disabled;
    });
    el.classList.toggle('is-disabled', disabled);
  }
  function build() {
    cells = options.map((o) => h('button.bl-seg__opt', { type: 'button', role: 'radio', text: o.label, data: { sound: 'toggle' }, onclick: () => pick(o.value) }));
    el.replaceChildren(...cells);
    sync();
  }
  function pick(value) {
    if (disabled || value === current) return;
    current = value;
    sync();
    if (opts.onChange) opts.onChange(value);
  }
  el.addEventListener('keydown', (e) => {
    const dir = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!dir || disabled) return;
    e.preventDefault();
    e.stopPropagation();
    const at = Math.max(0, options.findIndex((o) => o.value === current));
    const next = Math.min(options.length - 1, Math.max(0, at + dir));
    if (next === at) return;
    pick(options[next].value);
    focusEl(cells[next]);
    requestSound(el, 'toggle');
  });
  build();
  return {
    el,
    get value() {
      return current;
    },
    set(value) {
      if (value === current) return;
      current = value;
      sync();
    },
    setOptions(next, value) {
      options = next;
      current = value;
      build();
    },
    setDisabled(on) {
      if (disabled === !!on) return;
      disabled = !!on;
      sync();
    },
  };
}

/**
 * Integer stepper: minus, value, plus. Left / Right also step.
 * @param {{min: number, max: number, step?: number, value: number, label?: string, format?: (n: number) => string, onChange?: (n: number) => void}} opts
 */
export function stepper(opts) {
  const step = opts.step || 1;
  const format = opts.format || String;
  let current = opts.value;
  let disabled = false;
  const value = h('output.bl-stepper__value');
  const minus = h('button.bl-stepper__btn', { type: 'button', 'aria-label': 'Decrease', data: { sound: 'tick' }, onclick: () => bump(-step) }, [icon('minus')]);
  const plus = h('button.bl-stepper__btn', { type: 'button', 'aria-label': 'Increase', data: { sound: 'tick' }, onclick: () => bump(step) }, [icon('plus')]);
  const el = h('div.bl-stepper', { role: 'group', 'aria-label': opts.label }, [minus, value, plus]);

  function sync() {
    value.textContent = format(current);
    minus.disabled = disabled || current <= opts.min;
    plus.disabled = disabled || current >= opts.max;
    el.classList.toggle('is-disabled', disabled);
  }
  function bump(delta) {
    if (disabled) return;
    const next = Math.min(opts.max, Math.max(opts.min, current + delta));
    if (next === current) return;
    const focused = document.activeElement;
    current = next;
    sync();
    // The button under the finger may just have become disabled: keep focus in the control.
    if (focused === minus && minus.disabled) focusEl(plus);
    if (focused === plus && plus.disabled) focusEl(minus);
    if (opts.onChange) opts.onChange(next);
  }
  el.addEventListener('keydown', (e) => {
    const dir = e.key === 'ArrowRight' ? step : e.key === 'ArrowLeft' ? -step : 0;
    if (!dir || disabled) return;
    e.preventDefault();
    e.stopPropagation();
    bump(dir);
    requestSound(el, 'tick');
  });
  sync();
  return {
    el,
    set(n) {
      if (n === current) return;
      current = n;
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
 * One setting on a tile (CONTRACT 10.3, `.bl-cycler`): the value, then its arrows on the right,
 * ‹ › through a list of options or − + for a count. Left / Right step it too. It stops at both
 * ends. Read-only (`setDisabled`), the arrows go and the value stays. Same setters as `segmented`.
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
 * A range slider with a live value read-out.
 * @param {{min: number, max: number, step: number, value: number, label?: string, format?: (n: number) => string, onInput?: (n: number) => void}} opts
 */
export function slider(opts) {
  const format = opts.format || String;
  const input = h('input.bl-slider', { type: 'range', min: opts.min, max: opts.max, step: opts.step, 'aria-label': opts.label });
  const out = h('output.sh-slider__value');
  const el = h('div.sh-slider', null, [input, out]);
  let lastTick = 0;

  function paint() {
    const n = Number(input.value);
    input.style.setProperty('--bl-f', ((n - opts.min) / (opts.max - opts.min)).toFixed(4));
    out.textContent = format(n);
  }
  input.value = String(opts.value);
  paint();
  input.addEventListener('input', () => {
    paint();
    const now = performance.now();
    if (now - lastTick > 45) {
      lastTick = now;
      requestSound(input, 'tick');
    }
    if (opts.onInput) opts.onInput(Number(input.value));
  });
  return {
    el,
    input,
    set(n) {
      if (document.activeElement === input && input.matches(':active')) return;
      if (Number(input.value) === n) return;
      input.value = String(n);
      paint();
    },
  };
}

/**
 * An on / off switch (a restyled checkbox).
 * @param {{checked: boolean, label?: string, onChange?: (on: boolean) => void}} opts
 */
export function toggle(opts) {
  const input = h('input.bl-toggle', { type: 'checkbox', role: 'switch', checked: !!opts.checked, 'aria-label': opts.label, data: { sound: 'toggle' } });
  input.addEventListener('change', () => opts.onChange && opts.onChange(input.checked));
  input.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    input.click();
  });
  return {
    el: input,
    set(on) {
      if (input.checked !== !!on) input.checked = !!on;
    },
  };
}

/** The one list box that is open, if any (Esc and outside clicks close it). */
let openSelect = null;

/** Closes the open list box. @returns {boolean} true when one was open */
export function closeOpenSelect() {
  if (!openSelect) return false;
  openSelect(true);
  return true;
}

/**
 * Custom list box: a trigger showing the value and a popup of options. An option may carry a
 * `thumb` (an image URL, e.g. a map's key-art plate): it shows beside the label in the list and
 * beside the value in the trigger. With `face` the trigger is a button that names what it picks
 * ("Map", "Mode") instead of showing the value.
 * @param {{options: Array<{value: any, label: string, hint?: string, thumb?: string}>, value: any, label?: string, face?: string, onChange?: (value: any) => void}} opts
 */
export function select(opts) {
  let options = opts.options;
  let current = opts.value;
  let active = 0;
  let open = false;
  let disabled = false;
  const valueEl = h('span.bl-select__value');
  const thumbEl = h('span.bl-select__thumb', { 'aria-hidden': 'true' });
  const caret = icon('chevron', 'bl-select__caret');
  caret.setAttribute('viewBox', '0 0 10 6');
  caret.firstChild.setAttribute('d', 'M1 1l4 4 4-4');
  const trigger = h('button.bl-select__trigger', { type: 'button', 'aria-haspopup': 'listbox', 'aria-expanded': 'false', 'aria-label': opts.label, data: { sound: 'click' } }, [thumbEl, valueEl, caret]);
  const menu = h('div.bl-select__menu', { role: 'listbox', 'aria-label': opts.label });
  const el = h('div.bl-select', null, [trigger, menu]);
  /** @type {HTMLElement[]} */
  let items = [];

  function paintActive() {
    items.forEach((item, i) => item.classList.toggle('is-active', i === active));
    items[active]?.scrollIntoView?.({ block: 'nearest' });
  }
  function sync() {
    const at = options.findIndex((o) => o.value === current);
    valueEl.textContent = opts.face || (at >= 0 ? options[at].label : '');
    const thumb = at >= 0 ? options[at].thumb : '';
    thumbEl.style.backgroundImage = thumb ? `url("${thumb}")` : '';
    thumbEl.style.display = thumb ? '' : 'none';
    items.forEach((item, i) => item.setAttribute('aria-selected', String(i === at)));
    trigger.disabled = disabled;
  }
  function build() {
    items = options.map((o, i) => {
      const thumb = o.thumb ? h('span.bl-select__thumb', { 'aria-hidden': 'true' }) : null;
      if (thumb) thumb.style.backgroundImage = `url("${o.thumb}")`;
      return h(`div.bl-select__option${o.thumb ? '.bl-select__option--thumb' : ''}`, { role: 'option', data: { sound: 'confirm' }, onclick: () => choose(i), onpointermove: () => { if (active !== i) { active = i; paintActive(); } } }, [
        thumb,
        h('span', { text: o.label }),
        o.hint ? h('span.bl-select__hint', { text: o.hint }) : null,
      ]);
    });
    menu.replaceChildren(...items);
    sync();
  }
  function onOutside(e) {
    if (!el.contains(e.target)) setOpen(false, false);
  }
  function setOpen(on, refocus) {
    if (open === on) return;
    open = on;
    el.classList.toggle('is-open', on);
    trigger.setAttribute('aria-expanded', String(on));
    if (on) {
      openSelect?.(false);
      openSelect = (focus) => setOpen(false, focus);
      active = Math.max(0, options.findIndex((o) => o.value === current));
      paintActive();
      document.addEventListener('pointerdown', onOutside, true);
    } else {
      openSelect = null;
      document.removeEventListener('pointerdown', onOutside, true);
      if (refocus) focusEl(trigger);
    }
  }
  function choose(i) {
    const o = options[i];
    setOpen(false, true);
    if (!o || o.value === current) return;
    current = o.value;
    sync();
    if (opts.onChange) opts.onChange(current);
  }
  trigger.addEventListener('click', () => !disabled && setOpen(!open, false));
  el.addEventListener('keydown', (e) => {
    if (!open) return;
    const k = e.key;
    if (k === 'ArrowDown' || k === 'ArrowUp') {
      active = Math.min(items.length - 1, Math.max(0, active + (k === 'ArrowDown' ? 1 : -1)));
      paintActive();
      requestSound(el, 'hover');
    } else if (k === 'Enter' || k === ' ') {
      choose(active);
      requestSound(el, 'confirm');
    } else if (k === 'Tab') {
      setOpen(false, false);
      return;
    } else return;
    e.preventDefault();
    e.stopPropagation();
  });
  build();
  return {
    el,
    get isOpen() {
      return open;
    },
    set(value) {
      if (value === current) return;
      current = value;
      sync();
    },
    setOptions(next, value) {
      options = next;
      current = value;
      build();
    },
    setDisabled(on) {
      if (disabled === !!on) return;
      disabled = !!on;
      if (disabled) setOpen(false, false);
      sync();
    },
    dispose() {
      setOpen(false, false);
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
