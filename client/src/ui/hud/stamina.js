// The stamina bar (CONTRACT 5.2 rule 13, 9.13): a slim bar under the health bar that shows the
// predicted pool only while it is not full, fades out once it is, and turns amber while winded.
// Every write goes through the cached cells, so a steady pool writes nothing.

import { h, flag, scaleCell } from './util.js';

/**
 * @param {HTMLElement} parent the vitals column (`.hud-vitals__col`)
 * @returns {{update(S: any): void, reset(): void}}
 */
export function createStaminaBar(parent) {
  const bar = h('div', 'hud-bar hud-vitals__stamina is-full', parent);
  const fill = h('i', 'hud-vitals__sfill', bar);
  const setFull = flag(bar, 'is-full', true);
  const setWinded = flag(bar, 'is-winded');
  const setFill = scaleCell(fill);
  setFill(1);

  return {
    update(S) {
      const st = S.state;
      // Dead, or no predicted player (spectating, loading): nothing to show.
      const full = !S.alive || !st || st.stamina >= 1;
      setFull(full);
      setWinded(!full && !!st.winded);
      setFill(st ? st.stamina : 1);
    },
    reset() {
      setFull(true);
      setWinded(false);
      setFill(1);
    },
  };
}
