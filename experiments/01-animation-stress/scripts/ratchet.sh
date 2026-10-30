#!/usr/bin/env bash
# Step 1 ratchet: runs a sequence of (scope, fps, load) phases, each DUR seconds, separated
# by a GAP of blank keys so the camera recording segments itself. Phase boundaries are
# logged with wall-clock ms to evidence/phases-<ts>.tsv for lining up against the video.
set -euo pipefail
cd "$(dirname "$0")/.."
DUR=${DUR:-8}; GAP=${GAP:-2}
ts=$(date -u +%Y-%m-%dT%H-%M-%SZ)
out="evidence/phases-$ts.tsv"
now() { node -e 'console.log(Date.now())'; }
phase() { # scope fps load
  scripts/control.sh none 1 1 png both gap >/dev/null; sleep "$GAP"
  if [ "$3" = load ]; then scripts/load.sh start >/dev/null; sleep 1; fi
  printf "%s\t%s\t%s\t%s\t%s\n" "$(now)" start "$1" "$2" "$3" >> "$out"
  scripts/control.sh "$1" "$2" 24 png both "$1-$2-$3" >/dev/null
  sleep "$DUR"
  printf "%s\t%s\t%s\t%s\t%s\n" "$(now)" end "$1" "$2" "$3" >> "$out"
  if [ "$3" = load ]; then scripts/load.sh stop >/dev/null; fi
}
printf "%s\t%s\n" "$(now)" "ratchet-begin" >> "$out"
for load in none load; do
  for scope in one row keys all; do
    for fps in 10 20 30 60; do phase "$scope" "$fps" "$load"; done
  done
done
scripts/control.sh none 1 1 png both gap >/dev/null
printf "%s\t%s\n" "$(now)" "ratchet-end" >> "$out"
echo "phases -> $out"
