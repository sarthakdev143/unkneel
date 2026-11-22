// What the player's own body does to the mix: the master muffle (flashbang,
// shell shock, low health), the heartbeat below 35 hp, tinnitus, and the
// breathing of a body out of stamina (heavier below 35%, a gasp when winded).

import { heartbeat, healthMuffle, muffleHz, breathing } from './mix.js';
import { GROUP } from './player.js';

/**
 * RISE: on the knees the pulse is a soft, steady heartbeat and the world a little muffled, whatever
 * the down health (LocalView.downed).
 */
export const DOWNED_BEAT = Object.freeze({ gain: 0.42, interval: 0.82 });
export const DOWNED_MUFFLE = 0.32;

/**
 * @param {{
 *   graph: ReturnType<typeof import('./graph.js').createGraph>,
 *   bank: ReturnType<typeof import('./bank.js').createBank>,
 *   player: ReturnType<typeof import('./player.js').createPlayer>,
 *   isRunning: () => boolean,
 * }} deps
 */
export function createVitals(deps) {
  const { graph, bank, player } = deps;
  const beat = { gain: 0, interval: 1 };
  const breath = { gain: 0, interval: 1.6 };
  const heartRec = bank.get('heartbeat');
  const breathRec = bank.get('breath');
  const gaspRec = bank.get('gasp');
  const tinnitusRec = bank.get('tinnitus');
  // setMuffle impulse: `amount` at t0, held for a while, eased back to open by t0 + dur
  let impulse = 0;
  let impulseT = 0;
  let impulseDur = 0;
  let applied = -1;
  let beatTimer = 0;
  let breathTimer = 0;
  let wasWinded = false;

  function impulseNow() {
    if (impulse <= 0 || impulseDur <= 0) return 0;
    const u = impulseT / impulseDur;
    if (u >= 1) return 0;
    if (u < 0.3) return impulse;
    const k = (u - 0.3) / 0.7;
    return impulse * (1 - k * k * (3 - 2 * k));
  }

  return {
    /**
     * Master low-pass 0 (open) .. 1 (closed). A positive amount closes the
     * filter at once and lets it ease back open over `seconds`; 0 opens it
     * over `seconds`.
     */
    setMuffle(amount, seconds) {
      const a = Math.min(1, Math.max(0, Number(amount) || 0));
      const s = Math.max(0.05, Number(seconds) || 0);
      if (a <= 0) {
        // ease whatever is closed back open over `s`
        impulse = impulseNow();
        impulseT = 0.3 * s;
        impulseDur = s;
        return;
      }
      if (a < impulseNow()) return; // already more closed than that
      impulse = a;
      impulseT = 0;
      impulseDur = s;
    },

    /** Ringing in the ears: `level` 0..1 for `seconds`. */
    tinnitus(level, seconds) {
      if (!tinnitusRec || level <= 0.02) return;
      player.cancelGroup(GROUP.TINNITUS, 0.2);
      const idx = player.emit(tinnitusRec, false, 0, 0, 0, Math.min(1, level), 1, 0, GROUP.TINNITUS, 1, 0, null);
      if (idx >= 0) graph.release(idx, graph.ac.currentTime + Math.max(0.3, seconds * 0.55), Math.max(0.4, seconds * 0.45));
    },

    reset() {
      impulse = 0;
      impulseDur = 0;
      beatTimer = 0;
      breathTimer = 0;
      wasWinded = false;
    },

    /**
     * @param {number} dt
     * @param {number} hp  the local player's health, or 100 when there is nobody alive to have a pulse
     * @param {number} [stamina] the local player's stamina 0..1 (1 when nobody is alive)
     * @param {boolean} [winded] spent to 0 (CONTRACT 5.2 rule 13): its start gasps once
     * @param {boolean} [downed] on the knees (RISE): the soft heartbeat and a muffle of their own
     */
    update(dt, hp, stamina = 1, winded = false, downed = false) {
      if (impulseDur > 0) {
        impulseT += dt;
        if (impulseT >= impulseDur) {
          impulse = 0;
          impulseDur = 0;
        }
      }
      // The winded edge is tracked even while suspended, so a spell that began then never gasps late.
      const gasp = winded && !wasWinded;
      wasWinded = winded;
      if (!deps.isRunning()) return;
      const m = Math.max(impulseNow(), downed ? DOWNED_MUFFLE : healthMuffle(hp));
      if (Math.abs(m - applied) > 0.012 || (m === 0 && applied !== 0)) {
        applied = m;
        graph.setMuffleHz(muffleHz(m), 0.06);
      }
      if (downed) {
        beat.gain = DOWNED_BEAT.gain;
        beat.interval = DOWNED_BEAT.interval;
      } else {
        heartbeat(hp, beat);
      }
      if (beat.gain > 0) {
        beatTimer -= dt;
        if (beatTimer <= 0) {
          beatTimer = beat.interval;
          player.emit(heartRec, false, 0, 0, 0, beat.gain, 1, 0, 0, 1, 0, null);
        }
      } else {
        beatTimer = 0;
      }
      // Out of breath: one gasp as the pool runs dry, then breaths, heavier and quicker the emptier it is.
      if (gasp) {
        if (gaspRec) player.emit(gaspRec, false, 0, 0, 0, 0.9, 1, 0, 0, 1, 0, null);
        breathing(stamina, breath);
        breathTimer = breath.interval;
      }
      breathing(stamina, breath);
      if (breath.gain > 0) {
        breathTimer -= dt;
        if (breathTimer <= 0) {
          breathTimer = breath.interval;
          if (breathRec) player.emit(breathRec, false, 0, 0, 0, breath.gain, 1, 0, 0, 1, 0, null);
        }
      } else {
        breathTimer = 0;
      }
    },

    muffle: () => applied,
  };
}
