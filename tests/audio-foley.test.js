// audio: the recorded weapon handling and movement foley (rec-foley, CONTRACT 9.11). Every id in its
// scope plays recordings only (the table's `synth: false`): never its synthesised recipe in a match,
// silent until its files are in; the footsteps alternate feet; the files are CC0, within their own
// size budget, timed to the first-person beats, and levelled so a footstep never outdoes a shot.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SAMPLE_FILES } from '../client/src/audio/sampleFiles.js';
import { createSamples, trimLead } from '../client/src/audio/samples.js';
import { createRecipeBank, recipes } from '../client/src/audio/synth/recipes.js';
import { CATEGORY, STEP_KIND, KNIFE_STAB_THRUST, HEARD_FLOOR, OCCLUSION_GAIN, OCCLUSION_HZ, distanceGain, airAbsorptionHz } from '../client/src/audio/mix.js';
import { biquad } from '../client/src/audio/synth/dspCore.js';
import { momentaryMax } from '../tools/sfx/lib.mjs';
import { accentOf } from '../client/src/audio/synth/mech.js';
import { buildCatalogue } from '../client/src/audio/synth/catalogue.js';
import { WEAPONS } from '../shared/weapons.js';
import { FOOTSTEP_CLASSES } from '../shared/materials.js';
import { FOLEY_SCOPE, FOLEY_NOT_COVERED, FOLEY_SOURCES, FOLEY_RECIPES, FOLEY_REFERENCE_LUFS, FOLEY_RATE, STEP_PEAK_DB, LAND_PEAK_DB } from '../tools/sfx/foley.mjs';
import { VOICE_IDS } from '../tools/sfx/voice.mjs';
import { KENNEY_RECIPES } from '../tools/sfx/kenney.mjs';
import { UI_BOARD_IDS } from '../tools/sfx/boardUi.mjs';
import { REFERENCE_LUFS } from '../tools/sfx/recipes.mjs';
import { SOURCES } from '../tools/sfx/sources.mjs';
import { EV, createEventBus } from '../shared/events.js';
import { FakeAudioContext } from '../client/src/audio/dev/fakeContext.mjs';
import { createAudio } from '../client/src/audio/index.js';

/** The alert layer's ids (the medals and the rest of wave 14's takes). */
const KENNEY_IDS = KENNEY_RECIPES.map((r) => r.id);

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MEASURED = JSON.parse(readFileSync(join(ROOT, 'tools', 'sfx', 'measured.json'), 'utf8'));
/** The foley's own budget: both formats together, and what one browser downloads (Opus in WebM). */
const FOLEY_BUDGET_ALL = 1.2 * 1024 * 1024;
const FOLEY_BUDGET_WEBM = 560 * 1024;
const covered = FOLEY_SCOPE.filter((id) => !(id in FOLEY_NOT_COVERED));

test('foley: the scope is the 61 ids the game plays (with knife:glass and knife:soft); each has recorded files or a stated reason, never both', () => {
  assert.equal(FOLEY_SCOPE.length, 61);
  assert.equal(new Set(FOLEY_SCOPE).size, 61);
  const ids = new Set(buildCatalogue().map((e) => e.id));
  for (const id of FOLEY_SCOPE) assert.ok(ids.has(id), `${id} is a catalogue id`);
  for (const [id, why] of Object.entries(FOLEY_NOT_COVERED)) {
    assert.ok(FOLEY_SCOPE.includes(id), `${id} is in scope`);
    assert.ok(typeof why === 'string' && why.length > 20, `${id}: a reason`);
    assert.equal(SAMPLE_FILES[id], undefined, `${id}: no file shipped for it`);
  }
  for (const id of covered) {
    const e = SAMPLE_FILES[id];
    assert.ok(e, `${id} has recorded files`);
    assert.equal(e.synth, false, `${id} plays its recordings only`);
    assert.ok(FOLEY_RECIPES.some((r) => r.id === id && r.recordedOnly), `${id}: its recipe is recorded-only`);
  }
  // nothing else is recorded-only: the guns, hits and the rest keep their fallbacks
  // The recorded-only ids are the foley's, the announcer's eight voice lines, the board's six medals
  // and the board's three interface sounds, the alert layer's takes, the drop confirm - whose
  // glockenspiel tone left the game with the rest of the celesta (wave 14), so it plays its
  // recorded metal ping or nothing - and nothing else.
  const DROP_CONFIRM = 'hit:confirm';
  assert.equal(SAMPLE_FILES[DROP_CONFIRM].synth, false, 'the drop confirm plays its recording or nothing');
  for (const [id, e] of Object.entries(SAMPLE_FILES)) if (e.synth === false) {
    assert.ok(FOLEY_SCOPE.includes(id) || VOICE_IDS.includes(id) || KENNEY_IDS.includes(id) || UI_BOARD_IDS.includes(id) || id === DROP_CONFIRM,
      `${id} is foley, the announcer's voice, the board's own recording, or the drop confirm`);
  }
});

test('foley: footsteps have 4-6 takes per surface (consecutive steps: even and odd are the two feet), and two kinds of a landing', () => {
  for (const c of FOOTSTEP_CLASSES) {
    const step = SAMPLE_FILES[`step:${c}`];
    assert.ok(step.files.length >= 4 && step.files.length <= 6 && step.files.length % 2 === 0, `step:${c}: ${step.files.length} takes, an even count`);
    assert.ok(SAMPLE_FILES[`land:${c}`].files.length >= 2, `land:${c}: at least two takes`);
  }
  const handling = covered.filter((id) => !/^(step|land):/.test(id));
  const single = handling.filter((id) => SAMPLE_FILES[id].files.length < 2);
  assert.ok(single.length <= 6, `few handling sounds have one take only: ${single.join(', ')}`);
});

test('foley: every source is a CC0 recording with its page and author, credited in LICENSES.md', () => {
  const md = readFileSync(join(ROOT, 'client', 'public', 'audio', 'LICENSES.md'), 'utf8');
  for (const [key, s] of Object.entries(FOLEY_SOURCES)) {
    assert.match(s.url, /^https:\/\/freesound\.org\/people\/[^/]+\/sounds\/\d+\/$/, key);
    assert.match(s.licence, /^CC0 1\.0 /, `${key}: CC0`);
    assert.ok(s.author && s.title && s.note, key);
  }
  for (const id of covered) {
    for (const key of SAMPLE_FILES[id].sources) {
      // the foley's own recordings, or the knife swing's whooshes (the stab's thrust): CC0 either way
      const s = FOLEY_SOURCES[key] || SOURCES[key];
      // ammo:land's take is the one foley source under ElevenLabs' commercial plan, not CC0 (ds294)
      assert.ok(s && (/^CC0 1\.0 /.test(s.licence) || (key === 'elAmmoLand' && /^ElevenLabs Sound Effects, commercial plan/.test(s.licence))), `${id}: ${key} is a CC0 source`);
      const row = md.split('\n').find((l) => l.startsWith(`| ${key} |`));
      assert.ok(row && row.includes(s.url) && row.includes(s.author), `${key} is credited`);
    }
    assert.ok(md.includes(`\`${id}\``), `${id} is listed`);
  }
});

test('foley: no synthesised layer: the recipes import filters only, never a generator', () => {
  // Kept as a pin: a module's import list is a build-time graph Node exposes no seam for; the
  // recipes' recorded-only shape (every take a described recording) is asserted just below.
  const src = readFileSync(join(ROOT, 'tools', 'sfx', 'foley.mjs'), 'utf8');
  const imports = [...src.matchAll(/^import .* from '([^']+)';$/gm)].map((m) => m[1]);
  assert.deepEqual(imports.sort(), ['../../client/src/audio/synth/dspCore.js', '../../shared/materials.js', '../../shared/weapons.js'].sort());
  const names = /import \{([^}]+)\} from '..\/..\/client\/src\/audio\/synth\/dspCore.js'/.exec(src)[1].split(',').map((s) => s.trim());
  for (const n of names) assert.ok(['biquad', 'hp1', 'lp1'].includes(n), `${n}: a filter`);
  for (const r of FOLEY_RECIPES) assert.ok(r.sources.length > 0 && r.sources.every((k) => SOURCES[k]), r.id);
  // every foley recording is used, and only recordings are (the knife swing's whooshes besides)
  const used = new Set(FOLEY_RECIPES.flatMap((r) => r.sources));
  for (const key of Object.keys(FOLEY_SOURCES)) assert.ok(used.has(key), `${key} is used`);
  // the world's own CC0 takes the knife reuses: the swing whooshes, and glass and soft (knife:glass, knife:soft)
  for (const key of used) assert.ok(FOLEY_SOURCES[key] || ['whipWoosh', 'cableSwoosh', 'kImpGlass1', 'glassClatter', 'snapper', 'kImpSoft1', 'tyrePunch', 'elAmmoLand'].includes(key), key);
});

test('foley: within its size budget, at the foley bit rates', () => {
  let all = 0;
  let webm = 0;
  for (const id of covered) all += SAMPLE_FILES[id].bytes;
  for (const id of covered) {
    for (const f of SAMPLE_FILES[id].files) webm += readFileSync(join(ROOT, 'client', 'public', 'audio', `${f}.webm`)).length;
  }
  assert.ok(all <= FOLEY_BUDGET_ALL, `foley ${all} B in both formats, within ${FOLEY_BUDGET_ALL}`);
  assert.ok(webm <= FOLEY_BUDGET_WEBM, `foley ${webm} B of Opus, within ${FOLEY_BUDGET_WEBM}`);
  assert.deepEqual({ ...FOLEY_RATE }, { webm: 48, mp3: 64 });
});

test('foley: levelled to the frozen targets (under one only where a cap held it)', () => {
  for (const id of covered) {
    const m = MEASURED[id];
    assert.ok(m, `${id} was measured by the build`);
    assert.equal(m.target, REFERENCE_LUFS[id] ?? FOLEY_REFERENCE_LUFS[id], `${id}: the frozen target`);
    const recipe = FOLEY_RECIPES.find((r) => r.id === id);
    for (const [i, v] of m.variants.entries()) {
      assert.ok(v.lufs <= m.target + 0.5 && v.lufs >= m.target - 8, `${id} v${i}: ${v.lufs} LUFS against ${m.target}`);
      // under it only where a cap held it: the limiter's cap, a peak cap, or a lossy copy at -0.3 dBFS decoded
      const capped = v.limited >= recipe.maxLimit - 0.1 || (recipe.maxPeakDb !== undefined && v.peakDb >= recipe.maxPeakDb - 0.1) || v.decodeTrimDb < 0;
      if (v.lufs < m.target - 0.6) assert.ok(capped, `${id} v${i}: under its target only where a cap held it`);
      assert.ok(v.limited <= recipe.maxLimit + 0.05, `${id} v${i}: limited ${v.limited} dB`);
    }
  }
});

/**
 * Today's (main's) synthesised footsteps and landings at the listener, `d` m away, in the open or behind
 * a wall: the chain the build measures the recordings through (player.js: the category's level, the
 * cue's gain, the distance gain, the occlusion's gain; graph.js: the air's or the wall's low-pass, Q 0.5
 * read in dB).
 */
function synthAt(id, cat, gain, d, blocked) {
  const e = buildCatalogue().find((x) => x.id === id);
  const c = CATEGORY[cat];
  const g = c.gain * gain * distanceGain(d, c.ref, c.max, c.rolloff) * (blocked ? OCCLUSION_GAIN : 1);
  let sum = 0;
  for (let v = 0; v < e.variants; v++) {
    const y = Float32Array.from(e.render(v).channels[0], (x) => x * g);
    biquad(y, 'lp', Math.min(airAbsorptionHz(d, c.air), blocked ? OCCLUSION_HZ : Infinity, 20000), 10 ** (0.5 / 20));
    sum += momentaryMax([y]);
  }
  return sum / e.variants;
}

/**
 * Behind a wall a recorded step keeps more of itself than today's did: its weight is under 1.7 kHz
 * (the wall's low-pass), where a synthesised step's click was over it. No EQ short of making it
 * click like one closes that (a 12 dB shelf moves it 1.3 LU), so it is bounded, never quieter.
 */
const WALLED_OVER_TODAY = 5;

test('foley: an enemy\'s footsteps at 5, 15 and 30 m are as loud as today\'s in the open (within 1.5 LU), never quieter behind a wall; landings close', () => {
  const mean = (id, key, d) => MEASURED[id].variants.reduce((s, v) => s + v[key][d], 0) / MEASURED[id].variants.length;
  for (const c of FOOTSTEP_CLASSES) {
    for (const d of [5, 15, 30]) {
      const open = mean(`step:${c}`, 'chain', d);
      const today = synthAt(`step:${c}`, 'step', STEP_KIND.walk.gain, d, false);
      assert.ok(Math.abs(open - today) <= 1.5, `step:${c} at ${d} m: ${open.toFixed(1)} LUFS, today ${today.toFixed(1)}`);
      const walled = mean(`step:${c}`, 'chainBlocked', d);
      const walledToday = synthAt(`step:${c}`, 'step', STEP_KIND.walk.gain, d, true);
      assert.ok(walled >= walledToday - 1.5 && walled <= walledToday + WALLED_OVER_TODAY, `step:${c} at ${d} m behind a wall: ${walled.toFixed(1)} LUFS, today ${walledToday.toFixed(1)}`);
      // a landing's recorded crunch is peakier than the synthesised thud: at most 4 LU under it, never over
      const land = mean(`land:${c}`, 'chain', d);
      const landToday = synthAt(`land:${c}`, 'land', 0.72, d, false);
      assert.ok(land <= landToday + 1.5 && land >= landToday - 4, `land:${c} at ${d} m: ${land.toFixed(1)} LUFS, today ${landToday.toFixed(1)}`);
      const landWalled = mean(`land:${c}`, 'chainBlocked', d);
      const landWalledToday = synthAt(`land:${c}`, 'land', 0.72, d, true);
      assert.ok(landWalled >= landWalledToday - 4 && landWalled <= landWalledToday + WALLED_OVER_TODAY, `land:${c} at ${d} m behind a wall: ${landWalled.toFixed(1)} LUFS, today ${landWalledToday.toFixed(1)}`);
    }
  }
});

test('foley: by peak, an enemy\'s sprinting step and a jump\'s landing never out-peak the quietest shot from the same distance; every file decodes under -0.3 dBFS', () => {
  // the P9's shot at its class level and the shot category's gain, decoded from its files (2026-11-30),
  // carried by its own reach (WEAPON_REACH: the pistol's 0.75)
  const PISTOL_PEAK_DB = -14.4;
  const PISTOL_REACH = 0.75;
  const db = (g) => 20 * Math.log10(g);
  const shot = CATEGORY.shot;
  for (const c of FOOTSTEP_CLASSES) {
    // what the player hears: the louder of each file's decoded copies
    const step = Math.max(...MEASURED[`step:${c}`].variants.map((v) => v.decodedDb));
    const land = Math.max(...MEASURED[`land:${c}`].variants.map((v) => v.decodedDb));
    assert.ok(step <= STEP_PEAK_DB + 0.01, `step:${c} decodes to ${step} dBFS`);
    assert.ok(Math.max(...MEASURED[`land:${c}`].variants.map((v) => v.peakDb)) <= LAND_PEAK_DB + 0.05, `land:${c} peaks at ${land} dBFS`);
    for (const d of [5, 15, 30]) {
      const pistol = PISTOL_PEAK_DB + db(distanceGain(d, shot.ref * PISTOL_REACH, shot.max * PISTOL_REACH, shot.rolloff));
      const sprint = step + db(CATEGORY.step.gain * STEP_KIND.sprint.gain * distanceGain(d, CATEGORY.step.ref, CATEGORY.step.max, CATEGORY.step.rolloff));
      assert.ok(sprint <= pistol, `a sprint step on ${c} at ${d} m peaks at ${sprint.toFixed(1)}, the pistol at ${pistol.toFixed(1)}`);
      const landing = land + db(CATEGORY.land.gain * 0.72 * distanceGain(d, CATEGORY.land.ref, CATEGORY.land.max, CATEGORY.land.rolloff));
      assert.ok(landing <= pistol, `a landing on ${c} at ${d} m peaks at ${landing.toFixed(1)}, the pistol at ${pistol.toFixed(1)}`);
    }
  }
  for (const id of covered) {
    for (const [i, v] of MEASURED[id].variants.entries()) assert.ok(v.decodedDb <= -0.3, `${id} v${i} decodes to ${v.decodedDb} dBFS`);
  }
});

test('foley: a sound that starts after silence of its own keeps it (its hit lands on its beat); only a decoder\'s priming is cut', () => {
  const ac = new FakeAudioContext();
  const mk = (silence) => {
    const b = ac.createBuffer(1, silence + 4800, 48000);
    b.getChannelData(0).fill(0.4, silence);
    return b;
  };
  const LEAD = 0.147; // the pump: its back stroke 0.147 s in, its slam on the view's rack
  const own = mk(Math.round(LEAD * 48000));
  assert.equal(trimLead(ac, own, LEAD), own, 'an Opus copy (no priming): left alone');
  const primed = mk(Math.round(LEAD * 48000) + 1105);
  const cut = trimLead(ac, primed, LEAD);
  assert.equal(cut.length, 4800 + Math.round(LEAD * 48000), 'an MP3 copy: only the priming is cut');
  assert.ok(Math.abs(cut.getChannelData(0)[Math.round(LEAD * 48000)] - 0.4) < 1e-6);
  assert.equal(cut.getChannelData(0)[Math.round(LEAD * 48000) - 1], 0);
  assert.ok(trimLead(ac, own).length < own.length, 'without its lead the old rule would have cut it (the bug this fixes)');
  // the table carries each file's lead where it is over the 10 ms the loader trims
  for (const id of covered) {
    const e = SAMPLE_FILES[id];
    MEASURED[id].variants.forEach((v, i) => {
      if (v.leadMs > 10) assert.ok(e.leads && Math.abs(e.leads[i] * 1000 - v.leadMs) <= 1, `${id} v${i}: its ${v.leadMs} ms lead is in the table`);
      else if (e.leads) assert.ok(e.leads[i] <= 0.0105, `${id} v${i}`);
    });
  }
  assert.ok(SAMPLE_FILES['cycle:pump'].leads, 'the pump has its leads');
});

test('foley: an enemy walking 18 m away is still heard on every surface (direction and distance read from the steps)', () => {
  const cat = CATEGORY.step;
  const g = cat.gain * STEP_KIND.walk.gain * distanceGain(18, cat.ref, cat.max, cat.rolloff);
  assert.ok(g >= 0.004, `the player starts the voice (its gain ${g.toFixed(4)})`);
  for (const c of FOOTSTEP_CLASSES) {
    const quietest = Math.min(...MEASURED[`step:${c}`].variants.map((v) => v.peakDb));
    const heard = g * 10 ** (quietest / 20);
    assert.ok(heard >= HEARD_FLOOR * 4, `step:${c} at 18 m peaks at ${(20 * Math.log10(heard)).toFixed(1)} dBFS, 12 dB over the floor of hearing`);
  }
});

test('foley: each reload, cycle and knife sound is loudest where its beat is (accentOf, 3 ms of padding)', () => {
  const ACCENTED = ['charge:rifle', 'charge:smg', 'charge:pistol', 'charge:lmg', 'release:rifle', 'bolt:open', 'bolt:close', 'cycle:pump', 'belt:open', 'belt:close'];
  for (const id of covered) {
    const m = MEASURED[id];
    const want = id === 'knife:stab' ? KNIFE_STAB_THRUST * 1000 + 3 : ACCENTED.includes(id) ? accentOf(id) * 1000 + 3 : null;
    if (want !== null) {
      // the bolt closing has two hits on the view's beats: pushed home (0.17 s) and locked (accentOf, 0.26 s)
      const also = id === 'bolt:close' ? 170 + 3 : want;
      for (const [i, v] of m.variants.entries()) assert.ok(Math.abs(v.peakMs - want) <= 15 || Math.abs(v.peakMs - also) <= 15, `${id} v${i}: loudest at ${v.peakMs} ms, its beat at ${want.toFixed(0)}`);
    } else if (/^(mag_in|mag_out|shell_insert|dry|belt:box|knife:(metal|wood|concrete|world))/.test(id)) {
      // the hit is the sound's start: the seat, the release, the click, the blade meeting the world
      for (const [i, v] of m.variants.entries()) assert.ok(v.peakMs <= 40, `${id} v${i}: loudest at ${v.peakMs} ms, at its start`);
    } else if (/^(step|land):/.test(id)) {
      // the heel lands as the step event comes: the sound starts at once (its crunch may peak later)
      for (const [i, v] of m.variants.entries()) assert.ok(v.onsetMs <= 30, `${id} v${i}: starts at ${v.onsetMs} ms`);
    }
  }
  // the pump's strokes are the view's (view/actions.js PUMP: back at 0.3, home at 0.7 of the cycle)
  assert.ok(Math.abs(accentOf('cycle:pump') - 0.7 * WEAPONS.hammer.cycleTime) < 1e-9);
});

// ------------------------------------------------------------ the engine --

test('bank: a recorded-only id never renders nor plays its recipe: silent until its files come, and for good when they fail', async () => {
  const bank = createRecipeBank({ deferred: ['step:concrete', 'ui:click'], silent: ['step:concrete'] });
  const ac = new FakeAudioContext();
  const step = bank.get('step:concrete');
  assert.equal(bank.buffer(step, 0, ac), null, 'no recipe on demand');
  assert.ok(bank.buffer(bank.get('ui:click'), 0, ac), 'an id with a fallback still renders it');
  bank.warm(true);
  bank.prioritise(['step:concrete', 'jump']);
  // the background queue runs (on this thread, in slices): the other ids render, this one never does
  for (let i = 0; i < 60 && bank.readyVariant(bank.get('jump')) < 0; i++) await new Promise((r) => setTimeout(r, 15));
  assert.ok(bank.readyVariant(bank.get('jump')) >= 0, 'the queue ran');
  assert.equal(bank.readyVariant(step), -1, 'nothing rendered in the background either');
  bank.release('step:concrete');
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(bank.readyVariant(step), -1, 'released (its files failed): still nothing rendered');
  assert.equal(bank.buffer(step, 0, ac, true), null, 'files failed: still silent, even forced');
  const bufs = [0, 1, 2, 3, 4, 5].map((i) => {
    const b = ac.createBuffer(1, 100 + i, 48000);
    b.getChannelData(0).fill(0.1);
    return b;
  });
  bank.install('step:concrete', bufs);
  assert.equal(bank.buffer(step, 3, ac), bufs[3], 'its files play once installed');
  bank.dispose();
});

test('bank: footsteps alternate feet: a foot picks only that parity of a recorded walk, never the take played last', () => {
  const bank = createRecipeBank({ deferred: ['step:wood'], silent: ['step:wood'] });
  const ac = new FakeAudioContext();
  const rec = bank.get('step:wood');
  bank.install('step:wood', [0, 1, 2, 3, 4, 5].map(() => ac.createBuffer(1, 10, 48000)));
  let last = -1;
  for (let i = 0; i < 60; i++) {
    const foot = i & 1;
    bank.foot(rec, foot);
    const v = bank.pickVariant(rec, (i * 0.618) % 1);
    assert.equal(v % 2, foot, `step ${i}: foot ${foot} took take ${v}`);
    assert.notEqual(v, last);
    last = v;
  }
  bank.foot(rec, 1);
  bank.foot(rec, -1);
  const seen = new Set();
  for (let i = 0; i < 40; i++) seen.add(bank.pickVariant(rec, (i * 0.37) % 1) % 2);
  assert.equal(seen.size, 2, 'with no foot asked, either parity');
  bank.dispose();
});

/** A context that decodes anything into a short buffer. */
function quickAc() {
  return {
    sampleRate: 48000,
    createBuffer(channels, length, sampleRate) {
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      return { numberOfChannels: channels, length, sampleRate, duration: length / sampleRate, getChannelData: (c) => data[c], copyToChannel: (s, c) => data[c].set(s.subarray(0, length)) };
    },
    decodeAudioData(data) {
      const b = this.createBuffer(1, 480, 48000);
      b.getChannelData(0).fill(0.2);
      return Promise.resolve(b);
    },
  };
}

test('samples: while a match loads, no foley request starts (urgent ones aside); they go on after, at low priority', async () => {
  const table = Object.freeze({
    'ui:click': { files: ['ui-click-1'], v: 'a' },
    'step:concrete': { files: ['step-concrete-1', 'step-concrete-2'], v: 'b', synth: false },
    'land:concrete': { files: ['land-concrete-1'], v: 'c', synth: false },
  });
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, priority: init?.priority });
    return { ok: true, arrayBuffer: async () => new ArrayBuffer(8) };
  };
  const bank = createRecipeBank({ deferred: Object.keys(table), silent: ['step:concrete', 'land:concrete'] });
  const s = createSamples({ ac: quickAc(), bank, table, fetchImpl, canPlayType: () => 'probably' });
  s.pause(true);
  const all = s.load(['step:concrete', 'ui:click', 'land:concrete']);
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(calls.map((c) => c.url.split('?')[0]), ['audio/ui-click-1.webm'], 'the foley waits while the match loads');
  await s.load(['land:concrete'], { urgent: true });
  assert.ok(calls.some((c) => c.url.startsWith('audio/land-concrete-1')), 'an urgent one goes anyway');
  assert.equal(s.state('step:concrete'), undefined);
  s.pause(false);
  await all;
  assert.equal(s.state('step:concrete'), 'ready');
  assert.deepEqual(calls.filter((c) => c.url.startsWith('audio/step-')).map((c) => c.priority), ['low', 'low'], 'the foley asks at low priority');
  assert.equal(calls.find((c) => c.url.startsWith('audio/ui-')).priority, undefined, 'the rest as before');
  bank.dispose();
});

test('engine: a footstep while its files are on their way is silent (never the synth), then plays the recording, the feet taking turns', async () => {
  const had = Object.prototype.hasOwnProperty.call(globalThis, 'window');
  const before = globalThis.window;
  globalThis.window = { AudioContext: FakeAudioContext };
  // a decoded file is 4800 samples and its take's number more (step-concrete-3: 4803), so the take played can be told
  FakeAudioContext.prototype.decodeAudioData = function decodeAudioData(data) {
    const b = this.createBuffer(1, 4800 + new Uint8Array(data)[0], 48000);
    b.getChannelData(0).fill(0.3);
    return Promise.resolve(b);
  };
  let release = null;
  const gate = new Promise((r) => (release = r));
  const fetchImpl = async (url) => {
    if (url.startsWith('audio/step-')) await gate;
    const take = Number(/-(\d+)\.webm/.exec(url)?.[1] || 0);
    return { ok: true, arrayBuffer: async () => new Uint8Array([take, 0, 0, 0]).buffer };
  };
  const events = createEventBus({ onError: (err) => { throw err; } });
  const ctx = {
    events,
    settings: { get: () => undefined },
    debug: { registerCommand: () => {}, reportError: () => {} },
    app: { getState: () => 'menu', getLoadedMapId: () => null },
    game: { getLoadout: () => ({ primary: 'kr7', secondary: 'p9' }), getLocalView: () => null, getLocalState: () => null },
    engine: null, world: null, mapDef: null,
  };
  const audio = createAudio({ fetchImpl, canPlayType: () => 'probably', idleMs: 60000 });
  audio.init(ctx);
  try {
    events.emit(EV.FIRST_GESTURE, {});
    const ac = FakeAudioContext.last;
    await new Promise((r) => setTimeout(r, 30));
    const n = ac.sources.length;
    events.emit(EV.FOOTSTEP, { playerId: 3, local: false, x: 1, y: 0, z: 1, surface: 'concrete', kind: 'sprint' });
    events.emit(EV.FOOTSTEP, { playerId: 0, local: true, x: 0, y: 0, z: 0, surface: 'concrete', kind: 'walk' });
    const steps = ac.sources.slice(n).filter((src) => src.buffer && src.buffer.length < 4800);
    assert.equal(steps.length, 0, 'no synthesised step');
    release();
    for (let i = 0; i < 100 && !(audio.getSoundIds() && FakeAudioContext.last.sources.length > n); i++) {
      await new Promise((r) => setTimeout(r, 10));
      events.emit(EV.FOOTSTEP, { playerId: 0, local: true, x: 0, y: 0, z: 0, surface: 'concrete', kind: 'walk' });
    }
    const after = ac.sources.slice(n);
    assert.ok(after.length > 0, 'the step sounds once its files are in');
    assert.ok(after.every((src) => src.buffer.length > 4800), 'from the recording');
    // a walk: each step the other foot's take (step-concrete-1, 3, 5 one foot; 2, 4, 6 the other)
    const m = ac.sources.length;
    for (let i = 0; i < 8; i++) events.emit(EV.FOOTSTEP, { playerId: 0, local: true, x: 0, y: 0, z: 0, surface: 'concrete', kind: 'walk' });
    const takes = ac.sources.slice(m).map((src) => src.buffer.length - 4800);
    assert.equal(takes.length, 8);
    for (let i = 1; i < takes.length; i++) assert.notEqual(takes[i] % 2, takes[i - 1] % 2, `the feet take turns: ${takes.join(' ')}`);
  } finally {
    audio.dispose();
    delete FakeAudioContext.prototype.decodeAudioData;
    if (had) globalThis.window = before;
    else delete globalThis.window;
  }
});

test('engine: a match loading holds every foley request it has not asked for (the guns go first); they start once it is live', async () => {
  const had = Object.prototype.hasOwnProperty.call(globalThis, 'window');
  const before = globalThis.window;
  globalThis.window = { AudioContext: FakeAudioContext };
  FakeAudioContext.prototype.decodeAudioData = function decodeAudioData() {
    return Promise.resolve(this.createBuffer(1, 480, 48000));
  };
  const urls = [];
  const fetchImpl = async (url) => {
    urls.push(url.split('?')[0]);
    return { ok: true, arrayBuffer: async () => new ArrayBuffer(8) };
  };
  const events = createEventBus({ onError: (err) => { throw err; } });
  const ctx = {
    events,
    settings: { get: () => undefined },
    debug: { registerCommand: () => {}, reportError: () => {} },
    app: { getState: () => 'loading', getLoadedMapId: () => null },
    game: { getLoadout: () => ({ primary: 'kr7', secondary: 'p9' }), getLocalView: () => null, getLocalState: () => null },
    engine: null, world: null, mapDef: null,
  };
  const audio = createAudio({ fetchImpl, canPlayType: () => 'probably', idleMs: 60000 });
  audio.init(ctx);
  const foley = (u) => covered.some((id) => SAMPLE_FILES[id].files.some((f) => u === `audio/${f}.webm`));
  try {
    events.emit(EV.APP_STATE, { state: 'loading', prev: 'menu' });
    events.emit(EV.FIRST_GESTURE, {});
    for (let i = 0; i < 60 && urls.filter((u) => u.startsWith('audio/shot-')).length < 24; i++) await new Promise((r) => setTimeout(r, 10));
    assert.ok(urls.some((u) => u.startsWith('audio/shot-kr7')), 'the guns load');
    assert.equal(urls.filter(foley).length, 0, 'no foley request while the match loads');
    events.emit(EV.APP_STATE, { state: 'live', prev: 'loading' });
    for (let i = 0; i < 100 && urls.filter(foley).length === 0; i++) await new Promise((r) => setTimeout(r, 10));
    assert.ok(urls.filter(foley).length > 0, 'they start once the match is live');
  } finally {
    audio.dispose();
    delete FakeAudioContext.prototype.decodeAudioData;
    if (had) globalThis.window = before;
    else delete globalThis.window;
  }
});

test('samples: the loader hands each file its own lead from the table (an MP3 copy loses only its priming)', async () => {
  const LEAD = 0.147;
  const table = Object.freeze({ 'cycle:pump': { files: ['pump-1'], v: 'p', synth: false, leads: [LEAD] } });
  const ac = {
    sampleRate: 48000,
    createBuffer(channels, length, sampleRate) {
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      return { numberOfChannels: channels, length, sampleRate, duration: length / sampleRate, getChannelData: (c) => data[c], copyToChannel: (s, c) => data[c].set(s.subarray(0, length)) };
    },
    decodeAudioData() {
      // what a decoder that does not drop MP3 priming gives: 1105 samples of it, then the file's own lead
      const silence = 1105 + Math.round(LEAD * 48000);
      const b = this.createBuffer(1, silence + 480, 48000);
      b.getChannelData(0).fill(0.3, silence);
      return Promise.resolve(b);
    },
  };
  const bank = createRecipeBank({ deferred: ['cycle:pump'], silent: ['cycle:pump'] });
  const s = createSamples({ ac, bank, table, fetchImpl: async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) }), canPlayType: () => '' });
  await s.load(['cycle:pump']);
  const buf = bank.get('cycle:pump').buffers[0];
  const data = buf.getChannelData(0);
  assert.equal(data.findIndex((v) => v > 0.003), Math.round(LEAD * 48000), 'the stroke still comes 0.147 s in, so the slam lands on the rack');
  bank.dispose();
});

test('gate: one list for both builders: the foley block is FOLEY_SCOPE, its cuts are FOLEY_NOT_COVERED, and no foley source key shadows another', async () => {
  const { FOLEY_IDS, FOLEY_CUT, RECORDED_ONLY } = await import('../client/src/audio/recordedOnly.js');
  assert.deepEqual([...FOLEY_IDS].sort(), [...FOLEY_SCOPE].sort());
  assert.deepEqual(Object.keys(FOLEY_CUT).sort(), Object.keys(FOLEY_NOT_COVERED).sort());
  for (const id of FOLEY_SCOPE) assert.ok(RECORDED_ONLY.has(id), id);
  // sources.mjs spreads FOLEY_SOURCES into SOURCES: a key defined there too would take over its
  // credit, and the spread's entry would no longer be the foley module's own object.
  for (const key of Object.keys(FOLEY_SOURCES)) assert.equal(SOURCES[key], FOLEY_SOURCES[key], `${key} is defined once`);
  for (const [key, s] of Object.entries(SOURCES)) assert.ok(s.url, key);
});

test('gate: in the browser every sound id is its recording or silence: with every download hung none sounds, before or past its patience; a late file plays the moment it lands', async () => {
  const { SOUND_INDEX } = await import('../client/src/audio/soundIndex.js');
  const ids = SOUND_INDEX.map((e) => e.id);
  assert.equal(ids.length, buildCatalogue().length, 'every id of the recipes');
  const had = Object.prototype.hasOwnProperty.call(globalThis, 'window');
  const before = globalThis.window;
  globalThis.window = { AudioContext: FakeAudioContext };
  FakeAudioContext.prototype.decodeAudioData = function decodeAudioData() {
    const b = this.createBuffer(1, 4801, 48000);
    b.getChannelData(0).fill(0.3);
    return Promise.resolve(b);
  };
  // every file request hangs until the test lets it through
  const held = new Map();
  const fetchImpl = (url) => new Promise((resolve) => held.set(url, () => resolve({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) })));
  const events = createEventBus({ onError: (err) => { throw err; } });
  const ctx = {
    events,
    settings: { get: () => undefined },
    debug: { registerCommand: () => {}, reportError: () => {} },
    app: { getState: () => 'menu', getLoadedMapId: () => null },
    game: { getLoadout: () => ({ primary: 'kr7', secondary: 'p9' }), getLocalView: () => null, getLocalState: () => null },
    engine: null, world: null, mapDef: null,
  };
  const audio = createAudio({ fetchImpl, canPlayType: () => 'probably', idleMs: 60000, timeoutMs: 100, criticalMs: 100 });
  audio.init(ctx);
  const ac = FakeAudioContext.last;
  try {
    events.emit(EV.FIRST_GESTURE, {});
    const n = ac.sources.length;
    // each asked for at once (a light recipe would render on demand), and again once every request
    // in flight is past its patience (a timed-out id used to fall back to its recipe)
    for (const id of ids) audio.play(id);
    await new Promise((r) => setTimeout(r, 400));
    for (const id of ids) audio.play(id);
    const started = ac.sources.slice(n);
    assert.equal(started.length, 0, `${started.length} sounds played without their files`);
    // the loadout's shot, long past its patience: its files land now, and it plays from then on
    const shot = [...held.keys()].filter((u) => u.includes('/shot-kr7-'));
    assert.equal(shot.length, SAMPLE_FILES['shot:kr7'].files.length, 'the shot was asked for first');
    for (const u of shot) held.get(u)();
    await new Promise((r) => setTimeout(r, 30));
    audio.play('shot:kr7');
    const now = ac.sources.slice(n);
    assert.equal(now.length, 1, 'the late shot plays');
    assert.equal(now[0].buffer.length, 4801, 'its recording');
  } finally {
    audio.dispose();
    delete FakeAudioContext.prototype.decodeAudioData;
    if (had) globalThis.window = before;
    else delete globalThis.window;
  }
});

test('samples: a match asks for its map\'s footsteps and landings and its loadout\'s handling, nothing else', async () => {
  const { matchFoleyIds } = await import('../client/src/audio/samples.js');
  const ids = matchFoleyIds({ solids: [{ surface: 'concrete' }, { surface: 'asphalt' }, { surface: 'metal_plate' }, { surface: 'sandbag' }] }, ['longbow', 'p9']);
  for (const id of ['step:concrete', 'step:metal', 'step:soft', 'land:concrete', 'land:metal', 'land:soft', 'respawn', 'jump', 'vault', 'slide', 'knife:draw', 'gear', 'draw:rifle', 'draw:pistol', 'dry:rifle', 'dry:pistol', 'cycle:bolt_manual', 'bolt:open', 'bolt:close', 'mag_out:bolt', 'mag_in:bolt', 'mag_out:pistol', 'mag_in:pistol', 'release:pistol']) {
    assert.ok(ids.includes(id), id);
  }
  for (const id of ['step:sand', 'step:wood', 'cycle:pump', 'belt:open', 'mag_in:rifle']) assert.ok(!ids.includes(id), `${id}: not this map's or loadout's`);
  assert.ok(ids.every((id) => SAMPLE_FILES[id]), 'only ids with files');
});

/**
 * A fresh match from PLAY (the first click), its world announced while it loads (`world`) or already up
 * (a menu backdrop, the same map again: only the match load's `onMatchStart`); then its first step.
 */
async function firstStepOfAMatch(path) {
  const had = Object.prototype.hasOwnProperty.call(globalThis, 'window');
  const before = globalThis.window;
  globalThis.window = { AudioContext: FakeAudioContext };
  FakeAudioContext.prototype.decodeAudioData = function decodeAudioData() {
    const b = this.createBuffer(1, 4801, 48000);
    b.getChannelData(0).fill(0.3);
    return Promise.resolve(b);
  };
  // a real network takes a little while for each file
  const served = [];
  const fetchImpl = (url) => new Promise((resolve) => setTimeout(() => {
    served.push(url);
    resolve({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) });
  }, 15));
  const events = createEventBus({ onError: (err) => { throw err; } });
  let state = 'menu';
  const cmds = {};
  const ctx = {
    events,
    settings: { get: () => undefined },
    debug: { registerCommand: (name, fn) => { cmds[name] = fn; }, reportError: () => {} },
    app: { getState: () => state, getLoadedMapId: () => null },
    game: { getLoadout: () => ({ primary: 'kr7', secondary: 'p9' }), getLocalView: () => null, getLocalState: () => null },
    engine: null, world: null, mapDef: null,
  };
  const audio = createAudio({ fetchImpl, canPlayType: () => 'probably', idleMs: 60000 });
  audio.init(ctx);
  // this engine's context (another test's leftovers may make one later)
  const ac = FakeAudioContext.last;
  try {
    // PLAY: the first click starts everything loading, and the match load begins at once
    events.emit(EV.FIRST_GESTURE, {});
    state = 'loading';
    events.emit(EV.APP_STATE, { state: 'loading', prev: 'menu' });
    const mapDef = { id: 'drydock', solids: [{ surface: 'concrete' }, { surface: 'metal_plate' }], lighting: { ambience: 'harbour' }, props: [] };
    if (path === 'world') events.emit(EV.WORLD_LOADED, { mapDef });
    else audio.onMatchStart({ matchId: 1 }, mapDef);
    // the match goes on loading (its warm-up: a second or more) while the files come; held back, as
    // the rest of the foley is while a match loads, the walk on concrete would never come in it
    const walk = SAMPLE_FILES['step:concrete'].files.length;
    for (let t = 0; t < 4000 && served.filter((u) => u.includes('/step-concrete-')).length < walk; t += 20) await new Promise((r) => setTimeout(r, 20));
    await new Promise((r) => setTimeout(r, 50));
    state = 'live';
    events.emit(EV.APP_STATE, { state: 'live', prev: 'loading' });
    const n = ac.sources.length;
    events.emit(EV.FOOTSTEP, { playerId: 0, local: true, x: 0, y: 0, z: 0, surface: 'concrete', kind: 'walk' });
    const step = ac.sources.slice(n);
    const stats = cmds['audio.stats'] ? cmds['audio.stats']() : {};
    const why = `${path}: walk served ${served.filter((u) => u.includes('/step-concrete-')).length}, all ${served.length}, running ${stats.running}, samples ${JSON.stringify(stats.samples)}, own context ${FakeAudioContext.last === ac}`;
    assert.equal(step.length, 1, `the very first step sounds (${why})`);
    assert.equal(step[0].buffer.length, 4801, 'and it is the recording');
  } finally {
    audio.dispose();
    delete FakeAudioContext.prototype.decodeAudioData;
    if (had) globalThis.window = before;
    else delete globalThis.window;
  }
}

test('engine: the first footstep of a fresh match (PLAY the first click) plays its recording, its world announced while it loads or already up', async () => {
  await firstStepOfAMatch('world');
  await firstStepOfAMatch('matchStart');
});

test('ammo:land (ds294): an ammo box landing plays its recording at the box; take and end play nothing; the distant Hydra carries its ElevenLabs take', async () => {
  const e = SAMPLE_FILES['ammo:land'];
  assert.ok(e && e.synth === false && e.files.length === 2, 'ammo:land is recorded-only with two takes');
  assert.deepEqual([...e.sources], ['elAmmoLand'], 'its one ElevenLabs take');
  assert.equal(SAMPLE_FILES['distant:hydra'].files.length, 3, 'the distant Hydra carries the ElevenLabs take as variant 3 (ds299 dropped a duplicate rpgLauncher firing)');
  assert.ok(SAMPLE_FILES['distant:hydra'].sources.includes('elHydraDistant'), 'and credits it');
  const { matchFoleyIds } = await import('../client/src/audio/samples.js');
  assert.ok(matchFoleyIds(null, []).includes('ammo:land'), 'a match asks for the landing with its kit');

  const had = Object.prototype.hasOwnProperty.call(globalThis, 'window');
  const before = globalThis.window;
  globalThis.window = { AudioContext: FakeAudioContext };
  FakeAudioContext.prototype.decodeAudioData = function decodeAudioData(data) {
    const b = this.createBuffer(1, 4800 + new Uint8Array(data)[0], 48000);
    b.getChannelData(0).fill(0.3);
    return Promise.resolve(b);
  };
  const fetchImpl = async (url) => {
    const take = Number(/-(\d+)\.webm/.exec(url)?.[1] || 0);
    return { ok: true, arrayBuffer: async () => new Uint8Array([take, 0, 0, 0]).buffer };
  };
  const events = createEventBus({ onError: (err) => { throw err; } });
  const ctx = {
    events,
    settings: { get: () => undefined },
    debug: { registerCommand: () => {}, reportError: () => {} },
    app: { getState: () => 'menu', getLoadedMapId: () => null },
    game: { getLoadout: () => ({ primary: 'kr7', secondary: 'p9' }), getLocalView: () => null, getLocalState: () => null },
    engine: null, world: null, mapDef: null,
  };
  const audio = createAudio({ fetchImpl, canPlayType: () => 'probably', idleMs: 60000 });
  audio.init(ctx);
  try {
    events.emit(EV.FIRST_GESTURE, {});
    const ac = FakeAudioContext.last;
    await new Promise((r) => setTimeout(r, 30));
    const n = ac.sources.length;
    for (let i = 0; i < 200 && ac.sources.length <= n; i++) {
      events.emit(EV.AMMO_DROP, { action: 'spawn', id: 7, x: 2, y: 0, z: 3 });
      await new Promise((r) => setTimeout(r, 10));
    }
    const landed = ac.sources.slice(n);
    assert.equal(landed.length, 1, 'the landing sounds once its files are in');
    assert.ok(landed[0].buffer.length > 4800, 'and it is the recording, not the synth fallback');
    assert.ok(landed[0].buffer.length - 4800 <= e.files.length, 'from an ammo:land take');
    const m = ac.sources.length;
    events.emit(EV.AMMO_DROP, { action: 'take', id: 7 });
    events.emit(EV.AMMO_DROP, { action: 'end', id: 7 });
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(ac.sources.length, m, 'take and end play nothing on the drop bus (the take rustles gear on RESUPPLY instead)');
  } finally {
    audio.dispose();
    delete FakeAudioContext.prototype.decodeAudioData;
    if (had) globalThis.window = before;
    else delete globalThis.window;
  }
});
