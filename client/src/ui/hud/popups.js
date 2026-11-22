// Score popups and medals. The lines that earned points stack under the
// crosshair, newest on top, below a running total for the current flurry (the
// total carries the points; a line is its words). A kill of yours names the
// player it took ("Eliminated Brandt"): KILL arrives just before its SCORE_POPUP.
// Medals take one line above the crosshair, one after another: a burst of three
// is read as three, not as a pile.

import { EV } from '../../../../shared/events.js';
import { h, textCell, intCell, flag, pulse } from './util.js';
import { createList } from './list.js';

const ROWS = 4;
const LIFE_MS = 2600;
/** A medal alone on screen stays this long; with more waiting each gets the short turn. */
const MEDAL_MS = 2200;
const MEDAL_QUEUED_MS = 950;
const MEDAL_LEAVE_MS = 160;
const MEDAL_QUEUE = 8;
/** Points earned closer together than this add up in the total. */
const TOTAL_WINDOW_MS = 3200;
const LABELS = {
  KILL: 'Kill',
  HEADSHOT: 'Headshot kill',
  ASSIST: 'Assist',
  'KILL CONFIRMED': 'Kill confirmed',
  'KILL DENIED': 'Kill denied',
  // RISE: a drop earns no points (only eliminations score); a finish names its victim like a kill.
  DROPPED: 'Dropped',
  FINISH: 'Finished',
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
    createItem: () => ({ label: '' }),
    createCells(row) {
      return { setLabel: textCell(h('span', 'hud-pop__label', row)) };
    },
    render(c, item) {
      c.setLabel(item.label);
    },
    enter: [{ opacity: 0, transform: 'translate3d(-10px,0,0)' }, { opacity: 1, transform: 'translate3d(0,0,0)' }],
  });

  // ------------------------------------------------------------------ medals ---
  const medal = h('div', 'hud-medal', hud.fade);
  h('i', 'hud-medal__rule', medal);
  h('i', 'hud-medal__pip', medal);
  const setMedalName = textCell(h('span', 'hud-medal__name', medal));
  h('i', 'hud-medal__pip', medal);
  h('i', 'hud-medal__rule', medal);
  const setMedalOn = flag(medal, 'is-on');
  const medalEnter = pulse(medal, [{ opacity: 0, transform: 'scale(1.22)' }, { opacity: 1, transform: 'scale(1)' }], { duration: 200 });
  /** Names waiting their turn: a fixed ring, nothing allocated per medal. */
  const queue = new Array(MEDAL_QUEUE).fill('');
  let queueHead = 0;
  let queueLen = 0;
  /** 0 idle, 1 showing, 2 fading out before the next one. */
  let medalPhase = 0;
  let medalAt = 0;
  let medalUntil = 0;

  function showMedal(name, now) {
    setMedalName(name);
    setMedalOn(true);
    medalEnter.play();
    medalPhase = 1;
    medalAt = now;
    medalUntil = now + (queueLen > 0 ? MEDAL_QUEUED_MS : MEDAL_MS);
  }

  function updateMedal(now) {
    if (medalPhase === 0 || now < medalUntil) return;
    if (medalPhase === 1) {
      setMedalOn(false);
      medalPhase = 2;
      medalUntil = now + MEDAL_LEAVE_MS;
      return;
    }
    if (queueLen > 0) {
      const name = queue[queueHead];
      queueHead = (queueHead + 1) % MEDAL_QUEUE;
      queueLen -= 1;
      showMedal(name, now);
    } else {
      medalPhase = 0;
    }
  }

  function clearMedals() {
    queueLen = 0;
    medalPhase = 0;
    setMedalOn(false);
    medalEnter.stop();
  }

  /** The player your last kill took, until its SCORE_POPUP names them ('' = none waiting). */
  let victim = '';
  hud.on(EV.KILL, (p) => {
    victim = p.killerRelation === 'self' && p.killerId !== p.victimId ? String(p.victimName || '') : '';
  });
  /** RISE: the player your last drop put on its knees, until its SCORE_POPUP names them. */
  let dropped = '';
  hud.on(EV.PLAYER_DOWNED, (p) => {
    dropped = p.byRelation === 'self' && !p.local ? String(p.name || '') : '';
  });

  let sum = 0;
  let sumUntil = 0;
  let points = 0;
  let label = '';
  const fillRow = (item) => {
    item.label = label;
  };

  hud.on(EV.SCORE_POPUP, (p) => {
    const now = hud.now();
    points = p.points | 0;
    const named = victim !== '' && (p.label === 'KILL' || p.label === 'HEADSHOT' || p.label === 'FINISH');
    label = named
      ? p.label === 'KILL' ? `Eliminated ${victim}` : p.label === 'FINISH' ? `Finished ${victim}` : `Headshot · ${victim}`
      : p.label === 'DROPPED' && dropped !== '' ? `Dropped ${dropped}` : LABELS[p.label] || String(p.label || '');
    if (named) victim = '';
    if (p.label === 'DROPPED') dropped = '';
    rows.push(fillRow, now);
    if (points > 0) {
      sum = now < sumUntil ? sum + points : points;
      sumUntil = now + TOTAL_WINDOW_MS;
      setTotal(sum);
      setTotalOn(true);
      totalBump.play();
    }
  });
  hud.on(EV.MEDAL, (p) => {
    const name = String(p.name || '');
    if (!name) return;
    const now = hud.now();
    if (medalPhase === 0) {
      showMedal(name, now);
      return;
    }
    if (queueLen === MEDAL_QUEUE) return;
    queue[(queueHead + queueLen) % MEDAL_QUEUE] = name;
    queueLen += 1;
    // Someone is waiting: the medal on screen gives up the rest of its long turn.
    if (medalPhase === 1) medalUntil = Math.min(medalUntil, Math.max(now + 250, medalAt + MEDAL_QUEUED_MS));
  });

  return {
    update(S) {
      rows.update(S.now);
      updateMedal(S.now);
      if (sumUntil !== 0 && S.now >= sumUntil) {
        sumUntil = 0;
        setTotalOn(false);
      }
    },
    reset() {
      rows.clear();
      clearMedals();
      sumUntil = 0;
      setTotalOn(false);
    },
  };
}
