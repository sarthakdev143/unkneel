// tools/ux-audit.mjs rect logic (AUDIT's clipped / collide rules): the pure helpers the page
// evaluate receives, pinned against the triage cases without a browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { visibleRect, cutBy, rectOverlap } from '../tools/ux-audit.mjs';

const box = (left, top, right, bottom, overflowX, overflowY, what, extra = {}) => ({ left, top, right, bottom, overflowX, overflowY, what, ...extra });

test('modes: ink below an auto-Y scrollport inside a hidden dialog is not cut', () => {
  const body = box(100, 80, 900, 480, 'hidden', 'auto', 'sh-modal__body');
  const dialog = box(40, 40, 1240, 520, 'hidden', 'hidden', 'sh-modal');
  const ink = { left: 130, top: 460, right: 260, bottom: 530 };
  assert.deepEqual(visibleRect(ink, [body, dialog]), { left: 130, top: 460, right: 260, bottom: 480 }, 'visible ink clipped to the scrollport bottom');
  assert.equal(cutBy(ink, [body, dialog], 1280), null, 'auto-Y scrolls (not clips) and stops the walk before the hidden dialog');
});

test('controls: key ink past bl-layer bottom but inside a scrollport stops at the scrollport', () => {
  const scroll = box(20, 380, 880, 460, 'hidden', 'auto', 'sh-gentle__level--scroll');
  const layer = box(0, 0, 915, 412, 'hidden', 'hidden', 'bl-layer');
  const ink = { left: 100, top: 400, right: 300, bottom: 440 };
  assert.deepEqual(visibleRect(ink, [scroll, layer]), { left: 100, top: 400, right: 300, bottom: 412 }, 'bl-layer clips the visible ink');
  assert.equal(cutBy(ink, [scroll, layer], 915), null, 'the auto-Y scrollport stops the walk before bl-layer');
});

test('genuine cut: nowrap ink past a hidden ancestor right edge is cut by that ancestor', () => {
  const hidden = box(100, 100, 200, 160, 'hidden', 'hidden', 'sh-mode__name');
  const ink = { left: 140, top: 115, right: 260, bottom: 135 };
  assert.deepEqual(visibleRect(ink, [hidden]), { left: 140, top: 115, right: 200, bottom: 135 }, 'visible ink stops at the hidden right edge');
  assert.deepEqual(cutBy(ink, [hidden], 1280), { by: 'sh-mode__name', axis: 'x', edge: 60 }, 'the hidden ancestor is named with its x axis and 60 px cut');
});

test('profile statvalue: horizontal ink past a hidden-X ancestor is cut even with overflow-Y auto', () => {
  const stat = box(80, 200, 180, 280, 'hidden', 'auto', 'sh-prof__stat');
  const ink = { left: 96, top: 220, right: 240, bottom: 240 };
  assert.deepEqual(visibleRect(ink, [stat]), { left: 96, top: 220, right: 180, bottom: 240 }, 'visible ink stops at the stat right edge');
  assert.deepEqual(cutBy(ink, [stat], 1280), { by: 'sh-prof__stat', axis: 'x', edge: 60 }, 'hidden-X cuts on the x axis while Y stays scrollable');
});

test('genuine y cut: ink past a hidden ancestor bottom is attributed to y, not x', () => {
  const hidden = box(100, 100, 200, 160, 'hidden', 'hidden', 'sh-panel');
  const ink = { left: 120, top: 140, right: 180, bottom: 230 };
  assert.deepEqual(cutBy(ink, [hidden], 1280), { by: 'sh-panel', axis: 'y', edge: 70 }, 'below-fold ink records the y axis and 70 px');
});

test('frame right: ink past the viewport edge is attributed to frame-right', () => {
  const ink = { left: 1250, top: 10, right: 1320, bottom: 30 };
  assert.deepEqual(cutBy(ink, [], 1280), { by: 'the frame', axis: 'frame-right', edge: 40 }, 'viewport cut records frame-right and 40 px');
});

test('fixed band escapes an overflow-hidden modal, but a transformed ancestor contains it', () => {
  const modal = box(40, 40, 1240, 480, 'hidden', 'hidden', 'sh-modal');
  const band = box(0, 440, 1280, 720, 'visible', 'visible', 'sh-v3__foot', { position: 'fixed' });
  const ink = { left: 100, top: 460, right: 300, bottom: 520 };
  assert.deepEqual(visibleRect(ink, [band, modal]), ink, 'fixed band escapes the modal clip (viewport only, non-null)');
  const transformed = { ...modal, fixedCb: true };
  assert.deepEqual(visibleRect(ink, [band, transformed]), { left: 100, top: 460, right: 300, bottom: 480 }, 'transformed ancestor clips the fixed band');
});

test('collide: name clipped by the scroll body does not overlap the foot on visible rects', () => {
  const body = box(100, 80, 900, 450, 'hidden', 'auto', 'sh-modal__body');
  const dialog = box(40, 40, 1240, 520, 'hidden', 'hidden', 'sh-modal');
  const name = { left: 100, top: 430, right: 220, bottom: 460 };
  const foot = { left: 100, top: 455, right: 250, bottom: 470 };
  const nameVis = visibleRect(name, [body, dialog]);
  const footVis = visibleRect(foot, [dialog]);
  assert.ok(rectOverlap(name, foot), 'raw ink rects overlap by 5 px vertically');
  assert.deepEqual(nameVis, { left: 100, top: 430, right: 220, bottom: 450 }, 'name visible above the foot');
  assert.equal(rectOverlap(nameVis, footVis), null, 'clipped name and foot do not overlap');
});
