// The see-through scope HUD. The engine draws the zoomed world into a fixed GL lens (a circle of
// radius round(h x SCOPE_LENS) at the canvas centre); this is what surrounds and overlays it: a
// translucent veil outside the lens, a housing ring on its edge, the reticle, an inner vignette
// and the zoom readout. The veil and ring never move (rounds leave along the view axis); the reticle
// and the vignette follow the rifle's sway so the reticle marks the bore, and the vignette drifts
// like a real eye-box shadow. Body opacity = getScopeOverlay(); a blink at mid scope-in hides the
// rifle -> lens swap. The
// Steady aim feel (shared/aimFeel.js) has no blink: its body is up at twice the overlay, opaque
// before the rifle hides.

import { SCOPE_LENS, SCOPE_SURROUND } from '../../../../shared/scope.js';
import { scopeBlink } from '../../../../shared/aimFeel.js';
import { EV } from '../../../../shared/events.js';
import { leanRoll } from '../../../../shared/pose.js';
import { h, svg, flag, opacityCell, textCell, strCache, translateX, translateY } from './util.js';

/** Lens radius as a fraction of the canvas height, and the limit of the vignette's drift. */
const LENS = SCOPE_LENS;
const MAX_DRIFT = 0.04;
const SWAY = { x: 0, y: 0 };
/** The zoom readout stays fully on for HOLD seconds, then fades over FADE. */
const READOUT_HOLD = 1.2;
const READOUT_FADE = 0.25;
const zoomText = strCache((zoom) => `${zoom}×`);
/**
 * Peek & fire: the camera rolls leanRoll(view.lean) into a lean, and the lens picture with it. The
 * reticle turns by the same angle (in tenths of a degree, so a steady lean writes nothing) and walks
 * by the rifle's sway (the same quarter-pixel offset as the vignette), so it marks the bore. The
 * veil, ring and drift groups are circles about the lens centre and need no turn.
 */
const reticleTransform = (tenths, qx, qy) => {
  const walk = qx === 0 && qy === 0 ? '' : ` translate3d(${qx / 4}px,${qy / 4}px,0)`;
  const turn = tenths === 0 ? '' : ` rotate(${tenths / 10}deg)`;
  // Empty = the CSS' own translateX(-50%), the resting centre.
  return walk || turn ? `translateX(-50%)${walk}${turn}` : '';
};
const DEG_TENTHS = 1800 / Math.PI;

/** Reticle in a 1000 unit box (the canvas height) centred on the origin. */
function buildReticle(parent) {
  const art = svg('svg', { class: 'hud-scope__reticle', viewBox: '-500 -500 1000 1000', 'aria-hidden': 'true' }, parent);
  const fine = svg('g', { class: 'hud-scope__fine' }, art);
  const post = svg('g', { class: 'hud-scope__post' }, art);
  // The wires and posts run on past the lens edge; the reticle's clip-path cuts them there.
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
  // First child of the layer: everything else in the HUD draws over the scope.
  const el = h('div', 'hud-scope', null);
  hud.root.prepend(el);
  const body = h('div', 'hud-scope__body', el);
  h('div', 'hud-scope__veil', body);
  const lens = h('div', 'hud-scope__lens', body);
  const driftX = h('div', 'hud-scope__drift', lens);
  const driftY = h('div', 'hud-scope__drift', driftX);
  h('div', 'hud-scope__vignette', driftY);
  h('div', 'hud-scope__ring', body);
  const reticle = buildReticle(body);
  let rollTenths = 0;
  const readout = h('div', 'hud-scope__zoom', body);
  const setZoomText = textCell(readout, '');
  const blink = h('div', 'hud-scope__blink', el);

  const setOn = flag(el, 'is-on');
  const setBody = opacityCell(body, 0);
  const setBlink = opacityCell(blink, 0);
  const setReadout = opacityCell(readout, 0);
  body.style.opacity = '0';
  blink.style.opacity = '0';
  readout.style.opacity = '0';
  let lastX = 0;
  let lastY = 0;
  let lensPx = 0;
  let prevScope = 0;
  let prevZoom = 0;
  let readoutAge = READOUT_HOLD + READOUT_FADE;

  const writeVeil = () => {
    const raw = hud.ctx.settings?.get?.('scopeSurround');
    const v = typeof raw === 'number' ? raw : NaN;
    const veil = Number.isFinite(v) ? Math.min(SCOPE_SURROUND.max, Math.max(SCOPE_SURROUND.min, v)) : SCOPE_SURROUND.def;
    el.style.setProperty('--hud-veil', String(veil));
  };
  writeVeil();
  hud.on(EV.SETTINGS_CHANGED, (p) => {
    if (p && p.key === 'scopeSurround') writeVeil();
  });

  return {
    update(S) {
      const amount = S.scope;
      setOn(amount > 0);
      // The body as strongly as the lens is drawn (S.lens: the overlay itself in Classic).
      setBody(S.lens === undefined ? amount : S.lens);
      // Classic: peaks at 0.9 at overlay 0.5, where the viewmodel hides its rig. Steady: none.
      setBlink(scopeBlink(amount, S.feel));
      const zoom = amount > 0 ? S.game.getScopeZoom?.() || 0 : 0;
      if (amount > 0 && (prevScope <= 0 || zoom !== prevZoom)) readoutAge = 0;
      prevScope = amount;
      prevZoom = zoom;
      if (zoom > 0) {
        setZoomText(zoomText(zoom));
        readoutAge += S.dt;
        const fade = (readoutAge - READOUT_HOLD) / READOUT_FADE;
        setReadout(fade <= 0 ? 1 : 1 - fade);
      } else {
        setReadout(0);
      }
      if (amount <= 0) return;
      const roll = Math.round(leanRoll(S.view.lean || 0) * DEG_TENTHS);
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
      // Yaw sway to the left moves the vignette left; pitch sway up moves it up (screen y grows downward).
      const qx = Math.round(-x * 4);
      const qy = Math.round(-y * 4);
      const walked = qx !== lastX || qy !== lastY;
      if (qx !== lastX) {
        lastX = qx;
        driftX.style.transform = translateX(qx);
      }
      if (qy !== lastY) {
        lastY = qy;
        driftY.style.transform = translateY(qy);
      }
      // The reticle marks the bore: it walks by the rifle's sway (the vignette's own offset) and turns
      // with the lean, written only when one of them moved.
      if (walked || roll !== rollTenths) {
        rollTenths = roll;
        reticle.style.transform = reticleTransform(roll, qx, qy);
      }
    },
    reset() {},
  };
}
