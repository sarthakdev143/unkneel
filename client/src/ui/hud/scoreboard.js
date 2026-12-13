// Scoreboard, shown while Tab is held (v3 "gentle", owner-approved 2026-11-20): no plate. The match
// stays in view under one even scrim, the rest of the HUD steps back, and the board is type on
// hairlines: the map and mode, the score line ("ALPHA 34 — 29 BRAVO", yours friendly), the limit and
// the clock; then the tables. Team Deathmatch: the local player's team on the left, the opposition on
// the right; Free-For-All: one table. The rows are a fixed pool, refreshed ten times a second and
// only while visible.

import { EV } from '../../../../shared/events.js';
import { TEAM, TEAM_NAMES, MODE_NAMES, MAX_PLAYERS, isRoundMode, isTeamMode } from '../../../../shared/constants.js';
import { goalLine } from '../modeGoal.js';
import { h, textCell, intCell, flag, variant, clockStr, strCache } from './util.js';

const REFRESH_MS = 100;
const COLUMNS = [
  ['K', 'Kills'],
  ['D', 'Deaths'],
  ['A', 'Assists'],
  ['Score', 'Score'],
  ['Ping', 'Ping'],
];

const countStr = strCache((n) => (n === 1 ? '1 operator' : `${n} operators`));
const roomStr = strCache((code) => `Room ${code}`);

function table(parent, modifier) {
  const el = h('div', `hud-board__table hud-board__table--${modifier}`, parent);
  const head = h('div', 'hud-board__teamhead', el);
  const name = h('span', 'hud-board__teamname', head);
  const count = h('span', 'hud-board__teamcount', head);
  const total = h('span', 'hud-board__teamscore', head);
  const cols = h('div', 'hud-board__cols', el);
  h('span', 'hud-board__rank', cols, '#');
  h('span', 'hud-board__player', cols, 'Operator');
  const headStats = [];
  COLUMNS.forEach(([short, long], i) => {
    const span = h('span', i === COLUMNS.length - 1 ? 'hud-board__stat hud-board__stat--ping' : 'hud-board__stat', cols, short);
    span.title = long;
    headStats.push(span);
  });
  const rows = [];
  for (let i = 0; i < MAX_PLAYERS; i++) {
    const row = h('div', 'hud-board__row is-free', el);
    const rank = h('span', 'hud-board__rank', row);
    const player = h('span', 'hud-board__player', row);
    const pname = h('span', 'hud-board__name', player);
    const tag = h('span', 'hud-board__tag', player);
    const stat = () => intCell(h('span', 'hud-board__stat', row), -1);
    rows.push({
      setFree: flag(row, 'is-free', true),
      setSelf: flag(row, 'is-self'),
      setDead: flag(row, 'is-dead'),
      setRank: intCell(rank, -1),
      setName: textCell(pname),
      setTag: textCell(tag),
      kills: stat(),
      deaths: stat(),
      assists: stat(),
      score: stat(),
      ping: intCell(h('span', 'hud-board__stat hud-board__stat--ping', row), -1),
      name: null,
    });
  }
  return { el, rows, headStats, setName: textCell(name), setCount: textCell(count), setTotal: intCell(total, -1), setTone: variant(el), setHidden: flag(el, 'is-hidden'), setZombies: flag(el, 'is-zombies'), used: 0 };
}

export function createScoreboard(hud) {
  const el = h('div', 'hud-board', hud.root);
  const panel = h('div', 'hud-board__panel', el);
  const top = h('div', 'hud-board__top', panel);
  const heading = h('div', 'hud-board__heading', top);
  const where = h('div', 'hud-board__where', heading);
  const setMap = textCell(h('span', 'hud-board__map', where));
  h('span', 'hud-board__slash', where, '/');
  const setMode = textCell(h('span', 'hud-board__mode', where));
  // The teams' score, the player's team first (team modes only).
  const state = h('div', 'hud-board__state', heading);
  const ownName = h('span', 'hud-board__statename is-friendly', state);
  const setOwnName = textCell(ownName);
  const setOwnScore = intCell(h('span', 'hud-board__statescore', state), -1);
  h('i', 'hud-board__dash', state);
  const setFoeScore = intCell(h('span', 'hud-board__statescore', state), -1);
  const setFoeName = textCell(h('span', 'hud-board__statename is-hostile', state));
  const setStateHidden = flag(state, 'is-hidden');
  const info = h('div', 'hud-board__info', top);
  const setLimit = textCell(h('span', 'hud-board__limit', info));
  const setClock = textCell(h('span', 'hud-board__clock', info));
  const body = h('div', 'hud-board__body', panel);
  const left = table(body, 'own');
  const right = table(body, 'foe');
  const foot = h('div', 'hud-board__foot', panel);
  // What the score counts, when it is not kills: one line under the tables.
  const note = h('div', 'hud-board__note', panel);
  const setNote = textCell(note);
  const setRoom = textCell(h('span', 'hud-board__room', foot));
  const setPlayers = textCell(h('span', 'hud-board__players', foot));
  const setOn = flag(el, 'is-on');
  // The root knows too: everything that would sit under the panel steps aside (hudPanels.css).
  const setRootBoard = flag(hud.root, 'is-board');
  const setSolo = flag(el, 'is-solo');

  let held = false;
  let next = 0;
  let lastCount = -1;

  hud.on(EV.INPUT_ACTION, (p) => {
    if (p.action !== 'scoreboard') return;
    held = !!p.down;
    next = 0;
  });
  hud.on(EV.UI_PANEL_CHANGED, (p) => {
    if (p && p.blocking) held = false;
  });

  function fill(tbl, S, row, score, rank) {
    const game = S.game;
    const cells = tbl.rows[tbl.used++];
    cells.setFree(false);
    const player = game.getPlayer(score.id);
    const name = player ? player.name : game.getPlayerName(score.id);
    if (name !== cells.name) {
      cells.name = name;
      cells.setName(name || 'Operator');
    }
    const self = score.id === S.localId;
    cells.setSelf(self);
    // HOST only where someone hosts: a private room (never a matchmade one, never Training).
    const hosted = !game.getRoom()?.settings?.isPublic && !hud.ctx.session?.offline;
    cells.setTag(player && player.isBot ? 'Bot' : hosted && player && player.isHost ? 'Host' : '');
    const remote = self ? null : game.getRemotePlayer(score.id);
    cells.setDead(self ? S.view.active && !S.view.alive : !!remote && !remote.alive);
    cells.setRank(rank);
    cells.kills(score.kills);
    cells.deaths(score.deaths);
    cells.assists(score.assists);
    cells.score(score.score);
    cells.ping(player && player.isBot ? -1 : score.ping);
    return row;
  }

  function finish(tbl) {
    for (let i = tbl.used; i < MAX_PLAYERS; i++) tbl.rows[i].setFree(true);
  }

  const ZOMBIE_COLUMNS = Object.freeze(['Kills', 'Heads', 'Revives', 'Scrap', 'Ping']);
  let zombieHeaders = false;
  function setHeaders(zombies) {
    if (zombies === zombieHeaders) return;
    zombieHeaders = zombies;
    const labels = zombies ? ZOMBIE_COLUMNS : COLUMNS.map(([short]) => short);
    for (const tbl of [left, right]) {
      tbl.headStats.forEach((span, i) => { span.textContent = labels[i]; });
      tbl.setZombies(zombies);
    }
  }

  /** Graveyard (M14): one SURVIVORS table from the snapshot rows joined to roster names; no AI row ever appears. */
  function fillZombie(tbl, S, row, survivor, rank) {
    const game = S.game;
    const cells = tbl.rows[tbl.used++];
    cells.setFree(false);
    const name = game.getPlayerName(survivor.id);
    if (name !== cells.name) {
      cells.name = name;
      cells.setName(name || 'Operator');
    }
    cells.setSelf(survivor.id === S.localId);
    const remote = survivor.id === S.localId ? null : game.getRemotePlayer(survivor.id);
    cells.setDead(survivor.id === S.localId ? S.view.active && !S.view.alive : !!remote && (!remote.alive || remote.downed));
    cells.setTag('');
    cells.setRank(rank);
    cells.kills(survivor.kills);
    cells.deaths(survivor.headshots);
    cells.assists(survivor.revives);
    cells.score(survivor.scrap);
    cells.ping(-1);
    return row;
  }

  function refresh(S) {
    const game = S.game;
    const match = game.getMatch();
    const room = game.getRoom();
    if (!match) return;
    // Deathmatch (6.4) is the mode with no sides: one table for everyone.
    const ffa = !isTeamMode(match.mode);
    const map = hud.ctx.mapDef;
    setMap(map ? map.name : match.mapId);
    setMode(MODE_NAMES[match.mode] || match.mode);
    setLimit(goalLine(match.mode, match.scoreLimit));
    const leftMs = game.getPhaseTimeLeft();
    setClock(leftMs > 0 ? clockStr(leftMs) : '');
    // A newcomer's guided match takes nobody by its code (6.1): it shows none.
    setRoom(room && !match.guided ? roomStr(room.code) : '');
    setSolo(ffa);

    // The score counts the rounds won in the modes played in rounds (6.8), never the kills: the board
    // says so under the tables, so a reader never takes the number for a kill count (the owner read the
    // old one as broken math).
    const rounds = isRoundMode(match.mode);
    setNote(rounds ? 'The score counts the rounds won, not the kills.' : '');
    state.title = rounds ? 'The score counts rounds won, not kills' : '';

    const zombies = match.mode === 'zombies';
    setHeaders(zombies);
    const scores = game.getScores();
    left.used = 0;
    right.used = 0;
    if (zombies) {
      const grave = game.getZombiesState?.() || null;
      const survivors = grave && Array.isArray(grave.survivors) ? [...grave.survivors].sort((a, b) => b.kills - a.kills || a.id - b.id) : [];
      for (let i = 0; i < survivors.length && left.used < MAX_PLAYERS; i++) fillZombie(left, S, i, survivors[i], i + 1);
      left.setName('SURVIVORS');
      left.setTone('');
      left.setTotal(-1);
      left.setCount('');
      right.setHidden(true);
      setStateHidden(true);
      setSolo(true);
      finish(left);
      finish(right);
      const total = left.used;
      if (total !== lastCount) {
        lastCount = total;
        setPlayers(`${total} / ${room ? room.maxPlayers : MAX_PLAYERS} operators`);
      }
      return;
    }
    if (ffa) {
      for (let i = 0; i < scores.length && left.used < MAX_PLAYERS; i++) fill(left, S, i, scores[i], i + 1);
      left.setName('Operators');
      left.setTone('');
      left.setTotal(-1);
      left.setCount('');
    } else {
      const ownTeam = S.team === TEAM.BRAVO ? TEAM.BRAVO : TEAM.ALPHA;
      const foeTeam = ownTeam === TEAM.ALPHA ? TEAM.BRAVO : TEAM.ALPHA;
      for (let i = 0; i < scores.length; i++) {
        const t = game.getTeamOf(scores[i].id);
        const tbl = t === ownTeam ? left : t === foeTeam ? right : null;
        if (tbl && tbl.used < MAX_PLAYERS) fill(tbl, S, i, scores[i], tbl.used + 1);
      }
      const totals = game.getTeamScores();
      left.setName(TEAM_NAMES[ownTeam]);
      right.setName(TEAM_NAMES[foeTeam]);
      left.setTone('is-friendly');
      right.setTone('is-hostile');
      left.setTotal(totals[ownTeam - 1]);
      right.setTotal(totals[foeTeam - 1]);
      left.setCount(countStr(left.used));
      right.setCount(countStr(right.used));
    }
    right.setHidden(ffa);
    setStateHidden(ffa);
    if (!ffa) {
      const totals = game.getTeamScores();
      const ownTeam = S.team === TEAM.BRAVO ? TEAM.BRAVO : TEAM.ALPHA;
      const foeTeam = ownTeam === TEAM.ALPHA ? TEAM.BRAVO : TEAM.ALPHA;
      setOwnName(TEAM_NAMES[ownTeam]);
      setFoeName(TEAM_NAMES[foeTeam]);
      setOwnScore(totals[ownTeam - 1]);
      setFoeScore(totals[foeTeam - 1]);
    }
    finish(left);
    finish(right);
    const total = left.used + right.used;
    if (total !== lastCount) {
      lastCount = total;
      setPlayers(`${total} / ${room ? room.maxPlayers : MAX_PLAYERS} operators`);
    }
  }

  return {
    update(S) {
      const on = held && !S.chatOpen;
      setOn(on);
      setRootBoard(on);
      if (!on || S.now < next) return;
      next = S.now + REFRESH_MS;
      refresh(S);
    },
    /**
     * Lay the board out once, hidden (the HUD calls it at match start, behind the loading screen):
     * the first hold of the key only shows it (its first style and layout cost up to 64 ms there).
     */
    warm() {
      if (held) return;
      el.style.visibility = 'hidden';
      setOn(true);
      void el.offsetWidth;
      setOn(false);
      el.style.visibility = '';
    },
    hidden() {
      held = false;
      setOn(false);
      setRootBoard(false);
    },
    reset() {
      held = false;
      next = 0;
    },
  };
}
