#!/usr/bin/env bash
# basislauf.sh: nimmt nach dem Ausrollen auf Dev die neue Basis auf und trägt sie ein, unbeaufsichtigt im Hintergrund.
# Der Durchgang ist vorher schon fertig und gemeldet; die Basis braucht erst der nächste.
#
# Aufruf: basislauf.sh --version <X.Y.Z> [--umfang standard|voll] [--name <kurz>]
#                         [--fundlauf <lauf>]… [--nachgeprueft <lauf>]… [--route <ids>] [--trocken]
#
#   --version X.Y.Z  wartet, bis die Dev-Instanz diese (oder eine neuere) Version zeigt, höchstens 90 min
#   --umfang         standard (Vorgabe) = der Lauf aus Stufe 1; voll = der volle Lauf, danach Boox, danach Englisch.
#                    Den Umfang des Durchgangs nehmen: eine kleinere Basis hat beim nächsten Mal Lücken im Bildvergleich.
#                    Ist die bisherige Basis ein voller Lauf, wird standard abgelehnt
#   --fundlauf       Lauf, mit dem der Basislauf gleicher Art verglichen wird (Ordnername unter tools/ui-sweep/runs): der des
#                    Durchgangs, der die Funde gezeigt hat. Mehrfach, je Art einer (Hauptlauf, Boox, Englisch, am Bericht
#                    erkannt). Ohne: kein Bildvergleich, nichts wird vorgemerkt, der Status sagt es
#   --nachgeprueft   Nachprüflauf aus Stufe 5b, dessen Bilder FRISCHE Sichter gesehen haben (nach merge.py), mehrfach.
#                    Selbstprüfungen der Umsetzer gehören nicht hierher
#   --name           Name der Läufe, Vorgabe basis-<version>; Boox und Englisch tragen -boox und -en
#   --route          nur diese Routen, NUR für Probeläufe: eine schon eingetragene Basis ersetzt ein solcher Lauf nicht
#   --trocken        nur ausgeben, was getan würde
#
# Im Hintergrund starten, nie mit timeout. Die Läufe folgen nacheinander. Läuft ein anderer Sweep oder
# ist zu wenig Speicher frei, wartet das Skript. Ein abgebrochener Lauf gleichen Namens wird fortgesetzt, solange Dev
# noch dieselbe Version zeigt; derselbe Aufruf noch einmal genügt. Er nimmt auch nach Speichermangel oder einem
# gescheiterten Nebenlauf nur auf, was noch fehlt. Mit TERM beendet, beendet das Skript auch seinen Sweep.
#
# Eingetragen ($UI_REVIEW_DIR/baseline-run, alter Wert in baseline-run.vorher) wird nur, wenn der Hauptlauf einen Bericht
# hat, seine Blöcke 1 (Server, samt API-Exceptions) und 2 (Client) leer sind und er nicht weniger Umfang hat als die
# bisherige Basis. Das Ergebnis steht in $UI_REVIEW_DIR/basislauf-status.json: version, begonnen, beendet (null = läuft oder
# abgebrochen), laeufe, eingetragen, grund, hinweise, unvollstaendig, und solange auf Dev gewartet wird wartet_auf (der Rest
# beschreibt dann noch den vorigen Lauf). Der nächste Durchgang liest sie in Stufe 0.
#
# Vorgemerkt: Wird die Basis eingetragen, nimmt das Skript jede Aufnahme, die gegenüber dem Fundlauf neu oder geändert ist und
# in keinem Nachprüflauf (review/batches*.json) steht, aus $UI_REVIEW_DIR/screened.json (Stand davor: screened.json.vorher).
# select.py legt sie dann im nächsten Durchgang als nie gesichtet vor, obwohl sie gegenüber der Basis gleich ist. Geänderte
# Bilder verhindern das Eintragen nicht. Zahlen je Lauf: bildvergleich in der Statusdatei.
#
# Umgebung: UI_REVIEW_DIR (Prüfordner, Vorgabe .ui-review im Repo), UI_SWEEP_API_CONTAINER (Name des API-Containers für
# die Exceptions aus seinem Protokoll; ohne ihn steht im Status, dass Block 1 keine API-Exceptions enthält)
# Exitcodes: 0 eingetragen (ein gescheiterter Nebenlauf steht dann in grund und hinweise) · 1 nicht eingetragen (Grund im
#            Status) · 2 falscher Aufruf · 3 Dev zeigt die Version nach 90 min nicht oder hat keine ermittelbare Adresse ·
#            4 nach 30 min immer noch unter 6 GB Speicher verfügbar · 5 ein anderer Basislauf ist schon unterwegs
set -uo pipefail
# shellcheck source=gemeinsam.sh
. "$(dirname "${BASH_SOURCE[0]}")/gemeinsam.sh"

VERSION='' UMFANG=standard NAME='' ROUTE='' TROCKEN='' LAUF='' ADRESSE='' EINGETRAGEN=false GRUND_BASIS='' NACHGEPRUEFT=()
declare -A FUND=()   # Art des Laufs → Ordnername des Fundlaufs
STATUS="$PRUEFORDNER/basislauf-status.json"
VERSION_TAKT="${UI_VERSION_TAKT:-60}" VERSION_MAX="${UI_VERSION_MAX:-5400}" SPEICHER_MAX="${UI_SPEICHER_MAX:-1800}"   # nur Tests setzen sie

werte() { python3 "$HIER/laufwerte.py" "$@"; }
jetzt() { date -u +%FT%TZ; }

hinweis() { werte status "$STATUS" "hinweise+=$1"; }

# „eingetragen“ folgt dem, was wirklich geschah, nicht dem Exitcode: die Basis steht schon, wenn danach ein Nebenlauf scheitert.
ende() {
  local rc="$1" grund="$2"
  [ -z "$GRUND_BASIS" ] || [ "$GRUND_BASIS" = "$grund" ] || grund="$grund $GRUND_BASIS"
  werte status "$STATUS" "beendet=$(jetzt)" "eingetragen:=$EINGETRAGEN" "grund=$grund"
  werte kurz "$STATUS"
  exit "$rc"
}

# Neuen Status beginnen; ein abgebrochener oder unvollständiger Lauf desselben Auftrags bleibt zum Fortsetzen stehen.
# Der alte Status wird ersetzt, nie gelöscht: zwischen Löschen und Neuschreiben fände ein Leser (Stufe 0, ein zweiter
# Aufruf) keine Datei vor.
status_beginnen() {
  local kopf=()
  if [ "$verhaeltnis" != weiter ] || [ ! -f "$STATUS" ]; then
    kopf=(--neu "version=$VERSION" "name=$NAME" "umfang=$UMFANG" "route=$ROUTE" "begonnen=$seit" 'laeufe:=[]')
  elif [ "$(werte feld "$STATUS" eingetragen)" = True ]; then EINGETRAGEN=true GRUND_BASIS='Die Basis steht schon.'; fi
  werte status "$STATUS" "${kopf[@]}" 'wartet_auf:=null' 'beendet:=null' "eingetragen:=$EINGETRAGEN" 'grund=läuft noch oder wurde abgebrochen' \
    'hinweise:=[]' 'unvollstaendig:=false'
}

# Version, die Dev zeigt, sofern sie die verlangte enthält (oberster Eintrag des ausgelieferten Changelogs) und die API
# hinter dem nginx antwortet. Sonst leer.
dev_version() {
  local code
  code="$(curl -s -o /dev/null --max-time 30 -w '%{http_code}' "$ADRESSE/api/health")"
  case "$code" in ''|000|5*) return 1 ;; esac
  curl -fsS --max-time 60 "$ADRESSE/assets/changelog.json" 2> /dev/null | python3 -c '
import json, sys
try:
    versionen = [e["version"] for e in json.load(sys.stdin)]
except Exception:
    sys.exit(1)
if sys.argv[1] not in versionen:
    sys.exit(1)
print(versionen[0])' "$1"
}

lauf_name() { case "$1" in haupt) echo "$NAME" ;; *) echo "$NAME-$1" ;; esac; }

optionen_fuer() {
  case "$1-$UMFANG" in
    haupt-standard) OPTIONEN=(--auth anon,user,admin) ;;
    haupt-voll) OPTIONEN=(--viewport mobile,tablet,laptop,wide --theme dark,light --auth anon,user,admin,empty,trainer) ;;
    boox-*) OPTIONEN=(--viewport boox --theme eink --ui-scale 200 --auth anon,user) ;;
    en-*) OPTIONEN=(--lang en --auth anon,user) ;;
  esac
  OPTIONEN+=(--compare "${FUND[$1]:-none}")
  [ -z "$ROUTE" ] || OPTIONEN+=(--route "$ROUTE")
}

# Ordnername eines fertigen Laufs unter runs/ dieser Arbeitskopie, aus Name oder Pfad; scheitert, wenn es ihn nicht gibt.
lauf_finden() {
  local n="${1%/}"; n="${n##*/}"
  [ -n "$n" ] && [ -f "$SWEEP/runs/$n/report.json" ] && [ -d "$SWEEP/runs/$n/shots" ] && echo "$n"
}

# Jüngster abgebrochener Lauf dieses Namens (Protokoll da, Bericht nicht).
abgebrochener_lauf() {
  local d gefunden=''
  for d in "$SWEEP"/runs/????????_????_"$1"; do
    [ -f "$d/shots.jsonl" ] && [ ! -f "$d/report.json" ] && gefunden="${d##*/}"
  done
  echo "$gefunden"
}

# Jüngster fertiger Lauf dieses Namens, der seit Beginn dieses Auftrags entstand, aber nicht mehr verzeichnet wurde.
unverzeichneter_lauf() {
  local d ab gefunden=''
  ab="$(werte feld "$STATUS" begonnen | tr -d ':-' | tr T _ | cut -c1-13)"
  for d in "$SWEEP"/runs/????????_????_"$1"; do
    [ -f "$d/report.json" ] && [[ ! "$(basename "$d" | cut -c1-13)" < "$ab" ]] && gefunden="${d##*/}"
  done
  echo "$gefunden"
}

# Beginn eines Laufs (UTC) aus seinem Ordnernamen YYYYMMDD_HHMM_…
lauf_beginn() { sed -E 's/^(.{4})(..)(..)_(..)(..)_.*/\1-\2-\3T\4:\5:00Z/' <<< "$1"; }

# api_protokoll <art> <beginn> <ziel>: Protokoll des API-Containers ab Laufbeginn. Was fehlt, steht als Hinweis im Status.
api_protokoll() {
  local aeltestes
  if ! (umask 077; docker logs --since "$2" "$UI_SWEEP_API_CONTAINER" > "$3" 2>&1); then
    hinweis "Lauf $1: Block 1 ist ohne API-Exceptions (docker logs ist gescheitert)."
    return 1
  fi
  # Neu erstellt oder rotiert: dann beginnt das Protokoll erst nach dem Lauf.
  aeltestes="$(docker logs --timestamps "$UI_SWEEP_API_CONTAINER" 2>&1 | head -1 | cut -c1-19)"
  if [[ "$aeltestes" > "${2:0:19}" ]]; then hinweis "Lauf $1: das API-Protokoll beginnt erst ${aeltestes}Z, Exceptions davor fehlen in Block 1."; fi
}

# entsichten <art> <lauf> <eingetragen> [<nachprüflauf> …]; scheitert es, holt derselbe Aufruf es nach.
entsichten() {
  werte entsichten "$STATUS" "$@" && return
  werte status "$STATUS" 'unvollstaendig:=true'
  hinweis "Lauf $1: Vormerken gescheitert (ist screened.json lesbar?), derselbe Aufruf holt es nach."
}

warte_auf_speicher() {
  local beginn=$SECONDS
  until speicher_reicht; do
    if [ $((SECONDS - beginn)) -ge "$SPEICHER_MAX" ]; then
      werte status "$STATUS" 'unvollstaendig:=true'
      ende 4 "Nur $(speicher_mb) MB Speicher verfügbar, nötig sind $MIN_SPEICHER_MB. Derselbe Aufruf holt den Rest nach."
    fi
    sleep "$TAKT"
  done
}

main() {
  local art n gueltig=() arten=(haupt) gesehen verhaeltnis auftrag alt seit rc beginn probe=() eingetragen=1 triage OPTIONEN=()
  while [ $# -gt 0 ]; do
    case "$1" in
      -h|--help) hilfe; exit 0 ;;
      --trocken) TROCKEN=1 ;;
      --version|--umfang|--name|--route|--fundlauf|--nachgeprueft)
        [ $# -ge 2 ] && [ -n "$2" ] || falscher_aufruf "$1 braucht einen Wert"
        case "$1" in
          --version) VERSION="$2" ;;
          --umfang) UMFANG="$2" ;;
          --name) NAME="$2" ;;
          --route) ROUTE="$2" ;;
          --fundlauf)
            n="$(lauf_finden "$2")" || falscher_aufruf "--fundlauf: $2 ist kein fertiger Lauf unter tools/ui-sweep/runs"
            art="$(werte art "$SWEEP/runs/$n")"
            [ "${FUND[$art]:-$n}" = "$n" ] || falscher_aufruf "--fundlauf: ${FUND[$art]} und $n sind beide von der Art $art"
            FUND[$art]="$n" ;;
          --nachgeprueft)
            n="$(lauf_finden "$2")" || falscher_aufruf "--nachgeprueft: $2 ist kein fertiger Lauf unter tools/ui-sweep/runs"
            NACHGEPRUEFT+=("$n") ;;
        esac
        shift ;;
      *) falscher_aufruf "unbekannte Option $1" ;;
    esac
    shift
  done
  [[ "$VERSION" =~ ^[0-9]+[.][0-9]+[.][0-9]+$ ]] || falscher_aufruf '--version X.Y.Z fehlt oder passt nicht'
  case "$UMFANG" in standard) ;; voll) arten+=(boox en) ;; *) falscher_aufruf "--umfang $UMFANG (standard oder voll)" ;; esac
  NAME="${NAME:-basis-$VERSION}"
  [[ "$NAME" =~ ^[A-Za-z0-9._-]+$ ]] || falscher_aufruf '--name: nur Buchstaben, Ziffern, Punkt, Strich'
  [ -z "$ROUTE" ] || probe=(--probe)
  if [ "$UMFANG" = standard ] && [ -z "$ROUTE" ] && [ "$(werte umfang "$PRUEFORDNER" "$SWEEP/runs")" = voll ]; then
    falscher_aufruf 'die bisherige Basis ist ein voller Lauf, ein kleinerer darf sie nicht ersetzen: --umfang voll'
  fi

  if [ -n "$TROCKEN" ]; then
    echo "warten: Dev zeigt $VERSION"
    for art in "${arten[@]}"; do
      optionen_fuer "$art"
      echo "aufnehmen: ./sweep.sh $(zeige "${OPTIONEN[@]}" --name "$(lauf_name "$art")")"
      echo 'sortieren: triage.py <lauf>'
    done
    echo 'eintragen: baseline-run, wenn Block 1 und 2 des Hauptlaufs leer sind'
    [ ${#FUND[@]} -eq 0 ] || echo "vormerken: neue und geänderte Aufnahmen außer den gesichteten aus: ${NACHGEPRUEFT[*]:-keinem Nachprüflauf}"
    exit 0
  fi

  mkdir -p "$PRUEFORDNER/sperren"
  exec 7> "$PRUEFORDNER/sperren/basislauf"
  flock -n 7 || { echo 'Ein anderer Basislauf ist schon unterwegs.'; exit 5; }

  # Warten, bis Dev die Version zeigt. Bis dahin steht nur „wartet_auf“ im Status: ob der vorige Lauf fortgesetzt wird,
  # hängt auch davon ab, was Dev zeigt.
  beginn=$SECONDS; seit="$(jetzt)"
  auftrag=("name=$NAME" "umfang=$UMFANG" "route=$ROUTE" "version=$VERSION")
  werte status "$STATUS" "wartet_auf=$VERSION, Umfang $UMFANG, Name $NAME, seit $seit"
  verhaeltnis="$(werte fortsetzung "$STATUS" "${auftrag[@]}")"
  ADRESSE="$(cd "$SWEEP" && ./sweep.sh --base-url 7>&- | tail -1)"
  case "$ADRESSE" in http*) ;; *) status_beginnen; ende 3 'Die Adresse der Dev-Instanz lässt sich nicht ermitteln (./sweep.sh --base-url).' ;; esac
  echo "Warte, bis Dev $VERSION zeigt."
  until gesehen="$(dev_version "$VERSION")"; do
    if [ $((SECONDS - beginn)) -ge "$VERSION_MAX" ]; then
      status_beginnen
      [ "$verhaeltnis" != weiter ] || werte status "$STATUS" 'unvollstaendig:=true'
      ende 3 "Dev zeigt $VERSION nach $((VERSION_MAX / 60)) min nicht."
    fi
    sleep "$VERSION_TAKT"
  done

  verhaeltnis="$(werte fortsetzung "$STATUS" "${auftrag[@]}" "dev_version=$gesehen")"
  status_beginnen
  werte status "$STATUS" "dev_version=$gesehen"
  [ "$gesehen" = "$VERSION" ] || hinweis "Dev zeigt schon $gesehen statt $VERSION."
  if [ -z "${UI_SWEEP_API_CONTAINER:-}" ]; then
    hinweis 'Block 1 ist ohne API-Exceptions (UI_SWEEP_API_CONTAINER nicht gesetzt).'
  elif ! docker container inspect "$UI_SWEEP_API_CONTAINER" > /dev/null 2>&1; then
    hinweis 'Block 1 ist ohne API-Exceptions (docker kennt den Container aus UI_SWEEP_API_CONTAINER nicht).'
    UI_SWEEP_API_CONTAINER=''
  fi

  for n in "${NACHGEPRUEFT[@]}"; do
    # candidates.json schreibt merge.py, also erst nach dem Sichten; batches.json allein heißt nur „ausgewählt“.
    if [ -f "$SWEEP/runs/$n/review/candidates.json" ]; then gueltig+=("$SWEEP/runs/$n")
    else hinweis "Nachprüflauf $n zählt nicht als gesichtet: merge.py lief dort nicht."; fi
  done

  for art in "${arten[@]}"; do
    alt=''
    [ "$verhaeltnis" != weiter ] || alt="$(werte fertig "$STATUS" "$art")"
    if [ -n "$alt" ] && [ -f "$SWEEP/runs/$alt/report.json" ]; then
      echo "$art: $alt ist schon fertig."
      LAUF="$SWEEP/runs/$alt"
    else
      sweep_sperren 0
      # Erst jetzt suchen: lief der Sweep eines beendeten Basislaufs noch weiter, ist er hier fertig.
      alt=''
      [ "$verhaeltnis" != weiter ] || alt="$(unverzeichneter_lauf "$(lauf_name "$art")")"
      if [ -n "$alt" ]; then
        echo "$art: $alt ist schon fertig aufgenommen, nur noch sortieren."
        LAUF="$SWEEP/runs/$alt"; seit="$(lauf_beginn "$alt")"; rc=0
      else
        warte_auf_speicher
        optionen_fuer "$art"
        [ "$verhaeltnis" = neu ] || alt="$(abgebrochener_lauf "$(lauf_name "$art")")"
        if [ -n "$alt" ]; then
          echo "$art: setze $alt fort."; OPTIONEN+=(--resume "$alt"); seit="$(lauf_beginn "$alt")"
        else
          OPTIONEN+=(--name "$(lauf_name "$art")"); seit="$(jetzt)"
        fi
        sweep_starten "$PRUEFORDNER/protokolle/$(lauf_name "$art").log" "${OPTIONEN[@]}"; rc=$?
      fi
      sweep_freigeben
      if [ -n "$LAUF" ]; then
        triage=("$LAUF")
        mkdir -p "$LAUF/review"
        if [ -n "${UI_SWEEP_API_CONTAINER:-}" ] && api_protokoll "$art" "$seit" "$LAUF/review/api.log"; then
          triage+=(--api-log "$LAUF/review/api.log")
        fi
        python3 "$HIER/triage.py" "${triage[@]}" > /dev/null || echo "$art: Sortieren gescheitert."
      fi
      werte status-lauf "$STATUS" "$art" "$LAUF" "$rc"
    fi
    if [ "$art" = haupt ]; then
      GRUND_BASIS="$(werte basis "$LAUF" "$PRUEFORDNER" "${probe[@]}")"; eingetragen=$?
      # Gleich vermerken: bricht einer der folgenden Läufe ab, ist die Basis trotzdem schon gesetzt.
      if [ "$eingetragen" -eq 0 ]; then EINGETRAGEN=true; werte status "$STATUS" 'eingetragen:=true'; fi
    fi
    [ -z "$LAUF" ] || entsichten "$art" "$LAUF" "$EINGETRAGEN" "${gueltig[@]}"
  done

  alt="$(dev_version "$VERSION")"
  [ "$alt" = "$gesehen" ] || hinweis "Dev zeigt am Ende ${alt:-nichts Lesbares} statt $gesehen: die Läufe können zwei Stände zeigen."
  alt="$(werte gescheitert "$STATUS")"
  ende "$eingetragen" "${alt:+Gescheitert: $alt. }$GRUND_BASIS"
}
main "$@"
