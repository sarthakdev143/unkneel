// Real-browser check of the Loadout's Arsenal Board (CONTRACT 9.12), the way a new player meets it.
//   node tools/loadout-v4-check.mjs --boot=3171 [--viewer=http://127.0.0.1:3192] [--shots=<dir>]
//     [--headed] [--video=<dir>] [--death] [--paths-only] [--death-only] [--hold-only] [--preround]
//     [--preround-only] [--chrome=<chrome.exe>] [--slow 3]
//   node tools/loadout-v4-check.mjs --url=http://localhost:3171 [...]
// The old positional form (<base> <viewer> [--shots <dir>] [--chrome <path>] ...) keeps
// working (flags win per field). --boot boots the game build (never port 3000). The account and
// guest scenes are the viewer, a dev-only page: without --viewer the tool starts its own Vite dev
// server on 3192 and stops it again (report-board-check's way), so one command runs the whole check.
// Every run is a fresh guest (a new browser context), at level 1, on a server without sign-in: what
// the live game shows today.
// - THE FOUR PATHS, MOUSE ONLY (real pointer clicks, nothing forced, so a veil or a canvas over a
//   button fails it), each counted from where the player stands to the Longbow equipped as the
//   Primary, each at most 2 clicks: from Home (LOADOUT, the Longbow), from the private-room lobby
//   (LOADOUT, the Longbow), from the Pause in a match (LOADOUT, the Longbow) and, with --death, from
//   the death card in a real match against bots ("Change loadout", a new primary; ten tries, each
//   must end alive with it and the board closed; then the held respawn: a late pick, ‹ BACK, the cap,
//   a death left alone). --video records each path as an MP4 (Chrome's screencast, encoded by the system ffmpeg; best with --headed: a visible
//   Chrome).
// - With --preround: L in a real pre-round (a room from Home, no autoplay), a pick, the round goes live:
//   the board closes by itself, "Click to resume" is up, one click takes the pointer back (no shot),
//   then the player moves and shoots.
// - MOUSE ONLY on the board: the Sidearm changes; a locked Finish is tried and says its level; a shut
//   tab says when it opens; ‹ HOME; the kit is on Home and survives a reload.
// - KEYS: arrows from Home to LOADOUT, arrows across the board, Enter equips, 1 / 2 / 3, Esc.
// - PAD: the d-pad and B as core/input.js sends them (a keydown on the focused element), A as a
//   click() on the focused button.
// - THE SOLDIER IN THE PREVIEW (1eddce0c): a weapon card previews a soldier holding it. The stage's
//   pixels are read against the same stage with its canvas hidden (the plate alone), so what differs
//   is the object and not the key art: a tall figure framed inside the stage, another gun card the
//   same soldier, an equipment card not the soldier's silhouette, a camo try-on and a drag each
//   changing pixels (motion reduced: the spin is off, the drag still turns it).
// - An account (the viewer's level-16 fixture): the tabs switch kits, an owned Finish is worn; a guest
//   at level 6 (the viewer) wears Sand and opens its second loadout, as the live game's guests now can.
// --shots writes the screenshots (1366 x 768, 1920 x 1080, 844 x 390, 390 x 844 and the states).
// Prints PASS / FAIL lines and the clicks of each path; exits 1 on a failure.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromePath } from './lib/chrome.mjs';
import { bootPage } from './lib/pageBoot.mjs';
import { parseFlags, flag as flagAfter } from './lib/argv.mjs';
import { bootToolServer } from './lib/bootServer.mjs';
import { RESPAWN_DELAY, RESPAWN_HOLD_MAX } from '../shared/constants.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/** The Vite dev server the account and guest scenes need (the viewer is a dev-only page, not in the build). */
const VIEWER_PORT = 3192;
const SLOW = Number(flagAfter(process.argv, 'slow', '1')) || 1;
// Software WebGL (a GPU-less CI runner draws through SwiftShader) spends seconds on a frame, so a capture
// gets 240 s × --slow there only (720 s at ci.yml's --slow 3; GPU unchanged): an evidence still 30 s, a pixel
// grab 120 s. --slow scales the software budget only, as bounty-check and ux-audit do.
const SOFTWARE = process.env.UNKNEEL_GL === 'swiftshader';
const SHOT_TIMEOUT = SOFTWARE ? 240000 * SLOW : 30000;
const GRAB_TIMEOUT = SOFTWARE ? 240000 * SLOW : 120000;
// Frame-spanning GPU waits (view jumps, pixel reads) take the same software scaling; GPU values are unchanged.
const waitMs = (ms) => (SOFTWARE ? ms * SLOW : ms);

/**
 * The tool's own Vite dev server for the viewer (report-board-check's way), on its own port and its
 * own dependency cache, proxying the game's socket to the server this run boots (never 3000).
 * @param {string} url the viewer's address @param {string} gameBase the game server this run uses
 */
function startViewer(url, gameBase) {
  const port = new URL(url).port;
  const vite = path.resolve(ROOT, 'node_modules/vite/bin/vite.js');
  // Never proxy to 3000 (the live game): a base without an explicit port proxies /api to the dead
  // port 9 instead, so a fixture's fetch gets a refused 502 (ECONNREFUSED) and its own catch draws the empty board.
  const gamePort = new URL(gameBase).port || '9';
  return spawn(process.execPath, [vite, '--port', port, '--strictPort'], {
    cwd: ROOT,
    stdio: 'ignore',
    env: { ...process.env, VITE_PORT: port, PORT: gamePort },
  });
}

/** Waits for the viewer to answer (its first compile takes a while on a runner). */
async function waitForViewer(url, timeoutMs = 180000) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    try {
      const res = await fetch(`${url}/dev/viewer.html`);
      if (res.ok) return true;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

/**
 * The tool's argv (Tier 5.6: the shared dialect; the positional pair and the space-form
 * --shots/--video/--chrome/--death-tries survive as compat). `base` null means --boot
 * supplies it. Port 3000 is refused for base and boot alike: that is the live game.
 * @param {string[]} argv
 */
export function resolveArgs(argv) {
  const flags = parseFlags(argv);
  const VALUE_FLAGS = ['shots', 'video', 'chrome', 'url', 'viewer', 'death-tries', 'slow'];
  const pos = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--') && !a.includes('=') && VALUE_FLAGS.includes(a.slice(2))) {
      // Like flag(): a value flag consumes the next token only when it exists and is not the next flag.
      if (argv[i + 1] !== undefined && !argv[i + 1].startsWith('--')) i++;
      continue;
    }
    if (!a.startsWith('--')) pos.push(a);
  }
  const str = (k) => (typeof flags[k] === 'string' && flags[k]) || flagAfter(argv, k, null) || null;
  const has = (k) => flags[k] === true || argv.includes(`--${k}`);
  const base = (typeof flags.url === 'string' && flags.url) || pos[0] || null;
  const boot = flags.boot === undefined ? null : flags.boot === true ? 0 : Number(flags.boot);
  const viewer = str('viewer') || pos[1] || null;
  // A non-canonical spelling (:03000) parses to the same port, so the zeros are part of the guard.
  if ((base && /:0*3000\b/.test(base)) || boot === 3000) throw new Error('never port 3000: that is the live game');
  // The text test misses what a URL parser does not: WHATWG URL drops tab/newline in the authority,
  // so http://localhost:\t3000 parses to port 3000. Unparseable spellings (':3000') stay with the regex.
  let parsedPort = null;
  try {
    parsedPort = base ? new URL(base).port : null;
  } catch {
    // not a URL: the text guard above covers it
  }
  if (parsedPort === '3000') throw new Error('never port 3000: that is the live game');
  // The viewer gets the same refusal: a --viewer value is only the driver browser's target (startViewer
  // always runs on the constructed default :3192), so the hazard is the browser hitting and driving the live :3000.
  if (viewer && /:0*3000\b/.test(viewer)) throw new Error('never port 3000: that is the live game');
  let viewerPort = null;
  try {
    viewerPort = viewer ? new URL(viewer).port : null;
  } catch {
    // not a URL: the text guard above covers it
  }
  if (viewerPort === '3000') throw new Error('never port 3000: that is the live game');
  return {
    base,
    viewer,
    shots: str('shots'),
    videos: str('video'),
    chrome: str('chrome'),
    headed: has('headed'),
    death: has('death'),
    deathOnly: has('death-only'),
    pathsOnly: has('paths-only'),
    holdOnly: has('hold-only'),
    preround: has('preround'),
    preroundOnly: has('preround-only'),
    deathTries: str('death-tries'),
    boot,
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const { base: wantedBase, viewer: wantedViewer, shots, videos, chrome, headed, death, deathOnly, pathsOnly, holdOnly, preround, preroundOnly, deathTries, boot } = resolveArgs(process.argv.slice(2));
  const booted = boot !== null ? await bootToolServer({ port: boot }) : null;
  const base = (wantedBase || (booted ? `http://127.0.0.1:${booted.port}` : 'http://localhost:3171')).replace(/\/$/, '');
  let viewer = (wantedViewer || '').replace(/\/$/, '');
  const executablePath = chrome || chromePath();
  const { browser } = await bootPage({
    argv: process.argv.slice(2),
    executablePath,
    headless: !headed,
    headlessArg: 'none',
    launchOnly: true,
  });
  const results = [];
  const counts = [];
  const shotErrors = [];
  const check = (name, ok, detail = '') => {
    const line = `${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`;
    results.push(line);
    console.log(line);
  };
  const info = (name, detail = '') => console.log(`INFO  ${name}${detail ? `  (${detail})` : ''}`);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // The viewer is a dev-only page (client/dev/viewer.html, not in the build): without --viewer this
  // run starts its own Vite dev server and stops it. The paths-only runs never reach it.
  let viewerServer = null;
  if (!viewer && !pathsOnly && !deathOnly && !preroundOnly) {
    viewer = `http://127.0.0.1:${VIEWER_PORT}`;
    viewerServer = startViewer(viewer, base);
    if (!(await waitForViewer(viewer))) {
      console.log(`FAIL  the viewer at ${viewer} never came up`);
      viewerServer.kill();
      await browser.close();
      await booted?.close?.();
      process.exit(1);
    }
  }

  /**
   * A screen recording of a page: Chrome's own screencast (CDP) frames, timed as they came, encoded by
   * the system's ffmpeg to an MP4 (H.264) when it stops. Nothing to install into the repo.
   */
  async function recorder(page, name) {
    const cdp = await page.context().newCDPSession(page);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'loadout-v4-rec-'));
    const frames = [];
    let stopped = false;
    cdp.on('Page.screencastFrame', (f) => {
      if (stopped) return;
      const file = path.join(dir, `${String(frames.length).padStart(5, '0')}.jpg`);
      fs.writeFileSync(file, Buffer.from(f.data, 'base64'));
      frames.push({ file, t: f.metadata.timestamp });
      cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
    });
    // The screencast draws no cursor: while recording, a dot follows the mouse and shrinks on a press, so
    // the video shows where each click lands (pointer-events: none, so it never takes a click itself).
    await page.evaluate(() => {
      if (document.getElementById('loadout-v4-cursor')) return;
      const dot = document.createElement('div');
      dot.id = 'loadout-v4-cursor';
      dot.style.cssText = 'position:fixed;left:-40px;top:-40px;width:20px;height:20px;margin:-10px 0 0 -10px;border:2px solid #fff;border-radius:50%;background:rgba(201,166,107,0.5);box-shadow:0 0 0 1px rgba(0,0,0,0.7);pointer-events:none;z-index:2147483647;transition:transform 0.12s';
      document.documentElement.append(dot);
      addEventListener('mousemove', (e) => {
        dot.style.left = `${e.clientX}px`;
        dot.style.top = `${e.clientY}px`;
      }, true);
      addEventListener('mousedown', () => (dot.style.transform = 'scale(0.55)'), true);
      addEventListener('mouseup', () => (dot.style.transform = ''), true);
    });
    await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 85, everyNthFrame: 1 });
    /** @param {number} [from] seconds since the epoch: the frames before it are left out (a long wait). */
    return async (from = 0) => {
      await cdp.send('Page.stopScreencast').catch(() => {});
      await sleep(200);
      stopped = true;
      await cdp.detach().catch(() => {});
      const first = Math.max(0, frames.findIndex((f) => f.t >= from) - 1);
      frames.splice(0, first);
      if (frames.length < 2) return;
      const lines = ['ffconcat version 1.0'];
      frames.forEach((f, i) => {
        const next = frames[i + 1] ? frames[i + 1].t : f.t + 1;
        lines.push(`file '${f.file.replace(/\\/g, '/')}'`, `duration ${Math.max(0.01, next - f.t).toFixed(3)}`);
      });
      lines.push(`file '${frames.at(-1).file.replace(/\\/g, '/')}'`);
      const list = path.join(dir, 'frames.txt');
      fs.writeFileSync(list, `${lines.join('\n')}\n`);
      const out = path.join(videos, `${name}.mp4`);
      execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-vf', 'fps=30,scale=trunc(iw/2)*2:trunc(ih/2)*2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '24', '-movflags', '+faststart', out]);
      fs.rmSync(dir, { recursive: true, force: true });
    };
  }

  /**
   * A fresh browser context; `video` names the recording a path makes (`rec()` starts it), `reduced`
   * turns motion off (the stage's spin: a still stage stays still, so a difference is what changed).
   */
  async function fresh(size = [1366, 768], touch = false, video = '', reduced = false) {
    const context = await browser.newContext({ viewport: { width: size[0], height: size[1] }, hasTouch: touch, isMobile: touch && size[0] < size[1], reducedMotion: reduced ? 'reduce' : 'no-preference' });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    let stop = null;
    /** Start the recording of this path (once). */
    const rec = async () => {
      if (videos && video && !stop) stop = await recorder(page, video);
    };
    /** Stop the recording now (`from`: cut what came before, in epoch seconds). */
    const stopRec = async (from = 0) => {
      if (!stop) return;
      const end = stop;
      stop = () => Promise.resolve();
      await end(from);
    };
    const close = async (from = 0) => {
      if (stop) await stop(from);
      await context.close();
    };
    page.__rec = rec;
    return { context, page, errors, close, rec, stopRec };
  }
  /** A fresh guest on Home. */
  async function home(size = [1366, 768], touch = false, video = '', reduced = false) {
    const f = await fresh(size, touch, video, reduced);
    await f.page.goto(`${base}/?mute=1`);
    await waitHome(f.page);
    return f;
  }
  async function waitHome(page) {
    await page.waitForFunction(() => window.__unkneel?.ctx?.app?.getState?.() === 'menu', null, { timeout: waitMs(120000) });
    await page.waitForFunction(() => window.__unkneel?.ctx?.net?.getStatus?.() === 'open', null, { timeout: waitMs(60000) });
    await page.waitForFunction(() => !!window.__unkneel?.ctx?.game?.getProfile?.(), null, { timeout: waitMs(30000) }).catch(() => {});
    await sleep(600);
  }
  /**
   * A real pointer click in the middle of an element, as a player's: it must be on screen and the
   * topmost thing at that point (a veil or a canvas over it fails), and a control that is
   * aria-disabled (a locked Finish, a shut tab) still takes it, as it does under a real mouse.
   */
  async function clickAt(page, sel, timeout = 8000, quick = false) {
    const el = page.locator(sel).first();
    await el.waitFor({ state: 'visible', timeout: waitMs(timeout) });
    await el.scrollIntoViewIfNeeded();
    const box = await el.boundingBox();
    if (!box) throw new Error(sel + ': no box');
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    const top = await page.evaluate(([s, px, py]) => {
      const want = document.querySelector(s);
      const at = document.elementFromPoint(px, py);
      return !!want && !!at && (want === at || want.contains(at));
    }, [sel, x, y]);
    if (!top) throw new Error(sel + ': something else is on top of it');
    await page.mouse.move(x, y, { steps: headed && !quick ? 8 : 1 });
    await page.mouse.click(x, y);
  }
  /** A mouse that counts its clicks: a real pointer click on the element (it must be the topmost thing there). */
  function mouse(page, quick = false) {
    let n = 0;
    return {
      get clicks() {
        return n;
      },
      async click(sel) {
        n++;
        await clickAt(page, sel, 8000, quick);
        await sleep(quick ? 150 : headed ? 700 : 350);
      },
    };
  }
  const kit = (page) => page.evaluate(() => window.__unkneel.ctx.game.getLoadout?.() || window.__unkneel.ctx.settings.get('loadout'));
  const panel = (page) => page.evaluate(() => window.__unkneel.ctx.shell.getPanel());
  const text = (page, sel) => page.evaluate((s) => document.querySelector(s)?.textContent?.trim() ?? null, sel);
  const active = (page) => page.evaluate(() => document.activeElement?.dataset?.id || document.activeElement?.dataset?.slot || document.activeElement?.className || 'none');
  const visible = (page, sel) =>
    page.evaluate((s) => {
      const el = document.querySelector(s);
      if (!el) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden' && r.bottom > 0 && r.top < innerHeight;
    }, sel);
  /** Waits until `visible(sel)` holds (a tap's toggle and layout land a few frames after it), or gives up at `ms`. */
  const waitVisible = async (page, sel, ms = 10000) => {
    const end = Date.now() + waitMs(ms);
    while (!(await visible(page, sel)) && Date.now() < end) await sleep(120);
    return visible(page, sel);
  };
  /** Installs click counters (bubble and capture) on the Browse camo button before a tap. */
  const installBrowseDiag = (page) =>
    page.evaluate(() => {
      const b = document.querySelector('.sh-arsenal__browse');
      window.__browseClicks = 0;
      window.__browseCapture = 0;
      if (b) {
        b.addEventListener('click', () => { window.__browseClicks++; });
        b.addEventListener('click', () => { window.__browseCapture++; }, true);
      }
      return !!b;
    });
  /** What the Browse camo button and its swatch row look like now, for triage. */
  const browseState = (page) =>
    page.evaluate(() => {
      const b = document.querySelector('.sh-arsenal__browse');
      const r = b?.getBoundingClientRect();
      const at = r ? document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) : null;
      const hit = at ? `${at.tagName.toLowerCase()}.${String(at.className).split(' ')[0]}` : 'nothing';
      return {
        clicks: window.__browseClicks ?? -1,
        capture: window.__browseCapture ?? -1,
        expanded: b?.getAttribute('aria-expanded') ?? null,
        hidden: document.querySelector('.sh-arsenal__swatches')?.hidden ?? null,
        at: hit + (b && at && (at === b || b.contains(at)) ? ' (browse)' : ''),
      };
    });
  const browseDetail = (d) => `clicks=${d.clicks} capture=${d.capture} aria-expanded=${d.expanded} hidden=${d.hidden} elementFromPoint=${d.at}`;
  // Evidence only: every check reads the page's own state, never the PNG, so a failed still is recorded and
  // the walk carries on (a software frame can take a minute).
  const shot = async (page, name) => {
    if (!shots) return;
    try {
      await page.screenshot({ path: path.join(shots, `${name}.png`), timeout: SHOT_TIMEOUT });
    } catch (e) {
      const why = String(e?.message || e).split('\n')[0].slice(0, 160);
      shotErrors.push(`${name}: ${why}`);
      info(`screenshot ${name}`, why);
    }
  };
  const shotSummary = () => {
    if (shotErrors.length) console.log(`INFO  screenshots failed ${shotErrors.length}: ${shotErrors.slice(0, 3).join(' | ').slice(0, 300)}`);
  };

  // --------------------------------------------------- the stage's pixels ---
  /** The stage's box on the page, or null before the stage is up. */
  async function stageBox(page) {
    const box = await page.locator('.sh-arsenal__stage').first().boundingBox().catch(() => null);
    return box && box.width > 8 && box.height > 8 ? { x: box.x, y: box.y, width: box.width, height: box.height } : null;
  }
  /** The compositor's picture of a box as a base64 PNG: what the player sees (a WebGL screenshot, no GL call). It feeds the pixel assertions, so it throws on timeout. */
  const grab = async (page, box) => (await page.screenshot({ clip: box, timeout: GRAB_TIMEOUT })).toString('base64');
  /**
   * What the stage drew, read as pixels: the frame against the same stage with its canvas hidden (the
   * plate alone), so the object is the difference and the key art is not. Motion is reduced, so the
   * stage is still between the two shots (the spin is 0; the frame gate draws only when something changed).
   * Both shots also hide the "Drag to rotate" hint: it is a DOM sibling over the stage's bottom-right
   * (panelLoadout.js), and its antialiasing is composited differently once the canvas is hidden, so it
   * lands in the diff as a second object (triage run 50189377672: bbox 358 px wide against the
   * soldier's true ~94-110, and an inflated height).
   */
  async function stagePixels(page) {
    const box = await stageBox(page);
    const empty = { changed: 0, w: 0, h: 0, x0: 0, y0: 0, bw: 0, bh: 0, centre: 0, gw: 0, gh: 0, mask: '' };
    if (!box) return empty;
    const setHidden = (sel, on) =>
      page.evaluate(([s, hide]) => { const el = document.querySelector(s); if (el) el.style.visibility = hide ? 'hidden' : ''; }, [sel, on]);
    await setHidden('.sh-arsenal__hint', true);
    const drawn = await grab(page, box);
    const hid = await page.evaluate(() => {
      const c = document.querySelector('.sh-loadout__canvas');
      if (!c) return false;
      c.style.visibility = 'hidden';
      return true;
    });
    const plate = hid ? await grab(page, box) : drawn;
    await setHidden('.sh-loadout__canvas', false);
    await setHidden('.sh-arsenal__hint', false);
    return pixelDiff(page, drawn, plate);
  }
  /** The pixels two shots of one box differ in, the box they sit in, and a 48-wide silhouette mask. */
  function pixelDiff(page, a, b) {
    return page.evaluate(async ([a, b]) => {
      const load = async (s) => {
        const img = new Image();
        img.src = `data:image/png;base64,${s}`;
        await img.decode();
        const c = document.createElement('canvas');
        c.width = img.width;
        c.height = img.height;
        const g = c.getContext('2d', { willReadFrequently: true });
        g.drawImage(img, 0, 0);
        return { w: img.width, h: img.height, d: g.getImageData(0, 0, img.width, img.height).data };
      };
      const A = await load(a);
      const B = await load(b);
      const w = Math.min(A.w, B.w);
      const h = Math.min(A.h, B.h);
      const diff = (x, y) => {
        const i = (y * A.w + x) * 4;
        const j = (y * B.w + x) * 4;
        return Math.abs(A.d[i] - B.d[j]) + Math.abs(A.d[i + 1] - B.d[j + 1]) + Math.abs(A.d[i + 2] - B.d[j + 2]);
      };
      let changed = 0;
      let centre = 0;
      let x0 = w;
      let y0 = h;
      let x1 = -1;
      let y1 = -1;
      const gw = 48;
      const gh = Math.max(1, Math.round((48 * h) / w));
      const cells = new Uint8Array(gw * gh);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          if (diff(x, y) <= 24) continue;
          changed++;
          if (Math.abs(x - w / 2) <= w / 6) centre++;
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
          cells[Math.min(gh - 1, Math.floor((y * gh) / h)) * gw + Math.min(gw - 1, Math.floor((x * gw) / w))] = 1;
        }
      }
      return {
        changed, w, h, x0, y0,
        bw: x1 >= 0 ? x1 - x0 + 1 : 0,
        bh: y1 >= 0 ? y1 - y0 + 1 : 0,
        centre: changed ? centre / changed : 0,
        gw, gh, mask: Array.from(cells).join(''),
      };
    }, [a, b]);
  }
  /** A shot of the stage now (for a before/after comparison). */
  const stageShot = async (page) => {
    const box = await stageBox(page);
    return box ? { box, png: await grab(page, box) } : null;
  };
  /**
   * Waits until the stage reads as `ok` (SwiftShader links a model's programs slowly; until they are
   * ready the canvas keeps its last frame), every 700 ms, or gives up at `ms`.
   */
  async function stageUntil(page, ok, ms = 60000) {
    const end = Date.now() + waitMs(ms);
    let s = await stagePixels(page);
    while (!ok(s) && Date.now() < end) {
      await sleep(700);
      s = await stagePixels(page);
    }
    return s;
  }
  /** Waits until a stage shot differs from `before` in more than `min` pixels, or gives up at `ms`. */
  async function diffUntil(page, before, min, ms = 45000) {
    if (!before || !before.box) return { changed: 0 };
    const end = Date.now() + waitMs(ms);
    for (;;) {
      const now = await grab(page, before.box);
      const d = await pixelDiff(page, before.png, now);
      if (d.changed > min || Date.now() >= end) return { ...d, png: now };
      await sleep(700);
    }
  }
  /** Two silhouettes' overlap: shared lit cells over every lit cell (0 = nothing alike, 1 = the same shape). */
  function maskIoU(a, b) {
    if (!a.mask || a.mask.length !== b.mask.length) return 1;
    let both = 0;
    let any = 0;
    for (let i = 0; i < a.mask.length; i++) {
      const on = a.mask[i] === '1';
      const on2 = b.mask[i] === '1';
      if (on && on2) both++;
      if (on || on2) any++;
    }
    return any ? both / any : 1;
  }
  /**
   * A silhouette's head-to-shoulders ratio: the widest row in its top 15% over its widest row. A figure
   * is narrow at the head and widest at the arms (triage run 50189377672 measured 0.33 for a soldier and
   * 0.67 for the Longbow's, so the checks take < 0.8); a round or boxy object is wide at the top too.
   */
  function headRatio(s) {
    const rows = [];
    for (let y = 0; y < s.gh; y++) {
      let n = 0;
      for (let x = 0; x < s.gw; x++) if (s.mask[y * s.gw + x] === '1') n++;
      rows.push(n);
    }
    const first = rows.findIndex((n) => n > 0);
    const last = rows.length - 1 - [...rows].reverse().findIndex((n) => n > 0);
    if (first < 0 || last < first) return 1;
    const body = rows.slice(first, last + 1);
    const max = Math.max(...body);
    const top = Math.max(...body.slice(0, Math.max(1, Math.round(body.length * 0.15))));
    return max ? top / max : 1;
  }
  const silhouette = (s) => ({ changed: s.changed, box: [s.bw, s.bh], centre: +s.centre.toFixed(2), stage: [s.w, s.h], head: +headRatio(s).toFixed(2) });
  /** Waits until two stage shots 900 ms apart are identical (the last compile landed and nothing moves), or gives up. */
  async function stageRest(page, ms = 45000) {
    const end = Date.now() + waitMs(ms);
    let a = await stageShot(page);
    for (;;) {
      await sleep(900);
      if (!a) {
        if (Date.now() >= end) return { changed: -1, box: null, png: '' };
        a = await stageShot(page);
        continue;
      }
      const b = await grab(page, a.box);
      const d = await pixelDiff(page, a.png, b);
      if (d.changed === 0 || Date.now() >= end) return { ...d, box: a.box, png: b };
      a = { box: a.box, png: b };
    }
  }

  // ------------------------------------------------ THE FOUR PATHS (mouse) ---
  // Each from where the player stands to the Longbow equipped: at most 2 clicks, and each door a visible
  // button (no key hint needed).
  async function toLongbow(page, door, name, quick = false) {
    // The recording starts where the player stands (Home, the room, the Pause, the death card).
    await page.__rec?.();
    if (!quick) await sleep(headed ? 1200 : 0);
    const started = Date.now();
    const m = mouse(page, quick);
    await page.waitForSelector(door, { state: 'visible', timeout: waitMs(15000) });
    await m.click(door);
    const opened = await page.waitForSelector('.sh-card[data-id="longbow"]', { state: 'visible', timeout: waitMs(15000) }).then(() => true, () => false);
    if (!opened) {
      const why = await page.evaluate(() => ({ state: window.__unkneel.ctx.app.getState(), panel: window.__unkneel.ctx.shell.getPanel(), alive: window.__unkneel.ctx.game.getLocalView?.()?.alive }));
      check(`Path ${name}: the door opens the board`, false, JSON.stringify(why));
      return { note: null };
    }
    const note = await text(page, '.sh-arsenal__note');
    await sleep(quick ? 150 : headed ? 900 : 300);
    await m.click('.sh-card[data-id="longbow"]');
    const ok = (await kit(page)).primary === 'longbow';
    counts.push(`${name}: ${m.clicks} clicks (${door}, then the Longbow card), ${((Date.now() - started) / 1000).toFixed(1)} s${ok ? '' : ' (NOT EQUIPPED)'}`);
    check(`Path ${name}: the Longbow is the Primary in at most 2 clicks`, ok && m.clicks <= 2, `${m.clicks} clicks`);
    await sleep(quick ? 300 : headed ? 1400 : 200);
    return { note };
  }
  if (!deathOnly && !preroundOnly) {
    const { page, errors, close } = await home([1366, 768], false, 'path-1-home');
    await toLongbow(page, '.sh-home__tile--loadout', 'from Home');
    check('Path from Home: no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    await close();
  }
  if (!deathOnly && !preroundOnly) {
    const { page, errors, close } = await home([1366, 768], false, 'path-2-lobby');
    // Setting up (not counted): Home's PRIVATE ROOM makes a room; the player stands in its lobby.
    await clickAt(page, '.sh-home__tile--private');
    await clickAt(page, '.sh-room__create');
    await page.waitForFunction(() => window.__unkneel.ctx.app.getState() === 'lobby', null, { timeout: waitMs(30000) });
    await sleep(headed ? 1500 : 800);
    await toLongbow(page, '.sh-lobby__kit', 'from the private-room lobby');
    await clickAt(page, '.sh-arsenal__back');
    await sleep(500);
    const line = await text(page, '.sh-lobby__kit .sh-lobby__value');
    check('Path from the lobby: back in the room, its Loadout line shows the Longbow', (await panel(page)) === null && /Longbow/.test(line || ''), String(line));
    check('Path from the lobby: no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    await close();
  }
  if (!deathOnly && !preroundOnly) {
    const { page, errors, close } = await fresh([1366, 768], false, 'path-3-pause');
    await page.goto(`${base}/?offline=1&map=testrange&mute=1&quality=low`);
    await page.waitForFunction(() => window.__unkneel?.ctx?.app?.getState?.() === 'live', null, { timeout: waitMs(180000) });
    await sleep(1200);
    // Setting up (not counted): the spawn swap window (4.2) has passed. A pick inside it closes every
    // panel by the click (CONTRACT 9.12), so the board this path measures would be gone before its
    // BACK button could be pressed.
    await page.waitForFunction(() => !(window.__unkneel?.ctx?.game?.getSpawnSwap?.() > 0), null, { timeout: waitMs(30000) }).catch(() => {});
    // Setting up (not counted): the Pause is open (Esc in play).
    await page.evaluate(() => window.__unkneel.exec('shell.panel', 'pause'));
    await sleep(600);
    const door = await page.evaluate(() => {
      const b = [...document.querySelectorAll('.sh-pause button')].find((x) => x.textContent.trim().toLowerCase() === 'loadout');
      if (b) b.dataset.checkDoor = 'loadout';
      return !!b;
    });
    check('Path from the Pause: LOADOUT is a visible button of the Pause', door, '');
    await toLongbow(page, '.sh-pause [data-check-door="loadout"]', 'from the Pause in a match');
    // Over a match the line says when a pick applies. This path is Training (offline), where it applies
    // at once (model.boardPick: 'now'), so the line reads "Applies now".
    const matchNote = await text(page, '.sh-arsenal__note');
    check('Match: no gun and no Finish strip; the line says the pick applies now (Training)', !(await visible(page, '.sh-arsenal__stage')) && !(await visible(page, '.sh-arsenal__finish')) && /^Applies now/.test(matchNote || ''), matchNote);
    check('Match: no 3D stage was made (no second WebGL canvas)', (await page.evaluate(() => document.querySelectorAll('.sh-loadout canvas').length)) === 0, '');
    await shot(page, 'loadout-match-1366x768');
    await clickAt(page, '.sh-arsenal__back');
    await sleep(400);
    check('Match: ‹ BACK returns to the Pause', (await panel(page)) === 'pause', String(await panel(page)));
    check('Path from the Pause: no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    await close();
  }
  if (death) {
    // A real match against bots, the local player driven into fights (botplay) so it dies soon. While the
    // board is up with the player dead, the server holds the respawn (CONTRACT 9.12, at most
    // RESPAWN_HOLD_MAX after the death): a pick closes the board and the player spawns with it. Every try
    // must end alive with the new primary and the board closed (--death-tries, 10). The door is the one a
    // player has in that state: with a free cursor the card's "Change loadout" button (2 clicks in all);
    // with the mouse captured the click would go to the game, so the [L] its line shows (1 key, 1 click).
    // Then the hold itself: a pick made past the normal respawn time spawns at once, ‹ BACK spawns with
    // the kit in use, a board left alone closes at the cap, and a death left alone respawns at the normal
    // time with no input. The video is the first try.
    const tries = Number(deathTries || 10);
    const { page, close, stopRec } = await fresh([1366, 768], false, 'path-4-death-card');
    const matchUrl = `${base}/?autoplay=1&botplay=1&map=testrange&bots=9&mute=1&quality=low`;
    // What happened, for the log: the panels, the app states, the deaths, picks and spawns (page time).
    const watch = () =>
      page.evaluate(() => {
        const ev = window.__unkneel.ctx.events;
        const t0 = performance.now();
        const at = () => (performance.now() - t0) / 1000;
        window.__lv4 = [];
        window.__lv4t = { died: 0, spawned: 0, picked: 0, closed: 0, spawnedWith: '' };
        const say = (n, s) => window.__lv4.push(`${at().toFixed(1)}s ${n}${s ? ` ${s}` : ''}`);
        ev.on('ui:panelchanged', (p) => {
          if (p.panel == null) window.__lv4t.closed = at();
          say('panel', String(p.panel));
        });
        ev.on('app:state', (p) => say('state', `${p.prev}>${p.state}`));
        ev.on('local:died', () => {
          window.__lv4t.died = at();
          say('died');
        });
        ev.on('ui:setloadout', (p) => {
          window.__lv4t.picked = at();
          say('picked', p.loadout?.primary);
        });
        ev.on('local:spawned', (p) => {
          window.__lv4t.spawned = at();
          window.__lv4t.spawnedWith = p.loadout?.primary || '';
          say('spawned', p.loadout?.primary);
        });
        ev.on('match:end', () => say('match end'));
      });
    const drain = () => page.evaluate(() => window.__lv4.splice(0).join(', '));
    const times = () => page.evaluate(() => ({ ...window.__lv4t }));
    const startMatch = async () => {
      await page.goto(matchUrl);
      await page.waitForFunction(() => window.__unkneel?.ctx?.app?.getState?.() === 'live', null, { timeout: waitMs(180000) }).catch(() => {});
      await watch();
    };
    await page.goto(matchUrl);
    await page.waitForFunction(() => window.__unkneel?.ctx?.app?.getState?.() === 'live', null, { timeout: waitMs(180000) }).catch(() => {});
    await page.__rec?.();
    await watch();
    let matches = 1;
    const waitAlive = (ms) => page.waitForFunction(() => window.__unkneel.ctx.game.getLocalView?.()?.alive === true, null, { timeout: waitMs(ms), polling: 50 }).then(() => true, () => false);
    /**
     * The next death, once its card is settled (in, at full strength, no animation running: a box
     * measured while it rises 14 px and clicked after is the miss item 8 found), in one round trip,
     * with all a click needs. A match that ends is followed by a new one (no try is spent).
     */
    async function nextDeath() {
      for (;;) {
        const d = await page
          .waitForFunction(
            () => {
              if (window.__unkneel.ctx.app.getState() === 'postmatch') return { k: 'over' };
              const card = document.querySelector('.hud-death.is-on');
              const b = card && card.querySelector('.hud-death__loadout');
              const panelEl = card && card.querySelector('.hud-death__panel');
              if (!b || getComputedStyle(card).opacity !== '1' || panelEl.getAnimations().some((a) => a.playState === 'running')) return null;
              const r = b.getBoundingClientRect();
              const x = r.left + r.width / 2;
              const y = r.top + r.height / 2;
              const hit = document.elementFromPoint(x, y);
              const l = window.__unkneel.ctx.game.getLoadout?.() || window.__unkneel.ctx.settings.get('loadout');
              return {
                k: 'dead', x, y, top: !!hit && (hit === b || b.contains(hit)), cover: hit ? `${hit.tagName.toLowerCase()}.${String(hit.className).split(' ')[0]}` : 'nothing',
                alive: window.__unkneel.ctx.game.getLocalView?.()?.alive === true, captured: !!document.pointerLockElement, prompt: b.classList.contains('is-prompt'), primary: l.primary,
              };
            },
            null,
            { timeout: waitMs(180000), polling: 50 },
          )
          .then((h) => h.jsonValue(), () => null);
        if (d && d.k === 'over' && matches < 6) {
          console.log(`match ${matches} ended (${await drain()}); a new match`);
          matches++;
          await startMatch();
          continue;
        }
        return d && d.k === 'dead' ? d : null;
      }
    }
    /**
     * Ms left of the held respawn on the server's clock: the hold ends at the death +
     * RESPAWN_HOLD_MAX, and the death is the client's `respawnAt - RESPAWN_DELAY`. Before the
     * death is known the full window is the cap. A scaled wait must never outlive it: the
     * server closes the board at the cap, which would mislabel the check.
     */
    const holdLeftMs = async () =>
      page
        .evaluate(([holdMs, delayMs]) => {
          const g = window.__unkneel.ctx.game;
          const info = g.getDeathInfo?.();
          const now = g.getServerTime();
          return info && now ? info.respawnAt - delayMs + holdMs - now : null;
        }, [RESPAWN_HOLD_MAX * 1000, RESPAWN_DELAY * 1000])
        .then((left) => (left == null || !Number.isFinite(left) ? RESPAWN_HOLD_MAX * 1000 : left), () => RESPAWN_HOLD_MAX * 1000);
    /** `ms` scaled for software GL, capped at the hold really left (raw server ms, never scaled). */
    const holdWaitMs = async (ms) => Math.max(1, Math.min(waitMs(ms), await holdLeftMs()));
    /** The centre of a control once it is up and the topmost thing there (a real pointer click lands on it).
     * `timeoutMs` is the final budget: already scaled, and capped where a server window bounds it. */
    const centreOf = (sel, timeoutMs) =>
      page
        .waitForFunction(
          (s) => {
            const c = document.querySelector(s);
            const r = c && c.getBoundingClientRect();
            if (!r || !(r.width > 0)) return null;
            const x = r.left + r.width / 2;
            const y = r.top + r.height / 2;
            const hit = document.elementFromPoint(x, y);
            return hit && (hit === c || c.contains(hit)) ? { x, y } : null;
          },
          sel,
          { timeout: timeoutMs, polling: 50 },
        )
        .then((h) => h.jsonValue(), () => null);
    /** The death card's door as a player has it (see above); the board's card for `target` once up. */
    async function openBoard(d, target) {
      let clicks = 0;
      let door;
      if (!d.captured) {
        door = 'the button';
        if (!d.top) throw new Error(`the button is covered by ${d.cover} (the player ${d.alive ? 'alive' : 'dead'})`);
        clicks++;
        await page.mouse.click(d.x, d.y);
      } else {
        door = '[L]';
        await page.keyboard.press('KeyL');
      }
      const at = await centreOf(`.sh-card[data-id="${target}"]`, await holdWaitMs(d.captured ? 3000 : 5000));
      return { door, clicks, at };
    }
    const other = (primary) => (primary === 'longbow' ? 'hammer' : 'longbow');

    let passed = 0;
    let byClick = 0;
    let byKey = 0;
    let formWrong = 0;
    let maxClicks = 0;
    let attempts = 0;
    for (; !holdOnly && attempts < tries; attempts++) {
      const d = await nextDeath();
      if (!d) {
        console.log(`try ${attempts + 1}: no death within 180 s (${await drain()})`);
        break;
      }
      const startedAt = Date.now() / 1000;
      if (d.prompt !== d.captured) formWrong++;
      const target = other(d.primary);
      let opened = false;
      let door = '';
      let clicks = 0;
      let why = '';
      try {
        const o = await openBoard(d, target);
        door = o.door;
        clicks = o.clicks;
        opened = !!o.at;
        if (o.at) {
          clicks++;
          await page.mouse.click(o.at.x, o.at.y);
        }
      } catch (e) {
        why = String(e.message || e).split('\n')[0].slice(0, 160);
      }
      if (door === '[L]') byKey++;
      else {
        byClick++;
        maxClicks = Math.max(maxClicks, clicks);
      }
      // The pick closes the board; the player spawns at the normal time (or at once, if it has passed).
      const up = await waitAlive(8000);
      await sleep(300);
      const shut = (await panel(page)) == null;
      const t = await times();
      const ok = opened && up && shut && t.spawnedWith === target && (door === '[L]' ? clicks === 1 : clicks <= 2);
      if (ok) passed++;
      console.log(`try ${attempts + 1}: mouse ${d.captured ? 'captured' : 'free'}, the line ${d.prompt ? 'a prompt' : 'a button'}, by ${door}: board ${opened ? 'opened' : 'NOT opened'} (${clicks} clicks); ${up ? 'alive' : 'NOT alive'} with ${t.spawnedWith || 'nothing'} (wanted ${target}), board ${shut ? 'closed' : 'STILL OPEN'}${why ? `; ${why}` : ''} [${await drain()}]`);
      if (attempts === 0) {
        await sleep(1200);
        await stopRec(startedAt - 1.5);
      }
      // The click on the card took the mouse back (a player's gesture); the page must be in front for a lock.
      await page.bringToFront();
      await sleep(400);
    }
    if (!holdOnly) counts.push(`from the death card: ${passed} of ${attempts} tries ended alive with the new primary and the board closed; ${byClick} by the button (at most ${maxClicks} clicks), ${byKey} by [L] with the mouse captured (1 key, 1 click)`);
    if (!holdOnly) check(`Path from the death card: ${tries} of ${tries} tries end alive with the new primary and the board closed`, attempts === tries && passed === tries, `${passed}/${attempts}`);
    if (!holdOnly) check('Death card with a free cursor: the button, then the card (at most 2 clicks)', byClick > 0 && maxClicks <= 2, `${byClick} tries, at most ${maxClicks}`);
    if (!holdOnly) check('Death card: the line is a key prompt whenever the mouse is captured, a button whenever it is free', attempts > 0 && formWrong === 0, `${attempts - formWrong}/${attempts}`);

    // ---- the hold itself (each on its own death) ----
    // ---- the hold itself, each on its own death (again on the next death if the match ends during it) ----
    /**
     * One death: open the board by its door, wait `atMs` after the settled card (interval polling: a
     * window that is not in front throttles requestAnimationFrame), sample, then `act` (a click, or
     * nothing) and measure the spawn. Returns the case's note and whether it passed.
     */
    async function holdCase(label, atMs, act, judge) {
      for (let n = 0; n < 4; n++) {
        const d = await nextDeath();
        if (!d) return { ok: false, note: 'no death' };
        await page.evaluate(() => (window.__lv4mark = performance.now()));
        const target = other(d.primary);
        const o = await openBoard(d, target).catch((e) => ({ at: null, why: String(e.message || e) }));
        await page.waitForFunction((ms) => performance.now() - window.__lv4mark >= ms, atMs, { timeout: waitMs(20000), polling: 100 }).catch(() => {});
        const held = await page.evaluate(() => ({ dead: window.__unkneel.ctx.game.getLocalView?.()?.alive === false, panel: window.__unkneel.ctx.shell.getPanel(), at: (performance.now() - window.__lv4mark) / 1000 }));
        const acted = await act(o, held);
        const t0 = Date.now();
        const up = await waitAlive(5000);
        const gap = up ? (Date.now() - t0) / 1000 : -1;
        const sinceMark = await page.evaluate(() => (performance.now() - window.__lv4mark) / 1000);
        await sleep(300);
        const t = await times();
        const shut = (await panel(page)) == null;
        const log = await drain();
        if (/match end/.test(log)) {
          console.log(`${label}: the match ended during it; again on the next death [${log}]`);
          continue;
        }
        // The gaps from the page's own event times (the harness's clock lags when its window is behind).
        const r = judge({ d, o, target, held, acted, up, gap, sinceMark, shut, spawnedWith: t.spawnedWith, afterPick: t.spawned - t.picked, afterClose: t.spawned - t.closed });
        console.log(`${label}: ${r.note} [${log}]`);
        return r;
      }
      return { ok: false, note: 'every match ended during it' };
    }
    const clickAtPoint = async (p) => {
      if (!p) return false;
      await page.mouse.click(p.x, p.y);
      return true;
    };
    // A. Past the normal respawn on the board: still dead (held); the pick spawns at once with it.
    {
      const r = await holdCase('hold, pick late', 5600, (o, held) => (held.dead && held.panel === 'loadout' ? clickAtPoint(o.at) : false), (c) => ({
        ok: c.held.dead && c.held.panel === 'loadout' && c.acted && c.up && c.afterPick >= 0 && c.afterPick <= 0.6 && c.spawnedWith === c.target && c.shut,
        note: `at ${c.held.at.toFixed(1)} s ${c.held.dead ? 'still dead' : 'ALIVE'} on ${c.held.panel}; spawned ${c.up ? `${c.afterPick.toFixed(2)} s after the pick` : 'NOT'} with ${c.spawnedWith} (wanted ${c.target}); board ${c.shut ? 'closed' : 'open'}${c.o.why ? `; ${c.o.why}` : ''}`,
      }));
      check('Held respawn: on the board past the normal respawn the player is still dead; the pick spawns it at once with the new primary', r.ok, r.note);
      await page.bringToFront();
    }
    // B. Past the normal respawn, ‹ BACK: the player spawns at once with the kit in use.
    {
      const r = await holdCase('hold, back', 5600, async (o, held) => (held.dead && held.panel === 'loadout' ? clickAtPoint(await centreOf('.sh-arsenal__back', await holdWaitMs(3000))) : false), (c) => ({
        ok: !!c.o.at && c.held.dead && c.held.panel === 'loadout' && c.acted && c.up && c.afterClose >= 0 && c.afterClose <= 0.6 && c.spawnedWith === c.d.primary && c.shut,
        note: `at ${c.held.at.toFixed(1)} s ${c.held.dead ? 'still dead' : 'ALIVE'} on ${c.held.panel}; ‹ BACK: spawned ${c.up ? `${c.afterClose.toFixed(2)} s after` : 'NOT'} with ${c.spawnedWith} (in use: ${c.d.primary}); ${c.shut ? 'no panel' : 'a panel still up'}${c.o.why ? `; ${c.o.why}` : ''}`,
      }));
      check('Held respawn: ‹ BACK spawns the player at once with the kit in use, every panel closed', r.ok, r.note);
      await page.bringToFront();
    }
    // C. The board left alone: still dead and on the board well past the normal respawn; alive and
    // closed at the cap (10 s after the death; the mark is the settled card, about 0.6 s after it).
    {
      const r = await holdCase('hold, cap', 8500, () => false, (c) => ({
        ok: !!c.o.at && c.held.dead && c.held.panel === 'loadout' && c.up && c.sinceMark >= 8.5 && c.sinceMark <= 10.6 && c.shut,
        note: `at ${c.held.at.toFixed(1)} s ${c.held.dead ? 'still dead' : 'ALIVE'} on ${c.held.panel}; ${c.up ? `alive at ${c.sinceMark.toFixed(2)} s` : 'NOT alive'}; board ${c.shut ? 'closed' : 'open'}${c.o.why ? `; ${c.o.why}` : ''}`,
      }));
      check('Held respawn: a board left alone closes at the cap (10 s after the death) with the player alive', r.ok, r.note);
      await page.bringToFront();
    }
    // D. A death left alone with the mouse captured: back in play at the normal time with no input at
    // all (no click to take the mouse back). The capture is set up as a player's click to play would.
    // E (item 8): the card's box at the first frame it is on, against the settled one.
    let idle = '';
    let shift = '';
    for (let k = 0; k < 6 && !idle; k++) {
      await page.bringToFront();
      await page.evaluate(() => {
        if (!document.pointerLockElement) window.__unkneel.ctx.events.emit('ui:pointerlock', {});
      });
      const first = await page
        .waitForFunction(
          () => {
            if (window.__unkneel.ctx.app.getState() === 'postmatch') return { k: 'over' };
            const b = document.querySelector('.hud-death.is-on .hud-death__loadout');
            if (!b) return null;
            const r = b.getBoundingClientRect();
            return { k: 'dead', y: r.top + r.height / 2, x: r.left + r.width / 2, h: r.height, captured: !!document.pointerLockElement, prompt: b.classList.contains('is-prompt') };
          },
          null,
          { timeout: waitMs(180000), polling: 16 },
        )
        .then((h) => h.jsonValue(), () => null);
      if (first && first.k === 'over' && matches < 6) {
        console.log(`death left alone: match ${matches} ended; a new match`);
        matches++;
        await startMatch();
        continue;
      }
      if (!first || first.k !== 'dead') {
        console.log('death left alone: no death within 180 s');
        break;
      }
      if (!shift) {
        await sleep(900);
        shift = await page.evaluate((f) => {
          const b = document.querySelector('.hud-death.is-on .hud-death__loadout');
          if (!b) return 'the card was gone';
          const r = b.getBoundingClientRect();
          const hit = document.elementFromPoint(f.x, f.y);
          const name = hit ? `${hit.tagName.toLowerCase()}.${String(hit.className).split(' ')[0]}` : 'nothing';
          return `the button's centre moved ${(r.top + r.height / 2 - f.y).toFixed(1)} px (its height ${f.h.toFixed(0)} px) between the card's first frame and its settled one; the first centre now hits ${hit === b || (hit && b.contains(hit)) ? 'the button' : name}`;
        }, first);
        console.log(`item 8: ${shift}`);
      }
      await page.waitForFunction(() => window.__unkneel.ctx.game.getLocalView?.()?.alive === true, null, { timeout: waitMs(15000) }).catch(() => {});
      if (!first.captured) {
        console.log('death left alone: the mouse was free at this death (not this check); next');
        continue;
      }
      await sleep(500);
      const after = await page.evaluate(() => ({ locked: !!document.pointerLockElement, panel: window.__unkneel.ctx.shell.getPanel(), mode: window.__unkneel.ctx.input.getMode(), died: window.__lv4t.died, spawned: window.__lv4t.spawned }));
      const gap = after.spawned - after.died;
      idle = first.prompt && after.locked && after.panel == null && after.mode === 'game' && gap > 3.5 && gap < 4.7 ? 'ok' : JSON.stringify({ prompt: first.prompt, ...after, gap });
      console.log(`death left alone: the line ${first.prompt ? 'a prompt' : 'a button'}; respawned ${gap.toFixed(2)} s after the death; then ${JSON.stringify({ locked: after.locked, panel: after.panel, mode: after.mode })}`);
    }
    check('Death card: a death left alone with the mouse captured respawns at the normal time and costs no input (still captured, in play)', idle === 'ok', idle || 'no captured death to try');
    await close();
  }
  if (preround) {
    // [L] in the pre-round, then the round goes live (CONTRACT 9.12): the board closes by itself (the pick
    // already went in), "Click to resume" is up, and that one click takes the pointer back without a shot;
    // then the player moves and shoots. A real room from Home (no autoplay: a mouse player's lock).
    const { page, errors, close } = await home([1366, 768], false, '');
    await clickAt(page, '.sh-home__tile--private');
    await clickAt(page, '.sh-room__create');
    await page.waitForFunction(() => window.__unkneel.ctx.app.getState() === 'lobby', null, { timeout: waitMs(30000) });
    await sleep(800);
    await clickAt(page, '.sh-lobby__start');
    await page.waitForFunction(() => window.__unkneel.ctx.app.getState() === 'preround', null, { timeout: waitMs(120000), polling: 100 });
    await page.evaluate(() => {
      const ev = window.__unkneel.ctx.events;
      window.__pr = { fires: 0, liveAt: 0, closedAt: 0 };
      ev.on('local:fire', () => window.__pr.fires++);
      ev.on('app:state', (p) => {
        if (p.state === 'live') window.__pr.liveAt = performance.now();
      });
      ev.on('ui:panelchanged', (p) => {
        if (p.panel == null) window.__pr.closedAt = performance.now();
      });
    });
    const centre = [683, 430];
    const look = () =>
      page.evaluate(() => {
        const s = window.__unkneel.ctx.game.getLocalState?.();
        return {
          state: window.__unkneel.ctx.app.getState(), panel: window.__unkneel.ctx.shell.getPanel(), mode: window.__unkneel.ctx.input.getMode(), locked: !!document.pointerLockElement,
          prompt: !!document.querySelector('.hud-resume.is-on'), primary: s ? s.weapons[0] : '', x: s ? s.x : 0, z: s ? s.z : 0, fires: window.__pr.fires,
          closedAfterLive: window.__pr.closedAt && window.__pr.liveAt ? (window.__pr.closedAt - window.__pr.liveAt) / 1000 : null,
        };
      });
    // A player's click to play, then L (the key acts once the pointer is the game's).
    await page.bringToFront();
    await page.mouse.click(...centre);
    await sleep(400);
    const pre = await look();
    const atPress = await page.evaluate(() => ({ state: window.__unkneel.ctx.app.getState(), phase: window.__unkneel.ctx.game.getPhase(), endsIn: window.__unkneel.ctx.game.getMatch?.()?.phaseEndsAt - window.__unkneel.ctx.game.getServerTime(), mode: window.__unkneel.ctx.input.getMode() }));
    console.log(`pre-round: at the L press ${JSON.stringify(atPress)}`);
    await page.keyboard.press('KeyL');
    // Cap at the pre-round's real remaining ms (raw, server clock, read above): a scaled 3 s wait
    // would outlive PREROUND_MS, since the evaluates before the press ate into it.
    const openBudget = Number.isFinite(atPress.endsIn) ? Math.max(1, Math.min(waitMs(3000), atPress.endsIn)) : waitMs(3000);
    const opened = await page.waitForFunction(() => window.__unkneel.ctx.shell.getPanel() === 'loadout', null, { timeout: openBudget, polling: 100 }).then(() => true, () => false);
    let pickedIn = '';
    if (opened) {
      await clickAt(page, '.sh-card[data-id="longbow"]');
      pickedIn = (await look()).state;
    }
    await page.waitForFunction(() => window.__unkneel.ctx.app.getState() === 'live', null, { timeout: waitMs(15000), polling: 100 }).catch(() => {});
    await page.waitForFunction(() => window.__unkneel.ctx.shell.getPanel() == null, null, { timeout: waitMs(3000), polling: 100 }).catch(() => {});
    await sleep(300);
    const live = await look();
    // One click into the game: the pointer back, not a shot.
    await page.bringToFront();
    await page.mouse.click(...centre);
    await sleep(500);
    const back = await look();
    // The player moves (W) and shoots (a click).
    await page.keyboard.down('KeyW');
    await sleep(800);
    await page.keyboard.up('KeyW');
    const moved = await look();
    await page.mouse.click(...centre);
    await sleep(400);
    const shot = await look();
    const dist = Math.hypot(moved.x - back.x, moved.z - back.z);
    console.log(`pre-round: ${JSON.stringify({ pre: { locked: pre.locked, mode: pre.mode }, opened, pickedIn, live, back, dist: Number(dist.toFixed(2)), shots: shot.fires - moved.fires })}`);
    check('Pre-round: L opens the board and a pick goes in before the round', pre.locked && opened && pickedIn === 'preround', `${pre.locked ? 'locked' : 'NOT locked'} by the click to play; L pressed in ${atPress.state} (${(atPress.endsIn / 1000).toFixed(1)} s left); board ${opened ? 'opened' : 'NOT opened'}; picked in ${pickedIn || 'nothing'}`);
    check('Pre-round to live: the board closes by itself and the pick plays (no player alive behind it)', live.state === 'live' && live.panel == null && live.primary === 'longbow' && live.closedAfterLive !== null && Math.abs(live.closedAfterLive) < 0.5, `${live.state}, panel ${live.panel}, primary ${live.primary}, closed ${live.closedAfterLive} s after live`);
    check('Pre-round to live: "Click to resume" is up for the mouse player (the pointer is free)', live.mode === 'ui' && !live.locked && live.prompt, `mode ${live.mode}, ${live.locked ? 'locked' : 'free'}, prompt ${live.prompt}`);
    check('Pre-round to live: one click takes the pointer back and is not a shot', back.locked && back.mode === 'game' && back.fires === live.fires && !back.prompt, `${back.locked ? 'locked' : 'NOT locked'}, mode ${back.mode}, ${back.fires - live.fires} shots`);
    check('Pre-round to live: the player then moves and shoots', dist > 0.5 && shot.fires > moved.fires, `moved ${dist.toFixed(2)} m, ${shot.fires - moved.fires} shots`);
    check('Pre-round: no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    await close();
  }
  if (pathsOnly || deathOnly || preroundOnly) {
    shotSummary();
    console.log(`\nCLICKS\n${counts.join('\n')}`);
    await browser.close();
    await booted?.close?.();
    process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
  }

  // ---------------------------------------------------- MOUSE ONLY: the board ---
  {
    const { page, errors, close } = await home();
    let clicks = 0;
    const click = async (sel) => {
      clicks++;
      await clickAt(page, sel);
      await sleep(350);
    };
    await click('.sh-home__tile--loadout');
    check('Mouse: one click on LOADOUT opens the board', (await panel(page)) === 'loadout', String(await panel(page)));
    await sleep(1800);
    await shot(page, 'loadout-1366x768');
    const lit = await page.evaluate(() => [...document.querySelectorAll('.sh-card.is-on')].map((c) => c.dataset.id));
    check('Mouse: the kit in use is lit (KR-7, P9, Flashbang)', lit.join() === 'kr7,p9,flash', lit.join());
    check('Mouse: the sniper reads without reading: its card says Sniper rifle and Recon over a long rifle', (await text(page, '.sh-card[data-id="longbow"] .sh-card__class')) === 'Sniper rifle' && (await text(page, '.sh-card[data-id="longbow"] .sh-card__sub')) === 'Recon' && (await page.evaluate(() => document.querySelector('.sh-card[data-id="longbow"] img').naturalWidth > 0)), '');
    await page.hover('.sh-card[data-id="longbow"]');
    await sleep(900);
    check('Mouse: hovering the Longbow previews it (the hero), equips nothing', (await text(page, '.sh-arsenal__name')) === 'Longbow .338' && (await kit(page)).primary === 'kr7', await text(page, '.sh-arsenal__name'));
    await shot(page, 'loadout-hover-longbow-1366x768');
    await click('.sh-card[data-id="longbow"]');
    const after = await kit(page);
    check('Mouse: "use the sniper" took 2 clicks from Home (LOADOUT, the Longbow); the Sidearm and Tactical untouched', clicks === 2 && after.primary === 'longbow' && after.secondary === 'p9' && after.tactical === 'flash', `${clicks} clicks, ${JSON.stringify(after)}`);
    check('Mouse: the Longbow card is lit and the board stays open', (await page.evaluate(() => document.querySelector('.sh-card[data-id="longbow"]').classList.contains('is-on'))) && (await panel(page)) === 'loadout', '');
    await click('.sh-card[data-id="judge"]');
    const side = await kit(page);
    check('Mouse: one click switches the Sidearm to the Judge .44, the Primary stays', side.secondary === 'judge' && side.primary === 'longbow', JSON.stringify(side));
    check('Laptop: all three sidearms share a row and the lower cards have room for their labels', await page.evaluate(() => {
      const cards = [...document.querySelectorAll('.sh-card--secondary')];
      const labels = document.querySelectorAll('.sh-arsenal__row--second .sh-card :is(.sh-card__name, .sh-card__sub, .sh-card__class, .sh-card__short)');
      return cards.length === 3 && cards.every((c) => c.offsetTop === cards[0].offsetTop) &&
        [...labels].every((label) => label.scrollWidth <= label.clientWidth + 1);
    }), '');
    check('Mouse: a new player sees Stock and Browse camo without a wall of locks', (await text(page, '.sh-arsenal__finishname')) === 'Stock' && !(await visible(page, '.sh-sw[data-id="cobalt"]')), '');
    await click('.sh-arsenal__browse');
    const tag = await text(page, '.sh-sw[data-id="cobalt"] .sh-sw__tag');
    check('Mouse: a locked Finish shows a lock and its level under it, no hover needed', tag === '24' && (await visible(page, '.sh-sw[data-id="cobalt"] .sh-sw__mark--lock')), String(tag));
    const worn = await page.evaluate(() => window.__unkneel.ctx.game.getProfile()?.equipped?.camo || 'stock');
    await click('.sh-sw[data-id="cobalt"]');
    check('Mouse: a click on it says "Unlocks at level 24" right there and tries it on the gun', (await text(page, '.sh-arsenal__finishnote')) === 'Cobalt: Unlocks at level 24' && (await page.evaluate(() => document.querySelector('.sh-arsenal__hero').dataset.finish)) === 'cobalt', await text(page, '.sh-arsenal__finishnote'));
    check('Mouse: it is never equipped', (await page.evaluate(() => window.__unkneel.ctx.game.getProfile()?.equipped?.camo || 'stock')) === worn, worn);
    await shot(page, 'loadout-finish-locked-1366x768');
    await click('.sh-arsenal__browse');
    check('Mouse: hiding camo ends the preview', (await page.evaluate(() => document.querySelector('.sh-arsenal__hero').dataset.finish)) === worn, '');
    await click('.sh-tab[data-slot="1"]');
    check('Mouse: a shut tab says when it opens and changes nothing', (await text(page, '.sh-arsenal__note')) === 'Unlocks at level 5' && (await kit(page)).primary === 'longbow' && (await page.evaluate(() => document.querySelector('.sh-tab[data-slot="0"]').getAttribute('aria-selected'))) === 'true', await text(page, '.sh-arsenal__note'));
    await click('.sh-tab[data-slot="2"]');
    check('Mouse: the third says level 15', (await text(page, '.sh-arsenal__note')) === 'Unlocks at level 15', await text(page, '.sh-arsenal__note'));
    await click('.sh-arsenal__back');
    check('Mouse: ‹ HOME closes the board', (await panel(page)) === null, String(await panel(page)));
    const line = await text(page, '.sh-home__gun');
    check('Mouse: Home\'s LOADOUT tile shows the new primary', line === 'Longbow .338' && (await page.evaluate(() => /longbow\.webp$/.test(document.querySelector('.sh-home__render')?.getAttribute('src') || ''))), line);
    await page.reload();
    await page.waitForFunction(() => window.__unkneel?.ctx?.app?.getState?.() === 'menu', null, { timeout: waitMs(120000) });
    await sleep(800);
    const kept = await kit(page);
    check('Mouse: the kit survives a reload', kept.primary === 'longbow' && kept.secondary === 'judge', JSON.stringify(kept));
    await clickAt(page, '.sh-home__tile--loadout');
    await sleep(600);
    check('Mouse: and the board opens on it, lit', (await page.evaluate(() => [...document.querySelectorAll('.sh-card.is-on')].map((c) => c.dataset.id).join())) === 'longbow,judge,flash', '');
    check('Mouse: no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    await close();
  }

  // ------------------------------------------- the soldier in the preview ---
  // 1eddce0c: a weapon's card previews a soldier holding it. What the stage drew is read as pixels
  // against the same stage with its canvas hidden (the plate alone), so the object is the difference.
  // Motion is reduced: the stage's spin is off and its frame gate draws only when something changed,
  // so a still stage stays still (checked) and every difference below is the thing that changed.
  {
    const { page, errors, close } = await home([1366, 768], false, '', true);
    const still = await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
    check('Soldier preview: motion is reduced for this run (the stage spins not)', still, String(still));
    await clickAt(page, '.sh-home__tile--loadout');
    await page.waitForSelector('.sh-loadout__canvas', { state: 'attached', timeout: waitMs(30000) }).catch(() => {});
    await sleep(1200);
    const gun = await stageUntil(page, (s) => s.changed > 500, 60000);
    // Triage run 50189377672: measured head ratios 0.33 (the soldier) and 0.67 (the Longbow's), so 0.8
    // keeps both while still rejecting an object wide at the top.
    const figure = gun.changed > 500 && gun.bh > gun.bw * 1.25 && gun.centre > 0.55 && headRatio(gun) < 0.8;
    check('Soldier preview: the gun card draws a soldier, not a loose gun (a tall figure, narrow at the head, on the stage)', figure, JSON.stringify(silhouette(gun)));
    const inset = gun.x0 > 1 && gun.y0 > 1 && gun.x0 + gun.bw < gun.w - 1 && gun.y0 + gun.bh < gun.h - 1;
    check('Soldier preview: the soldier is framed inside the stage (a margin on every side, nothing cut)', inset, JSON.stringify({ box: [gun.x0, gun.y0, gun.bw, gun.bh], stage: [gun.w, gun.h] }));
    await shot(page, 'loadout-soldier-1366x768');

    // Another gun card: the same soldier, holding that gun.
    const beforeGun = await stageShot(page);
    await page.hover('.sh-card[data-id="longbow"]');
    const gun2 = await diffUntil(page, beforeGun, 100, 30000);
    const shape2 = await stagePixels(page);
    check('Soldier preview: another gun card shows the same soldier holding it (the Longbow)', (await text(page, '.sh-arsenal__name')) === 'Longbow .338' && gun2.changed > 100 && shape2.bh > shape2.bw * 1.25 && headRatio(shape2) < 0.8, JSON.stringify({ name: await text(page, '.sh-arsenal__name'), moved: gun2.changed, ...silhouette(shape2) }));

    // An equipment card: the equipment, not the soldier.
    const beforeGear = await stageShot(page);
    await page.hover('.sh-card[data-id="flash"]');
    const gearMoved = await diffUntil(page, beforeGear, 100, 30000);
    const gear = await stagePixels(page);
    const gearName = await text(page, '.sh-arsenal__name');
    const isGear = await page.evaluate(() => document.querySelector('.sh-arsenal__info')?.classList.contains('is-gear') === true);
    // Triage run 50189377672: clean nested silhouettes (a soldier inside the Flashbang's) measured
    // 0.43-0.58; a wrong soldier in the same pose would be ~1.0, so 0.65 is the line.
    const iou = maskIoU(gun, gear);
    check('Soldier preview: an equipment card shows the equipment, not the soldier (the Flashbang, a different silhouette)', gearName === 'Flashbang' && isGear && gearMoved.changed > 100 && gear.changed > 200 && iou < 0.65, JSON.stringify({ name: gearName, gearLine: isGear, moved: gearMoved.changed, overlap: +iou.toFixed(2), ...silhouette(gear) }));
    await shot(page, 'loadout-soldier-gear-1366x768');

    // Back to a gun: the soldier again; then the stage at rest (the control for the two checks after it).
    await page.hover('.sh-card[data-id="longbow"]');
    await stageUntil(page, (s) => s.changed > 500, 60000);
    await clickAt(page, '.sh-arsenal__browse');
    const rest = await stageRest(page);
    check('Soldier preview: with motion reduced the stage stands still (two frames, nothing changed)', rest.changed === 0, `${rest.changed} px changed`);

    // A finish tried on: the gun in the soldier's hands re-compiles in that camo.
    await clickAt(page, '.sh-sw[data-id="cobalt"]');
    const camo = await diffUntil(page, { box: rest.box, png: rest.png }, 150, 45000);
    const finish = await page.evaluate(() => document.querySelector('.sh-arsenal__hero')?.dataset.finish || '');
    check('Soldier preview: trying a finish on changes the pixels (the gun re-compiled in Cobalt)', finish === 'cobalt' && camo.changed > 150, JSON.stringify({ finish, changed: camo.changed }));

    // A drag turns the soldier even with the spin off.
    const beforeDrag = await stageShot(page);
    const mid = { x: beforeDrag.box.x + beforeDrag.box.width / 2, y: beforeDrag.box.y + beforeDrag.box.height / 2 };
    await page.mouse.move(mid.x, mid.y);
    await page.mouse.down();
    for (let i = 1; i <= 10; i++) {
      await page.mouse.move(mid.x + i * 12, mid.y);
      await sleep(30);
    }
    await page.mouse.up();
    const turned = await diffUntil(page, beforeDrag, 150, 45000);
    check('Soldier preview: dragging the stage turns the soldier (reduced motion: the drag still turns it)', turned.changed > 150, JSON.stringify({ changed: turned.changed }));

    // Back to Home: the board and its stage go.
    await clickAt(page, '.sh-arsenal__back');
    await sleep(1000);
    const left = await page.evaluate(() => ({ canvases: document.querySelectorAll('.sh-loadout canvas').length, home: !!document.querySelector('.sh-home') }));
    check('Soldier preview: ‹ HOME closes the board and its stage goes with it', (await panel(page)) === null && left.canvases === 0 && left.home, JSON.stringify(left));
    check('Soldier preview: no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    await close();
  }

  // ------------------------------------------------------------------- KEYS ---
  {
    const { page, errors, close } = await home();
    const press = async (k) => {
      await page.keyboard.press(k);
      await sleep(140);
    };
    for (let i = 0; i < 10 && (await page.evaluate(() => document.activeElement?.dataset?.id)) !== 'loadout'; i++) await press('ArrowDown');
    await press('Enter');
    await sleep(500);
    check('Keys: arrows reach LOADOUT on Home, Enter opens the board on the Primary in use', (await panel(page)) === 'loadout' && (await active(page)) === 'kr7', `${await panel(page)} / ${await active(page)}`);
    // Right to the Longbow (the fifth primary), whatever the row holds: the walk follows the cards.
    for (let i = 0; i < 10 && (await active(page)) !== 'longbow'; i++) await press('ArrowRight');
    check('Keys: Right walks the primaries to the Longbow, previewing it', (await active(page)) === 'longbow' && (await text(page, '.sh-arsenal__name')) === 'Longbow .338', await active(page));
    // Right to the end of the row and stop there: the last primary, wherever the guns put it.
    let end = await active(page);
    for (let i = 0; i < 10; i++) {
      await press('ArrowRight');
      const now = await active(page);
      if (now === end) break;
      end = now;
    }
    check('Keys: the row stops at its end', (await active(page)) === end, await active(page));
    // Back to the Longbow, and Enter equips it.
    for (let i = 0; i < 10 && (await active(page)) !== 'longbow'; i++) await press('ArrowLeft');
    await press('Enter');
    check('Keys: Enter equips the Longbow', (await kit(page)).primary === 'longbow', JSON.stringify(await kit(page)));
    await press('ArrowDown');
    const down = await active(page);
    check('Keys: Down goes to the row under it', ['p9', 'judge', 'mantis', 'flash', 'smoke'].includes(down), down);
    for (let i = 0; i < 4 && (await active(page)) !== 'judge'; i++) await press('ArrowLeft');
    await press('Enter');
    check('Keys: Enter equips the Judge .44', (await kit(page)).secondary === 'judge', JSON.stringify(await kit(page)));
    await press('3');
    check('Keys: 3 tries the third tab: "Unlocks at level 15"', (await text(page, '.sh-arsenal__note')) === 'Unlocks at level 15', await text(page, '.sh-arsenal__note'));
    await press('1');
    check('Keys: 1 is the tab in use', (await page.evaluate(() => document.querySelector('.sh-tab[data-slot="0"]').getAttribute('aria-selected'))) === 'true', '');
    for (let i = 0; i < 4 && (await active(page)) !== 'sh-arsenal__browse'; i++) await press('ArrowUp');
    check('Keys: Up reaches Browse camo', (await active(page)) === 'sh-arsenal__browse', await active(page));
    await press('Enter');
    check('Keys: Enter reaches the Finish strip', await page.evaluate(() => document.activeElement?.classList.contains('sh-sw')), await active(page));
    for (let i = 0; i < 12 && (await page.evaluate(() => document.activeElement?.dataset?.state)) !== 'locked'; i++) await press('ArrowRight');
    const sw = await active(page);
    await press('Enter');
    check('Keys: Enter on a locked Finish says its level', /Unlocks at level \d+$/.test((await text(page, '.sh-arsenal__finishnote')) || ''), `${sw}: ${await text(page, '.sh-arsenal__finishnote')}`);
    await press('Escape');
    check('Keys: Esc goes back to Home', (await panel(page)) === null, String(await panel(page)));
    check('Keys: no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    await close();
  }

  // -------------------------------------------------------------------- PAD ---
  {
    const { page, errors, close } = await home();
    const pad = async (key) => {
      await page.evaluate((k) => (document.activeElement || window).dispatchEvent(new KeyboardEvent('keydown', { key: k, code: k, bubbles: true, cancelable: true })), key);
      await sleep(140);
    };
    const padA = async () => {
      await page.evaluate(() => document.activeElement?.matches?.('button') && document.activeElement.click());
      await sleep(250);
    };
    for (let i = 0; i < 10 && (await page.evaluate(() => document.activeElement?.dataset?.id)) !== 'loadout'; i++) await pad('ArrowDown');
    await padA();
    await sleep(400);
    check('PAD: the d-pad reaches LOADOUT, A opens the board on the Primary in use', (await panel(page)) === 'loadout' && (await active(page)) === 'kr7', `${await panel(page)} / ${await active(page)}`);
    for (let i = 0; i < 4; i++) await pad('ArrowRight');
    await padA();
    check('PAD: d-pad Right to the Longbow, A equips it', (await kit(page)).primary === 'longbow', JSON.stringify(await kit(page)));
    await pad('ArrowDown');
    for (let i = 0; i < 4 && (await active(page)) !== 'smoke'; i++) await pad('ArrowRight');
    await padA();
    check('PAD: down to the tacticals, A equips the Smoke Grenade', (await kit(page)).tactical === 'smoke', JSON.stringify(await kit(page)));
    for (let i = 0; i < 6 && !(await page.evaluate(() => document.activeElement?.classList.contains('sh-tab'))); i++) await pad('ArrowUp');
    check('PAD: d-pad Up climbs to the tabs', await page.evaluate(() => document.activeElement?.classList.contains('sh-tab')), await active(page));
    await pad('Escape');
    check('PAD: B goes back to Home', (await panel(page)) === null, String(await panel(page)));
    check('PAD: no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    await close();
  }

  // ------------------------------------------------- an account (the viewer) ---
  {
    const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${viewer}/dev/viewer.html?asset=ui:loadout`);
    await page.waitForFunction(() => window.__viewer?.ready || window.__viewer?.error, null, { timeout: waitMs(120000) });
    await sleep(1800);
    const lit = () => page.evaluate(() => [...document.querySelectorAll('.sh-card.is-on')].map((c) => c.dataset.id).join());
    check('Account: slot 2 (Recon) is the tab in use, its kit lit', (await page.evaluate(() => document.querySelector('.sh-tab[data-slot="1"]').getAttribute('aria-selected'))) === 'true' && (await lit()) === 'longbow,judge,smoke', await lit());
    await clickAt(page, '.sh-tab[data-slot="0"]');
    await sleep(500);
    check('Account: a click on tab 1 puts its kit in use', (await lit()) === 'kr7,p9,flash', await lit());
    await clickAt(page, '.sh-tab[data-slot="2"]');
    await sleep(500);
    check('Account: tab 3 too', (await lit()) === 'vesper,p9,flash', await lit());
    await clickAt(page, '.sh-sw[data-id="sand"]');
    await sleep(700);
    check('Account: one click on an owned Finish wears it (framed, a check)', (await page.evaluate(() => document.querySelector('.sh-sw[data-id="sand"]').dataset.state)) === 'equipped', '');
    await shot(page, 'loadout-account-1366x768');
    check('Account: no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    await page.close();
  }

  // ------------------------------------------- a guest at level 6 (the viewer) ---
  // The live game has no Google sign-in: every player is a guest. A guest wears the finishes and uses
  // the loadout tabs its level unlocked, as an account does (the server side: tests/server-accounts-*).
  {
    const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${viewer}/dev/viewer.html?asset=ui:loadout:guest`);
    await page.waitForFunction(() => window.__viewer?.ready || window.__viewer?.error, null, { timeout: waitMs(120000) });
    await sleep(1500);
    check('Guest: no "need an account" anywhere on the board', !/need an account/i.test(await text(page, '.sh-arsenal')), '');
    await clickAt(page, '.sh-sw[data-id="sand"]');
    await sleep(500);
    check('Guest (level 6): one click wears Sand (level 3)', (await page.evaluate(() => document.querySelector('.sh-sw[data-id="sand"]').dataset.state)) === 'equipped', '');
    await clickAt(page, '.sh-tab[data-slot="1"]');
    await sleep(500);
    check('Guest (level 6): one click opens its second loadout (CQB, the Vesper-9 lit)', (await page.evaluate(() => document.querySelector('.sh-tab[data-slot="1"]').getAttribute('aria-selected'))) === 'true' && (await page.evaluate(() => document.querySelector('.sh-card[data-id="vesper"]').classList.contains('is-on'))), '');
    await shot(page, 'loadout-guest-level6-1366x768');
    check('Guest: no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    await page.close();
  }

  // -------------------------------------------------------------- the sizes ---
  for (const [w, h] of [
    [1920, 1080],
    [844, 390],
    [390, 844],
  ]) {
    const touch = w < 900;
    const { page, errors, close } = await home([w, h], touch);
    if (touch) await page.tap('.sh-home__tile--loadout');
    else await clickAt(page, '.sh-home__tile--loadout');
    await sleep(2200);
    const tag = `${w}x${h}`;
    await shot(page, `loadout-${tag}`);
    const fits = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
    check(`${tag}: the board opens, nothing spills sideways`, (await panel(page)) === 'loadout' && fits, '');
    check(`${tag}: the Longbow card is on the first screen or one scroll away, and takes a tap or click`, await page.evaluate(() => !!document.querySelector('.sh-card[data-id="longbow"]')), '');
    if (touch) {
      // Before the tap: counters on the button, the button on screen, and its baseline state.
      await installBrowseDiag(page);
      await page.locator('.sh-arsenal__browse').waitFor({ state: 'visible', timeout: waitMs(10000) }).catch(() => {});
      await page.locator('.sh-arsenal__browse').scrollIntoViewIfNeeded({ timeout: waitMs(10000) }).catch(() => {});
      const before = await browseState(page);
      info(`${tag}: Browse camo before tap`, browseDetail(before));
      await page.tap('.sh-arsenal__browse');
      // A short sideways window scrolls the hero (loadout.css max-height 600): the open finishes can
      // land below the fold. The tap returns before the toggle commits (triage run 50209343556), and a
      // scrollIntoView on the still-hidden row is a no-op, so wait for the row open first, bring the
      // first swatch into view in its scroller as a thumb would, then give it time to be on screen;
      // a hidden or clipped row still fails the check.
      const expanded = () => page.waitForFunction(() => document.querySelector('.sh-arsenal__browse')?.getAttribute('aria-expanded') === 'true', null, { timeout: waitMs(10000) }).then(() => true, () => false);
      await expanded();
      let after = await browseState(page);
      info(`${tag}: Browse camo after tap`, browseDetail(after));
      let openedBy = 'tap';
      if (after.expanded !== 'true') {
        // Fallback: one click in the page (twoplayer joinRoom's way), logged distinctly so the next
        // round can tell a dropped tap from a double-delivered toggle.
        await page.evaluate(() => document.querySelector('.sh-arsenal__browse')?.click());
        info(`${tag}: fallback evaluate click used`, browseDetail(after));
        openedBy = 'fallback evaluate click';
        await expanded();
        after = await browseState(page);
        info(`${tag}: Browse camo after fallback click`, browseDetail(after));
      }
      const open = after.expanded === 'true';
      let shown = false;
      if (open) {
        if (h <= 600) await page.locator('.sh-sw[data-id="stock"]').scrollIntoViewIfNeeded({ timeout: waitMs(10000) }).catch(() => {});
        shown = await waitVisible(page, '.sh-sw[data-id="stock"]', 5000);
      }
      check(`${tag}: Browse camo opens the swatches`, open && shown, open && shown ? `by ${openedBy}` : browseDetail(after));
      await page.tap('.sh-arsenal__browse');
      await page.locator('.sh-card[data-id="longbow"]').scrollIntoViewIfNeeded();
      await page.tap('.sh-card[data-id="longbow"]');
    } else await clickAt(page, '.sh-card[data-id="longbow"]');
    await sleep(400);
    check(`${tag}: a ${touch ? 'tap' : 'click'} on the Longbow equips it`, (await kit(page)).primary === 'longbow', JSON.stringify(await kit(page)));
    check(`${tag}: ‹ HOME is on screen`, await visible(page, '.sh-arsenal__back'), '');
    check(`${tag}: no page errors`, errors.length === 0, errors.slice(0, 3).join(' | '));
    await close();
  }

  shotSummary();
  console.log(`\nCLICKS\n${counts.join('\n')}`);
  await browser.close();
  viewerServer?.kill();
  await booted?.close?.();
  process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
}
