#!/usr/bin/env bash
###############################################################################
# Oberflaechen-Tests eines Projekts mehrmals, jedes Mal in anderer zufaelliger Reihenfolge — fuer die Suche nach
# zufaellig ausfallenden Tests (.github/workflows/flaky-tests.yml).
#
#   scripts/flaky-frontend.sh <projekt> <laeufe> <ausgabeordner> [verzoegerung-ms]
#
# Je Lauf eine JSON-Datei (karma.conf.js, KARMA_RESULT). Rote Tests sind hier das ERGEBNIS, kein Fehler: das Skript endet
# mit 0, bewertet wird in scripts/flaky_report.py. Ein Lauf ohne Ergebnis (Browser weg, Bau kaputt) wird als abgebrochen
# vermerkt — sonst saehe er in der Liste gruen aus.
###############################################################################
set -uo pipefail

project="${1:?Projekt fehlt}"; runs="${2:?Zahl der Laeufe fehlt}"; out="${3:?Ausgabeordner fehlt}"; delay="${4:-0}"
mkdir -p "$out"; out="$(cd "$out" && pwd)"
cd "$(dirname "${BASH_SOURCE[0]}")/../src/frontend/app" || exit 2

for ((i = 1; i <= runs; i++)); do
  seed=$(( (RANDOM * 32768 + RANDOM) % 99999 + 1 ))
  file="$out/karma-$project-$seed-$delay.json"
  echo "::group::$project, Lauf $i von $runs, Startwert $seed, Verzoegerung $delay ms"
  KARMA_SEED=$seed KARMA_DELAY_MS=$delay KARMA_RESULT=$file \
    npx ng test "$project" --watch=false --browsers=ChromeHeadlessNoSandbox || true
  echo "::endgroup::"
  [ -s "$file" ] || printf '{"seed":"%s","delayMs":%s,"passed":0,"failed":[],"aborted":true}' "$seed" "$delay" > "$file"
done
