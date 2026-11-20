# UX journey audit (2026-11-19)

I walked through the whole game as a first-time player, screen by screen, on the build with main and the living backgrounds (`ux-audit`). Each pain point below says where it happened, what goes wrong for the player, and the fix.

**Captures.** Every step was screenshotted. The screenshots are in `C:\Users\umesh\.claude\jobs\4b71f52f\tmp\ux\` (not committed):
- `1366/` holds the shell walk at 1366×768 (boot, menu, panels, join, private lobby, match start, Esc);
- `match/` holds a quick-play bot match from PLAY to post-match;
- `phone/` holds a phone at 390×844, and the match turned to 844×390.

Severity:
- **C** blocks a player or strands them.
- **H** is confusing, or makes the game look unfinished.
- **M** is friction.
- **L** is polish.

## Stream A: the match, the HUD and touch

| # | Sev | Where | Pain | Fix |
|---|---|---|---|---|
| A1 | C | Phone and tablet, every match (`phone/05`, `phone/08`) | "CLICK TO RESUME", with a mouse icon, sits in the middle of the screen for the whole match. It is still there after a tap on the look zone (`phone/tap-after`): touch never takes a pointer lock. | Never show the resume prompt on a touch-driven session. The last-used device decides, as for pointer lock. |
| A2 | C | Phone landscape pause (`phone/09`) | The pause card is taller than 390 px. RESUME is a sliver and LEAVE MATCH can't be reached. "[ESC] RESUME" means nothing to a finger. | The pause card fits short viewports: compact spacing under about 500 px tall, with the body scrolling if it must. RESUME and LEAVE are always visible. Key hints are hidden on touch. |
| A3 | C | Desktop, first entry into a match (`1366/19`, `1366/22`, `1366/24`) | The prompt says "CLICK TO **RESUME**" though nothing was paused. Until the player clicks into the game, Esc does nothing, so there is no keyboard way to the menu. | On first entry, say "CLICK TO PLAY". Esc in a match with no panel open opens the pause menu, whether or not the pointer is locked. |
| A4 | M | Pre-round (`1366/19`) | The resume pill covers the "MATCH BEGINS IN" label above the countdown. | Keep the pill and the countdown apart; the pill sits below the countdown block. |
| A5 | H | Touch HUD, landscape (`phone/08`) | The kill feed (top right) runs over the touch pause and scoreboard buttons. | Move the kill feed below those buttons on touch, or the buttons out of its way. |
| A6 | H | Touch HUD (`phone/08`) | Keyboard caps (G, F, X SWAP WEAPON) show on a touch screen. Three different buttons use the same crosshair icon (aim, fire, and one by the minimap), so you can't tell them apart. | Hide key caps on touch. Give each touch button a distinct icon and, at minimum, an accessible label. Fire and aim must look different. |
| A7 | H | Phone portrait (`phone/05`) | "ROTATE YOUR DEVICE" is a small label among the live touch buttons, and the match runs behind it. | A full-screen prompt (a phone-turn icon and one line) that covers the match while in portrait. |
| A8 | H | First match ever | Nothing teaches the controls. A new player lands in a match without knowing that Q/E lean, C slides, G throws or Tab shows scores. | A one-time controls card in the first pre-round: a compact key list for desktop, button labels for touch. It goes away on the first move or after the round starts, and never shows again (a local flag). |

## Stream B: the shell (menu, panels, notices)

| # | Sev | Where | Pain | Fix |
|---|---|---|---|---|
| B1 | M | Panels, and the lobby into a match (`1366/06`, `1366/18`, `1366/19`) | Toasts outlive their screen and sit over panel headers. "Invite link copied…" carried from the lobby into the match over the HUD, and a notice covered the Loadout preset tabs and the Profile chip. The 40 Hz notice itself only fired because headless Chrome runs at 40 Hz; a 60 Hz player never sees it. | Toasts sit where they cover no header or control (bottom centre). A screen change clears them (that hook is A's, in `shell/index.js`). Keep them short; the localhost invite caveat becomes one short line. |
| B2 | H | Home menu (`1366/05`) | Hovering an item draws a second chevron, so PLAY and PRIVATE ROOM both look selected. | One selection: the pointer moves the selection (and the caption) the way the keyboard does. |
| B3 | H | Home menu (`1366/03`) | "Sign-in is not set up on this server." is server-config wording shown to players. | With no sign-in, show one quiet line, "Playing as a guest. Progress is saved on this device.", or nothing. Never mention the server. |
| B4 | H | Home menu (`1366/03`); Profile → Peek & fire (`extra/profile-peekfire`) | "PEEK & FIRE: 3 GUEST MATCHES LEFT" in gold means nothing to a new player. The Profile tab shows it as a green line (two accents) above a lone "Battle pass: coming soon" placeholder. | Keep the name "Peek & fire" (the owner's term) and explain it: "Peek & fire (lean with Q / E): 3 free matches left", in the muted tone on the menu. On the Profile tab, use the gold accent rather than green, explain the feature in one line with its keys, and drop the empty "coming soon" row. |
| B5 | H | Loadout (`1366/06`) | Equipping hangs on a tiny "CLICK TO EQUIP" chip among the weapon's tags. The footer has both "[ESC] CLOSE" and DONE. | A clear EQUIP button by the weapon name; it reads EQUIPPED, disabled, when equipped. One way out: DONE, with the Esc hint folded into it. |
| B6 | H | Controls (`1366/13`) | A × badge on every bound key (about 30) is visual noise. | Show × only on the hovered or focused row (and always on touch). |
| B7 | M | Settings → Controls (`1366/09`) | Touch and gamepad rows show to a desktop player with neither. | Show the touch rows only when the device has touch, and the gamepad rows only once a gamepad has been seen. A note says where they went. |
| B8 | M | Home menu footer (`1366/03`) | "[ESC] BACK" on the home screen, where there is nothing to go back to. | Hide the Esc hint on the home screen. |
| B9 | M | Settings → Crosshair (`1366/10`) | The ten style options wrap into two ragged rows ("T" alone at the end). | A tidy 5 × 2 grid of equal cells. |
| B10 | H | Loading screen, Practice (`extra/practice-12000`) | The map title runs off the right edge ("PROVING GROUN"). | Fit the title: scale or shrink the tracking for long names so it never overflows at 1366 wide or less. |
| B11 | H | Post-match unlocks (`match/32-post-2000ms`) | The unlock row truncates its name ("RIFLEM…"), and the gold "PROGRESS IS KEPT ON THIS BROWSER" sits where its status belongs, repeating the box below. | Show the unlock's full name, its kind and a NEW or EQUIPPED status. The guest line stays only in its own box below. |

## File ownership (two streams in parallel)
- **A owns:** `client/src/ui/shell/index.js` (Esc opens pause, and toasts are cleared on a screen change for B1), `client/src/ui/hud/*`, `client/src/input/*` and `client/src/core/input.js`, and the pause panel (`panelPause*`, with its CSS).
- **B owns:** the menu, loadout, controls, settings, profile, loading and post-match screens, `toasts.js` with its CSS, and `copy.js` / `model.js` copy.
- **CONTRACT.md:** each stream edits only its own rows.

## Not walked
- A connection lost mid-match (the reconnect screen).
- A non-host joining from a share link: the join dialog was seen and looks right; the click was not driven.
- 1920×1080. It was checked in earlier passes.
