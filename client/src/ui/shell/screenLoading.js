// Loading screen (CONTRACT 9.12), cinematic: the map's plate full-bleed, its
// name in huge thin capitals, what the mode asks of them, a rotating tip and a hairline for the world build (EV.LOAD_PROGRESS).

import './loading.css';
import { EV } from '../../../../shared/events.js';
import { GAME_NAME } from '../../../../shared/constants.js';
import { getMapMeta } from '../../../../shared/maps/index.js';
import { h, setText, pad2 } from './dom.js';
import { createKeyArt } from './keyart.js';
import { modeName, modeBrief, rulesLine, nextTipIndex, titleFit } from './model.js';
import { TIPS } from './copy.js';

const TIP_SECONDS = 7;
const TIP_FADE_MS = 180;

export function createLoadingScreen(ctx) {
  const mapName = h('h1.sh-loading__map');
  const mode = h('div.sh-loading__mode');
  const rules = h('div.sh-loading__rules');
  const brief = h('p.sh-loading__brief');
  const tipIndex = h('span.sh-loading__tipindex');
  const tipText = h('p.sh-loading__tiptext');
  const stage = h('span.sh-loading__stage');
  const percent = h('span.sh-loading__percent.sh-num');
  const fill = h('span.sh-loading__fill');
  // The map's still behind the briefing, drifting slowly while the world builds.
  const art = createKeyArt({ drift: true });

  let shown = false;
  let target = 0;
  let drawn = 0;
  let tip = -1;
  let tipTimer = 0;
  let swapTimer = null;

  function paintProgress(value) {
    drawn = value;
    fill.style.transform = `scaleX(${value.toFixed(4)})`;
    setText(percent, `${pad2(Math.round(value * 100))}%`);
  }

  function showTip(immediate) {
    tip = nextTipIndex(TIPS.length, tip);
    tipTimer = 0;
    const apply = () => {
      setText(tipIndex, `Tip ${pad2(tip + 1)}`);
      setText(tipText, TIPS[tip]);
      tipText.classList.remove('is-leaving');
    };
    clearTimeout(swapTimer);
    if (immediate) return apply();
    tipText.classList.add('is-leaving');
    swapTimer = setTimeout(apply, TIP_FADE_MS);
    return undefined;
  }

  function describe() {
    const match = ctx.game?.getMatch?.() || null;
    const meta = match ? getMapMeta(match.mapId) : null;
    const title = meta?.name || (match ? match.mapId : 'Deploying');
    setText(mapName, title);
    // B10: the CSS sizes the line by the name's length, so a long name shrinks instead of overflowing.
    mapName.style.setProperty('--sh-n', String(titleFit(title)));
    setText(mode, match ? modeName(match.mode) : '');
    setText(rules, match ? rulesLine(match.mode, match.scoreLimit, Math.round(match.timeLimitMs / 60000)) : '');
    setText(brief, match ? modeBrief(match.mode) : '');
    art.set(match?.mapId);
  }

  const el = h('div.sh-screen.sh-loading', null, [
    h('div.sh-loading__bg', null, [art.el, h('div.sh-loading__veil')]),
    h('header.sh-loading__top.sh-block', null, [h('span.sh-loading__kicker', { text: 'Deploying' }), h('span.sh-loading__brand', { text: GAME_NAME })]),
    h('div.sh-loading__main.sh-block', { style: '--sh-i: 1' }, [
      mapName,
      h('div.sh-loading__modeline', null, [h('i.sh-loading__chev', { 'aria-hidden': 'true' }), mode, h('span.sh-loading__sep', { 'aria-hidden': 'true' }), rules]),
      brief,
    ]),
    h('div.sh-loading__bottom.sh-block', { style: '--sh-i: 3' }, [
      h('div.sh-loading__tip', { 'aria-live': 'polite' }, [tipIndex, tipText]),
      h('div.sh-loading__progress', { role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100 }, [
        h('div.sh-loading__bar', null, [fill]),
        h('div.sh-loading__progresshead', null, [stage, percent]),
      ]),
    ]),
  ]);

  const offs = [
    ctx.events.on(EV.LOAD_PROGRESS, (p) => {
      target = Math.min(1, Math.max(0, Number(p.progress) || 0));
      if (p.label) setText(stage, p.label);
    }),
    ctx.events.on(EV.MATCH_INCOMING, () => {
      if (!shown) return;
      target = 0;
      paintProgress(0);
      setText(stage, 'Preparing the map');
      describe();
    }),
  ];

  return {
    el,
    show() {
      shown = true;
      target = 0;
      paintProgress(0);
      setText(stage, 'Preparing the map');
      describe();
      showTip(true);
    },
    hide() {
      shown = false;
      clearTimeout(swapTimer);
    },
    update(dt) {
      // Ease toward the reported progress so the bar never jumps (and never runs backwards within a load).
      if (drawn !== target) {
        const next = target < drawn ? target : drawn + (target - drawn) * Math.min(1, dt * 9);
        paintProgress(Math.abs(target - next) < 0.002 ? target : next);
      }
      tipTimer += dt;
      if (tipTimer >= TIP_SECONDS) showTip(false);
    },
    dispose() {
      for (const off of offs) off();
      clearTimeout(swapTimer);
    },
  };
}
