// The bomb (Demolition, 6.10) on the HUD: one line under the compass, saying where the bomb is
// and, once it is planted, how long it has left. A chunk of its own, loaded with a Demolition
// match only (index.js): no other mode has a bomb, so nobody else downloads it.
// The state is the server's own (server/bomb.js): carried by an attacker, dropped on the ground,
// planted in the site with its own clock, defused or blown. The plant and the defuse are the
// server's progress and not a state of the bomb (it stays carried while it is planted, and stays
// planted while it is defused), so neither is shown here.

import './hudBomb.css';
import { h, textCell, flag, variant, clockStr } from './util.js';

/** What the line says, per state of the bomb. */
export const BOMB_WORDS = Object.freeze({
  carried: 'Bomb carried',
  dropped: 'Bomb dropped',
  planted: 'Bomb planted',
  defused: 'Bomb defused',
  exploded: 'Bomb exploded',
});
/** The line to the carrier themself. */
export const BOMB_YOURS = 'You have the bomb';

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
    _line.word = BOMB_WORDS.carried;
    _line.who = id ? game.getPlayerName(id) : '';
    _line.tone = id && game.isEnemy(id) ? 'is-hostile' : 'is-friendly';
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
  const wordEl = h('span', 'hud-bomb__word', el);
  const whoEl = h('span', 'hud-bomb__who', el);
  const nameEl = h('span', 'hud-bomb__name', whoEl);
  const clockEl = h('span', 'hud-bomb__clock', el);
  const setWord = textCell(wordEl);
  const setWho = textCell(nameEl);
  const setClock = textCell(clockEl);
  const setOn = flag(el, 'is-on');
  const setWhoOn = variant(whoEl);
  const setTone = variant(nameEl);
  const setClockOn = variant(clockEl);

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
