#!/bin/zsh
# Grab one frame of the OBS preview region (LG display, screen 1) into evidence/<name>.jpg,
# downscaled to 1200 px wide so the still is small enough to commit.
# Usage: ./snap.sh <name>
ffmpeg -hide_banner -loglevel error -f avfoundation -capture_cursor 0 -framerate 30 -pixel_format nv12 -i "9:none" -frames:v 8 -vf "crop=1656:1012:1162:128,scale=1200:-2" -q:v 5 -update 1 -y "evidence/$1.jpg"
