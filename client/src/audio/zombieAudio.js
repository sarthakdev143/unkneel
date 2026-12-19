// Graveyard spatial sound (playbook M13): nearest-actor rasps on a seeded stagger, priority
// cue one-shots, the wave bell and the boss's thunder. Voices ride the synthesised zmb:
// family (synth/zombies.js; GRAVEYARD-REBUILD §5 decisions A-1/A-2) — recorded replacements
// land through tools/sfx/recipes.mjs under the same ids with no wiring change. The nuke is
// its own flat blast (never Hydra's positioned hit layered under it); hydra_hit is its own cue.
// Null clips are skipped silently, and nothing sounds for an actor the snapshot does not
// carry: no positional sound for absent actors, ever.

import { ZOMBIE_CUES } from '../../../shared/constants.js';

/** Per-kind rasps (the nearest-4 stagger in update()): every kind its own family. */
const RASP_BY_KIND = Object.freeze({
  shambler: 'zmb:shambler',
  sprinter: 'zmb:sprinter',
  bloater: 'zmb:bloater',
  phantom: 'zmb:phantom',
  screamer: 'zmb:screamer',
  undertaker: 'zmb:undertaker',
});
const CLIP_BY_CUE = {
  sprinter_shriek: ['zmb:sprinter', 0.9, 1.15],
  screamer_sonic: ['zmb:screamer_sonic', 0.95, 1],
  slam: ['zmb:boss_slam', 1, 1],
  slam_warn: ['zmb:boss_slam_warn', 0.9, 1],
  nuke_siren: ['zmb:nuke_siren', 0.85, 1],
  nuke: ['zmb:nuke_blast', 1, 1],
  hydra_hit: ['zmb:hydra_hit', 1, 1], // gain 1 (was frag ×0.7): the family bake sits ~7 dB under frag's reference, category gains roughly cancel
  claw: ['zmb:claw', 0.85, 1],
  zhit: ['zmb:zhit', 0.85, 1],
  zkill: ['zmb:zkill', 0.85, 1],
  cryo: ['zmb:cryo', 0.8, 1],
  grave_warn: ['zmb:grave_warn', 0.9, 1],
};
const BELL_ID = 'zmb:wave_bell';
const THUNDER_ID = 'zmb:boss_thunder';

/**
 * @param {{bank: any, player: any, isRunning: () => boolean,
 *   getState: () => any, getListener: () => {x:number,y:number,z:number}|null,
 *   random?: () => number}} deps
 */
export function createZombieAudio(deps) {
  const { bank, player } = deps;
  const rand = deps.random || Math.random;
  const raspTimers = new Map();
  let lastWave = 0;
  let bossSeen = false;
  let bellWave = 0;
  let prevIntermissionMs = 0;
  let disposed = false;

  function playAt(id, x, y, z, gain, rate) {
    const rec = bank.get(id);
    if (rec) player.at(rec, x, y, z, gain, rate, 0, 0, 1, -1);
  }
  function playFlat(id, gain, rate) {
    const rec = bank.get(id);
    if (rec) player.flat(rec, gain, rate, 0, 0, null);
  }

  function onCue(cue) {
    if (disposed || !cue || !deps.isRunning()) return;
    const name = ZOMBIE_CUES[cue.code] || '';
    const clip = CLIP_BY_CUE[name];
    if (!clip) return;
    const [id, gain, rate] = clip;
    if (name === 'nuke') {
      // Flat and alone (brief A-2): its own blast, never Hydra's positioned hit layered.
      playFlat(id, gain, rate);
    } else playAt(id, cue.x, cue.y, cue.z, gain, rate);
  }

  return {
    onCue,

    /** Boss arrival just became visible: thunder (once per entrance). */
    bossArrived() {
      if (disposed || !deps.isRunning()) return;
      playFlat(THUNDER_ID, 0.9, 0.8);
    },

    update(dt) {
      if (disposed) return;
      const state = deps.getState?.() || null;
      if (!state || !deps.isRunning()) {
        raspTimers.clear();
        lastWave = 0;
        bossSeen = false;
        bellWave = 0;
        prevIntermissionMs = 0;
        return;
      }
      // Wave bell: one ring at wave entry — the intermission counting down to zero —
      // wave 1 included (M10), whatever has been sighted by then.
      const wave = state.waveInfo?.wave || 0;
      const intermissionMs = state.waveInfo?.intermissionMs || 0;
      if (prevIntermissionMs > 0 && intermissionMs === 0 && wave > 0 && wave !== bellWave) {
        bellWave = wave;
        playFlat(BELL_ID, 0.8, 1);
      }
      prevIntermissionMs = intermissionMs;
      if (wave > 0) lastWave = wave;

      const listener = deps.getListener?.() || { x: 0, y: 0, z: 0 };
      const enemies = Array.isArray(state.enemies) ? state.enemies : [];
      const ranked = enemies
        .map((e) => ({ e, d2: (e.x - listener.x) ** 2 + (e.y - listener.y) ** 2 + (e.z - listener.z) ** 2 }))
        .sort((a, b) => a.d2 - b.d2)
        .slice(0, 4);
      const live = new Set(ranked.map((r) => r.e.id));
      for (const id of [...raspTimers.keys()]) {
        if (!live.has(id)) raspTimers.delete(id);
      }
      for (const { e } of ranked) {
        let t = raspTimers.get(e.id);
        if (t === undefined) {
          t = 2 + rand() * 3; // stagger 2–5 s, seeded per actor entrance
          raspTimers.set(e.id, t);
        }
        t -= dt;
        if (t <= 0) {
          const rate = e.zombieKind === 'sprinter' || e.zombieKind === 'undertaker' ? 1 : 0.9 + rand() * 0.25;
          playAt(RASP_BY_KIND[e.zombieKind] || RASP_BY_KIND.shambler, e.x, e.y + 1, e.z, 0.55, rate);
          t = 2 + rand() * 3;
        }
        raspTimers.set(e.id, t);
      }
      // Boss thunder rides the same entrance edge as the sun pulse (entities/zombies.js).
      const bossNow = enemies.some((e) => e.zombieKind === 'undertaker' && e.hp > 0);
      if (bossNow && !bossSeen) this.bossArrived();
      bossSeen = bossNow;
    },

    clear() {
      raspTimers.clear();
      lastWave = 0;
      bossSeen = false;
      bellWave = 0;
      prevIntermissionMs = 0;
    },

    dispose() {
      disposed = true;
      this.clear();
    },
  };
}

/** Wire-up (audio/index.js lazy-imports this chunk): build from the audio context. */
export function wireZombieAudio(ctx, bank, player, isRunning) {
  const za = createZombieAudio({
    bank,
    player,
    isRunning,
    getState: () => ctx.game?.getZombiesState?.() || null,
    getListener: () => {
      const p = ctx.engine?.camera?.position;
      return p ? { x: p.x, y: p.y, z: p.z } : null;
    },
  });
  za.heartInterval = graveHeartInterval;
  return za;
}

/** The Graveyard heartbeat interval, or 0 for the PvP curve. Pure, for the vitals call site. */
export function graveHeartInterval(hp, state, listener) {
  if (!state || !listener || !(hp > 0)) return 0;
  let danger = false;
  const enemies = Array.isArray(state.enemies) ? state.enemies : [];
  for (const e of enemies) {
    if (e.zombieKind !== 'sprinter' && e.zombieKind !== 'undertaker') continue;
    const d2 = (e.x - listener.x) ** 2 + (e.y - listener.y) ** 2 + (e.z - listener.z) ** 2;
    if (d2 < 25) {
      danger = true;
      break;
    }
  }
  if (danger) return 0.42;
  if (hp < 35) return 0.9;
  return 0;
}
