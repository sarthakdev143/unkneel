// Quick Emote Wheel (lobby, podium, and mid-match): lightweight, zero steady-state DOM writes.

import './hudEmote.css';
import { h, flag, textCell } from './util.js';

export const EMOTES = Object.freeze([
  { id: 'salute', label: 'Salute', key: '1' },
  { id: 'wave', label: 'Wave', key: '2' },
  { id: 'flex', label: 'Inspect', key: '3' },
  { id: 'pump', label: 'Victory', key: '4' },
]);

/**
 * @param {any} hud
 * @param {(emoteId: string) => void} [onSelect]
 */
export function createEmoteWheel(hud, onSelect) {
  const el = h('div', 'hud-emote', hud.fade);
  const setOn = flag(el, 'is-on');
  const statusEl = h('span', 'hud-emote__status', el);
  const setStatus = textCell(statusEl);
  let open = false;
  let activeId = '';

  const trigger = (id) => {
    activeId = id;
    const found = EMOTES.find((e) => e.id === id);
    if (found) {
      setStatus(found.label.toUpperCase());
      onSelect?.(id);
    }
    open = false;
    setOn(false);
  };

  for (const emote of EMOTES) {
    const btn = h('button', 'hud-emote__btn', el, `${emote.key} ${emote.label}`);
    btn.type = 'button';
    btn.addEventListener('click', () => trigger(emote.id));
  }

  return {
    update() {},
    toggle() {
      open = !open;
      setOn(open);
      return open;
    },
    pick(id) {
      trigger(id);
    },
    pickKey(key) {
      if (!open) return false;
      const found = EMOTES.find((e) => e.key === key);
      if (!found) return false;
      trigger(found.id);
      return true;
    },
    isOpen: () => open,
    active: () => activeId,
    reset() {
      open = false;
      activeId = '';
      setOn(false);
      setStatus('');
    },
  };
}
