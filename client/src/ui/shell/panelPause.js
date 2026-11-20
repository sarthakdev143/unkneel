// Pause menu (CONTRACT 9.12): opened when the pointer lock is lost or Esc is
// pressed in a match. The match keeps running behind it and stays in view: a
// light veil darkens the left third, where a short text menu stands under a
// quiet header (Paused, the map and mode, the score, the clock). No card and no
// blur (panelBackdrop in model.js); the HUD steps back while it is open.

import './pause.css';
import { EV } from '../../../../shared/events.js';
import { TEAM_NAMES, isTeamMode } from '../../../../shared/constants.js';
import { getMapMeta } from '../../../../shared/maps/index.js';
import { h, setText, setClass, focusEl } from './dom.js';
import { hint } from './frame.js';
import { modeName, formatClock } from './model.js';

/**
 * One line of the menu: a real button (Enter, a click and pad A all press it) that takes the focus
 * when the pointer moves over it, so the brass tick marks one line for the mouse and the keys alike.
 */
function item(label, onClick, opts = {}) {
  const el = h(`button.sh-pause__item${opts.cls ? `.${opts.cls}` : ''}`, { type: 'button', onclick: onClick, data: opts.sound ? { sound: opts.sound } : null }, [h('span', { text: label })]);
  el.addEventListener('pointermove', () => {
    if (document.activeElement !== el) focusEl(el);
  });
  return el;
}

export function createPausePanel(ctx, shell) {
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
  const resume = item('Resume', () => shell.closePanel(true), { sound: 'confirm' });
  resume.dataset.navFirst = '';
  const menu = h('nav.sh-pause__menu', { 'aria-label': 'Pause menu', data: { nav: 'v' } }, [
    resume,
    item('Loadout', () => shell.openPanel('loadout')),
    item('Settings', () => shell.openPanel('settings')),
    item('Controls', () => shell.openPanel('controls')),
    h('hr.sh-pause__rule'),
    item(
      'Leave match',
      () => {
        shell.closeAll();
        ctx.events.emit(EV.UI_LEAVE_ROOM, {});
      },
      { cls: 'sh-pause__item--leave', sound: 'back' },
    ),
  ]);
  const column = h('section.sh-pause.sh-block', { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Paused', tabindex: -1 }, [
    h('header.sh-pause__head', null, [
      h('div.sh-pause__kicker', { text: 'Match in progress' }),
      h('h2.sh-pause__title', { text: 'Paused' }),
      h('p.sh-pause__sub', { text: 'The match keeps running while this menu is open.' }),
    ]),
    h('div.sh-pause__info', null, [where, h('div.sh-pause__state', null, [score, clock])]),
    menu,
  ]);
  const el = h('div.sh-modal.sh-modal--pause', null, [
    h('div.sh-pause__veil.sh-block', { 'aria-hidden': 'true' }),
    column,
    h('div.sh-pause__foot.sh-block', null, [hint('Esc', 'Resume')]),
  ]);

  function paint() {
    const match = ctx.game?.getMatch?.();
    if (!match) return;
    setText(where, `${getMapMeta(match.mapId)?.name || match.mapId}  /  ${modeName(match.mode)}`);
    const teams = isTeamMode(match.mode);
    setClass(score, 'is-hidden', !teams);
    if (teams) {
      const s = ctx.game.getTeamScores?.() || [0, 0];
      setText(alpha, String(s[0]));
      setText(bravo, String(s[1]));
    }
    const left = ctx.game.getPhaseTimeLeft?.() || 0;
    setText(clock, left > 0 ? formatClock(left) : '');
  }

  return {
    el,
    focusTarget: () => resume,
    show: paint,
    hide() {},
    update: paint,
    dispose() {},
  };
}
