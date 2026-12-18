// The owner's optional analytics (CONTRACT 6.7), in a real browser: GA4 and Clarity load only when
// the server was started with GA_ID / CLARITY_ID, each exactly once, and never inside a portal's
// iframe. The analytics hosts are intercepted (never the real scripts: nothing is tracked here).
//
//   npx vite build && node tools/analytics-check.mjs [--port 3165] [--headed] [--slow 3]
//
// Exits 1 on any failure.
import { bootToolServer } from './lib/bootServer.mjs';
import { chromium } from 'playwright-core';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromePath, glArgs } from './lib/chrome.mjs';
import { startServer } from '../server/index.js';
import { flag } from './lib/argv.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(flag(process.argv, 'port', 3165));
if (PORT === 3000) throw new Error('never port 3000: the live game runs there');
const GA = 'G-TEST12345';
const CLARITY = 'claritytest1';
// A software WebGL runner (UNKNEEL_GL=swiftshader) spends seconds on a frame, so the boot and the
// menu-state wait take that much longer. --slow N (software WebGL only) scales those waits; ci.yml's
// analytics row passes --slow 3, and software defaults to 3 when it passes none (a GPU is unchanged).
const SOFTWARE = process.env.UNKNEEL_GL === 'swiftshader';
const _s = Number(flag(process.argv, 'slow', SOFTWARE ? '3' : '1'));
const SLOW = Number.isFinite(_s) && _s > 0 ? _s : (SOFTWARE ? 3 : 1);
const waitMs = (ms) => (SOFTWARE ? ms * SLOW : ms);
const failures = [];
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
  if (!ok) failures.push(name);
};

/**
 * Serve dist/ with the given ids in the environment, open the page, and read what it did: the
 * analytics requests made, the ids the page carried and the script elements it injected. The
 * vendors' own second-level scripts and beacons are not exercised (their hosts are intercepted);
 * the origins they need are pinned by tests/server-static's CSP.
 */
async function run({ ids, ga = GA, url, browser }) {
  const saved = { GA_ID: process.env.GA_ID, CLARITY_ID: process.env.CLARITY_ID };
  if (ids) {
    process.env.GA_ID = ga;
    process.env.CLARITY_ID = CLARITY;
  } else {
    delete process.env.GA_ID;
    delete process.env.CLARITY_ID;
  }
  const server = await bootToolServer({ port: 0, distDir: resolve(ROOT, 'dist') });
  const page = await browser.newPage({ viewport: { width: 1024, height: 640 } });
  const requests = [];
  // A regex, not a glob: the tags come from www.googletagmanager.com and www.clarity.ms.
  await page.route(/(googletagmanager\.com|clarity\.ms)\//, (route) => {
    requests.push(route.request().url());
    return route.fulfill({ status: 200, contentType: 'text/javascript', body: '' });
  });
  try {
    await page.goto(`http://127.0.0.1:${server.port}/${url}`, { waitUntil: 'domcontentloaded', timeout: waitMs(90000) });
    await page.waitForFunction(() => window.__unkneel?.ctx?.app?.getState?.() === 'menu', null, { timeout: waitMs(120000), polling: 250 });
    // The tags start on an idle callback after the boot: wait for both where they should come,
    // and a quiet stretch where they must not. The quiet stretch is a dwell on the page's own clock,
    // not a wait for a drawn state: raw, like the poll interval.
    const until = Date.now() + waitMs(30000);
    if (ids && !url) while (requests.length < 2 && Date.now() < until) await page.waitForTimeout(250);
    else await page.waitForTimeout(4000);
    return {
      requests,
      ...(await page.evaluate(() => ({
        ga: document.querySelector('meta[name="ga-id"]')?.content || '',
        clarity: document.querySelector('meta[name="clarity-id"]')?.content || '',
        scripts: [...document.querySelectorAll('script[src]')].map((s) => s.src).filter((src) => /googletagmanager|clarity/.test(src)),
        dataLayer: window.dataLayer?.length || 0,
      }))),
    };
  } finally {
    await page.close();
    await server.close();
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
  return requests;
}

const browser = await chromium.launch({
  executablePath: chromePath(),
  headless: !process.argv.includes('--headed'),
  args: [...glArgs(), '--mute-audio'],
});
try {
  const on = await run({ ids: true, url: '', browser });
  check('with ids: the page names the configured GA4 id', on.ga === GA, on.ga);
  check('with ids: the page names the configured Clarity id', on.clarity === CLARITY, on.clarity);
  check('with a GA4 id: one gtag element, naming the id', on.scripts.filter((u) => u.includes(`googletagmanager.com/gtag/js?id=${GA}`)).length === 1, on.scripts.join(' '));
  check('with ids: one Clarity script element, naming the id', on.scripts.filter((u) => u.includes(`clarity.ms/tag/${CLARITY}`)).length === 1);
  check('with ids: both were requested once', on.requests.length === 2, on.requests.join(' '));
  check('with ids: the GA queue holds the js and config calls', on.dataLayer === 2, String(on.dataLayer));

  // The owner's own container (2026-12-15): a Tag Manager id loads gtm.js and its dataLayer bootstrap.
  const GTM = 'GTM-TEST1234';
  const container = await run({ ids: true, ga: GTM, url: '', browser });
  check('with a container id: one gtm element, naming the container', container.scripts.filter((u) => u.includes(`googletagmanager.com/gtm.js?id=${GTM}`)).length === 1, container.scripts.join(' '));
  check('with a container id: no gtag element', container.scripts.filter((u) => u.includes('gtag/js')).length === 0);
  check('with a container id: the container queue holds its start', container.dataLayer === 1, String(container.dataLayer));
  check('with a container id: gtm and Clarity were requested once each', container.requests.length === 2, container.requests.join(' '));

  const portal = await run({ ids: true, url: '?portal=crazygames', browser });
  check('a portal page: no analytics at all', portal.requests.length === 0 && portal.scripts.length === 0, portal.requests.join(' '));
  check('a portal page: the ids are still on the page', portal.ga === GA && portal.clarity === CLARITY);

  const off = await run({ ids: false, url: '', browser });
  check('no ids: no analytics at all', off.requests.length === 0 && off.scripts.length === 0, off.requests.join(' '));
} finally {
  await browser.close();
}
console.log(failures.length ? `${failures.length} FAILED` : 'ALL PASSED');
process.exit(failures.length ? 1 : 0);
