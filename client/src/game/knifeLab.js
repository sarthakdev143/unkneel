// Training's knife lab (CONTRACT 9.3 "Knife variants"): three knives to flip between live with K, so
// the owner can choose one by feel. A chunk of its own: the offline authority (offline.js) imports it
// when Training starts, so no online player ever downloads it, and online nothing listens for K and
// the knife is always A. The client is its own authority in Training, so a variant may change the
// knife's timing, reach, lunge and damage as well as how it looks, sounds and kicks; the variant on
// goes into the shared registry (shared/knifeVariants.js), which meleeParams and the view, audio,
// fx, soldiers and HUD read.
//
//   A Current  today's knife.
//   B Snappy   a quick slash: 0.06 s wind-up, a 0.42 s repeat, a 0.6 m lunge onto a body within 2.6 m
//              in the cone, a 70 ms hit-stop, a low thump under the hit, a hard flinch, more blood, a
//              bigger kick on a hit than on a miss.
//   C Heavy    A's slash; the stab is a deliberate heavy blow: a 0.36 s wind-up, a 1.2 m lunge, 150
//              from the side or behind, 75 from the front (two to kill), a 90 ms hit-stop, a deep
//              thump, the hardest flinch.
//
// K cycles A -> B -> C -> A; a press while a swing runs waits for it to end (a swing never changes
// its numbers half way), and disposing the lab puts A back on. The HUD's practice tally shows the
// toast and the variant (ui/hud/practice.js reads knifeVariant()).

import { DT, HITBOX, MOVE } from '../../../shared/constants.js';
import { MELEE, meleeParams } from '../../../shared/weapons.js';
import { meleeDamage } from '../../../shared/ballistics.js';
import { chestHeight, getEyePos, hullHeight } from '../../../shared/pose.js';
import { detSinCos } from '../../../shared/math.js';
import { createMoveResult } from '../../../shared/sim/world.js';
import { KNIFE_A, knifeKindKey, knifeVariant, setKnifeVariant } from '../../../shared/knifeVariants.js';

function deepFreeze(o) {
  for (const v of Object.values(o)) if (v && typeof v === 'object') deepFreeze(v);
  return Object.freeze(o);
}

/** A victim that faces its attacker within this angle either way takes a variant's front damage. */
export const FRONT_ANGLE = 60 * (Math.PI / 180);
const FRONT_COS = 0.5;

const SNAPPY_FEEL = { hitStopMs: 70, kick: 1.9, missKick: 0.35, flinch: 4, puffs: 2, fleshRate: 0.9, thumpGain: 0.55, thumpRate: 0.8 };

/** @type {ReadonlyArray<import('../../../shared/knifeVariants.js').KnifeVariant>} */
export const KNIFE_VARIANTS = Object.freeze([
  KNIFE_A,
  deepFreeze({
    id: 'B',
    name: 'Snappy',
    attacks: { slash: { ...MELEE.slash, strikeDelay: 0.06, cooldown: 0.42, swingTime: 0.34 } },
    lunge: { slash: { dist: 0.6, time: 0.1, range: 2.6, always: false } },
    frontDamage: {},
    // Its whoosh runs faster too: the cut peaks with the 0.06 s strike, not the knife's 0.10.
    feel: { slash: { ...SNAPPY_FEEL, swingRate: 1.35 }, stab: { ...SNAPPY_FEEL } },
  }),
  deepFreeze({
    id: 'C',
    name: 'Heavy',
    attacks: { stab: { ...MELEE.stab, damage: 150, strikeDelay: 0.36, cooldown: 1.1, swingTime: 0.8 } },
    lunge: { stab: { dist: 1.2, time: 0.16, range: 3.6, always: true } },
    frontDamage: { stab: 75 },
    feel: { stab: { hitStopMs: 90, kick: 2.6, missKick: 0.6, flinch: 6, puffs: 3, fleshRate: 0.75, thumpGain: 0.8, thumpRate: 0.62 } },
  }),
]);

/** Where the variant on stands in KNIFE_VARIANTS (0: A). */
export function knifeVariantIndex() {
  return Math.max(0, KNIFE_VARIANTS.indexOf(knifeVariant()));
}
/** @returns {import('../../../shared/knifeVariants.js').KnifeLunge|null} the variant on's lunge for an attack kind */
export function knifeLunge(kind) {
  const k = knifeKindKey(kind);
  return (k && knifeVariant().lunge[k]) || null;
}

const _sc = [0, 0];
/**
 * Damage of one knife hit under the variant on: the knife's own rule (meleeDamage: the kind's
 * damage, any back-stab lethal) unless the variant names a front damage for the kind and the victim
 * faces the attacker (within FRONT_ANGLE): then that.
 * @param {number} kind @param {number} ax @param {number} az attacker
 * @param {number} vx @param {number} vz victim @param {number} victimYaw
 */
export function knifeVariantDamage(kind, ax, az, vx, vz, victimYaw) {
  const k = knifeKindKey(kind);
  const front = k ? knifeVariant().frontDamage[k] : undefined;
  if (front !== undefined) {
    const wx = ax - vx;
    const wz = az - vz;
    const d = Math.sqrt(wx * wx + wz * wz);
    // The victim's own facing: forward is (-sin yaw, -cos yaw) (detSinCos, as isBackstab).
    detSinCos(victimYaw, _sc);
    if (d > 1e-6 && (wx * -_sc[0] + wz * -_sc[1]) / d >= FRONT_COS) return front;
  }
  return meleeDamage(kind, ax, az, vx, vz, victimYaw);
}

/** Ticks from an attack's start to its strike tick (weaponSim: meleeTimer crosses cooldown - strikeDelay). */
export function strikeTicks(attack) {
  return Math.max(1, Math.ceil(attack.strikeDelay / DT - 1e-6));
}

/**
 * The lunge as fixed steps: on which ticks after the attack's start it moves, and the fraction of
 * its distance each moves. It ends on the tick before the strike (so the strike, and the client's
 * guess of it, meet the body from where the lunge put the attacker), lasts `time` (at most the whole
 * wind-up), and eases out: fast off the mark, settling onto the target.
 * @param {import('../../../shared/knifeVariants.js').KnifeLunge} lunge @param {import('../../../shared/types.js').MeleeAttackDef} attack
 * @returns {{first: number, steps: number[]}} `steps[i]` is moved on tick `first + i`
 */
export function lungeSchedule(lunge, attack) {
  const strike = strikeTicks(attack);
  const n = Math.max(1, Math.min(strike, Math.round(lunge.time / DT)));
  const ease = (u) => 1 - (1 - u) * (1 - u);
  const steps = [];
  for (let i = 0; i < n; i++) steps.push(ease((i + 1) / n) - ease(i / n));
  return { first: strike - n, steps };
}

/**
 * &knife: the knife lab's targets, about the local player's spawn (metres ahead along its facing,
 * metres to its right), each facing the player ('face'), turned away ('back') or side on ('side');
 * `walk`: to and fro across the way it faces, this far either side (slow: offline.js WALK_PERIOD).
 */
export const KNIFE_PIT = Object.freeze([
  Object.freeze({ ahead: 2.4, side: 0, face: 'face', walk: 0 }),
  Object.freeze({ ahead: 3.4, side: -2.2, face: 'back', walk: 0 }),
  Object.freeze({ ahead: 3.4, side: 2.2, face: 'side', walk: 0 }),
  Object.freeze({ ahead: 5.6, side: 0, face: 'face', walk: 1.4 }),
]);
/** Where KNIFE_PIT puts its targets in front of a spawn: {x, z, yaw, walk, name} each. */
export function knifePit(own) {
  const fx = -Math.sin(own.yaw);
  const fz = -Math.cos(own.yaw);
  return KNIFE_PIT.map((p, i) => ({
    x: own.x + fx * p.ahead - fz * p.side,
    z: own.z + fz * p.ahead + fx * p.side,
    yaw: p.face === 'face' ? own.yaw + Math.PI : p.face === 'back' ? own.yaw : own.yaw + Math.PI / 2,
    walk: p.walk,
    name: `Knife ${i + 1}`,
  }));
}

/** A lunge stops short of the body it goes for: centre to centre (two hulls are 0.7 m across). */
const LUNGE_STOP = 1.0;

/** Typing in a field (the chat) is never a K press. */
function typing(e) {
  const t = e && e.target;
  if (!t) return false;
  const tag = typeof t.tagName === 'string' ? t.tagName.toUpperCase() : '';
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable === true;
}

/**
 * @param {{addEventListener: Function, removeEventListener: Function}|null} target where the keys arrive (window), null: none
 */
export function createKnifeLab(target) {
  /** The variant a K press asked for, -1: none waiting. */
  let pending = -1;
  /** The running lunge of the local player: its schedule, ticks since the attack began, aim and length (null: none). */
  let lunge = null;
  const moved = createMoveResult();
  const eye = { x: 0, y: 0, z: 0 };

  /** One step along A -> B -> C -> A from what is on (or already asked for). */
  function cycle() {
    const from = pending >= 0 ? pending : knifeVariantIndex();
    pending = (from + 1) % KNIFE_VARIANTS.length;
  }
  function onKey(e) {
    if (!e || e.code !== 'KeyK' || e.repeat || e.ctrlKey || e.metaKey || e.altKey || typing(e)) return;
    cycle();
  }
  target?.addEventListener('keydown', onKey);

  /**
   * The body a lunge goes for: the nearest enemy that can be hurt within its range (centre to
   * centre, horizontal) and inside the attack's cone (widened toward the body by the torso, as
   * meleeTarget's), with a clear line from the eye to its chest. Writes the way to it into `lunge`;
   * returns its distance, -1 for none.
   */
  function lungeTarget(s, world, dummies) {
    const attack = meleeParams(lunge.kind);
    const fx = -Math.sin(s.yaw);
    const fz = -Math.cos(s.yaw);
    getEyePos(eye, s);
    let best = -1;
    for (const d of dummies) {
      if (!d.alive || !d.enemy || d.prot > 0) continue;
      const dx = d.x - s.x;
      const dz = d.z - s.z;
      const dist = Math.hypot(dx, dz);
      if (dist > lunge.l.range || dist < 1e-3 || (best >= 0 && dist >= best)) continue;
      const cone = Math.min(attack.halfAngle + Math.atan(HITBOX.TORSO_RADIUS / dist), MELEE.coneMax);
      if ((dx * fx + dz * fz) / dist < Math.cos(cone)) continue;
      if (!world.lineOfSight(eye.x, eye.y, eye.z, d.x, d.y + chestHeight(0), d.z)) continue;
      best = dist;
      lunge.dx = dx / dist;
      lunge.dz = dz / dist;
    }
    return best;
  }

  /** One tick of the running lunge: the local player moved through the world like a step of its own. */
  function stepLunge(s, world, dummies) {
    const i = lunge.tick - lunge.plan.first;
    lunge.tick += 1;
    if (i < 0) return;
    if (i === 0) {
      // Aimed when it sets off: at the body in range, else (a committed blow) straight ahead.
      const at = lungeTarget(s, world, dummies);
      if (at >= 0) lunge.dist = Math.max(0, Math.min(lunge.l.dist, at - LUNGE_STOP));
      else if (lunge.l.always) {
        lunge.dx = -Math.sin(s.yaw);
        lunge.dz = -Math.cos(s.yaw);
        lunge.dist = lunge.l.dist;
      } else lunge.dist = 0;
    }
    const step = lunge.plan.steps[i];
    if (step === undefined || lunge.dist <= 0) {
      lunge = null;
      return;
    }
    const m = lunge.dist * step;
    world.moveBox(s.x, s.y, s.z, MOVE.HULL_HALF, hullHeight(s.crouched), lunge.dx * m, 0, lunge.dz * m, MOVE.STEP_UP, moved);
    s.x = moved.x;
    s.y = moved.y;
    s.z = moved.z;
    if (i === lunge.plan.steps.length - 1) lunge = null;
  }

  return {
    onKey,
    cycle,
    /** The variant waiting for the swing to end, -1: none. */
    pending: () => pending,
    /**
     * Each tick, right after the local player's step and before its strike is resolved: a swing
     * that began starts a variant's lunge, and a running lunge moves (offline.js).
     * @param {{meleeStart: boolean}} out @param {any} s the local PlayerState @param {any} world @param {any[]} dummies
     */
    beforeStrike(out, s, world, dummies) {
      if (out.meleeStart) {
        const l = knifeLunge(s.meleeKind);
        lunge = l ? { l, plan: lungeSchedule(l, meleeParams(s.meleeKind)), tick: 0, dx: 0, dz: 0, dist: -1, kind: s.meleeKind } : null;
      }
      if (lunge) stepLunge(s, world, dummies);
    },
    /**
     * Each tick, after the local player's step: a waiting variant goes on once no swing runs.
     * @param {{meleeTimer: number, alive: boolean}} state
     */
    step(state) {
      if (!state.alive) lunge = null;
      if (pending < 0 || state.meleeTimer > 0) return;
      setKnifeVariant(KNIFE_VARIANTS[pending]);
      pending = -1;
    },
    damage: knifeVariantDamage,
    pit: knifePit,
    dispose() {
      target?.removeEventListener('keydown', onKey);
      pending = -1;
      lunge = null;
      setKnifeVariant(null);
    },
  };
}
