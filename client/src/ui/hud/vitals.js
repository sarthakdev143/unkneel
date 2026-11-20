// Health: numeral, bar with a trailing damage ghost, low-health state, the
// stamina bar under it (stamina.js), and the operator's identity line
// (callsign and team). Bottom left.

import { EV } from '../../../../shared/events.js';
import { HEALTH_MAX, TEAM, TEAM_NAMES } from '../../../../shared/constants.js';
import { h, textCell, intCell, flag, variant, scaleCell, pulse } from './util.js';
import { createGlyph } from './glyphs.js';
import { createStaminaBar } from './stamina.js';

const LOW_HEALTH = 30;
/** Seconds the ghost segment holds before it drains, and how fast it drains (fraction of the bar per second). */
const GHOST_HOLD = 0.32;
const GHOST_RATE = 0.9;
const TEAM_CLASS = ['is-solo', 'is-alpha', 'is-bravo'];

export function createVitals(hud) {
  const el = h('div', 'hud-vitals hud-plate is-hidden', hud.fade);
  const flash = h('i', 'hud-vitals__flash', el);
  const icon = createGlyph('cross', 'hud-vitals__icon');
  el.append(icon);
  const num = h('div', 'hud-vitals__num', el);
  const col = h('div', 'hud-vitals__col', el);
  const meta = h('div', 'hud-vitals__meta', col);
  const chip = h('i', 'hud-vitals__chip', meta);
  const name = h('span', 'hud-vitals__name', meta);
  const team = h('span', 'hud-vitals__team', meta);
  const bar = h('div', 'hud-bar hud-vitals__bar', col);
  const ghostEl = h('i', 'hud-vitals__ghost', bar);
  const fillEl = h('i', 'hud-vitals__fill', bar);
  h('b', 'hud-vitals__notches', bar);
  const stamina = createStaminaBar(col);

  const setNum = intCell(num, 100);
  const setName = textCell(name);
  const setTeam = textCell(team);
  const setHidden = flag(el, 'is-hidden', true);
  const setLow = flag(el, 'is-low');
  const setTeamClass = variant(chip);
  const setFill = scaleCell(fillEl);
  const setGhost = scaleCell(ghostEl);
  // Motion by transform only: the number jumps, the corner flash (opacity) says it was a hit.
  const hitPulse = pulse(num, [{ transform: 'scale(1.16)' }, { transform: 'scale(1)' }], { duration: 260 });
  const barPulse = pulse(bar, [{ transform: 'translate3d(-3px,0,0)' }, { transform: 'translate3d(2px,0,0)', offset: 0.4 }, { transform: 'translate3d(0,0,0)' }], { duration: 200 });

  const flashPulse = pulse(flash, [{ opacity: 1 }, { opacity: 0 }], { duration: 420, easing: 'cubic-bezier(0.3, 0, 0.7, 1)' });
  const healPulse = pulse(fillEl.parentElement, [{ opacity: 0.6 }, { opacity: 1 }], { duration: 200 });

  let ghost = 1;
  let ghostHold = 0;
  let lastName = null;
  let lastTeam = -1;
  let wasLow = false;

  hud.on(EV.LOCAL_DAMAGED, () => {
    hitPulse.play();
    barPulse.play();
    flashPulse.play();
    ghostHold = GHOST_HOLD;
  });
  hud.on(EV.LOCAL_SPAWNED, () => {
    ghost = 1;
    ghostHold = 0;
  });

  return {
    update(S) {
      stamina.update(S);
      if (setHidden(!S.alive)) {
        // Coming back from the dead: no ghost left over from the killing blow.
        ghost = S.view.health / HEALTH_MAX;
      }
      if (!S.alive) return;
      const health = S.view.health;
      const frac = health <= 0 ? 0 : health >= HEALTH_MAX ? 1 : health / HEALTH_MAX;
      setNum(Math.ceil(health));
      setFill(frac);
      if (ghost < frac) ghost = frac;
      else if (ghost > frac) {
        if (ghostHold > 0) ghostHold -= S.dt;
        else ghost = Math.max(frac, ghost - GHOST_RATE * S.dt);
      }
      setGhost(ghost);
      const low = health <= LOW_HEALTH;
      setLow(low);
      // Regenerated out of the danger zone: one soft blink of the bar says so.
      if (wasLow && !low) healPulse.play();
      wasLow = low;

      const raw = S.game.getPlayerName(S.localId);
      if (raw !== lastName) {
        lastName = raw;
        setName(raw || 'Operator');
      }
      if (S.team !== lastTeam) {
        lastTeam = S.team;
        setTeam(S.team === TEAM.NONE ? 'Solo' : TEAM_NAMES[S.team]);
        setTeamClass(TEAM_CLASS[S.team] || TEAM_CLASS[0]);
      }
    },
    reset() {
      ghost = 1;
      ghostHold = 0;
      wasLow = false;
      flashPulse.stop();
      stamina.reset();
    },
  };
}
