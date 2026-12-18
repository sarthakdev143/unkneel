#!/usr/bin/env node
// Bots' bodies in a live bot match on the real GPU: after every frame the page draws, every living
// soldier's pose (read back from its bones) goes through client/src/models/character/dev/poseCheck.js;
// when one is broken, the camera is put 3.4 m from that soldier at a player's height, the frame is
// drawn again in the same task and kept (front and side), so what the probe flags can be looked at.
// Also counts, per measure, the soldier-frames past their limits (the live rate, before / after a fix),
// and every --every ms keeps one plain spectator shot of a random bot.
//
//   node tools/pose-gpu.mjs --url=http://localhost:3131 --map=drydock [--bots=7] [--quality=low]
//        [--seconds=120] [--shots=24] [--every=10000] [--out=.shots/pose-gpu]
//
// The checker is bundled with esbuild into the page (window.PoseCheck).
import { parseFlags } from './lib/argv.mjs';
import { chromePath } from './lib/chrome.mjs';
import { chromium } from 'playwright-core';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { build } from 'esbuild';

const flags = parseFlags();
const BASE = String(flags.url || 'http://localhost:3131');
const MAP = String(flags.map || 'drydock');
const BOTS = Number(flags.bots || 7);
const QUALITY = String(flags.quality || 'low');
const SECONDS = Number(flags.seconds || 120);
const SHOTS = Number(flags.shots || 24);
const EVERY = Number(flags.every || 10000);
/** Clips: consecutive frames of one soldier whose torso is folded, twisted or gone, from a camera that holds still. */
const CLIPS = Number(flags.clips ?? 0);
const CLIP_FRAMES = Number(flags['clip-frames'] || 30);
const OUT = resolve(String(flags.out || `.shots/pose-gpu/${MAP}`));
mkdirSync(OUT, { recursive: true });

const bundle = await build({
  entryPoints: [resolve(import.meta.dirname, '../client/src/models/character/dev/poseCheck.js')],
  bundle: true,
  format: 'iife',
  globalName: 'PoseCheck',
  write: false,
});
// GPU/fixed-budget by design: hardcoded --use-angle=d3d11/--enable-gpu launch, 300 s ready wait and fixed 2 s settle, no --slow parse (no CI row).
const browser = await chromium.launch({
  executablePath: chromePath(process.env.CHROME_BIN || undefined),
  headless: true,
  args: ['--headless=new', '--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
const url = `${BASE}/?autoplay=1&botplay=1&map=${MAP}&bots=${BOTS}&mute=1&quality=${QUALITY}`;
console.log(url);
await page.goto(url);
await page.waitForFunction(() => window.__unkneel?.ready && window.__unkneel.ctx?.game?.getLocalId?.(), null, { timeout: 300000, polling: 500 });
await page.addScriptTag({ content: bundle.outputFiles[0].text });
await page.waitForTimeout(2000);
await page.evaluate(({ SHOTS, EVERY, CLIPS, CLIP_FRAMES }) => {
  const ctx = window.__unkneel.ctx;
  const engine = ctx.engine;
  const scene = engine.scene;
  const cam = engine.camera;
  const canvas = engine.renderer.domElement;
  const PC = window.PoseCheck;
  const MEASURES = ['nan', ...Object.keys(PC.LIMITS)];
  const zero = () => Object.fromEntries(MEASURES.map((k) => [k, 0]));
  const G = (window.__pg = { frames: 0, soldierFrames: 0, corpseFrames: 0, over: zero(), episodes: zero(), corpseOver: zero(), corpseEpisodes: zero(), shots: [], corpseShots: [], nanShots: [], nanUpper: 0, nanArmsOnly: 0, spectator: [], clips: [], clip: null, lastShot: 0, lastNanShot: 0, lastCorpseShot: 0, lastSpect: performance.now() });
  const state = new Map();
  const v = (x, y, z) => ({ x, y, z });
  const q4 = (x, y, z, w) => ({ x, y, z, w });
  const inv = { pos: null, q: null };
  /** The pose of a soldier group, from its bones, in its own frame (what poseCheck reads). */
  function poseOf(obj, mesh) {
    const bones = mesh.skeleton.bones;
    obj.updateMatrixWorld(true);
    const oq = obj.getWorldQuaternion(obj.quaternion.clone());
    const oqi = oq.clone().invert();
    const op = obj.getWorldPosition(obj.position.clone());
    const mp = [];
    const mq = [];
    const lq = [];
    const t = obj.position.clone();
    const r = obj.quaternion.clone();
    const s = obj.scale.clone();
    for (const b of bones) {
      b.matrixWorld.decompose(t, r, s);
      const p = t.clone().sub(op).applyQuaternion(oqi);
      const q = oqi.clone().multiply(r);
      mp.push(v(p.x, p.y, p.z));
      mq.push(q4(q.x, q.y, q.z, q.w));
      b.matrix.decompose(t, r, s);
      lq.push(q4(r.x, r.y, r.z, r.w));
    }
    return { mp, mq, lq, pelvis: mp[0] };
  }
  const living = () => {
    const out = [];
    const views = ctx.game.getRemotePlayers();
    scene.traverse((o) => {
      if (o.name !== 'soldier' || !o.visible || !o.parent) return;
      const mesh = o.children.find((c) => c.isSkinnedMesh);
      if (!mesh) return;
      let view = null;
      // A living soldier sits exactly on its view (setPose writes it every frame); a corpse next to
      // somebody (a knife kill, a body on a spawn) does not, and it turns into its fall.
      for (const w of views) {
        if (!w.alive || Math.abs(w.x - o.position.x) + Math.abs(w.y - o.position.y) + Math.abs(w.z - o.position.z) > 1e-3) continue;
        const dyaw = Math.atan2(Math.sin(w.yaw - o.rotation.y), Math.cos(w.yaw - o.rotation.y));
        if (Math.abs(dyaw) < 1e-3) view = w;
      }
      out.push({ o, mesh, view });
    });
    return out;
  };
  function shoot(o, label, angles) {
    const saved = { pos: cam.position.clone(), q: cam.quaternion.clone(), fov: cam.fov };
    const viewWas = engine.viewScene.visible;
    const shots = [];
    try {
      engine.viewScene.visible = false;
      const yaw = o.rotation.y;
      for (const a of angles) {
        // a: degrees around the soldier from its front.
        const ang = yaw + (a * Math.PI) / 180;
        const fx = -Math.sin(ang);
        const fz = -Math.cos(ang);
        cam.position.set(o.position.x + fx * 3.4, o.position.y + 1.35, o.position.z + fz * 3.4);
        cam.lookAt(o.position.x, o.position.y + 0.85, o.position.z);
        cam.fov = 50;
        cam.updateProjectionMatrix();
        cam.updateMatrixWorld(true);
        engine.render(0, ctx.debug.frame);
        shots.push(canvas.toDataURL('image/jpeg', 0.85));
      }
    } finally {
      cam.position.copy(saved.pos);
      cam.quaternion.copy(saved.q);
      cam.fov = saved.fov;
      cam.updateProjectionMatrix();
      cam.updateMatrixWorld(true);
      engine.viewScene.visible = viewWas;
      engine.render(0, ctx.debug.frame);
    }
    return shots;
  }
  const render = engine.render;
  let busy = false;
  engine.render = function (...args) {
    const r = render.apply(this, args);
    if (busy) return r;
    busy = true;
    try {
      G.frames++;
      const now = performance.now();
      // A clip in progress: the same camera, the soldier wherever it is now.
      const c = G.clip;
      if (c) {
        if (!c.o.parent || !c.o.visible || c.frames.length >= c.want) {
          G.clips.push(c);
          G.clip = null;
        } else {
          const saved = { pos: cam.position.clone(), q: cam.quaternion.clone(), fov: cam.fov };
          const viewWas = engine.viewScene.visible;
          try {
            engine.viewScene.visible = false;
            cam.position.set(c.cx, c.cy, c.cz);
            cam.lookAt(c.o.position.x, c.o.position.y + 0.9, c.o.position.z);
            cam.fov = 45;
            cam.updateProjectionMatrix();
            cam.updateMatrixWorld(true);
            engine.render(0, ctx.debug.frame);
            c.frames.push(canvas.toDataURL('image/jpeg', 0.85));
          } finally {
            cam.position.copy(saved.pos);
            cam.quaternion.copy(saved.q);
            cam.fov = saved.fov;
            cam.updateProjectionMatrix();
            cam.updateMatrixWorld(true);
            engine.viewScene.visible = viewWas;
            engine.render(0, ctx.debug.frame);
          }
        }
      }
      for (const { o, mesh, view } of living()) {
        const dead = !view;
        if (dead) G.corpseFrames++;
        else G.soldierFrames++;
        const pose = poseOf(o, mesh);
        // Per soldier object (a corpse is the soldier that was alive: its record carries over).
        let st = state.get(o);
        if (!st) state.set(o, (st = { prev: PC.createPrev(), over: new Set(), last: now }));
        const dt = Math.min(0.1, (now - st.last) / 1000) || 1 / 60;
        st.last = now;
        const rec = PC.measure(pose, PC.createRecord(), { prev: st.prev, dt, dead });
        // NaN bones are not drawn: everything above the hips (spine, head and all), or the arms and the gun.
        const fin = (q) => Number.isFinite(q.x + q.y + q.z + q.w);
        const nanUpper = !dead && pose.lq.slice(1, 6).some((q) => !fin(q));
        const nanArms = !dead && pose.lq.slice(6, 16).some((q) => !fin(q));
        if (nanUpper) G.nanUpper++;
        else if (nanArms) G.nanArmsOnly++;
        if ((nanUpper || nanArms) && G.nanShots.length < 4 && now - G.lastNanShot > 3000) {
          G.lastNanShot = now;
          G.nanShots.push({ id: view.id, upper: nanUpper, imgs: shoot(o, '', [0, 90]) });
        }
        const bad = PC.violations(rec);
        const names = new Set(bad.map((b) => b[0]));
        for (const k of names) {
          (dead ? G.corpseOver : G.over)[k]++;
          if (!st.over.has(k)) (dead ? G.corpseEpisodes : G.episodes)[k]++;
        }
        st.over = names;
        if (dead) {
          const bent = bad.filter(([k]) => k === 'kneeTwist' || k === 'elbowBend');
          if (bent.length && G.corpseShots.length < 8 && now - G.lastCorpseShot > 1500) {
            G.lastCorpseShot = now;
            G.corpseShots.push({ t: +(now / 1000).toFixed(2), bad: bent.map(([k, val, w]) => `${k}=${val.toFixed(2)}${w ? ` ${w}` : ''}`), imgs: shoot(o, '', [0, 90]) });
          }
          continue;
        }
        // A torso folded over, twisted round or gone: film it.
        if (!G.clip && G.clips.length < CLIPS && bad.some(([k]) => k === 'nan' || k === 'spineBend' || k === 'spineTwist')) {
          const ang = o.rotation.y + 0.6;
          G.clip = { id: view.id, o, want: CLIP_FRAMES, frames: [], why: bad.map(([k, val]) => `${k}=${val.toFixed(2)}`).join(', '), cx: o.position.x - Math.sin(ang) * 3.6, cy: o.position.y + 1.5, cz: o.position.z - Math.cos(ang) * 3.6 };
        }
        // A clearly broken body: keep a picture (not for the joint speed alone: a pop does not hold still).
        const shown = bad.filter(([k, val]) => k !== 'jump' && k !== 'armTorso' && (k !== 'legCross' || val > 0.25));
        if (shown.length && G.shots.length < SHOTS && now - G.lastShot > 1500) {
          G.lastShot = now;
          const imgs = shoot(o, '', [0, 90]);
          G.shots.push({ id: view.id, t: +(now / 1000).toFixed(2), bad: shown.map(([k, val, w]) => `${k}=${val.toFixed(2)}${w ? ` ${w}` : ''}`), flags: view.flags, imgs });
        }
      }
      if (now - G.lastSpect > EVERY && G.spectator.length < 12) {
        const list = living().filter((e) => e.view);
        if (list.length) {
          G.lastSpect = now;
          const pick = list[Math.floor(Math.random() * list.length)];
          G.spectator.push({ id: pick.view.id, t: +(now / 1000).toFixed(2), flags: pick.view.flags, imgs: shoot(pick.o, '', [0]) });
        }
      }
    } catch (err) {
      G.error = String(err && err.stack ? err.stack : err);
    }
    busy = false;
    return r;
  };
}, { SHOTS, EVERY, CLIPS, CLIP_FRAMES });
const t0 = Date.now();
while (Date.now() - t0 < SECONDS * 1000) {
  await page.waitForTimeout(5000);
  const g = await page.evaluate(() => ({ frames: window.__pg.frames, soldierFrames: window.__pg.soldierFrames, shots: window.__pg.shots.length, error: window.__pg.error }));
  if (g.error) {
    console.log('error', g.error);
    break;
  }
}
const g = await page.evaluate(() => {
  const G = window.__pg;
  return { frames: G.frames, soldierFrames: G.soldierFrames, corpseFrames: G.corpseFrames, over: G.over, episodes: G.episodes, corpseOver: G.corpseOver, corpseEpisodes: G.corpseEpisodes, shots: G.shots, corpseShots: G.corpseShots, nanShots: G.nanShots, nanUpper: G.nanUpper, nanArmsOnly: G.nanArmsOnly, spectator: G.spectator, clips: G.clip ? [...G.clips, G.clip] : G.clips };
});
const write = (name, data) => writeFileSync(join(OUT, name), Buffer.from(data.split(',')[1], 'base64'));
g.shots.forEach((s, i) => s.imgs.forEach((img, k) => write(`broken-${String(i).padStart(2, '0')}-${k ? 'side' : 'front'}.jpg`, img)));
g.spectator.forEach((s, i) => write(`spectator-${String(i).padStart(2, '0')}.jpg`, s.imgs[0]));
g.nanShots.forEach((s, i) => s.imgs.forEach((img, k) => write(`nan-${String(i).padStart(2, '0')}-${s.upper ? 'upper' : 'arms'}-${k ? 'side' : 'front'}.jpg`, img)));
g.corpseShots.forEach((s, i) => s.imgs.forEach((img, k) => write(`corpse-${String(i).padStart(2, '0')}-${k ? 'side' : 'front'}.jpg`, img)));
const { execFileSync } = await import('node:child_process');
g.clips.forEach((c, i) => {
  const dir = join(OUT, `clip-${String(i).padStart(2, '0')}`);
  mkdirSync(dir, { recursive: true });
  c.frames.forEach((img, k) => writeFileSync(join(dir, `f${String(k).padStart(3, '0')}.jpg`), Buffer.from(img.split(',')[1], 'base64')));
  writeFileSync(join(dir, 'why.txt'), `p${c.id}: ${c.why}\n`);
  try {
    // Played back at 10 fps: the frames are the page's own, a few per second in a headless browser.
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', '10', '-i', join(dir, 'f%03d.jpg'), '-pix_fmt', 'yuv420p', '-vf', 'scale=960:-2', join(OUT, `clip-${String(i).padStart(2, '0')}.mp4`)]);
  } catch (err) {
    console.log(`(no mp4 for clip ${i}: ${err.message.split('\n')[0]})`);
  }
});
const per = (over, n) => Object.fromEntries(Object.entries(over).map(([k, c]) => [k, +((1000 * c) / Math.max(1, n)).toFixed(2)]));
const seconds = SECONDS;
const summary = { url, frames: g.frames, fps: +(g.frames / seconds).toFixed(1), soldierFrames: g.soldierFrames, nanUpper: g.nanUpper, nanArmsOnly: g.nanArmsOnly, corpseFrames: g.corpseFrames, over: g.over, episodes: g.episodes, perThousand: per(g.over, g.soldierFrames), corpseEpisodes: g.corpseEpisodes, corpsePerThousand: per(g.corpseOver, g.corpseFrames), shots: g.shots.map(({ imgs, ...s }, i) => ({ i, ...s })), corpseShots: g.corpseShots.map(({ imgs, ...s }, i) => ({ i, ...s })), clips: g.clips.map((c, i) => ({ i, id: c.id, why: c.why, frames: c.frames.length })) };
writeFileSync(join(OUT, 'summary.json'), JSON.stringify(summary, null, 1));
console.log(JSON.stringify({ frames: summary.frames, fps: summary.fps, soldierFrames: summary.soldierFrames, nanUpper: summary.nanUpper, nanArmsOnly: summary.nanArmsOnly, corpseFrames: summary.corpseFrames, perThousand: summary.perThousand, episodes: summary.episodes, corpsePerThousand: summary.corpsePerThousand, corpseEpisodes: summary.corpseEpisodes }));
for (const s of summary.corpseShots) console.log(`  corpse ${s.i}: ${s.bad.join(', ')}`);
for (const c of summary.clips) console.log(`  clip ${c.i}: p${c.id} ${c.why} (${c.frames} frames)`);
for (const s of summary.shots) console.log(`  shot ${s.i}: p${s.id} ${s.bad.join(', ')} flags ${s.flags}`);
await browser.close();
