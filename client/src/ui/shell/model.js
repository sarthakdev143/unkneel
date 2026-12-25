// Pure presentation logic of the shell: no DOM, no ctx. Everything here is
// unit-tested under Node (tests/uishell-model.test.js).

import { TRAINING_FAILED } from '../../core/sessionKind.js';
import { ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH, TEAM, TEAM_NAMES, MODE_NAMES, GAME_NAME, PHASE, isTeamMode, MODE_TEAM_SIZE, DEFAULT_SCORE_LIMIT, DEFAULT_TIME_LIMIT, DEFAULT_DEMOLITION_ROUNDS, MAX_PLAYERS } from '../../../../shared/constants.js';
import { UNLOCK_BY_ID, UNLOCKS, levelInfo, totalXpFor } from '../../../../shared/progression.js';
import { causeName } from '../../../../shared/weapons.js';
import { sanitizeName } from '../../../../shared/protocol.js';
import { sanitizeLoadout, loadoutsEqual, LOADOUT_SLOT_DEFAULTS } from '../../../../shared/loadouts.js';
import { errorText } from '../../../../shared/errorText.js';
import { SCRAP } from '../../../../shared/economy.js';
import { goalLine, scoreUnit } from '../modeGoal.js';
import { formatXp } from '../num.js';

/**
 * What a full-screen panel stands on: a running match (preround, live) stays behind a dark
 * scrim, under the engine's own blur; every other screen is covered by a key-art plate.
 * @param {string|null|undefined} state the app state
 * @returns {'match'|'plate'}
 */
export function panelGround(state) {
  return state === 'preround' || state === 'live' ? 'match' : 'plate';
}

/** The panels that stand on the scene itself, under their own light veil: the match, or the screen's flyover. */
const ON_THE_SCENE = new Set(['pause', 'settings', 'controls']);

/**
 * What an open panel puts between the player and the world (CONTRACT 9.12): the pause menu, Settings
 * and Controls stand on the match itself (or on the screen's flyover), under their own light veil,
 * with neither the shell's scrim nor the engine's blur; every other panel has both.
 * @param {string|null|undefined} panel the top panel
 * @returns {{scrim: boolean, blur: boolean}}
 */
export function panelBackdrop(panel) {
  if (!panel || ON_THE_SCENE.has(panel)) return { scrim: false, blur: false };
  return { scrim: true, blur: true };
}

/** The plates the full-screen panels paint (paths under client/public, relative to the app's base). */
export const PANEL_PLATES = Object.freeze({
  /** Settings, Controls and Profile: the menu art, blurred and darkened into the image itself. */
  settings: 'art/settings.webp',
  /** Loadout: the armoury. */
  loadout: 'art/loadout.webp',
});

/** The plate behind each post-match outcome (a draw stands on the neutral squad plate). Paths under client/public. */
export const OUTCOME_PLATES = Object.freeze({ victory: 'art/victory.webp', defeat: 'art/defeat.webp', draw: 'art/lobby.webp' });

/** Frames the loadout's own stage draws per second, at most. */
export const STAGE_FPS = 30;

/**
 * The loadout stage's renderer settings (CONTRACT 9.12). It is a second WebGL canvas, drawn while a
 * match may still be rendering behind the panel, on hardware as weak as an Intel HD 4000: one pixel
 * per CSS pixel (1.5 at most on high and ultra, never above the screen's ratio), no multisampling on
 * low, and the studio's PMREM environment only where no match runs; on low, and over a match, a
 * fixed fill light stands in for it, so no PMREMGenerator pass ever runs on a live frame.
 * @param {{preset?: string}|null|undefined} quality the engine's getQuality() (the preset in use, auto resolved)
 * @param {number} dpr the screen's device pixel ratio
 * @param {boolean} [overMatch] a match is running behind the panel
 * @returns {{pixelRatio: number, antialias: boolean, env: 'room'|'fill', envSize: number}}
 */
export function stageQuality(quality, dpr, overMatch = false) {
  const preset = quality && typeof quality.preset === 'string' ? quality.preset : 'low';
  const rich = preset === 'high' || preset === 'ultra';
  const low = preset !== 'medium' && !rich;
  const ratio = Number(dpr) > 0 ? Number(dpr) : 1;
  return {
    pixelRatio: Math.min(rich ? 1.5 : 1, ratio),
    antialias: !low,
    env: low || overMatch ? 'fill' : 'room',
    envSize: rich ? 256 : 128,
  };
}

/**
 * When the loadout stage draws: at most `fps` frames a second, and only while the weapon turns or
 * something changed since the last frame drawn (`invalidate`). Fed every frame's dt; the cadence
 * carries over between frames so an odd display rate still averages `fps`, but idle time is never
 * owed (a change after a still spell draws once, not in a burst).
 * @param {number} [fps]
 */
export function createFrameGate(fps = STAGE_FPS) {
  const step = 1 / fps;
  let wait = 0;
  let dirty = true;
  return {
    invalidate() {
      dirty = true;
    },
    /** @param {number} dt seconds since the last tick @param {boolean} moving @returns {boolean} draw this frame */
    tick(dt, moving) {
      wait -= Math.max(0, Number(dt) || 0);
      if (!moving && !dirty) {
        if (wait < 0) wait = 0;
        return false;
      }
      if (wait > 1e-4) return false;
      wait = Math.max(wait, -step) + step;
      dirty = false;
      return true;
    },
  };
}

/**
 * UI scale for a viewport: 1 up to the 1440 x 960 design canvas, then
 * proportional to the smaller axis ratio, capped at 3 (CONTRACT 10.2: 1280 x 720 up to 4K).
 * @param {number} width @param {number} height CSS px
 */
export function uiScale(width, height) {
  if (!(width > 0) || !(height > 0)) return 1;
  const k = Math.min(height / 960, width / 1440);
  return Math.round(Math.min(3, Math.max(1, k)) * 1000) / 1000;
}

/** The portals that provide fullscreen themselves and prohibit a game's own (9.14). */
export const PORTALS_WITH_FULLSCREEN = Object.freeze(['crazygames']);

/**
 * Whether the page runs in a portal that provides fullscreen itself: there the game never asks
 * the browser for the whole screen (9.14, PORTALS.md: no game-requested fullscreen). The platform
 * gives it, and a game's own request would take the frame out of the portal's own size.
 * @param {{name?: string|null}|undefined|null} portal ctx.portal
 * @returns {boolean}
 */
export function portalOwnsFullscreen(portal) {
  return !!portal?.name && PORTALS_WITH_FULLSCREEN.includes(portal.name);
}

/** Keeps only room-code characters, upper-cased, at most ROOM_CODE_LENGTH. @param {string} raw */
export function cleanRoomCode(raw) {
  let out = '';
  for (const ch of String(raw || '').toUpperCase()) {
    if (ROOM_CODE_ALPHABET.includes(ch)) out += ch;
    if (out.length === ROOM_CODE_LENGTH) break;
  }
  return out;
}

/** Frames sampled before refreshCap makes any claim. */
const REFRESH_MIN_SAMPLES = 60;
/** Frame clock jitter allowed around 25 ms. */
const REFRESH_SLACK_MS = 0.6;

/**
 * A display stuck in a low-refresh power-saving mode, from the browser's frame clock: 40 when
 * the frames come a steady 25 ms apart (Intel's "display power saving" on laptops drops the
 * panel from 60 to 40 Hz), else null. A 60 Hz or faster screen cannot produce a steady 25 ms
 * (its frames are whole vsyncs: 16.7, 33.3, ...), so a heavy scene is never mistaken for it;
 * 30 fps is left alone (a 60 Hz screen missing every other vsync looks the same).
 * @param {number[]} intervals ms between consecutive animation frames
 * @returns {40|null}
 */
export function refreshCap(intervals) {
  if (!Array.isArray(intervals) || intervals.length < REFRESH_MIN_SAMPLES) return null;
  let near = 0;
  for (const ms of intervals) {
    // A 40 Hz panel never delivers a frame faster than 25 ms; a 120 Hz screen drawing every
    // third vsync (also 25 ms apart) now and then does.
    if (ms < 25 - REFRESH_SLACK_MS) return null;
    if (ms <= 25 + REFRESH_SLACK_MS) near++;
  }
  return near >= intervals.length * 0.8 ? 40 : null;
}

/**
 * Whether to show the 40 Hz hint now: measured at 40 Hz (refreshCap) while the menu is still up in
 * a visible tab, and never shown before (once ever: a stamp from the weekly days counts).
 * @param {{intervals: number[], hidden: boolean, onMenu: boolean, lastShown: number, now: number}} p
 */
export function refreshHintDue({ intervals, hidden, onMenu, lastShown, now }) {
  return onMenu && !hidden && refreshCap(intervals) === 40 && !(lastShown > 0);
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
const PRIVATE_IPV4 = /^(10\.\d+|192\.168|172\.(1[6-9]|2\d|3[01]))\.\d+\.\d+$/;

/** True when an address in the browser's bar only works on this machine. @param {string} hostname */
export function isLoopbackHost(hostname) {
  return LOOPBACK_HOSTS.has(String(hostname || '').toLowerCase());
}

/**
 * Where an invite should point, and who can open it: the page's own address, unless that
 * only works on this machine, then the first network address the server reported.
 * @param {string} origin location.origin @param {string} hostname location.hostname
 * @param {string[]|null} lan the server's `/lan.json` links (null while unknown)
 * @returns {{origin: string, reach: 'anyone'|'network'|'machine'}}
 */
export function inviteTarget(origin, hostname, lan) {
  if (isLoopbackHost(hostname)) {
    if (lan && lan.length > 0) return { origin: lan[0], reach: 'network' };
    return { origin, reach: 'machine' };
  }
  if (PRIVATE_IPV4.test(hostname) || /\.local$/i.test(hostname)) return { origin, reach: 'network' };
  return { origin, reach: 'anyone' };
}

/** `m:ss` for a duration in milliseconds (never negative). @param {number} ms */
export function formatClock(ms) {
  const total = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  const s = total % 60;
  return `${Math.floor(total / 60)}:${s < 10 ? '0' : ''}${s}`;
}

/** Kill / death ratio with two decimals; deaths of 0 count as 1. */
export function kdRatio(kills, deaths) {
  return (kills / Math.max(1, deaths)).toFixed(2);
}

/**
 * The rules of a match in one line.
 * @param {'tdm'|'ffa'|'bomb'|'sitehold'} mode @param {number} scoreLimit @param {number} minutes
 */
export function rulesLine(mode, scoreLimit, minutes) {
  // Demolition is the only mode played in rounds (6.8): its limit counts the rounds won.
  if (mode === 'bomb') return `First to ${scoreLimit} rounds  /  ${minutes} minute limit`;
  // Stronghold's limit counts the points a side has held the site for (6.11).
  if (mode === 'sitehold') return `First to ${scoreLimit} points  /  ${minutes} minute limit`;
  return `First to ${scoreLimit} kills  /  ${minutes} minute limit`;
}

/**
 * The three facts a mode's card shows: the shape of the match, what it is won by, and how long it
 * runs. The numbers come from the shared tables, never from a copy of them here.
 * @param {string} mode @param {number} [scoreLimit] @param {number} [minutes]
 * @returns {{shape: string, condition: string, length: string}}
 */
export function modeFacts(mode, scoreLimit = DEFAULT_SCORE_LIMIT[mode], minutes = DEFAULT_TIME_LIMIT) {
  const size = MODE_TEAM_SIZE[mode] ?? 0;
  const shape = mode === 'zombies' ? `${size} SURVIVORS` : size ? `${size} v ${size}` : `${MAX_PLAYERS} SOLO`;
  const condition = mode === 'bomb' ? 'PLANT OR DEFUSE'
    : mode === 'sitehold' ? 'HOLD THE SITE'
    : mode === 'zombies' ? 'HOLD THE WAVES'
    : `FIRST TO ${scoreLimit} KILLS`;
  const length = mode === 'bomb' ? `${DEFAULT_DEMOLITION_ROUNDS} ROUNDS` : mode === 'zombies' ? 'ENDLESS WAVES' : `${minutes} MINUTE MATCH`;
  return { shape, condition, length };
}

const word = (s) => s.charAt(0) + s.slice(1).toLowerCase();
/** "Crown against Unbowed": the two sides by their display names (TEAM_NAMES). */
const VERSUS = `${word(TEAM_NAMES[TEAM.ALPHA])} against ${word(TEAM_NAMES[TEAM.BRAVO])}`;

/**
 * The mode's one line on a plate (CONTRACT 9.12): what the mode is, in the fewest words that
 * still say it. The plate is small and four of them stand in a grid, so this is the brief's
 * short form - the whole rule is the brief's, and the lobby's column says it.
 * @param {'tdm'|'ffa'|'bomb'|'sitehold'} mode
 */
export function modeTagline(mode) {
  if (mode === 'zombies') return 'One to four survivors. Waves scale to the party; solo is the hardest, with one free rise a wave.';
  if (mode === 'ffa') return `Twelve of you, alone. The kills decide it: the first to ${DEFAULT_SCORE_LIMIT.ffa} kills takes it.`;
  if (mode === 'bomb') return 'Five a side, in rounds: the attackers plant the bomb, the defenders defuse it.';
  if (mode === 'sitehold') return `Five a side, a rotating hill: the side holding the active one scores a point a second, and the first to ${DEFAULT_SCORE_LIMIT.sitehold} points takes the match.`;
  return `Six a side. The kills decide it: the first side to ${DEFAULT_SCORE_LIMIT.tdm} kills takes the match.`;
}

/** What the mode asks of the player, for the loading screen. @param {'tdm'|'ffa'|'bomb'|'sitehold'} mode */
export function modeBrief(mode) {
  if (mode === 'zombies') return `One to four survivors, no bots, one sealed cemetery, and whatever rises out of the ground. Each wave scales to the party; spend your ${SCRAP} at the vending machines on guns and perks. Solo is the hardest version: the full wave falls on one survivor, who gets one free rise each wave.`;
  if (mode === 'ffa') return `Every operator for themselves, twelve of you. The kills decide it: the first to ${DEFAULT_SCORE_LIMIT.ffa} kills takes the match.`;
  if (mode === 'bomb') return `${VERSUS}, five a side, in rounds. The attackers carry the bomb to the site and plant it; the defenders keep the site and defuse it. The ${SCRAP} you earn buys the kit you carry into the next round.`;
  if (mode === 'sitehold') return `${VERSUS}, five a side, fighting over a hill that rotates — a minute on each of the map's hardpoints, the next called ten seconds out. The side that holds the active hill scores a point a second, and the first to ${DEFAULT_SCORE_LIMIT.sitehold} points takes the match.`;
  return `${VERSUS}, six a side. The kills decide it: the first side to ${DEFAULT_SCORE_LIMIT.tdm} kills takes the match.`;
}

export function modeName(mode) {
  return MODE_NAMES[mode] || String(mode || '');
}

/**
 * The local player's outcome from a MatchResult (used when MATCH_END was missed
 * because the client finished loading after the match ended).
 * @param {{draw: boolean, mode: string, winnerId: number, winnerTeam: number}} result
 * @param {number} localId @param {number} localTeam
 * @returns {'victory'|'defeat'|'draw'}
 */
export function outcomeOf(result, localId, localTeam) {
  if (!result || result.draw) return 'draw';
  if (BY_PLAYER_MODES.includes(result.mode)) return result.winnerId !== 0 && result.winnerId === localId ? 'victory' : 'defeat';
  return result.winnerTeam !== TEAM.NONE && result.winnerTeam === localTeam ? 'victory' : 'defeat';
}

/**
 * Open places to show under one roster group: the room's places split evenly between the
 * groups, never more than the room has free.
 * @param {number} maxPlayers @param {number} groupCount @param {number} groupSize
 * @param {number} free places left in the whole room
 */
export function openSlots(maxPlayers, groupCount, groupSize, free) {
  const share = Math.ceil(maxPlayers / Math.max(1, groupCount));
  return Math.max(0, Math.min(free, share - groupSize));
}

/** Invite rows a roster group shows at most, however many places it has open. */
export const INVITE_ROWS_MAX = 2;

/** The invite rows under a roster group with `open` free places. @param {number} open */
export function inviteRows(open) {
  return Math.max(0, Math.min(INVITE_ROWS_MAX, Math.floor(Number(open) || 0)));
}

/**
 * A roster group's head count, its players against its share of the room: "3 / 6".
 * @param {number} size @param {number} maxPlayers @param {number} groupCount
 */
export function groupTally(size, maxPlayers, groupCount) {
  return `${Math.max(0, size)} / ${Math.ceil(maxPlayers / Math.max(1, groupCount))}`;
}

/**
 * The lobby's line under the mode title: map, how the match is won, how long it runs
 * ("Drydock · First to 50 kills · 10 min"). The goal is the mode's own (client/src/ui/modeGoal.js:
 * the kills, the rounds or the points).
 * @param {string} mapName @param {string} mode @param {number} scoreLimit @param {number} minutes
 */
export function matchTerms(mapName, mode, scoreLimit, minutes) {
  return [mapName, goalLine(mode, scoreLimit), `${minutes} min`].filter(Boolean).join(' · ');
}

/**
 * The lobby map card's chips: the mode, how the match is won, how long it runs.
 * @param {string} modeLabel @param {string} mode @param {number} scoreLimit @param {number} minutes
 */
export function matchChips(modeLabel, mode, scoreLimit, minutes) {
  return [modeLabel, goalLine(mode, scoreLimit), `${minutes} min`];
}

/**
 * The local player's team as the key the colour remap uses (base.css, :root[data-own-team]):
 * every surface then shows your team in friendly blue and the other in hostile red, the way
 * the HUD always has. Null outside a team (Free-For-All, not in the roster, no room).
 * @param {{ players?: Array<{ id: number, team: number }> | null } | null | undefined} room
 * @param {number} you
 * @returns {'alpha'|'bravo'|null}
 */
export function ownTeamKey(room, you) {
  const team = room?.players?.find((p) => p.id === you)?.team;
  return team === TEAM.ALPHA ? 'alpha' : team === TEAM.BRAVO ? 'bravo' : null;
}

/**
 * Why the match ended, as a short label: a kill limit where the score is kills (polish 3).
 * @param {'score'|'time'|'forfeit'|string} reason @param {string} [mode]
 */
export function reasonLabel(reason, mode) {
  // The limit counts what the mode's score counts (6.4): the kills, the rounds or the points.
  if (reason === 'score') {
    const unit = scoreUnit(mode);
    return unit === 'rounds' ? 'Round limit reached' : unit === 'points' ? 'Point limit reached' : 'Kill limit reached';
  }
  if (reason === 'time') return 'Time expired';
  if (reason === 'forfeit') return 'Opposition withdrew';
  return 'Match complete';
}

/**
 * Headline under the end-of-match banner.
 * @param {{mode: string, draw: boolean, winnerTeam: number, winnerId: number, rows: Array<{id: number, name: string}>}} result
 */
/** The modes with no sides: their winner is a player, not a team (one list, so the two that need it agree). */
const BY_PLAYER_MODES = Object.freeze(['ffa']);

export function winnerLine(result) {
  if (!result) return '';
  if (result.draw) return 'Scores tied at the whistle';
  if (BY_PLAYER_MODES.includes(result.mode)) {
    const row = result.rows.find((r) => r.id === result.winnerId);
    return row ? `${row.name} takes the match` : 'Match complete';
  }
  return `${TEAM_NAMES[result.winnerTeam] || 'Nobody'} wins the match`;
}

/**
 * Connection status line for the menu.
 * @param {{status: string, attempt?: number, offline?: boolean, available?: boolean, ping?: number}} s
 * @returns {{text: string, detail: string, tone: 'good'|'warn'|'danger'|'idle', online: boolean}}
 */
export function netStatusView(s) {
  if (s.offline) return { text: 'Offline mode', detail: 'Local simulation', tone: 'idle', online: false };
  if (s.available === false) return { text: 'Network unavailable', detail: 'Reload the page to retry', tone: 'danger', online: false };
  if (s.status === 'open') return { text: 'Online', detail: `${Math.max(0, Math.round(s.ping || 0))} ms`, tone: 'good', online: true };
  if (s.status === 'connecting') {
    const n = s.attempt || 0;
    return { text: n > 1 ? 'Reconnecting' : 'Connecting', detail: n > 1 ? `Attempt ${n}` : 'Reaching the server', tone: 'warn', online: false };
  }
  if (s.status === 'closed') return { text: 'No connection', detail: 'Retrying shortly', tone: 'danger', online: false };
  return { text: 'Standing by', detail: 'Not connected', tone: 'idle', online: false };
}

/**
 * Splits lobby players into the groups the roster shows.
 * @template {{team: number}} P
 * @param {P[]} players @param {'tdm'|'ffa'|'bomb'|'sitehold'} mode
 * @returns {Array<{team: number, name: string, players: P[]}>}
 */
export function rosterGroups(players, mode) {
  if (!isTeamMode(mode)) return [{ team: TEAM.NONE, name: 'No teams', players: players.slice() }];
  const groups = [TEAM.ALPHA, TEAM.BRAVO].map((team) => ({ team, name: TEAM_NAMES[team], players: players.filter((p) => p.team === team) }));
  // Spectators (Tier 2.6) sit outside the teams: their own quiet group when any are watching.
  const watching = players.filter((p) => p.spectator);
  if (watching.length > 0) groups.push({ team: TEAM.NONE, name: 'Spectators', players: watching });
  return groups;
}

/**
 * Individual honours of a finished match: who led each column. A column
 * nobody scored in is left out; ties go to the higher-placed row.
 * @param {Array<{id: number, name: string, team: number, kills: number, assists: number, headshots: number, bestStreak: number}>} rows sorted by score
 * @returns {Array<{key: string, label: string, id: number, name: string, team: number, value: number}>}
 */
export function matchHonours(rows) {
  const out = [];
  for (const [key, label] of [['kills', 'Most kills'], ['headshots', 'Most headshots'], ['bestStreak', 'Longest streak'], ['assists', 'Most assists']]) {
    let best = null;
    for (const row of rows || []) if (row[key] > 0 && (!best || row[key] > best[key])) best = row;
    if (best) out.push({ key, label, id: best.id, name: best.name, team: best.team, value: best[key] });
  }
  return out;
}

/** 0..4 signal bars for a ping in ms (bots and unknown: 0). @param {number} ping */
export function pingBars(ping) {
  if (!(ping > 0)) return 0;
  if (ping < 50) return 4;
  if (ping < 90) return 3;
  if (ping < 150) return 2;
  return 1;
}

/** 1 -> '1st', 2 -> '2nd', 11 -> '11th'. @param {number} n */
export function ordinal(n) {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`;
}

/** `1` / `2`: plural helper. */
export function plural(n, one, many) {
  return `${n} ${n === 1 ? one : many}`;
}

/**
 * Picks the next tip index: never the one just shown.
 * @param {number} count @param {number} last -1 for none @param {() => number} [rnd]
 */
export function nextTipIndex(count, last, rnd = Math.random) {
  if (count <= 1) return 0;
  let i = Math.floor(rnd() * count) % count;
  if (i === last) i = (i + 1) % count;
  return i;
}

/**
 * Display rows for one weapon's handling specs.
 * @param {import('../../../../shared/types.js').WeaponDef} def
 * @returns {Array<[string, string]>} label, value
 */
export function weaponSpecs(def) {
  const reload = def.reloadType === 'shell' ? `${def.shellTime.toFixed(2)} s / shell` : `${def.reloadTime.toFixed(1)} s`;
  const damage = def.pellets > 1 ? `${def.dmgNear} x ${def.pellets}` : `${def.dmgNear} - ${def.dmgFar}`;
  return [
    ['Magazine', `${def.magSize} / ${def.reserve}`],
    ['Rate of fire', `${def.rpm} rpm`],
    ['Damage', damage],
    ['Effective range', `${def.rangeNear} - ${def.rangeFar} m`],
    ['Aim time', `${Math.round(def.adsTime * 1000)} ms`],
    ['Reload', reload],
  ];
}

/**
 * Display rows for a piece of equipment.
 * @param {import('../../../../shared/types.js').EquipmentDef} def
 * @returns {Array<[string, string]>}
 */
export function equipmentSpecs(def) {
  const rows = [
    ['Carried', `x ${def.count}`],
    ['Fuse', `${def.fuse.toFixed(1)} s`],
  ];
  if (def.id === 'frag') rows.push(['Blast radius', `${def.radius} m`], ['Damage', `${def.maxDamage} - ${def.minDamage}`]);
  if (def.id === 'flash') rows.push(['Effect range', `${def.radius} m`], ['Blind time', `up to ${def.maxDuration.toFixed(1)} s`]);
  if (def.id === 'smoke') rows.push(['Cloud radius', `${def.radius} m`], ['Duration', `${def.duration} s`]);
  return rows;
}

/**
 * How a tactical grenade behaves, in sentences built from its numbers.
 * @param {import('../../../../shared/types.js').EquipmentDef} def
 * @returns {string[]}
 */
export function equipmentNotes(def) {
  if (def.id === 'flash') {
    return [
      `Full strength inside ${def.fullRadius} m, fading out to nothing at ${def.radius} m.`,
      `Blinds for ${def.minDuration.toFixed(1)} to ${def.maxDuration.toFixed(1)} s, by distance and by where the target is looking.`,
      'Needs a clear line to the eyes, and blinds friend and foe alike. That includes you.',
    ];
  }
  if (def.id === 'smoke') {
    return [
      `Reaches full size ${def.growTime.toFixed(1)} s after it pops and thins out over its last ${def.fadeTime.toFixed(1)} s.`,
      'Nobody sees through the cloud, bots included. Bullets pass straight through it.',
      'Thrown with F. Your frag grenade stays on G.',
    ];
  }
  return [];
}

/** Optic names for the loadout tags. */
export const OPTIC_NAMES = Object.freeze({ irons: 'Iron sights', bead: 'Bead sight', reddot: 'Red dot', holo: 'Holographic', scope3x: '3x scope', scope4x: '4x scope', scope8x: '8x scope' });

// ------------------------------------------------------------ progression ---

const DAY_MS = 24 * 3600 * 1000;
const HOUR_MS = 3600 * 1000;
const MINUTE_MS = 60000;

/** The level badge's frame: 0 for levels 1-9, 1 for 10-19 ... 10 at 100. @param {number} level */
export function badgeTier(level) {
  const l = Number(level);
  if (!(l >= 1)) return 0;
  return Math.min(10, Math.floor(l / 10));
}

/** The one player-facing integer format, from ui/num.js. */
export { formatXp };

/** `'2d 4h'`, `'5h 12m'`, `'12m'` (the last minute still reads `'1m'`), `'now'`. @param {number} ms */
export function timeLeftLabel(ms) {
  if (!(ms > 0)) return 'now';
  if (ms >= DAY_MS) return `${Math.floor(ms / DAY_MS)}d ${Math.floor((ms % DAY_MS) / HOUR_MS)}h`;
  if (ms >= HOUR_MS) return `${Math.floor(ms / HOUR_MS)}h ${Math.floor((ms % HOUR_MS) / MINUTE_MS)}m`;
  return `${Math.max(1, Math.floor(ms / MINUTE_MS))}m`;
}

/**
 * The EQUIP button by the weapon's name (B5): EQUIP, or EQUIPPED and disabled when it is the one in use.
 * @param {boolean} equipped
 */
export function equipButtonState(equipped) {
  return equipped ? { label: 'Equipped', disabled: true } : { label: 'Equip', disabled: false };
}

/**
 * How many characters the loading screen's map title is sized for (B10): the CSS divides the line
 * by it, so a long name gets a smaller size instead of running off the edge. Never below 8, so the
 * short names keep the full size.
 * @param {string} name
 */
export function titleFit(name) {
  return Math.max(8, [...String(name || '').trim()].length);
}

/** Share links for an invite. @param {string} url @param {string} text */
export function shareLinks(url, text) {
  const enc = encodeURIComponent;
  return {
    whatsapp: `https://wa.me/?text=${enc(`${text} ${url}`)}`,
    x: `https://x.com/intent/post?text=${enc(text)}&url=${enc(url)}`,
  };
}

/** A callsign for a player who has none yet: one click into a match. @param {() => number} [random] */
export function defaultCallsign(random = Math.random) {
  const n = Math.min(9999, Math.max(0, Math.floor((Number(random()) || 0) * 10000)));
  return `Operator-${String(n).padStart(4, '0')}`;
}

/**
 * The callsign a room action uses. An empty field gets `defaultCallsign()`; a name the player
 * typed is kept when it is valid.
 * @param {string} raw @param {() => number} [random]
 */
export function callsignForRoom(raw, random = Math.random) {
  return sanitizeName(raw) || defaultCallsign(random);
}

/**
 * A red callsign helper is for a name the player typed that cannot be used. An empty field is
 * not one: room actions fill it with `defaultCallsign()` instead of scolding.
 * @param {string} value
 */
export function callsignEditInvalid(value) {
  const raw = String(value ?? '');
  if (!raw.trim()) return false;
  return !sanitizeName(raw);
}

/** Google sign-in is not offered on this server. An omitted config keeps today's copy. */
function signInUnset(config) {
  return !!config && config.google === '';
}

const JOIN_REFUSALS = new Set(['ROOM_NOT_FOUND', 'ROOM_FULL', 'NAME_INVALID']);

/**
 * The message a join field shows for a refusal of the room request. Other `NET_ERROR`s (a
 * version mismatch, a preview-only quick play) are not about the code the player typed.
 * @param {{code?: string, message?: string}|null|undefined} error
 * @returns {string|null}
 */
export function joinFieldError(error) {
  if (!error || !JOIN_REFUSALS.has(error.code)) return null;
  return errorText(error.code, error.message);
}

/** A loadout stat compared with the equipped weapon. Blank when it matches. @param {number} diff */
export function statDeltaText(diff) {
  if (!diff) return '';
  return diff > 0 ? `+${diff}` : `−${-diff}`;
}

/** 'vs equipped' while any previewed stat differs; '' when the preview is the equipped item. @param {number[]} diffs */
export function statCompareLabel(diffs) {
  return (diffs || []).some((d) => d !== 0) ? 'vs equipped' : '';
}

/** A percentage with at most one decimal (`40%`, `31.4%`). */
function percent(part, whole) {
  const v = Math.round((part / whole) * 1000) / 10;
  return `${Number.isInteger(v) ? v : v.toFixed(1)}%`;
}

/**
 * The career table of the profile.
 * @param {import('../../../../shared/types.js').CareerStats} stats
 * @returns {Array<[string, string]>}
 */
export function careerRows(stats) {
  const s = stats || { matches: 0, wins: 0, kills: 0, deaths: 0, assists: 0, headshots: 0, shots: 0, hits: 0, favWeapon: '' };
  return [
    ['Matches', String(s.matches)],
    ['Wins', s.matches > 0 ? `${s.wins} (${percent(s.wins, s.matches)})` : String(s.wins)],
    ['K/D', kdRatio(s.kills, s.deaths)],
    ['Accuracy', s.shots > 0 ? percent(s.hits, s.shots) : '—'],
    ['Headshots', s.kills > 0 ? `${s.headshots} (${percent(s.headshots, s.kills)})` : String(s.headshots)],
    ['Favourite weapon', s.favWeapon ? causeName(s.favWeapon) : '—'],
  ];
}

/**
 * The line under an unlock. With Google configured (or before the server answers) a guest who
 * reached it reads "Sign in to keep" and a locked one reads "Level N". With sign-in unset those
 * become local-progress and level terms, and nothing asks them to sign in.
 * @param {'owned'|'equipped'|'held'|'locked'} state
 * @param {number} level
 * @param {{google?: string}|null} [config]
 */
export function unlockNote(state, level, config) {
  const unset = signInUnset(config);
  if (state === 'locked') return unset ? `Unlocks at level ${level}` : `Level ${level}`;
  // Held: a guest with no row yet (it has earned nothing, I1) reached the level but owns only what it wears.
  if (state === 'held') return 'Play a match to wear it';
  if (state === 'equipped') return 'Equipped';
  return '';
}

/**
 * What an unlock is to this player: equipped, owned (usable), held (a guest has reached its
 * level: kept once they sign in) or locked.
 * @param {string} id @param {import('../../../../shared/types.js').ProfileView|null|undefined} profile
 * @returns {'owned'|'equipped'|'held'|'locked'}
 */
export function unlockState(id, profile) {
  const u = UNLOCK_BY_ID[id];
  if (!u || !profile) return 'locked';
  const eq = profile.equipped || {};
  if ((u.kind === 'camo' && eq.camo === id) || (u.kind === 'card' && eq.card === id) || (u.kind === 'title' && eq.title === id)) return 'equipped';
  if (Array.isArray(profile.owned) && profile.owned.includes(id)) return 'owned';
  if (profile.kind !== 'account' && profile.level >= u.level) return 'held';
  return 'locked';
}

/**
 * What the home screen shows around PLAY.
 * @param {{profile: import('../../../../shared/types.js').ProfileView|null, config: import('../../../../shared/types.js').AccountConfig|null,
 *   status: string, callsign: string}} s status: the account status ('offline', 'guest', 'account', 'signing-in')
 * @returns {{strip: boolean, banner: 'signin'|null, guestLine: boolean, support: boolean, needsName: boolean}}
 *   guestLine: sign-in is not configured, so there is nothing to offer: one quiet line says where progress lives (B3)
 */
export function homeView({ profile, config, status, callsign }) {
  const strip = !!profile && Array.isArray(profile.challenges) && profile.challenges.some((c) => c.period === 'daily');
  const guest = !!config && !(profile && profile.kind === 'account') && status !== 'account';
  const banner = guest && config.google !== '' ? 'signin' : null;
  return { strip, banner, guestLine: guest && config.google === '', support: !!(config && config.support), needsName: !sanitizeName(callsign) };
}

/**
 * The link that shares the game and its share text: an account's invite link (`/r/<code>`, which
 * records who invited a new account and earns nothing), else the game's own address.
 * @param {import('../../../../shared/types.js').ReferralView|null} referral @param {string} origin
 * @returns {{url: string, text: string}}
 */
export function inviteView(referral, origin) {
  return {
    url: referral ? `${origin}${referral.path}` : `${origin}/`,
    text: `Play ${GAME_NAME} with me: free in the browser`,
  };
}

/**
 * The host's ready line: humans other than the host who are ready. Bots never count.
 * @param {Array<{id: number, isBot: boolean, ready?: boolean}>} players @param {number} hostId
 * @returns {string} '' when the host has nobody to wait for
 */
export function readySummary(players, hostId) {
  let ready = 0;
  let total = 0;
  for (const p of players || []) {
    if (p.isBot || p.id === hostId) continue;
    total++;
    if (p.ready) ready++;
  }
  if (total === 0) return '';
  return `${ready} of ${total} ${total === 1 ? 'player' : 'players'} ready`;
}

/** The levels that give loadout slots 2 and 3 (shared/progression.js loadoutSlotsFor). */
const SLOT_LEVELS = [1, 5, 15];

/**
 * The three loadout slots: open or locked. A guest's slots open by its level as an account's do (the
 * server keeps both rows and says how many, `loadoutSlots`); a shut one says the level that opens it.
 * @param {import('../../../../shared/types.js').ProfileView|null} profile
 * @returns {Array<{state: 'open'|'locked', note: string}>}
 */
export function slotStates(profile, config) {
  const unset = signInUnset(config);
  return SLOT_LEVELS.map((level, i) => {
    if (i === 0) return { state: 'open', note: '' };
    if (profile && profile.loadoutSlots > i) return { state: 'open', note: '' };
    return { state: 'locked', note: unset ? `Unlocks at level ${level}` : `Level ${level}` };
  });
}

/**
 * An account's loadout-slot saves, debounced: a burst of changes (browsing weapons) is one
 * UI_SAVE_LOADOUT, since the server allows 6 account writes per 3 s (ACCOUNT_WRITES). A change
 * for another slot, or flush() (a slot switch, the panel closing), saves the pending one at once.
 * @param {(slot: number, loadout: any) => void} save
 * @param {{wait?: number, timers?: {setTimeout: Function, clearTimeout: Function}}} [opts]
 */
export function slotSaver(save, { wait = 1200, timers = { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (id) => clearTimeout(id) } } = {}) {
  let pending = null;
  let timer = null;
  function flush() {
    if (timer !== null) timers.clearTimeout(timer);
    timer = null;
    if (!pending) return;
    const { slot, loadout } = pending;
    pending = null;
    save(slot, loadout);
  }
  return {
    /** @param {number} slot @param {any} loadout */
    change(slot, loadout) {
      if (pending && pending.slot !== slot) flush();
      pending = { slot, loadout };
      if (timer !== null) timers.clearTimeout(timer);
      timer = timers.setTimeout(() => {
        timer = null;
        flush();
      }, wait);
    },
    flush,
    /** The change of `slot` went back to its saved copy: its pending save is not wanted. @param {number} slot */
    drop(slot) {
      if (!pending || pending.slot !== slot) return;
      pending = null;
      if (timer !== null) timers.clearTimeout(timer);
      timer = null;
    },
  };
}

/**
 * Which loadout slot an account is editing, and when a change may be saved into it (I2). One per
 * page (the shell's): the first PROFILE of an account picks the slot whose saved loadout is the
 * one in use; if none is, slot 1's saved loadout is put in use (the server wins over this
 * browser); an empty slot 1 takes the kit in use. Nothing is saved into a slot before that, so a
 * second device never overwrites the server's slot 1 with its local kit. A slot tab puts that slot's
 * saved loadout in use, or, while it is empty, its default (LOADOUT_SLOT_DEFAULTS: 2 CQB, 3 Recon).
 */
/**
 * What a pick on the loadout board over a match does (CONTRACT 9.12), for its line and its close:
 * 'dead' (the respawn waits for it: it spawns the player), 'swap' (the spawn swap window, 4.3: it
 * re-equips the living player at once, and the board closes), 'now' (the pre-round, and Training: it
 * re-equips at once, the board stays) or 'next' (it waits for the next spawn).
 * @param {{dead: boolean, phase: number, offline: boolean, swapLeft: number}} at
 * @returns {'dead'|'swap'|'now'|'next'}
 */
export function boardPick(at) {
  if (at.dead) return 'dead';
  if (at.swapLeft > 0 && (at.phase === PHASE.LIVE || at.offline)) return 'swap';
  return at.phase === PHASE.PREROUND || at.offline ? 'now' : 'next';
}

/**
 * Closing the top panel in a match (CONTRACT 9.12): the loadout board closed while the local player is
 * dead closes every panel, back to the death card (the held respawn follows), never to the Pause it
 * was opened from. @param {string|null} top @param {{inMatch: boolean, dead: boolean}} at
 * @returns {'all'|'top'}
 */
export function closeScope(top, at) {
  return top === 'loadout' && at.inMatch && at.dead ? 'all' : 'top';
}

/**
 * A respawn after a death (not a pre-round re-equip) with the loadout board anywhere in the stack
 * closes every panel: a player is never alive behind the board (the hold's cap, or a release that lost
 * the race). @param {string[]} stack @param {{inMatch: boolean, afterDeath: boolean}} at
 */
export function closesOnSpawn(stack, at) {
  return at.inMatch && at.afterDeath && stack.includes('loadout');
}

/**
 * The pre-round turning live with the loadout board up (opened by L for the pre-round) closes every
 * panel: the pick already went in (a pre-round change re-equips in place, and that body plays on), and
 * a player must never be alive, frozen and blind behind the board. The close has no gesture, so the
 * pointer is not taken back: the HUD's "Click to resume" is up, and that click only takes it back.
 * @param {string} prev @param {string} state @param {string[]} stack
 */
export function closesOnLive(prev, state, stack) {
  return prev === 'preround' && state === 'live' && stack.includes('loadout');
}

export function createSlotModel() {
  let index = 0;
  /** Has this page's profile had its slot picked, and as which kind? (A guest who signs in is synced again, as the account; a rename is not.) */
  let synced = false;
  let syncedKind = '';
  /** A profile the server keeps slots for: an account's or a guest's (not a degraded view). */
  const account = (profile) => !!profile && !profile.degraded && (profile.kind === 'account' || profile.kind === 'guest');
  const saved = (profile, i) => (Array.isArray(profile.loadouts) && profile.loadouts[i] ? sanitizeLoadout(profile.loadouts[i]) : null);
  const open = (profile, i) => slotStates(profile)[i]?.state === 'open';
  return {
    get index() {
      return index;
    },
    /**
     * Each PROFILE, and the loadout panel's show. Only the first one of an account does anything.
     * @param {any} profile @param {any} inUse the loadout in use on this browser
     * @returns {import('../../../../shared/types.js').Loadout|null} a saved loadout to put in use
     */
    sync(profile, inUse) {
      if (!account(profile)) {
        synced = false;
        syncedKind = '';
        index = 0;
        return null;
      }
      if (synced && profile.kind === syncedKind) return null;
      synced = true;
      syncedKind = profile.kind;
      const cur = sanitizeLoadout(inUse);
      for (let i = 0; i < SLOT_LEVELS.length; i++) {
        if (open(profile, i) && loadoutsEqual(saved(profile, i), cur)) {
          index = i;
          return null;
        }
      }
      index = 0;
      return saved(profile, 0);
    },
    /**
     * A slot tab: its saved loadout, or its default while it is empty.
     * @returns {{apply: import('../../../../shared/types.js').Loadout}|null} null = refused
     */
    pick(i, profile) {
      if (!account(profile) || !open(profile, i) || i === index) return null;
      index = i;
      synced = true;
      return { apply: saved(profile, i) || { ...LOADOUT_SLOT_DEFAULTS[i] } };
    },
    /** May this loadout be saved into the slot (an account's known, open slot, and a real change)? */
    shouldSave(profile, loadout) {
      if (!account(profile) || !synced || !open(profile, index)) return false;
      return !loadoutsEqual(saved(profile, index), sanitizeLoadout(loadout));
    },
  };
}

/** Which unlock leads among those of one level: the picture worth chasing first. */
const NEXT_ORDER = { camo: 0, card: 1, slot: 2, title: 3, badge: 4 };
const NEXT_NOUN = { camo: 'camo', card: 'card', title: 'title', badge: 'badge' };

/**
 * The next unlock past the level this XP reaches, and the XP still to go (B6: the "one more
 * match" hook on the post-match final frame and the home card). From the server's XP and the
 * shared table only: the client never computes a reward.
 * @param {number} xp
 * @returns {{unlock: import('../../../../shared/progression.js').Unlock, label: string, level: number, levels: number, xp: number}|null}
 */
export function nextUnlock(xp) {
  const have = Math.max(0, Number(xp) || 0);
  const level = levelInfo(have).level;
  let best = null;
  for (const u of UNLOCKS) {
    if (u.level <= level) continue;
    if (!best || u.level < best.level || (u.level === best.level && (NEXT_ORDER[u.kind] ?? 9) < (NEXT_ORDER[best.kind] ?? 9))) best = u;
  }
  if (!best) return null;
  const noun = NEXT_NOUN[best.kind];
  return { unlock: best, label: noun ? `${best.name} ${noun}` : best.name, level: best.level, levels: best.level - level, xp: Math.max(0, totalXpFor(best.level) - have) };
}

/** What a stop on the level track calls each kind of unlock. */
const TRACK_KIND = { camo: 'Camo', card: 'Player card', title: 'Title', slot: 'Loadout', badge: 'Badge' };
/** How many levels ahead the home menu's track shows, and where on the road the stops sit (0..1). */
export const TRACK_STOPS = 4;
const TRACK_FIRST = 0.08;
const TRACK_SPAN = 0.8;

/**
 * The home menu's level track (B6, the "one more match" hook): the next TRACK_STOPS levels that
 * unlock something, each with its leading unlock (the one `nextUnlock` would name) and what else
 * it brings, placed left to right on the road, and how far along the road this XP is (the fill
 * reaches the first stop at its level). From the server's XP and the shared table only.
 * @param {number} xp
 * @returns {{level: number, into: number, need: number, max: boolean, fill: number,
 *   stops: Array<{level: number, name: string, kind: string, at: number}>}}
 */
export function levelTrack(xp) {
  const have = Math.max(0, Number(xp) || 0);
  const info = levelInfo(have);
  /** @type {Map<number, any[]>} */
  const byLevel = new Map();
  for (const u of UNLOCKS) {
    if (u.level <= info.level) continue;
    if (!byLevel.has(u.level)) byLevel.set(u.level, []);
    byLevel.get(u.level).push(u);
  }
  const levels = [...byLevel.keys()].sort((a, b) => a - b).slice(0, TRACK_STOPS);
  const step = TRACK_SPAN / Math.max(1, TRACK_STOPS - 1);
  const stops = levels.map((level, i) => {
    const list = byLevel.get(level).slice().sort((a, b) => (NEXT_ORDER[a.kind] ?? 9) - (NEXT_ORDER[b.kind] ?? 9));
    const lead = list[0];
    let kind = TRACK_KIND[lead.kind] || '';
    if (list.length === 2) kind = `and the ${list[1].name}${NEXT_NOUN[list[1].kind] ? ` ${NEXT_NOUN[list[1].kind]}` : ''}`;
    else if (list.length > 2) kind = `and ${list.length - 1} more`;
    return { level, name: lead.name, kind, at: TRACK_FIRST + i * step };
  });
  let fill = 1;
  if (stops.length) {
    const from = totalXpFor(info.level);
    const to = totalXpFor(stops[0].level);
    fill = stops[0].at * Math.min(1, Math.max(0, to > from ? (have - from) / (to - from) : 0));
  }
  return { level: info.level, into: info.into, need: info.need, max: stops.length === 0, fill, stops };
}

/**
 * The "next unlock" pull (progression, 2026-11-29: Home under the chip, the Debrief under the XP bar):
 * nextUnlock's reward and its XP to go as one line, "1,240 XP to Crimson camo", and how far along the
 * road from the last level that unlocked something to the next one (the small bar). From the server's
 * XP and the shared table only; null once every unlock is the player's.
 * @param {number} xp
 */
export function unlockPull(xp) {
  const next = nextUnlock(xp);
  if (!next) return null;
  const have = Math.max(0, Number(xp) || 0);
  const level = levelInfo(have).level;
  let from = 1;
  for (const u of UNLOCKS) if (u.level <= level && u.level > from) from = u.level;
  const a = totalXpFor(from);
  const b = totalXpFor(next.level);
  return { ...next, fraction: b > a ? Math.min(1, Math.max(0, (have - a) / (b - a))) : 1, text: `${formatXp(next.xp)} XP to ${next.label}` };
}

/**
 * Home's CHALLENGES tile (progression): today's three as bars (each its progress), how many are left
 * and the time to the 00:00 UTC reset: "2 left · 9h 12m", "All done · 9h 12m". null with no dailies.
 * @param {any} profile @param {number} now ms epoch
 */
export function dailyTile(profile, now) {
  const days = profile && Array.isArray(profile.challenges) ? profile.challenges.filter((c) => c.period === 'daily').slice(0, 3) : [];
  // Past 00:00 UTC these are yesterday's: nothing until the new day's profile (pushed at the turn), never "now".
  if (!days.length || !(days[0].endsAt > now)) return null;
  const left = days.filter((c) => !c.done).length;
  const clock = timeLeftLabel(days[0].endsAt - now);
  return {
    fills: days.map((c) => (c.done ? 1 : c.target > 0 ? Math.min(1, Math.max(0, c.progress / c.target)) : 0)),
    done: days.map((c) => !!c.done),
    left,
    line: `${left > 0 ? `${left} left` : 'All done'} · ${clock}`,
    aria: left > 0 ? `Challenges: ${left} of ${days.length} left today, new ones in ${clock}` : `Challenges: all done today, new ones in ${clock}`,
  };
}

/** "Crimson camo · 3,400 XP" @param {ReturnType<typeof nextUnlock>} next */
export function nextUnlockLine(next) {
  return next ? `${next.label} · ${formatXp(next.xp)} XP` : '';
}

// ------------------------------------------------------------ v4 "clean" ---

/** Home says Training is opening (the session offline, Home still up) this long from the press; still up after it, it did not open. */
export const TRAINING_OPEN_MS = 15000;
/** How long Home stays quiet about a connection that is still being made, at first. */
export const HOME_STATUS_GRACE_MS = 1500;

/**
 * Home's status line (9.12): words only when something is wrong; '' when all is well.
 * @param {{view: {online: boolean, tone: string, text: string}, offline: boolean, sinceShow: number}} s
 * @returns {string}
 */
export function homeStatus({ view, offline, sinceShow }) {
  // Home with the session offline is Training opening (Home's TRAINING, or a deep link's boot): one still up
  // TRAINING_OPEN_MS later means it did not (never a line stuck on 'Opening').
  if (offline) return sinceShow < TRAINING_OPEN_MS ? 'Opening Training…' : TRAINING_FAILED;
  if (view.online) return '';
  if (view.tone === 'danger' && view.text === 'Network unavailable') return 'Network unavailable. Reload the page to try again.';
  if (view.text === 'No connection') return 'Server unreachable. Trying again…';
  if (view.text === 'Reconnecting') return 'Reconnecting…';
  // The first moment of a connection is not a problem: say nothing yet.
  if (!(sinceShow >= HOME_STATUS_GRACE_MS)) return '';
  return 'Connecting to the server…';
}

/** Today's challenges not done yet (the CHALLENGES badge); 0 without a profile. */
export function dailyLeft(profile) {
  if (!profile || !Array.isArray(profile.challenges)) return 0;
  return profile.challenges.filter((c) => c.period === 'daily' && !c.done).length;
}

/**
 * The Challenges panel: today's (at most 3) and this week's, each with when it resets.
 * @param {any} profile @param {number} now ms epoch
 * @returns {Array<{period: 'daily'|'weekly', title: string, resets: string, rows: any[]}>}
 */
export function challengeGroups(profile, now) {
  const all = profile && Array.isArray(profile.challenges) ? profile.challenges : [];
  const out = [];
  for (const [period, title, verb, max] of [['daily', 'Today', 'Resets in', 3], ['weekly', 'This week', 'Ends in', 3]]) {
    const rows = all.filter((c) => c.period === period).slice(0, max);
    // An ended period (past 00:00 UTC, past Monday's): gone until the server's new profile, never "Resets in now".
    if (!rows.length || !(rows[0].endsAt > now)) continue;
    out.push({ period, title, resets: `${verb} ${timeLeftLabel(rows[0].endsAt - now)}`, rows });
  }
  return out;
}

/** What the Debrief calls each kind of unlock. */
const UNLOCK_NOUN = { camo: 'camo', card: 'player card', title: 'title', badge: 'badge', slot: '' };

/**
 * The Debrief's one unlock line (9.12): the first unlock of the match by name and kind, "+N more"
 * for the rest; '' for none.
 * @param {string[]} ids
 */
export function unlockLine(ids) {
  const list = (ids || []).map((id) => UNLOCK_BY_ID[id]).filter(Boolean);
  if (!list.length) return '';
  const u = list[0];
  const noun = UNLOCK_NOUN[u.kind];
  return `Unlocked: ${u.name}${noun ? ` ${noun}` : ''}${list.length > 1 ? ` +${list.length - 1} more` : ''}`;
}

/**
 * The Debrief's score line: the teams' score in team modes, else your place ("1st of 8").
 * @param {any} result @param {number} you
 * @returns {{teams: boolean, text: string}}
 */
export function debriefScore(result, you) {
  if (!result) return { teams: false, text: '' };
  if (isTeamMode(result.mode)) return { teams: true, text: `${TEAM_NAMES[TEAM.ALPHA]} ${result.teamScores[0]} — ${result.teamScores[1]} ${TEAM_NAMES[TEAM.BRAVO]}` };
  const rows = (result.rows || []).slice().sort((a, b) => b.score - a.score || b.kills - a.kills);
  const at = rows.findIndex((r) => r.id === you);
  return { teams: false, text: at >= 0 ? `${ordinal(at + 1)} of ${rows.length}` : winnerLine(result) };
}
