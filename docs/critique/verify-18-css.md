## Verification of §18 (CSS)

Scope: `CRITIQUE.md` §18 (1952–2090), `docs/critique/18-css-visual.md` (identical),
Appendix C (4692–4759). Method: scripted recount over `client/src/ui/**/*.css`,
spot-reads of every cited site, plus `shared/ui/tokens.css`/`layers.css` and
CONTRACT §10.2, which §18 never opened.
Headline: the census arithmetic is almost perfect; the interpretation is wrong
on most findings, from one scope error — §18 judged a token system from inside
`client/src/ui` while the tokens live in `shared/ui/tokens.css` (imported
first, `main.js:6`; layers at `main.js:7`). Every "no token/scale/rule exists"
claim below traces to that perimeter.

### Recount, claim by claim

**Census — counts ✓, method note.** 45 files ✓. "17,286 lines" is the
split-on-`\n` count (+1 per file for the trailing newline); newline count is
17,241. Appendix C reproduces *exactly* on all 45 rows for its lines,
`!important`, backdrop-filter, hex and font-size columns (column sums:
18 / 14 / 159 / 382). Its "bytes" column is JS string length, not bytes:
18 files differ, −65 total (509,494 vs 509,559 UTF-8 bytes). Immaterial, but
mislabelled.

**§18.1 `backdrop-filter` ×14 — count ✓ (substring), reading ✗.**
The 14 hits are 4 comments + 5 `none` lines + 5 blur lines = **6 rules**.
Classified by selector:

| Site | Kind | Per-frame? |
|---|---|---|
| `hud/hudBomb.css:4`, `hud/hudObjective.css:2`, `hud/hudSite.css:3`, `shell/vending.css:1` | comments saying *no* backdrop-filter | n/a — grep false positives, still counted in Appendix C's table |
| `shell/panels.css:67-68` `.sh-lost__box` | `none` (webkit+std) | anti-glass override |
| `shell/profile.css:35` `.sh-prof__col`; `:301-302` `.sh-prof .sh-chal` | `none` | anti-glass overrides |
| `shell/buy.css:6` `.sh-modal--buy .sh-dialog` `blur(8px)` | **blur** | over the live/preround match: the backdrop (canvas) changes every frame while mounted, so the blur repaints per frame even though the DOM is static. Also hardcodes 8px instead of `--bl-blur` (18px, `tokens.css:98`) |
| `shell/progress.css:186-187` `.sh-pcard`; `:359-360` `.sh-chal` | **blur** `var(--bl-blur)` | profile/home cards over the animated flyover; not per-frame DOM, but the backdrop moves |

So: 3 blur rules, 0 of them on HUD elements updated per frame — §18's
"either violated or indistinguishable" hedge can be retired. The violation
that *does* stand is cleaner than §18 stated: CONTRACT 10.2 (line 8584) says
"nothing in the shell or the HUD uses `backdrop-filter`" absolutely, and the
3 `none` rules are later strata correcting earlier glass — evidence for
§18.6's strata point, from the opposite side.

**§18.2 type scale — counts ✓, reading ✗.** Recount is exact:
`--bl-size-label` ×230, `-text` ×57, `-item` ×52, `-title` ×17, `-hud-m` ×15,
`-hud-l` ×9, literal `16px` ×1 (`shell/shell.css:18`, duplicating `--bl-size-item`'s
value), `inherit` ×1 (`styles/base.css:46`). Total 382 = Appendix C's
font-size column sum. But "8 distinct where CONTRACT mandates four" misreads
the contract it cites: CONTRACT 10.2 lines 8570–8572 define *four per
surface* — shell 48/16/14/12, HUD 46/28/14/12 — and the HUD pair is pinned in
`tokens.css:71-72` with the rationale at `tokens.css:56-57`. Six token values
across two surfaces is the documented design, not drift; `inherit` is not a
size; the one literal `16px` is a genuine but single bypass. The "undocumented
in the token contract" sentence is false.

**§18.3 z-index — counts ✓, distinct-count ✗, reading ✗.** `-1` ×10 ✓,
`9999` ×1 ✓ (`shell/mobile.css:29`, the `body::after` rotate-device overlay).
But there are **7 distinct values, not 13** (−1, 0, 1, 2, 3, 5, 9999; 29
declarations total). A scale exists: `--bl-z-hud/shell/overlay/dev`
(`tokens.css:107-110`) used by `layers.css` layer roots — with **zero uses in
`client/src/ui` CSS**, which is the defensible residue of the finding. All
10 `-1`s are decorative `::before` layers or background divs
(`hudKillcam.css:85`, `hudPanels.css:397`, `hudStatus.css:215`,
`brand.css:149`, `gentle.css:757`, `loadout.css:1060`, `progress.css:197`
inside an `isolation:isolate` parent, `components.css:150/273/521`) — none is
an interactive element, so the "invisible button" mechanism is unsupported.

**§18.4 colour — counts ✓, reading half ✗.** 79 distinct hex, 159
occurrences; top counts exact (`#000` ×28, `#c9a66b` ×22, `#cf8f84` ×11,
`#0b0c0d` ×10, `#9fb6cc` ×6, `#fff` ×5). But "the team tokenised type and not
colour" (§18.14) is false: `tokens.css:10-44` defines the colour tokens and
CONTRACT 10.2 pins them. The valid residue is narrower and different from
§18's: the brass is *per-surface* tokenised — 8 definitions of local custom
properties (`--hud-accent`, `--sh-accent`, `--g-accent`, `--edge`,
`--sh-l-accent`, `--sh-pause-accent`, `--sh-rp-brass`, `--sh-v-accent`) + 13
`var(--x, #c9a66b)` fallbacks + 1 comment = 22. Changing brass is an
8-definition edit, and the 13 fallbacks would silently stale. §18 missed the
larger literal-colour surface entirely: **212 distinct `rgb()/rgba()`
literals, 415 occurrences**, including 75 of the `rgba(236,234,230,…)` family
re-expressing `--bl-color-text` at alphas the token set does not define.

**§18.5 `!important` ×18 — count ✓, mechanism ✗.** All 18 located: 7
`[hidden]`/`.is-hidden` display guards (`gentle.css:75`, `brand.css:332`,
`lobby.css:35`, `menu.css:71`, `postmatch.css:475`, `report.css:124`,
`v3.css:29`), 7 killcam/board hide-state overrides (`hudKillcam.css:257-259,267-269`,
`hudBoard.css:30`), 3 reduced-motion duration caps (`hud.css:803-805`), 1
off-screen identity line (`hudVitals.css:72`). None is a strata-escalation
argument; they are state guards. The cascade-warfare conclusion is not
supported by its own evidence.

**§18.6 import list — attribution ✗.** `shell/index.js` imports exactly 9
CSS files: lines 6, 7, 8, 28, 29, 37, 38, 40, 42 (`shell, panels, brand,
gentle, mobile, profile, progress, challenges, modes`). `v3.css` is **not**
imported there (it comes via `screenLoading.js:14` and `v3.js:6`, and is live
— `panelProfile.js:315` stamps `sh-v3` on the profile screen). `brand.css` is
also imported by `screenMenu.js:27`, `gentle.css` by `gentle.js:8`. Several
lazy panels' sheets are deliberately hoisted into `shell/index.js` with the
reason written beside them (lines 25–42: cascade order, boot warmth). Strata
coexist in the bundle — true; "the entire hierarchy is determined by one
import list" — false, imports are per-module across ~30 files.

**§18.7 reduced motion — ✗ false.** **22 `@media (prefers-reduced-motion)`
blocks in 20 files** (`hud.css:800` blanket rule; `hudLevel:117`,
`hudStatus:558`, `brand:303,384`, `gentle:1367`, `loading:197`,
`loadout:1378`, `lobby:843`, `lobbyRoster:328`, `menu:316,685`, `pause:357`,
`postmatch:714`, `profile:796`, `progress:696`, `report:586`, `reveal:256`,
`shell:677`, `v3:302`, `components:679`, `controls:634`). JS also consults
`matchMedia('(prefers-reduced-motion: reduce)')` (`panelLoadout.js:87`).
CONTRACT 10.2 line 8588 mandates honouring it; implemented. Residual honest
nit: shell blocks are enumerated selector lists (completeness unverified),
unlike the HUD blanket rule.

**§18.8 focus — ✗ false as stated.** `:focus-visible` occurs **50** times;
133 `:focus` selectors total. A global rule exists:
`styles/base.css:91-97` (`:where(.bl-layer) :where(:focus){outline:none}` +
`:focus-visible{outline:2px solid rgba(255,255,255,.55);outline-offset:2px}`),
and the `.bl-layer` roots are the four layer divs in `client/index.html:177-180`,
so it covers shell+HUD. Residual true point, differently shaped: 56
`outline:none/0` declarations rely on per-component indicators (gentle rows
light the label + tick on `:focus`, `gentle.css:440-458`) — indicator *style*
is inconsistent, not absent.

**Coarse pointer (brief asked; §18 implies absence).** Present: 4 media
blocks in 3 files — `mobile.css:3,24`, `shell.css:15`, `menu.css:547`. But
see missed finding M1: the 44px floor in `mobile.css` targets a dead class.

**§18.10 transitions — ✓ verified and strengthened.** 156 `transition:` lines;
properties are only opacity/transform/visibility/color/background(-color)/
box-shadow/border-color; `transition: all` ×0; layout properties ×0, including
the 5 multiline declarations (`shell.css:103`, `components.css:141,657`,
`controls.css:308,601`). `base.css:87` `background-color 100000s` is the
autofill paint hack. Credit stands.

**§18.11 `-webkit-` — now counted: 68 occurrences.** Top:
`-webkit-tap-highlight-color` ×13, `-webkit-user-select` ×10,
`-webkit-mask-image` ×7, `-webkit-scrollbar*` ×14 combined,
`-webkit-backdrop-filter` ×4 (the vendor twins of §18.1). Mostly benign
platform necessities.

**§18.12 HUD size — ✗.** 19 files / 4,726 split-lines (not 20 / ~6,700). The
trio sum is right (811 + 646 + 560 = 2,017); the style-recalc claim is unmeasured.

**§18.13 fonts — ✗ both halves.** `font-display: block` is on all three
Archivo faces (`fonts.css:13,24,33`), deliberately: the comment at lines 6–7
says the entry waits for the faces to avoid fallback flash. Barlow Condensed
**is** loaded (`fonts.css:44-51`, `swap`, for the decal atlas), so the
§13.11 cross-reference "credited but never loaded" does not survive this file.

### §18 finding 9 (clipping) — mechanism corrected

(The brief's "§18.3"; clipping is finding 9.) §18.9 claims "fixed-height
containers with `overflow:hidden`… cut, not scrolled" for
Controls/Settings. In the actual CSS (`shell/gentle.css`):

- `.sh-gentle` is a bounded flex column (`top:150u;bottom:62u`, lines 79–88),
  body `flex:0 1 auto;min-height:0` (112–120) — bounded, but not
  `overflow:hidden`.
- Settings' root level is `.sh-gentle__level--scroll{overflow-y:auto}`
  (129–134), used at `panelSettings.js:156`, with `keepInView` focus handling
  (`gentle.js:408-418`).
- Category/key rows stand in `.sh-gentle__win{overflow-y:auto;overflow-x:hidden}`
  (341–348) driven by `createWindow()` (`gentle.js:279-349`): it scrolls,
  `reveal()` keeps the focused row clear of the edges, and `is-clip-t/b`
  (352–363) *mask-fades* a row cut at the edge. Rows also carry
  `content-visibility:auto` (399–400) — off-window rows are not laid out
  until scrolled to.
- Genuine fixed-clip instances are narrower: row labels
  `overflow:hidden;text-overflow:ellipsis;white-space:nowrap` (418–427), the
  decorative ground (30), `.sh-pcard` (progress.css:190).

So the mechanism is *scrollable window + edge fade + skipped off-view rows*,
not amputating fixed heights. Whether that explains §1.1's 42 measured
clipped elements (e.g. an audit counting mask-faded or `content-visibility`
-skipped rows as clipped) cannot be settled from CSS alone — see Gaps.

### Missed major findings

**M1 (load-bearing). The coarse-pointer 44px floor is dead for shell
buttons.** `mobile.css:11-16` sets `min-height/min-width:44px` under
`(pointer: coarse)` for `.sh-btn, .hud-emote__btn, .hud-death__loadout`.
`.sh-btn` occurs exactly once in the searched corpus — `mobile.css` itself;
no JS, HTML or test emits it. Real shell buttons are `.bl-btn` at
`height:var(--bl-control-h)` = `calc(40px * var(--sh-k))`
(`components.css:122`, `shell.css:47`). So on touch the shell gets no 44px
floor from the one rule written for it — a concrete CSS mechanism underneath
§1's touch-target findings that §18's focus paragraph missed.

**M2. Scrollable surfaces hide their scrollbars.** Both gentle windows set
`scrollbar-width:none` + `::-webkit-scrollbar{display:none}` (`gentle.css:131-137,346-351`);
the only cue is a 1px track. With the edge-fade mask, a cut row reads as
"clipped", not "scrollable" — the discoverability half of §1's Controls finding.

**M3. Provably-unemitted selectors exist (shortlist, §18's gap partially
fillable).** Method: class absent from all `client/src` + `client/dev`
JS/HTML **and** `tests/`, with no template-construction stem. Hits:
`.sh-btn` (M1); `.sh-count` (`brand.css:23,216`); `.sh-rp__summary`
(`report.css:156`); `.sh-xpbar--live` (`progress.css:140` — `xpBar()`'s only
callers pass `sh-pcard__bar`/`sh-chal__bar`, `progressKit.js:115,173`);
`.bl-btn--danger` (template supports it, `controls.js:20`; production
callers pass only `primary`/`ghost`); `.sh-pause__foot` (`pause.css:251` —
referenced only by tests, no production emitter found).
Warning counterweight: a naive pass flags 132 classes, most alive via
templates — `hud-touch__button--${position}` (`touchControls.js:143`),
`hud-kc__tick--${i}` (`killcam.js:90`), `sh-modal--${name}` (`frame.js:122`),
`hud-feed__row`/`hud-poplist__row` via `${className}__row` (`hud/list.js:38`),
`hud-hit__arm` via `buildArms` (`crosshair.js:19-21`). Dead-selector claims
need the stem check; §18 was right not to guess, but the shortlist above
passes it.

**M4. Cross-file duplicate selectors are few and enumerable** (17 selector
strings defined in >1 file, of which keyframe stops `from/to/0%/100%` are
noise): real cases are `.sh-root` (4 files), `.sh-card`/`.sh-tab`/`.sh-sw`
(`brand.css` + `loadout.css`), `.hud-root` (`hud.css` + `mobile.css`),
`[data-id='modes']` (3 files). 1,188 distinct classes (excluding `is-`/`has-`
state) across 45 files. Strata overlap is real but small; §18.6's rhetoric
outruns the measured overlap.

**M5 (credit §18 missed).** `content-visibility:auto` on gentle rows and the
HUD blanket reduced-motion rule are deliberate perf/a11y engineering in the
very files §18 calls unmodelled.

### Contrast evidence (computable, §18 left it blank)

Composited token pairs (WCAG ratio, computed this session): text `#eceae6`
on `--bl-color-bg` **15.9:1**; text-2 (72%) **8.5:1**; text-3 (50%) **4.63:1**
on bg, **4.54:1** on `--bl-color-tile` — passes 4.5:1 with no margin, and
text-3 is the 12px label/kicker ink (`--g-ink-3` in gentle.css); brass
`#c9a66b` on bg **8.3:1**; friend `#9fb6cc` 9.1:1; foe `#cf8f84` 7.2:1;
focus outline (white 55%) vs bg 6.2:1. No token pair fails. What remains
unprovable statically is type over the live world/veil gradients — CONTRACT
line 8244 cites per-pixel measured HUD ratios (≥4.5:1, test-pinned), which
§18 could have cited instead of deferring.

### Net assessment

Keep: the census table (modulo bytes/lines method), the hex-literal count
as a *usage* fact, the transition law credit, finding 1 reduced to 3 rules
against CONTRACT's absolute wording, and §18.6's strata existence (not its
import-list story). Retract or rewrite: §18.2, §18.3's distinct count and
mechanism, §18.5's mechanism, §18.7, §18.8, §18.9's mechanism, §18.12's
numbers, §18.13, §18.14. Add M1–M3.

*Gaps (honest): no rendering was done, so §1.1's 42-clipped count and the
mask-fade/content-visibility explanation for it are hypotheses from CSS, not
measurements; reduced-motion completeness per enumerated list and the
style-recalc cost in §18.12 remain unverified; dead-selector verdicts rest on
text absence across JS/HTML/tests including template-stem checks — a class
injected by an unsearched harness or future caller would revive an entry;
contrast over the animated world (vs token grounds computed here) needs the
§1 harness; `!important`/z-index intent was inferred from selectors, not
authors.*
