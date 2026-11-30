// ctx.audio (CONTRACT 9.11): the Web Audio engine. The guns, the hit feedback,
// the match stingers and the interface clicks are recorded sounds, fetched and
// decoded from client/public/audio/ (samples.js); everything else, and the
// fallback for any file that cannot be had, is synthesised at run time (synth/).
// All of it is mixed through buses into a compressor and
// a limiter (graph.js), placed with HRTF panners, distance attenuation, air
// absorption and occlusion (player.js, mix.js), and driven by the event bus
// (wiring.js). The context is created suspended and starts on the first user
// gesture. While muted the context is suspended and nothing is queued or
// left sounding, so nothing stale can play when sound comes back; the sound
// bank keeps rendering in its worker so that it is ready when it does.

import { EV } from '../../../shared/events.js';
import { BUSES, busVolume, masterVolume } from './mix.js';
import { soundIds } from './synth/catalogue.js';
import { createBank } from './bank.js';
import { createGraph } from './graph.js';
import { createMusicFiles } from './musicFiles.js';
import { SAMPLE_FILES } from './sampleFiles.js';
import { createSamples, gunSampleIds, sampleOrder } from './samples.js';
import { createPlayer } from './player.js';
import { createScene } from './scene.js';
import { createVitals } from './vitals.js';
import { createWiring } from './wiring.js';

const UI_IDS = new Set(['hover', 'click', 'back', 'confirm', 'error', 'toggle', 'tick', 'xp', 'levelup', 'unlock', 'complete']);
const VOLUME_KEYS = ['volMaster', 'volEffects', 'volAmbience', 'volMusic', 'volUi', 'muted'];
const NO_OPTS = Object.freeze({});
/** The recorded sounds start loading after this long on the menu without a gesture. */
const MENU_IDLE_MS = 3000;

/**
 * @param {{fetchImpl?: (url: string, init?: any) => Promise<any>, canPlayType?: (type: string) => string, timeoutMs?: number, idleMs?: number}} [opts]
 *   for tests: how recorded files are fetched and which formats play (in a browser: fetch and an
 *   audio element; without a document, and without these, everything stays synthesised), the
 *   per-request timeout and the menu idle time before loading starts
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
  let resumeAskedAt = -1e9; // wall-clock ms of the last resume() request
  let idleTimer = 0;

  const wallMs = () => (typeof performance !== 'undefined' ? performance.now() : 0);
  /**
   * Sound is wanted and the context is turning (or was asked to a moment ago:
   * the click that unlocks audio must still be heard). A context the browser
   * holds suspended has a frozen clock; anything started on it would all
   * play at once when it is let go, so nothing is.
   */
  const isRunning = () => unlocked && !settings.muted && !!ac && (ac.state === 'running' || (ac.state !== 'closed' && wallMs() - resumeAskedAt < 1000));
  const report = (err) => ctx?.debug?.reportError?.('audio', err);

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

  /** Bring the context in line with "unlocked and not muted". */
  function syncRunState() {
    if (!ac || ac.state === 'closed') return;
    clearTimeout(suspendTimer);
    const wanted = unlocked && !settings.muted;
    // the bank renders from the first gesture on, muted or not; on the main thread only when sound is wanted
    if (unlocked) bank.warm(wanted);
    if (wanted) {
      if (ac.state !== 'running') {
        resumeAskedAt = wallMs();
        ac.resume().catch(() => {});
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

  /** Every recorded sound, from the first gesture or a few idle seconds on the menu: the loadout's guns first. */
  function loadAll() {
    clearTimeout(idleTimer);
    if (samples) samples.load(sampleOrder(loadoutWeapons()));
  }

  /** A match is loading: its guns (the loadout's first) go ahead of whatever still waits. */
  function loadGuns() {
    if (samples) samples.load(gunSampleIds(loadoutWeapons()), { urgent: true });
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

  /** Dev (audio.musictry): play a file as a reactive slot's track, now (forced on, outside a match too). */
  async function tryMusic(slot, src, bpm) {
    if (!['calm', 'lift', 'final'].includes(slot)) throw new Error('slot: calm, lift or final');
    let url = typeof src === 'string' ? src : null;
    if (!url && src && typeof Blob !== 'undefined' && src instanceof Blob) url = URL.createObjectURL(src);
    if (!url) url = await pickFile();
    if (!url) return null;
    unlock();
    const r = await loadReactive();
    if (!r) return null;
    r.setTrack(slot, url, bpm);
    reactiveWanted = true;
    r.setActive(true);
    r.force(slot);
    return r.state();
  }
  /** Dev: a button over the page that opens the file picker (a click is the gesture it needs). */
  function pickFile() {
    return new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'audio/*';
      const button = document.createElement('button');
      button.textContent = 'Choose a music file';
      button.style.cssText = 'position:fixed;left:50%;top:12px;transform:translateX(-50%);z-index:99999;padding:8px 14px;font:600 13px sans-serif';
      button.onclick = () => input.click();
      input.onchange = () => {
        button.remove();
        const file = input.files && input.files[0];
        resolve(file ? URL.createObjectURL(file) : null);
      };
      document.body.append(button);
    });
  }

  const api = {
    /** @param {any} c */
    init(c) {
      ctx = c;
      const AC = typeof window !== 'undefined' ? window.AudioContext || window.webkitAudioContext : null;
      const files = !!AC && (!!opts.fetchImpl || (typeof document !== 'undefined' && typeof fetch === 'function'));
      // ids with recorded files wait for them instead of rendering their recipes in the background
      bank = createBank({ onError: report, deferred: files ? Object.keys(SAMPLE_FILES) : [] });
      readSettings();
      if (!AC) return; // no Web Audio: the API stays, silently
      ac = new AC({ latencyHint: 'interactive' });
      // Created suspended: nothing runs before a user gesture.
      if (ac.state === 'running') ac.suspend().catch(() => {});
      graph = createGraph(ac);
      if (typeof document !== 'undefined' && typeof Audio !== 'undefined' && graph.buses?.music) {
        music = createMusicFiles({ ac, bus: graph.buses.music, onError: report });
      }
      if (files) {
        const canPlayType = opts.canPlayType || (typeof Audio !== 'undefined' ? (t) => new Audio().canPlayType(t) : null);
        samples = createSamples({ ac, bank, fetchImpl: opts.fetchImpl, canPlayType, timeoutMs: opts.timeoutMs, onError: report });
      }
      const deps = { graph, bank, isRunning, getWorld: () => ctx.world };
      player = createPlayer(deps);
      scene = createScene({ ...deps, player, music, reactive: setReactive });
      vitals = createVitals({ ...deps, player });
      wiring = createWiring({ ctx, bank, player, vitals, graph, music, playUi: (id) => api.playUi(id), now: () => clock });
      applyVolumes();

      const on = (name, fn) => offs.push(ctx.events.on(name, fn));
      on(EV.FIRST_GESTURE, unlock);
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
        if (e.state === 'loading') loadGuns();
        else if (e.state === 'menu' && !unlocked) armIdle();
        scene.setMenu(e.state === 'menu' || e.state === 'lobby');
        const playing = e.state === 'preround' || e.state === 'live';
        scene.setInMatch(playing);
        if (e.state !== 'postmatch') scene.setOutcome(null);
        if (!playing && e.state !== 'postmatch') {
          vitals.reset();
          vitals.setMuffle(0, 0.3);
        }
      });
      on(EV.MATCH_END, (e) => scene.setOutcome(e.outcome));
      on(EV.WORLD_LOADED, (e) => scene.setWorld(e.mapDef || ctx.mapDef || null));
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
        reg('audio.unlock', () => unlock());
        reg('audio.voices', () => graph.voices.filter((v) => v.active).map((v) => ({ id: v.id, bus: v.bus, spatial: v.spatial, prio: v.prio, group: v.group, start: v.startTime, end: v.endTime })));
        // Dev only (?debug=1): try a local music file in the reactive engine before any track is chosen (9.11). A URL, a
        // File or Blob (made an object URL), or nothing: a file picker opens over the page for one.
        if (ctx.params?.debug) {
          reg('audio.musictry', (slot = 'calm', src = null, bpm = 0) => tryMusic(String(slot), src, Number(bpm) || 0));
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
      void mapDef;
      player.clear();
      vitals.reset();
      vitals.setMuffle(0, 0.2);
      loadGuns();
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
      vitals.update(dt, hp, living ? st.stamina : 1, living ? st.winded : false, living && v.downed === true);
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

    /** True once a user gesture has unlocked audio (it may still be muted by the settings). */
    isUnlocked: () => unlocked && !!ac && ac.state !== 'closed',

    getSoundIds() {
      if (!idCache) idCache = bank ? bank.ids() : soundIds();
      return idCache.slice();
    },

    dispose() {
      clearTimeout(suspendTimer);
      clearTimeout(idleTimer);
      for (const off of offs) off();
      offs.length = 0;
      wiring?.dispose();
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
