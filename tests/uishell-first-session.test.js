// Polish pass 5 (a cold-eyes playtest of a newcomer's first session, 2026-11-26): the things that
// looked cheap at first glance. The top-centre HUD stands on no soft ovals; Training's target names
// are small and calm; the Debrief's art keeps its heads clear of the Match report. Home's flyover is
// in tests/uishell-living-plate, Drydock's West Gate spawn in tests/map-spawn-facing.
import { canStubCss } from './support/cssStub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createEventBus } from '../shared/events.js';
import { installDom } from './support/v3dom.js';
import { computed, rulesAt, sheetAt } from './support/cssCascade.js';

/** hud.css through the cascade seam: cascaded values where an element can carry them. */
const HUD_RULES = rulesAt(new URL('../client/src/ui/hud/hud.css', import.meta.url));
/** The cascaded value of `prop` on a bare element with class `cls` (first in its chain). */
const on = (cls, prop) => computed(HUD_RULES, [{ tag: 'div', classes: [cls] }], prop);
/**
 * The declared value of `prop` in the (last) rule whose selector list includes `selector` exactly.
 * For pseudo-elements (::before) and states (:empty) computed() can never match, so the declaration
 * itself is the evidence — read from the parsed rule, not the sheet text.
 */
function declOf(selector, prop) {
  let value;
  for (const r of HUD_RULES) if (r.selectors.includes(selector) && r.decls.has(prop)) value = r.decls.get(prop).value;
  return value;
}
/** Every declaration of the (last) rule whose selector list includes `selector` exactly. */
function declsOf(selector) {
  const out = new Map();
  for (const r of HUD_RULES) if (r.selectors.includes(selector)) for (const [k, v] of r.decls) out.set(k, v.value);
  return out;
}
const strip = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');
/** The declarations of every rule whose selector list includes exactly `selector`. */
function rule(css, selector) {
  const out = [];
  for (const m of strip(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (m[1].trim().split(/\s*,\s*/).includes(selector)) out.push(m[2]);
  }
  return out.join(';');
}

test('HUD top centre: no soft dark ovals behind the score, the team names or the bearing (they read as smudges on a bright sky)', async (t) => {
  // No radial gradient anywhere in the top stack: the score, its names and the compass.
  for (const r of HUD_RULES) {
    if (!r.selectors.some((s) => /\.hud-(score|compass|top)\b/.test(s))) continue;
    for (const d of r.decls.values()) assert.doesNotMatch(d.value, /radial-gradient/, `${r.selectors.join(', ')}: a soft oval`);
  }
  // Kept text census: parseSheet (rulesAt) skips @media blocks, so an @media-only top-stack rule
  // is invisible above; the sheet's @media remainder is censused as text (stricter: any radial
  // gradient there fails).
  const sheet = sheetAt(new URL('../client/src/ui/hud/hud.css', import.meta.url));
  assert.doesNotMatch(sheet.slice(sheet.indexOf('@media')), /radial-gradient/, '@media remainder: a soft oval');
  // No shading behind the score, driven through the real HUD (as tests/hud-widgets drives it):
  // init builds the four corner scrims and no top-centre one.
  if (!canStubCss) { t.skip('node:module registerHooks is not available in this Node version'); return; }
  const { createHud } = await import('../client/src/ui/hud/index.js');
  const { createFakeDom } = await import('./support/fakeDom.js');
  const { createPlainMockGame } = await import('./support/plainMockGame.js');
  const { createSessionKind } = await import('../client/src/core/sessionKind.js');
  const { loadMap } = await import('../shared/maps/index.js');
  const mapDef = await loadMap('testrange');
  const fake = createFakeDom();
  const saved = { document: globalThis.document, getComputedStyle: globalThis.getComputedStyle, window: globalThis.window };
  globalThis.document = fake.document;
  globalThis.getComputedStyle = fake.getComputedStyle;
  globalThis.window = { innerWidth: 1280, innerHeight: 720, devicePixelRatio: 1, addEventListener() {}, removeEventListener() {} };
  try {
    const layer = fake.document.createElement('div');
    const game = createPlainMockGame();
    const hudView = createHud();
    hudView.init({
      events: createEventBus(),
      game,
      mapDef,
      params: {},
      session: createSessionKind({}),
      debug: { frame: { now: 10000, dt: 0.016, time: 10 }, reportError() {}, registerCommand() {}, stats: () => ({ fps: 144 }) },
      dom: { hud: layer, canvas: { clientWidth: 1280, clientHeight: 720 } },
      app: { getState: () => 'live' },
      input: { getMode: () => 'game', isPointerLocked: () => true },
      settings: { get: () => undefined, set() {} },
      net: { getPing: () => 31 },
      shell: { getPanel: () => null },
      viewmodel: { getSway: (out) => out },
      engine: null,
    });
    const root = layer.children[0];
    assert.deepEqual(
      root.querySelectorAll('.hud-scrim').map((e) => e.className.split(' ').find((c) => c.startsWith('hud-scrim--'))).sort(),
      ['hud-scrim--bl', 'hud-scrim--br', 'hud-scrim--tl', 'hud-scrim--tr'],
      'the four corner scrims, and no hud-scrim--tc behind the score',
    );
  } finally {
    globalThis.document = saved.document;
    globalThis.getComputedStyle = saved.getComputedStyle;
    globalThis.window = saved.window;
  }
});

test('HUD top centre: the score reads on a noon sky by a tight outline on its letters, no halo wider than 2 px', () => {
  const outline = on('hud-root', '--hud-outline');
  assert.ok(outline, '--hud-outline is a HUD property');
  const layers = outline.split(/,(?![^(]*\))/).map((s) => s.trim());
  assert.ok(layers.length >= 2, 'an edge drawn more than once is an outline, not a glow');
  for (const layer of layers) {
    const px = layer.replace(/rgba\([^)]*\)/, '').trim().split(/\s+/).map((v) => Math.abs(parseFloat(v)));
    assert.equal(px.length, 3, layer);
    const [x, y, blur] = px;
    assert.ok(x <= 1 && y <= 1 && blur <= 2, `tight: ${layer}`);
    assert.match(layer, /rgba\(0, 0, 0, (1|0\.[5-9]\d*)\)/, `dark: ${layer}`);
  }
  assert.equal(on('hud-score__num', 'text-shadow'), 'var(--hud-outline)', 'the scores carry the outline');
  assert.equal(on('hud-score__time', 'text-shadow'), 'var(--hud-outline), var(--hud-shadow)', 'the clock the outline and the drop');
  // The team names and the goal line stand on the bearing's chip (review of polish 5: measured on Drydock's
  // brightest sky and Sandhaven noon, the 0.5 chip and an outlined goal line read worse than the old ovals).
  // The chip itself is a ::before, which computed() never matches; its declared fill is the reference.
  const chipFill = declOf('.hud-compass::before', 'background');
  for (const cls of ['hud-score__label', 'hud-score__limit']) assert.equal(on(cls, 'background'), chipFill, `.${cls}: the bearing's chip`);
  assert.equal(on('hud-score__limit', 'align-self'), 'center', 'hugging the words, not the clock column');
  assert.match(on('hud-score__limit', 'padding'), /^calc\(var\(--hud-px\) \* 1\) calc\(var\(--hud-px\) \* 5\)$/);
  assert.equal(on('hud-score__limit', 'margin-top'), 'calc(var(--hud-px) * 4)', 'its padding given back: nothing under it moves');
  assert.equal(on('hud-score__limit', 'margin-bottom'), 'calc(var(--hud-px) * -1)');
  assert.equal(declOf('.hud-score__limit:empty', 'background'), 'none', ':empty is a state computed() cannot match; the declaration stands');
});

test('HUD top centre: the bearing (it ticks: no text shadow) stands on a small sharp chip that hugs its three figures', () => {
  // The chip is a ::before: computed() never matches it, so its declarations are read from the
  // parsed rule (declOf) — the same values a browser would paint.
  const chip = declsOf('.hud-compass::before');
  const len = (prop) => Number(/calc\(var\(--hud-px\) \* ([\d.]+)\)/.exec(chip.get(prop) ?? '')?.[1]);
  assert.ok(len('width') <= 36 && len('width') >= 28, `as wide as "307" and a little (${len('width')})`);
  assert.ok(len('height') <= 18 && len('height') >= 13, `as tall as the figures and a little (${len('height')})`);
  assert.match(chip.get('background') ?? '', /^rgba\(\d+, \d+, \d+, 0\.7\)$/, 'one flat dark fill: no soft edge');
  assert.doesNotMatch([...chip.values()].join(';'), /gradient|blur|box-shadow|filter/);
  assert.match(chip.get('margin-left') ?? '', /^calc\(var\(--hud-px\) \* -([\d.]+)\)$/);
  assert.equal(Number(/calc\(var\(--hud-px\) \* -([\d.]+)\)/.exec(chip.get('margin-left'))[1]) * 2, len('width'), 'centred under the pin');
  // The readout sits inside the chip: its line box (the label size) starts at or below the chip's top.
  const top = (value) => Number(/calc\(var\(--hud-px\) \* ([\d.]+)\)/.exec(value ?? '')?.[1]);
  const readTop = top(on('hud-compass__read', 'top'));
  const chipTop = top(chip.get('top'));
  assert.ok(readTop >= chipTop && readTop + 12 <= chipTop + len('height'), `the figures inside the chip (${readTop} in ${chipTop}..${chipTop + len('height')})`);
  assert.equal(on('hud-compass__read', 'text-shadow'), '', 'the ticking figures carry no shadow');
});

test('Training: a target\'s name tag is small, calm and muted, and never grows over a target at arm\'s length', async () => {
  const THREE = await import('three');
  const { createNameTags, TAG_STYLES, PRACTICE_NEAR } = await import('../client/src/entities/nameTags.js');
  // The look: the HUD's small tracked caps in a muted grey; never the hostile red.
  assert.ok(TAG_STYLES.practice.textPx < TAG_STYLES.hostile.textPx, 'smaller letters than a match\'s tag');
  assert.ok(TAG_STYLES.practice.track > TAG_STYLES.hostile.track, 'tracked wider');
  assert.notEqual(TAG_STYLES.practice.fill, TAG_STYLES.hostile.fill, 'not the hostile red');
  const [r, g, b] = TAG_STYLES.practice.fill.match(/[\da-f]{2}/gi).map((h) => parseInt(h, 16));
  assert.ok(Math.max(r, g, b) - Math.min(r, g, b) <= 24, `a grey, not a team colour (${TAG_STYLES.practice.fill})`);
  assert.ok(TAG_STYLES.practice.edge < TAG_STYLES.hostile.edge, 'a thinner dark edge');
  assert.equal(PRACTICE_NEAR, 0.5);
  // The size: a match's tag is held at its 3.5 m world size nearer than that (it grows on screen); a
  // practice tag keeps its angular size down to PRACTICE_NEAR.
  const sizeAt = (tags, dist) => {
    const tag = tags.create();
    tag.sprite.material.map = new THREE.Texture();
    tag.set('Knife 1', false);
    tag.sprite.material.map = new THREE.Texture();
    tag.dist = dist;
    tag.update(1, true, true);
    const h = tag.sprite.scale.y;
    tag.dispose();
    return h;
  };
  const match = createNameTags();
  const practice = createNameTags({ practice: true });
  assert.ok(Math.abs(sizeAt(match, 1.6) - sizeAt(match, 3.5)) < 1e-9, 'a match tag: the same world size at 1.6 m as at 3.5 m');
  const near = sizeAt(practice, 1.6) / 1.6;
  const far = sizeAt(practice, 3.5) / 3.5;
  assert.ok(Math.abs(near - far) < 1e-9, `a practice tag: the same size on screen at 1.6 m as at 3.5 m (${near} vs ${far})`);
  assert.ok(sizeAt(practice, 1.6) < sizeAt(match, 1.6) * 0.5, 'at 1.6 m less than half the height a match tag would draw');
  match.dispose();
  practice.dispose();
  // One set of tags through a match, Training and a match again (training-inline: the page goes in and
  // out of Training): the style follows setPractice.
  const one = createNameTags();
  const matchSize = sizeAt(one, 1.6);
  one.setPractice(true);
  assert.ok(Math.abs(sizeAt(one, 1.6) / 1.6 - sizeAt(one, 3.5) / 3.5) < 1e-9, 'in Training: a practice tag');
  one.setPractice(false);
  assert.ok(Math.abs(sizeAt(one, 1.6) - matchSize) < 1e-9, 'a match again: the match tag');
  one.dispose();
  // Training's characters make practice tags; everything else keeps the match look. Drive the real
  // characters subsystem with a session ctx (the setup pattern of tests/characters-manager.test.js)
  // and read the tag it draws: the canvas font (TAG_STYLES.practice.textPx) and the sprite's height.
  const { createCharacters } = await import('../client/src/entities/index.js');
  const { createEventBus } = await import('../shared/events.js');
  const { PFLAG, TEAM } = await import('../shared/constants.js');
  const fonts = [];
  const prevDoc = globalThis.document;
  globalThis.document = {
    createElement: () => ({
      width: 0,
      height: 0,
      getContext: () => new Proxy({}, {
        get: (t, p) => (p === 'measureText' ? () => ({ width: 120 }) : p in t ? t[p] : () => {}),
        set: (t, p, v) => {
          if (p === 'font') fonts.push(v);
          t[p] = v;
          return true;
        },
      }),
    }),
  };
  try {
    const scene = new THREE.Scene();
    const camera = { position: new THREE.Vector3(0, 1.6, 6), fov: 70 };
    const view = { id: 3, name: 'Player 3', team: TEAM.ALPHA, isBot: true, enemy: false, alive: true, x: 0, y: 0, z: 4.3, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, flags: PFLAG.ALIVE | PFLAG.ON_GROUND, weaponId: 'kr7', health: 100 };
    const state = { views: [view], projectiles: [], target: null, local: null, localWeapon: 'vesper', cameraMode: 'first' };
    const game = {
      getRemotePlayers: () => state.views,
      getRemotePlayer: (id) => state.views.find((v) => v.id === id) || null,
      getProjectiles: () => state.projectiles,
      getCrosshairTarget: () => state.target,
      getPlayerName: (id) => `Player ${id}`,
      getTeamOf: () => TEAM.ALPHA,
      getLocalState: () => state.local,
      getLocalView: () => ({ active: true, alive: false, yaw: 0.4, pitch: 0, weaponId: state.localWeapon }),
      getCameraMode: () => state.cameraMode,
    };
    const ctx = {
      events: createEventBus(),
      game,
      session: { offline: true },
      params: { classicSoldier: true },
      engine: { scene, camera, getQuality: () => ({ preset: 'high' }) },
      world: null,
      debug: { reportError: () => {} },
      materials: null,
      weaponModels: null,
    };
    const characters = createCharacters();
    await characters.init(ctx);
    const frame = (n = 1) => {
      for (let i = 0; i < n; i++) characters.update(1 / 60);
    };
    const tagOf = () => scene.children.find((o) => o.name === 'name-tag');
    // The session at init (a deep link into Training): the tag is drawn at the practice size.
    fonts.length = 0;
    frame(3);
    const tag = tagOf();
    assert.ok(tag && tag.material.map, 'Training draws its name tag');
    assert.ok(fonts.length >= 1 && fonts.every((f) => f.includes(`${TAG_STYLES.practice.textPx}px`)), `practice letters: ${fonts[0]} (${TAG_STYLES.practice.textPx}px)`);
    const practiceScale = tag.scale.y;
    assert.ok(practiceScale > 0, 'the tag is shown');
    // A match starts inside Training (offline): the practice look stays.
    fonts.length = 0;
    characters.onMatchStart({});
    view.name = 'Player 3b';
    frame(3);
    const againScale = tagOf().scale.y;
    assert.ok(fonts.some((f) => f.includes(`${TAG_STYLES.practice.textPx}px`)), `still practice letters: ${fonts.join(' | ')}`);
    assert.ok(Math.abs(againScale - practiceScale) < 1e-9, 'the same practice size on screen');
    // Each match's start (Training in the page, then a match again): the style follows the session.
    fonts.length = 0;
    ctx.session.offline = false;
    characters.onMatchStart({});
    view.name = 'Player 4';
    frame(3);
    const matchScale = tagOf().scale.y;
    assert.ok(fonts.some((f) => f.includes(`${TAG_STYLES.friendly.textPx}px`)), `a match's letters: ${fonts.join(' | ')} (${TAG_STYLES.friendly.textPx}px)`);
    // The view stands 1.8 m off the lens (closer than the match tag's 3.5 m hold): a match tag grows to its
    // 3.5 m world size there, a practice tag holds its on-screen size down to PRACTICE_NEAR.
    const dist = Math.hypot(view.x - camera.position.x, view.y + 1 - camera.position.y, view.z - camera.position.z);
    assert.ok(dist < 3.5, `the view is inside the match tag's near hold (${dist.toFixed(2)} m)`);
    assert.ok(Math.abs(practiceScale / dist - matchScale / 3.5) < 1e-6, `practice keeps its screen size close (${practiceScale} at ${dist.toFixed(2)} m vs ${matchScale} at 3.5 m)`);
    assert.ok(practiceScale < matchScale * 0.8, `at arm's length a practice tag is smaller (${practiceScale} vs ${matchScale})`);
    characters.dispose();
  } finally {
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }
});

test('Debrief: beside the column the art stands below the Match report, and in a compact window below the buttons, so no head is under either (1280x720, 1920x1080, short, 907x510)', async () => {
  // Kept text census: every rule below lives in @media blocks, which parseSheet (rulesAt) skips,
  // so no cascaded value can judge them; the sheet text comes through the seam (sheetAt) instead
  // of a pin in this file.
  const css = sheetAt(new URL('../client/src/ui/shell/postmatch.css', import.meta.url));
  const { uiScale } = await import('../client/src/ui/shell/model.js');
  // The art's highest head point (the night-vision mount on a helmet), as a share of the picture's
  // height, measured on the files: the kneeling soldier (defeat) and the four walking away (victory,
  // and greyed for a draw).
  const ART_HEAD = { defeat: 0.13, victory: 0.28 };
  // The report's tallest tab ends here, in u below the top: SUMMARY (112 + 356), a 6 v 6 SCOREBOARD 466;
  // under 700 px of height everything stands 48 u higher.
  const REPORT_BOTTOM = 468;
  // The chin (the lowest point of a head) as a share of the picture's height.
  const ART_CHIN = { defeat: 0.32, victory: 0.37 };
  // In a compact window (on its side, 540 px tall or less: CrazyGames' 907 x 510, 821 x 462) the buttons
  // stand beside the result and end at 192 u, and the report flows under the column, whose optional lines
  // move it (review of polish 5): its top at 299 u with the unlock line, 271 u without, 224 u with no XP
  // bar at all (measured). The screen measures that band (screenPostmatch.js) and the art fits its heads in.
  const BUTTONS_BOTTOM = 192;
  const BANDS = [299, 271, 224].map((top) => top - BUTTONS_BOTTOM);
  const media = /@media \(min-width: 1000px\) and \(min-height: 541px\), \(orientation: landscape\) and \(max-height: 540px\) \{([\s\S]*?)\n\}/.exec(strip(css))?.[1] || '';
  assert.ok(media, 'a rule for the two-column Debrief and the compact one');
  const compactMedia = /@media \(orientation: landscape\) and \(max-height: 540px\) \{([\s\S]*?)\n\}/.exec(strip(css))?.[1] || '';
  const unit = (body, prop) => Number(new RegExp(`${prop}:\\s*calc\\(([\\d.]+) \\* var\\(--u\\)\\)`).exec(body)?.[1]);
  const line = unit(rule(media, '.sh-post'), '--sh-post-line');
  const shortMedia = /@media \(min-width: 1000px\) and \(min-height: 541px\) and \(max-height: 700px\) \{([\s\S]*?)\n\}/.exec(strip(css))?.[1] || '';
  const shortLine = unit(rule(shortMedia, '.sh-post'), '--sh-post-line');
  const head = { victory: Number(/--sh-post-head:\s*([\d.]+)/.exec(rule(media, '.sh-post'))?.[1]), defeat: Number(/--sh-post-head:\s*([\d.]+)/.exec(rule(media, ".sh-post[data-outcome='defeat']"))?.[1]) };
  const img = rule(media, '.sh-post__plateimg');
  assert.match(rule(media, '.sh-post'), /--sh-post-h:\s*max\(106vh, 59\.15vw\)/, 'beside the column the picture covers the window');
  assert.match(img, /top:\s*calc\(var\(--sh-post-line\) - var\(--sh-post-head\) \* var\(--sh-post-h\)\)/, 'the picture drops so its heads stand on the line');
  assert.match(img, /height:\s*var\(--sh-post-h\)/, 'its own height');
  assert.match(img, /background-size:\s*auto 100%/, 'at its proportions, never squeezed');
  assert.match(img, /background-position-y:\s*0\b/, "its top at the box's top, whatever the window's shape");
  assert.match(css, /\.sh-post__plateimg::after\s*\{[^}]*linear-gradient\(#0b0c0d, rgba\(11, 12, 13, 0\)\)/, 'its top edge fades into the ground');
  // The drift (sh-post-drift) at its far end: scale 1.07 about the centre, then up 0.4 % of the height.
  const drift = /to \{\s*transform:\s*scale\(([\d.]+)\) translate3d\(-1%, -([\d.]+)%, 0\);/.exec(css);
  const [s, up] = [Number(drift[1]), Number(drift[2]) / 100];
  assert.ok(line > 0 && shortLine > 0 && head.victory > 0 && head.defeat > 0 && s > 1 && up > 0, JSON.stringify({ line, shortLine, head, s, up }));
  for (const [w, h, short] of [[1280, 720, false], [1920, 1080, false], [1366, 768, false], [1366, 657, true], [2560, 1080, false]]) {
    const u = uiScale(w, h);
    const H = Math.max(1.06 * h, 0.5915 * w);
    for (const outcome of ['defeat', 'victory']) {
      const top = (short ? shortLine : line) * u - head[outcome] * H;
      const y = top + ART_HEAD[outcome] * H;
      const c = top + H / 2;
      const highest = c + (y - c) * s - up * H * s;
      const bottom = ((short ? REPORT_BOTTOM - 48 : REPORT_BOTTOM) * u);
      assert.ok(highest >= bottom + 8, `${w}x${h} ${outcome}: the highest head ${highest.toFixed(0)} px clears the report's ${bottom.toFixed(0)} px`);
      assert.ok(top + H >= h, `${w}x${h} ${outcome}: the picture reaches the bottom of the window`);
      assert.ok(y <= h - 0.12 * h, `${w}x${h} ${outcome}: the heads stand well inside the window (${y.toFixed(0)} of ${h})`);
    }
  }
  // Compact: the heads between the buttons and the report, whatever the band: the picture is only as tall
  // as the band lets its heads be (never taller than covering the window), centred on the buttons' column.
  const cpost = rule(compactMedia, '.sh-post');
  assert.match(cpost, /--sh-post-line:\s*calc\(var\(--sh-post-band-top, 192px\) \+ 4px\)/);
  assert.match(cpost, /--sh-post-h:\s*min\(max\(106vh, 59\.15vw\), calc\(\(var\(--sh-post-band, 107px\) - 8px\) \/ var\(--sh-post-span\)\)\)/);
  const span = { victory: Number(/--sh-post-span:\s*([\d.]+)/.exec(cpost)?.[1]), defeat: Number(/--sh-post-span:\s*([\d.]+)/.exec(rule(compactMedia, ".sh-post[data-outcome='defeat']"))?.[1]) };
  assert.ok(span.victory > 0 && span.defeat > 0, JSON.stringify(span));
  const cimg = rule(compactMedia, '.sh-post__plateimg');
  assert.match(cimg, /width:\s*calc\(1\.7917 \* var\(--sh-post-h\)\)/, 'the box is the picture, so its edges fade');
  assert.match(cimg, /left:\s*calc\(75% - var\(--sh-post-x\) \* 1\.7917 \* var\(--sh-post-h\)\)/, "the heads over the buttons' column");
  assert.match(rule(compactMedia, '.sh-post__plateimg::before'), /linear-gradient\(90deg, #0b0c0d/, 'its sides fade into the ground');
  assert.match(rule(compactMedia, '.sh-post__plateimg::after'), /rgba\(11, 12, 13, 0\) 88%, #0b0c0d\)/, 'and its foot');
  for (const [w, h] of [[907, 510], [821, 462]]) {
    const u = uiScale(w, h);
    for (const band of BANDS) {
      for (const outcome of ['defeat', 'victory']) {
        const H = Math.min(Math.max(1.06 * h, 0.5915 * w), (band - 8) / span[outcome]);
        const top = BUTTONS_BOTTOM * u + 4 - head[outcome] * H;
        const c = top + H / 2;
        const at = (f, k) => c + (top + f * H - c) * k;
        const highest = at(ART_HEAD[outcome], s) - up * H * s;
        const lowest = Math.max(at(ART_CHIN[outcome], 1.03), at(ART_CHIN[outcome], s));
        assert.ok(highest >= BUTTONS_BOTTOM * u, `${w}x${h} band ${band} ${outcome}: the highest head ${highest.toFixed(0)} px is under the buttons' ${BUTTONS_BOTTOM}`);
        assert.ok(lowest <= (BUTTONS_BOTTOM + band) * u, `${w}x${h} band ${band} ${outcome}: the lowest chin ${lowest.toFixed(0)} px is above the report's ${BUTTONS_BOTTOM + band}`);
      }
    }
  }
  // The screen measuring that band whenever the column changes size is driven in the next test.
  // An upright phone keeps the plate as it was.
  assert.match(strip(css), /\.sh-post__plateimg \{\s*position: absolute;\s*inset: -3%;/);
});

test('Debrief band: the screen re-measures the band between the last button and the Match report whenever the column resizes, and never before', async (t) => {
  if (!canStubCss) { t.skip('node:module registerHooks is not available in this Node version'); return; }
  // v3dom stubs ResizeObserver undefined; this test installs its own, so the screen's band closure is
  // driven exactly as a browser drives it: a resize of the column it observes.
  const dom = installDom();
  const measured = [];
  globalThis.ResizeObserver = class {
    constructor(band) { this.band = band; measured.push(this); }
    observe(el) { this.el = el; }
    disconnect() {}
  };
  try {
    const { createPostmatchScreen } = await import('../client/src/ui/shell/screenPostmatch.js');
    const ctx = {
      events: createEventBus(),
      settings: { get: () => 'Vik' },
      params: {},
      input: { getBindings: () => [] },
      game: { getResult: () => null, getLocalId: () => 1, getRoom: () => null, getProgress: () => null, getProfile: () => null, getAccountConfig: () => null, getPlayerName: () => 'Vik' },
      portal: null,
    };
    const screen = createPostmatchScreen(ctx, { sound() {}, openPanel() {} });
    try {
      assert.equal(measured.length, 1, 'the column is watched for a resize');
      assert.equal(measured[0].el, screen.el.querySelector('.sh-post__col'), 'the Debrief column is the element measured');
      const bandTop = () => screen.el.style.getPropertyValue('--sh-post-band-top');
      const band = () => screen.el.style.getPropertyValue('--sh-post-band');
      assert.deepEqual([bandTop(), band()], ['', ''], 'nothing is measured until the column moves');
      const rect = (patch) => () => ({ top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0, ...patch });
      // The screen stands 10 px down its scroll top; its last button ends at 302 px, the report at 452 px.
      screen.el.getBoundingClientRect = rect({ top: 10 });
      screen.el.querySelector('.sh-post__leave').getBoundingClientRect = rect({ bottom: 302 });
      const report = screen.el.querySelector('.sh-post__report');
      report.getBoundingClientRect = rect({ top: 452 });
      measured[0].band();
      assert.equal(bandTop(), '292px', 'the band starts at the last button\'s foot');
      assert.equal(band(), '150px', 'the band runs from there to the Match report\'s top');
      // The column changes size again (a line coming or going): the band is re-measured, clamped at none.
      report.getBoundingClientRect = rect({ top: 200 });
      measured[0].band();
      assert.equal(band(), '0px', 'a report squeezed up to the buttons leaves no band, never a negative one');
      assert.equal(bandTop(), '292px', 'the buttons have not moved');
    } finally {
      screen.dispose();
    }
  } finally {
    dom.restore();
  }
});

test('HUD top centre: a team label with no text yet (before the first score update) draws no chip', () => {
  // :empty is a state computed() cannot match; the declaration is read from the parsed rule.
  assert.equal(declOf('.hud-score__label:empty', 'background'), 'none', 'no stray dark dash');
});
