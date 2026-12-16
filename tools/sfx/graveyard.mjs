// Bake the Graveyard designs into samples; matches never load or run the synth.
import { ambienceSounds } from '../../client/src/audio/synth/ambience.js';
import { zombieSounds } from '../../client/src/audio/synth/zombies.js';
import { resample, SR } from './lib.mjs';

const bed = ambienceSounds().find((cue) => cue.id === 'amb:graveyard');

export const GRAVEYARD_RECIPES = [...zombieSounds(), bed].map((cue) => {
  const loop = cue === bed;
  return {
    id: cue.id,
    file: cue.id.replace(':', '-').replaceAll('_', '-'),
    group: 'graveyard',
    sources: [],
    variants: cue.variants,
    channels: loop ? 2 : 1,
    rate: loop ? { webm: 48, mp3: 64 } : { webm: 32, mp3: 48 },
    lufs: loop ? -22 : -14,
    ...(loop ? { level: 'mean', loopPad: 0.12 } : { maxLimit: 3 }),
    build(variant, h) {
      const rendered = cue.render(variant);
      return rendered.channels.map((samples) => {
        const clip = resample(samples, rendered.sampleRate / SR);
        return loop ? clip : h.endOnZero(clip);
      });
    },
  };
});
