// Bake the Graveyard designs into samples; matches never load or run the synth.
//
// Since the zombie sourcing hunt (2026-12-19) the covered zmb: ids below are RECORDINGS cut
// from the CC0 takes in sources.mjs (`z*` keys), levelled by build.mjs to the same -14 LUFS
// target the synth bakes held (measured.json), each cut measured before it was written
// (onset, loudest segment, duration against the synth predecessor). The synth catalogue
// (client/src/audio/synth/zombies.js) stays as every recorded id's fallback. Ids with no
// recorded entry here bake synth exactly as before (cryo, grave_warn, boss_slam(_warn),
// hydra_hit, claw, zhit, zkill, nuke_siren and the amb:graveyard bed), and two families are
// PARTIAL, stated per id below: bloater variant 3 and phantom variant 3 keep the synth
// render (no third take cleared measurement). Variant counts never change: buildCatalogue
// and SAMPLE_FILES stay in step.
import { ambienceSounds } from '../../client/src/audio/synth/ambience.js';
import { zombieSounds } from '../../client/src/audio/synth/zombies.js';
import { resample, SR } from './lib.mjs';
import { biquad, grains, makeRng, normalize, rr, sweepSine } from '../../client/src/audio/synth/dsp.js';

const bed = ambienceSounds().find((cue) => cue.id === 'amb:graveyard');

/**
 * A slice of `x` starting `startS` seconds in, exactly `lenS` long: past the end of the take
 * it is zero-padded (the recipes.mjs foley pattern, `x[start + i] || 0`), never truncated, so
 * a cut keeps its requested length even when its take runs out. In-bounds cuts are unaffected.
 */
function slice(x, h, startS, lenS) {
  const s = Math.max(0, h.sec(startS));
  const n = h.sec(lenS);
  if (s + n <= x.length) return x.slice(s, s + n);
  const y = new Float32Array(n);
  y.set(x.subarray(s));
  return y;
}

/**
 * The loudest 20 ms in `[from, to]` put `ahead` seconds into a `lenS` cut, faded in over the
 * lead and out over the tail: one recorded event, aligned where the synth put its peak.
 */
function loudSlice(h, key, [from, to], ahead, lenS, fadeOutS = 0.12) {
  const x = h.mono(key);
  const pk = h.loudestAt(x, from, to);
  const y = slice(x, h, pk / SR - ahead, lenS);
  h.fadeIn(y, Math.min(0.03, ahead * 0.5));
  if (fadeOutS) h.fadeOut(y, fadeOutS);
  return h.norm(y);
}
function loudCut(h, key, win, ahead, lenS, fadeOutS) {
  return [h.endOnZero(loudSlice(h, key, win, ahead, lenS, fadeOutS))];
}

/** From just before the first onset in `[from, to]`, `lenS` long: a take that is one event whole. */
function onsetSlice(h, key, [from, to], lenS, fadeOutS = 0.12) {
  const x = h.mono(key);
  const on = h.onset(x, from, to);
  const y = slice(x, h, on / SR - 0.008, lenS);
  if (fadeOutS) h.fadeOut(y, fadeOutS);
  return h.norm(y);
}
function onsetCut(h, key, win, lenS, fadeOutS) {
  return [h.endOnZero(onsetSlice(h, key, win, lenS, fadeOutS))];
}

/** The synth render of a variant, resampled to the pipeline rate: the partial families' kept third take. */
function synthCut(cue, v, h) {
  const rendered = cue.render(v);
  return rendered.channels.map((samples) => h.endOnZero(resample(samples, rendered.sampleRate / SR)));
}

/**
 * Undertaker's retained synth layers (zombies.js undertaker): dragging chain ticks over a sub
 * sweep. The seed and every constant are the synth's own, restored verbatim (0x0dd0 + v*7919,
 * grains(n, rnd, 9, 0.5, 0.0012, SR, 1.2, 0.05), bp rr(2600, 3400) Q2.5, sweepSine 40->34 tau
 * 0.8) — but the draws differ: the synth's growl(rnd, ...) runs first and pre-consumes rnd,
 * so its grains()/bp draws land elsewhere; here the recorded growl replaces it, the layers
 * start on a fresh rnd, and no draws are pre-consumed.
 */
function undertakerLayers(n, v, h) {
  const rnd = makeRng(0x0dd0 + v * 7919);
  const ticks = grains(n, rnd, 9, 0.5, 0.0012, SR, 1.2, 0.05);
  biquad(ticks, 'bp', rr(rnd, 2600, 3400), 2.5);
  normalize(ticks, 1);
  return { ticks, sub: sweepSine(n, 40, 34, 0.8, SR) };
}

// Recorded cuts per covered id. Windows are the measured loud segments/onsets of each take
// (evidence in the lane report); lengths hold the synth predecessor's duration.
const RECORDED = {
  // Shambler (synth 1.77-1.83 s files, peaks 0.72-1.11 s): each take is one growl whole.
  // Variant 3's take is 1.0 s only: its 0.98 s cut runs past the take's end and slice() pads
  // the tail with silence (the fade out sits over the pad), so it reads shorter, honestly.
  'zmb:shambler': {
    sources: ['zShamblerGrowl5', 'zShamblerGrowlEzcah', 'zShamblerGroan'],
    build(v, h) {
      const [key, lenS] = [['zShamblerGrowl5', 1.85], ['zShamblerGrowlEzcah', 1.85], ['zShamblerGroan', 0.98]][v];
      return onsetCut(h, key, [0, 0.6], lenS, 0.15);
    },
  },
  // Sprinter (synth 0.73-0.93 s, peaks 0.31-0.42 s): the loudest screech segment of each take.
  // The loudest-20ms window sits `ahead` 0.12 s in, but each screech's sample peak lands later
  // (~0.09-0.20 s in the measured cuts): the attack reads ~0.2 s earlier than the synth peak.
  // Listening-gated, like every recorded character call here.
  'zmb:sprinter': {
    sources: ['zSprinterScreechGoose', 'zSprinterScreechKhrinx', 'zSprinterScreechAllen'],
    build(v, h) {
      const [key, win] = [['zSprinterScreechGoose', [4.0, 4.8]], ['zSprinterScreechKhrinx', [2.7, 3.4]], ['zSprinterScreechAllen', [0.35, 0.65]]][v];
      return loudCut(h, key, win, 0.12, 0.9, 0.08);
    },
  },
  // Bloater (synth 1.9 s files, peaks 0.77-0.95 s): variant 1 the loudest of the alien growl;
  // variant 2 one isolated growl (1.55-2.55 s) sliced from the 51 s hunt, cut before the next
  // event at 3.35 s; variant 3 KEEPS THE SYNTH (no third take cleared measurement).
  'zmb:bloater': {
    sources: ['zBloaterAlienGrowl', 'zBloaterHunt'],
    build(v, h, cue) {
      if (v === 2) return synthCut(cue, v, h);
      return v === 0 ? loudCut(h, 'zBloaterAlienGrowl', [1.2, 1.8], 0.85, 1.95, 0.18)
        : onsetCut(h, 'zBloaterHunt', [1.4, 1.75], 1.7, 0.1);
    },
  },
  // Phantom (synth 1.76-1.99 s, swelling in): variants 1-2 the measured whispers (flatness
  // 0.66/0.53, breathy; LISTENING-GATED for intelligibility). Variant 3 KEEPS THE SYNTH:
  // Ghost Whispers measured speech-like (flatness 0.155, speech-band energy 0.992), so it
  // stays out until a listen clears it.
  'zmb:phantom': {
    sources: ['zPhantomWhisper2', 'zPhantomWhisper5'],
    build(v, h, cue) {
      if (v === 2) return synthCut(cue, v, h);
      return v === 0 ? loudCut(h, 'zPhantomWhisper2', [1.7, 2.3], 0.7, 1.9, 0.08)
        : loudCut(h, 'zPhantomWhisper5', [1.2, 1.9], 0.55, 1.85, 0.08);
    },
  },
  // Screamer inhale (synth 1.03-1.27 s, cut at the top): slice 3 of the pack (the 6.25 s
  // event), variants 2-3 the same slice tape-shifted a hair (the gun siblings' pattern).
  'zmb:screamer': {
    sources: ['zScreamerInhalePack'],
    build(v, h) {
      const x = h.mono('zScreamerInhalePack');
      const on = h.onset(x, 6.05, 6.7);
      let y = slice(x, h, on / SR - 0.01, 1.15);
      h.fadeOut(y, 0.05);
      y = h.norm(y);
      if (v > 0) y = h.resample(y, [1, 1.045, 0.955][v]);
      return [h.endOnZero(y)];
    },
  },
  // Screamer sonic (synth 0.56 s, peak at 16 ms): the loudest scream segment of the take.
  'zmb:screamer_sonic': {
    sources: ['zScreamerMonsterScream'],
    build(v, h) {
      return loudCut(h, 'zScreamerMonsterScream', [1.3, 1.9], 0.02, 0.56, 0.05);
    },
  },
  // Undertaker (synth 2.1-2.33 s): three measured segments of the one deep growl (loudest
  // windows at 0.67/1.70/2.51 s in one continuous 0.25-3.0 s growl), each under the retained
  // synth chain ticks and sub sweep. Mix rebalanced from the synth's 0.4/0.55 to ticks 1.1 / sub
  // 0.45 over a 110 Hz high-passed growl: the recorded growl is sub-heavy (10.3 dB lost through a
  // 200 Hz high-pass — a laptop speaker would lose the cue, tests/audio-samples hp200 pin), so the
  // ticks carry more of the shipped level and the rumble the laptop cannot play is thinned out.
  'zmb:undertaker': {
    sources: ['zUndertakerDeepGrowl'],
    build(v, h) {
      const win = [[1.4, 2.0], [0.4, 0.95], [2.25, 2.8]][v];
      const y = loudSlice(h, 'zUndertakerDeepGrowl', win, 0.35, 2.25, 0.2);
      biquad(y, 'hp', 110, 0.7); // the take's sub rumble is what a laptop loses anyway; thinning it lets the ticks carry the cue there
      const { ticks, sub } = undertakerLayers(y.length, v, h);
      return [h.endOnZero(h.mix(h.mix(y, ticks, 1.1), sub, 0.45))];
    },
  },
  // Wave bell (synth 3.21 s): variant 1 the sorana bells' first ring, variant 2 the ship
  // bell already sourced (shipBell), each cut whole with its decay.
  'zmb:wave_bell': {
    sources: ['zWaveBellSorana', 'shipBell'],
    build(v, h) {
      return v === 0 ? onsetCut(h, 'zWaveBellSorana', [0.9, 1.4], 3.2, 0.25)
        : onsetCut(h, 'shipBell', [0, 0.4], 3.2, 0.25);
    },
  },
  // Boss thunder (synth 2.0 s): about 2 s at the crack (loudest window 0.89 s).
  'zmb:boss_thunder': {
    sources: ['zBossThunderStrike'],
    build(v, h) {
      return loudCut(h, 'zBossThunderStrike', [0.45, 1.15], 0.18, 2.05, 0.25);
    },
  },
  // Nuke blast (synth 2.81 s with its tinnitus ring): the explosion whole under the retained
  // synth ring (4200->4100 Hz sweep at 0.05 s, gain 0.14, as zombies.js mixes it). Deliberate
  // divergence: h.mix GROWS the dst by the 0.05 s offset, so the ring tail runs 50 ms past
  // the synth's 2.8 s truncation (mixInto clips at dst.length) — 2.85 s out, pinned in
  // tests/audio-zombies.test.js's expectLen.
  'zmb:nuke_blast': {
    sources: ['zNukeBoom'],
    build(v, h) {
      const y = onsetSlice(h, 'zNukeBoom', [0, 0.3], 2.8, 0.2);
      const ring = sweepSine(y.length, 4200, 4100, 1.2, SR);
      return [h.endOnZero(h.mix(y, ring, 0.14, 0.05))];
    },
  },
};

export const GRAVEYARD_RECIPES = [...zombieSounds(), bed].map((cue) => {
  const loop = cue === bed;
  const rec = loop ? undefined : RECORDED[cue.id];
  return {
    id: cue.id,
    file: cue.id.replace(':', '-').replaceAll('_', '-'),
    group: 'graveyard',
    sources: rec ? rec.sources : [],
    variants: cue.variants,
    channels: loop ? 2 : 1,
    rate: loop ? { webm: 48, mp3: 64 } : { webm: 32, mp3: 48 },
    lufs: loop ? -22 : -14,
    ...(loop ? { level: 'mean', loopPad: 0.12 } : { maxLimit: 3 }),
    build(v, h) {
      if (rec) return rec.build(v, h, cue);
      const rendered = cue.render(v);
      return rendered.channels.map((samples) => {
        const clip = resample(samples, rendered.sampleRate / SR);
        return loop ? clip : h.endOnZero(clip);
      });
    },
  };
});
