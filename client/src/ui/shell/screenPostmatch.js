// Post-match screen (CONTRACT 9.12): the outcome banner, the final tally, the
// MVP, the full scoreboard from MatchResult.rows and the countdown back to the
// lobby. The result is self-contained, so it survives players leaving.

import './postmatch.css';
import { EV } from '../../../../shared/events.js';
import { TEAM, TEAM_NAMES, TEAM_KEYS, POSTMATCH_MS } from '../../../../shared/constants.js';
import { getMapMeta } from '../../../../shared/maps/index.js';
import { h, icon, setText, pad2 } from './dom.js';
import { button } from './controls.js';
import { kicker } from './frame.js';
import { outcomeOf, reasonLabel, winnerLine, modeName, formatClock, kdRatio, ordinal, matchHonours } from './model.js';

const BANNER = { victory: 'Victory', defeat: 'Defeat', draw: 'Draw' };
/** How long the full-screen outcome holds before the results take over. */
const SLAM_MS = 1900;
const COLUMNS = [
  ['K', 'Kills', 'kills'],
  ['D', 'Deaths', 'deaths'],
  ['A', 'Assists', 'assists'],
  ['HS', 'Headshots', 'headshots'],
  ['Score', 'Score', 'score'],
];

function stat(label, value) {
  return h('div.sh-stat', null, [h('span.sh-stat__value.sh-num', { text: String(value) }), h('span.sh-stat__label', { text: label })]);
}

function board(rows, opts) {
  const head = h('tr', null, [
    h('th.sh-board__rank', { scope: 'col', text: '#' }),
    h('th.sh-board__name', { scope: 'col', text: opts.title }),
    ...COLUMNS.map(([short, long]) => h('th.sh-board__num', { scope: 'col', text: short, title: long })),
  ]);
  const body = rows.map((row, i) =>
    h(`tr${row.id === opts.you ? '.sh-board__row--self' : ''}${row.isBot ? '.sh-board__row--bot' : ''}`, null, [
      h('td.sh-board__rank.sh-num', { text: pad2(i + 1) }),
      h('td.sh-board__name', null, [
        h('span.sh-board__nametext', { text: row.name }),
        row.id === opts.you ? h('span.bl-tag', { text: 'You' }) : null,
        row.id === opts.mvp ? h('span.bl-tag.bl-tag--accent', { text: 'MVP' }) : null,
        row.isBot ? icon('bot', 'sh-board__bot') : null,
      ]),
      ...COLUMNS.map(([, , key]) => h(`td.sh-board__num.sh-num${key === 'score' ? '.sh-board__score' : ''}`, { text: String(row[key]) })),
    ]),
  );
  if (rows.length === 0) body.push(h('tr', null, [h('td.sh-board__empty', { colSpan: COLUMNS.length + 2, text: 'No operators finished on this side.' })]));
  return h(`table.sh-board${opts.team ? `.sh-board--${TEAM_KEYS[opts.team]}` : ''}`, null, [h('thead', null, [head]), h('tbody', null, body)]);
}

export function createPostmatchScreen(ctx) {
  const context = kicker('Match complete');
  const banner = h('h1.sh-post__banner');
  const line = h('div.sh-post__line');
  const tally = h('div.sh-post__tally');
  const mvp = h('aside.sh-post__mvp.bl-panel.bl-panel--ticks.sh-block', { style: '--sh-i: 2', 'aria-label': 'Most valuable player' });
  const yours = h('aside.sh-post__you.bl-panel.sh-block', { style: '--sh-i: 3', 'aria-label': 'Your match' });
  const honours = h('aside.sh-post__honours.bl-panel.sh-block', { style: '--sh-i: 4', 'aria-label': 'Match honours' });
  const boards = h('section.sh-post__boards.bl-panel.sh-block', { style: '--sh-i: 3', 'aria-label': 'Final scoreboard' });
  const countdown = h('span.sh-post__seconds.sh-num');
  const countFill = h('span');
  const right = h('div.sh-post__right', null, [boards, honours]);
  let outcome = '';
  let rendered = 0;
  let shownSeconds = -1;
  /** The length of this end screen: a public room shows it longer than a private one (POSTMATCH_PUBLIC_MS). */
  let countTotal = POSTMATCH_MS;
  let hasAwards = false;

  /** The honours strip is a bonus: it shows only where the scoreboard leaves room for it. */
  function fitHonours() {
    if (!el.isConnected) return;
    honours.classList.toggle('is-hidden', !hasAwards);
    if (!hasAwards) return;
    const fits = boards.scrollHeight <= boards.clientHeight + 1 && right.scrollHeight <= right.clientHeight + 1;
    honours.classList.toggle('is-hidden', !fits);
  }

  function render() {
    const r = ctx.game?.getResult?.();
    if (!r) return;
    rendered = r.matchId || 1;
    const you = ctx.game.getLocalId?.() || 0;
    const mine = r.rows.find((row) => row.id === you);
    const result = outcome || outcomeOf(r, you, mine ? mine.team : TEAM.NONE);
    el.dataset.outcome = result;
    setText(banner, BANNER[result] || BANNER.draw);
    setText(line, winnerLine(r));
    setText(slamWord, BANNER[result] || BANNER.draw);
    setText(slamLine, r.mode === 'tdm' ? `${r.teamScores[0]}  —  ${r.teamScores[1]}` : winnerLine(r));
    setText(context, `${reasonLabel(r.reason)}  /  ${getMapMeta(r.mapId)?.name || r.mapId}  /  ${modeName(r.mode)}  /  ${formatClock(r.durationMs)}`);

    if (r.mode === 'tdm') {
      tally.replaceChildren(
        h('div.sh-post__side.sh-post__side--alpha', null, [h('span.sh-post__team', { text: TEAM_NAMES[TEAM.ALPHA] }), h('span.sh-post__points.sh-num', { text: String(r.teamScores[0]) })]),
        h('span.sh-post__versus', { 'aria-hidden': 'true' }),
        h('div.sh-post__side.sh-post__side--bravo', null, [h('span.sh-post__points.sh-num', { text: String(r.teamScores[1]) }), h('span.sh-post__team', { text: TEAM_NAMES[TEAM.BRAVO] })]),
      );
    } else {
      const lead = r.rows[0];
      tally.replaceChildren(
        h('div.sh-post__side', null, [h('span.sh-post__team', { text: 'Top kills' }), h('span.sh-post__points.sh-num', { text: String(lead ? lead.kills : 0) })]),
      );
    }

    const best = r.rows.find((row) => row.id === r.mvpId);
    mvp.replaceChildren(
      kicker('Most valuable player'),
      ...(best
        ? [
            h('div.sh-post__mvpname', null, [h('span', { text: best.name }), best.team ? h(`span.bl-tag.sh-post__mvpteam--${TEAM_KEYS[best.team]}`, { text: TEAM_NAMES[best.team] }) : null]),
            h('div.sh-post__mvpscore', null, [h('span.sh-post__mvppoints.sh-num', { text: String(best.score) }), h('span.sh-stat__label', { text: 'Score' })]),
            h('div.sh-post__mvpstats', null, [
              stat('Kills', best.kills),
              stat('Deaths', best.deaths),
              stat('Assists', best.assists),
              stat('Headshots', best.headshots),
              stat('Best streak', best.bestStreak),
              stat('K / D', kdRatio(best.kills, best.deaths)),
            ]),
          ]
        : [h('p.sh-note', { text: 'Nobody put points on the board this match.' })]),
    );

    // The local player's own line, unless the MVP card already says it all.
    const place = mine ? r.rows.indexOf(mine) + 1 : 0;
    yours.classList.toggle('is-hidden', !mine || mine.id === r.mvpId);
    if (mine) {
      yours.replaceChildren(
        h('div.sh-post__youhead', null, [kicker('Your match'), h('span.sh-post__place.sh-num', { text: `${ordinal(place)} of ${r.rows.length}` })]),
        h('div.sh-post__youstats', null, [stat('Score', mine.score), stat('Kills', mine.kills), stat('Deaths', mine.deaths), stat('Assists', mine.assists)]),
      );
    }

    const awards = matchHonours(r.rows);
    hasAwards = awards.length > 0;
    honours.replaceChildren(
      kicker('Match honours'),
      h('div.sh-post__awards', null, awards.map((a) =>
        h('div.sh-post__award', null, [
          h('span.sh-post__awardvalue.sh-num', { text: String(a.value) }),
          h('span.sh-post__awardtext', null, [
            h('span.sh-post__awardlabel', { text: a.label }),
            h(`span.sh-post__awardname${a.team ? `.sh-post__awardname--${TEAM_KEYS[a.team]}` : ''}`, { text: a.id === you ? `${a.name} (you)` : a.name }),
          ]),
        ]),
      )),
    );

    boards.classList.toggle('sh-post__boards--dense', r.rows.length > 9);
    if (r.mode === 'tdm') {
      boards.classList.add('sh-post__boards--teams');
      boards.replaceChildren(
        board(r.rows.filter((row) => row.team === TEAM.ALPHA), { title: TEAM_NAMES[TEAM.ALPHA], team: TEAM.ALPHA, you, mvp: r.mvpId }),
        board(r.rows.filter((row) => row.team === TEAM.BRAVO), { title: TEAM_NAMES[TEAM.BRAVO], team: TEAM.BRAVO, you, mvp: r.mvpId }),
      );
    } else {
      boards.classList.remove('sh-post__boards--teams');
      boards.replaceChildren(board(r.rows, { title: 'Operator', team: 0, you, mvp: r.mvpId }));
    }
    fitHonours();
  }

  // The outcome lands first, full screen and at once (the "slam"), then
  // gives way to the results. A click or any key skips it.
  const slamWord = h('div.sh-post__slamword');
  const slamLine = h('div.sh-post__slamline');
  const slam = h('div.sh-post__slam', { 'aria-hidden': 'true' }, [h('div.sh-post__slambar'), slamWord, slamLine]);
  const playAgain = button('Play again', { variant: 'primary', size: 'lg', icon: 'reload', sound: 'confirm', onClick: () => ctx.events.emit(EV.UI_START_MATCH, {}) });
  const waitNote = h('span.sh-post__wait', { text: 'Waiting for the host' });
  let slamTimer = 0;
  const endSlam = () => {
    clearTimeout(slamTimer);
    slamTimer = 0;
    el.classList.remove('is-slam');
  };

  const el = h('div.sh-screen.sh-post', null, [
    h('div.sh-post__shade.sh-block'),
    h('header.sh-post__head.sh-block', { style: '--sh-i: 0' }, [h('div.sh-post__titles', null, [context, banner, line]), tally]),
    h('div.sh-post__body', null, [h('div.sh-post__left', null, [mvp, yours]), right]),
    h('footer.sh-post__foot.sh-block', { style: '--sh-i: 4' }, [
      button('Leave room', { variant: 'danger', icon: 'exit', sound: 'back', onClick: () => ctx.events.emit(EV.UI_LEAVE_ROOM, {}) }),
      h('div.sh-post__actions', null, [
        h('div.sh-post__return', null, [
          h('div.sh-post__returntext', null, [h('span', { text: 'Lobby in' }), countdown]),
          h('div.bl-bar.bl-bar--neutral.sh-post__returnbar', null, [countFill]),
        ]),
        waitNote,
        playAgain,
      ]),
    ]),
    slam,
  ]);
  el.addEventListener('pointerdown', () => {
    if (slamTimer) endSlam();
  });

  function syncHost() {
    const host = !!ctx.game?.isHost?.();
    playAgain.classList.toggle('is-hidden', !host);
    waitNote.classList.toggle('is-hidden', host);
  }

  const offs = [
    ctx.events.on(EV.MATCH_END, (p) => {
      outcome = p.outcome || '';
      if (el.isConnected) render();
    }),
    ctx.events.on(EV.RESIZE, fitHonours),
    ctx.events.on(EV.HOST_CHANGED, syncHost),
  ];
  const onKey = () => {
    if (slamTimer) endSlam();
  };
  window.addEventListener('keydown', onKey);
  offs.push(() => window.removeEventListener('keydown', onKey));

  return {
    el,
    show() {
      rendered = 0;
      shownSeconds = -1;
      countTotal = POSTMATCH_MS;
      setText(countdown, '');
      countFill.style.transform = 'scaleX(1)';
      syncHost();
      render();
      el.classList.add('is-slam');
      clearTimeout(slamTimer);
      slamTimer = setTimeout(endSlam, SLAM_MS);
    },
    hide() {
      outcome = '';
      endSlam();
    },
    update() {
      const r = ctx.game?.getResult?.();
      if (!r) return;
      // A client that finished loading after the match ended gets its result a moment later.
      if (!rendered) render();
      const left = Math.max(0, r.returnAt - (ctx.game.getServerTime?.() || 0));
      const seconds = Math.ceil(left / 1000);
      if (left > countTotal) countTotal = left;
      if (seconds !== shownSeconds) {
        shownSeconds = seconds;
        setText(countdown, String(seconds));
        countFill.style.transform = `scaleX(${Math.min(1, left / countTotal).toFixed(3)})`;
      }
    },
    dispose() {
      clearTimeout(slamTimer);
      for (const off of offs) off();
    },
  };
}
