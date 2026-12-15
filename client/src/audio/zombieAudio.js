// Graveyard spatial sound (playbook M13): nearest-actor rasps on a seeded stagger, priority
// cue one-shots, the wave bell and the boss's thunder. There are no zombie recordings yet, so
// cues ride the nearest recorded sounds in the bank (the bell is a real bell impact; the shriek
// and sonic borrow announce/sweep stings; the nuke blast is the frag explosion) — swap the ids
// here when owner recordings land. Null clips are skipped silently, and nothing sounds for an
// actor the snapshot does not carry: no positional sound for absent actors, ever.

import { ZOMBIE_CUES } from '../../../shared/constants.js';

const RASP_ID = 'amb:creak';
const CLIP_BY_CUE = {
  sprinter_shriek: ['sting:announce', 0.9, 1.3],
  screamer_sonic: ['sting:sweep', 0.9, 0.8],
  slam: ['hit:taken', 1, 0.7],
  slam_warn: ['sting:countdown', 0.5, 1],
  nuke_siren: ['sting:countdown_final', 0.8, 1],
  nuke: ['explosion:frag', 1, 0.8],
  hydra_hit: ['explosion:frag', 0.7, 1],
  claw: ['hit:marker', 0.7, 0.8],
  zkill: ['hit:kill', 0.8, 1],
  cryo: ['sting:sweep_enemy', 0.6, 1.2],
};
const BELL_ID = 'sting:medal';
const THUNDER_ID = 'explosion:frag_far';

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
      // Layered, not Hydra's single frag: the far sub under the crack (brief A-2 until a
      // dedicated zmb:nuke_blast recording lands).
      playFlat(id, gain, rate);
      playFlat('explosion:frag_far', 0.9, 0.65);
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
          const rate = e.zombieKind === 'sprinter' ? 1.35 : e.zombieKind === 'undertaker' ? 0.65 : 0.9 + rand() * 0.25;
          playAt(RASP_ID, e.x, e.y + 1, e.z, 0.55, rate);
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
