// The lobby's teams (CONTRACT 9.12), v3 "gentle": quiet hairline lists. A column per team in team
// modes (one list over both columns in Deathmatch), each under a head: the team's
// name in its muted colour (yours friendly, theirs hostile), "Your team" on yours, JOIN <TEAM> on the
// other, and the count. A row is the player's card initial (or the bot mark), the name with the
// Supporter mark and the title, the weapon they carry, and under it one quiet line of what they
// are (Host, You, Ready or On results, the level, the ping; or Bot and its skill); the host can remove others (×,
// on a hovered or focused row, always on touch). Open places are "+ Invite a friend" rows (two a
// group at most) that copy the room's link. Rows are rebuilt only when the roster really changed;
// pings are patched in place, so the two-second ping refresh never disturbs hover or focus.
// Styling: lobby.css's tail (Tier 5.5 merge — lobby.css loads before this module at screenLobby).


import { EV } from '../../../../shared/events.js';
import { TEAM, TEAM_KEYS, isTeamMode } from '../../../../shared/constants.js';
import { sanitizeLoadout } from '../../../../shared/loadouts.js';
import { WEAPONS } from '../../../../shared/weapons.js';
import { h, icon, setText, focusEl, focusables } from './dom.js';
import { avatarMark } from './phosphor.js';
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
 * @param {{onInvite?: () => void}} [opts] onInvite: an invite row was pressed (copies the room's link)
 */
export function createRoster(ctx, opts = {}) {
  const body = h('div.sh-roster', { data: { nav: 'v' } });
  const el = h('section.sh-lobby__roster', { 'aria-label': 'Teams' }, [body]);
  /** @type {Map<number, {el: HTMLElement, text: HTMLElement}>} */
  const pings = new Map();
  let signature = '';

  function playerRow(p, you, canKick, skill) {
    const self = p.id === you;
    // Your own row and the host's never cut their name: the level and the title are left out,
    // and the weapon gives way before them.
    const keep = self || p.isHost;
    const cell = p.isBot ? null : pingCell();
    if (cell) pings.set(p.id, cell);
    const kick =
      canKick && !self
        ? h('button.sh-roster__kick', { type: 'button', title: `Remove ${p.name}`, 'aria-label': `Remove ${p.name}`, data: { sound: 'back', player: String(p.id) }, onclick: () => ctx.events.emit(EV.UI_KICK, { id: p.id }) }, [icon('close')])
        : null;
    // What the player is, in one quiet line: the marks first, then the level or the bot's skill,
    // then the ping. The host starts the match and bots are always ready, so neither says Ready;
    // a player who has not readied up says nothing (the ready line counts them). A player still on
    // the summary of the last match is not back yet: "On results" (the room shows who is back).
    const asks = !p.isBot && !p.isHost;
    const sub = [
      p.spectator ? h('span.sh-roster__mark', { text: 'Spectating' }) : null,
      p.isHost ? h('span.sh-roster__mark', { text: 'Host' }) : null,
      self ? h('span.sh-roster__mark.sh-roster__mark--you', { text: 'You' }) : null,
      !p.isBot && p.onSummary ? h('span.sh-roster__ready.is-away', { text: 'On results' }) : null,
      asks && !p.onSummary && p.ready ? h('span.sh-roster__ready.is-ready', { text: 'Ready' }) : null,
      p.isBot ? h('span.sh-roster__level.sh-roster__level--bot', { text: 'Bot' }) : null,
      p.isBot ? h('span.sh-roster__skill', { text: skill }) : null,
      !keep && !p.isBot ? h('span.sh-roster__level.sh-num', null, [h('i', { text: 'Lvl' }), h('span', { text: ` ${Math.max(1, p.level || 1)}` })]) : null,
      cell ? cell.el : null,
    ];
    const avatar = p.isBot
      ? h('span.sh-roster__av.sh-roster__av--bot', { 'aria-hidden': 'true' }, [icon('robot')])
      : h(`span.sh-roster__av.sh-card--${p.card || 'card_basic'}`, { 'aria-hidden': 'true' }, [avatarMark('sh-roster__who')]);
    const primary = p.spectator ? '' : WEAPONS[sanitizeLoadout(p.loadout).primary]?.name || '';
    return h(`div.sh-roster__row${self ? '.sh-roster__row--self' : ''}${p.isHost ? '.sh-roster__row--host' : ''}${p.isBot ? '.sh-roster__row--bot' : ''}`, null, [
      avatar,
      h('span.sh-roster__name', null, [
        h('span.sh-roster__nametext', { text: p.name }),
        p.supporter ? h('span.sh-roster__supporter', { title: 'Supports the game', 'aria-label': 'Supporter' }, [icon('coffee')]) : null,
        !keep && p.title ? h('span.sh-roster__title', { text: p.title }) : null,
      ]),
      h('span.sh-roster__kit', { text: primary, title: primary }),
      kick || h('span.sh-roster__nokick'),
      h('span.sh-roster__sub', null, sub),
    ]);
  }

  /** An open place: "+ Invite a friend", which copies the room's invite link. */
  function inviteRow() {
    return h('button.sh-roster__invite', { type: 'button', data: { sound: 'confirm' }, onclick: () => opts.onInvite?.(), title: 'Copy the invite link' }, [h('span.sh-roster__invitetext', { text: '+ Invite a friend' })]);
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
    const sig = `${view.you}|${view.host}|${view.canSwitch}|${room.settings.mode}|${skill}|${room.maxPlayers}|${room.players.map((p) => `${p.id}:${p.name}:${p.team}:${p.isHost ? 1 : 0}:${p.isBot ? 1 : 0}:${p.spectator ? 1 : 0}:${p.loadout.primary}:${p.loadout.secondary}:${p.level}:${p.title}:${p.card}:${p.supporter ? 1 : 0}:${p.ready ? 1 : 0}:${p.onSummary ? 1 : 0}`).join(',')}`;
    if (sig !== signature) {
      signature = sig;
      // Keyboard focus survives the rebuild: the same control if it still exists,
      // else (the player just removed) the control that took its place in the list.
      const focused = body.contains(document.activeElement) ? document.activeElement : null;
      const focusKey = focused ? (focused.dataset.player ? `[data-player="${focused.dataset.player}"]` : focused.dataset.team ? `[data-team="${focused.dataset.team}"]` : '') : '';
      const focusAt = focused ? focusables(body).indexOf(focused) : -1;
      pings.clear();
      const groups = rosterGroups(room.players, room.settings.mode);
      // Free places are shown as invite rows, split evenly between the teams (two a team at most);
      // spectators sit outside the playing cap, so they neither fill nor open a place.
      const free = Math.max(0, room.maxPlayers - room.players.filter((p) => !p.spectator).length);
      body.classList.toggle('is-one', groups.length === 1);
      body.replaceChildren(
        ...groups.map((g) => {
          const specGroup = tdm && g.team === TEAM.NONE;
          const open = specGroup ? 0 : inviteRows(openSlots(room.maxPlayers, groups.length, g.players.length, free));
          const mine = tdm && g.team === myTeam;
          const canJoin = tdm && view.canSwitch && g.team !== TEAM.NONE && g.team !== myTeam;
          const join = canJoin ? h('button.sh-roster__join', { type: 'button', data: { sound: 'toggle', team: String(g.team) }, onclick: () => ctx.events.emit(EV.UI_SET_TEAM, { team: g.team }) }, [h('span', { text: `Join ${word(g.name)}` })]) : null;
          const invites = [];
          for (let i = 0; i < open; i++) invites.push(inviteRow());
          // The rows of one list fill both columns in Free-For-All (as many down each as it takes).
          const list = h('div.sh-roster__rows', null, [...g.players.map((p) => playerRow(p, view.you, view.host, skill)), ...invites]);
          if (groups.length === 1) list.style.setProperty('--sh-roster-rows', String(Math.max(1, Math.ceil((g.players.length + open) / 2))));
          return h(`div.sh-roster__group.sh-roster__group--${TEAM_KEYS[g.team]}${tdm ? (mine ? '.is-mine' : '.is-theirs') : ''}`, null, [
            h('div.sh-roster__grouphead', null, [
              h('span.sh-roster__team', null, [h('span', { text: g.team === TEAM.NONE ? 'Operators' : word(g.name) }), mine ? h('small.sh-roster__yours', { text: 'Your team' }) : null]),
              join,
              h('span.sh-roster__teamcount.sh-num', { text: specGroup ? String(g.players.length) : groupTally(g.players.length, room.maxPlayers, groups.length) }),
            ]),
            list,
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
