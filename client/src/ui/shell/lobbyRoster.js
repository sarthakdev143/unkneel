// The lobby's player list: grouped by team in TDM, one list in FFA. Rows are
// rebuilt only when the roster really changed; pings are patched in place, so
// the two-second ping refresh never disturbs hover or keyboard focus.

import './lobbyRoster.css';
import { EV } from '../../../../shared/events.js';
import { TEAM, TEAM_KEYS, isTeamMode } from '../../../../shared/constants.js';
import { loadoutLabel } from '../../../../shared/loadouts.js';
import { h, icon, setText, focusEl, focusables } from './dom.js';
import { button } from './controls.js';
import { kicker } from './frame.js';
import { rosterGroups, pingBars, plural, openSlots } from './model.js';
import { levelBadge } from './progressKit.js';

function pingCell() {
  const bars = h('span.sh-ping__bars', { 'aria-hidden': 'true' }, [h('i'), h('i'), h('i'), h('i')]);
  const text = h('span.sh-ping__ms.sh-num');
  return { el: h('span.sh-ping', null, [bars, text]), bars, text };
}

/** @param {any} ctx */
export function createRoster(ctx) {
  const count = h('span.sh-lobby__count.sh-num');
  const body = h('div.sh-roster', { data: { nav: 'v' } });
  const el = h('section.sh-lobby__roster.bl-panel.bl-panel--ticks.sh-block', { style: '--sh-i: 1', 'aria-label': 'Roster' }, [
    h('header.sh-panelhead', null, [kicker('Roster'), count]),
    body,
  ]);
  /** @type {Map<number, {bars: HTMLElement, text: HTMLElement}>} */
  const pings = new Map();
  let signature = '';

  function playerRow(p, you, canKick) {
    const self = p.id === you;
    const cell = p.isBot ? null : pingCell();
    if (cell) pings.set(p.id, cell);
    const kick =
      canKick && !self
        ? button('', { variant: 'ghost', size: 'sm', icon: 'close', sound: 'back', cls: 'sh-roster__kick', title: `Remove ${p.name}`, onClick: () => ctx.events.emit(EV.UI_KICK, { id: p.id }) })
        : null;
    if (kick) kick.dataset.player = String(p.id);
    // A player card: the card background as a strip, the level badge (humans), name and title, ready.
    let badge = null;
    if (!p.isBot) {
      const b = levelBadge();
      b.update(Math.max(1, p.level || 1));
      b.el.classList.add('sh-roster__badge');
      badge = b.el;
    }
    const ready = !p.isBot && !p.isHost ? h(`span.sh-roster__ready${p.ready ? '.is-ready' : ''}`, { title: p.ready ? 'Ready' : 'Not ready', 'aria-label': p.ready ? 'Ready' : 'Not ready' }, [icon('check')]) : h('span.sh-roster__ready.is-empty');
    return h(`div.sh-roster__row.sh-roster__row--card${self ? '.sh-roster__row--self' : ''}${p.isBot ? '.sh-roster__row--bot' : ''}`, null, [
      h(`span.sh-roster__strip.sh-card--${p.isBot ? 'card_basic' : p.card || 'card_basic'}`, { 'aria-hidden': 'true' }),
      badge || icon('bot', 'sh-roster__icon'),
      h('span.sh-roster__name', null, [
        h('span.sh-roster__nametext', { text: p.name }),
        p.title ? h('span.sh-roster__title', { text: p.title }) : null,
        p.supporter ? h('span.sh-roster__supporter', { title: 'Supports the game' }, [icon('coffee')]) : null,
        self ? h('span.bl-tag', { text: 'You' }) : null,
        p.isHost ? h('span.bl-tag', { text: 'Host' }) : null,
      ]),
      ready,
      h('span.sh-roster__kit', { text: loadoutLabel(p.loadout) }),
      cell ? cell.el : h('span.sh-ping.sh-ping--bot', { text: 'Bot' }),
      kick || h('span.sh-roster__nokick'),
    ]);
  }

  /** The free places of a group as one quiet line, not a row each. @param {number} n */
  function openRow(n) {
    return h('div.sh-roster__row.sh-roster__row--open', null, [icon('user', 'sh-roster__icon'), h('span', { text: n === 1 ? '1 open slot' : `${n} open slots` })]);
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
    setText(count, `${room.players.length} / ${room.maxPlayers}`);
    const tdm = isTeamMode(room.settings.mode);
    const myTeam = room.players.find((p) => p.id === view.you)?.team || TEAM.NONE;
    const sig = `${view.you}|${view.host}|${view.canSwitch}|${room.settings.mode}|${room.players.map((p) => `${p.id}:${p.name}:${p.team}:${p.isHost ? 1 : 0}:${p.isBot ? 1 : 0}:${p.loadout.primary}:${p.loadout.secondary}:${p.level}:${p.title}:${p.card}:${p.supporter ? 1 : 0}:${p.ready ? 1 : 0}`).join(',')}`;
    if (sig !== signature) {
      signature = sig;
      // Keyboard focus survives the rebuild: the same control if it still exists,
      // else (the player just removed) the control that took its place in the list.
      const focused = body.contains(document.activeElement) ? document.activeElement : null;
      const focusKey = focused ? (focused.dataset.player ? `[data-player="${focused.dataset.player}"]` : focused.dataset.team ? `[data-team="${focused.dataset.team}"]` : '') : '';
      const focusAt = focused ? focusables(body).indexOf(focused) : -1;
      pings.clear();
      const groups = rosterGroups(room.players, room.settings.mode);
      // Free places are shown as open slots, split evenly between the teams.
      const free = Math.max(0, room.maxPlayers - room.players.length);
      body.replaceChildren(
        ...groups.map((g) => {
          const open = openSlots(room.maxPlayers, groups.length, g.players.length, free);
          const canJoin = tdm && view.canSwitch && g.team !== myTeam;
          const join = canJoin ? button(`Join ${g.name}`, { variant: 'ghost', size: 'sm', icon: 'swap', sound: 'toggle', onClick: () => ctx.events.emit(EV.UI_SET_TEAM, { team: g.team }) }) : null;
          if (join) join.dataset.team = String(g.team);
          return h(`div.sh-roster__group.sh-roster__group--${TEAM_KEYS[g.team]}`, null, [
            h('div.sh-roster__grouphead', null, [
              h('span.sh-roster__swatch'),
              h('span.sh-roster__team', { text: g.name }),
              h('span.sh-roster__teamcount.sh-num', { text: plural(g.players.length, 'operator', 'operators') }),
              join,
            ]),
            ...g.players.map((p) => playerRow(p, view.you, view.host)),
            open > 0 ? openRow(open) : null,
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
