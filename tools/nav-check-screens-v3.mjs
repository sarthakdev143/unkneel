// Real-browser check of the v3 Post-match, Loadout and Profile (CONTRACT 9.12): the keyboard and a
// gamepad reach every control, Enter / A selects, Esc / B goes back, no text field traps the d-pad,
// the first focus is sensible and Tab follows the screen. Keys are pressed for real, and a pad is
// played the way client/src/core/input.js plays it: the d-pad and B as a synthetic keydown dispatched
// on the focused element (dispatchMenuKey), A as a click() on the focused button.
//   npx vite build && PORT=3163 node server/index.js        (never port 3000: the live game)
//   npm run dev  (or any Vite dev server on the worktree)    for the post-match viewer fixture
//   node tools/nav-check-screens-v3.mjs http://localhost:3163 http://127.0.0.1:5173 [--chrome <chrome.exe>]
// The first URL is a running build (Loadout and Profile are opened from Home; the death card's
// "[L] Change loadout" in a real match against bots on the test range); the second a Vite dev server
// (the post-match plays on the viewer's fixtures: a public room on a live clock, a private room's host
// and member, a guest's sign-in door; Profile's SIGN OUT and SIGN IN). Narrow windows (844 x 390,
// 390 x 844) check the focus stays in view. Exits 1 on any failure (a match in which nobody dies in
// 150 s prints SKIP for the death card).
import { chromium } from 'playwright-core';

const base = process.argv[2] || 'http://localhost:3163';
const viewer = process.argv[3] || 'http://127.0.0.1:5173';
const at = process.argv.indexOf('--chrome');
const executablePath = at > 0 ? process.argv[at + 1] : process.platform === 'win32' ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' : undefined;
const browser = await chromium.launch({ executablePath, args: ['--headless=new', '--use-angle=d3d11', '--enable-gpu'] });
const results = [];
const check = (name, ok, detail = '') => results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function driver(page) {
  return {
    /** The focused control, named as a player would. */
    active: () =>
      page.evaluate(() => {
        const a = document.activeElement;
        if (!a || a === document.body) return 'none';
        const label = a.querySelector?.('.sh-vi__label');
        if (a.classList.contains('sh-kit')) return `kit:${a.dataset.kit}`;
        if (a.classList.contains('sh-post__xp')) return 'XP';
        return a.dataset.id || a.dataset.kind || a.getAttribute('aria-label') || (label ? label.textContent : '') || a.textContent.trim() || a.className;
      }),
    press: async (k) => {
      await page.keyboard.press(k);
      await sleep(120);
    },
    /** A pad's d-pad or B, as core/input.js sends it: a bubbling keydown on the focused element. */
    pad: async (key) => {
      await page.evaluate((k) => (document.activeElement || window).dispatchEvent(new KeyboardEvent('keydown', { key: k, code: k, bubbles: true, cancelable: true })), key);
      await sleep(120);
    },
    /** Pad A: core/input.js clicks the focused element when it is a button. */
    padA: async () => {
      await page.evaluate(() => document.activeElement?.matches?.('button') && document.activeElement.click());
      await sleep(180);
    },
    /** Is the element on screen (laid out and not hidden)? */
    shown: (selector) =>
      page.evaluate((s) => {
        const el = document.querySelector(s);
        if (!el) return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
      }, selector),
  };
}

// ------------------------------------------------------------- post-match ---
{
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const d = driver(page);
  await page.goto(`${viewer}/dev/viewer.html?asset=ui:postmatch:live`);
  await page.waitForFunction(() => window.__viewer?.ready || window.__viewer?.error, null, { timeout: 120000 });
  const phase = () => page.evaluate(() => document.querySelector('.sh-post')?.dataset.phase);
  check('Post-match: the slam first (the word and the score alone)', (await phase()) === 'slam' && !(await d.shown('.sh-post__menu .sh-post__again')), await phase());
  await sleep(2300);
  check('Post-match: the slam gives way to your match, PLAY AGAIN has the focus', (await phase()) === 'you' && (await d.active()) === 'Play again', `${await phase()} / ${await d.active()}`);
  await d.press('KeyX');
  await sleep(300);
  check('Post-match: a fresh key skips your match and the XP to the end', (await phase()) === 'rest', await phase());
  await sleep(500);
  const walk = [];
  for (let i = 0; i < 4; i++) {
    await d.pad('ArrowDown');
    walk.push(await d.active());
  }
  check('PAD: the d-pad walks the menu (Cancel joins it while PLAY AGAIN counts), and stops at the end', walk.join(',') === 'Cancel,Scoreboard,Leave room,Leave room', walk.join(','));
  await d.press('ArrowUp');
  check('Post-match: Up walks back', (await d.active()) === 'Scoreboard', await d.active());
  await d.press('Enter');
  check('Post-match: Enter on SCOREBOARD opens the final scoreboard', await d.shown('.sh-post__board'), '');
  await d.press('ArrowUp');
  await d.press('ArrowUp');
  check('Post-match: the board stays open while the focus walks', (await d.shown('.sh-post__board')) && (await d.active()) === 'Play again', await d.active());
  await d.pad('Escape');
  check('PAD: B closes the board onto SCOREBOARD', !(await d.shown('.sh-post__board')) && (await d.active()) === 'Scoreboard', await d.active());
  await d.press('ArrowUp');
  await d.press('ArrowUp');
  await d.press('ArrowUp');
  check('Post-match: Up from PLAY AGAIN reaches the XP block', (await d.active()) === 'XP', await d.active());
  await d.padA();
  check('PAD: A on the XP block opens the breakdown in the corner', await d.shown('.sh-rw--lines'), '');
  await d.press('Escape');
  check('Post-match: Esc closes the breakdown onto the block', !(await d.shown('.sh-rw--lines')) && (await d.active()) === 'XP', await d.active());
  const tabs = [];
  for (let i = 0; i < 5; i++) {
    await d.press('Tab');
    tabs.push(await d.active());
  }
  check('Post-match: Tab follows the screen and wraps', tabs.join(',') === 'Play again,Cancel,Scoreboard,Leave room,XP', tabs.join(','));
  await d.press('ArrowDown');
  await d.pad('Escape');
  const sent = await page.evaluate(() => (window.__shellSent || []).map(([n, p]) => `${n}:${JSON.stringify(p)}`));
  check('PAD: B while PLAY AGAIN counts cancels it (this player sits the next one out)', sent.some((s) => /ready":false/.test(s)) && !(await d.shown('.sh-post__cancel')), sent.join(' | '));
  await d.padA();
  const sent2 = await page.evaluate(() => (window.__shellSent || []).map(([n]) => n));
  check('PAD: A on PLAY AGAIN sends it', sent2.some((n) => n === 'ui:playagain'), sent2.join(','));
  check('Post-match: no page errors', errors.length === 0, errors.slice(0, 2).join(' | '));
  await page.close();
}

// ------------------------------------- private rooms, the guest door, profile sign in / out ---
/** A settled viewer fixture with the focus on `focus`. */
async function fixture(asset, focus) {
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${viewer}/dev/viewer.html?asset=${asset}${focus ? `&focus=${focus}` : ''}`);
  await page.waitForFunction(() => window.__viewer?.ready || window.__viewer?.error, null, { timeout: 120000 });
  await sleep(1200);
  return { page, d: driver(page), errors, sent: () => page.evaluate(() => (window.__shellSent || []).map(([n, p]) => `${n}:${JSON.stringify(p)}`)) };
}
{
  // A private room's host: PLAY AGAIN starts the next match.
  const host = await fixture('ui:postmatch', '.sh-post__again');
  check('Private host: PLAY AGAIN has the focus and says what it does', (await host.d.active()) === 'Play again' && (await host.page.evaluate(() => document.querySelector('.sh-post__again .sh-vi__v')?.textContent)) === 'Start the next match', await host.d.active());
  await host.d.padA();
  check('PAD: A on the host\'s PLAY AGAIN starts the next match', (await host.sent()).some((s) => s.startsWith('ui:playagain')), (await host.sent()).join(' | '));
  check('Private host: no page errors', host.errors.length === 0, host.errors.slice(0, 2).join(' | '));
  await host.page.close();
  // A private room's member: READY UP, a toggle.
  const member = await fixture('ui:postmatch:private', '.sh-post__again');
  check('Private member: READY UP in PLAY AGAIN\'s place', (await member.d.active()) === 'Ready up', await member.d.active());
  await member.d.padA();
  check('PAD: A readies up (READY, "Ready, waiting for the host")', (await member.sent()).some((s) => /setready:\{"ready":true\}/.test(s)) && (await member.d.active()) === 'Ready', `${await member.d.active()} / ${(await member.sent()).join(' | ')}`);
  await member.d.press('Enter');
  check('Private member: Enter un-readies it', (await member.sent()).some((s) => /setready:\{"ready":false\}/.test(s)) && (await member.d.active()) === 'Ready up', await member.d.active());
  await member.page.close();
  // A guest: the sign-in door in the corner, after LEAVE ROOM.
  const guest = await fixture('ui:postmatch:guest', '.sh-post__again');
  for (let i = 0; i < 3; i++) await guest.d.pad('ArrowDown');
  check('Guest: the d-pad reaches "Sign in to keep this XP" after LEAVE ROOM', (await guest.d.active()) === 'Sign in to keep this XP', await guest.d.active());
  await guest.d.padA();
  await sleep(400);
  check('PAD: A on it opens the sign-in page', await guest.page.evaluate(() => !!document.querySelector('.sh-modal--signin')), '');
  await guest.d.pad('Escape');
  await sleep(300);
  check('PAD: B closes the sign-in page back to the post-match', await guest.page.evaluate(() => !document.querySelector('.sh-modal--signin') || document.querySelector('.sh-modal--signin').classList.contains('is-leaving')), '');
  await guest.page.close();
  // Profile: SIGN OUT for an account, SIGN IN for a guest.
  const account = await fixture('ui:profile');
  for (let i = 0; i < 3; i++) await account.d.pad('ArrowDown');
  check('Profile (account): the d-pad reaches SIGN OUT', (await account.d.active()) === 'Sign out', await account.d.active());
  await account.d.padA();
  await sleep(300);
  check('PAD: A on SIGN OUT signs out', await account.page.evaluate(() => [...document.querySelectorAll('.sh-toast')].some((t) => /sign out/i.test(t.textContent))), '');
  await account.page.close();
  const g = await fixture('ui:profile:guest');
  for (let i = 0; i < 3; i++) await g.d.pad('ArrowDown');
  check('Profile (guest): the d-pad reaches SIGN IN', (await g.d.active()) === 'Sign in', await g.d.active());
  await g.d.padA();
  await sleep(400);
  check('PAD: A on SIGN IN opens the sign-in page', await g.page.evaluate(() => !!document.querySelector('.sh-modal--signin')), '');
  await g.page.close();
}

// ------------------------------------------------------ loadout and profile ---
// (a build URL of "-" checks the post-match alone)
if (base === '-') {
  console.log(results.join('\n'));
  await browser.close();
  process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
}
const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const d = driver(page);
const panel = () => page.evaluate(() => window.__bl?.ctx?.shell?.getPanel?.());
const open = async (name) => {
  await page.evaluate((n) => window.__bl.exec('shell.panel', n), name);
  await sleep(500);
};
await page.goto(`${base}/?mute=1`);
await page.waitForFunction(() => window.__bl?.ctx?.app?.getState?.() === 'menu', null, { timeout: 120000 });
await page.waitForFunction(() => window.__bl?.ctx?.net?.getStatus?.() === 'open', null, { timeout: 60000 });
await sleep(800);

await open('loadout');
check('Loadout: opens on PRIMARY', (await d.active()) === 'kit:primary', await d.active());
const kitWalk = [];
for (let i = 0; i < 6; i++) {
  await d.pad('ArrowDown');
  kitWalk.push(await d.active());
}
check('PAD: the d-pad walks the kit and stops on DONE', kitWalk.join(',') === 'kit:secondary,kit:tactical,kit:camo,kit:presets,Done,Done', kitWalk.join(','));
for (let i = 0; i < 6; i++) await d.press('ArrowUp');
check('Loadout: Up from PRIMARY reaches the slot row', await page.evaluate(() => document.activeElement?.classList.contains('sh-slot')), await d.active());
await d.pad('ArrowRight');
const slotRight = await page.evaluate(() => [document.activeElement?.dataset?.slot, document.activeElement?.getAttribute('aria-disabled'), document.querySelector('.sh-loadout__why')?.textContent]);
check('PAD: d-pad Right walks the slot row onto a shut slot, which says why', slotRight[0] === '1' && slotRight[1] === 'true' && !!slotRight[2], slotRight.join(' / '));
await d.press('ArrowRight');
check('Loadout: Right again reaches slot 3', (await page.evaluate(() => document.activeElement?.dataset?.slot)) === '2', '');
await d.press('ArrowLeft');
await d.pad('ArrowLeft');
check('Loadout: Left walks back to slot 1', (await page.evaluate(() => document.activeElement?.dataset?.slot)) === '0', '');
await d.pad('ArrowDown');
check('PAD: d-pad Down from the slot row comes back to PRIMARY', (await d.active()) === 'kit:primary', await d.active());
// The sidearm and the tactical lists, as the primary's.
const kitOf = (slot) => page.evaluate((s) => window.__bl.ctx.game.getLoadout?.()?.[s] || window.__bl.ctx.settings.get('loadout')?.[s], slot);
for (const [slot, line] of [
  ['secondary', 'kit:secondary'],
  ['tactical', 'kit:tactical'],
]) {
  await d.pad('ArrowDown');
  const was = await kitOf(slot);
  await d.padA();
  check(`Loadout: A on ${slot.toUpperCase()} lists its choices, the focus on the one equipped`, (await d.active()) === was && (await d.shown('.sh-loadout__list')), `${await d.active()} / ${was}`);
  await d.pad('ArrowDown');
  if ((await d.active()) === 'Back') await d.pad('ArrowUp');
  if ((await d.active()) === was) await d.pad('ArrowUp');
  const next = await d.active();
  await d.padA();
  await sleep(400);
  check(`PAD: A equips the ${slot} and comes back to its line`, (await kitOf(slot)) === next && (await d.active()) === line, `${await kitOf(slot)} / ${await d.active()}`);
}
await d.pad('ArrowUp');
await d.pad('ArrowUp');
const before = await page.evaluate(() => window.__bl.ctx.game.getLoadout?.()?.primary || window.__bl.ctx.settings.get('loadout')?.primary);
await d.press('Enter');
check('Loadout: Enter on PRIMARY lists the primaries, the focus on the one equipped', (await d.active()) === before && (await d.shown('.sh-loadout__list')), `${await d.active()} / ${before}`);
await d.pad('ArrowDown');
const pick = await d.active();
check('Loadout: the row on focus is the picture, against the one equipped', (await page.evaluate(() => document.querySelector('.sh-loadout__stats')?.classList.contains('has-specs'))) && pick !== before, pick);
await d.padA();
await sleep(400);
const after = await page.evaluate(() => window.__bl.ctx.game.getLoadout?.()?.primary || window.__bl.ctx.settings.get('loadout')?.primary);
check('PAD: A equips it and comes back to PRIMARY', after === pick && (await d.active()) === 'kit:primary', `${after} / ${await d.active()}`);
await d.press('ArrowDown');
await d.press('ArrowDown');
await d.press('ArrowDown');
await d.press('Enter');
check('Loadout: Enter on CAMO opens the camo row, the focus on a swatch', await page.evaluate(() => document.activeElement?.classList.contains('sh-camo')), await d.active());
await d.pad('ArrowRight');
check('PAD: d-pad Right walks the swatches', await page.evaluate(() => document.activeElement?.classList.contains('sh-camo')), await d.active());
await d.pad('ArrowUp');
check('PAD: d-pad Up closes the row onto CAMO', (await d.active()) === 'kit:camo' && !(await d.shown('.sh-loadout__camos')), await d.active());
await d.press('ArrowDown');
await d.press('Enter');
check('Loadout: Enter on PRESETS lists them', await d.shown('.sh-loadout__presets'), await d.active());
await d.pad('Escape');
check('PAD: B goes back to PRESETS (the page stays open)', (await d.active()) === 'kit:presets' && (await panel()) === 'loadout', await d.active());
await d.pad('Escape');
check('PAD: B at the kit closes the page', (await panel()) === null, String(await panel()));

await open('profile');
check('Profile: opens on CAREER, Career on show', (await d.active()) === 'Career' && (await d.shown('.sh-prof__page[data-page="career"]')), await d.active());
await d.pad('ArrowDown');
check('PAD: d-pad Down selects UNLOCKS and shows its page', (await d.active()) === 'Unlocks' && (await d.shown('.sh-prof__page[data-page="unlocks"]')), await d.active());
await d.padA();
check('PAD: A goes into the kinds', (await d.active()) === 'camo', await d.active());
await d.pad('ArrowRight');
check('PAD: d-pad Right shows the next kind', (await d.active()) === 'card', await d.active());
await d.pad('ArrowDown');
check('PAD: d-pad Down goes into the tiles', await page.evaluate(() => document.activeElement?.classList.contains('sh-utile')), await d.active());
await d.pad('Escape');
check('PAD: B comes back to UNLOCKS', (await d.active()) === 'Unlocks', await d.active());
await d.press('ArrowDown');
await d.press('Enter');
check('Profile: Enter on INVITE goes onto COPY (no text field)', (await d.active()) === 'Copy' && (await page.evaluate(() => document.querySelectorAll('.sh-prof input').length)) === 0, await d.active());
await d.pad('ArrowDown');
check('PAD: d-pad Down reaches the share buttons', (await d.active()) === 'WhatsApp', await d.active());
await d.pad('ArrowLeft');
check('PAD: d-pad Left at the edge comes back to INVITE', (await d.active()) === 'Invite', await d.active());
await d.press('Escape');
check('Profile: Esc on the menu closes the page', (await panel()) === null, String(await panel()));

check('Build: no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
await page.close();

// ------------------------------------------------- loadout from the death card ---
// A real match against bots on the test range, the local player standing still: when the bots kill
// it, the death card's "[L] Change loadout" opens the loadout over the match.
{
  const pm = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  const merr = [];
  pm.on('pageerror', (e) => merr.push(e.message));
  const md = driver(pm);
  await pm.goto(`${base}/?autoplay=1&map=testrange&bots=7&mute=1&quality=low`);
  await pm.waitForFunction(() => window.__bl?.ctx?.app?.getState?.() === 'live', null, { timeout: 180000 }).catch(() => {});
  const died = await pm.waitForFunction(() => document.querySelector('.hud-death.is-on'), null, { timeout: 150000 }).then(
    () => true,
    () => false,
  );
  if (!died) results.push('SKIP  Death card: no death came in 150 s (the [L] path was not checked)');
  else {
    await sleep(500);
    // Holding the scoreboard while dead: the death card (which shows itself with visibility: visible)
    // steps back with the rest of the HUD; the chat stands over its scrim.
    const board = (down) => pm.evaluate((d) => window.__bl.ctx.events.emit('input:action', { action: 'scoreboard', down: d }), down);
    await board(true);
    await sleep(300);
    const held = await pm.evaluate(() => ['.hud-board', '.hud-death', '.hud-death__loadout'].map((s) => getComputedStyle(document.querySelector(s)).visibility));
    check('Board held while dead: the board shows, the death card and its button step back', held.join(',') === 'visible,hidden,hidden', held.join(','));
    await board(false);
    await sleep(300);
    const stack = await pm.evaluate(() => [getComputedStyle(document.querySelector('.hud-death')).visibility, getComputedStyle(document.querySelector('.hud-fade')).isolation, getComputedStyle(document.querySelector('.hud-chat')).zIndex]);
    check('Board let go: the death card is back; the chat stands over its scrim', stack.join(',') === 'visible,isolate,1', stack.join(','));
    await pm.click('.hud-death__loadout');
    await sleep(500);
    const over = await pm.evaluate(() => [window.__bl.ctx.shell.getPanel(), document.querySelector('.sh-loadout')?.dataset.ground]);
    check('Death card: [L] Change loadout opens the loadout over the match', over[0] === 'loadout' && over[1] === 'match', over.join(' / '));
    check('Death card: the loadout opens on PRIMARY', (await md.active()) === 'kit:primary', await md.active());
    await md.pad('ArrowDown');
    await md.padA();
    check('PAD: from the death card, A on SIDEARM lists its choices', await md.shown('.sh-loadout__list'), await md.active());
    await md.pad('Escape');
    await md.pad('Escape');
    check('PAD: B, B: back to the kit, then the page closes (back to the match)', (await pm.evaluate(() => window.__bl.ctx.shell.getPanel())) === null, '');
  }
  check('Match: no page errors', merr.length === 0, merr.slice(0, 2).join(' | '));
  await pm.close();
}

// --------------------------------------------------------- narrow windows ---
// Below 1000 px wide each screen is one scrolling column: the focused control, and a door the keys
// open, must come into view.
const inView = (p, selector) =>
  p.evaluate((s) => {
    const el = s ? document.querySelector(s) : document.activeElement;
    if (!el || el === document.body) return false;
    const r = el.getBoundingClientRect();
    return r.height > 0 && r.top >= -1 && r.top < innerHeight - 8;
  }, selector);
for (const [w, h] of [
  [844, 390],
  [390, 844],
]) {
  const tag = `${w}x${h}`;
  const pm = await browser.newPage({ viewport: { width: w, height: h } });
  const pd = driver(pm);
  await pm.goto(`${viewer}/dev/viewer.html?asset=ui:postmatch:live`);
  await pm.waitForFunction(() => window.__viewer?.ready || window.__viewer?.error, null, { timeout: 120000 });
  await sleep(2300);
  await pd.press('KeyX');
  await sleep(400);
  for (let i = 0; i < 3; i++) await pd.pad('ArrowDown');
  check(`${tag} post-match: the walk keeps the focused line in view`, (await pd.active()) === 'Leave room' && (await inView(pm)), await pd.active());
  await pd.press('ArrowUp');
  await pd.press('Enter');
  check(`${tag} post-match: the scoreboard opened from the menu comes into view`, await inView(pm, '.sh-post__board'), '');
  await pd.pad('Escape');
  check(`${tag} post-match: B brings SCOREBOARD back into view`, (await pd.active()) === 'Scoreboard' && (await inView(pm)), await pd.active());
  await pm.close();

  const pb = await browser.newPage({ viewport: { width: w, height: h } });
  const bd = driver(pb);
  await pb.goto(`${base}/?mute=1`);
  await pb.waitForFunction(() => window.__bl?.ctx?.app?.getState?.() === 'menu', null, { timeout: 120000 });
  await sleep(800);
  await pb.evaluate(() => window.__bl.exec('shell.panel', 'loadout'));
  await sleep(500);
  for (let i = 0; i < 5; i++) await bd.pad('ArrowDown');
  check(`${tag} loadout: the walk to DONE keeps it in view`, (await bd.active()) === 'Done' && (await inView(pb)), await bd.active());
  for (let i = 0; i < 2; i++) await bd.pad('ArrowUp');
  await bd.padA();
  check(`${tag} loadout: the camo row opened under the picture comes into view`, (await pb.evaluate(() => document.activeElement?.classList.contains('sh-camo'))) && (await inView(pb)), await bd.active());
  await bd.pad('Escape');
  await bd.pad('Escape');
  await pb.evaluate(() => window.__bl.exec('shell.panel', 'profile'));
  await sleep(500);
  await bd.pad('ArrowDown');
  await bd.padA();
  await bd.pad('ArrowDown');
  check(`${tag} profile: a tile under the menu comes into view`, (await pb.evaluate(() => document.activeElement?.classList.contains('sh-utile'))) && (await inView(pb)), await bd.active());
  await pb.close();
}
console.log(results.join('\n'));
await browser.close();
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
