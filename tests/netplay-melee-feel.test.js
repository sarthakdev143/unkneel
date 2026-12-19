// The local knife strike's own prediction (CONTRACT 7.6, 9.8): the shared meleeTarget against the
// interpolated remote players, else the world, so the hit-stop lands on the strike frame instead
// of a round trip later. The camera takes no kick and no nudge from a hit or its confirmation —
// each swing only turns the head a little with the blade's arc at its start (onStart).
import test from 'node:test';
import assert from 'node:assert/strict';
import { MapBuilder } from '../shared/maps/builder.js';
import { createWorld } from '../shared/sim/world.js';
import { createPlayerState, resetForSpawn } from '../shared/playerState.js';
import { HIT_KIND, MELEE_KIND, KNIFE_SLOT, PFLAG, PHASE } from '../shared/constants.js';
import { meleeParams } from '../shared/weapons.js';
import { eyeHeight } from '../shared/pose.js';
import { createMeleeFeel } from '../client/src/game/meleeFeel.js';
import { createKnifeChain, KNIFE_FOREHAND, KNIFE_BACKHAND, CHAIN_WINDOW } from '../client/src/game/knifeChain.js';
import { DT } from '../shared/constants.js';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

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
  const arcs = [];
  const g = {
    phase: PHASE.LIVE,
    ctx: { world: pad() },
    remotes: { views },
    rig: { feel: { arc: (roll, yawDeg, slash) => arcs.push([roll, yawDeg, slash]) }, getMode: () => 'first' },
    local: { cur, hasEntity: () => true },
  };
  return { g, cur, arcs, feel: createMeleeFeel(g) };
}
const body = (x, z, more = {}) => ({ id: 2, alive: true, enemy: true, x, y: 0, z, flags: PFLAG.ALIVE, ...more });

test('melee feel: a body in reach is a predicted hit; the confirmation adds nothing to the camera', () => {
  // Facing -Z (yaw 0): an enemy 1.2 m ahead.
  const { cur, arcs, feel } = game([body(0, -1.2)]);
  feel.onStart(cur);
  assert.equal(arcs.length, 1, 'the swing start turns the head with the arc');
  assert.equal(feel.onStrike(cur), HIT_KIND.PLAYER);
  assert.equal(feel.strikeSurface(), '', 'a body is no surface');
  feel.onConfirmed({ local: true, hit: HIT_KIND.PLAYER, kind: MELEE_KIND.SLASH });
  assert.equal(arcs.length, 1, 'neither the strike nor the server\'s answer punches the camera');
});

test('melee feel: the world in reach is a predicted hit; nobody and nothing is a miss', () => {
  // Facing +X (yaw -PI/2): the wall 1 m away.
  const wall = game([], -Math.PI / 2);
  wall.feel.onStart(wall.cur);
  assert.equal(wall.feel.onStrike(wall.cur), HIT_KIND.WORLD);
  assert.equal(wall.feel.strikeSurface(), 'concrete', 'the guess names what it met as the answer will (its SurfaceId)');
  // the next guess forgets it: a swing at nothing, or at a body, met no surface
  wall.cur.yaw = 0;
  assert.equal(wall.feel.onStrike(wall.cur), HIT_KIND.NONE);
  assert.equal(wall.feel.strikeSurface(), '');
  // Facing -Z with nobody there; a teammate and a dead enemy do not count.
  const empty = game([body(0, -1.2, { enemy: false }), body(0.2, -1, { alive: false })]);
  empty.feel.onStart(empty.cur);
  assert.equal(empty.feel.onStrike(empty.cur), HIT_KIND.NONE);
  // Out of reach.
  const far = game([body(0, -4)]);
  far.feel.onStart(far.cur);
  assert.equal(far.feel.onStrike(far.cur), HIT_KIND.NONE);
});

test('melee feel: like the server, a spawn-protected enemy cannot be hit, and nothing can once the match is over', () => {
  const prot = game([body(0, -1.2, { flags: PFLAG.ALIVE | PFLAG.SPAWN_PROT })]);
  prot.feel.onStart(prot.cur);
  assert.equal(prot.feel.onStrike(prot.cur), HIT_KIND.NONE, 'spawn protection');
  const post = game([body(0, -1.2)]);
  post.g.phase = PHASE.POST;
  post.feel.onStart(post.cur);
  assert.equal(post.feel.onStrike(post.cur), HIT_KIND.NONE, 'after the match');
  const wallAfter = game([], -Math.PI / 2);
  wallAfter.g.phase = PHASE.POST;
  wallAfter.feel.onStart(wallAfter.cur);
  assert.equal(wallAfter.feel.onStrike(wallAfter.cur), HIT_KIND.NONE, 'not even the world');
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
      const [fx, fz] = at(side * 62, 0.4);
      const past = game([body(fx, fz)], 0, kind);
      past.feel.onStart();
      assert.equal(past.feel.onStrike(past.cur), HIT_KIND.NONE, `kind ${kind}: 62 degrees off is past every cone (${side})`);
    }
  }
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
  // Kept as a scan: an import-graph boundary has no runtime seam — absence can only be checked over the sources.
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

test('melee feel: every swing turns the head with the arc at its start, hit or miss, once a swing; nothing punches the camera', () => {
  const miss = game([]);
  miss.feel.onStart(miss.cur);
  assert.equal(miss.arcs.length, 1, 'one arc turn per swing');
  assert.ok(miss.arcs[0][0] > 0 && miss.arcs[0][2] === true, `forehand: toward the left, a slash (${miss.arcs[0]})`);
  miss.feel.onStrike(miss.cur);
  assert.equal(miss.arcs.length, 1, 'the strike itself adds nothing');
  const hit = game([body(0, -1.2)]);
  hit.feel.onStart(hit.cur);
  hit.feel.onStrike(hit.cur);
  hit.feel.onConfirmed({ local: true, hit: HIT_KIND.PLAYER, kind: MELEE_KIND.SLASH });
  assert.equal(hit.arcs.length, 1, 'a confirmed hit adds no kick');
  // Not in first person (a free camera, a death camera): nothing.
  const free = game([]);
  free.g.rig.getMode = () => 'free';
  free.feel.onStart(free.cur);
  assert.equal(free.arcs.length, 0);
});

test('melee feel: the side of the swing is the chain\'s, latched at its start', () => {
  const { cur, feel } = game([body(0, -1.2)]);
  cur.lastSeq = 500;
  feel.onStart(cur);
  assert.equal(feel.side(), KNIFE_FOREHAND);
  feel.onStrike(cur);
  cur.lastSeq = 530;
  feel.onStart(cur);
  assert.equal(feel.side(), KNIFE_BACKHAND);
  feel.onStrike(cur);
});
