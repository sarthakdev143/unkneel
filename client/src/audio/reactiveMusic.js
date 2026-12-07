// The reactive in-match music (CONTRACT 9.11 "Reactive music"): a chunk of its own, loaded only when the
// music manifest lists a reactive slot (calm, lift, final) or the dev hook asks for it, so an empty manifest
// costs the first load nothing and plays nothing. The decisions are musicIntensity.js's; this file plays them:
// - one streamed <audio> element per track (as musicFiles.js: a few hundred kilobytes of buffer, never a whole
//   decoded song), each through its own gain, then the duck, into the music bus (the Music slider);
// - a switch is an equal-power crossfade, from the playing track's next bar line and one bar long when it has a
//   BPM (stems of the same tempo pick up at the same bar), over DEFAULT_FADE_S from now otherwise;
// - the duck: under the local player's shots and shots within DUCK_FIRE_M, its kills (and their bounty) and the
//   medal sounds;
// - nothing is synthesised: no track, no sound (a missing or broken file is silence).

import { EV } from '../../../shared/events.js';
import { PHASE } from '../../../shared/constants.js';
import { MUSIC_FILE_GAIN } from './musicFiles.js';
import { createIntensity, createDuck, switchPlan, crossfadeCurves, trackFor, DUCK_FIRE_M } from './musicIntensity.js';

const [CURVE_UP, CURVE_DOWN] = crossfadeCurves(32);

/** Dev: a button over the page that opens the file picker (a click is the gesture it needs); a local file's object URL. */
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
const DUCK_ATTACK_TC = 0.02;
const DUCK_RELEASE_TC = 0.12;

/**
 * @param {{
 *   ac: AudioContext, bus: AudioNode, ctx: any,
 *   tracks: Record<string, {url: string, bpm: number, beats: number}>,
 *   createElement?: () => HTMLAudioElement, onError?: (err: any) => void,
 * }} deps
 */
export function createReactiveMusic(deps) {
  const { ac, bus, ctx } = deps;
  const makeEl = deps.createElement || (() => new Audio());
  const onError = deps.onError || (() => {});
  /** slot -> { url, bpm, beats } (the manifest's, then anything the dev hook put in) */
  const tracks = { ...deps.tracks };
  const broken = new Set();
  const intensity = createIntensity();
  const duck = createDuck();
  const duckGain = ac.createGain();
  duckGain.gain.value = 1;
  duckGain.connect(bus);
  let duckNow = 1;
  /** @type {{slot: string, track: any, el: HTMLAudioElement, src: AudioNode, gain: GainNode}|null} */
  let current = null;
  /** A switch waiting for its bar line. */
  let pending = 0;
  let active = false;
  /** The state last switched to (the next switch happens when the wanted one differs). */
  let target = null;
  /** Dev: a state forced by the hook (null = the match decides). */
  let forced = null;
  const offs = [];

  function release(v, after) {
    setTimeout(() => {
      try {
        v.el.pause();
        v.el.removeAttribute('src');
        v.el.load();
        v.src.disconnect();
        v.gain.disconnect();
      } catch {
        // already gone
      }
    }, after);
  }

  function voice(slot, track, offset) {
    if (typeof ac.createMediaElementSource !== 'function') return null;
    try {
      const el = makeEl();
      el.preload = 'auto';
      el.loop = true;
      el.src = track.url;
      if (offset > 0) {
        // Picked up mid-piece (stems of one tempo): where the outgoing track is, modulo this one's length.
        const set = () => {
          try {
            el.currentTime = Number.isFinite(el.duration) && el.duration > 0 ? offset % el.duration : offset;
          } catch {
            // not seekable yet: from the top
          }
        };
        if (el.readyState >= 1) set();
        else el.addEventListener('loadedmetadata', set, { once: true });
      }
      const src = ac.createMediaElementSource(el);
      const gain = ac.createGain();
      gain.gain.value = 0;
      src.connect(gain);
      gain.connect(duckGain);
      const v = { slot, track, el, src, gain };
      el.addEventListener('error', () => {
        broken.add(track.url);
        onError(new Error(`reactive music: the "${slot}" track could not be played`));
        if (current === v) current = null;
        release(v, 0);
      });
      const p = el.play();
      if (p && typeof p.catch === 'function') p.catch(() => {});
      return v;
    } catch (err) {
      broken.add(track.url);
      onError(err);
      return null;
    }
  }

  function levelOf(slot) {
    return MUSIC_FILE_GAIN[slot] ?? 0.22;
  }

  /** Fade the playing track out (seconds) and forget it. */
  function stopCurrent(fade) {
    clearTimeout(pending);
    pending = 0;
    if (!current) return;
    const v = current;
    current = null;
    try {
      const t = ac.currentTime;
      v.gain.gain.cancelScheduledValues(t);
      v.gain.gain.setValueAtTime(v.gain.gain.value, t);
      v.gain.gain.setTargetAtTime(0, t, Math.max(0.01, fade / 3));
    } catch {
      // context closed
    }
    release(v, Math.ceil(fade * 1000) + 300);
  }

  /** Over to the track for `state`: on the next bar line when the playing one has a BPM. */
  function switchTo(state) {
    const want = trackFor(usable(), state);
    if (current && want && current.track.url === want.url) {
      // The same file (a fallback): it plays on, under its new name.
      current.slot = state;
      return;
    }
    clearTimeout(pending);
    pending = 0;
    if (!want) {
      stopCurrent(1.5);
      return;
    }
    const pos = current ? current.el.currentTime : -1;
    const plan = switchPlan(pos, current ? current.track.bpm : 0, current ? current.track.beats : 4, want.bpm);
    const go = () => {
      pending = 0;
      const old = current;
      const v = voice(state, want, plan.offset);
      if (!v) return;
      const t = ac.currentTime;
      const lvl = levelOf(state);
      try {
        v.gain.gain.setValueCurveAtTime(CURVE_UP.map((x) => x * lvl), t, plan.fade);
        if (old) {
          const from = old.gain.gain.value || levelOf(old.slot);
          old.gain.gain.cancelScheduledValues(t);
          old.gain.gain.setValueCurveAtTime(CURVE_DOWN.map((x) => x * from), t, plan.fade);
          release(old, Math.ceil(plan.fade * 1000) + 300);
        }
      } catch (err) {
        onError(err);
      }
      current = v;
    };
    if (plan.delay > 0) pending = setTimeout(go, plan.delay * 1000);
    else go();
  }

  /** The tracks that still play (a broken file is left out: its state falls back, or is silent). */
  function usable() {
    /** @type {Record<string, any>} */
    const out = {};
    for (const s of Object.keys(tracks)) if (tracks[s] && !broken.has(tracks[s].url)) out[s] = tracks[s];
    return out;
  }

  /** The match as the state machine reads it. */
  function sample() {
    const game = ctx.game;
    const phase = game?.getPhase?.() ?? -1;
    const match = game?.getMatch?.() || null;
    const you = game?.getLocalId?.() || 0;
    const row = you ? game?.getScore?.(you) : null;
    return {
      phase: phase === PHASE.LIVE ? 'live' : phase === PHASE.PREROUND ? 'preround' : 'other',
      mode: match?.mode,
      timeLimitMs: match?.timeLimitMs || 0,
      timeLeftMs: phase === PHASE.LIVE ? game.getPhaseTimeLeft?.() || 0 : 0,
      scoreLimit: match?.scoreLimit || 0,
      teamScores: game?.getTeamScores?.() || null,
      streak: row ? row.streak : 0,
      wanted: you !== 0 && (game?.getMostWanted?.() || 0) === you,
    };
  }

  const on = (name, fn) => offs.push(ctx.events.on(name, fn));
  const now = () => ac.currentTime;
  on(EV.LOCAL_FIRE, () => duck.hit('fire', now()));
  on(EV.REMOTE_FIRE, (shot) => {
    const v = ctx.game?.getLocalView?.();
    if (!v || !v.active) return;
    const dx = shot.ox - v.x;
    const dz = shot.oz - v.z;
    if (dx * dx + dz * dz <= DUCK_FIRE_M * DUCK_FIRE_M) duck.hit('fire', now());
  });
  on(EV.KILL, (p) => {
    if (p.killerRelation === 'self' && p.victimRelation !== 'self') duck.hit('kill', now());
  });
  on(EV.MEDAL, () => duck.hit('medal', now()));
  on(EV.BOUNTY, (p) => {
    if (p.byRelation === 'self') duck.hit('kill', now());
  });

  const api = {
    /** The reactive music plays (in a match with its tracks) or not; off fades it out. */
    setActive(on, fade = 2.5) {
      if (on === active) return;
      active = on;
      target = null;
      if (!on) {
        intensity.reset();
        stopCurrent(fade);
      }
    },
    isActive: () => active,
    /**
     * The world's time factor (the slow-motion beat, 7.5): the track runs at that speed, and so at
     * that pitch. 1 is the track's own speed.
     * @param {number} rate
     */
    setRate(rate) {
      if (!current) return;
      const r = Math.min(2, Math.max(0.05, Number(rate) || 1));
      try {
        current.el.playbackRate = r;
      } catch {
        // the element is gone
      }
    },
    /** Per frame (audio.update): the state, its switch, and the duck. */
    update() {
      if (!active) return;
      const state = forced !== null ? forced : intensity.update(performance.now(), sample());
      if (state !== target) {
        target = state;
        switchTo(state);
      }
      const level = duck.level(now());
      if (Math.abs(level - duckNow) > 0.005) {
        try {
          duckGain.gain.setTargetAtTime(level, now(), level < duckNow ? DUCK_ATTACK_TC : DUCK_RELEASE_TC);
        } catch {
          // context closed
        }
        duckNow = level;
      }
    },
    /** The state playing now (or null), and what each slot holds: dev and checks. */
    state: () => ({ active, state: current ? current.slot : null, url: current ? current.track.url : null, forced, duck: duckNow, slots: Object.keys(usable()) }),
    /**
     * Dev (audio.musictry): play `url` as `slot`'s track from now on (a local file's object URL works).
     * @param {'calm'|'lift'|'final'} slot @param {string} url @param {number} [bpm] @param {number} [beats]
     */
    setTrack(slot, url, bpm = 0, beats = 4) {
      tracks[slot] = { url, bpm, beats };
      broken.delete(url);
      if (current && current.slot === slot) {
        stopCurrent(0.3);
        target = null;
      }
    },
    /**
     * Dev (audio.musictry, ?debug=1): play a file as `slot`'s track now and hold that state (outside a match too).
     * @param {string} slot @param {string|Blob|null} src a URL, a File or Blob, or nothing: a picker for a local file
     * @param {number} [bpm]
     */
    async tryTrack(slot, src, bpm = 0) {
      if (!['calm', 'lift', 'final'].includes(slot)) throw new Error('slot: calm, lift or final');
      let url = typeof src === 'string' ? src : null;
      if (!url && src && typeof Blob !== 'undefined' && src instanceof Blob) url = URL.createObjectURL(src);
      if (!url && typeof document !== 'undefined') url = await pickFile();
      if (!url) return null;
      api.setTrack(slot, url, bpm);
      api.setActive(true);
      api.force(slot);
      return api.state();
    },
    /** Dev: hold a state ('calm' | 'lift' | 'final'), or null to let the match decide again. */
    force(state) {
      forced = state === 'calm' || state === 'lift' || state === 'final' ? state : null;
      intensity.reset();
      target = null;
    },
    dispose() {
      for (const off of offs) off();
      offs.length = 0;
      stopCurrent(0.2);
      try {
        duckGain.disconnect();
      } catch {
        // gone
      }
    },
  };
  return api;
}
