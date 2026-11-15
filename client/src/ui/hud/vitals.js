// Health, bottom left, on a glass plate that fades out to the right: the cross,
// the number, and a four-segment bar (one masked fill, so a change is still one
// write) with a red damage trail that holds, then drains; a shimmer runs along
// the fill while health climbs. Amber under 50, red under 25. The stamina bar
// sits under the health bar (stamina.js), and the operator's identity line
// (callsign and team) stays in the DOM, off screen.

import { EV } from '../../../../shared/events.js';
import { HEALTH_MAX, TEAM, TEAM_NAMES } from '../../../../shared/constants.js';
import { h, textCell, intCell, flag, variant, scaleCell, pulse } from './util.js';
import { createGlyph } from './glyphs.js';
import { createStaminaBar } from './stamina.js';

/** The bar's colour: white, amber under 50, red under 25. */
export const HEALTH_TONE = Object.freeze({ OK: 0, HURT: 1, LOW: 2 });
const TONE_CLASS = ['', 'is-hurt', 'is-low'];

/**
 * The tone for `health`, judged by the number on screen (rounded up), so the colour changes with
 * the digits: 49 is the first amber number, 24 the first red one.
 * @param {number} health
 */
export function healthTone(health) {
  const shown = Math.ceil(health);
  if (shown < 25) return HEALTH_TONE.LOW;
  if (shown < 50) return HEALTH_TONE.HURT;
  return HEALTH_TONE.OK;
}

/** Seconds the trail holds before it drains, and how fast it drains (fraction of the bar per second). */
const GHOST_HOLD = 0.35;
const GHOST_RATE = 0.9;
/** The regen shimmer keeps running this long (s) after the last rise: health climbs in steps. */
const REGEN_HOLD = 0.3;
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
  h('b', 'hud-vitals__shimmer', fillEl);
  const stamina = createStaminaBar(col);

  const setNum = intCell(num, 100);
  const setName = textCell(name);
  const setTeam = textCell(team);
  const setHidden = flag(el, 'is-hidden', true);
  const setTone = variant(el);
  const setRegen = flag(el, 'is-regen');
  const setTeamClass = variant(chip);
  const setFill = scaleCell(fillEl);
  const setGhost = scaleCell(ghostEl);
  const hitPulse = pulse(num, [{ transform: 'scale(1.16)' }, { transform: 'scale(1)' }], { duration: 260 });
  const barPulse = pulse(bar, [{ transform: 'translate3d(-3px,0,0)' }, { transform: 'translate3d(2px,0,0)', offset: 0.4 }, { transform: 'translate3d(0,0,0)' }], { duration: 200 });

  const flashPulse = pulse(flash, [{ opacity: 1 }, { opacity: 0 }], { duration: 420, easing: 'cubic-bezier(0.3, 0, 0.7, 1)' });
  const healPulse = pulse(bar, [{ opacity: 0.6 }, { opacity: 1 }], { duration: 200 });

  let ghost = 1;
  let ghostHold = 0;
  let lastName = null;
  let lastTeam = -1;
  let lastTone = HEALTH_TONE.OK;
  /** Health last frame (-1: none yet this life), and how long the shimmer has left to run. */
  let lastHealth = -1;
  let regenLeft = 0;

  hud.on(EV.LOCAL_DAMAGED, () => {
    hitPulse.play();
    barPulse.play();
    flashPulse.play();
    ghostHold = GHOST_HOLD;
  });
  hud.on(EV.LOCAL_SPAWNED, () => {
    ghost = 1;
    ghostHold = 0;
    lastHealth = -1;
    regenLeft = 0;
  });

  return {
    update(S) {
      stamina.update(S);
      if (setHidden(!S.alive)) {
        // Coming back from the dead: no trail left over from the killing blow, no heal to show.
        ghost = S.view.health / HEALTH_MAX;
        lastHealth = -1;
        regenLeft = 0;
      }
      if (!S.alive) {
        setRegen(false);
        return;
      }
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

      // Climbing: the shimmer runs, and keeps running a moment between the steps of a regen; a hit
      // stops it at once (no sheen over the new trail).
      if (lastHealth >= 0 && health > lastHealth) regenLeft = REGEN_HOLD;
      else if (health < lastHealth) regenLeft = 0;
      else if (regenLeft > 0) regenLeft -= S.dt;
      lastHealth = health;
      setRegen(regenLeft > 0 && frac < 1);

      const tone = healthTone(health);
      setTone(TONE_CLASS[tone]);
      // Regenerated out of the red: one soft blink of the bar says so.
      if (lastTone === HEALTH_TONE.LOW && tone !== HEALTH_TONE.LOW) healPulse.play();
      lastTone = tone;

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
      lastTone = HEALTH_TONE.OK;
      lastHealth = -1;
      regenLeft = 0;
      setRegen(false);
      flashPulse.stop();
      stamina.reset();
    },
  };
}
