// The vending panel (Graveyard, playbook M14): the server owns every grant (M12) — this
// panel only asks (EV.UI_VENDING_BUY, one outstanding request) and shows the snapshot's
// scrap, never a locally decremented balance. Rows come from the shared catalogue filtered
// to the machine the survivor is standing at; a refusal's code is mapped to its line here
// and the panel stays open. The wave does not pause for shopping.

import './vending.css';
import { EV } from '../../../../shared/events.js';
import { VENDING_CATALOG, VENDING_MACHINES, PERK_BIT } from '../../../../shared/constants.js';
import { WEAPONS } from '../../../../shared/weapons.js';
import { h, setText, setClass } from './dom.js';
import { dialog } from './frame.js';
import { button } from './controls.js';
import { armClick } from './menuNav.js';

export const HINT_RANGE_M = 3.2;
export const CLOSE_RANGE_M = 4.0;

export const REFUSAL_TEXT = Object.freeze({
  funds: 'Not enough scrap.',
  owned: 'Already owned.',
  busy: 'Hands busy — finish that first.',
  range: 'Too far from the machine.',
  state: 'Unavailable right now.',
  stale: 'Stale request — try again.',
  invalid: 'Not sold at this machine.',
});

/** The nearest vending machine anchor to a position, or null outside `range` metres. */
export function nearestMachine(x, y, z, range = HINT_RANGE_M) {
  let best = null;
  let bestD = range * range;
  for (const m of VENDING_MACHINES) {
    const [ax, ay, az] = m.anchor;
    const d = (x - ax) ** 2 + (y - ay) ** 2 + (z - az) ** 2;
    if (d <= bestD) {
      bestD = d;
      best = m;
    }
  }
  return best;
}

const ITEM_NAME = Object.freeze({
  uv_light: 'UV Light',
  overkill: 'Overkill',
  titan_tonic: 'Titan Tonic',
  overclock: 'Overclock',
  phantom_soda: 'Phantom Soda',
  hellfire: 'Hellfire',
  cryo_surge: 'Cryo Surge',
  ammo: 'Refill Ammo',
  mystery_crate: 'Mystery Crate',
  tactical_nuke: 'Tactical Nuke',
});
const ITEM_DESC = Object.freeze({
  uv_light: 'Your beam reveals Phantoms.',
  overkill: 'A second primary in the sidearm slot.',
  titan_tonic: '150 health, regenerated to the new ceiling.',
  overclock: 'Fire faster, reload twice as fast.',
  phantom_soda: 'Run a quarter faster.',
  hellfire: 'Burning rounds set the dead alight.',
  cryo_surge: 'Reloads chill whatever is close.',
  ammo: 'Refill both weapons to full reserve.',
  mystery_crate: 'A random gun, free of charge today only in dreams.',
  tactical_nuke: 'Ends every infected standing. Once.',
});

/** Whether a catalogue item is already owned (perk bit held, or the Hydra in hand). */
export function itemOwned(item, perks, weapons) {
  if (item.bit && (perks & item.bit) !== 0) return true;
  if (item.id === 'hydra' && weapons && weapons[0] === 'hydra') return true;
  return false;
}

export function createVendingPanel(ctx, shell) {
  const listEl = h('div.sh-vending__list');
  const noteEl = h('p.sh-vending__note', { role: 'status' });
  const balanceEl = h('span.sh-vending__amount');
  let machine = null;
  let pending = false;
  let pendingMachine = '';
  let rows = new Map();
  let open = false;
  let note = 'The wave does not wait while you shop. Interact again or step away to close.';

  const localState = () => ctx.game?.getLocalState?.() || null;
  const graveState = () => ctx.game?.getZombiesState?.() || null;
  function localRow() {
    const st = graveState();
    const id = ctx.game?.getLocalId?.();
    return st && Array.isArray(st.survivors) ? st.survivors.find((s) => s.id === id) || null : null;
  }

  function rebuildRows() {
    rows = new Map();
    listEl.replaceChildren();
    if (!machine) return;
    for (const item of VENDING_CATALOG.filter((i) => i.machineId === machine.id)) {
      const costEl = h('span.sh-vending__cost');
      const row = h('button.sh-vending__item', {
        type: 'button',
        data: { id: `vending-${item.id}`, sound: 'click' },
      }, [
        h('span', null, [
          h('span.sh-vending__name', { text: ITEM_NAME[item.id] || WEAPONS[item.id]?.name || item.id }),
          h('div.sh-vending__desc', { text: ITEM_DESC[item.id] || '' }),
        ]),
        costEl,
      ]);
      armClick(row, () => buy(item));
      listEl.append(row);
      rows.set(item.id, { el: row, costEl, item });
    }
  }

  function buy(item) {
    if (!machine || pending) return;
    const row = rows.get(item.id);
    if (!row || row.el.disabled) return;
    pending = true;
    pendingMachine = machine.id;
    setNote('');
    sync();
    ctx.events.emit(EV.UI_VENDING_BUY, { machineId: machine.id, itemId: item.id });
  }

  function setNote(text, isError = false) {
    note = text;
    setText(noteEl, text);
    setClass(noteEl, 'is-error', isError);
  }

  function sync() {
    const st = localState();
    const grave = graveState();
    if (!open) return;
    // Closing conditions: dead, downed, match gone, or walked out past the close radius.
    if (!st || !st.alive || st.downed || !grave) {
      shell.closePanel(true);
      return;
    }
    const near = nearestMachine(st.x, st.y, st.z, CLOSE_RANGE_M);
    if (!near) {
      shell.closePanel(true);
      return;
    }
    if (!machine || machine.id !== near.id) {
      machine = near;
      rebuildRows();
    }
    const row = localRow();
    const scrap = row ? row.scrap : 0;
    setText(balanceEl, `$ ${scrap}`);
    const perks = (st.perks || 0) | (row?.perks || 0);
    for (const { el, costEl, item } of rows.values()) {
      const owned = itemOwned(item, perks, st.weapons);
      const locked = item.id === 'tactical_nuke' && grave.waveInfo?.nukeAt > 0;
      setText(costEl, owned ? 'OWNED' : locked ? 'INBOUND' : `$ ${item.cost}`);
      setClass(el, 'is-mine', owned);
      el.disabled = pending || owned || locked || scrap < item.cost;
    }
    if (!pending && noteEl.textContent !== note) setText(noteEl, note);
  }

  const offResult = ctx.events.on(EV.VENDING_RESULT, (res) => {
    if (!open || !pending) return; // a late result for a closed panel is dropped here
    pending = false;
    if (res.code === 'ok') {
      setNote(res.granted && res.granted !== pendingMachine ? `Granted: ${displayName(res.granted)}.` : 'Done.');
    } else {
      setNote(REFUSAL_TEXT[res.code] || REFUSAL_TEXT.invalid, true);
    }
    sync();
  });

  function displayName(id) {
    return ITEM_NAME[id] || WEAPONS[id]?.name || id;
  }

  const view = dialog({
    name: 'vending',
    kicker: 'Graveyard vendor',
    title: 'Vending',
    width: 560,
    body: [listEl, noteEl],
    foot: [
      h('div.sh-vending__balance', null, [h('span.sh-vending__balance-label', { text: 'Scrap' }), balanceEl]),
      button('Back to the fight', { variant: 'ghost', sound: 'back', onClick: () => shell.closePanel(true) }),
    ],
    onClose: () => shell.closePanel(true),
  });

  return {
    el: view.el,
    focusTarget: () => view.el.querySelector('.sh-vending__item:not(:disabled)') || view.el,
    show() {
      open = true;
      pending = false;
      machine = null;
      setNote(note && note !== '' ? note : 'The wave does not wait while you shop.');
      const st = localState();
      if (st) {
        machine = nearestMachine(st.x, st.y, st.z, CLOSE_RANGE_M);
        rebuildRows();
      }
      sync();
    },
    hide() {
      open = false;
      pending = false;
      machine = null;
    },
    update: sync,
    dispose: offResult,
  };
}

// PERK_BIT is re-exported context for callers/tests that join owned rows to the live perks.
export { PERK_BIT };
