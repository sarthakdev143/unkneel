// The Graveyard plate (playbook M14): wave and remaining, the local survivor's scrap,
// the Undertaker's health while it walks, the perk strip and the vending hint. Reads only
// game.getZombiesState() (protocol 40) plus the vending anchors for the hint; every text
// goes through textCell/intCell so steady frames write nothing.

import './hudZombies.css';
import { PERK_BIT, VENDING_MACHINES, MAX_PLAYERS } from '../../../../shared/constants.js';
import { h, textCell, intCell, flag } from './util.js';

export const PERK_BADGES = Object.freeze([
  [PERK_BIT.UV_LIGHT, 'UV'],
  [PERK_BIT.OVERKILL, 'OVERKILL'],
  [PERK_BIT.TITAN_TONIC, 'TITAN'],
  [PERK_BIT.OVERCLOCK, 'OVERCLOCK'],
  [PERK_BIT.PHANTOM_SODA, 'PHANTOM'],
  [PERK_BIT.HELLFIRE, 'HELLFIRE'],
  [PERK_BIT.CRYO_SURGE, 'CRYO'],
]);

const pad2 = (n) => String(Math.max(0, n | 0)).padStart(2, '0');
const commas = (n) => String(Math.max(0, Math.round(n))).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

/**
 * The plate's lines from one zombies block, or null with none.
 * @returns {{waveLine: string, scrap: number, bossLine: string, vendingHint: boolean} | null}
 */
export function zombiesPlate(state, localId, localPos) {
  if (!state || !state.waveInfo) return null;
  const { wave, remaining, bossHp, bossMaxHp } = state.waveInfo;
  const row = Array.isArray(state.survivors) ? state.survivors.find((s) => s.id === localId) : null;
  let vendingHint = false;
  if (localPos) {
    for (const m of VENDING_MACHINES) {
      const [ax, ay, az] = m.anchor;
      if ((localPos.x - ax) ** 2 + (localPos.y - ay) ** 2 + (localPos.z - az) ** 2 <= 3.2 * 3.2) {
        vendingHint = true;
        break;
      }
    }
  }
  return {
    waveLine: `WAVE ${pad2(wave)} · ${remaining} REMAINING`,
    scrap: row ? row.scrap : 0,
    bossLine: bossMaxHp > 0 ? `UNDERTAKER ${commas(bossHp)} / ${commas(bossMaxHp)}` : '',
    vendingHint,
  };
}

const ZOMBIE_COLUMNS = Object.freeze(['Kills', 'Heads', 'Revives', 'Scrap', 'Ping']);

/**
 * The scoreboard's Graveyard branch (M14), kept in this lazy chunk so PvP never pays for it:
 * one SURVIVORS table from the snapshot rows (reshaped onto the normal fill), Bravo hidden.
 */
export function zombieBoard(api) {
  const { left, right, fill, finish, setSolo, setStateHidden, setPlayers, S, room } = api;
  for (const tbl of [left, right]) {
    tbl.headStats.forEach((span, i) => { span.textContent = ZOMBIE_COLUMNS[i]; });
    tbl.setZombies(true);
  }
  const grave = S.game.getZombiesState?.() || null;
  const survivors = grave && Array.isArray(grave.survivors) ? [...grave.survivors].sort((a, b) => b.kills - a.kills || a.id - b.id) : [];
  left.used = 0;
  right.used = 0;
  for (let i = 0; i < survivors.length && left.used < MAX_PLAYERS; i++) {
    const s = survivors[i];
    fill(left, S, i, { id: s.id, kills: s.kills, deaths: s.headshots, assists: s.revives, score: s.scrap, ping: -1 }, i + 1);
  }
  left.setName('SURVIVORS');
  left.setTone('');
  left.setTotal(-1);
  left.setCount('');
  right.setHidden(true);
  setStateHidden(true);
  setSolo(true);
  finish(left);
  finish(right);
  setPlayers(`${left.used} / ${room ? room.maxPlayers : MAX_PLAYERS} operators`);
  return left.used;
}

export function createZombies(hud) {
  const el = h('div', 'hud-zombies', hud.top);
  const waveEl = h('div', 'hud-zombies__wave', el);
  const setWave = textCell(waveEl);
  const scrapRow = h('div', 'hud-zombies__scrap', el);
  h('span', 'hud-zombies__scrap-label', scrapRow, '$ ');
  const scrapEl = h('span', 'hud-zombies__scrap-value', scrapRow);
  const setScrap = intCell(scrapEl);
  h('span', 'hud-zombies__scrap-label', scrapRow, ' SCRAP');
  const bossEl = h('div', 'hud-zombies__boss', el);
  const setBoss = textCell(bossEl);
  const perkRow = h('div', 'hud-zombies__perks', el);
  const badges = PERK_BADGES.map(([bit, label]) => {
    const node = h('span', 'hud-zombies__perk', perkRow, label);
    return { bit, set: flag(node, 'is-on') };
  });
  const hintEl = h('div', 'hud-zombies__hint', el, 'H — VENDING');
  const setHint = flag(hintEl, 'is-on');
  const setOn = flag(el, 'is-on');
  // The touch layer's Interact button reads this root class instead of recomputing proximity.
  const setNearRoot = flag(hud.root, 'is-vending-near');
  let lastBadges = -1;

  return {
    update(S) {
      const game = S.game;
      const state = game?.getZombiesState?.() || null;
      const plate = state ? zombiesPlate(state, S.localId, S.state) : null;
      setOn(!!plate);
      setNearRoot(!!plate && plate.vendingHint);
      if (!plate) return;
      setWave(plate.waveLine);
      setScrap(plate.scrap);
      setBoss(plate.bossLine);
      setHint(plate.vendingHint);
      const perks = (S.state?.perks || 0) | 0;
      if (perks !== lastBadges) {
        lastBadges = perks;
        for (const b of badges) b.set((perks & b.bit) !== 0);
      }
    },
    reset() {
      setOn(false);
      setNearRoot(false);
      setHint(false);
      lastBadges = -1;
      for (const b of badges) b.set(false);
      setWave('');
      setBoss('');
      setScrap(-1);
    },
  };
}
