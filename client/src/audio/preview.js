// Viewer preview for the `audio` kind (CONTRACT 11.3): renders the sound the
// way the game plays it (through the real engine graph, offline), then draws
// its waveform and spectrogram with the numbers that matter. Click the image
// to hear it.
//
//   ?asset=audio:<id>            e.g. audio:shot:kr7, audio:explosion:frag, audio:step:gravel
//   ?asset=audio:shot:kr7@80     the same shot heard from 80 m (distant report)
//   &indoor=1                    listener under a roof (interior tail and reverb)
//   &dry=1                       the raw recipe output, bypassing the engine graph

import { createRecipeBank as createBank } from './synth/recipes.js';
import { renderSound } from './offline.js';
import { describe, spectrogram, toMono } from './synth/analysis.js';
import { soundIds } from './synth/catalogue.js';

const W = 1120;
const H = 640;
const PAD = 56;
const WAVE_H = 150;
const SPEC_TOP = 250;
const SPEC_H = 330;
const F_LO = 40;
const F_HI = 22000;

/** Dark-to-amber heat ramp matching the UI tokens (background #0b0d0f, accent #e8a33d). */
function heat(v) {
  const t = v < 0 ? 0 : v > 1 ? 1 : v;
  const r = Math.round(11 + (t < 0.5 ? 150 * (t * 2) : 150 + 82 * ((t - 0.5) * 2)));
  const g = Math.round(13 + (t < 0.5 ? 40 * (t * 2) : 40 + 170 * ((t - 0.5) * 2)));
  const b = Math.round(15 + (t < 0.35 ? 70 * (t / 0.35) : 70 - 40 * ((t - 0.35) / 0.65)));
  return [r, g, b];
}

function drawGrid(g, seconds) {
  g.strokeStyle = 'rgba(230,232,234,0.10)';
  g.fillStyle = '#9aa1a7';
  g.font = '400 12px "Archivo", sans-serif';
  g.lineWidth = 1;
  const step = seconds > 8 ? 2 : seconds > 3 ? 0.5 : seconds > 1.2 ? 0.25 : seconds > 0.5 ? 0.1 : 0.05;
  for (let t = 0; t <= seconds + 1e-6; t += step) {
    const x = Math.round(PAD + ((W - 2 * PAD) * t) / seconds) + 0.5;
    g.beginPath();
    g.moveTo(x, 78);
    g.lineTo(x, SPEC_TOP + SPEC_H);
    g.stroke();
    g.fillText(`${t.toFixed(step === 0.25 || step < 0.1 ? 2 : step < 1 ? 1 : 0)} s`, x - 12, SPEC_TOP + SPEC_H + 18);
  }
  for (const f of [100, 500, 1000, 2000, 4000, 8000, 16000]) {
    const y = Math.round(SPEC_TOP + SPEC_H * (1 - Math.log(f / F_LO) / Math.log(F_HI / F_LO))) + 0.5;
    g.beginPath();
    g.moveTo(PAD, y);
    g.lineTo(W - PAD, y);
    g.stroke();
    g.fillText(f >= 1000 ? `${f / 1000} k` : `${f}`, 14, y + 4);
  }
}

function drawWave(g, x, top, colour) {
  const mid = top + WAVE_H / 2;
  const cols = W - 2 * PAD;
  g.fillStyle = colour;
  for (let c = 0; c < cols; c++) {
    const a = Math.floor((c * x.length) / cols);
    const b = Math.max(a + 1, Math.floor(((c + 1) * x.length) / cols));
    let lo = 0;
    let hi = 0;
    for (let i = a; i < b; i++) {
      if (x[i] < lo) lo = x[i];
      if (x[i] > hi) hi = x[i];
    }
    g.fillRect(PAD + c, mid - hi * (WAVE_H / 2), 1, Math.max(1, (hi - lo) * (WAVE_H / 2)));
  }
  g.strokeStyle = 'rgba(230,232,234,0.25)';
  g.strokeRect(PAD + 0.5, top + 0.5, cols, WAVE_H);
}

function drawSpectrogram(g, x, sr) {
  const cols = W - 2 * PAD;
  const size = x.length < sr * 0.4 ? 512 : 1024;
  const hop = Math.max(16, Math.floor(x.length / cols));
  const sg = spectrogram(x, { size, hop });
  const img = g.createImageData(cols, SPEC_H);
  const binHz = sr / size;
  for (let c = 0; c < cols; c++) {
    const frame = sg.frames[Math.min(sg.frames.length - 1, Math.floor((c * sg.frames.length) / cols))];
    for (let r = 0; r < SPEC_H; r++) {
      const f0 = F_LO * Math.pow(F_HI / F_LO, 1 - (r + 1) / SPEC_H);
      const f1 = F_LO * Math.pow(F_HI / F_LO, 1 - r / SPEC_H);
      const b0 = Math.max(1, Math.floor(f0 / binHz));
      const b1 = Math.min(sg.bins - 1, Math.max(b0, Math.ceil(f1 / binHz)));
      let p = 0;
      for (let k = b0; k <= b1; k++) if (frame[k] > p) p = frame[k];
      const db = 10 * Math.log10(p + 1e-14);
      const [rr, gg, bb] = heat((db + 96) / 76);
      const o = (r * cols + c) * 4;
      img.data[o] = rr;
      img.data[o + 1] = gg;
      img.data[o + 2] = bb;
      img.data[o + 3] = 255;
    }
  }
  g.putImageData(img, PAD, SPEC_TOP);
  g.strokeStyle = 'rgba(230,232,234,0.25)';
  g.strokeRect(PAD + 0.5, SPEC_TOP + 0.5, cols, SPEC_H);
}

function parseId(raw) {
  const at = raw.lastIndexOf('@');
  if (at > 0 && Number.isFinite(Number(raw.slice(at + 1)))) return { id: raw.slice(0, at), distance: Number(raw.slice(at + 1)) };
  return { id: raw, distance: 0 };
}

export const previews = {
  audio: {
    list() {
      return soundIds();
    },
    /** @param {string} rawId @param {any} stage */
    async build(rawId, stage) {
      const { id, distance } = parseId(rawId);
      const indoor = stage.params?.get?.('indoor') === '1';
      const dry = stage.params?.get?.('dry') === '1';
      const bank = createBank();
      const rec = bank.get(id);
      if (!rec) throw new Error(`"${id}" is not a sound id (${bank.ids().length} registered; add &list=1 for the index)`);
      let out;
      let how = 'recipe output (dry)';
      if (!dry) {
        try {
          out = await renderSound(bank, id, { distance, indoor });
          how = `as heard: engine graph at default volumes${distance ? `, source ${distance} m ahead` : ''}${indoor ? ', listener indoors' : ', listener outdoors'}`;
        } catch {
          out = null;
        }
      }
      if (!out) out = bank.renderData(id, 0);
      const mono = toMono(out);
      const d = describe(mono, out.sampleRate);
      const seconds = mono.length / out.sampleRate;

      const canvas = document.createElement('canvas');
      canvas.width = W;
      canvas.height = H;
      canvas.title = 'Click to play';
      canvas.style.cssText = 'position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:min(92vw,1120px);background:#0b0d0f;border:1px solid rgba(230,232,234,0.14);cursor:pointer;pointer-events:auto;';
      stage.overlay.append(canvas);
      const g = canvas.getContext('2d');
      g.fillStyle = '#0b0d0f';
      g.fillRect(0, 0, W, H);
      g.fillStyle = '#e6e8ea';
      g.font = '600 extra-condensed 24px "Archivo", sans-serif';
      g.fillText(`AUDIO  ${rawId}`.toUpperCase(), PAD, 34);
      g.fillStyle = '#9aa1a7';
      g.font = '400 14px "Archivo", sans-serif';
      g.fillText(`${how}  ·  bus ${rec.cat.bus}  ·  category ${rec.catName}  ·  ${rec.variants} variant${rec.variants > 1 ? 's' : ''}`, PAD, 54);
      g.fillStyle = '#e8a33d';
      g.fillText(
        `${seconds.toFixed(2)} s   peak ${d.peakDb.toFixed(1)} dBFS   rms ${d.rmsDb.toFixed(1)} dB   attack ${d.attackMs.toFixed(1)} ms   -20 dB after ${d.t20Ms.toFixed(0)} ms   centroid ${Math.round(d.centroidHz)} Hz   ` +
          `energy <120 Hz ${(d.share.sub * 100).toFixed(0)}%  120-500 ${(d.share.low * 100).toFixed(0)}%  0.5-2 k ${(d.share.mid * 100).toFixed(0)}%  2-8 k ${(d.share.high * 100).toFixed(0)}%  >8 k ${(d.share.air * 100).toFixed(0)}%`,
        PAD, 72,
      );
      drawGrid(g, seconds);
      drawWave(g, mono, 84, '#c9ced3');
      drawSpectrogram(g, mono, out.sampleRate);
      g.fillStyle = '#9aa1a7';
      g.font = '600 condensed 12px "Archivo", sans-serif';
      g.fillText('WAVEFORM', PAD + 6, 100);
      g.fillText('SPECTROGRAM  (LOG FREQUENCY, HZ)', PAD + 6, SPEC_TOP + 16);

      /** @type {AudioContext|null} */
      let live = null;
      canvas.addEventListener('click', () => {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        live = live || new AC();
        const buf = live.createBuffer(out.channels.length, out.channels[0].length, out.sampleRate);
        out.channels.forEach((c, i) => buf.copyToChannel(c, i));
        const src = live.createBufferSource();
        src.buffer = buf;
        src.connect(live.destination);
        src.start();
      });
      return {
        dispose() {
          canvas.remove();
          bank.dispose();
          if (live) live.close().catch(() => {});
        },
      };
    },
  },
};
