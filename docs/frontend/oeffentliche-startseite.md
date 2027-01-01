# Öffentliche Startseite + Suchmaschinen (1.095.0, erweitert 1.097.0)

Ziel: RookHub bei Google auffindbar machen — **öffentlich sind nur die Startseite und die Detailseiten der Funktionen**,
alles andere bleibt wie bisher hinter der Anmeldung bzw. aus dem Index.

## Adressen (seit 1.097.0: Englisch zuerst)

| Seite | Englisch | Deutsch |
|---|---|---|
| Startseite | `/` (Hauptadresse, `x-default`) | `/de` |
| Detailseite | `/features/<slug>` | `/de/features/<slug>` |
| alt | `/en` → **301** auf `/` (nginx; in der App `redirectTo: '/'`) | — |

Slugs (englisch in beiden Sprachen, damit die hreflang-Paare nur am Präfix `/de` hängen): `woodpecker`, `worksheets`,
`repertoire-training`, `game-analysis`, `endless-puzzles`, `live-boards`. Schema gewählt, weil es dem der Startseite
folgt (Englisch ohne Präfix, Deutsch unter `/de`) und `/de/...` als dreiteilige Adresse nie mit einer Kurs-Kurz-URL
(`/{slug}`, `/{slug}/{kapitel}`) kollidiert. Kurz-Aliase `en`, `de` und `features` sind reserviert
(`BookAdminService._reservedSlugs`; Prod am 03.12.2026 geprüft: keiner vergeben).

## Was wo liegt

| Teil | Ort | Aufgabe |
|---|---|---|
| Texte + Markup | `src/app/features/landing/landing-content.ts` | `LANDING.en/de`, `renderLandingBody()` (App + vorgerendert), `renderStaticFrame()`/`renderLandingStatic()` (nur vorgerendert: Kopfleisten-Platzhalter, Impressum/Datenschutz). Nur löschbare TS-Syntax, keine Imports — Node lädt die Datei direkt (Type-Stripping) |
| Detailseiten | `feature-pages.ts` (gleiche Regeln: keine Imports) | `FEATURE_PAGES.en/de[slug]` (Titel, Beschreibung ≤ 160, Einleitung, Schritte, Für wen, 3–5 FAQ, Alternativtexte), `FEATURE_IMAGES`, `FEATURE_CTA` (`try` nur wo es ohne Konto geht, `register`, `tournament`), `renderFeatureBody(lang, slug, tournamentUrl, signedIn)`, `featureFaqJsonLd()`. Die Adresse der Turnierseite kommt aus `tournamentSiteUrl()` (`core/partner-site.ts`, hängt an `ORG_SISTERS_LIVE`), in der App wie beim Vorrendern. Spec prüft 400–700 Wörter je Seite, gleiche Gliederung beider Sprachen und dass die E-Book-Bibliothek nicht vorkommt |
| Adressen | `core/partner-site.ts` | lädt das Vorrendern ebenfalls direkt in Node: keine Importe, nur löschbare TS-Syntax; ein Verstoß fällt erst dort auf, nicht in `ng build` |
| Seite in der App | `landing.component.ts` | Route `''` (en) und `'de'` (de), **eager** geroutet (kein Weiß-Blitz beim Start), `landingGuard` → Angemeldete auf `/dashboard`; wird die Anmeldung erst nach dem Start fertig (Einmal-Code, geteilte Anmeldung) leitet die Komponente selbst weiter; interne `href`s gehen an den Router (`followInternalLink`) |
| Detailseite in der App | `feature-page.component.ts` | Routen `features/:slug` (en) und `de/features/:slug` (de), eager, **ohne Guard** (auch Angemeldete lesen sie; für sie endet die Seite mit einem Knopf zur Funktion, `renderFeatureBody(…, signedIn)` + `FEATURE_APP_PATH`, vorgerendert bleibt die Gastfassung), `canMatch: featureSlugMatch` — unbekannte Slugs fallen weiter bis „Seite nicht gefunden“ |
| Sprachhinweis | `lang-hint.component.ts` | siehe unten |
| Bilder | `public-app/landing/*.webp` | Bildschirmfotos der Detailseiten aus Dev-Demo-Daten (keine Nutzernamen, keine Partien von Privatpersonen, keine Verlagsbücher) |
| Gestaltung | `landing.scss` (global, nur Projekt `app`, `angular.json` → styles) | gilt für vorgerenderte und App-Fassung gleich |
| Vorrendern | `scripts/prerender-landing.mjs` (+ `.test.mjs`, `node --test`) | nach `ng build app` (Dockerfile, CI `build-frontend`): `landing.html` (en), `landing-de.html`, `feature-<slug>.html`, `feature-de-<slug>.html`, `robots.txt`, `robots-dev.txt`, `sitemap.xml` nach `dist/app/browser/` |
| Nur RookHub | `public-app/` (`og-image.png`, `landing-gate.js`) | Asset-Ordner nur im Projekt `app` — `public/` kopieren alle fünf Projekte |
| Auslieferung | `nginx.conf`: `location = /`, `= /de`, `= /en`, `~ ^/features/…`, `~ ^/de/features/…`, `= /robots.txt` + `map $host $rookhub_robots` | `/` → `landing.html`, `/de` → `landing-de.html`, Detailseiten → `feature-*.html`, Rückfall `index.html` (Schwesterseiten unverändert); `/en` → 301 auf `/` nur, wenn `landing.html` liegt (RookHub-Image); `*-dev`-Hosts bekommen `robots-dev.txt` (alles gesperrt) |

## Ablauf im Browser

1. Erstbesuch (kein Service Worker): nginx liefert `landing.html` — Text, `description`, `canonical`, `hreflang`,
   Open Graph und Twitter Card stehen im HTML (Detailseiten zusätzlich FAQ als `<script type="application/ld+json">`
   — ein Datenblock, kein ausführbares Skript, die CSP bleibt unberührt; `<` als `\u003c`). `landing-gate.js` setzt
   vor dem ersten Bild den Design-Modus (wie `ThemeService`) und blendet NUR auf der Startseite (`/`, `/de`, `/en`) den
   vorgerenderten Inhalt aus, wenn `rookhub_user` gesetzt ist oder die Adresse eine Abfrage trägt (`?h=` Einmal-Code)
   — dann geht es gleich aufs Dashboard. Detailseiten bleiben auch für Angemeldete sichtbar.
2. Angular startet mit denselben Bundles, leert `<app-root>` und zeigt Kopfleiste + `LandingComponent` mit
   demselben Markup.
   Auf der Startseite (nicht auf den Detailseiten) tritt die Kopfleiste zurück: „Konto anlegen“ umrandet, „Anmelden“ bis
   480 px ohne Füllung (`onLandingPage` in `shell/navbar.component.ts`, Adressen über `isLandingUrl`). Der vorgerenderte
   Platzhalter der Leiste trägt ohnehin nur „Anmelden“ als Textlink.
3. Mit Service Worker beantwortet der Worker die Navigation mit der `index.html`; Angular zeigt dieselbe Seite
   (auch offline). `landing*.html` stehen bewusst in keiner SW-Gruppe.

## Suchmaschinen

- `index.html` (Shell aller übrigen Seiten, auch der geteilten Links des OG-Renderers) trägt
  `<meta name="robots" content="noindex">`; das Vorrendern nimmt die Zeile in `landing*.html` heraus.
- `robots.txt`: erlaubt `/$`, `/de$`, `/features/`, `/de/features/`, `/landing/` (Bilder) und die Darstellungsdateien (`*.js`, `*.css`, `/fonts/`, `/icons/`, `/i18n/`,
  `og-image.png`), sperrt alles andere (ausdrücklich `/api/`, `/admin`). Eigene Gruppe ohne Sperre für die
  Vorschau-Abrufer der Messenger (Twitterbot, facebookexternalhit, LinkedInBot, Slackbot, Discordbot, TelegramBot,
  WhatsApp) — geteilte Links zeigen weiter ihre Vorschau.
- `sitemap.xml`: Startseite (`/`, `/de`) und alle Detailseiten in beiden Sprachen, jede Adresse mit `hreflang` en/de und
  `x-default` (= die englische Fassung).

## Strukturierte Daten, lastmod, X-Robots-Tag (1.184.0)

- **JSON-LD** (je Eintrag ein `<script type="application/ld+json">`-Block, `<` maskiert): Startseite `WebSite` +
  `WebApplication` als `@graph` (`landingJsonLd` in `prerender-landing.mjs`; Funktionen = Kartentitel, kostenloses
  Konto als `Offer` 0 EUR, bewusst KEINE `Organization`/`Person`). Detailseiten: `FAQPage` + `BreadcrumbList`
  (Startseite der Sprache → Funktion).
- **`<lastmod>`** in der Sitemap = Stand der Texte aus `scripts/landing-lastmod.json` (`date`, `hash`), NICHT das
  Build-Datum. `contentHash` bildet den Fingerabdruck von `LANDING`, `FEATURE_PAGES`, `FEATURE_COMMON`,
  `FEATURE_IMAGES`, `FEATURE_CTA`, `FEATURE_SLUGS`; ändert sich ein Text, wird `prerender-landing.test.mjs` rot und nennt
  den neuen Hash → `date` auf den Tag der Änderung, `hash` übernehmen.
- **`X-Robots-Tag`** (nginx, `map "$rookhub_og_site:$rookhub_dev_host:$uri" $rookhub_x_robots`, server-weites
  `add_header`): auf RookHub `noindex` für alles außer `landing*.html`, `feature-*.html` (= `$uri` nach `try_files`),
  `robots.txt`, `sitemap.xml` und Darstellungsdateien (Bilder unter `/landing/`, `og-image.png`, Bundles, Schriften …).
  `*-dev`-Hosts: `noindex, nofollow` auf jeder Antwort, auch der Schwesterseiten. Turnierseite/KidHub/LeagueHub/ClubHub
  sonst ohne Kopf. Test: `DeploymentConfigTests.XRobotsTag_…`. Hintergrund: Search Console meldete App-Adressen
  (`/puzzles/book/…?single=1&track=1`, gecrawlt im August, VOR der robots.txt) als „Gecrawlt – zurzeit nicht indexiert“.
  Solange robots.txt sie sperrt, liest Google den Kopf nicht neu — die Einträge altern einfach aus; der Kopf greift für
  alles, was trotzdem abgerufen wird (andere Suchmaschinen, Vorschau-Abrufer, künftige Freigaben in robots.txt).

### Vorschläge (nicht umgesetzt, Entscheidung des Betreibers)

- Ohne Konto nutzbare Werkzeuge (`/puzzles`, `/puzzles/endless`, `/analysis`, `/guess`, `/master-games`,
  Tablebase) bekämen eigene, vorgerenderte Einstiegsseiten mit Text — heute sperrt robots.txt sie, obwohl die
  Startseite darauf verlinkt.
- Nutzerinhalte indexierbar machen (öffentliche Kurse mit `PublicSlug`, geteilte Partien/Aufgabenblätter, Wochenpost):
  nur mit ausdrücklicher Freigabe je Inhalt.
- Weitere Sprachen der öffentlichen Seiten: `hr`/`hu` sind in der App vollständig gepflegt; Startseite + 6 Detailseiten
  wären je Sprache ~4 000 Wörter, das Schema `/<lang>/features/<slug>` trägt das ohne Umbau. Die 21 Teilsprachen nicht.
- Leistung: die vorgerenderten Seiten laden das ganze App-Bundle (~1,3 MB, ~43 Anfragen); auf einem gedrosselten Handy
  (4× CPU, ~1,6 Mbit/s) FCP ≈ 1,5–2 s, LCP einmal 8 s (Angular ersetzt den vorgerenderten Inhalt), CLS ≤ 0,03.
  Abhilfe wäre, Angular auf den öffentlichen Seiten erst bei Interaktion zu starten.

## Sprachhinweis statt Umleitung (1.097.0)

Keine automatische Umleitung nach Browsersprache. `LangHintComponent` (über Start- und Detailseite, NUR in der App,
nie im vorgerenderten HTML — Suchmaschinen sehen ihn nicht) zeigt eine schmale Leiste oben, wenn
`navigator.languages[0]` mit `de` beginnt und die Seite englisch ist („Diese Seite gibt es auch auf Deutsch.“ → `/de`
bzw. die deutsche Detailseite) oder umgekehrt auf einer deutschen Seite bei anderer Browsersprache („This page is also
available in English.“). Text im `lang` der Zielsprache, `role="region"` mit Namen, Schließen-Knopf mit `aria-label`
(48 px). Wahl oder Schließen merkt `localStorage rookhub_landing_lang_hint` (`chosen`/`dismissed`, Gerätevorliebe) —
danach nie wieder.

## Inhalt der Detailseiten

Nur, was es im Code gibt (Hilfe-Texte `help.s.*`, i18n, `docs/api/*`): Woodpecker (`woodpecker.md`), Aufgabenblätter
(`aufgabenblaetter.md`), Repertoire-Training + RepCheck (`repertoires.md`, `extension-api.md`), Partieanalyse mit
Fehler-Erklärungen (`gespeicherte-partien.md`, `docs/frontend/warum-war-das-ein-fehler.md`), Endlos-Puzzles inkl.
Teilen-Link, Bonuszeit/Bronstein (`endless-puzzle-sync.md`), Live-Bretter der Turnierseite (`live-bretter.md`). Die
E-Book-Bibliothek (Verlagsbücher) wird öffentlich NICHT beschrieben — auch die Karte der Startseite ist seit 1.097.0
entfernt. Ändert sich eine Funktion, den Text hier mitziehen.

## Was der Betreiber selbst tun muss

Google Search Console: Domain-Property `rookhub.org` (DNS-TXT-Eintrag, Hauptadresse seit 1.189.0) bestätigen — die bisherige für
`rookhub.oberschmid.homes` behalten; „Adressänderung“ dort erst melden, wenn es einmal eine 301-Weiterleitung gibt —, dann `sitemap.xml` einreichen und `/` per URL-Prüfung indexieren lassen.

## Schwesterseiten (nicht geändert)

Turnierseite, KidHub, LeagueHub, ClubHub liefern für `/robots.txt` und `/sitemap.xml` weiter ihre `index.html` (200,
HTML). Sinnvoll wäre dort je ein eigenes `robots.txt` (Turnierseite: öffentliche Turnier-/Kalenderseiten erlauben;
KidHub: Startseite; LeagueHub/ClubHub: alles sperren) — offen.
