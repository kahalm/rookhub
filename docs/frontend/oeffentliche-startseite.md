# Öffentliche Startseite + Suchmaschinen (1.095.0)

Ziel: RookHub bei Google auffindbar machen — **öffentlich ist nur die Startseite**, alles andere bleibt wie bisher
hinter der Anmeldung bzw. aus dem Index.

## Was wo liegt

| Teil | Ort | Aufgabe |
|---|---|---|
| Texte + Markup | `src/app/features/landing/landing-content.ts` | `LANDING.de/en`, `renderLandingBody()` (App + vorgerendert), `renderLandingStatic()` (nur vorgerendert: Kopfleisten-Platzhalter, Impressum/Datenschutz). Nur löschbare TS-Syntax, keine Imports — Node lädt die Datei direkt (Type-Stripping) |
| Seite in der App | `landing.component.ts` | Route `''` (de) und `'en'` (en), **eager** geroutet (kein Weiß-Blitz beim Start), `landingGuard` → Angemeldete auf `/dashboard`; wird die Anmeldung erst nach dem Start fertig (Einmal-Code, geteilte Anmeldung) leitet die Komponente selbst weiter; interne `href`s gehen an den Router |
| Gestaltung | `landing.scss` (global, nur Projekt `app`, `angular.json` → styles) | gilt für vorgerenderte und App-Fassung gleich |
| Vorrendern | `scripts/prerender-landing.mjs` (+ `.test.mjs`, `node --test`) | nach `ng build app` (Dockerfile, CI `build-frontend`): `landing.html`, `landing-en.html`, `robots.txt`, `robots-dev.txt`, `sitemap.xml` nach `dist/app/browser/` |
| Nur RookHub | `public-app/` (`og-image.png`, `landing-gate.js`) | Asset-Ordner nur im Projekt `app` — `public/` kopieren alle fünf Projekte |
| Auslieferung | `nginx.conf`: `location = /`, `= /en`, `= /robots.txt` + `map $host $rookhub_robots` | `/` → `landing.html`, `/en` → `landing-en.html`, Rückfall `index.html` (Schwesterseiten unverändert); `*-dev`-Hosts bekommen `robots-dev.txt` (alles gesperrt) |

## Ablauf im Browser

1. Erstbesuch (kein Service Worker): nginx liefert `landing.html` — Text, `description`, `canonical`, `hreflang`,
   Open Graph und Twitter Card stehen im HTML. `landing-gate.js` setzt vor dem ersten Bild den Design-Modus (wie
   `ThemeService`) und blendet den vorgerenderten Inhalt aus, wenn `rookhub_user` gesetzt ist oder die Adresse eine
   Abfrage trägt (`?h=` Einmal-Code) — dann geht es gleich aufs Dashboard.
2. Angular startet mit denselben Bundles, leert `<app-root>` und zeigt Kopfleiste + `LandingComponent` mit
   demselben Markup.
3. Mit Service Worker beantwortet der Worker die Navigation mit der `index.html`; Angular zeigt dieselbe Seite
   (auch offline). `landing*.html` stehen bewusst in keiner SW-Gruppe.

## Suchmaschinen

- `index.html` (Shell aller übrigen Seiten, auch der geteilten Links des OG-Renderers) trägt
  `<meta name="robots" content="noindex">`; das Vorrendern nimmt die Zeile in `landing*.html` heraus.
- `robots.txt`: erlaubt `/$`, `/en$` und die Darstellungsdateien (`*.js`, `*.css`, `/fonts/`, `/icons/`, `/i18n/`,
  `og-image.png`), sperrt alles andere (ausdrücklich `/api/`, `/admin`). Eigene Gruppe ohne Sperre für die
  Vorschau-Abrufer der Messenger (Twitterbot, facebookexternalhit, LinkedInBot, Slackbot, Discordbot, TelegramBot,
  WhatsApp) — geteilte Links zeigen weiter ihre Vorschau.
- `sitemap.xml`: nur `https://rookhub.oberschmid.homes/` und `/en`, je mit `hreflang` de/en/x-default.
- Kurz-Alias `en` ist für öffentliche Kurse reserviert (`BookAdminService._reservedSlugs`).

## Was der Betreiber selbst tun muss

Google Search Console: Domain-Property `oberschmid.homes` (DNS-TXT-Eintrag) oder URL-Präfix
`https://rookhub.oberschmid.homes/` bestätigen, dann `sitemap.xml` einreichen und `/` per URL-Prüfung indexieren lassen.

## Schwesterseiten (nicht geändert)

Turnierseite, KidHub, LeagueHub, ClubHub liefern für `/robots.txt` und `/sitemap.xml` weiter ihre `index.html` (200,
HTML). Sinnvoll wäre dort je ein eigenes `robots.txt` (Turnierseite: öffentliche Turnier-/Kalenderseiten erlauben;
KidHub: Startseite; LeagueHub/ClubHub: alles sperren) — offen.
