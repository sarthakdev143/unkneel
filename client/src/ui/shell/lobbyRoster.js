// The lobby's player list: grouped by team in TDM, one list in FFA. Thin rows on hairlines
// (name, level, loadout, ping, ready), the group's count in its head, and up to two invite rows
// for the places still open. Rows are rebuilt only when the roster really changed; pings are
// patched in place, so the two-second ping refresh never disturbs hover or keyboard focus.

import './lobbyRoster.css';
import { EV } from '../../../../shared/events.js';
import { TEAM, TEAM_KEYS, isTeamMode } from '../../../../shared/constants.js';
import { loadoutLabel } from '../../../../shared/loadouts.js';
import { h, icon, setText, focusEl, focusables } from './dom.js';
import { button } from './controls.js';
import { rosterGroups, pingBars, openSlots, groupTally, inviteRows } from './model.js';

function pingCell() {
  const bars = h('span.sh-ping__bars', { 'aria-hidden': 'true' }, [h('i'), h('i'), h('i'), h('i')]);
  const text = h('span.sh-ping__ms.sh-num');
  return { el: h('span.sh-ping', null, [bars, text]), bars, text };
}

/**
 * @param {any} ctx
 * @param {{onInvite?: () => void}} [opts] onInvite: an invite row was pressed (copies the room's link)
 */
export function createRoster(ctx, opts = {}) {
  const body = h('div.sh-roster', { data: { nav: 'v' } });
  const el = h('section.sh-lobby__roster.sh-block', { style: '--sh-i: 2', 'aria-label': 'Roster' }, [body]);
  /** @type {Map<number, {bars: HTMLElement, text: HTMLElement}>} */
  const pings = new Map();
  let signature = '';

  function playerRow(p, you, canKick) {
    const self = p.id === you;
    // Your own row and the host's never ellipsize their name: the LVL tag and the title chip
    // are dropped first (the row's grid loses the level column), other players give way before them.
    const keep = self || p.isHost;
    const cell = p.isBot ? null : pingCell();
    if (cell) pings.set(p.id, cell);
    const kick =
      canKick && !self
        ? button('', { variant: 'ghost', size: 'sm', icon: 'close', sound: 'back', cls: 'sh-roster__kick', title: `Remove ${p.name}`, onClick: () => ctx.events.emit(EV.UI_KICK, { id: p.id }) })
        : null;
    if (kick) kick.dataset.player = String(p.id);
    // Ready: a tick and the word for humans who said so, a dash for those who have not; the host
    // starts the match and bots are always ready, so they show nothing.
    const asks = !p.isBot && !p.isHost;
    const ready = asks
      ? h(`span.sh-roster__ready${p.ready ? '.is-ready' : ''}`, { title: p.ready ? 'Ready' : 'Not ready', 'aria-label': p.ready ? 'Ready' : 'Not ready' }, [icon('check'), h('span', { text: 'Ready' })])
      : h('span.sh-roster__ready.is-empty');
    return h(`div.sh-roster__row${self ? '.sh-roster__row--self' : ''}${p.isHost ? '.sh-roster__row--host' : ''}${p.isBot ? '.sh-roster__row--bot' : ''}`, null, [
      // The player card's background, as a short stroke at the head of the row.
      h(`span.sh-roster__strip.sh-card--${p.isBot ? 'card_basic' : p.card || 'card_basic'}`, { 'aria-hidden': 'true' }),
      h('span.sh-roster__name', null, [
        h('span.sh-roster__nametext', { text: p.name }),
        p.supporter ? h('span.sh-roster__supporter', { title: 'Supports the game' }, [icon('coffee')]) : null,
        p.isHost ? h('span.sh-roster__mark', { text: 'Host' }) : null,
        self ? h('span.sh-roster__mark.sh-roster__mark--you', { text: 'You' }) : null,
        !keep && p.title ? h('span.sh-roster__title', { text: p.title }) : null,
      ]),
      keep ? null : p.isBot ? h('span.sh-roster__level.sh-roster__level--bot', { text: 'Bot' }) : h('span.sh-roster__level.sh-num', null, [h('i', { text: 'Lvl' }), h('span', { text: String(Math.max(1, p.level || 1)) })]),
      h('span.sh-roster__kit', { text: loadoutLabel(p.loadout) }),
      cell ? cell.el : h('span.sh-ping.sh-ping--bot'),
      ready,
      kick || h('span.sh-roster__nokick'),
    ]);
  }

  /** An open place: "+ Invite", which copies the room's invite link. */
  function inviteRow() {
    return h(
      'button.sh-roster__row.sh-roster__invite',
      { type: 'button', data: { sound: 'confirm' }, onclick: () => opts.onInvite?.(), title: 'Copy the invite link' },
      [h('span.sh-roster__plus', { 'aria-hidden': 'true' }), h('span.sh-roster__invitetext', { text: 'Invite' })],
    );
  }

  function paintPings(room) {
    for (const p of room.players) {
      const cell = pings.get(p.id);
      if (!cell) continue;
      const level = String(pingBars(p.ping));
      if (cell.bars.dataset.level !== level) cell.bars.dataset.level = level;
      setText(cell.text, p.ping > 0 ? `${Math.round(p.ping)} ms` : '-- ms');
    }
  }

  /**
   * @param {import('../../../../shared/types.js').RoomState} room
   * @param {{you: number, host: boolean, canSwitch: boolean}} view
   */
  function render(room, view) {
    const tdm = isTeamMode(room.settings.mode);
    const myTeam = room.players.find((p) => p.id === view.you)?.team || TEAM.NONE;
    const sig = `${view.you}|${view.host}|${view.canSwitch}|${room.settings.mode}|${room.maxPlayers}|${room.players.map((p) => `${p.id}:${p.name}:${p.team}:${p.isHost ? 1 : 0}:${p.isBot ? 1 : 0}:${p.loadout.primary}:${p.loadout.secondary}:${p.level}:${p.title}:${p.card}:${p.supporter ? 1 : 0}:${p.ready ? 1 : 0}`).join(',')}`;
    if (sig !== signature) {
      signature = sig;
      // Keyboard focus survives the rebuild: the same control if it still exists,
      // else (the player just removed) the control that took its place in the list.
      const focused = body.contains(document.activeElement) ? document.activeElement : null;
      const focusKey = focused ? (focused.dataset.player ? `[data-player="${focused.dataset.player}"]` : focused.dataset.team ? `[data-team="${focused.dataset.team}"]` : '') : '';
      const focusAt = focused ? focusables(body).indexOf(focused) : -1;
      pings.clear();
      const groups = rosterGroups(room.players, room.settings.mode);
      // Free places are shown as invite rows, split evenly between the teams (two a team at most).
      const free = Math.max(0, room.maxPlayers - room.players.length);
      body.replaceChildren(
        ...groups.map((g) => {
          const open = inviteRows(openSlots(room.maxPlayers, groups.length, g.players.length, free));
          const canJoin = tdm && view.canSwitch && g.team !== myTeam;
          const join = canJoin ? button(`Join ${g.name}`, { variant: 'ghost', size: 'sm', icon: 'swap', sound: 'toggle', cls: 'sh-roster__join', onClick: () => ctx.events.emit(EV.UI_SET_TEAM, { team: g.team }) }) : null;
          if (join) join.dataset.team = String(g.team);
          const invites = [];
          for (let i = 0; i < open; i++) invites.push(inviteRow());
          return h(`div.sh-roster__group.sh-roster__group--${TEAM_KEYS[g.team]}`, null, [
            h('div.sh-roster__grouphead', null, [
              h('span.sh-roster__swatch', { 'aria-hidden': 'true' }),
              h('span.sh-roster__team', { text: g.team === TEAM.NONE ? 'Operators' : g.name }),
              join,
              h('span.sh-roster__teamcount.sh-num', { text: groupTally(g.players.length, room.maxPlayers, groups.length) }),
            ]),
            ...g.players.map((p) => playerRow(p, view.you, view.host)),
            ...invites,
          ]);
        }),
      );
      if (focused) {
        const list = focusables(body);
        // After a team switch the button to switch back is the natural place to be.
        const fallback = focused.dataset.team ? body.querySelector('[data-team]') : list[Math.min(focusAt, list.length - 1)];
        focusEl((focusKey && body.querySelector(focusKey)) || fallback || null);
      }
    }
    paintPings(room);
  }

  return {
    el,
    render,
    reset() {
      signature = '';
    },
  };
}
