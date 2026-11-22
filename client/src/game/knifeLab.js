// Training's knife lab (CONTRACT 9.3 "Knife variants"): K cycles the knife variant, A Current ->
// B Snappy -> C Heavy -> A (shared/knifeVariants.js), so the owner can feel them one after another.
// Only the offline authority (offline.js) makes one: online nothing listens for K and the knife is
// always A. A press while a swing runs waits for it to end (a swing never changes its numbers half
// way), and the lab puts A back on when it is disposed. The HUD's practice tally shows the toast
// and the variant (ui/hud/practice.js reads knifeVariant()).

import { KNIFE_VARIANTS, knifeVariantIndex, setKnifeVariant } from '../../../shared/knifeVariants.js';

/** Typing in a field (the chat) is never a K press. */
function typing(e) {
  const t = e && e.target;
  if (!t) return false;
  const tag = typeof t.tagName === 'string' ? t.tagName.toUpperCase() : '';
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable === true;
}

/**
 * @param {{addEventListener: Function, removeEventListener: Function}|null} target where the keys arrive (window), null: none
 */
export function createKnifeLab(target) {
  /** The variant a K press asked for, -1: none waiting. */
  let pending = -1;

  /** One step along A -> B -> C -> A from what is on (or already asked for). */
  function cycle() {
    const from = pending >= 0 ? pending : knifeVariantIndex();
    pending = (from + 1) % KNIFE_VARIANTS.length;
  }
  function onKey(e) {
    if (!e || e.code !== 'KeyK' || e.repeat || e.ctrlKey || e.metaKey || e.altKey || typing(e)) return;
    cycle();
  }
  target?.addEventListener('keydown', onKey);

  return {
    onKey,
    cycle,
    /** The variant waiting for the swing to end, -1: none. */
    pending: () => pending,
    /**
     * Each tick, after the local player's step: a waiting variant goes on once no swing runs.
     * @param {{meleeTimer: number}} state
     */
    step(state) {
      if (pending < 0 || state.meleeTimer > 0) return;
      setKnifeVariant(pending);
      pending = -1;
    },
    dispose() {
      target?.removeEventListener('keydown', onKey);
      pending = -1;
      setKnifeVariant(0);
    },
  };
}
