#!/usr/bin/env bash
# Starts (or stops) a CPU burn on every core. Usage: scripts/load.sh start|stop
set -euo pipefail
case "${1:-start}" in
  start)
    n=$(sysctl -n hw.ncpu)
    for i in $(seq 1 "$n"); do (yes > /dev/null &) ; done
    echo "started $n yes-loops"; sleep 1; ps -o %cpu= -p "$(pgrep -d, yes)" | awk '{s+=$1} END {print "total %cpu", s}';;
  stop) pkill -x yes || true; echo stopped;;
esac
