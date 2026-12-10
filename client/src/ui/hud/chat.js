// In-match chat, bottom left above the vitals. Enter opens the all channel, Y
// the team channel; Enter sends, Esc cancels, Tab switches channel. Recent
// lines stay for a few seconds and fade; while the field is open the whole
// history is shown.

import { EV } from '../../../../shared/events.js';
import { CHAT_MAX } from '../../../../shared/constants.js';
import { h, textCell, flag, variant, pulse } from './util.js';

const LINES = 8;
const LINE_MS = 9000;
const TONE = { self: 'is-self', friendly: 'is-friendly', hostile: 'is-hostile', system: 'is-system' };

export function createChat(hud) {
  const el = h('div', 'hud-chat', hud.fade);
  // Team voice (PROTOCOL 38): the mic-live dot sits above the log, lit while the mic is
  // live; beside it, the names of teammates speaking right now (EV.VOICE_STATE).
  const mic = h('div', 'hud-chat__mic', el);
  const micDot = h('span', 'hud-chat__micdot', mic);
  const micText = h('span', 'hud-chat__mictext', mic);
  const setMicOn = flag(mic, 'is-on');
  const setMicLive = flag(micDot, 'is-live');
  const setMicSpeaking = flag(micDot, 'is-speaking');
  const setMicText = textCell(micText);
  const log = h('div', 'hud-chat__log', el);
  const lines = [];
  for (let i = 0; i < LINES; i++) {
    const row = h('div', 'hud-chat__line', log);
    const tag = h('span', 'hud-chat__tag', row);
    const name = h('span', 'hud-chat__name', row);
    const text = h('span', 'hud-chat__text', row);
    lines.push({
      row,
      setTag: textCell(tag),
      setName: textCell(name),
      setText: textCell(text),
      setTone: variant(row),
      setOn: flag(row, 'is-on'),
      setFaded: flag(row, 'is-faded'),
      enter: pulse(row, [{ opacity: 0, transform: 'translate3d(-8px,0,0)' }, { opacity: 1, transform: 'translate3d(0,0,0)' }], { duration: 180 }),
      until: 0,
    });
  }
  const form = h('div', 'hud-chat__form', el);
  const channel = h('span', 'hud-chat__channel', form);
  const setChannel = textCell(channel, 'All');
  const input = /** @type {HTMLInputElement} */ (h('input', 'hud-chat__input', form));
  input.type = 'text';
  input.maxLength = CHAT_MAX;
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.setAttribute('aria-label', 'Chat message');
  // The keys sit under the field, so the whole width is there for typing.
  const hint = h('div', 'hud-chat__hint', el);
  h('span', 'hud-key', hint, 'Enter');
  h('span', null, hint, 'Send');
  h('span', 'hud-key', hint, 'Tab');
  h('span', null, hint, 'Channel');
  h('span', 'hud-key', hint, 'Esc');
  h('span', null, hint, 'Cancel');
  const setOpen = flag(el, 'is-open');
  const setTeamChannel = flag(form, 'is-team');

  let open = false;
  let team = false;
  let count = 0;
  /** Guards the key press that opened the field from also typing into it. */
  let swallow = false;
  /** Set when the pointer lock dropped while typing; the field closes on the next frame. */
  let closeNext = false;

  function setTeam(value) {
    team = !!value;
    setChannel(team ? 'Team' : 'All');
    setTeamChannel(team);
  }

  function openField(toTeam) {
    // A portal page whose chat is off (CrazyGames' disableChat, 9.14): there is nothing to type into.
    if (open || !hud.isShown() || hud.ctx.portal?.chatEnabled?.() === false) return;
    open = true;
    setTeam(toTeam);
    setOpen(true);
    input.value = '';
    swallow = true;
    setTimeout(() => {
      swallow = false;
    }, 0);
    hud.emit(EV.UI_CHAT_OPEN, { open: true, team });
    input.focus({ preventScroll: true });
  }

  /** @param {boolean} gesture true when called from a key press (a pointer-lock request is then allowed) */
  function closeField(gesture) {
    if (!open) return;
    open = false;
    setOpen(false);
    input.value = '';
    if (document.activeElement === input) input.blur();
    hud.emit(EV.UI_CHAT_OPEN, { open: false, team });
    // The lock may have been lost while typing: ask for it back while we still hold a gesture.
    const inp = hud.ctx.input;
    if (gesture && inp && !inp.isPointerLocked() && !hud.ctx.params?.autoplay) hud.emit(EV.UI_REQUEST_POINTER_LOCK, {});
  }

  function submit() {
    const text = input.value.replace(/\s+/g, ' ').trim().slice(0, CHAT_MAX);
    if (text) {
      hud.emit(EV.UI_CHAT_SEND, { text, team });
      hud.emit(EV.UI_SOUND, { id: 'confirm' });
    }
    closeField(true);
  }

  input.addEventListener('keydown', (e) => {
    // Keys typed here never reach core/input (CONTRACT 7.7, 10.4).
    e.stopPropagation();
    // The key that opened the field may still be held: its repeats must neither send an
    // empty line (Enter) nor fill the field with the letter (Y).
    if (e.repeat && (input.value === '' || e.key === 'Enter' || e.key === 'Escape' || e.key === 'Tab')) {
      e.preventDefault();
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      submit();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      hud.emit(EV.UI_SOUND, { id: 'back' });
      closeField(true);
    } else if (e.key === 'Tab') {
      e.preventDefault();
      setTeam(!team);
      hud.emit(EV.UI_SOUND, { id: 'toggle' });
    }
  });
  input.addEventListener('keyup', (e) => e.stopPropagation());
  input.addEventListener('keypress', (e) => e.stopPropagation());
  input.addEventListener('beforeinput', (e) => {
    if (swallow) e.preventDefault();
  });
  input.addEventListener('blur', () => {
    // Focus went elsewhere (a click, another window): not a gesture we may use for the pointer.
    if (open) closeNext = true;
  });

  function push(p) {
    // Newest line at the bottom: shift the older ones up one row.
    const last = lines[LINES - 1];
    for (let i = LINES - 1; i > 0; i--) lines[i] = lines[i - 1];
    lines[0] = last;
    log.prepend(last.row);
    const system = p.relation === 'system';
    last.setTag(p.teamOnly ? 'Team' : '');
    last.setName(system ? '' : String(p.name || ''));
    last.setText(String(p.text || ''));
    last.setTone(TONE[p.relation] || '');
    last.setOn(true);
    last.setFaded(false);
    last.until = hud.now() + LINE_MS;
    last.enter.play();
    if (count < LINES) count += 1;
  }

  hud.on(EV.CHAT, (p) => {
    if (hud.isShown()) push(p);
  });
  hud.on(EV.VOICE_STATE, (p) => {
    const speaking = Array.isArray(p?.speaking) ? p.speaking : [];
    setMicOn(!!p?.enabled || p?.micLive || speaking.length > 0);
    setMicLive(!!p?.micLive);
    setMicSpeaking(speaking.length > 0);
    setMicText(p?.tooMany ? 'Too many speakers' : speaking.map((id) => p.names?.[id] || '').filter(Boolean).join(', '));
  });
  hud.on(EV.INPUT_ACTION, (p) => {
    if (!p.down) return;
    if (p.action === 'chat_all') openField(false);
    else if (p.action === 'chat_team') openField(true);
  });
  hud.on(EV.UI_PANEL_CHANGED, (p) => {
    if (p && p.blocking) closeField(false);
  });
  hud.on(EV.POINTER_LOCK, (p) => {
    // Esc under pointer lock is eaten by the browser; treat the lost lock as the cancel it was.
    if (p && !p.locked && open) closeNext = true;
  });

  return {
    isOpen: () => open,
    close: () => closeField(false),
    update(S) {
      if (closeNext) {
        closeNext = false;
        closeField(false);
      }
      for (let i = 0; i < count; i++) {
        const ln = lines[i];
        ln.setFaded(!open && S.now >= ln.until);
      }
    },
    hidden() {
      closeField(false);
    },
    reset() {
      setMicOn(false);
      setMicLive(false);
      setMicSpeaking(false);
      setMicText('');
      closeField(false);
      for (const ln of lines) {
        ln.setOn(false);
        ln.until = 0;
      }
      count = 0;
    },
    dispose() {
      closeField(false);
    },
  };
}
