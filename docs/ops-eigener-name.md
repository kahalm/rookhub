# Eigener Name, eigenes Logo, eigene Farbe (eigener Server)

Damit ein eigener Server auf dem Startbildschirm, im Browser-Tab und auf jeder Seite nicht mit einem anderen RookHub zu verwechseln ist.
Gilt für die Oberfläche RookHub (`frontend`), nicht für Turnier-, Kid-, League- und ClubHub. Ohne Einstellung bleibt alles wie mitgeliefert.

```yaml
  frontend:
    environment:
      APP_NAME: "RookHub lokal"   # bis 60 Zeichen, ohne < > " \
      APP_COLOR: "#0f766e"        # Kopfzeile und Browserleiste, immer sechsstellig
    volumes:
      - ./branding:/branding:ro   # eigene Symbole
```

Danach `docker compose up -d frontend`. Das Protokoll des Containers nennt mit `branding:`, was übernommen wurde und was nicht.

## Symbole

Dateinamen im Ordner: `icon-192.png` und `icon-512.png` (nötig), dazu `icon.svg`, `app-icon.svg`, `icon-192-maskable.png`,
`icon-512-maskable.png`, `apple-touch-icon.png`, `favicon.ico`. Was fehlt, wird aus Seite und Manifest gestrichen, damit nicht zwei
verschiedene Logos nebeneinander stehen. Alle acht aus einem quadratischen SVG:

```bash
cd src/frontend/app && node scripts/branding-icons.mjs logo.svg <Ordner>/branding
```

## Was sich ändert

- `APP_NAME`: Tab, installierte App, Kopfzeile. „RookHub“ in Hilfe, Texten, E-Mails und Link-Vorschauen meint die Software und bleibt.
- `APP_COLOR`: Kopfzeile und Farbe der Browserleiste. Die Schrift darauf ist schwarz oder weiß, je nach Kontrast. Der E-Ink-Modus lässt die Farbe weg.
- Mit jeder der drei Einstellungen steht „powered by RookHub“ in der Fußzeile und am Handy unten im Menü.

Die installierte App prüft Name und Symbol nur ab und zu. Zeigt sie noch das alte, hilft neu installieren. Installieren braucht HTTPS.

## Technik

`src/frontend/branding.sh` läuft als Einstiegsskript des nginx-Images. Es schreibt geänderte Fassungen von `index.html`, vorgerenderten Seiten,
Manifest, Symbolen und `ngsw.json` (mit neuen Prüfsummen, sonst verwirft der Service Worker die App) nach `/var/cache/nginx/branding`; die Dateien
in `html/` bleiben root-eigen und unverändert. `nginx.conf` liest `root.map` von dort in die Karte `$rookhub_root`; ohne die Datei gilt für jede Adresse
der mitgelieferte Ordner. Die Seite liest Name und Farbe aus `<meta name="rh-app-name">` und `rh-app-color` (`core/brand.ts`).
Schlägt ein Schritt fehl, startet der Container mit dem Mitgelieferten. Tests: `scripts/branding.test.mjs`, `DeploymentConfigTests`.

Ist die API nicht erreichbar, kommen geteilte Links (`/g/…`, `/t/…`) aus der mitgelieferten `index.html`, also ohne eigenen Namen.
