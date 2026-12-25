// Pure presentation logic of the shell (client/src/ui/shell/model.js) and the
// copy tables next to it. No DOM, no ctx: everything here runs under Node.

import test from 'node:test';
import assert from 'node:assert/strict';
import { ROOM_CODE_LENGTH, TEAM, TEAM_NAMES, SCORE, ASSIST_MIN_DAMAGE, DEFAULT_SCORE_LIMIT } from '../shared/constants.js';
import { normalizeRoomCode } from '../shared/protocol.js';
import { WEAPONS, WEAPON_IDS, EQUIPMENT, TACTICAL_IDS, LETHAL_ID } from '../shared/weapons.js';
import {
  uiScale,
  cleanRoomCode,
  formatClock,
  kdRatio,
  rulesLine,
  modeBrief,
  modeTagline,
  modeName,
  outcomeOf,
  reasonLabel,
  winnerLine,
  netStatusView,
  rosterGroups,
  matchHonours,
  pingBars,
  ordinal,
  plural,
  nextTipIndex,
  weaponSpecs,
  equipmentSpecs,
  equipmentNotes,
  OPTIC_NAMES,
  inviteTarget,
  isLoopbackHost,
  refreshCap,
  refreshHintDue,
  ownTeamKey,
  openSlots,
  matchTerms,
  groupTally,
  inviteRows,
  badgeTier,
  formatXp,
  timeLeftLabel,
  shareLinks,
  defaultCallsign,
  careerRows,
  unlockState,
  homeView,
  inviteView,
  readySummary,
  slotStates,
  slotSaver,
  createSlotModel,
  nextUnlock,
  nextUnlockLine,
} from '../client/src/ui/shell/model.js';
import { totalXpFor, LEVEL_MAX } from '../shared/progression.js';
import { LOADOUT_SLOT_DEFAULTS } from '../shared/loadouts.js';
import { sanitizeName } from '../shared/protocol.js';
import { NAME_MAX, GAME_NAME } from '../shared/constants.js';
import { TIPS, SETTING_NOTES, CALLSIGN_HELP, INVITE_NOTES, REFRESH_HINT } from '../client/src/ui/shell/copy.js';
import { readFileSync, statSync } from 'node:fs';
import { flatAt } from './support/cssCascade.js';
import { MAP_IDS } from '../shared/maps/index.js';
import { keyArtUrl, KEY_ART_MAX_BYTES } from '../client/src/ui/shell/keyart.js';

test('key art: every map has a still under client/public/keyart, small enough never to hold up a screen', () => {
  for (const id of MAP_IDS) {
    const url = keyArtUrl(id);
    assert.equal(url, `keyart/${id}.webp`, id);
    const bytes = readFileSync(new URL(`../client/public/${url}`, import.meta.url));
    assert.equal(bytes.toString('latin1', 0, 4), 'RIFF', `${id}: a RIFF container`);
    assert.equal(bytes.toString('latin1', 8, 12), 'WEBP', `${id}: a WebP`);
    assert.ok(statSync(new URL(`../client/public/${url}`, import.meta.url)).size <= KEY_ART_MAX_BYTES, `${id}: over budget`);
  }
  assert.equal(keyArtUrl('nowhere'), null, 'an unknown map has no art (the flat background stays)');
  assert.equal(keyArtUrl(''), null);
});

test('openSlots: free places split evenly between the groups, one count per group (shown as one line)', () => {
  // 12 places, two teams of 5 and 4: six each, so 1 and 2 open.
  assert.equal(openSlots(12, 2, 5, 3), 1);
  assert.equal(openSlots(12, 2, 4, 3), 2);
  // A lopsided room never shows more open places than the room has.
  assert.equal(openSlots(12, 2, 0, 1), 1);
  assert.equal(openSlots(12, 2, 7, 1), 0, 'a team over its half has none');
  // FFA: one group holds every place.
  assert.equal(openSlots(12, 1, 9, 3), 3);
  assert.equal(openSlots(12, 2, 6, 0), 0, 'a full room');
});

test('matchTerms: the lobby line under the mode reads MAP · FIRST TO N <UNIT> · M MIN', () => {
  // One word for the score everywhere (polish 3, 6.4): the kills (Classic, Deathmatch), the rounds
  // won (Demolition, 6.10) or the points held (Stronghold, 6.11). The unit is the mode's own.
  assert.equal(matchTerms('Drydock', 'tdm', 50, 10), 'Drydock · First to 50 kills · 10 min');
  assert.equal(matchTerms('Sandhaven', 'ffa', 25, 15), 'Sandhaven · First to 25 kills · 15 min');
  assert.equal(matchTerms('Drydock', 'bomb', 3, 20), 'Drydock · First to 3 rounds · 20 min');
  assert.equal(matchTerms('Drydock', 'sitehold', 100, 10), 'Drydock · First to 100 points · 10 min');
  assert.equal(matchTerms('', 'tdm', 50, 10), 'First to 50 kills · 10 min', 'no map name yet: the line starts at the rules');
});

test('groupTally: a roster group\'s head counts its players against its share of the room', () => {
  assert.equal(groupTally(3, 12, 2), '3 / 6');
  assert.equal(groupTally(0, 12, 2), '0 / 6');
  assert.equal(groupTally(9, 12, 1), '9 / 12', 'Free-For-All: one group holds the room');
  assert.equal(groupTally(7, 12, 2), '7 / 6', 'a lopsided team is shown as it is');
});

test('inviteRows: open places show as at most two invite rows a group', () => {
  assert.equal(inviteRows(0), 0);
  assert.equal(inviteRows(1), 1);
  assert.equal(inviteRows(2), 2);
  assert.equal(inviteRows(11), 2, 'one player alone in a room of twelve does not print eleven rows');
  assert.equal(inviteRows(-1), 0);
});

test('ownTeamKey: the local player\'s team names the colour remap; none in FFA or out of a room', () => {
  const room = { mode: 'tdm', players: [{ id: 3, team: TEAM.ALPHA }, { id: 7, team: TEAM.BRAVO }] };
  assert.equal(ownTeamKey(room, 3), 'alpha');
  assert.equal(ownTeamKey(room, 7), 'bravo');
  assert.equal(ownTeamKey(room, 99), null, 'not in the roster');
  assert.equal(ownTeamKey({ mode: 'ffa', players: [{ id: 3, team: TEAM.NONE }] }, 3), null);
  assert.equal(ownTeamKey(null, 3), null);
  assert.equal(ownTeamKey({ players: null }, 3), null);
});

test('team colours follow the relationship: the remap sends your team to friendly and the other to hostile', () => {
  const css = flatAt(new URL('../client/src/ui/styles/base.css', import.meta.url));
  const rule = (team) => css.match(new RegExp(`:root\\[data-own-team='${team}'\\] \\{([^}]*)\\}`))?.[1] || '';
  assert.match(rule('alpha'), /--bl-color-alpha: var\(--bl-color-friendly\)/);
  assert.match(rule('alpha'), /--bl-color-bravo: var\(--bl-color-hostile\)/);
  assert.match(rule('bravo'), /--bl-color-bravo: var\(--bl-color-friendly\)/);
  assert.match(rule('bravo'), /--bl-color-alpha: var\(--bl-color-hostile\)/);
});

// practiceUrl is gone (training-inline): Training opens in the page (UI_TRAINING); its options are
// core/sessionKind.js TRAINING, tests/core-session-kind.

test('refreshCap: a steady 25 ms frame clock is a 40 Hz screen; anything a 60 Hz or faster screen can produce is not', () => {
  const steady = (ms, n = 120, jitter = 0.1) => Array.from({ length: n }, (_, i) => ms + (i % 2 ? jitter : -jitter));
  assert.equal(refreshCap(steady(25)), 40, 'a laptop panel in its 40 Hz power-saving mode');
  assert.equal(refreshCap(steady(16.67)), null, '60 Hz');
  assert.equal(refreshCap(steady(6.94)), null, '144 Hz');
  // A 60 Hz screen under a heavy scene: frames of one and two vsyncs, never 25 ms.
  assert.equal(refreshCap(Array.from({ length: 120 }, (_, i) => (i % 3 ? 16.67 : 33.33))), null, 'dropped frames at 60 Hz');
  assert.equal(refreshCap(steady(33.33)), null, '30 fps is ambiguous (a 60 Hz screen missing every other vsync): no claim');
  // Too few samples, or a messy clock (loading, a busy tab): no claim either.
  assert.equal(refreshCap(steady(25, 20)), null);
  assert.equal(refreshCap(Array.from({ length: 120 }, (_, i) => (i % 2 ? 25 : 50))), null, 'half the frames missed');
  // A 120 Hz screen drawing every third vsync is also 25 ms apart, but now and then a frame comes
  // a vsync early; a 40 Hz panel can never deliver a frame faster than 25 ms.
  const fast = Array.from({ length: 120 }, (_, i) => (i % 17 === 5 ? 16.67 : 25));
  assert.equal(refreshCap(fast), null, '120 Hz at a third of its rate');
  assert.equal(refreshCap(Array.from({ length: 120 }, (_, i) => (i === 40 ? 8.33 : 25))), null, 'one 120 Hz frame gives it away');
  // A 40 Hz panel with a hitch (a frame that missed one refresh) is still a 40 Hz panel.
  assert.equal(refreshCap(Array.from({ length: 120 }, (_, i) => (i % 30 === 3 ? 50 : 25))), 40, 'hitches are whole refreshes');
});

// firstrun-1: the owner's screen is 40 Hz, so he saw the notice every week, over the Training tile, in technical words.
test('refreshHintDue: only on the menu, in a visible tab, at 40 Hz, once ever (a stamp from the weekly days counts as shown)', () => {
  const intervals = Array.from({ length: 90 }, () => 25);
  const now = 1_000_000_000_000;
  const week = 7 * 24 * 3600 * 1000;
  const base = { intervals, hidden: false, onMenu: true, lastShown: 0, now };
  assert.equal(refreshHintDue(base), true);
  assert.equal(refreshHintDue({ ...base, onMenu: false }), false, 'the player left the menu while it measured');
  assert.equal(refreshHintDue({ ...base, hidden: true }), false);
  assert.equal(refreshHintDue({ ...base, intervals: intervals.map(() => 16.67) }), false);
  assert.equal(refreshHintDue({ ...base, lastShown: now - week + 1000 }), false, 'shown this week');
  assert.equal(refreshHintDue({ ...base, lastShown: now - 52 * week }), false, 'shown a year ago: once is once');
});

test('the 40 Hz notice is in plain words: no Hz or fps jargon up front, one thing to do', () => {
  assert.ok(REFRESH_HINT.length <= 130, REFRESH_HINT);
  assert.doesNotMatch(REFRESH_HINT, /fps|caps the game|40 Hz/);
  assert.match(REFRESH_HINT, /power-saving/);
  assert.match(REFRESH_HINT, /display settings/);
});

test('inviteTarget: a localhost page invites by its network address and says who can open it', () => {
  const lan = ['http://192.168.1.6:3000', 'http://10.0.0.4:3000'];
  assert.deepEqual(inviteTarget('http://localhost:3000', 'localhost', lan), { origin: 'http://192.168.1.6:3000', reach: 'network' });
  assert.deepEqual(inviteTarget('http://127.0.0.1:3000', '127.0.0.1', []), { origin: 'http://127.0.0.1:3000', reach: 'machine' });
  assert.deepEqual(inviteTarget('http://localhost:3000', 'localhost', null), { origin: 'http://localhost:3000', reach: 'machine' }, 'not known yet');
  assert.equal(inviteTarget('http://192.168.1.6:3000', '192.168.1.6', null).reach, 'network');
  assert.equal(inviteTarget('http://172.20.0.3:3000', '172.20.0.3', null).reach, 'network');
  assert.equal(inviteTarget('http://172.40.0.3:3000', '172.40.0.3', null).reach, 'anyone', 'not a private range');
  assert.deepEqual(inviteTarget('https://abc.trycloudflare.com', 'abc.trycloudflare.com', null), { origin: 'https://abc.trycloudflare.com', reach: 'anyone' });
  assert.ok(isLoopbackHost('LOCALHOST') && isLoopbackHost('[::1]') && !isLoopbackHost('example.com'));
  for (const reach of ['anyone', 'network', 'machine']) assert.ok(INVITE_NOTES[reach].length > 20, reach);
});

test('uiScale: 1 from the minimum viewport up to the design canvas, proportional above, capped', () => {
  assert.equal(uiScale(1280, 720), 1);
  assert.equal(uiScale(1440, 960), 1);
  assert.equal(uiScale(1920, 1080), 1.125);
  assert.equal(uiScale(2560, 1440), 1.5);
  assert.equal(uiScale(3840, 2160), 2.25);
  assert.equal(uiScale(10000, 10000), 3);
  // An ultra-wide window scales with its height, a tall one with its width.
  assert.equal(uiScale(3440, 1440), 1.5);
  assert.equal(uiScale(1920, 2000), 1.333);
  // Nonsense sizes (a canvas read before layout) never produce NaN or 0.
  assert.equal(uiScale(0, 0), 1);
  assert.equal(uiScale(NaN, 720), 1);
  assert.equal(uiScale(-5, 720), 1);
});

test('cleanRoomCode keeps only room-code characters and agrees with normalizeRoomCode', () => {
  assert.equal(cleanRoomCode('k7m2q'), 'K7M2Q');
  assert.equal(cleanRoomCode(' k7-m2 q!x'), 'K7M2Q');
  assert.equal(cleanRoomCode('k7m2qzzz').length, ROOM_CODE_LENGTH);
  assert.equal(cleanRoomCode(''), '');
  assert.equal(cleanRoomCode(null), '');
  // A full cleaned code is exactly what the protocol accepts.
  const full = cleanRoomCode('k7m2q');
  assert.equal(normalizeRoomCode(full), full);
  // Characters the alphabet leaves out (they read like others) are dropped while typing.
  for (const ch of cleanRoomCode('0O1IL')) assert.ok(normalizeRoomCode(`${ch}${ch}${ch}${ch}${ch}`) !== null, `kept a character the protocol rejects: ${ch}`);
});

test('formatClock and kdRatio', () => {
  assert.equal(formatClock(0), '0:00');
  assert.equal(formatClock(-500), '0:00');
  assert.equal(formatClock(59999), '0:59');
  assert.equal(formatClock(60000), '1:00');
  assert.equal(formatClock(512000), '8:32');
  assert.equal(formatClock(20 * 60000), '20:00');
  assert.equal(formatClock(undefined), '0:00');
  assert.equal(kdRatio(27, 11), '2.45');
  assert.equal(kdRatio(5, 0), '5.00');
  assert.equal(kdRatio(0, 0), '0.00');
});

test('mode copy names the real rules', () => {
  assert.equal(modeName('tdm'), 'Classic');
  assert.equal(modeName('ffa'), 'Deathmatch');
  assert.equal(modeName('bomb'), 'Demolition');
  assert.equal(modeName('sitehold'), 'Stronghold');
  assert.equal(modeName('nope'), 'nope');
  assert.match(rulesLine('tdm', 50, 10), /50 kills/);
  assert.match(rulesLine('bomb', 3, 20), /3 rounds/);
  assert.match(rulesLine('sitehold', 100, 10), /100 points/);

test('the winner line names the player in every mode without sides (Deathmatch)', () => {
  // The modes with no sides are won by a player (6.4): the line names them, or the Debrief said
  // "Nobody wins the match" under a banner that said Victory.
  const rows = [{ id: 7, name: 'Ann' }];
  for (const mode of ['ffa']) {
    assert.equal(winnerLine({ mode, draw: false, winnerTeam: 0, winnerId: 7, rows }), 'Ann takes the match', mode);
  }
  assert.equal(winnerLine({ mode: 'tdm', draw: false, winnerTeam: 1, winnerId: 0, rows }), `${TEAM_NAMES[1]} wins the match`, 'a side with sides names the side');
  assert.equal(winnerLine({ mode: 'ffa', draw: true, winnerTeam: 0, winnerId: 0, rows }), 'Scores tied at the whistle', 'a draw says so');
});
  assert.match(rulesLine('tdm', 50, 10), /10 minute/);
  assert.match(modeBrief('tdm'), /^Crown against Unbowed, six a side\./);
  assert.match(modeBrief('ffa'), /themselves/);
  assert.match(modeBrief('bomb'), /carry the bomb/);
  assert.match(modeBrief('bomb'), /The Scrap you earn buys the kit you carry into the next round/, 'the HUD calls the economy currency Scrap');
  assert.doesNotMatch(modeBrief('bomb'), /credits/i);
  assert.match(modeBrief('sitehold'), /hill that rotates/, 'Stronghold rotates hardpoints, rather than holding one place');
  assert.match(modeBrief('sitehold'), /active hill scores a point a second/);
  assert.equal(modeTagline('zombies'), 'One to four survivors. Waves scale to the party; solo is the hardest, with one free rise a wave.');
  assert.equal(modeBrief('zombies'), 'One to four survivors, no bots, one sealed cemetery, and whatever rises out of the ground. Each wave scales to the party; spend your Scrap at the vending machines on guns and perks. Solo is the hardest version: the full wave falls on one survivor, who gets one free rise each wave.');
  assert.match(modeTagline('sitehold'), new RegExp(`first to ${DEFAULT_SCORE_LIMIT.sitehold} points takes the match`), 'the Stronghold tagline states its point limit (CRITIQUE 1.19)');
  assert.match(modeTagline('ffa'), new RegExp(`first to ${DEFAULT_SCORE_LIMIT.ffa} kills`), 'the Deathmatch tagline states its kill limit (CRITIQUE 1.19)');
  assert.match(modeTagline('tdm'), new RegExp(`first side to ${DEFAULT_SCORE_LIMIT.tdm} kills`), 'the Classic tagline states its kill limit (CRITIQUE 1.19)');
  assert.match(modeBrief('ffa'), new RegExp(`first to ${DEFAULT_SCORE_LIMIT.ffa} kills`), 'the Deathmatch brief states its kill limit');
  assert.match(modeBrief('tdm'), new RegExp(`first side to ${DEFAULT_SCORE_LIMIT.tdm} kills`), 'the Classic brief states its kill limit');
  assert.match(modeBrief('sitehold'), new RegExp(`first to ${DEFAULT_SCORE_LIMIT.sitehold} points`), 'the Stronghold brief states its point limit');
  assert.doesNotMatch(modeTagline('zombies'), /do not stop moving/i, 'Graveyard copy states the rules, not a movement slogan');
  assert.doesNotMatch(modeBrief('zombies'), /do not stop moving/i, 'Graveyard copy states the rules, not a movement slogan');
  assert.match(rulesLine('bomb', 3, 20), /10 minute|20 minute/);
  assert.doesNotMatch(rulesLine('tdm', 50, 10), /rounds/);
});

test('outcomeOf derives the local outcome from a MatchResult', () => {
  const tdm = { mode: 'tdm', draw: false, winnerTeam: TEAM.ALPHA, winnerId: 0 };
  assert.equal(outcomeOf(tdm, 1, TEAM.ALPHA), 'victory');
  assert.equal(outcomeOf(tdm, 2, TEAM.BRAVO), 'defeat');
  assert.equal(outcomeOf(tdm, 3, TEAM.NONE), 'defeat');
  assert.equal(outcomeOf({ ...tdm, draw: true }, 1, TEAM.ALPHA), 'draw');
  const ffa = { mode: 'ffa', draw: false, winnerTeam: 0, winnerId: 4 };
  assert.equal(outcomeOf(ffa, 4, 0), 'victory');
  assert.equal(outcomeOf(ffa, 5, 0), 'defeat');
  // Nobody won (everyone left): never a victory for player id 0.
  assert.equal(outcomeOf({ ...ffa, winnerId: 0 }, 0, 0), 'defeat');
  // The modes with sides are won by a side: the player's own team is what counts.
  const bomb = { mode: 'bomb', draw: false, winnerTeam: TEAM.ALPHA, winnerId: 0 };
  assert.equal(outcomeOf(bomb, 4, TEAM.ALPHA), 'victory');
  assert.equal(outcomeOf(bomb, 5, TEAM.BRAVO), 'defeat');
  assert.equal(outcomeOf(null, 1, 1), 'draw');
});

test('reasonLabel and winnerLine', () => {
  assert.equal(reasonLabel('score'), 'Kill limit reached', 'the score is kills (polish 3)');
  assert.equal(reasonLabel('score', 'bomb'), 'Round limit reached', 'the score is the rounds won (6.10)');
  assert.equal(reasonLabel('score', 'sitehold'), 'Point limit reached', 'the score is the points held (6.11)');
  assert.equal(reasonLabel('time'), 'Time expired');
  assert.equal(reasonLabel('forfeit'), 'Opposition withdrew');
  assert.equal(reasonLabel('anything'), 'Match complete');
  const rows = [{ id: 4, name: 'Rook' }, { id: 1, name: 'Vik' }];
  assert.equal(winnerLine({ mode: 'tdm', draw: false, winnerTeam: TEAM.BRAVO, winnerId: 0, rows }), `${TEAM_NAMES[TEAM.BRAVO]} wins the match`);
  assert.equal(winnerLine({ mode: 'ffa', draw: false, winnerTeam: 0, winnerId: 4, rows }), 'Rook takes the match');
  assert.equal(winnerLine({ mode: 'ffa', draw: false, winnerTeam: 0, winnerId: 4, rows }), 'Rook takes the match');
  assert.equal(winnerLine({ mode: 'ffa', draw: false, winnerTeam: 0, winnerId: 9, rows }), 'Match complete');
  // One word for a tie everywhere: the HUD says "Scores tied", so does the Debrief.
  assert.equal(winnerLine({ mode: 'tdm', draw: true, winnerTeam: 0, winnerId: 0, rows }), 'Scores tied at the whistle');
  assert.equal(winnerLine(null), '');
});

test('netStatusView: only an open connection is online', () => {
  const open = netStatusView({ status: 'open', ping: 23.6, available: true });
  assert.deepEqual([open.online, open.tone, open.text, open.detail], [true, 'good', 'Online', '24 ms']);
  const first = netStatusView({ status: 'connecting', attempt: 1, available: true });
  assert.deepEqual([first.online, first.tone, first.text], [false, 'warn', 'Connecting']);
  const again = netStatusView({ status: 'connecting', attempt: 3, available: true });
  assert.deepEqual([again.text, again.detail], ['Reconnecting', 'Attempt 3']);
  assert.equal(netStatusView({ status: 'closed', available: true }).tone, 'danger');
  assert.equal(netStatusView({ status: 'idle', available: true }).online, false);
  // Offline mode and a missing net module are never "online", whatever the status says.
  assert.equal(netStatusView({ status: 'open', offline: true }).online, false);
  assert.equal(netStatusView({ status: 'open', available: false }).online, false);
  assert.ok(netStatusView({ status: 'open', ping: -4, available: true }).detail.startsWith('0'));
});

test('rosterGroups: two teams in TDM, one list in FFA', () => {
  const players = [
    { id: 1, team: TEAM.ALPHA },
    { id: 2, team: TEAM.BRAVO },
    { id: 3, team: TEAM.ALPHA },
  ];
  const tdm = rosterGroups(players, 'tdm');
  assert.deepEqual(tdm.map((g) => [g.team, g.name, g.players.map((p) => p.id)]), [
    [TEAM.ALPHA, TEAM_NAMES[TEAM.ALPHA], [1, 3]],
    [TEAM.BRAVO, TEAM_NAMES[TEAM.BRAVO], [2]],
  ]);
  const ffa = rosterGroups(players, 'ffa');
  assert.equal(ffa.length, 1);
  assert.equal(ffa[0].team, TEAM.NONE);
  assert.equal(ffa[0].players.length, 3);
  assert.notEqual(ffa[0].players, players, 'returns a copy');
});

test('matchHonours: the leader of each column, ties to the higher-placed row, empty columns left out', () => {
  const rows = [
    { id: 1, name: 'Vik', team: 1, kills: 20, assists: 3, headshots: 4, bestStreak: 6 },
    { id: 2, name: 'Rook', team: 2, kills: 20, assists: 9, headshots: 7, bestStreak: 6 },
    { id: 3, name: 'Quill', team: 2, kills: 4, assists: 1, headshots: 0, bestStreak: 2 },
  ];
  const got = matchHonours(rows);
  assert.deepEqual(got.map((a) => [a.key, a.id, a.value]), [
    ['kills', 1, 20],
    ['headshots', 2, 7],
    ['bestStreak', 1, 6],
    ['assists', 2, 9],
  ]);
  assert.equal(got[0].label, 'Most kills');
  assert.equal(got[1].team, 2);
  const quiet = matchHonours([{ id: 1, name: 'Vik', team: 1, kills: 2, assists: 0, headshots: 0, bestStreak: 1 }]);
  assert.deepEqual(quiet.map((a) => a.key), ['kills', 'bestStreak']);
  assert.deepEqual(matchHonours([]), []);
  assert.deepEqual(matchHonours(undefined), []);
});

test('pingBars, ordinal, plural', () => {
  assert.deepEqual([0, -1, 12, 49, 50, 89, 90, 149, 150, 900].map(pingBars), [0, 0, 4, 4, 3, 3, 2, 2, 1, 1]);
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 101, 111].map(ordinal), ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '23rd', '101st', '111th']);
  assert.equal(plural(1, 'bot', 'bots'), '1 bot');
  assert.equal(plural(0, 'bot', 'bots'), '0 bots');
  assert.equal(plural(5, 'player', 'players'), '5 players');
});

test('nextTipIndex never repeats the tip just shown and stays in range', () => {
  for (const r of [0, 0.2, 0.5, 0.999999]) {
    for (let last = -1; last < 6; last++) {
      const i = nextTipIndex(6, last, () => r);
      assert.ok(i >= 0 && i < 6, `index ${i} out of range`);
      assert.notEqual(i, last);
    }
  }
  assert.equal(nextTipIndex(1, 0, () => 0.7), 0);
  assert.equal(nextTipIndex(0, -1, () => 0.7), 0);
  // A generator that returns exactly 1 must not index past the end.
  assert.equal(nextTipIndex(4, -1, () => 1), 0);
});

test('weaponSpecs and equipmentSpecs describe every catalogue entry with finite numbers', () => {
  for (const id of WEAPON_IDS) {
    const specs = weaponSpecs(WEAPONS[id]);
    assert.equal(specs.length, 6, id);
    for (const [label, value] of specs) {
      assert.ok(label && value, `${id}: empty spec`);
      assert.doesNotMatch(value, /NaN|undefined|Infinity/, `${id} ${label}: ${value}`);
    }
    assert.ok(OPTIC_NAMES[WEAPONS[id].optic], `${id}: optic "${WEAPONS[id].optic}" has no display name`);
    for (const key of ['damage', 'range', 'fireRate', 'mobility', 'control']) {
      const v = WEAPONS[id].ui[key];
      assert.ok(v >= 0 && v <= 100, `${id}.ui.${key} = ${v} does not fit a 0..100 stat bar`);
    }
  }
  assert.match(weaponSpecs(WEAPONS.hammer).find(([l]) => l === 'Reload')[1], /shell/);
  assert.match(weaponSpecs(WEAPONS.hammer).find(([l]) => l === 'Damage')[1], / x /);
  for (const id of [...TACTICAL_IDS, LETHAL_ID]) {
    for (const [label, value] of equipmentSpecs(EQUIPMENT[id])) {
      assert.ok(label && value, `${id}: empty spec`);
      assert.doesNotMatch(value, /NaN|undefined|Infinity/, `${id} ${label}: ${value}`);
    }
  }
  assert.ok(equipmentSpecs(EQUIPMENT.smoke).some(([l]) => l === 'Duration'));
  assert.ok(equipmentSpecs(EQUIPMENT.flash).some(([l]) => l === 'Blind time'));
});

test('equipmentNotes: sentences for both tactical grenades, quoting the catalogue numbers', () => {
  const flash = equipmentNotes(EQUIPMENT.flash);
  const smoke = equipmentNotes(EQUIPMENT.smoke);
  for (const lines of [flash, smoke]) {
    assert.ok(lines.length >= 2);
    for (const line of lines) {
      assert.match(line, /[.]$/);
      assert.doesNotMatch(line, /NaN|undefined|Infinity/);
    }
  }
  assert.ok(flash[0].includes(`${EQUIPMENT.flash.fullRadius} m`) && flash[0].includes(`${EQUIPMENT.flash.radius} m`));
  assert.ok(flash[1].includes(EQUIPMENT.flash.maxDuration.toFixed(1)));
  assert.ok(smoke[0].includes(EQUIPMENT.smoke.growTime.toFixed(1)) && smoke[0].includes(EQUIPMENT.smoke.fadeTime.toFixed(1)));
  // Every tactical choice has notes; the lethal has its own line in the footer instead.
  for (const id of TACTICAL_IDS) assert.ok(equipmentNotes(EQUIPMENT[id]).length > 0, `${id} has no notes`);
  assert.deepEqual(equipmentNotes(EQUIPMENT[LETHAL_ID]), []);
});

test('copy: tips are real sentences that agree with the catalogue, every setting has a note', () => {
  assert.ok(TIPS.length >= 12, 'enough tips to rotate through a long load');
  assert.equal(new Set(TIPS).size, TIPS.length, 'no duplicate tips');
  for (const tip of TIPS) {
    assert.ok(tip.length >= 30 && tip.length <= 80, `a tip is one short line (at most 80 characters): ${tip.length}: ${tip}`);
    assert.match(tip, /[.]$/, `tip must end a sentence: ${tip}`);
    assert.doesNotMatch(tip, /TODO|lorem|placeholder/i);
  }
  // Numbers the tips quote come from shared/, so a balance change shows up here.
  const fuse = TIPS.find((t) => /fuse/.test(t));
  assert.ok(fuse && fuse.includes(String(EQUIPMENT.frag.fuse)), `the frag fuse tip must quote ${EQUIPMENT.frag.fuse} s`);
  // Polish 1: "a kill to the head is worth 25 extra points" beside "first to 50 kills" read as a
  // contradiction. The bonus is to the scoreboard's score; the match counts kills (or confirms), and a
  // headshot kill is still one kill. No tip says "points", and none speaks of rounds (there are none).
  const headshot = TIPS.find((t) => /headshot kill adds/i.test(t));
  assert.ok(headshot && headshot.includes(String(SCORE.HEADSHOT)), `the headshot tip must quote ${SCORE.HEADSHOT}`);
  assert.match(headshot, /score/i, 'the bonus is score');
  assert.match(headshot, /not to the kill count/, 'and says the kill count is untouched');
  const assist = TIPS.find((t) => /^Assists count/.test(t));
  assert.ok(assist && assist.includes(String(SCORE.ASSIST)), `the assist tip must quote ${SCORE.ASSIST}`);
  assert.ok(assist.includes(String(ASSIST_MIN_DAMAGE)), `and the ${ASSIST_MIN_DAMAGE} damage it takes`);
  assert.doesNotMatch(assist, /teammate/, 'a free-for-all has assists too: whoever finishes the kill');
  for (const tip of TIPS) {
    assert.doesNotMatch(tip, /\b(Q|E|G|C|L|Tab|Space)\b/, `tips show on every device: no keyboard key name: ${tip}`);
    assert.doesNotMatch(tip, /\bpoints?\b/i, `score, not points (the match counts kills): ${tip}`);
    assert.doesNotMatch(tip, /before the round|round (starts|begins)/i, `team deathmatch has no rounds: ${tip}`);
  }
  const loadout = TIPS.find((t) => /loadout/i.test(t));
  assert.match(loadout, /while dead, before the match, or just after you spawn/, 'when L opens the loadout (the HUD\'s rule, the spawn swap window included)');
  for (const key of ['sensitivity', 'adsSensitivity', 'invertY', 'adsToggle', 'crouchToggle', 'fov', 'quality', 'showFps', 'showPing', 'hudSize', 'volMaster', 'volEffects', 'volAmbience', 'volMusic', 'volUi', 'muted', 'soundCheck',
    'crosshairPreview', 'crosshairStyle', 'crosshairColor', 'crosshairSize', 'crosshairThickness', 'crosshairGap', 'crosshairDynamic', 'crosshairOutline',
    'crosshairOutlineOpacity', 'crosshairDot', 'crosshairDotSize', 'crosshairOpacity', 'crosshairHitColor', 'crosshairCode', 'scopeSurround']) {
    assert.ok(SETTING_NOTES[key] && SETTING_NOTES[key].length > 10, `setting "${key}" has no explanatory note`);
  }
  // Where HUD size lives (Settings > HUD, Small / Medium / Large) is pinned by tests/uishell-settings-model.test.js.
  // CONTRACT 9.12: the quality control says what only applies at the next map load.
  assert.match(SETTING_NOTES.quality, /next map load/);
  assert.match(CALLSIGN_HELP, /2 to 16/);
});

// ------------------------------------------------------------ progression ---

const DAY = 24 * 3600 * 1000;
const HOUR = 3600 * 1000;

test('badgeTier: 1→0, 9→0, 10→1, 99→9, 100→10', () => {
  assert.deepEqual([1, 9, 10, 19, 20, 99, 100].map(badgeTier), [0, 0, 1, 1, 2, 9, 10]);
  assert.equal(badgeTier(0), 0);
  assert.equal(badgeTier(NaN), 0);
});

test('formatXp: thousands separated', () => {
  assert.deepEqual([0, 950, 1200, 25400, 1234567].map(formatXp), ['0', '950', '1,200', '25,400', '1,234,567']);
});

test('timeLeftLabel: 2d 4h, 5h 12m, 12m, now', () => {
  assert.equal(timeLeftLabel(2 * DAY + 4 * HOUR + 30 * 60000), '2d 4h');
  assert.equal(timeLeftLabel(5 * HOUR + 12 * 60000 + 5000), '5h 12m');
  assert.equal(timeLeftLabel(12 * 60000 + 1000), '12m');
  assert.equal(timeLeftLabel(20000), '1m', 'under a minute rounds up: it is not over yet');
  assert.equal(timeLeftLabel(0), 'now');
  assert.equal(timeLeftLabel(-5), 'now');
});

test('shareLinks: encodes text and url for wa.me and x.com', () => {
  const links = shareLinks('https://play.example/r/K7M2QX', 'Play it with me: free & fast');
  assert.equal(links.whatsapp, 'https://wa.me/?text=Play%20it%20with%20me%3A%20free%20%26%20fast%20https%3A%2F%2Fplay.example%2Fr%2FK7M2QX');
  assert.equal(links.x, 'https://x.com/intent/post?text=Play%20it%20with%20me%3A%20free%20%26%20fast&url=https%3A%2F%2Fplay.example%2Fr%2FK7M2QX');
});

test('defaultCallsign: Operator-NNNN, always sanitizeName-valid and ≤ NAME_MAX', () => {
  for (const r of [0, 0.0412, 0.5, 0.99999]) {
    const name = defaultCallsign(() => r);
    assert.match(name, /^Operator-\d{4}$/);
    assert.equal(sanitizeName(name), name);
    assert.ok(name.length <= NAME_MAX);
  }
  assert.equal(defaultCallsign(() => 0.0412), 'Operator-0412');
});

test('careerRows: zero shots shows a dash; win % and accuracy one decimal', () => {
  const stats = { matches: 30, wins: 12, kills: 211, deaths: 150, assists: 40, headshots: 45, shots: 3000, hits: 943, favWeapon: 'kr7' };
  assert.deepEqual(careerRows(stats), [
    ['Matches', '30'],
    ['Wins', '12 (40%)'],
    ['K/D', '1.41'],
    ['Accuracy', '31.4%'],
    ['Headshots', '45 (21.3%)'],
    ['Favourite weapon', WEAPONS.kr7.name],
  ]);
  const fresh = careerRows({ matches: 0, wins: 0, kills: 0, deaths: 0, assists: 0, headshots: 0, shots: 0, hits: 0, favWeapon: '' });
  assert.deepEqual(fresh, [['Matches', '0'], ['Wins', '0'], ['K/D', '0.00'], ['Accuracy', '—'], ['Headshots', '0'], ['Favourite weapon', '—']]);
  assert.equal(careerRows({ ...stats, wins: 7, matches: 12 })[1][1], '7 (58.3%)');
});

test('unlockState: a level-6 guest holds sand (held), a level-6 account owns it, equipped wins, level 7 items are locked', () => {
  const equipped = { camo: 'stock', card: 'card_basic', title: '' };
  const guest = { kind: 'guest', level: 6, owned: [], equipped };
  const owned = ['stock', 'sand', 'olive', 'card_basic', 'card_grid', 't_recruit', 't_rifleman', 't_operator', 'slot_2'];
  const account = { kind: 'account', level: 6, owned, equipped: { ...equipped, camo: 'olive' } };
  assert.equal(unlockState('sand', guest), 'held');
  assert.equal(unlockState('olive', guest), 'held', 'its own level counts');
  assert.equal(unlockState('stock', guest), 'equipped');
  assert.equal(unlockState('sand', account), 'owned');
  assert.equal(unlockState('olive', account), 'equipped', 'equipped wins over owned');
  assert.equal(unlockState('t_pointman', account), 'locked', 'level 7');
  assert.equal(unlockState('t_pointman', guest), 'locked');
  assert.equal(unlockState('nope', account), 'locked');
  assert.equal(unlockState('sand', null), 'locked');
});

test('homeView: a guest with google set gets the signin banner; google "" gives no banner (a quiet guest line); an account and an offline page get none; no profile means no strip; support follows config.support; an empty callsign needs a name', () => {
  const config = { google: 'id.apps.googleusercontent.com', dev: false, support: 'https://buymeacoffee.com/x' };
  const daily = { id: 'd_kills', period: 'daily', label: 'Get 25 kills', progress: 3, target: 25, xp: 600, done: false, endsAt: 0 };
  const guest = { kind: 'guest', challenges: [daily] };
  const account = { kind: 'account', challenges: [daily] };
  assert.deepEqual(homeView({ profile: guest, config, status: 'guest', callsign: 'Vik' }), { strip: true, banner: 'signin', guestLine: false, support: true, needsName: false });
  assert.equal(homeView({ profile: guest, config: { ...config, google: '' }, status: 'guest', callsign: 'Vik' }).banner, null);
  assert.equal(homeView({ profile: account, config, status: 'account', callsign: 'Vik' }).banner, null, 'an account is signed in already');
  assert.equal(homeView({ profile: guest, config, status: 'account', callsign: 'Vik' }).banner, null, 'signed in, the new profile not here yet');
  assert.deepEqual(homeView({ profile: null, config: null, status: 'offline', callsign: 'Vik' }), { strip: false, banner: null, guestLine: false, support: false, needsName: false }, 'offline / connecting');
  assert.equal(homeView({ profile: null, config, status: 'guest', callsign: 'Vik' }).strip, false, 'no profile, no strip');
  assert.equal(homeView({ profile: { kind: 'guest', challenges: [] }, config, status: 'guest', callsign: 'Vik' }).strip, false, 'no daily challenge');
  assert.equal(homeView({ profile: guest, config: { ...config, support: '' }, status: 'guest', callsign: 'Vik' }).support, false);
  assert.equal(homeView({ profile: guest, config, status: 'guest', callsign: '' }).needsName, true);
  assert.equal(homeView({ profile: guest, config, status: 'guest', callsign: ' x ' }).needsName, true, 'too short to be a callsign');
});

test('inviteView: an account shares origin + its path, a guest the game itself; the text names GAME_NAME; nothing about rewards', () => {
  const v = inviteView({ code: 'K7M2QX', path: '/r/K7M2QX' }, 'https://play.example');
  assert.deepEqual(v, { url: 'https://play.example/r/K7M2QX', text: `Play ${GAME_NAME} with me: free in the browser` });
  assert.deepEqual(inviteView(null, 'https://play.example'), { url: 'https://play.example/', text: v.text });
});

test('readySummary: counts humans other than the host; bots never count; nobody else is ""', () => {
  const p = (id, { bot = false, ready = false } = {}) => ({ id, isBot: bot, ready });
  assert.equal(readySummary([p(1), p(2, { ready: true }), p(3), p(4, { ready: true }), p(5, { bot: true, ready: true })], 1), '2 of 3 players ready');
  assert.equal(readySummary([p(1, { ready: true }), p(2, { ready: true })], 1), '1 of 1 player ready', 'the host never counts');
  assert.equal(readySummary([p(1), p(2, { bot: true }), p(3, { bot: true })], 1), '', 'only bots besides the host');
  assert.equal(readySummary([p(1)], 1), '');
  assert.equal(readySummary([], 1), '');
});

test('slotStates: account level 4 → open, locked Level 5, locked Level 15; account level 16 → three open; a guest opens its slots by its level as an account does (the server says loadoutSlots)', () => {
  assert.deepEqual(slotStates({ kind: 'account', level: 4, loadoutSlots: 1 }), [
    { state: 'open', note: '' },
    { state: 'locked', note: 'Level 5' },
    { state: 'locked', note: 'Level 15' },
  ]);
  assert.deepEqual(slotStates({ kind: 'account', level: 16, loadoutSlots: 3 }).map((s) => s.state), ['open', 'open', 'open']);
  assert.deepEqual(slotStates({ kind: 'guest', level: 6, loadoutSlots: 2 }), [
    { state: 'open', note: '' },
    { state: 'open', note: '' },
    { state: 'locked', note: 'Level 15' },
  ]);
  assert.deepEqual(slotStates({ kind: 'guest', level: 16, loadoutSlots: 3 }).map((s) => s.state), ['open', 'open', 'open']);
  assert.deepEqual(slotStates(null).map((s) => s.state), ['open', 'locked', 'locked'], 'no profile yet');
});

test('slotStates: nothing sends a guest to sign in for a slot; with no Google sign-in a shut slot reads "Unlocks at level N"', () => {
  const guest = { kind: 'guest', level: 6, loadoutSlots: 2 };
  assert.deepEqual(slotStates(guest, { google: '' }), [
    { state: 'open', note: '' },
    { state: 'open', note: '' },
    { state: 'locked', note: 'Unlocks at level 15' },
  ]);
  assert.deepEqual(slotStates(guest, { google: 'g' }).map((s) => s.state), ['open', 'open', 'locked']);
  for (const config of [{ google: '' }, { google: 'g' }, null]) assert.equal(JSON.stringify(slotStates({ kind: 'guest', level: 3, loadoutSlots: 1 }, config)).includes('Sign in'), false);
});

test('slotSaver: changes in a burst save once (the last), a slot switch or a flush saves the pending one at once, nothing pending saves nothing', () => {
  const t = { list: [], next: 1 };
  const timers = {
    setTimeout(fn, ms) {
      const id = t.next++;
      t.list.push({ id, ms, fn });
      return id;
    },
    clearTimeout(id) {
      t.list = t.list.filter((x) => x.id !== id);
    },
  };
  const run = () => {
    const due = t.list.splice(0);
    for (const x of due) x.fn();
  };
  const saved = [];
  const saver = slotSaver((slot, loadout) => saved.push([slot, loadout.primary]), { wait: 1200, timers });
  saver.change(1, { primary: 'kr7' });
  saver.change(1, { primary: 'vesper' });
  saver.change(1, { primary: 'longbow' });
  assert.deepEqual(saved, [], 'nothing yet: the account write budget is 6 per 3 s');
  assert.equal(t.list.length, 1);
  assert.equal(t.list[0].ms, 1200);
  run();
  assert.deepEqual(saved, [[1, 'longbow']], 'one save, the last loadout');
  saver.change(1, { primary: 'hammer' });
  saver.flush();
  assert.deepEqual(saved.at(-1), [1, 'hammer'], 'flush (slot switch, panel closed) saves at once');
  assert.equal(t.list.length, 0, 'and cancels the timer');
  saver.flush();
  run();
  assert.equal(saved.length, 2, 'nothing pending: nothing saved');
  saver.change(2, { primary: 'kr7' });
  saver.change(0, { primary: 'p9' });
  assert.deepEqual(saved.at(-1), [2, 'kr7'], 'a change for another slot first saves the pending one');
  run();
  assert.deepEqual(saved.at(-1), [0, 'p9']);
});

// I2: which loadout slot an account edits, and when a change may be saved into it.
const KIT_A = { primary: 'kr7', secondary: 'p9', tactical: 'flash' };
const KIT_B = { primary: 'longbow', secondary: 'p9', tactical: 'smoke' };
const KIT_C = { primary: 'kr7', secondary: 'p9', tactical: 'smoke' };
const acct = (loadouts, o = {}) => ({ kind: 'account', name: 'Vik', level: 20, loadoutSlots: 3, loadouts, ...o });

test('slot model (I2): reload with slot 2 in use, then edit: the edit goes into slot 2, never over slot 1', () => {
  const slots = createSlotModel();
  const profile = acct([KIT_A, KIT_B]);
  assert.equal(slots.shouldSave(profile, KIT_C), false, 'nothing is saved before the slot is known');
  // The browser kept slot 2's kit as the loadout in use.
  assert.equal(slots.sync(profile, KIT_B), null, 'the kit in use is slot 2: nothing to apply');
  assert.equal(slots.index, 1);
  assert.equal(slots.shouldSave(profile, KIT_C), true, 'the edit saves into slot 2');
});

test('slot model (I2): a fresh browser puts the server slot 1 in use instead of its local kit; an empty server slot takes the kit in use; identical slots pick the first', () => {
  const fresh = createSlotModel();
  assert.deepEqual(fresh.sync(acct([KIT_A]), KIT_C), KIT_A, 'the server wins');
  assert.equal(fresh.index, 0);
  const empty = createSlotModel();
  assert.equal(empty.sync(acct([]), KIT_C), null, 'nothing saved yet: the local kit stays');
  assert.equal(empty.shouldSave(acct([]), KIT_B), true, 'and the first edit makes slot 1');
  const twins = createSlotModel();
  assert.equal(twins.sync(acct([KIT_B, KIT_B]), KIT_B), null);
  assert.equal(twins.index, 0, 'deterministic: the first matching slot');
});

test('slot model (I2): later PROFILE echoes never re-apply (an edit is waiting in the debounce); a guest keeps its slots on the server as an account does; a guest who signs in is synced again, as the account', () => {
  const slots = createSlotModel();
  const profile = acct([KIT_A]);
  slots.sync(profile, KIT_A);
  assert.equal(slots.sync(acct([KIT_A]), KIT_C), null, 'the echo after an equip: KIT_C (unsaved) stays');
  assert.equal(slots.sync(acct([KIT_A], { name: 'Viktor' }), KIT_C), null, 'a rename is not a new account: no re-sync');
  const guest = { kind: 'guest', name: 'Vik', level: 6, loadoutSlots: 2, loadouts: [] };
  const g = createSlotModel();
  assert.equal(g.sync(guest, KIT_C), null, 'nothing saved yet: the kit of this browser stays');
  assert.equal(g.shouldSave(guest, KIT_B), true, 'a guest change is kept on its row');
  assert.deepEqual(g.pick(1, guest), { apply: LOADOUT_SLOT_DEFAULTS[1] }, 'its second slot opens at level 5, with its default');
  assert.equal(g.shouldSave({ ...guest, degraded: true }, KIT_B), false, 'nothing can be saved for a degraded profile');
  assert.deepEqual(g.sync(acct([KIT_A]), KIT_C), KIT_A, 'signed in: the account is synced now, from its slot 1');
  assert.equal(g.index, 0);
  assert.equal(g.shouldSave(acct([KIT_A]), KIT_B), true);
});

test('slot model (I2): a slot tab applies its saved kit (an empty one its default: 2 CQB, 3 Recon); a closed slot or the same one is refused; a change equal to the saved copy is not a save', () => {
  const slots = createSlotModel();
  const profile = acct([KIT_A, KIT_B]);
  slots.sync(profile, KIT_A);
  assert.deepEqual(slots.pick(1, profile), { apply: KIT_B });
  assert.equal(slots.index, 1);
  assert.equal(slots.pick(1, profile), null, 'already there');
  assert.deepEqual(slots.pick(2, profile), { apply: LOADOUT_SLOT_DEFAULTS[2] }, 'an empty slot: its default (Recon) goes in use, and is then saved into it');
  assert.equal(slots.shouldSave(profile, LOADOUT_SLOT_DEFAULTS[2]), true);
  assert.equal(slots.pick(2, acct([KIT_A, KIT_B], { loadoutSlots: 2 })), null, 'not open at this level');
  slots.pick(0, profile);
  assert.equal(slots.shouldSave(profile, KIT_A), false, 'the saved copy already');
  assert.equal(slots.shouldSave(profile, KIT_C), true);
});

test('slotSaver.drop: a change back to the saved copy drops the pending save of that slot only', () => {
  const saves = [];
  const timers = { setTimeout: () => 1, clearTimeout: () => {} };
  const saver = slotSaver((slot, loadout) => saves.push([slot, loadout]), { timers });
  saver.change(1, KIT_B);
  saver.drop(0);
  saver.flush();
  assert.deepEqual(saves, [[1, KIT_B]], 'another slot: kept');
  saver.change(1, KIT_C);
  saver.drop(1);
  saver.flush();
  assert.deepEqual(saves, [[1, KIT_B]], 'dropped');
});

test('nextUnlock (B6): the first unlock past the level the XP reaches, and the XP still to go, from the shared table; a camo first among ties; null at the top', () => {
  const n = nextUnlock(totalXpFor(14) + 100);
  assert.equal(n.unlock.id, 'slot_3');
  assert.equal(n.level, 15);
  assert.equal(n.levels, 1);
  assert.equal(n.xp, totalXpFor(15) - totalXpFor(14) - 100);
  assert.equal(n.label, 'Loadout slot 3');
  assert.equal(nextUnlockLine(n), `Loadout slot 3 · ${formatXp(n.xp)} XP`);
  const c = nextUnlock(totalXpFor(17));
  assert.equal(c.unlock.id, 'crimson');
  assert.equal(c.label, 'Crimson camo', 'the loadout’s word for it (firstrun-2: camo, never the jargon "finish")');
  assert.equal(c.levels, 1);
  // Level 100 holds a camo, a title and a badge: the camo is the picture worth chasing.
  assert.equal(nextUnlock(totalXpFor(99)).unlock.id, 'apex');
  // Level 5 holds a title and loadout slot 2: the slot first.
  assert.equal(nextUnlock(totalXpFor(4)).unlock.id, 'slot_2');
  // Level 10 holds a title and a badge: the title before the badge.
  assert.equal(nextUnlock(totalXpFor(9)).label, 'Breacher title');
  assert.equal(nextUnlock(totalXpFor(LEVEL_MAX)), null, 'nothing left');
  assert.equal(nextUnlock(-50).level, 2, 'below zero reads as level 1');
});

test('held respawn (CONTRACT 9.12): the board closed while dead closes every panel (back to the death card, never the Pause); a real respawn closes them all too', async () => {
  const { closeScope, closesOnSpawn } = await import('../client/src/ui/shell/model.js');
  assert.equal(closeScope('loadout', { inMatch: true, dead: true }), 'all');
  assert.equal(closeScope('loadout', { inMatch: true, dead: false }), 'top', 'alive (the Pause): back to the Pause');
  assert.equal(closeScope('loadout', { inMatch: false, dead: true }), 'top', 'Home');
  assert.equal(closeScope('settings', { inMatch: true, dead: true }), 'top');
  assert.equal(closesOnSpawn(['pause', 'loadout'], { inMatch: true, afterDeath: true }), true, 'never alive behind the board');
  assert.equal(closesOnSpawn(['loadout'], { inMatch: true, afterDeath: false }), false, 'a pre-round re-equip (no death) leaves it');
  assert.equal(closesOnSpawn(['pause'], { inMatch: true, afterDeath: true }), false, 'the Pause alone is the player\u2019s own');
  assert.equal(closesOnSpawn(['loadout'], { inMatch: false, afterDeath: true }), false);
});

test('the board opened in the pre-round (L) closes when the round goes live: a player is never alive, frozen and blind behind it', async () => {
  const { closesOnLive } = await import('../client/src/ui/shell/model.js');
  assert.equal(closesOnLive('preround', 'live', ['loadout']), true);
  assert.equal(closesOnLive('preround', 'live', ['pause', 'loadout']), true, 'the Pause it came from closes with it');
  assert.equal(closesOnLive('preround', 'live', ['pause']), false, 'the Pause alone is the player’s own');
  assert.equal(closesOnLive('live', 'live', ['loadout']), false);
  assert.equal(closesOnLive('lobby', 'preround', ['loadout']), false);
  assert.equal(closesOnLive('preround', 'postmatch', ['loadout']), false, 'leaving the match closes every panel anyway');
});
