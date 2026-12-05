# Music: adding your own tracks

BREACHLINE ships with a synthesised menu theme and synthesised stings for the
start and end of a match. Any track you drop in replaces the synthesised one
for its moment. Nothing else needs changing.

## 1. Where the files go

Put the files in `client/public/music/` (create the folder) and name each one
after its slot:

| File            | When it plays                                   | Length      | Loops |
|-----------------|-------------------------------------------------|-------------|-------|
| `menu.<ext>`    | Main menu and lobby                             | 2–4 min     | yes   |
| `match.<ext>`   | Under a live match, quietly (optional; most shooters leave this silent) | 3–5 min | yes |
| `victory.<ext>` | End screen after a win (about 10 s, then back to the lobby) | 20–40 s | yes |
| `defeat.<ext>`  | End screen after a loss                         | 20–40 s     | yes   |

`<ext>` can be `ogg`, `opus`, `m4a`, `mp3`, `webm`, `flac` or `wav`. If two
files share a slot, the first in that order wins. Prefer `.ogg` or `.m4a` at
160–192 kbps. They loop more cleanly than MP3 and stay small. Avoid `.wav`
and `.flac`, because every player has to download the whole file.

Then rebuild and restart: `npm run play`. The build writes
`music/manifest.json` listing what it found. Players must reload the page.

Levels: produced tracks are mastered much louder than the game's synth, so the
game plays them lower (menu 42 %, match 20 %, end screens 50 %, then the
**Music** slider in Settings → Sound, 35 % by default). Aim for about −14 LUFS
integrated when you export.

### Reactive match music (calm, lift, final)

Three more slots replace `match` with music that follows the match
(CONTRACT 9.11 "Reactive music"):

| File | When it plays |
|---|---|
| `calm.<ext>` | Normal play and the pre-round |
| `lift.<ext>` | You are on a streak of 3 or more, or you are MOST WANTED |
| `final.<ext>` | The last minute, or either side within 5 kills of the limit |

A state without its own file plays the one under it (final → lift → calm).
With none of the three, nothing plays in a match and the engine is never
downloaded. Add `tempo.json` beside them for bar-aligned crossfades:

```json
{ "calm": 96, "lift": { "bpm": 96, "beats": 4 }, "final": 110 }
```

Tracks with the same BPM are treated as stems of one piece: the next one picks
up at the same bar. Without a BPM the crossfade is 1.5 s. The music ducks under
gunfire, your kills and the medal sounds. Each plays at 22 %, then the slider.

To try a file before it ships, open the game with `?debug=1` and run
`__bl.exec('audio.musictry', 'lift')` in the console: a button appears to
choose a local file (or pass a URL and a BPM as the next two arguments).
`__bl.exec('audio.musicstate', 'final')` holds a state; with no argument the
match decides again.

## 2. Licence check (important for a product)

Before shipping, read the terms of the tool you generate with. Many AI music
services only grant commercial rights on a paid plan, and some keep ownership.
Keep the receipt or plan page for each track you ship. Don't upload or
reference commercial game soundtracks in your prompts.

## 3. Prompts

All prompts are in **D minor**, the key the game's own stings and menu theme use,
so your tracks and the in-game cues sit together. Paste one prompt per track.
Generate several takes and keep the best.

### Menu (main menu and lobby, loop)

> Instrumental only, no vocals. Modern tactical-shooter main-menu theme, 96 BPM,
> D minor, 3 minutes, built to loop seamlessly (the ending flows back into the
> opening). Atmospheric and confident, not aggressive: wide analog synth pads,
> a muted plucked synth arpeggio in eighth notes, deep sub bass, soft
> cinematic percussion with brushed hi-hats and a distant low tom pattern, a
> sparse glassy bell melody on top. Clean, spacious mix with a long reverb.
> Builds gently in the middle with a tighter drum groove, then settles back.
> No risers, no drops, no brass, no choir.

Variation, darker:

> Instrumental, no vocals. Dark ambient electronic menu loop for a military
> shooter, 90 BPM, D minor, 3 minutes, seamless loop. Slow-evolving pads,
> pulsing filtered bass on the off-beat, ticking clock-like percussion, tense
> but calm, sparse piano notes with heavy reverb. Polished, minimal, no lead
> melody that repeats too often, no brass.

### Match (optional, very quiet under gameplay)

> Instrumental, no vocals. Low-intensity background bed for a competitive
> shooter, 100 BPM, D minor, 4 minutes, seamless loop. Mostly texture: muted
> pulsing synth bass, soft filtered percussion, occasional airy pad swells.
> Leaves the 1–5 kHz range empty so footsteps and gunfire stay clear. No
> melody, no vocals, no big hits, no builds.

### Victory (end screen after a win)

> Instrumental, no vocals. Short triumphant victory theme for a tactical
> shooter, 100 BPM, D major (a lift from D minor), 30 seconds. Opens on a
> punchy cinematic impact with a bright synth chord stab, then a confident
> driving groove with big drums, warm pads and a soaring glassy synth lead
> that resolves on D major. Modern, clean, celebratory but not cheesy. No
> brass fanfare, no choir. Ends so that it can loop.

### Defeat (end screen after a loss)

> Instrumental, no vocals. Short reflective defeat theme for a tactical
> shooter, 80 BPM, D minor, 30 seconds. Soft low impact, then slow warm pads
> moving D minor → B-flat major 7 → D minor (add 9), a gentle piano or bell
> melody falling D-A-F-D, subtle filtered percussion. Melancholic and
> dignified, not depressing or harsh. No brass, no dissonant stabs. Ends so
> that it can loop.

## 4. Trying it out

Settings → Audio → **Sound check** plays the hit, kill, medal, match-start,
victory and defeat sounds at your current levels. A dropped-in victory or
defeat track replaces the sting at the end of a real match. Play one against
bots to hear it.
