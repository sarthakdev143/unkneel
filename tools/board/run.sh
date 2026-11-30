#!/usr/bin/env bash
# Candidate board jobs, for a GitHub runner only (job.yml):
#   gh workflow run job --ref board-proto -f build=true -f command="bash tools/board/run.sh clips-test" -f artifacts="board-out/**"
# Sub-commands: clips-test | clips | audio-survey | audio-build
set -euo pipefail
cd "$(dirname "$0")/../.."
export CHROME="${CHROME:-/usr/bin/google-chrome}"
export UNKNEEL_GL="${UNKNEEL_GL:-swiftshader}"
need=""
command -v ffmpeg >/dev/null || need="$need ffmpeg"
if [ -n "$need" ]; then sudo apt-get update -q && sudo apt-get install -y -q --no-install-recommends $need; fi
ffmpeg -version | head -1
mkdir -p board-out
icons() {
  # game-icons.net (CC BY 3.0), fetched at run time; never committed
  local d=tools/board/overlay/icons
  mkdir -p "$d"
  for p in skoll/rank-1 skoll/rank-2 skoll/rank-3 lorc/headshot skoll/headshot delapouite/sergeant lorc/laurels lorc/skull-crack; do
    curl -fsSL "https://raw.githubusercontent.com/game-icons/icons/master/$p.svg" -o "$d/$(echo "$p" | tr / _).svg"
  done
  ls "$d"
}
case "${1:-}" in
  clips-test)
    node tools/board/clip.mjs stills --out=board-out
    node tools/board/clip.mjs bg --out=board-out --map=drydock --name=drydock
    ;;
  clips)
    icons
    for size in ${BOARD_SIZES:-1280x720}; do
      w=${size%x*}; h=${size#*x}
      timeout 50m node tools/board/clip.mjs bg --out=board-out --map="${BOARD_MAP:-drydock}" --name="bg-$w" --w="$w" --h="$h" --quality="${BOARD_QUALITY:-high}" ${BOARD_POSE:+--pose=$BOARD_POSE} ${BOARD_EXTRA:+--extra=$BOARD_EXTRA}
      timeout 20m node tools/board/clip.mjs overlay --out=board-out --bg="bg-$w" --w="$w" --h="$h" --treatments="${BOARD_TREATMENTS:-a,b,c}"
    done
    rm -rf board-out/ov
    ;;
  audio-survey|audio-build)
    python3 -m venv /tmp/boardenv
    /tmp/boardenv/bin/pip install -q --disable-pip-version-check numpy pillow
    /tmp/boardenv/bin/python -I tools/board/audio.py "${1#audio-}" tools/board/sources.json board-out
    ;;
  voice)
    command -v 7z >/dev/null || { sudo apt-get update -q && sudo apt-get install -y -q --no-install-recommends p7zip-full; }
    python3 -m venv /tmp/boardenv
    /tmp/boardenv/bin/pip install -q --disable-pip-version-check numpy pillow faster-whisper
    /tmp/boardenv/bin/python -I tools/board/voice.py tools/board/voice.json board-out
    rm -rf board-out/voice-src board-out/_seg.wav
    ;;
  *) echo "usage: run.sh clips-test|clips|audio-survey|audio-build|voice"; exit 2 ;;
esac
ls -la board-out
