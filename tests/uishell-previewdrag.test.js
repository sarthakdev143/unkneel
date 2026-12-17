// The loadout stage's pointer drag (client/src/ui/shell/previewDrag.js, CONTRACT 9.12): the primary
// pointer's button 0 turns the gun by 0.01 rad per horizontal pixel, captured on the stage; a second
// pointer, another button or a non-primary pointer is ignored; up, cancel, lost capture and detach
// end it; no event is default-prevented (the sheet's touch-action: pan-y keeps vertical scroll).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attachDrag } from '../client/src/ui/shell/previewDrag.js';

function makeHost() {
  const listeners = new Map();
  const captures = [];
  const releases = [];
  const held = new Set();
  const host = {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    setPointerCapture(id) {
      if (held.has(id)) throw new Error(`already captured ${id}`);
      held.add(id);
      captures.push(id);
    },
    releasePointerCapture(id) {
      held.delete(id);
      releases.push(id);
    },
  };
  const fire = (type, init = {}) => {
    const e = {
      type,
      pointerId: 1,
      isPrimary: true,
      button: 0,
      clientX: 0,
      defaultPrevented: false,
      preventDefault() {
        this.defaultPrevented = true;
      },
      ...init,
    };
    for (const fn of [...(listeners.get(type) || [])]) fn(e);
    return e;
  };
  const listenerCount = () => [...listeners.values()].reduce((n, set) => n + set.size, 0);
  return { host, fire, captures, releases, held, listenerCount };
}

function setup(opts = {}) {
  const h = makeHost();
  const adds = [];
  const active = [];
  const drag = attachDrag(h.host, {
    add: (rad) => adds.push(rad),
    onActive: (on) => active.push(on),
    ...opts,
  });
  return { ...h, adds, active, drag };
}

const near = (a, b, msg = '') => assert.ok(Math.abs(a - b) < 1e-9, `${msg} ${a} ~ ${b}`);

test('preview drag: pointerdown starts it on the primary button 0 pointer, captures it, and a horizontal move adds 0.01 rad per px', () => {
  const { fire, captures, adds, active, listenerCount } = setup();
  assert.equal(listenerCount(), 5, 'pointerdown, move, up, cancel and lostpointercapture are heard');
  const down = fire('pointerdown', { pointerId: 7, clientX: 120 });
  assert.equal(down.defaultPrevented, false, 'down never calls preventDefault');
  assert.deepEqual(captures, [7], 'the pointer is captured on the stage');
  assert.deepEqual(active, [true], 'the stage knows a drag is under way');
  const move = fire('pointermove', { pointerId: 7, clientX: 170 });
  assert.equal(move.defaultPrevented, false, 'move never calls preventDefault');
  assert.equal(adds.length, 1);
  near(adds[0], 0.5, 'dx 50 px is 0.5 rad:');
  fire('pointermove', { pointerId: 7, clientX: 150 });
  near(adds[1], -0.2, 'dx -20 px is -0.2 rad:');
  fire('pointermove', { pointerId: 7, clientX: 150 });
  assert.equal(adds.length, 2, 'a move with no horizontal travel adds nothing');
});

test('preview drag: a right or middle button, a non-primary pointer and a disabled stage are ignored', () => {
  const { fire, captures, adds, active } = setup();
  fire('pointerdown', { pointerId: 1, button: 2, clientX: 10 });
  fire('pointerdown', { pointerId: 1, button: 1, clientX: 10 });
  fire('pointerdown', { pointerId: 1, isPrimary: false, clientX: 10 });
  assert.deepEqual(captures, []);
  assert.deepEqual(active, []);
  fire('pointermove', { pointerId: 1, clientX: 60 });
  assert.deepEqual(adds, [], 'nothing was started, so moves add nothing');

  let on = false;
  const gated = setup({ enabled: () => on });
  gated.fire('pointerdown', { pointerId: 2, clientX: 10 });
  assert.deepEqual(gated.captures, [], 'disabled: no capture');
  assert.deepEqual(gated.active, [], 'disabled: not active');
  on = true;
  gated.fire('pointerdown', { pointerId: 2, clientX: 10 });
  gated.fire('pointermove', { pointerId: 2, clientX: 30 });
  assert.deepEqual(gated.captures, [2]);
  near(gated.adds[0], 0.2, 'enabled again: the drag works:');
});

test('preview drag: a second pointer is ignored while one is active, and only the active pointer ends it', () => {
  const { fire, captures, releases, held, adds, active } = setup();
  fire('pointerdown', { pointerId: 10, clientX: 100 });
  fire('pointerdown', { pointerId: 11, isPrimary: false, clientX: 300 });
  fire('pointerdown', { pointerId: 12, isPrimary: true, clientX: 300 });
  assert.deepEqual(captures, [10], 'a second pointer (primary or not: a pen beside a touch) never captures the stage');
  assert.deepEqual(active, [true], 'and never starts a second drag');
  fire('pointermove', { pointerId: 11, clientX: 500 });
  assert.deepEqual(adds, [], 'its moves are ignored');
  fire('pointerup', { pointerId: 11 });
  fire('pointercancel', { pointerId: 11 });
  fire('lostpointercapture', { pointerId: 11 });
  assert.deepEqual(active, [true], 'nor does its ending end the drag');
  assert.deepEqual(releases, []);
  fire('pointermove', { pointerId: 10, clientX: 150 });
  near(adds[0], 0.5, 'the active pointer still turns the gun:');
  fire('pointerup', { pointerId: 10 });
  assert.deepEqual(active, [true, false]);
  assert.deepEqual(releases, [10], 'the active pointer releases its capture');
  assert.equal(held.size, 0, 'no capture is left held');
  fire('pointermove', { pointerId: 10, clientX: 260 });
  assert.equal(adds.length, 1, 'moves after the end add nothing');
});

test('preview drag: pointerup, pointercancel and lostpointercapture each end the drag and release the capture, never preventing defaults', () => {
  for (const endType of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    const { fire, captures, releases, held, adds, active } = setup();
    fire('pointerdown', { pointerId: 3, clientX: 10 });
    const end = fire(endType, { pointerId: 3 });
    assert.equal(end.defaultPrevented, false, `${endType} never calls preventDefault`);
    assert.deepEqual(active, [true, false], `${endType} ends the drag`);
    assert.deepEqual(releases, [3], `${endType} releases the capture`);
    assert.equal(held.size, 0, `${endType}: no capture is left held`);
    fire('pointermove', { pointerId: 3, clientX: 90 });
    assert.deepEqual(adds, [], `${endType}: no turn after the end`);
    assert.deepEqual(captures, [3]);
    // A fresh press starts a new drag.
    fire('pointerdown', { pointerId: 4, clientX: 10 });
    assert.deepEqual(captures, [3, 4]);
    assert.deepEqual(active, [true, false, true]);
  }
});

test('preview drag: detach removes every listener and releases a capture still held', () => {
  const { fire, captures, releases, held, adds, active, listenerCount, drag } = setup();
  fire('pointerdown', { pointerId: 5, clientX: 10 });
  drag.detach();
  assert.equal(listenerCount(), 0, 'no listener remains');
  assert.deepEqual(releases, [5], 'the held capture is released');
  assert.equal(held.size, 0);
  assert.deepEqual(active, [true, false], 'the stage is told the drag ended');
  fire('pointerdown', { pointerId: 6, clientX: 10 });
  fire('pointermove', { pointerId: 6, clientX: 80 });
  assert.deepEqual(captures, [5], 'a detached drag never captures again');
  assert.deepEqual(adds, [], 'and never adds again');

  const idle = setup();
  idle.fire('pointerdown', { pointerId: 8, clientX: 10 });
  idle.fire('pointerup', { pointerId: 8 });
  idle.drag.detach();
  assert.deepEqual(idle.releases, [8], 'an ended drag is not released twice');
  assert.deepEqual(idle.active, [true, false], 'detaching at rest says nothing more');
});
