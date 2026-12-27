// The static boot splash (client/index.html, CONTRACT 7.1), v4: the first frame a portal iframe shows.
// Frame 0 is the menu's own picture (an inline placeholder, sharpened by the still) with the logo
// mark centred, inlined from its slot (no request, no font); one thin line under it, monotonic and
// eased, with no percentage and no words. Ready: the mark glides onto Home's. After 8 s one honest
// line; on a failure Couldn't load and RETRY, never an endless line.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { createStaticHandler } from '../server/static.js';
import { GAME_NAME } from '../shared/constants.js';

// Served bytes, not source (Tier 6.1): a temp dist carries the real client/index.html and the real
// static handler answers GET / — every assert below reads what players download (name tokens filled).
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const splashDir = await mkdtemp(join(tmpdir(), 'unkneel-boot-'));
const splashDist = join(splashDir, 'dist');
await mkdir(splashDist, { recursive: true });
await cp(join(ROOT, 'client', 'index.html'), join(splashDist, 'index.html'));
const splashServer = createServer(createStaticHandler(splashDist));
await new Promise((done) => splashServer.listen(0, '127.0.0.1', done));
let html;
try {
  html = await (await fetch(`http://127.0.0.1:${splashServer.address().port}/`)).text();
} finally {
  await new Promise((done) => splashServer.close(done));
  await rm(splashDir, { recursive: true, force: true });
}
const style = /<style>([\s\S]*?)<\/style>/.exec(html)?.[1] || '';
const splash = /<div id="boot-splash"[\s\S]*?<\/script>/.exec(html)?.[0] || '';
const controller = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).find((s) => s.includes('__bootLand')) || '';

test('frame 0: the menu\'s picture, the logo mark and the wordmark inlined from their slots, one line; no words, no percentage', () => {
  for (const id of ['boot-splash', 'boot-bg', 'boot-plate', 'boot-mark', 'boot-word', 'boot-fill', 'boot-note', 'boot-fail', 'boot-retry']) {
    assert.ok(html.includes(`id="${id}"`), `index.html declares #${id}`);
  }
  for (const gone of ['boot-stage', 'boot-pct']) assert.ok(!html.includes(gone), `no ${gone}: no stage words, no percentage`);
  assert.match(splash, /<div class="boot-mark" id="boot-mark" aria-hidden="true"><!--brand:logo-mark--><\/div>/, 'the mark comes from the logo-mark slot (tools/brandSlots.mjs inlines it)');
  // firstmin-1: the loading screen had no game name. The wordmark under the mark, from its slot: no request, no font.
  assert.match(splash, /<div class="boot-word" id="boot-word" aria-hidden="true"><!--brand:wordmark--><\/div>/, 'the name, from the wordmark slot');
  assert.doesNotMatch(splash, /__GAME_NAME_HEAD__/, 'the name is never typed in the UI font');
  // The placeholder: a small JPEG inline in the style, so frame 0 is the picture with no request.
  const ph = /url\("(data:image\/jpeg;base64,[^"]+)"\)/.exec(style)?.[1] || '';
  assert.ok(ph.length > 200 && ph.length <= 2048, `an inline placeholder of at most 2 KB (${ph.length})`);
  assert.match(style, /\.boot-fill\s*\{[^}]*transform:\s*scaleX\(0\)/, 'the line grows by transform only');
  assert.ok(!style.includes('backdrop-filter'), 'no glass on the first frame');
  // Words on the splash only for the slow and the failed case.
  const shownText = splash.replace(/<script>[\s\S]*$/, '').replace(/<p class="boot-note"[\s\S]*?<\/p>|<div class="boot-fail"[\s\S]*?<\/div>/g, '').replace(/<[^>]+>/g, '').trim();
  assert.equal(shownText, '', 'no text on the splash while it loads');
  assert.match(splash, /<p class="boot-note" id="boot-note" hidden>First visit downloads the game\. After this it starts from the cache\.<\/p>/);
  assert.match(splash, new RegExp(`Couldn't load ${GAME_NAME}`), 'the served fail line carries the filled name');
  assert.ok(!splash.includes('__GAME_NAME'), 'no name token survives serving');
  const preload = [...html.matchAll(/<link\b[^>]*rel="preload"[^>]*>/g)].map((m) => m[0]);
  assert.equal(preload.length, 1, 'one static preload: the face (the game\'s, the splash needs none)');
});

test('requests: the menu still and the two brand files Home shows, page-relative and low priority; no style sheet', () => {
  assert.match(controller, /still\.src = 'art\/menu\.webp'/);
  assert.match(controller, /\['brand\/logo-mark\.svg', 'brand\/wordmark\.svg'\]/);
  // firstmin-1: the first match's loading screen stood on a dark ground while its still downloaded. Once the
  // splash's own still is in, the default map's (a first visit's guided match, the rotation's first map) is warmed.
  assert.match(controller, /still\.onload = function \(\) \{[\s\S]*?warm\('keyart\/drydock\.webp'\)/, 'after the still, never beside it');
  assert.ok(!/["']\/(art|brand|keyart)\//.test(controller), 'page-relative (a subfolder build must find them)');
  assert.equal((controller.match(/fetchPriority = 'low'/g) || []).length, 2, 'never ahead of the entry module');
  assert.ok(!/<link[^>]+rel=["']stylesheet/.test(html), 'the splash needs no style sheet request');
  const external = [...html.matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["']/gi)].map((m) => m[1]);
  assert.deepEqual(external, ['/src/main.js']);
});

/** Runs the controller against a small DOM, with the frames and the clock in hand. */
function runController({ reduced = false } = {}) {
  let clock = 0;
  let frames = [];
  const timers = [];
  const listeners = {};
  const el = (id) => {
    const classes = new Set();
    return {
      id,
      hidden: id === 'boot-note' || id === 'boot-fail',
      style: {},
      classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c) },
      parentNode: { removeChild: () => (removed = true) },
      getBoundingClientRect: () => ({ left: 647, top: 332, width: 72, height: 72 }),
      focus() {},
    };
  };
  let removed = false;
  const els = {};
  const document = { getElementById: (id) => (els[id] ||= el(id)) };
  const window = {
    performance: { now: () => clock },
    matchMedia: () => ({ matches: reduced }),
    addEventListener: (type, fn) => (listeners[type] = fn),
  };
  const ctx = {
    window,
    document,
    performance: { now: () => clock },
    matchMedia: window.matchMedia,
    location: { origin: 'https://unkneel.test', search: '', reload() {} },
    Image: class {
      set src(v) {
        this._src = v;
      }
    },
    requestAnimationFrame: (fn) => frames.push(fn),
    setTimeout: (fn, ms) => timers.push({ fn, at: clock + ms }) && timers.length,
    clearTimeout: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    Math,
  };
  vm.runInNewContext(controller, ctx);
  const tick = (ms = 16) => {
    clock += ms;
    const run = frames;
    frames = [];
    for (const fn of run) fn(clock);
    for (const t of timers.filter((x) => x.at <= clock && !x.done)) {
      t.done = true;
      t.fn();
    }
  };
  const drawn = () => Number(/scaleX\(([\d.]+)\)/.exec(els['boot-fill'].style.transform || 'scaleX(0)')[1]);
  return { window, els, tick, drawn, removed: () => removed, listeners };
}

// firstmin-1: the line stood still for ~9 s (from ~4 s to ~13.5 s, a 3.2 s main-thread stall among them): it was
// drawn by a script each frame, and the boot's long tasks held the frames. Now the browser animates it (a CSS
// transition of transform, which runs off the main thread): to the share done and on toward where the next
// step ends, never to it; and a glint runs along it all the while (a CSS animation from the first frame).
test('the line: eased to the share done and creeping on toward the next step by a transform transition (it moves while the main thread is busy); never back', () => {
  const s = runController();
  const fill = s.els['boot-fill'];
  s.window.__bootProgress(0.2, 0.4);
  const ms = () => Number(/^transform (\d+)ms /.exec(fill.style.transition || '')?.[1] || 0);
  assert.ok(ms() >= 3000, `a long, eased creep the browser runs by itself (${fill.style.transition})`);
  const v = s.drawn();
  assert.ok(v > 0.2 && v < 0.4, `past the share done, toward the next step, never to it (${v})`);
  for (let i = 0; i < 400; i++) s.tick(16);
  assert.equal(s.drawn(), v, 'no script writes it per frame');
  // A late, smaller report never moves it back; a larger one goes on from where it is.
  s.window.__bootProgress(0.1, 0.2);
  assert.equal(s.drawn(), v);
  s.window.__bootProgress(0.4, 0.6);
  assert.ok(s.drawn() > v && s.drawn() < 0.6);
  // CrazyGames' launch hold (app.js): its own, longer creep; never full before the game is up.
  s.window.__bootProgress(0.8, 1, 15000);
  assert.equal(ms(), 15000);
  assert.ok(s.drawn() < 1);
  // The glint: a CSS animation of transform, infinite, from the first frame; none for reduced motion.
  assert.match(splash, /<i class="boot-glint"><\/i>/);
  assert.match(style, /#boot-splash \.boot-glint\s*\{[^}]*animation:[^;]*infinite/);
  assert.match(style, /@keyframes boot-glint\s*\{[^}]*transform:\s*translateX/);
  assert.match(style, /prefers-reduced-motion[\s\S]*\.boot-glint[^}]*animation:\s*none/);
  // Reduced motion: the line steps, no transition.
  const r = runController({ reduced: true });
  r.window.__bootProgress(0.2, 0.4);
  assert.equal(r.els['boot-fill'].style.transition, 'none');
});

test('slow, failed, ready: one honest line after 8 s; Couldn\'t load and RETRY; the mark glides onto Home\'s', () => {
  const s = runController();
  s.tick(7990);
  assert.equal(s.els['boot-note'].hidden, true);
  s.tick(20);
  assert.equal(s.els['boot-note'].hidden, false, 'after 8 s, one line');
  s.window.__bootFail();
  assert.equal(s.els['boot-fail'].hidden, false, 'Couldn\'t load and RETRY');
  assert.equal(s.els['boot-note'].hidden, true);
  assert.ok(s.els['boot-splash'].classList.contains('is-failed'));
  assert.equal(typeof s.els['boot-retry'].onclick, 'function', 'RETRY reloads');
  // A script that cannot load is a failure too.
  const t = runController();
  t.listeners.error({ target: { tagName: 'SCRIPT', src: 'https://unkneel.test/assets/index-3f2a.js' } });
  assert.equal(t.els['boot-fail'].hidden, false);
  // Ready: the mark glides to Home's (transform only), the picture hands over, the splash goes.
  const r = runController();
  const page = { offsetLeft: 0, offsetTop: 0, offsetParent: null };
  const logo = { offsetLeft: 72, offsetTop: 44, offsetParent: page };
  const home = { offsetLeft: 0, offsetTop: 0, offsetWidth: 36, offsetHeight: 36, offsetParent: logo, style: {} };
  r.window.__bootLand(home);
  assert.ok(r.els['boot-splash'].classList.contains('is-landing'));
  assert.equal(r.els['boot-mark'].style.transform, 'translate(-575px,-288px) scale(0.5)');
  assert.equal(home.style.visibility, 'hidden', 'Home\'s own mark waits under the glide');
  assert.equal(r.els['boot-fill'].style.transform, 'scaleX(1)', 'the line fills');
  r.tick(450);
  assert.equal(home.style.visibility, '', 'and shows when it lands');
  assert.equal(r.removed(), true);
  // The wordmark glides onto Home's too, beside the mark (or fades with the picture where Home shows none).
  const w = runController();
  const word = { offsetLeft: 48, offsetTop: 6, offsetWidth: 144, offsetHeight: 32, offsetParent: logo, style: {} };
  const home2 = { ...home, style: {}, parentNode: { querySelector: (sel) => (sel === '.sh-logo__word' ? word : null) } };
  w.window.__bootLand(home2);
  assert.equal(w.els['boot-word'].style.transform, 'translate(-527px,-282px) scale(2)', 'onto Home\'s wordmark (its layout position)');
  assert.equal(word.style.visibility, 'hidden');
  w.tick(450);
  assert.equal(word.style.visibility, '');
  // Reduced motion: a fade, no glide.
  const q = runController({ reduced: true });
  q.window.__bootLand(home);
  assert.ok(q.els['boot-splash'].classList.contains('is-leaving'));
  assert.equal(q.els['boot-mark'].style.transform, undefined);
});

// Review: CrazyGames' hold (app.js) says what it waits on, on the splash's one line, in place of the slow note.
test('the hold\'s line: __bootSay puts one calm line on the splash (over the slow note); never after it has gone', () => {
  const s = runController();
  s.window.__bootSay('Finding a match…');
  assert.equal(s.els['boot-note'].hidden, false);
  assert.equal(s.els['boot-note'].textContent, 'Finding a match…');
  s.tick(9000);
  assert.equal(s.els['boot-note'].textContent, 'Finding a match…', 'the slow note does not take it back');
  const page = { offsetLeft: 0, offsetTop: 0, offsetParent: null };
  s.window.__bootLand({ offsetLeft: 72, offsetTop: 44, offsetWidth: 36, offsetHeight: 36, offsetParent: page, style: {} });
  s.window.__bootSay('Connecting to the server…');
  assert.equal(s.els['boot-note'].textContent, 'Finding a match…', 'landed: nothing more is said');
});

test('without JavaScript the notice still covers the splash', () => {
  assert.ok(html.includes('<noscript>'), 'the noscript notice is kept');
});

test('a failure shown too soon never strands a game that boots: the landing still clears the splash', () => {
  const s = runController();
  s.window.__bootFail();
  assert.equal(s.els['boot-fail'].hidden, false);
  const page = { offsetLeft: 0, offsetTop: 0, offsetParent: null };
  const home = { offsetLeft: 72, offsetTop: 44, offsetWidth: 36, offsetHeight: 36, offsetParent: page, style: {} };
  s.window.__bootLand(home);
  s.tick(450);
  assert.equal(s.removed(), true, 'the game is up: the splash goes');
});

test('only the game\'s own files fail the boot: a portal SDK or a font sheet blocked by an ad blocker never does', () => {
  const failed = (r) => r.els['boot-fail']?.hidden === false && r.els['boot-splash'].classList.contains('is-failed');
  const s = runController();
  // Another origin's script (CrazyGames, Poki, Google sign-in) and style sheet: the game boots without them.
  s.listeners.error({ target: { tagName: 'SCRIPT', src: 'https://sdk.crazygames.com/crazygames-sdk-v3.js' } });
  s.listeners.error({ target: { tagName: 'SCRIPT', src: 'https://game-cdn.poki.com/scripts/v2/poki-sdk.js' } });
  s.listeners.error({ target: { tagName: 'LINK', rel: 'stylesheet', href: 'https://fonts.googleapis.com/css2?family=Archivo' } });
  // An image or a sound of the game is not a boot step either.
  s.listeners.error({ target: { tagName: 'IMG', src: 'https://unkneel.test/art/menu.webp' } });
  assert.equal(failed(s), false, 'still booting');
  // The game's own module preload or style sheet is.
  const t = runController();
  t.listeners.error({ target: { tagName: 'LINK', rel: 'modulepreload', href: 'https://unkneel.test/assets/three-91ab.js' } });
  assert.equal(failed(t), true);
  const u = runController();
  u.listeners.error({ target: { tagName: 'LINK', rel: 'stylesheet', href: 'https://unkneel.test/assets/index-77c1.css' } });
  assert.equal(failed(u), true);
});
