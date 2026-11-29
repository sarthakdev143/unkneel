#!/usr/bin/env node
// Drive the prototype page deterministically (1/30 s per frame, two 1/60 s animation steps) and save every
// frame as PNG (canvas grab with the labels drawn in), plus metrics.json, aim.json and trace.json.
//   node tools/anim-proto/capture.mjs <outDir> [--fps=30] [--url=http://127.0.0.1:5199/]
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { chromePath, glArgs } from '../lib/chrome.mjs';

const args = process.argv.slice(2);
const outDir = args[0];
const flag = (n, d) => {
  const a = args.find((x) => x.startsWith(`--${n}=`));
  return a ? a.slice(n.length + 3) : d;
};
const fps = +flag('fps', 30);
fs.mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch({
  executablePath: chromePath(),
  headless: true,
  timeout: 600000,
  args: ['--headless=new', ...glArgs(), '--mute-audio', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'],
});
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const logs = [];
  page.on('console', (m) => logs.push(`[${m.type()}] ${m.text()}`));
  page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
  page.on('response', (r) => {
    if (r.status() >= 400) logs.push(`[http ${r.status()}] ${r.url()}`);
  });
  await page.goto(flag('url', 'http://127.0.0.1:5199/'), { waitUntil: 'load', timeout: 600000 });
  await page.waitForFunction(() => window.ready === true, null, { timeout: 900000, polling: 500 }).catch((e) => {
    console.log(logs.join('\n'));
    throw e;
  });
  const total = await page.evaluate(() => window.TOTAL);
  const segs = await page.evaluate(() => window.SEGS);
  const frames = Math.round(total * fps);
  const t0 = Date.now();
  for (let f = 0; f < frames; f++) {
    await page.evaluate((dt) => window.stepFrame(dt, 2), 1 / fps);
    const url = await page.evaluate(() => window.grab());
    fs.writeFileSync(path.join(outDir, `f${String(f).padStart(4, '0')}.png`), Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'));
    if (f % 60 === 0) console.log(`frame ${f}/${frames} ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  }
  fs.writeFileSync(path.join(outDir, 'metrics.json'), JSON.stringify({ segs, metrics: await page.evaluate(() => window.metrics()) }, null, 1));
  fs.writeFileSync(path.join(outDir, 'aim.json'), JSON.stringify(await page.evaluate(() => window.aim()), null, 1));
  fs.writeFileSync(path.join(outDir, 'trace.json'), JSON.stringify(await page.evaluate(() => window.trace())));
  fs.writeFileSync(path.join(outDir, 'console.log'), logs.join('\n'));
  console.log(`frames ${frames}, total ${total}s`);
  console.log(logs.filter((l) => /error|warn/i.test(l)).slice(0, 20).join('\n'));
} finally {
  await browser.close();
}
