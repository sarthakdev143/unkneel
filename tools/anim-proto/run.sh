#!/usr/bin/env bash
# Runner job (.github/workflows/job.yml): rebake the clips from their sources, capture the prototype side by
# side in software GL, encode it, and keep the small outputs in anim-out/keep for the artifact.
#   gh workflow run job --ref anim-proto -f command="bash tools/anim-proto/run.sh" -f artifacts="anim-out/keep/**"
set -euo pipefail
cd "$(dirname "$0")/../.."
OUT=anim-out
KEEP=$OUT/keep
mkdir -p "$OUT/frames" "$KEEP/sheets" "$KEEP/segments"
sudo apt-get update -qq >/dev/null && sudo apt-get install -y -qq ffmpeg fonts-dejavu-core >/dev/null
# Rebake from the sources when they can be fetched; otherwise keep the committed clips.json.
if bash tools/anim-proto/bake/fetch-sources.sh > "$KEEP/fetch.log" 2>&1; then
  node tools/anim-proto/bake/bake.mjs > "$KEEP/bake.log" 2>&1 || echo "bake failed, committed clips kept" >> "$KEEP/bake.log"
  git diff --stat -- tools/anim-proto/page/clips.json >> "$KEEP/bake.log" || true
fi
export CHROME="${CHROME:-$(command -v google-chrome || command -v google-chrome-stable)}"
export UNKNEEL_GL=swiftshader
npx vite --config tools/anim-proto/vite.config.mjs > "$KEEP/vite.log" 2>&1 &
VITE=$!
trap 'kill $VITE 2>/dev/null || true' EXIT
for i in $(seq 1 90); do curl -sf http://127.0.0.1:5199/ >/dev/null && break; sleep 1; done
node tools/anim-proto/capture.mjs "$OUT/frames" --url="http://127.0.0.1:5199/${ANIM_PAGE:-}" | tee "$KEEP/capture.log"
cp "$OUT"/frames/*.json "$OUT/frames/console.log" "$KEEP/"
ENC="-c:v libx264 -preset slow -crf 18 -pix_fmt yuv420p -movflags +faststart"
ffmpeg -nostdin -loglevel error -y -framerate 30 -i "$OUT/frames/f%04d.png" $ENC "$KEEP/candidates.mp4"
# every frame, numbered, 4x6 tiles of 320x180
FONT=/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf
ffmpeg -nostdin -loglevel error -y -framerate 30 -i "$OUT/frames/f%04d.png" -vf "scale=320:180,drawtext=fontfile=$FONT:text='%{eif\:n\:d}':x=4:y=4:fontsize=16:fontcolor=yellow:box=1:boxcolor=black@0.6,tile=4x6" "$KEEP/sheets/full_%02d.png"
# feet, every frame, 2x8 tiles (round 3: the side-on row is the top half, so its feet band is y 190-350)
if [ -n "${ANIM_PAGE:-}" ]; then
  ffmpeg -nostdin -loglevel error -y -framerate 30 -i "$OUT/frames/f%04d.png" -vf "crop=1280:160:0:190,scale=960:120,drawtext=fontfile=$FONT:text='%{eif\:n\:d}':x=4:y=4:fontsize=16:fontcolor=yellow:box=1:boxcolor=black@0.6,tile=2x8" "$KEEP/sheets/feet_%02d.png"
  # head-on at 15 m: both runners cropped (200x140 each), every frame, 4x8 tiles
  ffmpeg -nostdin -loglevel error -y -framerate 30 -i "$OUT/frames/f%04d.png" -filter_complex "[0:v]split[a][b];[a]crop=200:140:220:470[l];[b]crop=200:140:860:470[r];[l][r]hstack,drawtext=fontfile=$FONT:text='%{eif\:n\:d}':x=4:y=4:fontsize=14:fontcolor=yellow:box=1:boxcolor=black@0.6,tile=4x8" "$KEEP/sheets/head_%02d.png"
else
  ffmpeg -nostdin -loglevel error -y -framerate 30 -i "$OUT/frames/f%04d.png" -vf "crop=1280:330:0:390,scale=640:165,drawtext=fontfile=$FONT:text='%{eif\:n\:d}':x=4:y=4:fontsize=16:fontcolor=yellow:box=1:boxcolor=black@0.6,tile=2x8" "$KEEP/sheets/feet_%02d.png"
fi
# one clip per segment, same encoder settings (they concatenate with -c copy)
node -e '
const { segs } = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
segs.forEach((s, i) => console.log(i, Math.round(s.t0 * 30), Math.round(s.dur * 30)));
' "$OUT/frames/metrics.json" | while read -r i start count; do
  ffmpeg -nostdin -loglevel error -y -start_number "$start" -framerate 30 -i "$OUT/frames/f%04d.png" -frames:v "$count" $ENC "$KEEP/segments/seg_$i.mp4" < /dev/null
done
ls -la "$KEEP" "$KEEP/segments" | head -40
