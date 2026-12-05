// What one bot knows about the people around it: who it can see (a field of
// view cone, then the match's own line-of-sight test, which also stops at
// smoke and at what hides without stopping bullets: bushes, cloth, sign
// panels), who it has noticed, where it last saw each enemy, and what it has
// heard. Seeing is not noticing: awareness of a figure in view builds up over
// a reaction time (longer for a small, still figure in the corner of the eye,
// shorter for one that is firing) and fades again when the figure is out of
// view, so glimpses add up and a glance is not enough. Nothing here reads more
// of the match than BotMatchApi offers, and nothing is noticed through a wall.

import { eyeHeight } from '../../shared/pose.js';
import { angleDiff } from '../../shared/math.js';

const MAX_ID = 256;
/** RISE: a downed enemy nearer than this (metres) is the target to finish... */
export const FINISH_REACH = 30;
/**
 * ...ahead of anyone up to this much nearer (and of whoever is shooting at the bot), when this bot
 * may finish it: one member of a side finishes a downed enemy (team.js Side.mayFinish).
 */
const FINISH_PULL = 25;
/** RISE: hurt by an enemy on its feet within this (ms), a bot finishes nobody: it turns to the shooter. */
export const FINISH_HURT_MS = 1500;
/**
 * RISE: under this health a bot does not walk up to a kneeling gun (fight.js): it finishes from where it is,
 * and takes no finish more than twice its tier's finishFrom away (it would only spray it; a fit member may).
 */
export const FINISH_WALK_HEALTH = 50;
/** RISE: a downed enemy a bot gave up finishing (it could not get at it: fight.js) is no finish of its own this long (ms). */
export const FINISH_LEAVE_MS = 4000;
/**
 * MOST WANTED (6.4 "Bounty"): the bounty's holder counts this much nearer (metres) when a bot picks whom to fight:
 * a tie-breaker between close options, less than sticking with the current target (7) or answering whoever shoots
 * at the bot (9), so it never pulls a bot off the fight it is in.
 */
export const WANTED_PULL = 4;
/** An enemy firing with its view within this (radians) of a bot is firing at it. */
const FIRING_AT = 0.35;

/** Is this enemy (a BotPlayerView) firing at me, as anyone can tell from its muzzle and the way it faces? */
export function firingAt(p, me) {
  return p.firing === true && Math.abs(angleDiff(p.yaw, Math.atan2(-(me.x - p.x), -(me.z - p.z)))) < FIRING_AT;
}
/**
 * A noticed enemy that slips out of sight stays "in contact" this long (ms):
 * a pillar is not an escape. Meanwhile the bot works from where it last saw
 * the enemy (lastX/Y/Z), never from where the enemy really is.
 */
const LOST_GRACE_MS = 800;
/** Nobody takes longer than this to notice a man standing in plain view (seconds). */
const NOTICE_MAX = 3.2;
/** Awareness lost per second out of view. */
const AWARE_FADE = 0.3;
/** Enemies are tested in rotation, each once every this many ticks; the current target every tick. */
const STAGGER = 3;
/** Within this distance an enemy is felt even outside the view cone (footfall, breathing, a shadow). */
const TOUCH_RANGE = 3.2;

export const ALERT = Object.freeze({ NONE: 0, FOOTSTEP: 1, RADIO: 2, GUNFIRE: 3, EXPLOSION: 4, DAMAGE: 5 });

export class Senses {
  /**
   * @param {import('../../shared/types.js').BotMatchApi} api
   * @param {number} id this bot
   * @param {import('./skill.js').Skill} skill
   */
  constructor(api, id, skill) {
    this.api = api;
    this.id = id;
    this.skill = skill;
    /** Raw sight this check: in the cone with a clear line. */
    this.visible = new Uint8Array(MAX_ID);
    /** Server ms the current unbroken sight of an enemy began (0 = not in sight). */
    this.visibleSince = new Float64Array(MAX_ID);
    /** Awareness of each enemy, 0..1: it builds while the enemy is in view and is noticing at 1. */
    this.aware = new Float32Array(MAX_ID);
    /** This bot's quickness on each enemy this time round (a factor on the reaction time). */
    this.quick = new Float32Array(MAX_ID).fill(1);
    /** Server ms each enemy was last tested for sight (tests are staggered). */
    this.testedAt = new Float64Array(MAX_ID);
    this.noticed = new Uint8Array(MAX_ID);
    /** Server ms an enemy was last seen while noticed (0 = never this life). */
    this.seenAt = new Float64Array(MAX_ID);
    this.lastX = new Float32Array(MAX_ID);
    this.lastY = new Float32Array(MAX_ID);
    this.lastZ = new Float32Array(MAX_ID);
    this.lastVx = new Float32Array(MAX_ID);
    this.lastVz = new Float32Array(MAX_ID);
    /** Number of enemies noticed right now. */
    this.contacts = 0;
    /** Living enemies in the match (the scoreboard's knowledge, not sight). */
    this.enemies = 0;
    /** The most pressing thing heard or felt that is not yet explained by sight. */
    this.alertKind = ALERT.NONE;
    this.alertAt = 0;
    this.alertX = 0;
    this.alertY = 0;
    this.alertZ = 0;
    this.alertId = 0;
    /** Who last hurt this bot, and when (felt at once). */
    this.attackerId = 0;
    this.hurtAt = -1e9;
    /**
     * Where the last hit came from as this bot knows it, and since when: after the tier's hurtDelay, and off
     * by up to hurtError either way for a hit it did not see (the damage alert carries the same).
     */
    this.hurtId = 0;
    this.hurtKnownAt = -1e9;
    this.hurtX = 0;
    this.hurtY = 0;
    this.hurtZ = 0;
    /** A hit not placed yet: when it will be (0 = none) and where it will seem to have come from. */
    this.hurtPendingAt = 0;
    this.pendingId = 0;
    this.pendingX = 0;
    this.pendingY = 0;
    this.pendingZ = 0;
    /** The last grenade bounce heard (grenade.js runs from the frags it knows of). */
    this.bounceAt = -1e9;
    this.bounceX = 0;
    this.bounceY = 0;
    this.bounceZ = 0;
    /** RISE: the downed enemy this bot's last pickTarget took to finish (it holds the side's claim), or 0. */
    this.finishId = 0;
    /** RISE: when this bot last gave up finishing each downed enemy (leaveFinish). */
    this.leftAt = new Float64Array(MAX_ID).fill(-1e9);
    /** This think's BotMatchApi.players() (fetched once a think; never kept beyond it). */
    this.players = [];
    /** BotMatchApi.canSee(me, focusId) of this tick, when update() had to ask for it (else -1): fight() need not ask twice. */
    this.focusSeen = -1;
    this.focusId = 0;
    /** BotMatchApi.sightMask(me, focusId) of this tick, valid with focusSeen: what of the enemy being fought shows. */
    this.focusMask = 0;
  }

  /** Forget everything (a new life starts with a clean slate). */
  reset() {
    this.visible.fill(0);
    this.visibleSince.fill(0);
    this.aware.fill(0);
    this.testedAt.fill(0);
    this.noticed.fill(0);
    this.seenAt.fill(0);
    this.contacts = 0;
    this.alertKind = ALERT.NONE;
    this.alertAt = 0;
    this.attackerId = 0;
    this.hurtAt = -1e9;
    this.hurtId = 0;
    this.hurtKnownAt = -1e9;
    this.hurtPendingAt = 0;
    this.bounceAt = -1e9;
    this.finishId = 0;
    this.leftAt.fill(-1e9);
  }

  /**
   * RISE: this bot gives up finishing a downed enemy it cannot get at (fight.js FINISH_STUCK_MS): the claim is let go,
   * and for FINISH_LEAVE_MS that enemy is no finish of this bot's (a team-mate may take it).
   */
  leaveFinish(enemyId, now, side) {
    if (enemyId <= 0 || enemyId >= MAX_ID) return;
    this.leftAt[enemyId] = now;
    if (this.finishId === enemyId) this.finishId = 0;
    if (side) side.releaseFinish(enemyId, this.id);
  }

  /** Raise an alert unless a more pressing, fresher one is already standing. */
  alert(kind, x, y, z, sourceId, now) {
    if (this.alertKind > kind && now - this.alertAt < 1500) return;
    this.alertKind = kind;
    this.alertAt = now;
    this.alertX = x;
    this.alertY = y;
    this.alertZ = z;
    this.alertId = sourceId;
  }

  clearAlert() {
    this.alertKind = ALERT.NONE;
  }

  /**
   * The bot was hit from (sx, sy, sz). It feels it at once; where from it knows after its tier's hurtDelay
   * (plus up to hurtDelayRand), and as a direction off by up to hurtError either way (recruits: 0.3-0.5 s,
   * 30 degrees; veterans: at once, exactly). Then the damage alert is raised there.
   * @param {number} [meX] @param {number} [meZ] where the bot stands (the error turns about it)
   */
  hurt(attackerId, sx, sy, sz, now, meX = sx, meZ = sz) {
    this.attackerId = attackerId;
    this.hurtAt = now;
    const skill = this.skill;
    // Shot by someone already in view: the eyes place it, at once and exactly.
    const seen = attackerId > 0 && attackerId < MAX_ID && this.visibleSince[attackerId] > 0;
    let x = sx;
    let z = sz;
    if (skill.hurtError > 0 && !seen) {
      const a = (this.api.random() * 2 - 1) * skill.hurtError;
      const dx = sx - meX;
      const dz = sz - meZ;
      const c = Math.cos(a);
      const s = Math.sin(a);
      x = meX + dx * c - dz * s;
      z = meZ + dx * s + dz * c;
    }
    this.pendingId = attackerId;
    this.pendingX = x;
    this.pendingY = sy;
    this.pendingZ = z;
    if (!seen && (skill.hurtDelay > 0 || skill.hurtDelayRand > 0)) {
      // Already waiting to place an earlier hit: this one is placed with it.
      if (this.hurtPendingAt === 0) this.hurtPendingAt = now + (skill.hurtDelay + this.api.random() * skill.hurtDelayRand) * 1000;
    } else this._placeHurt(now);
    // Being shot by someone already in view cuts the reaction short.
    if (attackerId > 0 && attackerId < MAX_ID && this.visibleSince[attackerId] > 0 && this.aware[attackerId] < 0.85) this.aware[attackerId] = 0.85;
  }

  /** The hit is placed: where it came from, as the bot knows it, and the damage alert there. */
  _placeHurt(now) {
    this.hurtPendingAt = 0;
    this.hurtId = this.pendingId;
    this.hurtKnownAt = now;
    this.hurtX = this.pendingX;
    this.hurtY = this.pendingY;
    this.hurtZ = this.pendingZ;
    this.alert(ALERT.DAMAGE, this.hurtX, this.hurtY, this.hurtZ, this.hurtId, now);
  }

  /**
   * One tick of seeing and hearing.
   * @param {import('../../shared/types.js').PlayerState} me
   * @param {number} now server ms @param {number} tick
   * @param {number} yaw @param {number} pitch where the bot is looking
   * @param {boolean} blind flashed: sees nothing
   * @param {number} focusId the enemy being fought (tested every tick), or 0
   */
  update(me, now, tick, yaw, pitch, blind, focusId) {
    const api = this.api;
    const id = this.id;
    const skill = this.skill;
    if (this.hurtPendingAt > 0 && now >= this.hurtPendingAt) this._placeHurt(now);
    const players = this.players = api.players();
    this.focusSeen = -1;
    this.focusId = focusId;
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    const eyeY = me.y + eyeHeight(me.crouchT);
    const range = skill.viewRange;
    let contacts = 0;
    let enemies = 0;
    for (let i = 0; i < players.length; i++) {
      const p = players[i];
      const pid = p.id;
      if (pid === id || pid >= MAX_ID) continue;
      if (!p.alive || !api.isEnemy(id, pid)) {
        if (this.noticed[pid] || this.visibleSince[pid] > 0) this._lose(pid);
        // A dead enemy is not hunted.
        if (!p.alive) this.seenAt[pid] = 0;
        continue;
      }
      enemies++;
      if (pid !== focusId && (pid + tick) % STAGGER !== 0) {
        contacts += this.noticed[pid];
        continue;
      }
      const dx = p.x - me.x;
      const dz = p.z - me.z;
      const dy = p.y + 1.2 - eyeY;
      const flat = Math.sqrt(dx * dx + dz * dz);
      let sees = false;
      let cosAng = 1;
      if (!blind && flat < range) {
        cosAng = flat > 1e-3 ? (dx * fx + dz * fz) / flat : 1;
        // The view is a cone, not a slab: steep angles up or down fall outside it too.
        const steep = Math.abs(Math.atan2(dy, flat + 1e-3) - pitch) > 0.95;
        if ((cosAng >= skill.fovCos && !steep) || flat < TOUCH_RANGE) {
          if (pid === focusId) {
            // The enemy being fought: which parts show, for the aim (fight.js aims only at those).
            const mask = api.sightMask(id, pid);
            sees = mask !== 0;
            this.focusSeen = sees ? 1 : 0;
            this.focusMask = mask;
          } else sees = api.canSee(id, pid);
        }
      }
      this.visible[pid] = sees ? 1 : 0;
      // Seconds since this enemy was last looked for (a tick for the one being fought, a few for the others).
      let elapsed = (now - this.testedAt[pid]) * 0.001;
      if (elapsed > 0.1) elapsed = 0.1;
      this.testedAt[pid] = now;
      if (sees) {
        if (this.visibleSince[pid] === 0) {
          this.visibleSince[pid] = now;
          if (this.aware[pid] <= 0) this.quick[pid] = 0.75 + 0.5 * api.random();
        }
        if (this.aware[pid] < 1) this.aware[pid] += elapsed / (this._noticeDelay(p, flat, cosAng, now) * this.quick[pid]);
        if (this.aware[pid] >= 1) {
          this.aware[pid] = 1;
          this.noticed[pid] = 1;
          this.seenAt[pid] = now;
          this.lastX[pid] = p.x;
          this.lastY[pid] = p.y;
          this.lastZ[pid] = p.z;
          this.lastVx[pid] = p.vx;
          this.lastVz[pid] = p.vz;
          if (this.alertId === pid) this.alertKind = ALERT.NONE;
        }
      } else {
        this.visibleSince[pid] = 0;
        // Out of view, a half-formed impression fades over a few seconds.
        const left = this.aware[pid] - elapsed * AWARE_FADE;
        this.aware[pid] = left > 0 ? left : 0;
        if (this.noticed[pid] && now - this.seenAt[pid] > LOST_GRACE_MS) this.noticed[pid] = 0;
      }
      contacts += this.noticed[pid];
    }
    this.contacts = contacts;
    this.enemies = enemies;
    this._hear(me, now);
  }

  /**
   * Seconds an enemy has to be in view, as things stand this instant, for the
   * bot to notice it. A figure that is small in the view (far away) or out in
   * the corner of the eye takes long to pick out; movement and above all
   * muzzle flash draw the eye; someone the bot expects is found fast.
   */
  _noticeDelay(p, flat, cosAng, now) {
    const skill = this.skill;
    let delay = skill.reaction;
    const far = flat / skill.spotRange;
    delay *= 1 + far * far * 1.5;
    const edge = (1 - cosAng) / (1 - skill.fovCos);
    if (edge > 0.25) delay *= 1 + (edge > 1 ? 1 : edge) * 0.9;
    if (p.firing) delay *= 0.4;
    else {
      const speed2 = p.vx * p.vx + p.vz * p.vz;
      if (speed2 > 9) delay *= 0.8;
      else if (speed2 < 0.3 && p.crouchT > 0.5) delay *= 1.35;
    }
    // Expected: seen a moment ago, or already looking for whoever made that noise.
    if (this.seenAt[p.id] > 0 && now - this.seenAt[p.id] < 3000) delay *= 0.4;
    else if (this.alertKind !== ALERT.NONE && now - this.alertAt < 3000) delay *= 0.65;
    return delay < NOTICE_MAX ? delay : NOTICE_MAX;
  }

  _lose(pid) {
    this.visible[pid] = 0;
    this.visibleSince[pid] = 0;
    this.aware[pid] = 0;
    this.noticed[pid] = 0;
  }

  /** Drain the heard-sound feed into alerts. */
  _hear(me, now) {
    const api = this.api;
    const sounds = api.heard(this.id);
    if (sounds.length === 0) return;
    const skill = this.skill;
    for (let i = 0; i < sounds.length; i++) {
      const s = sounds[i];
      const src = s.sourceId;
      if (src === this.id) continue;
      const hostile = src > 0 ? api.isEnemy(this.id, src) : true;
      if (!hostile) continue;
      if (s.kind === 'bounce') {
        // A grenade landing within earshot: where, for grenade.js (heard or not, as anything else is).
        if (api.random() <= skill.hearing) {
          this.bounceAt = now;
          this.bounceX = s.x;
          this.bounceY = s.y;
          this.bounceZ = s.z;
        }
        continue;
      }
      // Already looking at whoever made it: nothing new.
      if (src > 0 && src < MAX_ID && this.noticed[src]) continue;
      if (api.random() > skill.hearing) continue;
      const dx = s.x - me.x;
      const dz = s.z - me.z;
      const dist = Math.sqrt(dx * dx + dz * dz);
      // A sound gives a direction and a rough distance, not a position.
      const blur = dist * 0.12;
      const x = s.x + (api.random() - 0.5) * 2 * blur;
      const z = s.z + (api.random() - 0.5) * 2 * blur;
      if (s.kind === 'gunfire') this.alert(ALERT.GUNFIRE, x, s.y, z, src, now);
      else if (s.kind === 'explosion') this.alert(ALERT.EXPLOSION, x, s.y, z, src, now);
      else if (s.kind === 'footstep' || s.kind === 'reload') this.alert(ALERT.FOOTSTEP, x, s.y, z, src, now);
    }
  }

  /**
   * The enemy to fight: nearest noticed one, sticking with the current target
   * and favouring whoever is shooting at this bot. Spawn-protected enemies
   * come last (they cannot be hurt). RISE: a downed enemy in reach comes
   * first for the one member of the side that may finish it (`side`, team.js:
   * the pick claims it, `finishId`); for the others it is no target unless it
   * is the one shooting at them; and nobody finishes anyone while an enemy on
   * its feet is shooting at it. On its knees a bot claims nothing. MOST WANTED: the bounty's
   * holder counts WANTED_PULL nearer (a close call goes its way).
   * @param {import('../../shared/types.js').PlayerState} me
   * @param {number} currentId @param {number} now
   * @param {any} [side] the bot's side board (team.js), or null
   * @returns {number} player id or 0
   */
  pickTarget(me, currentId, now, side = null) {
    const id = this.id;
    const wasFinishing = this.finishId;
    this.finishId = 0;
    const players = this.players;
    let best = 0;
    let bestScore = Infinity;
    let bestPull = false;
    let bestDist = 0;
    if (this.contacts > 0) {
      // Shot at lately, and by an enemy on its feet? Then this is no time to finish anyone.
      const shotLately = this.attackerId > 0 && now - this.hurtAt < FINISH_HURT_MS;
      let shotByStanding = false;
      if (shotLately) {
        for (let i = 0; i < players.length; i++) {
          if (players[i].id === this.attackerId) {
            shotByStanding = players[i].alive && !players[i].downed;
            break;
          }
        }
      }
      for (let i = 0; i < players.length; i++) {
        const p = players[i];
        const pid = p.id;
        if (pid >= MAX_ID || !this.noticed[pid] || !p.alive) continue;
        const dx = p.x - me.x;
        const dy = p.y - me.y;
        const dz = p.z - me.z;
        const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
        let score = dist;
        if (pid === currentId) score -= 7;
        if (pid === this.attackerId && now - this.hurtAt < 3000) score -= 9;
        let pull = false;
        if (p.protected) score += 500;
        else if (p.downed) {
          // RISE: a downed enemy within reach is finished before anything else (unless its grace still runs)...
          if (me.downed) {
            // ...from the knees by anyone (a kill there is a rise),
            if (score < FINISH_REACH) score -= FINISH_PULL;
          } else if (shotByStanding) {
            // ...never with an enemy on its feet shooting at this bot,
            continue;
          } else if ((side !== null && !side.mayFinish(pid, id, dist, now)) || (me.health < FINISH_WALK_HEALTH && dist > this.skill.finishFrom * 2) || now - this.leftAt[pid] < FINISH_LEAVE_MS) {
            // ...and by one member of the side, one that can walk up to it or is near: the rest leave it be
            // unless it is shooting at them.
            if (!((shotLately && pid === this.attackerId) || firingAt(p, me))) continue;
          } else if (score < FINISH_REACH) {
            score -= FINISH_PULL;
            pull = true;
          }
        }
        if (p.wanted) score -= WANTED_PULL;
        if (score < bestScore) {
          bestScore = score;
          best = pid;
          bestPull = pull;
          bestDist = dist;
        }
      }
    }
    if (bestPull) {
      this.finishId = best;
      if (side !== null) side.claimFinish(best, id, bestDist, now);
    }
    if (wasFinishing !== 0 && wasFinishing !== this.finishId && side !== null) side.releaseFinish(wasFinishing, id);
    return best;
  }

  /**
   * The freshest lost contact worth hunting: an enemy seen within `memoryMs`
   * that is no longer noticed.
   * @returns {number} player id or 0
   */
  freshestLost(now, memoryMs) {
    let best = 0;
    let bestAt = now - memoryMs;
    const seenAt = this.seenAt;
    for (let pid = 1; pid < MAX_ID; pid++) {
      if (seenAt[pid] > bestAt && !this.noticed[pid]) {
        bestAt = seenAt[pid];
        best = pid;
      }
    }
    return best;
  }
}
