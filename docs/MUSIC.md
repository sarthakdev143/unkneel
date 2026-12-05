# Music: the tracks the game ships, and how to replace them

UNKNEEL's music is **recorded music**, never synthesised and never generated: the house's rule is
"recorded or silent", and the owner said it again on 2026-12-06 ("good bg music"). The tracks below
are one CC0 pack, cut and mastered by the game's own build.

## 1. What ships

| Slot | Pack track | When it plays | Length |
||---|---|---|---|
| `menu` | Title | The main menu and the lobby, looped | 120 s |
| `calm` | Airy | Under a match: normal play and the pre-round | 56 s |
| `lift` | Pulse | Under a match: a life streak of 3 or more, or MOST WANTED | 64 s |
| `final` | Urgent | Under a match: the last minute, or either side near the score limit | 50 s |
| `victory` | Victory | The results after a win | 4.4 s |
| `defeat` | Transmission | The results after a loss | 40 s |

There is no `match` bed: in a match the three reactive slots play, one at a time, and the engine
crossfades between them (CONTRACT 9.11 "Reactive music").

The pack is **Dark Sci-Fi Audio Pack** by **SRG774** (OpenGameArt), **CC0 1.0 Universal**:
public domain, no attribution required, no restriction on commercial use. The licence is in
`client/public/music/LICENSES.md`, and the game's own licence page (Settings → About → Licences)
lists it.

## 2. Replacing a track

Put a file in `client/public/music/` named after its slot (`menu.ogg`, `calm.ogg`, `lift.ogg`,
`final.ogg`, `victory.ogg`, `defeat.ogg`, and `match.ogg` if you ever want a plain bed), then
rebuild. The build writes `music/manifest.json`, listing what it found; the game fetches that and
streams the file. Players must reload the page.

`<ext>` can be `ogg`, `opus`, `m4a`, `mp3`, `webm`, `flac` or `wav`. Two rules worth keeping:

- **Ogg Vorbis or Opus**, if the track loops: they carry the encoder's priming in the file, so the
  loop has no gap. MP3 and AAC do not, and the loop ticks every time round.
- **Not too long**: the whole set is a player-facing payload, and the menu's 120 s loop is the
  biggest file at 1.1 MB. The budget is in `tests/music-files.test.js`.

### A track with a beat

The reactive slots crossfade over 1.5 s, because the shipped beds have no beat a grid can explain
(the build measures it: `tools/music/measured.json`). If you drop in a track that *does* have a
steady pulse, put its tempo beside it in `client/public/music/tempo.json`:

```json
{ "calm": 96, "lift": { "bpm": 96, "beats": 4 }, "final": 110 }
```

Then the switch waits for the next bar line and fades over one bar, and tracks of the same tempo
pick up at the same place in the bar (stems of one piece).

## 3. Loudness

Every track is mastered at **-14 LUFS integrated** (BS.1770) and peaks below -1.5 dBFS, so the
slot gains in `client/src/audio/musicFiles.js` set the mix and nothing else does:

| Slot | Gain |
|---|---|
| `menu` | 0.42 |
| `calm`, `lift`, `final` | 0.22 |
| `victory`, `defeat` | 0.5 |

The **Music** slider in Settings → Sound (35 % by default) is the player's own level on top of that.

## 4. For a maintainer: the pipeline

```
node tools/music/fetch.mjs --out <dir>      # download the pack, after reading its licence off the page
node tools/music/build.mjs --sources <dir>  # cut, master and encode the slots into client/public/music/
```

The fetch **reads the licence from the pack's page** and refuses anything but CC0, so a file whose
licence was never checked cannot reach the game. The build is deterministic: the same sources give
the same bytes.

It measures what it made and writes `tools/music/measured.json` (the loudness, the peak, the size,
the measured tempo of each track), which `tests/music-files.test.js` pins.

Each loop is cut at the point where the music after the cut matches the music at its head, and the
two are joined with an equal-power crossfade (the pack's own note: *"for the absolute smoothest
loops and transitions, I recommend applying a slight crossfade element when looping these tracks"*).

## 5. Trying a file before it ships

Open the game with `?debug=1` and run `__bl.exec('audio.musictry', 'lift')` in the console: a button
appears to choose a local file (or pass a URL and a BPM as the next two arguments).
`__bl.exec('audio.musicstate', 'final')` holds a state; with no argument the match decides again.

## 6. What is not allowed

- **No generated music.** No AI music service, no synthesised stems: the owner's rule is recorded
  or silent, and a generated track has no licence the player can ship with.
- **No licence that restricts use.** CC0 only, the same as the recorded sounds. The fetch reads the
  licence off the page and stops on anything else.
