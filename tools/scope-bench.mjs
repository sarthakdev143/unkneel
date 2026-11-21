#!/usr/bin/env node
// GPU and frame time through the Longbow's scope-in (the eyepiece opening, shared/scope.js), against
// the hip and the full scope: an offline practice match on the real GPU (headless Chrome, ANGLE /
// Direct3D 11), the page's own frame loop, the engine's GPU timer (engine.gpu: shadow, world, view,
// lens, post). Per build and window: hip (no ADS), toggling (ADS pressed and released every 0.45 s:
// most frames are in a transition) and scoped (ADS held), each `--seconds` long, `--repeat` times,
// interleaved between builds. Also the programs compiled inside a window (a mid-match compile).
//   node tools/scope-bench.mjs --builds=before=http://localhost:3102,after=http://localhost:3103 [--quality=low] [--seconds=6] [--repeat=2]
import { chromium } from 'playwright-core';

const flags = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => {
  const i = a.indexOf('=');
  return i === -1 ? [a.slice(2), true] : [a.slice(2, i), a.slice(i + 1)];
}));
const BUILDS = String(flags.builds || 'after=http://localhost:3103').split(',').map((kv) => ({ label: kv.slice(0, kv.indexOf('=')), url: kv.slice(kv.indexOf('=') + 1) }));
const QUALITY = String(flags.quality || 'low');
const SECONDS = Number(flags.seconds || 6);
const REPEAT = Number(flags.repeat || 2);
const CHROME = process.env.CHROME_BIN || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

async function run(build) {
  const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ['--headless=new', '--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
    await page.goto(`${build.url}/?offline=1&map=testrange&dummies=4&mute=1&quality=${QUALITY}`);
    await page.waitForFunction(() => window.__bl?.ready, null, { timeout: 240000, polling: 500 });
    await page.evaluate(() => {
      window.__sb = { buttons: 0 };
      window.__bl.ctx.input.setOverride(() => ({ buttons: window.__sb.buttons, dx: 0, dy: 0, slot: 0 }));
      window.__bl.ctx.events.emit('ui:setloadout', { loadout: { primary: 'longbow', secondary: 'p9', tactical: 'flash' } });
    });
    await page.waitForFunction(() => { const s = window.__bl.ctx.game.getLocalState(); return s.weapons[0] === 'longbow' && s.switchTimer <= 0 && s.equipPhase === 0; }, null, { timeout: 60000 });
    await page.evaluate(() => window.__bl.teleport(-3.3, 2.59, -13.26, -127.5, -5.7));
    await page.evaluate(() => window.__bl.ctx.debug.exec('engine.gpu', 'on'));
    await page.waitForTimeout(2500);
    const out = {};
    for (const mode of ['hip', 'toggling', 'scoped']) {
      out[mode] = await page.evaluate(async ([mode, seconds]) => {
        const ctx = window.__bl.ctx;
        const engine = ctx.engine;
        const next = () => new Promise((r) => requestAnimationFrame(r));
        window.__sb.buttons = mode === 'scoped' ? 256 : 0;
        for (let i = 0; i < 40; i++) await next();
        ctx.debug.exec('engine.gpu', 'reset');
        const programs0 = engine.getStats().programs;
        const intervals = [];
        let overlayFrames = 0;
        const start = performance.now();
        let last = -1;
        let toggled = start;
        await new Promise((done) => {
          function step(now) {
            if (last >= 0) intervals.push(now - last);
            last = now;
            if (mode === 'toggling' && now - toggled > 450) {
              window.__sb.buttons = window.__sb.buttons ? 0 : 256;
              toggled = now;
            }
            const o = ctx.game.getScopeOverlay();
            if (o > 0 && o < 1) overlayFrames++;
            if (now - start < seconds * 1000) requestAnimationFrame(step);
            else done();
          }
          requestAnimationFrame(step);
        });
        const gpu = ctx.debug.exec('engine.gpu');
        const sorted = [...intervals].sort((a, b) => a - b);
        const q = (p) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
        return {
          frames: intervals.length,
          inTransition: overlayFrames,
          msMedian: +q(0.5).toFixed(2),
          msP95: +q(0.95).toFixed(2),
          gpuMean: gpu && gpu.frames ? gpu.total.mean : null,
          gpuP90: gpu && gpu.frames ? gpu.total.p90 : null,
          passes: gpu && gpu.frames ? Object.fromEntries(Object.entries(gpu.passes).map(([k, v]) => [k, v.mean])) : null,
          programsAdded: engine.getStats().programs - programs0,
        };
      }, [mode, SECONDS]);
    }
    return out;
  } finally {
    await browser.close();
  }
}

const results = {};
for (let r = 0; r < REPEAT; r++) {
  for (const b of BUILDS) {
    const res = await run(b);
    (results[b.label] ||= []).push(res);
    console.log(`${b.label} #${r + 1}`, JSON.stringify(res));
  }
}
const med = (a) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };
for (const b of BUILDS) {
  for (const mode of ['hip', 'toggling', 'scoped']) {
    const rows = results[b.label].map((x) => x[mode]);
    console.log(`${b.label.padEnd(7)} ${mode.padEnd(9)} gpu mean ${med(rows.map((x) => x.gpuMean))} ms, p90 ${med(rows.map((x) => x.gpuP90))} ms, frame median ${med(rows.map((x) => x.msMedian))} ms, p95 ${med(rows.map((x) => x.msP95))} ms, transition frames ${med(rows.map((x) => x.inTransition))}/${med(rows.map((x) => x.frames))}, programs added ${Math.max(...rows.map((x) => x.programsAdded))}`);
  }
}
