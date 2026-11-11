// Damage direction arcs: a tapered wedge around the centre of the screen whose
// crisp outer edge faces whoever hurt the local player. The bearing is
// re-evaluated every frame against the current view, so the arc stays on its
// source while the player turns; the fade itself runs on the compositor.

import { EV } from '../../../../shared/events.js';
import { h, svg, variant, rotateDeg, pulse } from './util.js';

const POOL = 4;
const LIFE_MS = 1500;
/**
 * Geometry in a 300 unit box around the aim point (the box is drawn 400 scaled
 * px wide, so the ring sits 112 px out: outside any hip-fire spread, inside the
 * medal line above and the score stack below).
 */
const R_OUT = 84;
const DEPTH = 12;
const HALF_SPAN = 27;
const RAD2DEG = 180 / Math.PI;
let gradientSeq = 0;

const pt = (deg, r) => {
  const a = ((deg - 90) * Math.PI) / 180;
  return `${(Math.cos(a) * r).toFixed(2)} ${(Math.sin(a) * r).toFixed(2)}`;
};

/**
 * The wedge, centred on "up": its outer edge is a true arc of radius R_OUT (the
 * side the shot came from); the inner edge bellies in by `depth` at the middle
 * and meets the outer edge at both tips.
 */
function wedgePath(halfSpan, depth) {
  const steps = 18;
  let d = `M${pt(-halfSpan, R_OUT)}A${R_OUT} ${R_OUT} 0 0 1 ${pt(halfSpan, R_OUT)}`;
  for (let i = steps - 1; i >= 1; i--) {
    const t = (i / steps) * 2 - 1;
    d += `L${pt(t * halfSpan, R_OUT - depth * Math.pow(1 - t * t, 0.85))}`;
  }
  return `${d}z`;
}

/** An open arc of radius `r`, `halfSpan` degrees either side of "up". */
function arcPath(halfSpan, r) {
  return `M${pt(-halfSpan, r)}A${r} ${r} 0 0 1 ${pt(halfSpan, r)}`;
}

export function createDamage(hud) {
  const el = h('div', 'hud-dmg', hud.fade);
  // One gradient for every arc: transparent toward the aim point, solid at the outer edge.
  const gradId = `hud-dmg-fill-${++gradientSeq}`;
  const defsSvg = svg('svg', { class: 'hud-dmg__defs', width: '0', height: '0', 'aria-hidden': 'true' }, el);
  const grad = svg('radialGradient', { id: gradId, gradientUnits: 'userSpaceOnUse', cx: '0', cy: '0', r: String(R_OUT) }, svg('defs', null, defsSvg));
  svg('stop', { offset: String((R_OUT - DEPTH) / R_OUT), 'stop-color': '#e5533c', 'stop-opacity': '0' }, grad);
  svg('stop', { offset: String((R_OUT - DEPTH * 0.45) / R_OUT), 'stop-color': '#e5533c', 'stop-opacity': '0.34' }, grad);
  svg('stop', { offset: '1', 'stop-color': '#e5533c', 'stop-opacity': '0.9' }, grad);

  const wedge = wedgePath(HALF_SPAN, DEPTH);
  const edge = arcPath(HALF_SPAN - 0.6, R_OUT);
  const second = arcPath(HALF_SPAN - 11, R_OUT + 4.4);
  const arcs = [];
  for (let i = 0; i < POOL; i++) {
    const node = h('div', 'hud-dmg__arc', el);
    const art = svg('svg', { viewBox: '-150 -150 300 300', 'aria-hidden': 'true' }, node);
    svg('path', { class: 'hud-dmg__wedge', d: wedge, fill: `url(#${gradId})` }, art);
    svg('path', { class: 'hud-dmg__keyline', d: edge }, art);
    svg('path', { class: 'hud-dmg__edge', d: edge }, art);
    // A second, shorter stroke outside the first marks a heavy hit.
    svg('path', { class: 'hud-dmg__keyline hud-dmg__second', d: second }, art);
    svg('path', { class: 'hud-dmg__edge hud-dmg__second', d: second }, art);
    arcs.push({
      node,
      setTone: variant(node),
      fade: pulse(art, [{ opacity: 0, transform: 'scale(1.1)' }, { opacity: 1, transform: 'scale(1)', offset: 0.07 }, { opacity: 1, transform: 'scale(1)', offset: 0.5 }, { opacity: 0, transform: 'scale(0.985)' }], { duration: LIFE_MS, easing: 'linear' }),
      attacker: 0,
      sx: 0,
      sz: 0,
      until: 0,
      key: -1,
    });
  }

  hud.on(EV.LOCAL_DAMAGED, (p) => {
    const view = hud.ctx.game?.getLocalView();
    if (!view) return;
    const dx = p.sx - view.x;
    const dz = p.sz - view.z;
    // Falls, the kill plane and the player's own grenade at their feet have no direction.
    if (!p.attackerId || dx * dx + dz * dz < 0.09) return;
    const now = hud.now();
    let pick = arcs[0];
    for (const arc of arcs) {
      if (arc.until > now && arc.attacker === p.attackerId) {
        pick = arc;
        break;
      }
      if (arc.until < pick.until) pick = arc;
    }
    pick.attacker = p.attackerId;
    pick.sx = p.sx;
    pick.sz = p.sz;
    pick.until = now + LIFE_MS;
    pick.key = -1;
    pick.setTone(p.damage >= 40 ? 'is-heavy' : '');
    pick.fade.play();
  });
  hud.on(EV.LOCAL_SPAWNED, clear);

  function clear() {
    for (const arc of arcs) {
      arc.until = 0;
      arc.fade.stop();
    }
  }

  return {
    update(S) {
      const view = S.view;
      for (let i = 0; i < POOL; i++) {
        const arc = arcs[i];
        if (arc.until <= S.now) continue;
        const dx = arc.sx - view.x;
        const dz = arc.sz - view.z;
        // Angle clockwise from straight ahead: forward = (-sin yaw, -cos yaw), right = (cos yaw, -sin yaw).
        const ahead = -dx * S.sinYaw - dz * S.cosYaw;
        const right = dx * S.cosYaw - dz * S.sinYaw;
        let deg = Math.atan2(right, ahead) * RAD2DEG;
        if (deg < 0) deg += 360;
        const key = Math.round(deg * 2) % 720;
        if (key !== arc.key) {
          arc.key = key;
          arc.node.style.transform = rotateDeg(key);
        }
      }
    },
    reset: clear,
  };
}
