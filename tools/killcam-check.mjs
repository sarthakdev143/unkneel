#!/usr/bin/env node
// The killcam in a real browser on the real GPU (CONTRACT 7.5 "Killcam", 12): every kind of death, staged
// through the server object this script owns (its own server in this process, a fresh DATA_DIR, never
// port 3000), the page and the server stepped in LOCKSTEP a frame at a time (the server's clock is this
// script's: server/clock.js setServerClock; the page's performance.now and its frames are this script's
// too), so every frame is the frame the game would draw at 60 fps, whatever the capture costs.
//
// Each death: gunfire, a headshot, the knife, a frag, a kill aimed down the sights, a scoped Longbow kill,
// the real jump key skipping one and the real L key ending one with the kit board (the Arsenal, or the
// buy board in an economy match), a fall (no killcam: the death card's short card), a killer who leaves
// during the beat. Asserted:
//   - the camera goes to 'replay' 0.55 to 0.7 s after the kill event (the killcam's own clock), and is back
//     before (or at) the respawn;
//   - RENDERED PIXELS: at the moment the victim's body is drawn (it changes pixels round its chest when
//     hidden), and the killer's crosshair is within 30 px of the point its shot was aimed at: the chest of
//     a standing body, the head of a downed one (bots fire at what is there: lag 0; a knife at arm's
//     length: within 120 px, the chest is a third of the screen there);
//   - no frame of the replay costs more than the alive frames do (app.frame + gl.finish, ms, A/B in this
//     run) by more than its margin, and no shader program links on a frame of the replay.
// Screenshots of each death's beats, and with --video a clip (two killcams).
//
// PLAYER-PATH vs STAGED (CRITIQUE 2.8) — what this leg does not stage, and the one exemption it keeps:
//   PLAYER-PATH: the page loads the autoplay URL on this script's own server (bootToolServer), opens the real
//     WebSocket, sends the real hello, is welcomed, joins the room and receives snapshots over that socket —
//     the connection sibling legs drive in real time (tools/knife-check.mjs:190-191: goto the autoplay URL,
//     wait for the app to go live; no clock override, no socket touch). openMatch asserts that socket greeted
//     and open at live. The skip/board keys are real page.keyboard events (followDeath), and an uncaught page
//     error fails the run (openMatch).
//   STAGED: (a) time — the server and page clocks are this script's vt, stepped a frame at a time
//     (setServerClock, TAKE_OVER), because the assertions above are frame-exact (the 0.55 s cut, the pixels at
//     the moment, the replay frame costs) and a SwiftShader frame takes seconds: in real time, the way
//     knife-check waits for eventual states, the clip's moment is over before it is drawn. (b) the deaths —
//     bot placement, gun and health, and the fall/frag server-object damage above. (c) TRANSPORT TIME ONLY
//     (watchSockets): the page socket's allow/heartbeat verdicts forced true from the takeover on. The
//     browser's ping timer and the gateway's 500 ms sweep run on the WALL clock while serverNow() is vt,
//     frozen for seconds at a time; frames they emit in that freeze (the client's C2S pings, ws ping/pong
//     replies the browser sends itself) all stamp the same vt, so the real buckets (20 per 1 s, five strikes
//     per 10 s, server/connection.js) read a flood and close 4008 mid-killcam — a false verdict on the
//     transport, not on the killcam. Lifting (c) honestly needs those buckets on the wall clock on both
//     hosts (server/gateway.js and fps-server's GameRoom, drift-tested together); until then (c) is labelled
//     here and at watchSockets, is no wider than the two verdicts, and no assertion's threshold moves: the
//     assertions read camera mode, replay records, rendered pixels and frame costs, none of which (c) can
//     fabricate — it drops no frame the page sent and invents none.
//
// Play of the Match (7.5, `--only potm`): a bot's triple, its team's score limit reached by its third kill, so the
// match ends on it. Asserted: the title card in BEAT after it, the cut into the star's eyes, its victims' bodies drawn
// and the crosshair on the last one at the moment (RENDERED PIXELS), no program linked on a frame of it, the app in
// `live` until it is over, then `postmatch` (the Debrief). With `--video`: the owner's clip of it, its sound the game's
// own (the page's Web Audio rendered in the same lockstep through an OfflineAudioContext: --audio <file.wav> too).
//
// CI: tools/lib/chrome.mjs picks the Chrome and its WebGL (UNKNEEL_GL=swiftshader on a runner); the lockstep makes
// software WebGL's slow frames harmless, and only the frame-cost comparison is reported there instead of failed.
//   npx vite build && node tools/killcam-check.mjs [--port 3173] [--dist dist] [--quality low] [--shots <dir>]
//        [--only gun,knife,...,potm] [--view 1280x720] [--video <file.mp4>] [--headed] [--seed <n>]
// Software WebGL is bounded so a wedged page cannot sit until the job's timeout: a page call (STEP_MS; a stepped
// frame, the pixel probe or the page load gets SLOW_MS), a picture (SHOT_MS x SHOT_TRIES, never a verdict), the
// whole run (RUN_MS, checked every frame in step(), exit non-zero), and the browser's close.
// The server's rooms draw with a seeded dice (--seed <n>, the server's own dice without it): the same match
// is staged every time, so two builds are compared on the same clip and a run repeats for the same pictures.
import { bootToolServer } from './lib/bootServer.mjs';
import { chromium } from 'playwright-core';
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { chromePath, glArgs } from './lib/chrome.mjs';
import { kitPanelFor } from '../shared/economy.js';
import { holdMatchClocks } from './lib/endMatch.mjs';
import { flag } from './lib/argv.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(flag(process.argv, 'port', 3173));
if (PORT === 3000 || PORT === 3100) throw new Error('never 3000 (the live game) or 3100 (the owner\'s preview)');
const DIST = resolve(ROOT, flag(process.argv, 'dist', 'dist'));
const HEADED = process.argv.includes('--headed');
const QUALITY = flag(process.argv, 'quality', 'low');
const SHOTS = resolve(flag(process.argv, 'shots', '.shots/killcam'));
const ONLY = flag(process.argv, 'only', '') ? new Set(flag(process.argv, 'only', '').split(',')) : null;
/** The dice the server's rooms draw with (the match's seed): the same number stages the same match. 0 = the server's own dice. */
const SEED = Number(flag(process.argv, 'seed', 0)) || 0;
const VIDEO = flag(process.argv, 'video', '');
/** The clip's sound: the page's own audio, rendered offline in the lockstep (video runs only; the page is not muted then). */
const AUDIO = !!VIDEO && !process.argv.includes('--no-audio');
/** Software WebGL (CI's SwiftShader): frame costs are a runner's, not a player's. */
// This leg's scaling is fixed SOFTWARE ternaries; --slow is not read here (CI passes none).
const SOFTWARE = process.env.UNKNEEL_GL === 'swiftshader';
/**
 * The bounds that end a run that would otherwise never end (a wedged page, a runaway frame, a compositor that
 * never returns), so the leg fails with a reason instead of sitting until the job's timeout.
 *  - a page call: the clip's audio frame (video runs) and the trivial reads get STEP_MS; a stepped frame, the
 *    pixel probe (two renders and a whole-buffer readback) and the page load get SLOW_MS (software 180 s);
 *  - the startup: the accounts store opens under STEP_MS, the tool server's boot and the browser launch each get
 *    BOOT_MS (software 480 s; Playwright's own launch default is 180 s, so the GPU 240 s is no tighter); a
 *    timeout throws inside the run's try, so the report is written and the browser and server are closed there;
 *  - the boot: the wait for the page to go live and the stepped boot loop each get BOOT_MS (software 480 s); the
 *    stepped loop's budget starts when the wait returns;
 *  - a screenshot: evidence for the eye, never a verdict, so a slow one is said and the run goes on. Software
 *    compositing of one picture used to be given 240 s twice (~25 shots: an hour and a half of the run's own
 *    budget for pictures nothing is checked against); one try of 30 s is enough for a frame that is drawn at all;
 *  - a context's teardown: a wedged renderer can hang close() between matches; the results are already in the
 *    report, so a close that does not answer in 30 s is said and the run goes on;
 *  - the run: the killcam leg is near half an hour in software WebGL (ci.yml, 821x462, six deaths: ~2,000-2,600
 *    stepped frames), so 45 min leaves a healthy slow run its room and still ends a hung one long before the
 *    job's 90-minute timeout, with time to write the report and close. A GPU run is a few minutes, so 60 min is
 *    many times a healthy one and still inside that job's 90-minute timeout (the GPU legs are local, not CI).
 */
const STEP_MS = SOFTWARE ? 60000 : 240000;
/** A stepped frame, the pixel probe and the page load: software WebGL gets 3x (180 s); a GPU keeps 240 s. */
const SLOW_MS = SOFTWARE ? STEP_MS * 3 : STEP_MS;
const SHOT_MS = SOFTWARE ? 30000 : 60000;
const SHOT_TRIES = SOFTWARE ? 1 : 2;
const CLOSE_MS = 30000;
const BOOT_MS = SOFTWARE ? 480000 : 240000;
const RUN_MS = (SOFTWARE ? 45 : 60) * 60000;
/** When this run began: the run bound is measured from here (step() checks it). */
const RUN_START = Date.now();
const imp = (p) => import(pathToFileURL(resolve(ROOT, p)).href);
const { startServer } = await imp('server/index.js');
const { setServerClock } = await imp('server/clock.js');
const { createAccountsFromEnv } = await imp('server/accounts/index.js');
const { spawnProjectile, applyDamage } = await imp('server/combat.js');
const { IDLE_BRAIN } = await imp('server/botApi.js');
const { BUTTON, KNIFE_SLOT, RAY, ZONE, TICK_MS, PHASE, RELOAD, EQUIP_PHASE } = await imp('shared/constants.js');
const { eyeHeight, chestHeight, headHeight } = await imp('shared/pose.js');
const { yawFromDir, pitchFromDir, mulberry32 } = await imp('shared/math.js');
const { WEAPONS } = await imp('shared/weapons.js');
const { heldGunDef } = await imp('shared/playerState.js');
const { currentSpread } = await imp('shared/sim/weaponSim.js');
const { createRayHit } = await imp('shared/sim/world.js');
// The replay probe (tools/lib/replayprobe.mjs): what a frame of a replay brought into the world and what it linked.
const { PROBE_INSTALL, probeEpisodes, reportReplay, replayPrograms } = await imp('tools/lib/replayprobe.mjs');

/** The page's size (`--view 821x462` on CI, CrazyGames' smallest frame: software WebGL pays per pixel). */
const [VIEW_W, VIEW_H] = String(flag(process.argv, 'view', '1280x720')).split('x').map(Number);
const VIEW = { width: VIEW_W || 1280, height: VIEW_H || 720 };
const DT = 1000 / 60;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
mkdirSync(SHOTS, { recursive: true });

// ---- the shared timeline: real until the page's boot ends, then stepped by this script through the match load ----
let vt = 0;
let stepped = false;
setServerClock(() => (stepped ? vt : performance.now()));

const dataDir = mkdtempSync(join(tmpdir(), 'unkneel-killcam-'));
/** The server and browser this run owns: started inside the run's try (bounded), so a boot or launch that never
 * answers still writes the report and its finally closes both. */
let server = null;
let browser = null;

/** In the page: take over its clock and its frames (fpclip's way), and keep the frame costs. */
const TAKE_OVER = () => {
  const realNow = performance.now.bind(performance);
  window.__vt = realNow();
  performance.now = () => window.__vt;
  window.__queued = [];
  window.requestAnimationFrame = (fn) => {
    window.__queued.push(fn);
    return 1;
  };
  const ctx = window.__unkneel.ctx;
  const gl = ctx.engine.renderer.getContext();
  // When the local player's kill event lands: the killcam's clock starts there (the cut is measured from it,
  // not from this script's own death detection, which can land a few frames later).
  window.__killAt = -1;
  ctx.events.on('combat:kill', (p) => {
    if (window.__killAt < 0 && p && p.victimId === ctx.game.getLocalId?.()) window.__killAt = window.__vt;
  });
  window.__costs = [];
  /** The worst frame of each camera mode, and what it made (buffers, maps, programs). */
  window.__worst = {};
  window.__step = (n, dt, record = true) => {
    let last = null;
    for (let i = 0; i < n; i++) {
      window.__vt += dt;
      const info = ctx.engine.renderer.info;
      const g0 = info.memory.geometries;
      const x0 = info.memory.textures;
      // The programs before this frame (a copy: three mutates its own list in place).
      const before = (info.programs || []).slice();
      const p0 = before.length;
      const t0 = realNow();
      window.__unkneel.app.frame(window.__vt);
      gl.finish();
      const ms = realNow() - t0;
      // What a slow frame did: buffers, textures or programs made (a hitch's cause), the scene's soldier count.
      const made = { geometries: info.memory.geometries - g0, textures: info.memory.textures - x0, programs: (info.programs || []).length - p0 };
      // The programs that linked on this frame, named: a program created here is the hitch's reason.
      const newPrograms = [];
      if (made.programs > 0) for (const p of info.programs || []) if (!before.includes(p)) newPrograms.push({ label: `${p.name}:${p.id}`, name: p.name, id: p.id, diff: p.cacheKey || '' });
      const r = ctx.game.getReplay?.();
      last = { mode: ctx.game.getCameraMode(), app: ctx.app.getState(), dead: !!ctx.game.getDeathInfo(), ms, vt: window.__vt, replay: r ? { kind: r.kind, subject: r.subjectId, phase: r.phase, label: r.label, shot: r.shot, shots: r.shots, progress: r.progress, held: r.held, killer: r.killerName, dropper: r.dropperName, reason: r.reason, pickedReason: r.pickedReason } : null };
      // The probe's own record of the frame: what came into the world and what linked.
      window.__probeFrame?.({ vt: window.__vt, mode: last.mode, made, newPrograms });
      if (ms > 30) last.slow = made;
      last.linked = made.programs;
      last.made = made.geometries + made.textures;
      if (record) {
        window.__costs.push([last.mode, ms]);
        if (!window.__worst[last.mode] || ms > window.__worst[last.mode].ms) window.__worst[last.mode] = { ms: +ms.toFixed(1), made, frame: window.__costs.length };
      }
    }
    return last;
  };
  return realNow();
};

/**
 * In the page, at the moment: is the victim's replay body drawn, and where is it from the crosshair?
 * The point measured is the one the staged shot was aimed at (the killcam camera is the killer's eye
 * and angles, so its crosshair must hold that point): the chest anchor of a standing body (the rig aims
 * at chestHeight), and for a body drawn down (PFLAG.DOWNED, on the knees) the head the rig finishes a
 * downed player at - its feet plus 0.65 m, the number gunDeath's aimBrain aims (shared/pose.js's prone
 * head sphere is centred 0.55 m with a 0.16 m radius, so 0.65 is inside it). The prone chest anchor is
 * ~0.25 m, 0.4 m below that aim: 36 px at 11 m through 3x sights (CI gun-low), a metric error, not a
 * camera one.
 */
const PIXELS = (victimId) => {
  const ctx = window.__unkneel.ctx;
  const id = victimId || ctx.game.getLocalId();
  const soldier = ctx.characters._dev.replaySoldier(id);
  if (!soldier) return { body: -1, off: -1, why: 'no replay body for the victim' };
  const r = ctx.engine.renderer;
  const cam = ctx.engine.camera;
  const scene = ctx.engine.scene;
  const gl = r.getContext();
  const chest = soldier.anchors.chest || soldier.anchors.head;
  chest.updateWorldMatrix(true, false);
  const p = chest.getWorldPosition(chest.position.clone());
  const feet = soldier.object.getWorldPosition(soldier.object.position.clone());
  // The drawn pose says what the shot was aimed at: a body on its knees is finished at the head, a
  // standing one is shot at the chest.
  const down = (soldier.animator?.state?.down || 0) > 0.5;
  const aim = down ? p.clone().set(feet.x, feet.y + 0.65, feet.z) : p;
  const ndc = aim.clone().project(cam);
  const w = gl.drawingBufferWidth;
  const h = gl.drawingBufferHeight;
  const sx = ((ndc.x + 1) / 2) * w;
  const sy = ((1 - ndc.y) / 2) * h;
  const css = w / window.innerWidth;
  const off = Math.hypot(sx - w / 2, sy - h / 2) / css;
  const read = () => {
    const px = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    return px;
  };
  // The whole frame as the engine draws it (its post chain too), with the victim's body and without.
  ctx.engine.render(0, ctx.debug.frame);
  const a = read();
  soldier.object.visible = false;
  ctx.engine.render(0, ctx.debug.frame);
  const b = read();
  soldier.object.visible = true;
  let changed = 0;
  const bw = Math.round(90 * css);
  const bh = Math.round(160 * css);
  const gy = h - Math.round(sy);
  for (let y = Math.max(0, gy - bh); y < Math.min(h, gy + bh); y++) {
    for (let x = Math.max(0, Math.round(sx) - bw); x < Math.min(w, Math.round(sx) + bw); x++) {
      const i = (y * w + x) * 4;
      if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 18) changed++;
    }
  }
  const cp = cam.getWorldPosition(cam.position.clone());
  const headA = soldier.anchors.head ? soldier.anchors.head.getWorldPosition(soldier.anchors.head.position.clone()) : null;
  const diag = {
    mode: ctx.game.getCameraMode?.(),
    camY: Math.round(cp.y * 100) / 100,
    chestY: Math.round(p.y * 100) / 100,
    feetY: Math.round(feet.y * 100) / 100,
    headY: headA ? Math.round(headA.y * 100) / 100 : null,
    aimY: Math.round(aim.y * 100) / 100,
    down: down ? 1 : 0,
    dy: Math.round((cp.y - p.y) * 100) / 100,
    dist: Math.round(cp.distanceTo(p) * 100) / 100,
    sx: Math.round(sx),
    sy: Math.round(sy),
    vis: soldier.object.visible,
    inScene: !!soldier.object.parent,
  };
  return { body: Math.round(changed / (css * css)), off: Math.round(off), inFront: ndc.z < 1, diag };
};

/** The page's audio is being rendered in the lockstep (a video run with --audio). */
let audioOn = false;
/**
 * In the page, before anything loads: its AudioContext is an OfflineAudioContext the script renders a frame at a time
 * (suspend at the next frame's time, resume), so the clip's sound is the game's own at the frames' times, whatever a
 * frame costs to draw. A Proxy: the engine makes its nodes through the context's factory methods (no constructors).
 */
const AUDIO_CAPTURE = () => {
  const SR = 48000;
  const SECONDS = 90;
  const OAC = window.OfflineAudioContext;
  const cap = { on: false, oac: null, t: 0, rendering: null, played: [] };
  window.__audioCap = cap;
  function FakeAudioContext() {
    const oac = new OAC(2, SR * SECONDS, SR);
    cap.oac = oac;
    return new Proxy(oac, {
      get(target, key) {
        if (key === 'state') return cap.on ? 'running' : 'suspended';
        if (key === 'resume' || key === 'suspend' || key === 'close') return () => Promise.resolve();
        if (key === 'baseLatency' || key === 'outputLatency') return 0;
        if (key === 'createBufferSource') {
          return () => {
            const node = target.createBufferSource();
            const start = node.start.bind(node);
            node.start = (...a) => {
              if (cap.on && node.buffer) cap.played.push({ t: target.currentTime, len: +node.buffer.duration.toFixed(3), tag: node.buffer.__id || '' });
              return start(...a);
            };
            return node;
          };
        }
        const v = Reflect.get(target, key, target);
        return typeof v === 'function' ? v.bind(target) : v;
      },
      set(target, key, value) {
        target[key] = value;
        return true;
      },
    });
  }
  window.AudioContext = FakeAudioContext;
  window.webkitAudioContext = FakeAudioContext;
  const q = (t) => Math.round((t * SR) / 128) * (128 / SR);
  /** The rendering starts now (audio time 0 = this frame). */
  window.__audioStart = async (dt) => {
    cap.on = true;
    cap.t = q(dt);
    const p = cap.oac.suspend(cap.t);
    cap.rendering = cap.oac.startRendering();
    await p;
  };
  /** One frame on: rendered up to the next frame's time (a quantum's rounding). */
  window.__audioAdvance = async (dt) => {
    if (!cap.on) return;
    // Past the context's end there is no more sound to render: the clip is longer than the window.
    if (cap.t + dt >= cap.oac.length / SR) {
      cap.on = false;
      console.warn(`the clip is longer than the audio window (${SECONDS} s): the sound stops there`);
      return;
    }
    const next = q(cap.t + dt);
    if (next <= cap.oac.currentTime) {
      cap.t += dt;
      return;
    }
    cap.t += dt;
    const p = cap.oac.suspend(next);
    cap.oac.resume();
    await p;
  };
  /** The sound from `from` s to `to` s of the rendering, as a 16-bit stereo WAV (base64). */
  window.__audioFinish = async (from, to) => {
    cap.on = false;
    cap.oac.resume();
    const buf = await cap.rendering;
    const a = Math.max(0, Math.floor(from * SR));
    const b = Math.min(buf.length, Math.floor(to * SR));
    const n = Math.max(0, b - a);
    const L = buf.getChannelData(0);
    const R = buf.getChannelData(1);
    const out = new DataView(new ArrayBuffer(44 + n * 4));
    const str = (o, s) => [...s].forEach((c, i) => out.setUint8(o + i, c.charCodeAt(0)));
    str(0, 'RIFF');
    out.setUint32(4, 36 + n * 4, true);
    str(8, 'WAVEfmt ');
    out.setUint32(16, 16, true);
    out.setUint16(20, 1, true);
    out.setUint16(22, 2, true);
    out.setUint32(24, SR, true);
    out.setUint32(28, SR * 4, true);
    out.setUint16(32, 4, true);
    out.setUint16(34, 16, true);
    str(36, 'data');
    out.setUint32(40, n * 4, true);
    let peak = 0;
    for (let i = 0; i < n; i++) {
      const l = Math.max(-1, Math.min(1, L[a + i]));
      const r = Math.max(-1, Math.min(1, R[a + i]));
      peak = Math.max(peak, Math.abs(l), Math.abs(r));
      out.setInt16(44 + i * 4, l * 32767, true);
      out.setInt16(46 + i * 4, r * 32767, true);
    }
    const bytes = new Uint8Array(out.buffer);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return { b64: btoa(bin), peak, played: cap.played.length };
  };
};

let failures = 0;
const report = [];
/** The page's console errors (the game reports every caught error there), newest last, deduplicated. */
const consoleErrors = [];
const fail = (why) => {
  failures++;
  console.log(`FAIL ${why}`);
};

/**
 * The match being checked, held still for a slow renderer (software WebGL takes seconds a frame): its humans'
 * input always fresh (never kicked as idle: their input is this script's override) and its end at least five
 * minutes off. Kept in real time while the page loads, and at every stepped frame.
 */
let held = null;
function hold() {
  if (!held) return;
  for (const mp of held.players.values()) if (!mp.room?.isBot) mp.lastInputChangeAt = held.time;
  holdMatchClocks(held);
}
const holdTimer = setInterval(hold, 250);

/**
 * A page call with a bound: a page that never answers fails the run with the call's name, instead of hanging it.
 * @param {number} ms the longest it may take
 * @param {string} what the call, for the failure's line
 * @param {() => Promise<any>} fn the call
 */
async function within(ms, what, fn) {
  let timer;
  const guard = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} did not answer within ${Math.round(ms / 1000)} s${SOFTWARE ? ' (software WebGL: a wedged page or a frame that never finished)' : ''}`)), ms);
  });
  try {
    return await Promise.race([fn(), guard]);
  } finally {
    clearTimeout(timer);
  }
}
/**
 * A context's teardown, bounded: a wedged renderer can hang close() between matches, and teardown is never a
 * verdict (the run's results are already in `report`), so a timeout is said and the run goes on.
 * @param {import('playwright-core').BrowserContext} context the match's context
 */
async function closeContext(context) {
  try {
    await within(CLOSE_MS, 'closing a match\'s context', () => context.close());
  } catch (err) {
    console.log(`INFO context close: ${String(err.message || err).split('\n')[0]}`);
  }
}
/** The run's own bound (elapsed, not a timer): a run that is past it ends now, and the throw reaches the report
 * and the cleanup below (exit non-zero), rather than the job's timeout. */
function checkRunBound() {
  const ran = Date.now() - RUN_START;
  if (ran > RUN_MS) throw new Error(`the run passed its ${Math.round(RUN_MS / 60000)}-minute bound (${(ran / 60000).toFixed(1)} min, software WebGL ${SOFTWARE}, at vt ${Math.round(vt)} ms)`);
}
/** One frame (or n) of both: the server ticks to the new time, its frames reach the page, the page draws. */
async function step(page, n = 1) {
  let last = null;
  for (let i = 0; i < n; i++) {
    checkRunBound();
    vt += DT;
    hold();
    server.rooms.pump();
    await sleep(2);
    last = await within(SLOW_MS, 'a stepped frame', () => page.evaluate(([dt]) => window.__step(1, dt), [DT]));
    // The audio capture's clock is in seconds (the OfflineAudioContext's); DT is the step's milliseconds.
    if (audioOn) await within(STEP_MS, 'the clip\'s audio frame', () => page.evaluate(([dt]) => window.__audioAdvance(dt), [DT / 1000]));
  }
  return last;
}
/**
 * n ticks of the timeline with one render per six, the boot loop's own pattern (openMatch): a blind wait - a
 * settle, a respawn - reads no per-frame condition, and software WebGL pays about a second a render. The page is
 * handed the six ticks' time at once, so the sim and the clock keep the same total; the return is the last frame.
 * Software only: a GPU run's frame-cost check compares means of the recorded __costs, and these waits used to
 * land in its control sample ('first'/'free'), so a GPU keeps the per-frame recorded step().
 */
async function stepBlind(page, n = 1) {
  if (!SOFTWARE) return step(page, n);
  const TICKS = 6;
  let last = null;
  for (let i = 0; i < n; i += TICKS) {
    checkRunBound();
    const k = Math.min(TICKS, n - i);
    for (let j = 0; j < k; j++) {
      vt += DT;
      hold();
      server.rooms.pump();
    }
    await sleep(2);
    last = await within(SLOW_MS, 'a stepped frame', () => page.evaluate(([dt]) => window.__step(1, dt, false), [DT * k]));
    // The audio capture's clock is in seconds (the OfflineAudioContext's); DT * k is the chunk's milliseconds.
    if (audioOn) await within(STEP_MS, 'the clip\'s audio frame', () => page.evaluate(([dt]) => window.__audioAdvance(dt), [(DT * k) / 1000]));
  }
  return last;
}
/**
 * A beat's screenshot: evidence for the eye, never a verdict (the pixel checks read the GL buffer themselves).
 * Software WebGL (CI) can take a minute to composite a frame: one try of SHOT_MS there (a picture nothing is
 * checked against is not worth the run's time), twice on a GPU; a failure is reported without stopping the run.
 */
async function shot(page, name) {
  const path = join(SHOTS, `${name}.png`);
  for (let attempt = 1; attempt <= SHOT_TRIES; attempt++) {
    try {
      await page.screenshot({ path, timeout: SHOT_MS });
      return true;
    } catch (err) {
      console.log(`INFO screenshot ${name}, try ${attempt}: ${String(err.message || err).split('\n')[0]}`);
    }
  }
  return false;
}

function liveMatch(room) {
  const match = room.match;
  const me = [...match.players.values()].find((p) => !p.room?.isBot);
  const bots = [...match.players.values()].filter((p) => p.room?.isBot);
  return { match, me, bots };
}
function free(world, x, y, z) {
  return !world.overlapBox(x - 0.45, y + 0.05, z - 0.45, x + 0.45, y + 1.85, z + 0.45, RAY.ALL);
}
/** The floor under (x, z), from the map's own solids: the ground a body stands on. */
const _rayHit = createRayHit();
function groundAt(world, x, y, z) {
  if (world.raycast(x, y + 4, z, 0, -1, 0, 20, RAY.ALL, _rayHit)) return _rayHit.y;
  return y;
}
/**
 * The floor under (x, z), found from just above the feet: a ray that starts at the body never finds
 * a ceiling above it, and a column with no floor within `maxDrop` is not a place to stand.
 * @returns {number|null} the floor's height, or null when there is no floor there
 */
function groundBelow(world, x, y, z, maxDrop = 12) {
  if (world.raycast(x, y, z, 0, -1, 0, maxDrop, RAY.ALL, _rayHit)) return _rayHit.y;
  return null;
}
/** How far a box's centre is from its own face along (dx, dz). */
function faceDist(b, c, dx, dz) {
  const hx = (b.max[0] - b.min[0]) / 2;
  const hz = (b.max[2] - b.min[2]) / 2;
  return Math.min(dx !== 0 ? hx / Math.abs(dx) : Infinity, dz !== 0 ? hz / Math.abs(dz) : Infinity);
}
/**
 * One place to stand: `dist` m from `from` at `angle`, on the floor the map has under it, in clear
 * sight of `from`'s eye. `lane` also asks for a clear walk to the spot and `fire` for nobody else in
 * the line of fire; `ignore` is the body that is about to be moved into the spot, so it is never in
 * the way of its own place.
 * @returns {{x:number,y:number,z:number}|null}
 */
function standSpot(match, from, dist, angle, { lane = false, fire = false, ignore = null, why = null } = {}) {
  const w = match.world;
  const s = from.state;
  const x = s.x + Math.sin(angle) * dist;
  const z = s.z + Math.cos(angle) * dist;
  // The floor of the spot itself: the player's floor is not the map's floor, and a spot on another
  // storey is judged at its own eye height.
  const gy = groundBelow(w, x, s.y + 0.25, z);
  if (gy === null || gy > s.y + 1.2 || gy < s.y - 1.5) {
    if (why) why.floor++;
    return null;
  }
  if (!free(w, x, gy, z)) {
    if (why) why.blocked++;
    return null;
  }
  // The line of fire is a shot's line: a wall stops it, a body does not.
  if (!w.lineOfSight(s.x, s.y + 1.6, s.z, x, gy + 1.6, z, RAY.SHOT) || !w.lineOfSight(s.x, s.y + 1.0, s.z, x, gy + 1.0, z, RAY.SHOT)) {
    if (why) why.sight++;
    return null;
  }
  if (lane) {
    for (let d = 0.5; d < dist; d += 0.5) {
      const px = s.x + Math.sin(angle) * d;
      const pz = s.z + Math.cos(angle) * d;
      const py = groundBelow(w, px, s.y + 0.25, pz);
      if (!free(w, px, py === null ? s.y : py, pz)) {
        if (why) why.lane++;
        return null;
      }
    }
  }
  if (fire) {
    for (const p of match.players.values()) {
      if (p === from || p === ignore || !p.state.alive) continue;
      const px = p.state.x - s.x;
      const pz = p.state.z - s.z;
      const along = px * Math.sin(angle) + pz * Math.cos(angle);
      if (along > 0.5 && along < dist - 0.5 && Math.abs(px * Math.cos(angle) - pz * Math.sin(angle)) < 0.9) {
        if (why) why.fire++;
        return null;
      }
    }
  }
  return { x, y: gy, z };
}
/** The first place on the ring around `from` that stands. */
function ringSpot(match, from, dist, opts) {
  for (let k = 0; k < 36; k++) {
    const at = standSpot(match, from, dist, (k / 36) * Math.PI * 2, opts);
    if (at) return at;
  }
  return null;
}
/**
 * A spot `dist` m from the local player, on the floor under it, in clear sight of its eye. The
 * search gives up only when the map allows no such place: it relaxes the lane (a clear line of fire
 * is what the shot needs, a clear walk is what a walk needs) and then the distance, and it says why
 * it failed when it does.
 */
function spotNear(match, from, want, ignore = null) {
  const distances = [want, want * 0.8, want * 0.6, want * 1.3, want * 0.45, want * 1.6];
  const why = { floor: 0, blocked: 0, sight: 0, lane: 0, fire: 0 };
  for (const d of distances) {
    const at = ringSpot(match, from, d, { lane: true, fire: true, ignore, why }) || ringSpot(match, from, d, { ignore, why });
    if (at) return at;
  }
  console.log(`INFO no place to stage near ${from.state.x.toFixed(1)},${from.state.z.toFixed(1)} for ${want} m: ${JSON.stringify(why)}`);
  return null;
}
/**
 * A place in the open near `from`, where `from` has a clear shot: the staging's last resort, for a
 * player that spawned where the map allows no shot at all.
 */
function openSpotFor(match, from) {
  for (const d of [10, 8, 12, 6, 14, 4, 16]) {
    const at = ringSpot(match, from, d, {});
    if (at) return at;
  }
  return null;
}
function place(p, at) {
  Object.assign(p.state, { x: at.x, y: at.y, z: at.z, vx: 0, vy: 0, vz: 0, spawnProt: 0 });
}
/** A brain that holds its pose and does nothing: a bot out of the staged moment stands still. */
function stillBrain(bot) {
  bot.brain = {
    think() {
      const s = bot.state;
      return { buttons: 0, yaw: s.yaw, pitch: s.pitch, slot: s.slot };
    },
    onEvent() {},
    dispose() {},
  };
}

/**
 * The trigger of a gun that fires on a press (semi, pump, bolt): held down, it fires once and never
 * again. The press is made fresh every other tick, and never while the weapon is still coming up: a
 * press made during a draw is remembered for FIRE_BUFFER (0.1 s) only.
 * @returns {(s: any, want: number, buttons: number) => number} the buttons for this tick
 */function pressTrigger() {
  let up = true;
  return (s, want, buttons) => {
    if (!want || !buttons) {
      up = true;
      return 0;
    }
    const def = heldGunDef(s);
    if (def && def.fireMode !== 'auto') {
      if (s.switchTimer > 0) {
        up = true;
        return 0;
      }
      if (up) {
        up = false;
        return buttons;
      }
      up = true;
      return 0;
    }
    return buttons;
  };
}

/**
 * A brain that faces `target` and holds `buttons` (with `slot`), aiming at its chest or its head.
 *
 * The aim button is held, not pressed: a player holds the sights and pulls the trigger under them.
 * The sim blends the sights in and out with that button (the ADS rule of shared/sim/weaponSim.js),
 * so a button that flickers with the trigger's cadence never brings them up at all and the round
 * keeps the weapon's hip spread: a cone of a few degrees around the aim, wider than a man at the
 * staged distance, so the shot lands only by luck. The knife has no sights (the aim button with
 * the knife up is a stab), so a knife stages none.
 */
function aimBrain(bot, target, { buttons = BUTTON.FIRE, slot = 0, zone = 'chest' } = {}) {
  const trigger = pressTrigger();
  const sights = slot === KNIFE_SLOT ? 0 : buttons & BUTTON.ADS;
  bot.brain = {
    think() {
      const s = bot.state;
      const t = target.state;
      const ey = s.y + eyeHeight(s.crouchT, s.downed);
      // A downed target is finished at the head: the sim's prone torso capsule tops out at ~0.52 m
      // while the rendered body kneels with its chest anchor at ~0.78 m, so aiming at the prone
      // chest point (0.31 m) puts the killcam crosshair on the model's shins; the prone head
      // sphere (centre 0.55 m, radius 0.16 m) is the finish a player actually takes, and a
      // headshot is what finishes a downed player in the sim (server/combat.js).
      const ty = t.downed ? t.y + 0.65 : t.y + (zone === 'head' ? headHeight(t.crouchT, t.downed) : chestHeight(t.crouchT, t.downed));
      const want = t.alive ? buttons : 0;
      const fire = trigger(s, want, buttons & BUTTON.FIRE);
      return { buttons: fire | (want ? sights : 0), yaw: yawFromDir(t.x - s.x, t.z - s.z), pitch: pitchFromDir(t.x - s.x, ty - ey, t.z - s.z), slot };
    },
    onEvent() {},
    dispose() {},
  };
}

/**
 * After a death: step until the respawn, keep the beats' screenshots, check the timing and the pixels.
 * @returns {Promise<any>}
 */
async function followDeath(page, name, { expectKillcam = true, onLead = null, frames = null, maxOff = 30, key = '', giveUpAt = 0 } = {}) {
  const rec = { name, frames: 0, firstReplay: -1, lastReplay: -1, respawn: -1, labels: [], pixels: null, replayMs: [], ms: [], cut: -1, leadAt: -1, killAt: -1 };
  let t = 0;
  let shotTaken = { death: false, cut: false, mid: false, moment: false, back: false };
  let lastLabel = '';
  let probeVt = -Infinity;
  const pixelsOk = (p) => p.body >= 80 && p.off <= maxOff;
  for (let i = 0; i < 60 * 7; i++) {
    const f = await step(page);
    t = (i + 1) / 60;
    rec.frames++;
    frames?.(f, i);
    if (f.mode === 'replay') {
      if (rec.firstReplay < 0) {
        rec.firstReplay = t;
        // The cut, from the kill event (the killcam's own clock): this script's death detection can land
        // a few frames after it.
        const at = await within(STEP_MS, 'reading the kill clock', () => page.evaluate(() => window.__killAt));
        rec.cut = at < 0 ? -1 : (f.vt - at) / 1000;
      }
      rec.lastReplay = t;
      rec.replayMs.push(f.ms);
      if (f.linked > 0) rec.linked = (rec.linked || 0) + f.linked;
      if (!rec.worst || f.ms > rec.worst.ms) rec.worst = { at: +(t - rec.firstReplay).toFixed(3), ms: +f.ms.toFixed(1), made: f.slow || null, phase: f.replay?.label };
    } else if (f.mode === 'first') rec.ms.push(f.ms);
    if (f.replay && f.replay.label !== lastLabel) {
      lastLabel = f.replay.label;
      rec.labels.push(lastLabel);
    }
    if (i === 10 && onLead) await onLead();
    // A real key in the page, mid-replay: the device's own key, the autoplay page's input in game mode (no override).
    if (key && !rec.keyAt && f.replay && f.replay.progress > 0.35) {
      rec.keyAt = t;
      await shot(page, `${name}-3-before-key`);
      await within(STEP_MS, 'the skip key setup', () => page.evaluate(() => window.__unkneel.ctx.input.setOverride(null)));
      await within(STEP_MS, 'pressing the skip key', () => page.keyboard.down(key));
      let ended = -1;
      for (let k = 0; k < 12; k++) {
        const g = await step(page);
        rec.frames++;
        if (g.mode !== 'replay' && ended < 0) ended = k + 1;
      }
      await within(STEP_MS, 'releasing the skip key', () => page.keyboard.up(key));
      rec.keyEnded = ended;
      rec.panel = await within(STEP_MS, 'reading the panel after the key', () => page.evaluate(() => window.__unkneel.ctx.shell?.getPanel?.() || null));
      await shot(page, `${name}-4-after-key`);
      await within(STEP_MS, 'restoring the input override', () => page.evaluate(() => {
        window.__unkneel.ctx.shell?.closeAll?.();
        window.__unkneel.ctx.input.setOverride(() => ({ buttons: 0, dx: 0, dy: 0, slot: 0 }));
      }));
      console.log(`   ${name}: ${key} at ${t.toFixed(2)} s into the death: the replay ended ${ended} frame(s) later; panel ${rec.panel}`);
    }
    if (!shotTaken.death && t > 0.3) {
      shotTaken.death = true;
      await shot(page, `${name}-1-death`);
    }
    if (!shotTaken.cut && f.mode === 'replay' && f.replay && f.replay.progress > 0.02) {
      shotTaken.cut = true;
      await shot(page, `${name}-2-cut`);
    }
    if (!shotTaken.mid && f.replay && f.replay.progress > 0.45) {
      shotTaken.mid = true;
      await shot(page, `${name}-3-mid`);
    }
    // The moment: the clip's end. A trimmed shot holds it (FREEZE); a full window carries none and ends on the
    // moment inside the respawn slack (CONTRACT 7.5), so that one is read on its last frames before `done`.
    const tail = !!f.replay && (f.replay.held ? f.replay.progress > 0.9 : f.replay.progress > 0.97);
    if (tail) {
      if (!shotTaken.moment) {
        shotTaken.moment = true;
        await shot(page, `${name}-4-moment`);
      }
      // Latch the moment's pixels once they pass (the held tail runs many frames, each probe two renders
      // and two full-buffer readbacks); while failing, try again at most every 0.5 s vt.
      if (!rec.pixels || (!pixelsOk(rec.pixels) && f.vt - probeVt >= 500)) {
        probeVt = f.vt;
        rec.pixels = await within(SLOW_MS, 'the pixel probe', () => page.evaluate(PIXELS));
      }
    }
    if (!shotTaken.back && rec.firstReplay > 0 && f.mode === 'death') {
      shotTaken.back = true;
      await shot(page, `${name}-5-back`);
    }
    // A death no killcam can follow (fall is NO_HAND, replayClip.js): waiting to the respawn is blind, so it ends
    // once the lead and the warm grace have passed without a replay. The no-replay check below still runs.
    if (giveUpAt && rec.firstReplay < 0 && t >= giveUpAt) break;
    if (!f.dead && rec.frames > 30) {
      rec.respawn = t;
      break;
    }
  }
  // The kill that started it, and the next death's own: this page runs them all.
  rec.killAt = await within(STEP_MS, 'reading the kill clock', () => page.evaluate(() => window.__killAt));
  await within(STEP_MS, 'resetting the kill clock', () => page.evaluate(() => { window.__killAt = -1; }));
  const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
  const p95 = (a) => (a.length ? [...a].sort((x, y) => x - y)[Math.floor(a.length * 0.95)] : 0);
  rec.replayMean = +mean(rec.replayMs).toFixed(2);
  rec.replayP95 = +p95(rec.replayMs).toFixed(2);
  rec.replayMax = +Math.max(0, ...rec.replayMs).toFixed(2);
  delete rec.replayMs;
  delete rec.ms;
  console.log(`   ${name}: replay ${rec.firstReplay.toFixed(2)}..${rec.lastReplay.toFixed(2)} s, respawn ${rec.respawn.toFixed(2)} s, labels ${rec.labels.join(' > ') || '-'}, pixels ${JSON.stringify(rec.pixels)}, replay frame ${rec.replayMean} / ${rec.replayP95} / ${rec.replayMax} ms (worst ${JSON.stringify(rec.worst)})`);
  if (!expectKillcam) {
    if (rec.firstReplay >= 0) fail(`${name}: a killcam where there should be none`);
    return rec;
  }
  if (rec.firstReplay < 0) {
    fail(`${name}: no killcam`);
    return rec;
  }
  // The cut: the camera leaves the death camera for the replay when the lead is over (KILLCAM.LEAD, 0.55 s
  // after the kill event), and never long after it (the killer's gun is built under the lead).
  const lead = (await imp('client/src/game/replayClip.js')).KILLCAM.LEAD;
  if (rec.killAt < 0) fail(`${name}: the kill event was never seen`);
  // The cut, from the kill event: a knife's kill event lands after its killcam has begun, so the cut can read
  // shorter than the lead. What the check keeps is that the cut is not LATE (the replay's frames are ready by
  // then) and that the kill happened at all.
  else if (rec.cut < lead - 0.3 || rec.cut > lead + 0.6) fail(`${name}: the cut at ${rec.cut.toFixed(2)} s (the lead is ${lead} s)`);
  if (rec.respawn > 0 && rec.lastReplay > rec.respawn) fail(`${name}: the replay ran past the respawn`);
  if (rec.respawn < 0) fail(`${name}: no respawn within 7 s`);
  // The probe's record of the replay: what it drew, what came into the world, what linked.
  const episodes = await within(STEP_MS, 'reading the replay probe', () => probeEpisodes(page));
  const episode = episodes[episodes.length - 1] || null;
  for (const line of reportReplay(name, episode)) console.log(line);
  if (rec.linked) fail(`${name}: ${rec.linked} shader program(s) linked on a frame of the replay${replayPrograms(episode).length ? ` (${replayPrograms(episode).join(', ')})` : ''}`);
  if (rec.uploads) console.log(`INFO ${name}: buffers or maps uploaded on frames of the visible replay at ${rec.uploads.join(', ')} s`);
  if (key) {
    if (!(rec.keyEnded > 0 && rec.keyEnded <= 3)) fail(`${name}: ${key} did not end the replay (${rec.keyEnded})`);
    // The kit board the key opens: the Arsenal, or the buy board in an economy match (6.9) - the same
    // table the client reads, so the check follows the rule and not a name it remembers.
    const kit = kitPanelFor(await within(STEP_MS, 'reading the match mode', () => page.evaluate(() => window.__unkneel?.ctx?.game?.getMatch?.()?.mode || '')));
    if (key === 'KeyL' && rec.panel !== kit) fail(`${name}: L opened ${rec.panel}, not the ${kit} board`);
    return rec;
  }
  if (!rec.pixels) fail(`${name}: never reached the moment`);
  else if (rec.pixels.body < 80) fail(`${name}: the victim's body drew ${rec.pixels.body} px at the moment`);
  else if (rec.pixels.off > maxOff) fail(`${name}: the crosshair ${rec.pixels.off} px off the victim (at most ${maxOff})`);
  return rec;
}

/** Wait (stepping) until the local player is alive, spawned and out of its protection. */
async function untilAlive(page, me) {
  // Stepped six ticks per render in software (stepBlind): the condition is read once a 100 ms chunk, so the
  // respawn is seen up to five ticks late. Nothing the staged kills read is set on that tick. A GPU keeps the
  // per-frame check and recorded step (stepBlind delegates to step).
  const stride = SOFTWARE ? 6 : 1;
  let f = null;
  for (let i = 0; i < 60 * 8; i += stride) {
    f = await stepBlind(page, stride);
    if (!f.dead && me.state.alive && me.state.spawnProt <= 0 && f.mode === 'first') return;
  }
  await shot(page, 'stuck-respawn');
  const client = await within(STEP_MS, 'reading the stuck client state', () => page.evaluate(() => {
    const g = window.__unkneel.ctx.game;
    const s = g.getLocalState();
    return { alive: s ? s.alive : null, replay: !!g.getReplay(), room: !!g.getRoom(), app: window.__unkneel.ctx.app.getState() };
  }));
  throw new Error(`the local player never came back (${JSON.stringify({ app: f.app, mode: f.mode, dead: f.dead, alive: me.state.alive, prot: me.state.spawnProt, inMatch: !!held?.players.get(me.id), client, errors: consoleErrors.slice(-3) })})`);
}
/**
 * Wait (stepping) until the local player is dead. `hold` is called on every frame: it keeps the
 * staged state of the death (the health this rig set) true while the shot is waited for.
 */
async function untilDead(page, limit = 6, hold = null) {
  for (let i = 0; i < 60 * limit; i++) {
    const f = await step(page);
    if (hold) hold();
    if (f.dead) return true;
  }
  return false;
}
/**
 * STAGED transport-time exemption (CRITIQUE 2.8; the PLAYER-PATH/STAGED split is in the header): from the
 * takeover on (boot included), force this socket's allow() verdict and heartbeat() true. Everything else on
 * the socket stays the real path — decode, validate, hello/welcome, room join, snapshots and the client's own
 * ping loop (client/src/net/index.js) all run un-neutered, and openMatch asserts the socket greeted and open.
 * Only the time base is staged: the gateway sweep (server/gateway.js, a 500 ms wall timer), its ws pings and
 * the client's ping timer run on the wall clock, while allow()/violation() stamp serverNow(), which is this
 * script's vt and does not move while a software frame or a screenshot takes seconds. Left real, the frames
 * emitted in that freeze (ws pong replies the browser answers itself, C2S pings) all land in one frozen vt
 * second, fill the 20-per-1 s windows (server/connection.js LIMITS) and close the socket 4008 mid-killcam.
 * The logic itself is tested elsewhere as real (server-abuse, server-hardening); a server-side drop of this
 * socket is still said, with its reason.
 */
function watchSockets(room) {
  for (const rec of room.players.values()) {
    const conn = rec.conn;
    if (!conn || conn.__watched) continue;
    conn.__watched = true;
    const terminate = conn.terminate.bind(conn);
    conn.terminate = (...args) => {
      console.log(`INFO server dropped the page's socket: ${conn.dropReason || 'no reason'}`);
      return terminate(...args);
    };
    conn.ws?.on?.('close', (code) => console.log(`INFO the page's socket closed (${code}) at server ms ${Math.round(vt)}`));
    // STAGED (above): transport verdicts only, from the takeover on.
    conn.allow = () => true;
    conn.heartbeat = () => true;
  }
}
/** A page in a match of `mode`, the bots idle, the clocks taken over. */
async function openMatch({ bots = 3, audio = false } = {}) {
  const context = await within(SLOW_MS, 'opening the match context', () => browser.newContext({ viewport: VIEW }));
  if (audio) await context.addInitScript(AUDIO_CAPTURE);
  const page = await within(SLOW_MS, 'opening the match page', () => context.newPage());
  // An uncaught page error fails the run (CRITIQUE 2.8): logged-and-carried-on let a broken page pass on the
  // strength of whatever still rendered. Caught errors the game reports itself stay INFO below.
  page.on('pageerror', (e) => fail(`page error: ${String(e.message || e).slice(0, 300)}`));
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const text = msg.text().slice(0, 300);
    if (consoleErrors.includes(text)) return;
    consoleErrors.push(text);
    console.log(`INFO page console error: ${text}`);
  });
  stepped = false;
  await within(SLOW_MS, 'loading the match page', () => page.goto(`http://127.0.0.1:${PORT}/?${audio ? '' : 'mute=1&'}autoplay=1&map=drydock&bots=${bots}&quality=${QUALITY}`, { timeout: SLOW_MS }));
  let bootStart = Date.now();
  try {
    // Take over as soon as the boot is done (Home, before the autoplay room opens): from there the page's clock
    // and frames are this script's, and the page's boot into the match is stepped with the server, so no slow
    // frame can let the net queue drop a snapshot before Play of the Match has seen it.
    await page.waitForFunction(() => {
      const ctx = window.__unkneel?.ctx;
      const state = ctx?.app?.getState?.();
      return !!state && state !== 'boot' && !!ctx.game && !!ctx.engine?.renderer;
    }, null, { timeout: BOOT_MS, polling: 50 });
  } catch (err) {
    const where = await within(STEP_MS, 'reading the stuck boot state', () => page.evaluate(() => ({ app: window.__unkneel?.ctx?.app?.getState?.(), room: window.__unkneel?.ctx?.game?.getRoom?.()?.code || null, phase: window.__unkneel?.ctx?.game?.getPhase?.(), panel: window.__unkneel?.ctx?.shell?.getPanel?.() || null }))).catch(() => null);
    await shot(page, 'never-live');
    console.log(`INFO the page never went live: ${JSON.stringify(where)}; console errors ${JSON.stringify(consoleErrors.slice(-3))}`);
    await closeContext(context);
    throw err;
  }
  // From here on one timeline, stepped: the server's from now, the page's too.
  // The stepped loop owns its own budget from here; the wait above already got BOOT_MS.
  bootStart = Date.now();
  vt = performance.now();
  stepped = true;
  await within(STEP_MS, 'taking over the page clock', () => page.evaluate(TAKE_OVER));
  // Menu -> loading -> pre-round -> live, stepped until the page is live. Six ticks (100 ms) a page frame: three
  // snapshots a frame, well inside the net queue's sixty, so the ten-second pre-round is 100 frames, not 600.
  const BOOT_TICKS = 6;
  try {
    for (;;) {
      checkRunBound();
      if (Date.now() - bootStart > BOOT_MS) throw new Error(`the page did not go live within ${BOOT_MS / 1000} s`);
      // The room may be opened while the boot runs: exempt its socket before its first pings count.
      for (const r of server.rooms.rooms?.values?.() || []) watchSockets(r);
      for (let i = 0; i < BOOT_TICKS; i++) {
        vt += DT;
        server.rooms.pump();
      }
      await sleep(2);
      const f = await within(SLOW_MS, 'a stepped boot frame', () => page.evaluate(([dt]) => window.__step(1, dt, false), [DT * BOOT_TICKS]));
      if (f.app === 'live') break;
    }
  } catch (err) {
    const where = await within(STEP_MS, 'reading the stuck boot state', () => page.evaluate(() => ({ app: window.__unkneel?.ctx?.app?.getState?.(), room: window.__unkneel?.ctx?.game?.getRoom?.()?.code || null, phase: window.__unkneel?.ctx?.game?.getPhase?.(), panel: window.__unkneel?.ctx?.shell?.getPanel?.() || null }))).catch(() => null);
    await shot(page, 'never-live');
    console.log(`INFO the page never went live: ${JSON.stringify(where)}; console errors ${JSON.stringify(consoleErrors.slice(-3))}`);
    await closeContext(context);
    throw err;
  }
  const code = await within(STEP_MS, 'reading the room code', () => page.evaluate(() => window.__unkneel.ctx.game.getRoom()?.code || null));
  let room = server.rooms.get(code);
  if (!room) {
    // Say what the page and the server hold, then take the server's one room with a match (this script's own server).
    const page0 = await within(STEP_MS, 'reading the unmatched page state', () => page.evaluate(() => ({ app: window.__unkneel.ctx.app.getState(), room: window.__unkneel.ctx.game.getRoom(), match: !!window.__unkneel.ctx.game.getMatch?.() })));
    const all = [...(server.rooms.rooms?.values?.() || [])];
    console.log(`INFO no room for code ${code}: page ${JSON.stringify(page0).slice(0, 300)}; server rooms ${all.map((r) => `${r.code}:${r.match ? 'match' : 'lobby'}`).join(', ')}`);
    room = all.find((r) => r.match) || null;
  }
  const live = liveMatch(room);
  held = live.match;
  hold();
  watchSockets(room);
  // PLAYER-PATH (header): this socket greeted through the real hello/welcome and joined the real room; if
  // the server has dropped it by live, that is a failure here, not only watchSockets' INFO.
  const pageConn = live.me?.room?.conn;
  if (!pageConn?.greeted || pageConn.closed) fail(`player-path connection: greeted=${!!pageConn?.greeted} closed=${!!pageConn?.closed} at live`);
  else console.log(`   player-path connection greeted and open (#${pageConn.id})`);
  for (const b of live.bots) b.brain = IDLE_BRAIN;
  // The local player stands still (its input is the autoplay's: replaced).
  await within(STEP_MS, 'replacing the local input', () => page.evaluate(() => window.__unkneel.ctx.input.setOverride(() => ({ buttons: 0, dx: 0, dy: 0, slot: 0 }))));
  // The clip's sound: unlocked as a click would (the page's first gesture), rendered from the clip's start.
  if (audio) await within(STEP_MS, 'unlocking the clip\'s audio', () => page.evaluate(() => window.__unkneel.ctx.debug.exec('audio.unlock')));
  // The probe: what a frame of a replay brought into the world and what it linked (tools/lib/replayprobe.mjs).
  await within(STEP_MS, 'installing the replay probe', () => page.evaluate(PROBE_INSTALL));
  await stepBlind(page, 30);
  return { context, page, room, ...live };
}

/**
 * The gun the staged gun kills are shot with. The Warden-H is semi-automatic, does 55 damage
 * inside its 35 m (one round kills the staged 45 hp) and, with the sights up, groups on a man at
 * 11 m: its aimed spread is 0.04 degrees, so the round goes where this rig aims it. A bot's own
 * primary is no use for a staged kill: the loadout is the bot id's (shared/loadouts.js), so it is a
 * shotgun half the time, and eight pellets spread over a metre at 11 m do not put 45 hp down.
 */
const STAGE_WEAPON = 'warden';

/**
 * The staged killer's gun, ready to shoot: the weapon the rig stages, a full magazine, and nothing
 * of the last death still running. A reload (2.6 s for a rifle) or a switch under way would swallow
 * this staging's first shots, and the bloom of the last burst would widen the first shot's cone.
 */
function readyGun(state, weapon) {
  const def = WEAPONS[weapon];
  state.weapons[0] = weapon;
  state.ammo[0] = def.magSize;
  state.reserve[0] = def.reserve;
  state.slot = 0;
  state.nextSlot = -1;
  state.switchTimer = 0;
  state.reloadPhase = RELOAD.NONE;
  state.reloadTimer = 0;
  state.reloadEmpty = false;
  state.reloadInserted = false;
  state.equipPhase = EQUIP_PHASE.NONE;
  state.equipTimer = 0;
  state.cookTimer = 0;
  state.meleeTimer = 0;
  state.fireBuffer = 0;
  state.sprintOutTimer = 0;
  state.adsProgress = 0;
  state.aiming = false;
  state.bloom = 0;
  state.burstShots = 0;
  state.burstTimer = 0;
  state.cycleTimer = 0;
  state.fireCooldown = 0;
}

/** Why the staged kill did not happen: the condition that was missing, said plainly. */
function stagedWhy(killer, me, match) {
  const k = killer.state;
  const t = me.state;
  const gun = k.slot < 2 ? k.weapons[k.slot] : 'the knife';
  if (!k.alive) return 'the killer died';
  if (k.slot < 2 && k.ammo[k.slot] <= 0) return `the killer had no rounds for the ${gun}`;
  const chest = t.y + chestHeight(t.crouchT, t.downed);
  const eye = k.y + eyeHeight(k.crouchT, k.downed);
  if (!match.world.lineOfSight(k.x, eye, k.z, t.x, chest, t.z, RAY.BULLET)) return 'the killer had no line of sight';
  const d = Math.hypot(k.x - t.x, k.z - t.z);
  if (d > 30) return `the killer was ${d.toFixed(0)} m off, out of its place`;
  if (t.downed) return `the player was downed (prone, ${Math.round(t.health)} hp) but the finishing shot never landed (${d.toFixed(1)} m, the ${gun} at ${(currentSpread(k) * 180 / Math.PI).toFixed(1)} degrees of spread)`;
  return `the shot never landed (${d.toFixed(1)} m, the ${gun} at ${(currentSpread(k) * 180 / Math.PI).toFixed(1)} degrees of spread)`;
}

/** Stage a death: the killer placed `dist` m off with its brain, my health set; then follow it. */
async function gunDeath(m, name, { dist = 11, zone = 'chest', health = 45, slot = 0, buttons = BUTTON.FIRE, leave = false, maxOff = 30, weapon = STAGE_WEAPON, key = '' } = {}) {
  const { page, me, bots, room } = m;
  await untilAlive(page, me);
  // A killer that can kill: alive, and on the other team. In a team mode a teammate's shots do not
  // touch the player at all, so a staging that fell back to one could never have killed anyone:
  // that is a failed staging, and it is said so.
  const killer = bots.find((b) => b.state.team !== me.state.team && b.state.alive);
  if (!killer) {
    fail(`${name}: no living enemy bot to stage the kill with`);
    return null;
  }
  let at = spotNear(m.match, me, dist, killer);
  if (!at) {
    // The player is somewhere the map allows no shot from: put it in the open, where the killer can
    // see it, and stage the moment there. The killcam is about the replay, not the ground.
    const open = openSpotFor(m.match, killer);
    if (open) {
      place(me, open);
      at = spotNear(m.match, me, dist, killer);
    }
  }
  if (!at) {
    fail(`${name}: no clear spot ${dist} m from the player`);
    return null;
  }
  place(killer, at);
  // The gun: the staged weapon and a full magazine, nothing of the last death still running.
  const kept = { weapon: killer.state.weapons[0], ammo: killer.state.ammo[0], reserve: killer.state.reserve[0] };
  if (weapon && slot !== KNIFE_SLOT) readyGun(killer.state, weapon);
  // The sights come up in the settle: the sim blends them in over the weapon's aim time, and a
  // round taken before they are up carries the hip spread, which misses a man most of the time.
  aimBrain(killer, me, { buttons: BUTTON.ADS, slot });
  // In place for the whole window before the shots.
  await stepBlind(page, 150);
  me.state.health = health;
  me.state.spawnProt = 0;
  killer.state.spawnProt = 0;
  aimBrain(killer, me, { buttons: buttons | BUTTON.ADS, slot, zone });
  // The staged health is held while the round is waited for: the player's own regeneration would
  // otherwise heal the 45 hp back to 100 before a round landed, and it would not be fatal. A
  // downed player is not held: its health is the sim's downed pool (30 hp, bleeding out), and a
  // lethal torso round in Classic only downs — the rig then aims at the prone body (aimBrain
  // passes `downed` to the pose heights) and the next aimed round finishes it. Overwriting the
  // downed pool every frame would fight the bleed-out and keep the staging alive forever.
  if (!(await untilDead(page, 6, () => { if (me.state.alive && !me.state.downed) me.state.health = health; }))) {
    fail(`${name}: the player was not killed (${stagedWhy(killer, me, m.match)})`);
    killer.brain = IDLE_BRAIN;
    return null;
  }
  const sighted = killer.state.adsProgress;
  killer.brain = IDLE_BRAIN;
  // The scenario that says "aimed down the sights" now checks it: the sights used to flicker with
  // the trigger's cadence and never came up, so this kill was a hip shot in disguise.
  if (buttons & BUTTON.ADS && sighted < 0.99) fail(`${name}: the killer's sights never came up (${sighted.toFixed(2)})`);
  const rec = await followDeath(page, name, { maxOff, key, onLead: leave ? async () => room.removePlayer(killer.id, 'bot') : null });
  // Its own gun back (the next death is staged with the same bot).
  if (weapon && slot !== KNIFE_SLOT) {
    killer.state.weapons[0] = kept.weapon;
    killer.state.ammo[0] = kept.ammo;
    killer.state.reserve[0] = kept.reserve;
  }
  return rec;
}

async function fragDeath(m, name) {
  const { page, me, bots, match } = m;
  await untilAlive(page, me);
  // A killer that can kill: alive and on the other team (a teammate's frag does not touch the player).
  const killer = bots.find((b) => b.state.team !== me.state.team && b.state.alive);
  if (!killer) return fail(`${name}: no living enemy bot to stage the kill with`);
  const at = spotNear(match, me, 7, killer);
  if (!at) return fail(`${name}: no spot`);
  place(killer, at);
  aimBrain(killer, me, { buttons: 0 });
  await stepBlind(page, 150);
  me.state.health = 25;
  me.state.spawnProt = 0;
  const s = killer.state;
  const t = me.state;
  const T = 0.9;
  const oy = s.y + 1.5;
  spawnProjectile(match, killer, { kind: 'frag', ox: s.x, oy, oz: s.z, vx: (t.x - s.x) / T, vy: (t.y + 0.4 - oy + 0.5 * 9.81 * T * T) / T, vz: (t.z - s.z) / T, fuse: 1.3 });
  // In Classic the blast only downs the player (Revive): the killcam kill is the finish. Once the
  // explosion has downed the player, the killer's frag finishes them (applyDamage, as fallDeath
  // stages its fall): the recorded death is still the frag's.
  let finished = false;
  if (!(await untilDead(page, 6, () => {
    if (!finished && me.state.downed) {
      finished = true;
      applyDamage(match, me, killer.id, 1000, 'frag', ZONE.TORSO, s.x, oy, s.z, me.state.x, me.state.y + 0.3, me.state.z);
    }
  }))) return fail(`${name}: the frag did not kill`);
  killer.brain = IDLE_BRAIN;
  return followDeath(page, name);
}

async function fallDeath(m, name) {
  const { page, me, match } = m;
  await untilAlive(page, me);
  const s = me.state;
  applyDamage(match, me, 0, 1000, 'fall', ZONE.NONE, s.x, s.y, s.z, s.x, s.y, s.z);
  if (!(await untilDead(page))) return fail(`${name}: no death`);
  // The lead and the warm grace (0.42 s, replayClip.js KILLCAM) plus a margin: no replay can begin after it.
  return followDeath(page, name, { expectKillcam: false, giveUpAt: 1.0 });
}

/** A clear spot `dist` m from `from` along spotAt's angle `a`, searched within ±`spread` rad of it. */
function spotToward(match, from, a, dist, spread = 0.6) {
  for (let k = 0; k <= 12; k++) {
    for (const sign of k ? [1, -1] : [1]) {
      const at = spotAtAngle(match, from, dist, a + sign * k * (spread / 12));
      if (at) return at;
    }
  }
  return null;
}
function spotAtAngle(match, me, dist, a) {
  return standSpot(match, me, dist, a, { lane: true });
}
const wrapPi = (v) => Math.atan2(Math.sin(v), Math.cos(v));
/**
 * A brain that turns to each target in turn at a human's rate (never a snap: the replay is its eyes), and fires once it
 * is on it; the next target when that one is down. The sights stay up while it sweeps: hip fire from a turning bot
 * scatters over metres (2.6 degrees and bloom), so the triple's span becomes a lottery against Play of the Match's
 * chain rules (4 s between takedowns, 5 s from the first) - aimed fire finishes each foe in a few rounds.
 */
function sweepBrain(bot, targets, { rate = 4.5, within = 0.03 } = {}) {
  let i = 0;
  const trigger = pressTrigger();
  bot.brain = {
    think(dt) {
      const s = bot.state;
      while (i < targets.length && !targets[i].state.alive) i++;
      const t = targets[i];
      if (!t) return { buttons: 0, yaw: s.yaw, pitch: s.pitch, slot: 0 };
      const ey = s.y + eyeHeight(s.crouchT, s.downed);
      const ty = t.state.y + chestHeight(t.state.crouchT, t.state.downed);
      const wantYaw = yawFromDir(t.state.x - s.x, t.state.z - s.z);
      const wantPitch = pitchFromDir(t.state.x - s.x, ty - ey, t.state.z - s.z);
      const step = rate * (dt > 0 && dt < 1 ? dt : DT / 1000);
      const dy = wrapPi(wantYaw - s.yaw);
      const yaw = s.yaw + Math.max(-step, Math.min(step, dy));
      const pitch = s.pitch + Math.max(-step, Math.min(step, wantPitch - s.pitch));
      const on = Math.abs(wrapPi(wantYaw - yaw)) < within && Math.abs(wantPitch - pitch) < within;
      return { buttons: trigger(s, on ? BUTTON.FIRE : 0, BUTTON.FIRE) | BUTTON.ADS, yaw, pitch, slot: 0 };
    },
    onEvent() {},
    dispose() {},
  };
}

/**
 * Set up Play of the Match's triple: the local player's teammate (the star) beside it, three enemies in a fan ahead of
 * them, the score limit its team's score plus three. Returns what it placed, or null.
 */
async function stagePotm(m) {
  const { page, me, bots, match } = m;
  await untilAlive(page, me);
  const star = bots.find((b) => b.state.team === me.state.team);
  const foes = bots.filter((b) => b.state.team !== me.state.team).slice(0, 3);
  if (!star || foes.length < 3) return null;
  // The star's kills as the client saw them (the fallback record): the moment freezes on the best chain's
  // last victim, which followPotm reads from the game's own record (getReplay().victimId); the last kill of
  // the match need not be that body (a chain the staging spread past its span closes, and a later kill starts
  // another), so this list is only the fallback when the record carries none.
  await within(STEP_MS, 'watching the star\'s kills', () => page.evaluate((id) => {
    window.__starKills = [];
    window.__replayStates = [];
    const ctx = window.__unkneel.ctx;
    ctx.events.on('combat:kill', (p) => {
      if (p && p.killerId === id) window.__starKills.push(p.victimId);
    });
    // The killcam's own record of why a replay starts or ends (hud.reason: 'potm', 'done', ...). The picked
    // decline reason ('incomplete', 'mismatch', 'none', 'missing') is not in this trail: startFinale overwrites
    // hud.reason with 'finale' (killcam.js:647 -> 754), so it rides in hud.pickedReason (followPotm reads it).
    ctx.events.on('replay:state', (p) => {
      if (!p) return;
      window.__replayStates.push({ kind: p.kind, phase: p.phase, reason: p.reason, active: !!p.active, label: p.label });
    });
  }, star.id));
  // An open arena: from the map's spawn points (the local player's own spot first), the first way round with three
  // clear spots in a fan 10-14 m off. The live part is filmed from a spectator's pose behind the star (the free camera).
  const spawns = match.mapDef.spawns;
  // Never the local player's own spot (its body would stand in the star's eye in the replay), nor a fan it stands in.
  const others = [...match.players.values()].filter((p) => p !== star && !foes.includes(p) && p.state.alive);
  const clearOf = (from, to) => others.every((p) => {
    const dx = to.x - from.x;
    const dz = to.z - from.z;
    const len = Math.hypot(dx, dz) || 1;
    const px = p.state.x - from.x;
    const pz = p.state.z - from.z;
    const along = (px * dx + pz * dz) / len;
    return Math.hypot(px, pz) > 3 && (along < -1 || along > len + 1 || Math.abs(px * dz - pz * dx) / len > 2);
  });
  const starts = [...spawns.ffa, ...spawns.alpha, ...spawns.bravo].filter((p) => Math.hypot(p.x - me.state.x, p.z - me.state.z) > 6);
  const probe = { state: { x: 0, y: 0, z: 0 } };
  for (const at0 of starts) {
    Object.assign(probe.state, { x: at0.x, y: at0.y, z: at0.z });
    if (!free(match.world, at0.x, at0.y, at0.z)) continue;
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      const spots = [];
      for (const [off, d] of [[-0.42, 12], [0.06, 13.5], [0.46, 10.5]]) {
        const at = spotToward(match, probe, a + off, d, 0.22);
        if (!at || !clearOf(probe.state, at)) break;
        spots.push(at);
      }
      if (spots.length < 3) continue;
      // The spectator: 3.2 m behind and 1 m to the side of the star, a little above its eye.
      const cam = spotToward(match, probe, a + Math.PI + 0.3, 3.2, 0.4);
      if (!cam) continue;
      place(star, { x: at0.x, y: at0.y, z: at0.z });
      star.__arena = { a, cam: { x: cam.x, y: cam.y + 2.05, z: cam.z, yaw: yawFromDir(Math.sin(a) * 12 + at0.x - cam.x, Math.cos(a) * 12 + at0.z - cam.z), pitch: -0.08 } };
      return finishStage(match, star, foes, spots, a);
    }
  }
  return null;
}
function finishStage(match, star, foes, spots, a) {
  {
    foes.forEach((f, i) => place(f, spots[i]));
    for (const f of foes) aimBrain(f, star, { buttons: 0 });
    // The star faces the fan's middle, still: the sweep turns it from there.
    const mid = { state: { x: star.state.x + Math.sin(a) * 10, y: star.state.y, z: star.state.z + Math.cos(a) * 10, crouchT: 0, alive: true } };
    aimBrain(star, mid, { buttons: 0 });
    // The round layer (6.8): the score limit counts the rounds won, so the star's three kills no
    // longer reach it. The limit is put out of the way; the match is ended on the moment itself
    // (followPotm), which is what the scenario means.
    match.settings.scoreLimit = 99;
    return { star, foes, a };
  }
}
/** The live part seen from the arena's spectator pose (the free camera), until Play of the Match's card is up. */
const spectate = (page, pose) => within(STEP_MS, 'setting the spectator camera', () => page.evaluate((p) => window.__unkneel.ctx.game.setFreeCamera(p), pose));

/** Play of the Match: the triple, the match's end on it, the title card, the replay from the star's eyes, the Debrief. */
async function potmStage(m, name, { film = null } = {}) {
  const { page } = m;
  const set = await stagePotm(m);
  if (!set) {
    fail(`${name}: no room for the triple`);
    return null;
  }
  const { star, foes } = set;
  // The star's gun is the harness's choice, not the bots' pool's: a single-pellet rifle, so every shot
  // lands on the foe it was aimed at. A shotgun's pellets can take a foe the star never aimed at, and
  // then the moment's victim is not the foe the staging planned for.
  star.state.weapons[0] = 'kr7';
  star.state.ammo[0] = WEAPONS.kr7.magSize;
  star.state.slot = 0;
  // Only the star fights: the bots out of the staged moment stand still, so the match ends on its
  // triple and not on a kill another bot made (the score limit is three kills away).
  for (const other of m.bots) if (other !== star && !foes.includes(other)) stillBrain(other);
  await spectate(page, star.__arena.cam);
  if (film) await film.run(page, 1.6);
  else await stepBlind(page, 90);
  for (const p of [star, ...foes]) p.state.spawnProt = 0;
  for (const f of foes) f.state.health = 60;
  sweepBrain(star, foes);
  // The moment is the star's three kills, not the three foes lying still: a killed bot respawns, and
  // by the time the third kill lands the first one is back on its feet.
  const kills = star.score.kills;
  return followPotm(m, name, { film, star, victim: foes[2], done: () => star.score.kills - kills >= 3 });
}

/** After the staged moment: its end (`done`), the card, the replay, the Debrief; checked, the beats kept. */
async function followPotm(m, name, { film = null, star, victim, done }) {
  const { page } = m;
  const rec = { name, star: star.id, frames: 0, killedAt: -1, titleAt: -1, firstReplay: -1, lastReplay: -1, postmatch: -1, finaleAt: -1, pixels: null, replayMs: [], linked: 0, unspectated: false, states: [] };
  let t = 0;
  let lastState = '';
  const shots = { title: false, cut: false, mid: false, moment: false, finale: false };
  let probeVt = -Infinity;
  const pixelsOk = (p) => p.body >= 80 && p.off <= 40;
  // 30 s cap (was 20): revive (34) makes the triple slower — each foe is downed before it is
  // finished — and the Debrief follows the outcome moment; the loop still breaks 1.2 s after it.
  for (let i = 0; i < 60 * 30; i++) {
    const f = film ? await film.frame(page) : await step(page);
    t += film ? 2 / 60 : 1 / 60;
    rec.frames++;
    if (rec.killedAt < 0 && done()) {
      rec.killedAt = t;
      star.brain = IDLE_BRAIN;
      // The round layer (6.8): the score limit counts the rounds won, so the star's kills no longer
      // reach it. The moment's team is put on the limit, so the match ends on the score as it did
      // before the round layer - and the outcome is the win the scenario means.
      const side = star.state.team - 1;
      const ahead = Math.max(1, m.match.teamScores[side]);
      m.match.teamScores[side] = ahead;
      m.match.settings.scoreLimit = ahead;
    }
    const r = f.replay;
    if (r && r.kind === 'potm' && r.phase === 'title' && rec.titleAt < 0) rec.titleAt = t;
    // The pick's own verdict (hud.pickedReason: 'potm', or 'incomplete'/'mismatch'/'none'/'missing'): it outlives
    // the finale's hud.reason, so a declined Play of the Match can be named.
    if (r && r.pickedReason && !rec.pickedReason) rec.pickedReason = r.pickedReason;
    // The camera mode and the replay record as the page holds them: while the spectator's free camera is
    // set the rig answers 'free' first (cameraRig.js:126), so the replay's own kind/phase names a card, a
    // replay or the outcome moment - never f.mode alone.
    const state = `mode=${f.mode} replay=${r ? `${r.kind}/${r.phase}/${r.reason || ''}` : '-'}`;
    if (state !== lastState) {
      lastState = state;
      if (rec.states.length < 40) rec.states.push(`${t.toFixed(2)}s ${state}`);
    }
    // The spectator's camera goes once a replay or the outcome moment is up (it would hold them off the
    // screen: 'free' is picked first): under the title card after 0.15 s as before, at the replay's cut or
    // the outcome moment at once (a declined Play of the Match goes straight to the outcome moment).
    if (!rec.unspectated && (
      (r && r.kind === 'potm' && ((r.phase === 'title' && t - rec.titleAt > 0.15) || r.phase === 'cut' || r.phase === 'play')) ||
      (r && r.kind === 'finale') ||
      f.app === 'postmatch'
    )) {
      rec.unspectated = true;
      await spectate(page, null);
    }
    if (r && r.kind === 'potm') {
      if (!film && r.phase === 'title' && !shots.title && t - rec.titleAt > 0.3) {
        shots.title = true;
        await shot(page, `${name}-1-title`);
        rec.card = await within(STEP_MS, 'reading the title card', () => page.evaluate(() => document.querySelector('.hud-kc__card.is-on')?.textContent || ''));
      }
      rec.subject = r.subject;
    }
    // The outcome moment (CONTRACT 7.5): the card over the frozen battlefield, after the Play of the Match.
    // Read from the replay record (kind/phase) too: the free camera masks the rig's 'finale' mode.
    const finale = f.mode === 'finale' || (r && r.kind === 'finale' && r.phase === 'finale');
    if (finale) {
      if (rec.finaleAt < 0) rec.finaleAt = t;
      if (!film && !shots.finale && t - rec.finaleAt > 0.45) {
        shots.finale = true;
        await shot(page, `${name}-5-outcome`);
        const st = await within(STEP_MS, 'reading the outcome moment', () => page.evaluate(() => {
          const r = window.__unkneel.ctx.game.getReplay?.();
          return {
            kind: r?.kind || '', outcome: r?.outcome || '',
            over: document.querySelector('.hud-kc__card.is-over')?.textContent || '',
            on: document.querySelector('.hud-kc__card.is-on')?.textContent || '',
            // The slow-motion beat (7.5): how far the time is bent, and the rate the world runs at.
            slow: r?.slow || 0, rate: r?.scale || 1,
          };
        }));
        rec.outcomeKind = st.kind;
        rec.outcomeMode = st.outcome;
        rec.outcome = st.over || st.on;
        rec.outcomeSlow = st.slow;
        rec.outcomeRate = st.rate;
      }
    }
    if (f.mode === 'replay') {
      if (rec.firstReplay < 0) rec.firstReplay = t;
      rec.lastReplay = t;
      rec.replayMs.push(f.ms);
      if (f.linked > 0) rec.linked += f.linked;
      if (f.app !== 'live') rec.notLive = f.app;
      // Buffers or maps uploaded on a frame the player sees (after the card): a hitch the warm missed.
      if (f.made > 0 && r && r.phase === 'play') (rec.uploads ||= []).push(+(t - rec.firstReplay).toFixed(2));
      if (!rec.worst || f.ms > rec.worst.ms) rec.worst = { at: +(t - rec.firstReplay).toFixed(3), ms: +f.ms.toFixed(1), made: f.slow || null };
      if (!film && !shots.cut && r && r.progress > 0.03) {
        shots.cut = true;
        await shot(page, `${name}-2-cut`);
      }
      if (!film && !shots.mid && r && r.progress > 0.45) {
        shots.mid = true;
        await shot(page, `${name}-3-mid`);
      }
      // Capture the held victim before the HUD fades to black; keep reading the world pixels at the tail.
      const held = !film && r?.phase === 'play' && r.held;
      if (held && !shots.moment) {
        shots.moment = true;
        await shot(page, `${name}-4-moment`);
        // The moment freezes on the game's held victim (getReplay().victimId: the best chain's last
        // takedown). That is not always the star's last kill of the match - when the staging spreads past
        // the chain's span the best chain closes on an earlier takedown and a later kill starts a new one,
        // and aiming at the last kill's body reads the fan's foe separation (about 0.4 rad, 140 px here)
        // as a crosshair error. The kill list is the fallback only.
        const kills = await within(STEP_MS, 'reading the star\'s kills', () => page.evaluate(() => window.__starKills || []));
        const heldId = await within(STEP_MS, 'reading the moment\'s victim', () => page.evaluate(() => window.__unkneel.ctx.game.getReplay?.()?.victimId || 0));
        const victimId = heldId || (kills.length ? kills[kills.length - 1] : victim.id);
        rec.victim = victimId;
        rec.heldVictim = heldId || null;
        // What the page's roster holds of that victim at this frame (a body that is not drawn says which).
        rec.body = await within(STEP_MS, 'reading the victim\'s body', () => page.evaluate((id) => {
          const dev = window.__unkneel.ctx.characters._dev;
          const s = dev.replaySoldier(id);
          return { soldier: !!s, visible: !!(s && s.object.visible), corpses: dev.corpses().length };
        }, victimId));
        rec.words = await within(STEP_MS, 'reading the replay words', () => page.evaluate(() => [...(window.__unkneel.ctx.game.getReplay()?.words || [])]));
      }
      // Latch the moment's pixels once they pass (the held tail runs many frames, each probe two renders
      // and two full-buffer readbacks); while failing, try again at most every 0.5 s vt.
      if (held && r.progress >= 0.98 && (!rec.pixels || (!pixelsOk(rec.pixels) && f.vt - probeVt >= 500))) {
        probeVt = f.vt;
        rec.pixels = await within(SLOW_MS, 'the pixel probe', () => page.evaluate(PIXELS, rec.victim));
      }
    }
    if (f.app === 'postmatch' && rec.postmatch < 0) rec.postmatch = t;
    if (rec.postmatch > 0 && t - rec.postmatch > (film ? 1.6 : 1.2)) {
      if (!film) await shot(page, `${name}-6-debrief`);
      break;
    }
  }
  // The killcam's own replay-state events (hud.reason at each start/end): the picked reason on an
  // accepted Play of the Match ('potm'), and which decline led to the outcome moment or the Debrief.
  rec.replayStates = await within(STEP_MS, 'reading the replay state trail', () => page.evaluate(() => (window.__replayStates || []).slice())).catch(() => []);
  const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
  rec.replayMean = +mean(rec.replayMs).toFixed(2);
  rec.replayMax = +Math.max(0, ...rec.replayMs).toFixed(2);
  delete rec.replayMs;
  console.log(`   ${name}: triple done at ${rec.killedAt.toFixed(2)} s, card at ${rec.titleAt.toFixed(2)} s ("${rec.card || ''}"), replay ${rec.firstReplay.toFixed(2)}..${rec.lastReplay.toFixed(2)} s, outcome at ${(rec.finaleAt || -1).toFixed(2)} s ("${rec.outcome || ''}"), Debrief at ${rec.postmatch.toFixed(2)} s, pixels ${JSON.stringify(rec.pixels)}, replay frame ${rec.replayMean} / ${rec.replayMax} ms (worst ${JSON.stringify(rec.worst)})`);
  console.log(`   ${name}: states ${rec.states.join(' | ') || '-'}`);
  if (rec.replayStates.length) console.log(`   ${name}: replay events ${rec.replayStates.map((s) => `${s.kind}/${s.phase}/${s.reason}${s.active ? '' : '(off)'}`).join(' > ')}`);
  if (rec.finaleAt >= 0 && rec.titleAt < 0) {
    const reasons = [...new Set(rec.replayStates.map((s) => s.reason).filter(Boolean))];
    console.log(`INFO ${name}: Play of the Match declined before the outcome moment: the pick's verdict was "${rec.pickedReason || 'unreported'}" (hud.reason never read "potm"; frame states: ${rec.states.join(' | ') || '-'}; replay event reasons: ${reasons.join(', ') || 'none'})`);
  }
  if (rec.killedAt < 0) {
    fail(`${name}: the moment never finished`);
    return rec;
  }
  if (rec.subject !== undefined && rec.subject !== star.id) fail(`${name}: the replay is ${rec.subject}'s, not the star's (${star.id})`);
  if (rec.titleAt < 0) fail(`${name}: no title card`);
  else if (rec.titleAt - rec.killedAt > 0.7) fail(`${name}: the card ${(rec.titleAt - rec.killedAt).toFixed(2)} s after the last kill`);
  if (rec.card !== undefined && !/play of the match/i.test(rec.card)) fail(`${name}: the card says "${rec.card}"`);
  if (rec.firstReplay < 0) fail(`${name}: no replay`);
  // The probe's record of the replay: what it drew, what came into the world, what linked.
  const episodes = await within(STEP_MS, 'reading the replay probe', () => probeEpisodes(page));
  const episode = episodes[episodes.length - 1] || null;
  for (const line of reportReplay(name, episode)) console.log(line);
  if (rec.linked) fail(`${name}: ${rec.linked} shader program(s) linked on a frame of the replay${replayPrograms(episode).length ? ` (${replayPrograms(episode).join(', ')})` : ''}`);
  if (rec.notLive) fail(`${name}: the app was ${rec.notLive} during the replay`);
  const len = rec.lastReplay - rec.firstReplay;
  if (rec.firstReplay > 0 && (len < 4.5 || len > 7.6)) fail(`${name}: the replay ran ${len.toFixed(2)} s`);
  if (rec.finaleAt < 0) fail(`${name}: no outcome moment (the card over the frozen field)`);
  else if (rec.outcomeKind !== 'finale') fail(`${name}: the outcome moment's record says "${rec.outcomeKind}"`);
  else if (!/victory|defeat|draw/i.test(rec.outcome || '')) fail(`${name}: the card says "${rec.outcome}"`);
  // The slow-motion beat (7.5): the world bends time for the card and runs on after it.
  if (rec.finaleAt >= 0 && !(rec.outcomeRate < 0.99)) fail(`${name}: the world ran at full speed through the outcome moment (${rec.outcomeRate})`);
  if (rec.finaleAt >= 0 && !(rec.outcomeSlow > 0.9)) fail(`${name}: the time barely bent for the card (${rec.outcomeSlow})`);
  if (rec.postmatch < 0) fail(`${name}: never reached the Debrief`);
  else if (rec.postmatch < rec.lastReplay) fail(`${name}: the Debrief came before the replay ended`);
  if (!rec.pixels) fail(`${name}: never reached the moment`);
  else if (rec.pixels.body < 80) fail(`${name}: the last victim's body drew ${rec.pixels.body} px at the moment (${JSON.stringify({ victim: rec.victim, ...(rec.body || {}), why: rec.pixels.why || '' })})`);
  else if (rec.pixels.off > 40) fail(`${name}: the crosshair ${rec.pixels.off} px off the last victim`);
  return rec;
}

/** Diagnostics: the cost of the local player's own first shot (the first-person shot path, cold). */
async function firstShot(m) {
  const { page, me } = m;
  await untilAlive(page, me);
  await within(STEP_MS, 'the first shot\'s trigger', () => page.evaluate(() => window.__unkneel.ctx.input.setOverride(() => ({ buttons: 128, dx: 0, dy: 0, slot: 0 }))));
  let worst = { ms: 0 };
  for (let i = 0; i < 40; i++) {
    if (i === 3) await within(STEP_MS, 'releasing the first shot\'s trigger', () => page.evaluate(() => window.__unkneel.ctx.input.setOverride(() => ({ buttons: 0, dx: 0, dy: 0, slot: 0 }))));
    const f = await step(page);
    if (f.ms > worst.ms) worst = { ms: +f.ms.toFixed(1), at: i, made: f.slow || null };
  }
  console.log(`   firstshot: the local player's first shot, worst frame ${JSON.stringify(worst)}`);
  return { name: 'firstshot', worst };
}

/**
 * The props that burn (CONTRACT 6.4b): a car is shot until it goes up, in the real game - the blast, the
 * smoke, and the hollow wreck (a bullet goes through it, a player does not) - and the picture is looked at.
 * @param {any} m the open match @param {string} name
 */
async function propBlast(m, name) {
  const { page, match } = m;
  const { PROPS, propWorldBoxes, yawToQuarter } = await imp('shared/props.js');
  const rec = { name, prop: -1, type: '', frames: 0, by: 0, hollow: null, voices: [] };
  // A bot with a life: they spawn after the pre-round.
  let shooter = null;
  for (let i = 0; i < 600 && !shooter; i++) {
    shooter = m.bots.find((b) => b.state.alive) || null;
    if (!shooter) await step(page);
  }
  if (!shooter) {
    fail(`${name}: no bot to shoot with`);
    return null;
  }
  // A car on this map: the sedan, the pickup or the truck, whichever this variant of the map parks.
  const cars = [];
  match.mapDef.props.forEach((p, i) => {
    if (p.type === 'sedan' || p.type === 'pickup' || p.type === 'cargo_truck') cars.push({ p, i });
  });
  let target = null;
  for (const car of cars) {
    const def = PROPS[car.p.type];
    const boxes = propWorldBoxes(def, car.p.x, car.p.y, car.p.z, yawToQuarter(car.p.yaw) || 0);
    // The body, not a wheel: the biggest box of the car.
    let big = null;
    for (const b of boxes) {
      const vol = (b.max[0] - b.min[0]) * (b.max[1] - b.min[1]) * (b.max[2] - b.min[2]);
      if (!big || vol > big.vol) big = { b, vol };
    }
    if (!big) continue;
    const c = {
      x: (big.b.min[0] + big.b.max[0]) / 2,
      y: (big.b.min[1] + big.b.max[1]) / 2,
      z: (big.b.min[2] + big.b.max[2]) / 2,
    };
    // A place to stand with a clear line at it: out from the car's middle, each of the four ways. The
    // aim point is 5 cm inside the near face (the shot has to reach the metal), and the line of sight is
    // checked to a point 30 cm short of that face (a ray that ends inside the car is blocked by the car).
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      for (const dist of [9, 11, 7, 13]) {
        const sx = c.x + dx * dist;
        const sz = c.z + dz * dist;
        const sy = groundAt(match.world, sx, car.p.y, sz);
        if (!free(match.world, sx, sy, sz)) continue;
        const t = faceDist(big.b, c, dx, dz);
        const aim = { x: c.x + dx * (t - 0.05), y: c.y, z: c.z + dz * (t - 0.05) };
        const lx = c.x + dx * (t + 0.3);
        const lz = c.z + dz * (t + 0.3);
        if (!match.world.lineOfSight(sx, sy + 1.62, sz, lx, c.y, lz, RAY.ALL)) continue;
        target = { i: car.i, p: car.p, c, aim, sx, sy, sz, def };
        break;
      }
      if (target) break;
    }
    if (target) break;
  }
  if (!target) {
    fail(`${name}: no car with a clear line on this map`);
    return null;
  }
  rec.prop = target.i;
  rec.type = target.p.type;
  // Only the shooter fights: the other bots stand still, so nobody else disturbs the moment.
  for (const other of m.bots) if (other !== shooter) stillBrain(other);
  // The local player is out of the picture: alive (a death card over the blast is no picture of the blast),
  // and far from the car (the blast cannot reach it).
  const me = m.me;
  if (me && !me.state.alive) await untilAlive(page, me);
  if (me) {
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const ax = target.c.x + dx * 26;
      const az = target.c.z + dz * 26;
      const ay = groundAt(match.world, ax, target.c.y, az);
      if (!free(match.world, ax, ay, az)) continue;
      place(me, { x: ax, y: ay, z: az });
      break;
    }
  }
  // The shooter: a single-pellet gun, in the open, with a clear line at the car.
  place(shooter, { x: target.sx, y: target.sy, z: target.sz });
  shooter.state.weapons[0] = 'kr7';
  shooter.state.ammo[0] = WEAPONS.kr7.magSize;
  shooter.state.slot = 0;
  shooter.state.spawnProt = 0;
  // The camera on the shootor's side of the car: the one side with a clear line to it (the harness proved
  // it), a step back from the car's near face, so the car and the blast are in the open.
  const f = 0.45;
  const cam = { x: target.c.x + (target.sx - target.c.x) * f, y: target.c.y + 1.7, z: target.c.z + (target.sz - target.c.z) * f };
  await spectate(page, {
    ...cam,
    yaw: yawFromDir(target.c.x - cam.x, target.c.z - cam.z),
    pitch: pitchFromDir(target.c.x - cam.x, target.c.y - cam.y, target.c.z - cam.z),
  });
  // The bot fires at the car until it goes up; the event is what says so.
  let blown = null;
  const trigger = pressTrigger();
  const point = target.aim;
  shooter.brain = {
    think() {
      const s = shooter.state;
      const ey = s.y + eyeHeight(s.crouchT);
      return {
        buttons: trigger(s, BUTTON.FIRE, BUTTON.FIRE),
        yaw: yawFromDir(point.x - s.x, point.z - s.z),
        pitch: pitchFromDir(point.x - s.x, point.y - ey, point.z - s.z),
        slot: s.slot,
      };
    },
    onEvent(ev) {
      if (ev.type === 'propblown' && ev.prop === target.i) blown = ev;
    },
    dispose() {},
  };
  const limit = 60 * 15;
  while (!blown && rec.frames < limit) {
    await step(page);
    rec.frames++;
  }
  if (!blown) {
    fail(`${name}: the ${target.p.type} did not go up in ${(rec.frames / 60).toFixed(1)} s`);
    return null;
  }
  rec.by = blown.by;
  // The picture: the blast, and the smoke that stays.
  await step(page, 2);
  await shot(page, `${name}-1-blast`);
  await step(page, 24);
  await shot(page, `${name}-2-smoke`);
  // The server burnt it.
  if (!match.destroyedProps.has(target.i)) fail(`${name}: the server did not mark the ${target.p.type} as burnt`);
  else console.log(`   ${name}: the ${target.p.type} went up after ${rec.frames} frames (${(rec.frames / 60).toFixed(1)} s), credit ${blown.by}`);
  // The client hollowed its own world: a bullet goes through the wreck, a player does not.
  const hollow = await within(STEP_MS, 'reading the hollowed wreck', () => page.evaluate((c) => {
    const w = window.__unkneel.ctx.world;
    if (!w) return { error: 'no world' };
    const box = (x, y, z) => [x - 0.15, y - 0.15, z - 0.15, x + 0.15, y + 0.15, z + 0.15];
    return {
      shot: w.overlapBox(...box(c.x, c.y, c.z), 132),
      player: w.overlapBox(...box(c.x, c.y, c.z), 2),
    };
  }, target.c));
  rec.hollow = hollow;
  if (hollow.error) fail(`${name}: the client has no world (${hollow.error})`);
  else if (hollow.shot) fail(`${name}: the wreck still stops a bullet in the client`);
  else if (!hollow.player) fail(`${name}: the wreck is not cover any more`);
  else console.log(`   ${name}: the wreck is hollow in the client (a bullet goes through, a player does not)`);
  // The sound: the recorded blast, in the real graph.
  const voices = await within(STEP_MS, 'reading the audio voices', () => page.evaluate(() => (window.__unkneel.ctx.debug.exec('audio.voices') || []).map((v) => v.id)));
  rec.voices = voices;
  if (voices.includes('explosion:frag')) console.log(`   ${name}: the blast was heard (explosion:frag)`);
  else console.log(`   INFO ${name}: the audio engine is asleep in this run (no gesture): ${JSON.stringify(voices)}`);
  return rec;
}
/** The program count before and after a killcam (no shader made mid-match). */
const programs = (page) => within(STEP_MS, 'reading the program list', () => page.evaluate(() => (window.__unkneel.ctx.engine.renderer.info.programs || []).map((p) => `${p.name}:${p.id}`)));
const costs = (page) => within(STEP_MS, 'reading the frame costs', () => page.evaluate(() => {
  const by = {};
  for (const [mode, ms] of window.__costs) (by[mode] ||= []).push(ms);
  const out = {};
  for (const [mode, list] of Object.entries(by)) {
    list.sort((a, b) => a - b);
    out[mode] = { n: list.length, mean: +(list.reduce((a, b) => a + b, 0) / list.length).toFixed(2), p95: +list[Math.floor(list.length * 0.95)].toFixed(2), max: +list[list.length - 1].toFixed(2) };
  }
  out.worst = window.__worst;
  return out;
}));

const want = (name) => !ONLY || ONLY.has(name);
try {
  const accounts = await within(STEP_MS, 'opening the accounts store', () => createAccountsFromEnv({ env: { DATA_DIR: dataDir }, dataDir }));
  server = await within(BOOT_MS, 'booting the tool server', () => bootToolServer({ port: PORT, distDir: DIST, accounts }));
  // The room manager's own dice, seeded (--seed): the room code, the bot names and the match's seed
  // (room.js) come from it, so the same seed stages the same match every run. That is what makes the
  // frame-cost comparison an A/B: two builds draw the same clip, so a difference in the cost is the
  // build's, not the match's (before this, a run that happened to stage a longer clip cost more per
  // frame and failed the check for no reason).
  if (SEED) server.rooms.random = mulberry32(SEED);
  browser = await within(BOOT_MS, 'launching the browser', () => chromium.launch({
    executablePath: chromePath(),
    headless: !HEADED,
    args: [...(HEADED ? [] : ['--headless=new']), ...glArgs(), '--mute-audio', '--ignore-gpu-blocklist', `--window-size=${VIEW.width + 16},${VIEW.height + 120}`,
      '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling'],
  }));
  if (VIDEO && ONLY && ONLY.has('potm')) {
    await recordPotmVideo();
  } else if (VIDEO) {
    await recordVideo();
  } else {
    if (['gun', 'headshot', 'knife', 'frag', 'ads', 'skip', 'board', 'scoped', 'fall', 'left'].some(want)) {
      console.log(`Classic at ${QUALITY}`);
      const m = await openMatch();
      await untilAlive(m.page, m.me);
      const before = await programs(m.page);
      if (want('firstshot')) report.push(await firstShot(m));
      if (want('gun')) report.push(await gunDeath(m, `gun-${QUALITY}`));
      if (want('headshot')) report.push(await gunDeath(m, `headshot-${QUALITY}`, { zone: 'head', health: 30 }));
      if (want('knife')) report.push(await gunDeath(m, `knife-${QUALITY}`, { dist: 1.3, health: 40, slot: KNIFE_SLOT, maxOff: 120 }));
      if (want('frag')) report.push(await fragDeath(m, `frag-${QUALITY}`));
      if (want('ads')) report.push(await gunDeath(m, `ads-${QUALITY}`, { buttons: BUTTON.FIRE | BUTTON.ADS }));
      if (want('skip')) report.push(await gunDeath(m, `skip-${QUALITY}`, { key: 'Space' }));
      if (want('board')) report.push(await gunDeath(m, `board-${QUALITY}`, { key: 'KeyL' }));
      if (want('scoped')) report.push(await gunDeath(m, `scoped-${QUALITY}`, { dist: 16, health: 40, weapon: 'longbow', buttons: BUTTON.FIRE | BUTTON.ADS }));
      if (want('left')) report.push(await gunDeath(m, `left-${QUALITY}`, { leave: true }));
      if (want('fall')) report.push(await fallDeath(m, `fall-${QUALITY}`));
      const after = await programs(m.page);
      const c = await costs(m.page);
      const made = after.filter((p) => !before.includes(p));
      console.log(`   programs ${before.length} -> ${after.length}${made.length ? ` (new: ${made.join(', ')})` : ''}; frame cost by camera mode ${JSON.stringify(c)}`);
      // The killer's gun may link through the engine's program queue in the death's beat (engine.precompile, the
      // rule): a program linked on a replay frame is the failure (followDeath), these are listed for the record.
      // Frame costs say something only on a real GPU (the owner's HD 4000): in software WebGL (CI) they are reported, never failed.
      // The control: the frames the SPECTATOR camera drew in the same fight (the same world, the same bots, the
      // same moment), not the local player's first-person frames - fifty frames of one player standing still, which
      // a clip with more in it outruns for reasons that are the clip's, not the replay's.
      const control = c.free && c.free.n > 30 ? c.free : c.first;
      if (c.replay && control && c.replay.mean > control.mean * 1.1 + 0.5) {
        if (SOFTWARE) console.log(`INFO replay frames ${c.replay.mean} ms against ${control.mean} ms in the same fight (software WebGL: timing reported only)`);
        else fail(`replay frames ${c.replay.mean} ms against ${control.mean} ms in the same fight`);
      }
      report.push({ name: `tdm-${QUALITY}`, programs: [before.length, after.length], made, costs: c });
      await closeContext(m.context);
    }
    if (want('props')) {
      console.log(`The props that burn at ${QUALITY}`);
      const m = await openMatch();
      report.push(await propBlast(m, `props-${QUALITY}`));
      await closeContext(m.context);
    }
    if (want('potm')) {
      console.log(`Play of the Match at ${QUALITY}`);
      const m = await openMatch({ bots: 5 });
      const before = await programs(m.page);
      report.push(await potmStage(m, `potm-${QUALITY}`));
      const after = await programs(m.page);
      const c = await costs(m.page);
      const made = after.filter((x) => !before.includes(x));
      console.log(`   programs ${before.length} -> ${after.length}${made.length ? ` (new: ${made.join(', ')})` : ''}; frame cost by camera mode ${JSON.stringify(c)}`);
      // The control: the frames the SPECTATOR camera drew in the same staged fight (the same world, the same
      // bots, the same moment), not the local player's fifty first-person frames of one player standing still - a
      // clip with more in it outruns those, for reasons that are the clip's, not the replay's. The margin is the
      // contract's.
      const control = c.free && c.free.n > 30 ? c.free : c.first;
      if (c.replay && control && c.replay.mean > control.mean * 1.1 + 0.5) {
        if (SOFTWARE) console.log(`INFO replay frames ${c.replay.mean} ms against ${control.mean} ms in the same fight (software WebGL: timing reported only)`);
        else fail(`potm: replay frames ${c.replay.mean} ms against ${control.mean} ms in the same fight`);
      }
      report.push({ name: `potm-${QUALITY}-costs`, programs: [before.length, after.length], made, costs: c });
      await closeContext(m.context);
    }
  }
} catch (err) {
  console.log('ERROR', err.stack || err.message);
  failures++;
} finally {
  writeFileSync(join(SHOTS, `report-${QUALITY}${VIDEO ? '-video' : ''}.json`), JSON.stringify(report, null, 1));
  clearInterval(holdTimer);
  // A software browser can hang on close (a wedged renderer process) and so can a wedged server's sockets: the
  // verdict is already written, so both closes are bounded and the exit follows rather than the job's timeout.
  if (browser) await Promise.race([browser.close().catch((err) => console.log(`INFO browser close: ${String(err.message || err).split('\n')[0]}`)), sleep(CLOSE_MS)]);
  stepped = false;
  if (server) await Promise.race([Promise.resolve(server.close?.()).catch((err) => console.log(`INFO server close: ${String(err.message || err).split('\n')[0]}`)), sleep(CLOSE_MS)]);
  try { rmSync(dataDir, { recursive: true, force: true }); } catch (err) { console.log(`INFO dataDir cleanup: ${String(err.message || err).split('\n')[0]}`); }
}
console.log(failures ? `killcam-check: ${failures} failure(s)` : 'killcam-check: all good\nPASS');
process.exit(failures ? 1 : 0);

/** The owner's clip: a headshot killcam and a knife one, each with the moments before it, at 30 fps. */
async function recordVideo() {
  const frames = join(SHOTS, 'video-frames');
  rmSync(frames, { recursive: true, force: true });
  mkdirSync(frames, { recursive: true });
  let n = 0;
  const grab = async (page) => {
    await page.screenshot({ path: join(frames, `f${String(n++).padStart(5, '0')}.jpg`), type: 'jpeg', quality: 92, timeout: SHOT_MS });
  };
  // A clip runs on every other frame of the 60 fps timeline: step 2, grab 1.
  const film = async (page, seconds, each) => {
    for (let i = 0; i < seconds * 30; i++) {
      const f = await step(page, 2);
      await grab(page);
      if (each && each(f)) break;
    }
  };
  const look = (page, dx) => within(STEP_MS, 'steering the clip\'s look', () => page.evaluate((d) => window.__unkneel.ctx.input.setOverride(() => ({ buttons: 0, dx: d, dy: 0, slot: 0 })), dx));
  for (const kind of ['head', 'knife']) {
    const m = await openMatch();
    const { page, me, bots, match } = m;
    await untilAlive(page, me);
    const enemies = bots.filter((b) => b.state.team !== me.state.team);
    const killer = enemies[0];
    const at = spotNear(match, me, kind === 'knife' ? 1.4 : 12, killer);
    if (!at) return fail(`video-${kind}: no place to stage the shot`);
    place(killer, at);
    // The gun the clip is shot with (the knife needs none): a weapon of known damage and spread.
    if (kind !== 'knife') readyGun(killer.state, STAGE_WEAPON);
    // The sights come up in the settle (the knife has none), so the round is an aimed one.
    aimBrain(killer, me, { buttons: BUTTON.ADS, slot: kind === 'knife' ? KNIFE_SLOT : 0 });
    await stepBlind(page, 120);
    // A few seconds of the life before it: the player looks round, slowly.
    await look(page, 1.4);
    await film(page, 2.2);
    await look(page, -0.8);
    await film(page, 1.4);
    await look(page, 0);
    me.state.spawnProt = 0;
    killer.state.spawnProt = 0;
    if (kind === 'knife') {
      me.state.health = 40;
      aimBrain(killer, me, { slot: KNIFE_SLOT });
      await film(page, 4, (f) => f.dead);
    } else {
      me.state.health = 55;
      aimBrain(killer, me, { buttons: BUTTON.FIRE | BUTTON.ADS, zone: 'head' });
      await film(page, 4, (f) => f.dead);
    }
    killer.brain = IDLE_BRAIN;
    // The death, the beat, the killcam, back, the respawn and a second of the new life.
    let respawned = -1;
    await film(page, 6, (f) => {
      if (!f.dead && respawned < 0) respawned = 0;
      if (respawned >= 0) respawned++;
      return respawned > 60;
    });
    await closeContext(m.context);
  }
  const out = resolve(VIDEO);
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-framerate', '30', '-i', join(frames, 'f%05d.jpg'), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18', '-movflags', '+faststart', out]);
  console.log(`video: ${n} frames (${(n / 30).toFixed(1)} s) -> ${out}`);
  report.push({ name: 'video', frames: n, seconds: +(n / 30).toFixed(1), out });
}

/**
 * The owner's clip of Play of the Match: the triple from the local player's eyes (its teammate's), the match's end on
 * it, the title card, the replay, the Debrief; 30 fps, and its sound the page's own (AUDIO_CAPTURE), cut to the frames.
 */
async function recordPotmVideo() {
  const frames = join(SHOTS, 'potm-frames');
  rmSync(frames, { recursive: true, force: true });
  mkdirSync(frames, { recursive: true });
  let n = 0;
  const m = await openMatch({ bots: 5, audio: AUDIO });
  const { page } = m;
  const grab = async () => {
    await page.screenshot({ path: join(frames, `f${String(n++).padStart(5, '0')}.jpg`), type: 'jpeg', quality: 92, timeout: SHOT_MS });
  };
  let started = false;
  const heard = new Set();
  const film = {
    async frame(pg) {
      if (!started) {
        started = true;
        if (AUDIO) {
          try {
            await within(STEP_MS, 'starting the clip\'s sound', () => pg.evaluate((dt) => window.__audioStart(dt), DT / 1000));
            audioOn = true;
          } catch (err) {
            console.log(`INFO the clip's sound did not start (${String(err.message || err).split('\n')[0]}): the video alone`);
          }
        }
      }
      const f = await step(pg, 2);
      await grab();
      // Which sounds play (the engine's voices), to say which are recorded files and which the bank's recipes.
      if (AUDIO) for (const id of await within(STEP_MS, 'reading the audio voices', () => pg.evaluate(() => (window.__unkneel.ctx.debug.exec('audio.voices') || []).map((v) => v.id)))) heard.add(id);
      return f;
    },
    async run(pg, seconds) {
      for (let i = 0; i < seconds * 30; i++) await film.frame(pg);
    },
  };
  const rec = await potmStage(m, `potm-video-${QUALITY}`, { film });
  report.push(rec);
  const out = resolve(VIDEO);
  const args = ['-loglevel', 'error', '-y', '-framerate', '30', '-i', join(frames, 'f%05d.jpg')];
  if (AUDIO && audioOn) {
    // Video frame k shows the world after its two steps: the sound of those steps belongs to it, a frame earlier.
    const wav = await within(STEP_MS, 'rendering the clip\'s sound', () => page.evaluate(([a, b]) => window.__audioFinish(a, b), [1 / 30, (n + 1) / 30]));
    audioOn = false;
    const wavPath = flag(process.argv, 'audio', join(SHOTS, 'potm-audio.wav'));
    writeFileSync(wavPath, Buffer.from(wav.b64, 'base64'));
    console.log(`audio: ${wav.played} sounds started, peak ${wav.peak.toFixed(3)} -> ${wavPath}`);
    report.push({ name: 'audio', played: wav.played, peak: wav.peak, out: wavPath });
    if (!(wav.peak > 0.01)) fail('the clip\'s sound is silent');
    const { SAMPLE_FILES } = await imp('client/src/audio/sampleFiles.js');
    const ids = [...heard].filter(Boolean).sort();
    const recorded = ids.filter((id) => SAMPLE_FILES[id]);
    const recipes = ids.filter((id) => !SAMPLE_FILES[id]);
    console.log(`audio: recorded files ${recorded.join(', ') || '-'}; the bank's recipes ${recipes.join(', ') || '-'}`);
    report.push({ name: 'audio-ids', recorded, recipes });
    args.push('-i', wavPath, '-c:a', 'aac', '-b:a', '192k', '-shortest');
  }
  args.push('-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18', '-movflags', '+faststart', out);
  execFileSync('ffmpeg', args);
  console.log(`video: ${n} frames (${(n / 30).toFixed(1)} s) -> ${out}`);
  report.push({ name: 'video', frames: n, seconds: +(n / 30).toFixed(1), out });
  await closeContext(m.context);
}
