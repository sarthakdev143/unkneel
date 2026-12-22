// A plain-field mock of the ctx.game getters the HUD reads (CONTRACT 9.3), for the HUD
// suites: real getters over fields the tests poke directly (state, view, scores, remotes).
// This is hud-widgets' old inline mockGame, homed here with fakeDom.js (Tier 5.4) so the
// next HUD suite doesn't grow a second copy. The sim-driven viewer mock is dev/mockGame.js.
import { PHASE, TEAM } from '../../../../../shared/constants.js';
import { DEFAULT_LOADOUT } from '../../../../../shared/loadouts.js';
import { createPlayerState, resetForSpawn } from '../../../../../shared/playerState.js';
import { createSpawnSwap } from '../../../game/spawnSwap.js';

const NAMES = ['', 'Vasquez', 'Okafor', 'Reyes', 'Marlow', 'Lindqvist', 'Tanaka'];

/** The plain-field ctx.game mock: poke `state`, `view`, `scores`, … and the getters follow. */
export function createPlainMockGame() {
  const state = resetForSpawn(createPlayerState(1), 0, 0, 0, 0, DEFAULT_LOADOUT);
  state.spawnProt = 0;
  state.switchTimer = 0;
  state.team = TEAM.ALPHA;
  const g = {
    state,
    view: { active: true, alive: true, firstPerson: true, x: 0, y: 1.62, z: 0, yaw: 0, pitch: 0, fov: 74, scopeFov: 74, speed: 0, adsProgress: 0, crouchT: 0, onGround: true, sprinting: false, sliding: false, weaponId: state.weapons[0], health: 100 },
    phase: PHASE.LIVE,
    timeLeft: 432000,
    /** The round in play (6.8): 0 until the first round opens, and 0 in a mode that is not played in rounds. */
    round: 0,
    match: { matchId: 7, mapId: 'testrange', mode: 'tdm', scoreLimit: 50, timeLimitMs: 600000, phase: PHASE.LIVE, phaseEndsAt: 0, teamScores: [12, 9], scores: [], sweeps: [] },
    room: {
      code: 'BRAVO', hostId: 1, phase: 'match', settings: {}, maxPlayers: 12,
      players: [1, 2, 3, 4, 5, 6].map((id) => ({ id, name: NAMES[id], team: id <= 3 ? TEAM.ALPHA : TEAM.BRAVO, isBot: id !== 1, isHost: id === 1, loadout: DEFAULT_LOADOUT, ping: id === 1 ? 31 : 0, loaded: true })),
    },
    scores: [4, 1, 5, 2, 6, 3].map((id, i) => ({ id, kills: 12 - i * 2, deaths: i, assists: i % 2, score: (12 - i * 2) * 100, ping: id === 1 ? 31 : 0, streak: 0 })),
    remotes: [2, 3, 4, 5, 6].map((id, i) => ({ id, name: NAMES[id], team: id <= 3 ? TEAM.ALPHA : TEAM.BRAVO, isBot: true, enemy: id > 3, alive: true, x: 4 + i * 3, y: 0, z: -6 - i, vx: 0, vy: 0, vz: 0, yaw: 0.4 * i, pitch: 0, flags: 0, weaponId: 'kr7', health: 100 })),
    spread: 0.02,
    scope: 0,
    zoom: 8,
    target: null,
    sweep: false,
    death: null,
    serverTime: 500000,
    ffa: false,
    /** MOST WANTED: the bounty's holder (game.getMostWanted), 0 = nobody. */
    wanted: 0,
  };
  // The spawn swap window is the real one (game/spawnSwap.js, the factory game/index.js itself
  // uses): a `swap` poke is the server's word at a spawn, so each poke reopens the window as a
  // spawn would. The clock is frozen — the HUD's count comes from the poked ms, as before.
  const swapWin = createSpawnSwap({
    get match() { return g.match; },
    local: { hasEntity: () => true, cur: state },
    now: () => 0,
    emit: () => {},
  });
  Object.defineProperty(g, 'swap', {
    get: () => swapWin.left(),
    set: (ms) => { swapWin.reset(); swapWin.message(ms); },
    enumerable: true,
    configurable: true,
  });
  const teamOf = (id) => (g.ffa ? TEAM.NONE : g.room.players.find((p) => p.id === id)?.team || TEAM.NONE);
  return Object.assign(g, {
    getRoom: () => g.room,
    getLocalId: () => 1,
    getPlayer: (id) => g.room.players.find((p) => p.id === id) || null,
    getPlayerName: (id) => NAMES[id] || '',
    getTeamOf: teamOf,
    isEnemy: (id) => id !== 1 && (g.ffa || teamOf(id) !== TEAM.ALPHA),
    getLoadout: () => DEFAULT_LOADOUT,
    getMatch: () => g.match,
    getPhase: () => g.phase,
    getPhaseTimeLeft: () => g.timeLeft,
    getRound: () => g.round,
    getTeamScores: () => g.match.teamScores,
    getScores: () => g.scores,
    getScore: (id) => g.scores.find((s) => s.id === id) || null,
    isSweepActive: () => g.sweep,
    getServerTime: () => g.serverTime,
    getLocalState: () => g.state,
    getLocalView: () => g.view,
    getSpread: () => g.spread,
    getScopeOverlay: () => g.scope,
    getScopeZoom: () => g.zoom,
    getCrosshairTarget: () => g.target,
    getDeathInfo: () => g.death,
    /** ms left of the spawn swap window (game.getSpawnSwap), through the real window above; `swap` is what the tests poke. */
    getSpawnSwap: () => swapWin.left(),
    getRemotePlayers: () => g.remotes,
    getRemotePlayer: (id) => g.remotes.find((r) => r.id === id) || null,
    getMostWanted: () => g.wanted,
  });
}
