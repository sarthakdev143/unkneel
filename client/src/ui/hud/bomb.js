// The bomb (Demolition, 6.10) on the HUD: one line under the compass, saying where the bomb is
// and, once it is planted, how long it has left, with transform-only progress bars for the plant,
// the defuse and the planted clock. A chunk of its own, loaded with a Demolition match only
// (index.js): no other mode has a bomb, so nobody else downloads it.
// The state is the server's own every tick (server/bomb.js bombInfo, on the snapshot and on
// MatchInfo; protocol 32): carried by an attacker, dropped on the ground, planted in the site
// (SITE A, mapDef.sites[0]) with its own clock, defused or blown. The events still seed the state
// instantly, but the snapshot's bomb is the truth each tick and overwrites it.

import './hudBomb.css';
import { BOMB_TIMER_MS } from '../../../../shared/constants.js';
import { h, textCell, flag, variant, clockStr, scaleCell, styleCell, rotateDeg } from './util.js';

/** The site's letter, as every map names its one objective (mapDef.sites[0]). */
export const SITE_LABEL = 'A';
/** What the line says, per state of the bomb. */
export const BOMB_WORDS = Object.freeze({
  carried: 'Bomb carried',
  dropped: 'Bomb dropped',
  planted: `Bomb planted — SITE ${SITE_LABEL}`,
  defused: 'Bomb defused',
  exploded: 'Bomb exploded',
});
/** The line to the carrier themself: where to go is the whole point (Valorant-legible). */
export const BOMB_YOURS = `You have the bomb — plant at SITE ${SITE_LABEL}`;

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const frac = (v, max) => (max > 0 ? clamp01(v / max) : null);

/**
 * The three bars' fractions, or null where there is nothing to count.
 * Plant: the carrier's progress (any carrier, so a defending teammate sees it too).
 * Defuse: the owner's progress against their kit-aware time. Planted: what is left of the clock.
 * @param {any} bomb @param {number} _localId @param {number} serverNow server ms
 * @returns {{plant: number|null, defuse: number|null, planted: number|null}}
 */
export function bombBars(bomb, _localId, serverNow) {
  if (!bomb) return { plant: null, defuse: null, planted: null };
  const plant = bomb.state === 'carried' && bomb.plantMs > 0 ? frac(bomb.plantMs, bomb.plantMaxMs) : null;
  const defuse = bomb.state === 'planted' && bomb.defuseBy && bomb.defuseMs > 0 ? frac(bomb.defuseMs, bomb.defuseMaxMs) : null;
  const planted = bomb.state === 'planted' && bomb.endsAt > 0 ? clamp01((bomb.endsAt - serverNow) / BOMB_TIMER_MS) : null;
  return { plant, defuse, planted };
}

/**
 * Bearing to a target as degrees clockwise from straight ahead (the minimap's rotation:
 * u = dx·cos − dz·sin to the right, v = dx·sin + dz·cos down-screen).
 * @param {{x:number, z:number, yaw:number}} view @param {number} tx @param {number} tz
 * @returns {number} −180..180
 */
export function siteArrowDeg(view, tx, tz) {
  const dx = tx - view.x;
  const dz = tz - view.z;
  const u = dx * Math.cos(view.yaw) - dz * Math.sin(view.yaw);
  const v = dx * Math.sin(view.yaw) + dz * Math.cos(view.yaw);
  return (Math.atan2(u, -v) * 180) / Math.PI;
}

/** The line's parts, reused every frame (the steady state allocates nothing). */
const _line = { word: '', who: '', tone: '', clock: '' };

/**
 * What the line says of the bomb now.
 * @param {any} game @param {any} bomb the bomb's state (game.getBombState)
 * @param {number} localId the local player's id
 * @returns {{word: string, who: string, tone: string, clock: string}} the reused line
 */
export function bombLine(game, bomb, localId) {
  const state = bomb.state;
  if (state === 'carried') {
    const id = bomb.carrierId || 0;
    if (id && id === localId) {
      _line.word = BOMB_YOURS;
      _line.who = '';
      _line.tone = '';
      _line.clock = '';
      return _line;
    }
    const name = id ? game.getPlayerName(id) : '';
    const enemy = id && game.isEnemy(id);
    _line.word = !enemy && name ? `${name} has the bomb` : BOMB_WORDS.carried;
    _line.who = '';
    _line.tone = enemy ? 'is-hostile' : 'is-friendly';
    _line.clock = '';
    return _line;
  }
  if (state === 'planted') {
    _line.word = BOMB_WORDS.planted;
    _line.who = '';
    _line.tone = '';
    // The bomb's own clock (server ms), read on the server's time.
    _line.clock = clockStr(bomb.endsAt - game.getServerTime());
    return _line;
  }
  _line.word = BOMB_WORDS[state] || '';
  _line.who = '';
  _line.tone = '';
  _line.clock = '';
  return _line;
}

/**
 * @param {any} hud the HUD (its top bar: under the compass)
 */
export function createBomb(hud) {
  const el = h('div', 'hud-bomb', hud.top);
  const row = h('div', 'hud-bomb__row', el);
  const wordEl = h('span', 'hud-bomb__word', row);
  const whoEl = h('span', 'hud-bomb__who', row);
  const nameEl = h('span', 'hud-bomb__name', whoEl);
  const clockEl = h('span', 'hud-bomb__clock', row);
  const arrowEl = h('span', 'hud-bomb__arrow', el, '➤');
  const barRow = h('div', 'hud-bomb__bars', el);
  const makeBar = (cls, label) => {
    const wrap = h('div', `hud-bomb__bar ${cls}`, barRow);
    h('span', 'hud-bomb__barlabel', wrap, label);
    const track = h('div', 'hud-bomb__track', wrap);
    const fill = h('div', 'hud-bomb__fill', track);
    return { wrap, fill: scaleCell(fill) };
  };
  const plantBar = makeBar('hud-bomb__bar--plant', 'Planting');
  const defuseBar = makeBar('hud-bomb__bar--defuse', 'Defusing');
  const plantedBar = makeBar('hud-bomb__bar--planted', 'Detonation');
  const setWord = textCell(wordEl);
  const setWho = textCell(nameEl);
  const setClock = textCell(clockEl);
  const setOn = flag(el, 'is-on');
  const setWhoOn = variant(whoEl);
  const setTone = variant(nameEl);
  const setClockOn = variant(clockEl);
  const setArrow = flag(arrowEl, 'is-on');
  const setArrowRot = styleCell(arrowEl, 'transform');
  const setPlantOn = flag(plantBar.wrap, 'is-on');
  const setDefuseOn = flag(defuseBar.wrap, 'is-on');
  const setPlantedOn = flag(plantedBar.wrap, 'is-on');
  let lastArrow = '';
  const setArrowDeg = (deg) => {
    const s = rotateDeg(Math.round(deg * 2));
    if (s !== lastArrow) { lastArrow = s; setArrowRot(s); }
  };

  /** The line is up while the bomb is in the round; there is none to say before it. */
  let on = false;
  /** The line's empty: nothing of it is left standing from the last round. */
  const clear = () => {
    setWord('');
    setWho('');
    setClock('');
    setWhoOn('');
    setTone('');
    setClockOn('');
    setArrow(false);
    setPlantOn(false);
    setDefuseOn(false);
    setPlantedOn(false);
  };

  return {
    update(S) {
      const game = S.game;
      const bomb = game.getBombState?.() || null;
      const show = !!bomb && bomb.state !== 'idle';
      if (show !== on) {
        on = show;
        setOn(show);
      }
      if (!show) return;
      const line = bombLine(game, bomb, S.localId);
      setWord(line.word);
      setWho(line.who);
      setWhoOn(line.who ? 'is-on' : '');
      setTone(line.tone);
      setClock(line.clock);
      setClockOn(line.clock ? 'is-on' : '');
      const bars = bombBars(bomb, S.localId, game.getServerTime());
      setPlantOn(bars.plant !== null);
      if (bars.plant !== null) plantBar.fill(bars.plant);
      setDefuseOn(bars.defuse !== null);
      if (bars.defuse !== null) defuseBar.fill(bars.defuse);
      setPlantedOn(bars.planted !== null);
      if (bars.planted !== null) plantedBar.fill(bars.planted);
      // The carrier's arrow to SITE A: only when it is you carrying (hud.ctx.mapDef is the world).
      const yours = bomb.state === 'carried' && bomb.carrierId === S.localId;
      setArrow(yours);
      if (yours) {
        const site = hud.ctx?.mapDef?.sites?.[0];
        if (site && S.view) {
          const cx = (site.min[0] + site.max[0]) / 2;
          const cz = (site.min[1] + site.max[1]) / 2;
          setArrowDeg(siteArrowDeg(S.view, cx, cz));
        }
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
  };
}
