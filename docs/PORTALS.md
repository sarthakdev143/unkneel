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
  hosted files, QA evaluates time to gameplay against **20 seconds**. See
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
- Rooms: `updateRoom({roomId, isJoinable, inviteParams: {roomCode}})` once per change (full rooms,
  guided first matches and finished public rooms are not joinable), `leftRoom()` on leaving.
- Invites (`roomCode` param at start, or the join-room listener while open) and instant multiplayer
  (a new private room) go straight in from Home, with no dialog.
- A signed-in CrazyGames user plays under their username (cut to 16 characters, `NAME_MAX`).
- `muteAudio` mutes the game; `disableChat` hides chat; chat and callsigns pass a profanity filter
  (`client/src/platform/wordFilter.js`).
- No Google sign-in, no Buy Me a Coffee link, no Profile Invite page, no off-platform invite link, no
  leave-page prompt, no game-requested fullscreen.
- Local QA: `npx vite build && node tools/portal-qa.mjs` runs the build in a CrazyGames-like frame
  (a cross-origin 907×510 iframe) against a mock SDK that throttles as the real one does; `--sdk real`
  runs CrazyGames' own script (v3.8.0, `local` environment), which took every call without complaint.

### Known CrazyGames gaps

- **Delivery.** Submit the game as an iframe URL (`https://unkneel.pages.dev/?portal=crazygames`).
  An uploaded build does not work yet: Vite emits root-absolute asset paths (CrazyGames requires
  relative ones), `index.html` keeps site tokens the server fills per request, and the game server's
  address comes from a meta tag the Worker injects per request (the quick tunnel changes address).
- **Full Launch account integration** (not done): `getUserToken()` checked on the server against
  CrazyGames' JWKS and the game's id, progress keyed by the CrazyGames `userId`. Guest progress is kept
  today by the game's own guest token in the frame's storage. Usernames longer than 16 characters are
  cut. The Data module is not used.
- **Ads.** Basic Launch has none (the SDK disables them). The only ad request is the existing midgame
  break on a public summary's PLAY AGAIN; no rewarded ads, no `happytime`.
- **Time to gameplay** (QA ≤ 20 s for externally hosted games; CrazyGames times it to the first
  `gameplayStart`): `tools/portal-qa.mjs` measured 19.6–20.2 s of the game's own time on the owner's
  laptop, borderline (Home ready at ~4.9 s; PLAY to live ~14.7–15.4 s, of which ~9.5 s is the match
  load and 5 s the pre-round countdown, during which the server zeroes movement, so it is not
  gameplay). A Quick Play that lands in a running match skips the countdown. Options for the owner: a
  shorter pre-round for a fresh Quick Play room, a faster match load.
- **Layout in CrazyGames' frame** (desktop, not fullscreen: 907×510, 1216×684, 1077×606, 821×462): at
  907×510 the lobby's team lists start below the bottom edge (only their heads show), and the middle
  of the PLAY slab is the RISE · NEW MODE button. Home, the HUD and the Debrief fit.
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

### Known Poki submission blockers in the current game

UNKNEEL currently has player text chat and Google sign-in. Poki's published policies disallow both.
Its WebSocket multiplayer backend also needs Poki's approval as an external multiplayer service.
The SDK adapter does not remove those game features or obtain that approval; the Poki build must
resolve these items before QA submission.
