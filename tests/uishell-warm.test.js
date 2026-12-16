// The first Pause of a session no longer builds and lays itself out inside the Esc press (CONTRACT
// 9.12): the shell warms it behind the first match's loading screen (ui/shell/warm.js): attached
// hidden and inert, its layout read once, taken out again exactly as it was.
import { canStubCss } from './support/cssStub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EV, createEventBus } from '../shared/events.js';
import { installDom } from './support/v3dom.js';
import { warmLayout } from '../client/src/ui/shell/warm.js';

const opts = canStubCss ? {} : { skip: 'node:module registerHooks is not available in this Node version' };
const shellMod = canStubCss ? await import('../client/src/ui/shell/index.js') : null;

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

/** The whole shell on Home on the small DOM, with every element it builds recorded. */
async function withShell(fn) {
  const dom = installDom();
  const events = createEventBus();
  let state = 'menu';
  const shellLayer = dom.doc.createElement('div');
  const overlay = dom.doc.createElement('div');
  dom.doc.body.append(shellLayer, overlay);
  const made = [];
  const create = dom.doc.createElement;
  dom.doc.createElement = (tag) => {
    const el = create(tag);
    made.push(el);
    return el;
  };
  const ctx = {
    events,
    params: {},
    dom: { shell: shellLayer, overlay },
    debug: { reportError() {}, registerCommand() {} },
    settings: { get: () => undefined },
    app: { getState: () => state, getPrevState: () => 'menu', isInMatch: () => false },
    game: {
      getRoom: () => null, getLocalId: () => 1, getProfile: () => null, getAccountConfig: () => null,
      getLoadout: () => null, getMatch: () => null, getResult: () => null, getPhase: () => 0,
      getTeamOf: () => 1, getPlayerName: () => 'Vik', getScores: () => [], getTeamScores: () => [0, 0],
      getPhaseTimeLeft: () => 0,
    },
    engine: null,
    net: { getStatus: () => 'open', getPing: () => 20 },
  };
  const shell = shellMod.createShell();
  shell.init(ctx);
  const go = (next) => {
    const prev = state;
    state = next;
    events.emit(EV.APP_STATE, { state: next, prev });
  };
  try {
    await fn({ shellLayer, made, go });
  } finally {
    shell.dispose();
    dom.restore();
  }
}

test('the shell warms the Pause and the Loadout board behind the loading screen of the first match, once', opts, async () => {
  await withShell(({ shellLayer, made, go }) => {
    const warmed = () => made.filter((el) => el.classList?.contains('sh-modal--pause') || el.classList?.contains('sh-loadout'));
    const panels = () => shellLayer.querySelector('.sh-panels');
    assert.equal(warmed().length, 0, 'nothing built before a match');
    go('loading');
    assert.equal(warmed().length, 2, 'the Pause and the Loadout board built while the match loads');
    assert.ok(warmed().every((el) => !el.isConnected), 'behind the screen, and out again');
    assert.equal(panels().children.length, 0, 'nothing left in the panel host');
    // The next match does not read their layout again: once a session.
    let reads = 0;
    for (const el of warmed()) Object.defineProperty(el, 'offsetWidth', { configurable: true, get: () => { reads++; return 360; } });
    go('live');
    go('loading');
    assert.equal(warmed().length, 2, 'nothing built again');
    assert.equal(reads, 0, 'not laid out again');
  });
  await withShell(({ made, go }) => {
    go('preround');
    assert.equal(made.filter((el) => el.classList?.contains('sh-modal--pause') || el.classList?.contains('sh-loadout')).length, 2, 'and on the way into the pre-round');
  });
});
