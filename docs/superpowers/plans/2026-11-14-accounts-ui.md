# Accounts and Progression (Front End) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The screens outside the 3D world stand next to Valorant, Free Fire and CoD, and the post-match screen makes the player want to start another match:
- a home with a player card and one dominant PLAY;
- a post-match reward loop: count-up, bar fill, level-up burst, unlock reveal, challenge ticks, MVP, a huge PLAY AGAIN with an auto-requeue;
- a profile, lobby cards and the sign-in / unlock flows;
- camo tints on the guns.

**Architecture:**
- **Netplay:** the server's progression arrives as `profile` / `progress` / `challenge` messages. Netplay (`client/src/game/account.js`) mirrors it behind `ctx.game` getters and turns the `UI_*` intents into socket messages or same-origin `fetch` calls.
- **The shell** stays vanilla DOM + CSS on the existing tokens. Every motion is driven by one pure, unit-tested timeline (`rewardTimeline.js`), sampled each frame, so the viewer can freeze any instant.
- **The HUD** gains a challenge toast and the peek & fire lock card.
- **Weapon models** take a camo tint.

**Tech Stack:** vanilla DOM / CSS (`shared/ui/tokens.css`, `--u` scaling), three.js r187 (camo tint through `ctx.materials.getFinish({ tint })`), Google Identity Services (script from `accounts.google.com/gsi/client`), `node:test`, `tools/shot.mjs`.

**Spec:** `docs/superpowers/specs/2026-11-14-accounts-progression-design.md`. The server half and every shared type used here are in `docs/superpowers/plans/2026-11-14-accounts-core.md`, which runs first.

## Global Constraints

### Sequencing
- This plan runs after `2026-11-14-accounts-core.md`, which runs after the aim-optics, stamina, lean and reloads plans.
- Anchor every edit by symbol name, and append to lists such as `VIEWS` (shell preview) and `SCENES` (HUD preview).
- From the lean batch (`docs/superpowers/plans/2026-11-14-lean.md`):
  - `ctx.game.canLean()` follows the per-recipient `roomState.lean` and is false outside a room.
  - `core/input` emits `EV.LEAN_LOCKED` once per locked press.
  - `client/src/ui/hud/hints.js` has the `lean-locked` row (`LEAN_UNLOCK_HREF`, `LEAN_LOCKED_MS`).
  - This plan does not redefine them.

### Data and types
- The shared types come from core Task 3 (`shared/types.js`) and are used verbatim: `ProfileView`, `ChallengeView`, `CareerStats`, `AccessView`, `ReferralView`, `AccountConfig`, `XpLine`, `MatchProgress` and `ChallengeTick`.
- `LobbyPlayer` gains `level`, `title`, `card`, `camo`, `supporter`, `guest` and `ready` (core Task 9).
- `shared/progression.js` provides `LEVEL_MAX`, `xpToNext`, `levelInfo`, `UNLOCKS`, `UNLOCK_BY_ID`, `CAMO_TINTS` and `loadoutSlotsFor`.

### CONTRACT 10.4
- UI emits `UI_*` and reads `ctx.game` getters. It never calls `ctx.net.send` or `fetch` for accounts.
- This plan adds two documented exceptions:
  - the shell mounts the third-party Google button into its own element (`googleButton.js`);
  - share buttons open `wa.me` / `x.com` in a new tab.

### Design language
- **Panels and type:** `bl-panel` glass, `kicker` labels, Barlow Condensed upper-case display type, and `sh-num` tabular numbers.
- **Colours:** amber `--bl-color-accent` for XP and level; `--bl-color-good` for done; `--bl-color-text-dim` for secondary text.
- **Tokens:** only tokens and `calc(n * var(--u))`. New colours are confined to card backgrounds and camo swatches, which are custom properties at the top of `progress.css`.
- **Class names:** prefixes `sh-` / `hud-`. State classes only in compound selectors (CONTRACT 10.3).

### Motion
- 60 fps CSS: animate `transform` and `opacity` only.
- Counters write text only when the integer changes. The bar is `transform: scaleX()`.
- Under `prefers-reduced-motion: reduce`, every sequence shows its final state at once, and the countdowns still count.

### Fit and timing
- **Fit:** every screen at **1366 × 657** and **1920 × 1080** with nothing overlapping or clipped, and no page scroll; lists inside panels may scroll. PLAY on home and PLAY AGAIN on post-match are the largest controls on their screens.
- **Timing (exact):**

| Item | Value |
|---|---|
| Post-match slam | 1900 ms, as today, skippable |
| Reward sequence | at most `SEQUENCE_MAX` = 9000 ms after it |
| Auto-requeue countdown | `REQUEUE` = 8000 ms, public rooms only |
| Server post-match | `POSTMATCH_MS` = 20000 (core Task 6), so the requeue fires before the lobby return |

### Copy
- **Fixed by the spec** (verbatim):
  - "Sign in with Google: keep your progress, unlock peek & fire for 30 days"
  - "Sign in to keep this XP"
  - "PLAY", "PLAY AGAIN"
  - "Support the game"
- **No dark patterns:** copy never says progress will be lost; a guest's progress is kept on this browser. Locked items say what unlocks them.
- **The name:** every user-facing occurrence comes from `GAME_NAME` / `GAME_NAME_PARTS` (Task 2).

### Previews and screenshots
- Every screen, panel and HUD widget gets viewer scenes: `/dev/viewer.html?asset=ui:<scene>` or `hud:<scene>`.
- Moving states are frozen with the fixture-only param `uiSeek` (ms into the sequence, or `end`).
- The controller shoots every scene at both sizes. Task 10 lists them all.

### Sounds
New UI sound ids `xp`, `levelup`, `unlock` and `complete` go into:
- `shell/sounds.js` `IDS`;
- `audio/index.js` `UI_IDS`;
- the `UI_SOUND` row of CONTRACT 8.6;
- `audio/synth/ui.js`;
- the id list in `tests/audio-synth.test.js`.

### Process
- **TDD** for every pure module, with a mutation check per task.
- **Full suite:** `npm test` is green at the end of every task.
- **CONTRACT:** changes in the same commit.
- **Commits:** with an explicit pathspec (`git commit -F <msg> -- <paths>`), because others share the index.
- **Visual check** (recipe V):
  - Set `CHROME_BIN` on this Windows machine.
  - Run `node tools/shot.mjs "<url>" .shots/uishell/<scene>-<w>.png --width=<w> --height=<h> --waitFor="window.__viewer && (window.__viewer.ready || window.__viewer.error)"`.
  - There must be no `[pageerror]` / `VIEWER ERROR`.

## Review Focus

1. **No `progress` ever arrives** (practice, a degraded store, an older server, a lost frame).
   - The post-match screen still shows the result, the MVP and PLAY AGAIN. The rewards column says nothing or "Progress is not being saved right now.", never a spinner.
   - A late `progress` plays from the start if it comes before the requeue fires.
   - Tests: Task 5 (`'timeline: no progress …'`, `'rewardsState …'`) and the `postmatch:norewards` scene.
2. **A climb over several levels with many unlocks** (a big first match, or a guest merge).
   - The sequence still ends within 9000 ms, with at most 3 bursts, at most 4 unlock cards plus "+N more", and the right final level.
   - Test: Task 5 (`'timeline: 5 levels and 6 unlocks …'`).
3. **Impatience.**
   - A click or key during the count-up jumps to the final state exactly once, with no double sounds.
   - Esc during the requeue countdown cancels it and never also leaves the room.
   - PLAY AGAIN pressed twice sends one `playAgain`.
   - Tests: Task 5 (`'timeline: seek to end …'`, and `'requeue: press twice sends once; cancel while counting …'`).
4. **Pressing lean again and again while locked, mid-fight.**
   - The lock card shows once per press and never opens a panel, takes the pointer lock or blocks input.
   - It says the shortest truthful way to unlock.
   - Test: Task 7 (`'lean lock card: …'` in `tests/hud-widgets.test.js`).
5. **A first-time guest on a 1366 × 657 laptop.**
   - No callsign yet, so PLAY uses a generated `Operator-NNNN`: one click into a match.
   - The banner, the challenges and a 16-character callsign never overlap PLAY.
   - Tests: Task 3 (`'defaultCallsign …'`) and Task 4's `menu:guest` scene at 1366 × 657.

---

### Task 1: The account mirror in netplay (guest token, profile, intents, getters)

**Files:**
- Create: `client/src/net/identity.js`, `client/src/game/account.js`
- Modify:
  - `client/src/net/index.js` (`createNet` option `storage`; `onopen` hello `guest`; `deliver` saves `welcome.guestToken`)
  - `client/src/game/index.js` (create the account controller; route its messages; new getters)
  - `client/src/core/params.js` (`devlogin`)
  - `shared/events.js` (the EV entries below)
  - `shared/types.js` (`Params.devlogin`)
- Modify: `docs/CONTRACT.md` 8.2, 8.6, 9.2 (hello and the guest token), 9.3 (getters), 11.1 (`devlogin`) and 10.4 (the exceptions)
- Test: `tests/netplay-account.test.js`, `tests/netplay-net.test.js`, `tests/core-params.test.js`

**Interfaces:**
- Consumes (core):
  - `welcome.accounts: AccountConfig` and `welcome.guestToken?`;
  - `S2C.PROFILE { profile }`, `S2C.PROGRESS { progress }`, `S2C.CHALLENGE { tick }`;
  - `C2S.EQUIP { kind, id }`, `C2S.SAVE_LOADOUT { slot, loadout }`, `C2S.SET_READY { ready }`, `C2S.PLAY_AGAIN { name, loadout }`;
  - the routes `POST /api/auth/google { credential, guest }` → `{ profile, merged }` or `{ error }`, `POST /api/auth/dev { name, guest }`, `POST /api/auth/logout`, `POST /api/ads/start` → `{ sessionId, minMs }`, and `POST /api/ads/complete { sessionId }`.
- `identity.js`: `GUEST_KEY = 'bl.guest'` and `createGuestStore(storage): { get(): string | null, set(token: string): void }`.
  - It always keeps an in-memory copy and also writes to storage.
  - A storage that is missing or throws is ignored, so a blocked-storage browser still holds its minted token for the whole page session (sign-in rebinding needs it).
- **Net:**
  - `hello` = `{ v, build, guest }` when the store has a token.
  - On `welcome` with `guestToken`, `set` it before `NET_STATUS open` is emitted.
  - `ctx.net.getGuestToken(): string | null` is netplay-private, like `serverTimeAt`.
  - `profile` / `progress` / `challenge` are queued for `game`, like every other message.
- **New `EV` entries** (`shared/events.js`):

| Entry | Name | Payload |
|---|---|---|
| `PROFILE` | `'account:profile'` | `{ profile: ProfileView }` |
| `MATCH_PROGRESS` | `'account:progress'` | `{ progress: MatchProgress }` |
| `CHALLENGE_TICK` | `'account:challenge'` | `{ tick: ChallengeTick }` |
| `ACCOUNT_STATUS` | `'account:status'` | `{ status: 'offline'\|'guest'\|'account'\|'signing-in', error: string }` |
| `AD_STATE` | `'account:ad'` | `{ phase: 'idle'\|'starting'\|'watching'\|'claiming', endsAt: number, error: string }` |
| `UI_SIGN_IN` | `'ui:signin'` | `{ credential }` |
| `UI_SIGN_OUT` | `'ui:signout'` | `{}` |
| `UI_WATCH_AD` | `'ui:watchad'` | `{}` |
| `UI_EQUIP` | `'ui:equip'` | `{ kind, id }` |
| `UI_SAVE_LOADOUT` | `'ui:saveloadout'` | `{ slot, loadout }` |
| `UI_SET_READY` | `'ui:setready'` | `{ ready }` |
| `UI_PLAY_AGAIN` | `'ui:playagain'` | `{ name }` |

- **`createAccount(g, { fetch = globalThis.fetch, reload = () => location.reload() })`** in `game/account.js`:
  - `wire()`, `dispose()`, and `handleMessage(msg): boolean` (true when it consumed a `profile` / `progress` / `challenge`).
  - Emitted events are **never** held back while loading.
  - **Sign-in** (`UI_SIGN_IN`): POST the credential with `ctx.net.getGuestToken()`. On an error answer it emits `ACCOUNT_STATUS { status: back to before, error }` and `NET_ERROR { code: 'SIGN_IN', message }`, with the message by `error`:

| `error` | Message |
|---|---|
| `aud` / `iss` / `signature` | "Google sign-in failed. Try again." |
| `exp` | "That sign-in expired. Try again." |
| `email` | "Use a Google account with a verified email." |
| 503 | "Sign-in is not set up on this server." |

  - **Sign-out** (`UI_SIGN_OUT`): POST logout, then `reload()`.
  - **Dev login:** after the first `NET_STATUS open`, when `params.devlogin` and `config.dev`, POST `/api/auth/dev` once.
  - **Ads** (`UI_WATCH_AD`): `start` → phase `watching` until `now + minMs` → `complete` → `idle`.
    - 401 gives the error "Sign in first."; 409 waits and retries once; 404 gives "Ad unlocks are coming soon."
  - **Socket intents:**
    - `UI_EQUIP` → `equip`;
    - `UI_SAVE_LOADOUT` → `saveLoadout`;
    - `UI_SET_READY` → `setReady`;
    - `UI_PLAY_AGAIN` → `playAgain { name, loadout: g.getLoadout() }`, after saving the callsign as `UI_QUICK_PLAY` does.
    - All of them go through `ctx.net.send`, and do nothing offline.
- **New `ctx.game` getters:**
  - `getProfile(): ProfileView | null`
  - `getProgress(): MatchProgress | null`: only the one whose `matchId` equals `getResult()?.matchId`
  - `getAccountConfig(): AccountConfig | null`
  - `getAccountStatus()`
  - `getAdState(): { phase, endsAt, error }`
- **The lean flag:** `canLean()` stays the lean batch's (from `roomState.lean`). Menus and panels show `profile.access` instead, which is valid outside a room.
- **Params:** `parseParams` gains `devlogin: sanitizeName(q.get('devlogin')) || null`.

- [ ] **Step 1: Write the failing tests.**
  - `tests/netplay-net.test.js`:
    - `'net: hello carries the stored guest token; a welcome with guestToken stores it before NET_STATUS open'`. Use a fake storage `{ getItem, setItem }`.
    - `'net: a storage that throws is ignored: the first hello has no guest, the minted token is kept in memory, the reconnect hello carries it, and getGuestToken returns it'`.
  - `tests/netplay-account.test.js` (fake `fetch` recording calls, the bus from `shared/events.js`, a fake `net.send`):
    - `'account: profile / progress / challenge messages update the getters and emit PROFILE / MATCH_PROGRESS / CHALLENGE_TICK, also while the app is loading'`.
    - `'account: getProgress only answers for the current result matchId'`.
    - `'account: UI_SIGN_IN posts {credential, guest}; a 401 {error:"exp"} emits NET_ERROR SIGN_IN "That sign-in expired. Try again." and restores the status'`.
    - `'account: devlogin posts once after the first open, never when config.dev is false'`.
    - `'account: UI_WATCH_AD goes starting → watching (endsAt = now + minMs) → claiming → idle; a 404 says ad unlocks are coming soon'`.
    - `'account: UI_EQUIP / UI_SAVE_LOADOUT / UI_SET_READY / UI_PLAY_AGAIN send equip / saveLoadout / setReady / playAgain (playAgain with the saved loadout)'`.
    - `'account: a guest token minted while storage is blocked is what UI_SIGN_IN posts'`.
  - `tests/core-params.test.js`: `devlogin=Ann` gives `'Ann'`; `devlogin=<x>` gives the cleaned name or null.
- [ ] **Step 2: Run them and confirm they fail.**
  - Run: `node --test tests/netplay-net.test.js tests/netplay-account.test.js tests/core-params.test.js`
  - Expected: FAIL.
- [ ] **Step 3: Implement it.**
- [ ] **Step 4: Run the tests and `npm test`.** Mutation check: hold `PROFILE` back while loading, and watch the first account test fail.
- [ ] **Step 5: Commit.** Message: `Netplay account mirror: guest token in hello, profile / progress / challenge getters, sign-in, dev login, ads and play-again intents`.

### Task 2: The game's name from one constant

**Files:**
- Modify:
  - `shared/constants.js` (`GAME_NAME_PARTS`; `GAME_NAME` derived)
  - `client/index.html` (title, `og:*`, ld+json name, boot splash, noscript)
  - `client/public/site.webmanifest`
  - `server/static.js` (name tokens, for the page and the manifest)
  - `vite.config.js` (the dev plugin replaces the same tokens)
  - `client/src/ui/shell/screenMenu.js` (`wordmark`)
- Modify: `docs/CONTRACT.md` 6.1 (tokens) and 9.12 (the wordmark from the constant)
- Test: `tests/server-seo.test.js`, new `tests/uishell-name.test.js`

**Interfaces:**
- `GAME_NAME_PARTS = Object.freeze(['BREACH', 'LINE'])`. The wordmark's two halves; the second is the accent half. `GAME_NAME = GAME_NAME_PARTS.join('')`.
- **Tokens:** `GAME_NAME_TOKEN = '__GAME_NAME__'`, `GAME_NAME_HEAD_TOKEN = '__GAME_NAME_HEAD__'`, `GAME_NAME_TAIL_TOKEN = '__GAME_NAME_TAIL__'`, exported from `server/static.js`.
  - The server fills them per request beside `__SITE_ORIGIN__`: in `index.html`, and in `site.webmanifest`, which is served like the page (rendered, `no-cache`, ETag).
  - The build keeps them; the vite dev plugin fills them in dev.
- **Copy:** the meta description "No download, no account" becomes "No download; sign-in optional".

- [ ] **Step 1: Write the failing tests.**
  - `tests/uishell-name.test.js`:
    - `'name: no user-facing literal of the game name'`. In `client/index.html`, `client/public/site.webmanifest` and every `client/src/**/*.js` outside `dev/` folders, the string `BREACHLINE` and the pair `BREACH`/`LINE` appear only in comment lines.
    - `'name: wordmark parts join to GAME_NAME'`.
  - `tests/server-seo.test.js`:
    - the served page has no `__GAME_NAME` token left;
    - `og:site_name === GAME_NAME`;
    - the manifest's `name === GAME_NAME`;
    - with a test-only `GAME_NAME_PARTS` override (pass `gameName` to `createStaticHandler`) the title changes.
- [ ] **Step 2: Run them and confirm they fail.**
  - Run: `node --test tests/uishell-name.test.js tests/server-seo.test.js`
  - Expected: FAIL.
- [ ] **Step 3: Implement it.**
  - `createStaticHandler(distDir, { gameName = GAME_NAME_PARTS })`.
  - The splash keeps its `<span>` on the tail half: `__GAME_NAME_HEAD__<span>__GAME_NAME_TAIL__</span>`.
- [ ] **Step 4: Run the tests and `npm test`.** Mutation check: leave one literal in `index.html`, and watch the name test fail.
- [ ] **Step 5: Commit.** Message: `The game's name comes from GAME_NAME_PARTS: page, manifest, splash and wordmark filled from one constant`.

### Task 3: The progression kit: badge, XP bar, player card, challenge card, flame, sounds

**Files:**
- Create: `client/src/ui/shell/progressKit.js`, `client/src/ui/shell/progress.css`, `client/src/ui/shell/googleButton.js`
- Modify:
  - `client/src/ui/shell/model.js` (the pure helpers below)
  - `client/src/ui/shell/dom.js` (`ICONS`: `flame`, `lock`, `check`, `gift`, `coffee`, `play`, `share`)
  - `client/src/ui/shell/dev/fixtures.js` (profile, progress and config fixtures; account getters; card fields on room players)
  - `client/src/ui/shell/preview.js` (`VIEWS['kit']`)
  - `client/src/ui/shell/sounds.js` (`IDS`)
  - `client/src/audio/index.js` (`UI_IDS`)
  - `client/src/audio/synth/ui.js` (four recipes)
- Modify: `docs/CONTRACT.md` 8.6 (`UI_SOUND` ids)
- Test: `tests/uishell-model.test.js`, `tests/audio-synth.test.js`

**Interfaces:**
- Consumes (Task 1): `ctx.game.getProfile`, `getAccountConfig`, `getAccountStatus` and the `EV` entries.
- **`model.js` helpers:**
  - `badgeTier(level): number`: 0 for levels 1–9, 1 for 10–19 … 10 at 100
  - `formatXp(n): string`: `1200` → `'1,200'`
  - `timeLeftLabel(ms): string`: `'2d 4h'` at ≥ 1 day, `'5h 12m'` at ≥ 1 h, `'12m'` above 0, `'now'` at 0 or less
  - `accessLine(access: AccessView, nowMs): { tone: 'good'|'warn'|'locked', text }`, with these exact texts:

| Case | Text |
|---|---|
| Account, lean, ≥ 2 days left | "Peek & fire: 23 days left" |
| Account, 1 day or less left | "Peek & fire: ends today" |
| Guest, matches left | "Peek & fire: 2 guest matches left" |
| Locked | "Peek & fire locked" |

  - `shareLinks(url, text): { whatsapp, x }` = `https://wa.me/?text=<enc(text + ' ' + url)>` and `https://x.com/intent/post?text=<enc(text)>&url=<enc(url)>`
  - `defaultCallsign(random = Math.random): string` = `'Operator-' + 4 digits`
  - `careerRows(stats: CareerStats): Array<[label, value]>`, in this order:
    - Matches;
    - Wins with a win % (`'12 (40%)'`);
    - K/D (`kdRatio`);
    - Accuracy (`'31.4%'`, `'—'` with no shots);
    - Headshots (% of kills);
    - Favourite weapon (`WEAPONS[id].name`, `'—'`).
  - `unlockState(id, profile): 'owned'|'equipped'|'held'|'locked'`. `held` = a guest whose level reaches it.
- **`progressKit.js`** (every builder returns `{ el, update(...) }` and writes the DOM only on change):
  - `levelBadge()` with `update(level)`: a hexagon frame by `badgeTier` and the level number
  - `xpBar()` with `update(into, need)` and `setFraction(f)`
  - `playerCard({ compact })` with `update({ name, level, into, need, title, card, supporter, guest, streakDays })`:
    - an avatar initial on the card background, the callsign, the badge, the title and the XP bar;
    - a Supporter mark;
    - the flame when `streakDays ≥ 2`.
  - `challengeCard()` with `update(view: ChallengeView, nowMs)`: label, `progress / target`, a bar, the XP, `timeLeftLabel(endsAt − now)`, and `is-done` with a check
  - `streakFlame()` with `update(days, bonusXp)`
  - `unlockTile()` with `update(unlock, state)`: the camo swatch / card thumbnail / title text / badge / slot icon, plus "Level N", "Sign in to keep" or "Equipped"
  - The card backgrounds are `.sh-card--<cardId>` classes in `progress.css`. They are gradients and repeating patterns from the custom properties at its top.
- **`googleButton.js`:** `mountGoogleButton(el, { clientId, onCredential, width }): () => void`.
  - `clientId === ''` renders "Sign-in is not set up on this server".
  - Otherwise it loads `https://accounts.google.com/gsi/client` once (`async` script, 6 s timeout), then calls `google.accounts.id.initialize({ client_id, callback: (r) => onCredential(r.credential), ux_mode: 'popup', auto_select: false })` and `renderButton(el, { theme: 'filled_black', size: 'large', text: 'signin_with', shape: 'rectangular', width })`.
  - A load failure renders "Google sign-in could not load. Allow accounts.google.com and reload."
  - `clientId` ending in `.preview` (fixtures only) renders a static look-alike.
- **Fixtures** (`dev/fixtures.js`):
  - `makeProfile(opts): ProfileView` and `makeProgress(opts): MatchProgress`. Both are built with the real `levelInfo` / `UNLOCKS`.
  - `createFixture` options `profile`, `progress` and `config`.
  - The fixture game answers the Task 1 getters.
  - Room players carry the card fields.
- **Sounds:** `xp` (a short soft tick), `levelup` (a rising two-note chime, ≤ 0.9 s), `unlock` (a bright shimmer, ≤ 0.7 s), `complete` (a confirm chirp, ≤ 0.4 s).
- **Viewer scene `ui:kit`:** every kit component on one sheet:
  - badges at levels 1, 9, 10, 37 and 100;
  - three player cards (guest level 2, account level 14 with the dusk card, a supporter at level 62);
  - challenge cards at 0, 60% and done;
  - the flame at day 2 and day 9;
  - unlock tiles in all four states.

- [ ] **Step 1: Write the failing tests** in `tests/uishell-model.test.js`:
  - `'badgeTier: 1→0, 9→0, 10→1, 99→9, 100→10'`.
  - `'timeLeftLabel: 2d 4h, 5h 12m, 12m, now'`.
  - `'accessLine: 23 days, ends today, 2 guest matches left, locked'`, using the exact texts above.
  - `'shareLinks: encodes text and url for wa.me and x.com'`.
  - `'defaultCallsign: Operator-NNNN, always sanitizeName-valid and ≤ NAME_MAX'` (Review Focus 5).
  - `'careerRows: zero shots shows a dash; win % and accuracy one decimal'`.
  - `'unlockState: a level-6 guest holds sand (held), a level-6 account owns it, equipped wins, level 7 items are locked'`.
  - In `tests/audio-synth.test.js`, add the four ids to the catalogue list.
- [ ] **Step 2: Run them and confirm they fail.**
  - Run: `node --test tests/uishell-model.test.js tests/audio-synth.test.js`
  - Expected: FAIL.
- [ ] **Step 3: Implement the helpers, the kit, the CSS, the Google button, the fixtures, the sounds and `ui:kit`.**
  - Reduced motion: the bar and flame transitions are none.
- [ ] **Step 4: Run the tests, `npm test`, and the visual check.** Shoot `ui:kit` at 1366 × 657 and 1920 × 1080. Check:
  - badges are legible at both sizes;
  - card backgrounds keep the name readable;
  - nothing is clipped.
- [ ] **Step 5: Commit.** Message: `Progression kit: level badge, XP bar, player card, challenge card, streak flame, unlock tiles, Google button mount; four UI sounds`.

### Task 4: Home

**Files:**
- Modify: `client/src/ui/shell/screenMenu.js` (layout and content), `client/src/ui/shell/menu.css`, `client/src/ui/shell/model.js` (`homeView`), `client/src/ui/shell/preview.js` (`VIEWS`)
- Modify: `docs/CONTRACT.md` 9.12 (the `menu` row)
- Test: `tests/uishell-model.test.js`

**Interfaces:**
- Consumes:
  - Task 3: `playerCard`, `challengeCard`, `streakFlame`, `mountGoogleButton`, `defaultCallsign`, `accessLine`.
  - Task 1: `ctx.game.getProfile`, `getAccountConfig`, `EV.PROFILE`, `UI_SIGN_IN`.
- **Layout.** The cinematic drone backdrop, its veil and key art, the place card, the status line and the version all stay.
  - **Top bar:**
    - the wordmark;
    - tabs Profile (opens `profile`, Task 6), Loadout, Settings and Controls;
    - the player card (the callsign field stays editable inside it; clicking the card body opens `profile`).
  - **Left, bottom:** one dominant **PLAY** (`sh-action--hero`, Quick Play; the largest control on the screen).
    - Under it the secondary row: **Private room** (create), **Join code** (field + Join), **Practice** (`practiceUrl`).
  - **Right column, bottom up:**
    - the challenges strip: three daily `challengeCard`s and "Resets in 5h 12m";
    - for guests, the sign-in banner: the spec's exact line plus the Google button, with `onCredential` → `UI_SIGN_IN`;
    - the "Support the game" card: "Keep the servers running. Supporters get a badge and 30 days of peek & fire.", linking to `config.support` in a new tab, hidden when `''`.
  - Below 760 px of height, the strip collapses to one row of three compact cards and the support card hides first.
- **Two clicks:** with no valid callsign, PLAY emits `UI_SET_SETTING { key: 'callsign', value: defaultCallsign() }` and plays. Private room and Join still mark the field.
- **`homeView({ profile, config, status, callsign }): { strip: boolean, banner: 'signin'|'unset'|null, support: boolean, needsName: boolean }`** in `model.js` decides what shows:
  - `strip` = a profile with daily challenges;
  - `banner` is null for an account or without a config (offline, connecting), `'unset'` when `config.google === ''`, else `'signin'`;
  - `support` = `!!config?.support`;
  - `needsName` = `!sanitizeName(callsign)`.
- **Without a profile** (offline, connecting), the card shows the callsign only.
- **Preview scenes** (`VIEWS`):

| Scene | State |
|---|---|
| `menu` | account level 14, two of three challenges in progress, streak 4 |
| `menu:guest` | new guest, level 1, empty callsign, banner |
| `menu:returning` | guest level 4, streak 2, one challenge done |
| `menu:account` | level 62, supporter, all three done |
| `menu:nosignin` | `config.google ''` |
| `menu:new`, `menu:connecting`, `menu:invalid` | kept |

- [ ] **Step 1: Write the failing test** `'homeView: a guest with google set gets the signin banner; google "" gives unset; an account and an offline page get none; no profile means no strip; support follows config.support; an empty callsign needs a name'` in `tests/uishell-model.test.js`.
- [ ] **Step 2: Run it and confirm it fails.**
  - Run: `node --test tests/uishell-model.test.js`
  - Expected: FAIL (`homeView` is not exported).
- [ ] **Step 3: Implement `homeView`, then build the layout and wire the data through it.**
- [ ] **Step 4: Run the tests and `npm test`.** Mutation check: show the banner to accounts, and watch the test fail.
- [ ] **Step 5: Visual check.** Shoot every `menu*` scene at both sizes. Check:
  - PLAY is the largest control;
  - nothing overlaps at 1366 × 657, `menu:guest` included (Review Focus 5);
  - the backdrop stays visible in the middle third;
  - the focus ring shows with `&focus=.sh-action--hero`.
- [ ] **Step 6: Commit.** Message: `Home: player card, one dominant PLAY, private / join / practice, daily challenges, guest sign-in banner, streak flame, support card`.

### Task 5: The post-match loop

**Files:**
- Create: `client/src/ui/shell/rewardTimeline.js`
- Modify: `client/src/ui/shell/screenPostmatch.js`, `client/src/ui/shell/postmatch.css`, `client/src/ui/shell/preview.js` (`VIEWS`), `client/src/ui/shell/dev/fixtures.js` (`uiSeek` param, progress per scene)
- Modify: `docs/CONTRACT.md` 9.12 (the `postmatch` row)
- Test: `tests/uishell-rewards.test.js`

**Interfaces:**
- Consumes:
  - Task 1: `ctx.game.getProgress`, `getProfile`, `EV.MATCH_PROGRESS`, `UI_PLAY_AGAIN`.
  - Task 3: the kit and the sounds.
  - Core: `LobbyPlayer` card fields for the MVP (`ctx.game.getPlayer(mvpId)`).
- **`rewardTimeline.js`:**
  - `TIMING = Object.freeze({ LINE_GAP: 380, LINE_COUNT: 320, TOTAL_GAP: 200, BAR: 1100, BURST: 900, UNLOCK: 700, CHALLENGE_GAP: 250, CHALLENGE: 450, MAX_BURSTS: 3, MAX_UNLOCK_CARDS: 4, SEQUENCE_MAX: 9000, REQUEUE: 8000 })`
  - `buildTimeline(progress: MatchProgress | null): Timeline`, with `Timeline = { steps: Step[], total: number, scale: number }` and `Step = { kind: 'line'|'bar'|'burst'|'unlock'|'challenge', index, at, dur, sound: 'xp'|'levelup'|'unlock'|'complete'|'' }`.
    - The order is: lines; then the bar, with one burst per crossed level (at most `MAX_BURSTS`); then unlock cards (at most `MAX_UNLOCK_CARDS`); then challenges.
    - When the natural total exceeds `SEQUENCE_MAX`, every `at` and `dur` is scaled by `SEQUENCE_MAX / natural`.
  - `sampleTimeline(tl, progress, t): RewardsView`, where `RewardsView = { lines: Array<{ shown: boolean, value: number }>, total: number, level: number, fraction: number, bursts: number, unlocks: number, more: number, challenges: Array<{ value: number, done: boolean }>, finished: boolean }`. Counts use easeOutCubic.
  - `soundsBetween(tl, t0, t1): string[]`: the sounds of the steps starting in `(t0, t1]`.
  - `rewardsState(progress, profile, msSinceShow): 'pending'|'play'|'none'|'degraded'`. It is `'pending'` until 3000 ms with nothing, then `'none'` (or `'degraded'` when `profile.degraded`).
  - `createRequeue({ auto: boolean })`: the PLAY AGAIN state machine. It is pure; the screen calls it and emits `UI_PLAY_AGAIN` when told to.
    - The returned object is `{ state: 'idle'|'counting'|'cancelled'|'sent', start(now), cancel(): boolean, press(now): boolean, tick(now): boolean, left(now): number }`.
    - `start` begins counting only when `auto` and still `idle`.
    - `cancel` returns true (consumed) only while `counting`; it goes to `cancelled`.
    - `press` returns true (send) only from `idle`, `counting` or `cancelled`; it goes to `sent`.
    - `tick` returns true (send) once, when counting reaches `REQUEUE`.
    - `left` is the ms left, clamped at 0.
- **The screen:**
  - **Kept:** the slam (1900 ms) and the header.
  - **Body:** the left column holds the MVP card (the MVP's player card + stats) and "Your match". The right column holds the **rewards panel**:
    - XP lines (label, ×count, +XP);
    - the total;
    - the level badge and XP bar with bursts (`.sh-burst`: a ring that scales 0.6 → 1.8 while it fades, and the badge pops to the new level);
    - the unlock reveal row (`unlockTile`s that flip in on `rotateY`);
    - challenge rows ticking to their new value, with a check when done;
    - for guests, "Sign in to keep this XP" plus the Google button and "+N challenge XP is waiting" when `heldXp > 0`.
  - The scoreboard moves behind a "Scoreboard" toggle under the rewards.
  - **Foot:**
    - **PLAY AGAIN** (`sh-post__again`): the largest control, display type, its height `calc(88 * var(--u))`;
    - Leave room;
    - a small "Lobby in N".
  - **PLAY AGAIN rules** (the server rule of core Task 9: in a public room any player's `playAgain` starts the next match for the whole room, so a Quick Play room stays together):
    - In a public room it shows a countdown bar inside the button plus "Cancel" (`createRequeue({ auto: true })`). At 0 it emits `UI_PLAY_AGAIN` once.
    - The countdown starts when the sequence finishes or is skipped, which is after the slam. With no rewards it starts when `rewardsState` leaves `'pending'`.
    - Worst case it fires at 1.9 + 9 + 8 = 18.9 s, inside the 20 s post-match.
    - In a private room a non-host sees **READY**, then "Ready, waiting for the host". The host sees PLAY AGAIN with no countdown.
    - A press goes through `requeue.press`, so a second press sends nothing.
  - **Skips:** a click or key during the sequence jumps to `finished`. Esc during the countdown cancels it: the screen's `onEscape` returns `requeue.cancel()`, so it is consumed then and does nothing otherwise.
- **Preview scenes** (each with `uiSeek` = `end` unless stated):

| Scene | State |
|---|---|
| `postmatch` | account victory, 2 levels gained, 2 unlocks, 2 challenges done |
| `postmatch:mid` | the same at `uiSeek=1500` |
| `postmatch:burst` | at the first burst |
| `postmatch:defeat`, `postmatch:draw`, `postmatch:ffa` | kept, with progress |
| `postmatch:guest` | held XP, the sign-in prompt |
| `postmatch:requeue` | finished, countdown at 5 s |
| `postmatch:private` | non-host READY |
| `postmatch:norewards` | no progress |
| `postmatch:big` | 5 levels, 6 unlocks |

- [ ] **Step 1: Write the failing tests** in `tests/uishell-rewards.test.js`, with `makeProgress` from the fixtures:
  - `'timeline: lines start LINE_GAP apart and count to their xp; the total ends at xpAfter − xpBefore'`.
  - `'timeline: a two-level climb gives two bursts and lands at levelInfo(xpAfter) with its fraction'`.
  - `'timeline: 5 levels and 6 unlocks fit in SEQUENCE_MAX, with 3 bursts, 4 unlock cards and more = 2'` (Review Focus 2).
  - `'timeline: sample at 0 shows nothing; at total it is finished and equals the final state'`.
  - `'timeline: seek to end then sample again plays no sound twice (soundsBetween over the jump is empty)'` (Review Focus 3).
  - `'timeline: no progress → empty steps, finished at once, no rewards'`; `'rewardsState: pending until 3000 ms, then none, or degraded'` (Review Focus 1).
  - `'requeue: counts REQUEUE down to 0, tick sends exactly once, left stays 0'`.
  - `'requeue: press twice sends once; cancel while counting is consumed and nothing is sent at 0; cancel when idle or sent is not consumed; press after cancel sends; auto false never counts'` (Review Focus 3).
- [ ] **Step 2: Run them and confirm they fail.**
  - Run: `node --test tests/uishell-rewards.test.js`
  - Expected: FAIL.
- [ ] **Step 3: Implement `rewardTimeline.js`, then the screen and its CSS.**
  - The screen samples the timeline in `update()` and writes only what changed. It plays `soundsBetween(last, now)` through `shell.sound`.
  - Reduced motion: sample at `total` on show, and no burst or flip keyframes.
- [ ] **Step 4: Run the tests and `npm test`.** Mutation check: drop the scale-down, and watch the `SEQUENCE_MAX` test fail.
- [ ] **Step 5: Visual check.** Shoot every `postmatch*` scene at both sizes. Check:
  - PLAY AGAIN is the largest control;
  - the rewards panel and the MVP never overlap;
  - the burst ring stays inside the panel;
  - `postmatch:norewards` looks complete, not empty.
- [ ] **Step 6: Commit.** Message: `Post-match loop: XP lines count up, bar fill with level-up bursts, unlock reveal, challenge ticks, MVP card, huge PLAY AGAIN with an 8 s auto-requeue`.

### Task 6: Profile

**Files:**
- Create: `client/src/ui/shell/panelProfile.js`, `client/src/ui/shell/accessRoutes.js`, `client/src/ui/shell/profile.css`
- Modify: `client/src/ui/shell/index.js` (`PANEL_FACTORIES.profile`, `PANEL_STATES.profile = ['menu', 'lobby', 'postmatch']`), `client/src/ui/shell/model.js` (`routeRows`, `inviteView`), `client/src/ui/shell/preview.js`
- Modify: `docs/CONTRACT.md` 9.12 (`openPanel` names, the `profile` panel)
- Test: `tests/uishell-model.test.js`

**Interfaces:**
- Consumes:
  - Task 1: the getters, `UI_EQUIP`, `UI_WATCH_AD`, `UI_SIGN_OUT`, `EV.AD_STATE`.
  - Task 3: `careerRows`, `unlockState`, `accessLine`, `shareLinks`, the kit.
  - `inviteTarget` (`model.js`) for the link origin.
- **`model.js` helpers:**
  - `routeRows(profile, config, adState): Array<{ id: 'signin'|'invite'|'ads'|'support'|'pass', title, detail, state: 'action'|'busy'|'disabled'|'hidden', progress: [number, number] | null }>`
    - **Guest:**
      - `signin` is an action;
      - `invite` is disabled with "Sign in to get your invite link";
      - `ads` is disabled with "Sign in first";
      - `support` is an action, or hidden when `''`;
      - `pass` is disabled with "Coming soon".
    - **Account:**
      - `signin` is hidden;
      - `invite` is an action with progress `[block − toNext, block]`;
      - `ads` is an action with `[watched, needed]`; it is `busy` while `adState.phase !== 'idle'`, and disabled with "Coming soon" when `!config.ads`.
  - `inviteView(referral, origin): { url, text, pending: string[] } | null`:
    - `url` = origin + `referral.path`;
    - `text` = `Play ${GAME_NAME} with me: free in the browser`;
    - `pending` lines read like "Ann: 2 of 3 matches together";
    - it is null without a referral.
- **`accessRoutes.js`:** `createAccessRoutes(ctx, shell): { el, update(profile, config, adState, nowMs) }`. It renders `routeRows`, and Task 7's unlock panel reuses it.
  - It shows the `accessLine` status, then the routes in this order:
    1. **Sign in with Google**, guests only: "30 days of peek & fire, free".
    2. **Invite friends**: "+30 days for every 3 friends who play 3 matches with you", with the progress `qualified mod block`/`block` and the `toNext` text.
    3. **Watch ads**: "Watch 5 ads: +30 days", with the progress `watched/needed`. The button emits `UI_WATCH_AD`; it is disabled with "Coming soon" when `!config.ads`.
    4. **Support the game**: "+30 days and a Supporter badge", linking to `config.support`, hidden when `''`.
    5. **Battle pass**: "Coming soon", disabled.
  - While `AD_STATE` is `watching`, a "Simulated ad (dev) · N s" overlay covers the ads row.
- **The panel** (`dialog` from `frame.js`, the player card at the top, `tabs`):
  - **Career:** `careerRows`, and this week's two weekly challenge cards.
  - **Unlocks:** grids by kind of `unlockTile`s. An owned tile click emits `UI_EQUIP`.
  - **Peek & fire:** `accessRoutes`.
  - **Invite:** the link (`target.origin + referral.path`), Copy, WhatsApp, X ("Play {GAME_NAME} with me: free in the browser"), and the pending friends with "2 of 3 matches together". Guests see "Sign in to get your invite link".
  - **Foot:** Sign out (accounts only), which emits `UI_SIGN_OUT`.
- **Preview scenes:** `profile` (account level 37, Career), `profile:unlocks`, `profile:access` (locked account, ads available, 2 of 3 friends), `profile:ad` (watching), `profile:invite`, `profile:guest`.

- [ ] **Step 1: Write the failing tests** in `tests/uishell-model.test.js`:
  - `'routeRows: a guest gets signin action, invite and ads disabled, pass coming soon; an account with ads off gets ads disabled "Coming soon"; watching makes ads busy; support "" is hidden; invite progress is [block − toNext, block]'`.
  - `'inviteView: url is origin + path, the text names GAME_NAME, pending lines read "Ann: 2 of 3 matches together", null without a referral'`.
- [ ] **Step 2: Run them and confirm they fail.**
  - Run: `node --test tests/uishell-model.test.js`
  - Expected: FAIL.
- [ ] **Step 3: Implement the helpers, `accessRoutes.js` and the panel.**
- [ ] **Step 4: Run the tests and `npm test`.** Mutation check: leave `signin` visible for accounts, and watch the routes test fail.
- [ ] **Step 5: Visual check.** Shoot every `profile*` scene at both sizes. Check:
  - tabs are keyboard reachable;
  - camo swatches show their tint;
  - long names ellipsize;
  - the copy button gives the "Link copied" feedback, as the lobby's does.
- [ ] **Step 6: Commit.** Message: `Profile: career stats and weekly challenges, unlocks you can equip, peek & fire status with every unlock route, referral link with WhatsApp / X / copy`.

### Task 7: Sign-in and unlock UI, the HUD challenge toast and the lean lock card

**Files:**
- Create: `client/src/ui/shell/panelSignin.js`, `client/src/ui/shell/panelUnlock.js`
- Create: `client/src/ui/hud/progressToast.js`
- Modify:
  - `client/src/ui/shell/index.js` (`signin` in `['menu','lobby','postmatch']`; `unlock` in `['menu','lobby','postmatch','preround','live']`)
  - `client/src/ui/shell/panelPause.js` ("Unlock peek & fire" when `!ctx.game.canLean()`)
  - `client/src/ui/hud/hints.js` (the lean batch's `lean-locked` row: the real copy)
  - `client/src/ui/hud/index.js` (mount the toast)
  - `client/src/ui/hud/hudStatus.css`
  - `client/src/ui/hud/preview.js` (`SCENES`)
  - `client/src/ui/shell/preview.js`
- Modify: `docs/CONTRACT.md` 9.12 (panels) and 9.13 (the two HUD widgets)
- Test: `tests/hud-widgets.test.js`

**Interfaces:**
- Consumes:
  - Task 1: `canLean`, `getProfile`, `getAccountConfig`, `getAccountStatus`, `EV.CHALLENGE_TICK`, `EV.ACCOUNT_STATUS`.
  - The lean batch: `EV.LEAN_LOCKED` and the `lean-locked` hint row.
  - Task 6: `createAccessRoutes`.
- **The `signin` panel:**
  - Headline "Sign in with Google".
  - Four benefit rows:
    - "Keep your level, XP and stats on any device";
    - "Peek & fire for 30 days";
    - "Daily and weekly challenges count";
    - "Your own invite link".
  - The Google button, and a status line ("Signing in…", or the `ACCOUNT_STATUS` error).
  - It closes on `PROFILE` with `kind === 'account'` and toasts "Signed in as {name}. Your progress is saved."
- **The `unlock` panel:** "Peek & fire is locked" plus `createAccessRoutes`.
- **The HUD challenge toast** (`createProgressToast(parent)`):
  - On `CHALLENGE_TICK` it shows "{label}  {progress}/{target}" with a thin bar, top-right under the minimap, for 2400 ms.
  - A tick for the same id replaces it in place; others queue, one visible at a time.
  - `done` reads "Challenge complete" and plays the `complete` sound.
  - It is hidden while the scoreboard is held. It writes nothing in a steady state.
- **The lean lock card:** the lean batch's `lean-locked` hint row, given its real copy. It still fires on `EV.LEAN_LOCKED`, once per press.
  - It keeps "Peek & fire is locked".
  - The placeholder link `a.hud-hint__link` / `LEAN_UNLOCK_HREF` becomes a plain line (`span.hud-hint__sub`), because a link cannot be clicked under pointer lock:
    - guest (`ctx.game.getProfile()?.kind !== 'account'`): "Sign in with Google for 30 days free";
    - account: "Unlock it from the pause menu: invite friends, watch ads or support the game".
  - `LEAN_UNLOCK_HREF` is deleted, and `LEAN_LOCKED_MS` goes from 2000 to 3500 so the second line can be read.
  - It never emits `UI_OPEN_PANEL` and never touches the pointer lock.
- **Preview scenes:**
  - HUD: `progress`, `progress:done`, `hints:leanlocked` (account; it exists, re-pin it), `hints:leanlocked:guest`.
  - Shell: `signin`, `signin:unset` (no client id), `signin:busy`, `unlock`, `unlock:guest`, `pause:locked`.

- [ ] **Step 1: Write the failing tests** in `tests/hud-widgets.test.js`, with the existing harness:
  - `'progress toast: a tick shows label and 4/10 with the bar at 0.4; a second tick of the same id updates in place; a different id waits; done says Challenge complete; 2400 ms later it hides; steady state writes nothing'`.
  - `'lean lock card: LEAN_LOCKED shows "Peek & fire is locked" with the guest line (no link element); an account profile shows the pause-menu line; a second event re-arms LEAN_LOCKED_MS (3500); no UI_OPEN_PANEL and no UI_REQUEST_POINTER_LOCK is emitted'` (Review Focus 4).
    - This replaces the lean batch's `'hints: a locked lean press shows … with its link …'` test.
- [ ] **Step 2: Run them and confirm they fail.**
  - Run: `node --test tests/hud-widgets.test.js`
  - Expected: FAIL.
- [ ] **Step 3: Implement the two panels, the toast, the hint copy, the pause row and the scenes.**
- [ ] **Step 4: Run the tests and `npm test`.** Mutation check: let the hint row emit `UI_OPEN_PANEL { panel: 'unlock' }`, and watch the test fail.
- [ ] **Step 5: Visual check.** Shoot the HUD scenes at both sizes (they must not cover the crosshair or the minimap), then the shell scenes.
- [ ] **Step 6: Commit.** Message: `Sign-in and unlock panels, pause menu unlock row, HUD challenge toast and the peek & fire lock card`.

### Task 8: Lobby cards, ready, loadout slots and the camo picker

**Files:**
- Modify:
  - `client/src/ui/shell/lobbyRoster.js` (rows become player cards)
  - `client/src/ui/shell/lobbyRoster.css`
  - `client/src/ui/shell/screenLobby.js` (READY for non-hosts; "N of M ready" for the host; the camo in the kit block)
  - `client/src/ui/shell/panelLoadout.js` (slot tabs, camo row)
  - `client/src/ui/shell/loadout.css`
  - `client/src/ui/shell/model.js` (`readySummary`, `slotStates`)
  - `client/src/ui/shell/preview.js`
- Modify: `docs/CONTRACT.md` 9.12 (the lobby and loadout rows)
- Test: `tests/uishell-model.test.js`

**Interfaces:**
- Consumes:
  - Core: `LobbyPlayer.{ level, title, card, camo, supporter, guest, ready }`.
  - Task 1: `UI_SET_READY`, `UI_EQUIP`, `UI_SAVE_LOADOUT`, `getProfile`.
  - Task 3: `levelBadge`, `.sh-card--*`, `unlockState`, `CAMO_TINTS`, `loadoutSlotsFor`.
- **Roster row:**
  - a card-background strip at the left edge (`.sh-card--<card>`);
  - the `levelBadge` (humans only);
  - the name and the title (dim);
  - the Supporter mark;
  - a ready check (`.sh-roster__ready.is-ready`);
  - the kit label, the ping and the kick button, as today.
  - The rebuild signature adds `level`, `title`, `card`, `supporter` and `ready`.
- **`model.js` helpers:**
  - `readySummary(players: LobbyPlayer[], hostId): string`. It counts the humans other than the host: `'4 of 6 players ready'`, or `''` when there are none.
  - `slotStates(profile: ProfileView | null): Array<{ state: 'open'|'locked'|'held', note: string }>`, with length 3:
    - slot 1 is always open;
    - slots 2 and 3 are open for an account with `loadoutSlots` > their index;
    - otherwise they are `held` with "Sign in to keep" for a guest at or past level 5 / 15;
    - otherwise they are `locked` with "Level 5" / "Level 15".
- **Ready:**
  - A non-host sees **Ready / Not ready** (toggle, `UI_SET_READY`) beside where START is for the host.
  - The host's status line shows `readySummary`.
- **Loadout panel:**
  - **Slot tabs** "Slot 1", "Slot 2", "Slot 3":
    - a locked tab shows "Level 5" / "Level 15", or "Sign in to keep" for a guest who reached that level;
    - selecting an unlocked tab applies `profile.loadouts[slot]` through `UI_SET_LOADOUT`;
    - for an account, every change while a slot is selected also emits `UI_SAVE_LOADOUT { slot, loadout }`. A guest's slot 1 is the local loadout and is never sent.
  - **Camo row:** swatches over `CAMO_TINTS` in `UNLOCKS` order.
    - owned → `UI_EQUIP { kind: 'camo', id }`;
    - locked → "Level N";
    - guest-held → "Sign in to keep".
  - The 3D preview passes the camo (Task 9).
- **Preview scenes:** `lobby` (cards with levels, titles and 3 ready), `lobby:guest` (non-host, ready on), `loadout` (account level 16, slot 2 selected, crimson locked), `loadout:guest`.

- [ ] **Step 1: Write the failing tests** in `tests/uishell-model.test.js`:
  - `'readySummary: counts humans other than the host; bots never count; nobody else is ""'`.
  - `'slotStates: account level 4 → open, locked Level 5, locked Level 15; account level 16 → three open; guest level 6 → open, held Sign in to keep, locked Level 15'`.
- [ ] **Step 2: Run them and confirm they fail.**
  - Run: `node --test tests/uishell-model.test.js`
  - Expected: FAIL.
- [ ] **Step 3: Implement the helpers, the roster cards, ready, the slot tabs and the camo row.**
- [ ] **Step 4: Run the tests and `npm test`.** The existing roster-focus behaviour keeps working: focus survives a rebuild. Mutation check: count the host in `readySummary`, and watch the test fail.
- [ ] **Step 5: Visual check.** Shoot `lobby`, `lobby:guest`, `lobby:ffa`, `loadout` and `loadout:guest` at both sizes. Check:
  - 12 rows still fit without scrolling at 1920 × 1080, and scroll inside the panel at 1366 × 657;
  - badges align;
  - ready checks read at a glance.
- [ ] **Step 6: Commit.** Message: `Lobby cards with level badges, titles and ready state; loadout slots unlocked at 5 and 15; camo picker`.

### Task 9: Camo tints on the weapon models

**Files:**
- Modify:
  - `client/src/models/weapons/index.js` (`buildWeaponModel(id, { lod, camo })`)
  - the kit finish lookup in `client/src/models/weapons/lib/kit.js`
  - `client/src/models/weapons/preview.js` (`&camo=`)
  - `client/src/view/weaponRig.js` (the local camo)
  - the third-person weapon build in `client/src/entities/*`
  - `client/src/ui/shell/panelLoadout.js` (the preview camo)
- Modify: `docs/CONTRACT.md` 9.6 (`opts.camo`) and 9.8 / 9.9 (who reads it)
- Test: `tests/weaponmodels-models.test.js`

**Interfaces:**
- Consumes: `CAMO_TINTS` (`shared/progression.js`) and `LobbyPlayer.camo` (`ctx.game.getPlayer(id)`).
- **`buildWeaponModel(id, { lod = 0, camo = 'stock' })`:**
  - Only the kit's `alloy` and `polymer` finishes take `getFinish(finish, { tint: CAMO_TINTS[camo] })`.
  - Those materials are cached per `(finish, tint)` and shared across models.
  - `stock`, an unknown id or a null tint builds exactly today's materials.
- **The viewmodel** rebuilds the held gun when the local player's `camo` changes on `ROOM_STATE` (next draw, never mid-reload). **Characters** read each remote player's `camo` at its spawn.

- [ ] **Step 1: Write the failing test** `'camo: a crimson KR-7 tints only alloy and polymer materials, two crimson builds share materials, stock equals the default build, an unknown camo is stock'`. Compare material identities and `color.getHex()`.
- [ ] **Step 2: Run it and confirm it fails.**
  - Run: `node --test tests/weaponmodels-models.test.js`
  - Expected: FAIL.
- [ ] **Step 3: Implement it.** The draw-call and triangle budgets of 9.6 must still pass.
- [ ] **Step 4: Run the tests and `npm test`.**
- [ ] **Step 5: Visual check.** Shoot these at 1366 × 657:
  - `weapon:kr7&camo=crimson`
  - `weapon:longbow&camo=arctic`
  - `viewmodel:kr7` with a fixture camo
  - `ui:loadout`

  Check that the metal parts stay steel and that the tint reads under the pinned stage light.
- [ ] **Step 6: Commit.** Message: `Camo tints: alloy and polymer finishes take the equipped camo in first person, third person and the loadout preview`.

### Task 10: Screenshots and the played loop

**Files:** none, unless a check fails. A failure is fixed in the task that owns the code, with a test first.

- [ ] **Step 1: Run the full suite.**
  - Run: `npm test`
  - Expected: PASS.
- [ ] **Step 2: Screenshots for the controller.** Start vite (`PORT=<port> VITE_PORT=<vport> npx vite --port <vport> --strictPort`). Shoot every scene at `--width=1366 --height=657` and `--width=1920 --height=1080` into `.shots/uishell/` and `.shots/hud/`:
  - `ui:` scenes:
    - `kit`
    - `menu`, `menu:guest`, `menu:returning`, `menu:account`, `menu:nosignin`
    - `postmatch`, `postmatch:mid`, `postmatch:burst`, `postmatch:defeat`, `postmatch:draw`, `postmatch:ffa`, `postmatch:guest`, `postmatch:requeue`, `postmatch:private`, `postmatch:norewards`, `postmatch:big`
    - `profile`, `profile:unlocks`, `profile:access`, `profile:ad`, `profile:invite`, `profile:guest`
    - `signin`, `signin:unset`, `signin:busy`, `unlock`, `unlock:guest`, `pause:locked`
    - `lobby`, `lobby:guest`, `lobby:ffa`, `loadout`, `loadout:guest`
  - `hud:` scenes: `progress`, `progress:done`, `hints:leanlocked`, `hints:leanlocked:guest`.

  Add `&bg=sky` for the menu scenes, and again check `prefers-reduced-motion` for `postmatch:mid` (Chromium flag `--force-prefers-reduced-motion`), which must equal `postmatch`.
- [ ] **Step 3: Play the loop end to end.**
  - Run `PORT=<port> DATA_DIR=<tmp> node server/index.js` and vite.
  - Run `tools/shot.mjs` on `http://localhost:<vport>/?devlogin=Tester&botplay=1&mute=1&quality=low` with `--timeout=600000` and an `--eval` that does four things:
    1. Waits for `ctx.game.getProfile()?.kind === 'account'`.
    2. Emits `UI_CREATE_ROOM { name: 'Tester', settings: { mode: 'tdm', scoreLimit: 25, timeLimit: 5, botCount: 5, isPublic: true } }`, then `UI_START_MATCH`, through `window.__unkneel.ctx.events`.
    3. Waits for `ctx.app.getState() === 'postmatch'` and a non-null `ctx.game.getProgress()`.
    4. Waits until the state leaves `postmatch` for `loading`: the 8 s requeue of a public room.
  - The eval then returns the JSON `{ errors, progress, profile, states }`.
  - Shoot one more PNG while the post-match screen is up.
  - Expected:
    - `window.__unkneel.errors` is empty;
    - `progress.lines` is non-empty and `xpAfter > xpBefore`;
    - the state goes `postmatch` → `loading` without passing through `lobby`;
    - the database lists the `dev:tester` account with `xp > 0`.
  - Stop both.
- [ ] **Step 4: Report** the scene list with file paths, the commands run, and anything that failed or looked wrong, each with the owning task.
