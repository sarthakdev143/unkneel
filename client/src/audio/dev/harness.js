// Dev only: exposes offline renders of the audio engine to a driver script
// (client/src/audio/dev/render.mjs) as window.__audio.
//
//   __audio.sound(id, { distance, indoor, dry })   one sound as the game plays it
//   __audio.scene(name, { indoor })                a named scene of offline.js
//   __audio.reel(name, { recorded })               a scene of the rec-world reel (dev/reel.js): today's sounds
//                                                  (recorded files but the world's) or every recorded file
// Both resolve to { sampleRate, channels, frames, peak, rms, voices, b64 } where
// b64 is the interleaved 32-bit float PCM and voices what the voice allocator
// did (requested, started, dropped, stolen, peak in use).

import { createBank } from '../bank.js';
import { renderSound, renderScene, renderOffline } from '../offline.js';
import { SAMPLE_FILES } from '../sampleFiles.js';
import { RECORDED_ONLY } from '../recordedOnly.js';
import { createSamples } from '../samples.js';
import { REEL_SCENES } from './reel.js';

const log = document.getElementById('log');
const bank = createBank({ useWorker: false });

function pack(r) {
  const nch = r.channels.length;
  const frames = r.channels[0].length;
  const inter = new Float32Array(frames * nch);
  let peak = 0;
  let sq = 0;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < nch; c++) {
      const v = r.channels[c][i];
      inter[i * nch + c] = v;
      const a = Math.abs(v);
      if (a > peak) peak = a;
      sq += v * v;
    }
  }
  const bytes = new Uint8Array(inter.buffer);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return { sampleRate: r.sampleRate, channels: nch, frames, peak, rms: Math.sqrt(sq / Math.max(1, frames * nch)), voices: r.voices || null, b64: btoa(bin) };
}

/** A bank with the recorded files installed: every one, or all but the world's (today's live sounds). */
async function recordedBank(withWorld) {
  const ids = Object.keys(SAMPLE_FILES).filter((id) => withWorld || !RECORDED_ONLY.has(id));
  const bank = createBank({ useWorker: false, deferred: ids });
  const ac = new OfflineAudioContext(2, 4800, 48000);
  const samples = createSamples({ ac, bank, base: '/audio/', canPlayType: (t) => new Audio().canPlayType(t) });
  await samples.load(ids);
  const st = samples.stats();
  if (st.failed) throw new Error(`recorded files: ${st.failed} failed`);
  return bank;
}
const banks = {};

window.__audio = {
  ready: true,
  ids: bank.ids(),
  async sound(id, o = {}) {
    const r = o.dry ? bank.renderData(id, o.variant || 0) : await renderSound(bank, id, o);
    return pack(r);
  },
  async scene(name, o = {}) {
    return pack(await renderScene(bank, name, o));
  },
  async reel(name, o = {}) {
    const key = o.recorded ? 'recorded' : 'today';
    banks[key] = banks[key] || (await recordedBank(!!o.recorded));
    const sc = REEL_SCENES[name];
    if (!sc) throw new Error(`unknown reel scene ${name}`);
    return pack(await renderOffline({ bank: banks[key], seconds: sc.seconds, beds: sc.beds, script: sc.script, seed: 7 }));
  },
  reelScenes: Object.keys(REEL_SCENES),
};
log.textContent = `ready: ${bank.ids().length} sound ids\nwindow.__audio.sound(id, { distance, indoor, dry }) / .scene(name)`;
