// The local knife strike's own prediction (CONTRACT 7.6, 9.8): the shared meleeTarget against the
// interpolated remote players, else the world, so the hit-stop and the camera kick land on the
// strike frame instead of a round trip later; the server's answer kicks only when the
// prediction did not, and only while the swing is still on. The kick and the nudge are the Old
// knife's (Training's K): these tests run with it on. The New knife's camera (no kick, no nudge, an
// arc) is at the end.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { MapBuilder } from '../shared/maps/builder.js';
import { createWorld } from '../shared/sim/world.js';
import { createPlayerState, resetForSpawn } from '../shared/playerState.js';
import { HIT_KIND, MELEE_KIND, KNIFE_SLOT, PFLAG, PHASE } from '../shared/constants.js';
import { meleeParams } from '../shared/weapons.js';
import { eyeHeight } from '../shared/pose.js';
import { createMeleeFeel, knifeKickYaw, knifeSwingNudge, SWING_NUDGE_MAX } from '../client/src/game/meleeFeel.js';
import { createKnifeChain, KNIFE_FOREHAND, KNIFE_BACKHAND, CHAIN_WINDOW } from '../client/src/game/knifeChain.js';
import { DT } from '../shared/constants.js';
import { setKnifeStyle, KNIFE_OLD, KNIFE_NEW } from '../client/src/core/knifeStyle.js';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

before(() => setKnifeStyle(KNIFE_OLD));
after(() => setKnifeStyle(KNIFE_NEW));

/** A pad with a wall 1 m to the east (+X) of the origin. */
function pad() {
  const b = new MapBuilder({ id: 'mf_pad', name: 'Pad', blurb: 'Flat pad with one wall for the melee feel tests.' });
  b.bounds([-20, -0.5, -20], [20, 12, 20]);
  b.ground('concrete');
  b.box([1, 0, -3], [1.4, 3, 3], 'concrete');
  b.seal();
  return createWorld(b.finish({ minTeamSpawns: 0, minFfaSpawns: 0 }));
}

/** A game with the local player at the origin facing `yaw`, holding the knife mid-swing of `kind`, and these remote views. */
function game(views, yaw = 0, kind = MELEE_KIND.SLASH) {
  const cur = createPlayerState(1);
  resetForSpawn(cur, 0, 0, 0, yaw, { primary: 'kr7', secondary: 'p9', tactical: 'flash' });
  cur.slot = KNIFE_SLOT;
  cur.meleeKind = kind;
  const p = meleeParams(kind);
  cur.meleeTimer = p.cooldown - p.strikeDelay;
  const kicks = [];
  const nudges = [];
  const g = {
    phase: PHASE.LIVE,
    ctx: { world: pad() },
    remotes: { views },
    rig: { feel: { kick: (pitch, yawDeg) => kicks.push([pitch, yawDeg]), swing: (rollDeg, yawDeg, pitchDeg) => nudges.push([rollDeg, yawDeg, pitchDeg]) }, getMode: () => 'first' },
    local: { cur, hasEntity: () => true },
  };
  return { g, cur, kicks, nudges, feel: createMeleeFeel(g) };
}
const body = (x, z, more = {}) => ({ id: 2, alive: true, enemy: true, x, y: 0, z, flags: PFLAG.ALIVE, ...more });

test('melee feel: a body in reach is a predicted hit that kicks once; the confirmation adds nothing', () => {
  // Facing -Z (yaw 0): an enemy 1.2 m ahead.
  const { cur, kicks, feel } = game([body(0, -1.2)]);
  feel.onStart();
  assert.equal(feel.onStrike(cur), HIT_KIND.PLAYER);
  assert.equal(feel.strikeSurface(), '', 'a body is no surface');
  assert.deepEqual(kicks, [[1.2, knifeKickYaw(MELEE_KIND.SLASH, true, KNIFE_FOREHAND)]]);
  feel.onConfirmed({ local: true, hit: HIT_KIND.PLAYER, kind: MELEE_KIND.SLASH });
  assert.equal(kicks.length, 1, 'the server agreeing does not kick again');
});

test('melee feel: the world in reach is a predicted hit; nobody and nothing is a miss', () => {
  // Facing +X (yaw -PI/2): the wall 1 m away.
  const wall = game([], -Math.PI / 2);
  wall.feel.onStart();
  assert.equal(wall.feel.onStrike(wall.cur), HIT_KIND.WORLD);
  assert.equal(wall.kicks.length, 1);
  assert.equal(wall.feel.strikeSurface(), 'concrete', 'the guess names what it met as the answer will (its SurfaceId)');
  // the next guess forgets it: a swing at nothing, or at a body, met no surface
  wall.cur.yaw = 0;
  assert.equal(wall.feel.onStrike(wall.cur), HIT_KIND.NONE);
  assert.equal(wall.feel.strikeSurface(), '');
  // Facing -Z with nobody there; a teammate and a dead enemy do not count.
  const empty = game([body(0, -1.2, { enemy: false }), body(0.2, -1, { alive: false })]);
  empty.feel.onStart();
  assert.equal(empty.feel.onStrike(empty.cur), HIT_KIND.NONE);
  assert.equal(empty.kicks.length, 0, 'a miss kicks nothing');
  // Out of reach.
  const far = game([body(0, -4)]);
  far.feel.onStart();
  assert.equal(far.feel.onStrike(far.cur), HIT_KIND.NONE);
});

test('melee feel: like the server, a spawn-protected enemy cannot be hit, and nothing can once the match is over', () => {
  const prot = game([body(0, -1.2, { flags: PFLAG.ALIVE | PFLAG.SPAWN_PROT })]);
  prot.feel.onStart();
  assert.equal(prot.feel.onStrike(prot.cur), HIT_KIND.NONE, 'spawn protection');
  assert.equal(prot.kicks.length, 0);
  const post = game([body(0, -1.2)]);
  post.g.phase = PHASE.POST;
  post.feel.onStart();
  assert.equal(post.feel.onStrike(post.cur), HIT_KIND.NONE, 'after the match');
  const wallAfter = game([], -Math.PI / 2);
  wallAfter.g.phase = PHASE.POST;
  wallAfter.feel.onStart();
  assert.equal(wallAfter.feel.onStrike(wallAfter.cur), HIT_KIND.NONE, 'not even the world');
  assert.equal(post.kicks.length + wallAfter.kicks.length, 0);
});

test('melee feel: when the prediction missed, the server\'s hit still kicks, but only for this swing and while it is on', () => {
  const { cur, kicks, feel } = game([]);
  feel.onStart();
  assert.equal(feel.onStrike(cur), HIT_KIND.NONE);
  feel.onConfirmed({ local: true, hit: HIT_KIND.NONE, kind: MELEE_KIND.SLASH });
  assert.equal(kicks.length, 0, 'a confirmed miss kicks nothing');
  feel.onConfirmed({ local: true, hit: HIT_KIND.PLAYER, kind: MELEE_KIND.STAB });
  assert.equal(kicks.length, 0, 'an answer about another kind of swing is stale');
  feel.onConfirmed({ local: true, hit: HIT_KIND.PLAYER, kind: MELEE_KIND.SLASH });
  assert.equal(kicks.length, 1, 'the server saw the hit the prediction missed');
  feel.onConfirmed({ local: true, hit: HIT_KIND.PLAYER, kind: MELEE_KIND.SLASH });
  assert.equal(kicks.length, 1, 'once per swing');
  // A new swing whose answer arrives after it is over: dropped.
  feel.onStart();
  feel.onStrike(cur);
  cur.meleeTimer = meleeParams(MELEE_KIND.SLASH).cooldown - meleeParams(MELEE_KIND.SLASH).swingTime - 0.01;
  feel.onConfirmed({ local: true, hit: HIT_KIND.PLAYER, kind: MELEE_KIND.SLASH });
  assert.equal(kicks.length, 1, 'too late to kick');
});

test('melee feel: like the server, the cone widens with the body: a crosshair on the shoulder point-blank is a hit, past the 60° cap a miss', () => {
  // Facing -Z, aimed level at eye height (above the 1.5 m torso top: beside the head): a body 0.4 m
  // away, 38.7 degrees to the side (the aim passes 0.25 m from its axis); the stab's 20 degrees
  // widen by atan(0.3 / 0.4) = 36.9 to 56.9. Then pitched down onto the shoulder itself: the body
  // 0.25 m to the side at 0.4 m, the aim at 1.4 m high at its depth.
  const at = (deg, dist) => [dist * Math.sin((deg * Math.PI) / 180), -dist * Math.cos((deg * Math.PI) / 180)];
  for (const kind of [MELEE_KIND.STAB, MELEE_KIND.SLASH, MELEE_KIND.QUICK]) {
    for (const side of [1, -1]) {
      const shoulder = game([body(side * 0.25, -0.4)], 0, kind);
      shoulder.cur.pitch = Math.atan2(1.4 - eyeHeight(0), 0.4);
      shoulder.feel.onStart();
      assert.equal(shoulder.feel.onStrike(shoulder.cur), HIT_KIND.PLAYER, `kind ${kind}: pitched onto the shoulder (${side})`);
      const [x, z] = at(side * 38.7, 0.4);
      const near = game([body(x, z)], 0, kind);
      near.feel.onStart();
      assert.equal(near.feel.onStrike(near.cur), HIT_KIND.PLAYER, `kind ${kind}: level, 0.25 m beside the axis (${side})`);
      assert.equal(near.kicks.length, 1);
      const [fx, fz] = at(side * 62, 0.4);
      const past = game([body(fx, fz)], 0, kind);
      past.feel.onStart();
      assert.equal(past.feel.onStrike(past.cur), HIT_KIND.NONE, `kind ${kind}: 62 degrees off is past every cone (${side})`);
    }
  }
});

test('melee feel: in a held chain of slashes the answer for one never kicks the next before its own strike', () => {
  // Every slash of a chain is the same kind, so the kind cannot tell slash N's answer from slash
  // N + 1's. An answer is only about the swing on show once that swing has struck.
  const { cur, kicks, feel } = game([]);
  feel.onStart();
  assert.equal(feel.onStrike(cur), HIT_KIND.NONE, 'slash N guesses a miss');
  feel.onStart(); // slash N + 1 starts (FIRE held) before slash N's answer arrives
  feel.onConfirmed({ local: true, hit: HIT_KIND.PLAYER, kind: MELEE_KIND.SLASH });
  assert.equal(kicks.length, 0, 'slash N\'s late hit does not kick slash N + 1');
  // Slash N + 1's strike guesses a miss; its own answer, a hit, kicks.
  assert.equal(feel.onStrike(cur), HIT_KIND.NONE);
  feel.onConfirmed({ local: true, hit: HIT_KIND.PLAYER, kind: MELEE_KIND.SLASH });
  assert.equal(kicks.length, 1, 'its own answer does');
});

test('melee feel: the kick follows the blade', () => {
  assert.ok(knifeKickYaw(MELEE_KIND.SLASH, true, KNIFE_FOREHAND) > 0, 'the forehand runs right to left');
  assert.ok(knifeKickYaw(MELEE_KIND.SLASH, true, KNIFE_BACKHAND) < 0, 'the backhand left to right');
  assert.ok(knifeKickYaw(MELEE_KIND.QUICK, true, KNIFE_FOREHAND) > 0, 'so does V with the knife out, by its side');
  assert.ok(knifeKickYaw(MELEE_KIND.QUICK, true, KNIFE_BACKHAND) < 0);
  assert.ok(knifeKickYaw(MELEE_KIND.QUICK, false, KNIFE_FOREHAND) < 0, 'V from a gun swings left to right');
  assert.equal(knifeKickYaw(MELEE_KIND.STAB, true, KNIFE_FOREHAND), 0, 'a stab goes straight in');
});

test('knife chain: consecutive slashes alternate forehand and backhand; a stab, V from a gun or a pause starts over', () => {
  const T = (s) => Math.round(s / DT);
  const c = createKnifeChain();
  const { SLASH, STAB, QUICK } = MELEE_KIND;
  // FIRE held: one slash a cooldown (0.5 s): forehand, backhand, forehand, backhand.
  const held = [0, 30, 60, 90].map((seq) => c.start(SLASH, true, 100 + seq));
  assert.deepEqual(held, [KNIFE_FOREHAND, KNIFE_BACKHAND, KNIFE_FOREHAND, KNIFE_BACKHAND]);
  // A pause longer than the window: the next is a forehand again.
  assert.equal(c.start(SLASH, true, 190 + T(CHAIN_WINDOW) + 1), KNIFE_FOREHAND);
  assert.equal(c.start(SLASH, true, 190 + T(CHAIN_WINDOW) + 31), KNIFE_BACKHAND, 'and the one after answers it');
  // The quick melee with the knife out is the slash on V's clock: it answers a forehand too.
  const q = createKnifeChain();
  q.start(SLASH, true, 0);
  assert.equal(q.start(QUICK, true, 35), KNIFE_BACKHAND);
  // A stab breaks the chain; so does V from a gun (the left hand's own swing).
  const s = createKnifeChain();
  s.start(SLASH, true, 0);
  assert.equal(s.start(STAB, true, 30), KNIFE_FOREHAND, 'a stab is no cut');
  assert.equal(s.start(SLASH, true, 87), KNIFE_FOREHAND, 'the slash after a stab starts over');
  const g = createKnifeChain();
  g.start(SLASH, true, 0);
  assert.equal(g.start(QUICK, false, 40), KNIFE_FOREHAND);
  assert.equal(g.start(SLASH, true, 95), KNIFE_FOREHAND);
  // The same start reported twice (a replay) does not flip the side; a new life starts over.
  const r = createKnifeChain();
  r.start(SLASH, true, 0);
  assert.equal(r.start(SLASH, true, 30), KNIFE_BACKHAND);
  assert.equal(r.start(SLASH, true, 30), KNIFE_BACKHAND, 'the same tick again');
  assert.equal(r.start(SLASH, true, 31), KNIFE_BACKHAND, 'a tick later is still that swing');
  r.reset();
  assert.equal(r.start(SLASH, true, 60), KNIFE_FOREHAND);
  // A cmd sequence that starts over (a new match) is a new chain, never the answer to an old forehand.
  const n = createKnifeChain();
  n.start(SLASH, true, 5000);
  assert.equal(n.start(SLASH, true, 1), KNIFE_FOREHAND, 'seq back at the start');
  assert.equal(n.start(SLASH, true, 31), KNIFE_BACKHAND, 'and its own chain goes on from there');
});

test('knife chain: display only: no server, sim or wire file imports it, and it reads nothing but its arguments', () => {
  const files = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (name.endsWith('.js')) files.push(path);
    }
  };
  walk(join(ROOT, 'server'));
  walk(join(ROOT, 'shared'));
  const users = files.filter((f) => /knifeChain\.js|meleeFeel\.js/.test(readFileSync(f, 'utf8')));
  assert.deepEqual(users, [], 'only client files know the side of a cut');
});

test('melee feel: every swing nudges the view a little the way the blade goes, hit or miss, once a swing; a hit kicks on top', () => {
  // A miss: a nudge (roll-led, a hair of yaw, no pitch for a cut), no kick.
  const miss = game([]);
  miss.feel.onStart(miss.cur);
  assert.equal(miss.feel.onStrike(miss.cur), HIT_KIND.NONE);
  assert.equal(miss.kicks.length, 0, 'a miss kicks nothing');
  assert.equal(miss.nudges.length, 1, 'but the swing nudges');
  const [roll, yaw, pitch] = miss.nudges[0];
  assert.ok(roll > 0 && yaw > 0 && pitch === 0, `forehand: toward the left, no pitch (${miss.nudges[0]})`);
  assert.ok(Math.abs(yaw) < Math.abs(roll), 'mostly roll: the crosshair barely moves');
  // Calm: never more than SWING_NUDGE_MAX degrees on any axis, and well under the hit's kick.
  for (const kind of [MELEE_KIND.SLASH, MELEE_KIND.STAB, MELEE_KIND.QUICK]) {
    for (const side of [KNIFE_FOREHAND, KNIFE_BACKHAND]) {
      for (const inHands of [true, false]) {
        const n = knifeSwingNudge(kind, inHands, side);
        for (const v of n) assert.ok(Math.abs(v) <= SWING_NUDGE_MAX, `${kind}/${side}/${inHands}: ${n}`);
      }
    }
  }
  assert.ok(SWING_NUDGE_MAX <= 1 && SWING_NUDGE_MAX < 1.2, 'calmer than the 1.2 degree kick of a hit');
  assert.ok(knifeSwingNudge(MELEE_KIND.SLASH, true, KNIFE_BACKHAND)[0] < 0, 'the backhand rolls the other way');
  assert.deepEqual(knifeSwingNudge(MELEE_KIND.STAB, true, KNIFE_FOREHAND).slice(0, 2), [0, 0], 'a stab goes straight in: no roll, no yaw');
  assert.ok(knifeSwingNudge(MELEE_KIND.STAB, true, KNIFE_FOREHAND)[2] < 0, 'it dips with the thrust');
  // A hit: the nudge and the kick.
  const hit = game([body(0, -1.2)]);
  hit.feel.onStart(hit.cur);
  hit.feel.onStrike(hit.cur);
  assert.equal(hit.nudges.length, 1);
  assert.equal(hit.kicks.length, 1);
  // Not in first person (a free camera, a death camera): nothing.
  const free = game([]);
  free.g.rig.getMode = () => 'free';
  free.feel.onStart(free.cur);
  free.feel.onStrike(free.cur);
  assert.equal(free.nudges.length, 0);
});

test('melee feel: the side of the swing is the chain\'s, latched at its start; the backhand kicks back the other way', () => {
  const { cur, kicks, nudges, feel } = game([body(0, -1.2)]);
  cur.lastSeq = 500;
  feel.onStart(cur);
  assert.equal(feel.side(), KNIFE_FOREHAND);
  feel.onStrike(cur);
  cur.lastSeq = 530;
  feel.onStart(cur);
  assert.equal(feel.side(), KNIFE_BACKHAND);
  feel.onStrike(cur);
  assert.ok(kicks[0][1] > 0 && kicks[1][1] < 0, `the kicks follow the blade (${kicks.map((k) => k[1])})`);
  assert.ok(nudges[0][0] > 0 && nudges[1][0] < 0, 'and so do the nudges');
});
