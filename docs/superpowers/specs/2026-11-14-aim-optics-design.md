# Aim and optics: crosshair styles and adjustable see-through scopes

Approved by the owner on 2026-11-14 ("build it all").

## Why
The owner finds the crosshair annoying and wants to choose its type: dot, plus, cross, goggles and more. The sniper scope is annoying too. They want its zoom adjustable, and they want the world outside the lens shown un-zoomed under a dark translucent veil instead of black.

Success: a player can make the crosshair their own in under a minute, and scoping in no longer blinds them to everything around the lens.

## Goals
1. **A Crosshair tab in Settings with a live preview.**
   - **Style:** Auto (today's per-weapon shapes, the default), Dot, Plus, Plus + dot, T, X, Circle, Circle + dot, Chevron, and Brackets (two arcs around a dot, the reading of "goggles").
   - **Colour:** White, Green, Yellow, Cyan, Pink or Red, or a custom hex.
   - **Size:** arm length.
   - **Thickness.**
   - **Gap:** the base gap.
   - **Outline:** on/off, plus opacity.
   - **Centre dot:** on/off, plus size.
   - **Opacity.**
   - **Dynamic gap:** the gap follows the real spread cone, as today; off gives a fixed gap.
   - **Hit-marker colour.**
   - **Crosshair code:** copy and paste, to share a crosshair, like Valorant's codes.
2. **The knife always shows a dot,** in the player's colour.
3. **See-through scope (picture-in-picture).**
   - Outside the lens, the normal un-zoomed world under a dark veil, about 55%. The setting "Scope surround" runs 0–80% darkness.
   - Inside the lens, the zoomed image.
   - A thin housing ring and a soft inner vignette replace the black tube.
   - Reticle and sway are kept.
4. **Adjustable zoom on the Longbow:** 4×, 6×, 8× and 10×; the default is 8×, as today.
   - The mouse wheel steps the zoom while scoped instead of switching weapons.
   - Two bindable actions, Zoom in and Zoom out, default to the wheel directions and act only while scoped.
   - A small "6×" readout shows by the lens for a moment.
   - The chosen zoom is remembered per weapon for the session.
5. **Aim speed through the lens matches the lens zoom at every step,** the same on-screen speed as today, times the ADS sensitivity.

## Non-goals
- No change to hit registration, the server or the wire: zoom is purely the client's view; the sim and bullets do not depend on it.
- No scope sway or breath-holding. That belongs with stamina.
- The Warden's 3× keeps its 3D optic; no full-screen scope for it.

## Anti-goals
- The scope must not cost low-end players a visible frame drop.
- The crosshair settings must never move the bullet; the dynamic gap still shows the real spread.

## Approach (scope render)
- The world camera stays at the player's hip field of view while scoped.
- A second camera, pointed exactly the same way, renders the zoomed view into a small square target the size of the lens. The resolution scale follows the quality preset.
- That square is drawn as a circle onto the world image before tonemapping. Both share the HDR pipeline, so exposure and fog match.
- The narrow view culls most of the map, so the second pass is cheap.
- The HUD draws the veil, ring and reticle. The CSS tube becomes a translucent veil with a circular cut-out at the lens.

Rejected:
- Zooming the whole screen and faking the surround: you cannot show the un-zoomed world without rendering it.
- Rendering the whole screen twice: twice the cost for no gain.

## Approach (crosshair)
- Keep the DOM figure: four arms, a dot and a ring.
- Every style is a CSS variation driven by custom properties for length, thickness, gap, colour and outline. Chevron and Brackets get one small SVG each.
- Settings live in the existing settings store and apply live.
- The crosshair code is a short versioned string of the crosshair fields.

## Tests and checks
- Settings: clean and default for every new key, round-trip of the crosshair code, and an invalid code rejected.
- Crosshair: style chosen per setting, Auto keeps today's shapes, the knife dot is forced, and the dynamic gap is off when the setting says so.
- Scope:
  - the zoom steps clamp at the ends;
  - the wheel zooms only while scoped on a variable-zoom gun and cycles weapons otherwise;
  - sensitivity at every step equals the lens field-of-view rule;
  - adsFov at each step.
- Visual checks: bright and dark backgrounds, all styles at 1366×657 and 1920×1080, and the scope at every zoom step with the surround veil.
- Performance: draw calls and fps scoped versus unscoped on the Intel HD 4000, low and medium quality.

## Where things live today (recon, 2026-11-14)
- **Crosshair:** client/src/ui/hud/crosshair.js (`styleFor`, `STYLE_CLASS`, knife `is-knife`), CSS in hudCombat.css:6-190, hit marker `.hud-hit`.
  - Gap = max(MIN_GAP·k, tan(spread)·focal), smoothed.
  - It reads no settings today.
- **Settings:**
  - client/src/core/settings.js `SCHEMA` (num/bool/oneOf);
  - typedef shared/types.js `Settings`;
  - key order pinned in tests/core-settings.test.js;
  - rows in client/src/ui/shell/panelSettings.js (TABS/ROWS; buildRow types slider/toggle/choice/preview/link);
  - notes in copy.js SETTING_NOTES;
  - live apply via EV.SETTINGS_CHANGED.
- **Scope:**
  - only the longbow has `scopeOverlay` (weapons.js);
  - `game.getScopeOverlay()` (client/src/game/index.js) = smoothstep(.85, 1, ads);
  - HUD scope = client/src/ui/hud/scope.js (SVG reticle, lens radius 0.455·h, sway) + hudPanels.css:318-380 (the black tube);
  - the viewmodel hides when overlay > .5.
- **Zoom:**
  - `adsZoom` per weapon. `adsFov(hipVfov, def, ads)` (shared/ballistics.js) is read by localPlayer.updateView → render.aimFov → cameraRig pose.fov, and `lookScale` (client/src/game/aim.js) uses aimFov.
  - adsZoom is also read by the bot ADS heuristic (server/bots/roam.js, `>= 2.5`) and the model preview. Keep `adsZoom` as the default and add the steps beside it.
- **Wheel:**
  - client/src/core/input.js `onWheel` presses every action bound to WheelUp/WheelDown (nextWeapon/prevWeapon by default);
  - bindings live in client/src/core/bindings.js ACTIONS/DEFAULT_BINDINGS (max 2 keys per action, duplicates warned).
- **Render:**
  - client/src/render/index.js render(): world → post.sceneTarget (HDR), then the viewScene with a squeezed depth range, then post.render (tonemap) and the preview stage.
  - The lens pass goes between the world and post.
