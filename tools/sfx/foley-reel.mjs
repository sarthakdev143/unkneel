// The before/after reel of the recorded foley (rec-foley): for each group (a reload per weapon class,
// footsteps on four surfaces walking then running, a jump and its landing, a draw and aiming, a frag's
// pin and throw), the synthesised sounds the game played until now, then the recorded ones it ships,
// each on the timeline and at the gains the wiring plays them (category level x cue gain, wiring.js
// and mix.js), with a title card. Rendered offline in Node: the "before" from the synth catalogue,
// the "after" from the shipped Opus files decoded by ffmpeg.
//
//   node tools/sfx/foley-reel.mjs --out <dir> [--video <file.mp4>] [--font <ttf>] [--seconds <n>: a short test clip]
//
// Writes <dir>/reel.wav and <dir>/reel.json (the segments); with --video, a 1280x720 H.264 clip with
// the titles burnt in (ffmpeg drawtext; needs a TrueType font).

import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildCatalogue } from '../../client/src/audio/synth/catalogue.js';
import { SAMPLE_FILES } from '../../client/src/audio/sampleFiles.js';
import { CATEGORY, STEP_KIND, reloadTimeline } from '../../client/src/audio/mix.js';
import { WEAPONS } from '../../shared/weapons.js';
import { MOVE } from '../../shared/constants.js';
import { SR, decode, writeWav } from './lib.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = process.argv.slice(2);
const opt = (n, d = null) => {
  const i = args.indexOf(n);
  return i >= 0 ? args[i + 1] : d;
};
const OUT = opt('--out');
if (!OUT) {
  console.error('usage: node tools/sfx/foley-reel.mjs --out <dir> [--video <file.mp4>] [--font <ttf>]');
  process.exit(2);
}
mkdirSync(OUT, { recursive: true });

const catalogue = new Map(buildCatalogue().map((e) => [e.id, e]));
const synthCache = new Map();
const fileCache = new Map();
/** The synthesised variant `v` of `id` (mono). */
function synth(id, v) {
  const e = catalogue.get(id);
  const k = `${id}/${v % e.variants}`;
  if (!synthCache.has(k)) {
    const r = e.render(v % e.variants);
    const m = new Float32Array(r.channels[0].length);
    for (const c of r.channels) for (let i = 0; i < m.length; i++) m[i] += c[i] / r.channels.length;
    synthCache.set(k, r.sampleRate === SR ? m : resampleTo(m, r.sampleRate));
  }
  return synthCache.get(k);
}
function resampleTo(x, from) {
  const n = Math.floor((x.length * SR) / from);
  const y = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const p = (i * from) / SR;
    const k = Math.floor(p);
    y[i] = (x[k] || 0) + ((x[k + 1] || 0) - (x[k] || 0)) * (p - k);
  }
  return y;
}
/** The shipped recording, variant `v` of `id`, decoded from its Opus file. */
function recorded(id, v) {
  const e = SAMPLE_FILES[id];
  if (!e) throw new Error(`${id} has no recording`);
  const f = e.files[v % e.files.length];
  if (!fileCache.has(f)) fileCache.set(f, decode(join(ROOT, 'client', 'public', 'audio', `${f}.webm`), 1)[0]);
  return fileCache.get(f);
}

/** The category level of an id (its catalogue entry's mix category). */
const level = (id) => (CATEGORY[catalogue.get(id).cat] || CATEGORY.foley).gain;

/** @typedef {{t: number, id: string, gain?: number, rate?: number, v?: number}} Cue */

/** A weapon's reload as the wiring plays it, local and flat: every cue at its time and gain. */
function reload(weaponId, empty, shells = 0) {
  return reloadTimeline(WEAPONS[weaponId], empty, shells).map((c) => ({ t: c.t, id: c.id, gain: c.gain }));
}

/** Steps on `surface`: walking (its stride over the walk speed), then running, an enemy's 3 m away. */
function steps(surface) {
  const walk = MOVE.STRIDE_WALK / MOVE.WALK_SPEED;
  const run = MOVE.STRIDE_SPRINT / MOVE.SPRINT_SPEED;
  const out = [];
  let t = 0;
  for (let i = 0; i < 3; i++, t += walk) out.push({ t, id: `step:${surface}`, gain: STEP_KIND.walk.gain, rate: STEP_KIND.walk.rate, v: i });
  t += 0.15;
  for (let i = 0; i < 4; i++, t += run) out.push({ t, id: `step:${surface}`, gain: STEP_KIND.sprint.gain, rate: STEP_KIND.sprint.rate, v: 3 + i });
  return out;
}

/** Drop a time window out of a cue list (dead air in a long reload), shifting what follows. */
const squeeze = (cues, from, by) => cues.map((c) => (c.t > from ? { ...c, t: c.t - by } : c));

const GROUPS = [
  { title: 'Rifle reload (KR-7, empty)', cues: reload('kr7', true) },
  { title: 'SMG reload (Vesper, empty)', cues: reload('vesper', true) },
  { title: 'Bolt rifle reload (Longbow, empty)', cues: squeeze(reload('longbow', true), 1.0, 0.6) },
  { title: 'Machine gun reload (Bulwark; the waits shortened)', cues: squeeze(reload('bulwark', false), 1.3, 1.6) },
  { title: 'Shotgun: three shells, then the pump (Hammer)', cues: squeeze(reload('hammer', true, 3), 0, 0.7).filter((c) => c.t >= 0), note: 'Both on the pump timing of this branch (the slam on the view\'s rack).' },
  { title: 'Footsteps on concrete: walk, then run', cues: steps('concrete'), note: 'An enemy 3 m away. The recorded steps sit lower on purpose: the synthesised ones were louder than a pistol shot.' },
  { title: 'Footsteps on metal: walk, then run', cues: steps('metal'), note: 'An enemy 3 m away. The recorded steps sit lower on purpose: the synthesised ones were louder than a pistol shot.' },
  { title: 'Footsteps on wood: walk, then run', cues: steps('wood'), note: 'An enemy 3 m away. The recorded steps sit lower on purpose: the synthesised ones were louder than a pistol shot.' },
  { title: 'Footsteps on gravel: walk, then run', cues: steps('gravel'), note: 'An enemy 3 m away. The recorded steps sit lower on purpose: the synthesised ones were louder than a pistol shot.' },
  {
    title: 'Jump and landing (concrete)',
    cues: [{ t: 0, id: 'jump', gain: 0.5 }, { t: 0.55, id: 'land:concrete', gain: 0.72 * 0.5 }],
  },
  {
    title: 'Draw the rifle, aim in, aim out',
    cues: [{ t: 0, id: 'draw:rifle' }, { t: 0.7, id: 'ads:in' }, { t: 1.4, id: 'ads:out' }],
  },
  { title: 'Frag: the pin, then the throw', cues: [{ t: 0, id: 'pin_pull' }, { t: 0.75, id: 'throw' }] },
];

const CARD = 0.6;
const GAP = 0.35;
const TAIL = 0.35;
const segs = [];
const parts = [];
let t = 0.3;
for (const g of GROUPS) {
  const card = t;
  t += CARD;
  const span = Math.max(...g.cues.map((c) => c.t)) + 0.55;
  for (const [kind, get] of [['before', synth], ['after', recorded]]) {
    segs.push({ title: g.title, note: g.note || '', kind, from: t, to: t + span, card });
    const seen = {};
    for (const c of g.cues) {
      const v = c.v ?? (seen[c.id] = (seen[c.id] ?? -1) + 1);
      parts.push({ at: t + c.t, x: get(c.id, v), gain: (c.gain ?? 1) * level(c.id), rate: c.rate ?? 1 });
    }
    t += span + GAP;
  }
  t += TAIL - GAP;
}
const out = new Float32Array(Math.ceil((t + 0.5) * SR));
for (const p of parts) {
  const o = Math.round(p.at * SR);
  const n = Math.floor(p.x.length / p.rate);
  for (let i = 0; i < n && o + i < out.length; i++) {
    const q = i * p.rate;
    const k = Math.floor(q);
    out[o + i] += ((p.x[k] || 0) + ((p.x[k + 1] || 0) - (p.x[k] || 0)) * (q - k)) * p.gain;
  }
}
// one master gain for the whole reel (the before and the after keep their levels against each other)
let peak = 0;
for (const v of out) peak = Math.max(peak, Math.abs(v));
const master = 0.89 / peak;
for (let i = 0; i < out.length; i++) out[i] *= master;
writeWav(join(OUT, 'reel.wav'), [out]);
writeFileSync(join(OUT, 'reel.json'), JSON.stringify({ seconds: out.length / SR, masterDb: 20 * Math.log10(master), segments: segs }, null, 1));
console.log(`reel ${(out.length / SR).toFixed(1)} s, ${segs.length} segments, master ${(20 * Math.log10(master)).toFixed(1)} dB`);

const video = opt('--video');
if (video) {
  const font = (opt('--font') || 'C:/Windows/Fonts/arial.ttf').replace(/:/g, '\\:');
  // each text from a file of its own (drawtext textfile): no quoting of apostrophes, colons or commas
  let nText = 0;
  const esc = (s) => {
    const f = join(OUT, `text-${nText++}.txt`);
    writeFileSync(f, s);
    return `${f.replace(/\\/g, '/').replace(/:/g, '\\:')}`;
  };
  const draws = [
    `drawtext=fontfile='${font}':textfile='${esc('UNKNEEL  -  weapon handling and movement foley')}':x=60:y=40:fontsize=26:fontcolor=0x8a9099`,
  ];
  const titles = new Map();
  for (const s of segs) titles.set(s.title, { from: s.card, to: Math.max(titles.get(s.title)?.to ?? 0, s.to), note: s.note });
  for (const [title, w] of titles) {
    draws.push(`drawtext=fontfile='${font}':textfile='${esc(title)}':x=60:y=200:fontsize=48:fontcolor=white:enable='between(t,${w.from.toFixed(2)},${(w.to + 0.3).toFixed(2)})'`);
    if (w.note) draws.push(`drawtext=fontfile='${font}':textfile='${esc(w.note)}':x=60:y=360:fontsize=22:fontcolor=0x8a9099:enable='between(t,${w.from.toFixed(2)},${(w.to + 0.3).toFixed(2)})'`);
  }
  for (const s of segs) {
    const label = s.kind === 'before' ? 'BEFORE  -  synthesised (what the game played)' : 'AFTER  -  recorded (CC0 recordings, this branch)';
    const color = s.kind === 'before' ? '0xc98b6b' : '0x7fd1a8';
    draws.push(`drawtext=fontfile='${font}':textfile='${esc(label)}':x=60:y=290:fontsize=34:fontcolor=${color}:enable='between(t,${s.from.toFixed(2)},${s.to.toFixed(2)})'`);
  }
  const dur = (out.length / SR).toFixed(2);
  const filter = `[1:a]asplit=2[a0][a1];[a1]showwaves=s=1160x220:mode=cline:colors=0x9fb3c8:scale=sqrt[w];[0:v][w]overlay=60:420,${draws.join(',')}[v]`;
  const r = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=0x0d1117:s=1280x720:r=30:d=${dur}`, '-i', join(OUT, 'reel.wav'),
    '-filter_complex', filter, '-map', '[v]', '-map', '[a0]', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '192k', '-shortest', ...(opt('--seconds') ? ['-t', opt('--seconds')] : []), video]);
  if (r.status !== 0) {
    console.error(String(r.stderr));
    process.exit(1);
  }
  console.log('video', video);
}
