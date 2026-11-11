// Controls reference (CONTRACT 9.12): the fixed bindings from
// ctx.input.getBindings(), grouped by what they are for.

import { h } from './dom.js';
import { button } from './controls.js';
import { dialog, kicker } from './frame.js';

const GROUPS = [
  ['Movement', ['move', 'look', 'sprint', 'crouch', 'jump']],
  ['Combat', ['fire', 'ads', 'reload', 'switch', 'last', 'lethal', 'tactical', 'melee']],
  ['Interface', ['scoreboard', 'chat_all', 'chat_team', 'loadout', 'pause', 'mute']],
];

/** "Lethal (hold to cook)" -> ["Lethal", "hold to cook"]; "Crouch / slide ..." -> ["Crouch", "slide ..."]. */
function splitLabel(label) {
  const paren = /^(.*?)\s*\((.*)\)\s*$/.exec(label);
  if (paren) return [paren[1], paren[2]];
  const slash = label.indexOf(' / ');
  if (slash > 0) return [label.slice(0, slash), label.slice(slash + 3)];
  return [label, ''];
}

function bindingRow(binding) {
  const [main, note] = splitLabel(String(binding.label || binding.action));
  return h('div.sh-keys__row', null, [
    h('div.sh-keys__label', null, [h('span.sh-keys__name', { text: main }), note ? h('span.sh-keys__note', { text: note }) : null]),
    h('div.sh-keys__caps', null, (binding.keys || []).map((key) => h('span.bl-kbd', { text: key }))),
  ]);
}

export function createControlsPanel(ctx, shell) {
  const columns = h('div.sh-keys');
  const done = button('Done', { variant: 'primary', sound: 'back', onClick: () => shell.closePanel(true) });
  const view = dialog({
    name: 'controls',
    kicker: 'Reference',
    title: 'Controls',
    width: 980,
    body: [columns],
    footNote: h('p.sh-note', { text: 'Ctrl and W together close a browser tab. Crouch with C whenever you are moving forward.' }),
    foot: [done],
    onClose: () => shell.closePanel(true),
  });

  function render() {
    const bindings = ctx.input?.getBindings?.() || [];
    if (bindings.length === 0) {
      columns.replaceChildren(h('p.sh-note', { text: 'Key bindings are not available right now.' }));
      return;
    }
    const byAction = new Map(bindings.map((b) => [b.action, b]));
    const used = new Set();
    const groups = GROUPS.map(([title, actions]) => {
      const rows = actions.filter((a) => byAction.has(a)).map((a) => (used.add(a), byAction.get(a)));
      return [title, rows];
    });
    // A binding this list does not know yet still shows up.
    for (const b of bindings) if (!used.has(b.action)) groups[groups.length - 1][1].push(b);
    columns.replaceChildren(
      ...groups.filter(([, rows]) => rows.length > 0).map(([title, rows]) => h('section.sh-keys__group', null, [kicker(title), h('div.sh-keys__list', null, rows.map(bindingRow))])),
    );
  }

  return {
    el: view.el,
    focusTarget: () => done,
    show: render,
    hide() {},
    dispose() {},
  };
}
