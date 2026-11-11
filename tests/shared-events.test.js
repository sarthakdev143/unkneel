import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EV, EVENT_NAMES, isEventName, createEventBus } from '../shared/events.js';

test('EV is a frozen map of unique, well-formed names', () => {
  assert.ok(Object.isFrozen(EV));
  const keys = Object.keys(EV);
  assert.ok(keys.length >= 80, `expected the full catalogue, got ${keys.length}`);
  for (const k of keys) {
    assert.match(k, /^[A-Z][A-Z0-9_]*$/, k);
    assert.match(EV[k], /^[a-z]+:[a-z]+$/, `${k} -> ${EV[k]}`);
  }
  assert.equal(new Set(Object.values(EV)).size, keys.length, 'no two keys share a string');
  assert.equal(EVENT_NAMES.size, keys.length);
  assert.ok(isEventName(EV.LOCAL_FIRE));
  assert.ok(!isEventName('local:nope'));
  // A few names other modules hard-depend on.
  assert.equal(EV.APP_STATE, 'app:state');
  assert.equal(EV.LOCAL_FIRE, 'local:fire');
  assert.equal(EV.UI_REQUEST_POINTER_LOCK, 'ui:pointerlock');
});

test('bus delivers synchronously in subscription order and returns an unsubscribe function', () => {
  const bus = createEventBus();
  const seen = [];
  const offA = bus.on(EV.TOAST, (p) => seen.push(`a${p.n}`));
  bus.on(EV.TOAST, (p) => seen.push(`b${p.n}`));
  bus.emit(EV.TOAST, { n: 1 });
  assert.deepEqual(seen, ['a1', 'b1']);
  assert.equal(bus.listenerCount(EV.TOAST), 2);
  offA();
  offA(); // idempotent
  bus.emit(EV.TOAST, { n: 2 });
  assert.deepEqual(seen, ['a1', 'b1', 'b2']);
  bus.emit(EV.RESIZE, { width: 1, height: 1 }); // nobody listens: fine
  bus.clear();
  assert.equal(bus.listenerCount(EV.TOAST), 0);
});

test('once fires a single time; off(name, fn) works for plain handlers', () => {
  const bus = createEventBus();
  let n = 0;
  bus.once(EV.MATCH_READY, () => n++);
  bus.emit(EV.MATCH_READY, {});
  bus.emit(EV.MATCH_READY, {});
  assert.equal(n, 1);
  const fn = () => n++;
  bus.on(EV.MATCH_READY, fn);
  bus.off(EV.MATCH_READY, fn);
  bus.emit(EV.MATCH_READY, {});
  assert.equal(n, 1);
});

test('unknown names throw in on, once and emit; a typo can never subscribe silently', () => {
  const bus = createEventBus();
  assert.throws(() => bus.on(undefined, () => {}), TypeError);
  assert.throws(() => bus.on('local:fier', () => {}), /unknown event name/);
  assert.throws(() => bus.once(EV.NOPE, () => {}), TypeError);
  assert.throws(() => bus.emit('nope:nope', {}), TypeError);
  assert.throws(() => bus.on(EV.TOAST, null), TypeError);
});

test('a throwing handler is reported and does not stop the others', () => {
  const errors = [];
  const bus = createEventBus({ onError: (err, name) => errors.push([name, err.message]) });
  const seen = [];
  bus.on(EV.HIT, () => {
    throw new Error('boom');
  });
  bus.on(EV.HIT, () => seen.push('second'));
  bus.emit(EV.HIT, {});
  assert.deepEqual(seen, ['second']);
  assert.deepEqual(errors, [[EV.HIT, 'boom']]);
});

test('subscriptions changed during an emit: removed handlers are skipped, added ones wait for the next emit', () => {
  const bus = createEventBus();
  const seen = [];
  let offB = () => {};
  bus.on(EV.KILL, () => {
    seen.push('a');
    offB();
    bus.on(EV.KILL, () => seen.push('late'));
  });
  offB = bus.on(EV.KILL, () => seen.push('b'));
  bus.on(EV.KILL, () => seen.push('c'));
  bus.emit(EV.KILL, {});
  assert.deepEqual(seen, ['a', 'c']);
  seen.length = 0;
  bus.emit(EV.KILL, {});
  assert.deepEqual(seen.slice(0, 3), ['a', 'c', 'late']);
});
