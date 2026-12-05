// Real-browser check of Home's "Finding match" (CONTRACT 9.12), on its own server in this process
// (never port 3000: the live game). The server's Quick Play is held from here (the server object this
// script owns), so FINDING MATCH stays up as long as it is measured; nothing a client can reach.
//   npx vite build && node tools/finding-check.mjs [--port 3153] [--shots <dir>] [--headless] [--chrome <chrome.exe>] [--sizes 1366x768,844x390t]
// (a tablet on its side, 1024x768t, is the eighth default size). The mode row is a 44 px row under PLAY at every size.
// For each window size (a trailing "t" is a phone: touch, a coarse pointer), Home idle, then PLAY
// (Rise: PLAY is RISE since 2026-11-24) and TEAM DEATHMATCH (the row in PLAY's card where RISE · NEW
// MODE was) while a match is found, at 0:07 and at 10:00 (the widest clock):
//   - no two of PLAY's line (the label, the clock), its sub-line, the ✕, the row and the four tiles overlap;
//   - the line, the sub-line and the ✕ stay inside PLAY's card, and the ✕ is centred on the line;
//   - PLAY's line is one line (at 10:00 too), and nothing moves between idle and finding (PLAY, the row,
//     the tiles, the title row's top and bottom);
//   - the row is disabled and keeps its box: where it is a row under PLAY (a short window) it stays drawn,
//     dimmed, with no hand; in the card's corner it gives that side to the ✕ (hidden by visibility);
//   - the ✕ has the focus; the sub-line names the mode;
//   - the ✕ brings PLAY back, where it was, and the focus to the button that started the search.
// Then one real PLAY (the hold lifted) still lands in a match, and it is a Rise match. Exits 1 on any failure.
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../server/index.js';

const arg = (name, fallback) => {
  const at = process.argv.indexOf(`--${name}`);
  return at > 0 ? process.argv[at + 1] : fallback;
};
const PORT = Number(arg('port', 3153));
if (PORT === 3000) throw new Error('never port 3000: the live game runs there');
const SHOTS = arg('shots', '');
const HEADLESS = process.argv.includes('--headless');
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const executablePath = arg('chrome', process.platform === 'win32' ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' : undefined);
const SIZES = arg('sizes', '1366x768,1280x720,1536x864,1920x1080,907x510,844x390t,390x844t,1024x768t')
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const server = await startServer({ port: PORT, distDir: resolve(ROOT, 'dist'), quiet: true, accounts: null, host: '127.0.0.1' });
const rooms = server.rooms;
const realQuickPlay = rooms.quickPlay;
/** Hold every Quick Play (no answer: FINDING MATCH stays), or let them through. */
const hold = (on) => {
  rooms.quickPlay = on ? () => {} : realQuickPlay;
};
const browser = await chromium.launch({
  executablePath,
  headless: HEADLESS,
  args: [...(HEADLESS ? ['--headless=new'] : []), '--use-angle=d3d11', '--enable-gpu', '--mute-audio'],
});
const errors = [];
/** A fresh page, without the 40 Hz screen hint (a toast over the tiles that has nothing to do with Home). */
async function openPage(viewport, extra = {}) {
  const page = await browser.newPage({ viewport, ...extra });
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
  // The mode row under PLAY (2026-12-06): the row, and the Team Deathmatch label in it (the measure
  // keeps its old name, rise).
  const rise = q('[data-id="mode-tdm"]');
  const modeRow = q('.sh-home__modes');
  const cancel = q('[data-id="cancel"]');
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
  const cs = rise ? getComputedStyle(rise) : null;
  const overflows = [label, clock, sub].filter((e) => e && e.offsetParent !== null && e.scrollWidth > e.clientWidth + 1).map((e) => e.className);
  return {
    finding: 'finding' in q('.sh-menu').dataset,
    play: r(play),
    line: r(line),
    label: text(label),
    clock: text(clock),
    sub: text(sub),
    cancel: r(cancel),
    rise: r(rise),
    tiles: [...document.querySelectorAll('.sh-home__tiles > button')].map((b) => ({ id: b.dataset.id, box: r(b) })),
    texts: { label: label?.textContent || '', clock: clock?.textContent || '', sub: sub?.textContent || '', row: modeRow?.textContent || '', tag: document.querySelector('.sh-home__mode')?.textContent || '' },
    riseDisabled: !!rise?.disabled,
    riseVisible: !!cs && cs.visibility === 'visible' && cs.display !== 'none',
    lines,
    riseOpacity: cs ? Number(cs.opacity) : 1,
    riseCursor: cs?.cursor || '',
    focus: document.activeElement?.dataset?.id || '',
    overflows,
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
    ['rise', m.riseVisible ? m.rise : null],
    ...m.tiles.map((t) => [`tile:${t.id}`, t.box]),
  ].filter(([, b]) => b);
  const bad = [];
  for (let i = 0; i < parts.length; i++) {
    for (let j = i + 1; j < parts.length; j++) {
      if (parts[i][0].startsWith('tile:') && parts[j][0].startsWith('tile:')) continue;
      if (hit(parts[i][1], parts[j][1])) bad.push(`${parts[i][0]}~${parts[j][0]}`);
    }
  }
  // PLAY's card itself against the tiles, and RISE where it is a row of its own.
  for (const t of m.tiles) if (hit(m.play, t.box)) bad.push(`play~tile:${t.id}`);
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

try {
  for (const size of SIZES) {
    const page = await openPage({ width: size.w, height: size.h }, { hasTouch: size.touch, isMobile: size.touch });
    page.on('pageerror', (e) => errors.push(`${size.name}: ${e.message}`));
    await page.goto(`http://127.0.0.1:${PORT}/?mute=1&quality=low`);
    await page.waitForFunction(() => window.__bl?.ctx?.app?.getState?.() === 'menu', null, { timeout: 180000 });
    await page.waitForFunction(() => window.__bl.ctx.net?.getStatus?.() === 'open', null, { timeout: 60000 });
    await page.waitForFunction(() => !document.querySelector('[data-id="play"]').disabled, null, { timeout: 30000 });
    // The blocks' entrance and the fonts settle.
    await page.evaluate(() => document.fonts?.ready);
    await sleep(1500);
    const idle = await page.evaluate(measure);
    const tag = size.name.replace(/t$/, '-phone');
    if (SHOTS) await page.screenshot({ path: resolve(SHOTS, `${tag}-0-idle.png`) });
    check(`${size.name} idle: nothing overlaps`, overlaps(idle).length === 0, overlaps(idle).join(', '));
    check(`${size.name} idle: the mode row shown and enabled`, !!idle.rise && idle.riseVisible && !idle.riseDisabled, JSON.stringify(idle.rise));
    // firstmin-1: PLAY's card carries its mode's tag (RISE) over "Quick match"; the mode row is under it.
    check(`${size.name} idle: PLAY's card says Rise, the row holds every mode ("${idle.texts.tag}" / "${idle.texts.sub}", "${idle.texts.row}")`, /^Rise$/i.test(idle.texts.tag) && /^Quick match$/i.test(idle.texts.sub) && /^RISE\s*TDM\s*FFA\s*GUN GAME\s*KILL CONFIRMED$/i.test(idle.texts.row), JSON.stringify(idle.texts));
    // TEAM DEATHMATCH is a row under PLAY at every size since firstmin-1 (before, only in a short window).
    const row = !!idle.rise && idle.rise.t >= idle.play.b - 1;

    for (const mode of ['play', 'mode-tdm']) {
      hold(true);
      // The press and Home's answer in one turn.
      // The focus is read in the same turn as the press: in a headed window a real cursor resting over
      // the tiles would take it a moment later (hovering a control focuses it, by design).
      const focusOnPress = await page.evaluate((id) => {
        document.querySelector(`[data-id="${id}"]`).click();
        return document.activeElement?.dataset?.id || '';
      }, mode);
      await page.mouse.move(2, 2);
      const at7 = await (async () => {
        await skipClock(page, 7000);
        await sleep(400);
        return page.evaluate(measure);
      })();
      if (SHOTS) await page.screenshot({ path: resolve(SHOTS, `${tag}-1-${mode}-0m07.png`) });
      await skipClock(page, 593000);
      await sleep(400);
      const at10 = await page.evaluate(measure);
      if (SHOTS) await page.screenshot({ path: resolve(SHOTS, `${tag}-2-${mode}-10m00.png`) });
      const who = `${size.name} ${mode === 'play' ? 'PLAY (Rise)' : 'TEAM DEATHMATCH'} finding`;
      check(`${who}: finding, clock ${at7.texts.clock} then ${at10.texts.clock}`, at7.finding && at10.finding && /^0:(0[7-9]|1[0-9])$/.test(at7.texts.clock) && /^10:0\d$/.test(at10.texts.clock), JSON.stringify(at7.texts));
      for (const [when, m] of [['0:07', at7], ['10:00', at10]]) {
        const bad = overlaps(m);
        check(`${who} ${when}: nothing overlaps (line, clock, sub-line, ✕, the TDM row, tiles)`, bad.length === 0, bad.join(', '));
        check(`${who} ${when}: FINDING MATCH and its clock on one line`, m.lines === 1 && !!m.clock && Math.abs((m.clock.t + m.clock.b) / 2 - (m.label.t + m.label.b) / 2) <= 2, JSON.stringify({ lines: m.lines, label: m.label, clock: m.clock }));
        check(`${who} ${when}: the line, the clock, the sub-line and the ✕ inside PLAY's card, no text cut`, inside(m.label, m.play) && inside(m.clock, m.play) && inside(m.sub, m.play) && inside(m.cancel, m.play) && m.overflows.length === 0, JSON.stringify({ play: m.play, label: m.label, clock: m.clock, cancel: m.cancel, overflows: m.overflows }));
      }
      const lineMid = (at7.label.t + at7.label.b) / 2;
      const xMid = (at7.cancel.t + at7.cancel.b) / 2;
      check(`${who}: the ✕ is centred on the line (±3 px)`, Math.abs(lineMid - xMid) <= 3, `line ${lineMid}, ✕ ${xMid}`);
      check(`${who}: nothing moved (PLAY, the mode row, the tiles, the line)`, same(idle.play, at7.play) && same(idle.rise, at7.rise) && idle.tiles.every((t, i) => same(t.box, at7.tiles[i].box)) && same(idle.line, at7.line, ['l', 't', 'b']), JSON.stringify({ play: [idle.play, at7.play], rise: [idle.rise, at7.rise], line: [idle.line, at7.line] }));
      const riseState = JSON.stringify({ row, rise: at7.rise, visible: at7.riseVisible, disabled: at7.riseDisabled, opacity: at7.riseOpacity, cursor: at7.riseCursor });
      if (row) check(`${who}: the mode row keeps its place, drawn, disabled and dimmed (no hand)`, same(idle.rise, at7.rise) && at7.riseVisible && at7.riseDisabled && at7.riseOpacity <= 0.5 && at7.riseCursor !== 'pointer', riseState);
      else check(`${who}: the mode row is disabled and gives that side to the ✕ (its box kept)`, same(idle.rise, at7.rise) && !at7.riseVisible && at7.riseDisabled, riseState);
      check(`${who}: the ✕ has the focus`, focusOnPress === 'cancel', focusOnPress);
      const sub = mode === 'mode-tdm' ? /^Team Deathmatch\b/i : /^Rise\b/i;
      check(`${who}: the sub-line names the mode ("${at7.texts.sub}")`, sub.test(at7.texts.sub), at7.texts.sub);
      // A click on TEAM DEATHMATCH while finding does nothing (it is disabled): still finding, no second request.
      const asked = await page.evaluate(() => {
        let n = 0;
        const off = window.__bl.ctx.events.on('ui:quickplay', () => n++);
        document.querySelector('[data-id="mode-tdm"]').click();
        off();
        return n;
      });
      check(`${who}: TEAM DEATHMATCH asks for nothing while a match is found`, asked === 0, String(asked));
      const focusOnCancel = await page.evaluate(() => {
        document.querySelector('[data-id="cancel"]').click();
        return document.activeElement?.dataset?.id || '';
      });
      await sleep(300);
      const back = await page.evaluate(measure);
      check(`${who}: the ✕ brings PLAY back, where it was`, !back.finding && back.texts.label === 'Play' && back.texts.clock === '' && same(idle.play, back.play) && same(idle.line, back.line) && same(idle.label, back.label) && same(idle.rise, back.rise) && back.riseVisible && !back.riseDisabled && back.texts.sub === idle.texts.sub, JSON.stringify(back.texts));
      check(`${who}: and the focus to the button that started it`, focusOnCancel === mode, focusOnCancel);
      hold(false);
      await page.waitForFunction(() => !document.querySelector('[data-id="play"]').disabled, null, { timeout: 30000 });
    }
    await page.close();
  }
  // The hold lifted: a real Quick Play still lands in a match (the fix is the look only).
  hold(false);
  const page = await openPage({ width: 1366, height: 768 });
  page.on('pageerror', (e) => errors.push(`real: ${e.message}`));
  await page.goto(`http://127.0.0.1:${PORT}/?mute=1&quality=low`);
  await page.waitForFunction(() => window.__bl?.ctx?.app?.getState?.() === 'menu', null, { timeout: 180000 });
  await page.waitForFunction(() => !document.querySelector('[data-id="play"]').disabled, null, { timeout: 60000 });
  await page.click('[data-id="play"]');
  await page.waitForFunction(() => ['loading', 'preround', 'live'].includes(window.__bl.ctx.app.getState()), null, { timeout: 120000 });
  check('a real PLAY still lands in a match', true);
  const mode = await page.evaluate(() => window.__bl.ctx.game?.getMatch?.()?.mode || '');
  check(`and PLAY's match is Rise ("${mode}")`, mode === 'rise', mode);
  await page.close();
} catch (err) {
  check('the check ran to the end', false, err.message);
} finally {
  await browser.close();
  await server.close();
}
check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
const failed = results.filter((ok) => !ok).length;
console.log(failed ? `${failed} FAILED` : 'ALL PASSED');
process.exit(failed ? 1 : 0);
