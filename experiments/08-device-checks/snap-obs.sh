#!/bin/zsh
# Grab the camera preview from the OBS window (not the screen device) into
# evidence/<name>.jpg, 1200 px wide, so a still can be taken while ffmpeg is
# recording the screen: a second avfoundation capture blocks until the first ends.
# Usage: ./snap-obs.sh <name> [obs-window-id]
id=${2:-15923}
mkdir -p out
tmp=out/snap-obs.png  # overwritten by every snap; out/ is not committed
screencapture -x -o -l $id $tmp || exit 1
ffmpeg -hide_banner -loglevel error -i $tmp -vf "crop=1657:1013:578:66,scale=1200:-2" -q:v 5 -update 1 -y "evidence/$1.jpg"
