#!/usr/bin/env bash
# pruefkette.sh: die Frontend-Jobs der CI, die Sweep-Tests und die Backend-Tests einmal lokal, auf dem Endstand.
#
# Aufruf: pruefkette.sh [--nur schritt,… [--nach <log-ordner>]] [--ohne-backend] [--log <ordner>] [--liste] [--trocken]
#         pruefkette.sh --pruefe-stand <log-ordner>
#
#   --nur a,b            nur diese Schritte (Namen aus --liste), z. B. nach einer Korrektur die roten
#   --nach <ordner>      Teillauf an den vorigen Lauf binden: die Ergebnisse der übrigen Schritte kommen von dort, samt dem
#                        Stand, auf dem sie liefen. Ohne das belegt ein Teillauf nichts für den Push
#   --ohne-backend       dotnet test auslassen; --pruefe-stand verlangt es dann trotzdem
#   --log <ordner>       Protokolle hierhin; Vorgabe: $UI_REVIEW_DIR/pruefkette/<Zeitstempel>
#   --liste              Namen der Schritte ausgeben
#   --trocken            nur ausgeben, welche Befehle je Schritt liefen
#   --pruefe-stand <o>   belegt vor dem Push, dass JEDER Schritt der ganzen Kette in seinem letzten Lauf (<o> und die mit --nach
#                        verbundenen davor) grün war und sich seither nichts geändert hat, was ihn betrifft (betrifft() unten).
#                        Sonst Exitcode 1, mit dem Aufruf für die fehlenden Schritte
#
# Schritte: node-tests, ratschen, changelog-json, build-app (samt Vorrendern), build-hubs, test-<projekt>,
# test-<projekt>-ci (dieselben Tests im Chrome aus CHROME_BIN_CI), sweep-tests (samt den Tests dieses Skills), backend.
#
# Die Kette bricht beim ersten Rot NICHT ab: ein Lauf zeigt alle Fehler. Protokollordner: je Schritt <schritt>.log,
# „status“ (je Schritt: Name | Exitcode | Dauer | Kurzfassung; letzte Zeile GRUEN oder ROT: <schritte>), „stand“
# (HEAD und Fingerabdruck), „stand.dateien“, dazu „ergebnisse“ und staende/ (je Schritt Exitcode und Stand, auch von --nach).
#
# Streng nacheinander: nebeneinander oder unter Last antwortet der Browser nicht mehr auf den Ping von Karma, und der
# Lauf bricht mit „Disconnected … ping timeout“ ab, ohne dass ein Test rot wäre. Deshalb hält die Kette auch die
# Bausperre, auf die selbstpruefung.sh wartet.
#
# Der Fingerabdruck ist der Inhalt des Arbeitsbaums samt neuen Dateien, ohne changelog.ts und changelog-data.ts
# (Version und Changelog kommen nach der Kette). Ein Commit allein ändert ihn nicht, ein Pull mit fremden Änderungen schon.
#
# backend läuft, sobald sich gegenüber origin/master oder im Arbeitsbaum etwas außerhalb von .claude geändert hat: die
# Backend-Tests lesen auch Oberflächen (Schriften, Manifeste, index.html, i18n, einzelne .ts), nginx.conf, Compose, docs, tools.
#
# NICHT dabei sind die CI-Jobs für die Integrationstests gegen MariaDB, scripts/tests, tools/dev-seed, den Bau der
# .NET-Werkzeuge und die Engine-Provider: wer dort etwas ändert, lässt sie gesondert laufen (.github/workflows/test.yml).
#
# Umgebung: UI_REVIEW_DIR (Prüfordner, Vorgabe .ui-review im Repo), CHROME_BIN_CI (zweite Chrome-Fassung, die der CI).
# Exitcodes: 0 grün bzw. Stand belegt · 1 rot bzw. Stand nicht belegt · 2 falscher Aufruf
set -uo pipefail
# shellcheck source=gemeinsam.sh
. "$(dirname "${BASH_SOURCE[0]}")/gemeinsam.sh"

HUBS=(turnier kidhub leaguehub clubhub)
SCHRITTE=(node-tests ratschen changelog-json build-app build-hubs
  test-app test-turnier test-kidhub test-leaguehub test-clubhub
  test-app-ci test-turnier-ci test-kidhub-ci test-leaguehub-ci test-clubhub-ci
  sweep-tests backend)

TROCKEN='' LOG='' NUR='' NACH='' OHNE_BACKEND='' SCHRITT_RC=0 ROTER_BEFEHL='' PROTOKOLL=''

# ------------------------------------------------------------------------------------------------ Stand
# Schreibt HEAD und Fingerabdruck nach $1 und die Dateiliste nach $1.dateien. Eigener Index und eigene Objektablage:
# Index und Objekte des Repos bleiben unberührt.
stand_schreiben() {
  local ziel="$1" tmp objekte rc
  tmp="$(mktemp -d)" || return 1
  objekte="$(cd "$REPO" && realpath "$(git rev-parse --git-path objects)")"
  (
    cd "$REPO" || exit 1
    # -p: an der Uhrzeit des Index erkennt git Dateien, die gleich nach dem Eintragen noch einmal geändert wurden.
    cp -p "$(git rev-parse --git-path index)" "$tmp/index" 2> /dev/null
    mkdir -p "$tmp/objects"
    export GIT_INDEX_FILE="$tmp/index" GIT_OBJECT_DIRECTORY="$tmp/objects" GIT_ALTERNATE_OBJECT_DIRECTORIES="$objekte"
    git add -A . 2> /dev/null || exit 1
    git rm -q --cached --ignore-unmatch -- src/frontend/app/src/environments/changelog.ts \
      src/frontend/app/src/environments/changelog-data.ts || exit 1
    git ls-files -s > "$ziel.dateien" || exit 1
    baum="$(git write-tree)" || exit 1
    printf 'head=%s\nbaum=%s\n' "$(git rev-parse HEAD)" "$baum" > "$ziel"
  ); rc=$?
  rm -rf "$tmp"
  return "$rc"
}
baum_aus() { sed -n 's/^baum=//p' "$1"; }

# betrifft <schritt> <datei>: kann eine Änderung an dieser Datei das Ergebnis des Schritts ändern? Im Zweifel ja. Die Tabelle
# in SKILL.md (5c) ist die Kurzfassung davon.
betrifft() {
  local p="${1%-ci}" d=src/frontend/app
  case "$1" in
    node-tests) return 0 ;;                                                                # liest quer durchs Repo, dauert Sekunden
    backend) case "$2" in .claude/*) return 1 ;; *) return 0 ;; esac ;;
    sweep-tests)                                                                           # prüft auch Angular-Routen und die CI-Jobs
      case "$2" in "$d"/*|tools/ui-sweep/*|.claude/skills/ui-design-check/*|.github/workflows/test.yml) return 0 ;; *) return 1 ;; esac ;;
  esac
  [[ "$2" == "$d"/* ]] || return 1
  p="${p#test-}"; p="${p#build-}"
  case "$1" in
    test-app|test-app-ci|build-hubs|ratschen|changelog-json) return 0 ;;                   # test-app liest die Quelltexte aller Oberflächen
  esac
  # Ordner, die nur einer Oberfläche gehören (src-kidhub, public-kidhub …), betreffen die übrigen nicht.
  [[ ! "${2#"$d"/}" =~ ^(src|public)-([a-z]+)/ ]] || [ "${BASH_REMATCH[2]}" = "$p" ]
}

# Dateien, in denen sich zwei Dateilisten (stand.dateien) unterscheiden.
abweichend() { diff "$1" "$2" | sed -n 's/^[<>]//p' | cut -f 2 | sort -u; }

pruefe_stand() {
  local ordner="$1" jetzt geaendert schritt rc baum datei fehlt=() aus=()
  [ -f "$ordner/ergebnisse" ] && [ -f "$ordner/stand" ] || { echo "Kein Lauf der Kette in $ordner."; return 1; }
  jetzt="$(mktemp -d)"
  stand_schreiben "$jetzt/stand" || { rm -rf "$jetzt"; echo 'Der jetzige Stand lässt sich nicht bestimmen.'; return 1; }
  for schritt in "${SCHRITTE[@]}"; do
    rc='' baum=''
    read -r rc baum <<< "$(sed -n "s/^$schritt //p" "$ordner/ergebnisse" | tail -1)"
    if [ "${rc:--}" = - ]; then
      if [ -n "$(warum_uebersprungen "$schritt")" ]; then aus+=("$schritt")
      else fehlt+=("$schritt"); echo "$schritt: nicht gelaufen."; fi
      continue
    fi
    if [ "$rc" != 0 ]; then fehlt+=("$schritt"); echo "$schritt: zuletzt rot."; continue; fi
    [ -f "$ordner/staende/$baum" ] || { fehlt+=("$schritt"); echo "$schritt: Stand des Laufs unbekannt."; continue; }
    geaendert=''
    while read -r datei; do
      [ -n "$datei" ] && betrifft "$schritt" "$datei" && geaendert+="$datei"$'\n'
    done <<< "$(abweichend "$ordner/staende/$baum" "$jetzt/stand.dateien")"
    [ -n "$geaendert" ] || continue
    fehlt+=("$schritt")
    geaendert="${geaendert%$'\n'}"
    echo "$schritt: lief auf einem anderen Stand, abweichende Dateien: $(wc -l <<< "$geaendert") ($(head -5 <<< "$geaendert" | paste -sd ' '))."
  done
  rm -rf "$jetzt"
  [ ${#aus[@]} -eq 0 ] || echo "Übersprungen: $(komma "${aus[@]}")"
  if [ ${#fehlt[@]} -gt 0 ]; then
    echo "Stand NICHT belegt. Nachholen: pruefkette.sh --nur $(komma "${fehlt[@]}") --nach $(zeige "$ordner")"
    return 1
  fi
  echo 'Stand belegt: jeder Schritt der Kette war in seinem letzten Lauf grün und hat alles gesehen, was ihn betrifft.'
}

# ------------------------------------------------------------------------------------------------ Befehle
# Einen Befehl ausführen (Ausgabe ins Protokoll des Schritts) oder mit --trocken zeigen. Ein Fehler färbt den Schritt rot,
# der Schritt läuft weiter; wo der Rest ohne den Befehl sinnlos ist, steht „|| return“.
lauf() {
  local rc
  if [ -n "$TROCKEN" ]; then echo "  $(zeige "$@")"; return 0; fi
  echo "> $(zeige "$@")" >> "$PROTOKOLL"
  kind_lauf "$@" >> "$PROTOKOLL" 2>&1; rc=$?
  if [ "$rc" -ne 0 ] && [ "$SCHRITT_RC" -eq 0 ]; then SCHRITT_RC=$rc; ROTER_BEFEHL="$(zeige "$@" | cut -c1-120)"; fi
  return "$rc"
}
protokoll_klar() { sed 's/\x1b\[[0-9;]*[A-Za-z]//g' "$PROTOKOLL" | tr '\r' '\n'; }

node_tests() {
  local t gefunden=''
  cd "$APP" || return
  for t in scripts/*.test.mjs; do
    [ -f "$t" ] || continue
    gefunden=1
    lauf node --test "$t"
  done
  [ -n "$gefunden" ]
}

ratschen() {
  cd "$APP" || return
  lauf node scripts/eslint-ratchet.mjs
  lauf node scripts/stylelint-ratchet.mjs
}

changelog_json() { cd "$APP" && lauf node scripts/changelog-json.mjs; }

build_app() {
  local d=dist/app/browser
  cd "$APP" || return
  lauf node scripts/changelog-json.mjs || return   # ng build löst kein prebuild aus
  lauf npx ng build app --configuration=production || return
  lauf node scripts/prerender-landing.mjs || return
  lauf grep -q 'your chess training in one place' $d/landing.html
  lauf grep -q 'RookHub – dein Schachtraining an einem Ort' $d/landing-de.html
  lauf grep -q 'application/ld+json' $d/feature-woodpecker.html
  lauf grep -q 'application/ld+json' $d/feature-de-live-boards.html
  lauf grep -q '<loc>https://rookhub.org/de/features/woodpecker</loc>' $d/sitemap.xml
  lauf grep -q '^Disallow: /$' $d/robots.txt
  lauf grep -q '<loc>https://rookhub.org/</loc>' $d/sitemap.xml
  lauf test -s $d/assets/changelog.json
  lauf node -e "const n=require('./dist/app/browser/ngsw.json'); const g=n.assetGroups.filter(g=>g.urls.includes('/assets/changelog.json')); if(g.length!==1||g[0].installMode!=='lazy'||g[0].updateMode!=='lazy'){console.error('changelog.json nicht (nur) in einer lazy-Gruppe:',g.map(x=>x.name));process.exit(1)}"
}

build_hubs() {
  local p
  cd "$APP" || return
  for p in "${HUBS[@]}"; do lauf npx ng build "$p" --configuration=production; done
}

ng_test() { cd "$APP" && lauf npx ng test "$1" --watch=false --browsers=ChromeHeadlessNoSandbox; }
ng_test_ci() { cd "$APP" && lauf env CHROME_BIN="$CHROME_BIN_CI" npx ng test "$1" --watch=false --browsers=ChromeHeadlessNoSandbox; }

sweep_tests() {
  cd "$SWEEP" || return
  lauf node --test ./*.test.mjs
  cd "$HIER" && lauf node --test ./*.test.mjs
}

backend() {
  local dotnet
  dotnet="$(command -v dotnet || echo "$HOME/.dotnet/dotnet")"
  # 9>&-: der Bauserver von dotnet lebt nach dem Lauf weiter und hielte sonst die Bausperre.
  cd "$REPO/tests/RookHub.Api.Tests" && lauf "$dotnet" test 9>&-
}

backend_geaendert() {
  local basis datei
  basis="$(git -C "$REPO" merge-base origin/master HEAD 2> /dev/null)" || return 0   # kein Vergleichsstand: lieber prüfen
  while read -r datei; do
    [ -n "$datei" ] && betrifft backend "$datei" && return 0
  done <<< "$(git -C "$REPO" diff --name-only "$basis"; git -C "$REPO" ls-files --others --exclude-standard)"
  return 1
}

# Grund, aus dem ein Schritt entfällt; leer = er läuft.
warum_uebersprungen() {
  case "$1" in
    test-*-ci)
      [ -f "${CHROME_BIN_CI:-}" ] && [ -x "$CHROME_BIN_CI" ] || echo 'CHROME_BIN_CI zeigt auf keine ausführbare Datei' ;;
    backend)
      if [ -n "$OHNE_BACKEND" ]; then echo '--ohne-backend'
      elif [ -z "$NUR" ] && ! backend_geaendert; then echo 'keine Änderung außerhalb von .claude'; fi ;;
  esac
}

ausfuehren() {
  local p="${1#test-}"
  case "$1" in
    node-tests) node_tests ;;
    ratschen) ratschen ;;
    changelog-json) changelog_json ;;
    build-app) build_app ;;
    build-hubs) build_hubs ;;
    test-*-ci) ng_test_ci "${p%-ci}" ;;
    test-*) ng_test "$p" ;;
    sweep-tests) sweep_tests ;;
    backend) backend ;;
  esac
}
braucht_ng() { case "$1" in build-*|test-*) return 0 ;; *) return 1 ;; esac; }

kurzfassung() {
  local aus=''
  case "$1" in
    test-*) aus="$(protokoll_klar | grep -E '^TOTAL|Executed [0-9]+ of [0-9]+' | tail -1 | cut -c1-120)" ;;
    node-tests|sweep-tests)
      aus="$(protokoll_klar | awk '($1 == "ℹ" || $1 == "#") && ($2 == "pass" || $2 == "fail") { n[$2] += $3; da = 1 }
        END { if (da) printf "pass %d fail %d", n["pass"], n["fail"] }')" ;;
    backend) aus="$(protokoll_klar | grep -E 'Failed: +[0-9]+, Passed: +[0-9]+' | tail -1 | cut -c1-160)" ;;
  esac
  [ "$SCHRITT_RC" -eq 0 ] || aus+="${aus:+; }rot: $ROTER_BEFEHL"
  echo "$aus"
}

komma() { local IFS=,; echo "$*"; }

# ------------------------------------------------------------------------------------------------ Ablauf
main() {
  local schritt auswahl=() gewaehlt=() rot=() aus=() grund beginn sperre='' ende baum
  while [ $# -gt 0 ]; do
    case "$1" in
      -h|--help) hilfe; exit 0 ;;
      --liste) printf '%s\n' "${SCHRITTE[@]}"; exit 0 ;;
      --trocken) TROCKEN=1 ;;
      --ohne-backend) OHNE_BACKEND=1 ;;
      --nur|--nach|--log|--pruefe-stand)
        [ $# -ge 2 ] && [ -n "$2" ] || falscher_aufruf "$1 braucht einen Wert"
        case "$1" in
          --nur) NUR="$2" ;;
          --nach) NACH="${2%/}" ;;
          --log) LOG="$2" ;;
          *) pruefe_stand "${2%/}"; exit ;;
        esac
        shift ;;
      *) falscher_aufruf "unbekannte Option $1" ;;
    esac
    shift
  done

  if [ -n "$NACH" ]; then
    [ -n "$NUR" ] || falscher_aufruf '--nach gibt es nur zusammen mit --nur'
    [ -f "$NACH/ergebnisse" ] || falscher_aufruf "--nach: kein Lauf der Kette in $NACH"
  fi
  if [ -n "$NUR" ]; then
    IFS=',' read -ra gewaehlt <<< "$NUR"
    for schritt in "${gewaehlt[@]}"; do
      [[ " ${SCHRITTE[*]} " == *" $schritt "* ]] || falscher_aufruf "unbekannter Schritt „$schritt“"
      grund="$(warum_uebersprungen "$schritt")"
      [ -z "$grund" ] || falscher_aufruf "„$schritt“ verlangt, entfiele aber: $grund"
    done
    for schritt in "${SCHRITTE[@]}"; do [[ ",$NUR," == *",$schritt,"* ]] && auswahl+=("$schritt"); done
  else
    auswahl=("${SCHRITTE[@]}")
  fi

  if [ -n "$TROCKEN" ]; then
    for schritt in "${auswahl[@]}"; do
      grund="$(warum_uebersprungen "$schritt")"
      echo "$schritt${grund:+ (übersprungen: $grund)}"
      [ -n "$grund" ] || ausfuehren "$schritt"
    done
    exit 0
  fi

  LOG="${LOG:-$PRUEFORDNER/pruefkette/$(date +%Y%m%d_%H%M%S)}"
  mkdir -p "$LOG" && LOG="$(cd "$LOG" && pwd)" || exit 2
  [ ! -e "$LOG/status" ] || falscher_aufruf "in $LOG liegt schon ein Lauf"
  export CI=1 DOTNET_CLI_TELEMETRY_OPTOUT=1 DOTNET_NOLOGO=1 DOTNET_CLI_UI_LANGUAGE=en
  for schritt in "${auswahl[@]}"; do braucht_ng "$schritt" && sperre=1; done
  if [ -n "$sperre" ]; then
    bau_sperren
    rm -rf "$(bau_merker)"   # ab hier gehört dist/ der Kette
    trap cache_leeren EXIT
  fi
  # Erst nach dem Warten auf die Sperre: geprüft wird, was JETZT im Baum liegt.
  stand_schreiben "$LOG/stand" || { echo 'Der Stand lässt sich nicht bestimmen.' >&2; exit 1; }
  : > "$LOG/status"
  baum="$(baum_aus "$LOG/stand")"
  mkdir -p "$LOG/staende"
  if [ -n "$NACH" ]; then
    cp "$NACH/staende/"* "$LOG/staende/"
    while read -r schritt grund; do
      [[ " ${auswahl[*]} " == *" $schritt "* ]] || echo "$schritt $grund"
    done < "$NACH/ergebnisse" > "$LOG/ergebnisse"
  fi
  cp "$LOG/stand.dateien" "$LOG/staende/$baum"
  melde() { echo "$*" | tee -a "$LOG/status"; }
  echo "Protokolle: $LOG"
  [ -z "$NUR" ] || melde "Teillauf (--nur): geprüft wurden nur $(komma "${auswahl[@]}")"

  for schritt in "${auswahl[@]}"; do
    grund="$(warum_uebersprungen "$schritt")"
    if [ -n "$grund" ]; then
      melde "$schritt | übersprungen | 0 s | $grund"
      aus+=("$schritt")
      echo "$schritt -" >> "$LOG/ergebnisse"
      continue
    fi
    PROTOKOLL="$LOG/$schritt.log"; SCHRITT_RC=0; ROTER_BEFEHL=''; beginn=$SECONDS
    : > "$PROTOKOLL"
    braucht_ng "$schritt" && cache_leeren
    ausfuehren "$schritt" 2>> "$PROTOKOLL" || [ "$SCHRITT_RC" -ne 0 ] || { SCHRITT_RC=1; ROTER_BEFEHL='Ordner oder Testdateien fehlen'; }
    braucht_ng "$schritt" && cache_leeren
    melde "$schritt | $SCHRITT_RC | $((SECONDS - beginn)) s | $(kurzfassung "$schritt")"
    echo "$schritt $SCHRITT_RC $baum" >> "$LOG/ergebnisse"
    [ "$SCHRITT_RC" -eq 0 ] || rot+=("$schritt")
  done

  ende="$(mktemp -d)"
  if stand_schreiben "$ende/stand" && [ "$(baum_aus "$LOG/stand")" != "$(baum_aus "$ende/stand")" ]; then
    melde 'Achtung: der Baum wurde während des Laufs geändert, --pruefe-stand verlangt die betroffenen Schritte noch einmal.'
  fi
  rm -rf "$ende"
  [ ${#aus[@]} -eq 0 ] || melde "Übersprungen: $(komma "${aus[@]}")"
  if [ ${#rot[@]} -eq 0 ]; then melde GRUEN; exit 0; fi
  melde "ROT: $(komma "${rot[@]}")"
  exit 1
}
main "$@"
