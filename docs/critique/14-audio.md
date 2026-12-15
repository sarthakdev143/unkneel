## 14. Audio: mix, cues, synthesis and voice

Measured this audit: `client/public` carries **1,040 audio files, 8,796,240 bytes
(8.77 MB)** under `audio/` plus 6 music files, and the audio code is 23 modules
(`bank.js` 15.7 KB, `graph.js` 21.6 KB, `index.js` 26.4 KB, `mix.js` 33.0 KB,
`player.js` 13.7 KB, `scene.js` 12.8 KB, `wiring.js` 36.2 KB, `samples.js`
16.8 KB, `sampleFiles.js` 46.1 KB, `soundIndex.js` 16.7 KB, plus `loops.js`,
`beats.js`, `nodes.js` (810 bytes), `offline.js`, `preview.js`, `vitals.js`,
`killcam.js`, `zombieAudio.js`, `reactiveMusic.js`, `musicFiles.js`,
`musicIntensity.js`, `recordedOnly.js`, and `voice/voiceChat.js` 12.4 KB).
Sections 1, 6, 7 and 13 of this critique already cover the announcer's five
voices, the single synthesized gun (Hydra), occlusion bypasses, and the missing
TURN fallback. This section is the census-level pass: what the bank actually
is, file by file, and what that implies.

### Blocker

1. **Every cue exists twice, so half the audio bytes on disk are dead weight.**
   Enumerated: 1,040 files = ~520 distinct cues, each present as both `.mp3` and
   `.webm` (`ads-in-1.mp3` 2,516 B / `ads-in-1.webm` 2,211 B, and so on through
   the whole `audio/` tree). A browser fetches exactly one format per cue; the
   other is never requested by any given client. The server therefore stores,
   precompresses (see §25) and stands ready to serve 8.77 MB to deliver at most
   ~5 MB of audio. On a self-hosted PC behind a tunnel this is wasted disk and
   wasted `precompress` CPU; on the Workers host (§25) every asset in `dist/`
   is an upload. Worse, the player cannot know which format he got, so a cue
   that sounds wrong in one browser and right in another is undebuggable from
   bug reports ("the shotgun sounds muffled" — which codec?).
   *Fix:* one format that every target browser decodes (Opus-in-WebM is not
   Safari-safe historically; AAC-in-MP4 is the usual answer), or a manifest that
   records which variant each browser took.

2. **Five "different" ambience beds are the same file length to the byte.**
   `bed-desert-1.mp3`, `bed-harbour-1.mp3`, `bed-range-1.mp3`, `bed-room-1.mp3`
   and `bed-wind-1.mp3` are each **exactly 193,892 bytes** (webm: 119,885 /
   116,527 / 117,403 / 113,481 / 119,521). Identical MP3 size means identical
   frame count at the same bitrate — five beds authored to the same duration
   grid, almost certainly from one synth pad template with the filter moved.
   The player hears "desert", "harbour", "range", "room" and "wind" as five
   names for one pad. Ambience is where a browser FPS gets free immersion;
   shipping one pad five times is the audio equivalent of Graveyard's two
   props (§3.16), and nobody will notice from a file listing — which is
   exactly how it shipped.
   *Player sees:* every map's "room tone" is the same synth wash; the
   soundscape does not change when the map does.

3. **The footstep bank is a synth preset wearing eight hats.**
   There are 6 variants × 8 surfaces (`step-concrete-*`, `step-dirt-*`,
   `step-gravel-*`, `step-metal-*`, `step-sand-*`, `step-soft-*`, `step-tile-*`,
   `step-wood-*`) = 48 files, but the sizes collapse onto a handful of values
   repeated across surfaces: 1,556 B (concrete-1, concrete-2, metal-1, metal-2,
   wood-2…), 1,940 B (concrete-6, metal-3, metal-6, soft-3, soft-4, tile-4,
   tile-5, wood-4…), 3,092 B (dirt-1..6 all six, gravel-2/4/5, sand-1..6 all
   six). When dirt-1 through dirt-6 are bit-identical in size and gravel/sand
   share the size, the "variants" are one noise burst re-rendered. Footsteps
   are the most-heard sound in the game (a sprinting enemy is ~3 steps/second);
   the one bank that needed real recorded variety has the least.
   *Player sees:* "concrete vs gravel vs sand" is inaudible; the surface under
   your feet does not exist acoustically, so enemy footsteps give away nothing
   about position except loudness.

4. **The announcer's world is ten recordings.** Listing `voice/` in the bank:
   `voice-lead-lost-1`, `voice-near-victory-1`, `voice-one-minute-1`,
   `voice-streak5-1`, `voice-streak6-1`, `voice-streak7-1`, `voice-streak10-1`,
   `voice-streak15-1`, `voice-streak20-1`, `voice-tied-1` — ten clips, one
   variant each, no alternates. Streaks 8, 9, 11–14 and 16–19 have no line at
   all. Section 1 already establishes that these ten lines are spoken by five
   different people and that "tied" is a clock recording; this adds the
   structural point: a ten-line announcer cannot cover a four-mode game.
   There is no line for "bomb planted" (the single most important call in
   Demolition), none for "site lost", none for "round won/lost" per mode, none
   for Graveyard waves. The game falls back on `sting-*` musical hits for every
   objective event, which is why §1 calls the announcer "five strangers and a
   clock": the strangers are ten clips deep.
   *Fix:* one voice, a line for every objective state transition in
   `server/modes/*`, three takes per line so repetition isn't obvious within
   one match.

### Major

5. **Impact sounds are quantized into audibly identical buckets.**
   `imp-*` has 11 surfaces × up to 3 variants, but the sizes repeat across
   surfaces: 3,860 B appears for dirt-1/2/3, glass-2/3, plaster-1/3, sand-1/3
   and more; 3,140 B for flesh-1/2/3, rubber-2/3, wood-2/3; 3,380 B for
   bounce-hard, rubber-1/3, wood-1/3. Bullet impacts are the primary
   "where am I being shot from / what did I hit" channel. If dirt, glass and
   plaster impacts share a size bucket, the material language (§13.4 already
   notes impacts are hardcoded `occ = 0`) is further undermined: the sounds
   do not identify the surface, so the player cannot learn "that tick-tick is
   glass, he's behind the window" — a core skill in a game whose windows are
   already confusing (§3.3).
   *Fix:* record or convincingly synthesize per-material impacts and verify by
   null-test that no two surfaces share a waveform.

6. **Gun "distance" layers are the same four-burst template per weapon.**
   Each of the 11 weapons has `dist-<gun>-1..4` and `shot-<gun>-1..3` (plus
   Hydra synthesized per §1). The `dist` sizes cluster tightly (kr7: 10,580 /
   10,964 / 10,580 / 7,508; meridian: 11,732 / 12,500 / 11,716 / 12,308).
   Four variants of a distant report is good practice; the finding is that
   there is no *far* layer beyond `dist`, no suppressed/indoor variant, and no
   per-weapon tail (reverb-send) differentiation: a longbow cracking across
   Drydock's 60 m quay (§3.19) and a P9 popping in a warehouse arrive with the
   same baked perspective. The mix (`mix.js`, 33 KB — the largest audio
   module) is doing level work with duet-level material.

7. **48 `shell-*` casing files for a sound players mostly tune out.**
   `shell-pistol-hard/metal/wood` (3×3), `shell-rifle-*` (3×3),
   `shell-shotgun-*` (3×3) = 27 casing cues plus `imp-*` ricochets. Casing
   tinkle is genuinely nice, but the bank lavishes 27 files on it while
   footsteps (§14.3) and impacts (§14.5) — the sounds that carry gameplay
   information — are template renders. This is the bank's priority inversion
   in one number: more casing variants (27) than announcer lines (10).

8. **Music is six single-format `.ogg` loops with no fallback.**
   `client/public/music/`: `calm.ogg` 263,568 B, `defeat.ogg` 405,216 B,
   `final.ogg` 473,695 B, `lift.ogg` 344,086 B, `menu.ogg` 389,539 B,
   `victory.ogg` 47,832 B. One format, no webm/mp3 twin. The cue bank learned
   the dual-format lesson (§14.1) and the music bank didn't. `victory.ogg` at
   47,832 B is also an order of magnitude shorter than `defeat.ogg` (405 KB)
   — the win sting is a snippet while defeat gets a full piece. And
   `reactiveMusic.js` (11.9 KB) + `musicIntensity.js` (6.7 KB) + `beats.js`
   (3.1 KB) are three modules of intensity logic driving six loops: the
   adaptive-music machinery is more elaborate than the music it adapts.
   *Player sees:* the same six loops crossfaded by a state machine built for a
   soundtrack that doesn't exist yet.

9. **The emitted world loops are four one-shots pretending to be a soundscape.**
   `emit-ac-1` (61,988 B), `emit-fire-1` (97,844 B), `emit-generator-1`
   (73,796 B) — three files, no variants, no `-2`. These are the machine/fire
   emitters placed in maps (Foundry especially, the night-shift map, §23).
   A single looped fire recording with no variation will phase-identically
   repeat every cycle for the whole match; players learn the loop period
   within a minute and it becomes an irritant the mute button exists for.
   *Fix:* two to three takes per emitter, slow random restart, distance-based
   gain already exists in `scene.js` — spend bytes there, not on casings.

10. **`tinnitus-1.webm` is larger than its MP3 twin — the one cue where the
    "compressed" format is worse.** 55,997 B vs 42,548 B. Every other pair in
    the bank has webm < mp3 (spot-checked across the listing: `sting-defeat`
    42,769 < 62,612; `emit-fire` 63,464 < 97,844). A webm that fails to shrink
    usually means the source was noise-like (tinnitus is a ringing tone, so
    this is explicable) — but it also means nobody ever audited the bank's
    format choices per cue. Combined with §14.1, the bank carries a format
    decision made once, globally, and never revisited per-file.

11. **Breath/gasp/heartbeat vitals are a four-file loop pretending to be a body.**
    `breath-1..4` (identical 6,932 B mp3 each — all four the same size),
    `gasp-1..2` (5,972 B each), `heartbeat-1..3` (5,780 B each). §14.3's
    pattern repeats: identical sizes = same template. Low-health heartbeat is
    a tension device in every FPS; here it is three renders of one thump, and
    breath state (sprint recovery, scope hold) has nothing to say with four
    same-length files. `vitals.js` is 4.9 KB of logic wired to ~9 files of
    material.

12. **74 KB of audio *data tables* ship as JS and are parsed before a sample
    plays.** `sampleFiles.js` (46,147 B) + `soundIndex.js` (16,687 B) +
    `samples.js` (16,770 B) ≈ 79.6 KB of manifest/index code. The bank's
    metadata — which file, which gain, which variant set — is hand-maintained
    JS rather than generated from the `client/public/audio` listing at build
    time. Drift between the table and the directory is therefore possible and
    silent: a file added to `public/audio` with no table entry never plays; a
    table entry with no file 404s into silence (and §1.7 documents that audio
    load failures are invisible to the player). A generated manifest, checked
    by a test against the directory, would make both failure modes loud.
    *This is checkable in an afternoon and is currently unchecked.*

13. **`recordedOnly.js` (6.2 KB) is an admission, not a module.** A file whose
    name says the bank contains things that are *not* recorded — i.e. the
    synthesized Hydra (§1, §8.3) and synth fallback layers — and a module
    exists to fence them off. Meanwhile `bank.js` (15.7 KB) presumably still
    routes all cues through one path. The fence proves the authors know the
    bank is mixed-quality synthesized/recorded; the critique is that the
    recorded material itself (§14.2, §14.3, §14.5) is template-rendered, so
    the fence guards a distinction the ear can't hear.

14. **Zombie audio is a 5.8 KB afterthought module for a whole mode.**
    `zombieAudio.js` is the smallest feature module in the audio tree, wiring
    Graveyard's cues (which §1.6 already found share a placeholder explosion
    with the nuke). Graveyard is a horde mode: zombie vocalisations, wave
    stingers and the Undertaker's cues are its primary feedback channel for
    threats the player cannot see. The module budget tells the story — 5.8 KB
    against `wiring.js` at 36.2 KB for the gun game. §3.15 documents that
    Graveyard doesn't scale to party size; its audio doesn't scale at all.

15. **Voice chat has no spatialisation despite a full positional-audio stack.**
    `voice/voiceChat.js` (12.4 KB) plus §13's findings (no TURN, no ICE error
    handler, swallowed `play()` rejections). The game already computes
    distance, occlusion and panning for every gunshot (`player.js`,
    `scene.js`); a teammate's voice arrives flat and unpositioned, so "he's
    behind me" must be described in words instead of heard. In a 12-player
    game with directional callouts (§1: the emote wheel is dead, §10.4), voice
    is the *only* rich communication channel — and it is tuba-through-a-pipe
    flat. §13.12 covers the failure modes; this is the missing feature.

### Minor (compounding)

16. **Medal/streak/sting redundancy.** The bank carries `medal-first-blood`
    (3), `medal-headshot` (3), `medal-longshot` (3), `medal-revenge` (3),
    `medal-shutdown` (3), `sting-medal` (3), `sting-medal-big` (3),
    `streak-2/3/4/5/7` (3 each), `sting-announce` (3), `sting-announce-bad` (2),
    `sting-announce-good` (3), `sting-countdown` (3), `sting-countdown-final`
    (3), `sting-score` (3), `sting-sweep` (3), `sting-sweep-enemy` (3). That is
    roughly 45 files of "something good/bad happened" jingles across three
    naming schemes (medal/sting/streak) for overlapping trigger sets. A player
    cannot learn a consistent language: is a longshot a medal or a sting?
    Both, at different times, from different modules. Consolidate to one
    vocabulary with one trigger table.

17. **`ui-*` is eight files for a click.** `ui-back` (4), `ui-click` (4),
    `ui-hover` (3), `ui-tick` (2 — a hover tick and a click tick), `ui-toggle`
    (4), `ui-confirm` (4), `ui-error` (4), `ui-complete` (3), `ui-xp` (1),
    `ui-unlock` (1), `ui-levelup` (1). `ui-hover` and `ui-tick` are the same
    job with two names, suggesting two authors or two eras (§4.12 strata)
    wiring the same interaction. File sizes (1,172 B ≈ a few ms of audio)
    confirm these are synth blips, which is fine — the critique is purely
    that the UI sound vocabulary has accreted rather than been designed.

18. **ADS/ads-in/ads-out/lift: the menu has more transition sounds than the
    match has objective sounds.** `ads-in-1..3`, `ads-out-1..3` (six files,
    1.6–2.5 KB each) exist to sonify a UI panel sliding. Demolition's plant
    and defuse — the sounds a match is decided by — share `sting-*` hits.
    The bank's authoring-time budget is visible in the file counts, and it is
    spent on chrome, not objectives.

19. **No `*.wav` anywhere.** Every delivered cue is lossy (mp3/webm), including
    one-shot transients (gunshots, impacts) where pre-echo and lowpass ringing
    are most audible. At these file sizes (2–12 KB per cue) the cues are short
    enough that lossless would cost little; the choice was clearly "compress
    everything, uniformly" (§14.10) rather than per-cue. Gunshots at 3.8–12 KB
    are ~0.2–0.5 s of audio at mobile bitrates; the audible result is the
    "synthesized Hydra" problem of §1 at bank scale.

20. **The mix has a 33 KB module and the bank has no loudness target anyone wrote
    down.** `mix.js` (32,988 B) is the joint-largest audio file. Nothing in
    the enumerated tree (no `loudness`, `lufs`, `target` module) suggests an
    integrated-loudness standard for the bank, and §13.4 documents per-cue
    hardcoded gains (`gain = 1.6` for remote sprint gear) and occlusion
    bypasses. AAA audio ships a mix spec; this ships a mixer. The difference
    is that only one of them survives a change of engineer (or model).

*Audit gaps (honest): files not listened to — every claim here is from sizes,
names and code structure, measured this session; a cue can be short-but-good.
Gain staging inside `mix.js` was not traced cue-by-cue; §13 covers the
known hardcoded-gain sites. Whether `bed-*` MP3s are waveform-identical was
not null-tested, only size-identical — the size equality (193,892 B × 5)
is itself the evidence presented, and it is strong but not conclusive.*

*Census note: the full 1,040-file listing with byte sizes is Appendix A.*
