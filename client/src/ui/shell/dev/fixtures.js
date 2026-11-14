// Dev only (imported by preview.js, never by production code): a stand-in ctx
// with believable room, match and result data, so every shell screen and
// panel can be shown and exercised in the asset viewer without a server.

import { EV } from '../../../../../shared/events.js';
import { TEAM, PHASE, POSTMATCH_MS } from '../../../../../shared/constants.js';
import { applyRoomSettings } from '../../../../../shared/protocol.js';
import { sanitizeLoadout, botLoadout } from '../../../../../shared/loadouts.js';
import { bindingConflicts } from '../../../core/bindings.js';

const MAPS = [
  { id: 'drydock', name: 'Drydock', blurb: 'Container port at golden hour. A long quay sight line, an open crossing between the stacks and a warehouse interior.' },
  { id: 'sandhaven', name: 'Sandhaven', blurb: 'Sun-bleached desert town. A market square, narrow alleys, rooftops and a walled courtyard.' },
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
  ['leanLeft', 'Lean left', 'move', ['KeyQ'], ['Q'], true, 'peek and fire round a corner'],
  ['leanRight', 'Lean right', 'move', ['KeyE'], ['E'], true, 'peek and fire round a corner'],
  ['fire', 'Fire', 'combat', ['Mouse0'], ['LMB']],
  ['ads', 'Aim down sights', 'combat', ['Mouse2'], ['RMB']],
  ['reload', 'Reload', 'combat', ['KeyR'], ['R']],
  ['weapon1', 'Primary weapon', 'combat', ['Digit1'], ['1']],
  ['weapon2', 'Secondary weapon', 'combat', ['Digit2'], ['2']],
  ['weapon3', 'Melee weapon', 'combat', ['Digit3'], ['3']],
  ['nextWeapon', 'Next weapon', 'combat', ['WheelDown'], ['Wheel down']],
  ['prevWeapon', 'Previous weapon', 'combat', ['WheelUp'], ['Wheel up']],
  ['zoomIn', 'Zoom in', 'combat', ['WheelUp'], ['Wheel up'], true, 'sniper scope only'],
  ['zoomOut', 'Zoom out', 'combat', ['WheelDown'], ['Wheel down'], true, 'sniper scope only'],
  ['swap', 'Switch weapon', 'combat', ['KeyX'], ['X'], true, 'back to the weapon you had before'],
  ['lethal', 'Lethal', 'combat', ['KeyG'], ['G'], true, 'hold to cook'],
  ['tactical', 'Tactical', 'combat', ['KeyF'], ['F']],
  ['melee', 'Melee', 'combat', ['KeyV'], ['V']],
  ['scoreboard', 'Scoreboard', 'ui', ['Tab'], ['Tab']],
  ['chat_all', 'Chat (all)', 'ui', ['Enter'], ['Enter']],
  ['chat_team', 'Chat (team)', 'ui', ['KeyY'], ['Y']],
  ['loadout', 'Loadout', 'ui', ['KeyL'], ['L'], true, 'while dead or before the round'],
  ['mute', 'Mute sound', 'ui', ['KeyM'], ['M']],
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
const BOTS = ['Marlow', 'Quill', 'Tessa', 'Brandt', 'Okoro', 'Vance', 'Sable'];

function buildPlayers(mode, botCount, hostId) {
  const players = [];
  let id = 1;
  for (const [name, loadout, ping] of HUMANS) players.push({ id: id++, name, team: 0, isBot: false, isHost: false, loadout, ping, loaded: false });
  for (let i = 0; i < Math.min(botCount, BOTS.length); i++) players.push({ id, name: BOTS[i], team: 0, isBot: true, isHost: false, loadout: botLoadout(id++), ping: 0, loaded: false });
  players.forEach((p, i) => {
    p.team = mode === 'tdm' ? (i % 2 === 0 ? TEAM.ALPHA : TEAM.BRAVO) : TEAM.NONE;
    p.isHost = p.id === hostId;
  });
  return players;
}

const RESULT_STATS = [
  [27, 11, 6, 2950, 9, 8],
  [21, 14, 9, 2675, 5, 5],
  [19, 15, 4, 2175, 6, 4],
  [17, 16, 7, 2125, 3, 4],
  [16, 13, 5, 1925, 4, 3],
  [14, 18, 8, 1850, 2, 3],
  [12, 17, 3, 1375, 2, 2],
  [11, 19, 6, 1425, 1, 3],
  [9, 20, 4, 1125, 1, 2],
  [7, 21, 2, 800, 0, 1],
  [4, 16, 3, 550, 0, 1],
];

function buildResult(room, opts) {
  const mode = room.settings.mode;
  const rows = room.players.map((p, i) => {
    const s = RESULT_STATS[i % RESULT_STATS.length];
    return { id: p.id, name: p.name, team: p.team, isBot: p.isBot, kills: s[0], deaths: s[1], assists: s[2], score: s[3], headshots: s[4], bestStreak: s[5] };
  });
  // The local player (id 1) is the MVP of a win and mid-table otherwise.
  if (opts.outcome !== 'victory') {
    const me = rows[0];
    const other = rows[3];
    for (const key of ['kills', 'deaths', 'assists', 'score', 'headshots', 'bestStreak']) [me[key], other[key]] = [other[key], me[key]];
  }
  rows.sort((a, b) => b.score - a.score || a.id - b.id);
  const sum = (team) => rows.filter((r) => r.team === team).reduce((n, r) => n + r.kills, 0);
  let teamScores = mode === 'tdm' ? [sum(TEAM.ALPHA), sum(TEAM.BRAVO)] : [rows[0].kills, 0];
  let winnerTeam = 0;
  let winnerId = 0;
  const draw = opts.outcome === 'draw';
  if (mode === 'tdm') {
    const hi = room.settings.scoreLimit;
    if (draw) teamScores = [41, 41];
    else if (opts.outcome === 'victory') teamScores = [hi, 43];
    else teamScores = [38, hi];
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
    durationMs: draw ? room.settings.timeLimit * 60000 : 512000,
    returnAt: Date.now() + POSTMATCH_MS,
  };
}

/**
 * @param {any} stage the viewer stage handed to `build`
 * @param {{mode?: 'tdm'|'ffa', host?: boolean, ending?: boolean, outcome?: string, net?: string, room?: string|null, version?: boolean}} [opts]
 */
export function createFixture(stage, opts = {}) {
  const base = stage.ctx;
  const events = base.events;
  const mode = opts.mode || 'tdm';
  const hostId = opts.host === false ? 2 : 1;
  let appState = 'boot';
  let settings = { mapId: 'drydock', mode, scoreLimit: mode === 'tdm' ? 50 : 25, timeLimit: 10, botCount: 5, botDifficulty: 'regular', isPublic: false };
  const room = { code: 'K7M2Q', hostId, phase: opts.ending ? 'match' : 'lobby', settings, players: buildPlayers(mode, settings.botCount, hostId), maxPlayers: 12 };
  let match = null;
  let result = null;
  const you = 1;

  const pushRoom = () => events.emit(EV.ROOM_STATE, { room, you });
  const player = (id) => room.players.find((p) => p.id === id) || null;

  const game = {
    getRoom: () => (appState === 'menu' || appState === 'boot' ? null : room),
    getLocalId: () => you,
    isHost: () => room.hostId === you,
    getPlayer: player,
    getPlayerName: (id) => player(id)?.name || '',
    getTeamOf: (id) => player(id)?.team || 0,
    isEnemy: (id) => id !== you && (room.settings.mode === 'ffa' || player(id)?.team !== player(you)?.team),
    getSelectableMaps: () => MAPS,
    getLoadout: () => sanitizeLoadout(base.settings.get('loadout')),
    getMatch: () => match,
    getPhase: () => (match ? match.phase : -1),
    getPhaseTimeLeft: () => 312000,
    getTeamScores: () => (match ? match.teamScores : [0, 0]),
    getScores: () => [],
    getScore: () => null,
    getResult: () => result,
    getServerTime: () => Date.now(),
    getLocalView: () => ({ active: appState === 'live', alive: true }),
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
  ];

  const engine = base.engine ? { ...base.engine } : null;
  // The viewer's stage accepts setPreview as a no-op; without the method the
  // loadout panel draws the weapon on its own preview stage instead.
  if (engine) delete engine.setPreview;

  const ROWS = bindingRows(!!opts.dupKeys);
  const ctx = {
    ...base,
    app: { getState: () => appState, getPrevState: () => 'boot', isInMatch: () => ['loading', 'preround', 'live', 'postmatch'].includes(appState), getLoadedMapId: () => 'drydock', loadWorld: () => Promise.resolve(false), version: 'viewer' },
    params: { ...base.params, room: opts.room || null, offline: false, autoplay: false, nohud: false },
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
    /** Moves the fake app to a state, the way core does: state first, then APP_STATE. */
    setState(next) {
      const prev = appState;
      appState = next;
      if (next === 'loading' || next === 'preround' || next === 'live') {
        match = { matchId: 7, mapId: room.settings.mapId, mapHash: 0, mode: room.settings.mode, scoreLimit: room.settings.scoreLimit, timeLimitMs: room.settings.timeLimit * 60000, phase: next === 'live' ? PHASE.LIVE : PHASE.LOADING, phaseEndsAt: 0, serverTime: Date.now(), tick: 0, teamScores: [23, 19], scores: [], sweeps: [] };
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
