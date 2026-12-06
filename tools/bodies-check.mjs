// Is every living player's body drawn at spawn? A brand-new guest's first PLAY (the guided room) and an
// ordinary match, on its own server in this process with a fresh DATA_DIR (never port 3000: the live game).
//   npx vite build && node tools/bodies-check.mjs [--port 3171] [--dist dist] [--headed] [--quality low|medium|high|ultra] [--map drydock]
//        [--shots <dir>] [--respawns 0..n] [--normal-only] [--guided-only] [--downed-only] [--no-downed]
// RISE (--downed-only, or after the others unless --no-downed): a Rise match whose bots, both teams,
// are all dropped to their knees through the server object (and held there: no bleed-out, standing
// still), then looked at near (5 m, lod 0) and far (40 m, lod 1): every downed body drawn, on its knees
// (the head under KNEEL_HEAD_MAX), no NaN bones. Then they rise and are looked at once more.
// For each living remote player in view: its soldier in the scene, the body (the skinned mesh) and the
// held gun submitted to the main pass in the last frames (onBeforeRender), the fade uniform, NaN bones.
// A gun drawn without its body is the "floating gun" bug. Exits 1 on any missing body.
// CI (software WebGL: seconds a look, where this laptop takes a fraction of one):
//   --still   every bot stands where it is and the local player stands too, never kicked as idle: a moving
//             target has gone from where the camera was put by the time its look is drawn, and a slow
//             section outlasts the server's idle kick (IDLE_KICK_MS) and the match's clock (its time limit is held off)
//   --strict  a section that looked at no body fails (never a pass on nothing looked at)
import { chromium } from 'playwright-core';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromePath, glArgs } from './lib/chrome.mjs';

const arg = (name, fallback) => {
  const at = process.argv.indexOf(`--${name}`);
  return at > 0 ? process.argv[at + 1] : fallback;
};
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(arg('port', 3171));
if (PORT === 3000 || PORT === 3100) throw new Error('never 3000 (the live game) or 3100 (the owner\'s preview)');
const DIST = resolve(ROOT, arg('dist', 'dist'));
const HEADED = process.argv.includes('--headed');
const QUALITY = arg('quality', '');
/** --map <id>: the map of the ordinary match and the RISE check (Drydock by default; a new map checks its own). */
const MAP = arg('map', 'drydock');
const SHOTS = arg('shots', '.shots/bodies');
const RESPAWNS = Number(arg('respawns', 0));
const STILL = process.argv.includes('--still');
const STRICT = process.argv.includes('--strict');
const { startServer } = await import(pathToFileURL(resolve(ROOT, 'server/index.js')).href);
const { createAccountsFromEnv } = await import(pathToFileURL(resolve(ROOT, 'server/accounts/index.js')).href);
const { killPlayer } = await import(pathToFileURL(resolve(ROOT, 'server/scoring.js')).href);
const { dropPlayer, risePlayer } = await import(pathToFileURL(resolve(ROOT, 'server/downs.js')).href);
const { IDLE_BRAIN } = await import(pathToFileURL(resolve(ROOT, 'server/botApi.js')).href);
const { PHASE } = await import(pathToFileURL(resolve(ROOT, 'shared/constants.js')).href);
/** A downed soldier's head (the bone, above its feet) is lower than this; a standing one's is about 1.6 m. */
const KNEEL_HEAD_MAX = 1.25;

const VIEW = { width: 1366, height: 768 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
mkdirSync(SHOTS, { recursive: true });

const dataDir = mkdtempSync(join(tmpdir(), 'unkneel-bodies-'));
const accounts = await createAccountsFromEnv({ env: { DATA_DIR: dataDir }, dataDir });
const server = await startServer({ port: PORT, distDir: DIST, quiet: true, accounts, host: '127.0.0.1' });
const browser = await chromium.launch({
  executablePath: chromePath(),
  headless: !HEADED,
  args: [
    ...(HEADED ? [] : ['--headless=new']), ...glArgs(), '--mute-audio', `--window-size=${VIEW.width + 16},${VIEW.height + 120}`,
    '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling',
  ],
});

/** In the page: which soldiers' bodies and guns reached the main pass over the next frames. */
const INSPECT = async (aim) => {
  const aimAt = aim ? aim.id : null;
  const ctx = window.__bl.ctx;
  const scene = ctx.engine.scene;
  const frames = (n) => new Promise((r) => {
    const step = () => (n-- <= 0 ? r() : requestAnimationFrame(step));
    step();
  });
  // Look at one player from where the camera is (yaw toward it): in the frustum, so its body must be drawn.
  if (aimAt != null) {
    const v = (ctx.game.getRemotePlayers?.() || []).find((x) => x.id === aimAt);
    const me = ctx.game.getLocalState?.() || ctx.engine.camera.position;
    if (v) {
      // `range` metres from it, on the line toward the local player: the level of detail follows the camera.
      let ux = me.x - v.x;
      let uz = me.z - v.z;
      const len = Math.hypot(ux, uz) || 1;
      ux /= len;
      uz /= len;
      const c = { x: v.x + ux * aim.range, y: v.y + 1.6, z: v.z + uz * aim.range };
      const dx = v.x - c.x;
      const dz = v.z - c.z;
      const dy = v.y + 1 - c.y;
      ctx.game.setFreeCamera({ x: c.x, y: c.y, z: c.z, yaw: Math.atan2(-dx, -dz), pitch: Math.atan2(dy, Math.hypot(dx, dz)) });
      await frames(3);
    }
  }
  const soldiers = [];
  scene.traverse((o) => {
    if (o.name === 'soldier') soldiers.push(o);
  });
  const drawn = new Set();
  // The vertex-array state each draw used (bound until the next object's draw): is the program's
  // `position` attribute enabled in it? A state built by a direct draw before the buffers were up is not.
  const gl = ctx.engine.renderer.getContext();
  const positionOn = () => {
    const prog = gl.getParameter(gl.CURRENT_PROGRAM);
    const loc = prog ? gl.getAttribLocation(prog, 'position') : -1;
    return loc < 0 ? null : !!gl.getVertexAttrib(loc, gl.VERTEX_ATTRIB_ARRAY_ENABLED);
  };
  /** @type {Map<any, {main?: boolean|null, shadow?: boolean|null}>} */
  const vao = new Map();
  const hooks = [];
  scene.traverse((m) => {
    if (!(m.isMesh || m.isSprite || m.isPoints || m.isLine)) return;
    const own = { b: m.onBeforeRender, a: m.onAfterRender, s: m.onAfterShadow };
    hooks.push([m, own]);
    m.onBeforeRender = function (...x) {
      drawn.add(m);
      return own.b.apply(this, x);
    };
    m.onAfterRender = function (...x) {
      const e = vao.get(m) || {};
      e.main = e.main === false ? false : positionOn();
      vao.set(m, e);
      return own.a.apply(this, x);
    };
    m.onAfterShadow = function (...x) {
      const e = vao.get(m) || {};
      e.shadow = e.shadow === false ? false : positionOn();
      vao.set(m, e);
      return own.s.apply(this, x);
    };
  });
  // Six frames: the shadow map is drawn at its own rate.
  await frames(6);
  for (const [m, own] of hooks) {
    m.onBeforeRender = own.b;
    m.onAfterRender = own.a;
    m.onAfterShadow = own.s;
  }
  const broken = [...vao].filter(([, e]) => e.main === false || e.shadow === false).map(([m, e]) => `${m.name || m.type}${e.main === false ? ' (main)' : ''}${e.shadow === false ? ' (shadow)' : ''}`);
  const visibleChain = (o) => {
    for (let p = o; p; p = p.parent) if (!p.visible) return false;
    return true;
  };
  const views = ctx.game.getRemotePlayers?.() || [];
  const cam = ctx.engine.camera.position;
  const out = [];
  for (const s of soldiers) {
    if (!visibleChain(s)) continue;
    let body = null;
    const guns = [];
    s.traverse((m) => {
      if (m.name === 'soldier-body') body = m;
      else if (m.isMesh && m !== body) guns.push(m);
    });
    // A dissolving corpse (its screen-space fade) is not a player's body: it stands where a body is
    // looked at, and its few dithered pixels would be read as "the body is missing". Only the living.
    if (body && (body.material?.userData?.kitFade?.value ?? 1) < 0.99) continue;
    const p = s.position;
    let who = null;
    let best = 1e9;
    for (const v of views) {
      const d = Math.hypot(v.x - p.x, v.z - p.z);
      if (d < best) {
        best = d;
        who = v;
      }
    }
    // The head bone above the soldier's feet: a kneel puts it near 1 m, standing near 1.6 m.
    let headY = null;
    s.traverse((o) => {
      if (o.isBone && o.name === 'head') headY = o.getWorldPosition(o.position.clone()).y - p.y;
    });
    const bm = body?.skeleton?.boneMatrices;
    let nan = false;
    if (bm) for (let i = 0; i < bm.length; i++) if (!Number.isFinite(bm[i])) nan = true;
    const gunDrawn = guns.some((g) => drawn.has(g));
    // The aimed soldier's pixels on the canvas: the frame drawn, then without its body, then without its gun.
    let px = null;
    let diag = null;
    let shot = null;
    if (aimAt != null && who?.id === aimAt && body) {
      const R = ctx.engine.renderer;
      const gl = R.getContext();
      const w = gl.drawingBufferWidth;
      const h = gl.drawingBufferHeight;
      const fr = { now: performance.now(), dt: 0, time: performance.now() / 1000, frame: 0, alpha: 1, state: ctx.app.getState() };
      const read = () => {
        ctx.engine.render(0, fr);
        R.setRenderTarget(null);
        const buf = new Uint8Array(w * h * 4);
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf);
        return buf;
      };
      const count = (P, Q) => {
        let n = 0;
        for (let i = 0; i < P.length; i += 4) if (Math.abs(P[i] - Q[i]) + Math.abs(P[i + 1] - Q[i + 1]) + Math.abs(P[i + 2] - Q[i + 2]) > 12) n++;
        return n;
      };
      // Everything else hidden (walls cannot hide it): the soldier alone, then without its body, then without its gun.
      const others = [];
      scene.traverse((o) => {
        if (o === scene || !o.visible || !(o.isMesh || o.isSprite || o.isPoints || o.isLine)) return;
        for (let q = o; q; q = q.parent) if (q === s) return;
        o.visible = false;
        others.push(o);
      });
      const measure = () => {
        const A = read();
        body.visible = false;
        const B = read();
        body.visible = true;
        for (const g of guns) g.visible = false;
        const C = read();
        for (const g of guns) g.visible = true;
        return { body: count(A, B), gun: count(A, C) };
      };
      px = measure();
      // What the check saw, near: the soldier alone, as drawn (the canvas read in the same task as its draw).
      if (aim.range < 10) {
        ctx.engine.render(0, fr);
        shot = ctx.dom.canvas.toDataURL('image/jpeg', 0.85);
      }
      // The experiment: the same body on a fresh copy of its geometry (a new vertex-array state).
      if (px.gun > 30 && px.body < 30) {
        const was = body.geometry;
        body.geometry = was.clone();
        px.bodyOnClonedGeometry = measure().body;
        body.geometry.dispose();
        body.geometry = was;
      }
      for (const o of others) o.visible = true;
      const mp = R.properties.get(body.material);
      const sk = body.skeleton;
      const bt = sk.boneTexture;
      diag = {
        program: mp.currentProgram ? `${mp.currentProgram.name}#${mp.currentProgram.id}` : null,
        programs: mp.programs ? mp.programs.size : 0,
        uniformKeys: mp.uniforms ? Object.keys(mp.uniforms).length : 0,
        fadeShared: mp.uniforms?.kitFade === body.material.userData.kitFade,
        fadeVal: mp.uniforms?.kitFade?.value,
        boneTex: bt ? { v: bt.version, gpuV: R.properties.get(bt).__version, same: bt.image.data === sk.boneMatrices, w: bt.image.width } : null,
        skFrame: sk.frame,
        renderFrame: R.info.render.frame,
        matVersion: body.material.version,
        map: body.material.map ? body.material.map.uuid.slice(0, 6) : null,
      };
    }
    out.push({
      aliveAfter: aimAt != null && who?.id === aimAt ? !!(ctx.game.getRemotePlayers?.() || []).find((x) => x.id === aimAt)?.alive : undefined,
      shot,
      px,
      diag,
      vaoMain: body ? vao.get(body)?.main : undefined,
      vaoShadow: body ? vao.get(body)?.shadow : undefined,
      id: who?.id,
      downed: !!who && (who.flags & 8192) !== 0, // PFLAG.DOWNED (the page has no imports)
      headY: headY === null ? null : Math.round(headY * 1000) / 1000,
      aimed: who?.id === aimAt,
      who: who ? `${who.name || who.id}${who.enemy ? ' (enemy)' : ' (team)'} t${who.team}` : '?',
      dist: Math.round(Math.hypot(p.x - cam.x, p.z - cam.z)),
      lod: body ? (body.geometry === undefined ? '?' : body.geometry.uuid.slice(0, 6)) : null,
      bodyIn: !!body && body.parent === s,
      bodyVisible: !!body && body.visible,
      bodyDrawn: !!body && drawn.has(body),
      gunDrawn,
      fade: body?.material?.userData?.kitFade?.value,
      matVisible: body?.material?.visible,
      colorWrite: body?.material?.colorWrite,
      nan,
      frustumCulled: body?.frustumCulled,
      sphere: body?.boundingSphere ? [body.boundingSphere.center.x, body.boundingSphere.center.y, body.boundingSphere.center.z, body.boundingSphere.radius].map((n) => Math.round(n * 100) / 100) : null,
    });
  }
  return { count: soldiers.length, shown: aimAt == null ? out : out.filter((o) => o.aimed), views: views.filter((v) => v.alive).map((v) => v.id), broken, probed: vao.size };
};

let failures = 0;

/**
 * --still: every bot of the match idle (it stands where it is), every human's input fresh (never kicked as
 * idle) and the live match's end at least 5 minutes off, until the returned stop. Without --still, nothing.
 * @param {any} match @param {import('playwright-core').Page} page
 */
async function holdStill(match, page) {
  if (!STILL || !match) return () => {};
  await page.evaluate(() => window.__bl.ctx.input.setOverride(() => ({ buttons: 0, dx: 0, dy: 0, slot: 0 })));
  const hold = () => {
    for (const mp of match.players.values()) {
      if (mp.room?.isBot) mp.brain = IDLE_BRAIN;
      else mp.lastInputChangeAt = match.time;
    }
    if (match.phase === PHASE.LIVE) match.phaseEndsAt = Math.max(match.phaseEndsAt, match.time + 300000);
  };
  hold();
  const timer = setInterval(hold, 500);
  return () => clearInterval(timer);
}

/** @param {boolean} [kneeling] RISE: every inspected body must be downed and on its knees */
async function runMatch(page, label, kneeling = false) {
  await sleep(1500);
  const shotPath = resolve(SHOTS, `${label}.png`);
  await page.screenshot({ path: shotPath });
  const r = await page.evaluate(INSPECT, null);
  console.log(`\n== ${label}: ${r.count} soldiers in the scene, ${r.views.length} living remote players  (${shotPath})`);
  console.log(`   vertex arrays without position, whole scene (${r.probed} objects drawn): ${r.broken.length ? r.broken.join(', ') : 'none'}`);
  let brokenVaos = r.broken.length;
  let missing = 0;
  let floating = 0;
  let skipped = 0;
  let standing = 0;
  const kneels = [];
  for (const [id, range] of r.views.flatMap((v) => [[v, 5], [v, 40]])) {
    // A player who died, or whose whole soldier (body and gun) was not drawn in those frames, is looked at
    // once more; still nothing is a skip (dead or respawning), not a miss: the bug is a gun drawn without its body.
    let one = await page.evaluate(INSPECT, { id, range });
    // Never a skip: a look whose body was drawn with a vertex array missing its position (main or shadow).
    const absent = (o) => {
      const x = o.shown[0];
      if (!x) return true;
      if (x.vaoMain === false || x.vaoShadow === false) return false;
      return (!x.bodyDrawn && !x.gunDrawn) || x.aliveAfter === false;
    };
    if (absent(one)) {
      await sleep(700);
      one = await page.evaluate(INSPECT, { id, range });
    }
    const s = one.shown[0];
    brokenVaos += one.broken.length;
    if (absent(one)) {
      console.log(`   skip player ${id} at ${range} m: ${s && s.aliveAfter === false ? 'died during the look' : 'no soldier drawn for it (dead or respawning)'}`);
      skipped++;
      continue;
    }
    s.range = range;
    // RISE: a downed body is drawn on its knees (and its flag says so).
    const notKneeling = kneeling && (!s.downed || !(s.headY < KNEEL_HEAD_MAX));
    if (notKneeling) standing++;
    if (kneeling) kneels.push({ id, range, team: s.who, lod: s.lod, headY: s.headY, downed: s.downed });
    const bad = !s.bodyDrawn || (s.px && s.px.body < 30) || s.vaoMain === false || s.vaoShadow === false || s.nan || notKneeling;
    if (bad) {
      missing++;
      await page.screenshot({ path: resolve(SHOTS, `${label}-miss-${id}-${range}m.png`) });
    }
    if (s.shot) writeFileSync(resolve(SHOTS, `${label}-alone-${id}-${range}m${bad ? '-MISS' : ''}.jpg`), Buffer.from(s.shot.split(',')[1], 'base64'));
    delete s.shot;
    if (s.px ? s.px.gun > 30 && s.px.body < 30 : s.gunDrawn && !s.bodyDrawn) floating++;
    const { px, diag, who, dist, lod } = s;
    console.log(`   ${bad ? 'MISS' : 'ok  '} ${who} at ${dist} m, geometry ${lod}${kneeling ? `, ${s.downed ? 'downed' : 'NOT downed'}, head ${s.headY} m` : ''}: body ${px?.body} px, gun ${px?.gun} px, body vertex array main ${s.vaoMain} shadow ${s.vaoShadow}${px?.bodyOnClonedGeometry !== undefined ? `, body on a cloned geometry ${px.bodyOnClonedGeometry} px` : ''}${bad ? ` ${JSON.stringify({ diag, bodyDrawn: s.bodyDrawn, fade: s.fade, nan: s.nan })}` : ''}`);
  }
  await page.evaluate(() => window.__bl.ctx.game.setFreeCamera(null));
  console.log(`   bodies not drawn: ${missing}; floating guns: ${floating}; broken vertex arrays seen: ${brokenVaos}; skipped: ${skipped}${kneeling ? `; not kneeling: ${standing}` : ''}`);
  if (skipped > r.views.length) failures++;
  if (missing > 0 || floating > 0 || brokenVaos > 0 || standing > 0) failures++;
  const looked = r.views.length * 2 - skipped;
  if (STRICT && looked <= 0) {
    console.log('   FAIL (--strict): no body was looked at');
    failures++;
  }
  if (kneeling) writeFileSync(resolve(SHOTS, `${label}.json`), JSON.stringify(kneels, null, 2));
  return r;
}

/** Kill every bot through the server object this script owns, wait for the respawns, look again. */
async function respawns(page, room, label) {
  for (let i = 0; i < RESPAWNS; i++) {
    const match = room.match;
    for (const mp of match.players.values()) if (mp.room?.isBot && mp.state.alive) killPlayer(match, mp, 0, 'world', false, mp.state.x, mp.state.y, mp.state.z);
    // Corpses linger, then the soldiers go back to the pool and the respawned players take them.
    await sleep(9000);
    await runMatch(page, `${label}-respawn${i + 1}${QUALITY ? `-${QUALITY}` : ''}`);
  }
}

try {
  if (!process.argv.includes('--normal-only') && !process.argv.includes('--downed-only')) {
    const context = await browser.newContext({ viewport: VIEW });
    const page = await context.newPage();
    page.on('pageerror', (e) => console.log('[pageerror]', e.message));
    await page.goto(`http://127.0.0.1:${PORT}/?mute=1${QUALITY ? `&quality=${QUALITY}` : ''}`);
    await page.waitForFunction(() => window.__bl?.ctx?.app?.getState?.() === 'menu', null, { timeout: 180000 });
    await page.waitForFunction(() => window.__bl.ctx.net?.getStatus?.() === 'open' && !!window.__bl.ctx.game.getProfile() && !document.querySelector('[data-id="play"]')?.disabled, null, { timeout: 60000 });
    await sleep(1000);
    await page.click('[data-id="play"]');
    await page.waitForFunction(() => ['preround', 'live'].includes(window.__bl.ctx.app.getState()), null, { timeout: 120000, polling: 100 });
    const code = await page.evaluate(() => window.__bl.ctx.game.getRoom()?.code || null);
    const room = server.rooms.get(code);
    console.log(`guided: ${!!room?.match?.guided}, players ${room?.match?.players.size}`);
    const release = await holdStill(room?.match, page);
    await runMatch(page, `guided-spawn${QUALITY ? `-${QUALITY}` : ''}`);
    await respawns(page, room, 'guided');
    release();
    await context.close();
  }
  if (!process.argv.includes('--guided-only') && !process.argv.includes('--downed-only')) {
    const context = await browser.newContext({ viewport: VIEW });
    const page = await context.newPage();
    page.on('pageerror', (e) => console.log('[pageerror]', e.message));
    await page.goto(`http://127.0.0.1:${PORT}/?mute=1&autoplay=1&map=${MAP}&bots=7${QUALITY ? `&quality=${QUALITY}` : ''}`);
    await page.waitForFunction(() => ['preround', 'live'].includes(window.__bl?.ctx?.app?.getState?.()), null, { timeout: 180000, polling: 200 });
    const room = server.rooms.get(await page.evaluate(() => window.__bl.ctx.game.getRoom()?.code || null));
    console.log(`normal: guided ${!!room?.match?.guided}, mode ${room?.match?.mode}, players ${room?.match?.players.size}`);
    const release = await holdStill(room?.match, page);
    await runMatch(page, `normal-spawn${QUALITY ? `-${QUALITY}` : ''}`);
    await respawns(page, room, 'normal');
    release();
    await context.close();
  }
  if (!process.argv.includes('--no-downed') && !process.argv.includes('--guided-only') && !process.argv.includes('--normal-only')) {
    // RISE: every bot of both teams on its knees, held there, then looked at near and far; then risen.
    const context = await browser.newContext({ viewport: VIEW });
    const page = await context.newPage();
    page.on('pageerror', (e) => console.log('[pageerror]', e.message));
    await page.goto(`http://127.0.0.1:${PORT}/?mute=1&autoplay=1&map=${MAP}&mode=rise&bots=7${QUALITY ? `&quality=${QUALITY}` : ''}`);
    await page.waitForFunction(() => window.__bl?.ctx?.app?.getState?.() === 'live', null, { timeout: 180000, polling: 200 });
    const room = server.rooms.get(await page.evaluate(() => window.__bl.ctx.game.getRoom()?.code || null));
    const match = room.match;
    console.log(`downed: mode ${match.mode.id}, players ${match.players.size}`);
    // The local player stands still, out of the fight (its own input is the autoplay's: replace it).
    await page.evaluate(() => window.__bl.ctx.input.setOverride(() => ({ buttons: 0, dx: 0, dy: 0, slot: 0 })));
    const bots = [...match.players.values()].filter((mp) => mp.room?.isBot);
    for (const mp of bots) mp.brain = IDLE_BRAIN;
    // --still: the local player is not kicked as idle while a slow renderer looks.
    const release = await holdStill(match, page);
    const dropAll = () => {
      for (const mp of bots) {
        if (!mp.state.alive) continue;
        if (!mp.state.downed) dropPlayer(match, mp, 0, 'kr7', mp.state.x, mp.state.y + 1.6, mp.state.z);
        // Held on the knees for the whole look: no bleed-out.
        mp.bleedAt = match.time + 600000;
      }
    };
    await sleep(800);
    dropAll();
    const teams = new Set(bots.filter((mp) => mp.state.downed).map((mp) => mp.state.team));
    console.log(`   on their knees: ${bots.filter((mp) => mp.state.downed).length} bots, teams ${[...teams].join(', ')}`);
    if (teams.size < 2) failures++;
    const keep = setInterval(dropAll, 500);
    await page.screenshot({ path: resolve(SHOTS, `downed${QUALITY ? `-${QUALITY}` : ''}-overview.png`) });
    await runMatch(page, `downed${QUALITY ? `-${QUALITY}` : ''}`, true);
    clearInterval(keep);
    for (const mp of bots) if (mp.state.alive && mp.state.downed) risePlayer(match, mp, 0);
    await sleep(1200);
    await runMatch(page, `risen${QUALITY ? `-${QUALITY}` : ''}`);
    release();
    await context.close();
  }
} catch (err) {
  console.log('ERROR', err.message);
  failures++;
} finally {
  await browser.close();
  await server.close?.();
  try {
    rmSync(dataDir, { recursive: true, force: true });
  } catch {
    // the database may still be open on Windows
  }
}
console.log(failures ? `\nFAIL (${failures})` : '\nPASS');
process.exit(failures ? 1 : 0);
