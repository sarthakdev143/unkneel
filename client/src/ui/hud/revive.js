// Teammate revive (6.4) on the HUD: a chunk of its own, loaded in the revive modes only
// (Classic, Demolition, Stronghold, Graveyard; hud/index.js). Two faces: the downed player's own panel
// (the bleed-out clock, on server time like the bomb's) and, for everyone else, the nearest
// downed teammate's name with a channel bar. Progress is the server's (protocol 39 revive
// rows via game.getDownState), never estimated here; this file only draws.

import './hudRevive.css';
import { PFLAG, REVIVE_MS, REVIVE_RADIUS_M } from '../../../../shared/constants.js';
import { h, textCell, flag, clockStr, scaleCell } from './util.js';

/** Same-floor tolerance for the channel (server/bomb.js SAME_FLOOR_TOLERANCE): 2 m. */
const FLOOR_TOL = 2;

/**
 * The nearest downed teammate in a remote list, or null.
 * @param {any} view the local view (x, y, z) @param {any[]} remotes @param {number} localId
 * @returns {any|null}
 */
export function nearestDownedAlly(view, remotes, localId) {
  let best = null;
  let bestD = Infinity;
  for (let i = 0; i < remotes.length; i++) {
    const r = remotes[i];
    if (r.id === localId || r.enemy || !r.alive || (r.flags & PFLAG.DOWNED) === 0) continue;
    const dx = r.x - view.x;
    const dz = r.z - view.z;
    const d = dx * dx + dz * dz;
    if (d < bestD) {
      bestD = d;
      best = r;
    }
  }
  return best;
}

/** Is the local view inside the channel radius of `r` (ground plane, same floor)? */
export function inReviveRadius(view, r) {
  const dx = r.x - view.x;
  const dz = r.z - view.z;
  return dx * dx + dz * dz <= REVIVE_RADIUS_M * REVIVE_RADIUS_M && Math.abs(r.y - view.y) <= FLOOR_TOL;
}

/**
 * @param {any} hud the HUD (its top bar: under the compass, with the bomb/site lines)
 */
export function createRevive(hud) {
  const el = h('div', 'hud-revive', hud.top);
  const row = h('div', 'hud-revive__row', el);
  const wordEl = h('span', 'hud-revive__word', row);
  const clockEl = h('span', 'hud-revive__clock', row);
  const subEl = h('span', 'hud-revive__sub', el);
  const barWrap = h('div', 'hud-revive__bar', el);
  h('span', 'hud-revive__barlabel', barWrap, 'Reviving');
  const track = h('div', 'hud-revive__track', barWrap);
  const fill = scaleCell(h('div', 'hud-revive__fill', track));
  const setOn = flag(el, 'is-on');
  const setWord = textCell(wordEl);
  const setClock = textCell(clockEl);
  const setSub = textCell(subEl);
  const setBarOn = flag(barWrap, 'is-on');
  let on = false;
  let zombiesAsked = false;
  /** Set by dispose(): this widget's zombies chunk must not add into a later HUD incarnation. */
  let dead = false;
  /** The ally being channeled locally and this client's own timing of it (ms). */
  let chanId = 0;
  let chanMs = 0;

  const clear = () => {
    setWord('');
    setClock('');
    setSub('');
    setBarOn(false);
    chanId = 0;
    chanMs = 0;
  };

  return {
    update(S) {
      const game = S.game;
      // This widget can outlive a Classic match. Load the wave HUD from the first Graveyard snapshot.
      if (!zombiesAsked && game.getZombiesState?.()) {
        zombiesAsked = true;
        import('./zombies.js').then(
          (m) => { if (!dead) hud.addWidget('zombies', m.createZombies); },
          (err) => hud.ctx?.debug?.reportError?.('hud.zombies', err),
        );
      }
      const selfDown = !!(S.state && S.state.downed);
      let show = false;
      if (selfDown) {
        show = true;
        setWord('DOWN');
        const down = game.getDownState?.(S.localId);
        setClock(down ? clockStr(down.bleedEndsAt - game.getServerTime()) : '');
        setSub('A TEAMMATE MUST REACH YOU — SIDEARM ONLY');
        setBarOn(false);
        chanId = 0;
        chanMs = 0;
      } else if (S.view && S.alive) {
        const ally = nearestDownedAlly(S.view, game.getRemotePlayers?.() || [], S.localId);
        if (ally) {
          show = true;
          const name = game.getPlayerName?.(ally.id) || '';
          setWord(name ? `${name} IS DOWN — REACH THEM` : 'TEAMMATE DOWN — REACH THEM');
          setClock('');
          const down = game.getDownState?.(ally.id);
          const frac = down ? Math.min(1, Math.max(0, (down.reviveMs || 0) / REVIVE_MS)) : 0;
          setSub(down?.blocked ? 'CRAWL CLEAR' : inReviveRadius(S.view, ally) ? '' : 'GET INTO THE RADIUS');
          setBarOn(frac > 0 || !!down?.blocked);
          if (frac > 0) fill(frac);
        } else {
          chanId = 0;
          chanMs = 0;
        }
      }
      if (show !== on) {
        on = show;
        setOn(show);
        if (!show) clear();
      }
    },
    reset() {
      on = false;
      setOn(false);
      clear();
    },
    hidden() {
      on = false;
      setOn(false);
    },
    dispose() {
      dead = true;
    },
  };
}
