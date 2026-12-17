// Death card, lower centre while the local player is dead: who did it and with
// what, how much health they had left, the respawn countdown, and the way to
// change loadout for the next life. Everything comes from getDeathInfo().

import { EV } from '../../../../shared/events.js';
import { HEALTH_MAX, RESPAWN_DELAY, isRoundMode } from '../../../../shared/constants.js';
import { WEAPONS, EQUIPMENT } from '../../../../shared/weapons.js';
import { kitPanelFor } from '../../../../shared/economy.js';
import { h, textCell, intCell, flag, scaleCell, pulse, boundKey } from './util.js';
import { createGlyph, setGlyph, GLYPHS } from './glyphs.js';

const RESPAWN_MS = RESPAWN_DELAY * 1000;
/** Kill causes that are gear, in the loadout's words (the Always tiles). */
const GEAR_WORDS = Object.freeze({ frag: 'Frag', knife: 'Knife' });
/**
 * The tips under the card, one per death: on a keyboard they name the player's own keys (the
 * guide's rule); a pad or touch screen gets the action in words, with no keys to press.
 * @param {any} ctx the HUD context @param {string} device
 * @returns {string[]}
 */
function tacticalTips(ctx, device) {
  if (device !== 'kbm') {
    return [
      'Hold jump near crates to climb · Double-tap jump to vault barriers',
      'Frag: tap to ready, hold to aim, release to throw. Crouch while aiming cooks',
      'Standing still while firing tightens weapon spread',
      'Lean around corners without exposing your body',
      'Crouch or walk slowly to quiet your footsteps near enemies',
    ];
  }
  const key = (action, fallback, word) => boundKey(ctx, action, fallback) || word;
  const jump = key('jump', 'Space', 'jump');
  const lethal = key('lethal', 'G', 'the frag key');
  const crouch = key('crouch', 'C', 'Crouch');
  const leanLeft = key('leanLeft', 'Q', 'the left lean key');
  const leanRight = key('leanRight', 'E', 'the right lean key');
  return [
    `Hold ${jump} near crates to climb · Double-tap ${jump} to vault barriers`,
    `Frag: tap ${lethal} to ready, hold to aim, release to throw. ${crouch} cooks`,
    'Standing still while firing tightens weapon spread',
    `Use ${leanLeft} / ${leanRight} to lean around corners without exposing your body`,
    'Crouch or walk slowly to quiet your footsteps near enemies',
  ];
}

export function createDeathCard(hud) {
  const el = h('div', 'hud-death', hud.fade);
  const panel = h('div', 'hud-death__panel', el);

  const who = h('div', 'hud-death__who', panel);
  const kickerEl = h('div', 'hud-death__kicker', who);
  const nameEl = h('div', 'hud-death__name', who);
  const how = h('div', 'hud-death__how', who);
  const glyph = createGlyph('kr7', 'hud-death__glyph');
  how.append(glyph);
  const causeEl = h('span', 'hud-death__cause', how);
  const headEl = h('span', 'hud-tag hud-death__head', how, 'Headshot');

  const hp = h('div', 'hud-death__hp', panel);
  h('div', 'hud-death__hplabel', hp, 'Their health');
  const hpNum = h('div', 'hud-death__hpnum', hp);
  const hpBar = h('div', 'hud-bar hud-death__hpbar', hp);
  const hpFill = h('i', null, hpBar);

  const spawn = h('div', 'hud-death__spawn', panel);
  // The label's text lives in the cell, not in the element (two texts would read as one line twice).
  const spawnLabel = h('div', 'hud-death__spawnlabel', spawn);
  const setSpawnLabel = textCell(spawnLabel, 'Respawn in');
  const spawnNum = h('div', 'hud-death__spawnnum', spawn);
  const spawnBar = h('div', 'hud-bar hud-death__spawnbar', spawn);
  const spawnFill = h('i', null, spawnBar);

  const foot = h('div', 'hud-death__foot', panel);
  const button = h('button', 'hud-death__loadout', foot);
  button.type = 'button';
  button.tabIndex = -1;
  const loadoutKey = h('span', 'hud-key', button, 'L');
  // No key bound to the loadout: no cap; the button still reads (and works as) Change loadout.
  const setLoadoutUnbound = flag(loadoutKey, 'is-unbound');
  const setLoadoutLabel = textCell(h('span', 'hud-death__loadoutlabel', button), 'Change loadout');
  // The mouse captured (the death keeps the lock, so the respawn costs no click) or a pad: no cursor
  // can reach a button, so the line is the key's prompt (the key, LOADOUT) and nothing clickable.
  // A free cursor (Esc while dead, touch, autoplay): the button.
  const setPrompt = flag(button, 'is-prompt');
  let prompt = false;
  let loadoutKeyName = 'L';
  let shownLine = '';
  const nextEl = h('span', 'hud-death__next', foot);
  // Unlocked while dead: the full-screen prompt stays off (it would cover the card), so the card
  // says it instead, where the next-life line was: play on entry, resume once paused (A3).
  const setResumeText = textCell(h('span', 'hud-death__resume', foot), 'Click to play');
  const tipEl = h('div', 'hud-death__tip', panel);
  const setTip = textCell(tipEl);
  let tipIndex = 0;

  const setOn = flag(el, 'is-on');
  const setKicker = textCell(kickerEl);
  const setName = textCell(nameEl);
  const setCause = textCell(causeEl);
  const setHead = flag(headEl, 'is-on');
  const setWorld = flag(panel, 'is-world');
  const setUnlocked = flag(panel, 'is-unlocked');
  const setHp = intCell(hpNum, -1);
  const setHpFill = scaleCell(hpFill);
  const setSpawn = intCell(spawnNum, -1);
  const setSpawnFill = scaleCell(spawnFill);
  // Demolition's dead wait for the next round (6.8): there is no respawn instant to count down, so
  // the number and its bar go away and the label says what actually happens. Written on a change.
  let countdownShown = true;
  const setCountdownShown = (shown) => {
    if (shown === countdownShown) return;
    countdownShown = shown;
    spawnNum.style.display = shown ? '' : 'none';
    spawnBar.style.display = shown ? '' : 'none';
  };
  const setNext = textCell(nextEl);
  const enter = pulse(panel, [{ opacity: 0, transform: 'translate3d(0,14px,0)' }, { opacity: 1, transform: 'translate3d(0,0,0)' }], { duration: 220, delay: 350, fill: 'backwards' });

  let lastRespawnAt = -1;
  let nextPrimary = '';
  let nextSecondary = '';
  let nextTactical = '';

  button.addEventListener('click', () => {
    if (prompt) return;
    hud.emit(EV.UI_SOUND, { id: 'click' });
    // The economy (6.9): in an economy match the kit is bought, not chosen.
    const mode = hud.ctx.game?.getMatch?.()?.mode || '';
    hud.emit(EV.UI_OPEN_PANEL, { panel: kitPanelFor(mode, hud.ctx.session?.offline) });
  });
  button.addEventListener('mouseenter', () => hud.emit(EV.UI_SOUND, { id: 'hover' }));

  function describe(S, info) {
    const self = info.killerId === S.localId;
    // The gear is named as the loadout names it (CONTRACT 9.12): the frag is the Frag, the knife the Knife.
    const causeName = GEAR_WORDS[info.cause] || info.causeName;
    const world = !info.killerId || self;
    setWorld(world);
    if (world) {
      setKicker(self ? 'Killed by your own' : 'Killed by');
      setName(causeName || 'The world');
    } else {
      setKicker('Killed by');
      setName(info.killerName || 'Unknown');
    }
    setCause(world ? '' : causeName || '');
    setGlyph(glyph, GLYPHS[info.cause] ? info.cause : 'world');
    setHead(!world && !!info.headshot);
    const health = Math.max(0, Math.min(HEALTH_MAX, Math.ceil(info.killerHp || 0)));
    setHp(health);
    setHpFill(health / HEALTH_MAX);
    const tips = tacticalTips(hud.ctx, S.device);
    setTip(tips[tipIndex++ % tips.length]);
  }

  /** The loadout line as this player can use it now: a button for a free cursor, else the key's prompt. */
  function showLoadoutLine(S) {
    const pad = S.device === 'gamepad';
    prompt = pad || (S.device === 'kbm' && hud.ctx.input?.isPointerLocked?.() === true);
    const key = pad ? '' : loadoutKeyName;
    const line = `${prompt ? 1 : 0}|${key}`;
    if (line === shownLine) return;
    shownLine = line;
    loadoutKey.textContent = key;
    setLoadoutUnbound(key === '');
    // The economy (6.9): the kit is bought, not chosen, in an economy match. The rule is the shared
    // one, read the same way as the board it opens.
    const buy = kitPanelFor(hud.ctx.game?.getMatch?.()?.mode, hud.ctx.session?.offline) === 'buy';
    const label = !prompt
      ? (buy ? 'Buy' : 'Change loadout')
      : key
        ? (buy ? 'Buy' : 'Loadout')
        : (buy ? 'Buy from the pause menu' : 'Change loadout from the pause menu');
    setLoadoutLabel(label);
    setPrompt(prompt);
    button.disabled = prompt;
  }

  function describeLoadout(game) {
    const l = game.getLoadout();
    if (!l) return;
    if (l.primary === nextPrimary && l.secondary === nextSecondary && l.tactical === nextTactical) return;
    nextPrimary = l.primary;
    nextSecondary = l.secondary;
    nextTactical = l.tactical;
    const p = WEAPONS[l.primary];
    const s = WEAPONS[l.secondary];
    const t = EQUIPMENT[l.tactical];
    setNext(`Next life  ·  ${p ? p.name : l.primary}  /  ${s ? s.name : l.secondary}  /  ${t ? t.name : l.tactical}`);
  }

  return {
    update(S) {
      const info = S.alive ? null : S.game.getDeathInfo();
      const on = !!info && S.view.active;
      // Only a mouse player is told to click: touch and a gamepad play without the lock (A1).
      setUnlocked(!S.alive && S.mode === 'ui' && S.device === 'kbm');
      setResumeText(S.engaged ? 'Click to resume' : 'Click to play');
      if (setOn(on) && on) {
        enter.play();
        loadoutKeyName = boundKey(hud.ctx, 'loadout', 'L');
        shownLine = '';
      }
      if (!on) {
        lastRespawnAt = -1;
        return;
      }
      showLoadoutLine(S);
      if (info.respawnAt !== lastRespawnAt) {
        lastRespawnAt = info.respawnAt;
        describe(S, info);
      }
      describeLoadout(S.game);
      const rounds = isRoundMode(hud.ctx.game?.getMatch?.()?.mode || '');
      setSpawnLabel(rounds ? 'Next round' : 'Respawn in');
      setCountdownShown(!rounds);
      if (rounds) {
        setSpawn(-1);
        setSpawnFill(0);
      } else {
        const left = Math.max(0, info.respawnAt - S.game.getServerTime());
        setSpawn(Math.ceil(left / 1000));
        setSpawnFill(1 - Math.min(1, left / RESPAWN_MS));
      }
    },
    hidden() {
      setOn(false);
    },
    reset() {
      lastRespawnAt = -1;
      nextPrimary = '';
    },
  };
}
