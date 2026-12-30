# RepCheck-Nutzungstrichter + Abschiedsseite (1.181.0)

Wunsch des Users 20.12.2026: sehen, wie weit neue RepCheck-Nutzer (Konten und Gäste) kommen, und nach einer
Deinstallation freiwillig nach dem Grund fragen. Keine Partie-Inhalte, keine IP.

## Datenmodell (Migration `RepCheckFunnel`, idempotent)

| Tabelle | Inhalt |
|---|---|
| `ExtensionMilestones` | je Konto/Gast eine Zeile (`UserId` PK, Cascade): `Browser` (chrome/firefox/edge/other aus dem Token-Namen „RepCheck (…)“/„RepCheck-Gast (…)“ bzw. `install`), erster Zeitpunkt je Meilenstein `ConnectedAt`, `MarkedAt`, `AnalyzeAttemptAt`, `AnalyzeAt`, `CourseImportAt`, `SavedGameAt`, `TrainingAt` |
| `ExtensionActivityDays` | `(UserId, Day)` — Tag (nur Datum) mit mindestens einem erfolgreichen Extension-Aufruf per API-Token |
| `ExtensionInstalls` | Installations-Kennung (UUID aus RepCheck, eindeutig) → `UserId?` (SetNull), Browser, Version, erste/letzte Meldung, `UninstalledAt` |
| `ExtensionUninstallFeedbacks` | Abschiedsseite: `InstallId?`, `Reason?` (feste Liste), `Text?` (≤ 500), Version, Browser, Sprache, Zeitpunkte — keine IP in der Tabelle (die Server-Protokolle führen sie wie bei jeder Anfrage 90 Tage). Der Hinweis auf der Seite (`repcheckBye.anonymous`) nennt die Kennung, die Zuordnung zum Konto und die Fristen (Angabe 400 Tage, Kennung mit Konto bis zur Kontolöschung und danach 400 Tage, Protokoll 90 Tage) |

Vorbelegung in der Migration: `ConnectedAt` = ältester noch vorhandener RepCheck-Token (widerrufene Tokens sind gelöscht),
Gäste ohne Token = Anlage des Gastprofils; Aktivitätstag = `LastUsedAt` dieser Tokens.

## Erfassen

- **Verbunden**: `ApiTokenService.CreateAsync` mit Scope `extension` und Name `RepCheck…` (Ein-Klick-Verbindung und Gast).
- **Aufrufe**: `ExtensionUsageFilter` an `ExtensionController` + `ExtensionGuestController` — nur API-Token (Claim
  `scope`, die Web-App mit JWT zählt nicht), nur 2xx; Tag höchstens einmal je Konto und Tag (Prozess-Merker + DB-Prüfung).
  Meilenstein je Aktion (Literalliste `ExtensionUsageFilter.Milestones`, Test `Filter_KindFor_LiteralMapping`):
  `AnalyzeGame` → Versuch, ohne `code` (also gegen ein markiertes Repertoire) zusätzlich Prüfung; `SetUseForExtension`
  mit `true` → markiert; `ImportExternalCourse`/`ChessableIngest*` → Kurs-Import; `SaveGame` → gespeicherte Partie;
  `RecordTrainingActivity` → Trainingszeit. Ein Fehler beim Vermerken lässt die Antwort nie scheitern.
- **Installation**: `POST /api/extension/install` und `installId` bei `POST /api/extension/guest` (siehe [extension-api.md](extension-api.md)).
- **Gast-Übernahme**: Meilensteine min je Spalte, Tage vereinigt, Installationen umgehängt (`ExtensionUsage.MergeAsync`).

## Abschiedsseite

RepCheck (≥ 1.86.0) setzt `runtime.setUninstallURL` auf `<RookHub>/repcheck/bye?v=<version>&b=<browser>&l=<sprache>&i=<installId>`.
Die Seite (en/de/hr, öffentlich) meldet beim Laden einen Besuch und auf Wunsch Grund + Freitext:

| Methode | Route | Beschreibung |
|---|---|---|
| POST | `/api/repcheck/uninstall` | **AllowAnonymous**, Drossel `anonymous-write` je Adresse, Rumpf ≤ 8 KB. `{ installId?, version?, browser?, lang?, reason?, text? }` → immer 204. `reason` ∈ `too_complicated`, `no_repertoire`, `missing_feature`, `bug`, `not_needed`, `other` (sonst verworfen), `text` auf 500 Zeichen gekappt; ungültige Kennung/Version/Sprache werden verworfen, nicht abgelehnt. Mit Kennung ergänzt eine zweite Meldung binnen 24 h dieselbe Zeile (Besuch → Absenden) und setzt `ExtensionInstalls.UninstalledAt`. Keine IP. Code: `RepCheckFarewellController`, `ExtensionUsage.RecordUninstallAsync` |

## Admin-Auswertung

| Methode | Route | Beschreibung |
|---|---|---|
| GET | `/api/admin/repcheck/funnel?from&to&kind&browser` | Admin. Kohorte = Verbindung im Zeitraum (Vorgabe letzte 90 Tage), `kind` all/account/guest, `browser` all/chrome/firefox/edge/other. → `{ from, to, total, stages[{key,count}], users[…], reasons[{reason,count}], feedback[…] }`. Stufen: connected, marked, analyzeAttempt, analyze, courseImport, savedGame, training, active1, active7, active30, uninstalled. Gespeicherte Meilensteine werden mit dem Bestand ergänzt (früherer Zeitpunkt gewinnt): Browser-Importe (`ChessableImports.FromBrowser`), Kurse anderer Lernseiten (Dateien `<quelle>-….pgn`), Plattform-Partien (`SavedGames` lichess/chess.com), Trainingszeit (`ChessableActivities`), markierte Repertoires (frühestens ab Verbindung). „Wieder aktiv nach N Tagen“ = ein Aktivitätstag (gespeichert oder abgeleitet aus Trainingszeit, Partien, Importen) ≥ N Tage nach dem Verbindungstag. Rückmeldungen nach Eingang im Zeitraum (höchstens 200 mit Grund/Text), `linked` = Kennung einem Konto zugeordnet. Code: `RepCheckFunnelService`, `RepCheckFunnelController` |

Seite: Admin → „RepCheck-Trichter“.

## Speicherdauer

Meilensteine bis zur Kontolöschung (Cascade). Aktivitätstage, Rückmeldungen der Abschiedsseite und Installationen ohne
Konto: 400 Tage (`ExtensionUsage.RetentionDays`, täglicher Aufräumlauf), je Tabelle höchstens `Retention:AnonymousCap` Zeilen — siehe [speicherdauer.md](speicherdauer.md).
