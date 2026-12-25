// Spot-check Home, its panels and Training across desktop, a portal-sized window and touch.
// Reports layout, type, keyboard focus and measurable colours. Captures are for visual review.
//
//   npm run build && node tools/ux-audit.mjs [--strict] [--only home,hud] [--port=3168]
//     [--shots=.shots/ux] [--chrome=<path>] [--headed] [--slow N]
//
// The art plates are skipped for contrast (a picture is not a computed background).
import { bootToolServer } from './lib/bootServer.mjs';
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromePath, glArgs } from './lib/chrome.mjs';
import { flag } from './lib/argv.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(flag(process.argv, 'port', 3168));
if (PORT === 3000 || PORT === 3100) throw new Error('never 3000 (the live game) or 3100 (the owner\'s preview)');
const STRICT = process.argv.includes('--strict');
const HEADED = process.argv.includes('--headed');
const SHOTS = resolve(ROOT, flag(process.argv, 'shots', '.shots/ux'));
// Software WebGL (a GPU-less CI runner draws through SwiftShader) spends seconds on a frame, so a capture
// gets the time it needs there only (GPU unchanged): a picture is evidence, not a game assertion.
const SOFTWARE = process.env.UNKNEEL_GL === 'swiftshader';
// --slow N (software only; ci.yml passes 3, software defaults to 3) scales the frame-spanning waits
// (goto, reaching menu/live, the panel) via waitMs; actionability, pointer-lock and dwells stay raw.
const _s = Number(flag(process.argv, 'slow', SOFTWARE ? '3' : '1'));
const SLOW = Number.isFinite(_s) && _s > 0 ? _s : (SOFTWARE ? 3 : 1);
const waitMs = (ms) => (SOFTWARE ? ms * SLOW : ms);
const SHOT_TIMEOUT = SOFTWARE ? 240000 : 30000;
// The screens every player meets, and the windows they meet them in: a desktop, a portal frame
// (CrazyGames' 907 x 510), and a phone (menus upright, the match on its side).
// Only the `touch` viewports emulate a finger (hasTouch + isMobile, so `(pointer: coarse)` matches and
// the shell shows its touch UI, CONTRACT 7.8). The portal frame is a desktop window on a mouse, so the
// 44 px tap floor is reported there but does not gate the run; it gates portrait and landscape.
const SCREENS = [
  { name: 'home' },
  { name: 'modes', select: ['modes'] },
  { name: 'loadout', select: ['loadout'] },
  { name: 'challenges', select: ['challenges'] },
  { name: 'profile', select: ['profile'] },
  { name: 'settings', select: ['settings'] },
  { name: 'controls', select: ['settings', 'controls'] },
  { name: 'hud', select: ['training'], vps: ['desktop', 'portal', 'landscape'] },
];
const VIEWPORTS = [
  { name: 'desktop', width: 1280, height: 720 },
  { name: 'portal', width: 907, height: 510 },
  { name: 'portrait', width: 412, height: 915, touch: true },
  // A phone on its side, its own controls in place (portrait is the turn-the-phone cover, not the HUD).
  { name: 'landscape', width: 915, height: 412, touch: true },
];

const FOCUS = () => {
  const el = document.activeElement;
  if (!el || el === document.body) return null;
  const inFrame = (r) => r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight;
  let r = el.getBoundingClientRect();
  // A control below the fold of its own scroll container is not lost focus: bring it in (the nearest
  // scroll container only) and measure again, so the verdict is about focus, not preventScroll.
  if (!inFrame(r)) {
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    r = el.getBoundingClientRect();
  }
  return {
    what: el.dataset.id || el.getAttribute('aria-label') || el.className,
    visible: el.checkVisibility({ opacityProperty: true, visibilityProperty: true }),
    inFrame: inFrame(r),
    keyboard: el.matches(':focus-visible'),
  };
};

/** The part of an ink rect the player can actually see: cut by every clipping ancestor's box.
    A scrollport (auto/scroll) clips paint too, so a card the dialog body scrolls half out of view
    paints nothing past the body's edge, and its ink cannot overlap the foot outside the body.
    A position:fixed ancestor escapes the clips above it (its containing block is the viewport),
    unless a transform/filter/perspective/will-change ancestor (fixedCb) contains it: then clip up
    to and including that ancestor, then stop.
    `ancestors` is nearest first and `what` names the clipping box. null when none of it shows.
    @param {{left:number, top:number, right:number, bottom:number}} r
    @param {Array<{left:number, top:number, right:number, bottom:number, overflowX:string, overflowY:string, what?:string, position?:string, fixedCb?:boolean}>} ancestors
    @returns {{left:number, top:number, right:number, bottom:number} | null} */
export const visibleRect = (r, ancestors) => {
  let box = r;
  let last = ancestors.length - 1;
  for (let i = 0; i <= last; i++) {
    const a = ancestors[i];
    if (a.overflowX !== 'visible' || a.overflowY !== 'visible') {
      const left = Math.max(box.left, a.left);
      const top = Math.max(box.top, a.top);
      const right = Math.min(box.right, a.right);
      const bottom = Math.min(box.bottom, a.bottom);
      if (right - left < 0.5 || bottom - top < 0.5) return null;
      box = { left, top, right, bottom };
    }
    if (a.position === 'fixed') {
      let cb = i + 1;
      while (cb < ancestors.length && !ancestors[cb].fixedCb) cb++;
      if (cb >= ancestors.length) break;
      last = cb;
    }
  }
  return box;
};

/** A label whose ink runs past a clipping box (or the frame) is a label the player cannot finish
    reading. Only an axis that clips (hidden/clip) cuts text — auto/scroll axes scroll — and only
    ink that intersects the box; stop at the nearest scrollport, where the rest is scrollable.
    `visible` false (no visible ink) skips ancestor clips, as the tool always did; the frame still applies.
    Returns the clipping box, the axis cut ('x', 'y' or 'frame-right') and the px of ink past that box edge.
    @param {{left:number, top:number, right:number, bottom:number}} ink
    @param {Array<{left:number, top:number, right:number, bottom:number, overflowX:string, overflowY:string, what?:string}>} ancestors
    @param {number} frameWidth
    @param {boolean} [visible]
    @returns {{by:string, axis:'x'|'y'|'frame-right', edge:number} | null} */
export const cutBy = (ink, ancestors, frameWidth, visible = true) => {
  if (visible) {
    for (const a of ancestors) {
      const cx = /hidden|clip/.test(a.overflowX);
      const cy = /hidden|clip/.test(a.overflowY);
      const scroll = /auto|scroll/.test(a.overflowX) || /auto|scroll/.test(a.overflowY);
      if (cx || cy) {
        const xOver = cx && ink.right > a.left && ink.left < a.right ? Math.max(a.left - ink.left, ink.right - a.right) : 0;
        const yOver = cy && ink.bottom > a.top && ink.top < a.bottom ? Math.max(a.top - ink.top, ink.bottom - a.bottom) : 0;
        if (xOver > 0.5 || yOver > 0.5) {
          return xOver >= yOver ? { by: a.what, axis: 'x', edge: xOver } : { by: a.what, axis: 'y', edge: yOver };
        }
      }
      if (scroll) break;
    }
  }
  if (ink.right > frameWidth + 1) return { by: 'the frame', axis: 'frame-right', edge: ink.right - frameWidth };
  return null;
};

/** Overlap of two ink rects when more than 4 px on both axes, else null.
    @param {{left:number, top:number, right:number, bottom:number}} a
    @param {{left:number, top:number, right:number, bottom:number}} b
    @returns {{ox:number, oy:number} | null} */
export const rectOverlap = (a, b) => {
  const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  return ox > 4 && oy > 4 ? { ox, oy } : null;
};

/** In the page: observations about the visible, interactive screen.
    The pure rect helpers arrive as arguments, serialized into the evaluate call. */
const AUDIT = (visibleRect, cutBy, rectOverlap) => {
  const seen = (el) => {
    if (el.closest('[inert]') || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const parse = (c) => {
    const m = /rgba?\(([^)]+)\)/.exec(c || '');
    if (!m) return null;
    const n = m[1].split(/[,/ ]+/).filter(Boolean).map(Number);
    return { r: n[0], g: n[1], b: n[2], a: n.length > 3 ? n[3] : 1 };
  };
  const lum = (c) => {
    const f = (v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
  };
  const ratio = (a, b) => {
    const l1 = lum(a);
    const l2 = lum(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  };
  /** What is really drawn behind an element's own pixels, found by hit-testing down through the stack
      (the parent chain alone misses a sibling fill: the home card's ink sat on the page's black).
      null when a picture or the game canvas is behind it: that contrast is for the eye. */
  const behind = (el) => {
    const r = el.getBoundingClientRect();
    const pts = [
      [r.left + r.width / 2, r.top + r.height / 2],
      [r.left + 2, r.top + r.height / 2],
      [r.right - 2, r.top + r.height / 2],
      [r.left + r.width / 2, r.top + 2],
      [r.left + r.width / 2, r.bottom - 2],
    ];
    for (const [x, y] of pts) {
      if (x < 0 || y < 0 || x >= window.innerWidth || y >= window.innerHeight) continue;
      for (const n of document.elementsFromPoint(x, y)) {
        if (n === el || el.contains(n)) continue;
        if (n.tagName === 'CANVAS') return null;
        const s = getComputedStyle(n);
        if (s.backgroundImage && s.backgroundImage !== 'none') return null;
        const bg = parse(s.backgroundColor);
        if (bg?.a === 1) return bg;
        if (bg?.a > 0) return null;
      }
    }
    return null;
  };
  const label = (el) => el.dataset?.id || [...el.classList].slice(0, 2).join('.') || el.tagName;
  const LAYOUT = new Set(['width', 'height', 'top', 'left', 'right', 'bottom', 'inset', 'margin', 'margin-top',
    'margin-left', 'margin-right', 'margin-bottom', 'padding', 'padding-top', 'padding-left', 'padding-right',
    'padding-bottom', 'font-size', 'letter-spacing', 'line-height', 'border-width', 'flex', 'flex-basis',
    'max-height', 'min-height', 'max-width', 'min-width', 'grid-template-columns', 'grid-template-rows']);
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const out = { contrast: [], targets: [], overflow: [], clipped: [], collide: [], sizes: {}, motionProps: {}, backdrop: 0, motion: 0, counted: 0 };
  const texts = [];
  for (const el of document.querySelectorAll('body *')) {
    if (!seen(el)) continue;
    out.counted++;
    const s = getComputedStyle(el);
    if (s.backdropFilter && s.backdropFilter !== 'none') out.backdrop++;
    // Per-frame cost: a transition on a property that lays out or repaints. A colour on hover is paint
    // only and stays put; width, height, top, left and the rest move the frame around it.
    for (const p of s.transitionProperty.split(',').map((v) => v.trim())) {
      if (LAYOUT.has(p)) {
        out.motion++;
        const key = `${p} ${label(el)}`;
        out.motionProps[key] = (out.motionProps[key] || 0) + 1;
      }
    }
    const rect = el.getBoundingClientRect();
    if (rect.right > vw + 1 && (s.position === 'fixed' || s.position === 'absolute')) {
      // A plate painted past the frame inside a clipping box is a bleed, not a scrollbar.
      let clipped = false;
      for (let n = el.parentElement; n && n !== document.body; n = n.parentElement) {
        if (/hidden|clip|auto|scroll/.test(getComputedStyle(n).overflowX)) { clipped = true; break; }
      }
      if (!clipped) out.overflow.push({ what: label(el), right: Math.round(rect.right), vw });
    }
    // Text this element itself draws (not its children's).
    const nodes = [...el.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE && n.textContent.trim());
    if (!nodes.length) continue;
    const text = nodes.map((n) => n.textContent.trim()).join(' ');
    const range = document.createRange();
    range.setStartBefore(nodes[0]);
    range.setEndAfter(nodes[0]);
    const ink = range.getBoundingClientRect();
    const ancestors = [];
    for (let n = el.parentElement; n && n !== document.documentElement; n = n.parentElement) {
      const ns = getComputedStyle(n);
      const nr = n.getBoundingClientRect();
      ancestors.push({
        left: nr.left, top: nr.top, right: nr.right, bottom: nr.bottom, overflowX: ns.overflowX, overflowY: ns.overflowY, what: label(n),
        position: ns.position,
        fixedCb: ns.transform !== 'none' || ns.filter !== 'none' || ns.perspective !== 'none' || (!!ns.willChange && ns.willChange !== 'auto'),
      });
    }
    const vis = visibleRect(ink, ancestors);
    // A label whose ink runs past a clipping box (or the frame) is a label the player cannot finish
    // reading (cutBy: per-axis hidden/clip, stop at the nearest scrollport).
    if (s.textOverflow !== 'ellipsis') {
      const cut = cutBy(ink, ancestors, window.innerWidth, !!vis);
      if (cut) out.clipped.push({ what: label(el), by: cut.by, text: text.slice(0, 24), axis: cut.axis, edge: Math.round(cut.edge) });
    }
    const transient = !!el.closest('.sh-toasts, .sh-idle');
    texts.push({ el, r: vis, what: label(el), text: text.slice(0, 24), transient });
    const size = Number.parseFloat(s.fontSize);
    out.sizes[Math.round(size)] = (out.sizes[Math.round(size)] || 0) + 1;
    const fg = parse(s.color);
    const bg = behind(el);
    if (!fg || !bg || fg.a < 0.95) continue;
    const c = ratio(fg, bg);
    const large = size >= 24 || (size >= 18.66 && Number(s.fontWeight) >= 700);
    const need = large ? 3 : 4.5;
    if (c < need) out.contrast.push({ what: label(el), text: text.slice(0, 28), ratio: Math.round(c * 100) / 100, need, size: Math.round(size), fg: s.color, bg: `rgb(${bg.r}, ${bg.g}, ${bg.b})` });
  }
  // Tap targets: what a finger has to hit. The 44 px floor is a touch criterion (CONTRACT 7.8), so
  // this list is collected everywhere but only gates a touch viewport (the report marks which). Dense
  // 30–42 px controls on a desktop are deliberate: the pointer is precise.
  for (const el of document.querySelectorAll('button, a[href], [role="button"], [data-nav], input[type="checkbox"], select')) {
    if (!seen(el) || el.matches(':disabled, [aria-disabled="true"]')) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 44 || r.height < 44) out.targets.push({ what: label(el), w: Math.round(r.width), h: Math.round(r.height) });
  }
  out.scroll = { w: document.documentElement.scrollWidth, vw, h: document.documentElement.scrollHeight, vh };
  // Two labels drawn over each other: one of them cannot be read. Only the ink each one actually
  // shows counts, so a label cut short by its scrollport is not blamed for what the clip hides.
  for (let i = 0; i < texts.length; i++) {
    for (let j = i + 1; j < texts.length; j++) {
      const a = texts[i];
      const b = texts[j];
      if (!a.r || !b.r || a.transient || b.transient || a.el.contains(b.el) || b.el.contains(a.el)) continue;
      const o = rectOverlap(a.r, b.r);
      if (o) out.collide.push({ a: `${a.what} "${a.text}"`, b: `${b.what} "${b.text}"`, ox: Math.round(o.ox), oy: Math.round(o.oy) });
    }
  }
  return out;
};

const rank = (list) => list.slice().sort((a, b) => (a.ratio ?? 99) - (b.ratio ?? 99));
const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

const main = async () => {
const only = String(flag(process.argv, 'only', '')).split(',').filter(Boolean);
if (only.some((name) => !SCREENS.some((screen) => screen.name === name))) throw new Error(`Unknown screen in --only: ${only.join(', ')}`);
const browser = await chromium.launch({ executablePath: flag(process.argv, 'chrome', chromePath()), headless: !HEADED, args: [...glArgs(), '--mute-audio'] });
const server = await bootToolServer({ port: PORT, distDir: resolve(ROOT, 'dist') });
mkdirSync(SHOTS, { recursive: true });
const findings = [];
console.log(`UX audit of ${resolve(ROOT, 'dist')}`);
try {
  for (const screen of SCREENS.filter((s) => !only.length || only.includes(s.name))) {
    for (const vp of VIEWPORTS.filter((v) => !screen.vps || screen.vps.includes(v.name))) {
      const page = await browser.newPage({ viewport: { width: vp.width, height: vp.height }, hasTouch: !!vp.touch, isMobile: !!vp.touch });
      try {
        await page.goto(`http://127.0.0.1:${server.port}/?quality=low`, { waitUntil: 'domcontentloaded', timeout: waitMs(90000) });
        await page.waitForFunction(() => window.__unkneel?.state?.() === 'menu', null, { timeout: waitMs(120000), polling: 250 });
        for (const id of screen.select || []) {
          const control = page.locator(`button[data-id="${id}"]`).filter({ visible: true });
          if (vp.touch) await control.tap({ timeout: 30000 });
          else await control.click({ timeout: 30000 });
        }
        if (screen.name === 'hud') {
          await page.waitForFunction(() => window.__unkneel.state() === 'live', null, { timeout: waitMs(120000), polling: 250 });
          if (!vp.touch) {
            // The click itself can land before the game accepts it (a starved frame still
            // settling): retry the click+lock pair like polish-1's lock loop instead of one
            // raw 20 s wait (run 51791350596: hud @ desktop timed out here while every other
            // viewport passed). A genuine lock refusal still fails after the attempts.
            for (let attempt = 0; attempt < 4; attempt++) {
              await page.mouse.click(vp.width / 2, vp.height / 2);
              const locked = await page.waitForFunction(() => !!document.pointerLockElement, null, { timeout: waitMs(20000), polling: 200 }).then(() => true, () => false);
              if (locked) break;
              if (attempt === 3) throw new Error('pointer lock never granted after 4 click attempts');
            }
          } else {
            await page.waitForSelector('.hud-root.is-touch');
          }
        } else if (screen.select) {
          // Controls is a category level inside the settings panel (panelSettings), so the top
          // panel stays 'settings' there; from the lobby it opens as its own panel.
          await page.waitForFunction((name) => { const p = window.__unkneel.ctx.shell.getPanel(); return p === name || (name === 'controls' && p === 'settings'); }, screen.name, { timeout: waitMs(30000), polling: 250 });
        }
        await page.evaluate(() => document.fonts.ready);
        await page.mouse.move(vp.width / 2, vp.height / 2);
        await page.waitForTimeout(screen.name === 'hud' ? 4500 : 500);
        const r = await page.evaluate(`(${AUDIT})(${visibleRect},${cutBy},${rectOverlap})`);
        const file = resolve(SHOTS, `${screen.name}-${vp.name}.png`);
        let shotError = null;
        // A failed capture is reported and gated like any other hard finding, but it must not throw away
        // the layout findings already measured for this screen: the shot is evidence, the audit is `r`.
        await page.screenshot({ path: file, timeout: SHOT_TIMEOUT }).catch((e) => { shotError = String(e && e.message || e).slice(0, 120); });
        if (shotError) console.log(`   screenshot failed: ${shotError}`);
        const sizes = Object.keys(r.sizes).map(Number).sort((a, b) => a - b);
        let focus = null;
        if (!vp.touch && screen.name !== 'hud') {
          await page.keyboard.press('Tab');
          focus = await page.evaluate(FOCUS);
        }
        console.log(`\n== ${screen.name} @ ${vp.name} ${vp.width}x${vp.height}: ${r.counted} elements, sizes [${sizes.join(', ')}], backdrop-filter ${r.backdrop}, layout transitions ${r.motion}`);
        if (focus) console.log(`   Tab → ${focus.what}; keyboard focus ${focus.keyboard ? 'yes' : 'no'}; in frame ${focus.visible && focus.inFrame ? 'yes' : 'no'}`);
        if (r.scroll.w > r.scroll.vw + 1) console.log(`   HORIZONTAL OVERFLOW: ${r.scroll.w} > ${r.scroll.vw}`);
        if (r.scroll.h > r.scroll.vh + 1) console.log(`   vertical scroll: ${r.scroll.h} > ${r.scroll.vh}`);
        for (const c of rank(r.contrast).slice(0, 8)) console.log(`   contrast ${c.ratio} < ${c.need}  ${c.size}px  ${c.what}  "${c.text}"  fg ${c.fg} on ${c.bg}`);
        if (r.contrast.length > 8) console.log(`   ... ${r.contrast.length - 8} more under contrast`);
        for (const t of r.targets.slice(0, 8)) console.log(`   tap ${t.w}x${t.h}  ${t.what}`);
        if (r.targets.length > 8) console.log(`   ... ${r.targets.length - 8} more under tap targets`);
        for (const [k, v] of Object.entries(r.motionProps)) console.log(`   transition on ${k} x${v}`);
        for (const o of r.overflow.slice(0, 6)) console.log(`   past the frame: ${o.what} right ${o.right} > ${o.vw}`);
        for (const c of r.clipped.slice(0, 8)) console.log(`   cut: ${c.what} "${c.text}" by ${c.by} [${c.axis}:+${c.edge}px]`);
        if (r.clipped.length > 8) console.log(`   ... ${r.clipped.length - 8} more cut by their box`);
        for (const c of r.collide.slice(0, 8)) console.log(`   over each other (${c.ox}x${c.oy} px): ${c.a}  /  ${c.b}`);
        if (r.collide.length > 8) console.log(`   ... ${r.collide.length - 8} more overlaps`);
        findings.push({ screen: screen.name, vp: vp.name, touch: !!vp.touch, contrast: r.contrast.length, targets: r.targets.length, overflow: r.overflow.length, clipped: r.clipped.length, collide: r.collide.length, sizes: sizes.length, backdrop: r.backdrop, motion: r.motion, horizontal: r.scroll.w > r.scroll.vw + 1, focusLost: focus && (!focus.inFrame || !focus.visible), shotFailed: shotError });
      } catch (err) {
        // One screen that never reaches its state must not lose the rest of the audit.
        console.log(`\n== ${screen.name} @ ${vp.name}: FAILED (${String(err && err.message || err).slice(0, 120)})`);
        findings.push({ screen: screen.name, vp: vp.name, crashed: true });
      } finally {
        await page.close();
      }
    }
  }
} finally {
  await browser.close();
  await server.close();
}
console.log('\n== summary');
for (const f of findings) console.log(`   ${f.screen}/${f.vp}: contrast ${f.contrast}, tap ${f.targets}, past-frame ${f.overflow}, cut ${f.clipped}, overlapping ${f.collide}, type sizes ${f.sizes}, backdrop ${f.backdrop}, layout transitions ${f.motion}${f.shotFailed ? `, screenshot FAILED (${f.shotFailed})` : ''}`);
// Tap targets only gate a touch viewport: the 44 px floor is a touch criterion (CONTRACT 7.8).
const hard = findings.filter((f) => f.horizontal || f.focusLost || f.crashed || f.shotFailed || f.clipped > 0 || f.collide > 0 || (f.touch && f.targets > 0));
if (STRICT && hard.length) {
  console.log(`\nSTRICT: ${hard.length} screen(s) with a hard finding`);
  process.exit(1);
}
console.log(`\n${hard.length ? `${hard.length} screen(s) with a finding` : 'no hard findings'}`);
};

if (isMain) await main();
