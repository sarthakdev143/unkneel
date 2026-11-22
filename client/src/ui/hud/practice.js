// The practice range's tally, under the ping and FPS in the top right corner: shots fired, the
// shots that hit (a shotgun's pellets or a second hit of the same round count once), accuracy and
// headshots. Shown only in an offline session (?offline: the menu's Practice tab). It tallies
// gunfire only: a knife hit is neither a shot nor the last shot landing.
// Then the knife lab (CONTRACT 9.3 "Knife variants"): the knife variant on ("B Snappy"; K cycles it,
// game/knifeLab.js), the knife's hits and kills; a change of variant shows a toast in the middle of
// the screen, "Knife: B Snappy", for KNIFE_TOAST_MS. And one quiet line at the bottom left for as long as
// Training lasts, KNIFE_HINT, in the hints' type (never on a touch screen: it has no K).

import { EV } from '../../../../shared/events.js';
import { HIT_KIND } from '../../../../shared/constants.js';
import { knifeVariant, knifeVariantLabel } from '../../../../shared/knifeVariants.js';
import { h, intCell, textCell, flag } from './util.js';

/** How long the toast of a new knife variant stays. */
export const KNIFE_TOAST_MS = 1600;
/** Training's standing reminder of the knife lab's key. */
export const KNIFE_HINT = 'K · Switch knife (A/B/C)';

function stat(parent, label, cls) {
  const el = h('span', 'hud-practice__stat', parent);
  const value = h('span', `hud-practice__num ${cls}`, el);
  h('span', 'hud-practice__label', el, label);
  return value;
}

export function createPractice(hud) {
  const el = h('div', 'hud-practice', hud.fade);
  const setShots = intCell(stat(el, 'shots', 'hud-practice__shots'), 0);
  const setHits = intCell(stat(el, 'hits', 'hud-practice__hits'), 0);
  const setAcc = textCell(stat(el, 'accuracy', 'hud-practice__acc'), '0%');
  const setHeads = intCell(stat(el, 'heads', 'hud-practice__heads'), 0);
  const setKnife = textCell(stat(el, 'knife · K', 'hud-practice__knife'), knifeVariantLabel());
  const setKnifeHits = intCell(stat(el, 'knife hits', 'hud-practice__khits'), 0);
  const setKnifeKills = intCell(stat(el, 'knife kills', 'hud-practice__kkills'), 0);
  const setHidden = flag(el, 'is-hidden', true);
  setHidden(!hud.ctx.params?.offline);
  const hint = h('div', 'hud-khint', hud.fade, KNIFE_HINT);
  flag(hint, 'is-hidden', true)(!hud.ctx.params?.offline);
  const toast = h('div', 'hud-ktoast', hud.fade);
  const setToast = textCell(toast, '');
  const setToastOn = flag(toast, 'is-on', false);
  let variant = knifeVariant();
  let toastUntil = 0;
  let knifeHits = 0;
  let knifeKills = 0;
  let shots = 0;
  let hits = 0;
  let heads = 0;
  /** Whether the latest shot has already been counted as a hit. */
  let landed = true;
  /** Our knife hits announced (MELEE comes before its damage) whose HIT_DEALT is still to come. */
  let knifeOwed = 0;

  hud.on(EV.LOCAL_FIRE, () => {
    shots++;
    landed = false;
    // A knife answer and its damage arrive together: anything still owed was a hit that dealt
    // none (a spawn-protected target), and must not swallow this shot's hit.
    knifeOwed = 0;
  });
  hud.on(EV.MELEE, (p) => {
    if (p && p.local && p.hit === HIT_KIND.PLAYER) {
      knifeOwed++;
      knifeHits++;
      if (p.kill) knifeKills++;
    }
  });
  hud.on(EV.HIT_DEALT, (p) => {
    if (knifeOwed > 0) {
      knifeOwed--;
      return;
    }
    if (!landed && shots > 0) {
      hits++;
      landed = true;
    }
    if (p && p.headshot) heads++;
  });

  return {
    update() {
      setShots(shots);
      setHits(hits);
      setAcc(`${shots > 0 ? Math.round((100 * hits) / shots) : 0}%`);
      setHeads(heads);
      setKnifeHits(knifeHits);
      setKnifeKills(knifeKills);
      // A new knife variant (Training's K): its name, and the toast.
      const now = performance.now();
      if (knifeVariant() !== variant) {
        variant = knifeVariant();
        setKnife(knifeVariantLabel());
        setToast(`Knife: ${knifeVariantLabel()}`);
        toastUntil = now + KNIFE_TOAST_MS;
      }
      setToastOn(now < toastUntil);
    },
    reset() {},
  };
}
