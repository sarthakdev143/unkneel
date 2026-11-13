// Loading screen (CONTRACT 9.12): where the player is going, what the mode
// asks of them, a plan of the map, a rotating field note and the progress of
// the world build (EV.LOAD_PROGRESS).

import './loading.css';
import { EV } from '../../../../shared/events.js';
import { getMapMeta, loadMap } from '../../../../shared/maps/index.js';
import { h, setText, pad2 } from './dom.js';
import { kicker } from './frame.js';
import { drawBlueprint } from './blueprint.js';
import { createKeyArt } from './keyart.js';
import { modeName, modeBrief, rulesLine, nextTipIndex } from './model.js';
import { TIPS } from './copy.js';

const TIP_SECONDS = 7;
const TIP_FADE_MS = 180;

export function createLoadingScreen(ctx) {
  const mapName = h('h1.sh-loading__map');
  const mode = h('div.sh-loading__mode');
  const rules = h('div.sh-loading__rules');
  const blurb = h('p.sh-loading__blurb');
  const brief = h('p.sh-loading__brief');
  const plan = h('canvas.sh-loading__plan', { 'aria-hidden': 'true' });
  const tipIndex = h('div.sh-kicker');
  const tipText = h('p.sh-loading__tiptext');
  const stage = h('span.sh-loading__stage');
  const percent = h('span.sh-loading__percent.sh-num');
  const fill = h('span');
  // The map's still behind the briefing, drifting slowly while the world builds.
  const art = createKeyArt({ drift: true });

  let shown = false;
  let target = 0;
  let drawn = 0;
  let tip = -1;
  let tipTimer = 0;
  let swapTimer = null;
  let planMap = null;
  let planKey = '';
  let token = 0;

  function paintProgress(value) {
    drawn = value;
    fill.style.transform = `scaleX(${value.toFixed(4)})`;
    setText(percent, `${pad2(Math.round(value * 100))}%`);
  }

  function showTip(immediate) {
    tip = nextTipIndex(TIPS.length, tip);
    tipTimer = 0;
    const apply = () => {
      setText(tipIndex, `Field note ${pad2(tip + 1)}`);
      setText(tipText, TIPS[tip]);
      tipText.classList.remove('is-leaving');
    };
    clearTimeout(swapTimer);
    if (immediate) return apply();
    tipText.classList.add('is-leaving');
    swapTimer = setTimeout(apply, TIP_FADE_MS);
    return undefined;
  }

  function drawPlan() {
    if (!shown || !planMap) return;
    const key = `${planMap.id}|${plan.clientWidth}x${plan.clientHeight}`;
    if (key === planKey) return;
    const k = Number(getComputedStyle(plan).getPropertyValue('--sh-k')) || 1;
    if (drawBlueprint(plan, planMap, { mode: ctx.game?.getMatch?.()?.mode, scale: k })) {
      planKey = key;
      plan.classList.add('is-active');
    }
  }

  function describe() {
    const match = ctx.game?.getMatch?.() || null;
    const meta = match ? getMapMeta(match.mapId) : null;
    setText(mapName, meta?.name || (match ? match.mapId : 'Deploying'));
    setText(mode, match ? modeName(match.mode) : '');
    setText(rules, match ? rulesLine(match.mode, match.scoreLimit, Math.round(match.timeLimitMs / 60000)) : '');
    setText(blurb, meta?.blurb || '');
    setText(brief, match ? modeBrief(match.mode) : '');
    art.set(match?.mapId);
    // The plan is a bonus: the map is the one the app is loading anyway (cached), and a failure just leaves it out.
    planMap = null;
    planKey = '';
    plan.classList.remove('is-active');
    if (!match) return;
    const mine = ++token;
    loadMap(match.mapId).then(
      (def) => {
        if (mine !== token) return;
        planMap = def;
        drawPlan();
      },
      () => {},
    );
  }

  const el = h('div.sh-screen.sh-loading', null, [
    h('div.sh-loading__bg.sh-block', null, [art.el, h('div.sh-loading__veil')]),
    h('div.sh-loading__planwrap.sh-block', { style: '--sh-i: 2' }, [plan]),
    h('div.sh-loading__main.sh-block', { style: '--sh-i: 1' }, [kicker('Deploying to'), mapName, h('div.sh-loading__modeline', null, [mode, rules]), blurb, brief]),
    h('div.sh-loading__bottom.sh-block', { style: '--sh-i: 3' }, [
      h('div.sh-loading__tip', { 'aria-live': 'polite' }, [tipIndex, tipText]),
      h('div.sh-loading__progress', { role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100 }, [h('div.sh-loading__progresshead', null, [stage, percent]), h('div.bl-bar.sh-loading__bar', null, [fill])]),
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
    ctx.events.on(EV.RESIZE, () => {
      planKey = '';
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
      token++;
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
      if (planMap && !planKey) drawPlan();
    },
    dispose() {
      for (const off of offs) off();
      clearTimeout(swapTimer);
    },
  };
}
