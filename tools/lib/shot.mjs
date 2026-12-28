// The screenshot evidence shot every browser tool takes the same way (training-check's original,
// then touch-training and client-soak copied it): jpeg quality 70 into the --shots dir, and
// evidence, never a verdict - a capture that times out (a software frame can take minutes) is
// recorded in the caller's errors array and logged as INFO, never thrown.
import { resolve } from 'node:path';

/**
 * Make a tool's `shot(name)` capture fn. No shots dir means every call is a no-op.
 * @param {any} page the puppeteer/playwright page @param {string} shotsDir the --shots dir
 * @param {number} timeoutMs per-capture timeout @param {string[]} errors caller-owned failure log
 * @returns {(name: string) => Promise<void>}
 */
export function makeShot({ page, shotsDir, timeoutMs, errors }) {
  return async (name) => {
    if (!shotsDir) return;
    const err = await page.screenshot({ path: resolve(shotsDir, `${name}.jpg`), type: 'jpeg', quality: 70, timeout: timeoutMs })
      .then(() => '', (e) => String((e && e.message) || e).slice(0, 120));
    if (!err) return;
    errors.push(`${name}: ${err}`);
    console.log(`INFO screenshot ${name} failed: ${err}`);
  };
}
