// Challenges (CONTRACT 9.12): Home's CHALLENGES tile opens this small dialog. Today's challenges
// (at most three) and, when the server has them, this week's: each a row with its name, "N / M", the
// XP it pays and its progress as a bar under it; a done one says "Done" with a check mark. Never a
// checkbox (an empty square read as something to tick). Each group says when it resets. Under today's
// three, the daily set (progression, 2026-11-29): "All three", what is left ("2 to go") or Done, and
// what finishing the set pays (DAILY_SET_XP). Nothing to press but the ✕ (Esc, a pad's B).

import './challenges.css';
import { EV } from '../../../../shared/events.js';
import { h, setClass, setText } from './dom.js';
import { dialog } from './frame.js';
import { uiIcon } from './phosphor.js';
import { DAILY_SET_XP } from '../../../../shared/progression.js';
import { challengeGroups, formatXp } from './model.js';

/** The daily set row: what all three pay (DAILY_SET_XP), whether today's is done, how many are left. @param {any} profile */
export function dailySet(profile) {
  const days = profile && Array.isArray(profile.challenges) ? profile.challenges.filter((c) => c.period === 'daily') : [];
  if (!days.length) return null;
  const left = days.filter((c) => !c.done).length;
  return { xp: DAILY_SET_XP, done: left === 0, left };
}

const LOADING = 'Loading challenges…';
const NO_SERVER = 'Challenges need a server.';
const WAITING = 'Waiting for the server.';
const NOTHING = 'No challenges today.';

export function createChallengesPanel(ctx, shell) {
  const list = h('div.sh-chl__groups');
  const empty = h('p.sh-chl__empty', { text: LOADING });
  const view = dialog({ name: 'challenges', kicker: 'Progression', title: 'Challenges', width: 520, body: [list, empty], onClose: () => shell.closePanel(true) });
  let key = '';

  /** What the one line under the groups says from the signals the shell already has. */
  function emptyLine(profile) {
    if (ctx.session?.offline) return NO_SERVER;
    if (ctx.net?.getStatus?.() !== 'open') return WAITING;
    return profile ? NOTHING : LOADING;
  }

  function row(c) {
    const progress = Math.max(0, Math.min(c.progress, c.target));
    const fill = h('i.sh-chl__fill');
    fill.style.transform = `scaleX(${(c.target > 0 ? progress / c.target : 0).toFixed(3)})`;
    const count = c.done ? [uiIcon('check', 'sh-chl__check'), h('span', { text: 'Done' })] : [h('span', { text: `${progress} / ${c.target}` })];
    return h(`div.sh-chl__row${c.done ? '.is-done' : ''}`, { role: 'listitem' }, [
      h('span.sh-chl__name', { text: c.label }),
      h('span.sh-chl__count.sh-num', null, count),
      h('span.sh-chl__xp.sh-num', { text: `+${formatXp(c.xp)} XP` }),
      h('span.sh-chl__bar', { 'aria-hidden': 'true' }, [fill]),
    ]);
  }

  /** The daily set: all three done pays the bonus once. */
  function setRow(set) {
    const count = set.done ? [uiIcon('check', 'sh-chl__check'), h('span', { text: 'Done' })] : [h('span', { text: `${set.left} to go` })];
    return h(`div.sh-chl__row.sh-chl__set${set.done ? '.is-done' : ''}`, { role: 'listitem' }, [
      h('span.sh-chl__name', { text: 'All three' }),
      h('span.sh-chl__count.sh-num', null, count),
      h('span.sh-chl__xp.sh-num', { text: `+${formatXp(set.xp)} XP` }),
    ]);
  }

  function paint() {
    const profile = ctx.game?.getProfile?.() || null;
    const groups = challengeGroups(profile, Date.now());
    const set = dailySet(profile);
    const line = emptyLine(profile);
    const next = JSON.stringify([line, set, groups.map((g) => [g.title, g.resets, g.rows.map((c) => [c.id, c.label, c.progress, c.target, c.xp, c.done])])]);
    if (next === key) return;
    key = next;
    setText(empty, line);
    list.replaceChildren(
      ...groups.map((g) =>
        h(`section.sh-chl__group.sh-chl__group--${g.period}`, { 'aria-label': g.title }, [
          h('div.sh-chl__head', null, [h('span.sh-chl__title', { text: g.title }), h('span.sh-chl__resets', { text: g.resets })]),
          h('div.sh-chl__rows', { role: 'list' }, [...g.rows.map(row), ...(g.period === 'daily' && set ? [setRow(set)] : [])]),
        ]),
      ),
    );
    setClass(empty, 'is-hidden', groups.length > 0);
  }

  const off = ctx.events.on(EV.PROFILE, () => {
    if (view.el.isConnected) paint();
  });
  let clockAt = 0;

  return {
    el: view.el,
    focusTarget: () => view.box,
    show() {
      key = '';
      paint();
    },
    hide() {},
    update() {
      // The reset clocks move once a minute; a second is plenty.
      const now = performance.now();
      if (now - clockAt < 1000) return;
      clockAt = now;
      paint();
    },
    dispose: off,
  };
}
