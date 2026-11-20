// The lobby's player list, console premium: a column per team in TDM (one list over both columns
// in FFA and Gun Game), each under a head with the team's colour, its count and the way to join
// it. A row is a small plate: the avatar (the initial on the player's card, or the bot mark), the
// name with its title, what the player is (Host, You, Ready, the level, the ping, or Bot and its
// skill) and the weapon they carry; the host can remove others. Open places are dashed "+ Invite
// a friend" slots (two a group at most) that copy the room's link. Rows are rebuilt only when the
// roster really changed; pings are patched in place, so the two-second ping refresh never
// disturbs hover or keyboard focus.

import './lobbyRoster.css';
import { EV } from '../../../../shared/events.js';
import { TEAM, TEAM_KEYS, isTeamMode } from '../../../../shared/constants.js';
import { sanitizeLoadout } from '../../../../shared/loadouts.js';
import { WEAPONS } from '../../../../shared/weapons.js';
import { h, icon, setText, focusEl, focusables } from './dom.js';
import { button } from './controls.js';
import { rosterGroups, pingBars, openSlots, groupTally, inviteRows } from './model.js';

/** A team's name as a word, not a shout: ALPHA -> Alpha. */
const word = (s) => (s ? s.charAt(0) + s.slice(1).toLowerCase() : '');
/** A bot's skill as the row says it. */
const SKILL = { recruit: 'Recruit', regular: 'Regular', veteran: 'Veteran' };

function pingCell() {
  const text = h('span.sh-ping__ms.sh-num');
  return { el: h('span.sh-ping', null, [text]), text };
}

/**
 * @param {any} ctx
 * @param {{onInvite?: () => void}} [opts] onInvite: an invite slot was pressed (copies the room's link)
 */
export function createRoster(ctx, opts = {}) {
  const body = h('div.sh-roster', { data: { nav: 'v' } });
  const el = h('section.sh-lobby__roster.sh-block', { style: '--sh-i: 2', 'aria-label': 'Roster' }, [body]);
  /** @type {Map<number, {el: HTMLElement, text: HTMLElement}>} */
  const pings = new Map();
  let signature = '';

  function playerRow(p, you, canKick, skill) {
    const self = p.id === you;
    // Your own row and the host's never ellipsize their name: the LVL tag and the title chip
    // are left out, and the weapon gives way before them.
    const keep = self || p.isHost;
    const cell = p.isBot ? null : pingCell();
    if (cell) pings.set(p.id, cell);
    const kick =
      canKick && !self
        ? button('', { variant: 'ghost', size: 'sm', icon: 'close', sound: 'back', cls: 'sh-roster__kick', title: `Remove ${p.name}`, onClick: () => ctx.events.emit(EV.UI_KICK, { id: p.id }) })
        : null;
    if (kick) kick.dataset.player = String(p.id);
    // What the player is, in one quiet line: the marks first, then the level or the bot's skill,
    // then the ping. The host starts the match and bots are always ready, so neither says Ready;
    // a player who has not readied up says nothing (the ready summary counts them).
    const asks = !p.isBot && !p.isHost;
    const sub = [
      p.isHost ? h('span.sh-roster__mark', { text: 'Host' }) : null,
      self ? h('span.sh-roster__mark.sh-roster__mark--you', { text: 'You' }) : null,
      asks && p.ready ? h('span.sh-roster__ready.is-ready', { text: 'Ready' }) : null,
      p.isBot ? h('span.sh-roster__level.sh-roster__level--bot', { text: 'Bot' }) : null,
      p.isBot ? h('span.sh-roster__skill', { text: skill }) : null,
      !keep && !p.isBot ? h('span.sh-roster__level.sh-num', null, [h('i', { text: 'Lvl' }), h('span', { text: String(Math.max(1, p.level || 1)) })]) : null,
      cell ? cell.el : null,
    ];
    const avatar = p.isBot
      ? h('span.sh-roster__av.sh-roster__av--bot', { 'aria-hidden': 'true' }, [icon('robot')])
      : h(`span.sh-roster__av.sh-card--${p.card || 'card_basic'}`, { 'aria-hidden': 'true' }, [h('span.sh-roster__initial', { text: (p.name.trim()[0] || '?').toUpperCase() })]);
    const primary = WEAPONS[sanitizeLoadout(p.loadout).primary]?.name || '';
    return h(`div.sh-roster__row${self ? '.sh-roster__row--self' : ''}${p.isHost ? '.sh-roster__row--host' : ''}${p.isBot ? '.sh-roster__row--bot' : ''}`, null, [
      avatar,
      h('span.sh-roster__body', null, [
        h('span.sh-roster__name', null, [
          h('span.sh-roster__nametext', { text: p.name }),
          p.supporter ? h('span.sh-roster__supporter', { title: 'Supports the game' }, [icon('coffee')]) : null,
          !keep && p.title ? h('span.sh-roster__title', { text: p.title }) : null,
        ]),
        h('span.sh-roster__sub', null, sub),
      ]),
      h('span.sh-roster__kit', { text: primary, title: primary }),
      kick || h('span.sh-roster__nokick'),
    ]);
  }

  /** An open place: a dashed slot, "+ Invite a friend", which copies the room's invite link. */
  function inviteRow() {
    return h('button.sh-roster__row.sh-roster__invite.bl-slot', { type: 'button', data: { sound: 'confirm' }, onclick: () => opts.onInvite?.(), title: 'Copy the invite link' }, [h('span.sh-roster__invitetext', { text: '+ Invite a friend' })]);
  }

  function paintPings(room) {
    for (const p of room.players) {
      const cell = pings.get(p.id);
      if (!cell) continue;
      const level = String(pingBars(p.ping));
      if (cell.el.dataset.level !== level) cell.el.dataset.level = level;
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
    const skill = SKILL[room.settings.botDifficulty] || room.settings.botDifficulty || '';
    const sig = `${view.you}|${view.host}|${view.canSwitch}|${room.settings.mode}|${skill}|${room.maxPlayers}|${room.players.map((p) => `${p.id}:${p.name}:${p.team}:${p.isHost ? 1 : 0}:${p.isBot ? 1 : 0}:${p.loadout.primary}:${p.loadout.secondary}:${p.level}:${p.title}:${p.card}:${p.supporter ? 1 : 0}:${p.ready ? 1 : 0}`).join(',')}`;
    if (sig !== signature) {
      signature = sig;
      // Keyboard focus survives the rebuild: the same control if it still exists,
      // else (the player just removed) the control that took its place in the list.
      const focused = body.contains(document.activeElement) ? document.activeElement : null;
      const focusKey = focused ? (focused.dataset.player ? `[data-player="${focused.dataset.player}"]` : focused.dataset.team ? `[data-team="${focused.dataset.team}"]` : '') : '';
      const focusAt = focused ? focusables(body).indexOf(focused) : -1;
      pings.clear();
      const groups = rosterGroups(room.players, room.settings.mode);
      // Free places are shown as invite slots, split evenly between the teams (two a team at most).
      const free = Math.max(0, room.maxPlayers - room.players.length);
      body.classList.toggle('is-one', groups.length === 1);
      body.replaceChildren(
        ...groups.map((g) => {
          const open = inviteRows(openSlots(room.maxPlayers, groups.length, g.players.length, free));
          const mine = tdm && g.team === myTeam;
          const canJoin = tdm && view.canSwitch && g.team !== myTeam;
          const join = canJoin ? button(`Join ${word(g.name)}`, { size: 'sm', icon: 'swap', sound: 'toggle', cls: 'sh-roster__join', onClick: () => ctx.events.emit(EV.UI_SET_TEAM, { team: g.team }) }) : null;
          if (join) join.dataset.team = String(g.team);
          const invites = [];
          for (let i = 0; i < open; i++) invites.push(inviteRow());
          return h(`div.sh-roster__group.sh-roster__group--${TEAM_KEYS[g.team]}`, null, [
            h('div.sh-roster__grouphead', null, [
              h('span.sh-roster__team', null, [h('span', { text: g.team === TEAM.NONE ? 'Operators' : word(g.name) }), mine ? h('small.sh-roster__yours', { text: 'Your team' }) : null]),
              join,
              h('span.sh-roster__teamcount.sh-num', { text: groupTally(g.players.length, room.maxPlayers, groups.length) }),
            ]),
            h('div.sh-roster__rows', null, [...g.players.map((p) => playerRow(p, view.you, view.host, skill)), ...invites]),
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
