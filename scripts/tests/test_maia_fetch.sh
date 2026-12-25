#!/usr/bin/env bash
###############################################################################
# Test fuer die beiden maia-model/fetch.sh (API und Frontend) — gegen Fake-Downloader, kein Netz.
# Prueft mit curl UND mit wget (das Alpine-Image hat nur busybox-wget):
#   1. eine kurze Stoerung wird ueberbrueckt, die Datei liegt danach geprueft da
#   2. eine dauerhafte Stoerung endet nach fuenf Versuchen mit Exit != 0, ohne halbe Datei
#   3. falscher Inhalt wird verworfen
###############################################################################
set -u

here="$(cd "$(dirname "$0")" && pwd)"
root="$here/../.."
sandbox="$(mktemp -d)"
trap 'rm -rf "${sandbox:?}"' EXIT
export FAKE="$sandbox"
printf 'modell' > "$sandbox/inhalt"
sha="$(sha256sum "$sandbox/inhalt" | cut -d ' ' -f 1)"

# Je Downloader ein eigener Ordner, in dem nur diese Werkzeuge liegen — so laesst sich „ohne curl“ nachstellen.
for tool in curl wget; do
  bin="$sandbox/bin-$tool"; mkdir "$bin"
  for t in sh bash cat cp mv rm wc tr cut sha256sum dirname sleep; do ln -s "$(command -v "$t")" "$bin/$t"; done
  cat > "$bin/$tool" <<'FAKE_DL'
#!/usr/bin/env bash
# Schreibt die Datei hinter -o (curl) bzw. -O (wget); die ersten $FAKE_FAILS Aufrufe scheitern mit halber Datei.
echo x >> "$FAKE/calls"
out=""
while [ $# -gt 0 ]; do case "$1" in -o|-O) out="$2" ;; esac; shift; done
if [ "$(wc -l < "$FAKE/calls")" -le "${FAKE_FAILS:-0}" ]; then printf 'mod' > "$out"; exit 22; fi
cat "$FAKE/inhalt" > "$out"
FAKE_DL
  chmod +x "$bin/$tool"
done

fails=0
check() { if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FAIL $1: '$2' statt '$3'"; fails=$((fails + 1)); fi; }

# fetch <Skript> <Downloader> <Pruefsumme> <scheiternde Aufrufe>: eigener Ordner je Fall → $dir, $code
fetch() {
  dir="$(mktemp -d -p "$sandbox")"; : > "$sandbox/calls"
  sed -e "s/^SHA256=.*/SHA256=$3/" -e "s/^BYTES=.*/BYTES=6/" "$root/$1" > "$dir/fetch.sh"
  env -i PATH="$sandbox/bin-$2" FAKE="$FAKE" FAKE_FAILS="$4" MAIA_FETCH_RETRY_SECONDS=0 sh "$dir/fetch.sh" > "$sandbox/log" 2>&1
  code=$?
}

for script in src/api/RookHub.Api/maia-model/fetch.sh src/frontend/app/maia-model/fetch.sh; do
  for tool in curl wget; do
    label="$script ($tool)"
    fetch "$script" "$tool" "$sha" 2
    check "$label: kurze Stoerung ueberbrueckt" "$code $(cat "$dir/maia3_simplified.onnx" 2>/dev/null)" "0 modell"
    fetch "$script" "$tool" "$sha" 99
    check "$label: dauerhafte Stoerung endet" "$([ "$code" != 0 ] && echo Fehler) $(wc -l < "$sandbox/calls") $(ls "$dir")" "Fehler 5 fetch.sh"
    fetch "$script" "$tool" "$(printf '0%.0s' $(seq 64))" 0
    check "$label: falscher Inhalt verworfen" "$([ "$code" != 0 ] && echo Fehler) $(ls "$dir")" "Fehler fetch.sh"
  done
done

[ "$fails" = 0 ] || { echo "$fails Fehler"; exit 1; }
echo "alle Faelle gruen"
