// The killcam's frame (CONTRACT 9.13, 7.5 "Killcam"), a chunk of its own the HUD loads with the first
// online match: a thin letterbox, a small KILLCAM tag (and the shot's word in a two-shot: DROPPED, then
// FINISHED), who did it in the death card's quiet type, the gun and the health they had left and the
// medals they earned on you held for the moment, a 2 px progress hairline, the keys (skip, loadout), the
// killer's own small reticle and its hit ticks. Everything else of the HUD steps aside while it plays
// (the kill feed and the chat stay). All from game.getReplay(); writes only on change; motion is
// transform and opacity. The HUD's DOM helpers (util.js) come from index.js: this chunk imports none of the HUD's.

import './hudKillcam.css';

/** The tag's word and the plate's kicker per shot. */
const WORD = Object.freeze({ killed: '', dropped: 'Dropped', finished: 'Finished', bled: 'Dropped' });
const KICKER = Object.freeze({ killed: 'Killed by', dropped: 'Dropped by', finished: 'Finished by', bled: 'Dropped by' });
/** The moment's line comes in at this point of the clip (the slowed run into the kill). */
const MOMENT_AT = 0.62;

/**
 * The plate's line for the moment: the gun, the headshot, the health they had left; a bleed-out says so.
 * @param {any} r game.getReplay() @returns {string}
 */
export function momentLine(r) {
  if (r.label === 'bled') return 'Bled out';
  if (r.label === 'dropped') return '';
  const parts = [r.weapon];
  if (r.headshot) parts.push('Headshot');
  if (r.killerHp > 0) parts.push(`${r.killerHp} HP`);
  return parts.filter(Boolean).join('  ·  ');
}

/** The name on the plate this shot: the dropper's in a DROPPED shot (and a bleed-out's), else the killer's. */
export function plateName(r) {
  return r.label === 'dropped' || r.label === 'bled' ? r.dropperName || r.killerName : r.killerName;
}

/** @param {any} hud @param {any} u util.js's h, flag, textCell, scaleCell, pulse, boundKey */
export function createKillcam(hud, u) {
  const { h, flag, textCell, scaleCell, pulse, boundKey } = u;
  const ctx = hud.ctx;
  const el = h('div', 'hud-kc', hud.root);
  h('div', 'hud-kc__bar hud-kc__bar--top', el);
  const bottom = h('div', 'hud-kc__bar hud-kc__bar--bottom', el);
  const tag = h('div', 'hud-kc__tag', el);
  h('span', 'hud-kc__tagmain', tag, 'Killcam');
  const wordEl = h('span', 'hud-kc__word', tag);
  const setWord = textCell(wordEl);
  const setHasWord = flag(tag, 'has-word');

  const plate = h('div', 'hud-kc__plate', el);
  const setKicker = textCell(h('div', 'hud-kc__kicker', plate));
  const setName = textCell(h('div', 'hud-kc__name', plate));
  const momentEl = h('div', 'hud-kc__moment', plate);
  const setMoment = textCell(h('span', 'hud-kc__line', momentEl));
  const setMedals = textCell(h('span', 'hud-kc__medals', momentEl));
  const setMomentOn = flag(momentEl, 'is-on');

  const progress = h('div', 'hud-kc__progress', bottom);
  const setFill = scaleCell(h('i', null, progress));
  const keys = h('div', 'hud-kc__keys', bottom);
  const skipKey = h('span', 'hud-kc__key', keys);
  const setSkipKey = textCell(skipKey, 'Space');
  h('span', 'hud-kc__keylabel', keys, 'Skip');
  const boardKey = h('span', 'hud-kc__key', keys);
  const setBoardKey = textCell(boardKey, 'L');
  h('span', 'hud-kc__keylabel', keys, 'Loadout');

  const reticle = h('div', 'hud-kc__reticle', el);
  for (let i = 0; i < 4; i++) h('i', `hud-kc__tick hud-kc__tick--${i}`, reticle);
  const marker = h('div', 'hud-kc__marker', el);
  for (let i = 0; i < 4; i++) h('i', `hud-kc__x hud-kc__x--${i}`, marker);
  const tick = pulse(marker, [{ opacity: 1, transform: 'scale(1.15)' }, { opacity: 0, transform: 'scale(1)' }], { duration: 220 });

  const setOn = flag(el, 'is-on');
  const setRootKillcam = flag(hud.root, 'is-killcam');
  const setReticle = flag(reticle, 'is-on');
  let hits = 0;
  let shot = -1;
  let wasOn = false;

  return {
    /** @param {any} S the HUD's frame sample */
    update(S) {
      const r = S.game?.getReplay?.() || null;
      const on = !!r;
      setOn(on);
      setRootKillcam(on);
      if (!on) {
        wasOn = false;
        return;
      }
      if (!wasOn) {
        wasOn = true;
        hits = r.hits;
        shot = -1;
        setSkipKey(boundKey(ctx, 'jump', 'Space') || 'Space');
        setBoardKey(boundKey(ctx, 'loadout', 'L') || 'L');
      }
      if (r.shot !== shot) {
        shot = r.shot;
        const word = r.shots > 1 || r.label === 'bled' ? WORD[r.label] || '' : '';
        setWord(word);
        setHasWord(word !== '');
        setKicker(KICKER[r.label] || 'Killed by');
        setName(plateName(r));
        setMoment(momentLine(r));
        setMedals(r.label === 'dropped' ? '' : r.medals.join('  ·  '));
      }
      // The moment: the gun, the health left, the medals, as the clip slows into the kill.
      setMomentOn(r.label !== 'dropped' && (r.progress >= MOMENT_AT || r.held) && r.phase === 'play');
      setFill(r.progress);
      // The killer's reticle, off while it aims down its sights (its gun's sights are the aim) or through the scope.
      const subject = S.game?.getViewSubject?.();
      setReticle(!r.scoped && !!subject && subject.view.adsProgress < 0.5);
      if (r.hits !== hits) {
        hits = r.hits;
        tick.play();
      }
    },
    hidden() {
      setOn(false);
      setRootKillcam(false);
      wasOn = false;
    },
  };
}
