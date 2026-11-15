// Death card, lower centre while the local player is dead: who did it (in the
// enemy colour) and with what, how much health they had left, the damage your
// hits landed on their current life, the respawn countdown inside a ring that
// fills as it runs, and the way to change loadout for the next life.
// Everything comes from getDeathInfo(), except the damage dealt: the
// server-confirmed EV.HIT events (every client sees every hit), summed per
// victim over that victim's current life, a killing blow counting only the
// health they had left.

import { EV } from '../../../../shared/events.js';
import { HEALTH_MAX, RESPAWN_DELAY, REGEN_DELAY, REGEN_RATE } from '../../../../shared/constants.js';
import { WEAPONS, EQUIPMENT } from '../../../../shared/weapons.js';
import { h, textCell, intCell, flag, scaleCell, pulse, boundKey, rotateDeg } from './util.js';
import { createGlyph, setGlyph, GLYPHS } from './glyphs.js';

const RESPAWN_MS = RESPAWN_DELAY * 1000;

/**
 * The respawn ring's two arcs for progress `p` (0..1): each is a half ring (two borders, rotated),
 * shown through a clip on its own half of the dial. The right one turns from -135 to 45 degrees over
 * the first half, the left one from 45 to 225 over the second, so the ring fills clockwise from
 * twelve o'clock by transform alone.
 * @param {number} p @param {number[]} out [right, left] in degrees
 */
export function ringTurns(p, out) {
  const t = p <= 0 ? 0 : p >= 1 ? 1 : p;
  out[0] = -135 + 360 * Math.min(t, 0.5);
  out[1] = 45 + 360 * Math.max(t - 0.5, 0);
  return out;
}

/** A transform cell for an arc: rotation quantised to half a degree, written only when it moved. */
function arcCell(node) {
  let last = NaN;
  return (deg) => {
    const q = Math.round(deg * 2);
    if (q === last) return;
    last = q;
    node.style.transform = rotateDeg(q);
  };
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

  const stats = h('div', 'hud-death__stats', panel);
  const hp = h('div', 'hud-death__hp', stats);
  h('div', 'hud-death__hplabel', hp, 'Their health');
  const hpNum = h('div', 'hud-death__hpnum', hp);
  const hpBar = h('div', 'hud-bar hud-death__hpbar', hp);
  const hpFill = h('i', null, hpBar);
  const dealtEl = h('div', 'hud-death__dealt', stats);
  h('div', 'hud-death__dealtlabel', dealtEl, 'You dealt');
  const dealtNum = h('div', 'hud-death__dealtnum', dealtEl);

  const spawn = h('div', 'hud-death__spawn', panel);
  const ring = h('div', 'hud-death__ring', spawn);
  const arcR = h('i', 'hud-death__arc', h('b', 'hud-death__half hud-death__half--r', ring));
  const arcL = h('i', 'hud-death__arc', h('b', 'hud-death__half hud-death__half--l', ring));
  const spawnNum = h('div', 'hud-death__spawnnum', ring);
  h('div', 'hud-death__spawnlabel', spawn, 'Respawn');

  const foot = h('div', 'hud-death__foot', panel);
  const button = h('button', 'hud-death__loadout', foot);
  button.type = 'button';
  button.tabIndex = -1;
  const loadoutKey = h('span', 'hud-key', button, 'L');
  // No key bound to the loadout: no cap; the button still reads (and works as) Change loadout.
  const setLoadoutUnbound = flag(loadoutKey, 'is-unbound');
  h('span', null, button, 'Change loadout');
  const nextEl = h('span', 'hud-death__next', foot);
  // Unlocked while dead: the full-screen resume prompt stays off (it would cover the card), so
  // the card says it instead, where the next-life line was.
  h('span', 'hud-death__resume', foot, 'Click to resume');

  const setOn = flag(el, 'is-on');
  const setKicker = textCell(kickerEl);
  const setName = textCell(nameEl);
  const setCause = textCell(causeEl);
  const setHead = flag(headEl, 'is-on');
  const setWorld = flag(panel, 'is-world');
  const setUnlocked = flag(panel, 'is-unlocked');
  const setHp = intCell(hpNum, -1);
  const setHpFill = scaleCell(hpFill);
  const setDealt = intCell(dealtNum, -1);
  const setSpawn = intCell(spawnNum, -1);
  const setArcR = arcCell(arcR);
  const setArcL = arcCell(arcL);
  const setNext = textCell(nextEl);
  const enter = pulse(panel, [{ opacity: 0, transform: 'translate3d(0,14px,0)' }, { opacity: 1, transform: 'translate3d(0,0,0)' }], { duration: 220, delay: 350, fill: 'backwards' });
  const turns = [0, 0];

  let lastRespawnAt = -1;
  let nextPrimary = '';
  let nextSecondary = '';
  let nextTactical = '';
  /**
   * Damage your hits landed on each player's current life; what each had left after the last hit
   * anyone landed on them, and when (frame ms). Ids are below 256, as everywhere in the HUD.
   */
  const dealtTo = new Float32Array(256);
  const hpSeen = new Float32Array(256).fill(HEALTH_MAX);
  const seenAt = new Float64Array(256);

  // EV.HIT fires for every hit on every player, before the HIT_DEALT of the same server event.
  hud.on(EV.HIT, (p) => {
    const id = p.victimId & 255;
    const now = hud.now();
    if (p.attackerLocal && !p.victimLocal) {
      const dmg = p.damage > 0 ? p.damage : 0;
      // A hit that left them standing landed in full; a killing blow only what they had left
      // (their last seen health plus any regen since).
      const regen = Math.max(0, (now - seenAt[id]) / 1000 - REGEN_DELAY) * REGEN_RATE;
      dealtTo[id] += p.fatal ? Math.min(dmg, hpSeen[id] + regen, HEALTH_MAX) : dmg;
    }
    hpSeen[id] = p.victimHp;
    seenAt[id] = now;
  });
  // Their next life starts at 0 (not on their death: a trade must still show what you landed).
  hud.on(EV.PLAYER_SPAWNED, (p) => {
    const id = p.playerId & 255;
    dealtTo[id] = 0;
    hpSeen[id] = HEALTH_MAX;
  });
  hud.on(EV.LOCAL_SPAWNED, () => {
    dealtTo.fill(0);
  });

  button.addEventListener('click', () => {
    hud.emit(EV.UI_SOUND, { id: 'click' });
    hud.emit(EV.UI_OPEN_PANEL, { panel: 'loadout' });
  });
  button.addEventListener('mouseenter', () => hud.emit(EV.UI_SOUND, { id: 'hover' }));

  function describe(S, info) {
    const self = info.killerId === S.localId;
    const world = !info.killerId || self;
    setWorld(world);
    if (world) {
      setKicker(self ? 'Killed by your own' : 'Killed by');
      setName(info.causeName || 'The world');
    } else {
      setKicker('Killed by');
      setName(info.killerName || 'Unknown');
    }
    setCause(world ? '' : info.causeName || '');
    setGlyph(glyph, GLYPHS[info.cause] ? info.cause : 'world');
    setHead(!world && !!info.headshot);
    const health = Math.max(0, Math.min(HEALTH_MAX, Math.ceil(info.killerHp || 0)));
    setHp(health);
    setHpFill(health / HEALTH_MAX);
    setDealt(world ? 0 : Math.round(dealtTo[info.killerId & 255]));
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
      setUnlocked(!S.alive && S.mode === 'ui');
      if (setOn(on) && on) {
        enter.play();
        const key = boundKey(hud.ctx, 'loadout', 'L');
        loadoutKey.textContent = key;
        setLoadoutUnbound(key === '');
      }
      if (!on) {
        lastRespawnAt = -1;
        return;
      }
      if (info.respawnAt !== lastRespawnAt) {
        lastRespawnAt = info.respawnAt;
        describe(S, info);
      }
      describeLoadout(S.game);
      const left = Math.max(0, info.respawnAt - S.game.getServerTime());
      setSpawn(Math.ceil(left / 1000));
      ringTurns(1 - Math.min(1, left / RESPAWN_MS), turns);
      setArcR(turns[0]);
      setArcL(turns[1]);
    },
    hidden() {
      setOn(false);
    },
    reset() {
      lastRespawnAt = -1;
      nextPrimary = '';
      dealtTo.fill(0);
      hpSeen.fill(HEALTH_MAX);
    },
  };
}
