// Keyboard handling for the shell (CONTRACT 7.7, 9.12): Esc closes the top
// panel, Tab stays inside the open panel or screen, and the arrow keys walk
// the controls of a `data-nav` group ("v" = Up / Down, "h" = Left / Right).
// The listener is on window in the capture phase and only while a screen or
// panel is shown; a key it consumes never reaches core/input.

import { focusables, focusEl } from './dom.js';
import { closeOpenSelect } from './controls.js';

const ARROWS = { ArrowUp: [-1, 'v'], ArrowDown: [1, 'v'], ArrowLeft: [-1, 'h'], ArrowRight: [1, 'h'] };
/** Controls that use Left / Right themselves. */
const OWN_HORIZONTAL = '[role="radiogroup"], [role="tablist"], .bl-stepper, .bl-cycler';

function isEditable(el) {
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable === true;
}

function consume(e) {
  e.preventDefault();
  e.stopPropagation();
}

/**
 * @param {{roots: HTMLElement[], scope: () => HTMLElement|null, onEscape: (e: KeyboardEvent) => boolean, onMove?: () => void}} opts
 */
export function createKeys(opts) {
  let active = false;
  const inRoots = (el) => opts.roots.some((root) => root.contains(el));

  function trapTab(e, area) {
    closeOpenSelect();
    const list = focusables(area);
    if (list.length === 0) {
      e.preventDefault();
      return;
    }
    const at = list.indexOf(document.activeElement);
    let next = null;
    if (at < 0) next = e.shiftKey ? list[list.length - 1] : list[0];
    else if (e.shiftKey && at === 0) next = list[list.length - 1];
    else if (!e.shiftKey && at === list.length - 1) next = list[0];
    if (next) {
      e.preventDefault();
      focusEl(next);
    }
  }

  function navigate(e, area, el) {
    const [dir, axis] = ARROWS[e.key];
    if (!el || !area.contains(el) || el === area || !el.matches('button, input, [tabindex]')) {
      // Nothing is focused yet: the first arrow press enters the view.
      const first = focusables(area)[0];
      if (first) {
        focusEl(first);
        consume(e);
        opts.onMove?.();
      }
      return;
    }
    if (el.closest('.bl-select.is-open')) return;
    if (axis === 'h') {
      // Carets, sliders and the composite controls keep Left / Right for themselves.
      if (el.tagName === 'INPUT' && (el.type === 'text' || el.type === 'range')) return;
      if (el.closest(OWN_HORIZONTAL)) return;
    }
    const selector = `[data-nav~="${axis}"]`;
    let group = el.closest(selector);
    if (!group || !area.contains(group)) return;
    while (group && area.contains(group)) {
      const list = focusables(group);
      const next = list[list.indexOf(el) + dir];
      if (next && list.includes(el)) {
        focusEl(next);
        opts.onMove?.();
        break;
      }
      group = group.parentElement ? group.parentElement.closest(selector) : null;
    }
    // Inside a nav group the arrows only ever move focus (a slider is not nudged by Up / Down).
    consume(e);
  }

  function onKeyDown(e) {
    if (e.defaultPrevented || e.isComposing) return;
    const target = e.target instanceof Element ? e.target : null;
    const mine = !!target && inRoots(target);
    // A text field of another layer (the HUD chat) keeps its own keys.
    if (!mine && target && isEditable(target)) return;
    if (e.key === 'Escape') {
      if (closeOpenSelect() || opts.onEscape(e)) consume(e);
      return;
    }
    const area = opts.scope();
    if (!area) return;
    if (e.key === 'Tab') trapTab(e, area);
    else if (ARROWS[e.key] && !e.altKey && !e.ctrlKey && !e.metaKey) navigate(e, area, mine ? target : null);
  }

  return {
    setActive(on) {
      if (active === !!on) return;
      active = !!on;
      if (active) window.addEventListener('keydown', onKeyDown, true);
      else window.removeEventListener('keydown', onKeyDown, true);
    },
    dispose() {
      if (active) window.removeEventListener('keydown', onKeyDown, true);
      active = false;
    },
  };
}
