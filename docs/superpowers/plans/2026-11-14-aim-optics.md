# Aim and Optics Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Players choose their own crosshair: ten styles, colour, size, thickness, gap, outline, dot, opacity, dynamic gap, hit-marker colour and a shareable code. The Longbow's scope becomes a see-through picture-in-picture lens with 4/6/8/10× zoom.

**Architecture:**
- **Crosshair:** one pure model in `shared/crosshair.js` holds the styles, the cleaning, the code and the figure maths. Core, the HUD and the shell all need it, and none of them may import another.
  - The figure is a shared `.bl-xhair` component in `components.css`.
  - The HUD draws it in the game; the Crosshair tab draws its own copy as the live preview.
- **Zoom:**
  - The chosen step is client state (`game/scopeZoom.js`), passed to `adsFov` as its zoom. The aim FOV, the sensitivity and the lens all follow it; the sim and the wire never see it.
  - On a `scopeOverlay` gun the world camera stays at the hip FOV for the whole aim.
- **Lens:**
  - The camera rig arms `engine.setScopeLens(amount, fov)` every frame.
  - The engine renders the world only into a square target: the lens diameter × the pixel ratio, in the scene target's own format.
  - That target is composited as a circle onto `post.sceneTarget` before post.
  - The HUD keeps the reticle. It draws a translucent veil with a fixed hole and a housing ring, sways only the inner vignette, and shows the zoom readout.

**Tech Stack:** ES modules, `node:test`, three.js r187, vanilla DOM / CSS.

**Spec:** `docs/superpowers/specs/2026-11-14-aim-optics-design.md`

## Global Constraints

- **Styles:** Auto (the default, today's per-weapon figures), Dot, Plus, Plus + dot, T, X, Circle, Circle + dot, Chevron, Brackets (two arcs around a dot).
- **Colours:** White, Green, Yellow, Cyan, Pink, Red, or a custom hex.
- **Scope surround:** 0–80% darkness, default 55%.
- **Longbow zoom:** 4×, 6×, 8× and 10×; the default is 8× (`adsZoom` stays 8).
- **Zoom is the client's view only:**
  - It is never in `PlayerState` or on the wire, and the sim and the bots never read it.
  - Hit registration is unchanged.
- **Out of scope:** the Warden keeps its 3D 3× optic and gets no overlay. There is no scope sway or breath-hold change.
- **The crosshair never moves the bullet.** The dynamic gap is the real spread cone.
- **Settings keys:**
  - New keys are `crosshair*`, plus `scopeSurround`.
  - `SETTING_KEYS` order is pinned (`tests/core-settings.test.js`), and all 13 keys land in Task 1.
- **Import rules I1 / I4 / I5 / I7** (CONTRACT 1.1):
  - Shared code is pure: no DOM, no `three`.
  - Client modules reach each other only through `ctx`, with every peer call guarded.
- **CONTRACT.md:**
  - It changes in the same commit as the behaviour it describes.
  - Section 3 must equal `shared/types.js` verbatim (`tests/shared-contract.test.js`), so mirror every typedef edit there.
  - Add no new `EV`: section 8 is pinned.
- **TDD with a mutation check:**
  - Every new test fails first.
  - Once it passes, break the line the task names, watch the test fail, then restore it.
- **Commits:**
  - `npm test` is green before every commit.
  - Run commands from the worktree root. On Windows, use Git Bash or PowerShell with simple commands.
  - End each commit message with the two attribution lines the session supplies.
- **Low end (the spec's anti-goal):** "The scope must not cost low-end players a visible frame drop." Task 6 serves it by design (depth masks, a lens target in the scene's own format) and measures it by hand.

## Review Focus

1. **A crosshair code that isn't clean:**
   - Surrounding spaces, newlines or another letter case still decode.
   - These are rejected, change no setting and show a toast: a trailing period, a cut-off code, a future version (`BL2-…`), a 10 kB string, a non-string.
   - On a plain-http LAN page `navigator.clipboard` is missing. Copy then selects the code and asks for Ctrl+C.
   - Tests: Task 1 (decode) and Task 3 (apply, copy fallback).
2. **Leaving the scope any way but letting go of ADS:**
   - Death, a number key, the knife, the death camera and the free camera all end it.
   - The lens must vanish in the same frame as the veil.
   - Tests in Task 6: the rig arms no lens unless the player is in first person, alive and scoped (death and free camera included), and the armed lens is taken once per render, then gone (`createLensArm`).
3. **A resize, a governor step or a quality change while scoped:**
   - The GL circle and the CSS hole stay the same size.
   - The lens target is resized, never leaked.
   - Test in Task 6: `lensRadius(h)` equals the HUD's `round(h × SCOPE_LENS)` at 657 and 1080, and the target size follows the pixel ratio and the GPU limit.
4. **Zoom memory across death, respawn and weapon switches:**
   - The Longbow's step survives a respawn.
   - The knife and guns without steps never report a zoom and never take a zoom press.
   - Test: Task 4.
5. **The wheel at an end stop, and wheel-bound profiles:**
   - At 10×, a further wheel-up while scoped is swallowed: no weapon switch.
   - A stored profile with a custom `Wheel` (e.g. on jump) gets no zoom defaults.
   - Tests: Task 4 (end stop returns true) and Task 5.

---

## File structure

| File | Responsibility |
|---|---|
| `shared/crosshair.js` (new) | Crosshair tables, cleaning, `readCrosshair`, the code codec, figure maths (pure) |
| `shared/scope.js` (new) | Scope constants (`SCOPE_SURROUND`, `SCOPE_LENS`, `SCOPE_IN_FROM`) and predicates (pure) |
| `client/src/game/scopeZoom.js` (new) | The chosen zoom step per weapon, for the page session |
| `client/src/render/scopeLens.js` (new) | The lens pass: target, camera, depth masks, composite; pure size / FOV helpers |
| `client/src/ui/shell/crosshairPreview.js` (new) | The Crosshair tab's live `.bl-xhair` figures |
| `client/src/ui/shell/crosshairCode.js` (new) | Apply a pasted code; copy with a fallback |
| `client/src/ui/styles/components.css` | The `.bl-xhair` component (HUD and shell) |
| `client/src/core/settings.js`, `bindings.js`, `input.js`, `debug.js` | 13 settings keys; zoom actions and dispatch; lens stats |
| `client/src/game/index.js`, `localPlayer.js`, `cameraRig.js` | Zoom API, world / aim / scope FOVs, arming the lens |
| `client/src/ui/hud/crosshair.js`, `scope.js`, CSS, `preview.js` | Crosshair from settings; see-through scope; preview scenes |
| `client/src/ui/shell/panelSettings.js`, `copy.js`, `panels.css`, `preview.js` | Crosshair tab |
| `client/src/render/index.js` | Render order, `setScopeLens`, stats |

---

### Task 1: Crosshair and scope settings, and the crosshair code

**Files:**
- Create: `shared/crosshair.js`, `shared/scope.js`, `tests/shared-crosshair.test.js`
- Modify: `client/src/core/settings.js` (`SCHEMA`)
- Modify: `shared/types.js` (`Settings`)
- Modify: `docs/CONTRACT.md` (§3 mirror; §9.1 settings paragraph)
- Test: `tests/core-settings.test.js`

**Interfaces:**
- Produces in `shared/crosshair.js`:
  - `CROSSHAIR_STYLES`: `['auto','dot','plus','plusdot','t','x','circle','circledot','chevron','brackets']`, frozen.
  - `CROSSHAIR_COLORS`: `{ white:'#ffffff', green:'#4dff6a', yellow:'#ffe44d', cyan:'#4de8ff', pink:'#ff6ad5', red:'#ff4d4d' }`, frozen. Insertion order is the UI order; the code letters are `w g y c p r`.
  - `CROSSHAIR_FIELDS`: `ReadonlyArray<{ key, kind: 'style'|'color'|'num'|'bool', def, min?, max?, step? }>`, the table below, in its order. That order is both the Settings key order and the code's field order.
  - `CROSSHAIR_KEYS`: the keys of that table, in order.
  - `crosshairStepValue(field, index: number): number`: the `valueAt` below, exported for the tests.
  - `cleanCrosshairValue(key: string, value: unknown): any`
  - `readCrosshair(get: (key: string) => unknown): CrosshairValues`: every field, cleaned; `undefined` gives the default.
  - `crosshairColorHex(value: string): string`: always `'#rrggbb'`.
  - `encodeCrosshair(values: CrosshairValues): string`
  - `decodeCrosshair(code: unknown): CrosshairValues | null`: never throws.
- Produces in `shared/scope.js`: `SCOPE_SURROUND = Object.freeze({ min: 0, max: 0.8, def: 0.55 })`.
- Produces in settings: 12 `crosshair*` keys between `enemyColor` and `bindings`, then `scopeSurround`.

| key | kind | def | range, step |
|---|---|---|---|
| `crosshairStyle` | style | `'auto'` | `CROSSHAIR_STYLES` |
| `crosshairColor` | color | `'white'` | preset name or `'#rrggbb'` |
| `crosshairSize` | num | 9 | 1–20, 1 (arm length, px at HUD scale 1) |
| `crosshairThickness` | num | 2 | 1–6, 1 |
| `crosshairGap` | num | 3 | 0–20, 1 (base gap) |
| `crosshairOutline` | bool | true | |
| `crosshairOutlineOpacity` | num | 0.7 | 0–1, 0.05 |
| `crosshairDot` | bool | false | |
| `crosshairDotSize` | num | 2 | 1–8, 1 |
| `crosshairOpacity` | num | 1 | 0.1–1, 0.05 |
| `crosshairDynamic` | bool | true | |
| `crosshairHitColor` | color | `'white'` | as `crosshairColor` |

**Cleaning:**
- **num:** accept a finite number or a numeric string, otherwise use the default. Clamp, then snap to `valueAt(f, i) = Math.round((f.min + i * f.step) * 1e6) / 1e6` with `i = Math.round((v - f.min) / f.step)`. The codec uses the same `valueAt`, so every clean value round-trips exactly.
- **bool:** booleans only.
- **style:** list members only.
- **color:** a preset name, or `/^#[0-9a-f]{6}$/i` lower-cased. Anything else is the default.

**Code (version 1):**
- `'BL1-'`, then one token per field in `CROSSHAIR_FIELDS` order.
- **style:** its base-36 index.
- **color:** the preset letter, or `'x'` + 6 hex digits.
- **num:** the base-36 step index, one character (every field has at most 21 steps).
- **bool:** `'0'` or `'1'`.
- **Decode:**
  - Reject a non-string, or a string over 64 characters.
  - Trim, then lower-case the whole string, so the prefix to match is `'bl1-'`.
  - Every index must be in range and the whole string consumed; otherwise return `null`.

- [ ] **Step 1: Write the failing tests.**
  - `tests/shared-crosshair.test.js`, test `'crosshair fields: defaults, cleaning and snapping'`:
    - `readCrosshair(() => undefined)` deep-equals the table's defaults.
    - Expected cleaned values (key, input, result):

      | key | input | result |
      |---|---|---|
      | `crosshairSize` | `'7'` | 7 |
      | `crosshairSize` | 99 | 20 |
      | `crosshairOutlineOpacity` | 0.72 | 0.7 |
      | `crosshairOpacity` | 0 | 0.1 |
      | `crosshairDot` | `'yes'` | `false` |
      | `crosshairStyle` | `'goggles'` | `'auto'` |
      | `crosshairColor` | `'#ABCDEF'` | `'#abcdef'` |

    - `'#abc'`, `'abcdef'`, `'blue'` and `12` clean to `'white'`.
    - `crosshairColorHex('cyan') === '#4de8ff'` and `crosshairColorHex('#123456') === '#123456'`.
  - Same file, test `'crosshair code: the defaults, a custom crosshair and every grid value round-trip'`:
    - `encodeCrosshair(defaults) === 'BL1-0w8131e01i1w'`.
    - This custom crosshair encodes to `'BL1-5xff88003000a12e0r'` and decodes back deep-equal:
      `{ crosshairStyle:'x', crosshairColor:'#ff8800', crosshairSize:4, crosshairThickness:1, crosshairGap:0, crosshairOutline:false, crosshairOutlineOpacity:0.5, crosshairDot:true, crosshairDotSize:3, crosshairOpacity:0.8, crosshairDynamic:false, crosshairHitColor:'red' }`
    - For every num field and every step index i, `{...defaults, [key]: crosshairStepValue(field, i)}` round-trips.
    - So does every style and every preset colour.
  - Same file, test `'crosshair code: garbage is rejected without throwing'`:
    - `decodeCrosshair` returns `null` for each of these:
      - `null`, `undefined`, `42`, `{}`, `[]`, `''`
      - `'BL1-'`, `'BL2-0w8131e01i1w'`
      - `'BL1-0w8131e01i1w.'`, `'BL1-0w8131e01i1'`
      - `'BL1-zw8131e01i1w'`, `'BL1-0q8131e01i1w'`, `'BL1-0xgg00008131e01i1w'`
      - `'x'.repeat(10000)`
    - `decodeCrosshair('  bl1-0W8131E01I1W \n')` deep-equals the defaults.
  - `tests/core-settings.test.js`:
    - Extend the pinned list in `'defaults cover every key of the Settings typedef'`. Insert the 12 keys in table order after `'enemyColor'`, then `'scopeSurround'`, before `'bindings'`.
    - New test `'crosshair and scope settings: defaults and cleaning'`:
      - Each of the 13 defaults (`scopeSurround` 0.55).
      - `set('crosshairColor', '#FF0000')` gives `'#ff0000'`; `set('crosshairColor', 'mauve')` gives `'white'`.
      - `set('crosshairSize', 50)` gives 20.
      - `set('scopeSurround', 0.95)` gives 0.8; `-1` gives 0.
      - After `set('crosshairStyle','x')`, `reset()` restores `'auto'`.
- [ ] **Step 2: Run** `node --test tests/shared-crosshair.test.js tests/core-settings.test.js`. **Expect FAIL:** the module is missing and the key list differs.
- [ ] **Step 3: Implement `shared/crosshair.js` and `shared/scope.js`.**
  - In `settings.js`:
    - Build the crosshair entries from `CROSSHAIR_FIELDS` as `{ def, clean: (v) => cleanCrosshairValue(key, v) }`, spread into `SCHEMA` after `enemyColor`.
    - Then add `scopeSurround: num(SCOPE_SURROUND.min, SCOPE_SURROUND.max, SCOPE_SURROUND.def)`.
    - `SETTINGS_VERSION` stays 2: new keys take their defaults on load.
- [ ] **Step 4: Typedef and contract.**
  - Add to the `Settings` typedef, before `bindings`, one `@property` per key. Each states its range and default as in the table. The colours read `'white'|'green'|'yellow'|'cyan'|'pink'|'red' or '#rrggbb'`.
  - Add `scopeSurround` as `0..0.8 darkness of the veil around a scope lens, default 0.55`.
  - Mirror the typedef into CONTRACT §3.
  - In §9.1 after the settings paragraph, add: "**Crosshair code.** `shared/crosshair.js` encodes the twelve `crosshair*` keys as `BL1-` + one token per field; a code that does not decode changes nothing."
- [ ] **Step 5: Verify.**
  - Run the two test files, then `npm test`; all pass.
  - Mutation check: change white's letter from `w` to `v` in the encoder only. The round-trip test must fail; then restore it.
- [ ] **Step 6: Commit** with `git add shared/crosshair.js shared/scope.js shared/types.js client/src/core/settings.js docs/CONTRACT.md tests/shared-crosshair.test.js tests/core-settings.test.js` and `git commit -m "Settings: crosshair keys, scope surround and the crosshair code"`.

---

### Task 2: The crosshair figure and the HUD crosshair

**Files:**
- Modify: `shared/crosshair.js` (figure maths)
- Modify: `client/src/ui/styles/components.css` (new `.bl-xhair`)
- Modify: `client/src/ui/hud/crosshair.js`
- Modify: `client/src/ui/hud/hudCombat.css` (crosshair section; hitmarker colour)
- Modify: `client/src/ui/hud/preview.js` (new `hud:crosshair`)
- Modify: `docs/CONTRACT.md` (§9.13 crosshair and hitmarker rows; §10.3 shared components list)
- Test: `tests/shared-crosshair.test.js`, `tests/hud-widgets.test.js`

**Interfaces:**
- Consumes (Task 1): `readCrosshair`, `crosshairColorHex`, `CROSSHAIR_KEYS`.
- Produces in `shared/crosshair.js`:
  - `crosshairFigure(style: string, weaponClass: string|undefined, knife: boolean): { figure: string, dot: boolean }`
  - `crosshairVars(values): Record<string, string>`, keys in this order: `'--xh-size'`, `'--xh-thick'`, `'--xh-dotsize'`, `'--xh-color'`, `'--xh-ink'`, `'--xh-alpha'`.
  - `crosshairGap(values, spreadPx: number, k: number): number`
    - Dynamic: `max(crosshairGap·k, spreadPx)`; otherwise `crosshairGap·k`.
  - `crosshairRingRadius(figure, gapPx, values, k): number`
    - `is-ring`: `gapPx` while dynamic, else `gapPx + size·k`.
    - `is-circle`: `gapPx + size·k`.
    - Any other figure: 0.
  - `crosshairMarkPath(figure, gapPx, values, k): string`. Coordinates are CSS px from the aim point (y down), formatted as `String(Math.round(n * 100) / 100)` with `-0` written as `0`.
    - **Chevron:** `M${-s·c} ${g+s·c}L0 ${g}L${s·c} ${g+s·c}`, with `s = size·k`, `g = gapPx`, `c = Math.SQRT1_2`.
    - **Brackets:** two arcs of radius `R = gapPx + size·k`, each spanning 100° centred on the horizontal axis: right −50°→50°, left 130°→230°, sweep flag 1.
    - Any other figure: `''`.
- Produces in `components.css`, the structure both builders must create:

  ```
  div.bl-xhair[.is-<figure>][.is-dotted][.is-hostile]
    b.bl-xhair__arm.bl-xhair__arm--r > i     (then --d, --l, --u, in this order)
    i.bl-xhair__dot
    svg.bl-xhair__ring  viewBox "-500 -500 1000 1000", 1000px square centred > circle.bl-xhair__ringshadow, circle.bl-xhair__ringline
    svg.bl-xhair__mark  same box                                            > path.bl-xhair__markshadow, path.bl-xhair__markline
  ```

  The owner sets `--xh-px` and `--xh-line`, the scale units; the `crosshairVars` keys do the rest.

**Figure table** (`crosshairFigure`):

| Input | Result |
|---|---|
| `knife` | `{is-knife, true}` |
| auto `ar` | `{is-cross, true}` |
| auto `lmg` | `{is-heavy, false}` |
| auto `br` and `sniper` | `{is-fine, false}` |
| auto `smg` | `{is-tri, true}` |
| auto `pistol` and `revolver` | `{is-short, true}` |
| auto `shotgun` | `{is-ring, true}` |
| auto, unknown class | `{is-cross, true}` |
| `dot` | `{is-dot, true}` |
| `plus` / `plusdot` | `{is-plus, false/true}` |
| `t` | `{is-t, false}` |
| `x` | `{is-x, false}` |
| `circle` / `circledot` | `{is-circle, false/true}` |
| `chevron` | `{is-chevron, false}` |
| `brackets` | `{is-brackets, true}` |

**Vars** (`crosshairVars`):
- `--xh-size`, `--xh-thick` and `--xh-dotsize` are the plain numbers as strings.
- `--xh-color` is `crosshairColorHex(crosshairColor)`.
- `--xh-ink` is `rgba(6, 8, 10, ${outlineOpacity})` when outline is on, else `'transparent'`.
- `--xh-alpha` is `String(opacity)`.

**CSS rules in `.bl-xhair`:**
- **Lengths:**
  - Arm length is `--xh-px` × size; the arm keeps today's arm geometry.
  - Line width is `--xh-line × thick / 2`, which is 2 px, or 4 px at 4K, at the default.
  - The dot is `--xh-line × dotsize / 2`.
  - Per-class length factors: `is-heavy` ×13/9, `is-fine` ×12/9, `is-short` ×6/9.
- **Colour, outline and opacity:**
  - The colour is `var(--xh-tint, var(--xh-color))`. `.bl-xhair.is-hostile` sets `--xh-tint: var(--bl-color-hostile)`; the second var is needed because an inline `--xh-color` beats a class rule.
  - Outline: a 1 px `--xh-ink` box-shadow; on SVG, a shadow stroke 2 px wider.
  - The children's opacity is `--xh-alpha`.
- **Figures:**
  - **Arms hidden:** `is-ring`, `is-circle`, `is-knife`, `is-dot`, `is-chevron`, `is-brackets`.
  - **Up arm hidden:** `is-tri`, `is-t`.
  - **Rotated:** `is-x` turns each arm 45° further.
  - **Ring:** shown for `is-ring` (dashed, as today) and `is-circle` (solid).
  - **Mark:** shown for `is-chevron` and `is-brackets`.
  - **Dot:** shown only with `is-dotted`.

**HUD behaviour:**
- **Elements:** the crosshair is `div.hud-cross.bl-xhair`. `hudCombat.css` keeps `.hud-cross` positioning and sets `--xh-px: var(--hud-px); --xh-line: var(--hud-line)`; the old `.hud-cross__*` figure rules move to the component.
- **Reading settings:**
  - Values come from `readCrosshair((k) => ctx.settings.get(k))`, at init and on `SETTINGS_CHANGED` for a key in `CROSSHAIR_KEYS`.
  - The vars are written only then: a steady state stays at zero writes.
- **Figure:** `figure = crosshairFigure(values.crosshairStyle, S.def?.class, S.knife)`. Toggle `is-dotted` to `dot || values.crosshairDot`; the knife always gets it.
- **Gap:** `gap = crosshairGap(values, Math.tan(spread) * S.focal, S.k)`.
  - The arms translate by the gap as today.
  - The ring `r` is `crosshairRingRadius`. The mark's `d` is `crosshairMarkPath`, written only when the rounded gap changes.
- **Hit marker:** `.hud-hit` gets `--hud-hit-color = crosshairColorHex(values.crosshairHitColor)`. The hit arms and the head ring use it; the kill and kill-head markers stay hostile red.

- [ ] **Step 1: Write the failing tests.**
  - `tests/shared-crosshair.test.js`, test `'crosshair figures: Auto per class, every style, the knife'`: the whole figure table.
  - Test `'crosshair vars, gap, ring and marks'`:
    - Vars at the defaults: `{'--xh-size':'9','--xh-thick':'2','--xh-dotsize':'2','--xh-color':'#ffffff','--xh-ink':'rgba(6, 8, 10, 0.7)','--xh-alpha':'1'}`. With the outline off, `'--xh-ink'` is `'transparent'`.
    - Gap: `crosshairGap(defaults, 40, 2) === 40`; `(defaults, 1, 2) === 6`; dynamic off with a 40 px spread gives `6`.
    - Rings at gap 3, k 1:
      - `is-ring`, dynamic: 3.
      - `is-ring`, dynamic off: 12.
      - `is-circle`: 12.
      - `is-cross`: 0.
    - Marks at gap 3, k 1:
      - Chevron: `'M-6.36 9.36L0 3L6.36 9.36'`.
      - Brackets: `'M7.71 -9.19A12 12 0 0 1 7.71 9.19M-7.71 9.19A12 12 0 0 1 -7.71 -9.19'`.
      - `is-plus`: `''`.
  - `tests/hud-widgets.test.js`. First rename the selectors `.hud-cross__arm > i` to `.bl-xhair__arm > i` in the existing tests, and expose the harness's settings `values` object on its `api` so tests can change a setting and emit `SETTINGS_CHANGED`.
    - `'crosshair: Auto keeps the per-class figures and dots'`: for each weapon id, the class from the table, and `is-dotted` exactly for ar, smg, pistol, revolver and shotgun. The harness has no crosshair keys, so this also proves the fallback to defaults.
    - `'crosshair: the style setting picks the figure, live'`:
      - Set `values.crosshairStyle` and emit `SETTINGS_CHANGED` each time.
      - `'x'` gives `is-x`.
      - `'plusdot'` gives `is-plus` and `is-dotted`.
      - `'circle'` gives `is-circle`, with the ring `r` equal to `crosshairRingRadius`.
      - `'chevron'` gives a mark `d` equal to `crosshairMarkPath('is-chevron', gap, values, 1)`.
    - `'crosshair: the knife is always a dot, in the player's colour'`: with style `'circle'`, `crosshairDot` false and colour `'green'`, the knife gets `is-knife` + `is-dotted`, and the element's `--xh-color` is `'#4dff6a'`.
    - `'crosshair: dynamic gap off holds the base gap whatever the spread'`: with spread 0.05, `crosshairDynamic` false and `crosshairGap` 5, the arm transform is `translate3d(5px,0,0)` (the harness HUD scale is 1).
    - `'crosshair and hit-marker colours follow their settings, with no per-frame writes'`:
      - `crosshairColor` `'#123456'` gives `--xh-color` `'#123456'`.
      - `crosshairHitColor` `'cyan'` gives `.hud-hit` `--hud-hit-color` `'#4de8ff'`.
      - Then 600 frames leave `dom.writes` unchanged.
- [ ] **Step 2: Run** `node --test tests/shared-crosshair.test.js tests/hud-widgets.test.js`. **Expect FAIL:** the functions and classes are missing.
- [ ] **Step 3: Implement** the shared functions, the component CSS, `crosshair.js` and the hitmarker colour.
- [ ] **Step 4: Preview scene** `hud:crosshair`.
  - The crosshair is held at the hip with spread 0.
  - The `style=<id>` and `color=<preset or 6 hex digits>` URL params go through `stage.ctx.settings.set` before `createHud`.
  - Add the scene to `SCENES` and the header comment.
- [ ] **Step 5: Contract.**
  - §9.13 crosshair row: figure from `crosshairStyle` (Auto = per class) and the other `crosshair*` settings; dynamic gap = projected spread, else the base gap; the knife always a centre dot in the player's colour.
  - Hitmarker row: colour from `crosshairHitColor`, kills red.
  - §10.3: add `.bl-xhair` to "Shared components the HUD may also use".
- [ ] **Step 6: Verify.**
  - The two test files pass, then `npm test` passes.
  - Mutation check: in the HUD, toggle `is-dotted` from `dot` alone, dropping the knife rule. The knife test must fail; then restore it.
  - Visual check, viewer recipe of CONTRACT §12 V:
    - Shoot `hud:crosshair&style=<id>&backdrop=light` and `&backdrop=busy` for each of the 10 styles, at `--width=1366 --height=657` and at `--width=1920 --height=1080`.
    - Output: `.shots/hud/xh-<style>-<backdrop>-<w>.png`.
    - Expect no `[pageerror]` and a figure readable on both backdrops.
- [ ] **Step 7: Commit** `"HUD: crosshair styles, colours and sizes from settings; the shared .bl-xhair figure"`, adding the files above.

---

### Task 3: The Crosshair tab in Settings

**Files:**
- Create: `client/src/ui/shell/crosshairPreview.js`, `client/src/ui/shell/crosshairCode.js`, `tests/uishell-crosshair.test.js`
- Modify: `client/src/ui/shell/panelSettings.js`, `copy.js`, `panels.css`, `preview.js`
- Modify: `docs/CONTRACT.md` (§9.12 settings panel)
- Test: `tests/uishell-model.test.js` (notes list)

**Interfaces:**
- Consumes (Task 1): `CROSSHAIR_FIELDS`, `CROSSHAIR_KEYS`, `CROSSHAIR_STYLES`, `CROSSHAIR_COLORS`, `readCrosshair`, `encodeCrosshair`, `decodeCrosshair`, `crosshairColorHex`.
- Consumes (Task 2): `crosshairFigure`, `crosshairVars`, `crosshairGap`, `crosshairRingRadius`, `crosshairMarkPath`, and the `.bl-xhair` structure.
- Produces in `crosshairCode.js`:
  - `applyCrosshairCode(code: unknown, set: (key, value) => void): boolean`: on success, one `set` per `CROSSHAIR_KEYS` entry in order.
  - `copyCrosshairCode(code: string, clipboard: {writeText(s): Promise<void>}|undefined): Promise<boolean>`: `false` when the clipboard is missing or rejects.
- Produces in `crosshairPreview.js`: `createCrosshairPreview(): { el: HTMLElement, update(values: CrosshairValues): void }`.
  - The element is `div.sh-xhair` holding two plates, `.sh-xhair__plate--light` and `.sh-xhair__plate--dark`, each with one `.bl-xhair` figure (`--xh-px: 1px; --xh-line: 2px`).
  - Auto shows the assault-rifle figure (`'ar'`). The gap is `crosshairGap(values, 0, 1)`, with the ring and mark from the Task 2 functions.

**The tab:**
- `TABS` becomes Controls, Crosshair (`id 'crosshair'`), Video, Audio.
- `ROWS.crosshair`, in order:

  | Row | Control |
  |---|---|
  | `crosshairPreview` | type `'xhair-preview'` |
  | `crosshairStyle` | choice, wide. Labels: Auto, Dot, Plus, Plus + dot, T, X, Circle, Circle + dot, Chevron, Brackets |
  | `crosshairColor` | type `'color'` |
  | `crosshairSize` | slider 1–20, step 1, format `${n} px` |
  | `crosshairThickness` | slider 1–6, step 1, format `${n} px` |
  | `crosshairGap` | slider 0–20, step 1, format `${n} px` |
  | `crosshairDynamic` | toggle |
  | `crosshairOutline` | toggle |
  | `crosshairOutlineOpacity` | slider 0–1, step 0.05, percent |
  | `crosshairDot` | toggle |
  | `crosshairDotSize` | slider 1–8, step 1, format `${n} px` |
  | `crosshairOpacity` | slider 0.1–1, step 0.05, percent |
  | `crosshairHitColor` | type `'color'` |
  | `crosshairCode` | type `'code'` |
  | `scopeSurround` | slider 0–0.8, step 0.05, percent, label "Scope surround" |

- **`'color'` row:**
  - A `segmented` of the six presets (White … Red) plus an `input[type=color]` labelled "Custom".
  - A preset sets its name; the input's `input` event sets the hex.
  - `set(v)` calls `segmented.set(v)` (a hex selects none) and sets `input.value = crosshairColorHex(v)`.
- **`'code'` row:**
  - A read-only `textField` shows `encodeCrosshair(readCrosshair(get))`, refreshed on `SETTINGS_CHANGED` for any crosshair key, next to a Copy button.
  - Below it, an import `textField` and an Apply button; Enter also applies.
  - **Copy:** `copyCrosshairCode(code, globalThis.navigator?.clipboard)`.
    - `true`: toast "Crosshair code copied."
    - `false`: select the read-only field and toast "Select the code and press Ctrl+C to copy it."
  - **Apply:** `applyCrosshairCode(value, set)`.
    - `true`: toast "Crosshair applied." and clear the field.
    - `false`: an `'error'` toast "That is not a crosshair code." and `is-invalid` on the field; no setting changes.
- **Preview row:**
  - `update` runs on `show()` and on every crosshair `SETTINGS_CHANGED`.
  - Plates: light `#d8d2c4`, dark `#1a1d21`, each 112 px tall; the figure is centred.
- **`SETTING_NOTES`:**
  - `crosshairPreview`: "Your crosshair on a bright and a dark background. Auto changes with the weapon."
  - `crosshairStyle`: "Auto uses a different figure for each weapon class."
  - `crosshairColor`: "Pick a preset or any colour."
  - `crosshairSize`: "Length of each arm."
  - `crosshairThickness`: "Width of the lines."
  - `crosshairGap`: "Space between the centre and the arms."
  - `crosshairDynamic`: "The gap opens with your real bullet spread. Off keeps it fixed."
  - `crosshairOutline`: "A dark edge that keeps the crosshair readable on bright scenes."
  - `crosshairOutlineOpacity`: "How dark that edge is."
  - `crosshairDot`: "Adds a centre dot to any style."
  - `crosshairDotSize`: "Size of the centre dot."
  - `crosshairOpacity`: "How solid the crosshair is."
  - `crosshairHitColor`: "Colour of the marker when your shot lands. Kills stay red."
  - `crosshairCode`: "Copy your crosshair as a short code, or paste a friend's."
  - `scopeSurround`: "How dark the world around a sniper scope's lens is."
- **Preview scene:** `ui:settings:crosshair` is `{ state: 'menu', panel: 'settings', tab: 'crosshair' }`. Before opening, a `style=<id>` param sets `crosshairStyle`.

- [ ] **Step 1: Write the failing tests.** In `tests/uishell-crosshair.test.js`, install `createFakeDom()` from `client/src/ui/hud/dev/fakeDom.js` as `globalThis.document`. If the shell's `h()` needs a missing API, extend `fakeDom` minimally (counting writes as it does now).
  - `'applyCrosshairCode: a valid code sets the twelve crosshair keys in field order, and nothing else'`: the calls for `'BL1-5xff88003000a12e0r'` deep-equal `CROSSHAIR_KEYS.map((k) => [k, expected[k]])`, with Task 1's custom values.
  - `'applyCrosshairCode: garbage sets nothing and never throws'`: `null`, `7`, `'BL1-'` and `'hello'` each return `false`, with zero calls.
  - `'copyCrosshairCode: true only when the clipboard took the code'`:
    - `undefined` gives `false`.
    - `{ writeText: () => Promise.reject(new Error('denied')) }` gives `false`.
    - A recording clipboard gives `true` and received `'BL1-0w8131e01i1w'`.
  - `'the settings preview builds the HUD's .bl-xhair figure and follows the values'`:
    - Two figures. Each has 4 `.bl-xhair__arm > i`, 1 `.bl-xhair__dot`, a `.bl-xhair__ring` with 2 circles and a `.bl-xhair__mark` with 2 paths.
    - `update(defaults)` gives `is-cross` + `is-dotted` and `--xh-color` `'#ffffff'`.
    - `update({...defaults, crosshairStyle: 'brackets'})` gives `is-brackets` and a markline `d` equal to `crosshairMarkPath('is-brackets', 3, values, 1)`.
    - `update({...defaults, crosshairColor: 'pink'})` gives `--xh-color` `'#ff6ad5'`.
  - `tests/uishell-model.test.js`: add the 15 note keys above to the notes loop.
- [ ] **Step 2: Run** `node --test tests/uishell-crosshair.test.js tests/uishell-model.test.js`. **Expect FAIL:** the modules and notes are missing.
- [ ] **Step 3: Implement** `crosshairCode.js`, `crosshairPreview.js`, the rows, row types, notes, the `panels.css` rules (`.sh-xhair`, plates, the code row layout) and the preview scene.
- [ ] **Step 4: Contract.** In §9.12, the `settings` panel item becomes: `settings` (tabs Controls, Crosshair, Video, Audio; the Crosshair tab has a live preview, the crosshair code and Scope surround).
- [ ] **Step 5: Verify.**
  - The tests pass, then `npm test` passes.
  - Mutation check: make `applyCrosshairCode` call `set` before checking `decodeCrosshair`'s result. The garbage test must fail; then restore it.
  - Visual check: shoot `ui:settings:crosshair` at 1366×657 and at 1920×1080, then with `&style=x`, `&style=brackets` and `&style=circledot` at 1366×657. Expect no page error and no overflow at 1366×657.
- [ ] **Step 6: Commit** `"Settings: the Crosshair tab with a live preview and crosshair codes"`.

---

### Task 4: Variable zoom: the steps, the memory and the FOVs

**Files:**
- Modify (shared): `shared/weapons.js`, `shared/ballistics.js`, `shared/scope.js`, `shared/types.js` (`WeaponDef`, `LocalView`)
- Create: `client/src/game/scopeZoom.js`
- Modify (game): `client/src/game/index.js`, `localPlayer.js`, `cameraRig.js`
- Modify (HUD): `client/src/ui/hud/scope.js`, `client/src/ui/hud/preview.js`
- Modify (mocks): `client/dev/mockGame.js`, `client/src/view/dev/driver.js`
- Modify: `docs/CONTRACT.md` (§3 mirror; 7.6 `'first'` row; 9.3; 9.13 scope source; 13.2 Handling)
- Test: `tests/shared-weapons.test.js`, `tests/netplay-aim.test.js`, `tests/netplay-offline.test.js`, `tests/netplay-camera.test.js`, `tests/hud-widgets.test.js`

**Interfaces:**
- Produces (shared):
  - `WeaponDef.zoomSteps: number[]`: `BASE` has `[]`, the longbow `[4, 6, 8, 10]` (deep-frozen like the rest).
    - Typedef: `@property {number[]} zoomSteps      lens zoom steps the player picks from while scoped (ascending, includes adsZoom); [] = fixed at adsZoom`.
  - `adsFov(verticalFovDeg, def, adsProgress, zoom = def.adsZoom): number`, with its curve unchanged.
  - `nextZoomStep(def, zoom, dir): number`:
    - Take the step nearest to `zoom`, ties to the lower step, and move one step by `Math.sign(dir)`, clamped to the ends.
    - Without steps, return `def.adsZoom`.
  - `shared/scope.js`:
    - `SCOPE_LENS = 0.455`: lens radius / canvas height.
    - `SCOPE_IN_FROM = 0.85`.
    - `scopeOverlayAmount(def, adsProgress)`: `def && def.scopeOverlay ? smoothstep(0.85, 1, adsProgress) : 0`.
    - `scopeZoomActive(def, adsProgress)`: `!!def && def.zoomSteps.length > 0 && adsProgress > SCOPE_IN_FROM`.
- Produces (game):
  - `createScopeZoom(): { zoomFor(def): number, step(def, dir): boolean }`. It remembers the step per `def.id` for the page session; `step` returns true when the zoom changed.
  - `ctx.game.getScopeZoom(): number`: the zoom of the gun in the hands, the chosen step or `adsZoom`. It is 0 with no entity, when dead, or with the knife.
  - `ctx.game.stepScopeZoom(dir: 1|-1): boolean`:
    - It is `true` when the press was taken: alive, holding a gun, and `scopeZoomActive(def, view.adsProgress)`. It stays `true` at an end stop.
    - It is `false` otherwise, and then nothing changes.
  - `getScopeOverlay()` and `view/dev/driver.js` both use `scopeOverlayAmount`; the semantics are unchanged.
  - In `localPlayer`:
    - `aimFov = adsFov(hip, def, ads, g.scopeZoom.zoomFor(def))`, still the FOV `lookScale` reads.
    - New `render.worldFov`, equal to `aimFov` in this task; Task 6 changes it.
    - `view.scopeFov = aimFov`.
  - `LocalView.scopeFov: number`. Typedef: `vertical FOV in degrees of the picture a scope lens shows (the aim FOV with the cosmetic kicks); equals fov unless a scopeOverlay gun is aiming`.
  - `cameraRig` in first person: `pose.fov = r.worldFov * f.fovMul`, `v.fov = pose.fov`, `v.scopeFov = r.aimFov * f.fovMul`.
- HUD `scope.js`:
  - `LENS` now comes from `SCOPE_LENS`.
  - The sway focal uses `S.view.scopeFov` (falling back to `S.view.fov`), not `S.focal`.
  - Nothing else changes yet.
- Mocks:
  - `client/dev/mockGame.js` gains `view.scopeFov` (= `view.fov`), `getScopeZoom()` (the longbow gives 8) and `stepScopeZoom()` (returns false).
  - `view/dev/driver.js` view gains `scopeFov`.
  - The HUD preview's scope pin also sets `scopeFov`.

- [ ] **Step 1: Write the failing tests.**
  - `shared-weapons`:
    - `'zoom steps: only the Longbow has them, ascending, including its adsZoom'`: `WEAPONS.longbow.zoomSteps` deep-equals `[4,6,8,10]` and is frozen; every other weapon has `[]`. Any non-empty list is ascending and includes `adsZoom`.
    - Extend `'fov helpers'`:
      - For each step z: `near(adsFov(60, longbow, 1, z), zoomedFov(60, z), 1e-9)`.
      - Expected `nextZoomStep` results:

        | def | zoom | dir | result |
        |---|---|---|---|
        | longbow | 8 | −1 | 6 |
        | longbow | 8 | 1 | 10 |
        | longbow | 10 | 1 | 10 |
        | longbow | 4 | −1 | 4 |
        | longbow | 9.5 | −1 | 8 |
        | kr7 | 1.25 | 1 | 1.25 |

      - `scopeOverlayAmount`: `(longbow, 0.85)` is 0, `(longbow, 1)` is 1, `(warden, 1)` is 0, `(undefined, 1)` is 0.
      - `scopeZoomActive`: `(longbow, 0.86)` true, `(longbow, 0.85)` false, `(warden, 1)` false, `(null, 1)` false.
  - `netplay-aim`, test `'through the lens the picture moves like the hip, times the ADS multiplier, at every zoom step'`. For each z in `[4,6,8,10]`, with `fov = adsFov(HIP, longbow, 1, z)`:
    - `close(speed(lookScale(1, 0.6, HIP, fov, 1), fov), hip * 0.6, 1e-12)`.
    - `close(lookScale(1, 1, HIP, fov, 1), RAD_PER_COUNT / z, 1e-15)`.
  - `netplay-offline`, test `'offline: the Longbow steps 4/6/8/10× while scoped, keeps the step per weapon and through death; the knife and the sidearm take none'`.
    - Setup: `offline({dummies: 0}, {loadout: {primary: 'longbow', secondary: 'p9', tactical: 'flash'}})`, then `run(30)`. Note `hip = game.getLocalView().fov`.
    - At the hip: `stepScopeZoom(-1) === false` and `getScopeZoom() === 8`.
    - After `run(60, BUTTON.ADS)`:
      - `stepScopeZoom(-1) === true` and `getScopeZoom() === 6`.
      - After `run(3, ADS)`, `close(view.scopeFov, zoomedFov(hip, 6), 1e-6)`.
    - The ends:
      - Two more `stepScopeZoom(-1)` both return true, and the zoom is 4.
      - Four `stepScopeZoom(1)` all return true, and the zoom is 10 (the last press at the end stop still returns true).
    - Look at 10×: `h.input.dx = 100`, `run(1, ADS)`; the yaw changed by `-0.0022 * 100 / 10` (within 1e-9).
    - Sidearm, `h.input.slot = 1`, `run(40)`: `getScopeZoom() === WEAPONS.p9.adsZoom`. Then `run(60, ADS)` and `stepScopeZoom(1) === false`.
    - Knife, `h.input.slot = KNIFE_SLOT`, `run(40)`: `getScopeZoom() === 0`, and `stepScopeZoom(1) === false` while ADS is held.
    - Respawn: `slot = 0`, then `exec('game.respawn')`, which kills and respawns at once with the saved loadout (`offline.js` `respawn()`), then `run(40)`. `getScopeZoom() === 10`.
  - `netplay-camera`:
    - In `rigHarness`, `render` gains `worldFov: verticalFov(90)` and `aimFov: verticalFov(90)`.
    - New test `'rig: first person draws worldFov and reports aimFov as LocalView.scopeFov'`: with `render.worldFov = 70` and `render.aimFov = 10`, after one step `camera.fov` is about 70 and `view.scopeFov` about 10 (1e-9; `fovMul` is 1 at rest).
  - `hud-widgets`:
    - The mock view gains `scopeFov: 74`.
    - In the scope test, keep `view.fov = 74`, set `view.scopeFov = 9.4`, and assert that the drift uses 9.4.
- [ ] **Step 2: Run** `node --test tests/shared-weapons.test.js tests/netplay-aim.test.js tests/netplay-offline.test.js tests/netplay-camera.test.js tests/hud-widgets.test.js`. **Expect FAIL.**
- [ ] **Step 3: Implement** the shared parts, `scopeZoom.js`, `g.scopeZoom = createScopeZoom()` in `game/index.js`, the two getters, `localPlayer`, `cameraRig`, the HUD sway focal and the mocks.
- [ ] **Step 4: Contract.**
  - Mirror §3: `zoomSteps` after `adsZoom`, `scopeFov` after `fov`.
  - §7.6 `'first'` row: `fov = adsFov(verticalFov(settings.fov), def, adsProgress, zoom)` with `zoom = game.getScopeZoom()`.
  - §9.3:
    - Add `getScopeZoom() -> number [0]` and `stepScopeZoom(dir) -> boolean`, each with its comment.
    - `getScopeOverlay` cites `scopeOverlayAmount`.
  - §9.13 scope row: the tube offset uses `LocalView.scopeFov`.
  - §13.2 Handling: the longbow's adsZoom cell becomes `8× (steps 4 / 6 / 8 / 10)`.
- [ ] **Step 5: Verify.**
  - The tests pass, then `npm test` passes, including `shared-contract` and `sim-determinism`.
  - Mutation check: in `localPlayer`, pass `def.adsZoom` instead of `zoomFor(def)`. The offline test must fail; then restore it.
- [ ] **Step 6: Commit** `"Longbow: 4/6/8/10x zoom steps, remembered per weapon; LocalView.scopeFov"`.

---

### Task 5: Zoom in and Zoom out on the wheel

**Files:**
- Modify: `client/src/core/bindings.js`, `client/src/core/input.js`
- Modify: `client/src/ui/shell/dev/fixtures.js` (`BINDINGS` rows)
- Modify: `docs/CONTRACT.md` (§9.1 bindings line and "Stored bindings")
- Test: `tests/core-input.test.js`

**Interfaces:**
- Consumes (Task 4): `ctx.game.stepScopeZoom(dir: 1|-1): boolean`.
- Produces:
  - **Actions:** `{ action: 'zoomIn', label: 'Zoom in', group: 'combat', note: 'while scoped on a variable-zoom scope' }` and `zoomOut` (label 'Zoom out'), placed right after `prevWeapon`.
  - **Defaults:** `zoomIn: ['WheelUp']`, `zoomOut: ['WheelDown']`.
  - `bindingConflicts` does not report a pair where one action is `zoomIn` or `zoomOut` and the other is `nextWeapon` or `prevWeapon`. Every other shared key still warns.
  - **Migration** (`cleanBindings`, for a stored profile without that zoom action):
    - It is left unbound when the profile has a custom `Wheel` anywhere (the `wheelTaken` rule).
    - It is also left unbound when any action other than `nextWeapon` or `prevWeapon` holds its direction.
    - Otherwise it gets its default.
    - A stored list is always kept.
  - **Dispatch** (`input.js`). One helper, `pressCode(list)`, serves keydown, mousedown and the wheel:
    - The zoom actions in the list run first, via `ctx.game?.stepScopeZoom?.(action === 'zoomIn' ? 1 : -1) === true`.
    - When one returns true, the slot actions on the same code are skipped: `weapon1`, `weapon2`, `weapon3`, `nextWeapon`, `prevWeapon`, `swap`.
    - Everything else fires as today.

- [ ] **Step 1: Write the failing tests** in `tests/core-input.test.js`. Use a fresh harness per wheel event (`WHEEL_GAP_MS`), and add `game` to the harness `ctx` when given.
  - `'zoom: the wheel zooms while scoped and keeps the weapon; otherwise it switches as before'`. The mock `ctx.game = { stepScopeZoom: (d) => (asked.push(d), scoped) }`.
    - Scoped, wheel up: `asked` is `[1]` and the slot stays 0.
    - Scoped, wheel down: `asked` is `[-1]` and the slot stays 0.
    - Not scoped, wheel up: `asked` is `[1]` and the slot is `KNIFE_SLOT`.
    - No `ctx.game`, wheel down: the slot is 1 and nothing throws.
    - `setBinding('zoomIn', 1, 'KeyZ')`, scoped, KeyZ pressed: `asked` is `[1]`.
  - `'zoom defaults share the wheel with weapon cycling without a warning'`:
    - `defaultBindings()` has `zoomIn` `['WheelUp']` and `zoomOut` `['WheelDown']`.
    - `bindingConflicts(defaultBindings())` deep-equals `{}`.
    - With `jump` also on `WheelUp`: `jump` gets `['prevWeapon','zoomIn']`, `prevWeapon` gets `['jump']`, `zoomIn` gets `['jump']`.
  - `'stored bindings from before zoom: the wheel, unless the wheel already does something else'`:

    | Stored profile | zoomIn | zoomOut |
    |---|---|---|
    | `{ nextWeapon: ['WheelDown'], prevWeapon: ['WheelUp'] }` | `['WheelUp']` | `['WheelDown']` |
    | `{ jump: ['Space', 'Wheel'] }` | `[]` | `[]` |
    | `{ reload: ['KeyR', 'WheelUp'] }` | `[]` | `['WheelDown']` |
    | `{ zoomIn: [] }` | `[]` | (not asserted) |

    - A second `cleanBindings` pass changes nothing for each case.
  - The existing tests stay unchanged and must pass.
- [ ] **Step 2: Run** `node --test tests/core-input.test.js`. **Expect FAIL.**
- [ ] **Step 3: Implement** the actions, defaults, migration rule, conflict exemption, `pressCode` and the two fixture rows (`['zoomIn','Zoom in','combat',['WheelUp'],['Wheel up'], true, '…']`, and the same for `zoomOut`).
- [ ] **Step 4: Contract** §9.1.
  - Bindings line: "wheel up / down also zoom a variable-zoom scope in / out while scoped (`zoomIn` / `zoomOut`; a zoom takes the press from weapon switching on the same key, and the pair raises no duplicate warning)".
  - Stored-bindings bullet: the zoom rule above.
- [ ] **Step 5: Verify.**
  - The tests pass, then `npm test` passes.
  - Mutation check: remove the slot-action skip. The scoped wheel cases must fail; then restore it.
- [ ] **Step 6: Commit** `"Controls: Zoom in / Zoom out on the wheel while scoped"`.

---

### Task 6: The lens pass, with the world at the hip

**Files:**
- Create: `client/src/render/scopeLens.js`
- Modify: `client/src/render/index.js`, `client/src/core/debug.js`
- Modify: `client/src/game/localPlayer.js`, `client/src/game/cameraRig.js`
- Modify: `docs/CONTRACT.md` (7.6; 9.1 `debug.stats`; 9.4; 11.2)
- Test: `tests/engine-render.test.js`, `tests/netplay-camera.test.js`, `tests/netplay-offline.test.js`

**Interfaces:**
- Consumes (Task 4): `SCOPE_LENS`, `scopeOverlayAmount`, `LocalView.scopeFov`, `render.worldFov`, `render.aimFov`.
- Produces:
  - `engine.setScopeLens(amount: number, fovDeg: number): void`:
    - It arms the lens for the next `render()` only, and every `render()` clears it.
    - A non-finite or non-positive amount means no lens.
    - It never throws, including before `init`.
  - `createLensArm(): { arm(amount, fovDeg): void, take(): { amount, fov } | null }` in `render/scopeLens.js`. It is pure and holds the armed lens: `setScopeLens` calls `arm`, and `render()` calls `take`, which returns the lens once, then `null`. It returns `null` when the amount is non-finite or ≤ 0, or the FOV non-finite.
  - `engine.getStats()` appends `lensCalls` and `lensTriangles` after `pixelRatio` (0 without a lens). `ctx.debug.stats()` gains `lensCalls`, and the dev overlay prints `+N lens` when it is above 0.
  - Pure functions in `render/scopeLens.js`:
    - `lensRadius(heightCss): number`: `Math.round(heightCss * SCOPE_LENS)`, the HUD's own formula.
    - `lensCameraFov(scopeFovDeg, radiusCss, heightCss): number`, from `tan(φ/2) = (2·radius / height) · tan(scopeFov/2)`. On screen this keeps the focal of `scopeFov`: the lens zoom is exact even though the lens is 0.91 h across.
    - `lensTargetSize(radiusCss, pixelRatio, maxSize): number`: `Math.min(maxSize, Math.max(16, Math.round(2 * radiusCss * pixelRatio)))`.
  - `createScopeLens(renderer, sceneTarget)` returns `{ render, composite, hole, precompile, dispose }`:
    - `render(scene, camera, lens, view): { calls, triangles }`
    - `composite(target, lens, view)`
    - `hole(target, lens, view)`
    - `precompile(): Promise<void>`
    - `lens = { amount, fov, radius }`; `view = { heightCss, pixelRatio, bufferWidth, bufferHeight }`.
- `localPlayer`: `render.worldFov = def.scopeOverlay ? hip : aimFov`. On a scope gun the world never zooms, so nothing has to zoom back out.
- `cameraRig`, first person, after `v.scopeFov` is set:
  - Compute `const amount = v.alive ? scopeOverlayAmount(WEAPONS[v.weaponId], v.adsProgress) : 0`.
  - `if (amount > 0) ctx.engine?.setScopeLens?.(amount, v.scopeFov)`.
  - Other camera modes never arm it.

**`engine.render()` order:**
1. Reset `info`, then `lens = arm.take()`. With a lens, set `lens.radius = lensRadius(height)`.
2. Clear `post.sceneTarget`.
   - If `lens.amount >= 1`, run `lensPass.hole(sceneTarget)`: a disc of radius `radius·pr − 1` buffer px written to depth 0.
   - Count its draw call as `maskCalls`.
3. Draw the world, then the view layer, as today.
4. Stats: `stats.shadowCalls = probeCalls − maskCalls`; `drawCalls` and `triangles` are unchanged.
5. With a lens:
   - Run `lensPass.render`. It sizes its target, poses the lens camera, clears, writes an outside-the-disc mask (radius + 1 target px) to depth 0, and renders `scene` only, never `viewScene`.
   - `{calls, triangles}` is the `renderer.info` delta around that one `renderer.render`.
   - Then `lensPass.composite(sceneTarget)`. This is after the view layer, so the lens covers the rifle.
6. Run `post.render` and the preview, as today.

**Lens pass details:**
- **Target:** a `WebGLRenderTarget` with the scene target's `texture.type` and `texture.colorSpace` (the 8-bit fallback included), plus a depth buffer, linear filter, no mipmaps. The world's programs are reused, so nothing compiles on the first scope-in.
  - Resize it only when `lensTargetSize(...)` changes.
  - `dispose()` releases it.
  - three restores it on context loss.
- **Lens camera:** a `PerspectiveCamera` with aspect 1.
  - Copy the main camera's position, quaternion, near, far and `layers.mask`.
  - `fov = lensCameraFov(lens.fov, lens.radius, heightCss)`.
- **Masks and composite:** both use a full-screen triangle at NDC z = −1 (window depth 0) with `depthTest: true`, `depthFunc: THREE.AlwaysDepth` and `depthWrite: true`. GL writes no depth while the depth test is off.
  - The masks also set `colorWrite: false`.
  - Depth 0 is below `VIEW_DEPTH_RANGE`, so both GTAO shaders skip the lens. The hip scene's occlusion never prints over it.
- **Composite:** premultiplied blending (`One`, `OneMinusSrcAlpha`). Fragment:

  ```glsl
  vec2 p = gl_FragCoord.xy - uCentre;          // uCentre = buffer size / 2
  float cover = clamp(uRadius - length(p) + 0.5, 0.0, 1.0);   // uRadius = radius * pixelRatio
  if (cover <= 0.0) discard;
  vec4 c = texture2D(tLens, p / (2.0 * uRadius) + 0.5);
  float a = cover * uAmount;
  gl_FragColor = vec4(c.rgb * a, a);
  ```

- **Precompile:** `precompile()` compiles the composite and mask materials for `sceneTarget`. Call it from `init` and `restoreContext`, next to `post.precompile()`.

- [ ] **Step 1: Write the failing tests.**
  - `engine-render`, test `'createEngine exposes every member of CONTRACT 9.4 before init'`:
    - Add `'setScopeLens'` to the member list.
    - The stats keys end `…, 'pixelRatio', 'lensCalls', 'lensTriangles'`.
    - Call `engine.setScopeLens(1, 8)` before `render`; nothing throws.
  - `engine-render`, test `'scope lens: the circle is the HUD's, the lens keeps the zoom, the target follows the pixel ratio'`:
    - Radii: `lensRadius(657) === 299` and `lensRadius(1080) === 491`. Both equal `Math.round(h * SCOPE_LENS)`.
    - Focal: for each step z, `f = adsFov(verticalFov(103), longbow, 1, z)`, `r = lensRadius(657)` and `φ = lensCameraFov(f, r, 657)`. Then `r / tan(φ/2)` equals `657 / 2 / tan(f/2)` within a relative 1e-9.
    - `lensCameraFov(f, 540, 1080)` equals `f`.
    - Target sizes:

      | Call | Result |
      |---|---|
      | `lensTargetSize(299, 1, 8192)` | 598 |
      | `lensTargetSize(299, 1.25, 8192)` | 748 |
      | `lensTargetSize(491, 2, 1024)` | 1024 |
      | `lensTargetSize(1, 1, 8192)` | 16 |

  - `engine-render`, test `'scope lens: an armed lens is drawn once, then forgotten'`, on `createLensArm()`:
    - `arm(0.7, 9); take()` deep-equals `{ amount: 0.7, fov: 9 }`, and a second `take()` is `null`.
    - `arm(0, 9)`, `arm(NaN, 9)`, `arm(-1, 9)` and `arm(1, NaN)` each make `take()` return `null`.
    - A later `arm` replaces an earlier one within the frame: `arm(0.5, 9); arm(1, 7); take()` gives `{ amount: 1, fov: 7 }`.
  - `netplay-camera`, test `'rig: the scope lens is armed only in first person, alive and scoped on a scope gun'`. `ctx.engine` gains a `setScopeLens` spy.

    | View | Spy calls |
    |---|---|
    | longbow, ads 1 | exactly `[[1, view.scopeFov]]` |
    | longbow, ads 0.5 | none |
    | warden, ads 1 | none |
    | longbow, ads 1, `alive = false` (death mode) | none |
    | longbow, ads 1, alive, free camera (`rig.setFree(pose)`) | none |

  - `netplay-offline`, test `'offline: scoped on the Longbow the world stays at the hip and the lens carries the zoom'`:
    - Longbow loadout, `run(30)`, `hip = view.fov`; `run(60, ADS)`.
    - Then `close(view.fov, hip, 1e-6)` and `close(view.scopeFov, zoomedFov(hip, 8), 1e-6)`.
    - With a Warden loadout scoped, `close(view.fov, zoomedFov(hip, 3), 1e-6)` and `view.scopeFov === view.fov`.
- [ ] **Step 2: Run** `node --test tests/engine-render.test.js tests/netplay-camera.test.js tests/netplay-offline.test.js`. **Expect FAIL.**
- [ ] **Step 3: Implement** `scopeLens.js`, the render order, the stats and debug overlay, `localPlayer` and `cameraRig`.
- [ ] **Step 4: Contract.**
  - §7.6 `'first'` row: world `fov` is the hip FOV × kicks for a `scopeOverlay` gun, else as before; the rig arms `engine.setScopeLens(getScopeOverlay(), LocalView.scopeFov)`.
  - §9.4:
    - Add `setScopeLens` with its comment and the two stats keys.
    - The post-chain sentence gains "→ scope lens (world only, composited as a circle) →" after the first-person pass.
  - §9.1 and §11.2: `stats()` gains `lensCalls`.
- [ ] **Step 5: Verify.**
  - The tests pass, then `npm test` passes.
  - Mutation check: in `cameraRig`, arm the lens without the `v.alive` condition. The rig test's death-mode case must fail; then restore it.
  - **In-game check:**
    - Start `PORT=<port+1> node server/index.js` and `VITE_PORT=<port> npx vite --port <port> --strictPort` (§12).
    - Run `node tools/shot.mjs "http://localhost:<port>/?offline=1&map=testrange&dummies=5&hostile=1&quality=<q>&mute=1" .shots/scope/z<Z>-<q>.png --waitFor="window.__unkneel && window.__unkneel.ready" --timeout=120000` with this eval:

      ```
      --eval="(async () => { const b = window.__unkneel, c = b.ctx, wait = (ms) => new Promise((r) => setTimeout(r, ms)); c.settings.set('loadout', { primary: 'longbow', secondary: 'p9', tactical: 'flash' }); b.exec('game.respawn'); await wait(1500); c.input.setOverride(() => ({ buttons: 256, dx: 0, dy: 0, slot: 0 })); await wait(1500); for (let i = 0; i < N; i++) c.game.stepScopeZoom(DIR); await wait(500); return JSON.stringify({ zoom: c.game.getScopeZoom(), engine: c.engine.getStats(), bl: b.stats() }); })()"
      ```

    - Zoom settings: Z 4 is `N=2 DIR=-1`; 6 is `N=1 DIR=-1`; 8 is `N=0`; 10 is `N=1 DIR=1`.
    - `q` is `low` and `high`.
    - Expect:
      - The reported zoom is the step.
      - `lensCalls` is above 0 and well under `drawCalls`.
      - On `high`, no hip-scene AO pattern shows inside the lens.
      - A distant dummy is 2× larger at 8× than at 4×.
      - A shot taken mid-fade (wait 1250 ms instead of 1500 after the override) shows the world and the lens blended in the circle, never black. That is what the `amount >= 1` guard on the hole is for.
      - Until Task 7 the black tube still drifts with the sway; that is expected.
  - **Performance:**
    - With the same URL at `quality=low` and `quality=medium`, record `window.__unkneel.stats()` fps and `engine.getStats()` calls unscoped (no override) and scoped at 8×. Use a 5 s average for each.
    - Report the numbers in the task report.
    - The plan's own bar for "no visible frame drop": on an Intel HD 4000 machine, if available, the scoped fps stays within 5% of unscoped. Without one, report the numbers and state that the HD 4000 run is still owed.
- [ ] **Step 6: Commit** `"Engine: the scope lens pass (world only, composited as a circle); the world stays at the hip"`.

---

### Task 7: The see-through scope HUD

**Files:**
- Modify: `client/src/ui/hud/scope.js`, `client/src/ui/hud/hudPanels.css` (scope section)
- Modify: `client/src/ui/hud/preview.js` (`scope:z4`, `scope:z6`, `scope:z10`)
- Modify: `docs/CONTRACT.md` (§9.13 scope row)
- Test: `tests/hud-widgets.test.js` (the mock gains `zoom: 8` and `getScopeZoom: () => g.zoom`)

**Interfaces:**
- Consumes (Task 1): `SCOPE_SURROUND`, through `ctx.settings.get('scopeSurround')`.
- Consumes (Task 4): `SCOPE_LENS`, `LocalView.scopeFov`, `game.getScopeZoom()`.
- Consumes (Task 6): the GL lens is a fixed circle of radius `round(h × SCOPE_LENS)` at the canvas centre.
- Produces the DOM:

  ```
  div.hud-scope[.is-on]              first child of the root; no opacity of its own
    div.hud-scope__body              opacity = S.scope
      div.hud-scope__veil            fixed: clear inside --hud-lens, rgba(0,0,0,var(--hud-veil)) outside
      div.hud-scope__lens            fixed, clip-path: circle(var(--hud-lens) at 50% 50%)
        div.hud-scope__drift > div.hud-scope__drift > div.hud-scope__vignette   (sway, as today)
      div.hud-scope__ring            fixed housing ring on the lens edge
      svg.hud-scope__reticle         fixed, unchanged art, clip-path: circle(var(--hud-lens) at 50% 50%)
      div.hud-scope__zoom            readout, fixed by the ring's lower right
    div.hud-scope__blink             full-screen black, opacity = 0.9 × (1 − |2·S.scope − 1|)
  ```

**Behaviour:**
- **Vignette:** today's tube gradient up to `--hud-lens − 2px`, with nothing beyond. Only it follows the sway (Task 4's focal).
- **Veil:** `--hud-veil` is `scopeSurround`, clamped to `SCOPE_SURROUND`, falling back to 0.55 when undefined. It is set at init and on its `SETTINGS_CHANGED`.
- **Ring:** a 3 px × `--hud-k` dark housing (`rgba(14, 16, 18, 0.92)`) outside the edge, plus a 1 px glint (`rgba(150, 172, 190, 0.25)`) inside it.
- **Blink:** it peaks at 0.9 exactly where the viewmodel hides its rig (overlay 0.5), so the swap from the 3D rifle to the lens never pops.
- **Readout:** the text is `${zoom}×`.
  - It is shown at opacity 1 for 1.2 s, then fades to 0 over 0.25 s.
  - It re-arms when `S.scope` rises from 0 and on every zoom change while `S.scope > 0`.
  - It stays hidden when the zoom is 0.

- [ ] **Step 1: Write the failing tests** in `tests/hud-widgets.test.js`.
  - Rewrite the scope test as `'scope: the body fades with getScopeOverlay(); only the vignette follows the sway'`:
    - At `scope` 0.5 the body opacity is `'0.5'` and `.hud-scope` has `is-on`.
    - The drift transforms are as today, from `scopeFov` 9.4, with the 4% clamp.
    - `--hud-lens` is `'328px'` (round(720 × 0.455)).
    - Veil, ring and reticle have no transform.
    - The header fade is unchanged.
  - `'scope: the surround veil follows its setting'`: the default gives `--hud-veil` `'0.55'`; `values.scopeSurround = 0.3` plus `SETTINGS_CHANGED` gives `'0.3'`; `2` gives `'0.8'`.
  - `'scope: a blink hides the swap from rifle to lens'`: blink opacity `'0'` at scope 0, `'0.45'` at 0.25, `'0.9'` at 0.5, `'0'` at 1.
  - `'scope: the zoom readout shows on scope-in and on every step, then fades'`:
    - `scope` goes 0 → 1: the text is `'8×'` and the opacity `'1'`.
    - After 100 frames of 16 ms: `'0'`.
    - `zoom = 6`: `'6×'` and `'1'`.
    - `scope = 0`, then 1 with `zoom = 0`: the readout stays at `'0'`.
  - Add to `'a steady state writes nothing…'`: scoped and steady for 3 s, the next 600 frames make no writes.
- [ ] **Step 2: Run** `node --test tests/hud-widgets.test.js`. **Expect FAIL.**
- [ ] **Step 3: Implement** the DOM, the CSS (replacing the black tube) and the readout.
- [ ] **Step 4: Preview scenes.**
  - `hud:scope` stays at 8×. Add `hud:scope:z4`, `:z6` and `:z10`. Each pins `getScopeZoom` to z, the view's `fov` to the hip, and `scopeFov` to `adsFov(hip, longbow, 1, z)`.
  - `:ads` and `:sway` keep working.
  - The viewer stage has no lens pass, so these scenes show the veil, ring, reticle and readout over the un-zoomed stage. The lens itself is checked in the game.
- [ ] **Step 5: Contract.** Rewrite the §9.13 scope-overlay row with this structure:
  - The reticle is fixed.
  - The veil hole and ring are fixed and concentric with the engine's lens.
  - The vignette sways by `tan(sway)/tan(scopeFov/2)·h/2`, clamped ±4%.
  - Sources: the blink and the readout come from `getScopeZoom()`, the veil from `scopeSurround`.
- [ ] **Step 6: Verify.**
  - The tests pass, then `npm test` passes.
  - Mutation check: drive the blink from `S.scope` alone. The blink test must fail; then restore it.
  - **Visual checks:**
    - In the viewer, shoot `hud:scope`, `:z4`, `:z6` and `:z10` with `backdrop=light` and `backdrop=busy`.
    - In the game, use Task 6's command at 4/6/8/10× with `scopeSurround` set to 0, 0.55 and 0.8 (add `c.settings.set('scopeSurround', S)` to the eval).
    - Expect the veil and the GL lens to meet exactly at the ring with no crescent, the readout to read the step, and no pop while scoping in.
- [ ] **Step 7: Commit** `"HUD: see-through scope (veil, housing ring, swaying vignette, zoom readout, scope-in blink)"`.

---

## Self-review notes

- **Spec coverage:**
  - Goal 1 (tab, every option, code): Tasks 1–3.
  - Goal 2 (knife dot): Task 2.
  - Goal 3 (see-through scope, ring, vignette, reticle and sway kept): Tasks 6–7.
  - Goal 4 (steps, wheel, actions, readout, memory): Tasks 4, 5 and 7.
  - Goal 5 (aim speed): Task 4, and Task 6's focal test.
  - Non-goals are held by the Global Constraints.
  - The spec's tests and checks map to: settings (T1), crosshair (T2), scope (T4 / T5 / T6), visual (T2 / T3 / T6 / T7), performance (T6).
- **Names used across tasks:**
  - `scopeFov`, `worldFov`, `aimFov`, `getScopeZoom` / `stepScopeZoom`, `setScopeLens`
  - `SCOPE_LENS`, `SCOPE_IN_FROM`, `SCOPE_SURROUND`
  - `crosshairFigure` / `Vars` / `Gap` / `RingRadius` / `MarkPath`, and `.bl-xhair`
  - Each is defined once, in the task whose Interfaces block produces it.
