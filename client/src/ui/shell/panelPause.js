// Pause menu (CONTRACT 9.12): opened when the pointer lock is lost or Esc is
// pressed in a match. The match keeps running behind it.

import './pause.css';
import { EV } from '../../../../shared/events.js';
import { TEAM_NAMES, isTeamMode } from '../../../../shared/constants.js';
import { getMapMeta } from '../../../../shared/maps/index.js';
import { h, setText, setClass } from './dom.js';
import { button } from './controls.js';
import { dialog, hint } from './frame.js';
import { modeName, formatClock } from './model.js';

export function createPausePanel(ctx, shell) {
  const where = h('div.sh-pause__where');
  const alpha = h('span.sh-pause__points.sh-num');
  const bravo = h('span.sh-pause__points.sh-num');
  const clock = h('span.sh-pause__clock.sh-num');
  const score = h('div.sh-pause__score', null, [
    h('span.sh-pause__team.sh-pause__team--alpha', { text: TEAM_NAMES[1] }),
    alpha,
    h('span.sh-pause__dash', { 'aria-hidden': 'true' }),
    bravo,
    h('span.sh-pause__team.sh-pause__team--bravo', { text: TEAM_NAMES[2] }),
  ]);
  const resume = button('Resume', { variant: 'primary', size: 'lg', block: true, sound: 'confirm', onClick: () => shell.closePanel(true) });
  // Peek & fire locked in this match: the ways to unlock it are one click away.
  const unlockRow = button('Unlock peek & fire', { variant: 'ghost', block: true, icon: 'lock', cls: 'sh-pause__unlock', onClick: () => shell.openPanel('unlock') });
  const view = dialog({
    name: 'pause',
    kicker: 'Match in progress',
    title: 'Paused',
    sub: 'The match keeps running while this menu is open.',
    width: 400,
    body: [
      h('div.sh-pause__info', null, [where, h('div.sh-pause__state', null, [score, clock])]),
      h('div.sh-pause__menu', { data: { nav: 'v' } }, [
        resume,
        button('Loadout', { variant: 'ghost', block: true, onClick: () => shell.openPanel('loadout') }),
        button('Settings', { variant: 'ghost', block: true, onClick: () => shell.openPanel('settings') }),
        button('Controls', { variant: 'ghost', block: true, onClick: () => shell.openPanel('controls') }),
        unlockRow,
        h('hr.bl-rule'),
        button('Leave match', {
          variant: 'danger',
          block: true,
          icon: 'exit',
          sound: 'back',
          onClick: () => {
            shell.closeAll();
            ctx.events.emit(EV.UI_LEAVE_ROOM, {});
          },
        }),
      ]),
    ],
    footNote: hint('Esc', 'Resume'),
  });

  /** Locked: the match's own answer once the lean batch provides it, else the account's access. */
  function leanLocked() {
    const game = ctx.game;
    if (typeof game?.canLean === 'function') return !game.canLean();
    return game?.getProfile?.()?.access?.lean === false;
  }

  function paint() {
    setClass(unlockRow, 'is-hidden', !leanLocked());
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
    el: view.el,
    focusTarget: () => resume,
    show: paint,
    hide() {},
    update: paint,
    dispose() {},
  };
}
