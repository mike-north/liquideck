#!/usr/bin/env bash
# Writes control.json for the running plugin. Usage:
#   scripts/control.sh <scope> <fps> [frames] [format] [target] [run-label]
set -euo pipefail
cd "$(dirname "$0")/.."
scope=${1:-none}; fps=${2:-10}; frames=${3:-24}; format=${4:-png}; target=${5:-both}; run=${6:-"$scope-$fps-$format-$target"}; texture=${7:-true}
cat > com.liquideck.lab.anim.sdPlugin/control.json <<JSON
{ "scope": "$scope", "fps": $fps, "frames": $frames, "format": "$format", "keySize": 96, "target": "$target", "texture": $texture, "run": "$run" }
JSON
echo "control -> $(cat com.liquideck.lab.anim.sdPlugin/control.json)"
