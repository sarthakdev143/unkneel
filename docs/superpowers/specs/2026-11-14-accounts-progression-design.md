# Accounts, progression and the front-end overhaul

Approved by the owner on 2026-11-14 ("build it all"). The owner's account and money decisions come from the 2026-11-14 conversation; .superpowers/sdd/accounts-decisions.md holds the working notes.

## Why
- The owner: "the screen should be pleasuring, addictive, which would even force the person to start another match"; the UI outside the 3D game must stand next to Valorant, Free Fire and CoD.
- Real accounts with Google sign-in, guests welcome. Sign-in is baited with things worth having, peek & fire first.

Success:
- A first-time guest reaches a match in two clicks.
- After the match they see XP fill and a level pop, plus a reason to sign in.
- "Play again" is the biggest thing on the screen.

## Goals

### 1. Identity
- **Guest by default:** a random guest id plus a server-signed token (HMAC), kept in localStorage. The server keeps the guest's progress under that id.
- **Sign in with Google only:** Google Identity Services button. The ID token is verified on the server against Google's JWKS, with `aud` = the configured client id, issuer and expiry checked.
- **Linking:** a guest who signs in keeps everything. The guest's progress merges into the account, once.
- **Session:** an httpOnly, SameSite=Lax session cookie, signed. The WebSocket hello carries the session or the guest token, and the server binds the player to the account.
- **Without a configured client id:** the button says sign-in is not set up. A dev-only `?devlogin=name` creates a local test account, refused when NODE_ENV=production.

### 2. Storage
- `node:sqlite` (built into Node 22.5+; the repo runs Node 24) behind a small store interface: accounts, guests, progress, stats, challenges, entitlements and referrals.
- One file, data/breachline.db, with a migration version table.
- The interface is written so Postgres can replace it later. Postgres is not built now.

### 3. Progression
- **XP per match:**
  - per kill, per assist, per objective/win;
  - a first-match-of-the-day bonus;
  - the server computes it from the match's authoritative events.
- **Levels:** 1–100, a smooth curve; the first levels come fast (about one per match early on).
- **Unlocks by level:**
  - camo colours for the weapon models (cosmetic tint presets);
  - player-card backgrounds;
  - titles;
  - a level badge;
  - an extra loadout slot at levels 5 and 15.
- **Challenges:** three daily and two weekly, drawn from a table (kills with a class, headshots, knife kills, wins). Progress ticks live in the match HUD (a small toast) and on the post-match screen.
- **Login streak:** day count with a bonus XP step.
- **Career stats:** K/D, accuracy, headshot %, favourite weapon, matches, wins.
- **Guests:** XP and stats are shown and stored, but unlocks and challenges are "sign in to keep" until linked. That is the bait.

### 4. Peek & fire access
The lean batch provides the `leanAllowed` hook; this batch fills it.
- **Guests:** their first 3 matches.
- **Accounts:** 30 days from sign-up.
- **Extensions**, each adding days to an expiry date:
  - **Referral:** every invite link `/r/CODE`. A friend counts once they sign in with Google and play 3 matches in the same match as the inviter, both signed in. Every complete block of N qualified friends adds 30 days; N is a server setting, 3 at launch. A friend counts for one inviter only. Invitees get +7 days on top of their 30.
  - **Rewarded ads:** a hook and UI ("watch N ads to unlock 30 days"). No ad network is wired; the provider is an interface, and a dev provider simulates completion. The owner picks a network later.
  - **Support (Buy Me a Coffee):** a webhook endpoint verifies BMC's signature, matches the supporter's email to an account's Google email, and adds 30 days plus a Supporter badge. A "Support the game" card links to the owner's BMC page; the owner provides the URL and secret.
  - **Battle pass:** a placeholder state only; no payments now.
- **The client is told its status:** allowed, the days left, or locked with the ways to unlock. When locked, pressing lean shows the unlock card.

### 5. The front end, every screen outside the 3D world
- **Home:**
  - the cinematic drone backdrop the owner loved, kept;
  - a player card: avatar initial, callsign, level badge, XP bar to next, title;
  - one dominant PLAY button (quick match);
  - secondary: Private room / Join code / Practice;
  - a challenges strip: three daily cards with progress, timer to reset;
  - a sign-in banner for guests: "Sign in with Google: keep your progress, unlock peek & fire for 30 days";
  - the streak flame;
  - a "Support the game" card.
- **Lobby:**
  - player cards with level badges and titles;
  - a ready state;
  - the loadout with unlocked camos.
- **Post-match** (the addiction loop):
  - result banner;
  - an XP breakdown that counts up, line by line: kills, win, challenges, first-of-day;
  - the bar fills, and a level-up burst shows the unlock reveal;
  - challenge ticks;
  - a match MVP card;
  - a huge PLAY AGAIN button that queues at once, plus a countdown auto-requeue the player can cancel;
  - the guest prompt: "Sign in to keep this XP".
- **Profile:** career stats, unlocked items, the peek & fire status with its unlock routes, and the referral link with a share button (WhatsApp / X / copy).
- **Motion and sound:** counting numbers, bar fills, card reveals and subtle sounds, consistent with the HUD's design language. 60 fps CSS only; nothing heavy.

### 6. Name
The game stays BREACHLINE until the owner picks a new name. Every user-facing string comes from one constant, so a rename is one edit.

## Non-goals
- No payments: Xsolla, Razorpay and Lemon Squeezy come later.
- No battle-pass content.
- No GitHub or Facebook login.
- No Postgres; no deploy (the deploy guide is updated only).

## Anti-goals
- **Never block play:** sign-in is always optional, and a guest never waits on an account call.
- **Never trust the client:** XP, challenges and entitlements are computed and stored on the server.
- **No dark patterns** that mislead about what sign-in does.

## Owner-provided later (the build works without them)
- `GOOGLE_CLIENT_ID`, with the domain in its authorised origins.
- `SESSION_SECRET`.
- `BMC_WEBHOOK_SECRET` and the BMC page URL.
- An ad network.

## Order inside the batch
1. Store.
2. Identity: guest plus Google plus dev login.
3. Progression engine.
4. Entitlements and referrals.
5. Post-match screen.
6. Home and profile.
7. Lobby cards.
8. Webhooks and ads hooks.
9. Docs.
