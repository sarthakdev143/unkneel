#!/usr/bin/env node
// Render the hitbox-sync stills page, every 1/30 s of the stance sequence, to PNGs + data.json.
//   node tools/hitbox-stills/capture.mjs <outDir> <title> [mode]
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { chromePath, glArgs } from '../lib/chrome.mjs';

const [outDir, title = '', mode = ''] = process.argv.slice(2);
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
  await page.goto(`http://127.0.0.1:${process.env.HITBOX_PORT || 5198}/${mode ? `?mode=${mode}` : ''}`, { waitUntil: 'load', timeout: 600000 });
  await page.waitForFunction(() => window.ready === true, null, { timeout: 900000, polling: 500 }).catch((e) => {
    console.log(logs.join('\n'));
    throw e;
  });
  const steps = await page.evaluate(() => window.FRAMES);
  const rows = [];
  for (let f = 0; f * 2 < steps; f++) {
    const r = await page.evaluate(() => window.stepFrame(2));
    rows.push(r);
    const url = await page.evaluate((t) => window.grab(t), title);
    fs.writeFileSync(path.join(outDir, `f${String(f).padStart(4, '0')}.png`), Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'));
  }
  fs.writeFileSync(path.join(outDir, 'data.json'), JSON.stringify(rows));
  fs.writeFileSync(path.join(outDir, 'console.log'), logs.join('\n'));
  const worst = rows.reduce((a, b) => (b.d > a.d ? b : a));
  console.log(`${title}: ${rows.length} frames, worst ${(worst.d * 100).toFixed(1)} cm in ${worst.label} +${((worst.k + 1) / 60).toFixed(3)} s`);
} finally {
  await browser.close();
}
