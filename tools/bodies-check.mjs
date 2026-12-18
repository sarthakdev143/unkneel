// Is every living player's body drawn at spawn? A brand-new guest's first PLAY (the guided room) and an
// ordinary match, on its own server in this process with a fresh DATA_DIR (never port 3000: the live game).
//   npx vite build && node tools/bodies-check.mjs [--port 3171] [--dist dist] [--headed] [--quality low|medium|high|ultra] [--map drydock]
//        [--shots <dir>] [--respawns 0..n] [--normal-only] [--guided-only] [--slow 3]
// For each living remote player in view: its soldier in the scene, the body (the skinned mesh) and the
// held gun submitted to the main pass in the last frames (onBeforeRender), the fade uniform, NaN bones.
// A gun drawn without its body is the "floating gun" bug. Exits 1 on any missing body.
// CI (software WebGL: seconds a look, where this laptop takes a fraction of one):
//   --still   every bot stands where it is and the local player stands too, never kicked as idle: a moving
//             target has gone from where the camera was put by the time its look is drawn, and a slow
//             section outlasts the server's idle kick (IDLE_KICK_MS) and the match's clock (its time limit is held off)
//   --strict  a section that looked at no body fails (never a pass on nothing looked at)
// The run watchdog (TOTAL_MS): a healthy software run is 10-21 min, 43 min at its worst (bodies-high, ci.yml),
// and the job is killed at 90 min. The waits' caps alone sum to 2520 s in software (guided: goto 360 + menu 540
// + net 180 + preround 360; normal: goto 360 + BOOT 720), and every shot may take SHOT_TIMEOUT 720 s, so a run
// that spends all of them (~400 min) would be cut off mid-run with no summary and no exit code. The watchdog
// fires at 75 min in software (4500 s: 1.7x the worst healthy run, 15 min of the 90 min job left for teardown
// and the log) and 60 min on a GPU (a GPU run that needs an hour has hung); on expiry it writes the FAIL line
// and exits 1 itself. A shot that cannot finish inside that budget is skipped and named in the summary, never
// started; a shot that does start and times out still throws, as any other error aborts the run.
// The waits may exceed the server's own deadlines only on the failure path: the idle kick (IDLE_KICK_MS 120 s)
// and the match's time limit both arm only when the phase turns live (server/matchFlow.js), and holdStill is
// engaged on the first poll that reports live, so a healthy slow boot or preround never reaches either - a boot
// that never loads or a preround that never goes live is a FAIL already.
import { bootToolServer } from './lib/bootServer.mjs';
import { chromium } from 'playwright-core';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromePath, glArgs } from './lib/chrome.mjs';
import { holdMatchClocks } from './lib/endMatch.mjs';
import { flag } from './lib/argv.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(flag(process.argv, 'port', 3171));
if (PORT === 3000 || PORT === 3100) throw new Error('never 3000 (the live game) or 3100 (the owner\'s preview)');
const DIST = resolve(ROOT, flag(process.argv, 'dist', 'dist'));
const HEADED = process.argv.includes('--headed');
const QUALITY = flag(process.argv, 'quality', '');
/** --map <id>: the map of the ordinary match (Drydock by default; a new map checks its own). */
const MAP = flag(process.argv, 'map', 'drydock');
const SHOTS = flag(process.argv, 'shots', '.shots/bodies');
const RESPAWNS = Number(flag(process.argv, 'respawns', 0));
const STILL = process.argv.includes('--still');
const STRICT = process.argv.includes('--strict');
const { startServer } = await import(pathToFileURL(resolve(ROOT, 'server/index.js')).href);
const { createAccountsFromEnv } = await import(pathToFileURL(resolve(ROOT, 'server/accounts/index.js')).href);
const { killPlayer } = await import(pathToFileURL(resolve(ROOT, 'server/scoring.js')).href);
const { IDLE_BRAIN } = await import(pathToFileURL(resolve(ROOT, 'server/botApi.js')).href);
const { PHASE } = await import(pathToFileURL(resolve(ROOT, 'shared/constants.js')).href);
const VIEW = { width: 1366, height: 768 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
mkdirSync(SHOTS, { recursive: true });

const dataDir = mkdtempSync(join(tmpdir(), 'unkneel-bodies-'));
const accounts = await createAccountsFromEnv({ env: { DATA_DIR: dataDir }, dataDir });
// A software WebGL runner can spend seconds on one frame under load; a picture is not a game assertion.
// --slow scales the software budget only (ci.yml: --slow 3), as the sibling checks do.
const SOFTWARE = process.env.UNKNEEL_GL === 'swiftshader';
const _s = Number(flag(process.argv, 'slow', SOFTWARE ? '3' : '1'));
const SLOW = Number.isFinite(_s) && _s > 0 ? _s : (SOFTWARE ? 3 : 1);
/** A page wait's budget: a software runner is SLOW times slower than a GPU, and only its waits grow. */
const waitMs = (ms) => (SOFTWARE ? ms * SLOW : ms);
const SHOT_TIMEOUT = SOFTWARE ? 240000 * SLOW : 30000;
// The run's own watchdog, under the job's 90 min (see the header): 75 min in software, 60 on a GPU.
const TOTAL_MS = SOFTWARE ? 4500000 : 3600000;
// A software boot is minutes, not seconds: the match-start wait gets the other software legs' headroom.
const BOOT_TIMEOUT = SOFTWARE ? 240000 * SLOW : 180000;
const t0 = Date.now();
const server = await bootToolServer({ port: PORT, distDir: DIST, accounts: accounts });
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
  const ctx = window.__unkneel.ctx;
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
      // A pixel's change: its largest channel difference. A dark uniform on a night map moves only a
      // level or two, where a fixed 12-level sum lost most of the body (12-29 px of a ~180 px soldier).
      const delta = (P, Q, i) => Math.max(Math.abs(P[i] - Q[i]), Math.abs(P[i + 1] - Q[i + 1]), Math.abs(P[i + 2] - Q[i + 2]));
      // What the background itself does between the two captures, measured in the corners (the soldier is
      // centred): the 99.9th percentile, so one hot pixel is not the noise floor.
      const noise = (P, Q) => {
        const s = Math.min(64, Math.max(8, Math.floor(Math.min(w, h) / 12)));
        const hist = new Uint32Array(256);
        let n = 0;
        for (const [x0, y0] of [[0, 0], [w - s, 0], [0, h - s], [w - s, h - s]]) {
          for (let y = y0; y < y0 + s; y++) for (let x = x0; x < x0 + s; x++) {
            hist[delta(P, Q, (y * w + x) * 4)]++;
            n++;
          }
        }
        let acc = 0;
        for (let d = 255; d > 0; d--) {
          acc += hist[d];
          if (acc > n * 0.001) return d;
        }
        return 0;
      };
      // Counted pixels and their box: a body is a contiguous silhouette where the background's own
      // differences are scattered, so the box tells a few body pixels from a few noise pixels.
      const count = (P, Q, thr) => {
        let n = 0;
        let x0 = w;
        let y0 = h;
        let x1 = -1;
        let y1 = -1;
        for (let i = 0, p = 0; i < P.length; i += 4, p++) {
          if (delta(P, Q, i) <= thr) continue;
          n++;
          const x = p % w;
          const y = (p / w) | 0;
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
        return n ? { n, box: [x0, y0, x1, y1], w: x1 - x0 + 1, h: y1 - y0 + 1 } : { n: 0, box: null, w: 0, h: 0 };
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
        // Every pixel the body (or gun) moves above the background's own level in these same captures.
        const thr = noise(A, B);
        const b = count(A, B, thr);
        const g = count(A, C, thr);
        let luma = 0;
        for (let i = 0; i < B.length; i += 4) luma += B[i] * 0.299 + B[i + 1] * 0.587 + B[i + 2] * 0.114;
        return { body: b.n, gun: g.n, box: b.box, bodyW: b.w, bodyH: b.h, thr, bgLuma: Math.round(luma / (w * h)) };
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
/** Shots skipped for want of watchdog budget (a shot is evidence, never a verdict). */
const shotSkips = [];
/**
 * Take a shot unless it cannot finish inside the watchdog's budget. A shot that does start and times out
 * still throws: a page that cannot composite in SHOT_TIMEOUT is a real failure, not a skipped picture.
 * @param {import('playwright-core').Page} page @param {string} path
 */
async function shot(page, path) {
  if (Date.now() - t0 + SHOT_TIMEOUT > TOTAL_MS) {
    shotSkips.push(`${path}: no budget left under the ${Math.round(TOTAL_MS / 1000)} s watchdog`);
    console.log(`   INFO screenshot skipped, no budget left under the watchdog: ${path}`);
    return false;
  }
  await page.screenshot({ path, timeout: SHOT_TIMEOUT });
  return true;
}

/** The run's last line: the verdict, and every shot the budget skipped. */
const verdict = () => `${failures ? `FAIL (${failures})` : 'PASS'}${shotSkips.length ? `; ${shotSkips.length} shot(s) skipped: ${shotSkips.slice(0, 3).join(' | ')}` : ''}`;

/**
 * --still: every bot of the match idle (it stands where it is), every human's input fresh (never kicked as
 * idle) and the live match's end at least 5 minutes off, until the returned stop. Without --still, nothing.
 * @param {any} match @param {import('playwright-core').Page} page
 */
async function holdStill(match, page) {
  if (!STILL || !match) return () => {};
  await page.evaluate(() => window.__unkneel.ctx.input.setOverride(() => ({ buttons: 0, dx: 0, dy: 0, slot: 0 })));
  const hold = () => {
    for (const mp of match.players.values()) {
      if (mp.room?.isBot) mp.brain = IDLE_BRAIN;
      else mp.lastInputChangeAt = match.time;
    }
    holdMatchClocks(match);
  };
  hold();
  const timer = setInterval(hold, 500);
  return () => clearInterval(timer);
}

async function runMatch(page, label) {
  await sleep(1500);
  const shotPath = resolve(SHOTS, `${label}.png`);
  await shot(page, shotPath);
  const r = await page.evaluate(INSPECT, null);
  console.log(`\n== ${label}: ${r.count} soldiers in the scene, ${r.views.length} living remote players  (${shotPath})`);
  console.log(`   vertex arrays without position, whole scene (${r.probed} objects drawn): ${r.broken.length ? r.broken.join(', ') : 'none'}`);
  let brokenVaos = r.broken.length;
  let missing = 0;
  let floating = 0;
  let skipped = 0;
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
    // On a night map a dark uniform moves few pixels: a drawn body whose silhouette box is soldier-sized
    // is present even when its pixel count is under the bound; day maps stay on the pixel count.
    const dark = s.px && s.px.bgLuma < 80;
    const silhouette = s.px && s.px.box && s.px.body >= 8 && s.px.bodyH >= (range < 10 ? 40 : 8) && s.px.bodyW >= 3;
    const bodySeen = !s.px || s.px.body >= 30 || (dark && silhouette);
    const bad = !s.bodyDrawn || !bodySeen || s.vaoMain === false || s.vaoShadow === false || s.nan;
    if (bad) {
      missing++;
      await shot(page, resolve(SHOTS, `${label}-miss-${id}-${range}m.png`));
    }
    if (s.shot) writeFileSync(resolve(SHOTS, `${label}-alone-${id}-${range}m${bad ? '-MISS' : ''}.jpg`), Buffer.from(s.shot.split(',')[1], 'base64'));
    delete s.shot;
    if (s.px ? s.px.gun > 30 && !bodySeen : s.gunDrawn && !s.bodyDrawn) floating++;
    const { px, diag, who, dist, lod } = s;
    console.log(`   ${bad ? 'MISS' : 'ok  '} ${who} at ${dist} m, geometry ${lod}: body ${px?.body} px${px?.box ? ` (box ${px.bodyW}x${px.bodyH}, noise ${px.thr}, bg luma ${px.bgLuma})` : ''}, gun ${px?.gun} px, body vertex array main ${s.vaoMain} shadow ${s.vaoShadow}${px?.bodyOnClonedGeometry !== undefined ? `, body on a cloned geometry ${px.bodyOnClonedGeometry} px` : ''}${bad ? ` ${JSON.stringify({ diag, bodyDrawn: s.bodyDrawn, fade: s.fade, nan: s.nan })}` : ''}`);
  }
  await page.evaluate(() => window.__unkneel.ctx.game.setFreeCamera(null));
  console.log(`   bodies not drawn: ${missing}; floating guns: ${floating}; broken vertex arrays seen: ${brokenVaos}; skipped: ${skipped}`);
  if (skipped > r.views.length) failures++;
  if (missing > 0 || floating > 0 || brokenVaos > 0) failures++;
  const looked = r.views.length * 2 - skipped;
  if (STRICT && looked <= 0) {
    console.log('   FAIL (--strict): no body was looked at');
    failures++;
  }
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

// The watchdog is the last word on a hung wait or a hung page evaluate (neither carries a timeout): it names
// the run and exits 1 itself, before the job's 90 min kill, so a cut-off run never loses its summary.
const watchdog = setTimeout(() => {
  failures++;
  console.log(`\n${verdict()} (run watchdog: still running after ${Math.round(TOTAL_MS / 1000)} s)`);
  process.exit(1);
}, TOTAL_MS);
try {
  if (!process.argv.includes('--normal-only')) {
    const context = await browser.newContext({ viewport: VIEW });
    const page = await context.newPage();
    page.on('pageerror', (e) => console.log('[pageerror]', e.message));
    await page.goto(`http://127.0.0.1:${PORT}/?mute=1${QUALITY ? `&quality=${QUALITY}` : ''}`, { waitUntil: 'load', timeout: waitMs(120000) });
    await page.waitForFunction(() => window.__unkneel?.ctx?.app?.getState?.() === 'menu', null, { timeout: waitMs(180000) });
    await page.waitForFunction(() => window.__unkneel.ctx.net?.getStatus?.() === 'open' && !!window.__unkneel.ctx.game.getProfile() && !document.querySelector('[data-id="play"]')?.disabled, null, { timeout: waitMs(60000) });
    await sleep(1000);
    await page.click('[data-id="play"]');
    await page.waitForFunction(() => ['preround', 'live'].includes(window.__unkneel.ctx.app.getState()), null, { timeout: waitMs(120000), polling: 100 });
    const code = await page.evaluate(() => window.__unkneel.ctx.game.getRoom()?.code || null);
    const room = server.rooms.get(code);
    console.log(`guided: ${!!room?.match?.guided}, players ${room?.match?.players.size}`);
    const release = await holdStill(room?.match, page);
    await runMatch(page, `guided-spawn${QUALITY ? `-${QUALITY}` : ''}`);
    await respawns(page, room, 'guided');
    release();
    await context.close();
  }
  if (!process.argv.includes('--guided-only')) {
    const context = await browser.newContext({ viewport: VIEW });
    const page = await context.newPage();
    page.on('pageerror', (e) => console.log('[pageerror]', e.message));
    await page.goto(`http://127.0.0.1:${PORT}/?mute=1&autoplay=1&map=${MAP}&bots=7${QUALITY ? `&quality=${QUALITY}` : ''}`, { waitUntil: 'load', timeout: waitMs(120000) });
    await page.waitForFunction(() => ['preround', 'live'].includes(window.__unkneel?.ctx?.app?.getState?.()), null, { timeout: BOOT_TIMEOUT, polling: 200 });
    const room = server.rooms.get(await page.evaluate(() => window.__unkneel.ctx.game.getRoom()?.code || null));
    console.log(`normal: guided ${!!room?.match?.guided}, mode ${room?.match?.mode}, players ${room?.match?.players.size}`);
    const release = await holdStill(room?.match, page);
    await runMatch(page, `normal-spawn${QUALITY ? `-${QUALITY}` : ''}`);
    await respawns(page, room, 'normal');
    release();
    await context.close();
  }
} catch (err) {
  console.log('ERROR', err.message);
  failures++;
} finally {
  clearTimeout(watchdog);
  await browser.close();
  await server.close?.();
  try {
    rmSync(dataDir, { recursive: true, force: true });
  } catch {
    // the database may still be open on Windows
  }
}
console.log(`\n${verdict()}`);
process.exit(failures ? 1 : 0);
