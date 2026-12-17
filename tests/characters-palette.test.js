// The team kits' colour separation: the measurable evidence behind CONTRACT 2.2 ("In 3D, ALPHA
// wears the woodland print (an olive kit) and BRAVO the same print shifted to desert tan ... BRAVO's
// kit `fabric` is ALPHA's through that shift") and 9.9 ("Enemy highlight ... in the colour of
// `settings.enemyColor`; team mates never"). CONTRACT states the intent in words and no numeric
// contrast rule, so every threshold below is this test's own; each is labelled where it is used.
// Pure maths on the palette, no WebGL.

import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { TEAM, TEAM_KIT } from '../shared/constants.js';
import { kitPalette, SLOT } from '../client/src/models/character/palette.js';
import { createScanMaterial, setScanTeam, desertShift } from '../client/src/models/character/scanMaterial.js';

/** CIE76 ΔE: 10 is the "clearly different colours" band (a just-noticeable difference is about 2.3). */
const MIN_DE = 10;
/** WCAG relative-luminance ratio: 1.5 keeps a side cue in a colourless view (1.4.11 asks 3:1 of a
 *  flat pair of adjacent colours; a soldier is a lit 3D body, so the bar here is the weaker one). */
const MIN_VALUE_RATIO = 1.5;
/** Degrees of hue between the two fabrics: the contract's olive against tan, not two greys. */
const MIN_HUE = 15;
/** Identity surfaces that must survive each dichromacy at MIN_DE. */
const MIN_CVD_SLOTS = 2;

/** The surfaces a soldier is read by at range. The balaclava, pads and webbing are small, dark and
 *  shaded off the fabric or gear, so they are not asked to carry the side on their own. */
const IDENTITY = ['FABRIC', 'SHIRT', 'GEAR', 'GEAR_DARK', 'ARMBAND'];

const ALPHA = kitPalette(TEAM.ALPHA);
const BRAVO = kitPalette(TEAM.BRAVO);

/** WCAG relative luminance: the palette's linear-light sRGB channels, weighted. */
const luminance = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** WCAG contrast ratio of two linear-light colours. */
function ratio(x, y) {
  const a = luminance(x);
  const b = luminance(y);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/** CIE L*a*b* (D65) of a linear-light colour. */
function lab([r, g, b]) {
  const X = r * 0.4124564 + g * 0.3575761 + b * 0.1804375;
  const Y = r * 0.2126729 + g * 0.7151522 + b * 0.072175;
  const Z = r * 0.0193339 + g * 0.119192 + b * 0.9503041;
  const f = (t) => (t > 216 / 24389 ? Math.cbrt(t) : (841 / 108) * t + 4 / 29);
  return [116 * f(Y) - 16, 500 * (f(X / 0.95047) - f(Y)), 200 * (f(Y) - f(Z / 1.08883))];
}

/** CIE76 ΔE of two linear-light colours. */
function deltaE(x, y) {
  const p = lab(x);
  const q = lab(y);
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}

/** Vienot 1999 dichromacy approximations, on linear RGB: what each deficiency leaves of a colour. */
const CVD = {
  protanopia: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  deuteranopia: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
  tritanopia: [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.3039]],
};

const simulate = (rgb, m) => m.map((row) => Math.min(1, Math.max(0, row[0] * rgb[0] + row[1] * rgb[1] + row[2] * rgb[2])));

const toSrgb = (v) => (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);

/** HSL (hue in degrees, saturation and lightness 0..1) of sRGB channels 0..1. */
function hsl([r, g, b]) {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d > 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s: max > 0 ? d / max : 0, l: (max + min) / 2 };
}

const hslOfHex = (hex) => hsl([((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255]);
const hslOfLinear = (rgb) => hsl(rgb.map((v) => Math.min(1, Math.max(0, toSrgb(v)))));
const linearOf = (hex) => {
  const c = new THREE.Color().setHex(hex);
  return [c.r, c.g, c.b];
};

test('the two kits are clearly different colours on every surface a soldier is read by (ΔE76 ≥ 10)', () => {
  for (const slot of IDENTITY) {
    const d = deltaE(ALPHA[SLOT[slot]], BRAVO[SLOT[slot]]);
    assert.ok(d >= MIN_DE, `${slot}: enemy vs friendly ΔE76 ${d.toFixed(1)}, under ${MIN_DE}`);
  }
});

test('the side reads without colour: two identity surfaces differ by ≥ 1.5:1 relative luminance', () => {
  const carrying = IDENTITY.filter((slot) => ratio(ALPHA[SLOT[slot]], BRAVO[SLOT[slot]]) >= MIN_VALUE_RATIO);
  assert.ok(carrying.length >= 2, `only ${carrying.join(', ') || 'no surface'} carries a value difference`);
  // The fabric is luminance-matched on purpose (2.2: BRAVO's fabric is ALPHA's through the tan
  // shift), so the value cue is owed by the gear and the armband, not the fatigues.
  assert.ok(ratio(ALPHA[SLOT.FABRIC], BRAVO[SLOT.FABRIC]) < 1.1, 'the fabric pair is luminance-matched by design');
});

test("the fabric pair is the contract's olive against tan: ≥ 15° of hue apart, neither a grey", () => {
  const a = hslOfHex(TEAM_KIT[TEAM.ALPHA].fabric);
  const b = hslOfHex(TEAM_KIT[TEAM.BRAVO].fabric);
  const gap = Math.abs(a.h - b.h); // both in the 0..90 warm quadrant, so no wraparound
  assert.ok(gap >= MIN_HUE, `ALPHA ${a.h.toFixed(0)}° vs BRAVO ${b.h.toFixed(0)}°: ${gap.toFixed(0)}° apart`);
  assert.ok(a.s >= 0.2 && b.s >= 0.2, `a colour, not a grey (saturation ${a.s.toFixed(2)} / ${b.s.toFixed(2)})`);
});

test('colour-blind differential safety: ≥ 2 identity surfaces keep ΔE76 ≥ 10 under each dichromacy', () => {
  for (const [name, m] of Object.entries(CVD)) {
    const kept = IDENTITY.filter((slot) => deltaE(simulate(ALPHA[SLOT[slot]], m), simulate(BRAVO[SLOT[slot]], m)) >= MIN_DE);
    assert.ok(kept.length >= MIN_CVD_SLOTS, `${name}: only ${kept.join(', ') || 'nothing'} keeps ΔE76 ≥ ${MIN_DE}`);
  }
});

test('scan mode: the desert tint is on for BRAVO alone, and it turns green-led print pixels tan at their own luminance', () => {
  const make = (team) => createScanMaterial({ color: new THREE.Texture(), normal: new THREE.Texture(), orm: new THREE.Texture() }, team);
  const [none, alpha, bravo] = [TEAM.NONE, TEAM.ALPHA, TEAM.BRAVO].map(make);
  assert.equal(bravo.userData.kitTeam.value, 1, 'BRAVO takes the desert tint');
  assert.equal(alpha.userData.kitTeam.value, 0, 'ALPHA keeps the woodland print');
  assert.equal(none.userData.kitTeam.value, 0, 'the neutral kit is not tinted');
  setScanTeam(bravo, TEAM.ALPHA);
  assert.equal(bravo.userData.kitTeam.value, 0, 'and it goes back off');
  setScanTeam(bravo, TEAM.BRAVO);
  assert.equal(bravo.userData.kitTeam.value, 1, 'and on again');
  for (const m of [none, alpha, bravo]) m.dispose();

  const out = [0, 0, 0];
  // The print's own greens: green leads, so the shader tints them.
  for (const print of [0x4a5a33, 0x2e3a22, 0x5c6b45, 0x3f4a30]) {
    const before = linearOf(print);
    desertShift(before[0], before[1], before[2], out);
    const hb = hslOfLinear(before);
    const ha = hslOfLinear(out);
    assert.ok(hb.h > 70 && hb.h < 120, `#${print.toString(16)} is a green (${hb.h.toFixed(0)}°)`);
    assert.ok(ha.h < 45, `#${print.toString(16)} turns tan (${ha.h.toFixed(0)}°)`);
    assert.ok(ha.s >= 0.2, `#${print.toString(16)} stays a colour, not a grey (saturation ${ha.s.toFixed(2)})`);
    const L0 = luminance(before);
    assert.ok(Math.abs(L0 - luminance(out)) <= 0.05 * L0 + 1e-3, `#${print.toString(16)} keeps its luminance (${L0.toFixed(3)})`);
  }
  // A grey (metal, webbing, soles) and the red-led skin are left exactly as they are.
  for (const neutral of [0x555555, 0x8a5a45]) {
    const before = linearOf(neutral);
    desertShift(before[0], before[1], before[2], out);
    for (let i = 0; i < 3; i++) assert.ok(Math.abs(out[i] - before[i]) < 1e-9, `#${neutral.toString(16)} untouched`);
  }
});
