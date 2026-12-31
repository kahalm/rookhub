#!/bin/sh
# Eigener Name, eigene Farbe und eigene Symbole je Server (docs/ops-eigener-name.md).
#
# Läuft beim Start des Containers (Einstiegsskripte des nginx-Images). Legt geänderte Fassungen weniger Dateien in einen
# beschreibbaren Ordner und sagt nginx per map-Datei, welche Adressen von dort kommen; die mitgelieferten Dateien bleiben
# unangetastet (root-eigen). Ohne Einstellung passiert nichts. Ein Fehler hält den Start nie auf: dann gilt das Mitgelieferte.
HTML="${RH_HTML_DIR:-/usr/share/nginx/html}"
SRC="${RH_BRANDING_DIR:-/branding}"
OUT="${RH_BRANDING_OUT:-/var/cache/nginx/branding}"
ICONS="icons/icon.svg icons/app-icon.svg icons/icon-192.png icons/icon-512.png icons/icon-192-maskable.png icons/icon-512-maskable.png icons/apple-touch-icon.png favicon.ico"

say() { echo "branding: $*"; }

rm -rf "$OUT" 2>/dev/null

name="${APP_NAME:-}"
color="${APP_COLOR:-}"
case "$name" in
  *[\<\>\"\\]*) say "APP_NAME enthält < > \" oder \\ und wird ignoriert"; name="" ;;
esac
if [ "$(printf '%s' "$name" | tr -d '[:cntrl:]')" != "$name" ] || [ "${#name}" -gt 60 ]; then
  say "APP_NAME ist zu lang oder enthält Steuerzeichen und wird ignoriert"; name=""
fi
if [ -n "$color" ] && ! printf '%s' "$color" | grep -Eqx '#[0-9A-Fa-f]{6}'; then
  say "APP_COLOR ist keine Farbe wie #0f766e und wird ignoriert"; color=""
fi
own=""
for f in $ICONS; do [ -s "$SRC/${f##*/}" ] && [ -r "$SRC/${f##*/}" ] && own="$own $f"; done
# Ohne diese beiden lässt sich die Seite nicht installieren; ein halber Satz ergäbe zwei verschiedene Logos.
case "$own" in
  ""|*icons/icon-192.png*icons/icon-512.png*) ;;
  *) say "eigene Symbole brauchen mindestens icon-192.png und icon-512.png, die übrigen gelten nicht"; own="" ;;
esac

# In einer Subshell mit `set -e`: bricht ein Schritt ab, bleibt keine halbe Fassung zurück.
build() (
  set -e
  mkdir -p "$OUT/icons"
  cd "$HTML"
  html_name=$(printf '%s' "${name:-RookHub}" | sed 's/&/\&amp;/g' | sed 's/[&|\\]/\\&/g')
  json_name=$(printf '%s' "${name:-RookHub}" | sed 's/[&|\\]/\\&/g')

  : > "$OUT/edit.sed"
  if [ -n "$name" ]; then
    # Tab, Vorschau und der Name, den iOS beim Ablegen auf dem Startbildschirm vorschlägt.
    cat >> "$OUT/edit.sed" <<EOF
s|<title>[^<]*</title>|<title>$html_name</title>|
s|\(<meta property="og:site_name" content="\)[^"]*"|\1$html_name"|
s|</head>|<meta name="rh-app-name" content="$html_name"><meta name="apple-mobile-web-app-title" content="$html_name"></head>|
EOF
  fi
  if [ -n "$color" ]; then
    cat >> "$OUT/edit.sed" <<EOF
s|\(<meta name="theme-color" content="\)[^"]*"|\1$color"|
s|</head>|<meta name="rh-app-color" content="$color"></head>|
EOF
  fi
  if [ -n "$own" ]; then
    # Nur die eigenen Symbole nennen: ein mitgeliefertes daneben gewänne sonst (der Browser nimmt das SVG vor dem PNG).
    for f in $ICONS; do
      case " $own " in *" $f "*) cp "$SRC/${f##*/}" "$OUT/$f" ;; *) echo "s|<link[^>]*href=\"$f\"[^>]*>||" >> "$OUT/edit.sed" ;; esac
    done
    echo 's|</head>|<meta name="rh-app-icons" content="1"></head>|' >> "$OUT/edit.sed"
  fi
  for f in index.html landing.html landing-de.html feature-*.html; do
    if [ -f "$f" ]; then sed -f "$OUT/edit.sed" "$f" > "$OUT/$f"; fi
  done

  sed -e "s|\(\"name\": \"\)RookHub\"|\1$json_name\"|" -e "s|\(\"short_name\": \"\)[^\"]*\"|\1$json_name\"|" manifest.webmanifest > "$OUT/manifest.webmanifest"
  if [ -n "$color" ]; then sed -i "s|\(\"theme_color\": \"\)[^\"]*\"|\1$color\"|" "$OUT/manifest.webmanifest"; fi
  if [ -n "$own" ]; then
    # Je Symbol eine Zeile im Manifest: die der fehlenden streichen, danach das letzte Komma der Liste.
    for f in $ICONS; do
      case " $own " in *" $f "*) ;; *) sed -i "\|\"src\": \"$f\"|d" "$OUT/manifest.webmanifest" ;; esac
    done
    awk '{ if (n++ && $0 ~ /^ *\]/) sub(/,[ \t]*$/, "", last); if (n > 1) print last; last = $0 } END { print last }' \
      "$OUT/manifest.webmanifest" > "$OUT/manifest.tmp" && mv "$OUT/manifest.tmp" "$OUT/manifest.webmanifest"
  fi
  rm "$OUT/edit.sed"

  # Der Service Worker nimmt nur Dateien an, deren SHA1 in ngsw.json steht.
  cp ngsw.json "$OUT/ngsw.json"
  cd "$OUT"
  for f in index.html manifest.webmanifest $own; do
    sum=$(sha1sum "$f" | cut -d' ' -f1)
    sed -i "s|\(\"/$f\": \"\)[0-9a-f]\{40\}\"|\1$sum\"|" ngsw.json
    grep -q "\"/$f\": \"$sum\"" ngsw.json
  done

  # Zuletzt: erst jetzt schaltet nginx um. „/“ und die Detailseiten schlagen ihre Datei unter der eigenen Adresse nach.
  {
    for f in ngsw.json index.html manifest.webmanifest $own; do echo "/$f $OUT;"; done
    if [ -f landing.html ]; then echo "/ $OUT;"; echo "/de $OUT;"; echo "~^/(de/)?features/ $OUT;"; echo "~^/(landing(-de)?|feature-[a-z0-9-]+)\\.html\$ $OUT;"; fi
  } > root.map
)

if [ -n "$name$color$own" ]; then
  build
  if [ $? -eq 0 ]; then say "Name „${name:-RookHub}“, Farbe ${color:-unverändert}, eigene Symbole:${own:- keine}"
  else rm -rf "$OUT"; say "nicht übernommen, es gilt das Mitgelieferte"; fi
fi
