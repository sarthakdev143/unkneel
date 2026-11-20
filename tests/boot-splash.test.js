// The static boot splash (client/index.html): the first frame a portal iframe shows. It must
// carry the wordmark in the UI's face, the menu plate fading in behind, and a stage label plus a
// real percentage hairline — tiny, inline-styled, dependency-free (UI review §3, CONTRACT 7.1).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const html = await readFile(fileURLToPath(new URL('../client/index.html', import.meta.url)), 'utf8');
const style = /<style>([\s\S]*?)<\/style>/.exec(html)?.[1] || '';
const splash = /<div id="boot-splash"[\s\S]*?<\/div>\s*<\/div>/.exec(html)?.[0] || '';

test('the splash carries the wordmark, the plate, a stage label and a percentage hairline', () => {
  for (const id of ['boot-splash', 'boot-plate', 'boot-stage', 'boot-pct', 'boot-fill']) {
    assert.ok(html.includes(`id="${id}"`), `index.html declares #${id}`);
  }
  assert.ok(html.includes('__GAME_NAME_HEAD__'), 'the wordmark keeps the server-filled name parts');
  // The title role of the Archivo system (CONTRACT 10.2): 48 px, 600, the narrowest width, +0.03em.
  assert.match(style, /#boot-splash\s*{[^}]*font-family:\s*'Archivo'/, 'the wordmark is in the UI face');
  assert.match(style, /\.boot-mark\s*{[^}]*font-size:\s*48px;\s*font-stretch:\s*62%;\s*font-weight:\s*600/, 'a title: condensed capitals at 600');
  assert.match(style, /\.boot-mark\s*{[^}]*letter-spacing:\s*0\.03em/, 'lightly tracked');
  assert.doesNotMatch(style, /Barlow|Saira/);
  // The face is preloaded, so the wordmark is set in it from the start (font-display block: never a fallback).
  const preload = [...html.matchAll(/<link\b[^>]*rel="preload"[^>]*>/g)].map((m) => m[0]);
  assert.equal(preload.length, 1, 'one static preload: the face');
  assert.match(preload[0], /href="\.\/src\/ui\/fonts\/archivo-latin-wdth-wght-normal\.woff2" as="font" type="font\/woff2" crossorigin/);
  assert.match(style, /\.boot-fill\s*{[^}]*transform:\s*scaleX\(0\)/, 'the hairline fill grows by transform only');
  assert.ok(!style.includes('backdrop-filter'), 'no glass on the first frame');
});

test('the plate is the splash\'s only request, page-relative, faded in when it loads', () => {
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)].filter((m) => !/\bsrc\s*=/i.test(m[1]));
  const plate = scripts.map((m) => m[2]).find((s) => s.includes('art/menu.webp'));
  assert.ok(plate, 'an inline script loads the menu plate');
  assert.ok(!/["']\/art\/menu\.webp/.test(plate), 'the path is page-relative (a subfolder build must find it)');
  assert.match(plate, /onload/, 'the plate fades in once it has loaded');
  assert.match(plate, /backgroundImage/, 'the loaded image is painted on the plate layer');
  assert.match(plate, /is-ready/, 'through the same state class the CSS fades');
  assert.match(plate, /fetchPriority\s*=\s*['"]low['"]/, 'the plate never competes with the entry module on a slow link');
  // Dependency-free: no style sheet, no other external script than the entry module.
  assert.ok(!/<link[^>]+rel=["']stylesheet/.test(html), 'the splash needs no style sheet request');
  const external = [...html.matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["']/gi)].map((m) => m[1]);
  assert.deepEqual(external, ['/src/main.js']);
});

test('without JavaScript the notice still covers the splash', () => {
  assert.ok(html.includes('<noscript>'), 'the noscript notice is kept');
  assert.ok(splash.includes('boot-stage'), 'the stage label sits inside the splash');
});
