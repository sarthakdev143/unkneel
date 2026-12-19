// Zombie voices and Graveyard cues (GRAVEYARD-REBUILD §5, decision A-1/A-2): the zmb:
// family, synthesised until owner recordings replace them through tools/sfx/recipes.mjs
// (the bank plays a recorded file over the synth recipe when one lands, as everywhere).
// Rasp kinds keep the nearest-4 cap and the 2-5 s stagger in zombieAudio.js; these are
// the per-kind vocal characters the creak-pitch trick used to fake.

import {
  SR, makeRng, jit, rr, white, pink, brown, biquad, biquadSweep, lp1, hp1, decay, decay2,
  sweepSine, modal, grains, mixInto, normalize, dcBlock, trimTail, rendered, swell, fadeIn, fadeOut,
} from './dsp.js';

const TAU = Math.PI * 2;
const len = (s) => Math.ceil(s * SR);

function finish(x, peak = 0.85) {
  dcBlock(x, 30);
  const [t] = trimTail([x], -66);
  return rendered(normalize(t, peak));
}

/** A voiced cry: harmonic stack following fAt(u), roughened by low-passed noise. */
function voicedCry(dur, fAt, harmonics, roughHz, rnd) {
  const n = len(dur);
  const x = new Float32Array(n);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const u = i / n;
    ph += (TAU * fAt(u)) / SR;
    let v = 0;
    for (let h = 0; h < harmonics.length; h++) v += harmonics[h] * Math.sin(ph * (h + 1));
    x[i] = v * Math.sin(Math.PI * Math.pow(u, 0.7));
  }
  if (roughHz > 0) {
    const r = white(n, rnd);
    lp1(r, roughHz);
    normalize(r, 1);
    for (let i = 0; i < n; i++) x[i] *= 0.45 + 0.55 * Math.abs(r[i]) * 2;
  }
  return x;
}

/** A wet growl: wandering saw stack through two formants, breath noise under it. */
function growl(rnd, f0, dur, formants, breathMix, breathHz) {
  const n = len(dur);
  const x = new Float32Array(n);
  let ph = 0;
  const wander = white(n, rnd);
  lp1(wander, 3);
  normalize(wander, 1);
  for (let i = 0; i < n; i++) {
    const u = i / n;
    ph += (TAU * f0 * (1 + 0.28 * wander[i] + 0.18 * u)) / SR;
    const saw = (ph / TAU) % 1;
    x[i] = (saw * 2 - 1) * Math.sin(Math.PI * u);
  }
  for (const [f, q, g] of formants) {
    const b = Float32Array.from(x);
    biquad(b, 'bp', f * jit(rnd, 0.08), q, g);
    mixInto(x, b, 0.7);
  }
  const breath = pink(n, rnd);
  lp1(breath, breathHz);
  normalize(breath, 1);
  for (let i = 0; i < n; i++) x[i] += breath[i] * breathMix * Math.sin(Math.PI * (i / n));
  return x;
}

/** Shambler: the low wet rasp the whole horde shares. */
function shambler(v) {
  const rnd = makeRng(0x2a15 + v * 7919);
  return finish(growl(rnd, rr(rnd, 55, 82), rr(rnd, 1.4, 2.1), [[480, 7, 6], [1150, 10, 4]], 0.4, 520), 0.8);
}

/** Sprinter: a high tearing shriek, voiced and torn by noise. */
function sprinter(v) {
  const rnd = makeRng(0x5eed + v * 7919);
  const f = rr(rnd, 1450, 1750);
  const x = voicedCry(rr(rnd, 0.7, 1.0), (u) => f * (1 - 0.45 * u) * (1 + 0.06 * Math.sin(u * 40)), [1, 0.55, 0.3, 0.16], 1100, rnd);
  biquad(x, 'peak', rr(rnd, 2300, 2900), 2, 7);
  const tear = white(x.length, rnd);
  biquad(tear, 'bp', 3400, 1.1);
  normalize(tear, 1);
  mixInto(x, tear, 0.35);
  return finish(x, 0.9);
}

/** Bloater: a gurgling boil, heavy breath bubbling under a low saw. */
function bloater(v) {
  const rnd = makeRng(0xb10a7 + v * 7919);
  const dur = rr(rnd, 1.8, 2.5);
  const n = len(dur);
  const body = brown(n, rnd);
  lp1(body, 260);
  normalize(body, 1);
  const bub = white(n, rnd);
  lp1(bub, rr(rnd, 3, 6));
  normalize(bub, 1);
  const thump = sweepSine(n, rr(rnd, 62, 78), 44, 0.4, SR);
  swell(thump, dur * 0.3, dur * 0.3, dur * 0.4);
  // The wet boil: resonant pops and fizz in the mids, so a laptop speaker keeps it (hp200).
  const pops = white(n, rnd);
  biquad(pops, 'bp', rr(rnd, 430, 520), 5, 10);
  const sizzle = white(n, rnd);
  biquad(sizzle, 'bp', rr(rnd, 820, 980), 6, 10);
  normalize(pops, 1);
  normalize(sizzle, 1);
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const u = i / n;
    const breath = Math.abs(bub[i]);
    const wet = Math.max(0, bub[i]) ** 2;
    x[i] = Math.sin(Math.PI * u) * (body[i] * (0.3 + 0.3 * breath) + thump[i] * 0.25 + (pops[i] * 0.6 + sizzle[i] * 0.45) * (0.35 + 0.65 * wet));
  }
  return finish(x, 0.85);
}

/** Phantom: a thin reversed whisper, swelling in from nowhere and cutting off. */
function phantom(v) {
  const rnd = makeRng(0x9a17 + v * 7919);
  const dur = rr(rnd, 1.7, 2.2);
  const n = len(dur);
  const x = pink(n, rnd);
  biquadSweep(x, 'bp', (t) => rr(rnd, 700, 900) + t * rr(rnd, 900, 1300), 2.2);
  normalize(x, 1);
  swell(x, dur * 0.55, dur * 0.2, dur * 0.05);
  fadeOut(x, 0.03);
  lp1(x, 3200);
  return finish(x, 0.5);
}

/** Screamer: the inhale before the sonic — breath drawn up, cut at the top. */
function screamerInhale(v) {
  const rnd = makeRng(0x5c2e + v * 7919);
  const dur = rr(rnd, 1.0, 1.3);
  const n = len(dur);
  const x = pink(n, rnd);
  biquadSweep(x, 'bp', (t) => 350 + (t / dur) * 1400, 1.3);
  normalize(x, 1);
  swell(x, dur * 0.85, dur * 0.05, dur * 0.05);
  fadeOut(x, 0.04);
  return finish(x, 0.75);
}

/** Undertaker: sub-growl under dragging chain ticks. */
function undertaker(v) {
  const rnd = makeRng(0x0dd0 + v * 7919);
  const x = growl(rnd, rr(rnd, 38, 50), rr(rnd, 2.0, 2.6), [[240, 6, 7], [620, 9, 5]], 0.25, 300);
  const n = x.length;
  const ticks = grains(n, rnd, 9, 0.5, 0.0012, SR, 1.2, 0.05);
  biquad(ticks, 'bp', rr(rnd, 2600, 3400), 2.5);
  normalize(ticks, 1);
  mixInto(x, ticks, 0.4);
  mixInto(x, sweepSine(n, 40, 34, 0.8, SR), 0.55);
  return finish(x, 0.85);
}

/** The wave bell: bronze partials over a strike tick. */
function waveBell(v) {
  const rnd = makeRng(0xbe11 + v * 7919);
  const n = len(3.2);
  const x = modal(n, [[196, 1, 1.1], [294, 0.55, 0.8], [392, 0.38, 0.6], [523, 0.22, 0.45], [741, 0.1, 0.3]], SR, rnd);
  const tick = white(len(0.06), rnd);
  lp1(tick, 3000);
  decay(tick, 0.012);
  mixInto(x, tick, 0.5);
  fadeIn(x, 0.004);
  return finish(x, 0.85);
}

/** Boss entrance: sub boom rolling under a stone crack. */
function bossThunder(v) {
  const rnd = makeRng(0xb055 + v * 7919);
  const n = len(2.0);
  const x = brown(n, rnd);
  biquadSweep(x, 'lp', (t) => 520 * Math.exp(-t / 0.5) + 60, 0.8);
  normalize(x, 1);
  decay2(x, 0.5, 0.9, 0.25);
  const crack = white(len(0.3), rnd);
  hp1(crack, 1800);
  decay(crack, 0.03);
  mixInto(x, normalize(crack, 1), 1.5, 0.08);
  // Grinding stone in the mids, so the boom is still a crack on a laptop speaker (hp200).
  const grind = white(n, rnd);
  biquad(grind, 'bp', 420, 1.4, 10);
  decay2(grind, 0.2, 0.6, 0.4);
  mixInto(x, normalize(grind, 1), 0.9, 0.05);
  mixInto(x, sweepSine(n, 72, 34, 0.3, SR), 0.8);
  return finish(x, 0.95);
}

/** Slam telegraph: a low rumble swelling under the raised arms. */
function bossSlamWarn() {
  const rnd = makeRng(0x51a1);
  const n = len(0.95);
  const x = brown(n, rnd);
  lp1(x, 140);
  normalize(x, 1);
  swell(x, 0.55, 0.15, 0.3);
  mixInto(x, sweepSine(n, 52, 44, 0.6, SR), 0.6, 0.1);
  // The raised arms' debris trickle: mid-band ticks over the rumble (hp200).
  const trickle = grains(n, rnd, 26, 0.6, 0.003, SR, 1.1, 0.06);
  biquad(trickle, 'bp', 900, 1.2);
  mixInto(x, normalize(trickle, 1), 1.6);
  return finish(x, 0.8);
}

/** Slam landing: sub drop and crunching debris. */
function bossSlam() {
  const rnd = makeRng(0x51a2);
  const n = len(1.1);
  const x = new Float32Array(n);
  const drop = sweepSine(len(0.5), 98, 36, 0.09, SR);
  fadeIn(drop, 0.003);
  decay(drop, 0.16);
  mixInto(x, drop, 0.7);
  // The crunch carries the slam on a laptop speaker (hp200): its grinding mids over the sub drop.
  const crunch = white(len(0.5), rnd);
  biquad(crunch, 'bp', 820, 1.1, 10);
  decay(crunch, 0.1);
  mixInto(x, normalize(crunch, 1), 1.1, 0.01);
  const debris = grains(n, rnd, 14, 0.5, 0.002, SR, 1.4, 0.05);
  biquad(debris, 'bp', 2800, 0.8);
  mixInto(x, normalize(debris, 1), 0.5);
  return finish(x, 0.95);
}

/** Hydra launcher impact: a sharp crack over a sub thump and grinding debris —
 *  shorter and drier than the frag's rolling boom, so a direct rocket hit reads
 *  apart from a grenade. The crunch carries it on a laptop speaker (hp200). */
function hydraHit(v) {
  const rnd = makeRng(0x48a11 + v * 7919);
  const n = len(1.15);
  const x = new Float32Array(n);
  // Blast body: noise darkening fast under the crack (bossThunder's shape, tighter).
  const body = white(n, rnd);
  biquadSweep(body, 'lp', (t) => 1200 * Math.exp(-t / 0.22) + 140, 0.8);
  normalize(body, 1);
  decay2(body, 0.06, 0.35, 0.45);
  mixInto(x, body, 0.9);
  const crack = white(len(0.2), rnd);
  hp1(crack, 1300);
  decay2(crack, 0.012, 0.05, 0.5, 0.006);
  mixInto(x, normalize(crack, 1), 0.7, 0.004);
  const drop = sweepSine(len(0.5), rr(rnd, 104, 116), 36, 0.09, SR);
  fadeIn(drop, 0.003);
  decay(drop, 0.16);
  mixInto(x, drop, 0.7);
  // The crunch carries the hit on a laptop speaker (hp200): grinding mids over the sub drop.
  const crunch = white(len(0.45), rnd);
  biquad(crunch, 'bp', rr(rnd, 700, 900), 1.1, 9);
  decay(crunch, 0.09);
  mixInto(x, normalize(crunch, 1), 1.0, 0.01);
  // A short debris tickle after the blast, not the frag's two-second rain.
  const debris = grains(n, rnd, 10, 0.5, 0.002, SR, 1.4, 0.05);
  biquad(debris, 'bp', 2800, 0.8);
  mixInto(x, normalize(debris, 1), 0.35);
  return finish(x, 0.95);
}

/** Screamer release: the sonic burst itself. */
function screamerSonic() {
  const rnd = makeRng(0x5011);
  const n = len(0.55);
  const x = sweepSine(n, 2300, 300, 0.16, SR);
  fadeIn(x, 0.006);
  decay(x, 0.13);
  const burst = white(n, rnd);
  biquadSweep(burst, 'bp', (t) => 2600 * Math.exp(-t / 0.12) + 300, 1.1);
  decay(burst, 0.09);
  mixInto(x, burst, 0.8);
  return finish(x, 0.95);
}

/** Claw swipe: two band-swept tears. */
function claw(v) {
  const rnd = makeRng(0xc1a4 + v * 7919);
  const n = len(0.5);
  const x = new Float32Array(n);
  for (const at of [0, rr(rnd, 0.16, 0.24)]) {
    const hit = white(len(0.16), rnd);
    biquadSweep(hit, 'bp', (t) => 3200 * Math.exp(-t / 0.05) + 600, 1.4);
    decay(hit, 0.035);
    mixInto(x, hit, 0.9, at);
  }
  return finish(x, 0.85);
}

/** Zombie hit taken: a wet thud. */
function zhit(v) {
  const rnd = makeRng(0x2417 + v * 7919);
  const n = len(0.3);
  const x = white(n, rnd);
  lp1(x, 1200);
  decay(x, 0.05);
  // The wet squelch sits in the mids over the thud, so it is heard on a laptop speaker (hp200).
  const squelch = white(n, rnd);
  biquad(squelch, 'bp', 760, 3, 9);
  decay(squelch, 0.035);
  mixInto(x, normalize(squelch, 1), 1.2);
  mixInto(x, sweepSine(n, 150, 72, 0.05, SR), 0.4);
  return finish(x, 0.85);
}

/** Zombie killed: the voice lets go, falling away. */
function zkill(v) {
  const rnd = makeRng(0x2111 + v * 7919);
  const f = rr(rnd, 520, 640);
  const x = voicedCry(rr(rnd, 0.65, 0.85), (u) => f * (1 - 0.72 * u), [1, 0.55, 0.3, 0.16], 700, rnd);
  return finish(x, 0.85);
}

/** Cryo hit: cold shimmer over a glassy tick. */
function cryo() {
  const rnd = makeRng(0xc210);
  const n = len(0.85);
  const toneX = sweepSine(n, 1750, 1500, 0.5, SR);
  for (let i = 0; i < n; i++) toneX[i] *= 0.65 + 0.35 * Math.sin((TAU * 11 * i) / SR);
  fadeIn(toneX, 0.01);
  decay(toneX, 0.22);
  const sparkle = grains(n, rnd, 22, 0.5, 0.001, SR, 1.6, 0.02);
  hp1(sparkle, 5000);
  mixInto(toneX, normalize(sparkle, 1), 0.4);
  return finish(toneX, 0.8);
}

/** Grave warning: two seconds of ground rumble before the wave. */
function graveWarn() {
  const rnd = makeRng(0x9211);
  const n = len(2.0);
  const x = brown(n, rnd);
  lp1(x, 110);
  normalize(x, 1);
  swell(x, 1.1, 0.5, 0.4);
  mixInto(x, sweepSine(n, 46, 40, 0.7, SR), 0.5);
  // Dirt shifting in the mids over the rumble: a warning a laptop speaker can hear (hp200).
  const shift = white(n, rnd);
  biquad(shift, 'bp', 380, 1.3, 10);
  swell(shift, 1.1, 0.5, 0.4);
  mixInto(x, normalize(shift, 1), 0.9);
  return finish(x, 0.8);
}

/** The nuke: sub boom, crack, and a long tinnitus ring — flat like the legend. */
function nukeBlast() {
  const rnd = makeRng(0x0a11e);
  const n = len(2.8);
  const x = brown(n, rnd);
  biquadSweep(x, 'lp', (t) => 560 * Math.exp(-t / 0.45) + 55, 0.8);
  normalize(x, 1);
  decay2(x, 0.4, 0.8, 0.3);
  const crack = white(len(0.25), rnd);
  hp1(crack, 1200);
  decay(crack, 0.03);
  mixInto(x, crack, 0.9);
  mixInto(x, sweepSine(n, 4200, 4100, 1.2, SR), 0.14, 0.05);
  return finish(x, 0.95);
}

/** Nuke siren: two rising sweeps before the flat blast. */
function nukeSiren() {
  const n = len(1.8);
  const x = new Float32Array(n);
  for (const at of [0, 0.85]) {
    const sweep = sweepSine(len(0.8), 640, 1080, 0.3, SR);
    fadeIn(sweep, 0.05);
    fadeOut(sweep, 0.18);
    mixInto(x, sweep, 0.8, at);
  }
  lp1(x, 2600);
  return finish(x, 0.8);
}

/** @returns {Array<{id: string, cat: string, variants: number, heavy?: boolean, render: (variant: number) => import('./dsp.js').Rendered}>} */
export function zombieSounds() {
  const rasp = (id, f) => ({ id, cat: 'zombie', variants: 3, render: f });
  return [
    rasp('zmb:shambler', shambler),
    rasp('zmb:sprinter', sprinter),
    rasp('zmb:bloater', bloater),
    rasp('zmb:phantom', phantom),
    rasp('zmb:screamer', screamerInhale),
    rasp('zmb:undertaker', undertaker),
    { id: 'zmb:wave_bell', cat: 'zombie', variants: 2, render: waveBell },
    { id: 'zmb:boss_thunder', cat: 'zombie', variants: 1, heavy: true, render: bossThunder },
    { id: 'zmb:boss_slam_warn', cat: 'zombie', variants: 1, render: bossSlamWarn },
    { id: 'zmb:boss_slam', cat: 'zombie', variants: 1, render: bossSlam },
    { id: 'zmb:hydra_hit', cat: 'zombie', variants: 2, render: hydraHit },
    { id: 'zmb:screamer_sonic', cat: 'zombie', variants: 1, render: screamerSonic },
    { id: 'zmb:claw', cat: 'zombie', variants: 3, render: claw },
    { id: 'zmb:zhit', cat: 'zombie', variants: 3, render: zhit },
    { id: 'zmb:zkill', cat: 'zombie', variants: 3, render: zkill },
    { id: 'zmb:cryo', cat: 'zombie', variants: 1, render: cryo },
    { id: 'zmb:grave_warn', cat: 'zombie', variants: 1, render: graveWarn },
    { id: 'zmb:nuke_blast', cat: 'zombie', variants: 1, heavy: true, render: nukeBlast },
    { id: 'zmb:nuke_siren', cat: 'zombie', variants: 1, render: nukeSiren },
  ];
}
