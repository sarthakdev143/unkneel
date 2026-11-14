// Crosshair and hitmarker. The gap is the real spread cone projected to the
// screen (tan(spread) / tan(vfov / 2) x canvasHeight / 2); each weapon class
// has its own figure. Hidden while aiming, sprinting, scoped or dead.

import { EV } from '../../../../shared/events.js';
import { h, svg, flag, variant, opacityCell, translateX, intStr, pulse, smooth } from './util.js';

/** Figure per weapon class: which arms exist is decided in CSS by the class. */
const STYLE_CLASS = {
  ar: 'is-cross',
  lmg: 'is-heavy',
  br: 'is-fine',
  sniper: 'is-fine',
  smg: 'is-tri',
  pistol: 'is-short',
  revolver: 'is-short',
  shotgun: 'is-ring',
};
/** The knife has no spread: a small centre dot, no arms. */
const KNIFE_STYLE = 'is-knife';
/** The one place the figure is chosen: the knife, else the gun's class. */
function styleFor(S) {
  if (S.knife) return KNIFE_STYLE;
  return STYLE_CLASS[S.def && S.def.class] || 'is-cross';
}
/** Smallest gap in px (at scale 1) so the arms never close over the aim point. */
const MIN_GAP = 3;
/** The gap follows the spread with this time constant (seconds): quick, but never a jump. */
const FOLLOW = 0.045;
const ARMS = ['r', 'd', 'l', 'u'];

function buildArms(parent, base) {
  for (const dir of ARMS) {
    const arm = h('b', `${base}__arm ${base}__arm--${dir}`, parent);
    h('i', null, arm);
  }
}

export function createCrosshair(hud) {
  const el = h('div', 'hud-cross', hud.fade);
  buildArms(el, 'hud-cross');
  h('i', 'hud-cross__dot', el);
  const ringSvg = svg('svg', { class: 'hud-cross__ring', viewBox: '-400 -400 800 800', 'aria-hidden': 'true' }, el);
  const ringShadow = svg('circle', { class: 'hud-cross__ringshadow', r: '40', pathLength: '100' }, ringSvg);
  const ringLine = svg('circle', { class: 'hud-cross__ringline', r: '40', pathLength: '100' }, ringSvg);
  const inners = Array.from(el.querySelectorAll('.hud-cross__arm > i'));

  const hit = h('div', 'hud-hit', hud.fade);
  buildArms(hit, 'hud-hit');
  h('i', 'hud-hit__ring', hit);

  const setStyle = variant(el);
  const setHostile = flag(el, 'is-hostile');
  const setOpacity = opacityCell(el, 0);
  const setHitKind = variant(hit);
  el.style.opacity = '0';
  const hitPulse = pulse(hit, [{ opacity: 1, transform: 'rotate(45deg) scale(1.3)' }, { opacity: 1, transform: 'rotate(45deg) scale(1)', offset: 0.3 }, { opacity: 0, transform: 'rotate(45deg) scale(1)' }], { duration: 260, easing: 'linear' });
  const killPulse = pulse(hit, [{ opacity: 1, transform: 'rotate(45deg) scale(0.8)' }, { opacity: 1, transform: 'rotate(45deg) scale(1.25)', offset: 0.25 }, { opacity: 1, transform: 'rotate(45deg) scale(1.2)', offset: 0.6 }, { opacity: 0, transform: 'rotate(45deg) scale(1.6)' }], { duration: 480, easing: 'linear' });

  let gap = 12;
  let lastGapKey = -1;
  let lastRing = -1;
  let shown = 0;
  let figure = '';

  hud.on(EV.HIT_DEALT, (p) => {
    setHitKind(p.fatal ? (p.headshot ? 'is-killhead' : 'is-kill') : p.headshot ? 'is-head' : '');
    if (p.fatal) {
      hitPulse.stop();
      killPulse.play();
    } else {
      killPulse.stop();
      hitPulse.play();
    }
  });
  hud.on(EV.LOCAL_DIED, () => {
    hitPulse.stop();
    killPulse.stop();
  });

  return {
    update(S) {
      const view = S.view;
      // Fade out through the first half of the aim, gone by adsProgress 0.5.
      let target = 0;
      if (S.alive && !view.sprinting && S.scope < 0.5) target = 1 - smooth(0.12, 0.5, view.adsProgress);
      if (!S.alive) {
        // Dead: gone at once, with the hit marker (nothing to aim with).
        shown = 0;
      } else if (shown !== target) {
        const step = S.dt / 0.11;
        shown = shown < target ? Math.min(target, shown + step) : Math.max(target, shown - step);
      }
      setOpacity(shown);
      if (shown <= 0) return;

      const style = S.def || S.knife ? styleFor(S) : '';
      if (style && style !== figure) {
        figure = style;
        setStyle(style);
      }
      // The spread cone on screen: tan(spread) / tan(vfov / 2) x height / 2 (S.focal is the last two terms).
      const want = Math.max(MIN_GAP * S.k, Math.tan(S.game.getSpread()) * S.focal);
      gap += (want - gap) * (1 - Math.exp(-S.dt / FOLLOW));
      const px = Math.round(gap);
      if (px !== lastGapKey) {
        lastGapKey = px;
        const t = translateX(px * 4);
        for (let i = 0; i < 4; i++) inners[i].style.transform = t;
      }
      if (figure === 'is-ring') {
        // The ring is the pellet cone itself. One viewBox unit is half a scaled pixel (800 units span 400k px).
        const r = Math.round(gap / (0.5 * S.k));
        if (r !== lastRing) {
          lastRing = r;
          ringShadow.setAttribute('r', intStr(r));
          ringLine.setAttribute('r', intStr(r));
        }
      }
      const aim = S.game.getCrosshairTarget();
      setHostile(!!aim && aim.enemy);
    },
    reset() {
      hitPulse.stop();
      killPulse.stop();
    },
  };
}
