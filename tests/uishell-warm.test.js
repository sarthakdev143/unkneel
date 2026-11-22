// The first Pause of a session no longer builds and lays itself out inside the Esc press (CONTRACT
// 9.12): the shell warms it behind the first match's loading screen (ui/shell/warm.js): attached
// hidden and inert, its layout read once, taken out again exactly as it was.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { warmLayout } from '../client/src/ui/shell/warm.js';

/** An element and a host that record what the browser would see at the layout read. */
function stubs() {
  const seen = [];
  const host = {
    kids: [],
    append(el) {
      this.kids.push(el);
      el.parent = this;
    },
  };
  const el = {
    parent: null,
    inert: false,
    style: { visibility: '' },
    get isConnected() {
      return !!this.parent;
    },
    get offsetWidth() {
      seen.push({ connected: this.isConnected, visibility: this.style.visibility, inert: this.inert });
      return 360;
    },
    remove() {
      if (this.parent) this.parent.kids.splice(this.parent.kids.indexOf(this), 1);
      this.parent = null;
    },
  };
  return { el, host, seen };
}

test('warmLayout: the layout is read once, attached, hidden and inert; the element leaves exactly as it came', () => {
  const { el, host, seen } = stubs();
  assert.equal(warmLayout(el, host), true);
  assert.deepEqual(seen, [{ connected: true, visibility: 'hidden', inert: true }], 'one forced layout, never painted, never focusable');
  assert.equal(el.isConnected, false);
  assert.equal(host.kids.length, 0);
  assert.equal(el.style.visibility, '');
  assert.equal(el.inert, false);
});

test('warmLayout: a view already on screen is left alone', () => {
  const { el, host, seen } = stubs();
  host.append(el);
  assert.equal(warmLayout(el, host), false);
  assert.equal(seen.length, 0);
  assert.equal(el.isConnected, true);
  assert.equal(warmLayout(null, host), false);
});

test('the shell warms the Pause behind the loading screen of the first match, once', () => {
  const src = readFileSync(new URL('../client/src/ui/shell/index.js', import.meta.url), 'utf8');
  assert.match(src, /import \{ warmLayout \} from '\.\/warm\.js';/);
  assert.match(src, /if \(p\.state === 'loading' \|\| p\.state === 'preround'\) prewarmPause\(\);/, 'on the way into a match');
  assert.match(src, /for \(const name of \['pause', 'loadout'\]\)/, 'the Pause and the Loadout board');
  assert.match(src, /warmLayout\(getPanelView\(name\)\.el, panelHost\)/, 'each in the panel host');
  assert.match(src, /if \(pauseWarm \|\| !panelHost\) return;\s*pauseWarm = true;/, 'once a session');
});
