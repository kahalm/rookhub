# shellcheck shell=bash
# Gemeinsame Bausteine von selbstpruefung.sh, pruefkette.sh und basislauf.sh. Wird eingebunden, nicht aufgerufen.
#
# Sperren (flock, im Prüfordner unter sperren/):
#   bau    Bauen und Karma: dist/ und .angular/cache gibt es je Arbeitskopie nur einmal, und zwei ng-Läufe
#          nebeneinander bringen den Rechner an die Speichergrenze.
#   sweep  ein laufender Sweep: zwei Läufe teilen sich die Drossel der API und den Speicher. Ein Sweep, der ohne
#          diese Skripte gestartet wurde, hält die Sperre nicht; ihn findet pgrep.

HIER="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(git -C "$HIER" rev-parse --show-toplevel)" || { echo 'Kein git-Repo.' >&2; exit 2; }
APP="$REPO/src/frontend/app"
SWEEP="$REPO/tools/ui-sweep"
PRUEFORDNER="${UI_REVIEW_DIR:-$REPO/.ui-review}"
case "$PRUEFORDNER" in
  '~/'*) PRUEFORDNER="$HOME/${PRUEFORDNER:2}" ;;
  /*) ;;
  *) PRUEFORDNER="$PWD/$PRUEFORDNER" ;;
esac
MIN_SPEICHER_MB=6144
TAKT="${UI_WARTE_TAKT:-30}"          # Sekunden zwischen zwei Blicken beim Warten (nur die Tests setzen sie kürzer)
SWEEP_MAX_S="${UI_WARTE_MAX:-1800}"  # so lange wartet die Selbstprüfung höchstens auf einen fremden Sweep (ebenso)

# Kopfkommentar des aufrufenden Skripts als Hilfe ausgeben.
hilfe() { awk 'NR > 1 { if (!/^#/) exit; sub(/^# ?/, ""); print }' "$0"; }

falscher_aufruf() { echo "Falscher Aufruf: $* (siehe --help)" >&2; exit 2; }

# Befehl so zeigen, wie man ihn tippen würde.
zeige() {
  local a aus='' schlicht='^[A-Za-z0-9_./=:,@%+*-]+$' q="'\\''"
  for a in "$@"; do
    [[ "$a" =~ $schlicht ]] || a="'${a//"'"/"$q"}'"
    aus+="${aus:+ }$a"
  done
  echo "$aus"
}

speicher_mb() { LC_ALL=C free -m | awk '/^Mem:/ { print $7 }'; }
speicher_reicht() { local mb; mb="$(speicher_mb)"; [ "${mb:-0}" -ge "$MIN_SPEICHER_MB" ]; }

cache_leeren() { rm -rf "$APP/.angular/cache"; }

fremder_sweep() { pgrep -f '^([^ ]*/)?node [^ ]*sweep[.]mjs' > /dev/null; }

# sweep_sperren <höchstens Sekunden, 0 = ohne Grenze>: wartet, bis kein Sweep läuft, und hält dann Deskriptor 8.
# Endet mit 1, wenn die Zeit um ist.
sweep_sperren() {
  local max="$1" beginn=$SECONDS gemeldet=''
  mkdir -p "$PRUEFORDNER/sperren"
  exec 8> "$PRUEFORDNER/sperren/sweep"
  while true; do
    if flock -n 8; then
      fremder_sweep || return 0
      flock -u 8
    fi
    [ -n "$gemeldet" ] || { echo "Ein anderer Sweep läuft, warte (alle $TAKT s ein Blick)."; gemeldet=1; }
    if [ "$max" -gt 0 ] && [ $((SECONDS - beginn)) -ge "$max" ]; then return 1; fi
    sleep "$TAKT"
  done
}
sweep_freigeben() { flock -u 8; }

# Hält Deskriptor 9 bis zum Ende des Skripts. ng-Läufe erben ihn: überlebt einer das Skript (SIGKILL), bleibt dist/
# gesperrt, bis auch er fertig ist.
bau_sperren() {
  mkdir -p "$PRUEFORDNER/sperren"
  exec 9> "$PRUEFORDNER/sperren/bau"
  flock -n 9 || { echo 'Ein anderer Bau oder Testlauf ist dran, warte.'; flock 9; }
}

# Merker guter Bauten (siehe selbstpruefung.sh), je Arbeitskopie getrennt: mehrere Kopien teilen sich den Prüfordner.
bau_merker() { echo "$PRUEFORDNER/bau/$(printf '%s' "$REPO" | cksum | cut -d ' ' -f 1)"; }

# kind_lauf <befehl …>: führt den Befehl als eigene Prozessgruppe aus und wartet. Wird das Skript mit TERM, INT oder HUP
# beendet, endet der laufende Bau oder Sweep mit ihm, sonst liefe er als Waise neben dem nächsten Aufruf weiter.
KIND=''
kind_lauf() {
  local rc
  setsid "$@" & KIND=$!
  wait "$KIND"; rc=$?
  KIND=''
  return "$rc"
}
abbruch() {
  trap '' TERM INT HUP
  if [ -n "$KIND" ]; then
    kill -TERM -- "-$KIND" 2> /dev/null || kill -TERM "$KIND" 2> /dev/null
    wait "$KIND"
  fi
  echo 'Von außen beendet.' >&2
  exit 143
}
trap abbruch TERM INT HUP

# sweep_starten <protokoll> <optionen …>: ein Sweep, Ausgabe NUR in das Protokoll (es kann Zugriffs-Token enthalten).
# Setzt LAUF auf den Laufordner (leer, wenn er nicht fertig wurde). Nie mit timeout: der Bericht entsteht erst am Ende.
sweep_starten() {
  local protokoll="$1" rc; shift
  mkdir -p "$(dirname "$protokoll")"
  (umask 077; : > "$protokoll")
  kind_lauf env -C "$SWEEP" ./sweep.sh "$@" > "$protokoll" 2>&1 7>&- 8>&- 9>&-; rc=$?
  LAUF="$(sed -n 's|^Übersicht: \(.*\)/index[.]html$|\1|p' "$protokoll" | tail -1)"
  grep -a '^Fertig' "$protokoll" | tail -1
  return "$rc"
}
