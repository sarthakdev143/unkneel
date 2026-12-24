// Crosshair and hitmarker. The gap is the real spread cone projected to the
// screen (tan(spread) / tan(vfov / 2) x canvasHeight / 2); the figure, colour,
// size and outline come from the crosshair* settings (Auto = each weapon class
// has its own figure). The figure is the shared .bl-xhair component. Hidden
// while aiming, sprinting, scoped or dead.

import { EV } from '../../../../shared/events.js';
import {
  CROSSHAIR_KEYS, readCrosshair, crosshairColorHex, crosshairFigure, crosshairVars, crosshairGap, crosshairRingRadius, crosshairMarkPath,
} from '../../../../shared/crosshair.js';
import { h, svg, flag, variant, opacityCell, textCell, translateX, pulse, smooth } from './util.js';

/** The gap follows the spread with this time constant (seconds): quick, but never a jump. */
const FOLLOW = 0.045;
const ARMS = ['r', 'd', 'l', 'u'];
/** A viewBox of 1000 CSS px centred on the aim point (CSS px, not scaled px: the maths already carries the scale). */
const BOX = '-500 -500 1000 1000';

function buildArms(parent, base) {
  for (const dir of ARMS) {
    const arm = h('b', `${base}__arm ${base}__arm--${dir}`, parent);
    h('i', null, arm);
  }
}

/** Two svg elements of one figure part: the outline under the line. */
function buildPart(parent, cls, tag, attrs) {
  const box = svg('svg', { class: `bl-xhair__${cls}`, viewBox: BOX, 'aria-hidden': 'true' }, parent);
  return [svg(tag, { class: `bl-xhair__${cls}shadow`, ...attrs }, box), svg(tag, { class: `bl-xhair__${cls}line`, ...attrs }, box)];
}

export function createCrosshair(hud) {
  const el = h('div', 'hud-cross bl-xhair', hud.fade);
  buildArms(el, 'bl-xhair');
  h('i', 'bl-xhair__dot', el);
  const ring = buildPart(el, 'ring', 'circle', { r: '0', pathLength: '100' });
  const mark = buildPart(el, 'mark', 'path', { d: '' });
  const inners = Array.from(el.querySelectorAll('.bl-xhair__arm > i'));

  const hit = h('div', 'hud-hit', hud.fade);
  buildArms(hit, 'hud-hit');
  h('i', 'hud-hit__ring', hit);

  // The damage numeral: what the hitmarker only implies, said plainly above the aim point.
  const dmgEl = h('div', 'hud-hitdmg', hud.fade);
  const dmgRise = h('span', 'hud-hitdmg__rise', dmgEl);
  const setDmgText = textCell(h('span', 'hud-hitdmg__num', dmgRise), '');
  const setDmgKind = variant(dmgEl);
  const dmgPulse = pulse(dmgRise, [{ opacity: 1, transform: 'translateY(0) scale(1.3)' }, { opacity: 1, transform: 'translateY(-5px) scale(1)', offset: 0.35 }, { opacity: 0, transform: 'translateY(-13px) scale(1)' }], { duration: 480, easing: 'linear' });

  const setStyle = variant(el);
  const setDotted = flag(el, 'is-dotted');
  const setHostile = flag(el, 'is-hostile');
  const setOpacity = opacityCell(el, 0);
  const setHitKind = variant(hit);
  el.style.opacity = '0';
  const hitPulse = pulse(hit, [{ opacity: 1, transform: 'rotate(45deg) scale(1.3)' }, { opacity: 1, transform: 'rotate(45deg) scale(1)', offset: 0.3 }, { opacity: 0, transform: 'rotate(45deg) scale(1)' }], { duration: 260, easing: 'linear' });
  const killPulse = pulse(hit, [{ opacity: 1, transform: 'rotate(45deg) scale(0.8)' }, { opacity: 1, transform: 'rotate(45deg) scale(1.25)', offset: 0.25 }, { opacity: 1, transform: 'rotate(45deg) scale(1.2)', offset: 0.6 }, { opacity: 0, transform: 'rotate(45deg) scale(1.6)' }], { duration: 480, easing: 'linear' });

  // The crosshair* settings: read at init and again when one changes, never per frame.
  const settings = hud.ctx.settings;
  const readValues = () => readCrosshair((key) => settings.get(key));
  let values = readValues();
  const written = {};
  const writeVars = () => {
    const vars = crosshairVars(values);
    for (const name in vars) {
      if (written[name] !== vars[name]) {
        written[name] = vars[name];
        el.style.setProperty(name, vars[name]);
      }
    }
    const hitColor = crosshairColorHex(values.crosshairHitColor);
    if (written['--hud-hit-color'] !== hitColor) {
      written['--hud-hit-color'] = hitColor;
      hit.style.setProperty('--hud-hit-color', hitColor);
    }
  };
  writeVars();
  /** The figure and the ring / mark geometry need a fresh look at the next frame. */
  let dirty = true;

  let gap = 12;
  let lastGapKey = -1;
  let shapeGap = -1;
  let shapeK = -1;
  let shown = 0;
  let figure = '';
  let lastKnife = null;
  let lastClass = null;
  let ringText = '';
  let markText = '';

  hud.on(EV.SETTINGS_CHANGED, (p) => {
    if (!p || !CROSSHAIR_KEYS.includes(p.key)) return;
    values = readValues();
    writeVars();
    dirty = true;
  });
  hud.on(EV.HIT_DEALT, (p) => {
    // An absorbed hit (spawn protection) deals nothing: its own muted marker, and the numeral
    // path (`dmg > 0`) stays shut, so it never shows a +0. A mitigated hit (dealt below the
    // pre-penetration/pre-exposure nominal, 4.5 `hit.nominal`) gets the shorter-stroke variant,
    // but headshot and kill emphasis always outrank it.
    const mitigated = !p.absorbed && !p.fatal && !p.headshot && (p.damage || 0) > 0 && (p.nominal || 0) > (p.damage || 0);
    const kind = p.absorbed ? 'is-absorbed' : p.fatal ? (p.headshot ? 'is-killhead' : 'is-kill') : p.headshot ? 'is-head' : mitigated ? 'is-mitigated' : '';
    setHitKind(kind);
    const dmg = Math.round(p.damage || 0);
    if (dmg > 0) {
      setDmgText(String(dmg));
      setDmgKind(kind);
      dmgPulse.play();
    }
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
    dmgPulse.stop();
  });

  /** Ring radius or mark path for the current figure and gap, written only when it changed. */
  function drawShape(px, k) {
    shapeGap = px;
    shapeK = k;
    if (figure === 'is-ring' || figure === 'is-circle') {
      const r = String(Math.round(crosshairRingRadius(figure, px, values, k) * 100) / 100);
      if (r !== ringText) {
        ringText = r;
        ring[0].setAttribute('r', r);
        ring[1].setAttribute('r', r);
      }
    } else if (figure === 'is-chevron' || figure === 'is-brackets') {
      const d = crosshairMarkPath(figure, px, values, k);
      if (d !== markText) {
        markText = d;
        mark[0].setAttribute('d', d);
        mark[1].setAttribute('d', d);
      }
    }
  }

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

      if (S.def || S.knife) {
        const cls = S.def ? S.def.class : '';
        if (dirty || S.knife !== lastKnife || cls !== lastClass) {
          lastKnife = S.knife;
          lastClass = cls;
          const f = crosshairFigure(values.crosshairStyle, cls, S.knife);
          if (f.figure !== figure) ringText = markText = '';
          figure = f.figure;
          setStyle(figure);
          setDotted(f.dot || values.crosshairDot);
          shapeGap = -1;
          dirty = false;
        }
      }
      // The spread cone on screen: tan(spread) / tan(vfov / 2) x height / 2 (S.focal is the last two terms).
      const want = crosshairGap(values, Math.tan(S.game.getSpread()) * S.focal, S.k);
      gap += (want - gap) * (1 - Math.exp(-S.dt / FOLLOW));
      const px = Math.round(gap);
      if (px !== lastGapKey) {
        lastGapKey = px;
        const t = translateX(px * 4);
        for (let i = 0; i < 4; i++) inners[i].style.transform = t;
      }
      if (px !== shapeGap || S.k !== shapeK) drawShape(px, S.k);
      const aim = S.game.getCrosshairTarget();
      setHostile(!!aim && aim.enemy);
    },
    reset() {
      hitPulse.stop();
      killPulse.stop();
    },
  };
}
