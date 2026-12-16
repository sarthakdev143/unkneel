// audio: the mix table and the pure mixing rules of client/src/audio/mix.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { WEAPON_LIST, WEAPONS } from '../shared/weapons.js';
import { SURFACE_LIST, SURFACE_IDS, FOOTSTEP_CLASSES, IMPACT_CLASSES } from '../shared/materials.js';
import {
  BUSES, BUS_VOLUME_KEY, CATEGORY, DISTANT_REPORT_M, HRTF_VOICES, LOOP_VOICES, MAX_VOICES, ONE_SHOT_VOICES, SPEED_OF_SOUND,
  STEP_KIND, WEAPON_LEVEL, WEAPON_REACH, airAbsorptionHz, busVolume, distanceGain, explosionLayers, footstepClass,
  groundKind, groundKindOfSurface, gunfireLayers, healthMuffle, heartbeat, breathing, BREATH_FROM, impactClassByIndex, masterVolume, muffleHz,
  pickVoice, reloadTimeline, shellDelay, shellShock, sliderGain, musicGain, weaponMix, GUN_VOICE, BUS_PATH, WEAPON_TAIL, TAIL_MEMORY, tailFeed, pumpDelay, equipFoley, actionCycleSound,
  OCCLUSION_GAIN, OCCLUSION_HZ, OCCLUSION_TIERS, occlusionTier,
} from '../client/src/audio/mix.js';
import { buildCatalogue } from '../client/src/audio/synth/catalogue.js';
import { accentOf } from '../client/src/audio/synth/mech.js';
// The view's beats, for the cross-check only (client modules may not import each other: CONTRACT I4).
import { reloadPlan } from '../client/src/view/reloads.js';
import { cylinderBeats, shellEndBeats } from '../client/src/view/reloadsHand.js';

const catalogue = buildCatalogue();
const ids = new Set(catalogue.map((e) => e.id));

test('volume settings map to the buses of CONTRACT 9.11', () => {
  assert.deepEqual([...BUSES], ['weapons', 'foley', 'impacts', 'ambience', 'ui', 'music', 'stings']);
  assert.equal(BUS_VOLUME_KEY.stings, 'volEffects', 'the mood stings are recorded effects (bounty review): never the Music slider');
  for (const b of ['weapons', 'foley', 'impacts']) assert.equal(BUS_VOLUME_KEY[b], 'volEffects');
  assert.equal(BUS_VOLUME_KEY.ambience, 'volAmbience');
  assert.equal(BUS_VOLUME_KEY.music, 'volMusic', 'music has its own slider');
  assert.equal(BUS_VOLUME_KEY.ui, 'volUi');
  const s = { volMaster: 0.8, volEffects: 0.5, volAmbience: 0.25, volMusic: 0.25, volUi: 1, muted: false };
  assert.equal(busVolume('weapons', s), 0.25);
  assert.equal(busVolume('music', s), 0.25, 'the Music slider is a straight line: 25 % is a quarter of the music, not a sixteenth');
  assert.equal(busVolume('ui', s), 1);
  assert.ok(Math.abs(masterVolume(s) - 0.64) < 1e-9);
  assert.equal(masterVolume({ ...s, muted: true }), 0, 'muted silences the master');
  assert.equal(masterVolume(s, true), 0, 'a hidden tab is ducked to silence');
  assert.equal(sliderGain(0), 0);
  assert.equal(sliderGain(1), 1);
  assert.equal(sliderGain(7), 1, 'clamped');
  assert.equal(sliderGain(NaN), 0);
  // The Music slider is the one straight line: a bed that has to stay audible (CONTRACT 9.11).
  assert.equal(musicGain(0), 0);
  assert.equal(musicGain(0.35), 0.35);
  assert.equal(musicGain(1), 1);
  assert.equal(musicGain(7), 1, 'clamped');
  assert.equal(musicGain(NaN), 0);
});

test('voice budget: 32 voices, at most 12 HRTF', () => {
  assert.equal(MAX_VOICES, 32);
  assert.equal(ONE_SHOT_VOICES + LOOP_VOICES, MAX_VOICES);
  assert.ok(HRTF_VOICES <= 12 && HRTF_VOICES <= ONE_SHOT_VOICES);
});

test('every catalogue sound has a category on a real bus', () => {
  for (const e of catalogue) {
    const c = CATEGORY[e.cat];
    assert.ok(c, `${e.id}: unknown category ${e.cat}`);
    assert.ok(BUSES.includes(c.bus) || c.bus === 'body', `${e.id}: bus ${c.bus}`);
    assert.ok(c.gain > 0 && c.gain <= 1.5 && c.ref > 0 && c.max >= c.ref && c.send >= 0 && c.send <= 1);
  }
  // every bus joins the master chain somewhere: the world behind the muffle filter, music and the
  // player's own body straight into the dynamics, the interface after them
  for (const b of [...BUSES, 'body']) assert.ok(['world', 'pre', 'direct'].includes(BUS_PATH[b]), b);
  assert.deepEqual([BUS_PATH.weapons, BUS_PATH.foley, BUS_PATH.impacts, BUS_PATH.ambience, BUS_PATH.music, BUS_PATH.stings, BUS_PATH.body, BUS_PATH.ui], ['world', 'world', 'world', 'world', 'pre', 'pre', 'pre', 'direct']);
});

test('gameplay information follows the interface volume, the mood stings the effects volume, music alone the music volume', () => {
  const busOf = (id) => CATEGORY[catalogue.find((e) => e.id === id).cat].bus;
  for (const id of ['sting:countdown', 'sting:countdown_final', 'sting:announce', 'sting:announce_good', 'sting:announce_bad', 'sting:sweep', 'sting:sweep_enemy', 'sting:medal', 'sting:medal_big', 'sting:score']) {
    assert.equal(busOf(id), 'ui', `${id} must survive an ambience slider at zero`);
  }
  for (const id of ['sting:match_start', 'sting:victory', 'sting:defeat', 'sting:draw', 'sting:death']) assert.equal(busOf(id), 'stings', id);
  assert.equal(busOf('music:menu'), 'music');
  const s = { volMaster: 0.8, volEffects: 1, volAmbience: 0.7, volMusic: 0, volUi: 0.8, muted: false };
  assert.equal(busVolume(busOf('music:menu'), s), 0);
  assert.ok(busVolume(busOf('sting:victory'), s) > 0.9, 'music at zero leaves the stings alone');
  assert.ok(busVolume(busOf('sting:sweep_enemy'), s) > 0.5);
  assert.ok(busVolume('ambience', s) > 0.4, 'music at zero leaves the ambience alone');
  // at the default sliders an alert is as loud as a mood sting
  const d = { volMaster: 0.8, volEffects: 1, volAmbience: 0.7, volMusic: 0.35, volUi: 0.8, muted: false };
  assert.ok(Math.abs(CATEGORY.alert.gain * busVolume('ui', d) - CATEGORY.sting.gain * busVolume('stings', d)) < 0.02);
});

test("every existing sting's effective gain at the default settings is main's (bounty review: Music's new 35 % moves no sting)", async () => {
  const { createSettings } = await import('../client/src/core/settings.js');
  const defaults = createSettings({ storage: null }).defaults;
  assert.equal(defaults.volMusic, 0.35);
  // main (dca75b0): every sting at its category's gain on its bus, at main's default sliders (Music 0.7, Effects 1,
  // Interface 0.8): the mood stings 1 x 0.7^2 on the music bus, the alerts 0.78 x 0.8^2 on the interface bus.
  const MAIN_DEFAULT = { mood: 1 * 0.7 * 0.7, alert: 0.78 * 0.8 * 0.8 };
  const effective = (id) => {
    const c = CATEGORY[catalogue.find((e) => e.id === id).cat];
    return c.gain * busVolume(c.bus, defaults);
  };
  const stings = catalogue.filter((e) => e.id.startsWith('sting:'));
  assert.ok(stings.length >= 15);
  for (const e of stings) {
    const want = e.cat === 'sting' ? MAIN_DEFAULT.mood : MAIN_DEFAULT.alert;
    assert.ok(Math.abs(effective(e.id) - want) < 1e-9, `${e.id}: ${effective(e.id)} at today's defaults, main had ${want}`);
  }
});

test('the tail of sustained fire: every round feeds one reverb, a little less each', () => {
  assert.equal(CATEGORY.tail, undefined, 'a tail is not a category of sound any more');
  assert.ok(CATEGORY.shot.send >= 0.4, 'the shot feeds the reverb enough for it to be the tail');
  assert.equal(tailFeed(0), 1);
  assert.equal(tailFeed(-1), 1);
  let prev = 1;
  for (let h = 0.5; h < 20; h += 0.5) {
    assert.ok(tailFeed(h) < prev && tailFeed(h) > 0);
    prev = tailFeed(h);
  }
  // 720 rounds a minute, held: the memory settles, and with it the feed
  const heat = 1 / (Math.exp(1 / 12 / TAIL_MEMORY) - 1);
  assert.ok(tailFeed(heat) > 0.55 && tailFeed(heat) < 0.85, `steady feed ${tailFeed(heat).toFixed(2)}`);
});

test('distance attenuation is flat inside ref, falls monotonically and reaches zero at max', () => {
  for (const c of Object.values(CATEGORY)) {
    if (c.max <= c.ref) continue; // never positional (ui, stings, beds)
    assert.equal(distanceGain(0, c.ref, c.max, c.rolloff), 1);
    assert.equal(distanceGain(c.ref, c.ref, c.max, c.rolloff), 1);
    assert.equal(distanceGain(c.max, c.ref, c.max, c.rolloff), 0);
    assert.equal(distanceGain(c.max * 3, c.ref, c.max, c.rolloff), 0);
    let prev = 1;
    for (let i = 0; i <= 200; i++) {
      const g = distanceGain((c.max * i) / 200, c.ref, c.max, c.rolloff);
      assert.ok(g <= prev + 1e-12 && g >= 0, 'monotonic');
      prev = g;
    }
  }
  const shot = CATEGORY.shot;
  const at30 = distanceGain(30, shot.ref, shot.max, shot.rolloff);
  assert.ok(at30 > 0.3 && at30 < 0.6, `a rifle 30 m away is clearly audible (${at30})`);
});

test('air absorption darkens with distance', () => {
  assert.equal(airAbsorptionHz(0), 22000);
  assert.equal(airAbsorptionHz(50, 0), 22000, 'strength 0 disables it');
  let prev = 22000;
  assert.ok(airAbsorptionHz(10) < 22000 && airAbsorptionHz(60) < airAbsorptionHz(30));
  for (let d = 1; d <= 400; d += 3) {
    const hz = airAbsorptionHz(d);
    assert.ok(hz <= prev && hz >= 600);
    prev = hz;
  }
  assert.ok(airAbsorptionHz(30) > 8000 && airAbsorptionHz(30) < 13000);
  assert.ok(airAbsorptionHz(100) < 3500);
});

test('gunfire beyond 60 m is a late, dull report (distance / 343 s)', () => {
  const o = { near: 0, far: 0, delay: 0 };
  gunfireLayers(10, o);
  assert.deepEqual(o, { near: 1, far: 0, delay: 0 });
  gunfireLayers(DISTANT_REPORT_M, o);
  assert.equal(o.far, 0);
  assert.equal(o.delay, 0);
  gunfireLayers(70, o);
  assert.ok(o.near > 0 && o.far > 0, 'crack then report around the threshold');
  assert.ok(Math.abs(o.delay - 70 / SPEED_OF_SOUND) < 1e-12);
  gunfireLayers(200, o);
  assert.equal(o.near, 0);
  assert.equal(o.far, 1);
  assert.ok(Math.abs(o.delay - 200 / 343) < 1e-12);
});

test('explosions are always late by distance', () => {
  const o = { near: 0, far: 0, delay: 0 };
  explosionLayers(17.15, o);
  assert.ok(Math.abs(o.delay - 0.05) < 1e-9);
  assert.equal(o.near, 1);
  explosionLayers(100, o);
  assert.equal(o.near, 0);
  assert.equal(o.far, 1);
});

test('breathing: none from BREATH_FROM up, louder and faster as the pool empties', () => {
  assert.equal(BREATH_FROM, 0.35);
  const at = (stamina) => breathing(stamina, { gain: -1, interval: -1 });
  assert.equal(at(1).gain, 0);
  assert.equal(at(0.35).gain, 0);
  assert.equal(at(NaN).gain, 0, 'nothing for a missing pool');
  assert.equal(at(1).interval, 1.6);
  assert.ok(at(0.3).gain > 0, 'audible just under BREATH_FROM');
  assert.ok(at(0.05).gain > at(0.3).gain && at(0.05).interval < at(0.3).interval, 'louder and faster as it empties');
  assert.ok(at(0).interval >= 0.8, 'never a pant faster than 0.8 s');
  const out = { gain: 0, interval: 0 };
  assert.equal(breathing(0.2, out), out, 'fills and returns out');
});

test('muffle, low health and shell shock', () => {
  assert.equal(muffleHz(0), 20000);
  assert.ok(Math.abs(muffleHz(1) - 320) < 1e-6);
  assert.ok(muffleHz(0.5) < 3000 && muffleHz(0.5) > 2000);
  assert.equal(muffleHz(-3), 20000);
  assert.equal(healthMuffle(100), 0);
  assert.equal(healthMuffle(35), 0);
  assert.equal(healthMuffle(0), 0, 'the dead are not muffled by health');
  assert.ok(healthMuffle(10) > healthMuffle(30) && healthMuffle(1) <= 0.5);
  const a = { gain: 0, interval: 0 };
  const b = { gain: 0, interval: 0 };
  heartbeat(100, a);
  assert.equal(a.gain, 0);
  heartbeat(30, a);
  heartbeat(5, b);
  assert.ok(b.gain > a.gain && b.interval < a.interval, 'louder and faster as health drops');
  assert.ok(a.gain > 0 && b.interval > 0.5);
  const s = { amount: 0, seconds: 0 };
  shellShock(2, s);
  assert.ok(s.amount > 0.8 && s.seconds > 3);
  shellShock(6, s);
  assert.ok(s.amount > 0.1 && s.amount < 0.8);
  shellShock(12, s);
  assert.equal(s.amount, 0);
  assert.equal(s.seconds, 0);
});

test('voice stealing takes a free voice, else the quietest it is allowed to take', () => {
  const v = (active, level, prio, endTime = 1) => ({ active, level, prio, endTime });
  assert.equal(pickVoice([v(true, 1, 5), v(false, 0, 0), v(true, 0.1, 5)], 0.5, 5), 1, 'free voice first');
  assert.equal(pickVoice([v(true, 0.9, 5), v(true, 0.2, 5), v(true, 0.5, 5)], 0.6, 5), 1, 'the quietest');
  assert.equal(pickVoice([v(true, 0.9, 5), v(true, 0.7, 5)], 0.3, 5), -1, 'a quieter newcomer of the same priority is dropped');
  assert.equal(pickVoice([v(true, 0.9, 5), v(true, 0.7, 5)], 0.3, 6), 1, 'a higher priority may steal a louder voice');
  assert.equal(pickVoice([v(true, 0.01, 9), v(true, 0.6, 3)], 0.5, 5), 1, 'never steals above its priority; a lower priority goes even when louder');
  assert.equal(pickVoice([v(true, 0.01, 9), v(true, 0.6, 8)], 0.5, 5), -1, 'nothing it may take: dropped');
  assert.equal(pickVoice([v(true, 0.3, 5, 9), v(true, 0.3, 5, 2)], 0.5, 5), 1, 'ties: the one that ends first');
  assert.equal(pickVoice([v(true, 0.1, 1), v(true, 0.5, 1), v(false, 0, 0)], 1, 9, 0, 2), 0, 'respects the index range');
});

test('voice stealing gives up the lowest priority first: a footstep never waits on a casing', () => {
  const v = (active, level, prio, endTime = 1) => ({ active, level, prio, endTime });
  // quiet distant footsteps (4) and loud casings (1) and impacts (3) fill the strips
  assert.equal(pickVoice([v(true, 0.02, 4), v(true, 0.6, 1), v(true, 0.03, 4), v(true, 0.5, 3)], 0.01, 4), 1, 'a quieter footstep takes the casing, not nothing');
  assert.equal(pickVoice([v(true, 0.02, 4), v(true, 0.5, 3), v(true, 0.4, 3)], 0.01, 4), 2, 'among the lowest priority sounding, the quietest');
  assert.equal(pickVoice([v(true, 0.02, 4), v(true, 0.6, 1)], 0.3, 5), 1, 'a reload takes the casing before a footstep');
  assert.equal(pickVoice([v(true, 0.02, 4), v(true, 0.03, 4)], 0.01, 4), -1, 'only its own kind left: a quieter newcomer is still dropped');
});

test('surfaces resolve to footstep classes, impact classes and ground kinds', () => {
  for (const s of SURFACE_LIST) {
    assert.ok(FOOTSTEP_CLASSES.includes(footstepClass(s.id)));
    assert.ok(IMPACT_CLASSES.includes(impactClassByIndex(s.index)));
    assert.ok(['hard', 'metal', 'wood', 'soft'].includes(groundKindOfSurface(s.id)));
    assert.ok(ids.has(`step:${footstepClass(s.id)}`) && ids.has(`land:${footstepClass(s.id)}`) && ids.has(`impact:${impactClassByIndex(s.index)}`));
  }
  assert.equal(footstepClass('no_such_surface'), 'concrete');
  assert.equal(impactClassByIndex(999), 'stone');
  assert.equal(groundKind('concrete'), 'hard');
  assert.equal(groundKind('tile'), 'hard');
  assert.equal(groundKind('metal'), 'metal');
  assert.equal(groundKind('wood'), 'wood');
  for (const soft of ['dirt', 'sand', 'gravel', 'soft']) assert.equal(groundKind(soft), 'soft', 'soft ground: a dull thud');
  assert.ok(STEP_KIND.crouch.gain < STEP_KIND.walk.gain && STEP_KIND.walk.gain < STEP_KIND.sprint.gain);
});

test('occlusion is graded by the solid in the way (CONTRACT 9.11): a thin light one lets more through, a wall is the recorded chain\'s wall', () => {
  assert.equal(OCCLUSION_TIERS.length, 3);
  assert.deepEqual(OCCLUSION_TIERS[0], { gain: 1, hz: 22000 }, 'nothing in the way is open');
  assert.equal(OCCLUSION_TIERS[2].gain, OCCLUSION_GAIN, 'the heavy tier is the wall tools/sfx/build.mjs and tests/audio-foley measure through');
  assert.equal(OCCLUSION_TIERS[2].hz, OCCLUSION_HZ);
  assert.deepEqual(OCCLUSION_TIERS[1], { gain: 0.75, hz: 5500 }, 'a thin solid is three quarters of the level with its top end left in');
  for (let t = 1; t < OCCLUSION_TIERS.length; t++) {
    assert.ok(OCCLUSION_TIERS[t].gain < OCCLUSION_TIERS[t - 1].gain, 'gain falls tier by tier');
    assert.ok(OCCLUSION_TIERS[t].hz < OCCLUSION_TIERS[t - 1].hz, 'and so does the low-pass cap');
  }
  const i = (id) => SURFACE_IDS.indexOf(id);
  assert.equal(occlusionTier(i('glass'), 0.1), 1, 'a window pane: thin glass');
  assert.equal(occlusionTier(i('glass'), 0.6), 2, 'glass no one would call thin is a wall');
  assert.equal(occlusionTier(i('wood_crate'), 0.3), 1, 'a crate side');
  assert.equal(occlusionTier(i('metal_corrugated'), 0.2), 1, 'a sheet of steel');
  assert.equal(occlusionTier(i('plaster'), 0.4), 1);
  assert.equal(occlusionTier(i('fabric'), 0.1), 1, 'cloth');
  assert.equal(occlusionTier(i('concrete'), 0.1), 2, 'concrete blocks whatever its thickness');
  assert.equal(occlusionTier(i('dirt'), 0.1), 2, 'a bank of earth is heavy however thin the sample');
  assert.equal(occlusionTier(999, 0.1), 2, 'an unknown surface is a wall');
  assert.equal(occlusionTier(-1, 0.1), 2);
  assert.equal(occlusionTier(i('glass'), NaN), 2, 'an unknown thickness is a wall');
});

test('reload timelines follow the weapon definitions', () => {
  for (const def of WEAPON_LIST) {
    for (const empty of [false, true]) {
      const cues = reloadTimeline(def, empty);
      assert.ok(cues.length >= 2, `${def.id}: has foley`);
      for (const c of cues) {
        assert.ok(ids.has(c.id), `${def.id}: cue ${c.id} is a catalogue sound`);
        assert.ok(c.t >= 0 && Number.isFinite(c.t) && c.gain > 0 && c.gain <= 1);
      }
      const inserts = cues.filter((c) => c.phase === 'insert');
      if (def.reloadType === 'shell') {
        assert.equal(inserts.length, empty ? def.magSize : 3);
        inserts.forEach((c, i) => assert.ok(Math.abs(c.t - (def.reloadStartTime + i * def.shellTime + def.shellAmmoAt)) < 1e-9, 'a shell goes in at shellAmmoAt of its cycle'));
        assert.equal(cues.some((c) => c.id === actionCycleSound(def)), empty, 'an empty tube ends with its own action (the pump\'s, the bolt\'s)');
        assert.equal(reloadTimeline(def, false, 5).filter((c) => c.phase === 'insert').length, 5);
        continue;
      }
      const ammoAt = empty ? def.reloadEmptyAmmoAt : def.reloadAmmoAt;
      const total = empty ? def.reloadEmptyTime : def.reloadTime;
      assert.equal(inserts.length, 1);
      assert.ok(Math.abs(inserts[0].t - ammoAt) < 1e-9, `${def.id}: the magazine seats exactly at the ammo-in point`);
      for (const c of cues) {
        if (c.phase === 'pre') assert.ok(c.t < ammoAt, `${def.id}: ${c.id} before the ammo-in point`);
        if (c.phase === 'post') assert.ok(c.t > ammoAt && c.t < total, `${def.id}: ${c.id} between ammo-in and the end`);
      }
      const want = RELOAD_CUES[def.id];
      const list = [...want.tactical, ...(empty ? want.empty : [])].sort((a, b) => a[2] - b[2]);
      assert.deepEqual(
        cues.map((c) => `${c.id} ${c.phase}`),
        list.map(([id, phase]) => `${id} ${phase}`),
        `${def.id} ${empty ? 'empty' : 'tactical'}: its own cues, in order`,
      );
    }
  }
});

/** Each gun's reload foley (ids and phases); the third column only orders them (the beat's place in the reload). */
const RELOAD_CUES = {
  kr7: { tactical: [['gear', 'pre', 0], ['mag_out:rifle', 'pre', 1], ['mag_in:rifle', 'insert', 2]], empty: [['release:rifle', 'post', 3]] },
  warden: { tactical: [['gear', 'pre', 0], ['mag_out:rifle', 'pre', 1], ['mag_in:rifle', 'insert', 2]], empty: [['charge:rifle', 'post', 3]] },
  meridian: { tactical: [['gear', 'pre', 0], ['mag_out:rifle', 'pre', 1], ['mag_in:rifle', 'insert', 2]], empty: [['charge:rifle', 'post', 3]] },
  vesper: { tactical: [['gear', 'pre', 0], ['mag_out:smg', 'pre', 1], ['mag_in:smg', 'insert', 2]], empty: [['charge:smg', 'post', 3]] },
  longbow: { tactical: [['gear', 'pre', 0], ['mag_out:bolt', 'pre', 1], ['mag_in:bolt', 'insert', 2]], empty: [['bolt:open', 'pre', 0.5], ['bolt:close', 'post', 3]] },
  bulwark: {
    tactical: [['gear', 'pre', 0], ['belt:open', 'pre', 1], ['belt:box_off', 'pre', 2], ['belt:box_on', 'insert', 3], ['belt:lay', 'post', 4], ['belt:close', 'post', 5]],
    empty: [['charge:lmg', 'post', 6]],
  },
  p9: { tactical: [['gear', 'pre', 0], ['mag_out:pistol', 'pre', 1], ['mag_in:pistol', 'insert', 2]], empty: [['release:pistol', 'post', 3]] },
  mantis: { tactical: [['gear', 'pre', 0], ['mag_out:pistol', 'pre', 1], ['mag_in:pistol', 'insert', 2]], empty: [['release:pistol', 'post', 3]] },
  judge: { tactical: [['gear', 'pre', 0], ['cyl:open', 'pre', 1], ['cyl:eject', 'pre', 2], ['cyl:load', 'insert', 3], ['cyl:close', 'post', 4]], empty: [] },
  hydra: { tactical: [['gear', 'pre', 0], ['mag_out:rifle', 'pre', 1], ['mag_in:rifle', 'insert', 2]], empty: [['release:rifle', 'post', 3]] },
};

test('reload sounds land on the first-person beats, for every gun, tactical and empty', () => {
  for (const def of WEAPON_LIST) {
    for (const empty of [false, true]) {
      const name = `${def.id} ${empty ? 'empty' : 'tactical'}`;
      let beats;
      if (def.reloadType === 'shell') {
        const end = def.reloadStartTime + def.magSize * def.shellTime;
        beats = shellEndBeats(def, empty).map((b) => ({ id: b.id, t: end + b.t }));
      } else if (def.reloadStyle === 'cylinder') beats = cylinderBeats(def, empty);
      else beats = reloadPlan(def, empty).beats;
      let landed = 0;
      for (const c of reloadTimeline(def, empty)) {
        if (!c.beat) continue;
        const b = beats.find((x) => x.id === c.beat);
        assert.ok(b, `${name}: ${c.id} lands on "${c.beat}", a beat of the first-person reload`);
        const hit = c.t + accentOf(c.id);
        assert.ok(Math.abs(hit - b.t) <= 0.02, `${name}: ${c.id} hits at ${hit.toFixed(3)} s, its beat is at ${b.t.toFixed(3)} s`);
        landed++;
      }
      assert.ok(landed > 0 || (def.reloadType === 'shell' && !empty), `${name}: its sounds land on beats`);
    }
  }
  // The new sounds start on their accent's side of the phase they belong to.
  for (const id of ['release:rifle', 'release:pistol', 'bolt:open', 'bolt:close']) assert.ok(ids.has(id), `${id} is a catalogue sound`);
});

test("a shell gun's empty close plays its own action: the pump's for the pump, the bolt's for the semi-automatic", () => {
  const ids = new Set(buildCatalogue().map((e) => e.id));
  assert.equal(actionCycleSound(WEAPONS.hammer), 'cycle:pump');
  assert.equal(actionCycleSound(WEAPONS.cinder), 'cycle:bolt_manual');
  for (const id of ['cycle:pump', 'cycle:bolt_manual']) assert.ok(ids.has(id), `${id} is a catalogue sound`);
  const hammer = reloadTimeline(WEAPONS.hammer, true);
  const cinder = reloadTimeline(WEAPONS.cinder, true);
  const cueOf = (cues) => cues.find((c) => c.phase === 'post' && c.beat === 'pump');
  assert.equal(cueOf(hammer).id, 'cycle:pump', 'the pump shotgun racks its pump');
  assert.equal(cueOf(cinder).id, 'cycle:bolt_manual', 'the semi-automatic cycles its carrier');
  // The action's slam lands on the rack's, for each gun.
  for (const def of [WEAPONS.hammer, WEAPONS.cinder]) {
    near(pumpDelay(def) + accentOf(actionCycleSound(def)), shellEndBeats(def, true)[0].t, `${def.id}: the action's slam is the rack's slam`);
  }
});
test("the pump's start: its slam lands on the rack's", () => {
  const def = WEAPONS.hammer;
  near(pumpDelay(def) + accentOf('cycle:pump'), shellEndBeats(def, true)[0].t, 'the pump slam is the rack slam');
  assert.ok(pumpDelay(def) >= 0 && pumpDelay(def) < def.reloadEndEmptyTime, 'it starts inside the close');
});

function near(a, b, what) {
  assert.ok(Math.abs(a - b) < 1e-9, `${what}: ${a} vs ${b}`);
}

test('weapon mix: every sound class has a level and a reach; small calibres are subsonic', () => {
  const classes = new Set(WEAPON_LIST.map((w) => w.soundClass));
  for (const c of classes) {
    assert.ok(WEAPON_LEVEL[c] > 0.2 && WEAPON_LEVEL[c] <= 1, c);
    assert.ok(WEAPON_REACH[c] > 0.5 && WEAPON_REACH[c] < 2, c);
  }
  assert.ok(Math.abs(weaponMix('longbow').level - WEAPON_LEVEL.sniper * 10 ** (GUN_VOICE.longbow.gainDb / 20)) < 1e-12, 'the longbow at its class level signed by its gun voice');
  assert.ok(weaponMix('longbow').reach > weaponMix('p9').reach);
  // how much of the place a class wakes: the long rifle most, the pistol least
  for (const c of classes) assert.ok(WEAPON_TAIL[c] >= 0.7 && WEAPON_TAIL[c] <= 1.4, c);
  assert.ok(weaponMix('longbow').tail > weaponMix('kr7').tail && weaponMix('kr7').tail > weaponMix('p9').tail);
  assert.equal(weaponMix('kr7').supersonic, true);
  assert.equal(weaponMix('p9').supersonic, false);
  assert.equal(weaponMix('nope').level, WEAPON_LEVEL.ar);
  assert.ok(shellDelay(0) >= 0.45 && shellDelay(1) <= 0.7 + 1e-9);
});

test('gun voices: every weapon has its own bounded signature on top of its class (CONTRACT 9.11), inside ±1.5 dB of the class level', () => {
  const sigs = new Map();
  for (const w of WEAPON_LIST) {
    const v = GUN_VOICE[w.id];
    assert.ok(v, `${w.id} has a gun voice`);
    assert.ok(v.rate >= 0.88 && v.rate <= 1.12, `${w.id}: rate ${v.rate}`);
    assert.ok(v.lp >= 4000 && v.lp <= 22000, `${w.id}: lp ${v.lp}`);
    assert.ok(Math.abs(v.gainDb) <= 1.5, `${w.id}: gainDb ${v.gainDb} (the class ceiling)`);
    assert.ok(v.tailMul >= 0.75 && v.tailMul <= 1.3, `${w.id}: tailMul ${v.tailMul}`);
    const mix = weaponMix(w.id);
    const db = 20 * Math.log10(mix.level / WEAPON_LEVEL[w.soundClass]);
    assert.ok(Math.abs(db - v.gainDb) < 1e-9 && Math.abs(db) <= 1.5, `${w.id}: played ${db.toFixed(2)} dB vs its class`);
    assert.equal(mix.rate, v.rate, `${w.id}: weaponMix carries the rate`);
    assert.equal(mix.lp, v.lp, `${w.id}: weaponMix carries the low-pass cap`);
    assert.ok(Math.abs(mix.tail / WEAPON_TAIL[w.soundClass] - v.tailMul) < 1e-9, `${w.id}: weaponMix carries the tail`);
    const key = [v.rate, v.gainDb, v.lp, v.tailMul].join('/');
    assert.ok(!sigs.has(key), `${w.id}: signature collides with ${sigs.get(key)}`);
    sigs.set(key, w.id);
  }
  assert.equal(Object.keys(GUN_VOICE).length, WEAPON_LIST.length, 'one signature per gun, no strays');
  // Physics cues, blind-recognisable within a shared class.
  assert.ok(GUN_VOICE.mantis.rate < GUN_VOICE.p9.rate && GUN_VOICE.mantis.lp < GUN_VOICE.p9.lp, 'the .45 machine pistol barks lower and darker than the 9 mm');
  assert.ok(GUN_VOICE.hammer.rate < GUN_VOICE.cinder.rate && GUN_VOICE.hammer.lp < GUN_VOICE.cinder.lp, 'the pump booms slower and darker than the semi');
  assert.ok(GUN_VOICE.vesper.rate > GUN_VOICE.kr7.rate, 'the SMG is tighter and higher than the carbine');
  assert.ok(GUN_VOICE.warden.rate < GUN_VOICE.kr7.rate, 'the battle rifle is heavier and lower than the carbine');
  assert.ok(weaponMix('longbow').tail > weaponMix('meridian').tail && weaponMix('meridian').tail > weaponMix('kr7').tail, 'the long rifles\' tails outlast the carbine\'s');
  // An unknown weapon keeps the neutral class voice.
  const nope = weaponMix('nope');
  assert.equal(nope.level, WEAPON_LEVEL.ar);
  assert.equal(nope.rate, 1);
  assert.equal(nope.lp, 22000);
});

test('equipFoley: equipping on the Arsenal Board plays the item\'s own mechanism (CONTRACT 9.12), a sound the catalogue has', () => {
  const ids = new Set(buildCatalogue().map((e) => e.id));
  const want = { kr7: 'charge:rifle', warden: 'charge:rifle', vesper: 'charge:smg', hammer: 'cycle:pump', cinder: 'cycle:pump', longbow: 'bolt:close', bulwark: 'belt:close', p9: 'release:pistol', mantis: 'release:pistol', judge: 'cyl:close', flash: 'pin_pull', smoke: 'pin_pull' };
  for (const [id, foley] of Object.entries(want)) {
    assert.equal(equipFoley(id), foley, id);
    assert.ok(ids.has(foley), `${foley} is in the catalogue`);
  }
  for (const id of ['', 'nope', null, undefined, '__proto__']) assert.equal(equipFoley(id), null);
});

test('every gun has an equip sound of its own: a new gun is never silent on the board', () => {
  for (const w of WEAPON_LIST) {
    const foley = equipFoley(w.id);
    assert.ok(foley, `${w.id} has an equip sound`);
    assert.ok(ids.has(foley), `${foley} is in the catalogue`);
  }
});
