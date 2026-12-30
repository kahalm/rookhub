#!/usr/bin/env bash
###############################################################################
# Test fuer scripts/ci-filter-base.sh — laeuft gegen Fake-`gh` und Fake-`git` (kein Netz).
# Prueft:
#   1. Vergleichsstand = Commit des juengsten GRUENEN master-Laufs (push oder Handstart)
#   2. alles Unklare (kein Lauf, API-Fehler, kein SHA, Commit nicht holbar) → `all` = alles bauen
#   3. die Abfrage wird begrenzt wiederholt und endet immer mit Exit 0
#
# Braucht jq (wie `gh --jq`).
###############################################################################
set -u

here="$(cd "$(dirname "$0")" && pwd)"
SCRIPT="${1:-$here/../ci-filter-base.sh}"
[ -r "$SCRIPT" ] || { echo "FAIL: $SCRIPT nicht lesbar"; exit 1; }

sandbox="$(mktemp -d)"
trap 'rm -rf "${sandbox:?}"' EXIT
mkdir -p "$sandbox/bin"
export FAKE="$sandbox"

cat > "$sandbox/bin/gh" <<'FAKE_GH'
#!/usr/bin/env bash
# Fake-gh: `gh api <pfad> --jq <ausdruck>`; die ersten $FAKE_GH_FAILS Aufrufe scheitern.
echo "$*" | tr '\n' ' ' >> "$FAKE/gh.log"; echo >> "$FAKE/gh.log"
[ "$(wc -l < "$FAKE/gh.log")" -le "${FAKE_GH_FAILS:-0}" ] && { echo "HTTP 503" >&2; exit 1; }
expr=""
while [ $# -gt 0 ]; do [ "$1" = "--jq" ] && expr="$2"; shift; done
jq -r "$expr" "$FAKE/runs.json"
FAKE_GH
cat > "$sandbox/bin/git" <<'FAKE_GIT'
#!/usr/bin/env bash
echo "$*" >> "$FAKE/git.log"
exit "${FAKE_GIT_EXIT:-0}"
FAKE_GIT
chmod +x "$sandbox/bin/gh" "$sandbox/bin/git"

A="$(printf 'a%.0s' $(seq 40))"; B="$(printf 'b%.0s' $(seq 40))"; C="$(printf 'c%.0s' $(seq 40))"
fails=0

# run <Name> <erwartet> <erwartete gh-Aufrufe> [VAR=wert …]
run() {
  local name="$1" want="$2" calls="$3"; shift 3
  : > "$sandbox/gh.log"; : > "$sandbox/git.log"; : > "$sandbox/out"
  env PATH="$sandbox/bin:$PATH" GITHUB_REPOSITORY=o/r GITHUB_OUTPUT="$sandbox/out" CI_FILTER_RETRY_SECONDS=0 "$@" \
    bash "$SCRIPT" > "$sandbox/log" 2>&1
  local code=$? got n
  got="$(cat "$sandbox/out")"; n="$(wc -l < "$sandbox/gh.log")"
  if [ "$code" = 0 ] && [ "$got" = "base=$want" ] && [ "$n" = "$calls" ]; then
    echo "ok   $name"
  else
    echo "FAIL $name: Exit $code, Ausgabe '$got' (erwartet base=$want), gh-Aufrufe $n (erwartet $calls)"
    sed 's/^/     /' "$sandbox/log"; fails=$((fails + 1))
  fi
}

lauf() { # sha branch event conclusion zeit
  printf '{"head_sha":"%s","head_branch":"%s","event":"%s","conclusion":"%s","run_started_at":"%s"}' "$@"
}
runs() { local IFS=,; echo "{\"workflow_runs\":[$*]}" > "$sandbox/runs.json"; }

runs "$(lauf "$C" master push failure 2026-01-03T10:00:00Z)" "$(lauf "$B" master push success 2026-01-02T10:00:00Z)" \
     "$(lauf "$A" master push success 2026-01-01T10:00:00Z)"
run "roter Lauf dazwischen: verglichen wird mit dem letzten gruenen" "$B" 1
grep -q "fetch .*$B" "$sandbox/git.log" || { echo "FAIL Vergleichsstand wird nicht geholt"; fails=$((fails + 1)); }
grep -q "workflows/docker.yml/runs?.*branch=master.*status=success" "$sandbox/gh.log" \
  || { echo "FAIL Abfrage nicht auf gruene master-Laeufe eingeschraenkt"; fails=$((fails + 1)); }

runs "$(lauf "$A" master workflow_dispatch success 2026-01-03T10:00:00Z)" "$(lauf "$B" master push success 2026-01-02T10:00:00Z)"
run "Handstart auf master zaehlt (er baut alles)" "$A" 1

runs "$(lauf "$C" v1.2.3 push success 2026-01-04T10:00:00Z)" "$(lauf "$C" master pull_request success 2026-01-03T10:00:00Z)" \
     "$(lauf "$B" master push success 2026-01-02T10:00:00Z)"
run "Tag-Lauf und andere Ausloeser zaehlen nicht" "$B" 1

runs
run "kein gruener Lauf: alles bauen" all 1
runs "$(lauf "kein-sha" master push success 2026-01-02T10:00:00Z)"
run "Antwort ohne gueltigen SHA: alles bauen" all 1
runs "$(lauf "$B" master push success 2026-01-02T10:00:00Z)"
run "Commit nicht holbar: alles bauen" all 1 FAKE_GIT_EXIT=128
run "API einmal gestoert: zweiter Versuch" "$B" 2 FAKE_GH_FAILS=1
run "API dauerhaft gestoert: nach drei Versuchen alles bauen" all 3 FAKE_GH_FAILS=99

[ "$fails" = 0 ] || { echo "$fails Fehler"; exit 1; }
echo "alle Faelle gruen"
