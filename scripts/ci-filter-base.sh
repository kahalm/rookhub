#!/usr/bin/env bash
###############################################################################
# Vergleichsstand fuer den Pfadfilter eines master-Laufs von docker.yml.
#
# Der Filter baut nur, was sich geaendert hat — geaendert gegenueber dem letzten Stand, dessen Images
# wirklich entstanden sind. Das ist der Commit des juengsten GRUENEN master-Laufs (Push oder Handstart;
# Images haengen hinter dem Test-Gate). Gegen den Vorgaenger-Commit verglichen, fehlten nach einem roten
# oder ersetzten Lauf dessen Images, bis zufaellig wieder jemand denselben Bereich anfasst.
#
# Schreibt nach $GITHUB_OUTPUT:
#   base=<40 Hex>  Vergleichsstand (liegt danach lokal vor)
#   base=all       kein verlaesslicher Stand (kein gruener Lauf, API gestoert, Commit nicht holbar):
#                  alles bauen und testen — lieber einmal zu viel als ein altes Image
# Endet immer mit 0: eine gestoerte API macht den Lauf nicht rot, nur laenger.
#
# Braucht GH_TOKEN mit `actions: read`. Test: scripts/tests/test_ci_filter_base.sh
###############################################################################
set -uo pipefail

attempts=3
pause="${CI_FILTER_RETRY_SECONDS:-5}"

finish() {
  echo "base=$1" >> "$GITHUB_OUTPUT"
  echo "$2"
  exit 0
}

# `status=success` grenzt schon ein; das jq prueft es an der Antwort noch einmal (die Suche der API ist nicht exakt).
query="repos/$GITHUB_REPOSITORY/actions/workflows/docker.yml/runs?branch=master&status=success&per_page=30"
newest='[.workflow_runs[] | select(.head_branch == "master" and .conclusion == "success"
         and (.event == "push" or .event == "workflow_dispatch"))] | sort_by(.run_started_at) | last | .head_sha // empty'

sha=""
for try in $(seq "$attempts"); do
  if sha=$(gh api "$query" --jq "$newest"); then break; fi
  sha=""
  [ "$try" = "$attempts" ] && finish all "::warning::Laeufe nicht abrufbar — dieser Lauf baut alles."
  sleep "$((pause * try))"
done

[[ "$sha" =~ ^[0-9a-f]{40}$ ]] || finish all "::notice::Kein gruener master-Lauf gefunden — dieser Lauf baut alles."
git fetch --no-tags --quiet --depth=1 origin "$sha" \
  || finish all "::warning::Vergleichsstand $sha nicht holbar — dieser Lauf baut alles."
finish "$sha" "::notice::Pfadfilter vergleicht mit $sha (letzter gruener master-Lauf)."
