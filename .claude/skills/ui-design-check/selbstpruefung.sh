#!/usr/bin/env bash
# selbstpruefung.sh: ein Umsetzer prüft am Ende seines Bündels seine eigenen Routen: bauen, lokal gegen die Dev-API
# aufnehmen, Befunde sortieren, Vorher- und Nachher-Bild nebeneinander auflisten.
#
# Aufruf: selbstpruefung.sh (--route <ids,…> | --area <bereiche,…>) [--projekt app,turnier,kidhub,leaguehub,clubhub]
#                           [--global] [--vorher <lauf-ordner>] [--name <kurz>] [--trocken]
#
#   --route a,b      Katalog-Ids aus „./sweep.sh --list“, z. B. rookhub__help. Der Sweep nimmt jede Route, deren Id oder
#                    Pfad den Text enthält, also auch ihre Zustände (rookhub__help--…), aber nur in den gebauten
#                    Oberflächen. Eine Id ohne eine einzige Aufnahme (vertippt, umbenannt, Rolle nur mit --global) gibt ROT
#   --area a,b       stattdessen ganze Bereiche („./sweep.sh --areas“); braucht --projekt
#   --projekt a,b    diese Projekte bauen; bei --route zusätzlich zu den aus den Ids abgeleiteten (rookhub__… = app)
#   --global         für Bündel an geteilten Dateien (globale Stile, shared/, core/, Dialoge): alle vier Breiten, beide
#                    Designs, alle fünf Rollen, dazu ein zweiter Lauf als Boox (E-Ink, 200 %).
#                    Ohne: mobile und laptop, dunkel und hell, anon, user und admin
#   --vorher <lauf>  Lauf mit den Vorher-Bildern (Ordner oder Name unter tools/ui-sweep/runs), für Bildvergleich und
#                    Tabelle; mehrfach erlaubt, z. B. der Hauptlauf und der Boox-Lauf
#   --name <kurz>    Zusatz am Namen des Laufs
#   --trocken        nur ausgeben, was getan würde
#
# Ablauf: Bauen und Aufnehmen hält eine Sperre im Prüfordner, weitere Aufrufe warten. Ein Projekt wird nicht noch einmal
# gebaut, wenn ein guter Bau erst NACH dem Start dieses Aufrufs begonnen hat: er enthält die eigenen Änderungen schon.
# Auf einen fremden Sweep wartet das Skript höchstens 30 min. Protokolle (auch des Sweeps, es kann Zugriffs-Token
# enthalten) liegen in $UI_REVIEW_DIR/protokolle.
#
# Ausgabe: Blöcke 1 bis 3 (leer ist das Ziel), Tabelle je Aufnahme (Vergleich, Nachher, Vorher; „-“ = kein Vorher-Bild).
# Letzte Zeile: SELBSTPRUEFUNG OK lauf=<ordner>[,<boox-ordner>] oder SELBSTPRUEFUNG ROT grund=<…> [lauf=…].
# OK heißt nur: keine automatischen Befunde. Die Bilder ansehen muss der Umsetzer selbst.
#
# Bau fehlgeschlagen: die ersten Fehlerzeilen mit Dateipfaden stehen auf der Konsole. Eigene Datei: beheben. Fremde,
# halbfertige Datei: 2 min warten, einmal wiederholen, sonst melden.
#
# Umgebung: UI_REVIEW_DIR (Prüfordner, Vorgabe .ui-review im Repo)
# Exitcodes: 0 OK · 1 Befunde in Block 1 bis 3, keine Aufnahme oder verlangte Route fehlt · 2 falscher Aufruf · 3 Bau fehlgeschlagen ·
#            4 zu wenig Speicher (unter 6 GB verfügbar) · 5 fremder Sweep nach 30 min noch da · 6 Sweep oder Sortieren gescheitert
set -uo pipefail
# Vor allem anderen: nur ein Bau, der danach begann, enthält sicher die eigenen Änderungen.
AUFRUF_NS="$(date +%s%N)"
# shellcheck source=gemeinsam.sh
. "$(dirname "${BASH_SOURCE[0]}")/gemeinsam.sh"

PROJEKTE=(app turnier kidhub leaguehub clubhub)
TROCKEN='' LAUF='' LAEUFE=()

ende_rot() {
  local rc="$1" grund="$2" IFS=,
  echo "SELBSTPRUEFUNG ROT grund=$grund${LAEUFE[*]:+ lauf=${LAEUFE[*]}}"
  exit "$rc"
}

# Ein Projekt bauen, sofern nicht schon ein guter Bau läuft oder lief, der nach dem Start dieses Aufrufs begann.
bauen() {
  local p="$1" merker protokoll beginn rc
  merker="$(bau_merker)"; protokoll="$PRUEFORDNER/protokolle/bau-$p-$$.log"
  mkdir -p "$merker" "$PRUEFORDNER/protokolle"
  if [ -f "$merker/$p.gut" ] && [ "$(cat "$merker/$p.gut")" -gt "$AUFRUF_NS" ]; then
    echo "Bau $p: nicht nötig, ein späterer Bau ist schon gut ausgegangen."
    return 0
  fi
  rm -f "$merker/$p.gut"
  beginn="$(date +%s%N)"
  echo "$beginn" > "$merker/$p.beginn"
  kind_lauf env -C "$APP" bash -c 'node scripts/changelog-json.mjs && exec npx ng build "$1"' _ "$p" > "$protokoll" 2>&1; rc=$?
  cache_leeren
  if [ "$rc" -ne 0 ]; then
    echo "Bau $p FEHLGESCHLAGEN (Exitcode $rc), Protokoll: $protokoll"
    sed 's/\x1b\[[0-9;]*[A-Za-z]//g' "$protokoll" | grep -E 'ERROR|Error:|^ *(src|projects)[^ ]*:[0-9]+:[0-9]+' | head -20
    return 1
  fi
  echo "$beginn" > "$merker/$p.gut"
  echo "Bau $p: gut ($((($(date +%s%N) - beginn) / 1000000000)) s)."
}

ist_boox_lauf() { compgen -G "$1/shots/*__boox__*" > /dev/null; }

# Erster Vorher-Lauf der verlangten Art als Wert für --compare (relativ zu runs/), sonst „none“.
vergleich_fuer() {
  local art="$1" v; shift
  for v in "$@"; do
    if ist_boox_lauf "$v"; then [ "$art" = boox ] || continue; else [ "$art" = haupt ] || continue; fi
    realpath -ms --relative-to="$SWEEP/runs" "$v"
    return
  done
  echo none
}

main() {
  local routen='' bereiche='' projekte='' global='' name='' vorher=() bau=() auswahl=() arten=(haupt)
  local p r art v optionen stempel rot='' rc zusatz verlangt
  while [ $# -gt 0 ]; do
    case "$1" in
      -h|--help) hilfe; exit 0 ;;
      --trocken) TROCKEN=1 ;;
      --global) global=1 ;;
      --route|--area|--projekt|--vorher|--name)
        [ $# -ge 2 ] && [ -n "$2" ] || falscher_aufruf "$1 braucht einen Wert"
        case "$1" in
          --route) routen="$2" ;;
          --area) bereiche="$2" ;;
          --projekt) projekte="$2" ;;
          --name) name="$2" ;;
          --vorher)
            v="${2%/}"
            [ -d "$v" ] || v="$SWEEP/runs/$v"
            [ -d "$v/shots" ] || falscher_aufruf "--vorher: $2 ist kein Lauf (kein Ordner shots)"
            vorher+=("$(cd "$v" && pwd)") ;;
        esac
        shift ;;
      *) falscher_aufruf "unbekannte Option $1" ;;
    esac
    shift
  done
  [ -n "$routen$bereiche" ] || falscher_aufruf '--route oder --area fehlt'
  [ -z "$routen" ] || [ -z "$bereiche" ] || falscher_aufruf '--route und --area schließen sich aus'
  [[ "$name" =~ ^[A-Za-z0-9._-]*$ ]] || falscher_aufruf '--name: nur Buchstaben, Ziffern, Punkt, Strich'

  if [ -n "$routen" ]; then
    IFS=',' read -ra auswahl <<< "$routen"
    routen=''; verlangt="$projekte"
    for r in "${auswahl[@]}"; do
      read -r r <<< "$r"   # Leerraum außen weg, wie im Sweep
      [ -n "$r" ] || continue
      routen+="${routen:+,}$r"
      p="${r%%__*}"; [ "$p" != rookhub ] || p=app
      if [[ "$r" == *__* && " ${PROJEKTE[*]} " == *" $p "* ]]; then projekte+=",$p"
      elif [ -z "$verlangt" ]; then falscher_aufruf "aus „$r“ lässt sich kein Projekt ableiten, --projekt angeben"; fi
    done
    [ -n "$routen" ] || falscher_aufruf '--route ist leer'
  fi
  [ -n "$projekte" ] || falscher_aufruf '--area braucht --projekt'
  IFS=',' read -ra auswahl <<< "$projekte"
  for p in "${auswahl[@]}"; do
    read -r p <<< "$p"
    [ -n "$p" ] || continue
    [[ " ${PROJEKTE[*]} " == *" $p "* ]] || falscher_aufruf "unbekanntes Projekt „$p“"
    [[ " ${bau[*]} " == *" $p "* ]] || bau+=("$p")
  done
  [ ${#bau[@]} -gt 0 ] || falscher_aufruf '--projekt ist leer'

  [ -z "$global" ] || arten+=(boox)
  stempel="$(date +%H%M%S)"
  sweep_optionen() {
    local apps
    optionen=(--local)
    if [ -n "$routen" ]; then optionen+=(--route "$routen"); else optionen+=(--area "$bereiche"); fi
    # Nur, was eben gebaut wurde: von jeder anderen Oberfläche läge in dist/ ein alter Stand.
    apps="$(IFS=,; echo "${bau[*]}")"
    optionen+=(--app "${apps/app/rookhub}")
    if [ "$1" = boox ]; then optionen+=(--viewport boox --theme eink --ui-scale 200 --auth anon,user)
    elif [ -n "$global" ]; then optionen+=(--viewport mobile,tablet,laptop,wide --theme dark,light --auth anon,user,admin,empty,trainer)
    else optionen+=(--viewport mobile,laptop --theme dark,light --auth anon,user,admin); fi
    zusatz=''; [ "$1" = haupt ] || zusatz='-boox'
    optionen+=(--compare "$(vergleich_fuer "$1" "${vorher[@]}")" --name "selbst${name:+-$name}$zusatz-$stempel")
  }

  if [ -n "$TROCKEN" ]; then
    for p in "${bau[@]}"; do echo "bauen: npx ng build $p"; done
    for art in "${arten[@]}"; do
      sweep_optionen "$art"
      echo "aufnehmen: ./sweep.sh $(zeige "${optionen[@]}")"
      echo 'sortieren: triage.py <lauf>'
    done
    exit 0
  fi

  export CI=1
  bau_sperren
  trap cache_leeren EXIT
  speicher_reicht || { echo "Nur $(speicher_mb) MB verfügbar, nötig sind $MIN_SPEICHER_MB."; ende_rot 4 speicher; }
  for p in "${bau[@]}"; do bauen "$p" || ende_rot 3 "bau-$p"; done

  for art in "${arten[@]}"; do
    sweep_sperren "$SWEEP_MAX_S" || { echo 'Der andere Sweep läuft immer noch, Abbruch. Später noch einmal aufrufen.'; ende_rot 5 fremder-sweep; }
    speicher_reicht || { echo "Nur $(speicher_mb) MB verfügbar, nötig sind $MIN_SPEICHER_MB."; ende_rot 4 speicher; }
    sweep_optionen "$art"
    v="$PRUEFORDNER/protokolle/selbst-$art-$stempel-$$.log"
    sweep_starten "$v" "${optionen[@]}"; rc=$?
    sweep_freigeben
    [ "$rc" -eq 0 ] && [ -n "$LAUF" ] || { echo "Sweep gescheitert (Exitcode $rc), Protokoll (kann Token enthalten): $v"; ende_rot 6 sweep; }
    LAEUFE+=("$LAUF")
    python3 "$HIER/triage.py" "$LAUF" > /dev/null || ende_rot 6 sortieren
    echo
    python3 "$HIER/laufwerte.py" bloecke "$LAUF"; rc=$?
    case "$rc" in
      0) ;;
      1) rot="${rot:-befunde}" ;;
      3) rot=keine-aufnahme ;;
      *) ende_rot 6 sortieren ;;
    esac
    # Nicht im Boox-Lauf: er hat weniger Rollen, reine Admin-Seiten fehlen dort zu Recht.
    if [ "$art" = haupt ] && [ -n "$routen" ]; then
      python3 "$HIER/laufwerte.py" routen "$LAUF" "$routen" || rot="${rot:-route-fehlt}"
    fi
    echo
    python3 "$HIER/laufwerte.py" tabelle "$LAUF" "${vorher[@]}" || ende_rot 6 tabelle
  done
  echo
  [ -z "$rot" ] || ende_rot 1 "$rot"
  (IFS=,; echo "SELBSTPRUEFUNG OK lauf=${LAEUFE[*]}")
  exit 0
}
main "$@"
