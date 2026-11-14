// The 8x scope picture: a black tube with a soft-edged lens, and the reticle.
// The reticle never leaves the exact centre of the canvas (rounds leave along
// the view axis); only the tube follows the weapon's cosmetic sway, so the
// lens shadow drifts the way a real eye box does. Opacity = getScopeOverlay().

import { SCOPE_LENS } from '../../../../shared/scope.js';
import { h, svg, flag, opacityCell, translateX, translateY } from './util.js';

/** Lens radius as a fraction of the canvas height, and the limit of the tube's drift. */
const LENS = SCOPE_LENS;
const MAX_DRIFT = 0.04;
const SWAY = { x: 0, y: 0 };

/** Reticle in a 1000 unit box (the canvas height) centred on the origin. */
function buildReticle(parent) {
  const art = svg('svg', { class: 'hud-scope__reticle', viewBox: '-500 -500 1000 1000', 'aria-hidden': 'true' }, parent);
  const fine = svg('g', { class: 'hud-scope__fine' }, art);
  const post = svg('g', { class: 'hud-scope__post' }, art);
  // The wires and posts run on past the lens edge by more than the tube can drift, so a
  // swaying tube never uncovers a loose end; out there they are black on black.
  const reach = (LENS + MAX_DRIFT * 2) * 1000;
  const inner = 150;
  const gap = 9;
  // Fine wires out to the posts, with an open centre.
  svg('line', { x1: -inner, y1: 0, x2: -gap, y2: 0 }, fine);
  svg('line', { x1: gap, y1: 0, x2: inner, y2: 0 }, fine);
  svg('line', { x1: 0, y1: -reach, x2: 0, y2: -gap }, fine);
  svg('line', { x1: 0, y1: gap, x2: 0, y2: inner }, fine);
  // Mil hashes: every 30 units, the even ones longer.
  for (let i = 1; i <= 4; i++) {
    const d = i * 30;
    const len = i % 2 === 0 ? 7 : 4;
    svg('line', { x1: -d, y1: -len, x2: -d, y2: len }, fine);
    svg('line', { x1: d, y1: -len, x2: d, y2: len }, fine);
    svg('line', { x1: -len, y1: -d, x2: len, y2: -d }, fine);
    // Hold-over marks below the centre widen with range.
    svg('line', { x1: -len - i * 2, y1: d, x2: len + i * 2, y2: d }, fine);
  }
  // Heavy tapered posts left, right and below.
  svg('path', { d: `M${-reach} -4.2L${-inner - 8} -4.2L${-inner} 0L${-inner - 8} 4.2L${-reach} 4.2z` }, post);
  svg('path', { d: `M${reach} -4.2L${inner + 8} -4.2L${inner} 0L${inner + 8} 4.2L${reach} 4.2z` }, post);
  svg('path', { d: `M-4.2 ${reach}L-4.2 ${inner + 8}L0 ${inner}L4.2 ${inner + 8}L4.2 ${reach}z` }, post);
  svg('circle', { class: 'hud-scope__pip', cx: 0, cy: 0, r: 1.7 }, art);
  return art;
}

export function createScope(hud) {
  // First child of the layer: everything else in the HUD draws over the tube.
  const el = h('div', 'hud-scope', null);
  hud.root.prepend(el);
  const driftX = h('div', 'hud-scope__drift', el);
  const driftY = h('div', 'hud-scope__drift', driftX);
  h('div', 'hud-scope__tube', driftY);
  h('div', 'hud-scope__rim', driftY);
  buildReticle(el);

  const setOn = flag(el, 'is-on');
  const setOpacity = opacityCell(el, 0);
  el.style.opacity = '0';
  let lastX = 0;
  let lastY = 0;
  let lensPx = 0;

  return {
    update(S) {
      const amount = S.scope;
      setOn(amount > 0);
      setOpacity(amount);
      if (amount <= 0) return;
      const r = Math.round(S.h * LENS);
      if (r !== lensPx) {
        lensPx = r;
        el.style.setProperty('--hud-lens', `${r}px`);
      }
      // px = tan(sway) / tan(scopeFov / 2) x height / 2 per axis, held within 4% of the height:
      // the sway is seen through the lens, at the lens picture's FOV.
      SWAY.x = 0;
      SWAY.y = 0;
      const sway = hud.ctx.viewmodel?.getSway?.(SWAY) || SWAY;
      const limit = S.h * MAX_DRIFT;
      const focal = S.h / 2 / Math.tan(((S.view.scopeFov || S.view.fov || 60) * Math.PI) / 360);
      let x = Math.tan(sway.x || 0) * focal;
      let y = Math.tan(sway.y || 0) * focal;
      x = x > limit ? limit : x < -limit ? -limit : x;
      y = y > limit ? limit : y < -limit ? -limit : y;
      // Yaw sway to the left moves the tube left; pitch sway up moves it up (screen y grows downward).
      const qx = Math.round(-x * 4);
      const qy = Math.round(-y * 4);
      if (qx !== lastX) {
        lastX = qx;
        driftX.style.transform = translateX(qx);
      }
      if (qy !== lastY) {
        lastY = qy;
        driftY.style.transform = translateY(qy);
      }
    },
    reset() {},
  };
}
