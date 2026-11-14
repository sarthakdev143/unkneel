// The Settings preview of the crosshair: the HUD's .bl-xhair figure (structure in CONTRACT 10.3,
// maths in shared/crosshair.js) drawn twice, on a bright and a dark plate. The shell never imports
// HUD modules, so this builds the same elements itself from the same shared functions.

import {
  crosshairFigure, crosshairVars, crosshairGap, crosshairRingRadius, crosshairMarkPath,
} from '../../../../shared/crosshair.js';
import { h } from './dom.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const ARMS = ['r', 'd', 'l', 'u'];
/** A viewBox of 1000 CSS px centred on the aim point, as in the HUD. */
const BOX = '-500 -500 1000 1000';
/** The preview shows the assault rifle's figure for Auto, with no spread, at scale 1. */
const AUTO_CLASS = 'ar';

function svgEl(tag, attrs, parent) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const key of Object.keys(attrs)) node.setAttribute(key, attrs[key]);
  if (parent) parent.append(node);
  return node;
}

/** A ring or mark part: an svg holding the outline element under the line element. */
function part(cls, tag, attrs) {
  const box = svgEl('svg', { class: `bl-xhair__${cls}`, viewBox: BOX, 'aria-hidden': 'true' });
  const shadow = svgEl(tag, { class: `bl-xhair__${cls}shadow`, ...attrs }, box);
  const line = svgEl(tag, { class: `bl-xhair__${cls}line`, ...attrs }, box);
  return { box, shapes: [shadow, line] };
}

function buildFigure() {
  const arms = ARMS.map((dir) => h(`b.bl-xhair__arm.bl-xhair__arm--${dir}`, null, [h('i')]));
  const ring = part('ring', 'circle', { r: '0', pathLength: '100' });
  const mark = part('mark', 'path', { d: '' });
  const el = h('div.bl-xhair', null, [...arms, h('i.bl-xhair__dot'), ring.box, mark.box]);
  return { el, inners: arms.map((a) => a.children[0]), ring: ring.shapes, mark: mark.shapes, figure: '' };
}

/** @returns {{el: HTMLElement, update(values: Record<string, any>): void}} */
export function createCrosshairPreview() {
  const figures = [buildFigure(), buildFigure()];
  const el = h('div.sh-xhair', { role: 'img', 'aria-label': 'Crosshair preview' }, [
    h('div.sh-xhair__plate.sh-xhair__plate--light', null, [figures[0].el]),
    h('div.sh-xhair__plate.sh-xhair__plate--dark', null, [figures[1].el]),
  ]);

  function draw(f, values) {
    const vars = crosshairVars(values);
    for (const name of Object.keys(vars)) f.el.style.setProperty(name, vars[name]);
    const shape = crosshairFigure(values.crosshairStyle, AUTO_CLASS, false);
    if (shape.figure !== f.figure) {
      if (f.figure) f.el.classList.remove(f.figure);
      f.el.classList.add(shape.figure);
      f.figure = shape.figure;
    }
    f.el.classList.toggle('is-dotted', shape.dot || values.crosshairDot);
    const gap = Math.round(crosshairGap(values, 0, 1));
    for (const inner of f.inners) inner.style.transform = `translate3d(${gap}px,0,0)`;
    const r = String(Math.round(crosshairRingRadius(f.figure, gap, values, 1) * 100) / 100);
    for (const c of f.ring) c.setAttribute('r', r);
    const d = crosshairMarkPath(f.figure, gap, values, 1);
    for (const p of f.mark) p.setAttribute('d', d);
  }

  return {
    el,
    update(values) {
      for (const f of figures) draw(f, values);
    },
  };
}
