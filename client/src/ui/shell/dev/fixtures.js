// Dev only (imported by preview.js, never by production code): a stand-in ctx
// with believable room, match and result data, so every shell screen and
// panel can be shown and exercised in the asset viewer without a server.

import { EV } from '../../../../../shared/events.js';
import { TEAM, PHASE, SCORE, isTeamMode, isRoundMode, DEFAULT_SCORE_LIMIT } from '../../../../../shared/constants.js';
import { applyRoomSettings } from '../../../../../shared/protocol.js';
import { sanitizeLoadout, botLoadout } from '../../../../../shared/loadouts.js';
import { bindingConflicts } from '../../../core/bindings.js';
import { LEVEL_MAX, UNLOCKS, levelInfo, totalXpFor, xpToNext, loadoutSlotsFor, unlocksBetween } from '../../../../../shared/progression.js';

const MAPS = [
  { id: 'drydock', name: 'Drydock', blurb: 'Container port at golden hour. A long quay sight line, an open crossing between the stacks and a warehouse interior.' },
  { id: 'sandhaven', name: 'Sandhaven', blurb: 'Sun-bleached desert town. A market square, narrow alleys, rooftops and a walled courtyard.' },
  { id: 'railyard', name: 'Railyard', blurb: 'Freight yard at dusk. Wagon sight lines, a two-floor switch tower and an engine house of pits and catwalks.' },
];

/** The default bindings (core/bindings.js) in the shape ctx.input.getBindings() returns. */
const BINDINGS = [
  ['forward', 'Move forward', 'move', ['KeyW'], ['W']],
  ['back', 'Move back', 'move', ['KeyS'], ['S']],
  ['left', 'Strafe left', 'move', ['KeyA'], ['A']],
  ['right', 'Strafe right', 'move', ['KeyD'], ['D']],
  ['look', 'Look', 'move', [], ['Mouse'], false],
  ['sprint', 'Sprint', 'move', ['ShiftLeft'], ['Shift'], true, 'press again while sprinting for a tactical sprint'],
  ['crouch', 'Crouch / Slide', 'move', ['KeyC'], ['C'], true, 'press while sprinting to slide'],
  ['jump', 'Jump', 'move', ['Space'], ['Space']],
  ['leanLeft', 'Lean left', 'move', ['KeyQ'], ['Q'], true, 'peek round a corner'],
  ['leanRight', 'Lean right', 'move', ['KeyE'], ['E'], true, 'peek round a corner'],
  ['fire', 'Fire', 'combat', ['Mouse0'], ['LMB']],
  ['ads', 'Aim down sights', 'combat', ['Mouse2'], ['RMB']],
  ['reload', 'Reload', 'combat', ['KeyR'], ['R']],
  ['weapon1', 'Primary', 'combat', ['Digit1'], ['1']],
  ['weapon2', 'Sidearm', 'combat', ['Digit2'], ['2']],
  ['weapon3', 'Knife', 'combat', ['Digit3'], ['3']],
  ['nextWeapon', 'Next weapon', 'combat', ['WheelDown'], ['Wheel down']],
  ['prevWeapon', 'Previous weapon', 'combat', ['WheelUp'], ['Wheel up']],
  ['zoomIn', 'Zoom in', 'combat', ['WheelUp'], ['Wheel up'], true, 'sniper scope only'],
  ['zoomOut', 'Zoom out', 'combat', ['WheelDown'], ['Wheel down'], true, 'sniper scope only'],
  ['swap', 'Switch weapon', 'combat', ['KeyX'], ['X'], true, 'back to the weapon you had before'],
  ['lethal', 'Frag', 'combat', ['KeyG'], ['G'], true, 'hold to cook'],
  ['tactical', 'Tactical', 'combat', ['KeyF'], ['F']],
  ['melee', 'Quick knife', 'combat', ['KeyV'], ['V']],
  ['scoreboard', 'Scoreboard', 'ui', ['Tab'], ['Tab']],
  ['chat_all', 'Chat (all)', 'ui', ['Enter'], ['Enter']],
  ['chat_team', 'Chat (team)', 'ui', ['KeyY'], ['Y']],
  ['loadout', 'Loadout', 'ui', ['KeyL'], ['L'], true, 'while dead, before the match starts, or just after you spawn'],
  ['mute', 'Mute sound', 'ui', [], []],
  ['pause', 'Pause', 'ui', ['Escape'], ['Esc'], false],
].map(([action, label, group, codes, keys, rebindable = true, note = '']) => ({ action, label, group, codes, keys, rebindable, note }));

/**
 * The rows ctx.input.getBindings() would give; `dup` also binds R to Jump, so
 * the "Also bound to" warning shows. `alsoOn` comes from the real bindingConflicts.
 */
function bindingRows(dup) {
  const rows = BINDINGS.map((b) => (dup && b.action === 'jump' ? { ...b, codes: ['Space', 'KeyR'], keys: ['Space', 'R'] } : b));
  const conflicts = bindingConflicts(Object.fromEntries(rows.filter((r) => r.rebindable).map((r) => [r.action, r.codes])));
  const label = (id) => rows.find((r) => r.action === id).label;
  return rows.map((r) => ({ ...r, alsoOn: (conflicts[r.action] || []).map(label) }));
}

const HUMANS = [
  ['Vik', { primary: 'kr7', secondary: 'p9', tactical: 'flash' }, 24],
  ['Rook', { primary: 'longbow', secondary: 'judge', tactical: 'smoke' }, 38],
  ['Halden', { primary: 'vesper', secondary: 'p9', tactical: 'flash' }, 61],
  ['Mira Okafor', { primary: 'warden', secondary: 'p9', tactical: 'smoke' }, 112],
];
const BOTS = ['Marlow', 'Quill', 'Tessa', 'Brandt', 'Okoro', 'Vance', 'Sable', 'Kade'];

function buildPlayers(mode, botCount, hostId) {
  const players = [];
  let id = 1;
  for (const [name, loadout, ping] of HUMANS) players.push({ id: id++, name, team: 0, isBot: false, isHost: false, loadout, ping, loaded: false, ...CARDS[name], ready: false, onSummary: false });
  for (let i = 0; i < Math.min(botCount, BOTS.length); i++) players.push({ id, name: BOTS[i], team: 0, isBot: true, isHost: false, loadout: botLoadout(id++), ping: 0, loaded: false, ...BOT_CARD, ready: false, onSummary: false });
  players.forEach((p, i) => {
    p.team = isTeamMode(mode) ? (i % 2 === 0 ? TEAM.ALPHA : TEAM.BRAVO) : TEAM.NONE;
    p.isHost = p.id === hostId;
  });
  return players;
}

/** kills, deaths, assists, score, headshots, bestStreak, shots, hits */
const RESULT_STATS = [
  [27, 11, 6, 2950, 9, 8, 412, 141],
  [21, 14, 9, 2675, 5, 5, 388, 117],
  [19, 15, 4, 2175, 6, 4, 351, 102],
  [17, 16, 7, 2125, 3, 4, 330, 92],
  [16, 13, 5, 1925, 4, 3, 297, 86],
  [14, 18, 8, 1850, 2, 3, 310, 78],
  [12, 17, 3, 1375, 2, 2, 266, 64],
  [11, 19, 6, 1425, 1, 3, 254, 58],
  [9, 20, 4, 1125, 1, 2, 240, 50],
  [7, 21, 2, 800, 0, 1, 198, 37],
  [4, 16, 3, 550, 0, 1, 150, 24],
];

/**
 * The match report's half of a row (PROTOCOL 16), made up from its kills and deaths: damage, time
 * alive, Rise's tallies, and the weapons used (its primary with most of the kills and headshots, its
 * sidearm, the knife once, a frag once in a while).
 */
function reportStats(p, s, mode, i, durationMs) {
  const [kills, deaths, assists, , headshots, , shots, hits] = s;
  const primary = p.loadout?.primary || 'kr7';
  const secondary = p.loadout?.secondary || 'p9';
  const sideKills = Math.floor(kills / 5);
  const knife = kills > 8 ? 1 : 0;
  const frag = kills > 14 ? 1 : 0;
  const mainKills = kills - sideKills - knife - frag;
  const sideShots = Math.round(shots * 0.18);
  const sideHits = Math.round(hits * 0.15);
  const weapons = [
    { id: primary, kills: mainKills, shots: shots - sideShots, hits: hits - sideHits, headshots: Math.max(0, headshots - (sideKills > 1 ? 1 : 0)), damage: (hits - sideHits) * 31 },
    { id: secondary, kills: sideKills, shots: sideShots, hits: sideHits, headshots: sideKills > 1 ? 1 : 0, damage: sideHits * 24 },
  ];
  if (knife) weapons.push({ id: 'knife', kills: 1, shots: 0, hits: 0, headshots: 0, damage: 100 });
  if (frag) weapons.push({ id: 'frag', kills: 1, shots: 0, hits: 0, headshots: 0, damage: 140 });
  const used = weapons.filter((w) => w.kills + w.shots + w.damage > 0).sort((a, b) => b.kills - a.kills || b.damage - a.damage);
  const rise = mode === 'rise';
  return {
    damage: used.reduce((n, w) => n + w.damage, 0) + assists * 12,
    damageTaken: deaths * 100 + 37 + (i % 3) * 41,
    aliveMs: Math.max(30000, durationMs - deaths * 4600 - (i % 4) * 2300),
    downs: rise ? deaths + 2 : 0,
    drops: rise ? kills + 3 : 0,
    finishes: rise ? Math.floor(kills * 0.6) : 0,
    rises: rise ? Math.floor(kills / 4) : 0,
    bleedOuts: rise ? Math.floor(deaths / 5) : 0,
    weapons: used,
  };
}

/**
 * Split a team's confirms among its rows, by their kills: the busiest rows take the rest, so the
 * shares add up to the team's score exactly (no rounding drift).
 * @param {any[]} rows the team's rows @param {number} total the team's score (its confirms)
 * @returns {number[]} each row's share, in the rows' order
 */
function splitConfirms(rows, total) {
  const weight = rows.reduce((n, r) => n + r.kills, 0);
  const shares = rows.map((r) => (weight > 0 ? Math.floor((total * r.kills) / weight) : 0));
  let rest = total - shares.reduce((n, s) => n + s, 0);
  const order = rows.map((r, i) => i).sort((a, b) => rows[b].kills - rows[a].kills || rows[a].id - rows[b].id);
  for (let i = 0; rest > 0 && order.length; i = (i + 1) % order.length, rest--) shares[order[i]] += 1;
  return shares;
}

/**
 * Kill Confirmed's result rows: the dog tags each player took (confirms) and the ones they denied
 * for a teammate (denies), and the score that follows from them (a confirm is worth SCORE.CONFIRM,
 * a deny SCORE.DENY). The server's own words (server/modes/killconfirmed.js): a team scores the
 * confirms, not the kills, so the team's number is the confirms its rows add up to.
 * @param {any[]} rows the result rows @param {{outcome: string, limit: number}} how the outcome and the mode's score limit
 * @returns {number[]} the two teams' scores (the confirms they took)
 */
function killConfirmedTallies(rows, how) {
  // The winner reaches the limit (the match ended on the score), the loser is under it, and a
  // draw is level and under it (the time ran out).
  const totals = how.outcome === 'draw' ? [how.limit - 4, how.limit - 4] : how.outcome === 'victory' ? [how.limit, how.limit - 4] : [how.limit - 4, how.limit];
  const scores = [];
  [TEAM.ALPHA, TEAM.BRAVO].forEach((team, side) => {
    const mine = rows.filter((r) => r.team === team);
    const shares = splitConfirms(mine, totals[side]);
    mine.forEach((r, i) => {
      r.confirms = shares[i];
      r.denies = Math.min(3, Math.floor(r.kills / 7));
      r.score = r.kills * SCORE.KILL + r.headshots * SCORE.HEADSHOT + r.assists * SCORE.ASSIST + r.confirms * SCORE.CONFIRM + r.denies * SCORE.DENY;
    });
    scores.push(totals[side]);
  });
  return scores;
}

function buildResult(room, opts) {
  const mode = room.settings.mode;
  const teams = isTeamMode(mode);
  const draw = opts.outcome === 'draw';
  const durationMs = draw ? room.settings.timeLimit * 60000 : 512000;
  const rows = room.players.map((p, i) => {
    const s = RESULT_STATS[i % RESULT_STATS.length];
    return {
      id: p.id, name: p.name, team: p.team, isBot: p.isBot, kills: s[0], deaths: s[1], assists: s[2], score: s[3], headshots: s[4], bestStreak: s[5], shots: s[6], hits: s[7],
      rises: 0, finishes: 0, ...reportStats(p, s, mode, i, durationMs),
    };
  });
  // The local player (id 1) is the MVP of a win and mid-table otherwise.
  if (opts.outcome !== 'victory') {
    const me = rows[0];
    const other = rows[3];
    for (const key of ['kills', 'deaths', 'assists', 'score', 'headshots', 'bestStreak', 'shots', 'hits', 'damage', 'damageTaken', 'aliveMs', 'downs', 'drops', 'finishes', 'rises', 'bleedOuts', 'weapons']) [me[key], other[key]] = [other[key], me[key]];
  }
  // Kill Confirmed's rows carry the dog tags they took (the confirms) and the ones they denied: the
  // confirms decide the round inside it, not the match (6.8). They add up over the whole match, so
  // they are counted against a round's worth of tags per round, never against the round limit.
  if (mode === 'killconfirmed') killConfirmedTallies(rows, { outcome: opts.outcome, limit: room.settings.scoreLimit * 4 });
  // The score a side holds is the rounds it has won (6.8), never its kills.
  const limit = room.settings.scoreLimit;
  const rounds = isRoundMode(mode);
  if (rounds && !teams) rows.forEach((r, i) => { r.score = Math.max(0, limit - i); });
  rows.sort((a, b) => b.score - a.score || a.id - b.id);
  let teamScores = teams ? [limit - 1, limit - 2] : [limit - 1, 0];
  let winnerTeam = 0;
  let winnerId = 0;
  if (teams) {
    const hi = limit;
    if (draw) teamScores = [hi - 1, hi - 1];
    else if (opts.outcome === 'victory') teamScores = [hi, hi - 2];
    else teamScores = [hi - 2, hi];
    winnerTeam = draw ? 0 : opts.outcome === 'victory' ? TEAM.ALPHA : TEAM.BRAVO;
  } else if (!draw) {
    winnerId = rows[0].id;
  }
  return {
    matchId: 7,
    mode,
    mapId: room.settings.mapId,
    reason: draw ? 'time' : 'score',
    draw,
    winnerTeam,
    winnerId,
    teamScores,
    rows,
    mvpId: rows[0].id,
    durationMs,
  };
}

/**
 * @param {any} stage the viewer stage handed to `build`
 * @param {{mode?: 'tdm'|'ffa'|'rise'|'killconfirmed', bots?: number, host?: boolean, ending?: boolean, outcome?: string, net?: string, room?: string|null, version?: boolean,
 *   profile?: object|null, progress?: object|null, config?: object|null, isPublic?: boolean, onSummary?: number[], uiSeek?: string|null}} [opts] profile / progress / config:
 *   what the account getters answer (makeProfile / makeProgress / DEMO_CONFIG; null = none)
 */
export function createFixture(stage, opts = {}) {
  const base = stage.ctx;
  const events = base.events;
  const mode = opts.mode || 'tdm';
  const hostId = opts.host === false ? 2 : 1;
  let appState = 'boot';
  // The score limit is the mode's own default (the rounds to win, in the modes played in rounds).
  let settings = { mapId: 'drydock', mode, scoreLimit: DEFAULT_SCORE_LIMIT[mode] ?? 5, timeLimit: 10, botCount: opts.bots ?? 5, botDifficulty: 'regular', isPublic: !!opts.isPublic };
  const room = { code: 'K7M2Q', hostId, phase: opts.ending ? 'match' : 'lobby', settings, players: buildPlayers(mode, settings.botCount, hostId), maxPlayers: 12 };
  let match = null;
  let result = null;
  const you = 1;
  // Players still on the results of the last match (the lobby shows who is back).
  for (const id of opts.onSummary || []) {
    const p = room.players.find((q) => q.id === id);
    if (p) p.onSummary = true;
  }

  const pushRoom = () => events.emit(EV.ROOM_STATE, { room, you });
  let profile = opts.profile === undefined ? makeProfile() : opts.profile;
  let progress = opts.progress === undefined ? null : opts.progress;
  const config = opts.config === undefined ? DEMO_CONFIG : opts.config;
  const status = { status: config ? (profile && profile.kind === 'account' ? 'account' : 'guest') : 'offline', error: '' };
  const player = (id) => room.players.find((p) => p.id === id) || null;

  const game = {
    getRoom: () => (appState === 'menu' || appState === 'boot' ? null : room),
    getLocalId: () => you,
    isHost: () => room.hostId === you,
    getPlayer: player,
    getPlayerName: (id) => player(id)?.name || '',
    getTeamOf: (id) => player(id)?.team || 0,
    isEnemy: (id) => id !== you && (room.settings.mode !== 'tdm' || player(id)?.team !== player(you)?.team),
    getSelectableMaps: () => MAPS,
    getLoadout: () => sanitizeLoadout(base.settings.get('loadout')),
    getMatch: () => match,
    getPhase: () => (match ? match.phase : -1),
    getPhaseTimeLeft: () => 312000,
    getTeamScores: () => (match ? match.teamScores : [0, 0]),
    getRound: () => (match ? match.round : 0),
    getScores: () => [],
    getScore: () => null,
    getResult: () => result,
    getServerTime: () => Date.now(),
    getLocalView: () => ({ active: appState === 'live', alive: true }),
    getProfile: () => profile,
    getProgress: () => (progress && result && progress.matchId === result.matchId ? progress : null),
    getAccountConfig: () => config,
    getAccountStatus: () => status,
  };

  const offs = [
    events.on(EV.UI_SET_LOADOUT, (p) => {
      const loadout = sanitizeLoadout(p.loadout);
      base.settings.set('loadout', loadout);
      player(you).loadout = loadout;
      events.emit(EV.LOADOUT_CHANGED, { loadout, pending: appState === 'live' });
      pushRoom();
    }),
    events.on(EV.UI_UPDATE_ROOM_SETTINGS, (p) => {
      const next = applyRoomSettings(room.settings, p.settings, MAPS.map((m) => m.id));
      if (!next.ok) return events.emit(EV.NET_ERROR, { code: 'BAD_SETTINGS', message: next.error });
      const modeChanged = next.settings.mode !== room.settings.mode;
      const botsChanged = next.settings.botCount !== room.settings.botCount;
      settings = next.settings;
      room.settings = settings;
      if (modeChanged || botsChanged) {
        const mine = player(you).loadout;
        room.players = buildPlayers(settings.mode, settings.botCount, room.hostId);
        player(you).loadout = mine;
      }
      return pushRoom();
    }),
    events.on(EV.UI_SET_TEAM, (p) => {
      player(you).team = p.team;
      pushRoom();
    }),
    events.on(EV.UI_KICK, (p) => {
      const gone = player(p.id);
      room.players = room.players.filter((q) => q.id !== p.id);
      if (gone) events.emit(EV.CHAT, { from: 0, name: '', text: `${gone.name} was removed`, teamOnly: false, relation: 'system' });
      pushRoom();
    }),
    events.on(EV.UI_CHAT_SEND, (p) => events.emit(EV.CHAT, { from: you, name: player(you).name, text: p.text, teamOnly: !!p.team, relation: 'self' })),
    events.on(EV.UI_START_MATCH, () => events.emit(EV.TOAST, { text: 'Preview only: a server would start the match now.', kind: 'info' })),
    events.on(EV.UI_LEAVE_ROOM, () => events.emit(EV.TOAST, { text: 'Preview only: this would return to the menu.', kind: 'info' })),
    events.on(EV.UI_QUICK_PLAY, () => events.emit(EV.NET_ERROR, { code: 'NOT_ALLOWED', message: 'Preview only: there is no server behind this menu.' })),
    events.on(EV.UI_CREATE_ROOM, () => events.emit(EV.NET_ERROR, { code: 'NOT_ALLOWED', message: 'Preview only: there is no server behind this menu.' })),
    events.on(EV.UI_JOIN_ROOM, () => events.emit(EV.NET_ERROR, { code: 'ROOM_NOT_FOUND', message: 'No room with that code.' })),
    events.on(EV.UI_SIGN_IN, () => events.emit(EV.TOAST, { text: 'Preview only: a server would check this Google sign-in now.', kind: 'info' })),
    events.on(EV.UI_SIGN_OUT, () => events.emit(EV.TOAST, { text: 'Preview only: this would sign out and reload.', kind: 'info' })),
    events.on(EV.UI_PLAY_AGAIN, () => events.emit(EV.TOAST, { text: 'Preview only: a server would find the next match now.', kind: 'info' })),
    events.on(EV.UI_BACK_TO_ROOM, () => events.emit(EV.TOAST, { text: 'Preview only: this would go back to the room.', kind: 'info' })),
    events.on(EV.UI_CANCEL_QUICK_PLAY, () => events.emit(EV.TOAST, { text: 'Preview only: the search would stop.', kind: 'info' })),
    events.on(EV.UI_SET_READY, (p) => {
      player(you).ready = !!p.ready;
      pushRoom();
    }),
    events.on(EV.UI_EQUIP, (p) => {
      if (!profile) return;
      profile = { ...profile, equipped: { ...profile.equipped, [p.kind]: p.id } };
      events.emit(EV.PROFILE, { profile });
    }),
  ];

  const engine = base.engine ? { ...base.engine } : null;

  const ROWS = bindingRows(!!opts.dupKeys);
  const ctx = {
    ...base,
    app: { getState: () => appState, getPrevState: () => 'boot', isInMatch: () => ['loading', 'preround', 'live', 'postmatch'].includes(appState), getLoadedMapId: () => 'drydock', loadWorld: () => Promise.resolve(false), version: 'viewer' },
    // uiSeek (fixtures only): freezes the post-match sequence at that instant (see screenPostmatch.js).
    params: { ...base.params, room: opts.room || null, offline: false, autoplay: false, nohud: false, uiSeek: opts.uiSeek ?? null },
    dom: { ...base.dom, shell: stage.overlay, overlay: stage.overlay },
    input: {
      ...base.input,
      getMode: () => 'ui',
      getBindings: () => ROWS,
      keyFor: (action) => ROWS.find((b) => b.action === action)?.keys[0] || '',
      keyLabel: (code) => String(code).replace(/^Key|^Digit/, ''),
      isBindableCode: (code) => typeof code === 'string' && code !== 'Escape',
      setBinding: () => [],
      clearBinding() {},
      resetBindings() {},
    },
    net: opts.net === 'none' ? null : { getStatus: () => opts.net || 'open', getPing: () => 24, serverNow: () => Date.now() },
    game,
    engine,
    mapDef: { id: 'drydock', name: MAPS[0].name, blurb: MAPS[0].blurb },
  };

  return {
    ctx,
    room,
    /** Replaces what getProfile answers and announces it (PROFILE). */
    setProfile(next) {
      profile = next;
      events.emit(EV.PROFILE, { profile });
    },
    /** Replaces what getProgress answers and announces it (MATCH_PROGRESS). */
    setProgress(next) {
      progress = next;
      if (next) events.emit(EV.MATCH_PROGRESS, { progress: next });
    },
    setStatus(next, error = '') {
      status.status = next;
      status.error = error;
      events.emit(EV.ACCOUNT_STATUS, { ...status });
    },
    /** Moves the fake app to a state, the way core does: state first, then APP_STATE. */
    setState(next) {
      const prev = appState;
      appState = next;
      if (next === 'loading' || next === 'preround' || next === 'live') {
        match = { matchId: 7, mapId: room.settings.mapId, mapHash: 0, mode: room.settings.mode, scoreLimit: room.settings.scoreLimit, timeLimitMs: room.settings.timeLimit * 60000, phase: next === 'live' ? PHASE.LIVE : PHASE.LOADING, phaseEndsAt: 0, serverTime: Date.now(), tick: 0, teamScores: [3, 2], round: isRoundMode(room.settings.mode) ? 2 : 0, scores: [], sweeps: [] };
      }
      if (next === 'postmatch') {
        match = match || { matchId: 7, mapId: room.settings.mapId, mode: room.settings.mode, phase: PHASE.POST, teamScores: [0, 0] };
        result = buildResult(room, { outcome: opts.outcome || 'victory' });
      }
      events.emit(EV.APP_STATE, { state: next, prev });
      if (next === 'postmatch') events.emit(EV.MATCH_END, { result, outcome: opts.outcome || 'victory' });
    },
    seedChat() {
      const say = (id, text) => events.emit(EV.CHAT, { from: id, name: player(id)?.name || '', text, teamOnly: false, relation: id === you ? 'self' : player(id)?.team === player(you)?.team && room.settings.mode === 'tdm' ? 'friendly' : 'hostile' });
      events.emit(EV.CHAT, { from: 0, name: '', text: 'Rook joined', teamOnly: false, relation: 'system' });
      say(2, 'evening all. drydock again?');
      events.emit(EV.CHAT, { from: 0, name: '', text: 'Halden joined', teamOnly: false, relation: 'system' });
      say(3, 'only if I get the warehouse side this time');
      say(1, 'First to 50. Starting in a minute, sort your loadouts.');
      events.emit(EV.CHAT, { from: 0, name: '', text: 'Mira Okafor joined', teamOnly: false, relation: 'system' });
    },
    dispose() {
      for (const off of offs) off();
    },
  };
}

// ------------------------------------------------------------- accounts ---

const DAY = 24 * 3600 * 1000;
/** The end of the current UTC day / week, as the server's challenge views give it. */
const dayEnd = (now) => Math.floor(now / DAY) * DAY + DAY;
const weekEnd = (now) => {
  const d = new Date(dayEnd(now) - 1);
  return dayEnd(now) + ((7 - d.getUTCDay()) % 7) * DAY;
};

/** Server config as `welcome.accounts` carries it; `.preview` client ids draw the look-alike button. */
export const DEMO_CONFIG = Object.freeze({ google: 'demo.preview', dev: true, support: 'https://buymeacoffee.com/unkneel' });

const DAILY = [
  ['d_kills', 'Get 25 kills', 25, 600],
  ['d_headshots', 'Get 8 headshot kills', 8, 700],
  ['d_wins', 'Win 2 matches', 2, 800],
];
const WEEKLY = [
  ['w_kills', 'Get 150 kills', 150, 3000],
  ['w_streak', 'Reach a 10-kill streak', 10, 2500],
];

/**
 * A ProfileView built with the real level curve and unlock table.
 * @param {{kind?: 'guest'|'account', name?: string, level?: number, frac?: number, heldXp?: number, supporter?: boolean,
 *   streakDays?: number, daily?: number[], weekly?: number[], equipped?: object, referral?: object|null,
 *   degraded?: boolean, stats?: object}} [o] daily / weekly: the progress of each challenge
 */
export function makeProfile(o = {}) {
  const now = Date.now();
  const kind = o.kind || 'account';
  const account = kind === 'account';
  const level = Math.max(1, Math.min(LEVEL_MAX, o.level ?? 14));
  const xp = totalXpFor(level) + Math.floor((o.frac ?? 0.62) * xpToNext(level));
  const info = levelInfo(xp);
  const days = o.streakDays ?? 4;
  const challenge = ([id, label, target, xpReward], progress, period) => ({
    id, period, label, progress: Math.min(target, progress), target, xp: xpReward, done: progress >= target, endsAt: period === 'daily' ? dayEnd(now) : weekEnd(now),
  });
  const daily = o.daily || [17, 3, 0];
  const weekly = o.weekly || [96, 6];
  return {
    kind,
    name: o.name ?? 'Vik',
    xp,
    level: info.level,
    into: info.into,
    need: info.need,
    heldXp: o.heldXp ?? 0,
    equipped: o.equipped || (account ? { camo: 'slate', card: 'card_dusk', title: 't_marksman' } : { camo: 'stock', card: 'card_basic', title: '' }),
    // A guest owns, wears and keeps loadouts by its level as an account does (the server keeps its row).
    owned: UNLOCKS.filter((u) => u.level <= info.level).map((u) => u.id),
    loadouts: account ? [
      { primary: 'kr7', secondary: 'p9', tactical: 'flash' },
      { primary: 'longbow', secondary: 'judge', tactical: 'smoke' },
      { primary: 'vesper', secondary: 'p9', tactical: 'flash' },
    ].slice(0, loadoutSlotsFor(info.level)) : [],
    loadoutSlots: loadoutSlotsFor(info.level),
    challenges: [...DAILY.map((c, i) => challenge(c, daily[i] ?? 0, 'daily')), ...WEEKLY.map((c, i) => challenge(c, weekly[i] ?? 0, 'weekly'))],
    streak: { days, bonusXp: days >= 2 ? Math.min(600, 100 * (days - 1)) : 0 },
    stats: o.stats || { matches: 64, wins: 31, kills: 1188, deaths: 941, assists: 302, headshots: 257, shots: 21940, hits: 6913, favWeapon: 'kr7' },
    referral: account ? (o.referral === undefined ? { code: 'K7M2QX', path: '/r/K7M2QX' } : o.referral) : null,
    supporter: !!o.supporter,
    degraded: !!o.degraded,
  };
}

/** XP lines of a good match (x0.25 when bots-only), challenge lines appended. */
function xpLines({ kills, assists, won, firstOfDay, streakDays, challenges, botsOnly }) {
  const k = botsOnly ? 0.25 : 1;
  const lines = [
    { key: 'kills', label: 'Kills', count: kills, xp: Math.round(kills * 100 * k), held: false },
    { key: 'assists', label: 'Assists', count: assists, xp: Math.round(assists * 40 * k), held: false },
  ];
  if (won) lines.push({ key: 'win', label: 'Victory', count: 1, xp: Math.round(500 * k), held: false });
  lines.push({ key: 'complete', label: 'Match complete', count: 1, xp: Math.round(250 * k), held: false });
  if (firstOfDay && !botsOnly) lines.push({ key: 'firstOfDay', label: 'First match of the day', count: 1, xp: 750, held: false });
  if (streakDays >= 2 && firstOfDay && !botsOnly) lines.push({ key: 'streak', label: `Streak day ${streakDays}`, count: streakDays, xp: Math.min(600, 100 * (streakDays - 1)), held: false });
  // A guest's challenge XP is paid as an account's since 2026-11-29 (progression): never held.
  if (!botsOnly) for (const c of challenges) if (c.done && c.before < c.target) lines.push({ key: 'challenge', label: c.label, count: 1, xp: c.xp, held: false });
  // As the server: a line that earned nothing is not sent.
  return lines.filter((l) => l.xp > 0);
}

/**
 * A MatchProgress for match 7 (the fixture result's id), built with the real curve and unlocks.
 * @param {{kind?: 'guest'|'account', level?: number, frac?: number, kills?: number, assists?: number, won?: boolean,
 *   firstOfDay?: boolean, streakDays?: number, challenges?: Array<[number, number, number]>, botsOnly?: boolean}} [o]
 *   challenges: [index into the daily table, before, after]
 */
export function makeProgress(o = {}) {
  const held = (o.kind || 'account') !== 'account';
  const levelBefore = o.level ?? 13;
  const xpBefore = totalXpFor(levelBefore) + Math.floor((o.frac ?? 0.6) * xpToNext(levelBefore));
  const challenges = (o.challenges || [[0, 17, 25], [1, 3, 8], [2, 1, 2]]).map(([i, before, after]) => {
    const [id, label, target, xp] = DAILY[i];
    return { id, label, period: 'daily', before, after: Math.min(target, after), target, done: after >= target, xp };
  });
  const lines = xpLines({ kills: o.kills ?? 24, assists: o.assists ?? 6, won: o.won ?? true, firstOfDay: o.firstOfDay ?? true, streakDays: o.streakDays ?? 4, challenges, botsOnly: !!o.botsOnly });
  const gained = lines.reduce((n, l) => n + (l.held ? 0 : l.xp), 0);
  const xpAfter = xpBefore + gained;
  const levelAfter = levelInfo(xpAfter).level;
  return {
    matchId: 7,
    counted: true,
    botsOnly: !!o.botsOnly,
    xpFactor: o.botsOnly ? 0.25 : 1,
    lines,
    xpBefore,
    xpAfter,
    levelBefore,
    levelAfter,
    unlocked: unlocksBetween(levelBefore, levelAfter),
    challenges,
    held,
    heldXp: held ? lines.reduce((n, l) => n + (l.held ? l.xp : 0), 0) : 0,
  };
}

/** Lobby card fields of the fixture humans (by name), bots get the plain card. */
const CARDS = {
  Vik: { level: 14, title: 'Marksman', card: 'card_dusk', camo: 'slate', supporter: false, guest: false },
  Rook: { level: 37, title: 'Warden', card: 'card_aurora', camo: 'cobalt', supporter: false, guest: false },
  Halden: { level: 6, title: '', card: 'card_basic', camo: 'stock', supporter: false, guest: true },
  'Mira Okafor': { level: 62, title: 'Legend', card: 'card_ember', camo: 'jade', supporter: true, guest: false },
};
const BOT_CARD = { level: 0, title: '', card: 'card_basic', camo: 'stock', supporter: false, guest: false };
