// ctx.audio (CONTRACT 9.11): the Web Audio engine. Every sound is a recording, fetched and decoded
// from client/public/audio/ (samples.js), or silence: until its files land, or for good when an id has
// none. The game holds no recipe (synth/ is for the tests, the tools and the dev pages, which hand
// them in as `recipes`; then a sound without files is rendered).
// All of it is mixed through buses into a compressor and
// a limiter (graph.js), placed with HRTF panners, distance attenuation, air
// absorption and occlusion (player.js, mix.js), and driven by the event bus
// (wiring.js). The context is created suspended and starts on the first user
// gesture. While muted the context is suspended and nothing is queued or
// left sounding, so nothing stale can play when sound comes back.

import { EV } from '../../../shared/events.js';
import { BUSES, busVolume, masterVolume } from './mix.js';
import { SOUND_INDEX } from './soundIndex.js';
import { createBank } from './bank.js';
import { createGraph } from './graph.js';
import { createMusicFiles } from './musicFiles.js';
import { SAMPLE_FILES } from './sampleFiles.js';
import { createSamples, gunSampleIds, sampleOrder, mapSampleIds, matchFoleyIds } from './samples.js';
import { createPlayer } from './player.js';
import { createScene } from './scene.js';
import { createVitals } from './vitals.js';
import { createWiring } from './wiring.js';
import { takeAudioContext } from '../core/audioContext.js';

export const UI_IDS = new Set(['hover', 'click', 'back', 'confirm', 'error', 'toggle', 'tick', 'xp', 'levelup', 'unlock', 'complete']);
/**
 * Recorded or silent (the owner, 2026-11-30: silence beats synth): UI sounds with no recorded file yet. Their
 * recipes never play: each is heard once its files are in SAMPLE_FILES and installed (`sampled`, a one-line
 * manifest change), and nothing until then, nor if its files cannot be had.
 */
export const RECORDED_OR_SILENT = new Set(['ui:xp', 'ui:unlock', 'ui:complete']);
const VOLUME_KEYS = ['volMaster', 'volEffects', 'volAmbience', 'volMusic', 'volUi', 'muted'];
const NO_OPTS = Object.freeze({});
/** The recorded sounds start loading after this long on the menu without a gesture. */
const MENU_IDLE_MS = 3000;
/** The one player-facing word when recorded files could not be had (an id whose retries are exhausted is silent for good). */
export const LOAD_FAILED_TEXT = "Some sounds couldn't load — they will be silent this session.";

/**
 * @param {{fetchImpl?: (url: string, init?: any) => Promise<any>, canPlayType?: (type: string) => string, timeoutMs?: number, criticalMs?: number, retryMs?: number, idleMs?: number, table?: Record<string, any>, recipes?: any[]|null}} [opts]
 *   for tests and tools: how recorded files are fetched and which formats play (in a browser: fetch
 *   and an audio element), the loader's patience per request and failed-id retry delay (samples.js), the menu idle time before
 *   loading starts, the table of files, and `recipes` (synth/recipes.js recipes()): where no file can
 *   be fetched (no document, no fetchImpl) the recipes are rendered instead; without them, silence
 */
export function createAudio(opts = {}) {
  /** @type {any} */
  let ctx = null;
  /** @type {AudioContext|null} */
  let ac = null;
  /** @type {ReturnType<typeof createGraph>|null} */
  let graph = null;
  /** @type {ReturnType<typeof createBank>|null} */
  let bank = null;
  /** @type {ReturnType<typeof createPlayer>|null} */
  let player = null;
  /** @type {ReturnType<typeof createScene>|null} */
  let scene = null;
  /** @type {ReturnType<typeof createVitals>|null} */
  let vitals = null;
  /** @type {ReturnType<typeof createWiring>|null} */
  let wiring = null;
  let zombieAudio = null;
  let disposedFlag = false;
  /** @type {ReturnType<typeof createMusicFiles>|null} drop-in music files (browser only) */
  let music = null;
  /** The reactive in-match music (9.11): a chunk, loaded only when the manifest lists a reactive slot or the dev hook asks. @type {any} */
  let reactive = null;
  /** @type {Promise<any>|null} */
  let reactiveLoad = null;
  let reactiveWanted = false;
  /** @type {ReturnType<typeof createSamples>|null} recorded sounds (browser only) */
  let samples = null;
  /** @type {string[]|null} */
  let idCache = null;
  const offs = [];
  const settings = { volMaster: 0.8, volEffects: 1, volAmbience: 0.7, volMusic: 0.35, volUi: 0.8, muted: false };
  let unlocked = false;
  let transientMuted = false;
  let hidden = false;
  let suspendTimer = 0;
  let lastHoverAt = 0;
  let clock = 0; // seconds, for rate limits
  /** The world's time factor (the slow-motion beat, 7.5): the sounds bend with the picture. */
  let timeScaleTarget = 1;
  let timeScaleNow = 1;
  let resumeAskedAt = -1e9; // wall-clock ms of the last resume() request
  let idleTimer = 0;
  /** The recorded files have started loading (a gesture, or the menu went idle). */
  let loadingStarted = false;
  /** The failed-load toast (LOAD_FAILED_TEXT) has been shown this session; and whether one is held back. */
  let loadFailureNoticed = false;
  let loadFailurePending = false;
  const table = opts.table || SAMPLE_FILES;

  const wallMs = () => (typeof performance !== 'undefined' ? performance.now() : 0);
  /**
   * Sound is wanted and the context is turning (or was asked to a moment ago:
   * the click that unlocks audio must still be heard). A context the browser
   * holds suspended has a frozen clock; anything started on it would all
   * play at once when it is let go, so nothing is.
   */
  const isRunning = () => unlocked && !settings.muted && !!ac && (ac.state === 'running' || (ac.state !== 'closed' && wallMs() - resumeAskedAt < 1000));
  const report = (err) => {
    ctx?.debug?.reportError?.('audio', err);
    // A failed id reports before its state lands failed; the microtask runs after it (samples.js fetchId).
    queueMicrotask(() => maybeNoticeLoadFailure());
  };

  /**
   * One player-facing toast when recorded files could not be had for good, at a load's settle (or a
   * failed id's report, which also covers the loader's own retries): once a session, never per id,
   * never debug-gated, and held back while a match is loading or live (flushed by the APP_STATE
   * handler when it leaves). Only a final failure counts: while any failed id still has a retry
   * pending (`stats().retrying > 0`, samples.js) it may yet recover, so the check waits. It is
   * re-run at every loader settle (onSettle, success or failure — including timer retries no
   * caller wrapped), at a failed id's report, and at a load()'s settle: settle is the one point
   * where the failed/retrying counts change, so a recovery behind a final failure is never lost.
   * @param {boolean} [force] the caller is an APP_STATE leaving loading/live, so the hold is over
   */
  function maybeNoticeLoadFailure(force = false) {
    if (loadFailureNoticed || !samples) return;
    const s = samples.stats();
    if (!(s.failed > 0)) {
      // Defensive: unreachable today (an exhausted id is never re-asked, so a final failure cannot
      // recover), but keeps a flush honest if the loader ever re-asks exhausted ids.
      loadFailurePending = false;
      return;
    }
    if (s.retrying > 0) return;
    const state = ctx?.app?.getState?.();
    if (!force && (state === 'live' || state === 'loading')) {
      loadFailurePending = true;
      return;
    }
    loadFailureNoticed = true;
    loadFailurePending = false;
    ctx?.events?.emit?.(EV.TOAST, { text: LOAD_FAILED_TEXT, kind: 'warn', ms: 6000 });
  }
  /** A samples.load() settle is the natural point to look at the failed count. */
  const settled = (load) => load?.then(() => maybeNoticeLoadFailure(), () => maybeNoticeLoadFailure());

  function readSettings() {
    const s = ctx?.settings;
    if (!s || typeof s.get !== 'function') return;
    for (const k of VOLUME_KEYS) {
      const v = s.get(k);
      if (v !== undefined && v !== null) settings[k] = v;
    }
  }

  function applyVolumes() {
    if (!graph) return;
    graph.setMaster(transientMuted ? 0 : masterVolume(settings, hidden), hidden ? 0.3 : 0.08);
    for (const bus of BUSES) graph.setBus(bus, busVolume(bus, settings));
    graph.setBus('body', busVolume('weapons', settings));
  }

  /**
   * The slow-motion beat (CONTRACT 7.5): the world's own sounds run at the world's own speed - the
   * beds, the room tone and the props on their strips, the drop-in track and the reactive music on
   * their elements - so the wind and the music bend down in pitch with the picture and come back with
   * it. The strips glide (the graph smooths them); the elements are stepped, so they follow a short
   * ramp instead of a jump.
   */
  function applyTimeScale(dt) {
    const slow = ctx.game?.getSlowMo?.() || null;
    const want = slow && Number.isFinite(slow.rate) ? slow.rate : 1;
    if (Math.abs(want - timeScaleTarget) > 0.004) {
      timeScaleTarget = want;
      graph?.setWorldRate?.(want, 0.12);
    }
    const d = timeScaleTarget - timeScaleNow;
    if (Math.abs(d) > 0.001) {
      timeScaleNow += d * Math.min(1, Math.max(0, dt) * 10);
      music?.setRate?.(timeScaleNow);
      reactive?.setRate?.(timeScaleNow);
    }
  }

  /**
   * Is Home (or a lobby) what the page shows now or next? Not during a match, nor through CrazyGames' boot, whose
   * launch goes from the boot straight into a match (its Home is under the splash, CONTRACT 7.1).
   */
  function homeAhead() {
    const state = ctx?.app?.getState?.();
    if (state === 'boot') return ctx?.portal?.name !== 'crazygames';
    return state === 'menu' || state === 'lobby' || state === undefined;
  }

  /** Bring the context in line with "unlocked and not muted". */
  function syncRunState() {
    if (!ac || ac.state === 'closed') return;
    clearTimeout(suspendTimer);
    const wanted = unlocked && !settings.muted;
    // the bank renders from the first gesture on, muted or not; on the main thread only when sound is wanted.
    // The menu theme early only when Home is to be heard (coldstart: not CrazyGames' launch, nor in a match).
    if (unlocked) bank.warm(wanted, { menuLast: !homeAhead() });
    if (wanted) {
      if (ac.state !== 'running') {
        resumeAskedAt = wallMs();
        // A refused resume (the browser's autoplay rule) must not leave `unlocked` latched:
        // cleared here, the next gesture asks again (askAgain / a fresh FIRST_GESTURE unlock).
        ac.resume().catch(() => {
          if (ac && ac.state !== 'running' && ac.state !== 'closed') unlocked = false;
        });
      }
      if (music) music.start();
      scene.refresh();
    } else {
      // Muted: forget what is queued and fade what is sounding now, so that
      // nothing is left to finish (or to start) when sound comes back.
      player.stopAll(0.05);
      if (music) music.stop(0.05);
      // The reactive tracks stop streaming too; the scene's refresh hands the match back to them with the sound.
      if (reactive) reactive.setActive(false, 0.05);
      if (ac.state === 'running') {
        // let the fades finish, then stop pulling audio frames at all
        suspendTimer = setTimeout(() => {
          if (ac && (!unlocked || settings.muted) && ac.state === 'running') ac.suspend().catch(() => {});
        }, 400);
      }
    }
  }

  function unlock() {
    if (unlocked) return;
    unlocked = true;
    syncRunState();
    applyVolumes();
    loadAll();
  }

  /** The weapons of the loadout in use (primary, secondary). */
  function loadoutWeapons() {
    const l = ctx.game?.getLoadout?.();
    return l ? [l.primary, l.secondary].filter(Boolean) : [];
  }

  /** Every recorded sound, from the first gesture or a few idle seconds on the menu: the loadout's guns first, the loaded map's place last. */
  function loadAll() {
    clearTimeout(idleTimer);
    if (!samples) return;
    loadingStarted = true;
    settled(samples.load(sampleOrder(loadoutWeapons(), table)));
    loadMap();
  }

  /** The sounds of the loaded map's place (its beds, emitters and far one-shots), once loading has begun. */
  function loadMap() {
    if (samples && loadingStarted && scene) settled(samples.load(mapSampleIds(scene.wantedIds(), table)));
  }

  /** A match is loading. */
  let matchLoading = false;
  /**
   * A match is loading (its world not known yet: `mapDef` null). What it needs first goes ahead of
   * everything waiting (urgent: the hold on the rest of the foley does not keep it back), in this
   * order: the loadout's own shots, the hit feedback and the map's footsteps (critical: each holds its
   * place longer, samples.js CRITICAL_TIMEOUT_MS), the other guns' shots, then the rest of the match's
   * foley (samples.js matchFoleyIds: landings, spawn, movement, the handling). Every sound is its
   * recording or silence, so none of these may wait behind the menu's.
   */
  function loadMatch(mapDef) {
    if (!samples) return;
    const weapons = loadoutWeapons();
    const guns = gunSampleIds(weapons, table);
    const own = weapons.map((w) => `shot:${w}`).filter((id) => guns.includes(id));
    const hits = Object.keys(table).filter((id) => id.startsWith('hit:'));
    const foley = mapDef ? matchFoleyIds(mapDef, weapons, table) : [];
    const steps = foley.filter((id) => id.startsWith('step:'));
    // urgent ids go ahead of everything waiting: asked for last to first
    settled(samples.load(foley.filter((id) => !steps.includes(id)), { urgent: true }));
    settled(samples.load(guns.filter((id) => !own.includes(id)), { urgent: true }));
    settled(samples.load([...own, ...hits, ...steps], { urgent: true, critical: true }));
  }

  /** Start loading after a few seconds idle on the menu (nothing plays: only fetch and decode). */
  function armIdle() {
    if (!samples) return;
    clearTimeout(idleTimer);
    idleTimer = setTimeout(loadAll, opts.idleMs ?? MENU_IDLE_MS);
  }

  /** The reactive engine, made once (its chunk fetched the first time a match wants it, or the dev hook does). */
  function loadReactive() {
    reactiveLoad ||= import('./reactiveMusic.js').then(
      (m) => {
        if (!graph?.buses?.music) return null;
        reactive = m.createReactiveMusic({ ac, bus: graph.buses.music, ctx, tracks: music ? music.reactiveTracks() : {}, onError: report });
        reactive.setActive(reactiveWanted);
        return reactive;
      },
      (err) => {
        report(err);
        return null;
      },
    );
    return reactiveLoad;
  }
  /** scene.js: the match's music is the reactive engine's (on) or not. */
  function setReactive(on, fade) {
    reactiveWanted = on;
    if (reactive) reactive.setActive(on, fade);
    else if (on) loadReactive();
  }

  /** Listener pose from the world camera (or the local view when there is no engine). */
  function updateListener() {
    const cam = ctx.engine?.camera;
    if (cam && cam.position && cam.quaternion) {
      const p = cam.position;
      const q = cam.quaternion;
      const x = q.x;
      const y = q.y;
      const z = q.z;
      const w = q.w;
      graph.setListener(
        p.x, p.y, p.z,
        -2 * (x * z + w * y), -2 * (y * z - w * x), -(1 - 2 * (x * x + y * y)),
        2 * (x * y - w * z), 1 - 2 * (x * x + z * z), 2 * (y * z + w * x),
      );
      return;
    }
    const v = ctx.game?.getLocalView?.();
    if (v && v.active) {
      const cp = Math.cos(v.pitch);
      graph.setListener(v.x, v.y, v.z, -Math.sin(v.yaw) * cp, Math.sin(v.pitch), -Math.cos(v.yaw) * cp, 0, 1, 0);
    }
  }

  const api = {
    /** @param {any} c */
    init(c) {
      ctx = c;
      const AC = typeof window !== 'undefined' ? window.AudioContext || window.webkitAudioContext : null;
      const files = !!AC && (!!opts.fetchImpl || (typeof document !== 'undefined' && typeof fetch === 'function'));
      // ids with recorded files wait for them instead of rendering their recipes in the background;
      // the recorded-only ids (one gate: both builders' blocks, their cut ids, and any row marked
      // `synth: false`) never render theirs where the files can be fetched
      // a sound is its recording or silence; only where nothing can be fetched (Node, a tool) do the
      // recipes handed in play
      bank = createBank({ onError: report, recipes: files ? null : opts.recipes || null });
      readSettings();
      if (!AC) return; // no Web Audio: the API stays, silently
      // The one main.js opened as the page started, when there is one (coldstart: core/audioContext.js).
      ac = takeAudioContext() || new AC({ latencyHint: 'interactive' });
      // Created suspended: nothing runs before a user gesture.
      if (ac.state === 'running') ac.suspend().catch(() => {});
      graph = createGraph(ac);
      if (typeof document !== 'undefined' && typeof Audio !== 'undefined' && graph.buses?.music) {
        music = createMusicFiles({ ac, bus: graph.buses.music, onError: report });
      }
      if (files) {
        const canPlayType = opts.canPlayType || (typeof Audio !== 'undefined' ? (t) => new Audio().canPlayType(t) : null);
        samples = createSamples({ ac, bank, table, fetchImpl: opts.fetchImpl, canPlayType, timeoutMs: opts.timeoutMs, criticalMs: opts.criticalMs, retryMs: opts.retryMs, onError: report, onSettle: () => maybeNoticeLoadFailure() });
      }
      // audio.trace on|off: every voice started while on, with its buffer and the page time it is heard (a preview's sound track).
      let trace = null;
      const onVoice = (id, buffer, delay, gain, rate, bus) => {
        if (trace) trace.push({ id, buffer, at: performance.now() + delay * 1000, gain, rate, bus });
      };
      const deps = { graph, bank, isRunning, getWorld: () => ctx.world, onVoice };
      player = createPlayer(deps);
      scene = createScene({ ...deps, player, music, reactive: setReactive });
      vitals = createVitals({ ...deps, player });
      wiring = createWiring({ ctx, bank, player, vitals, graph, music, playUi: (id) => api.playUi(id), now: () => clock });
      // Lazy chunk (M15 first-load budget): the Graveyard soundscape joins after boot.
      import('./zombieAudio.js').then((m) => {
        if (!disposedFlag) zombieAudio = m.wireZombieAudio(ctx, bank, player, isRunning);
      }).catch(() => {});
      applyVolumes();

      const on = (name, fn) => offs.push(ctx.events.on(name, fn));
      on(EV.ZOMBIE_CUE, (cue) => zombieAudio?.onCue(cue));
      on(EV.FIRST_GESTURE, unlock);
      // The browser's autoplay rule can park a resume it is not allowed to grant yet: the context
      // stays suspended and the game is silent, and the game has nothing left to ask about it (the
      // first gesture is spent). Every later gesture asks again, so a game that started silent
      // cannot stay silent (the live check, 2026-12-07: the context was still suspended after the
      // click that started the match).
      const askAgain = () => {
        if (!ac || ac.state === 'running' || ac.state === 'closed') return;
        if (settings.muted) return;
        resumeAskedAt = wallMs();
        // No `unlocked` gate: a resume refused at the first gesture clears it (syncRunState),
        // and this next gesture is the retry. A granted resume re-latches it; a refusal keeps
        // it clear, so isRunning() never claims a context the browser is still holding back.
        ac.resume().then(() => {
          // A granted retry is a full unlock (bank warm, loading started), not just the latch:
          // it may settle before the FIRST_GESTURE listener of the same press runs.
          if (ac && ac.state === 'running') unlock();
        }, () => {
          unlocked = false;
        });
      };
      if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        window.addEventListener('pointerdown', askAgain, true);
        window.addEventListener('keydown', askAgain, true);
        offs.push(() => {
          window.removeEventListener('pointerdown', askAgain, true);
          window.removeEventListener('keydown', askAgain, true);
        });
      }
      on(EV.VISIBILITY, (e) => {
        hidden = !!e.hidden;
        applyVolumes();
      });
      on(EV.SETTINGS_CHANGED, (e) => {
        if (!VOLUME_KEYS.includes(e.key)) return;
        readSettings();
        applyVolumes();
        if (e.key === 'muted') syncRunState();
      });
      on(EV.APP_STATE, (e) => {
        // a match loading: its guns first, and no foley request takes bandwidth from its assets
        samples?.pause(e.state === 'loading');
        matchLoading = e.state === 'loading';
        if (e.state === 'loading') loadMatch(null);
        else if (e.state === 'menu' && !unlocked) armIdle();
        scene.setMenu(e.state === 'menu' || e.state === 'lobby');
        const playing = e.state === 'preround' || e.state === 'live';
        scene.setInMatch(playing);
        if (e.state !== 'postmatch') scene.setOutcome(null);
        if (!playing && e.state !== 'postmatch') {
          vitals.reset();
          vitals.setMuffle(0, 0.3);
        }
        // A failed-load toast held back over loading/live goes up now that the moment has passed.
        if (loadFailurePending && e.state !== 'live' && e.state !== 'loading') maybeNoticeLoadFailure(true);
      });
      // The end-of-match moment (7.5): the outcome's music starts when the result is known, under the
      // replay that leads to the Debrief (MATCH_END, held back until then).
      on(EV.MATCH_RESULT, (e) => scene.setOutcome(e.outcome));
      on(EV.MATCH_END, (e) => scene.setOutcome(e.outcome));
      on(EV.WORLD_LOADED, (e) => {
        scene.setWorld(e.mapDef || ctx.mapDef || null);
        loadMap();
        if (matchLoading) loadMatch(e.mapDef || ctx.mapDef || null);
      });
      on(EV.WORLD_UNLOADED, () => {
        scene.setWorld(null);
        player.clear();
      });

      const state = ctx.app?.getState?.();
      if (state === 'menu') armIdle();
      scene.setMenu(state === 'menu' || state === 'lobby');
      if (ctx.mapDef && ctx.app?.getLoadedMapId?.()) scene.setWorld(ctx.mapDef);
      // A gesture may already have happened (a click on the boot splash).
      if (typeof navigator !== 'undefined' && navigator.userActivation?.hasBeenActive) unlock();

      const reg = ctx.debug?.registerCommand?.bind(ctx.debug);
      if (reg) {
        reg('audio.play', (id, x, y, z) => api.play(String(id), x === undefined ? undefined : { x: Number(x), y: Number(y), z: Number(z) }));
        reg('audio.ids', () => api.getSoundIds());
        reg('audio.trace', (cmd) => {
          const was = trace;
          if (cmd === 'on') trace = [];
          else if (cmd === 'off') trace = null;
          return was;
        });
        reg('audio.unlock', () => unlock());
        reg('audio.voices', () => graph.voices.filter((v) => v.active).map((v) => ({ id: v.id, bus: v.bus, spatial: v.spatial, prio: v.prio, group: v.group, start: v.startTime, end: v.endTime })));
        // Dev only (?debug=1): try a local music file in the reactive engine before any track is chosen (9.11). A URL, a
        // File or Blob (made an object URL), or nothing: a file picker opens over the page for one.
        if (ctx.params?.debug) {
          reg('audio.musictry', (slot = 'calm', src = null, bpm = 0) => {
            unlock();
            return loadReactive().then((r) => (r ? r.tryTrack(String(slot), src, Number(bpm) || 0) : null));
          });
          reg('audio.musicstate', (state = null) => loadReactive().then((r) => (r ? (r.force(state), r.state()) : null)));
        }
        reg('audio.stats', () => ({
          unlocked,
          running: isRunning(),
          state: ac ? ac.state : 'none',
          sampleRate: ac ? ac.sampleRate : 0,
          voices: graph.activeCount(),
          queued: player.queued(),
          bank: bank.stats(),
          cover: scene.cover(),
          muffle: vitals.muffle(),
          loops: Object.fromEntries(Object.values(graph.loops).filter((l) => l.rec).map((l) => [l.slot, `${l.rec.id} @ ${l.gain.toFixed(3)}`])),
          musicFile: music ? music.playing() : null,
          reactive: reactive ? reactive.state() : null,
          samples: samples ? samples.stats() : null,
        }));
      }
    },

    /** @param {any} matchInfo @param {any} mapDef */
    onMatchStart(matchInfo, mapDef) {
      if (!player) return;
      void matchInfo;
      player.clear();
      vitals.reset();
      vitals.setMuffle(0, 0.2);
      // the match's map and loadout: its footsteps and handling (nothing fetched twice), the guns ahead
      loadMatch(mapDef || ctx.mapDef || null);
      const l = ctx.game?.getLoadout?.();
      if (l && bank) {
        const ids = [];
        for (const w of [l.primary, l.secondary]) if (w) ids.push(`shot:${w}`);
        bank.prioritise(ids);
      }
    },

    onMatchEnd() {
      if (!player) return;
      vitals.reset();
      vitals.setMuffle(0, 0.5);
    },

    /** @param {number} dt @param {any} frame */
    update(dt, frame) {
      if (reactive && isRunning()) reactive.update();
      if (!graph) return;
      // wall-clock seconds (FrameInfo.time can be pinned by ?time= for screenshots)
      clock = frame && typeof frame.now === 'number' ? frame.now / 1000 : clock + dt;
      updateListener();
      const v = ctx.game?.getLocalView?.();
      const hp = v && v.active && v.alive ? v.health : 100;
      // The stamina pool (CONTRACT 5.2 rule 13) of the predicted local player, full when nobody is alive.
      const st = ctx.game?.getLocalState?.();
      const living = !!(v && v.active && v.alive && st);
      const graveInterval = zombieAudio && living ? zombieAudio.heartInterval(hp, ctx.game?.getZombiesState?.(), ctx.engine?.camera?.position) : 0;
      vitals.update(dt, hp, living ? st.stamina : 1, living ? st.winded : false, graveInterval);
      zombieAudio?.update(dt);
      // The world's time factor (7.5): before the early return, so a muted game still keeps its rate.
      applyTimeScale(dt);
      if (!isRunning()) return;
      player.update();
      scene.update(dt);
      wiring.update(dt);
    },

    /**
     * Play a sound of the catalogue. Positional when x, y and z are given.
     * @param {string} soundId
     * @param {{x?: number, y?: number, z?: number, volume?: number, pitch?: number, bus?: string, delay?: number}} [opts]
     */
    play(soundId, opts) {
      if (!player || !bank) return;
      const rec = bank.get(soundId);
      if (!rec) return;
      const o = opts || NO_OPTS;
      const spatial = typeof o.x === 'number' && typeof o.y === 'number' && typeof o.z === 'number';
      const volume = typeof o.volume === 'number' ? o.volume : 1;
      const pitch = typeof o.pitch === 'number' && o.pitch > 0 ? o.pitch : 1;
      const delay = typeof o.delay === 'number' && o.delay > 0 ? o.delay : 0;
      const bus = o.bus && BUSES.includes(o.bus) ? o.bus : null;
      player.emit(rec, spatial, spatial ? o.x : 0, spatial ? o.y : 0, spatial ? o.z : 0, volume, pitch, delay, 0, 1, spatial ? -1 : 0, bus);
    },

    /** @param {'hover'|'click'|'back'|'confirm'|'error'|'toggle'|'tick'|'xp'|'levelup'|'unlock'|'complete'} id */
    playUi(id) {
      if (!player || !UI_IDS.has(id)) return;
      if (RECORDED_OR_SILENT.has(`ui:${id}`) && !bank.get(`ui:${id}`)?.sampled) return;
      if (id === 'hover' || id === 'tick' || id === 'xp') {
        // a pointer raking across a list must not machine-gun the hover tick
        const t = typeof performance !== 'undefined' ? performance.now() : 0;
        if (t - lastHoverAt < 45) return;
        lastHoverAt = t;
      }
      player.flatId(`ui:${id}`);
    },

    /**
     * Master low-pass, 0 (open) .. 1 (closed). A positive amount closes the
     * filter and lets it ease back open over `seconds`; 0 opens it over `seconds`.
     * @param {number} amount @param {number} seconds
     */
    setMuffle(amount, seconds) {
      if (vitals) vitals.setMuffle(amount, seconds);
    },

    /** Mute temporarily without changing the player's saved preference. */
    setTransientMute(muted) {
      transientMuted = !!muted;
      applyVolumes();
    },

    /**
     * Route a live peer voice stream through the game graph (team voice, CRITIQUE 14.15): the
     * returned sink carries the speaking analyser and a world position; the graph's master volume,
     * mute and suspend govern it like every other sound. Null when audio is not ready.
     * @param {MediaStream} stream
     */
    attachVoiceStream(stream) {
      if (!graph?.createVoiceSink || !stream) return null;
      try {
        return graph.createVoiceSink(stream);
      } catch (err) {
        report(err);
        return null;
      }
    },

    /** True once a user gesture has unlocked audio (it may still be muted by the settings). */
    isUnlocked: () => unlocked && !!ac && ac.state !== 'closed',

    getSoundIds() {
      if (!idCache) idCache = bank ? bank.ids() : SOUND_INDEX.map((e) => e.id);
      return idCache.slice();
    },

    dispose() {
      disposedFlag = true;
      clearTimeout(suspendTimer);
      clearTimeout(idleTimer);
      for (const off of offs) off();
      offs.length = 0;
      wiring?.dispose();
      zombieAudio?.dispose();
      zombieAudio = null;
      samples?.dispose();
      samples = null;
      scene?.dispose();
      graph?.dispose();
      bank?.dispose();
      if (ac && ac.state !== 'closed') ac.close().catch(() => {});
      ac = null;
      graph = null;
      player = null;
      scene = null;
      vitals = null;
      wiring = null;
      bank = null;
      unlocked = false;
    },
  };
  return api;
}
