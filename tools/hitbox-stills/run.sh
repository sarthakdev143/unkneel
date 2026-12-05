#!/usr/bin/env bash
# Runner job (.github/workflows/job.yml): stills of a remote soldier crouching, standing, going down and rising,
# with the server's head hit sphere drawn, for this branch (after) and for main's animator (before).
#   gh workflow run job --ref hitbox-sync -f command="bash tools/hitbox-stills/run.sh" -f artifacts="hitbox-out/keep/**"
# MODE=v2 (bash tools/hitbox-stills/run.sh v2): the still crouch and the crouch-walk, side-on and head-on from 10 m;
# v3: still crouch, crouch-walk and its stop, down and rise.
set -euo pipefail
MODE="${1:-}"
cd "$(dirname "$0")/../.."
OUT=hitbox-out
KEEP=$OUT/keep
mkdir -p "$KEEP"
sudo apt-get update -qq >/dev/null && sudo apt-get install -y -qq ffmpeg fonts-dejavu-core >/dev/null
export CHROME="${CHROME:-$(command -v google-chrome || command -v google-chrome-stable)}"
export UNKNEEL_GL=swiftshader
npx vite --config tools/hitbox-stills/vite.config.mjs > "$KEEP/vite.log" 2>&1 &
VITE=$!
trap 'kill $VITE 2>/dev/null || true' EXIT
for i in $(seq 1 90); do curl -sf http://127.0.0.1:5198/ >/dev/null && break; sleep 1; done
node tools/hitbox-stills/capture.mjs "$OUT/after" "AFTER (hitbox-sync)" "$MODE" | tee "$KEEP/after.log"
# before: main's animator and locomotion (the only two files the fix changes)
git fetch -q --depth=1 origin main
for f in client/src/models/character/animator.js client/src/models/character/locomotion.js; do git show "FETCH_HEAD:$f" > "$f"; done
sleep 2
node tools/hitbox-stills/capture.mjs "$OUT/before" "BEFORE (main)" "$MODE" | tee "$KEEP/before.log"
git checkout -- client/src/models/character/animator.js client/src/models/character/locomotion.js
cp "$OUT/after/data.json" "$KEEP/after.json"
cp "$OUT/before/data.json" "$KEEP/before.json"
ENC="-c:v libx264 -preset slow -crf 18 -pix_fmt yuv420p -movflags +faststart"
# before (top) over after (bottom), half size, every frame
ffmpeg -nostdin -loglevel error -y -framerate 30 -i "$OUT/before/f%04d.png" -framerate 30 -i "$OUT/after/f%04d.png" -filter_complex "[0:v]scale=960:540[a];[1:v]scale=960:540[b];[a][b]vstack" $ENC "$KEEP/before-after.mp4"
# every frame as contact sheets: before and after side by side per tile
ffmpeg -nostdin -loglevel error -y -framerate 30 -i "$OUT/before/f%04d.png" -framerate 30 -i "$OUT/after/f%04d.png" -filter_complex "[0:v]scale=480:270[a];[1:v]scale=480:270[b];[a][b]hstack,tile=2x6" "$KEEP/sheet_%02d.png"
ls -la "$KEEP"
if [ "$MODE" = v2 ] || [ "$MODE" = v3 ]; then
  # full-size before (top) / after (bottom) pairs. v2: the settled still crouch, then the crouch-walk at several
  # stride phases. v3: still crouch, crouch-walk (two stride phases), its stop (easing, settled), down (going, settled), rise.
  FRAMES="0044 0060 0065 0070 0075 0080 0100 0104 0108 0112 0116 0120"
  [ "$MODE" = v3 ] && FRAMES="0045 0075 0082 0095 0112 0130 0155 0168"
  for f in $FRAMES; do
    ffmpeg -nostdin -loglevel error -y -i "$OUT/before/f$f.png" -i "$OUT/after/f$f.png" -filter_complex "[0:v][1:v]vstack" "$KEEP/pair_$f.png" < /dev/null
  done
  ls -la "$KEEP"
fi
