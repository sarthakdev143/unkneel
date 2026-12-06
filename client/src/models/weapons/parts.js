// BREACHLINE weapon parts library — the one import of every weapon model file.
//
// ───────────────────────────────────────────────────────────────────────────
// HOW TO ADD A MODEL
// ───────────────────────────────────────────────────────────────────────────
// One file per model, named after its id, in this folder:
//
//   client/src/models/weapons/<id>.js        e.g. warden.js, frag.js
//
//   import { receiver, barrel, picatinny, magazine, trigger } from './parts.js';
//
//   /** @type {import('./parts.js').ModelSpec} */
//   export const model = {
//     id: 'warden',            // a WeaponId, or 'frag' | 'flash' | 'smoke' | 'knife' | 'shell_12g' | 'speedloader_44'
//     kind: 'weapon',          // 'weapon' | 'equipment'
//     build(kit) { ... },      // draw into the kit; return nothing
//   };
//
// That is all: `index.js` discovers the file through a lazy `import.meta.glob`,
// calls `build(kit)` once per LOD, caches the result and hands out instances.
// Do not edit `index.js`, `preview.js`, this file or anything in `lib/`.
// A file may also export `models = [spec, spec, ...]` (several small models).
// Import only from './parts.js' (and `shared/` if you need a catalogue).
// If a model file is missing, fails to import or throws while building, the
// game shows a shaped stand-in instead (`lib/standin.js`), never an error.
//
// ───────────────────────────────────────────────────────────────────────────
// SPACE (CONTRACT 2.4)
// ───────────────────────────────────────────────────────────────────────────
// Metres, real-world scale. The barrel points along -Z, +Y is up, +X is the
// shooter's right (the ejection side). The origin of a weapon is the pistol
// grip: the web point at the top of the backstrap, directly under the
// receiver. Grenades and loose rounds are centred on their origin; the
// knife's origin is its grip with the blade toward -Z.
// EVERY coordinate you give the kit is in this weapon space, including the
// geometry, origin and grab point of animatable parts.
// The overall length must match `WeaponDef.length` within 5% (tested).
//
// ───────────────────────────────────────────────────────────────────────────
// THE KIT
// ───────────────────────────────────────────────────────────────────────────
//   kit.lod            0 = first person, 1 = third person / world
//   kit.detail         true at LOD 0. Guard fine detail with it.
//   kit.def            the WeaponDef (weapons only)
//   kit.pen(finish, opts?)      -> Pen drawing into the static body
//   kit.lens()                  -> Pen for see-through sight glass
//   kit.part(name, { at, grab, ...motion })  -> handle of an animatable part;
//                                  handle.pen(finish) draws geometry that moves with it
//   kit.anchor(name, [x, y, z], rot?)        place an anchor
//   kit.reticle({ at, kind, r | w,h })       the emissive reticle (optics do this for you)
//   kit.round(points, seg?)     round the corners of an outline ([a, b, radius] points)
//   kit.seg(n)                  LOD-aware segment count
//   kit.bounds()                current bounding box
//   kit.hardware()              -> Pen for small hardware (screws, pins, levers)
//   kit.hardwareFinish          what that is ('gunmetal'; 'steel_worn' = brighter, one more draw call)
//   kit.lodFinishes             the two finishes LOD 1 is drawn with:
//                               { metal: 'alloy', body: 'polymer' } — change
//                               `body` to 'wood_stock' for a wooden gun
//
// Library parts (bottom of this file) take a target as their first argument:
// the kit, or a part handle when the geometry must move with that part
// (`magazine(magHandle, ...)`, `boltCarrier(boltHandle, ...)`). Read the JSDoc
// of each part in lib/*.js; kr7.js, vesper.js and p9.js are worked examples.
//
// A Pen draws solids; every call takes one options object that mixes the
// solid's own options with its placement:
//   pen.box(w, h, d, o)                 chamfered block centred on o.at
//   pen.block(x0, y0, z0, x1, y1, z1, o) chamfered block between two corners
//   pen.extrudeX(profileZY, x0, x1, o)  side profile ([z, y] points) across the weapon
//   pen.extrudeY(profileXZ, y0, y1, o)  plan profile ([x, z]) extruded upward
//   pen.extrudeZ(profileXY, z0, z1, o)  cross-section ([x, y]) along the barrel
//   pen.lathe(outlineAR, o)             [along, radius] outline spun around o.axis ('z' | 'x' | 'y')
//   pen.cyl(r, len, o)                  cylinder with rolled rims; o.bore drills it
//   pen.add(geo, o)                     any Geo you built yourself
// Placement / common options:
//   at: [x, y, z]   rot: [rx, ry, rz] (radians, X then Y then Z, about the solid's own origin)
//   scale: s | [sx, sy, sz]   mirrorX: true (also add the copy mirrored left-right)
//   fine: true (LOD 0 only)   bevel: metres (default 0.7 mm; LOD 1 always 0)
//   holes: [outline, ...] (extrusions)   seg, flat, phase, cap0, cap1, smooth (lathes)
//
// Edges: every box and extrusion is chamfered by default and the chamfer is
// shaded as a round-over (face-weighted normals), so edges catch the light.
// Never bevel = 0 on something the player can see up close.
//
// ───────────────────────────────────────────────────────────────────────────
// FINISHES AND DRAW CALLS
// ───────────────────────────────────────────────────────────────────────────
// A finish is a finish id of CONTRACT 9.5 (`ctx.materials.getFinish`; a local
// stand-in material is used when the materials module is missing) or one of
// the presets of `FINISH` (lib/kit.js), which every weapon shares:
//   'alloy'      THE body finish: receivers, handguards, slides, rails, optic
//                housings. A dark satin coat that is not metallic, so a flat
//                side shades under the sun instead of mirroring a dark sky,
//                and that wears to bare metal on its edges. This is the
//                default of the receiver / rail / handguard / optic parts.
//   'gunmetal'   real dark steel: barrels, muzzle devices, pins, levers.
//                Reads best on round and small parts; a large flat gunmetal
//                plate looks black.
//   'steel'      gunmetal with less edge wear, for thin stamped parts that
//                are all edges (magazine bodies).
//   'steel_worn' the bright accent: bolt carriers, charging handles, chamber
//                hoods. Keep it small.
//   'polymer'    furniture, lowers, grips.  'brass' cartridges.
//   'wood_stock', 'rubber', 'glass_lens' (opaque coated glass), 'sight_dot'.
// Every bevel you draw is where the shared finishes put their edge wear (they
// read the curvature of the normals), so a part without bevels neither
// catches light nor wears.
// Geometry is merged per (node, finish, opts): each distinct pen is ONE draw
// call. Budgets, asserted by tests/weaponmodels-models.test.js:
//   LOD 0: <= 14 000 triangles, <= 10 draw calls (the viewmodel's 12 include the arms; aim for 9)
//   LOD 1: <= 1 800 triangles, <= 2 draw calls
// LOD 1 is automatic: bevels vanish, lathes halve their segments, fillets
// become chamfers, `fine` solids are skipped, every finish collapses to the
// two `kit.lodFinishes`, parts are merged into the body (their nodes stay,
// empty) and glass / reticle are not drawn. You only have to skip your own
// expensive loops with `if (kit.detail)`.
// Colour restraint: dark gunmetal and polymer, small bright-steel accents,
// never glossy, no saturated colour.
//
// ───────────────────────────────────────────────────────────────────────────
// ANCHORS AND ANIMATABLE PARTS (CONTRACT 2.4, 9.6)
// ───────────────────────────────────────────────────────────────────────────
// Anchors — every weapon: `muzzle` (crown, -Z = bullet direction),
// `ejection` (port centre; rot [0, 0, 0] already means +X = casings leave to
// the right), `sight` (the ADS eye point, 6-10 cm behind the rear sight /
// eyepiece, on the sight line), `gripR` (the origin), `gripL` (support hand
// under the fore-end; pistols: front of the trigger guard). `hammer` adds
// `port`, `judge` adds `load`.
// Parts — `WeaponDef.parts`. Rest pose = closed / inserted. `at` is the
// part's origin, `grab` where a hand holds it (both weapon space), then the
// motion data:
//   mag      at: centre of the top of the magazine, inside the well
//            grab: lower third of the body          { drop: [x, y, z] unit }
//            (give the gun a real well: `extrudeWithWell`, or `well` on `pistolGrip`,
//             so the opening is dark and deep when the magazine is out)
//   bolt     at: on the bore axis at rest           { travel }  (+ { lift } on a manual bolt)
//            grab: the charging-handle / bolt knob
//   slide    at: on the bore axis                   { travel }   grab: rear serrations
//   pump     at: on the bore axis                   { travel }   grab: underside of the fore-end
//   cylinder at: on its rotation axis at the crane  { swing: [x, y, z] }   grab: the flutes
//   hammer   at: its pivot pin                      { cock } radians
//   trigger  at: its pivot pin                      { pull } radians   (`trigger()` declares it)
// Anything a model forgets is filled in with a guess and logged; the test
// then fails on `missing`.
//
// ───────────────────────────────────────────────────────────────────────────
// CHECK YOUR WORK
// ───────────────────────────────────────────────────────────────────────────
//   /dev/viewer.html?asset=weapon:<id>            three-quarter, LOD 0
//   /dev/viewer.html?asset=weapon:<id>@1          LOD 1
//   append a view: weapon:<id>:side | left | top | front | rear | fp | ads | under
//                  (fp = first-person hip pose, ads = through the `sight` anchor)
//   &mat=local   force the local stand-in finishes;  the overlay prints triangles and draw calls
//   &open=1      every part in its open pose (magazine out, bolt back, ...): check what the motion uncovers
//   &zoom=3&at=x,y,z   close-up on a weapon-space point
//   node --test tests/weaponmodels-*.test.js

/**
 * @typedef {object} ModelSpec
 * @property {string} id
 * @property {'weapon'|'equipment'} kind
 * @property {(kit: import('./lib/kit.js').Kit) => void} build
 */
/** @typedef {import('./lib/kit.js').Kit} Kit */
/** @typedef {import('./lib/kit.js').Pen} Pen */
/** @typedef {import('./lib/kit.js').NodeHandle} NodeHandle */

export { Geo, box, UV_PER_M } from './lib/geo.js';
export { extrude, extrudeX, extrudeY, extrudeZ, lathe, latheAxis } from './lib/solids.js';
export { roundPoly, rectPts, slotPts, circlePts, shiftPts, scalePts, rotatePts, ribbonPts, clipPoly, acrossFlats } from './lib/profile.js';
export { EDGE, BUDGET, FINISH } from './lib/kit.js';
export { barrel, gasBlock, gasTube, flashHider, muzzleBrake, suppressor } from './lib/barrels.js';
export { picatinny, handguard, facePlate, slotRow, RAIL_HEIGHT } from './lib/rails.js';
export { receiver, pins, button, screw, lever, pad, portCover, deflector, slingLoop } from './lib/receivers.js';
export { pistolGrip, triggerGuard, trigger, stockFixed, stockCollapsible, stockSkeletal, stockChassis, extrudeWithWell } from './lib/furniture.js';
export { magazine, drumMag, beltBox, beltLinks, cartridge } from './lib/magazines.js';
export { frontSight, rearSight, foldedSight, pistolSights, redDot, holoSight, scope3x, scope4x, scope8x, lensFace, sightAnchor } from './lib/optics.js';
export { boltCarrier, chargingHandle, boltHandle, ballPts } from './lib/action.js';
