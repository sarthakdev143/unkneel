// The player's key bindings (CONTRACT 9.1): the stored object cleaned and
// indexed code -> actions, and the rows and edits the Controls panel works
// through. Extracted from createInput (input.js) unchanged; the tables and
// validation it reads stay in bindings.js.

import { ACTIONS, actionDef, bindingConflicts, cleanBindings, defaultBindings, keyLabel, isBindableCode, MAX_KEYS_PER_ACTION } from './bindings.js';

/**
 * @param {object} deps
 * @param {() => unknown} deps.readStored the stored `bindings` setting (ctx.settings.get)
 * @param {(next: Record<string, string[]>) => void} deps.writeStored writes a bindings object through the settings (validated, persisted, announced)
 * @param {() => void} deps.onRebuild called before every rebuild (push-to-talk is let go: a rebinding changes what is held)
 */
export function createBindingStore({ readStored, writeStored, onRebuild }) {
  /** @type {Record<string, string[]>} */
  let bindings = defaultBindings();
  /** @type {Map<string, string[]>} code -> actions bound to it */
  let byCode = new Map();

  function rebuild() {
    onRebuild();
    bindings = cleanBindings(readStored());
    byCode = new Map();
    for (const def of ACTIONS) {
      for (const code of bindings[def.action] || []) {
        const list = byCode.get(code);
        if (list) list.push(def.action);
        else byCode.set(code, [def.action]);
      }
    }
  }

  /** Write a new bindings object through the settings (validated, persisted, announced). */
  function commit(next) {
    writeStored(next);
    rebuild();
  }

  return {
    rebuild,
    /** The actions bound to one code, or null when none is. */
    actionsOf: (code) => byCode.get(code) || null,
    /** The codes bound to one action (the live list; callers only read it). */
    codesFor: (action) => bindings[action] || [],
    /**
     * Every action with its current keys, in display order, plus the two
     * fixed ones (look, pause). `keys` are labels, `codes` are the raw codes.
     */
    getBindings() {
      const conflicts = bindingConflicts(bindings);
      const rows = ACTIONS.map((def) => ({
        action: def.action,
        label: def.label,
        note: def.note || '',
        group: def.group,
        rebindable: true,
        codes: (bindings[def.action] || []).slice(),
        keys: (bindings[def.action] || []).map(keyLabel),
        alsoOn: (conflicts[def.action] || []).map((id) => actionDef(id).label),
      }));
      rows.splice(4, 0, { action: 'look', label: 'Look', note: '', group: 'move', rebindable: false, codes: [], keys: ['Mouse'], alsoOn: [] });
      rows.push({ action: 'pause', label: 'Pause', note: '', group: 'ui', rebindable: false, codes: ['Escape'], keys: ['Esc'], alsoOn: [] });
      return rows;
    },
    /** Label of the first key bound to an action ('' when unbound): HUD hints. */
    keyFor(action) {
      if (action === 'pause') return 'Esc';
      const code = (bindings[action] || [])[0];
      return code ? keyLabel(code) : '';
    },
    /**
     * Bind `code` to `action` in slot `index` (0 or 1). Other actions keep
     * the code: one key may serve two actions (the panel warns about it).
     * @returns {string[]} the other actions that also have the code
     */
    setBinding(action, index, code) {
      if (!actionDef(action) || !isBindableCode(code, action)) return [];
      const next = cleanBindings(bindings);
      const alsoOn = Object.keys(next).filter((id) => id !== action && next[id].includes(code));
      const list = next[action].filter((c) => c !== code);
      const slot = Math.max(0, Math.min(MAX_KEYS_PER_ACTION - 1, index | 0));
      if (slot < list.length) list[slot] = code;
      else list.push(code);
      next[action] = list.slice(0, MAX_KEYS_PER_ACTION);
      commit(next);
      return alsoOn;
    },
    clearBinding(action, index) {
      if (!actionDef(action)) return;
      const next = cleanBindings(bindings);
      next[action].splice(index | 0, 1);
      commit(next);
    },
    resetBindings() {
      commit(defaultBindings());
    },
  };
}
