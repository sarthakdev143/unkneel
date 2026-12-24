// Real-browser check of Home's "Finding match" and the mode picker (CONTRACT 9.12), on its own
// server in this process (never port 3000: the live game). The server's Quick Play is held from here
// (the server object this script owns), so FINDING MATCH stays up as long as it is measured; nothing
// a client can reach.
//   npx vite build && node tools/finding-check.mjs [--port 3153] [--shots <dir>] [--headless] [--chrome <chrome.exe>] [--sizes 1366x768,844x390t] [--slow 3]
// (a tablet on its side, 1024x768t, is the eighth default size). The mode switcher (2026-12-07) is
// PLAY's corner tag: a button that opens the picker, where the modes are plates in a grid and the
// chosen one is lit. The row of labels under PLAY is gone.
// --slow N (software WebGL only, UNKNEEL_GL=swiftshader): times the frame-spanning waits and the
// evidence screenshots (240 s x N there, 30 s on a GPU). It runs as the `finding` leg of ci.yml's
// browser matrix (software WebGL: --port 3198 --headless --slow 3) and by hand, so software defaults
// to 3 (a GPU, and an explicit --slow, are unchanged). The pacing dwells stay wall-clock.
// For each window size (a trailing "t" is a phone: touch, a coarse pointer), Home idle, then the
// picker: a plate per mode, the chosen one lit, the plates one to a row at phone widths (<= 700px)
// and three (five plates) or two (four) to a row above it, Down and Up step the laid-out row (the
// choice follows), a plate chooses (the browser remembers it and PLAY's tag follows at once), and the
// picker's PLAY starts the search in the chosen mode, at 0:07 and at 10:00 (the widest clock):
//   - no two of PLAY's line (the label, the clock), its sub-line, the X, the tag, the four tiles and
//     the squad line overlap, nor any of them the corner's profile chip and gear or each other, nor
//     the squad line with PLAY's card;
//   - the line, the sub-line and the X stay inside PLAY's card, and the X is centred on the line;
//   - PLAY's line is one line (at 10:00 too), and nothing moves between the chosen-mode read and
//     finding (PLAY, the tag, the tiles, the title row's top and bottom; the baseline is that read,
//     not idle, because choosing Deathmatch already moved the tag's left edge with its word);
//   - the tag gives its corner to the X (hidden by visibility) and is disabled;
//   - the X has the focus; the sub-line names the mode;
//   - the X brings PLAY back, where it was in the chosen mode, and the focus to PLAY.
// Then one real PLAY (the hold lifted) still lands in a match, in the chosen mode. Exits 1 on any failure.
import { bootToolServer } from './lib/bootServer.mjs';
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../server/index.js';
import { MODE_NAMES } from '../shared/constants.js';
import { HOME_MODES, DEFAULT_HOME_MODE } from '../client/src/core/homeMode.js';
import { flag } from './lib/argv.mjs';
import { chromePath, glArgs } from './lib/chrome.mjs';

const PORT = Number(flag(process.argv, 'port', 3153));
if (PORT === 3000 || PORT === 3100) throw new Error('never 3000 (the live game) or 3100 (the owner\'s preview)');
const SHOTS = flag(process.argv, 'shots', '');
const HEADLESS = process.argv.includes('--headless');
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const executablePath = flag(process.argv, 'chrome', chromePath());
/** A software WebGL runner (UNKNEEL_GL=swiftshader) spends seconds on a frame; a GPU keeps these as written. */
const SOFTWARE = process.env.UNKNEEL_GL === 'swiftshader';
const _s = Number(flag(process.argv, 'slow', SOFTWARE ? '3' : '1'));
const SLOW = Number.isFinite(_s) && _s > 0 ? _s : (SOFTWARE ? 3 : 1);
const waitMs = (ms) => (SOFTWARE ? ms * SLOW : ms);
/** A composited capture on software WebGL can take minutes; every PNG here is evidence, read by no check. */
const SHOT_MS = SOFTWARE ? 240000 * SLOW : 30000;
const SIZES = flag(process.argv, 'sizes', '1366x768,1280x720,1536x864,1920x1080,907x510,844x390t,390x844t,1024x768t')
  .split(',')
  .map((s) => {
    const m = s.trim().match(/^(\d+)x(\d+)(t?)$/);
    return { w: Number(m[1]), h: Number(m[2]), touch: m[3] === 't', name: s.trim() };
  });

const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail && !ok ? `  (${detail})` : ''}`);
};
// Pacing dwells (a cross-fade, a transition settle) are wall-clock, not a wait on a drawn frame: raw.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const shotErrors = [];
/** Evidence only: no check reads the PNG, so a failed still is recorded and the run carries on. */
const shot = async (page, name) => {
  if (!SHOTS) return;
  try {
    await page.screenshot({ path: resolve(SHOTS, name), timeout: SHOT_MS });
  } catch (e) {
    const why = String(e?.message || e).split('\n')[0];
    shotErrors.push(`${name}: ${why}`);
    console.log(`INFO screenshot ${name}: ${why}`);
  }
};

// Graveyard joined HOME_MODES (b2cbaa2f) but the picker plates it only where the server offers it
// (panelModes roomModes <- the welcome graveyard flag <- ENABLE_GRAVEYARD===1, server/gateway.js):
// this tool owns its server, so enable it like the live server (tools/server-run.cmd) and
// mode-switch-check does, or the picker rightly shows four plates against HOME_MODES' five.
process.env.ENABLE_GRAVEYARD = process.env.ENABLE_GRAVEYARD ?? '1';
const server = await bootToolServer({ port: PORT, distDir: resolve(ROOT, 'dist') });
const rooms = server.rooms;
const realQuickPlay = rooms.quickPlay;
/** Hold every Quick Play (no answer: FINDING MATCH stays), or let them through. */
const hold = (on) => {
  rooms.quickPlay = on ? () => {} : realQuickPlay;
};
const browser = await chromium.launch({
  executablePath,
  headless: HEADLESS,
  args: [...(HEADLESS ? ['--headless=new'] : []), ...glArgs(), '--mute-audio'],
});
const errors = [];
/** A fresh page, without the 40 Hz screen hint (a toast over the tiles that has nothing to do with Home). */
async function openPage(viewport, extra = {}) {
  const page = await browser.newPage({ viewport, ...extra });
  // Playwright's 30 s actionability/read budget is a GPU figure; a software page answers late.
  page.setDefaultTimeout(waitMs(30000));
  await page.addInitScript(() => {
    try {
      localStorage.setItem('bl.refreshHintShown', String(Date.now()));
    } catch {
      // No storage: the hint may show.
    }
  });
  return page;
}

/** Home's parts, measured in the page (CSS px, rounded to 0.1). */
function measure() {
  const r = (el) => {
    if (!el || el.offsetParent === null) return null;
    const b = el.getBoundingClientRect();
    if (!(b.width > 0 && b.height > 0)) return null;
    const k = (v) => Math.round(v * 10) / 10;
    return { l: k(b.left), t: k(b.top), r: k(b.right), b: k(b.bottom) };
  };
  // A text's own box (its glyphs' line), never its element's stretch.
  const text = (el) => {
    if (!el || el.offsetParent === null || !el.textContent) return null;
    const range = document.createRange();
    range.selectNodeContents(el);
    const b = range.getBoundingClientRect();
    if (!(b.width > 0 && b.height > 0)) return null;
    const k = (v) => Math.round(v * 10) / 10;
    return { l: k(b.left), t: k(b.top), r: k(b.right), b: k(b.bottom) };
  };
  const q = (s) => document.querySelector(s);
  const play = q('[data-id="play"]');
  // The mode tag in PLAY's corner (2026-12-07): a button that opens the picker.
  const tag = q('[data-id="modes"]');
  const cancel = q('[data-id="cancel"]');
  // The squad line under the grid, and the corner's profile chip and gear (what it could reach on a short screen).
  const squad = q('[data-id="squad"]');
  const label = play.querySelector('.sh-fill__label');
  const lines = (() => {
    if (!label?.textContent) return 0;
    const range = document.createRange();
    range.selectNodeContents(label);
    return new Set([...range.getClientRects()].filter((b) => b.width > 0).map((b) => Math.round(b.top))).size;
  })();
  const line = play.querySelector('.sh-home__playline');
  const clock = play.querySelector('.sh-home__clock');
  const sub = play.querySelector('.sh-fill__sub');
  const cs = tag ? getComputedStyle(tag) : null;
  const overflows = [label, clock, sub].filter((e) => e && e.offsetParent !== null && e.scrollWidth > e.clientWidth + 1).map((e) => e.className);
  // The picker (panelModes.js), when it is open.
  const dialog = q('.sh-dialog--modes');
  const cards = dialog
    ? [...dialog.querySelectorAll('.sh-mode__card')].map((c) => ({
        id: c.dataset.id,
        box: r(c),
        lit: c.classList.contains('is-sel'),
        checked: c.getAttribute('aria-checked'),
        name: c.querySelector('.sh-mode__name')?.textContent || '',
      }))
    : [];
  const pickerPlay = q('[data-id="play-mode"]');
  return {
    finding: 'finding' in q('.sh-menu').dataset,
    play: r(play),
    line: r(line),
    label: text(label),
    clock: text(clock),
    sub: text(sub),
    cancel: r(cancel),
    tag: r(tag),
    tiles: [...document.querySelectorAll('.sh-home__tiles > button')].map((b) => ({ id: b.dataset.id, box: r(b) })),
    squad: r(squad),
    profile: r(q('[data-id="profile"]')),
    gear: r(q('[data-id="settings"]')),
    texts: { label: label?.textContent || '', clock: clock?.textContent || '', sub: sub?.textContent || '', tag: tag?.textContent || '' },
    tagVisible: !!cs && cs.visibility === 'visible' && cs.display !== 'none',
    tagDisabled: !!tag?.disabled,
    rows: document.querySelectorAll('.sh-home__modes').length,
    lines,
    focus: document.activeElement?.dataset?.id || '',
    overflows,
    picker: { open: !!dialog, cards, playDisabled: !!pickerPlay?.disabled },
    stored: (() => { try { return localStorage.getItem('unkneel.homeMode') || ''; } catch { return ''; } })(),
  };
}

const hit = (a, b) => !!a && !!b && a.l < b.r - 0.5 && b.l < a.r - 0.5 && a.t < b.b - 0.5 && b.t < a.b - 0.5;
const inside = (a, box) => !a || (!!box && a.l >= box.l - 0.5 && a.r <= box.r + 0.5 && a.t >= box.t - 0.5 && a.b <= box.b + 0.5);
const same = (a, b, keys = ['l', 't', 'r', 'b']) => (!a && !b) || (!!a && !!b && keys.every((k) => Math.abs(a[k] - b[k]) <= 0.5));

/** Every pair of Home's parts that may never touch, and which of them do. */
function overlaps(m) {
  const parts = [
    ['label', m.label],
    ['clock', m.clock],
    ['sub', m.sub],
    ['cancel', m.cancel],
    ['tag', m.tagVisible ? m.tag : null],
    ['squad', m.squad],
    ['profile', m.profile],
    ['gear', m.gear],
    ...m.tiles.map((t) => [`tile:${t.id}`, t.box]),
  ].filter(([, b]) => b);
  const bad = [];
  for (let i = 0; i < parts.length; i++) {
    for (let j = i + 1; j < parts.length; j++) {
      if (parts[i][0].startsWith('tile:') && parts[j][0].startsWith('tile:')) continue;
      if (hit(parts[i][1], parts[j][1])) bad.push(`${parts[i][0]}~${parts[j][0]}`);
    }
  }
  // PLAY's card itself against the tiles, and the squad line against PLAY.
  for (const t of m.tiles) if (hit(m.play, t.box)) bad.push(`play~tile:${t.id}`);
  if (hit(m.play, m.squad)) bad.push('play~squad');
  return bad;
}

/** The page's clock, moved on (performance.now is what Home's timer reads). */
const skipClock = (page, ms) => page.evaluate((add) => {
  window.__clockAdd = (window.__clockAdd || 0) + add;
  if (!window.__realNow) {
    window.__realNow = performance.now.bind(performance);
    performance.now = () => window.__realNow() + window.__clockAdd;
  }
}, ms);

/** A press on a shell control, in the page (the pointer's own actionability waits are not wanted here). */
const press = (page, id) => page.evaluate((x) => {
  const el = document.querySelector(`[data-id="${x}"]`);
  if (!el) throw new Error(`no control ${x}`);
  el.click();
}, id);

try {
  for (const size of SIZES) {
    const page = await openPage({ width: size.w, height: size.h }, { hasTouch: size.touch, isMobile: size.touch });
    page.on('pageerror', (e) => errors.push(`${size.name}: ${e.message}`));
    await page.goto(`http://127.0.0.1:${PORT}/?mute=1&quality=low`, { waitUntil: 'load', timeout: waitMs(120000) });
    await page.waitForFunction(() => window.__unkneel?.ctx?.app?.getState?.() === 'menu', null, { timeout: waitMs(180000) });
    await page.waitForFunction(() => window.__unkneel.ctx.net?.getStatus?.() === 'open', null, { timeout: waitMs(60000) });
    await page.waitForFunction(() => !document.querySelector('[data-id="play"]').disabled, null, { timeout: waitMs(30000) });
    // The blocks' entrance and the fonts settle.
    await page.evaluate(() => document.fonts?.ready);
    await sleep(1500);
    const idle = await page.evaluate(measure);
    const tag = size.name.replace(/t$/, '-phone');
    await shot(page, `${tag}-0-idle.png`);
    check(`${size.name} idle: the squad line is drawn`, !!idle.squad, JSON.stringify(idle.squad));
    check(`${size.name} idle: the profile chip and gear are drawn`, !!idle.profile && !!idle.gear, JSON.stringify({ profile: idle.profile, gear: idle.gear }));
    check(`${size.name} idle: all four tiles are drawn`, idle.tiles.length === 4 && idle.tiles.every((t) => !!t.box), JSON.stringify(idle.tiles));
    check(`${size.name} idle: nothing overlaps`, overlaps(idle).length === 0, overlaps(idle).join(', '));
    check(`${size.name} idle: the mode tag is drawn, enabled and names the mode Home plays ("${idle.texts.tag}")`,
      !!idle.tag && idle.tagVisible && !idle.tagDisabled && idle.texts.tag === MODE_NAMES[DEFAULT_HOME_MODE], JSON.stringify(idle.texts));
    check(`${size.name} idle: the old mode row is gone`, idle.rows === 0, String(idle.rows));

    // The tag opens the picker (a lazy chunk: it may take a moment to come).
    await press(page, 'modes');
    await page.waitForSelector('.sh-dialog--modes', { timeout: waitMs(60000) });
    await sleep(400);
    const picker = await page.evaluate(measure);
    await shot(page, `${tag}-1-picker.png`);
    const ids = picker.picker.cards.map((c) => c.id).join(',');
    check(`${size.name} picker: a plate for every mode ("${ids}")`, ids === HOME_MODES.map((id) => `mode-${id}`).join(','), ids);
    const chosenAt = HOME_MODES.indexOf(DEFAULT_HOME_MODE);
    check(`${size.name} picker: the chosen plate (${MODE_NAMES[DEFAULT_HOME_MODE]}) is lit and the others are not`,
      picker.picker.cards[chosenAt]?.lit === true && picker.picker.cards[chosenAt]?.checked === 'true'
        && picker.picker.cards.every((c, i) => c.lit === (i === chosenAt)),
      JSON.stringify(picker.picker.cards.map((c) => [c.id, c.lit, c.checked])));
    check(`${size.name} picker: the foot's PLAY is ready`, picker.picker.playDisabled === false, String(picker.picker.playDisabled));

    // The picker's keys: Down and Up step the laid-out row (the radio pattern), read off the plates'
    // own tops so that expectation follows whatever layout is measured. The row count itself is
    // pinned separately, from this size's width against the modes.css breakpoint and the plate
    // count actually offered: one to a row at phone widths, three above it with five plates and
    // two with four - else a phone rendering three-a-row would still pass the Down check below.
    const firstTop = picker.picker.cards[0]?.box?.t;
    const cols = picker.picker.cards.filter((c) => c.box && firstTop !== undefined && Math.abs(c.box.t - firstTop) <= 0.5).length;
    const plates = picker.picker.cards.length;
    const expectedCols = size.w <= 700 ? 1 : plates >= 5 ? 3 : 2;
    check(`${size.name} picker: ${expectedCols} plate(s) to a row at this width (${plates} plates)`,
      cols === expectedCols, `cols ${cols}, expected ${expectedCols}`);
    const belowAt = cols % HOME_MODES.length;
    await page.evaluate(() => document.querySelector('.sh-dialog--modes .sh-mode__card')?.focus());
    await page.keyboard.press('ArrowDown');
    await sleep(200);
    const down = await page.evaluate(measure);
    check(`${size.name} picker: Down steps the laid-out row (${cols} to a row) and the choice follows`,
      down.focus === `mode-${HOME_MODES[belowAt]}` && down.picker.cards[belowAt]?.lit === true,
      JSON.stringify({ cols, focus: down.focus, lit: down.picker.cards.map((c) => c.lit) }));
    await page.keyboard.press('ArrowUp');
    await sleep(200);
    const up = await page.evaluate(measure);
    check(`${size.name} picker: Up walks back to the first plate and the choice follows`,
      up.focus === `mode-${HOME_MODES[0]}` && up.picker.cards[0]?.lit === true,
      JSON.stringify({ focus: up.focus, lit: up.picker.cards.map((c) => c.lit) }));

    // A plate chooses: the browser remembers it, and PLAY's tag behind follows at once.
    await press(page, 'mode-ffa');
    await sleep(200);
    const chosen = await page.evaluate(measure);
    check(`${size.name} picker: a plate chooses (${MODE_NAMES.ffa} lit, the tag follows, the browser remembers)`,
      chosen.picker.cards[1]?.lit === true && chosen.picker.cards[1]?.checked === 'true' && chosen.picker.cards[0]?.lit === false
        && chosen.texts.tag === MODE_NAMES.ffa && chosen.stored === 'ffa',
      JSON.stringify({ cards: chosen.picker.cards.map((c) => [c.id, c.lit]), tag: chosen.texts.tag, stored: chosen.stored }));

    // The picker's PLAY plays the chosen mode: the panel closes and Home shows the search.
    hold(true);
    await press(page, 'play-mode');
    await page.waitForFunction(() => 'finding' in document.querySelector('.sh-menu').dataset, null, { timeout: waitMs(30000) });
    await sleep(300);
    await skipClock(page, 7000);
    // The clock text is painted by Home's update() on a frame (screenMenu.js setFinding paints the
    // stale 0:00; update() rewrites it from performance.now()): on software WebGL a frame spans
    // seconds, so a flat dwell after the skip can read 0:00 before any frame has run (CI run
    // 50487587242: 3 of 8 sizes). Poll the text itself instead — interval polling, not rAF, so
    // detection does not wait on the frame it waits for — with the same 30 s (x slow) budget as the
    // finding wait above. A timeout falls through BY DESIGN (DS433): this wait sits inside the
    // per-size loop whose results are collected for all sizes (check() pushes, printed at the
    // end) — a bare throw would abort the remaining sizes and the real-PLAY section. The
    // measure+asserts below still decide, and name the stale clock in their payload.
    await page.waitForFunction(() => /^0:(0[7-9]|1[0-9])$/.test(document.querySelector('.sh-home__clock')?.textContent || ''), null, { timeout: waitMs(30000), polling: 100 }).catch(() => {});
    const at7 = await page.evaluate(measure);
    await shot(page, `${tag}-2-finding-0m07.png`);
    await skipClock(page, 593000);
    // Same frame-painted clock: wait for the 10:0x paint, not a dwell (see above, and the
    // fall-through-by-design note on the 0:07 wait).
    await page.waitForFunction(() => /^10:0\d$/.test(document.querySelector('.sh-home__clock')?.textContent || ''), null, { timeout: waitMs(30000), polling: 100 }).catch(() => {});
    const at10 = await page.evaluate(measure);
    await shot(page, `${tag}-3-finding-10m00.png`);
    const who = `${size.name} the picker finding`;
    check(`${who}: finding, clock ${at7.texts.clock} then ${at10.texts.clock}`, at7.finding && at10.finding && /^0:(0[7-9]|1[0-9])$/.test(at7.texts.clock) && /^10:0\d$/.test(at10.texts.clock), JSON.stringify(at7.texts));
    for (const [when, m] of [['0:07', at7], ['10:00', at10]]) {
      check(`${who} ${when}: the squad line is drawn`, !!m.squad, JSON.stringify(m.squad));
      check(`${who} ${when}: the profile chip and gear are drawn`, !!m.profile && !!m.gear, JSON.stringify({ profile: m.profile, gear: m.gear }));
      const bad = overlaps(m);
      check(`${who} ${when}: nothing overlaps (line, clock, sub-line, the X, the tag, the tiles, the squad line, the profile chip, the gear)`, bad.length === 0, bad.join(', '));
      check(`${who} ${when}: FINDING MATCH and its clock on one line`, m.lines === 1 && !!m.clock && Math.abs((m.clock.t + m.clock.b) / 2 - (m.label.t + m.label.b) / 2) <= 2, JSON.stringify({ lines: m.lines, label: m.label, clock: m.clock }));
      check(`${who} ${when}: the line, the clock, the sub-line and the X inside PLAY's card, no text cut`, inside(m.label, m.play) && inside(m.clock, m.play) && inside(m.sub, m.play) && inside(m.cancel, m.play) && m.overflows.length === 0, JSON.stringify({ play: m.play, label: m.label, clock: m.clock, cancel: m.cancel, overflows: m.overflows }));
    }
    const lineMid = (at7.label.t + at7.label.b) / 2;
    const xMid = (at7.cancel.t + at7.cancel.b) / 2;
    check(`${who}: the X is centred on the line (±3 px)`, Math.abs(lineMid - xMid) <= 3, `line ${lineMid}, X ${xMid}`);
    // The baseline is `chosen` (Deathmatch picked, still before the search), not `idle` (Classic):
    // between them the tag's word changed, and the right-anchored tag's left edge follows its word
    // (menu.css .sh-home__mode). Same keys and tolerance, now against the like-for-like read.
    check(`${who}: nothing moved (PLAY, the tag, the tiles, the line)`, same(chosen.play, at7.play) && same(chosen.tag, at7.tag) && chosen.tiles.every((t, i) => same(t.box, at7.tiles[i].box)) && same(chosen.line, at7.line, ['l', 't', 'b']), JSON.stringify({ play: [chosen.play, at7.play], tag: [chosen.tag, at7.tag], line: [chosen.line, at7.line] }));
    check(`${who}: the tag gives its corner to the X and is disabled`, !at7.tagVisible && at7.tagDisabled, JSON.stringify({ visible: at7.tagVisible, disabled: at7.tagDisabled }));
    check(`${who}: the X has the focus`, at7.focus === 'cancel', at7.focus);
    check(`${who}: the sub-line names the mode ("${at7.texts.sub}")`, new RegExp(`^${MODE_NAMES.ffa} · Quick match$`, 'i').test(at7.texts.sub), at7.texts.sub);
    // A press on the tag while a match is found does nothing (it is disabled).
    const asked = await page.evaluate(() => {
      let n = 0;
      const off = window.__unkneel.ctx.events.on('ui:quickplay', () => n++);
      document.querySelector('[data-id="modes"]').click();
      off();
      return n;
    });
    check(`${who}: the tag asks for nothing while a match is found`, asked === 0, String(asked));
    const focusOnCancel = await page.evaluate(() => {
      document.querySelector('[data-id="cancel"]').click();
      return document.activeElement?.dataset?.id || '';
    });
    await sleep(300);
    const back = await page.evaluate(measure);
    // "Where it was" is the chosen-mode read: the X restores PLAY in Deathmatch, not the idle Classic.
    check(`${who}: the X brings PLAY back, where it was`, !back.finding && back.texts.label === 'Play' && back.texts.clock === '' && same(chosen.play, back.play) && same(chosen.line, back.line) && same(chosen.label, back.label) && back.texts.tag === chosen.texts.tag && back.tagVisible && !back.tagDisabled && back.texts.sub === chosen.texts.sub, JSON.stringify(back.texts));
    check(`${who}: and the focus to PLAY (the picker's PLAY is gone by now)`, focusOnCancel === 'play', focusOnCancel);
    hold(false);
    await page.waitForFunction(() => !document.querySelector('[data-id="play"]').disabled, null, { timeout: waitMs(30000) });
    await page.close();
  }
  // The hold lifted: a real Quick Play still lands in a match (the fix is the look only).
  hold(false);
  const page = await openPage({ width: 1366, height: 768 });
  page.on('pageerror', (e) => errors.push(`real: ${e.message}`));
  await page.goto(`http://127.0.0.1:${PORT}/?mute=1&quality=low`, { waitUntil: 'load', timeout: waitMs(120000) });
  await page.waitForFunction(() => window.__unkneel?.ctx?.app?.getState?.() === 'menu', null, { timeout: waitMs(180000) });
  await page.waitForFunction(() => !document.querySelector('[data-id="play"]').disabled, null, { timeout: waitMs(60000) });
  await page.click('[data-id="play"]');
  await page.waitForFunction(() => ['loading', 'preround', 'live'].includes(window.__unkneel.ctx.app.getState()), null, { timeout: waitMs(120000) });
  check('a real PLAY still lands in a match', true);
  const mode = await page.evaluate(() => window.__unkneel.ctx.game?.getMatch?.()?.mode || '');
  check(`and PLAY's match is the chosen mode ("${mode}")`, mode === 'tdm', mode);
  await page.close();
} catch (err) {
  check('the check ran to the end', false, err.message);
} finally {
  await browser.close();
  await server.close();
}
check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
if (shotErrors.length) console.log(`INFO ${shotErrors.length} screenshot(s) failed: ${shotErrors.slice(0, 3).join(' | ').slice(0, 300)}`);
const failed = results.filter((ok) => !ok).length;
console.log(failed ? `${failed} FAILED` : 'ALL PASSED');
process.exit(failed ? 1 : 0);
