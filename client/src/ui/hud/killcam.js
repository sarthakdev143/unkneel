// The killcam's frame (CONTRACT 9.13, 7.5 "Killcam"), a chunk of its own the HUD loads with the first
// online match: a thin letterbox, a small KILLCAM tag, who did it in the death card's quiet type, the gun and
// the health they had left and the
// medals they earned on you held for the moment, a 2 px progress hairline, the keys (skip, loadout), the
// killer's own small reticle and its hit ticks. Everything else of the HUD steps aside while it plays
// (the kill feed and the chat stay). All from game.getReplay(); writes only on change; motion is
// transform and opacity. The HUD's DOM helpers (util.js) come from index.js: this chunk imports none of the HUD's.
//
// Play of the Match (7.5 "Play of the Match", `kind` 'potm') is the same frame with its own words: a title card
// first (black, PLAY OF THE MATCH, the player's name, what the moment was: the replay's guns are made under it),
// then the letterbox with PLAY OF THE MATCH in the brass, the name and the moment's words over the bottom bar, the
// skip key alone (no loadout), and at the end the frame fades to black for the Debrief. The kill feed steps aside
// too. With the pointer free (the jump key reaches the game only in game mode) its key or a tap skips it here.

import './hudKillcam.css';
import { momentLine, plateName, potmLine } from './killcamText.js';
import { createClipRecorder } from '../../game/clipRecorder.js';
import { EV } from '../../../../shared/events.js';
import { kitPanelFor } from '../../../../shared/economy.js';
import { padButton } from '../../core/bindings.js';

/** The plate's kicker: who did it. */
const KICKER = 'Killed by';
/** The moment's line comes in at this point of the clip (the slowed run into the kill). */
const MOMENT_AT = 0.62;
/** Play of the Match's title. */
export const POTM_TITLE = 'Play of the Match';

/** The match's outcome in caps: the card's big word. The same string for the same outcome, so the HUD's steady state allocates nothing. */
const OUTCOME_WORDS = Object.freeze({ victory: 'VICTORY', defeat: 'DEFEAT', draw: 'DRAW' });
const outcomeWord = (outcome) => OUTCOME_WORDS[outcome] || '';

/** @param {any} hud @param {any} u util.js's h, flag, textCell, scaleCell, pulse, boundKey */
export function createKillcam(hud, u) {
  const { h, flag, textCell, scaleCell, pulse, boundKey } = u;
  const ctx = hud.ctx;
  const el = h('div', 'hud-kc', hud.root);
  h('div', 'hud-kc__bar hud-kc__bar--top', el);
  const bottom = h('div', 'hud-kc__bar hud-kc__bar--bottom', el);
  const tag = h('div', 'hud-kc__tag', el);
  const setTagMain = textCell(h('span', 'hud-kc__tagmain', tag), 'Killcam');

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
  const boardLabel = h('span', 'hud-kc__keylabel', keys);
  const setBoardLabel = textCell(boardLabel, 'Loadout');
  const setBoardKeyOff = flag(boardKey, 'is-off');
  const setBoardLabelOff = flag(boardLabel, 'is-off');
  // Play of the Match's clip (7.5): the download, offered once its recording has stopped (below).
  const saveClipEl = h('a', 'hud-kc__save', keys, 'Save clip');
  saveClipEl.setAttribute('download', 'unkneel-potm.webm');
  const setSaveOff = flag(saveClipEl, 'is-off', true);
  // A tap on Save is a download, never the frame's tap-to-skip.
  saveClipEl.addEventListener('pointerdown', (e) => { e.stopPropagation?.(); });
  saveClipEl.addEventListener('click', (e) => { e.stopPropagation?.(); });
  // The canvas filmed while the moment plays (the renderer's, or the page's #gl canvas: the same element).
  const clipRecorder = createClipRecorder({ canvas: () => ctx.engine?.renderer?.domElement || ctx.dom?.canvas || null });
  let clipGen = 0;
  let clipTried = false;
  let clipSpikes = 0;
  function clearClip() {
    clipGen++;
    clipRecorder.dispose();
    saveClipEl.setAttribute('href', '');
    setSaveOff(true);
  }
  /** Stop the recording and offer it: the blob URL is held until the next replay or the HUD leaves the match. */
  function keepClip() {
    const gen = clipGen;
    clipRecorder.stop().then((c) => {
      if (!c || gen !== clipGen) return;
      saveClipEl.setAttribute('href', c.url);
      saveClipEl.setAttribute('download', c.filename);
      setSaveOff(false);
    });
  }

  const reticle = h('div', 'hud-kc__reticle', el);
  for (let i = 0; i < 4; i++) h('i', `hud-kc__tick hud-kc__tick--${i}`, reticle);
  const marker = h('div', 'hud-kc__marker', el);
  for (let i = 0; i < 4; i++) h('i', `hud-kc__x hud-kc__x--${i}`, marker);
  const tick = pulse(marker, [{ opacity: 1, transform: 'scale(1.15)' }, { opacity: 0, transform: 'scale(1)' }], { duration: 220 });

  // Play of the Match's title card (over everything of the frame) and the black it fades out to.
  const card = h('div', 'hud-kc__card', el);
  const cardInner = h('div', 'hud-kc__cardin', card);
  const setCardLabel = textCell(h('div', 'hud-kc__cardlabel', cardInner));
  // The match's outcome, the card's big word: VICTORY, DEFEAT or DRAW (the end-of-match moment, 7.5).
  const setCardOutcome = textCell(h('div', 'hud-kc__cardoutcome', cardInner));
  h('i', 'hud-kc__cardrule', cardInner);
  const setCardName = textCell(h('div', 'hud-kc__cardname', cardInner));
  const setCardWords = textCell(h('div', 'hud-kc__cardwords', cardInner));
  const black = h('div', 'hud-kc__black', el);
  const setCard = flag(card, 'is-on');
  /** The outcome moment's card stands on the battlefield, not on a black screen. */
  const setCardOver = flag(card, 'is-over');
  const setBlack = flag(black, 'is-on');
  const setCardWin = flag(cardInner, 'is-win');
  const setCardLoss = flag(cardInner, 'is-loss');

  const setOn = flag(el, 'is-on');
  const setPotm = flag(el, 'is-potm');
  const setPlaying = flag(el, 'is-playing');
  const setRootKillcam = flag(hud.root, 'is-killcam');
  const setRootPotm = flag(hud.root, 'is-potm');
  const setReticle = flag(reticle, 'is-on');
  let hits = 0;
  let shot = -1;
  let lastKind = null;
  /** The slow-motion beat's amount, as last written to the card (the HUD writes only on change). */
  let slowWritten = -1;
  /** Play of the Match is playing its replay (the skip of a free pointer applies). */
  let potmPlaying = false;
  /** Any replay is on screen (a touch tap skips a regular killcam too: no jump button while dead). */
  let replayOn = false;

  const skipNow = () => ctx.events?.emit?.(EV.UI_SKIP_REPLAY, {});
  /** The jump key's codes as bound (Space by default), and Enter. */
  function skipCodes() {
    const row = (ctx.input?.getBindings?.() || []).find((b) => b.action === 'jump');
    return new Set([...(row?.codes || ['Space']), 'Enter', 'NumpadEnter']);
  }
  let codes = null;
  const onKey = (e) => {
    if (!potmPlaying || e.repeat || e.altKey || e.ctrlKey || e.metaKey) return;
    // Typed into a field (the chat) is no skip; a captured pointer is the game's (its jump key is read there).
    const tag = e.target && e.target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    if (ctx.input?.isPointerLocked?.()) return;
    if (!(codes || (codes = skipCodes())).has(e.code)) return;
    e.preventDefault();
    skipNow();
  };
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') window.addEventListener('keydown', onKey);
  el.addEventListener('pointerdown', () => {
    if (potmPlaying || replayOn) skipNow();
  });

  return {
    /** @param {any} S the HUD's frame sample */
    update(S) {
      const r = S.game?.getReplay?.() || null;
      const on = !!r;
      replayOn = on;
      const isPotm = on && r.kind === 'potm';
      const isFinale = on && r.kind === 'finale';
      const staged = isPotm || isFinale;
      setOn(on);
      setPotm(staged);
      setRootKillcam(on);
      setRootPotm(staged);
      if (!on) {
        // The replay is gone with no outro (a skip): its recording is thrown away, and a kept clip's URL released.
        if (clipRecorder.recording || clipRecorder.clip) clearClip();
        lastKind = null;
        potmPlaying = false;
        slowWritten = -1;
        setCard(false);
        setCardOver(false);
        setBlack(false);
        setPlaying(false);
        return;
      }
      // A handoff can happen in one frame, with both clips on shot zero.
      if (lastKind !== r.kind) {
        lastKind = r.kind;
        clipTried = false;
        clipSpikes = 0;
        if (!isFinale && (clipRecorder.clip || clipRecorder.recording)) clearClip();
        hits = r.hits;
        shot = -1;
        codes = null;
        // The keys row speaks the last-used device's controls (CRITIQUE 10.14): a pad's fixed buttons
        // (core/bindings.js, CONTRACT 7.8) and a tap on touch; keyboard bindings only for kbm.
        const touch = S.device === 'touch';
        const pad = S.device === 'gamepad';
        setSkipKey(touch ? 'Tap' : pad ? (padButton({ id: 'jump' }) || '') : (boundKey(ctx, 'jump', 'Space') || 'Space'));
        setBoardKey(touch ? '' : pad ? (padButton({ id: 'loadout' }) || '') : (boundKey(ctx, 'loadout', 'L') || 'L'));
        // The economy (6.9): in an economy match the key opens the buy board, so the prompt says Buy.
        const buy = kitPanelFor(S.game?.getMatch?.()?.mode, ctx.session?.offline) === 'buy';
        setBoardLabel(buy ? 'Buy' : 'Loadout');
        // Play of the Match (the match is over): no loadout key. Touch has no loadout button either.
        const noBoard = staged || touch;
        setBoardKeyOff(noBoard);
        setBoardLabelOff(noBoard);
        if (isPotm) {
          setCardName(r.subjectName || r.killerName || '');
          setCardWords(potmLine(r));
        }
      }
      // Play of the Match: its card until the cut is over (the replay's first frame, its uploads, drawn under it), then
      // the frame; the black at the end of its hold.
      const title = isPotm && (r.phase === 'title' || r.phase === 'cut');
      // The card: the Play of the Match's over the world (black, its title), the outcome moment's over the
      // battlefield it stands on (the same type, a scrim under it).
      setCard(title || isFinale);
      setCardOver(isFinale);
      if (isFinale) {
        setCardLabel(r.cardLabel || '');
        setCardName(r.cardName || '');
        setCardWords(r.cardWords || '');
        // The slow-motion beat (CONTRACT 7.5): the world dims under the card as the time comes down.
        const slow = Math.round((r.slow || 0) * 40) / 40;
        if (slow !== slowWritten) {
          slowWritten = slow;
          card.style.setProperty('--hud-kc-slow', String(slow));
        }
      } else if (isPotm) {
        setCardLabel(POTM_TITLE);
      }
      // The letterbox's tag names the feature. It is written here, every frame the replay is on: the kind can
      // change under the HUD (the killcam gives way to the moment) without the HUD ever seeing the frame between.
      setTagMain(isFinale ? (r.cardLabel || 'Match End') : (isPotm ? POTM_TITLE : 'Killcam'));
      // The end-of-match card: the outcome's word over the moment (the match's result, 7.5).
      if (staged) {
        const outcome = outcomeWord(r.outcome);
        setCardOutcome(outcome);
        setCardWin(outcome === 'VICTORY');
        setCardLoss(outcome === 'DEFEAT');
      }
      setPlaying(!title);
      setBlack(isPotm && !!r.outro);
      potmPlaying = staged && (isFinale || r.phase === 'play');
      // Play of the Match's clip (7.5): film the play phase (never the title/cut) to the replay's end.
      // A replay that played out is followed by the outcome moment, and the Save offers through it; a
      // replay ended another way (a skip goes straight to the Debrief, the `!on` branch) keeps nothing.
      // Two long frames while filming throw it away (an encode that hitches the replay is worse than no
      // clip). Silent throughout: clipRecorder never throws.
      if (isPotm && r.phase === 'play') {
        if (!clipTried && !clipRecorder.recording && !clipRecorder.clip) {
          clipTried = true;
          clipSpikes = 0;
          const low = ctx.engine?.getQuality?.()?.preset === 'low' || ctx.params?.quality === 'low';
          if (!low) clipRecorder.start();
        }
        if (clipRecorder.recording && !r.outro && (S.dt || 0) > 0.12 && ++clipSpikes >= 2) clipRecorder.abort();
      } else if (clipRecorder.recording) {
        if (isFinale) keepClip();
        else clipRecorder.abort();
      }
      if (r.shot !== shot) {
        shot = r.shot;
        if (isFinale) {
          setKicker('');
          setName('');
        } else if (isPotm) {
          setKicker('');
          setName(r.subjectName || r.killerName || '');
          setMoment(potmLine(r));
          setMedals('');
        } else {
          setKicker(KICKER);
          setName(plateName(r));
          setMoment(momentLine(r));
          setMedals(r.medals.join('  ·  '));
        }
      }
      // The moment: the gun, the health left, the medals, as the clip slows into the kill (Play of the Match: its words throughout).
      setMomentOn(isPotm ? r.phase === 'play' : (r.progress >= MOMENT_AT || r.held) && r.phase === 'play');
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
      if (clipRecorder.clip || clipRecorder.recording) clearClip();
      // Leaving the match after Play of the Match: its black stays under the HUD's own fade (the Debrief comes over it).
      const keepBlack = black.classList.contains('is-on');
      setOn(keepBlack);
      setCard(false);
      setCardOver(false);
      setPlaying(false);
      setRootKillcam(false);
      setRootPotm(false);
      lastKind = null;
      potmPlaying = false;
      if (!keepBlack) setBlack(false);
    },
    dispose() {
      if (typeof window !== 'undefined') window.removeEventListener?.('keydown', onKey);
      clearClip();
    },
  };
}
