// The per-player half of a tick (CONTRACT 6.3 steps 3, 6 and 7): bot and
// human input through the shared sim, the outcomes of each step (shots,
// reloads, melee, throws, falls), regeneration and respawns. The server never
// implements movement or weapon rules itself: everything goes through
// stepPlayer, with the movement-only idle step as the single exception.

import {
  DT, PHASE, HEALTH_MAX, REGEN_DELAY, REGEN_RATE, RESPAWN_HOLD_MAX, KILL_PLANE_MARGIN, FIRING_FLAG_MS, LAG_COMP_MAX_MS, PITCH_LIMIT,
  ANGLE_DECIMALS, ZONE, STEP_KIND, SPAWN_PROTECTION, BUTTON, PING_ENEMY_M, RAY, WS_CLOSE,
} from '../shared/constants.js';
import { createRayHit } from '../shared/sim/world.js';
import { getEyePos } from '../shared/pose.js';
import { maxHealth, fireIntervalFor } from '../shared/ballistics.js';
import { siteInfo } from './modes/stronghold.js';
import { clampPingPoint } from '../shared/ping.js';
import { PERK_BIT, VENDING_MACHINES } from '../shared/constants.js';
import { pushCue, launchRocket } from './zombies.js';
import { dirFromAngles } from '../shared/math.js';

const _rocketDir = { x: 0, y: 0, z: -1 };
import { clamp, roundTo, wrapAngle } from '../shared/math.js';
import { stepPlayer } from '../shared/sim/playerSim.js';
import { createPosture } from '../shared/sim/posture.js';
import { stepMovement } from '../shared/sim/movement.js';
import { createPlayerState, resetForSpawn, createInputCmd, copyInputCmd, createSimOut, resetSimOut } from '../shared/playerState.js';
import { createCmdQueue, planTick, shiftCmd, flushCmdQueue, TICK_IDLE, CMD_CREDIT_START } from '../shared/cmdQueue.js';
import { WEAPONS, weaponIndex, equipmentIndex } from '../shared/weapons.js';
import { cmdSlot, S2C, SNAPSHOT_HISTORY } from '../shared/protocol.js';
import { sanitizeLoadout } from '../shared/loadouts.js';
import { pickSpawn } from './spawns.js';
import { resolveShot, resolveMelee, spawnProjectile, applyDamage } from './combat.js';
import { clearDamageLog } from './scoring.js';
import { weaponTally, startLife } from './matchStats.js';
import { IDLE_INPUT } from './botApi.js';
import { openSwap, closeSwap } from './spawnSwap.js';
import { createLedger } from './economy.js';
import { createAntiCheat, onAimStep, shouldKick } from './anticheat.js';
import { clearPvsTarget } from './pvs.js';

// How far each sound carries to a bot's ears (CONTRACT 6.6).
const HEAR_SPRINT_STEP = 14;
const HEAR_WALK_STEP = 8;
const HEAR_LANDING = 10;
const HEAR_RELOAD = 6;
/**
 * Spawn protection counts down inside the simulation, one step per cmd, so a
 * client that sends its cmds slowly would keep it for many times the intended
 * 1.5 s. The server therefore also ends it by its own clock: this long after
 * the spawn it is over whatever the client did (the slack covers an honest
 * client's worst arrival jitter, which the starve grace bounds at 100 ms).
 */
export const SPAWN_PROTECTION_CAP_MS = SPAWN_PROTECTION * 1000 + 250;

/** A chosen switch that takes longer than this of simulated time is not one (QUICK DRAW): every holster plus draw is shorter. */
const QUICK_DRAW_ASK_MS = 2000;
/**
 * ...in the sim's own steps, never in match time: a stalled client's holster freezes (idleStep steps
 * no weapons) while the match clock runs on, so wall time measures the stall, not the switch.
 */
const QUICK_DRAW_ASK_STEPS = Math.round(QUICK_DRAW_ASK_MS / (DT * 1000));

const _out = createSimOut();
const _idleCmd = createInputCmd();

/** Interpolation allowance on top of measured RTT for the lag-comp rewind bound (ms). */
const LAG_COMP_ALLOWANCE_MS = 200;

/**
 * The server instant a human shot is validated against. The client's claimed
 * render time (`cmd.rt`) may rewind at most the socket's measured RTT plus
 * the interpolation allowance (honest claims sit at interpDelay + half-RTT,
 * interpDelay ≤ 250 ms), capped at LAG_COMP_MAX_MS; a flat 300 ms bound let
 * any client rewind every target by 300 ms regardless of its link.
 * @param {number} rt client-claimed render time (server clock ms; <= 0 before clock sync)
 * @param {number} time server now (same clock)
 * @param {number} rtt measured socket RTT ms (WS ping/pong; 0 when unknown)
 * @returns {number} the rewind instant
 */
export function lagRewindMs(rt, time, rtt) {
  if (!(rt > 0)) return time;
  const maxRewind = Math.min(LAG_COMP_MAX_MS, (rtt || 0) + LAG_COMP_ALLOWANCE_MS);
  return clamp(rt, time - maxRewind, time);
}

/**
 * Anti-cheat enforcement: bar the connection from this room, remove the
 * player through the Room (which drops them from the match and tells them
 * why), and close with the abuse code — a retryable 1008 let a flagged
 * cheater reconnect in a second with nothing sticking.
 * @param {import('./match.js').Match} match
 * @param {any} p the match player
 * @returns {boolean} true when kicked
 */
export function enforceAntiCheat(match, p) {
  if (!p.antiCheat || !shouldKick(p.antiCheat)) return false;
  const room = match?.room;
  const conn = p.room?.conn;
  room?.log?.(`[anticheat] removing "${p.room?.name || p.id}" (${p.antiCheat.reason}, score=${Math.round(p.antiCheat.score)})`);
  if (room?.bars && conn) room.bars.bar(conn, room.now ? room.now() : 0);
  room?.removePlayer?.(p.id, 'server');
  conn?.close?.(WS_CLOSE.ABUSE, 'Anti-cheat');
  return true;
}

/**
 * @param {import('./match.js').Match} match
 * @param {any} roomPlayer the Room's record: { id, name, team, isBot, loadout, conn, loaded }
 * @returns {any} MatchPlayer (CONTRACT 6.2)
 */
export function createMatchPlayer(match, roomPlayer) {
  const isBot = !!roomPlayer.isBot;
  return {
    id: roomPlayer.id,
    room: roomPlayer,
    state: createPlayerState(roomPlayer.id),
    /** hitbox-pose: the head's posture offset (shared/sim/posture.js), stepped on snapshot ticks. */
    posture: createPosture(),
    hasEntity: false,
    loaded: isBot,
    cmdQueue: createCmdQueue(),
    lastCmd: createInputCmd(),
    /** The buttons of the last applied cmd as the client sent them (runCmd masks lastCmd: no buttons outside the live phase). */
    lastSentButtons: 0,
    brain: null,
    /** A bot's tier ('recruit' | 'regular' | 'veteran', Match.botDifficultyFor); '' for a human. */
    botDifficulty: '',
    /** RISE (firstmin-2): the human of a newcomer's guided match, whose first downs its bots finish gently (6.6). */
    newcomer: !isBot && !!match.guided,
    respawnAt: 0,
    /** Dead and on the loadout board: the respawn waits (room.holdRespawn), up to RESPAWN_HOLD_MAX after the death. */
    holdRespawn: false,
    /**
     * The round elimination of the mode that is gone (6.4): out of the round. Never set in the four
     * modes - the field waits for the purge wave.
     */
    eliminated: false,
    /** Demolition (6.4): the rounds won, the score of the mode. 0 in every other mode. */
    roundsWon: 0,
    /** What this player has scored inside the round in play (6.8): the kills (or the confirms) so far in it. */
    roundScore: 0,
    // The economy (6.9): the balance, the loss streak, what was paid for the kit in the buy phase in
    // play, and the kill total the round in play is measured from.
    ...createLedger(),
    lastDamageAt: -1e9,
    damageLog: [],
    damageLogHead: 0,
    score: { id: roomPlayer.id, kills: 0, deaths: 0, assists: 0, score: 0, ping: 0, streak: 0 },
    headshots: 0,
    confirms: 0,
    denies: 0,
    bestStreak: 0,
    /** MOST WANTED (bounty.js): when the streak last rose, in the match's kill order (the tie rule); holds the bounty; bounties ended. */
    streakSeq: 0,
    wanted: false,
    bounties: 0,
    firingUntil: 0,
    lastKillAt: -1e9,
    chainKills: 0,
    lastKilledBy: 0,
    flashedUntil: 0,
    // Medals (CONTRACT 6.4 Medals, server/scoring.js awardMedals).
    /** Server ms until which a flash blinds this player, worked out here for everyone (a bot's own AI reads flashedUntil). */
    blindUntil: 0,
    /** Deaths since this player's last kill (COMEBACK). */
    deathsInRow: 0,
    /** A chosen weapon switch under way: the slot it goes to (-1: none) and the sim steps taken since it began (runCmd). */
    drawTo: -1,
    drawAskSteps: 0,
    /** Server ms a chosen switch finished drawing the weapon now in the hands (QUICK DRAW); forced draws never stamp it. */
    drawnAt: -1e9,
    /** @type {Record<string, number>} medal and streak step id -> times earned this match (ResultRow.medals) */
    medals: {},
    lastInputChangeAt: match.time,
    /** The look direction at the last meaningful input (the idle clock's anchor, stepHuman). */
    idleYaw: 0,
    idlePitch: 0,
    /** Told it will be removed for inactivity (matchFlow): lifted by its next input change. */
    idleWarned: false,
    /** Server ms of the last (re)spawn or pre-round re-equip: the start of the spawn protection. */
    spawnedAt: match.time,
    /**
     * The spawn swap window (CONTRACT 4.2 setLoadout): server ms until which a loadout change re-equips
     * this living player in place; 0 once closed (its first shot, throw, knife, damage taken or dealt).
     * Set only by the spawn: a swap never moves it. Never for a bot.
     */
    swapUntil: 0,
    lastDeathAt: 0,
    lastDeathX: 0,
    lastDeathY: 0,
    lastDeathZ: 0,
    lastSpawn: null,
    nearVictory: false,
    heard: isBot ? [] : null,
    heardOut: isBot ? [] : null,
    heardPool: isBot ? [] : null,
    antiCheat: isBot ? null : createAntiCheat(),
    // The tally the accounts record from (6.7): nothing here allocates per tick.
    /** Server ms the player entered this match. */
    joinedAt: match.time,
    /** Rounds fired (trigger pulls that produced a shot). */
    shots: 0,
    /** Shots that damaged anyone (a shotgun shell counts once). */
    shotsHit: 0,
    /** @type {Record<string, number>} kills per cause id */
    killsBy: {},
    /** The active challenges of a human, for live ticks (accounts.liveChallenges); null for bots. */
    live: null,
    /** @type {Record<string, number>} challenge id -> progress last sent in a tick */
    liveSent: {},
    /** XP its kills earned so far, priced as each happened (rules.js xpForKill); and how many kills that covers. */
    killXp: 0,
    killXpCount: 0,
    // Teammate revive (server/revive.js): the current down, server ms. Meaningless while state.downed is false.
    bleedAt: 0,
    /** Who dropped this player (its own id for its own grenade): credited with the bleed-out. */
    downBy: 0,
    downCause: '',
    downSx: 0,
    downSy: 0,
    downSz: 0,
    /** Stood back up by a teammate in this life: the next lethal hit eliminates (once per life). */
    revivedThisLife: false,
    /** The teammate channeling this revive (0: none; sticky until they die, leave or go down) and its progress, ms. */
    reviveBy: 0,
    reviveMs: 0,
    /** Teammates revived, and the XP they earned banked as each happened (rules.js XP.REVIVE). */
    revives: 0,
    reviveXp: 0,
    /** The live level of a human (accounts.liveXp: its XP and level at the match start); null for bots. */
    liveXp: null,
    /** Live-phase ms this human had a body (sampled once a second, ruling A5). */
    liveMs: 0,
    /** Of those, the ms another human (a different person) with a body was in the match too. */
    companyMs: 0,
    /** The Gun Game ladder step: 1 in every mode (the mode is gone, 6.4 - the field waits for the purge wave). */
    rung: 1,
    /** Set when this player got a kill on the knife rung. The next tick ends the match. */
    gunWin: false,
    // The match report (ResultRow, matchStats.js): counted on events, never per tick.
    /** Health this player removed from others (never more than a victim had). */
    damage: 0,
    /** Health this player lost, to anyone or anything. */
    damageTaken: 0,
    /** Live-phase ms alive in the lives that ended; the current one runs from lifeFrom. */
    aliveMs: 0,
    lifeFrom: 0,
    /** @type {Record<string, import('./matchStats.js').WeaponTally>} per weapon (cause id) used */
    weapons: {},
    // The snapshot stream of a human (snapshot.js, CONTRACT 4.5): the frames last sent on its socket
    // (by frame number modulo SNAPSHOT_HISTORY), the newest one it acknowledged, and that socket.
    snapHist: isBot ? null : new Array(SNAPSHOT_HISTORY).fill(null),
    snapAck: 0,
    snapConn: null,
  };
}

/**
 * The contextual ping the server relays (CONTRACT 4.5 `contextPing`): the client's point clamped
 * to PING_MAX_M from the pinger and inside the map bounds (the client's word is never relayed
 * verbatim), kind `enemy` when an enemy body stands within PING_ENEMY_M of the clamped point.
 * Null when the pinger has no living body in this match: a dead or not-yet-loaded player drops it.
 * @param {import('./match.js').Match} match @param {number} byId the pinger's id
 * @param {number} x @param {number} y @param {number} z the claimed point
 * @returns {{x:number, y:number, z:number, kind:'enemy'|'point'}|null}
 */
const _pingEye = { x: 0, y: 0, z: 0 };
const _pingHit = createRayHit();
/** XZ containment in a site rect ([x,z] pairs), for the ping's `defend` kind. */
function inRect(point, rect) {
  return !!rect && point.x >= rect.min[0] && point.x <= rect.max[0] && point.z >= rect.min[1] && point.z <= rect.max[1];
}

export function resolveContextPing(match, byId, x, y, z) {
  if (!match || !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;
  const me = match.players.get(byId);
  if (!me || !me.hasEntity || !me.state.alive) return null;
  const s = me.state;
  let point = clampPingPoint(s.x, s.y, s.z, x, y, z, match.mapDef?.bounds || null);
  // Clip to the first solid the pinger's eye actually sees toward the point (a hit within
  // half a metre is the pinger's own cover/inside-geometry noise, never a clip).
  if (match.world) {
    getEyePos(_pingEye, s);
    const dx = point.x - _pingEye.x;
    const dy = point.y - _pingEye.y;
    const dz = point.z - _pingEye.z;
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (dist > 0.5 && match.world.raycast(_pingEye.x, _pingEye.y, _pingEye.z, dx / dist, dy / dist, dz / dist, dist, RAY.BULLET, _pingHit) && _pingHit.t > 0.5) {
      point = { x: _pingHit.x, y: _pingHit.y, z: _pingHit.z };
    }
  }
  const r2 = PING_ENEMY_M * PING_ENEMY_M;
  const near = (o) => {
    const dx = o.state.x - point.x;
    const dy = o.state.y - point.y;
    const dz = o.state.z - point.z;
    return dx * dx + dy * dy + dz * dz <= r2;
  };
  const hasTeams = !!match.mode?.hasTeams;
  // Priority: revive (a downed teammate) > enemy (seen, hostile) > defend > loot > point.
  if (hasTeams) {
    for (const other of match.players.values()) {
      if (other.id === byId || !other.hasEntity || !other.state.alive || !other.state.downed) continue;
      if (other.state.team === s.team && near(other)) return { ...point, kind: 'revive' };
    }
  }
  for (const other of match.players.values()) {
    if (other.id === byId || !other.hasEntity || !other.state.alive) continue;
    if (hasTeams && other.state.team === s.team) continue;
    if (!near(other)) continue;
    // An enemy ping only names what the pinger can actually see.
    if (match.world && !match.world.lineOfSight(_pingEye.x, _pingEye.y, _pingEye.z, other.state.x, other.state.y + 1.4, other.state.z)) continue;
    return { ...point, kind: 'enemy' };
  }
  // Graveyard: a seen actor pings as an enemy; a vending anchor pings as loot (order
  // revive > enemy > defend > loot > point is kept).
  if (match.mode?.id === 'zombies' && match.horde) {
    for (const a of match.horde.actors) {
      if (!a.active || !a.alive) continue;
      const dx = a.x - point.x;
      const dy = a.y + a.height * 0.5 - point.y;
      const dz = a.z - point.z;
      if (dx * dx + dy * dy + dz * dz > r2) continue;
      if (match.world && !match.world.lineOfSight(_pingEye.x, _pingEye.y, _pingEye.z, a.x, a.y + a.height * 0.5, a.z)) continue;
      return { ...point, kind: 'enemy' };
    }
  }
  const mapDef = match.mapDef;
  if (mapDef?.sites?.some((site) => inRect(point, site))) return { ...point, kind: 'defend' };
  if (match.mode?.id === 'sitehold' && match.siteControl && inRect(point, siteInfo(match))) return { ...point, kind: 'defend' };
  if (match.mode?.id === 'zombies') {
    for (const m of VENDING_MACHINES) {
      const [ax, ay, az] = m.anchor;
      const dx = ax - point.x;
      const dy = ay + 1.2 - point.y;
      const dz = az - point.z;
      if (dx * dx + dy * dy + dz * dz <= 10.24) return { ...point, kind: 'loot' };
    }
  }
  for (const drop of match.ammoDrops || []) {
    const dx = drop.x - point.x;
    const dy = drop.y - point.y;
    const dz = drop.z - point.z;
    if (dx * dx + dy * dy + dz * dz <= 1.44) return { ...point, kind: 'loot' };
  }
  return { ...point, kind: 'point' };
}

/** Put a player (back) into the world at the best spawn (step 7). */
export function spawnPlayer(match, p) {
  clearPvsTarget(match, p);
  const s = p.state;
  s.team = p.room.team;
  const sp = pickSpawn(match, p);
  if (match.mode.captureKit) match.mode.captureKit(p);
  resetForSpawn(s, sp.x, sp.y, sp.z, sp.yaw, sanitizeLoadout(p.room.loadout));
  // A fresh life: never downed, never revived yet (server/revive.js).
  p.bleedAt = 0;
  p.downBy = 0;
  p.revivedThisLife = false;
  p.reviveBy = 0;
  p.reviveMs = 0;
  if (match.mode.armSpawn) match.mode.armSpawn(p);
  p.spawnedAt = match.time;
  startLife(match, p);
  p.holdRespawn = false;
  flushCmdQueue(p.cmdQueue);
  clearDamageLog(p);
  p.lastDamageAt = -1e9;
  emitSpawn(match, p);
  openSwap(match, p);
}

/** The `spawn` event for a player's current state (respawn, pre-round re-equip). */
export function emitSpawn(match, p) {
  const s = p.state;
  match.emit({
    type: 'spawn', id: p.id, x: s.x, y: s.y, z: s.z, yaw: s.yaw,
    w0: weaponIndex(s.weapons[0]), w1: weaponIndex(s.weapons[1]), tac: equipmentIndex(s.tactical),
  });
}

/** Give a loaded player its body. A spectator never gets one (Tier 2.6). */
export function createEntity(match, p) {
  if (p.hasEntity || p.room.spectator) return;
  // Graveyard: joining mid-wave waits as an observer until the next intermission.
  if (match.mode.id === 'zombies' && match.zombies && !match.zombies.intermissionOpen && !p.survival?.witnessed) return;
  p.hasEntity = true;
  p.state.team = p.room.team;
  p.cmdQueue.credit = CMD_CREDIT_START;
  spawnPlayer(match, p);
}

function fall(match, p, amount) {
  const s = p.state;
  applyDamage(match, p, 0, Math.round(amount), 'fall', ZONE.NONE, s.x, s.y, s.z, s.x, s.y, s.z);
}

/** One full simulation step for a cmd, then everything the step produced. */
function runCmd(match, p, cmd) {
  const time = match.time;
  if (match.phase !== PHASE.LIVE) cmd.buttons = 0;
  // The Gun Game ladder picked the slot (the mode is gone, 6.4): a requested gun never reaches the sim.
  if (match.mode.clampSlot) cmd.slot = match.mode.clampSlot(p);
  const s = p.state;
  const out = resetSimOut(_out);
  stepPlayer(s, cmd, match.world, DT, out);
  if (!s.alive) return;
  if (p.antiCheat && match.phase === PHASE.LIVE) {
    onAimStep(p.antiCheat, match.tick, cmd.yaw, cmd.pitch, out.fired);
  }
  // Read what this step produced before combat code can touch the shared SimOut.
  const fallDamage = out.fallDamage;
  const reloadStart = out.reloadStart;
  const meleeStrike = out.meleeStrike;
  const thrown = out.thrown;
  const footstep = out.footstep;
  const footstepKind = out.footstepKind;
  const landed = out.landed;
  // QUICK DRAW: only a switch the player chose. A spawn's, a drop's or a revive's draw ends with no switch
  // begun, and the Gun Game ladder picked the gun (the mode is gone, 6.4), so neither stamps. A chosen switch ends within its
  // holster and draw (well under QUICK_DRAW_ASK_STEPS), or not at all (stopHands cancels it).
  if (out.switchStart) {
    p.drawTo = match.mode.clampSlot ? -1 : out.switchTo;
    p.drawAskSteps = 0;
  } else if (p.drawTo >= 0) {
    p.drawAskSteps += 1;
  }
  if (out.switchEnd) {
    if (p.drawTo >= 0 && p.drawTo === s.slot && p.drawAskSteps <= QUICK_DRAW_ASK_STEPS) p.drawnAt = time;
    p.drawTo = -1;
  }
  const team = s.team;
  // The spawn swap window ends with the first shot, throw or swing of the life (no ammo to farm).
  if (p.swapUntil !== 0 && (out.fired || out.thrown || out.meleeStart)) closeSwap(match, p);
  // Bots shoot at what is there now; humans at what they saw (lag compensation, 6.4).
  const rewind = p.brain ? time : lagRewindMs(cmd.rt, time, p.room?.conn?.rtt);
  // The killcam (4.5): a kill or down this strike makes carries how far it was rewound.
  match.hitLag = time - rewind;
  if (out.fired) {
    // Fire-rate diagnostic (M12): sim times are the truth; a gap under 90% of the
    // perk-aware interval on the same slot is logged, never kicked on one sample.
    if (p._lastShotSlot === s.slot && p._lastShotAt !== undefined) {
      const expected = fireIntervalFor(WEAPONS[out.shot.weapon], s.perks || 0) * 1000;
      if (time - p._lastShotAt < expected * 0.9) match.room?.log?.(`fire-rate diagnostic: "${p.room?.name || p.id}" fired ${Math.round(time - p._lastShotAt)}ms after the last round (expected ~${Math.round(expected)}ms)`);
    }
    p._lastShotAt = time;
    p._lastShotSlot = s.slot;
    p.shots += 1;
    weaponTally(p, out.shot.weapon).shots += 1;
    p.firingUntil = time + FIRING_FLAG_MS;
    match.hear('gunfire', s.x, s.y, s.z, p.id, team, WEAPONS[out.shot.weapon].loudness);
    // Phantom shot-reveal (M13): an accepted shot origin near a Phantom with a clear line
    // reveals it to that viewer for 120 ms, even outside the UV cone test.
    if (match.mode.id === 'zombies' && match.horde) {
      for (const a of match.horde.actors) {
        if (!a.active || !a.alive || a.kind !== 'phantom') continue;
        const dx = a.x - out.shot.ox;
        const dy = a.y + a.height * 0.62 - out.shot.oy;
        const dz = a.z - out.shot.oz;
        if (dx * dx + dy * dy + dz * dz <= 6.25 &&
          match.world.lineOfSight(out.shot.ox, out.shot.oy, out.shot.oz, a.x, a.y + a.height * 0.62, a.z)) {
          match.horde.shotReveals.set(`${a.id}:${p.id}`, time + 120);
        }
      }
    }
    if (out.shot.weapon === 'hydra' && match.mode.id === 'zombies' && match.horde) {
      // Hydra is a real projectile: no hitscan, no pellet ends on the shared fire event.
      // At the in-flight cap the round is refunded before it is spent (M15 review): no
      // rocket, no fire event, no lost shell.
      dirFromAngles(_rocketDir, out.shot.yaw, out.shot.pitch);
      const rocket = launchRocket(match, p.id, out.shot.ox, out.shot.oy, out.shot.oz, _rocketDir.x * 34, _rocketDir.y * 34, _rocketDir.z * 34);
      if (rocket) {
        match.emit({ type: 'fire', id: p.id, w: WEAPONS.hydra.index, seq: out.shot.seq, ox: out.shot.ox, oy: out.shot.oy, oz: out.shot.oz, ends: [] });
      } else if (s.ammo[s.slot] < WEAPONS.hydra.magSize) {
        s.ammo[s.slot]++;
        match.mode.captureKit?.(p);
      }
    } else {
      resolveShot(match, p, out.shot, rewind);
    }
  }
  if (reloadStart) {
    // A reload only ever starts with a gun in the hands (the knife has no magazine: 5.3 rule 6).
    // A shell gun seats one shell per cycle until the magazine is full or the reserve runs out, so
    // the count is what the sim will do (PROTOCOL 44): the remote client plays one insert per shell.
    const def = WEAPONS[s.weapons[s.slot]];
    const shells = def && def.reloadType === 'shell' ? Math.min(def.magSize - s.ammo[s.slot], s.reserve[s.slot]) : 0;
    match.emit({ type: 'reload', id: p.id, w: weaponIndex(s.weapons[s.slot]), empty: s.reloadEmpty, shells });
    match.hear('reload', s.x, s.y, s.z, p.id, team, HEAR_RELOAD);
    // Cryo Surge (Graveyard): the reload start slows nearby actors for 3 s.
    if (match.mode.id === 'zombies' && match.horde && (s.perks & PERK_BIT.CRYO_SURGE) !== 0) {
      let slowed = false;
      for (const a of match.horde.actors) {
        if (!a.active || !a.alive) continue;
        const dx = a.x - s.x;
        const dy = a.y - s.y;
        const dz = a.z - s.z;
        if (dx * dx + dy * dy + dz * dz <= 16) {
          a.slowUntil = Math.max(a.slowUntil, time + 3000);
          slowed = true;
        }
      }
      if (slowed) pushCue(match.horde, 'cryo', 0, p.id, s.x, s.y + 0.3, s.z, 0);
    }
  }
  if (meleeStrike) resolveMelee(match, p, rewind);
  match.hitLag = 0;
  if (thrown) spawnProjectile(match, p, out.throwAction);
  if (footstep && footstepKind !== STEP_KIND.CROUCH) {
    match.hear('footstep', s.x, s.y, s.z, p.id, team, footstepKind === STEP_KIND.SPRINT ? HEAR_SPRINT_STEP : HEAR_WALK_STEP);
  }
  if (landed) match.hear('footstep', s.x, s.y, s.z, p.id, team, HEAR_LANDING);
  if (fallDamage > 0) fall(match, p, fallDamage);
  enforceAntiCheat(match, p);
}

/** A stalled client: the body coasts (decelerates, falls, loses its protection); no weapon step, no ack. */
function idleStep(match, p) {
  const s = p.state;
  copyInputCmd(_idleCmd, p.lastCmd);
  // A stalled client coasts to a stop (CONTRACT 6.3): the retained yaw stands, the buttons do not.
  // A downed body stays on its knees (5.4 rule 2a): only the kneel is held.
  _idleCmd.buttons = s.downed ? BUTTON.CROUCH : 0;
  const out = resetSimOut(_out);
  stepMovement(s, _idleCmd, match.world, DT, out);
  s.spawnProt = Math.max(0, s.spawnProt - DT);
  if (out.fallDamage > 0) fall(match, p, out.fallDamage);
}

function stepBot(match, p) {
  let fields = IDLE_INPUT;
  try {
    fields = p.brain.think(DT) || IDLE_INPUT;
  } catch (err) {
    match.brainFailed(p, err);
  }
  const cmd = p.lastCmd;
  cmd.seq = p.state.lastSeq + 1;
  cmd.buttons = fields.buttons | 0;
  cmd.yaw = roundTo(wrapAngle(Number.isFinite(fields.yaw) ? fields.yaw : 0), ANGLE_DECIMALS);
  cmd.pitch = roundTo(clamp(Number.isFinite(fields.pitch) ? fields.pitch : 0, -PITCH_LIMIT, PITCH_LIMIT), ANGLE_DECIMALS);
  cmd.slot = cmdSlot(fields.slot);
  cmd.rt = match.time;
  runCmd(match, p, cmd);
}

/** Radians of accumulated look movement that count as activity for the idle clock (Tier 2.6). */
const IDLE_MOVE_RAD = 0.05;

/** Has the view moved at least IDLE_MOVE_RAD (yaw wrapped, pitch plain) from the idle anchor? */
function idleLooked(p, cmd) {
  let dy = cmd.yaw - p.idleYaw;
  while (dy > Math.PI) dy -= 2 * Math.PI;
  while (dy < -Math.PI) dy += 2 * Math.PI;
  return Math.abs(dy) + Math.abs(cmd.pitch - p.idlePitch) >= IDLE_MOVE_RAD;
}

/** The idle warning (matchFlow) is over: the player moved. */
function liftIdleWarning(p) {
  p.idleWarned = false;
  p.room.conn?.sendMsg(S2C.IDLE_WARNING, { ms: 0 });
}

function stepHuman(match, p) {
  const queue = p.cmdQueue;
  const plan = planTick(queue);
  if (plan > 0) {
    const last = p.lastCmd;
    for (let i = 0; i < plan; i++) {
      const cmd = shiftCmd(queue);
      if (!cmd) break;
      // The idle clock (Tier 2.6): a buttons change, or looking at least IDLE_MOVE_RAD away
      // from where the last meaningful input left the view. Sub-epsilon jitter (a resting
      // hand, a drifting stick) must not hold the clock off forever. Compared with the
      // buttons as sent: runCmd masks `last` (no buttons outside the live phase), and keys
      // held through that must not count as fresh input every tick.
      if (cmd.buttons !== p.lastSentButtons || idleLooked(p, cmd)) {
        p.lastInputChangeAt = match.time;
        p.idleYaw = cmd.yaw;
        p.idlePitch = cmd.pitch;
        if (p.idleWarned) liftIdleWarning(p);
      }
      p.lastSentButtons = cmd.buttons;
      copyInputCmd(last, cmd);
      runCmd(match, p, last);
    }
  } else if (plan === TICK_IDLE && p.state.alive) {
    idleStep(match, p);
  }
}

/**
 * Step 3: every player with a body, in ascending id order from a start index
 * that rotates each tick so nobody always shoots first.
 * @param {import('./match.js').Match} match
 */
export function stepPlayers(match) {
  const order = match.order;
  const n = order.length;
  if (n === 0) return;
  // Before anyone shoots this tick: protection that has outlived its wall-clock cap is over
  // for every reader (combat, bots, the next snapshot, which also corrects the owner's prediction).
  const time = match.time;
  for (let i = 0; i < n; i++) {
    const p = order[i];
    if (p.state.spawnProt > 0 && time - p.spawnedAt >= SPAWN_PROTECTION_CAP_MS) p.state.spawnProt = 0;
  }
  match.rotate = (match.rotate + 1) % n;
  const floor = match.mapDef.bounds.min[1] - KILL_PLANE_MARGIN;
  for (let k = 0; k < n; k++) {
    const p = order[(k + match.rotate) % n];
    if (!p.hasEntity) continue;
    if (p.brain) stepBot(match, p);
    else stepHuman(match, p);
    const s = p.state;
    if (s.alive && s.y < floor) applyDamage(match, p, 0, 1000, 'world', ZONE.NONE, s.x, s.y, s.z, s.x, s.y, s.z);
  }
}

/** Steps 6 and 7: health regeneration for the living, respawn for the dead. */
export function stepRegenAndRespawn(match) {
  const time = match.time;
  const canSpawn = match.phase === PHASE.PREROUND || match.phase === PHASE.LIVE;
  const order = match.order;
  for (let i = 0; i < order.length; i++) {
    const p = order[i];
    if (!p.hasEntity) continue;
    const s = p.state;
    if (s.alive) {
      // On the knees (6.4 Revive) nothing heals: the down health only ever goes down.
      if (s.downed) continue;
      const cap = maxHealth(s.perks || 0);
      if (s.health < cap && time - p.lastDamageAt >= REGEN_DELAY * 1000) s.health = Math.min(cap, s.health + REGEN_RATE * DT);
    } else if (!p.eliminated && canSpawn && time >= p.respawnAt && (!p.holdRespawn || time >= p.lastDeathAt + RESPAWN_HOLD_MAX * 1000)) {
      spawnPlayer(match, p);
    }
  }
}
