// Score popups. The lines that earned points stack under the crosshair, newest on top, each with its
// points ("+100  Eliminated Brandt" over "+25  Headshot": streaks; the game sends a kill's bonus first),
// below a running total for the current flurry. A kill of yours names the player it took: KILL arrives just before its SCORE_POPUP.
// The medals are the medal HUD's stamp (medals.js, a chunk loaded with the match), not this module's.

import { EV } from '../../../../shared/events.js';
import { h, textCell, intCell, flag, pulse, strCache } from './util.js';
import { createList } from './list.js';

const ROWS = 4;
const LIFE_MS = 2600;
/** "+100": a line's points (cached: nothing allocated per popup). */
const PTS = strCache((n) => (n > 0 ? `+${n}` : ''));
/** Points earned closer together than this add up in the total. */
const TOTAL_WINDOW_MS = 3200;
const LABELS = {
  KILL: 'Kill',
  HEADSHOT: 'Headshot',
  ASSIST: 'Assist',
  'KILL CONFIRMED': 'Kill confirmed',
  'KILL DENIED': 'Kill denied',
};

export function createPopups(hud) {
  const el = h('div', 'hud-pop', hud.fade);
  const total = h('div', 'hud-pop__total', el);
  h('span', 'hud-pop__plus', total, '+');
  const setTotal = intCell(h('span', null, total), 0);
  const setTotalOn = flag(total, 'is-on');
  const totalBump = pulse(total, [{ transform: 'scale(1.22)' }, { transform: 'scale(1)' }], { duration: 200 });

  const rows = createList({
    parent: el,
    className: 'hud-poplist',
    size: ROWS,
    life: LIFE_MS,
    insert: 'start',
    rowVar: 'var(--hud-pop-row)',
    // Each line is its words: the total above it carries the points.
    createItem: () => ({ label: '', points: 0 }),
    createCells(row) {
      return { setPts: textCell(h('span', 'hud-pop__pts', row)), setLabel: textCell(h('span', 'hud-pop__label', row)) };
    },
    render(c, item) {
      c.setPts(PTS(item.points));
      c.setLabel(item.label);
    },
    enter: [{ opacity: 0, transform: 'translate3d(-10px,0,0)' }, { opacity: 1, transform: 'translate3d(0,0,0)' }],
  });

  /** The player your last kill took, until its SCORE_POPUP names them ('' = none waiting). */
  let victim = '';
  hud.on(EV.KILL, (p) => {
    victim = p.killerRelation === 'self' && p.killerId !== p.victimId ? String(p.victimName || '') : '';
  });

  let sum = 0;
  let sumUntil = 0;
  let points = 0;
  let label = '';
  const fillRow = (item) => {
    item.label = label;
    item.points = points;
  };

  hud.on(EV.SCORE_POPUP, (p) => {
    const now = hud.now();
    points = p.points | 0;
    const named = victim !== '' && p.label === 'KILL';
    label = named ? `Eliminated ${victim}` : LABELS[p.label] || String(p.label || '');
    if (named) victim = '';
    rows.push(fillRow, now);
    if (points > 0) {
      sum = now < sumUntil ? sum + points : points;
      sumUntil = now + TOTAL_WINDOW_MS;
      setTotal(sum);
      setTotalOn(true);
      totalBump.play();
    }
  });
  return {
    update(S) {
      rows.update(S.now);
      if (sumUntil !== 0 && S.now >= sumUntil) {
        sumUntil = 0;
        setTotalOn(false);
      }
    },
    reset() {
      rows.clear();
      sumUntil = 0;
      setTotalOn(false);
    },
  };
}
