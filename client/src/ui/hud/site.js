// Stronghold's rotating hill (6.11) on the HUD: one line under the compass naming the site to
// hold and how long it has left, and in the last ten seconds where it moves to. A chunk of its
// own, loaded with a Stronghold match only (index.js). The state is the server's (MatchInfo.site
// for a joiner, then each `sitechange` event; game.getSiteState): this only reads it.

import './hudSite.css';
import { h, textCell, flag, variant, clockStr } from './util.js';

/** The hills' letters, by their index in MapDef.hardpoints. */
export const HARDPOINT_LETTERS = 'ABCD';

/** @param {number} index @returns {string} the hill's letter ('?' past the fourth) */
export function hardpointLetter(index) {
  return HARDPOINT_LETTERS[index] || '?';
}

/** The line's parts, reused every frame (the steady state allocates nothing). */
const _line = { word: '', clock: '', tone: '' };

/**
 * What the line says now.
 * @param {any} site the server's site state (game.getSiteState)
 * @param {number} serverNow server ms
 * @returns {{word: string, clock: string, tone: string}|null} the reused line, or null with no hill
 */
export function siteLine(site, serverNow) {
  if (!site) return null;
  if (site.inRelocation) {
    const secs = Math.max(0, Math.ceil(((site.rotatesAt || 0) - serverNow) / 1000));
    _line.word = `SITE MOVES TO ${hardpointLetter(site.nextIndex)} IN ${secs}s`;
    _line.clock = '';
    _line.tone = 'is-moving';
    return _line;
  }
  _line.word = `HOLD SITE ${hardpointLetter(site.index)}`;
  _line.clock = site.rotatesAt > 0 ? clockStr(site.rotatesAt - serverNow) : '';
  _line.tone = '';
  return _line;
}

/**
 * @param {any} hud the HUD (its top bar: under the compass)
 */
export function createSite(hud) {
  const el = h('div', 'hud-site', hud.top);
  const row = h('div', 'hud-site__row', el);
  const wordEl = h('span', 'hud-site__word', row);
  const clockEl = h('span', 'hud-site__clock', row);
  const setWord = textCell(wordEl);
  const setClock = textCell(clockEl);
  const setOn = flag(el, 'is-on');
  const setTone = variant(wordEl);
  const setClockOn = variant(clockEl);

  let on = false;
  const clear = () => {
    setWord('');
    setClock('');
    setTone('');
    setClockOn('');
  };

  return {
    update(S) {
      const game = S.game;
      const site = game.getSiteState?.() || null;
      const show = !!site;
      if (show !== on) {
        on = show;
        setOn(show);
      }
      if (!show) return;
      const line = siteLine(site, game.getServerTime());
      setWord(line.word);
      setTone(line.tone);
      setClock(line.clock);
      setClockOn(line.clock ? 'is-on' : '');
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
