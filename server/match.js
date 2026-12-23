// The authoritative match (CONTRACT 6.2 / 6.3): owns the state, the roster and
// the tick order. The phases live in matchFlow.js, the per-player step in
// matchPlayers.js, combat in combat.js / scoring.js, snapshots in snapshot.js
// and the bots' view of all this in botApi.js.

import { DT, PHASE, SNAPSHOT_EVERY, LOAD_WAIT_MS, BOUNTY } from '../shared/constants.js';
import { mulberry32 } from '../shared/math.js';
import { createWorld } from '../shared/sim/world.js';
import { pushCmds } from '../shared/cmdQueue.js';
import { S2C, encode } from '../shared/protocol.js';
import { serverNow } from './clock.js';
import { History } from './history.js';
import { stepProjectiles } from './combat.js';
import { createBotApi, hearSound, IDLE_BRAIN } from './botApi.js';
import { ammoDropsFor, ammoDropsInfo, stepAmmoDrops } from './ammoDrops.js';
import { createFlowState, preroundOnLoad, stepPhase } from './matchFlow.js';
import { createMatchPlayer, createEntity, emitSpawn, stepPlayers, stepRegenAndRespawn } from './matchPlayers.js';
import { sendSnapshots, scoreRows, stepPostures } from './snapshot.js';
import { classic } from './modes/classic.js';
import { deathmatch } from './modes/deathmatch.js';
import { demolition } from './modes/demolition.js';
import { stronghold, siteInfo } from './modes/stronghold.js';
import { zombies, waveInfoOf } from './modes/zombies.js';
import { createBomb, stepBomb, dropBomb, bombInfo } from './bomb.js';
import { stepRevives, bleedOutOnLeave } from './revive.js';
import { bountyOnLeave } from './bounty.js';
import { botDifficulty } from './accounts/rating.js';
import { randomUUID } from 'node:crypto';
import { clearPvsTarget } from './pvs.js';

/** @typedef {import('../shared/types.js').GameEvent} GameEvent */
/** @typedef {import('../shared/types.js').MatchInfo} MatchInfo */

const MODES = { tdm: classic, ffa: deathmatch, bomb: demolition, sitehold: stronghold, zombies };
const BLAST_SLOTS = 8;
let nextMatchId = 1;

const byId = (a, b) => a.id - b.id;

export class Match {
  /**
   * @param {import('./room.js').Room|null} room
   * @param {{mapDef: import('../shared/types.js').MapDef, settings: import('../shared/types.js').RoomSettings, seed: number, startTime: number, bots: any, matchmade?: boolean, guided?: boolean, quickStart?: boolean, pvsCull?: boolean}} opts
   *   bots = the bots module loaded at boot, or null (bots then stand still); matchmade = a Quick Play match: the server
   *   chooses its bots from the humans' hidden rating and that rating moves after it (6.5, 6.7); guided = a new
   *   profile's first match: recruit bots only, and Quick Play seats nobody else in it (6.1); quickStart = the first
   *   match of a room Quick Play opened (its pre-round is QUICK_PREROUND_MS from its opener's load while they are its only human, matchFlow.preroundMs);
   *   bountyStreak = the MOST WANTED threshold (tools' A/B runs: 0 = no bounty; BOUNTY.STREAK otherwise);
   *   pvsCull = snapshot PVS culling for this match, decided once at construction by the host (the DO
   *   host has no reliable process.env inside the tick, so the value is handed down, not re-read)
   */
  constructor(room, { mapDef, settings, seed, startTime, bots, matchmade = false, guided = false, quickStart = false, bountyStreak = BOUNTY.STREAK, pvsCull = false }) {
    this.room = room;
    this.matchId = nextMatchId++;
    /** Survives a process restart (unlike matchId): the accounts receipt key for this match. */
    this.recordKey = randomUUID();
    this.mapDef = mapDef;
    // Its own collision world: a match may burn a car, and that must not burn in another match on the
    // same map. The grid is built once, here, at the match's start (about a millisecond), never in a tick.
    this.world = createWorld(mapDef);
    /** @type {Map<number, number>} prop index -> the hit points it has left */
    this.propHp = new Map();
    /** @type {Set<number>} the props that have burnt */
    this.destroyedProps = new Set();
    this.settings = { ...settings };
    this.mode = MODES[settings.mode] || classic;
    /**
     * PVS culling (snapshot.js) is a per-match switch, so DO/Node parity does not depend on
     * process.env being populated inside the 60 Hz tick. The gate still ORs the env: that keeps
     * a Node process able to toggle culling live, and cannot resurrect it on a host whose
     * process.env never says '1'.
     */
    this.pvsCull = !!pvsCull;
    this.bots = bots || null;
    /** The server chooses the bots (from the humans' rating) and the match is rated: one predicate for both (6.5, 6.7). */
    this.matchmade = !!matchmade;
    /**
     * A new profile's first Quick Play: recruit bots, nobody else seated by Quick Play (6.1).
     * Graveyard keeps it too: a zombies run is private by construction (never matchmade), yet it is
     * still the newcomer's guided match and must hold a slot and refuse its code (4.2).
     */
    this.guided = !!guided && (this.matchmade || this.mode.id === 'zombies');
    /** The first match of a room Quick Play opened (matchFlow.preroundMs). */
    this.quickStart = !!quickStart;
    this.startTime = startTime;
    this.time = startTime;
    this.tick = 0;
    this.phase = PHASE.LOADING;
    this.phaseEndsAt = 0;
    /**
     * The round in play (6.8): 0 until the first round opens (and always 0 in a mode that is not
     * played in rounds), the round's own number once it has.
     */
    this.round = 0;
    /** The match's own clock (6.8): the time limit runs across the rounds, not through each of them. */
    this.matchEndsAt = 0;
    this.loadDeadline = startTime + LOAD_WAIT_MS;
    /** A second human was seated while it loaded: LOAD_WAIT_MS, never a lone opener's QUICK_LOAD_WAIT_MS (matchFlow). */
    this.sharedLoad = false;
    this.liveStartedAt = startTime;
    /** @type {Map<number, any>} id -> MatchPlayer */
    this.players = new Map();
    /** MatchPlayers in ascending id order (the step order rotates over it). */
    this.order = [];
    /** The MatchPlayers that have a brain. */
    this.botPlayers = [];
    this.rotate = 0;
    this.projectiles = [];
    this.projectilePool = [];
    this.nextProjectileId = 1;
    /** The killcam's rewind (6.4): ms the strike being resolved now was rewound by (runCmd), 0 outside one. */
    this.hitLag = 0;
    this.smokes = [];
    this.smokesDirty = true;
    /** The smoke table of the last snapshot (snapshot.js), rebuilt when smokesDirty. @type {number[]} */
    this.smokeRows = [];
    /** The score table of the last fresh snapshot (snapshot.js). @type {number[]} */
    this.scoreTable = [];
    /** Recent explosions, kept so nobody spawns into one: a ring of reused records. */
    this.blasts = [];
    for (let i = 0; i < BLAST_SLOTS; i++) this.blasts.push({ x: 0, y: 0, z: 0, radius: 0, until: -Infinity });
    this.blastHead = 0;
    /** @type {import('../shared/types.js').SweepInfo[]} */
    this.sweeps = [];
    this.teamScores = [0, 0];
    /** The bomb (6.10): Demolition's object. Idle in every other mode. */
    this.bomb = createBomb();
    /** Stronghold (6.11): the ms each side has held the active hill for, towards its next point. */
    this.holdMs = [0, 0];
    /** The match seed (its rotation order is shuffled from it, modes/stronghold.js). */
    this.seed = seed >>> 0;
    /** Ammo drops from a kill (6.4a). Null in Demolition, whose bomb lies where the carrier fell instead. */
    this.ammoDrops = ammoDropsFor(this.mode.id);
    this.nextAmmoDropId = 1;
    /** @type {GameEvent[]} events since the last snapshot */
    this.events = [];
    this.history = new History();
    this.spawnUsedAt = new Map();
    this.firstBlood = false;
    /** MOST WANTED (6.4 "Bounty", bounty.js): the holder (0 = nobody), the kill order of streaks (its tie rule), the threshold. */
    this.bounty = 0;
    this.streakSeq = 0;
    this.bountyStreak = Number.isInteger(bountyStreak) && bountyStreak >= 0 ? bountyStreak : BOUNTY.STREAK;
    this.scoresDirty = true;
    this.lastScoresTick = 0;
    this.flow = createFlowState();
    /** @type {import('../shared/types.js').MatchResult|null} */
    this.result = null;
    this.ended = false;
    this._rng = mulberry32(seed >>> 0);
    this._brainErrorLogged = false;
    this.api = createBotApi(this);
    /** The nav warm-up in hand (null with no/failing bots module): `grid.ready` flips as it lands. @type {any} */
    this.navEntry = null;
    if (this.bots) {
      try {
        this.navEntry = this.bots.prepareBots(this.api) || null;
      } catch (err) {
        this._logError('prepareBots failed; bots will stand still', err);
        this.bots = null;
      }
    }
  }

  /** @returns {number} match-seeded [0, 1) */
  random() {
    return this._rng();
  }

  /**
   * Stamp an event with this tick, queue it for the next snapshot and show it
   * to the bot brains in emission order.
   * @param {any} ev a GameEvent without its stamp
   */
  emit(ev) {
    ev.tick = this.tick;
    this.events.push(ev);
    const bots = this.botPlayers;
    for (let i = 0; i < bots.length; i++) {
      const p = bots[i];
      try {
        p.brain.onEvent(ev);
      } catch (err) {
        this.brainFailed(p, err);
      }
    }
  }

  // ------------------------------------------------------------ roster ---
  _reindex() {
    this.order = [...this.players.values()].sort(byId);
    this.botPlayers = this.order.filter((p) => p.brain);
    this.scoresDirty = true;
  }

  /**
   * Add a human or a bot. A bot is ready at once; a human gets its body after
   * `loaded` (onLoaded).
   * @param {any} roomPlayer the Room's player record
   * @returns {any} the MatchPlayer
   */
  addPlayer(roomPlayer) {
    const existing = this.players.get(roomPlayer.id);
    if (existing) return existing;
    const p = createMatchPlayer(this, roomPlayer);
    this.players.set(p.id, p);
    const accounts = this.room?.manager?.accounts;
    if (accounts && !roomPlayer.isBot && !roomPlayer.spectator && roomPlayer.conn) {
      // A human's active challenges and its XP, for the live ticks and the live level of this match (6.7).
      p.live = accounts.liveChallenges(roomPlayer.conn.identity);
      p.liveXp = accounts.liveXp?.(roomPlayer.conn.identity) || null;
      // Its wall clock is read through the match clock from here (the set beat, the day's end).
      if (p.liveXp) p.liveXp.timeAt = this.time;
      // A fresh profile as the match begins: today's draw, never one a past midnight left behind.
      accounts.sendProfile?.(roomPlayer.conn);
    }
    if (roomPlayer.isBot) {
      p.botDifficulty = this.botDifficultyFor(p.id);
      p.brain = IDLE_BRAIN;
      if (this.bots) {
        try {
          p.brain = this.bots.createBotBrain(this.api, p.id, p.botDifficulty) || IDLE_BRAIN;
        } catch (err) {
          this.brainFailed(p, err);
        }
      }
    }
    this._reindex();
    if (p.loaded && !roomPlayer.spectator && this.phase !== PHASE.LOADING && this.phase !== PHASE.POST) createEntity(this, p);
    return p;
  }

  /**
   * The tier of a bot seated now (6.5): the room's own setting, unless the server chose this match's bots
   * (matchmade): then recruit in a guided match, else from the average hidden rating of the humans in the
   * room right now (each bot its own tier from the mix: rating.js botDifficulty). With no rating known
   * (no accounts, a failing store) the room's setting, as before ratings existed.
   * @param {number} id the bot's player id @returns {string}
   */
  botDifficultyFor(id) {
    if (!this.matchmade) return this.settings.botDifficulty;
    if (this.guided) return 'recruit';
    const avg = this.room ? this.room.humanRating() : null;
    return avg === null ? this.settings.botDifficulty : botDifficulty(id, avg);
  }

  /** @param {number} id */
  removePlayer(id) {
    const p = this.players.get(id);
    if (!p) return;
    clearPvsTarget(this, p);
    // MOST WANTED: a holder who leaves takes no bounty with it (6.4 "Bounty"; after the result nothing moves).
    if (this.phase !== PHASE.POST) bountyOnLeave(this, p);
    // A downed player who leaves bleeds out on the spot, credited to whoever dropped them (6.4 Revive).
    bleedOutOnLeave(this, p);
    // The bomb is never lost (6.10): a carrier who leaves, is kicked, idles out or is dropped
    // for a human leaves it where they stood, exactly as a fallen carrier does. A defuse owned
    // by the departed is lost with them, as it is when its owner dies.
    dropBomb(this, p);
    if (this.bomb.defuseBy === id) {
      this.bomb.defuseMs = 0;
      this.bomb.defuseBy = 0;
    }
    try {
      p.brain?.dispose();
    } catch {
      // a broken brain must not block the removal
    }
    this.players.delete(id);
    this._reindex();
    // Once the result is out the header scores stay what it said, whoever leaves the end screen.
    if (this.phase !== PHASE.POST) this.mode.onRosterChange?.(this);
  }

  /**
   * Queue the cmds of one input message.
   * @param {number} id @param {import('../shared/types.js').InputCmd[]} cmds
   * @returns {boolean} false on a sequence gap (the caller counts a rate-limit violation)
   */
  onInput(id, cmds, ack = 0) {
    // Input still in flight when the match ended is dropped: nothing steps a finished match.
    if (this.ended) return true;
    const p = this.players.get(id);
    if (!p || p.brain) return true;
    // The newest snapshot frame this client rebuilt: the baseline of its next one (snapshot.js).
    p.snapAck = Number.isSafeInteger(ack) && ack > 0 ? ack : 0;
    if (!p.hasEntity) return true;
    return pushCmds(p.cmdQueue, cmds) >= 0;
  }

  /**
   * The client has built the map: give the player its body (in whatever phase the match is).
   * @returns {boolean} whether anything changed (false for a player not in this match, e.g. one
   *   sitting it out, or one already loaded): the room re-sends its state only then
   */
  onLoaded(id) {
    const p = this.players.get(id);
    if (!p || p.loaded) return false;
    p.loaded = true;
    p.room.loaded = true;
    p.lastInputChangeAt = this.time;
    p.idleYaw = p.state.yaw;
    p.idlePitch = p.state.pitch;
    if (!p.room.spectator && this.phase !== PHASE.LOADING && this.phase !== PHASE.POST) createEntity(this, p);
    preroundOnLoad(this);
    return true;
  }

  /** Used by matchFlow when the pre-round starts. */
  createEntity(p) {
    createEntity(this, p);
  }

  /** The `spawn` event for that player's current state (pre-round re-equip in Room.setLoadout). */
  emitSpawn(p) {
    emitSpawn(this, p);
  }

  /**
   * True while this match has bots and their nav grid is still warming up (the bots hold at spawn
   * until it is ready, roam.js): roomState carries it as `botsJoining` so the lobby can say so.
   * @returns {boolean}
   */
  botsJoining() {
    return this.botPlayers.length > 0 && !!this.navEntry?.grid && !this.navEntry.grid.ready;
  }

  /** @returns {MatchInfo} */
  getInfo() {
    return {
      matchId: this.matchId,
      mapId: this.mapDef.id,
      mapHash: this.mapDef.hash,
      mode: this.mode.id,
      scoreLimit: this.settings.scoreLimit,
      timeLimitMs: this.settings.timeLimit * 60000,
      phase: this.phase,
      phaseEndsAt: Math.round(this.phaseEndsAt),
      serverTime: this.room?.now ? this.room.now() : serverNow(),
      tick: this.tick,
      teamScores: [this.teamScores[0], this.teamScores[1]],
      scores: scoreRows(this),
      sweeps: this.sweeps.map((s) => ({ team: s.team, id: s.id, until: Math.round(s.until) })),
      ammoDrops: ammoDropsInfo(this),
      guided: this.guided,
      bounty: this.bounty,
      bomb: bombInfo(this),
      site: siteInfo(this),
      zombies: this.mode.id === 'zombies' ? waveInfoOf(this) : null,
    };
  }

  /**
   * The result is out (the POST tick): release the brains and bodies the summary does not show,
   * and stop the match stepping ever again. The ground stays as it lies for the end screen (6.4a,
   * 6.8): the ammo boxes and the pose history are kept, so `getInfo()` and a late burst's rewind
   * still see the match as it ended. Full teardown is `dispose()`.
   */
  finish() {
    if (this.ended) return;
    this.finished = true;
    for (const p of this.players.values()) clearPvsTarget(this, p);
    for (const p of this.players.values()) {
      try {
        p.brain?.dispose();
      } catch {
        // ignore: the match is going away
      }
    }
    this.players.clear();
    this.order = [];
    this.botPlayers = [];
    this.projectiles.length = 0;
    this.projectilePool.length = 0;
    this.events.length = 0;
    this.smokes.length = 0;
    this.smokeRows = [];
    this.scoreTable = [];
    this.blasts.length = 0;
    if (this.snapTables) this.snapTables.length = 0;
    this.sweeps.length = 0;
    this.spawnUsedAt.clear();
    this.ended = true;
  }

  /**
   * Full teardown: `finish()`'s release, plus the containers a finished match keeps (ammo boxes,
   * history, prop HP). A match that was `finish()`ed already keeps them: the room may still hold
   * it for its summary, and a later `dispose()` (room destroy, a private room's `_closeMatch`)
   * must not take the end screen's ground away.
   */
  dispose() {
    const wasFinished = this.finished;
    this.finish();
    // Mode-owned containers (CRITIQUE 24.3 residual) are attached after construction; empty them too.
    const horde = this.horde;
    if (horde) {
      for (const a of horde.actors) a.route.clear();
      horde.actors.length = 0;
      horde.frames.length = 0;
      horde.cues.length = 0;
      horde.clouds.length = 0;
      horde.rockets.length = 0;
      horde.pendingHits.length = 0;
      horde.pendingBlasts.length = 0;
      horde.shotReveals.clear();
      horde.life.clear();
    }
    if (this.zombies) this.zombies.pendingKinds.length = 0;
    if (this.siteRot) this.siteRot.order.length = 0;
    if (!wasFinished) {
      if (this.ammoDrops) this.ammoDrops.length = 0;
      this.propHp.clear();
      this.destroyedProps.clear();
      this.history.clear();
    }
    this.ended = true;
  }

  // -------------------------------------------------------------- tick ---
  /**
   * One simulation tick at server time `time` (only RoomManager.pump calls
   * this). Order: CONTRACT 6.3.
   * @param {number} time server ms
   */
  step(time) {
    if (this.ended) return;
    this.time = time;
    this.tick += 1;
    const enteredPost = stepPhase(this);
    if (this.ended) return;
    stepPlayers(this);
    stepProjectiles(this, DT);
    // Teammate revive (6.4): bleed-outs and channels, after every player and grenade moved.
    stepRevives(this);
    this.mode.step?.(this);
    // The bomb (6.10): its pickup, its plant, its defuse and its own clock.
    stepBomb(this);
    stepAmmoDrops(this);
    this._expire(time);
    stepRegenAndRespawn(this);
    // hitbox-pose: every snapshot tick (whoever is listening) steps each body's posture on the row a snapshot
    // carries, then the history holds it for rewinds
    const snapTick = enteredPost || this.tick % SNAPSHOT_EVERY === 0;
    if (snapTick) stepPostures(this);
    this.history.record(time, this.players);
    if (snapTick) this.history.patchPosture();
    if (snapTick) sendSnapshots(this);
    // After the forced snapshot, so every client has seen the deciding kill first.
    if (enteredPost) {
      // To the humans who played it only: a player still on the summary of an earlier match keeps it.
      const end = encode(S2C.MATCH_END, { result: this.result });
      for (const p of this.order) if (p.room.conn) p.room.conn.send(end);
      // What each human earned is frozen now and recorded after the tick (6.7).
      this.room?.onMatchResult?.(this);
      // The match is over: the room puts its players on their summaries and stops stepping it.
      this.room?.onMatchFinished?.(this);
    }
  }

  /** Step 5: smoke clouds and sweeps that have run out. */
  _expire(time) {
    const smokes = this.smokes;
    for (let i = smokes.length - 1; i >= 0; i--) {
      if (smokes[i].until <= time) {
        smokes.splice(i, 1);
        this.smokesDirty = true;
      }
    }
    const sweeps = this.sweeps;
    for (let i = sweeps.length - 1; i >= 0; i--) if (sweeps[i].until <= time) sweeps.splice(i, 1);
  }

  /** Remember an explosion so spawn selection keeps clear of it for a moment. */
  addBlast(x, y, z, radius, until) {
    const b = this.blasts[this.blastHead];
    this.blastHead = (this.blastHead + 1) % this.blasts.length;
    b.x = x;
    b.y = y;
    b.z = z;
    b.radius = radius;
    b.until = until;
  }

  // --------------------------------------------------------------- bots ---
  /**
   * Queue a HeardSound for every bot within earshot (BotMatchApi.heard).
   * @param {'gunfire'|'explosion'|'footstep'|'reload'|'bounce'} kind
   */
  hear(kind, x, y, z, sourceId, team, loudness) {
    hearSound(this, kind, x, y, z, sourceId, team, loudness);
  }

  /** A brain threw: it is replaced by the idle substitute; the error is logged once per match. */
  brainFailed(p, err) {
    if (!this._brainErrorLogged) {
      this._brainErrorLogged = true;
      this._logError(`bot brain ${p.id} failed; it now stands still`, err);
    }
    p.brain = IDLE_BRAIN;
  }

  _logError(message, err) {
    if (this.room?.logError) this.room.logError(`match #${this.matchId}: ${message}`, err);
    else console.error(`[match ${this.matchId}] ${message}`, err);
  }
}
