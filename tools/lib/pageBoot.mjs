// The one way tools boot a browser page (Tier 5.6 pilot): launch Chrome through
// playwright-core with the shared GL flags, a context (or the browser's own page for the
// tools that never made one), the pageerror log every tool keeps, and an optional CDP
// session. Callers own goto/waits/init scripts. chrome.mjs stays Playwright-free: this
// module is the one place that brings the two together. withGlArgs defaults on (every converted
// tool's flags); withGlArgs:false exists for the tools whose launch gates glArgs() conditionally
// (progression headed runs, portal-qa headed-without-UNKNEEL_GL) - their callers pass it per run.
// (Named withGlArgs, never glArgs: the boolean would shadow the imported glArgs() function.)
// headlessArg 'always' emits --headless=new even when resolution says headed - the medals shape
// (headless:!CI plus a manual literal; without it Chrome launches headed and dies headless-only).
import { chromium } from 'playwright-core';
import { flag } from './argv.mjs';
import { chromePath, glArgs, resolveHeadless } from './chrome.mjs';

export { resolveHeadless };

/**
 * Launch a browser and return its page (in a fresh context by default), with the caller's
 * errors array wired to pageerror (and, with consoleErrors, error console messages). The
 * executable defaults to --chrome else chromePath(), read at call time so $CHROME flows.
 * @param {{argv?: string[], executablePath?: string, headedMode?: string, headless?: boolean,
 *   headlessArg?: string, viewport?: {width: number, height: number}, contextOptions?: object,
 *   useContext?: boolean, launchOnly?: boolean, muteAudio?: boolean, preciseMemory?: boolean, backgrounding?: boolean,
 *   withGlArgs?: boolean,
 *   extraArgs?: string[], errors?: string[], errorText?: (e: any) => string, consoleErrors?: boolean,
 *   defaultTimeoutMs?: number, cdp?: boolean}} [opts]
 *   launchOnly: the browser alone (context/page null) for tools that build their own pages per leg.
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
  launchOnly = false,
  muteAudio = false,
  preciseMemory = false,
  backgrounding = false,
  withGlArgs = true,
  extraArgs = [],
  errors,
  errorText = (e) => e.message,
  consoleErrors = false,
  defaultTimeoutMs,
  cdp = false,
} = {}) {
  if (cdp && !useContext) throw new Error('bootPage: cdp needs a context, so useContext cannot be false');
  if (launchOnly && (cdp || consoleErrors || defaultTimeoutMs !== undefined)) throw new Error('bootPage: launchOnly cannot take cdp, consoleErrors or defaultTimeoutMs');
  const args0 = argv ?? process.argv;
  const errs = errors ?? [];
  const isHeadless = resolveHeadless({ argv: args0, headedMode, headless });
  const browser = await chromium.launch({
    executablePath: executablePath ?? flag(args0, 'chrome', chromePath()),
    headless: isHeadless,
    args: [
      ...((headlessArg === 'auto' && isHeadless) || headlessArg === 'always' ? ['--headless=new'] : []),
      ...(withGlArgs ? glArgs() : []),
      ...(muteAudio ? ['--mute-audio'] : []),
      ...(preciseMemory ? ['--enable-precise-memory-info'] : []),
      ...(backgrounding ? ['--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling'] : []),
      ...extraArgs,
    ],
  });
  if (launchOnly) return { browser, context: null, page: null, errors: errs };
  const context = useContext ? await browser.newContext({ viewport, ...contextOptions }) : null;
  const page = useContext ? await context.newPage() : await browser.newPage({ viewport, ...contextOptions });
  page.on('pageerror', (e) => errs.push(errorText(e)));
  if (consoleErrors) page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  if (defaultTimeoutMs !== undefined) page.setDefaultTimeout(defaultTimeoutMs);
  const session = cdp ? await context.newCDPSession(page) : undefined;
  return { browser, context, page, errors: errs, ...(cdp ? { cdp: session } : {}) };
}
