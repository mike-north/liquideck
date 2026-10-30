#!/usr/bin/env bash
# Backlog probe: each phase animates for DUR seconds then stops; the long gap after it lets the
# camera see how long the keys keep changing after the plugin stopped sending (queue drain).
set -euo pipefail
cd "$(dirname "$0")/.."
ts=$(date -u +%Y-%m-%dT%H-%M-%SZ); out="evidence/phases-$ts.tsv"
now() { node -e 'console.log(Date.now())'; }
phase() { # scope fps target texture dur gap label
  printf "%s\t%s\t%s\t%s\t%s\n" "$(now)" start "$1" "$2" "$7" >> "$out"
  scripts/control.sh "$1" "$2" 24 png "$3" "$7" "$4" >/dev/null; sleep "$5"
  printf "%s\t%s\t%s\t%s\t%s\n" "$(now)" end "$1" "$2" "$7" >> "$out"
  scripts/control.sh none 1 1 png both gap >/dev/null; sleep "$6"
}
printf "%s\t%s\n" "$(now)" "drain-begin" >> "$out"
phase keys 60 both true 10 45 drain-keys60-tex
phase keys 15 both true 15 20 sustain-keys15-tex
phase keys 20 both true 15 20 sustain-keys20-tex
phase keys 25 both true 15 20 sustain-keys25-tex
phase keys 30 both false 10 25 flat-keys30
phase keys 30 hardware true 10 25 hwonly-keys30-tex
phase all 10 both true 10 25 all10-tex-fresh
phase keys 60 both false 10 30 drain-keys60-flat
printf "%s\t%s\n" "$(now)" "drain-end" >> "$out"
echo "phases -> $out"
