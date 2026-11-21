// The static boot splash (client/index.html, CONTRACT 7.1), v4: the first frame a portal iframe shows.
// Frame 0 is the menu's own picture (an inline placeholder, sharpened by the still) with the logo
// mark centred, inlined from its slot (no request, no font); one thin line under it, monotonic and
// eased, with no percentage and no words. Ready: the mark glides onto Home's. After 8 s one honest
// line; on a failure Couldn't load and RETRY, never an endless line.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const html = await readFile(fileURLToPath(new URL('../client/index.html', import.meta.url)), 'utf8');
const style = /<style>([\s\S]*?)<\/style>/.exec(html)?.[1] || '';
const splash = /<div id="boot-splash"[\s\S]*?<\/script>/.exec(html)?.[0] || '';
const controller = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).find((s) => s.includes('__bootLand')) || '';

test('frame 0: the menu\'s picture, the logo mark inlined from its slot, one line; no words, no percentage', () => {
  for (const id of ['boot-splash', 'boot-bg', 'boot-plate', 'boot-mark', 'boot-fill', 'boot-note', 'boot-fail', 'boot-retry']) {
    assert.ok(html.includes(`id="${id}"`), `index.html declares #${id}`);
  }
  for (const gone of ['boot-stage', 'boot-pct']) assert.ok(!html.includes(gone), `no ${gone}: no stage words, no percentage`);
  assert.match(splash, /<div class="boot-mark" id="boot-mark" aria-hidden="true"><!--brand:logo-mark--><\/div>/, 'the mark comes from the logo-mark slot (tools/brandSlots.mjs inlines it)');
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
  assert.match(splash, /Couldn't load __GAME_NAME__/);
  const preload = [...html.matchAll(/<link\b[^>]*rel="preload"[^>]*>/g)].map((m) => m[0]);
  assert.equal(preload.length, 1, 'one static preload: the face (the game\'s, the splash needs none)');
});

test('requests: the menu still and the two brand files Home shows, page-relative and low priority; no style sheet', () => {
  assert.match(controller, /still\.src = 'art\/menu\.webp'/);
  assert.match(controller, /\['brand\/logo-mark\.svg', 'brand\/wordmark\.svg'\]/);
  assert.ok(!/["']\/(art|brand)\//.test(controller), 'page-relative (a subfolder build must find them)');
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

test('the line: eased toward the share done, creeping toward the next step while one runs; it never goes back', () => {
  const s = runController();
  s.window.__bootProgress(0.2, 0.4);
  const seen = [];
  for (let i = 0; i < 400; i++) {
    s.tick(16);
    seen.push(s.drawn());
  }
  for (let i = 1; i < seen.length; i++) assert.ok(seen[i] >= seen[i - 1], 'monotonic');
  assert.ok(seen[2] < 0.2, 'eased, never a jump');
  assert.ok(seen.at(-1) > 0.2 && seen.at(-1) < 0.4, `creeps past the step toward the next one, never to it (${seen.at(-1)})`);
  // A smaller share (a late report) never moves it back.
  const before = s.drawn();
  s.window.__bootProgress(0.1, 0.2);
  for (let i = 0; i < 60; i++) s.tick(16);
  assert.ok(s.drawn() >= before);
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
  r.tick(450);
  assert.equal(home.style.visibility, '', 'and shows when it lands');
  assert.equal(r.removed(), true);
  // Reduced motion: a fade, no glide.
  const q = runController({ reduced: true });
  q.window.__bootLand(home);
  assert.ok(q.els['boot-splash'].classList.contains('is-leaving'));
  assert.equal(q.els['boot-mark'].style.transform, undefined);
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
