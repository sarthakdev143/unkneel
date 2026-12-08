// Pause menu (CONTRACT 9.12): opened when the pointer lock is lost or Esc is
// pressed in a match. The match keeps running behind it and stays in view: a
// light veil darkens the left third, where a short text menu stands under a
// quiet header (Paused, the map and mode, the score, the clock). No card and no
// blur (panelBackdrop in model.js); the HUD steps back while it is open.
// v4: the header no longer contradicts itself (PAUSED over "the match keeps running"): only the
// player's controls pause, and it says so; LEAVE MATCH asks once, in the line (leaveConfirm.js).
// In a new player's guided first match, while its prompts still have something to teach, one more
// line, SKIP TIPS (CONTRACT 9.13 "Guide"): every prompt off, for good (ui/onboarding.js).

import './pause.css';
import { EV } from '../../../../shared/events.js';
import { TEAM_NAMES, isTeamMode } from '../../../../shared/constants.js';
import { kitPanelFor } from '../../../../shared/economy.js';
import { getMapMeta } from '../../../../shared/maps/index.js';
import { h, setText, setClass, focusEl } from './dom.js';
import { modeName, formatClock } from './model.js';
import { createLeaveConfirm, LEAVE_MATCH_ASK } from './leaveConfirm.js';
import { tipsActive, skipTips } from '../onboarding.js';

/**
 * One line of the menu: a real button (Enter, a click and pad A all press it) that takes the focus
 * when the pointer moves over it, so the brass tick marks one line for the mouse and the keys alike.
 */
function item(label, onClick, opts = {}) {
  const text = typeof label === 'string' ? h('span', { text: label }) : label;
  const el = h(`button.sh-pause__item${opts.cls ? `.${opts.cls}` : ''}`, { type: 'button', onclick: onClick, data: opts.sound ? { sound: opts.sound } : null }, [text]);
  el.addEventListener('pointermove', () => {
    if (document.activeElement !== el) focusEl(el);
  });
  return el;
}

/** Under PAUSED: only the player's controls pause; the match does not (an online match never stops). */
export const PAUSE_LINE = 'Only your controls pause. The match goes on.';
/** Training (an offline session, firstrun-2): the range in its own words; nothing there is scored or lost. */
export const PRACTICE_PAUSE_LINE = 'Only your controls pause. Nothing here is scored.';

export function createPausePanel(ctx, shell) {
  /** Training (ctx.session): read at each show, since the panel is made once a page and the page goes in and out of it. */
  let practice = false;
  const where = h('div.sh-pause__where');
  const alpha = h('b.sh-pause__points.sh-num');
  const bravo = h('b.sh-pause__points.sh-num');
  const clock = h('span.sh-pause__clock.sh-num');
  const score = h('div.sh-pause__score', null, [
    h('span.sh-pause__team.sh-pause__team--alpha', { text: TEAM_NAMES[1] }),
    alpha,
    h('i.sh-pause__dash', { 'aria-hidden': 'true' }),
    bravo,
    h('span.sh-pause__team.sh-pause__team--bravo', { text: TEAM_NAMES[2] }),
  ]);
  // RESUME closes by the player's hand; with keyboard and mouse the shell keeps the menu up until the
  // pointer lock is held (CONTRACT 7.7, 9.12), and the line says so meanwhile (setResuming).
  const resumeLabel = h('span', { text: 'Resume' });
  const resume = item(resumeLabel, () => shell.closePanel(true), { sound: 'confirm' });
  /** @type {'ready'|'pending'|'click'} what RESUME says */
  let resumeState = 'ready';
  const RESUME_WORDS = { ready: 'Resume', pending: 'Resuming…', click: 'Click to resume' };
  function setResumeState(next) {
    if (next === resumeState) return;
    resumeState = next;
    setText(resumeLabel, RESUME_WORDS[next]);
    setClass(resume, 'is-pending', next === 'pending');
    resume.setAttribute('aria-busy', next === 'pending' ? 'true' : 'false');
  }
  /** "Resuming…" while core asks for the lock (Chrome's exit cooldown can make that 1.3 s): quiet, busy, still focusable. */
  function setResuming(on) {
    setResumeState(on ? 'pending' : 'ready');
  }
  /** Esc on the pause (no user activation, so no lock is asked): RESUME says what to do. Never over a waiting press. */
  function askForClick() {
    if (resumeState !== 'pending') setResumeState('click');
  }
  // LEAVE MATCH asks once, in the line: "Leave the match? You lose this match's XP." LEAVE / STAY.
  const leaveLabel = h('span', { text: 'Leave match' });
  const leaveItem = item(leaveLabel, () => confirm.ask(), { cls: 'sh-pause__item--leave', sound: 'click' });
  const confirm = createLeaveConfirm({
    trigger: leaveItem,
    question: LEAVE_MATCH_ASK,
    cls: 'sh-pause__confirm',
    onLeave: () => {
      shell.closeAll();
      ctx.events.emit(EV.UI_LEAVE_ROOM, {});
    },
  });
  resume.dataset.navFirst = '';
  // SKIP TIPS is in the menu only while the guide has something left to teach (show() decides).
  const skipItem = item('Skip tips', () => {
    skipTips();
    syncItems();
    focusEl(resume);
  }, { cls: 'sh-pause__item--tips', sound: 'click' });
  // The economy (6.9): in an economy match the kit is bought, not chosen, so the Arsenal is not opened
  // there: the Pause's kit line opens the buy board instead, and says so.
  const kitIsBuy = () => kitPanelFor(ctx.game?.getMatch?.()?.mode, ctx.session?.offline) === 'buy';
  const kitLabel = h('span', { text: kitIsBuy() ? 'Buy' : 'Loadout' });
  const kitItem = item(kitLabel, () => shell.openPanel(kitPanelFor(ctx.game?.getMatch?.()?.mode, ctx.session?.offline)));
  const before = [resume, kitItem, item('Settings', () => shell.openPanel('settings')), item('Controls', () => shell.openPanel('controls'))];
  const after = [h('hr.sh-pause__rule'), leaveItem, confirm.el];
  const menu = h('nav.sh-pause__menu', { 'aria-label': 'Pause menu', data: { nav: 'v' } }, [...before, ...after]);
  let skipShown = false;
  function syncItems() {
    const want = tipsActive();
    if (want === skipShown) return;
    skipShown = want;
    menu.textContent = '';
    menu.append(...before, ...(want ? [skipItem] : []), ...after);
  }
  const kicker = h('div.sh-pause__kicker', { text: 'Match in progress' });
  const sub = h('p.sh-pause__sub', { text: PAUSE_LINE });
  const stateRow = h('div.sh-pause__state', null, [score, clock]);
  const info = h('div.sh-pause__info', null, [where, stateRow]);
  const column = h('section.sh-pause.sh-block', { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Paused', tabindex: -1 }, [
    h('header.sh-pause__head', null, [kicker, h('h2.sh-pause__title', { text: 'Paused' }), sub]),
    info,
    menu,
  ]);
  /** The match's words, or the range's. */
  function setPractice(on) {
    if (on === practice) return;
    practice = on;
    setText(kicker, on ? 'Practice range' : 'Match in progress');
    setText(sub, on ? PRACTICE_PAUSE_LINE : PAUSE_LINE);
    setText(leaveLabel, on ? 'Leave training' : 'Leave match');
    confirm.setQuestion(on ? 'Leave training?' : LEAVE_MATCH_ASK);
    // Training: the map alone between the hairlines (no score line, no clock, not even their empty row).
    if (on) stateRow.remove();
    else info.append(stateRow);
  }
  // No "[Esc] Resume" foot: RESUME is the first line. (Esc on the pause resumes only off the mouse; with
  // keyboard and mouse it asks for no lock and RESUME says "Click to resume": CONTRACT 9.12.)
  const el = h('div.sh-modal.sh-modal--pause', null, [h('div.sh-pause__veil.sh-block', { 'aria-hidden': 'true' }), column]);

  function paint() {
    const match = ctx.game?.getMatch?.();
    if (!match) return;
    // The economy (6.9): the Pause's kit line says what it opens.
    setText(kitLabel, kitIsBuy() ? 'Buy' : 'Loadout');
    const map = getMapMeta(match.mapId)?.name || match.mapId;
    // Training: the range's map alone, no score and no clock (its match is a fabricated one).
    setText(where, practice ? map : `${map}  /  ${modeName(match.mode)}`);
    const teams = !practice && isTeamMode(match.mode);
    setClass(score, 'is-hidden', !teams);
    if (teams) {
      const s = ctx.game.getTeamScores?.() || [0, 0];
      setText(alpha, String(s[0]));
      setText(bravo, String(s[1]));
    }
    const left = practice ? 0 : ctx.game.getPhaseTimeLeft?.() || 0;
    setText(clock, left > 0 ? formatClock(left) : '');
  }

  return {
    el,
    focusTarget: () => resume,
    show() {
      setPractice(!!ctx.session?.offline);
      confirm.close(false);
      // Shown again: RESUME ready (a menu that closed on the lock fades out still reading "Resuming…").
      setResuming(false);
      syncItems();
      paint();
    },
    hide() {
      confirm.close(false);
    },
    setResuming,
    askForClick,
    /** Esc (a pad's B) while LEAVE MATCH asks: STAY. Otherwise the shell's (resume). */
    onEscape() {
      if (!confirm.isOpen()) return false;
      confirm.close(true);
      shell.sound?.('back');
      return true;
    },
    update: paint,
    dispose() {},
  };
}
