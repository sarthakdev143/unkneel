// audio: the synthesis toolkit and every recipe of the catalogue, rendered
// for real in Node (the recipes are pure JavaScript on Float32Array).
import test from 'node:test';
import assert from 'node:assert/strict';
import { MELEE, WEAPON_IDS, WEAPONS } from '../shared/weapons.js';
import { FOOTSTEP_CLASSES, IMPACT_CLASSES } from '../shared/materials.js';
import { SR, SR_BED, makeRng, white, biquad, modal, makeLoop, trimTail, rms, peak, softClip, lp1, lp1Loop } from '../client/src/audio/synth/dsp.js';
import { averageSpectrum, bandShare, describe, fft, toMono } from '../client/src/audio/synth/analysis.js';
import { buildCatalogue, SHOT_VARIANTS } from '../client/src/audio/synth/catalogue.js';
import { renderShot, renderDistant, SHOT_VOICES } from '../client/src/audio/synth/weapons.js';
import { friedlander, nWave, reflectionField, spread } from '../client/src/audio/synth/blast.js';
import { outdoorIr, indoorIr } from '../client/src/audio/synth/ir.js';
import { WEAPON_LEVEL, KNIFE_STAB_THRUST, KNIFE_SWING_CUT } from '../client/src/audio/mix.js';

const catalogue = buildCatalogue();
const byId = new Map(catalogue.map((e) => [e.id, e]));
const db = (v) => 20 * Math.log10(Math.max(v, 1e-12));

test('dsp: seeded noise is reproducible, filters filter, modes ring where asked', () => {
  const a = white(1000, makeRng(42));
  const b = white(1000, makeRng(42));
  const c = white(1000, makeRng(43));
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, c);
  const x = white(SR, makeRng(1));
  const before = bandShare(averageSpectrum(x, SR), 8000, 24000);
  biquad(x, 'lp', 1000, 0.707);
  const after = bandShare(averageSpectrum(x, SR), 8000, 24000);
  assert.ok(before > 0.5 && after < 0.001, `low-pass removes the top (${before} -> ${after})`);
  const m = modal(SR / 2, [[1000, 0.1, 1]], SR);
  const spec = averageSpectrum(m, SR, 4096);
  let best = 0;
  for (let i = 1; i < spec.power.length; i++) if (spec.power[i] > spec.power[best]) best = i;
  assert.ok(Math.abs(best * spec.binHz - 1000) < 15, 'the mode rings at 1 kHz');
  assert.ok(Math.abs(m[0]) > 0.9, 'a struck mode starts at its peak');
  const clipped = softClip(Float32Array.from([0.2, 0.9, 3, -5]), 1, 0.5);
  assert.ok(Math.abs(clipped[0] - 0.2) < 1e-6 && clipped[2] <= 1 && clipped[3] >= -1);
});

test('dsp: loops close without a seam and tails are trimmed', () => {
  const x = white(SR_BED * 3, makeRng(5));
  biquad(x, 'lp', 400, 0.7, 0, SR_BED);
  const loop = makeLoop(x, 0.5, SR_BED);
  assert.equal(loop.length, x.length - SR_BED * 0.5);
  // the step across the loop point is no larger than ordinary sample-to-sample steps
  let typical = 0;
  for (let i = 1; i < 2000; i++) typical = Math.max(typical, Math.abs(loop[i] - loop[i - 1]));
  assert.ok(Math.abs(loop[0] - loop[loop.length - 1]) <= typical * 1.5, 'no click at the seam');
  const t = new Float32Array(SR);
  for (let i = 0; i < 4800; i++) t[i] = 0.5;
  const [cut] = trimTail([t], -60);
  assert.ok(cut.length < 4800 + 0.02 * SR && cut.length >= 4800);
  assert.equal(cut[cut.length - 1], 0, 'ends on zero');
  // a filter started from zero puts a step at the seam of a periodic buffer; in its steady state it does not
  const n = SR_BED;
  const saw = new Float32Array(n);
  for (let i = 0; i < n; i++) saw[i] = 0.4 * Math.sin((2 * Math.PI * 40 * i) / n + 1) + 0.3 * Math.sin((2 * Math.PI * 7 * i) / n + 2);
  const cold = lp1(Float32Array.from(saw), 300, SR_BED);
  const warm = lp1Loop(Float32Array.from(saw), 300, SR_BED);
  const step = (x) => Math.abs(x[0] - x[n - 1]);
  let inner = 0;
  for (let i = 1; i < n; i++) inner = Math.max(inner, Math.abs(warm[i] - warm[i - 1]));
  assert.ok(step(cold) > 5 * inner, `a cold filter clicks at the loop point (${step(cold).toFixed(4)})`);
  assert.ok(step(warm) <= inner * 1.01, `a periodic one does not (${step(warm).toFixed(5)} against ${inner.toFixed(5)} inside)`);
});

test('catalogue: ids are unique and cover everything the game plays', () => {
  assert.equal(byId.size, catalogue.length, 'no duplicate ids');
  for (const w of WEAPON_IDS) for (const p of ['shot', 'distant']) assert.ok(byId.has(`${p}:${w}`), `${p}:${w}`);
  assert.ok(!catalogue.some((e) => e.id.startsWith('tail')), 'a tail is not a sound to restart: it is the reverb every round feeds');
  for (const c of FOOTSTEP_CLASSES) assert.ok(byId.has(`step:${c}`) && byId.has(`land:${c}`), c);
  for (const c of IMPACT_CLASSES) assert.ok(byId.has(`impact:${c}`), c);
  for (const u of ['hover', 'click', 'back', 'confirm', 'error', 'toggle', 'tick', 'xp', 'levelup', 'unlock', 'complete']) assert.ok(byId.has(`ui:${u}`), u);
  // The progression sounds stay short: they ride a count-up that moves on quickly.
  for (const [u, max] of [['xp', 0.12], ['levelup', 0.9], ['unlock', 0.7], ['complete', 0.4]]) {
    const r = byId.get(`ui:${u}`).render(0);
    assert.ok(r.channels[0].length / r.sampleRate <= max, `ui:${u} lasts ${(r.channels[0].length / r.sampleRate).toFixed(2)} s (max ${max})`);
  }
  for (const id of [
    'explosion:frag', 'explosion:frag_far', 'explosion:flash', 'explosion:smoke', 'tinnitus', 'heartbeat', 'breath', 'gasp', 'land_thud', 'hit:marker', 'hit:head', 'hit:kill', 'hit:taken',
    'crack', 'whizz', 'ricochet', 'bounce:hard', 'shell:rifle:hard', 'shell:pistol:metal', 'shell:shotgun:wood', 'shell:rifle:soft', 'cycle:pump', 'cycle:bolt_manual',
    'shell_insert', 'dry:rifle', 'dry:pistol', 'holster', 'draw:rifle', 'draw:pistol', 'ads:in', 'ads:out', 'pin_pull', 'throw', 'knife:swing', 'knife:flesh', 'knife:world',
    'knife:draw', 'knife:stab', 'knife:metal', 'knife:wood', 'knife:concrete', 'knife:miss',
    'jump', 'vault', 'slide', 'body_fall', 'respawn', 'music:menu', 'amb:harbour', 'amb:desert', 'amb:range', 'amb:room', 'emit:generator', 'emit:ac', 'emit:fire',
    'sting:match_start', 'sting:victory', 'sting:defeat', 'sting:draw', 'sting:medal', 'sting:countdown', 'sting:sweep', 'sting:death',
  ]) assert.ok(byId.has(id), id);
  for (const w of Object.values(WEAPONS)) {
    assert.ok(SHOT_VOICES[w.soundClass], `sound class ${w.soundClass} has a recipe`);
    if (w.cycleTime > 0) assert.ok(byId.has(`cycle:${w.action}`), `manual action ${w.action}`);
  }
  assert.equal(new Set(Object.values(WEAPONS).map((w) => w.soundClass)).size, 8, 'eight weapons, eight sound classes');
});

test('every sound renders: finite, within full scale, audible, ends on silence', () => {
  for (const e of catalogue) {
    const r = e.render(0);
    assert.ok(r.sampleRate === SR || r.sampleRate === SR_BED, `${e.id}: sample rate`);
    assert.ok(r.channels.length === 1 || r.channels.length === 2, `${e.id}: mono or stereo`);
    const n = r.channels[0].length;
    assert.ok(n > 0 && n / r.sampleRate <= (e.cat === 'music' ? 45 : 20), `${e.id}: ${(n / r.sampleRate).toFixed(2)} s`);
    for (const c of r.channels) {
      assert.equal(c.length, n, `${e.id}: channel lengths`);
      let bad = 0;
      for (let i = 0; i < n; i++) if (!(c[i] >= -1 && c[i] <= 1)) bad++;
      assert.equal(bad, 0, `${e.id}: ${bad} samples outside [-1, 1] or not finite`);
    }
    const mono = toMono(r);
    assert.ok(db(peak(mono)) > -26, `${e.id}: peak ${db(peak(mono)).toFixed(1)} dBFS is audible`);
    assert.ok(db(rms(mono)) > -45, `${e.id}: rms ${db(rms(mono)).toFixed(1)} dB`);
    if (!r.loop) {
      assert.ok(Math.abs(mono[n - 1]) < 0.02, `${e.id}: a one-shot ends near zero (${mono[n - 1]})`);
      assert.ok(Math.abs(mono[0]) <= 1, e.id);
    } else {
      // per channel (two channels can jump in opposite directions and cancel in a mono mix): the step
      // across the loop point is an ordinary step of that neighbourhood, not the largest thing in it
      for (let c = 0; c < r.channels.length; c++) {
        const x = r.channels[c];
        let local = 0;
        for (let i = 1; i < 400; i++) local += (x[i] - x[i - 1]) ** 2 + (x[n - i] - x[n - i - 1]) ** 2;
        local = Math.sqrt(local / 798);
        const seam = Math.abs(x[0] - x[n - 1]);
        assert.ok(seam <= 3 * local + 1e-4, `${e.id}: loop seam on channel ${c}: step ${seam.toFixed(4)} against a local RMS step of ${local.toFixed(4)}`);
      }
    }
  }
});

test('recipes are deterministic and variants are siblings, not copies', () => {
  for (const id of ['shot:kr7', 'step:gravel', 'impact:metal', 'explosion:flash', 'ui:click']) {
    const e = byId.get(id);
    assert.deepEqual(e.render(0).channels[0], e.render(0).channels[0], `${id}: same variant, same samples`);
    if (e.variants > 1) assert.notDeepEqual(e.render(0).channels[0], e.render(1).channels[0], `${id}: variants differ`);
  }
});

// ------------------------------------------------------------ gunshots ----

const CLASS = (id) => WEAPONS[id].soundClass;
/** Normalised correlation of two buffers over their common length. */
function correlation(a, b) {
  const n = Math.min(a.length, b.length);
  let dot = 0;
  let ea = 0;
  let eb = 0;
  for (let i = 0; i < n; i++) {
    dot += a[i] * b[i];
    ea += a[i] * a[i];
    eb += b[i] * b[i];
  }
  return dot / Math.sqrt(ea * eb);
}
/** Spectrum of the first `ms` milliseconds. */
function headSpectrum(x, ms) {
  const seg = new Float32Array(2048);
  seg.set(x.subarray(0, Math.min(2048, Math.floor((ms / 1000) * SR))));
  return averageSpectrum(seg, SR, 2048);
}
const THIRDS = [];
for (let f = 50; f < 16000; f *= Math.pow(2, 1 / 3)) THIRDS.push(f);
/** Third-octave band levels (dB, relative to their own mean) of the first 170 ms: a weapon's tonal profile. */
function profile(x) {
  const n = 8192;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let i = 0; i < n; i++) re[i] = (x[i] || 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n));
  fft(re, im);
  const out = THIRDS.map((fc) => {
    let e = 0;
    const lo = Math.max(1, Math.floor(((fc / Math.pow(2, 1 / 6)) * n) / SR));
    const hi = Math.min(n / 2 - 1, Math.ceil((fc * Math.pow(2, 1 / 6) * n) / SR));
    for (let k = lo; k <= hi; k++) e += re[k] * re[k] + im[k] * im[k];
    return 10 * Math.log10(e + 1e-12);
  });
  const mean = out.reduce((p, v) => p + v, 0) / out.length;
  return out.map((v) => v - mean);
}
const profileDistance = (p, q) => Math.sqrt(p.reduce((sum, v, i) => sum + (v - q[i]) ** 2, 0) / p.length);
/** Loudness of a shot as the ear weighs it: energy with the top lifted and the sub-bass rolled off, dB. */
function loudness(x) {
  const y = Float32Array.from(x);
  biquad(y, 'hishelf', 1500, 0.7, 4);
  biquad(y, 'hp', 60, 0.5);
  let e = 0;
  for (let i = 0; i < y.length; i++) e += y[i] * y[i];
  return 10 * Math.log10(e / SR);
}

test('blast: a Friedlander wave, an N-wave, and a field made of copies of the source', () => {
  const tPos = 0.0005;
  const w = friedlander(tPos);
  const zero = Math.round(tPos * SR);
  assert.equal(w[0], 1, 'instant rise to the peak');
  for (let i = 0; i < zero; i++) assert.ok(w[i] > 0, 'overpressure for the positive phase');
  let low = 0;
  let sum = 0;
  let abs = 0;
  for (let i = 0; i < w.length; i++) {
    if (i > zero && i < zero * 4) assert.ok(w[i] < 0, 'then suction');
    low = Math.min(low, w[i]);
    sum += w[i];
    abs += Math.abs(w[i]);
  }
  assert.ok(low > -0.2 && low < -0.08, `the suction is shallower and longer (${low.toFixed(3)})`);
  assert.ok(Math.abs(sum) / abs < 0.06, 'no net impulse');
  const padded = new Float32Array(8192);
  padded.set(w);
  const spec = averageSpectrum(padded, SR, 8192);
  let best = 1;
  for (let i = 1; i < spec.power.length; i++) if (spec.power[i] > spec.power[best]) best = i;
  assert.ok(Math.abs(best * spec.binHz - 1 / (2 * Math.PI * tPos)) < 90, `spectrum peaks at 1 / (2 pi tPos) (${Math.round(best * spec.binHz)} Hz)`);
  const nw = nWave(0.00025);
  assert.ok(nw[0] === 1 && nw[nw.length - 2] === -1, 'N-wave: up, a straight fall, back');

  const spec0 = { len: 0.2, first: 0.004, dense: 2000, grow: 0.04, tau1: 0.02, tau2: 0.08, mix: 0.3, level: 0.5, lp0: 9000, lp1: 2000, fixed: [[0.006, -0.4, 6000]] };
  const field = reflectionField(makeRng(7), spec0);
  assert.deepEqual(reflectionField(makeRng(7), spec0).at, field.at, 'the layout belongs to the seed (the weapon and the place)');
  const count = (from, to) => Array.from(field.at.subarray(0, field.count)).filter((t) => t >= from && t < to).length;
  assert.equal(count(0, 0.004), 0, 'nothing before the first surface');
  assert.ok(count(0.06, 0.1) > 2 * count(0.004, 0.044), `arrivals crowd together (${count(0.004, 0.044)} in the first 40 ms, ${count(0.06, 0.1)} in 40 ms later on)`);
  // every sample of the body is the source again: silence in, silence out; twice the source, twice the body
  const src = friedlander(0.0004);
  const body = spread(new Float32Array(Math.ceil(0.25 * SR)), src, field, makeRng(3), 0, 0);
  const twice = spread(new Float32Array(Math.ceil(0.25 * SR)), src.map((v) => v * 2), field, makeRng(3), 0, 0);
  assert.equal(rms(spread(new Float32Array(1000), new Float32Array(src.length), field, makeRng(3))), 0);
  assert.equal(rms(body, 0, Math.floor(0.004 * SR) - 2), 0, 'the body starts with the first arrival');
  // a source of any level gives the same field level: it is normalised by the source's energy
  for (let i = 5000; i < 5200; i++) assert.ok(Math.abs(twice[i] - body[i]) < 1e-5);
  assert.ok(rms(body, Math.floor(0.03 * SR), Math.floor(0.07 * SR)) > 2 * rms(body, Math.floor(0.13 * SR), Math.floor(0.2 * SR)), 'the field decays');
});

test('a gunshot: sharp onset, presence in its first 30 ms, a body that decays, neither a tone nor a held note', () => {
  for (const id of WEAPON_IDS) {
    const x = renderShot(id, 0).channels[0];
    const d = describe(x, SR);
    const cls = CLASS(id);
    assert.ok(d.peakAtMs < 30, `${id}: peak at ${d.peakAtMs.toFixed(1)} ms`);
    if (cls !== 'shotgun' && cls !== 'sniper') assert.ok(d.attackMs < 1.5, `${id}: 10-90% rise in ${d.attackMs.toFixed(2)} ms`);
    // the first 30 ms carry low end and presence at once
    const head = headSpectrum(x, 30);
    if (cls !== 'shotgun') assert.ok(bandShare(head, 2000, 8000) > 0.02, `${id}: 2-8 kHz in the first 30 ms: ${(bandShare(head, 2000, 8000) * 100).toFixed(1)}%`);
    assert.ok(bandShare(head, 0, 500) > 0.04, `${id}: energy below 500 Hz at the onset`);
    // no third of an octave owns the sound
    const spec = averageSpectrum(x, SR, 4096);
    for (const fc of THIRDS) {
      const share = bandShare(spec, fc / Math.pow(2, 1 / 6), fc * Math.pow(2, 1 / 6));
      assert.ok(share < 0.45, `${id}: ${(share * 100).toFixed(0)}% of the energy in the third octave at ${Math.round(fc)} Hz`);
    }
    // a body, not a click: 40 dB down only after 100 ms; and it is over: the tail is the reverb's business
    assert.ok(d.t40Ms >= 100, `${id}: -40 dB after ${d.t40Ms} ms`);
    assert.ok(x.length / SR <= 0.6, `${id}: the shot frees its strip within 0.6 s (${(x.length / SR).toFixed(2)})`);
    const head50 = rms(x, 0, Math.floor(0.05 * SR));
    const tail = rms(x, Math.floor(x.length * 0.75), x.length);
    assert.ok(db(tail) - db(head50) < -22, `${id}: tail ${(db(tail) - db(head50)).toFixed(1)} dB below the head`);
  }
  // automatic weapons hold a strip for a third of a second at most: four of them do not starve the mix
  for (const id of WEAPON_IDS) if (WEAPONS[id].fireMode === 'auto') assert.ok(renderShot(id, 0).channels[0].length / SR <= 0.36, id);
});

test('each sound class has its own structure, not a nudged number', () => {
  const x = {};
  const d = {};
  const spec = {};
  const boomLag = {};
  for (const id of WEAPON_IDS) {
    x[id] = renderShot(id, 0).channels[0];
    d[id] = describe(x[id], SR);
    spec[id] = averageSpectrum(x[id], SR, 4096);
    // how much of the low end of the first 15 ms has arrived within 2.5 ms of the first thing heard
    let first = 0;
    while (Math.abs(x[id][first]) < 0.2 * d[id].peak) first++;
    const low = lp1(lp1(Float32Array.from(x[id]), 400), 400);
    const energy = (ms) => {
      let e = 0;
      for (let i = first; i < first + Math.floor((ms / 1000) * SR); i++) e += low[i] * low[i];
      return e;
    };
    boomLag[id] = energy(2.5) / energy(15);
  }
  const by = (cls) => WEAPON_IDS.find((id) => CLASS(id) === cls);
  const [ar, br, smg, shotgun, sniper, lmg, pistol, revolver] = ['ar', 'br', 'smg', 'shotgun', 'sniper', 'lmg', 'pistol', 'revolver'].map(by);
  const share = (id, lo, hi) => bandShare(spec[id], lo, hi);

  // sniper: the bullet's shock wave snaps first, the boom follows 2-4 ms later; nothing cycles afterwards
  assert.ok(SHOT_VOICES.sniper.crack && SHOT_VOICES.sniper.crack.lead >= 0.002 && SHOT_VOICES.sniper.crack.lead <= 0.004);
  assert.ok(boomLag[sniper] < 0.01, `the long rifle's first 2.5 ms are the crack alone (${(boomLag[sniper] * 100).toFixed(2)}% of the early low end)`);
  for (const id of WEAPON_IDS) if (id !== sniper) assert.ok(boomLag[id] > 0.03, `${id}: crack and boom are one event (${(boomLag[id] * 100).toFixed(1)}%)`);
  const snap = headSpectrum(x[sniper], 2.5);
  assert.ok(bandShare(snap, 2000, 24000) > 0.3, 'and that first snap is bright');

  // shotgun: no crack, the darkest and widest, and the boom keeps swelling
  for (const id of WEAPON_IDS) {
    if (id === shotgun) assert.ok(share(id, 4000, 24000) < 0.003, `shotgun: ${(share(id, 4000, 24000) * 100).toFixed(2)}% above 4 kHz`);
    else assert.ok(share(id, 4000, 24000) > 0.005, `${id}: a crack (${(share(id, 4000, 24000) * 100).toFixed(2)}% above 4 kHz)`);
    if (id !== shotgun) assert.ok(d[shotgun].centroidHz < d[id].centroidHz, `the shotgun is darker than ${id}`);
  }
  assert.ok(d[shotgun].peakAtMs > 5 && d[shotgun].peakAtMs > d[ar].peakAtMs + 4, `its peak comes ${d[shotgun].peakAtMs.toFixed(1)} ms in`);
  assert.equal(SHOT_VOICES.shotgun.crack, null);
  assert.equal(SHOT_VOICES.shotgun.pre, null);

  // sub-machine gun and pistol: a short dry pop that barks above 900 Hz, under a loud action
  for (const id of [smg, pistol]) {
    assert.ok(d[id].centroidHz > 1200, `${id}: centroid ${Math.round(d[id].centroidHz)} Hz`);
    assert.ok(share(id, 0, 250) < 0.08, `${id}: ${(share(id, 0, 250) * 100).toFixed(0)}% below 250 Hz`);
    assert.ok(share(id, 900, 24000) > 0.5, `${id}: most of it above 900 Hz`);
    for (const other of [ar, br, shotgun, sniper, lmg, revolver]) assert.ok(x[id].length < x[other].length, `${id} is shorter than ${other}`);
    assert.ok(SHOT_VOICES[CLASS(id)].actionLevel >= 1.7 * SHOT_VOICES.ar.actionLevel, `${id}: the action is loud for the size of the round`);
  }

  // belt-fed: every round thumps around 100 Hz, more than any other weapon, and the belt rattles
  for (const id of WEAPON_IDS) if (id !== lmg) assert.ok(share(lmg, 60, 140) > share(id, 60, 140), `the LMG thumps harder than ${id}`);
  assert.ok(share(lmg, 60, 140) > 0.2, `LMG: ${(share(lmg, 60, 140) * 100).toFixed(0)}% between 60 and 140 Hz`);
  assert.equal(SHOT_VOICES.lmg.action, 'lmg');

  // revolver: a second blast from the cylinder gap, and its hiss: the most top end at the onset of all eight
  assert.ok(SHOT_VOICES.revolver.gap && SHOT_VOICES.revolver.gap.delay > 0.0002 && SHOT_VOICES.revolver.gap.delay < 0.001);
  const air = (id) => bandShare(headSpectrum(x[id], 30), 8000, 24000);
  for (const id of WEAPON_IDS) if (id !== revolver) assert.ok(air(revolver) > 2 * air(id), `the revolver hisses (${(air(revolver) * 100).toFixed(1)}% above 8 kHz against ${(air(id) * 100).toFixed(1)}% for ${id})`);

  // battle rifle against assault rifle: a wider wave, a lower bark
  assert.ok(SHOT_VOICES.br.tPos > SHOT_VOICES.ar.tPos * 1.3);
  assert.ok(d[br].centroidHz < d[ar].centroidHz * 0.8);

  // the mechanism: self-loaders cycle inside the shot, each a different machine; manual actions are a separate sound
  const actions = ['ar', 'br', 'smg', 'lmg', 'pistol'].map((c) => SHOT_VOICES[c].action);
  assert.equal(new Set(actions).size, 5);
  for (const c of ['shotgun', 'sniper', 'revolver']) assert.equal(SHOT_VOICES[c].action, null, c);
});

test('the eight weapons are at least twice as far apart as any weapon is from itself', () => {
  const profiles = {};
  let intra = 0;
  let intraOf = '';
  for (const id of WEAPON_IDS) {
    profiles[id] = [];
    for (let v = 0; v < SHOT_VARIANTS; v++) profiles[id].push(profile(renderShot(id, v).channels[0]));
    for (let a = 0; a < SHOT_VARIANTS; a++) {
      for (let b = a + 1; b < SHOT_VARIANTS; b++) {
        const dd = profileDistance(profiles[id][a], profiles[id][b]);
        if (dd > intra) {
          intra = dd;
          intraOf = `${id} rounds ${a} and ${b}`;
        }
      }
    }
  }
  for (let i = 0; i < WEAPON_IDS.length; i++) {
    for (let j = i + 1; j < WEAPON_IDS.length; j++) {
      let inter = Infinity;
      for (const p of profiles[WEAPON_IDS[i]]) for (const q of profiles[WEAPON_IDS[j]]) inter = Math.min(inter, profileDistance(p, q));
      assert.ok(inter >= 2 * intra, `${WEAPON_IDS[i]} vs ${WEAPON_IDS[j]}: ${inter.toFixed(2)} dB RMS over the third-octave bands, against ${intra.toFixed(2)} dB between ${intraOf}`);
    }
  }
  assert.ok(intra < 2, `the largest difference between two rounds of one weapon is ${intra.toFixed(2)} dB`);
});

test('rounds of a burst are siblings: same weapon, same loudness, never the same samples', () => {
  assert.ok(SHOT_VARIANTS >= 6);
  for (const id of WEAPON_IDS) {
    const rounds = [];
    for (let v = 0; v < SHOT_VARIANTS; v++) rounds.push(renderShot(id, v).channels[0]);
    const levels = rounds.map((r) => db(rms(r, 0, Math.floor(0.1 * SR))));
    assert.ok(Math.max(...levels) - Math.min(...levels) < 1.5, `${id}: level spread ${(Math.max(...levels) - Math.min(...levels)).toFixed(2)} dB`);
    const top = rounds.map((r) => biquad(Float32Array.from(r), 'hp', 1000, 0.7));
    for (let a = 0; a < rounds.length; a++) {
      for (let b = a + 1; b < rounds.length; b++) {
        assert.ok(correlation(rounds[a], rounds[b]) < 0.98, `${id}: rounds ${a} and ${b} are not copies (correlation ${correlation(rounds[a], rounds[b]).toFixed(3)})`);
        assert.ok(correlation(top[a], top[b]) < 0.9, `${id}: above 1 kHz rounds ${a} and ${b} differ (correlation ${correlation(top[a], top[b]).toFixed(3)})`);
      }
    }
  }
});

test('loudness is ordered across the weapons once the mix levels are applied', () => {
  const loud = {};
  for (const id of WEAPON_IDS) {
    let e = 0;
    for (let v = 0; v < SHOT_VARIANTS; v++) e += loudness(renderShot(id, v).channels[0]) / SHOT_VARIANTS;
    loud[CLASS(id)] = e + db(WEAPON_LEVEL[CLASS(id)]);
  }
  const under = (cls) => loud.sniper - loud[cls];
  assert.ok(under('shotgun') > -0.5 && under('shotgun') < 1.5, `shotgun ${under('shotgun').toFixed(1)} dB under the sniper`);
  for (const cls of ['br', 'lmg', 'revolver']) assert.ok(under(cls) > 1 && under(cls) < 3.5, `${cls} ${under(cls).toFixed(1)} dB under the sniper`);
  assert.ok(under('ar') > 2.5 && under('ar') < 4.5, `assault rifle ${under('ar').toFixed(1)} dB under`);
  assert.ok(under('smg') > 5 && under('smg') < 7, `SMG ${under('smg').toFixed(1)} dB under`);
  assert.ok(under('pistol') > 6.5 && under('pistol') < 8.5, `pistol ${under('pistol').toFixed(1)} dB under`);
  assert.ok(Math.max(...Object.values(WEAPON_LEVEL)) <= 0.75, 'headroom: no class is played at full scale');
});

test('distant reports and impulse responses', () => {
  for (const id of ['kr7', 'hammer', 'p9']) {
    const far = renderDistant(id, 0).channels[0];
    const near = renderShot(id, 0).channels[0];
    const fd = describe(far, SR);
    const nd = describe(near, SR);
    assert.ok(fd.centroidHz < nd.centroidHz * 0.75, `${id}: the distant report is duller (${Math.round(fd.centroidHz)} vs ${Math.round(nd.centroidHz)} Hz)`);
    assert.ok(fd.share.air < 0.005, `${id}: nothing above 8 kHz arrives from far away`);
    assert.ok(far.length / SR <= 1.2, `${id}: the report is short; its wash is the reverb's`);
    assert.notDeepEqual(renderDistant(id, 1).channels[0], far);
  }
  const o = outdoorIr();
  const i = indoorIr();
  for (const ir of [o, i]) {
    assert.equal(ir.channels.length, 2);
    const n = ir.channels[0].length;
    assert.ok(rms(ir.channels[0], 0, n >> 2) > 4 * rms(ir.channels[0], n - (n >> 2), n), 'decays');
    let e = 0;
    for (const c of ir.channels) for (let k = 0; k < c.length; k++) {
      assert.ok(Number.isFinite(c[k]));
      e += c[k] * c[k];
    }
    assert.ok(Math.abs(e / 2 - 0.5) < 1e-3, 'fixed energy: the wet level is predictable');
    assert.ok(Math.abs(ir.channels[0][n - 1]) < 1e-4 && Math.abs(ir.channels[1][n - 1]) < 1e-4, 'ends on silence');
    assert.ok(Math.abs(correlation(ir.channels[0], ir.channels[1])) < 0.5, 'decorrelated left and right');
  }
  assert.ok(i.channels[0].length < o.channels[0].length, 'the room is shorter than the open ground');
  // the room answers at once; open ground answers late, with separate returns
  const early = (ir) => rms(ir.channels[0], 0, Math.floor(0.05 * SR)) / rms(ir.channels[0], 0, ir.channels[0].length);
  assert.ok(early(i) > early(o) * 1.5, 'interior energy is early');
  assert.ok(rms(o.channels[0], 0, Math.floor(0.06 * SR)) < 0.05 * rms(o.channels[0], 0, o.channels[0].length), 'outdoors nothing comes back for the first 60 ms');
  assert.ok(o.channels[0].length / SR >= 2.2, 'and the tail of a shot is heard for more than two seconds');
  // separate returns: in the first 400 ms a few 10 ms windows hold most of the energy
  const win = Math.floor(0.01 * SR);
  const e10 = [];
  for (let s = Math.floor(0.06 * SR); s + win <= Math.floor(0.4 * SR); s += win) e10.push(rms(o.channels[0], s, s + win) ** 2);
  const total = e10.reduce((p, v) => p + v, 0);
  const top5 = e10.slice().sort((p, q) => q - p).slice(0, 5).reduce((p, v) => p + v, 0);
  assert.ok(top5 / total > 0.5, `slap-backs stand out of the scatter (${((top5 / total) * 100).toFixed(0)}% of the energy in 5 of ${e10.length} windows)`);
});

test('stings and the menu theme stay musical: no low horn, energy where laptop speakers play it', () => {
  // the old stings stacked saw-like "low brass" partials around 70-130 Hz and read as a car horn
  for (const id of ['sting:match_start', 'sting:victory', 'sting:defeat', 'sting:draw', 'sting:death', 'sting:sweep_enemy', 'sting:medal_big']) {
    const x = toMono(byId.get(id).render(0));
    const spec = averageSpectrum(x, SR, 4096);
    assert.ok(bandShare(spec, 0, 150) <= 0.65, `${id}: ${(bandShare(spec, 0, 150) * 100).toFixed(0)}% below 150 Hz`);
    assert.ok(bandShare(spec, 150, 3000) >= 0.3, `${id}: ${(bandShare(spec, 150, 3000) * 100).toFixed(0)}% in the speaker band`);
    assert.ok(bandShare(spec, 3000, SR / 2) <= 0.15, `${id}: not shrill`);
  }
  const theme = toMono(byId.get('music:menu').render(0));
  const ts = averageSpectrum(theme, SR_BED, 4096);
  assert.ok(bandShare(ts, 150, 3000) >= 0.5, `menu theme: ${(bandShare(ts, 150, 3000) * 100).toFixed(0)}% between 150 Hz and 3 kHz`);
  assert.ok(bandShare(ts, 0, 150) <= 0.45, `menu theme: ${(bandShare(ts, 0, 150) * 100).toFixed(0)}% below 150 Hz, not a drone`);
  assert.ok(theme.length / SR_BED >= 30, 'long enough not to repeat every few seconds');
});

test('what small speakers and a busy mix need: heartbeat body, debris that dies away', () => {
  for (let v = 0; v < 3; v++) {
    const hb = byId.get('heartbeat').render(v).channels[0];
    const spec = averageSpectrum(hb, SR, 4096);
    assert.ok(bandShare(spec, 150, 400) >= 0.35, `heartbeat ${v}: ${(bandShare(spec, 150, 400) * 100).toFixed(0)}% of its energy between 150 and 400 Hz`);
    assert.ok(bandShare(spec, 0, 120) <= 0.45, `heartbeat ${v}: ${(bandShare(spec, 0, 120) * 100).toFixed(0)}% below 120 Hz`);
    assert.ok(peak(hb) <= 0.5, 'and it does not peak like a rifle');
  }
  for (const cls of ['stone', 'plaster', 'dirt', 'sand']) {
    const e = byId.get(`impact:${cls}`);
    for (let v = 0; v < e.variants; v++) {
      const x = e.render(v).channels[0];
      const third = Math.floor(x.length / 3);
      assert.ok(db(rms(x, 2 * third, x.length)) < db(rms(x, 0, third)) - 12, `impact:${cls} ${v}: the spray thins out (${(db(rms(x, 2 * third, x.length)) - db(rms(x, 0, third))).toFixed(1)} dB)`);
    }
  }
});

test('the body under load: breaths are breathy, the gasp is short, the landing thud is low', () => {
  for (const [id, variants] of [['breath', 4], ['gasp', 2], ['land_thud', 2]]) {
    const e = byId.get(id);
    assert.equal(e.cat, 'body', id);
    assert.equal(e.variants, variants, id);
    for (let v = 0; v < variants; v++) {
      const x = e.render(v).channels[0];
      const seconds = x.length / SR;
      const spec = averageSpectrum(x, SR, 2048);
      if (id === 'breath') {
        assert.ok(seconds >= 0.7 && seconds <= 1.2, `breath ${v}: ${seconds.toFixed(2)} s`);
        assert.ok(bandShare(spec, 300, 2500) >= 0.6, `breath ${v}: ${(bandShare(spec, 300, 2500) * 100).toFixed(0)}% between 300 and 2500 Hz`);
      } else if (id === 'gasp') {
        assert.ok(seconds <= 0.45, `gasp ${v}: ${seconds.toFixed(2)} s`);
      } else {
        assert.ok(bandShare(spec, 0, 250) >= 0.5, `land_thud ${v}: ${(bandShare(spec, 0, 250) * 100).toFixed(0)}% below 250 Hz`);
        assert.ok(seconds <= 0.4, `land_thud ${v}: ${seconds.toFixed(2)} s`);
      }
    }
  }
});

test('footstep classes and stances sound different', () => {
  const cent = {};
  for (const c of FOOTSTEP_CLASSES) cent[c] = describe(byId.get(`step:${c}`).render(0).channels[0], SR);
  assert.ok(cent.wood.centroidHz < cent.concrete.centroidHz, 'wood is hollow, concrete is hard');
  assert.ok(cent.soft.centroidHz < cent.tile.centroidHz);
  assert.ok(cent.gravel.share.high + cent.gravel.share.air > cent.dirt.share.high + cent.dirt.share.air, 'gravel crunches');
  assert.ok(cent.metal.t20Ms > cent.tile.t20Ms, 'metal rings');
  for (const c of FOOTSTEP_CLASSES) {
    const stepLen = byId.get(`step:${c}`).render(0).channels[0].length;
    assert.ok(stepLen / SR < 0.6, `${c}: a step is short`);
    assert.ok(byId.get(`step:${c}`).variants >= 4, `${c}: left and right feet have siblings`);
  }
});

/** Seconds into `x` of its loudest 10 ms. */
function loudestAt(x) {
  const w = Math.floor(0.01 * SR);
  let best = -1;
  let at = 0;
  for (let s = 0; s + w <= x.length; s += w >> 2) {
    const e = rms(x, s, s + w);
    if (e > best) {
      best = e;
      at = s + w / 2;
    }
  }
  return at / SR;
}

test('the knife: a draw, a stab, three surfaces and a miss, short and never above the flesh hit', () => {
  const takes = (id) => Array.from({ length: byId.get(id).variants }, (_, v) => byId.get(id).render(v).channels[0]);
  const mean = (xs, f) => xs.reduce((s, x) => s + f(x), 0) / xs.length;
  const flesh = takes('knife:flesh');
  const swing = takes('knife:swing');
  const fleshPeak = Math.max(...flesh.map(peak));
  const fleshLoud = mean(flesh, loudness);
  const swingLoud = mean(swing, loudness);
  const d = {};
  for (const id of ['knife:draw', 'knife:stab', 'knife:metal', 'knife:wood', 'knife:concrete', 'knife:miss']) {
    const xs = takes(id);
    assert.ok(xs.length >= 2, `${id}: siblings, not one sample`);
    for (const x of xs) {
      assert.ok(peak(x) <= fleshPeak + 1e-6, `${id}: peak ${peak(x).toFixed(3)} above the flesh hit's ${fleshPeak.toFixed(3)}`);
      assert.ok(x.length / SR <= 0.4, `${id}: ${(x.length / SR).toFixed(2)} s is not short`);
    }
    // as the ear weighs them: a hit no louder than the flesh hit, a movement no louder than the swing
    const ceiling = id === 'knife:metal' || id === 'knife:wood' || id === 'knife:concrete' ? fleshLoud : swingLoud;
    assert.ok(mean(xs, loudness) <= ceiling, `${id}: ${mean(xs, loudness).toFixed(1)} dB against ${ceiling.toFixed(1)} dB`);
    d[id] = describe(xs[0], SR);
    d[id].at = mean(xs, loudestAt);
    d[id].low = mean(xs, (x) => bandShare(averageSpectrum(x, SR), 0, 1000));
  }
  d.swing = describe(swing[0], SR);
  d.swing.at = mean(swing, loudestAt);
  d.swing.low = mean(swing, (x) => bandShare(averageSpectrum(x, SR), 0, 1000));
  // the draw is over by the time the knife is in the hand
  for (const x of takes('knife:draw')) assert.ok(x.length / SR <= MELEE.drawTime + 0.06, `the draw lasts ${(x.length / SR).toFixed(2)} s`);
  // three surfaces, three characters: steel bright and ringing, wood dull and dead, concrete in between and gritty
  const [metal, wood, concrete] = [d['knife:metal'], d['knife:wood'], d['knife:concrete']];
  assert.ok(metal.centroidHz > concrete.centroidHz && concrete.centroidHz > wood.centroidHz * 1.5, `centroids: metal ${Math.round(metal.centroidHz)}, concrete ${Math.round(concrete.centroidHz)}, wood ${Math.round(wood.centroidHz)} Hz`);
  assert.ok(metal.t40Ms > wood.t40Ms * 1.5 && metal.t40Ms > concrete.t40Ms, `steel rings (-40 dB after ${metal.t40Ms}, wood ${wood.t40Ms}, concrete ${concrete.t40Ms} ms)`);
  assert.ok(wood.share.sub + wood.share.low > 0.4, `wood is a thock: ${((wood.share.sub + wood.share.low) * 100).toFixed(0)}% below 500 Hz`);
  assert.ok(concrete.share.high + concrete.share.air > 0.4, `concrete grits: ${((concrete.share.high + concrete.share.air) * 100).toFixed(0)}% above 2 kHz`);
  // the stab is heavier and lower than the swing, and its thrust peaks where the wiring puts the strike
  assert.ok(d['knife:stab'].centroidHz < d.swing.centroidHz * 0.6, `stab ${Math.round(d['knife:stab'].centroidHz)} Hz against the swing's ${Math.round(d.swing.centroidHz)}`);
  assert.ok(d['knife:stab'].low > d.swing.low * 2, `stab ${(d['knife:stab'].low * 100).toFixed(0)}% below 1 kHz against ${(d.swing.low * 100).toFixed(0)}%`);
  assert.ok(Math.abs(d['knife:stab'].at - KNIFE_STAB_THRUST) < 0.02, `the thrust peaks at ${(d['knife:stab'].at * 1000).toFixed(0)} ms, not ${KNIFE_STAB_THRUST * 1000}`);
  // the miss is a tail: loudest early and falling away, where the swing builds to its cut (at
  // KNIFE_SWING_CUT, where the wiring hands over to the tail); and quieter
  assert.ok(Math.abs(d.swing.at - KNIFE_SWING_CUT) < 0.02, `the swing's cut is at ${(d.swing.at * 1000).toFixed(0)} ms, not ${KNIFE_SWING_CUT * 1000}`);
  assert.ok(d['knife:miss'].at < d.swing.at * 0.5, `the miss is loudest at ${(d['knife:miss'].at * 1000).toFixed(0)} ms, the swing at ${(d.swing.at * 1000).toFixed(0)}`);
  assert.ok(mean(takes('knife:miss'), loudness) < swingLoud - 2, 'a tail sits under the swing');
});

test('the shooter\'s own round through the stock: a short low punch per sound class, heavier for the big guns, playable on small speakers', () => {
  const classes = [...new Set(WEAPON_IDS.map((id) => WEAPONS[id].soundClass))];
  const len = {};
  const low = {};
  for (const cls of classes) {
    const e = byId.get(`punch:${cls}`);
    assert.ok(e, `punch:${cls} is in the catalogue`);
    assert.equal(e.cat, 'punch', 'felt in the body: the body bus, never muffled, no reverb');
    assert.equal(e.heavy, false, 'light enough to render in a frame');
    for (let v = 0; v < e.variants; v++) {
      const x = e.render(v).channels[0];
      const spec = averageSpectrum(x, SR, 4096);
      assert.ok(bandShare(spec, 30, 260) >= 0.6, `punch:${cls} ${v}: ${(bandShare(spec, 30, 260) * 100).toFixed(0)}% of its energy is low`);
      assert.ok(bandShare(spec, 100, 400) >= 0.15, `punch:${cls} ${v}: but enough above 100 Hz for laptop speakers (${(bandShare(spec, 100, 400) * 100).toFixed(0)}%)`);
      assert.ok(x.length / SR <= 0.45, `punch:${cls} ${v}: short (${(x.length / SR).toFixed(2)} s)`);
      const third = Math.floor(x.length / 3);
      assert.ok(rms(x, 0, third) > 4 * rms(x, 2 * third, x.length), `punch:${cls} ${v}: a blow that dies, not a tone`);
      len[cls] = x.length / SR;
      low[cls] = averageSpectrum(x, SR, 4096);
    }
  }
  // The long rifle and the shotgun hit the shoulder longer than a pistol does.
  assert.ok(len.sniper > len.pistol * 1.6 && len.shotgun > len.pistol * 1.6, `sniper ${len.sniper.toFixed(2)} s, shotgun ${len.shotgun.toFixed(2)} s, pistol ${len.pistol.toFixed(2)} s`);
  assert.ok(bandShare(low.sniper, 30, 90) > bandShare(low.pistol, 30, 90), 'and lower');
});

test('kill confirm: the hit with a heavier, darker blow under it, short and without a musical chime', () => {
  const at = (x, t) => Math.floor(t * SR);
  for (let v = 0; v < 2; v++) {
    const kill = byId.get('hit:kill').render(v).channels[0];
    const hit = byId.get('hit:marker').render(v).channels[0];
    const ks = averageSpectrum(kill, SR, 4096);
    const hs = averageSpectrum(hit, SR, 4096);
    // Heavier: more of it low than the plain hit has.
    assert.ok(bandShare(ks, 40, 300) > bandShare(hs, 40, 300) + 0.12, `kill ${v}: ${(bandShare(ks, 40, 300) * 100).toFixed(0)}% below 300 Hz vs the hit's ${(bandShare(hs, 40, 300) * 100).toFixed(0)}%`);
    // No chime: nothing rings on in the bell's octave (0.7-1.6 kHz) once the blow is over.
    const late = kill.subarray(at(kill, 0.12));
    const ls = averageSpectrum(late, SR, 2048);
    assert.ok(bandShare(ls, 700, 1600) < 0.2, `kill ${v}: ${(bandShare(ls, 700, 1600) * 100).toFixed(0)}% of what follows the blow rings at 0.7-1.6 kHz`);
    assert.ok(rms(kill, at(kill, 0.25), kill.length) < 0.1 * rms(kill, 0, at(kill, 0.08)), `kill ${v}: and it is over in a quarter of a second`);
    assert.ok(kill.length / SR <= 0.6, `kill ${v}: short (${(kill.length / SR).toFixed(2)} s)`);
  }
});
