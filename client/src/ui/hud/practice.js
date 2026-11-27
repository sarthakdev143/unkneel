// The practice range's tally, under the ping and FPS in the top right corner: shots fired, the
// shots that hit (a shotgun's pellets or a second hit of the same round count once), accuracy and
// headshots. Shown only in an offline session (Training: ctx.session, read as each match starts, when
// the tally also starts at nothing, as on a fresh page). It tallies gunfire only: a knife hit is
// neither a shot nor the last shot landing.
// Then the knife's hits and kills on Training's knife targets (CONTRACT 9.3 "Knife targets").

import { EV } from '../../../../shared/events.js';
import { HIT_KIND } from '../../../../shared/constants.js';
import { h, intCell, textCell, flag } from './util.js';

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
  const setKnifeHits = intCell(stat(el, 'knife hits', 'hud-practice__khits'), 0);
  const setKnifeKills = intCell(stat(el, 'knife kills', 'hud-practice__kkills'), 0);
  const setHidden = flag(el, 'is-hidden', true);
  setHidden(!hud.ctx.session?.offline);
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
    },
    reset() {
      setHidden(!hud.ctx.session?.offline);
      shots = hits = heads = knifeHits = knifeKills = knifeOwed = 0;
      landed = true;
    },
  };
}
