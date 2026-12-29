// The one way tools boot a browser page (Tier 5.6 pilot): launch Chrome through
// playwright-core with the shared GL flags, a context (or the browser's own page for the
// tools that never made one), the pageerror log every tool keeps, and an optional CDP
// session. Callers own goto/waits/init scripts. chrome.mjs stays Playwright-free: this
// module is the one place that brings the two together.
import { chromium } from 'playwright-core';
import { flag } from './argv.mjs';
import { chromePath, glArgs } from './chrome.mjs';

/**
 * Whether to launch headless. An explicit `headless` wins; else the mode decides:
 * 'opt-in' (default) headless unless --headed, 'opt-out' headed unless --headless (the
 * inverted tools, preserved exactly, never flipped), 'always-headed', 'always-headless'.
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

/**
 * Launch a browser and return its page (in a fresh context by default), with the caller's
 * errors array wired to pageerror (and, with consoleErrors, error console messages). The
 * executable defaults to --chrome else chromePath(), read at call time so $CHROME flows.
 * @param {{argv?: string[], executablePath?: string, headedMode?: string, headless?: boolean,
 *   headlessArg?: string, viewport?: {width: number, height: number}, contextOptions?: object,
 *   useContext?: boolean, muteAudio?: boolean, preciseMemory?: boolean, backgrounding?: boolean,
 *   extraArgs?: string[], errors?: string[], errorText?: (e: any) => string, consoleErrors?: boolean,
 *   defaultTimeoutMs?: number, cdp?: boolean}} [opts]
 * @returns {Promise<{browser: any, context: any, page: any, errors: string[], cdp?: any}>}
 */
export async function bootPage({
  argv,
  executablePath,
  headedMode,
  headless,
  headlessArg = 'auto',
  viewport = { width: 1280, height: 720 },
  contextOptions = {},
  useContext = true,
  muteAudio = false,
  preciseMemory = false,
  backgrounding = false,
  extraArgs = [],
  errors,
  errorText = (e) => e.message,
  consoleErrors = false,
  defaultTimeoutMs,
  cdp = false,
} = {}) {
  if (cdp && !useContext) throw new Error('bootPage: cdp needs a context, so useContext cannot be false');
  const args0 = argv ?? process.argv;
  const errs = errors ?? [];
  const isHeadless = resolveHeadless({ argv: args0, headedMode, headless });
  const browser = await chromium.launch({
    executablePath: executablePath ?? flag(args0, 'chrome', chromePath()),
    headless: isHeadless,
    args: [
      ...(headlessArg === 'auto' && isHeadless ? ['--headless=new'] : []),
      ...glArgs(),
      ...(muteAudio ? ['--mute-audio'] : []),
      ...(preciseMemory ? ['--enable-precise-memory-info'] : []),
      ...(backgrounding ? ['--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling'] : []),
      ...extraArgs,
    ],
  });
  const context = useContext ? await browser.newContext({ viewport, ...contextOptions }) : null;
  const page = useContext ? await context.newPage() : await browser.newPage({ viewport, ...contextOptions });
  page.on('pageerror', (e) => errs.push(errorText(e)));
  if (consoleErrors) page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  if (defaultTimeoutMs !== undefined) page.setDefaultTimeout(defaultTimeoutMs);
  const session = cdp ? await context.newCDPSession(page) : undefined;
  return { browser, context, page, errors: errs, ...(cdp ? { cdp: session } : {}) };
}
