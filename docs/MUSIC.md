# Music: the tracks the game ships, and how to replace them

UNKNEEL's music is **recorded music**, never synthesised and never generated: the house's rule is
"recorded or silent", and the owner said it again on 2026-12-06 ("good bg music"). The tracks below
are real recordings from two sources, cut and mastered by the game's own build.

## 1. What ships

| Slot | Track | Source | When it plays | Length |
|---|---|---|---|---|
| `menu` | Dark Fog | Kevin MacLeod (CC BY 4.0) | The main menu and the lobby, looped | 40.6 s |
| `calm` | Stay the Course | Kevin MacLeod (CC BY 4.0) | Under a match: normal play and the pre-round | 32 s |
| `lift` | Satiate | Kevin MacLeod (CC BY 4.0) | Under a match: a life streak of 3 or more, or MOST WANTED | 37.3 s |
| `final` | Long Time Coming | Kevin MacLeod (CC BY 4.0) | No longer plays (removed 2026-12-10: the last-minute music annoyed the owner); the file stays on disk unused | 46 s |
| `victory` | Victory | SRG774's pack (CC0) | The results after a win | 4.4 s |
| `defeat` | Transmission | SRG774's pack (CC0) | The results after a loss | 40 s |

The first four are the owner's picks (2026-12-07): he chose them by ear, on the listening board, from
twelve beds. The last two are the end-of-match stings, which the pack has always carried.

There is no `match` bed: in a match the two reactive slots play, one at a time, and the engine
crossfades between them (CONTRACT 9.11 "Reactive music").

## The licences

Two sources, and each one's licence was read on its own page before the file was downloaded
(`tools/music/fetch.mjs` stops on anything it cannot check):

- **Kevin MacLeod** (incompetech.com), **Creative Commons: By Attribution 4.0**. The licence asks
  for a credit, and the credit is given: one line per track, exactly as the track's own page gives
  it, printed in `client/public/music/LICENSES.md` and in the game's own licence page (Settings →
  About → Licences).

  > "Dark Fog" Kevin MacLeod (incompetech.com) Licensed under Creative Commons: By Attribution 4.0 License http://creativecommons.org/licenses/by/4.0/

- **Dark Sci-Fi Audio Pack** by **SRG774** (OpenGameArt), **CC0 1.0 Universal**: the two
  end-of-match stings. Public domain: no attribution is required, and the pack asks for a mention.

## 2. Replacing a track

Put a file in `client/public/music/` named after its slot (`menu.ogg`, `calm.ogg`, `lift.ogg`,
`final.ogg`, `victory.ogg`, `defeat.ogg`, and `match.ogg` if you ever want a plain bed), then
rebuild. The build writes `music/manifest.json`, listing what it found; the game fetches that and
streams the file. Players must reload the page.

`<ext>` can be `ogg`, `opus`, `m4a`, `mp3`, `webm`, `flac` or `wav`. Two rules worth keeping:

- **Ogg Vorbis or Opus**, if the track loops: they carry the encoder's priming in the file, so the
  loop has no gap. MP3 and AAC do not, and the loop ticks every time round.
- **Not too long**: the whole set is a player-facing payload, and the final bed is the biggest file
  at 463 KB. The budget is in `tests/music-files.test.js`.

### A track with a beat

The three beds under a match carry a tempo, so a switch from one to the next lands on a bar line
and fades over one bar instead of cutting across the music. The tempo is the **track's own**: the
recording carries it in its tempo tag (TBP) and the track's page names it, and the fetch checks
the two against each other before the file is used. It is never guessed.

`tools/music/build.mjs` writes `client/public/music/tempo.json` from the slot table
(`tools/music/sources.mjs`), and the build records in `tools/music/measured.json` both the tempo
that ships and what its own beat measurement found (on a dense electronic mix the measurement is
often a subdivision of the real tempo, so it is kept for the record and not used).

Dropping in your own track with a beat: put the file in `client/public/music/` under a slot name
and write the tempo beside it in `client/public/music/tempo.json`:

```json
{ "calm": 96, "lift": { "bpm": 96, "beats": 4 }, "final": 110 }
```

Then the switch waits for the next bar line and fades over one bar, and tracks of the same tempo
pick up at the same place in the bar (stems of one piece).

## 3. Loudness

Every track is mastered at **-14 LUFS integrated** (BS.1770) and stays below -0.3 dBFS, so the slot
gains in `client/src/audio/musicFiles.js` set the mix and nothing else does:

| Slot | Gain |
|---|---|
| `menu`, `victory`, `final` | 1.0 |
| `defeat` | 0.9 |
| `lift` | 0.9 |
| `calm` | 0.8 |

The **Music** slider in Settings → Sound (35 % by default) is the player's own level on top of that.

## 4. For a maintainer: the pipeline

```
node tools/music/fetch.mjs --out <dir>      # download the recordings, after reading each licence off its page
node tools/music/build.mjs --sources <dir>  # cut, master and encode the slots into client/public/music/
```

The fetch **reads the licence from each source's page** and refuses anything but CC0 or CC BY 4.0
(with the credit the licence names), so a file whose licence was never checked cannot reach the
game. For the MacLeod tracks it also reads the recording's own tempo tag and checks it against the
tempo the slot table declares.

The build cuts each loop at the place its slot names (`start`, in seconds into the recording), joins
it with an equal-power crossfade so the file loops without a click, masters it and encodes it. It
is deterministic: the same sources give the same bytes. A slot with no `start` of its own (the pack's
two stings) is cut where the material after the cut matches the material at its head.

It measures what it made and writes `tools/music/measured.json` (the loudness, the peak, the size,
the tempo and the seam of each track), which `tests/music-files.test.js` pins.

## 5. Trying a file before it ships

Open the game with `?debug=1` and run `__unkneel.exec('audio.musictry', 'lift')` in the console: a button
appears to choose a local file (or pass a URL and a BPM as the next two arguments).
`__unkneel.exec('audio.musicstate', 'lift')` holds a state; with no argument the match decides again.

## 6. What is not allowed

- **No generated music.** No AI music service, no synthesised stems: the owner's rule is recorded
  or silent, and a generated track has no licence the player can ship with.
- **No licence that restricts use.** CC0, or CC BY with the credit shown in full. The fetch reads
  the licence off the page and stops on anything else.
