// Scoreboard, shown while Tab is held. Team Deathmatch: the local player's
// team on the left, the opposition on the right, each under a header in its
// side's colour with the team score in a box; Free-For-All: one table. Your
// row is lit amber, every human's ping has signal bars, and the match's top
// score is marked MVP. The rows are a fixed pool, refreshed ten times a second
// and only while visible.

import { EV } from '../../../../shared/events.js';
import { TEAM, TEAM_NAMES, MODE_NAMES, MAX_PLAYERS } from '../../../../shared/constants.js';
import { h, textCell, intCell, flag, variant, clockStr, strCache } from './util.js';

const REFRESH_MS = 100;
const COLUMNS = [
  ['K', 'Kills'],
  ['D', 'Deaths'],
  ['A', 'Assists'],
  ['Score', 'Score'],
  ['Ping', 'Ping'],
];

/** Ping (ms) at or under each step earns that many bars: 4 up to 40, 3 up to 80, 2 up to 150, else 1. */
const PING_STEPS = [40, 80, 150];
const BARS_CLASS = ['is-p0', 'is-p1', 'is-p2', 'is-p3', 'is-p4'];

/** Signal bars for a ping in ms: 4 (best) to 1; 0 for no ping at all (a bot, reported as -1). */
export function pingLevel(ping) {
  if (!(ping >= 0)) return 0;
  let bars = 4;
  for (const step of PING_STEPS) {
    if (ping <= step) return bars;
    bars -= 1;
  }
  return bars;
}

/**
 * The MVP: the highest score in the match, more kills breaking a tie, then the first listed;
 * 0 while nobody has scored.
 * @param {ReadonlyArray<{id: number, score: number, kills: number}>} rows
 */
export function mvpOf(rows) {
  let best = null;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!best || r.score > best.score || (r.score === best.score && r.kills > best.kills)) best = r;
  }
  return best && best.score > 0 ? best.id : 0;
}

const limitStr = strCache((n) => `First to ${n}`);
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
  for (const [short, long] of COLUMNS) h('span', 'hud-board__stat', cols, short).title = long;
  const rows = [];
  for (let i = 0; i < MAX_PLAYERS; i++) {
    const row = h('div', 'hud-board__row is-free', el);
    const rank = h('span', 'hud-board__rank', row);
    const player = h('span', 'hud-board__player', row);
    const pname = h('span', 'hud-board__name', player);
    const tag = h('span', 'hud-board__tag', player);
    const stat = () => intCell(h('span', 'hud-board__stat', row), -1);
    const cells = {
      setFree: flag(row, 'is-free', true),
      setSelf: flag(row, 'is-self'),
      setDead: flag(row, 'is-dead'),
      setMvp: flag(row, 'is-mvp'),
      setRank: intCell(rank, -1),
      setName: textCell(pname),
      setTag: textCell(tag),
      kills: stat(),
      deaths: stat(),
      assists: stat(),
      score: stat(),
      setBars: null,
      ping: null,
      name: null,
    };
    // Ping: signal bars (no text, so the row still reads as its numbers) before the number.
    const pingEl = h('span', 'hud-board__stat hud-board__stat--ping', row);
    const bars = h('i', 'hud-board__bars is-p0', pingEl);
    for (let b = 0; b < 4; b++) h('b', null, bars);
    cells.setBars = variant(bars);
    cells.setBars('is-p0');
    cells.ping = intCell(pingEl, -1);
    rows.push(cells);
  }
  return { el, rows, setName: textCell(name), setCount: textCell(count), setTotal: intCell(total, -1), setTone: variant(el), setHidden: flag(el, 'is-hidden'), used: 0 };
}

export function createScoreboard(hud) {
  const el = h('div', 'hud-board', hud.root);
  const panel = h('div', 'hud-board__panel', el);
  const top = h('div', 'hud-board__top', panel);
  const heading = h('div', 'hud-board__heading', top);
  const setMap = textCell(h('span', 'hud-board__map', heading));
  const setMode = textCell(h('span', 'hud-board__mode', heading));
  const info = h('div', 'hud-board__info', top);
  const setLimit = textCell(h('span', 'hud-board__limit', info));
  const setClock = textCell(h('span', 'hud-board__clock', info));
  const body = h('div', 'hud-board__body', panel);
  const left = table(body, 'own');
  const right = table(body, 'foe');
  const foot = h('div', 'hud-board__foot', panel);
  const setRoom = textCell(h('span', 'hud-board__room', foot));
  const setPlayers = textCell(h('span', 'hud-board__players', foot));
  const setOn = flag(el, 'is-on');
  // The root knows too: everything that would sit under the panel steps aside (hudPanels.css).
  const setRootBoard = flag(hud.root, 'is-board');
  const setSolo = flag(el, 'is-solo');

  let held = false;
  let next = 0;
  let lastCount = -1;
  /** The id marked MVP on this refresh (0: none). */
  let mvp = 0;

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
    cells.setTag(player && player.isBot ? 'Bot' : player && player.isHost ? 'Host' : '');
    const remote = self ? null : game.getRemotePlayer(score.id);
    cells.setDead(self ? S.view.active && !S.view.alive : !!remote && !remote.alive);
    cells.setRank(rank);
    cells.kills(score.kills);
    cells.deaths(score.deaths);
    cells.assists(score.assists);
    cells.score(score.score);
    const ping = player && player.isBot ? -1 : score.ping;
    cells.ping(ping);
    cells.setBars(BARS_CLASS[pingLevel(ping)]);
    cells.setMvp(score.id === mvp);
    return row;
  }

  function finish(tbl) {
    for (let i = tbl.used; i < MAX_PLAYERS; i++) tbl.rows[i].setFree(true);
  }

  function refresh(S) {
    const game = S.game;
    const match = game.getMatch();
    const room = game.getRoom();
    if (!match) return;
    const ffa = match.mode === 'ffa';
    const map = hud.ctx.mapDef;
    setMap(map ? map.name : match.mapId);
    setMode(MODE_NAMES[match.mode] || match.mode);
    setLimit(limitStr(match.scoreLimit));
    const leftMs = game.getPhaseTimeLeft();
    setClock(leftMs > 0 ? clockStr(leftMs) : '');
    setRoom(room ? roomStr(room.code) : '');
    setSolo(ffa);

    const scores = game.getScores();
    mvp = mvpOf(scores);
    left.used = 0;
    right.used = 0;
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
