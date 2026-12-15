// The owner's optional analytics (CONTRACT 6.7), in a real browser: GA4 and Clarity load only when
// the server was started with GA_ID / CLARITY_ID, each exactly once, and never inside a portal's
// iframe. The analytics hosts are intercepted (never the real scripts: nothing is tracked here).
//
//   npx vite build && node tools/analytics-check.mjs [--port 3165] [--headed]
//
// Exits 1 on any failure.
import { chromium } from 'playwright-core';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromePath, glArgs } from './lib/chrome.mjs';
import { startServer } from '../server/index.js';

const arg = (name, fallback) => {
  const at = process.argv.indexOf(`--${name}`);
  return at > 0 ? process.argv[at + 1] : fallback;
};
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(arg('port', 3165));
if (PORT === 3000) throw new Error('never port 3000: the live game runs there');
const GA = 'G-TEST12345';
const CLARITY = 'claritytest1';
const failures = [];
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
  if (!ok) failures.push(name);
};

/** Serve dist/ with the given ids in the environment, open the page, and list the analytics requests it made. */
async function run({ ids, url, browser }) {
  const saved = { GA_ID: process.env.GA_ID, CLARITY_ID: process.env.CLARITY_ID };
  if (ids) {
    process.env.GA_ID = GA;
    process.env.CLARITY_ID = CLARITY;
  } else {
    delete process.env.GA_ID;
    delete process.env.CLARITY_ID;
  }
  const server = await startServer({ port: 0, host: '127.0.0.1', quiet: true, accounts: null, distDir: resolve(ROOT, 'dist') });
  const page = await browser.newPage({ viewport: { width: 1024, height: 640 } });
  const requests = [];
  // A regex, not a glob: the tags come from www.googletagmanager.com and www.clarity.ms.
  await page.route(/(googletagmanager\.com|clarity\.ms)\//, (route) => {
    requests.push(route.request().url());
    return route.fulfill({ status: 200, contentType: 'text/javascript', body: '' });
  });
  try {
    await page.goto(`http://127.0.0.1:${server.port}/${url}`, { waitUntil: 'domcontentloaded', timeout: 90000 });
    await page.waitForFunction(() => window.__bl?.ctx?.app?.getState?.() === 'menu', null, { timeout: 120000, polling: 250 });
    // The tags start on an idle callback after the boot: wait for both where they should come,
    // and a quiet stretch where they must not.
    const until = Date.now() + 30000;
    if (ids && !url) while (requests.length < 2 && Date.now() < until) await page.waitForTimeout(250);
    else await page.waitForTimeout(4000);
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
  check('with ids: the GA4 tag loads once', on.filter((u) => u.includes('googletagmanager.com/gtag/js')).length === 1, on.join(' '));
  check('with ids: it names the configured GA4 id', on.some((u) => u.includes(`id=${GA}`)));
  check('with ids: the Clarity tag loads once', on.filter((u) => u.includes(`clarity.ms/tag/${CLARITY}`)).length === 1);
  check('with ids: nothing else from the analytics hosts', on.length === 2, on.join(' '));

  const portal = await run({ ids: true, url: '?portal=crazygames', browser });
  check('a portal page: no analytics at all', portal.length === 0, portal.join(' '));

  const off = await run({ ids: false, url: '', browser });
  check('no ids: no analytics at all', off.length === 0, off.join(' '));
} finally {
  await browser.close();
}
console.log(failures.length ? `${failures.length} FAILED` : 'ALL PASSED');
process.exit(failures.length ? 1 : 0);
