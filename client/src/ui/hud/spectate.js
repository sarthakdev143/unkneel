// While dead: spectating a living teammate, and the persistent life-streak numeral.
// - Spectate: the local player dead (a Demolition elimination above all, where there is no respawn
//   until the round opens) watches a living teammate's eye (cameraRig's 'spectate' mode) instead of
//   only their own corpse. This widget owns the target: it publishes it as `ctx.spectateId` (the one
//   context the rig and the HUD share) and cycles it with the bindable `spectateNext` action
//   (INPUT_ACTION, default N — core/input routes it like loadout; it used to hardcode KeyN here).
//   When the watched teammate dies, the next living one takes over automatically; with none living
//   the death camera is all there is.
// - Touch / pad: the watching line carries a small NEXT button while it is up, because the touch
//   layer goes away while dead. A tap routes through input.setTouchButton('spectateNext') exactly
//   like a touch button (chat_all precedent), so the one INPUT_ACTION handler above stays the only
//   cycling path; without an input that knows the call (previews), the tap cycles directly.
// - Camera: the line's CAM button cycles the rig's spectator camera; its label is derived from
//   getSpectateCamMode() whenever that state changes, never written as a copy by the button.
// - Streak: a persistent numeral under the killfeed, fed by the kill event's `streak` field (the
//   killer's life streak after that kill) for the local player's own kills, cleared by death.
//   Shown from 2: at 0/1 it would only ever say what the feed just said.

import './hudSpectate.css';
import { EV } from '../../../../shared/events.js';
import { h, textCell, flag, upper } from './util.js';

/** The life streak a numeral is worth showing (2: the first streak there is). */
const STREAK_MIN = 2;

/**
 * The living teammates a dead player may watch, in roster order: alive remote views on the local
 * player's team (in a mode without sides there are none: enemy views only).
 * @param {any} game the ctx.game facade
 * @returns {any[]}
 */
function livingTeammates(game) {
  const you = game?.getLocalId?.() || 0;
  const mine = game?.getTeamOf?.(you) || 0;
  const views = game?.getRemotePlayers?.() || [];
  const out = [];
  for (const v of views) {
    if (!v || !v.alive || v.id === you) continue;
    const mate = mine ? (game.getTeamOf(v.id) || 0) === mine : v.enemy === false;
    if (mate) out.push(v);
  }
  return out;
}

/** @param {any} hud */
export function createSpectate(hud) {
  // ---- the watching line (the bounty line's slot under the minimap: never up at the same time) --
  const watch = h('div', 'hud-watch', hud.fade);
  watch.setAttribute('aria-live', 'polite');
  const setWatchText = textCell(watch);
  const nextBtn = h('button', 'hud-watch__next', watch, 'NEXT');
  nextBtn.type = 'button';
  nextBtn.setAttribute('aria-label', 'Spectate next player');
  nextBtn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    const input = hud.ctx?.input;
    if (typeof input?.setTouchButton === 'function') input.setTouchButton('spectateNext', true, 'spectate-next');
    else {
      // No input to route through (preview/fake): cycle here, under the INPUT_ACTION handler's guards.
      if (!hud.isShown()) return;
      const game = hud.ctx.game;
      const view = game?.getLocalView?.();
      if (!view || !view.active || view.alive) return;
      cycle(game);
    }
  });
  const releaseNext = () => {
    const input = hud.ctx?.input;
    if (typeof input?.setTouchButton === 'function') input.setTouchButton('spectateNext', false, 'spectate-next');
  };
  nextBtn.addEventListener('pointerup', releaseNext);
  nextBtn.addEventListener('pointercancel', releaseNext);
  const camBtn = h('button', 'hud-watch__next hud-watch__cam', hud.fade);
  camBtn.type = 'button';
  camBtn.setAttribute('aria-label', 'Cycle spectator camera');
  const setCamText = textCell(camBtn, 'CAM: FIRST');
  const setCamOn = flag(camBtn, 'is-on');
  camBtn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    hud.ctx?.game?.cycleSpectateCam?.();
  });
  const setWatchOn = (on) => {
    setWatchFlag(on);
    setCamOn(on);
  };
  const setWatchFlag = flag(watch, 'is-on');
  const setWatchRoom = flag(hud.fade, 'is-watching');

  // ---- the life-streak numeral (under the killfeed) --------------------------------------------
  const streakEl = h('div', 'hud-streak', hud.fade);
  const setStreakText = textCell(streakEl);
  const setStreakOn = flag(streakEl, 'is-on');
  let streak = 0;
  let streakShown = 0;

  function paintStreak() {
    const shown = streak >= STREAK_MIN ? streak : 0;
    if (shown === streakShown) return;
    streakShown = shown;
    setStreakOn(shown > 0);
    if (shown > 0) setStreakText(`${shown} STREAK`);
  }

  hud.on(EV.KILL, (p) => {
    if (!p) return;
    if (p.killerRelation === 'self' && p.victimRelation !== 'self') streak = p.streak | 0;
    else if (p.victimRelation === 'self') streak = 0;
    else return;
    paintStreak();
  });
  hud.on(EV.LOCAL_DIED, () => {
    streak = 0;
    paintStreak();
  });

  // ---- spectate target --------------------------------------------------------------------------
  let target = 0;
  let published = 0;
  let watchShown = false;
  let camShown = '';

  function publish() {
    if (published === target) return;
    published = target;
    hud.ctx.spectateId = target;
  }

  function cycle(game) {
    const mates = livingTeammates(game);
    if (mates.length === 0) return;
    const at = mates.findIndex((v) => v.id === target);
    target = mates[(at + 1) % mates.length].id;
    publish();
  }

  hud.on(EV.INPUT_ACTION, (p) => {
    if (!p || p.action !== 'spectateNext' || !p.down) return;
    if (!hud.isShown()) return;
    const game = hud.ctx.game;
    const view = game?.getLocalView?.();
    if (!view || !view.active || view.alive) return;
    cycle(game);
  });

  return {
    update(S) {
      const cam = S.game.getSpectateCamMode?.();
      if (cam && cam !== camShown) {
        camShown = cam;
        setCamText(`CAM: ${String(cam).toUpperCase()}`);
      }
      const dead = S.view.active && !S.view.alive;
      if (!dead) {
        if (target !== 0) target = 0;
        publish();
        if (watchShown) {
          watchShown = false;
          setWatchOn(false);
          setWatchRoom(false);
        }
        return;
      }
      const mates = livingTeammates(S.game);
      // The watched teammate gone (dead, left): the next living one takes over, never a corpse.
      if (!mates.some((v) => v.id === target)) target = mates.length ? mates[0].id : 0;
      publish();
      const on = target !== 0;
      if (on !== watchShown) {
        watchShown = on;
        setWatchOn(on);
        setWatchRoom(on);
      }
      if (on) {
        const name = S.game.getPlayerName?.(target) || mates.find((v) => v.id === target)?.name || '';
        setWatchText(`WATCHING ${upper(name)}`);
      }
    },
    reset() {
      streak = 0;
      paintStreak();
      target = 0;
      publish();
      watchShown = false;
      setWatchOn(false);
      setWatchRoom(false);
    },
    hidden() {
      watchShown = false;
      setWatchOn(false);
      setWatchRoom(false);
    },
    dispose() {
      target = 0;
      publish();
    },
    /** The spectated player's id, 0 = nobody (tests, dev). */
    spectateId: () => target,
    /** The life streak now (tests, dev). */
    lifeStreak: () => streak,
  };
}
