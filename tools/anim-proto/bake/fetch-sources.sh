#!/usr/bin/env bash
# Fetch the source motion the bake reads into ./src (not committed):
#   CMU Graphics Lab Motion Capture Database (mocap.cs.cmu.edu), BVH conversion mirrored on GitHub
#   Quaternius Universal Animation Library, Standard (CC0), from OpenGameArt
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p src/cmu src/ual1
for c in 16_45 78_24 78_29; do
  d=$(printf "%03d" $((10#${c%_*})))
  curl -sfL "https://raw.githubusercontent.com/una-dinosauria/cmu-mocap/master/data/$d/$c.bvh" -o "src/cmu/$c.bvh"
done
curl -sfL https://opengameart.org/sites/default/files/universal_animation_librarystandard.zip -o src/ual1.zip
unzip -q -o src/ual1.zip -d src/ual1
rm -f src/ual1.zip
ls -R src | head -20
