// Client-side prediction of the local player (CONTRACT 7.5): the cmd ring, the
// fixed step through the shared simulation and reconciliation against the
// authoritative state. Pure: no DOM, no ctx; the world is passed in.
//
// Reconciliation keeps the state predicted after every cmd. A snapshot whose
// `self` equals the state remembered for its `ack` proves the whole
// prediction since then (the simulation is deterministic), so nothing is
// replayed; only a real difference re-runs the unacknowledged cmds on top of
// the server state. The outcome is exactly the contract's "copy self, replay,
// compare" at a fraction of the cost.

import { DT, ANGLE_DECIMALS, PITCH_LIMIT } from '../../../shared/constants.js';
import { clamp, roundTo, wrapAngle } from '../../../shared/math.js';
import { stepPlayer } from '../../../shared/sim/playerSim.js';
import {
  PLAYER_STATE_FIELDS, createPlayerState, copyPlayerState, playerStatesEqual, createInputCmd, createSimOut, resetSimOut,
} from '../../../shared/playerState.js';
import { cmdSlot } from '../../../shared/protocol.js';
import { gunGameSlot } from '../../../shared/gungame.js';

/** @typedef {import('../../../shared/types.js').PlayerState} PlayerState */
/** @typedef {import('../../../shared/types.js').InputCmd} InputCmd */

/** Cmds (and predicted states) remembered: two seconds of play. */
export const CMD_RING = 120;

/** reconcile() results. */
export const RECONCILE = Object.freeze({ IN_SYNC: 0, CORRECTED: 1, ADOPTED: 2 });

/** Names of the PlayerState fields in which two states differ. */
export function diffStateFields(a, b) {
  const names = [];
  for (let i = 0; i < PLAYER_STATE_FIELDS.length; i++) {
    const name = PLAYER_STATE_FIELDS[i][0];
    const kind = PLAYER_STATE_FIELDS[i][1];
    const same = kind === 'n2' || kind === 'w2' ? a[name][0] === b[name][0] && a[name][1] === b[name][1] : a[name] === b[name];
    if (!same) names.push(name);
  }
  return names;
}

export function createPrediction() {
  const cur = createPlayerState();
  const prev = createPlayerState();
  const scratch = createPlayerState();
  const out = createSimOut();
  const scratchOut = createSimOut();
  /** @type {InputCmd[]} */
  const cmds = Array.from({ length: CMD_RING }, createInputCmd);
  /** history[seq % CMD_RING] = the predicted state after cmd `seq`. */
  const history = Array.from({ length: CMD_RING }, () => createPlayerState());
  /** What the last correction changed: the render error, and whether it was a death or a respawn. */
  const correction = { dx: 0, dy: 0, dz: 0, died: false, respawned: false };
  /**
   * Dev counters (`game.netstats`): how often a snapshot disagreed with the
   * prediction, in which PlayerState fields, and the last disagreement as
   * `field predicted -> server`. On a healthy connection only joins, deaths
   * and respawns show up here.
   */
  const stats = { reconciles: 0, corrections: 0, replays: 0, fields: /** @type {Record<string, number>} */ ({}), last: '' };
  let hasEntity = false;
  let seq = 0;
  /** Cmds up to this seq were built for an earlier entity and are never replayed. */
  let baseSeq = 0;
  /** Last cmd seq a snapshot acknowledged. Unacked cmds are the ones after it. */
  let lastAck = 0;
  /**
   * Gun Game rung the server has told us. 0 means this prediction is not in Gun Game,
   * and the cmd slot is whatever the caller asked for. The ladder slot comes from the
   * rung, never from the predicted `cur.slot`: a reconcile that holsters back to the
   * old gun would otherwise keep asking for it.
   */
  let gunRung = 0;

  /** Take a full server state as the truth (first entity of a match, offline spawn). */
  function adopt(state) {
    copyPlayerState(cur, state);
    copyPlayerState(prev, state);
    hasEntity = true;
    baseSeq = seq;
    lastAck = seq;
  }

  function drop() {
    hasEntity = false;
    baseSeq = seq;
  }

  /** Point every cmd the server has not acknowledged at `slot`. */
  function rewriteUnacked(slot) {
    const want = cmdSlot(slot);
    const first = Math.max(lastAck + 1, baseSeq + 1, seq - CMD_RING + 1);
    for (let s = first; s <= seq; s++) {
      const cmd = cmds[s % CMD_RING];
      if (cmd.seq === s) cmd.slot = want;
    }
  }

  /**
   * The local Gun Game rung, from a `rung` event (0 leaves Gun Game).
   * A change rewrites the unacked ring: those cmds already left carrying the old
   * slot, and the server clamps them to the new one. Replaying them unclamped
   * starts a holster back to the gun the promotion just took away.
   * @param {number} rung 1-based, or 0 when this match is not Gun Game
   */
  function setGunRung(rung) {
    const next = rung | 0;
    if (next === gunRung) return;
    gunRung = next;
    if (next > 0) rewriteUnacked(gunGameSlot(next));
  }

  /**
   * One fixed step: build the cmd for `seq + 1`, predict with it, remember both.
   * A dead player sends buttons 0. The dead slot is 0, except in Gun Game, where
   * it is the rung's slot: the server clamps to that, and replaying a 0 would
   * holster the knife into the lobby primary. Outside the LIVE phase the buttons
   * are cleared; look stays free in every case.
   * @param {import('../../../shared/sim/world.js').CollisionWorld} world
   * @param {number} yaw @param {number} pitch view angles (quantised here)
   * @param {number} rt server ms remote players are drawn at this frame
   * @param {number} buttons BUTTON bits from the input devices
   * @param {number} slot desired weapon slot
   * @param {boolean} live the match phase is LIVE
   * @returns {InputCmd} the cmd that was stepped (also at cmds[seq % CMD_RING])
   */
  function step(world, yaw, pitch, rt, buttons, slot, live) {
    copyPlayerState(prev, cur);
    seq += 1;
    const cmd = cmds[seq % CMD_RING];
    cmd.seq = seq;
    cmd.yaw = roundTo(wrapAngle(yaw), ANGLE_DECIMALS);
    cmd.pitch = roundTo(clamp(pitch, -PITCH_LIMIT, PITCH_LIMIT), ANGLE_DECIMALS);
    cmd.rt = rt > 0 ? Math.round(rt) : 0;
    if (!cur.alive) {
      cmd.buttons = 0;
      cmd.slot = gunRung > 0 ? cmdSlot(gunGameSlot(gunRung)) : 0;
    } else {
      cmd.buttons = live ? buttons : 0;
      // The server applies the same rule to the wire value (readCmd), so prediction steps what it will.
      // Gun Game: the rung, not the predicted slot. runCmd clamps the same way from MatchPlayer.rung.
      cmd.slot = cmdSlot(gunRung > 0 ? gunGameSlot(gunRung) : slot);
    }
    resetSimOut(out);
    stepPlayer(cur, cmd, world, DT, out);
    copyPlayerState(history[seq % CMD_RING], cur);
    return cmd;
  }

  /**
   * Apply the authoritative state of a snapshot.
   * @param {PlayerState} self the recipient's state after cmd `ack`
   * @param {number} ack last cmd seq the server applied
   * @param {import('../../../shared/sim/world.js').CollisionWorld|null} world
   * @param {boolean} [predicting] false while no fixed steps run (loading, post-match): the
   *   server state is simply taken over and nothing counts as a misprediction
   * @returns {number} RECONCILE.*; after CORRECTED, `correction` describes the change
   */
  function reconcile(self, ack, world, predicting = true) {
    if (!hasEntity) {
      adopt(self);
      return RECONCILE.ADOPTED;
    }
    if (ack > lastAck) lastAck = ack;
    stats.reconciles += 1;
    // Fast path: the server state equals what was predicted after `ack`.
    // (health and team are the server's alone: damage and regeneration are
    // never predicted, so they never count as a divergence.)
    if (ack > baseSeq && ack <= seq && seq - ack < CMD_RING) {
      const h = history[ack % CMD_RING];
      if (h.lastSeq === ack) {
        copyPlayerState(scratch, self);
        scratch.health = h.health;
        scratch.team = h.team;
        if (playerStatesEqual(scratch, h)) {
          cur.health = self.health;
          cur.team = self.team;
          return RECONCILE.IN_SYNC;
        }
      }
    }
    // Replay everything the server has not seen yet on top of its state. No
    // events are emitted here: the scratch SimOut is thrown away.
    copyPlayerState(scratch, self);
    if (world) {
      stats.replays += 1;
      const first = Math.max(ack + 1, baseSeq + 1, seq - CMD_RING + 1);
      for (let s = first; s <= seq; s++) {
        const cmd = cmds[s % CMD_RING];
        if (cmd.seq !== s) continue;
        resetSimOut(scratchOut);
        stepPlayer(scratch, cmd, world, DT, scratchOut);
        copyPlayerState(history[s % CMD_RING], scratch);
      }
    }
    cur.health = scratch.health;
    cur.team = scratch.team;
    if (playerStatesEqual(scratch, cur)) return RECONCILE.IN_SYNC;
    if (predicting) {
      stats.corrections += 1;
      const changed = diffStateFields(scratch, cur);
      for (let i = 0; i < changed.length; i++) stats.fields[changed[i]] = (stats.fields[changed[i]] || 0) + 1;
      stats.last = `ack ${ack} seq ${seq}: ${changed.map((name) => `${name} ${cur[name]} -> ${scratch[name]}`).join(', ')}`;
    }
    correction.dx = cur.x - scratch.x;
    correction.dy = cur.y - scratch.y;
    correction.dz = cur.z - scratch.z;
    correction.died = cur.alive && !scratch.alive;
    correction.respawned = !cur.alive && scratch.alive;
    // Keep the interpolation span of this frame: prev moves with cur.
    const px = prev.x - cur.x;
    const py = prev.y - cur.y;
    const pz = prev.z - cur.z;
    copyPlayerState(cur, scratch);
    copyPlayerState(prev, scratch);
    prev.x += px;
    prev.y += py;
    prev.z += pz;
    return RECONCILE.CORRECTED;
  }

  return {
    cur,
    prev,
    out,
    cmds,
    stats,
    correction,
    adopt,
    drop,
    step,
    reconcile,
    setGunRung,
    hasEntity: () => hasEntity,
    getSeq: () => seq,
  };
}
