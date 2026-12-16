// The bomb (Demolition, 6.10) on the HUD: one line under the compass, saying where the bomb is
// and, once it is planted, how long it has left, with transform-only progress bars for the plant,
// the defuse and the planted clock. A chunk of its own, loaded with a Demolition match only
// (index.js): no other mode has a bomb, so nobody else downloads it.
// The state is the server's own every tick (server/bomb.js bombInfo, on the snapshot and on
// MatchInfo; protocol 32): carried by an attacker, dropped on the ground, planted in the round's
// assigned site (6.10 Tier 2.1: SITE A rounds 1-2, SITE B rounds 3-4, alternating in pairs) with
// its own clock, defused or blown. The events still seed the state instantly, but the snapshot's
// bomb is the truth each tick and overwrites it.

import './hudBomb.css';
import { clamp01 } from '../../../../shared/math.js';
import { BOMB_TIMER_MS, BOMB_PICKUP_RADIUS, DEFUSE_RADIUS, TEAM, demolitionSiteIndex } from '../../../../shared/constants.js';
import { h, textCell, flag, variant, clockStr, scaleCell } from './util.js';
import { SAME_FLOOR_TOLERANCE, inSite, bearingDeg, createBearing, createActionGauge } from './objective.js';

export { bearingDeg as siteArrowDeg };

/** The first site's letter (rounds 1-2); the round's assigned letter comes from demolitionSiteIndex. */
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

/** The assigned site's letter for a round (6.10): A in rounds 1-2, B in 3-4, alternating in pairs. */
const siteLetter = (round, siteCount) => (demolitionSiteIndex(round, siteCount) === 1 ? 'B' : 'A');
const yoursFor = (label) => `You have the bomb — plant at SITE ${label}`;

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

/** The line's parts, reused every frame (the steady state allocates nothing). */
const _line = { word: '', who: '', tone: '', clock: '' };
const _cue = { word: '', who: '', tone: '', clock: '', showBearing: false, tx: 0, tz: 0 };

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
      // Every shipped map authors two sites (Tier 2.1), so the round alone names the letter.
      _line.word = yoursFor(siteLetter(game.getRound?.() || 1, 2));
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
    _line.word = `Bomb planted — SITE ${siteLetter(game.getRound?.() || 1, 2)}`;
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

function bombCue(S, bomb, mapDef) {
  const game = S.game;
  const alive = !!(S.alive && S.state && !S.state.downed);
  const round = game.getRound?.() || 1;
  const attackers = round % 2 === 1 ? TEAM.ALPHA : TEAM.BRAVO;
  const isAttacker = S.team === attackers;
  const siteIdx = demolitionSiteIndex(round, mapDef?.sites?.length || 0);
  const site = mapDef?.sites?.[siteIdx];
  const label = siteIdx === 1 ? 'B' : 'A';
  const siteX = site ? (site.min[0] + site.max[0]) / 2 : 0;
  const siteZ = site ? (site.min[1] + site.max[1]) / 2 : 0;
  const onSite = !!(alive && site && inSite(mapDef, S.state.x, S.state.z, S.state.y, site));

  _cue.who = '';
  _cue.tone = '';
  _cue.clock = '';
  _cue.showBearing = false;
  _cue.tx = siteX;
  _cue.tz = siteZ;

  if (bomb.state === 'carried') {
    if (bomb.carrierId === S.localId) {
      _cue.word = onSite ? `Stay still to plant at SITE ${label}` : yoursFor(label);
      _cue.showBearing = alive && !!site && !onSite;
    } else if (isAttacker) {
      const name = bomb.carrierId ? game.getPlayerName(bomb.carrierId) : '';
      _cue.word = name ? `${name} has the bomb` : BOMB_WORDS.carried;
      _cue.tone = 'is-friendly';
      _cue.showBearing = alive && !!site && !onSite;
    } else {
      _cue.word = `Defend SITE ${label}`;
      _cue.showBearing = alive && !!site && !onSite;
    }
    return _cue;
  }

  if (bomb.state === 'dropped') {
    _cue.word = isAttacker ? 'Recover the bomb' : 'Guard the dropped bomb';
    const hasPos = Number.isFinite(bomb.x) && Number.isFinite(bomb.z);
    const atDropped = alive && hasPos
      && Math.hypot(S.state.x - bomb.x, S.state.z - bomb.z) <= BOMB_PICKUP_RADIUS
      && Math.abs(S.state.y - (bomb.y || 0)) <= SAME_FLOOR_TOLERANCE;
    _cue.showBearing = alive && hasPos && !atDropped;
    _cue.tx = bomb.x;
    _cue.tz = bomb.z;
    return _cue;
  }

  if (bomb.state === 'planted') {
    _cue.clock = clockStr(bomb.endsAt - game.getServerTime());
    const hasPos = Number.isFinite(bomb.x) && Number.isFinite(bomb.z);
    _cue.tx = hasPos ? bomb.x : siteX;
    _cue.tz = hasPos ? bomb.z : siteZ;
    if (isAttacker) {
      _cue.word = 'Protect the planted bomb';
      _cue.showBearing = alive && (hasPos || !!site) && !onSite;
    } else {
      const atPlanted = alive && hasPos
        && Math.hypot(S.state.x - bomb.x, S.state.z - bomb.z) <= DEFUSE_RADIUS
        && Math.abs(S.state.y - (bomb.y || 0)) <= SAME_FLOOR_TOLERANCE;
      _cue.word = atPlanted ? 'Stay still to defuse' : `Defuse at SITE ${label}`;
      _cue.showBearing = alive && (hasPos || !!site) && !atPlanted;
    }
    return _cue;
  }

  _cue.word = BOMB_WORDS[bomb.state] || '';
  return _cue;
}

/**
 * @param {any} hud the HUD (its top bar: under the compass)
 */
export function createBomb(hud) {
  const el = h('div', 'hud-bomb', hud.top);
  const row = h('div', 'hud-bomb__row', el);
  const bearing = createBearing(row);
  const wordEl = h('span', 'hud-bomb__word', row);
  const whoEl = h('span', 'hud-bomb__who', row);
  const nameEl = h('span', 'hud-bomb__name', whoEl);
  const clockEl = h('span', 'hud-bomb__clock', row);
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
  const gauge = createActionGauge(el);
  let lastDefuseMs = -1;
  const setWord = textCell(wordEl);
  const setWho = textCell(nameEl);
  const setClock = textCell(clockEl);
  const setOn = flag(el, 'is-on');
  const setWhoOn = variant(whoEl);
  const setTone = variant(nameEl);
  const setClockOn = variant(clockEl);
  const setPlantOn = flag(plantBar.wrap, 'is-on');
  const setDefuseOn = flag(defuseBar.wrap, 'is-on');
  const setPlantedOn = flag(plantedBar.wrap, 'is-on');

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
    bearing.clear();
    gauge.reset();
    lastDefuseMs = -1;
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
      const line = bombCue(S, bomb, hud.ctx?.mapDef);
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
      // One primary channel on the radial gauge: planting beats defusing; a stalled
      // defuse (same server ms as last frame) reads paused until it advances again.
      if (bars.plant !== null) {
        gauge.set('PLANTING', bars.plant, Math.max(0, Math.ceil(((bomb.plantMaxMs || 0) - (bomb.plantMs || 0)) / 100)), false);
      } else if (bars.defuse !== null) {
        const paused = bomb.defuseMs === lastDefuseMs;
        gauge.set('DEFUSING', bars.defuse, Math.max(0, Math.ceil(((bomb.defuseMaxMs || 0) - (bomb.defuseMs || 0)) / 100)), paused);
      } else gauge.reset();
      lastDefuseMs = bomb.defuseMs || -1;
      bearing.update(line.showBearing, S.view, line.tx, line.tz);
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
