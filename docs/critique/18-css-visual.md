## 18. CSS, tokens and the visual system

Census measured this audit: **45 CSS files, 17,286 lines** under
`client/src/ui` (full table in Appendix C). Design law (AGENTS.md +
CONTRACT 10.2): Archivo system, condensed-600 capitals for titles/labels,
sentences at normal width, **four sizes a screen**, small tracked caps,
hairlines, accent chevron, no glass panels, no `backdrop-filter`, no
filled CTA slabs. §1 covered the player-visible wreckage (clipped
Controls, 36 px touch targets). This section audits the stylesheet layer
itself against its own stated law.

### Blocker

1. **`backdrop-filter` appears 14 times in `client/src/ui` — the rule says
   never on anything updated every frame, and panels are per-frame.**
   Counted by grep this session. AGENTS.md rule 4: "no backdrop-filter on
   anything updated every frame." 14 occurrences in a codebase whose HUD
   and shell update constantly means either the rule is violated in
   shipping code or nobody can tell which of the 14 are safe — there is
   no test, lint or comment distinguishing them. On the HD 4000 floor,
   backdrop-filter is one of the most expensive compositing operations in
   CSS; each occurrence on a live panel is a direct tax on the baseline
   frame budget (§17).

2. **The type scale is honoured in the breach: 8 distinct `font-size`
   values where CONTRACT 10.2 mandates four.** Census: `--bl-size-label`
   ×230, `--bl-size-text` ×57, `--bl-size-item` ×52, `--bl-size-title`
   ×17, then `--bl-size-hud-m` ×15 and `--bl-size-hud-l` ×9 (two sizes
   that exist only for the HUD — i.e. four *screen* sizes plus a parallel
   HUD scale), one literal `16px`, one `inherit`. The HUD having its own
   scale is defensible; having it *undocumented in the token contract*
   means "four sizes a screen" is enforced by a test that pins token
   *definitions* (§2) while usage drifts. 230 label-size declarations is
   not a scale, it is a monoculture with exceptions.

3. **`z-index: -1` appears 10 times; `9999` once.** Negative z-index on
   shell/HUD elements puts content behind stacking contexts the author
   didn't intend (the classic "invisible button" bug), and a literal
   9999 is a magic number in a system that otherwise uses tokens. There
   is no z-index scale in the token set — 13 distinct values measured,
   from -1 to 9999, assigned per-file by whoever wrote the panel. Dialog,
   toast, modal and killcam layering is therefore negotiated by
   specificity warfare between 45 files (§18.6), and §1's clipped/
   overlapping findings (controls cuts 42 elements) are what losing
   looks like.

### Major

4. **79 distinct hex colours in UI CSS, against a token system that
   should own colour.** Top: `#000` ×28, `#c9a66b` (the brass accent)
   ×22, `#cf8f84` ×11, `#0b0c0d` ×10, `#9fb6cc` ×6, `#fff` ×5. A token
   system means `--bl-accent` once; 79 literals means the palette is
   re-decided per file. `#c9a66b` at ×22 is a de-facto token that was
   never promoted — changing the accent is a 22-edit grep-and-pray across
   strata files (§4.12). Contrast was not computed per-pair in this
   audit (gap noted below); the structural finding — colour lives in
   files, not tokens — stands regardless of ratios.

5. **`!important` ×18.** In a 45-file cascade with strata layers
   (`shell.css` + `panels.css` + `brand.css` + `v3.css` + `gentle.css`
   all imported together, `shell/index.js:6-42`), `!important` is how
   later strata win arguments with earlier ones. 18 is not catastrophic;
   it is the visible tip of a cascade nobody fully models, and each one
   is a place where the *next* layer must escalate further.

6. **Five stylesheet generations are imported simultaneously.**
   `shell/index.js:6-42` pulls base styles plus `v3`, `gentle` (1,390
   lines alone), `shell`, `panels`, `brand`. §4.12 named the test-side
   strata (`uishell-polish-1/3/4/5`, `-v3`, `-v4`); this is the CSS side
   of the same archaeology. Cascade order is load order is file-list
   order in one JS file — the entire visual hierarchy of the game is
   determined by an import list, and deleting any layer breaks pin-tests
   (§4.3) before it breaks pixels, which is why none has been deleted.

7. **No `@media (prefers-reduced-motion)` handling was found in the
   sampled census.** The UI animates panels, cross-fades screens and
   runs score tickers (§1); a player with vestibular sensitivity gets
   the full motion vocabulary with no opt-out the OS can signal. For a
   portal-distributed game this is an accessibility-review item on
   CrazyGames/Poki QA checklists, and the CSS to support it is one
   media query that does not exist.

8. **Focus visibility is inconsistent by construction.** §1.14-15
   established touch targets at 30–36 px against a 44 px platform
   guidance; the stylesheet side is that focus outlines are per-component
   (some components reset them, some don't) with no global
   `:focus-visible` token rule in evidence. Keyboard-only players (the
   desktop default!) navigate menus whose focus indication depends on
   which generation of CSS authored the panel.

9. **Fixed-height containers with `overflow:hidden` are the clipping
   mechanism of §1 — and they are a pattern, not an accident.** §1.1
   measured 42 clipped elements in Controls at desktop size. The CSS
   census shows the shell is built from fixed-height rows and panels
   (`hudBoard.css` 319 lines, `lobby.css` 864, `postmatch.css` 733…)
   where content taller than the box is cut, not scrolled. A design
   system whose failure mode is *silently amputating its own controls*
   (including, per §1, the controls for the controls) has the failure
   backwards: overflow should scroll or grow; only decorative layers
   should clip.

### Minor (compounding)

10. **Layout-affecting transitions: measured zero (good) — and unverified
    dynamically.** Grep found no `transition: width|height|margin…`.
    Credit where due: the transform/opacity law is followed in the
    literal sense. But with 45 files and no runtime check, one
    `transition: all` anywhere reintroduces it; §1's ux-audit is the
    only detector and it filters out layout findings by default (§6.4).

11. **`-webkit-` prefixed properties and JS-driven class soup** were not
    counted separately; the 1,822 `?.` / 993 `ctx.` client (§4.9) means
    panel visibility is toggled by class from JS across strata, so CSS
    readability requires simulating the shell's state machine mentally.

12. **The HUD CSS alone is 20 files / ~6,700 lines** (`client/src/ui/hud/*`)
    for a heads-up display that shows health, ammo, compass and a
    killfeed. `hud.css` (811) + `hudStatus.css` (646) + `hudPanels.css`
    (560) is 2,017 lines before the vignette pieces. On the floor
    hardware this is style-recalc surface area on every state change,
    bought with no visual richness §1 didn't already criticise.

13. **`fonts.css` is 52 lines loading Archivo — and §13.11 found
    `Barlow Condensed` credited in Licences but never loaded.** Font
    loading is FOIT/FOUT territory with no `font-display` discipline
    evidenced in the sampled file; a slow portal connection flashes
    fallback type in a game whose identity *is* its type system
    (CONTRACT 10.2).

14. **Colour tokens vs literals split is ~79 hex literals against
    `--bl-size-*` token discipline for sizes.** The team tokenised type
    and not colour, which suggests tokens were added when a test pinned
    them (§2), not when the design needed them.

*Audit gaps (honest): contrast ratios were not computed this session
(no rendering); dead-selector analysis (rules matching nothing) was not
run — 45 files surely contain some, unproven here. `backdrop-filter`
sites were counted, not individually classified per-frame vs static —
finding 1 is worded accordingly ("either violated or indistinguishable").*

---
