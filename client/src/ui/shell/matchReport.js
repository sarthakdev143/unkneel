// The Match report's view (CONTRACT 9.12, 2026-11-23; the model is reportModel.js): four tabs,
// SUMMARY · MEDALS · WEAPONS · SCOREBOARD, SUMMARY first. MEDALS (streaks) is the medal reel: opened, your
// medals land one at a time, the commonest first and the rarest last, each with its sound (the audio
// plays the same plan on its own clock: opts.reel), all within REEL_SPAN; a fresh input or another tab
// lands them all at once and lets the sound go (opts.stopReel). Under reduced motion they simply stand. Its own chunk: screenPostmatch import()s this when a
// match starts loading (and again on show, should that have failed), so none of it is in the first load.
//
// Never empty and never moving on: the report stays until the player leaves the screen. SUMMARY comes
// in once (the K / D / A counting up, the grid cell by cell, the honours) when motion is allowed; its
// final numbers are in the tree from the first frame, and the entrance only hides what has not come
// yet (`is-playing`), so under reduced motion, a skip, a tab change or a stalled clock it simply
// stands, complete. Motion is opacity and transform only.

import './report.css';
import { TEAM, TEAM_NAMES, isTeamMode } from '../../../../shared/constants.js';
import { scoreUnit } from '../modeGoal.js';
import { getMapMeta } from '../../../../shared/maps/index.js';
import { h, setText, setClass } from './dom.js';
import { reasonLabel, modeName, formatClock } from './model.js';
import { REPORT_TABS, stepTab, reportSummary, reportMedals, reportWeapons, boardColumns, summaryPlan, summarySample, summarySounds } from './reportModel.js';

/** One team's (or everyone's) final table: a head, then a hairline row a player. */
function board(rows, opts) {
  const cols = boardColumns(!!opts.wide, opts.mode);
  const head = h('div.sh-pb__head', null, [
    h(`span.sh-pb__name${opts.tone ? `.is-${opts.tone}` : ''}`, { text: opts.title }),
    opts.total === undefined ? null : h('span.sh-pb__totalwrap', null, [
      h('b.sh-pb__total.sh-num', { text: String(opts.total) }),
      opts.totalLabel ? h('span.sh-pb__totallabel', { text: opts.totalLabel }) : null,
    ]),
  ]);
  const colRow = h('div.sh-pb__cols', null, [h('span', { text: 'Player' }), ...cols.map(([short, long]) => h('span', { text: short, title: long }))]);
  const body = rows.map((row) =>
    h(`div.sh-pb__row${row.id === opts.you ? '.is-you' : ''}${row.isBot ? '.is-bot' : ''}`, null, [
      h('span.sh-pb__who', null, [
        h('span.sh-pb__player', { text: row.name, title: row.name }),
        row.id === opts.you ? h('small.sh-pb__mark', { text: 'You' }) : null,
        row.id === opts.mvp ? h('small.sh-pb__mark', { text: 'MVP' }) : null,
      ]),
      ...cols.map(([, , key]) => h('span.sh-num', { text: String(Number.isFinite(row[key]) ? row[key] : 0) })),
    ]),
  );
  if (rows.length === 0) body.push(h('p.sh-pb__empty', { text: 'Nobody finished on this side.' }));
  // The grid must have a track for every cell the columns make: the wide board carries one figure more.
  const variant = opts.wide ? '.sh-pb--wide' : '';
  return h(`section.sh-pb${variant}`, { 'aria-label': opts.title }, [head, colRow, ...body]);
}

/** The Graveyard debrief line: wave reached, time survived, the dead put down, the survivors. */
export function zombieScoreLine(z, nameOf) {
  const mins = Math.floor(z.survivalMs / 60000);
  const secs = Math.floor((z.survivalMs % 60000) / 1000);
  const mmss = `${mins}:${String(secs).padStart(2, '0')}`;
  const table = (z.survivors || []).map((s) => `${nameOf(s.id) || 'Operator'} — ${s.kills} kills`).join(' · ');
  return `WAVE REACHED ${z.waveReached} · SURVIVED ${mmss} · ${z.eliminated} ELIMINATED · ${z.revives} REVIVES${table ? ` — ${table}` : ''}`;
}

/**
 * @param {{sound: (id: string) => void, base?: string, reel?: (medals: Record<string, number>) => void, stopReel?: () => void}} opts
 *   the shell's UI sounds; the public folder's base; the medal reel's sound (ctx.audio.playMedalReel) and its stop
 */
export function createMatchReport(opts) {
  const base = opts.base || './';
  // --------------------------------------------------------------- tabs ---
  // The tabs are not stops of the screen's Up / Down walk (the buttons are): a click, Left / Right
  // anywhere on the screen, or a pad's bumpers switch them. A click leaves the focus where it was.
  const tabs = REPORT_TABS.map((t) =>
    h('button.sh-rp__tab', {
      type: 'button', role: 'tab', tabindex: '-1', id: `sh-rp-tab-${t.id}`, 'aria-controls': `sh-rp-${t.id}`, data: { tab: t.id, sound: 'toggle' },
      onmousedown: (e) => e.preventDefault(),
      onclick: () => setTab(t.id),
    }, [
      h('span', { text: t.label }),
    ]),
  );
  const meta = h('span.sh-rp__meta');
  const head = h('div.sh-rp__head', null, [h('div.sh-rp__tabs', { role: 'tablist', 'aria-label': 'Match report' }, tabs), meta]);

  const panel = (id, children) => h(`section.sh-rp__panel.sh-rp__${id}`, { id: `sh-rp-${id}`, role: 'tabpanel', 'aria-labelledby': `sh-rp-tab-${id}` }, children);
  const kda = h('div.sh-rp__kda.sh-rp__beat');
  const grid = h('div.sh-rp__grid');
  const honours = h('div.sh-rp__honours');
  const summary = panel('summary', [kda, grid, honours]);
  const weaponList = h('div.sh-rp__wlist');
  const weapons = panel('weapons', [weaponList]);
  const boards = h('div.sh-rp__boards');
  const boardPanel = panel('board', [boards]);
  const medalList = h('div.sh-rp__mlist');
  const medalsPanel = panel('medals', [medalList]);
  const panels = { summary, medals: medalsPanel, weapons, board: boardPanel };
  const el = h('div.sh-rp', { 'aria-label': 'Match report' }, [head, summary, medalsPanel, weapons, boardPanel]);

  // ---------------------------------------------------------------- state ---
  let tab = 'summary';
  /** SUMMARY's entrance: the plan, its clock, the last time it was painted (each sound once). */
  let plan = null;
  let startAt = 0;
  let last = -1;
  let playing = false;
  /** @type {HTMLElement[]} the K / D / A row, the cells, the honours, in the order they come */
  let beats = [];
  /** @type {Array<{el: HTMLElement, value: number, text: string}>} */
  let counters = [];

  // ---------------------------------------------------------------- MEDALS ---
  /** The reel: its plan, its elements in landing order, its clock; it plays once a result, on its first opening. */
  let reel = { plan: [], medals: {}, items: [], startAt: 0, playing: false, played: false };
  let motion = true;
  let clock = 0;
  function renderMedals(result, me) {
    const m = reportMedals(result, me);
    const items = m.plan.map((p) =>
      h(`div.sh-rp__medal.is-${p.tier}`, { data: { medal: p.id } }, [
        h('span.sh-rp__mrow', null, [
          h('span.sh-rp__mname', { text: p.name }),
          p.count > 1 ? h('b.sh-rp__mcount.sh-num', { text: `×${p.count}` }) : null,
        ]),
        p.desc ? h('span.sh-rp__mdesc', { text: p.desc }) : null,
      ]),
    );
    medalList.replaceChildren(...(items.length ? items : [h('p.sh-pb__empty', { text: 'No medals this match. The next one is yours.' })]));
    reel = { plan: m.plan, medals: m.medals, items, startAt: 0, playing: false, played: false };
  }
  function startReel(now) {
    if (reel.played) return;
    reel.played = true;
    if (!motion || reel.items.length === 0) {
      for (const it of reel.items) setClass(it, 'is-in', true);
      return;
    }
    reel.playing = true;
    reel.startAt = now;
    for (const it of reel.items) setClass(it, 'is-in', false);
    setClass(medalList, 'is-playing', true);
    opts.reel?.(reel.medals);
    paintReel(now);
  }
  function paintReel(now) {
    if (!reel.playing) return;
    const t = (now - reel.startAt) / 1000;
    let all = true;
    reel.plan.forEach((p, i) => {
      const on = t >= p.at;
      if (!on) all = false;
      if (reel.items[i].classList.contains('is-in') !== on) setClass(reel.items[i], 'is-in', on);
    });
    if (all) endReel(false);
  }
  /** Every medal landed; `cut`: the sound let go too (a skip, another tab). */
  function endReel(cut) {
    if (!reel.playing) return;
    reel.playing = false;
    for (const it of reel.items) setClass(it, 'is-in', true);
    setClass(medalList, 'is-playing', false);
    if (cut) opts.stopReel?.();
  }

  function setTab(id, quiet = true) {
    if (!panels[id]) return;
    // Away from SUMMARY its entrance is over: back on it, everything stands.
    if (id !== 'summary') finish();
    if (id !== 'medals') endReel(true);
    tab = id;
    if (id === 'medals') startReel(clock);
    for (const b of tabs) {
      const on = b.dataset.tab === id;
      setClass(b, 'is-active', on);
      b.setAttribute('aria-selected', String(on));
    }
    for (const [key, p] of Object.entries(panels)) if (p.hidden !== (key !== id)) p.hidden = key !== id;
    if (!quiet) opts.sound('toggle');
  }

  /** The entrance to its end: every beat in, every number final, nothing hidden any more. */
  function finish() {
    if (!playing) return;
    playing = false;
    for (const c of counters) setText(c.el, c.text);
    for (const b of beats) setClass(b, 'is-in', true);
    setClass(el, 'is-playing', false);
  }

  function renderSummary(result, me) {
    const s = reportSummary(result, me);
    beats = [kda];
    counters = [];
    if (!s) {
      kda.replaceChildren(h('p.sh-pb__empty', { text: 'You did not finish this match.' }));
      grid.replaceChildren();
      honours.replaceChildren();
      return 0;
    }
    kda.replaceChildren(
      ...s.kda.map((f) => {
        const n = h('b.sh-rp__big.sh-num', { text: String(f.value) });
        counters.push({ el: n, value: f.value, text: String(f.value) });
        return h('span.sh-rp__fig', { data: { key: f.key } }, [n, h('span.sh-rp__label', { text: f.label })]);
      }),
    );
    let cells = 0;
    grid.replaceChildren(
      ...s.grid.map((row) =>
        h('div.sh-rp__gridrow', null, row.map((c) => {
          const cell = h('div.sh-rp__cell.sh-rp__beat', { data: { key: c.key } }, [h('span.sh-rp__label', { text: c.label }), h('b.sh-rp__val.sh-num', { text: c.text })]);
          beats.push(cell);
          cells++;
          return cell;
        })),
      ),
    );
    honours.replaceChildren(
      ...s.honours.map((m) => {
        const chip = h('span.sh-rp__honour.sh-rp__beat', { data: { key: m.key } }, [h('i.sh-rp__htick', { 'aria-hidden': 'true' }), h('span', { text: m.label })]);
        beats.push(chip);
        return chip;
      }),
    );
    honours.hidden = s.honours.length === 0;
    return cells;
  }

  function renderWeapons(result, me) {
    const list = reportWeapons(result, me);
    // A long list (many weapons) gets dense rows, so it stays on the screen.
    setClass(weaponList, 'is-dense', list.length > 5);
    if (list.length === 0) {
      weaponList.replaceChildren(h('p.sh-pb__empty', { text: 'No weapon used this match.' }));
      return;
    }
    const cols = h('div.sh-rp__wrow.sh-rp__wcols', null, [h('span', { text: 'Weapon' }), h('span', { text: 'Kills' }), h('span', { text: 'Accuracy' }), h('span', { text: 'Headshots', title: 'Headshot kills' }), h('span', { text: 'Damage' })]);
    weaponList.replaceChildren(
      cols,
      ...list.map((w) =>
        h('div.sh-rp__wrow', { data: { weapon: w.id } }, [
          h('span.sh-rp__wwho', null, [
            h('span.sh-rp__wart', null, [h('img.sh-rp__wimg', { src: base + w.art, alt: '', draggable: false, decoding: 'async' })]),
            h('span.sh-rp__wname', { text: w.name }),
          ]),
          h('b.sh-rp__val.sh-num', { text: w.kills }),
          h('b.sh-rp__val.sh-num', { text: w.accuracy }),
          h('b.sh-rp__val.sh-num', { text: w.headshots }),
          h('b.sh-rp__val.sh-num', { text: w.damage }),
        ]),
      ),
    );
  }

  function renderBoard(r, me) {
    const mine = r.rows.find((row) => row.id === me);
    const ownTeam = mine ? mine.team : TEAM.NONE;
    const tone = (team) => (ownTeam === TEAM.NONE ? (team === TEAM.ALPHA ? 'friend' : 'foe') : team === ownTeam ? 'friend' : 'foe');
    const teams = isTeamMode(r.mode);
    // The team's number is what the mode's score counts (6.4): the kills (Classic), the rounds won
    // (Demolition) or the points held (Stronghold), and the board said so nowhere - the owner's read of it
    // as broken math. The head names it now.
    const label = teams ? scoreUnit(r.mode).toUpperCase() : '';
    if (teams) {
      boards.replaceChildren(
        board(r.rows.filter((row) => row.team === TEAM.ALPHA), { title: TEAM_NAMES[TEAM.ALPHA], tone: tone(TEAM.ALPHA), total: r.teamScores[0], totalLabel: label, mode: r.mode, you: me, mvp: r.mvpId }),
        board(r.rows.filter((row) => row.team === TEAM.BRAVO), { title: TEAM_NAMES[TEAM.BRAVO], tone: tone(TEAM.BRAVO), total: r.teamScores[1], totalLabel: label, mode: r.mode, you: me, mvp: r.mvpId }),
      );
    } else {
      boards.replaceChildren(board(r.rows, { title: 'Players', tone: '', mode: r.mode, you: me, mvp: r.mvpId, wide: true }));
    }
    setClass(boards, 'is-teams', teams);
    // Team boards are never dense: six rows a side fit, and both boards keep one row height (firstrun-1).
    setClass(boards, 'is-dense', !teams && r.rows.length > 8);
  }

  return {
    el,
    /**
     * Lays out a result. `fresh` (a match shown for the first time on this screen): SUMMARY opens and
     * (motion allowed) comes in from `now`. Otherwise (the same result again) it keeps its tab and its clock.
     * @param {any} result @param {number} me @param {{motion: boolean, now: number, fresh: boolean}} how
     */
    render(result, me, how) {
      const fresh = !!how.fresh;
      motion = !!how.motion;
      clock = how.now;
      if (fresh) renderMedals(result, me);
      // Why it ended, where, what, how long: over every tab.
      setText(meta, `${reasonLabel(result.reason, result.mode)} · ${getMapMeta(result.mapId)?.name || result.mapId} · ${modeName(result.mode)} · ${formatClock(result.durationMs)}`);
      renderWeapons(result, me);
      renderBoard(result, me);
      if (!fresh) {
        // Rebuilt in place: the entrance goes on from where it was (or everything stands).
        const cells = renderSummary(result, me);
        if (playing) plan = summaryPlan(cells, beats.length - 1 - cells);
        paint(how.now, true);
        if (!playing) for (const b of beats) setClass(b, 'is-in', true);
        return;
      }
      const cells = renderSummary(result, me);
      setTab('summary');
      plan = summaryPlan(cells, beats.length - 1 - cells);
      startAt = how.now;
      last = -1;
      playing = !!how.motion && counters.length > 0;
      setClass(el, 'is-playing', playing);
      setClass(el, 'is-entering', !!how.motion);
      if (playing) {
        for (const b of beats) setClass(b, 'is-in', false);
        for (const c of counters) setText(c.el, '0');
        paint(how.now, false);
      } else {
        for (const b of beats) setClass(b, 'is-in', true);
      }
    },
    /** Every frame: SUMMARY's entrance (the beats that are up, the count, a sound per beat passed). */
    update(now, silent = false) {
      clock = now;
      paint(now, silent);
      paintReel(now);
    },
    /** The entrance (and the medal reel) to its end at once (a fresh input). */
    skip() {
      finish();
      endReel(true);
    },
    /** The tab shown ('summary', 'weapons', 'board'). */
    tab: () => tab,
    /** Shows tab `id`. @param {string} id @param {boolean} [quiet] no sound (a click plays its own) */
    setTab: (id, quiet = true) => setTab(id, quiet),
    /** The next (1) or previous (-1) tab, round the ends, with the tab sound. */
    step(dir) {
      setTab(stepTab(tab, dir), false);
    },
    /** Whether SUMMARY's entrance, or the medal reel, is still running. */
    playing: () => playing || reel.playing,
    /** The Graveyard debrief line (M14): wave reached, time survived, the dead put down, the survivors. */
    zombieLine: (z, nameOf) => zombieScoreLine(z, nameOf),
  };

  function paint(now, silent) {
    if (!playing || !plan) return;
    const t = now - startAt;
    const s = summarySample(plan, t);
    for (let i = 0; i < beats.length; i++) {
      const on = i < s.shown;
      if (beats[i].classList.contains('is-in') !== on) setClass(beats[i], 'is-in', on);
    }
    for (const c of counters) setText(c.el, String(Math.round(c.value * s.count)));
    if (!silent && t > last) {
      // One beat a frame is heard; a frame that jumped several (a hidden tab, a hitch) plays nothing.
      const ids = summarySounds(plan, last, t);
      if (ids.length === 1 && !s.done) opts.sound(ids[0]);
    }
    last = Math.max(last, t);
    if (s.done) finish();
  }
}
