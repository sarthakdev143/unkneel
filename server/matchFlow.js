// The phase machine of a match (CONTRACT 6.3 step 2): loading -> pre-round ->
// live -> post, with the announcements, the end conditions (score, time,
// forfeit) and the idle kick that hang off it. POST is final: the match is not
// stepped again (the room keeps its result for the summary, Room.onMatchFinished).

import { PHASE, ANNOUNCE, PREROUND_MS, ROUND_MS, TEAM, TICK_RATE } from '../shared/constants.js';
import { S2C } from '../shared/protocol.js';
import { samplePresence } from './matchReport.js';
import { spawnPlayer } from './matchPlayers.js';
import { aliveMsOf, weaponRows } from './matchStats.js';
import { bountyOnEnd } from './bounty.js';
import { hasEconomy } from '../shared/economy.js';
import { payRound, openBuyPhase, buyBotKit, sendLedgers } from './economy.js';

/** A human whose input has not changed for this long while the round is live is removed. */
export const IDLE_KICK_MS = 180000;
/** That human is warned (`idleWarning`, once per idle spell) this long before the kick. */
export const IDLE_WARN_MS = 15000;
/** Lead announcements are at least this far apart. */
export const LEAD_ANNOUNCE_GAP_MS = 5000;
/** NEAR_VICTORY fires at this fraction of the score limit. */
export const NEAR_VICTORY_FRACTION = 0.9;
/**
 * The number the near-victory line waits for: the fraction of the limit, but never the limit itself -
 * a side one round short of winning the match is the one to be told (with the limit in rounds, 3 to 9,
 * ninety per cent of it rounds up to the limit and the line would never fire).
 */
export function nearVictoryAt(limit) {
  return Math.max(1, Math.min(limit - 1, Math.ceil(limit * NEAR_VICTORY_FRACTION)));
}
/** A side left without opponents wins by forfeit after this long. */
export const FORFEIT_GRACE_MS = 15000;
/**
 * The pre-round of a fresh Quick Play room's first match when the player who opened it is its only
 * human (CONTRACT 6.3): nobody else is loading, so the round goes live sooner (load to gameplay, what
 * CrazyGames measures). Counted from that player's load, so they always get all of it.
 */
export const QUICK_PREROUND_MS = 2000;
/**
 * How long a fresh Quick Play room's first match (not a guided one) waits in LOADING for its opener while they
 * are its only human (CONTRACT 6.3, load-3): a returning CrazyGames player's Quick Play goes out during their
 * page's boot (7.1 step 4), 8-11 s before they load on a slow laptop, where LOAD_WAIT_MS would start the round
 * without them. A second human seated meanwhile brings LOAD_WAIT_MS back, for good: nobody else waits this long.
 */
export const QUICK_LOAD_WAIT_MS = 20000;
/** Roster checks (idle, forfeit) run once a second, not every tick. */
const HOUSEKEEPING_TICKS = TICK_RATE;

/** Per-match bookkeeping of the flow. */
export function createFlowState() {
  return {
    minuteWarned: false,
    /** Lead as last announced: 0 level, else the leading team. */
    leader: 0,
    lastLeadAt: -Infinity,
    /** Bit per team that already had its NEAR_VICTORY. */
    nearMask: 0,
    hadOpposition: false,
    aloneSince: 0,
  };
}

/**
 * How long this match's pre-round lasts, decided as it begins: QUICK_PREROUND_MS for a fresh Quick
 * Play room's first match with one human in it who has loaded, PREROUND_MS otherwise (a second human
 * in it, an opener still loading when the load wait ran out, a private room, a room's next match).
 * @param {import('./match.js').Match} match
 */
export function preroundMs(match) {
  if (!match.quickStart) return PREROUND_MS;
  let humans = 0;
  let loaded = 0;
  for (const p of match.players.values()) {
    if (p.room.isBot) continue;
    humans++;
    if (p.loaded) loaded++;
  }
  // The opener must be in: a pre-round begun by the load wait without them keeps its full length.
  return humans === 1 && loaded === 1 ? QUICK_PREROUND_MS : PREROUND_MS;
}

/**
 * The round that has just ended is scored, and the break begins (6.8): the match goes back to its
 * pre-round, its clock is re-armed and everyone is back in the world, full - the round's dead do
 * not wait for a respawn, they are on their feet again for the next round. The score a side holds
 * is the rounds it has won, and the round's own score starts from nothing.
 * @param {import('./match.js').Match} match @param {{team: number, id: number, draw: boolean}} winner
 */
function endRound(match, winner) {
  if (!winner.draw) {
    if (winner.team) match.teamScores[winner.team - 1] += 1;
    if (winner.id) {
      const p = match.players.get(winner.id);
      if (p) p.roundsWon += 1;
    }
  }
  // A mode without teams keeps the leader's score in the one number the header shows.
  match.mode.onRosterChange?.(match);
  // The board's rows changed (a player took a round), so the scores travel with the next frame.
  match.scoresDirty = true;
  // The economy (6.9): the round's pay, while the round's own score still holds the round's kills.
  if (hasEconomy(match.mode.id)) payRound(match, winner);
  // The round's number goes up when the next round opens, not here: the number on the wire is the
  // round in play, and the round that has just ended is still the one that was fought (6.8).
  match.phase = PHASE.PREROUND;
  match.phaseEndsAt = match.time + PREROUND_MS;
  for (const p of match.players.values()) p.roundScore = 0;
  announce(match, ANNOUNCE.ROUND_WON, winner.team, winner.id);
  // The break's pre-round is the buy phase (6.9): what was paid for the kit is forgotten, and every
  // player is told the balance it carries into the next round.
  if (hasEconomy(match.mode.id)) {
    openBuyPhase(match);
    sendLedgers(match);
  }
}

/**
 * The break opens: everyone is back in the world, full (6.8) - the round's dead do not wait for a
 * respawn, they are on their feet for the next round. It is not called when the round that was just
 * scored won the match: there is no break then, and nobody is brought back for a match that is over.
 * @param {import('./match.js').Match} match
 */
function beginBreak(match) {
  // The bots buy at the break (6.9), before they are put back in the world: the kit a bot bought is
  // the kit it carries into the next round.
  if (hasEconomy(match.mode.id)) {
    const round = match.round + 1;
    for (const p of match.players.values()) if (p.room.isBot) buyBotKit(p, round);
  }
  for (const p of match.players.values()) {
    if (!p.hasEntity) continue;
    p.eliminated = false;
    spawnPlayer(match, p);
  }
  clearRoundLeftovers(match);
}

/**
 * The ammo boxes and the dog tags the round that has just ended left on the ground go with it:
 * the break is a clean floor, and the next round starts with the kit everybody was given. A
 * leftover box would be a free magazine and a leftover tag a free confirm, handed to whoever
 * walked over it first. The client is told about each one, so the world does not keep what is no
 * longer there. A round that won the match has no break: its ground stays as it lies for the end
 * screen (the post-match countdown leaves the ground as it lies).
 * @param {import('./match.js').Match} match
 */
function clearRoundLeftovers(match) {
  if (match.ammoDrops) {
    for (const box of match.ammoDrops) match.emit({ type: 'ammoend', id: box.id });
    match.ammoDrops.length = 0;
  }
  if (match.tags) {
    for (const tag of match.tags) match.emit({ type: 'tagend', id: tag.id });
    match.tags.length = 0;
  }
}

/**
 * A human just loaded during the pre-round (Match.onLoaded): when that makes it a short one (the
 * opener of a fresh Quick Play room, alone, who missed the load wait), it restarts at QUICK_PREROUND_MS
 * from now, shorter or longer than what was left: the opener always gets the whole short pre-round
 * (firstrun-1: one who loaded late in it had 1.2-1.5 s), and the room is held QUICK_LOAD_WAIT_MS +
 * PREROUND_MS + QUICK_PREROUND_MS at most (a load after the pre-round ends joins the match live).
 * @param {import('./match.js').Match} match
 */
export function preroundOnLoad(match) {
  if (match.phase !== PHASE.PREROUND || preroundMs(match) !== QUICK_PREROUND_MS) return;
  match.phaseEndsAt = match.time + QUICK_PREROUND_MS;
}

function announce(match, code, team, id) {
  match.emit({ type: 'announce', code, team, id });
}

/** Final scoreboard: self-contained rows, so it survives players leaving during the end screen. */
function buildResult(match, reason, draw, winnerTeam, winnerId) {
  const rows = [];
  for (const p of match.players.values()) {
    rows.push({
      id: p.id, name: p.room.name, team: p.room.team, isBot: !!p.room.isBot, kills: p.score.kills, deaths: p.score.deaths,
      assists: p.score.assists, score: match.mode.scoreOf ? match.mode.scoreOf(p) : p.score.score, headshots: p.headshots, bestStreak: p.bestStreak,
      // The server's own count (6.7 accuracy): what the Debrief recap says of the player's aim.
      shots: p.shots, hits: p.shotsHit,
      // RISE: the rises earned and the downed enemies finished by hand (0 in every other mode).
      rises: p.rises, finishes: p.finishes,
      // Kill Confirmed: the dog tags this player took and the ones they denied for a teammate (0 in
      // every other mode). The board's C column reads them, and a team's total is their sum (the owner,
      // 2026-12-08: against a server that sent neither, the column read 0 under a real total).
      confirms: p.confirms || 0, denies: p.denies || 0,
      // The match report (PROTOCOL 16): damage, time alive, RISE's downs, drops and bleed-outs, the weapons used.
      damage: p.damage, damageTaken: p.damageTaken, aliveMs: Math.round(aliveMsOf(match, p)),
      downs: p.downs, drops: p.drops, bleedOuts: p.bleedOuts, weapons: weaponRows(p),
      // Medals (PROTOCOL 19): each medal and streak step id earned, with its count (the medal reel, 9.12).
      medals: { ...p.medals },
    });
  }
  rows.sort((a, b) => b.score - a.score || b.kills - a.kills || a.deaths - b.deaths || a.id - b.id);
  return {
    matchId: match.matchId,
    mode: match.mode.id,
    mapId: match.mapDef.id,
    reason,
    draw,
    winnerTeam,
    winnerId,
    teamScores: [match.teamScores[0], match.teamScores[1]],
    rows,
    mvpId: rows.length > 0 && rows[0].score > 0 ? rows[0].id : 0,
    durationMs: Math.max(0, Math.round(match.time - match.liveStartedAt)),
  };
}

function enterPost(match, reason, draw, winnerTeam, winnerId) {
  match.result = buildResult(match, reason, draw, winnerTeam, winnerId);
  // MOST WANTED: the bounty clears with the match (6.4 "Bounty"), unpaid; the result above is already final.
  bountyOnEnd(match);
  match.phase = PHASE.POST;
  // Open ended: the summary lasts until each player chooses (Room.onMatchFinished).
  match.phaseEndsAt = 0;
  const r = match.result;
  const outcome = r.draw ? 'draw' : r.winnerTeam ? `${r.winnerTeam === TEAM.ALPHA ? 'ALPHA' : 'BRAVO'} wins` : `player ${r.winnerId} wins`;
  match.room?.log?.(`match #${match.matchId} over by ${reason}: ${outcome} ${r.teamScores[0]}-${r.teamScores[1]} after ${Math.round(r.durationMs / 1000)} s`);
}

/** LEAD_TAKEN / LEAD_LOST / TIED for team modes, at most one per LEAD_ANNOUNCE_GAP_MS. */
function announceLead(match, flow) {
  const a = match.teamScores[0];
  const b = match.teamScores[1];
  const current = a > b ? TEAM.ALPHA : b > a ? TEAM.BRAVO : 0;
  if (current === flow.leader || match.time - flow.lastLeadAt < LEAD_ANNOUNCE_GAP_MS) return;
  if (current === 0) announce(match, ANNOUNCE.TIED, 0, 0);
  else if (flow.leader === 0) announce(match, ANNOUNCE.LEAD_TAKEN, current, 0);
  // The lead went straight from one side to the other: the side that held it is the subject.
  else announce(match, ANNOUNCE.LEAD_LOST, flow.leader, 0);
  flow.leader = current;
  flow.lastLeadAt = match.time;
}

/** NEAR_VICTORY once per team (or, without teams, per player) at 90% of the limit. */
function announceNearVictory(match, flow) {
  const limit = match.settings.scoreLimit;
  const threshold = nearVictoryAt(limit);
  if (match.mode.hasTeams) {
    for (let t = 0; t < 2; t++) {
      const bit = 1 << t;
      if ((flow.nearMask & bit) !== 0 || match.teamScores[t] < threshold || match.teamScores[t] >= limit) continue;
      flow.nearMask |= bit;
      announce(match, ANNOUNCE.NEAR_VICTORY, t + 1, 0);
    }
    return;
  }
  if (match.teamScores[0] < threshold) return;
  // The number the limit counts: the kills, unless the mode has a progressOf of its own (none of the four has).
  const progressOf = match.mode.progressOf || ((p) => p.score.kills);
  for (const p of match.players.values()) {
    const at = progressOf(p);
    if (p.nearVictory || at < threshold || at >= limit) continue;
    p.nearVictory = true;
    announce(match, ANNOUNCE.NEAR_VICTORY, 0, p.id);
  }
}

/**
 * A match that had two sides and is left with one ends by forfeit after a
 * grace period (a friend may be rejoining). A room that never had opponents
 * (one player exploring a map) simply runs.
 * @returns {boolean} true when the match entered POST
 */
function checkForfeit(match, flow) {
  let alpha = 0;
  let bravo = 0;
  let last = 0;
  for (const p of match.players.values()) {
    if (p.room.team === TEAM.BRAVO) bravo++;
    else alpha++;
    last = p.id;
  }
  const total = alpha + bravo;
  const opposed = match.mode.hasTeams ? alpha > 0 && bravo > 0 : total >= 2;
  if (opposed) {
    flow.hadOpposition = true;
    flow.aloneSince = 0;
    return false;
  }
  if (!flow.hadOpposition || total === 0) return false;
  if (!flow.aloneSince) {
    flow.aloneSince = match.time;
    return false;
  }
  if (match.time - flow.aloneSince < FORFEIT_GRACE_MS) return false;
  if (match.mode.hasTeams) enterPost(match, 'forfeit', false, alpha > 0 ? TEAM.ALPHA : TEAM.BRAVO, 0);
  else enterPost(match, 'forfeit', false, TEAM.NONE, last);
  return true;
}

/**
 * Warns each human idle past IDLE_KICK_MS - IDLE_WARN_MS (once per idle spell: matchPlayers lifts the
 * warning on the next input change) and finds the one idle longest past the limit.
 * @returns {number} that player's id, or 0
 */
function findIdle(match) {
  const time = match.time;
  let id = 0;
  let longest = IDLE_KICK_MS;
  for (const p of match.players.values()) {
    const conn = p.room.conn;
    if (!conn) continue;
    const idle = time - p.lastInputChangeAt;
    if (idle >= longest) {
      longest = idle;
      id = p.id;
    }
    if (!p.idleWarned && idle >= IDLE_KICK_MS - IDLE_WARN_MS) {
      p.idleWarned = true;
      conn.sendMsg(S2C.IDLE_WARNING, { ms: Math.max(0, Math.round(IDLE_KICK_MS - idle)) });
    }
  }
  return id;
}

/**
 * Advance the phase machine by one tick.
 * @param {import('./match.js').Match} match
 * @returns {boolean} true on the tick that enters PHASE.POST (the caller forces a snapshot, sends matchEnd and
 *   hands the match back to its room, which stops stepping it)
 */
export function stepPhase(match) {
  const time = match.time;
  const flow = match.flow;
  switch (match.phase) {
    case PHASE.LOADING: {
      let waiting = false;
      let humans = 0;
      for (const p of match.players.values()) {
        if (!p.loaded) waiting = true;
        if (!p.room.isBot) humans++;
      }
      if (humans > 1) match.sharedLoad = true;
      const deadline = match.quickStart && !match.guided && !match.sharedLoad ? match.startTime + QUICK_LOAD_WAIT_MS : match.loadDeadline;
      if (waiting && time < deadline) return false;
      match.phase = PHASE.PREROUND;
      match.phaseEndsAt = time + preroundMs(match);
      for (const p of match.players.values()) if (p.loaded) match.createEntity(p);
      // The economy (6.9): the first buy phase opens with the match: the balance is what the player
      // started with, and what was paid for a kit in an earlier buy phase is nothing.
      if (hasEconomy(match.mode.id)) {
        openBuyPhase(match);
        sendLedgers(match);
      }
      return false;
    }
    case PHASE.PREROUND:
      // The match's own clock ran out during the break: the match ends now, and the side ahead takes it.
      if (match.mode.rounds && match.matchEndsAt > 0 && time >= match.matchEndsAt) {
        const over = match.mode.getWinner(match);
        enterPost(match, over.reason || 'time', over.draw, over.winnerTeam, over.winnerId);
        return true;
      }
      if (time < match.phaseEndsAt) return false;
      match.phase = PHASE.LIVE;
      // A mode played in rounds (6.8) opens its round here: the round's clock is armed, and the
      // match's own clock (the time limit, which runs across the rounds) is armed with it. A mode
      // that keeps a clock of its own says how it runs. Every other mode's clock is the one below.
      let firstRound = false;
      if (match.mode.rounds) {
        firstRound = !match.matchEndsAt;
        if (firstRound) {
          match.matchEndsAt = time + match.settings.timeLimit * 60000;
          match.liveStartedAt = time;
        }
        // The round that opens here is the one the frames name (6.8): its number goes up.
        match.round += 1;
        // The mode opens the round (6.10): Demolition swaps the sides that attack and gives the
        // bomb its carrier.
        match.mode.onRoundOpen?.(match);
        match.phaseEndsAt = time + ROUND_MS;
      } else if (match.mode.onLive) match.mode.onLive(match);
      else {
        match.liveStartedAt = time;
        match.phaseEndsAt = time + match.settings.timeLimit * 60000;
        match.matchEndsAt = match.phaseEndsAt;
      }
      // The idle clock only runs while the round is live, and it is armed with the match's FIRST
      // round: a later round does not reset it, or the rounds would keep an idle player alive for ever
      // (the idle kick is 180 s, and a round is 90 s).
      if (!match.mode.rounds || firstRound) for (const p of match.players.values()) p.lastInputChangeAt = time;
      // MATCH LIVE is the match's own opening, and in the modes played in rounds (6.8) the opening of
      // every round: the client names the round it is in from this line, so it is announced every time.
      announce(match, ANNOUNCE.MATCH_LIVE, 0, 0);
      return false;
    case PHASE.LIVE: {
      const w = match.mode.getWinner(match);
      if (w.done) {
        enterPost(match, w.reason, w.draw, w.winnerTeam, w.winnerId);
        return true;
      }
      // A mode played in rounds (6.8): the round that has just ended is scored, and the break begins.
      if (match.mode.rounds) {
        const r = match.mode.roundWinner(match);
        if (r) {
          endRound(match, r);
          // The round that was just scored may have won the match: the summary comes now, not
          // after a break nobody is going to play.
          const over = match.mode.getWinner(match);
          if (over.done) {
            enterPost(match, over.reason, over.draw, over.winnerTeam, over.winnerId);
            return true;
          }
          // The break opens: everyone is back in the world for the next round.
          beginBreak(match);
          return false;
        }
      }
      if (!flow.minuteWarned && match.matchEndsAt - time <= 60000) {
        flow.minuteWarned = true;
        if (match.settings.timeLimit > 1) announce(match, ANNOUNCE.ONE_MINUTE, 0, 0);
      }
      if (match.mode.hasTeams) announceLead(match, flow);
      announceNearVictory(match, flow);
      if (match.tick % HOUSEKEEPING_TICKS !== 0) return false;
      // Who played with whom, for the bots-only rule of the accounts (6.7, ruling A5).
      samplePresence(match, (HOUSEKEEPING_TICKS * 1000) / TICK_RATE);
      if (checkForfeit(match, flow)) return true;
      const idle = findIdle(match);
      // May destroy the room when it was the last human: the caller checks match.ended.
      if (idle) match.room?.removePlayer(idle, 'idle');
      return false;
    }
    default:
      // POST: never stepped (the room finished the match on the tick it entered POST).
      return false;
  }
}
