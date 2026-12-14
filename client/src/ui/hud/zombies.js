// The Graveyard plate (playbook M14): wave and remaining, the local survivor's scrap,
// the Undertaker's health while it walks, the perk strip and the vending hint. Reads only
// game.getZombiesState() (protocol 40) plus the vending anchors for the hint; every text
// goes through textCell/intCell so steady frames write nothing.

import './hudZombies.css';
import { PERK_BIT, VENDING_MACHINES, MAX_PLAYERS, ZOMBIE_CUES } from '../../../../shared/constants.js';
import { EV } from '../../../../shared/events.js';
import { h, svg, textCell, intCell, flag, boundKey } from './util.js';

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
  const { wave, remaining, bossHp, bossMaxHp, intermissionMs } = state.waveInfo;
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
    waveLine: intermissionMs > 0
      ? `WAVE ${pad2(wave)} INCOMING · ${Math.ceil(intermissionMs / 1000)}S`
      : `WAVE ${pad2(wave)} · ${remaining} REMAINING`,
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

/** Restore the PvP column headers after a Graveyard board dressed them (scoreboard.js). */
export function resetZombieBoard({ left, right, labels }) {
  for (const tbl of [left, right]) {
    tbl.headStats.forEach((span, i) => { span.textContent = labels[i]; });
    tbl.setZombies(false);
  }
}

export function createZombies(hud) {
  const el = h('div', 'hud-zombies', hud.fade);
  const waveEl = h('div', 'hud-zombies__wave', el);
  const setWave = textCell(waveEl);
  const scrapRow = h('div', 'hud-zombies__scrap', el);
  h('span', 'hud-zombies__scrap-label', scrapRow, '$ ');
  const scrapEl = h('span', 'hud-zombies__scrap-value', scrapRow);
  const setScrap = intCell(scrapEl);
  h('span', 'hud-zombies__scrap-label', scrapRow, ' SCRAP');
  const bossEl = h('div', 'hud-zombies__boss', el);
  const setBoss = textCell(bossEl);
  // Captions for the major cues (M15 review): the dead have no recorded voices yet, so
  // their shrieks and slams are captioned on the plate instead of only heard.
  const captionEl = h('div', 'hud-zombies__caption', el);
  const setCaption = textCell(captionEl);
  let captionUntil = 0;
  const CAPTIONS = {
    sprinter_shriek: '[ shrieking ]',
    screamer_sonic: '[ screaming ]',
    slam_warn: '[ the ground trembles ]',
    slam: '[ a slam ]',
    grave_warn: '[ the earth stirs ]',
    nuke_siren: '[ siren ]',
    nuke: '[ detonation ]',
    claw: '[ tearing ]',
    cryo: '[ cold spreading ]',
  };
  hud.on?.(EV.ZOMBIE_CUE, (cue) => {
    const text = CAPTIONS[ZOMBIE_CUES[cue?.code] || ''];
    if (!text) return;
    setCaption(text);
    captionUntil = (hud.now?.() || performance.now()) + 3000;
  });
  const perkRow = h('div', 'hud-zombies__perks', el);
  const badges = PERK_BADGES.map(([bit, label]) => {
    const node = h('span', 'hud-zombies__perk', perkRow, label);
    return { bit, set: flag(node, 'is-on') };
  });
  const hintEl = h('div', 'hud-zombies__hint', el);
  const setHintText = textCell(hintEl, 'VENDING');
  let hintKey = '';
  const setHint = flag(hintEl, 'is-on');
  const setOn = flag(el, 'is-on');
  // Interact opens the vending panel (the shell's handler would ride the first load; this
  // widget only exists in Graveyard matches, so the subscription lives here). The panel
  // itself closes beyond its 4 m radius, and the server re-checks every buy.
  hud.on?.(EV.INPUT_ACTION, (p) => {
    if (p?.action === 'interact' && p.down) hud.emit(EV.UI_OPEN_PANEL, { panel: 'vending' });
  });
  // The touch layer's Interact button, created here (lazy chunk) so the first load carries
  // neither it nor its glyph: appended into the touch controls, shown only near a machine
  // (the is-vending-near root class below drives its CSS in hudTouch.css).
  const touchHost = hud.root?.querySelector?.('.hud-touch__controls');
  if (touchHost && !touchHost.querySelector('[data-touch-action="interact"]')) {
    const btn = h('button', 'hud-touch__button hud-touch__button--interact', touchHost);
    btn.type = 'button';
    btn.setAttribute('aria-label', 'Vending');
    btn.setAttribute('aria-pressed', 'false');
    btn.setAttribute('data-touch-action', 'interact');
    const icon = svg('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.7', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', focusable: 'false' }, btn);
    svg('rect', { x: 6, y: 3, width: 12, height: 18, rx: 1.5 }, icon);
    svg('path', { d: 'M9.5 6.5h5v3.5h-5zM9.5 14h5' }, icon);
  }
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
      if (captionUntil && (hud.now?.() || performance.now()) > captionUntil) {
        captionUntil = 0;
        setCaption('');
      }
      setHint(plate.vendingHint);
      if (plate.vendingHint) {
        const key = S.device === 'kbm' ? boundKey(hud.ctx, 'interact', 'H') : '';
        if (key !== hintKey) {
          hintKey = key;
          setHintText(key ? `${key} — VENDING` : 'VENDING');
        }
      }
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
      setCaption('');
      captionUntil = 0;
      setScrap(-1);
    },
  };
}
