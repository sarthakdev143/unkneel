// The reload's feel on the drawn camera (CONTRACT 7.6): the P9's and the Judge's beats nudge the
// camera with a roll and a dip only, at most RELOAD_NUDGE_MAX degrees however they stack, on the
// same ticks the first-person reload and its sounds have them (the seat on the sim's insert tick).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WEAPONS } from '../shared/weapons.js';
import { BUTTON, DT, RELOAD } from '../shared/constants.js';
import { simStatus } from '../shared/simStatus.js';
import { createWorld } from '../shared/sim/world.js';
import { MapBuilder } from '../shared/maps/builder.js';
import { stepPlayer } from '../shared/sim/playerSim.js';
import { createPlayerState, copyPlayerState, resetForSpawn, createInputCmd, createSimOut, resetSimOut, heldWeaponId } from '../shared/playerState.js';
import { createReloadFeel, reloadNudges, RELOAD_NUDGE_MAX } from '../client/src/game/reloadFeel.js';
import { createCameraFeel } from '../client/src/game/cameraFeel.js';
// The view's beats, for the cross-check only (client modules may not import each other: CONTRACT I4).
import { reloadPlan } from '../client/src/view/reloads.js';
import { cylinderBeats } from '../client/src/view/reloadsHand.js';

const DEG = 180 / Math.PI;
const skip = simStatus().weapons ? false : 'weapon sim is a placeholder';

function pad() {
  const b = new MapBuilder({ id: 'rf_pad', name: 'Pad', blurb: 'Flat pad for the reload feel tests.' });
  b.bounds([-20, -0.5, -20], [20, 12, 20]);
  b.ground('concrete');
  b.seal();
  return createWorld(b.finish({ minTeamSpawns: 0, minFfaSpawns: 0 }));
}

const viewBeats = (def, empty) => (def.reloadStyle === 'cylinder' ? cylinderBeats(def, empty) : reloadPlan(def, empty).beats);

test('reload feel: the P9 and the Judge nudge on the first-person beats, every one of them; other guns have none', () => {
  for (const id of ['p9', 'judge']) {
    const def = WEAPONS[id];
    for (const empty of [false, true]) {
      const name = `${id} ${empty ? 'empty' : 'tactical'}`;
      const nudges = reloadNudges(def, empty);
      const beats = viewBeats(def, empty);
      assert.deepEqual(nudges.map((n) => n.id), beats.map((b) => b.id), `${name}: a nudge on every beat, in order`);
      for (const n of nudges) {
        const b = beats.find((x) => x.id === n.id);
        assert.ok(Math.abs(n.t - b.t) < 1e-9, `${name}: ${n.id} at ${n.t}, its beat at ${b.t}`);
        assert.ok(Math.abs(n.roll) > 0 && Math.abs(n.roll) <= RELOAD_NUDGE_MAX, `${name}: ${n.id} rolls ${n.roll} deg`);
        assert.ok(n.dip >= 0 && n.dip <= 0.006, `${name}: ${n.id} dips ${n.dip} m`);
      }
    }
  }
  for (const id of ['kr7', 'warden', 'vesper', 'hammer', 'longbow', 'bulwark']) assert.deepEqual(reloadNudges(WEAPONS[id], false), [], `${id}: no reload feel of its own`);
});

test('reload feel: however the beats stack, the camera rolls at most 0.6 deg and never pitches or yaws', () => {
  assert.ok(RELOAD_NUDGE_MAX <= 0.6);
  for (const id of ['p9', 'judge']) {
    const def = WEAPONS[id];
    for (const empty of [false, true]) {
      const feel = createCameraFeel();
      const nudges = reloadNudges(def, empty);
      const T = empty ? def.reloadEmptyTime : def.reloadTime;
      const still = { speed: 0, strafe: 0, onGround: true, sprinting: false, sliding: false, crouchT: 0, ads: 0 };
      let most = 0;
      let next = 0;
      for (let t = 0; t <= T + 0.5; t += 1 / 144) {
        while (next < nudges.length && nudges[next].t <= t) feel.reload(nudges[next].roll, nudges[next].dip), next++;
        const out = feel.update(1 / 144, t, still);
        most = Math.max(most, Math.abs(out.roll) * DEG);
        assert.equal(out.pitch, 0, `${id}: no pitch`);
        assert.equal(out.yaw, 0, `${id}: no yaw`);
        assert.ok(Math.abs(out.up) < 0.008, `${id}: a dip of ${out.up} m`);
      }
      assert.ok(most > 0.2 && most <= RELOAD_NUDGE_MAX + 1e-9, `${id} ${empty ? 'empty' : 'tactical'}: rolls ${most.toFixed(3)} deg at most`);
    }
  }
  // The two closest beats of all, fired on the same frame: still inside the bound.
  const feel = createCameraFeel();
  feel.reload(0.45, 0.005);
  feel.reload(0.15, 0.003);
  let most = 0;
  for (let t = 0; t < 0.5; t += 1 / 144) most = Math.max(most, Math.abs(feel.update(1 / 144, t, { speed: 0, strafe: 0, onGround: true, crouchT: 0, ads: 0 }).roll) * DEG);
  assert.ok(most <= RELOAD_NUDGE_MAX + 1e-9, `stacked: ${most.toFixed(3)} deg`);
  // And at run time, not only by the table: a beat far too big is still held to the bound.
  const big = createCameraFeel();
  big.reload(3, 0);
  big.reload(3, 0);
  let peak = 0;
  for (let t = 0; t < 0.5; t += 1 / 144) peak = Math.max(peak, Math.abs(big.update(1 / 144, t, { speed: 0, strafe: 0, onGround: true, crouchT: 0, ads: 0 }).roll) * DEG);
  assert.ok(peak > 0.5 && peak <= RELOAD_NUDGE_MAX + 1e-9, `clamped: ${peak.toFixed(3)} deg`);
});

/** A real reload of `id` on the real sim, every fixed step through onStep; the nudges and the insert tick. */
function run(id, empty, mode = 'first') {
  const world = pad();
  const cur = createPlayerState(1);
  const prev = createPlayerState(1);
  resetForSpawn(cur, 0, 0, 0, 0, { primary: 'kr7', secondary: id, tactical: 'flash' });
  cur.spawnProt = 0;
  cur.slot = 1;
  cur.switchTimer = 0;
  cur.ammo[1] = empty ? 0 : 2;
  const fired = [];
  const g = { rig: { getMode: () => mode, feel: { reload: (roll, dip) => fired.push({ tick, roll, dip }) } } };
  const feel = createReloadFeel(g, (w) => WEAPONS[w] || null);
  const cmd = createInputCmd();
  const out = createSimOut();
  let tick = 0;
  let insert = -1;
  let start = -1;
  for (; tick < 300; tick++) {
    copyPlayerState(prev, cur);
    cmd.seq = tick + 1;
    cmd.buttons = !empty && tick === 2 ? BUTTON.RELOAD : 0;
    cmd.slot = 1;
    resetSimOut(out);
    stepPlayer(cur, cmd, world, DT, out);
    if (out.reloadStart) start = tick;
    if (out.reloadInsert) insert = tick;
    feel.onStep(prev, cur, heldWeaponId(cur));
    if (start >= 0 && cur.reloadPhase === RELOAD.NONE) break;
  }
  return { fired, insert, start };
}

test('reload feel: the seat lands on the sim\'s insert tick, each beat once; nothing in third person', { skip }, () => {
  for (const id of ['p9', 'judge']) {
    for (const empty of [false, true]) {
      const name = `${id} ${empty ? 'empty' : 'tactical'}`;
      const { fired, insert, start } = run(id, empty);
      const nudges = reloadNudges(WEAPONS[id], empty);
      assert.ok(start >= 0 && insert > start, `${name}: the reload ran`);
      assert.equal(fired.length, nudges.length, `${name}: ${fired.length} nudges for ${nudges.length} beats`);
      const seat = nudges.findIndex((n) => n.id === 'mag_in' || n.id === 'cyl_load');
      assert.equal(fired[seat].tick, insert, `${name}: the seat on the insert tick`);
      for (let i = 0; i < nudges.length; i++) {
        const want = start + Math.max(0, Math.ceil(nudges[i].t / DT - 1e-4) - 1);
        assert.ok(Math.abs(fired[i].tick - want) <= 1, `${name}: ${nudges[i].id} on tick ${fired[i].tick}, its beat on ${want}`);
      }
    }
  }
  assert.equal(run('p9', true, 'third').fired.length, 0, 'third person: the camera is not the player\'s head');
});
