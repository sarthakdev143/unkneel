## Verification of §14 (audio)

Adversarial re-check of `docs/critique/14-audio.md` (= CRITIQUE.md §14, line 1146)
against the filesystem and source on this branch. Method: `node` size/hash
censuses of `client/public`, source reads of `client/src/audio/*` and
`client/src/voice/voiceChat.js`. No audio was listened to and no waveform
null-test was run (see Gaps). Verdicts: CONFIRMED / WRONG / OVERSTATED.

### Claim-by-claim verdicts

| # | §14 claim | Verdict | Evidence (measured / file:line) |
|---|---|---|---|
| 0a | "1,040 audio files, 8,796,240 B under `audio/` plus 6 music files" | **WRONG** | `client/public`: 1,034 audio media (517 `.mp3` + 517 `.webm`) = 7,274,304 B; 6 music `.ogg` = 1,923,936 B; combined 1,040 files = **9,198,240 B**. 8,796,240 B matches neither total (audio-only is −1,521,936 B from it; combined is +402,000 B). Appendix A itself (CRITIQUE.md:3326) has 1,040 rows summing to 9,198,240 B — i.e. it already includes the 6 music files, and every row size still matches disk (0 mismatches). |
| 0b | Audio code is 23 modules; named sizes (`bank.js` 15.7 KB … `sampleFiles.js` 46.1 KB …) | CONFIRMED sizes, **WRONG census scope** | All named top-level sizes match to rounding (e.g. `mix.js` 32,988 B, `wiring.js` 36,207 B, `voiceChat.js` 12,366 B). But the tree also has `synth/` — 25 files, 173,455 B — and `dev/` (8 files), silently excluded. Downstream "largest module" claims §14.6/§14.20 fail: `sampleFiles.js` (46,147 B) and `wiring.js` (36,207 B) both exceed `mix.js` (32,988 B). |
| 1 | Every cue twice (`.mp3`+`.webm`); ~520 cues; "deliver at most ~5 MB"; one format fetched per client | PARTLY CONFIRMED, figures **WRONG**, inference OVERSTATED | 517 paired stems confirmed (0 unpaired media stems; `LICENSES.md` aside). Single-format payload is 4,238,708 B (mp3) or 3,035,596 B (webm), not ~5 MB. Format choice is code, not mystery: `samples.js:110-117` picks webm iff `canPlayType('audio/webm; codecs="opus"')` says probably/maybe; `samples.js:182` — a webm client falls back to mp3 on failure, an mp3-only client never tries webm. The chosen format *is* recorded (`samples.js:325,368-372`, surfaced in `audio.stats`, `index.js:431-445`) — just never shown to the player. |
| 2 | Five beds each exactly 193,892 B mp3 (webm listed) = "one synth pad five times" | Sizes CONFIRMED; inference **WRONG** | All five mp3 = 193,892 B and webm sizes match §14 exactly. But SHA-256 of all five mp3s differ, webm sizes differ (113,481–119,885 B), and the generated table lists five *distinct* sources (`desertGrass`, `wharfWater`, `windGrass`, `hallTone`, `marinaWind`), distinct centroids/durations, all cut to the same 32 s loop (`loop:[0.12,32.12]`, `sampleFiles.js` amb rows). Identical CBR size = same duration grid, not same waveform. |
| 3 | Footstep bank: 6×8=48; size collapses prove one noise burst re-rendered | Count CONFIRMED; examples partly **WRONG**; inference OVERSTATED | 48 stems confirmed. Dirt×6 and sand×6 are all 3,092 B mp3 — correct. But `metal-1/2` are 1,940 B (not 1,556 B) and `tile-4` is 1,748 B (not 1,940 B); `concrete-6, metal-3/6, soft-3/4, tile-5, wood-4` at 1,940 B are correct. Hashes of dirt/sand/concrete variants all differ; webm sizes vary per variant. True structure (from `sampleFiles.js` step rows): one recorded walk per surface (one source key each: `stoneBoots`, `dirtSteps`, `wetSand`, …), 6 consecutive steps. |
| 4 | Announcer = exactly 10 one-variant `voice-*` clips; streaks 8,9,11–14,16–19 absent; no bomb-plant line | CONFIRMED (inventory) | Directory: exactly the 10 named stems ×2 formats. `recordedOnly.js:70-73` `VOICE_IDS` lists the same 10. `wiring.js:36-48` maps only streak5/6/7/10/15/20 + one-minute/tied/near-victory/lead-lost; no plant/defuse/site voice id exists in `wiring.js`. "Five voices / tied is a clock" (§1) not re-verified — needs listening. |
| 5 | `imp-*`: 11 surfaces; 3,860/3,140/3,380 B buckets span surfaces | Counts partly **WRONG**; inference OVERSTATED | 10 surfaces (dirt, flesh, glass, metal, plaster, rubber, sand, soft, stone, wood) ×3 = 30 stems, not 11. Buckets: 3,860 B (dirt×3, glass-2/3, plaster-1/3, sand-1/3) correct; 3,140 B correct for flesh×3 and wood-2 but **wrong for rubber-2/3 and wood-3 (3,380 B)**; 3,380 B correct for rubber×3, wood-1/3 — and `bounce-hard` is 3,380 B but is a `bounce-*` file, not `imp-*`. "Audibly identical" does not follow from bucket size (see Overstated). |
| 6 | 11 guns × `dist-*-1..4` + `shot-*-1..3`, plus synthesized Hydra; no far/indoor layer, no per-weapon tail differentiation; `mix.js` is the largest module | **WRONG** on tail/Hydra/largest; two cited sizes wrong | 11 recorded guns confirmed (incl. meridian, cinder). kr7 dist mp3 = 10,580/10,964/10,580/**10,388** (7,508 B is `dist-kr7-4.webm` — §14 mixes formats); meridian dist mp3 = 11,732/12,500/**11,732**/12,308 (11,716 B does not exist). Per-weapon differentiation *does* exist: `mix.js:143-145` `WEAPON_TAIL`, `mix.js:194-207` `GUN_VOICE` (rate/lp/gainDb/tailMul, 12 rows), `weaponMix` `mix.js:618-631`, per-shooter reverb-heat `tailFeed` `mix.js:155-157`, distant layers `gunfireLayers` `mix.js:262-267`, air absorption + LOS occlusion `player.js:160-174`. Hydra is **not** synthesized in the shipped game (Missed #1). |
| 7 | "48 `shell-*` casing files"; 27 pistol/rifle/shotgun casing cues | **WRONG** count | Disk: 31 shell stems = 27 hard/metal/wood×3×3 **plus** `shell-insert-1..4` (62 files with both formats). Neither 48 nor an unqualified 27. §14 also missed the deliberate throttle: `mix.js:634` `SHELL_MAX_PER_SECOND=4`, casing prio 1 (stolen first, `mix.js:106`), 15 m remote range, and soft-ground casings intentionally cut/silent (`recordedOnly.js:33-37`). |
| 8 | Music: six single-format `.ogg`, sizes …, victory "a snippet"; no fallback; machinery outweighs music | File facts CONFIRMED; "no fallback" **WRONG**; duration claim UNVERIFIED | All six sizes exact; only `.ogg` on disk. But `musicFiles.js:18-19,261-266,168-173` falls back to synthesized music on missing/error/refused file; there are **7** slots (`musicFiles.js:21` — `match` has no file on disk). `reactiveMusic.js` (11,908 B) is a lazy `import()` chunk (`index.js:246`), not boot machinery. 47,832 B ⇒ shorter is *not* proven: bytes ≠ duration without bitrate/decode. |
| 9 | Emitters: heading "four one-shots", body 3 files (`emit-ac/fire/generator`), sizes … | Body CONFIRMED; heading **WRONG** | Exactly 3 stems, 1 variant each; mp3 sizes 61,988 / 97,844 / 73,796 B exact. Loop seams are mitigated vs §14's "phase-identical": recorded loops carry loop points with margin (`loops.js:7-10,92-96`) and non-music slots start at a rotating offset (`loops.js:99-103`). Single-take risk itself stands. |
| 10 | `tinnitus-1.webm` (55,997 B) > mp3 (42,548 B) is "the one cue", every other pair webm<mp3 | Sizes CONFIRMED; generalization **WRONG** | Census: **64 of 517 stems** have webm > mp3 (e.g. `bolt-cycle-2`, `crack-1..4`, `dry-pistol-*`, `imp-metal-1`, `land-concrete-1`). The two spot examples §14 gives happen to be webm<mp3. |
| 11 | Vitals: `breath-1..4` 6,932 B, `gasp` 5,972 B, `heartbeat` 5,780 B = same template | Sizes CONFIRMED; inference OVERSTATED | All mp3 sizes exact; hashes all distinct and webm sizes differ per variant (breath webm 5,009–5,458 B, etc.). Same-grid encoding again, not proven same waveform. |
| 12 | 74/79.6 KB of hand-maintained data tables; drift possible, silent, "currently unchecked" | Sizes CONFIRMED (79,604 B); substance **WRONG** | `sampleFiles.js:1`: "Generated by tools/sfx/build.mjs: do not edit by hand." Measured drift today: **0 both ways** — 517 stems listed = 517 stems on disk. Tests pin it (`tests/audio-samples.test.js`, `tests/audio-world.test.js:43,154` stat the `.webm`s). `samples.js` (16,770 B) is loader logic, not a data table. Heading/body even disagree (74 vs 79.6 KB). |
| 13 | `recordedOnly.js` is "an admission" fencing synthesized Hydra/fallback layers | **WRONG** (inverted) | `recordedOnly.js:1-4`: these ids play *recording or nothing* — the fence excludes synth, it doesn't admit it. In the shipped game it barely matters: with fetch available, `bank` gets `recipes:null` for **every** id (`index.js:302`; "synth/ is for the tests, the tools and the dev pages", `index.js:1-6`, `bank.js:1-6`), so the gate only bites where recipes are handed in. |
| 14 | `zombieAudio.js` (5.8 KB) is "the smallest feature module" | Size CONFIRMED; superlative **WRONG** | 5,817 B correct, but `nodes.js` (810 B), `beats.js` (3,092 B), `killcam.js` (2,812 B), `vitals.js` (4,929 B), `loops.js` (5,434 B) are all smaller (synth/ smaller still). The placeholder-cue substance is, however, admitted in source: "no zombie recordings yet … cues ride the nearest recorded sounds" (`zombieAudio.js:1-6,11-22`; `hydra_hit`→`explosion:frag` line 18). |
| 15 | Voice chat: no spatialisation/TURN/ICE-error handling; swallowed `play()` | CONFIRMED | Remote audio is a bare `<audio autoplay>` element (`voiceChat.js:121-134`); the analyser exists only for the speaking poll. Only STUN, no TURN (`voiceChat.js:15`); no `onicecandidateerror`/`onconnectionstatechange` anywhere in the file; `played?.catch?.(()=>{})` at line 132. |
| 16 | Medal/sting/streak redundancy ≈ "45 files"; `sting-announce-bad` (2) | **WRONG** totals | Measured stems: `medal-*` 15, `streak-*` 15, `sting-*` 39. §14's own cited subset sums to ~60 stems, not ~45 (`sting-announce-bad` has **3** variants, all 6,644 B mp3). §14 also omits `sting-death/draw/start/victory/defeat`. Whether triggers overlap was not traced here. |
| 17 | "`ui-*` is eight files"; per-id variant counts; hover/tick duplication | Heading **WRONG**; counts CONFIRMED | 11 ids, **31 stems** (back4 click4 complete3 confirm4 error4 hover3 levelup1 tick2 toggle4 unlock1 xp1) — every per-id count in §14 is exact. 1,172 B examples exact (`ui-hover-1`, `ui-tick-1` mp3). Duplication is in fact stronger than stated: hover sources (`uiTick2,uiTick1,uiTick4`) and tick sources (`uiTick1,uiTick4`) overlap (`sampleFiles.js` ui rows). |
| 18 | ADS in/out: 6 files, 1.6–2.5 KB, outweigh objective sounds | CONFIRMED (facts) | `ads-in-1..3`/`ads-out-1..3` exist (mp3 1,940–2,516 B); ids wired (`samples.js:84`, `recordedOnly.js:46`). The comparative judgement is §14's, not a measurement. |
| 19 | No `*.wav` anywhere; lossy transients cost pre-echo; gunshots 3.8–12 KB ≈ 0.2–0.5 s | Fact CONFIRMED; rest OVERSTATED/UNVERIFIED | 0 `.wav` in `client/public` (audio is mp3/webm only; music ogg only). But files are *built* with 3 ms of pre-attack silence for codec pre-echo and decoder priming is trimmed (`samples.js:21-24,138-157`) — mitigation §14 missed. Duration-from-size was not decoded here. |
| 20 | `mix.js` (32,988 B) "joint-largest", no loudness target written down | **WRONG** | Not largest (see 0b). A loudness spec *is* written down: `docs/CONTRACT.md:7731` (−14 LUFS BS.1770), `:7847` (`FOLEY_REFERENCE_LUFS`), `:7875-7877` (per-family LUFS ladder, crest ceilings); `docs/MUSIC.md:77` (−14 LUFS integrated); measured-level rationale in `mix.js:129-133,186` and `wiring.js:105-106`. "No module named loudness" is not evidence of no spec. |

### Missed findings

1. **Hydra is silent in the shipped game — its intended Cinder fallback is dead code.**
   `player.js:79-81` intends `shot:hydra`/`distant:hydra` to
   fall back to Cinder's blast ("has no recording of its own yet: the Cinder's blast
   carries it"). But the fallback is `bank.get('shot:hydra') || …` and `bank.get`
   returns the (empty) Hydra record — it exists in `soundIndex.js:30-31` (6 variants)
   while `sampleFiles.js` has no `shot:hydra` and no `hydra` files exist. With
   `recipes:null` (`index.js:302`) that record is `silent` (`bank.js:98,248`), so
   firing/ hearing a Hydra emits nothing. §14's "single synthesized gun (Hydra)"
   describes the tests/tools recipe (`synth/weapons.js:144-149`), not the game.
2. **The synth tree is out of the shipped game — §14's census scope inverts several
   findings.** `synth/` (25 files, 173,455 B) serves tests/tools/dev pages only
   (`index.js:1-6`, `bank.js:1-6`); the one shipped import is the two reverb IRs
   (`graph.js:24`). §14 never states this split, so its Hydra (§14.6/13), "synth
   fallback layers" and module-count claims are built on the wrong corpus.
3. **Voice-stealing and headroom are engineered and pinned — §14 never mentions them.**
   32 voices (24 one-shot + 8 loop, `mix.js:15-19`); priority/level stealing
   (`mix.js:394-414`, steal fade `graph.js:30-32`); masking-aware early cut
   (`heardSeconds` `mix.js:370-379`, applied `graph.js:471-481`); compressor →
   limiter → trim → safety waveshaper ceiling (`graph.js:78-115`). This is the
   loudness/headroom story §14.20 claims is absent.
4. **Lifecycle: mute/hidden/dispose are handled for game audio — and voice chat
   bypasses all of it.** Context created suspended (`index.js:306-308`); mute fades
   all voices then suspends after 400 ms (`index.js:170-181`, `graph.js:527-531`);
   hidden tab → master 0 (`mix.js:75-77`, `index.js:364-367`); refused `resume()`
   re-asked on every gesture (`index.js:341-363`); full `dispose()` closes the
   context (`index.js:549-572`). Team voice runs on its own `AudioContext` + bare
   `<audio>` elements (`voiceChat.js:93-96,121-134,202`): game mute and tab-hidden
   do **not** silence teammates. §14.15 noted flatness, missed the bypass.
5. **Sample-loading lifecycle (and a head-of-line risk) is absent from §14.**
   Concurrency 3, max 12 in flight, 8 s patience / 30 s critical / 90 s give-up,
   3 attempts (`samples.js:27-43,267-322`); foley paused during match load
   (`index.js:376`, `samples.js:364-367`). A slow *critical* id holds one of only
   three slots for up to 30 s. Failures do reach devs (`onError` →
   `debug.reportError`, `index.js:100`, `samples.js:254`) — players just hear silence.
6. **Voice-chat robustness gaps beyond §13's list.** `createOffer`/`setRemoteDescription`/
   `createAnswer` are awaited with no `try/catch` (`voiceChat.js:152-155,268-272`) —
   unhandled rejections on signalling failure; no connection-state cleanup, so dead
   peers linger until the next roster diff; the speaking poll allocates a fresh
   `Uint8Array` per peer every 200 ms (`voiceChat.js:60-70,206-208`); `getUserMedia`
   sets echo-cancellation/noise-suppression but no `autoGainControl`/device choice
   (`voiceChat.js:195`); over-cap rosters tear down the *entire* mesh (`voiceChat.js:33`).
7. **Music runs through a build-generated manifest §14 never mentions.**
   `musicFiles.js:3`: slots are listed by `music/manifest.json` at build
   (`tools/music.mjs`). No `manifest.json` sits in `client/public/music/` (only 6 ogg +
   `LICENSES.md` + `tempo.json`), so file playback depends entirely on that build step;
   missing manifest ⇒ synthesized fallback (`musicFiles.js:183-196`). Also: the
   `<audio>` element + `createMediaElementSource` is single-use per play with a timed
   disconnect on release (`musicFiles.js:123-135,248-267`), and refusals retry 3×
   before falling back (`musicFiles.js:163-179`) — none of this is in §14.8.
8. **Runtime perspective is per-shot CPU work §14 missed.** Every remote shot does a
   `lineOfSight` raycast for occlusion (`player.js:104-116,237`); spatial voices steal
   the 10 HRTF strips first (`graph.js:378-391`); the cue queue drops silently when
   full (96) or stale by >0.25 s (`player.js:16-21,136-137,292`). On the HD 4000
   baseline this — not file counts — is the audio CPU story.
9. **Beds/emitters are dynamic, not static files.** Two bed slots + room tone, gust
   curve and cover-ducking/low-pass (`scene.js:84,109-111,339-350`); positional
   emitter loop strips (`loops.js:14,44-50`); zombie rasps capped to the nearest 4
   actors on a 2–5 s stagger (`zombieAudio.js:93-114`). §14.2/§14.9 describe file
   inventories where the shipped behaviour is a small state machine.
10. **UI-audio mitigations §14.17 missed:** hover/tick rate-limited to 45 ms
    (`index.js:517-523`); `ui:xp/unlock/complete` are recorded-or-silent by design
    until sampled (`index.js:32,516`). The hover/tick overlap is real (see #17) but
    the machine-gunning risk §14 implies is already guarded.

### Overstated inferences

- **Identical byte size ≠ identical waveform** (§14.2 beds, §14.3 steps, §14.5
  impacts, §14.11 vitals). All four families are fixed-duration-grid CBR encodes;
  hashes/webm sizes differ inside every "identical" bucket spot-checked. Claim
  requires decode + null/correlation test, which §14's own audit-gap note concedes
  was not done — yet the headlines ("one pad five times", "one noise burst
  re-rendered", "same template") assert it anyway.
- **Bytes ≠ duration** (§14.8 victory "snippet", §14.17 "≈ a few ms", §14.19
  "0.2–0.5 s"): no bitrate or decode measurement backs any of these.
- **"Half the bytes are dead" (§14.1)** is true per-client-per-load but the bank
  must ship both formats for a heterogeneous browser population; the honest cost
  is disk/precompress/upload (real), not "dead weight" delivered to players —
  and the payload is 4.24 MB max, not ~5 MB.
- **"No loudness target / no spec" (§14.20)** inferred from missing filenames;
  contradicted by CONTRACT/MUSIC LUFS lines and measured-level tables in code.
- **Audibility verdicts without listening** (steps "inaudible", impacts "do not
  identify the surface", beds "the same synth wash", "the fence guards a distinction
  the ear can't hear"): plausible hypotheses, presented as findings. The distinct
  per-surface sources/centroids in `sampleFiles.js` cut against the strongest forms.

### Unverifiable without listening (flagged plainly)

Which beds/steps/impacts/vitals actually sound alike; whether `victory.ogg` feels
like a snippet; whether clay/dirt/glass impacts are learnable; whether the five
announcer voices and the "clock" recording (§1) are as described; every
"player hears/sees" sentence in §14. Source and sizes can only bound these.

*Gaps (honest): no listening, no decode/null-test or waveform correlation (hash
equality was used only to disprove file identity, spot-checked on beds/steps/
vitals), no loudness re-measurement, no runtime profiling, §1/§13 cross-claims
taken as read except where §14 repeats them, mp3 bitrate inferred from size grids
rather than probed. Counts/sizes above were re-measured this session and match
Appendix A row-for-row.*
