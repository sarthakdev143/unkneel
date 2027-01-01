// The Chrome the browser tools drive, and how it draws WebGL. On the owner's Windows laptop: the system
// Chrome on its GPU through ANGLE's Direct3D 11 (AGENTS.md rule 8), as the tools always did. Elsewhere
// the environment says: CHROME is the executable (CI: the runner's preinstalled Google Chrome), and
// UNKNEEL_GL=swiftshader draws in software through ANGLE's SwiftShader (a Linux runner has no GPU; the
// flags tools/fpshots.mjs uses).

import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { flag } from './argv.mjs';

const WINDOWS_CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

/**
 * $CHROME, else `fallback`: by default the system Chrome on Windows, elsewhere undefined (Playwright's own).
 * @param {string} [fallback]
 */
export function chromePath(fallback = process.platform === 'win32' ? WINDOWS_CHROME : undefined) {
  return process.env.CHROME || fallback;
}

/**
 * The Linux Chrome the browser tools pass as chromePath's fallback: playwright-core bundles no browser
 * and has no platform default, so try Playwright's cache, then the distro's binaries. Undefined when none.
 */
export function findLinuxChrome() {
  const root = join(homedir(), '.cache', 'ms-playwright');
  if (existsSync(root)) {
    // Numeric, descending: a plain string sort puts chromium-999 above chromium-1000.
    const dirs = readdirSync(root)
      .filter((d) => /^chromium-\d+$/.test(d))
      .sort((a, b) => Number(b.slice(9)) - Number(a.slice(9)));
    for (const d of dirs) {
      for (const tail of ['chrome-linux64/chrome', 'chrome-linux/chrome']) {
        const p = join(root, d, tail);
        if (existsSync(p)) return p;
      }
    }
  }
  for (const p of ['/usr/bin/chromium-browser', '/snap/bin/chromium', '/usr/bin/google-chrome', '/usr/bin/chromium']) {
    if (existsSync(p)) return p;
  }
}

// The values UNKNEEL_GL may hold without complaint: unset or '' (the tools' own default), 'swiftshader'
// (software), and 'gpu' (the default spelled out; no script sets it, but a human writing it means the GPU,
// so it is admitted silently rather than warned about). Anything else is a typo.
const GL_VALUES = new Set(['', 'swiftshader', 'gpu']);
let warned = false;

/** The WebGL flags: the GPU through ANGLE's D3D11, or SwiftShader when UNKNEEL_GL=swiftshader. */
export function glArgs() {
  const gl = process.env.UNKNEEL_GL ?? '';
  if (gl === 'swiftshader') return ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];
  // A typo still draws on the GPU (CI must not break on it), but says so once in the log.
  if (!GL_VALUES.has(gl) && !warned) {
    warned = true;
    console.error(`UNKNEEL_GL=${gl} is not a known value; treating as GPU (d3d11/-enable-gpu); expected swiftshader`);
  }
  return ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'];
}

/** Whether the environment chose the software flags (UNKNEEL_GL=swiftshader): a tool that adds none by default adds them then. */
export const glChosen = () => process.env.UNKNEEL_GL === 'swiftshader';

/**
 * The slow-clock scale every browser check shares: on software WebGL a frame costs seconds, so waits on
 * drawn state scale by --slow (ci.yml pins 3; software defaults to `software`, a GPU to `fallback`), and
 * `sleep` stays raw wall-clock for dwells. A non-positive/non-finite --slow falls back to that same
 * software/GPU default.
 * @param {string[]} argv @param {{ software?: number, fallback?: number }} [opts]
 */
export function slowScale(argv, { software = 3, fallback = 1 } = {}) {
  const SOFTWARE = glChosen();
  const _s = Number(flag(argv, 'slow', SOFTWARE ? String(software) : String(fallback)));
  const SLOW = Number.isFinite(_s) && _s > 0 ? _s : (SOFTWARE ? software : fallback);
  const waitMs = (ms) => (SOFTWARE ? ms * SLOW : ms);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  return { SOFTWARE, SLOW, waitMs, sleep };
}

/**
 * Whether to launch headless (Tier 5.6, pageBoot): an explicit `headless` wins; else the mode decides:
 * 'opt-in' (default) headless unless --headed (--headed= forms count), 'opt-out' headed unless --headless
 * (the inverted tools, preserved exactly, never flipped), 'always-headed', 'always-headless'. An unknown
 * mode throws rather than falling through to opt-in (a typo of 'opt-out' would flip a tool).
 * @param {{argv?: string[], headedMode?: string, headless?: boolean}} [opts]
 * @returns {boolean}
 */
export function resolveHeadless({ argv = process.argv, headedMode = 'opt-in', headless } = {}) {
  if (headless !== undefined) return headless;
  if (headedMode === 'opt-out') return argv.includes('--headless');
  if (headedMode === 'always-headed') return false;
  if (headedMode === 'always-headless') return true;
  if (headedMode === 'opt-in') return !argv.some((a) => a === '--headed' || a.startsWith('--headed='));
  throw new Error(`bootPage: unknown headedMode ${JSON.stringify(headedMode)} (opt-in | opt-out | always-headed | always-headless)`);
}
