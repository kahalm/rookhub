# RepCheck: Abschiedsseite und Nutzungstrichter (Frontend, 1.181.0)

Server-Seite (Endpunkte, Stufen, Datenhaltung): `docs/api/repcheck-trichter.md`.

## Abschiedsseite `/repcheck/bye`

- `features/repcheck/repcheck-bye.component.ts`, öffentliche Route ohne Guard (vor den Kurz-URL-Routen), nicht im Menü.
  Die Seite trägt wie jede SPA-Seite das `noindex` aus `index.html`, robots.txt sperrt sie ohnehin (nur Startseite frei).
- RepCheck öffnet sie nach der Deinstallation mit `?v=<version>&b=<chrome|firefox|edge|other>&l=<sprache>&i=<installId>`.
  `readUninstallParams` prüft jeden Wert (Version `1.2.3`, Browser aus der Liste, Sprache aus `SUPPORTED_LANGS`, UUID);
  Ungültiges wird `null`, die Seite funktioniert trotzdem.
- `l` schaltet die Anzeige per `LocaleService.applyUnsaved` um (nicht gespeichert, weder localStorage noch Cookie); beim
  Verlassen der Seite kommt die vorige Sprache zurück.
- Beim Laden EIN `POST /api/repcheck/uninstall` `{installId, version, browser, lang}` (Besuch; Fehler still). Absenden
  schickt dasselbe plus `reason` (`too_complicated | no_repertoire | missing_feature | bug | not_needed | other` oder
  `null`) und `text` (getrimmt, ≤ 500 Zeichen, leer → `null`). Ohne Grund und Text: Hinweiszeile statt Anfrage. Fehler
  beim Absenden: Zeile mit `role="alert"`, Eingabe bleibt.
- Texte: `repcheckBye.*` (en/de/hr/hu); die Grund-Beschriftungen nutzt auch der Admin-Reiter.

## Admin-Reiter „RepCheck-Trichter“ (`/admin?tab=repcheck`)

- `features/admin/tabs/admin-repcheck-funnel.component.*`, Schlüssel `repcheck` in `ADMIN_TAB_KEYS`, nur Admins (`null`
  in `ADMIN_TAB_PERMISSIONS`).
- `GET /api/admin/repcheck/funnel?from&to&kind&browser`; Vorgabe der Felder: heute − 90 Tage bis heute (lokale
  Kalendertage), `kind=all`, `browser=all`. Leeres Datumsfeld entfällt in der Abfrage (Server nimmt seine Vorgabe).
  Die Felder liegen im zugeklappten Kasten „Filter ▾“, abweichende Werte stehen als Chips daneben (von/bis = ein Filter).
  Jede Filteränderung lädt sofort (`LatestRequest`: eine spätere Antwort überschreibt nie die neuere).
- Trichter: Stufen fest in `FUNNEL_STAGES`-Reihenfolge, fehlende zählen 0, Prozent = `count / total` (`stageShare`).
- Nutzertabelle: Zeitpunkt-Stufen als Häkchen mit Tooltip, `active1/7/30` als Häkchen, sortierbar nach `connectedAt`
  (Standard neueste zuerst), Gäste und übernommene Gäste (`mergedIntoUserId`) gekennzeichnet.
- Gründe: Zähler je Grund, `null` = „ohne Angabe“ (nur Seite geöffnet); Freitexte mit Datum, Version, Browser, Sprache,
  zugeordnet ja/nein.
- Specs: `admin-repcheck-funnel.component.spec.ts` (OnPush-Host, Filter → Query, Prozent, Sortierung, Ladefehler, 390 px),
  `repcheck-bye.component.spec.ts` (Besuch einmal, Rumpf beim Absenden, 500 Zeichen, Sprache ohne Speichern).
