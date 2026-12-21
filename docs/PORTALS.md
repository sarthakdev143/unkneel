# Portal submission checklist

The integration is opt-in: use `?portal=crazygames` or `?portal=poki`. With no `portal` parameter,
neither SDK script is loaded. The SDK adapters do not replace the game's server or account system.

## CrazyGames

- [ ] Use the HTML5 SDK v3 script and `CrazyGames.SDK.init()`. SDK script loading, gameplay/loading
  events, video ads, room data, and invite links are covered by the [SDK introduction](https://docs.crazygames.com/sdk/intro/),
  [Game module](https://docs.crazygames.com/sdk/game/), and [Video ads](https://docs.crazygames.com/sdk/video-ads/).
- [ ] Submit three full-bleed covers: landscape **1920×1080 (16:9)**, portrait **800×1200 (2:3)**,
  and square **800×800 (1:1)**. Cover restrictions: no borders, no text other than the game title,
  no store logos/icons, and no unlicensed copyrighted art. Submit preview video(s): **15–20 seconds
  maximum**, **50 MB maximum**, landscape 1080p (16:9) and portrait 1080p (2:3); silent, no
  promotional text, black bars, or visible cursor. See [Game covers](https://docs.crazygames.com/requirements/game-covers/).
- [ ] Keep the complete build at or below **250 MB**, at or below **1,500 files**, and initial
  download at or below **50 MB** (**20 MB** for mobile-homepage eligibility). For externally
  hosted files, QA evaluates time to gameplay against **20 seconds**. `tests/build-size.test.js`
  pins these caps (the portal budgets test: 1,500 files, 250 MB raw build, 50 MB raw first-load
  JS+CSS plus the boot soldier preload; MB is decimal, the stricter reading). It also caps the whole
  build at the measured total plus 10% (`tests/build-size` total dist; 51,702,131 B measured
  2026-12-21). See
  [Technical requirements](https://docs.crazygames.com/requirements/technical/).
- [ ] Meet the **PEGI 12** content bar, provide clear English gameplay and controls, use original
  assets, and avoid cross-promotion and non-CrazyGames ads. Multiplayer chat requires moderation
  and must respect the SDK `disableChat` setting. See [Gameplay requirements](https://docs.crazygames.com/requirements/gameplay/)
  and [Multiplayer requirements](https://docs.crazygames.com/requirements/multiplayer/).
- [ ] Test on `localhost`/`127.0.0.1` for local SDK behavior (ad requests show a test overlay, not
  real ads). For other development hosts, CrazyGames documents `?useLocalSdk=true`. Upload a build
  in the [Developer Portal](https://developer.crazygames.com/) and use its Preview/QA tool to run
  the game as hosted, check platform requirements, and verify SDK events. See
  [SDK development and testing](https://docs.crazygames.com/sdk/intro/#development-testing) and
  [Quality Assurance Tool](https://docs.crazygames.com/requirements/intro/#quality-assurance-tool).
- [ ] The game URL switch used by this adapter is exactly `?portal=crazygames`.

### What `?portal=crazygames` does (2026-11-23, CONTRACT 9.14)

Checked against the live docs on 2026-11-23 ([technical](https://docs.crazygames.com/requirements/technical/),
[multiplayer](https://docs.crazygames.com/requirements/multiplayer/), [account integration](https://docs.crazygames.com/requirements/account-integration/),
[gameplay](https://docs.crazygames.com/requirements/gameplay/), [ads](https://docs.crazygames.com/requirements/ads/),
[Game module](https://docs.crazygames.com/sdk/game/), [User module](https://docs.crazygames.com/sdk/user/), [FAQ](https://docs.crazygames.com/faq/))
and the v3 SDK script itself:

- `gameplayStart` / `gameplayStop` follow live play (not menus, loading, pause, death or the
  summary), never inside the SDK's own 1 s throttle (it silently drops such calls), so the platform
  always ends on the game's state. `loadingStart` / `loadingStop` cover boot and each match load.
  A hidden tab is an interruption (`EV.VISIBILITY` hidden → `gameplayStop`, `app.js`
  `syncPortalGameplay`); visible again resumes `gameplayStart` if play is still live (on Poki, only
  after the first input).
- Rooms: `updateRoom({roomId, isJoinable, inviteParams: {roomCode}})` once per change (full rooms,
  guided first matches and finished public rooms are not joinable), `leftRoom()` on leaving.
- Invites (`roomCode` param at start, or the join-room listener while open) and instant multiplayer
  (a new private room) go straight in from Home, with no dialog. A plain launch goes straight into a
  Quick Play (PLAY's pool: the Home mode this browser chose, Classic by default, and a newcomer's guided
  first match), once per page and never after the player already asked for a room;
  Home is there after the match. No menu backdrop world;
  the session starts on the low preset unless the player chose one (Ultra starts on auto).
- A signed-in CrazyGames user plays under their username (cut to 16 characters, `NAME_MAX`).
- `muteAudio` mutes the game; `disableChat` hides chat; chat and callsigns pass a profanity filter
  (`client/src/platform/wordFilter.js`), tuned to miss a word rather than mask a real name (Harshit,
  Yamashita, Nazir, Wankhede, Slutsky pass; a clean list of names from many languages is tested).
- No Google sign-in, no Buy Me a Coffee link, no Profile Invite page, no off-platform invite link, no
  leave-page prompt, no game-requested fullscreen.
- Local QA: `npx vite build && node tools/portal-qa.mjs` runs the build in a CrazyGames-like frame
  (a cross-origin 907×510 iframe) against a mock SDK that throttles as the real one does; `--sdk real`
  runs CrazyGames' own script (v3.8.0, `local` environment), which took every call without complaint.
  The run holds its own match open while it measures in it (the clock pushed away, the forfeit grace held),
  so a match that ends under the tool cannot end the tool's own measurements; the end of the match is still
  told by the clock. The Poki leg is `node tools/portal-qa.mjs --portal poki --headless --shots ci-out`:
  a touch-driven run asserting the gameplay latch from the mock SDK log; the CrazyGames leg is unchanged.

### Known CrazyGames gaps

- **Delivery.** Submit the game as an iframe URL (`https://unkneel.pages.dev/?portal=crazygames`).
  An uploaded build does not work yet: Vite emits root-absolute asset paths (CrazyGames requires
  relative ones), `index.html` keeps site tokens the server fills per request, and the game server's
  address comes from a meta tag the front door's Worker injects per request (the public link's
  address is fixed, so no meta is injected there today).
- **Full Launch account integration** (not done): `getUserToken()` checked on the server against
  CrazyGames' JWKS and the game's id, progress keyed by the CrazyGames `userId`. Guest progress is kept
  today by the game's own guest token in the frame's storage. Usernames longer than 16 characters are
  cut. The Data module is not used.
- **Ads.** Basic Launch has none (the SDK disables them). The only ad request is the existing midgame
  break on a public summary's PLAY AGAIN; no rewarded ads. `happytime()` fires once when a match's
  play starts (not on boot or the menu).
- **Time to gameplay** (QA ≤ 20 s for externally hosted games; CrazyGames times it to the first
  `gameplayStart`). **These numbers are historical: measured 2026-11-23 to 2026-11-26 on the owner's
  laptop; re-measure before quoting them to QA.** The page now goes from load into a Quick Play by itself, builds no menu backdrop
  and starts on the low preset. Cold loads in the 907×510 frame on the owner's laptop
  (`node tools/portal-qa.mjs --timing --runs 3`), load to the first `gameplayStart`:
  - before: 17.3–21.0 s, with PLAY pressed the moment Home showed (a real player adds the time to find
    and press it);
  - straight into play: 18.0–21.2 s, with no press;
  - with the fast first match (2026-11-23, branch fast-first-match): 18.0 s (drydock, the first load
    of a fresh browser), 13.0 s (sandhaven), 10.7 s (railyard): the maps of a fresh server's
    rotation, worst of 3 within the 20 s.

  Then the time was the match's world build, not the page: boot to Home 2.3–5.5 s; the world build
  8.6–11.6 s; the warm-up 0.5–1.6 s; the pre-round 1.7–5 s. Now the mesher and the light bake ship
  as build-time files (CONTRACT 9.7), textures are made in a worker while the map builds, shaders
  compile during the build, and a fresh Quick Play room's pre-round is 2 s (server, every site):
  the world build is 4.7–8 s (Preparing to Ready above), the warm-up 0.5–1.5 s, the pre-round 2.0 s.
  What is left of the build is decals, prop models and the textures' end (`tools/load-timing.mjs`
  prints the phases); the 12 s target is reached only by warm loads (9.4–10.4 s at 907×510).
  - The launch's own map builds during the boot (CONTRACT 7.1 step 4): a first visit's early world is the
    first competitive map, Drydock, built from the environment's init on (load-2) as the guess; the guided
    match itself is dealt from the shared map bag (below), so the match load supersedes the guess when the
    draw is another map. A returning browser (a guest token kept) sends
    its Quick Play with the welcome, about 1.5 s in, and builds the map its `matchStart` names (load-3,
    2026-11-26). Cold, returning, before → after: Sandhaven 17.0–17.3 s → 14.5–14.6 s, Railyard 14.8–15.0 s →
    12.2–12.8 s; a first visit 13.1–13.5 s either way. `--returning` (with `--accounts`) times a returning
    player; `--map` sets the fresh server's rotation.
  - **The maps a Quick Play deals** (2026-12-18). The competitive pool is the seven non-dev maps:
    Drydock, Sandhaven, Railyard, Cordon, Bluestone, Foundry and Beacon Point (`selectableMaps()`,
    `shared/maps/index.js`; Proving Ground is `devOnly`). Every Quick Play room, a newcomer's guided first
    match included, draws from the server's shuffled bag (`server/mapBag.js`, `RoomManager._quickPlayMap`):
    each map once per cycle (Fisher–Yates on the manager's random), never the map just played when PLAY
    AGAIN opened the room, and a draw whose room fails to start goes back into the bag; a Quick Play room
    deals its next map between matches from a bag of its own (`server/room.js`). Graveyard is not in that
    pool: the Graveyard (zombies) pool opens a private, botless, open-ended room on `graveyard` (the
    lobby's rules force the map in `applyRoomSettings`) and spends no competitive draw. A server needs
    `ENABLE_GRAVEYARD=1` to start that match.
- **Layout in CrazyGames' frame** (desktop, not fullscreen: 907×510, 1216×684, 1077×606, 821×462):
  fixed. Compact windows (540 px tall or less, 760 wide or more) keep the lobby's two sides with every
  team row on screen. The mode PLAY plays is a `.sh-home__mode` button in the card's top corner (it
  opens the mode picker), made a 44 px thumb target in landscape at 560 px tall or less, on a coarse
  landscape pointer, or in portrait at 700 px wide or less.
- **Counted apart**: a socket on a page really framed by a portal sends its name in its hello
  (`portal: 'crazygames'` in a CrazyGames frame), only when `ctx.portal.framed`
  (`client/src/net/index.js`); a standalone `?portal=crazygames` sends none. The funnel counters keep a
  CrazyGames-only copy (`cg:<metric>`); `node tools/stats.mjs` prints it as a second table,
  "CrazyGames only", once any exists.
- **Not verified on CrazyGames itself** (only their QA tool can say): the frame's `allow` and
  `sandbox` attributes (pointer lock, clipboard; pointer lock, keyboard focus and movement all work in
  the harness's cross-origin frame), whether the WebSocket to the tunnel is reachable from every
  player's network, time to gameplay on their QA machines, and a 4 GB Chromebook (`auto` quality
  starts integrated and unknown GPUs on low).

## Poki

- [ ] Integrate the [HTML5 SDK](https://developers.poki.com/guide/sdk-html5): `PokiSDK.init()`,
  `gameLoadingFinished()`, `gameplayStart()`/`gameplayStop()`, `commercialBreak()`,
  `shareableURL()`, and `getURLParam()`. Poki requires `gameplayStart()` on the player's first
  input, not at page load, and `gameplayStop()` at interruptions. Their requirements say
  `commercialBreak()` belongs when leaving a pause to resume gameplay; this implementation offers
  it on post-match **PLAY AGAIN**, not on navigation to the menu. The project brief also requires a
  three-minute request throttle, while Poki recommends relying on its SDK for ad frequency; confirm
  this requested limiter with Poki QA.
- [ ] Supply a static square thumbnail of at least **628×628**, full bleed, without borders or
  padding; avoid text and make the subject legible at small tile sizes. Before global release,
  supply an animated thumbnail: **1080×1080 or larger**, **1:1**, **50 fps or higher**, **4–6
  seconds**, muted **MP4**, **100 MB maximum**. See [Game thumbnail](https://developers.poki.com/guide/game-thumbnail)
  and [Your game page](https://developers.poki.com/guide/your-game-page).
- [ ] The public Poki requirements do **not** publish a hard total bundle-size cap. Keep the initial
  download small and use progressive loading; they warn that players tend to leave when loading
  takes more than **10 seconds**. Scale the game to 16:9, including **640×360**, **836×470**, and
  **1031×580**. See [Requirements](https://developers.poki.com/guide/requirements-quality) and
  [Easy access & onboarding](https://developers.poki.com/guide/easy-access).
- [ ] Make the game safe for all ages: no graphic violence, sustained scary themes, sexual/adult
  content, bullying, or misused IP. In-game chat and external account systems are not allowed;
  third-party network services (including multiplayer servers) need prior approval. Only Poki ads
  may be used. See [Content & player safety](https://developers.poki.com/guide/content-player-safety),
  [Requirements](https://developers.poki.com/guide/requirements-quality), and
  [External resources policy](https://developers.poki.com/guide/external-resources-policy).
- [ ] Upload the build to the [Poki Inspector](https://inspector.poki.dev/). Work through its QA
  modules, inspect the SDK Event Log and file/load details, test desktop and mobile (including the
  QR flow), run Scaling Tests, and fix warnings. Then use the Poki for Developers testing flow:
  complete the Player Fit Test before requesting a Web Fit Test. See
  [Poki Inspector](https://developers.poki.com/guide/inspector),
  [Player Fit Test](https://developers.poki.com/guide/player-fit-test), and
  [Web Fit Test](https://developers.poki.com/guide/web-fit-test).
- [ ] The game URL switch used by this adapter is exactly `?portal=poki`.

### What `?portal=poki` does (2026-12-18, CONTRACT 9.14)

- `gameplayStart` / `gameplayStop` follow live play, and `gameplayStart` waits for the player's first
  in-match input (a press edge or look delta on any device; a menu click, a key before the pointer
  lock or the lock grant alone is not input), latched per match, so a new match waits for its own
  first input (a Poki requirement); `gameLoadingFinished()` is called once after the first completed
  app load. A hidden tab is an interruption: `gameplayStop`, then `gameplayStart` when visible again
  if play is still live and that input has been given.
- `commercialBreak()` runs only after an explicit press of a public summary's PLAY AGAIN, with the
  three-minute cooldown and the 30 s fallback, never on navigation.
- Invite links come from `shareableURL({room})`; a `?room=` / `?roomCode=` parameter read through
  `getURLParam()` fills the join panel at start. There is no automatic Quick Play on Poki: a launch
  lands on Home like the normal site.
- Player text chat is off on every Poki page, framed or not (`chatEnabled()` false: `S2C.CHAT`
  player lines are dropped, system lines stay, the HUD chat field never opens and the lobby's chat
  section is hidden). Team voice is unavailable inside any portal frame (`session.js`).
- No Google sign-in and no Buy Me a Coffee link (`account.js` blanks `google` and `support`).
- The hello says `portal: 'poki'` only on a page Poki really frames; the server stores it but the
  CrazyGames funnel split ignores it.

### Remaining Poki submission blockers

- **External multiplayer approval.** Poki's external-resources policy requires prior approval for a
  third-party multiplayer service; UNKNEEL's authoritative WebSocket server needs that approval
  before QA submission. The SDK adapter does not obtain it.
- **Chat moderation.** The build still ships chat systems. The Poki page hides text chat and team
  voice, but confirm with Poki QA whether hiding them is enough for the all-ages bar.
