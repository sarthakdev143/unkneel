// M13 zombie audio: the exact heartbeat boundaries (34/35 HP, 4.99/5.00 m), the four-rasp
// budget over the nearest actors only, cue mapping, and silence for absent actors.
import test from 'node:test';
import assert from 'node:assert/strict';
import { statSync, readdirSync } from 'node:fs';
import { createZombieAudio, graveHeartInterval } from '../client/src/audio/zombieAudio.js';
import { GRAVEYARD_RECIPES } from '../tools/sfx/graveyard.mjs';
import { SOURCES } from '../tools/sfx/sources.mjs';
import { createVitals } from '../client/src/audio/vitals.js';
import { createScene } from '../client/src/audio/scene.js';
import { SAMPLE_FILES } from '../client/src/audio/sampleFiles.js';
import { sampleOrder } from '../client/src/audio/samples.js';
import { buildCatalogue } from '../client/src/audio/synth/catalogue.js';
import { zombieSounds } from '../client/src/audio/synth/zombies.js';
import { resample, SR, peakOf } from '../tools/sfx/lib.mjs';
import { ZOMBIE_CUES } from '../shared/constants.js';

const listener = { x: 0, y: 0, z: 0 };
const enemy = (id, kind, d) => ({ id, zombieKind: kind, x: d, y: 0, z: 0, hp: 100, flags: 1 });
const state = (enemies) => ({ enemies, waveInfo: { wave: 1 } });

test('Graveyard cues have browser samples and are requested with Graveyard only', () => {
  const graph = { setLoop() {} };
  const scene = createScene({ graph, bank: { prioritise() {} } });
  scene.setWorld({ lighting: { ambience: 'graveyard' } });
  const wanted = scene.wantedIds();
  const same = new Set();
  for (const cue of buildCatalogue().filter(({ id }) => id.startsWith('zmb:') || id === 'amb:graveyard')) {
    const files = SAMPLE_FILES[cue.id]?.files;
    assert.equal(files?.length, cue.variants, `${cue.id}: all variants are available to the browser's sample bank`);
    assert.ok(wanted.includes(cue.id), `${cue.id}: requested with the map`);
    for (const file of files) {
      assert.ok(!same.has(file), `${file}: each variant has its own clip`);
      same.add(file);
      for (const ext of ['webm', 'mp3']) {
        assert.ok(statSync(new URL(`../client/public/audio/${file}.${ext}`, import.meta.url)).size > 0, `${file}.${ext}`);
      }
    }
  }
  assert.ok(SAMPLE_FILES['amb:graveyard'].loop, 'the bed has explicit loop points');
  // Reverse direction: every baked zmb/amb-graveyard clip on disk is claimed by the catalogue,
  // so the offline bake (tools/sfx/graveyard.mjs) cannot silently ship files a browser never loads.
  const claimed = new Set();
  for (const cue of buildCatalogue().filter(({ id }) => id.startsWith('zmb:') || id === 'amb:graveyard')) {
    for (const file of SAMPLE_FILES[cue.id].files) claimed.add(file);
  }
  const onDisk = readdirSync(new URL('../client/public/audio/', import.meta.url))
    .filter((f) => /^zmb-.*\.mp3$/.test(f) || /^amb-graveyard-.*\.mp3$/.test(f))
    .map((f) => f.replace(/\.mp3$/, ''));
  assert.deepEqual([...onDisk].sort(), [...claimed].sort(), 'every baked Graveyard clip is loaded by the browser bank, and every claimed clip is baked');
  scene.setWorld({ lighting: { ambience: 'range' } });
  assert.ok(scene.wantedIds().every((id) => !id.startsWith('zmb:') && id !== 'amb:graveyard'));
  assert.ok(sampleOrder().every((id) => !id.startsWith('zmb:') && id !== 'amb:graveyard'), 'ordinary startup does not fetch Graveyard assets');
});

test('graveyard recipes: the recorded families, their sources and the synth-kept ids', () => {
  // The recorded cuts of the zombie sourcing hunt (2026-12-19): which ids bake recordings,
  // which keep the synth bake, and the two partial families (bloater/phantom third takes
  // stay synth: no third take cleared measurement). Pinned here so build.mjs's regen at
  // integration cannot silently drop or invent a family.
  const byId = new Map(GRAVEYARD_RECIPES.map((r) => [r.id, r]));
  const catalogue = new Map(buildCatalogue().filter(({ id }) => id.startsWith('zmb:') || id === 'amb:graveyard').map((e) => [e.id, e]));
  assert.deepEqual([...byId.keys()].sort(), [...catalogue.keys()].sort(), 'one recipe per Graveyard catalogue id');
  for (const [id, cue] of catalogue) assert.equal(byId.get(id).variants, cue.variants, `${id}: variant count unchanged`);
  const recorded = {
    'zmb:shambler': ['zShamblerGrowl5', 'zShamblerGrowlEzcah', 'zShamblerGroan'],
    'zmb:sprinter': ['zSprinterScreechGoose', 'zSprinterScreechKhrinx', 'zSprinterScreechAllen'],
    'zmb:bloater': ['zBloaterAlienGrowl', 'zBloaterHunt'],
    'zmb:phantom': ['zPhantomWhisper2', 'zPhantomWhisper5'],
    'zmb:screamer': ['zScreamerInhalePack'],
    'zmb:screamer_sonic': ['zScreamerMonsterScream'],
    'zmb:undertaker': ['zUndertakerDeepGrowl'],
    'zmb:wave_bell': ['zWaveBellSorana', 'shipBell'],
    'zmb:boss_thunder': ['zBossThunderStrike'],
    'zmb:nuke_blast': ['zNukeBoom'],
  };
  for (const [id, keys] of Object.entries(recorded)) {
    assert.deepEqual(byId.get(id).sources, keys, `${id}: recorded sources`);
    assert.equal(byId.get(id).lufs, -14, `${id}: still levelled to the synth bake's target`);
  }
  for (const id of ['zmb:boss_slam_warn', 'zmb:boss_slam', 'zmb:hydra_hit', 'zmb:claw', 'zmb:zhit', 'zmb:zkill', 'zmb:cryo', 'zmb:grave_warn', 'zmb:nuke_siren', 'amb:graveyard']) {
    assert.deepEqual(byId.get(id).sources, [], `${id}: synth bake kept (no recording cleared)`);
  }
  // Every registered take: a real sources.mjs entry naming CC0 with the page's wording quoted.
  for (const keys of Object.values(recorded)) {
    for (const key of keys) {
      const s = SOURCES[key];
      assert.ok(s, `${key}: registered in sources.mjs`);
      assert.match(s.licence, /CC0 1\.0/, `${key}: CC0 licence`);
      assert.ok(s.quote?.includes('without the need of asking permission'), `${key}: licence quoted from its page`);
      assert.match(s.url, /^https:\/\/freesound\.org\/people\/.+\/sounds\/\d+\/$/, `${key}: freesound page`);
      assert.match(s.file, /^fs-\d+\/preview-hq\.ogg$/, `${key}: the site's HQ preview path fetch.mjs downloads`);
    }
  }
});

test('grave heartbeat: 0.900 s under 35 HP, 0.420 s with a sprinter or undertaker inside 5 m', () => {
  assert.equal(graveHeartInterval(35, state([]), listener), 0, '35 HP is the PvP curve boundary');
  assert.equal(graveHeartInterval(34, state([]), listener), 0.9);
  assert.equal(graveHeartInterval(100, state([enemy(1, 'sprinter', 4.99)]), listener), 0.42);
  assert.equal(graveHeartInterval(100, state([enemy(1, 'sprinter', 5.0)]), listener), 0);
  assert.equal(graveHeartInterval(100, state([enemy(1, 'undertaker', 4.5)]), listener), 0.42);
  assert.equal(graveHeartInterval(100, state([enemy(1, 'shambler', 3)]), listener), 0, 'only sprinter/undertaker proximity counts');
  assert.equal(graveHeartInterval(20, state([enemy(1, 'sprinter', 4)]), listener), 0.42, 'danger wins over low HP');
  assert.equal(graveHeartInterval(0, state([enemy(1, 'sprinter', 4)]), listener), 0, 'the dead have no pulse');
  assert.equal(graveHeartInterval(20, null, listener), 0);
});

function fakeAudio(stateRef) {
  const ats = [];
  const flats = [];
  const bank = { get: (id) => ({ id }) };
  const player = {
    at: (rec, x, y, z, gain, rate) => ats.push({ rec, x, y, z, gain, rate }),
    flat: (rec, gain, rate) => flats.push({ rec, gain, rate }),
    emit: () => 0,
    cancelGroup: () => {},
  };
  const za = createZombieAudio({
    bank,
    player,
    isRunning: () => true,
    getState: () => stateRef.current,
    getListener: () => listener,
    random: () => 0.5,
  });
  return { za, ats, flats };
}

test('rasps: only the four nearest actors, staggered, and silent once absent', () => {
  const ref = {
    current: state([
      enemy(1, 'shambler', 30), enemy(2, 'sprinter', 20), enemy(3, 'bloater', 10),
      enemy(4, 'phantom', 5), enemy(5, 'screamer', 2), enemy(6, 'undertaker', 40),
    ]),
  };
  const { za, ats } = fakeAudio(ref);
  for (let i = 0; i < 60; i++) za.update(0.1); // 6 s
  const heard = new Set(ats.map((a) => a.x));
  assert.ok(ats.length > 0, 'rasps sound');
  assert.ok(heard.has(2) && heard.has(5) && heard.has(10) && heard.has(20), 'the four nearest rasp');
  assert.deepEqual(new Set(ats.map((a) => a.rec.id)), new Set(['zmb:screamer', 'zmb:phantom', 'zmb:bloater', 'zmb:sprinter']), 'each kind rasps in its own family (phase d)');
  assert.ok(!heard.has(30) && !heard.has(40), 'the far two stay silent');
  assert.ok(ats.every((a) => a.rate > 0.5 && a.rate < 1.6));
  // Everyone gone: timers cleared, nothing more plays.
  const n = ats.length;
  ref.current = state([]);
  za.update(0.1);
  for (let i = 0; i < 30; i++) za.update(0.1);
  assert.equal(ats.length, n);
  za.dispose();
});

test('cues: shriek comes from the actor, the nuke flat, the wave bell rings once', () => {
  const ref = { current: state([enemy(9, 'undertaker', 8)]) };
  const { za, ats, flats } = fakeAudio(ref);
  const cue = (name, x) => za.onCue({ code: ZOMBIE_CUES.indexOf(name), entity: 9, by: 0, x, y: 0, z: 0, value: 0 });
  cue('sprinter_shriek', -4);
  assert.equal(ats.at(-1).rec.id, 'zmb:sprinter');
  assert.equal(ats.at(-1).x, -4);
  const flatsBefore = flats.length;
  cue('nuke');
  assert.equal(flats.length, flatsBefore + 1, 'the nuke is one flat blast, not a layer');
  assert.equal(flats.at(-1).rec.id, 'zmb:nuke_blast', 'nuke has its own blast id, flat (A-2)');
  cue('hydra_hit', 3);
  assert.equal(ats.at(-1).rec.id, 'zmb:hydra_hit', 'hydra hit has its own dedicated cue, positioned');
  assert.equal(ats.at(-1).x, 3);
  // The bell rings once at wave entry — the intermission counting down to zero — wave 1
  // included; a held wave never re-rings it.
  ref.current = { enemies: [], waveInfo: { wave: 1, intermissionMs: 12000 } };
  za.update(0.016);
  assert.equal(flats.filter((f) => f.rec.id === 'zmb:wave_bell').length, 0, 'no bell during the intermission');
  ref.current = { enemies: [], waveInfo: { wave: 1, intermissionMs: 0 } };
  za.update(0.016);
  assert.equal(flats.filter((f) => f.rec.id === 'zmb:wave_bell').length, 1, 'wave 1 entry rings');
  za.update(0.016);
  za.update(0.016);
  assert.equal(flats.filter((f) => f.rec.id === 'zmb:wave_bell').length, 1, 'a held wave does not re-ring');
  ref.current = { enemies: [], waveInfo: { wave: 2, intermissionMs: 12000 } };
  za.update(0.016);
  ref.current = { enemies: [], waveInfo: { wave: 2, intermissionMs: 0 } };
  za.update(0.016);
  const bells = flats.filter((f) => f.rec.id === 'zmb:wave_bell').length;
  assert.equal(bells, 2, 'wave 2 entry rings too');
  // Leaving Graveyard clears the bell memory: re-entry rings again at the next entry.
  ref.current = null;
  za.update(0.016);
  ref.current = { enemies: [], waveInfo: { wave: 2, intermissionMs: 12000 } };
  za.update(0.016);
  ref.current = { enemies: [], waveInfo: { wave: 2, intermissionMs: 0 } };
  za.update(0.016);
  assert.equal(flats.filter((f) => f.rec.id === 'zmb:wave_bell').length, bells + 1);
  za.dispose();
});

test('vitals: the Graveyard interval replaces the PvP curve with a minimum audible gain', () => {
  const beats = [];
  const deps = {
    graph: { setMuffleHz: () => {} },
    bank: { get: (id) => ({ id }) },
    player: { emit: (rec, ...a) => { beats.push(rec.id); return 0; }, cancelGroup: () => {} },
    isRunning: () => true,
  };
  const vitals = createVitals(deps);
  // PvP: full HP, no grave override — silence.
  for (let i = 0; i < 50; i++) vitals.update(0.1, 100, 1, false, 0);
  assert.equal(beats.length, 0);
  // Proximity-only danger at full HP: beats at the 0.42 s override.
  for (let i = 0; i < 30; i++) vitals.update(0.1, 100, 1, false, 0.42);
  assert.ok(beats.filter((b) => b === 'heartbeat').length >= 5, `fast grave beats (${beats.length})`);
  vitals.reset();
});

// ---------------------------------------------------------------------------
// Stubbed-h harness (M2 review): run every graveyard recipe's build(v, h)
// against a fake h with build.mjs's exact signatures (tools/sfx/build.mjs:
// sec/ms/mono/loudestAt/onset/fadeIn/fadeOut/norm/resample/mix/endOnZero),
// mono() returning seeded fake buffers of known length. No network, no
// ffmpeg, no audio files: a cut window, length or channel must break here
// before it can break the integration regen.
// ---------------------------------------------------------------------------
function fakeH() {
  const cache = new Map();
  const sec = (s) => Math.round(s * SR);
  const fadeIn = (y, s) => { const n = Math.min(y.length, sec(s)); for (let i = 0; i < n; i++) y[i] *= 0.5 - 0.5 * Math.cos((Math.PI * i) / n); return y; };
  const fadeOut = (y, s) => { const n = Math.min(y.length, sec(s)); for (let i = 0; i < n; i++) y[y.length - 1 - i] *= 0.5 - 0.5 * Math.cos((Math.PI * i) / n); return y; };
  const fakeTake = (key) => {
    // Deterministic seeded noise, 9 s by default: long enough for every measured window
    // (the inhale pack's slice starts at 6.05 s) plus its cut past it. zShamblerGroan is
    // short on purpose (0.5 s, under shambler v3's 0.98 s cut): slice()'s zero-pad branch
    // is exercised, and v3's expected 0.98 s below only holds if the pad is produced.
    let seed = 2166136261;
    for (const ch of key) seed = Math.imul(seed ^ ch.codePointAt(0), 16777619);
    const x = new Float32Array(sec(key === 'zShamblerGroan' ? 0.5 : 9));
    for (let i = 0; i < x.length; i++) {
      seed = Math.imul(seed ^ (seed >>> 13), 0x5bd1e995);
      x[i] = (((seed >>> 8) & 0xffff) / 32768 - 1) * 0.8;
    }
    return x;
  };
  return {
    sec,
    ms: (m) => Math.round((m / 1000) * SR),
    mono(key) {
      assert.ok(Object.hasOwn(SOURCES, key), `mono('${key}'): key must be registered in tools/sfx/sources.mjs`);
      if (!cache.has(key)) cache.set(key, fakeTake(key));
      return cache.get(key);
    },
    // build.mjs's own scans, copied: loudest 20 ms window, quarter-peak onset.
    loudestAt(x, from, to) {
      let best = sec(from), bestE = -1;
      const w = sec(0.02);
      for (let i = sec(from); i + w < Math.min(x.length, sec(to)); i += sec(0.005)) {
        let e = 0;
        for (let k = i; k < i + w; k++) e += x[k] * x[k];
        if (e > bestE) { bestE = e; best = i; }
      }
      return best;
    },
    onset(x, from, to, frac = 0.25) {
      const a = Math.max(0, sec(from)), b = Math.min(x.length, sec(to));
      let p = 0;
      for (let i = a; i < b; i++) p = Math.abs(x[i]) > p ? Math.abs(x[i]) : p;
      for (let i = a; i < b; i++) if (Math.abs(x[i]) >= p * frac) return i;
      return a;
    },
    fadeIn,
    fadeOut,
    norm(y) { const p = peakOf([y]); for (let i = 0; i < y.length; i++) y[i] /= Math.max(p, 1e-9); return y; },
    resample,
    mix(dst, src, gain = 1, at = 0) {
      const o = sec(at);
      const out = new Float32Array(Math.max(dst.length, o + src.length));
      out.set(dst);
      for (let i = 0; i < src.length; i++) out[o + i] += src[i] * gain;
      return out;
    },
    // build.mjs endOnZero: 0.5 ms in, tail out, 3 ms pre-pad + 10 ms post-pad.
    endOnZero(y) {
      const body = Float32Array.from(y);
      fadeIn(body, Math.min(0.0005, body.length / SR / 8));
      fadeOut(body, Math.min(0.015, body.length / SR / 3));
      const out = new Float32Array(sec(0.003) + body.length + sec(0.01));
      out.set(body, sec(0.003));
      return out;
    },
  };
}

test('graveyard builds under a stubbed h: channels, lengths, non-silence (M2)', () => {
  const h = fakeH();
  const PAD = Math.round(0.003 * SR) + Math.round(0.01 * SR); // endOnZero's pads
  // Lengths are sample-exact, not approximate: slice() always returns lenS samples
  // (zero-padded past a short take), mixes at offset 0 never extend, and endOnZero adds
  // fixed pads — so sec() rounding of the expected seconds (<1 sample, tol 1/SR) is the
  // only slack. Screamer v2-3 tape-shift resample floors to floor((n-1)/rate) samples,
  // <2 samples from n/rate, hence 2/SR there. (Was a blanket 20 ms.)
  // Expected cut lengths (s, before endOnZero's pads) from graveyard.mjs's measured windows;
  // screamer variants 2-3 are the slice tape-shifted by the recipe's own rates; shambler
  // v3's 0.98 s exceeds its 0.5 s fake take, so the zero-pad must produce it.
  const expectLen = {
    'zmb:shambler': [1.85, 1.85, 0.98],
    'zmb:sprinter': [0.9, 0.9, 0.9],
    'zmb:bloater': [1.95, 1.7],
    'zmb:phantom': [1.9, 1.85],
    'zmb:screamer': [1.15, 1.15 / 1.045, 1.15 / 0.955],
    'zmb:screamer_sonic': [0.56],
    'zmb:undertaker': [2.25, 2.25, 2.25],
    'zmb:wave_bell': [3.2, 3.2],
    'zmb:boss_thunder': [2.05],
    'zmb:nuke_blast': [2.85], // 2.8 s cut + ring at 0.05 s grows it 50 ms past the synth's truncation — deliberate, pinned here
  };
  const synthById = new Map(zombieSounds().map((c) => [c.id, c]));
  // The held-out take appears in no recipe's sources (L4): registered, fetched, never cut.
  assert.ok(!GRAVEYARD_RECIPES.some((r) => r.sources.includes('zPhantomGhostWhispers')), 'Ghost Whispers is in no recipe');
  for (const r of GRAVEYARD_RECIPES) {
    for (let v = 0; v < r.variants; v++) {
      const chans = r.build(v, h);
      assert.equal(chans.length, r.channels, `${r.id} v${v}: channel count`);
      if (r.id.startsWith('zmb:')) assert.equal(chans.length, 1, `${r.id} v${v}: one channel`);
      const [x] = chans;
      assert.ok(peakOf(chans) > 0.05, `${r.id} v${v}: non-silent (peak ${peakOf(chans).toFixed(3)})`);
      const got = x.length / SR;
      const recorded = expectLen[r.id]?.[v];
      if (recorded !== undefined) {
        const want = recorded + PAD / SR;
        const tol = r.id === 'zmb:screamer' && v > 0 ? 2 / SR : 1 / SR;
        assert.ok(Math.abs(got - want) <= tol, `${r.id} v${v}: length ${got.toFixed(3)}s within ${tol}s of ${want.toFixed(3)}s (cut ${recorded}s + pads)`);
      } else if ((r.id === 'zmb:bloater' || r.id === 'zmb:phantom') && v === 2) {
        // The synth-kept third takes: exactly the synth render's length, resampled + pads.
        const rendered = synthById.get(r.id).render(v);
        const want = (resample(rendered.channels[0], rendered.sampleRate / SR).length + PAD) / SR;
        assert.ok(Math.abs(got - want) <= 1 / SR, `${r.id} v${v}: synth-kept length ${got.toFixed(3)}s = synth render ${want.toFixed(3)}s`);
      } else if (r.sources.length === 0) {
        // Synth-only family (no recording cleared): the channel/non-silence asserts
        // above are its pin; no recorded length exists to expect.
      } else {
        assert.fail(`${r.id} v${v}: recorded variant has no expectLen entry — add its measured cut length instead of skipping the length check`);
      }
    }
  }
});
