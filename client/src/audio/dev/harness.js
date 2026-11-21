// Dev only: exposes offline renders of the audio engine to a driver script
// (client/src/audio/dev/render.mjs) as window.__audio.
//
//   __audio.sound(id, { distance, indoor, dry })   one sound as the game plays it
//   __audio.scene(name, { indoor })                a named scene of offline.js
//   __audio.timeline(events, { seconds, bed })     a clip's own events (tools/fpclip.mjs events.json): the
//                                                  local shots, their casings, hit markers and kill confirms
// Both resolve to { sampleRate, channels, frames, peak, rms, voices, b64 } where
// b64 is the interleaved 32-bit float PCM and voices what the voice allocator
// did (requested, started, dropped, stolen, peak in use).

import { createBank } from '../bank.js';
import { renderSound, renderScene, renderOffline } from '../offline.js';
import { WEAPONS } from '../../../../shared/weapons.js';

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
  async timeline(events, o = {}) {
    const rec = (id) => bank.get(id);
    return pack(await renderOffline({ bank, seconds: o.seconds || 4, bed: o.bed, script: ({ player, at }) => {
      let lastShell = -1;
      for (const e of events) {
        if (e.kind === 'shot') {
          const def = WEAPONS[e.weapon];
          at(e.t, (delay) => player.shotLocal(e.weapon, delay));
          // The casing lands about half a second later, to the right, on hard ground (not every one of a fast burst is heard apart).
          if (def && def.shell !== 'none' && e.t - lastShell >= 0.2) {
            lastShell = e.t;
            at(e.t, (delay) => player.at(rec(`shell:${def.shell}:hard`), 0.5, 0.07, 0.3, 0.8, 1, delay + 0.45));
          }
        } else if (e.kind === 'hit') {
          // As audio/wiring.js plays HIT_DEALT.
          at(e.t, (delay) => {
            if (e.kill) {
              if (e.headshot) player.flat(rec('hit:head'), 0.8, 1, delay);
              player.flat(rec('hit:kill'), 1, 1, delay + (e.headshot ? 0.03 : 0));
            } else player.flat(rec(e.headshot ? 'hit:head' : 'hit:marker'), 1, 1, delay);
          });
        }
      }
    } }));
  },
};
log.textContent = `ready: ${bank.ids().length} sound ids\nwindow.__audio.sound(id, { distance, indoor, dry }) / .scene(name)`;
