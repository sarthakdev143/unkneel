import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createFakeDom } from '../client/src/ui/hud/dev/fakeDom.js';
import { createTouchControls } from '../client/src/input/touchControls.js';

const touchCss = readFileSync(new URL('../client/src/ui/hud/hudTouch.css', import.meta.url), 'utf8');

function all(node, predicate, out = []) {
  if (predicate(node)) out.push(node);
  for (const child of node.children || []) if (child.nodeType === 1) all(child, predicate, out);
  return out;
}

function setup() {
  const previousDocument = globalThis.document;
  const previousWindow = globalThis.window;
  const dom = createFakeDom();
  const calls = { buttons: [], looks: [] };
  globalThis.document = dom.document;
  globalThis.window = {
    innerWidth: 844,
    innerHeight: 390,
    addEventListener() {},
    removeEventListener() {},
  };
  const hud = {
    root: dom.document.createElement('div'),
    ctx: {
      dom: {},
      app: { getState: () => 'live' },
      settings: { get: (key) => ({ touchButtonSize: 56, touchButtonOpacity: 0.72 })[key] },
      input: {
        isTouchEnabled: () => true,
        getMode: () => 'game',
        setTouchButton: (...args) => calls.buttons.push(args),
        addTouchLook: (...args) => calls.looks.push(args),
      },
    },
  };
  const controls = createTouchControls(hud);
  controls.update();
  const root = all(hud.root, (node) => node.classList?.contains('hud-touch'))[0];
  const buttons = all(root, (node) => node.tagName === 'BUTTON');
  for (const button of buttons) button.closest = (selector) => selector === '[data-touch-action]' ? button : null;
  return {
    dom, calls, controls, root, buttons,
    close() {
      controls.dispose();
      if (previousDocument === undefined) delete globalThis.document;
      else globalThis.document = previousDocument;
      if (previousWindow === undefined) delete globalThis.window;
      else globalThis.window = previousWindow;
    },
  };
}

function buttonFor(buttons, action, position) {
  return buttons.find((button) => button.getAttribute('data-touch-action') === action &&
    (!position || button.classList.contains(`hud-touch__button--${position}`)));
}

function rule(name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = touchCss.match(new RegExp(`\\.hud-touch__button--${escaped}\\s*\\{([^}]*)\\}`));
  assert.ok(match, `missing touch layout rule for ${name}`);
  return Object.fromEntries([...match[1].matchAll(/([\w-]+)\s*:\s*([^;]+);/g)].map(([, key, value]) => [key, value.trim()]));
}

test('mobile touch controls use icon buttons, two FIRE targets, and the weapon panel as swap target', () => {
  const h = setup();
  try {
    assert.equal(h.buttons.filter((button) => button.getAttribute('data-touch-action') === 'fire').length, 2);
    assert.equal(h.buttons.filter((button) => button.getAttribute('data-touch-action') === 'swap').length, 1);
    for (const button of h.buttons) {
      assert.ok(button.getAttribute('aria-label'), 'controls keep accessible names');
      assert.equal(button.textContent, '', 'button labels are not drawn over the view');
      if (!button.classList.contains('hud-touch__button--swap-target')) {
        assert.ok(button.children.some((child) => child.tagName === 'SVG'), `${button.getAttribute('aria-label')} has an inline icon`);
      }
    }
    assert.ok(buttonFor(h.buttons, 'swap', 'swap-target'), 'swap uses an invisible hit area over the bottom-centre weapon panel');
    assert.equal(h.root.style.getPropertyValue('--touch-scale'), '0.875');
  } finally {
    h.close();
  }
});

test('touch buttons follow the requested mobile-FPS positions and scale', () => {
  const expected = {
    'fire-left': ['56px', '20%', '38%'],
    fire: ['84px', '84%', '64%'],
    ads: ['60px', '72%', '50%'],
    jump: ['60px', '93%', '82%'],
    crouch: ['52px', '76%', '86%'],
    reload: ['48px', '88%', '40%'],
    melee: ['40px', '96%', '30%'],
    tactical: ['40px', '96%', '41%'],
    lethal: ['40px', '96%', '52%'],
    'lean-left': ['40px', '60%', '22%', '32px'],
    'lean-right': ['40px', '66%', '22%', '32px'],
    scoreboard: ['36px', 'calc(100% - 126px)', '20px'],
    pause: ['36px', 'calc(100% - 84px)', '20px'],
  };
  for (const [name, [diameter, left, top, height = diameter]] of Object.entries(expected)) {
    const css = rule(name);
    assert.equal(css.width, diameter, `${name} width`);
    assert.equal(css.height, height, `${name} height`);
    assert.equal(css.left, left, `${name} horizontal placement`);
    assert.equal(css.top, top, `${name} vertical placement`);
  }
  assert.match(touchCss, /scale:\s*var\(--touch-scale\)/, 'the touch-size setting scales the control targets');
  assert.match(touchCss, /border:\s*1\.5px solid rgba\(242, 243, 245, 0\.35\)/, 'button rings stay thin and faint');
  assert.match(touchCss, /\.hud-touch__button--lean-left\s*\{[^}]*border-radius:\s*999px;/s, 'lean controls are pills');
  assert.match(touchCss, /\.hud-root\.is-touch \.hud-weapon\s*\{[^}]*left:\s*50%;/s, 'the weapon panel sits at bottom centre on touch');
  assert.match(touchCss, /\.hud-root\.is-touch \.hud-practice\s*\{\s*top:\s*calc\(var\(--hud-m\) \+ var\(--hud-px\) \* 268\);/, 'the practice tally clears the left Fire target on touch');
  const swap = rule('swap-target');
  assert.equal(swap.width, '200px');
  assert.equal(swap.height, '160px', 'the swap target covers the full bottom-centre weapon panel');
  assert.equal(swap.left, '50%');
  assert.equal(swap['min-height'], '48px', 'the weapon-panel hit area remains at least 48 px tall');
});

test('simultaneous FIRE buttons release independently and either FIRE drag still looks', () => {
  const h = setup();
  try {
    const [leftFire, rightFire] = h.buttons.filter((button) => button.getAttribute('data-touch-action') === 'fire');
    h.root.fire('pointerdown', { target: leftFire, pointerId: 11, clientX: 100, clientY: 140 });
    h.root.fire('pointerdown', { target: rightFire, pointerId: 12, clientX: 710, clientY: 250 });
    h.root.fire('pointermove', { target: leftFire, pointerId: 11, clientX: 103, clientY: 146 });
    h.root.fire('pointermove', { target: rightFire, pointerId: 12, clientX: 718, clientY: 246 });
    h.root.fire('pointerup', { target: leftFire, pointerId: 11 });

    assert.deepEqual(h.calls.buttons, [['fire', true, 11], ['fire', true, 12], ['fire', false, 11]]);
    assert.deepEqual(h.calls.looks, [[3, 6], [8, -4]], 'dragging either FIRE button contributes look');
    assert.equal(leftFire.classList.contains('is-down'), false);
    assert.equal(rightFire.classList.contains('is-down'), true, 'releasing one FIRE button leaves the other visibly held');
    h.root.fire('pointerup', { target: rightFire, pointerId: 12 });
    assert.deepEqual(h.calls.buttons.at(-1), ['fire', false, 12]);
  } finally {
    h.close();
  }
});
