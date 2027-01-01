# Auth (offen, kein JWT nötig)

> Ausgelagert aus `CLAUDE.md` am 2026-10-11 (Abschnitt „REST API → Auth (offen, kein JWT nötig)“). Neue Doku zu diesem Bereich gehört HIERHER, nicht in die CLAUDE.md.

| Methode | Endpoint | Zweck |
|---------|----------|-------|
| POST | `/api/auth/register` | Registrierung `{ username, email?, password }` — E-Mail optional (`null` erlaubt, Unique-Index toleriert NULL-Duplikate). Benutzername und E-Mail werden über Kreuz geprüft (Name mit `@` ≠ fremde E-Mail, E-Mail ≠ fremder Name) → 409 — der Login gibt dem Benutzernamen Vorrang, ein Konto namens „opfer@…“ fing sonst die E-Mail-Anmeldung ab (Codereview A1-010) |
| POST | `/api/auth/login` | Login, gibt JWT zurück (gültig 30 Tage, mit `rememberMe` 90). Konto-Bremse: jeder Versuch wird vorab atomar gezählt (5 frei, dann 250 ms … 4 s Wartezeit); bei gebremstem Konto höchstens EINE Prüfung gleichzeitig, weitere sofort 429 (`Retry-After: 5`). Gezählt wird je KONTO — Benutzername in jeder Schreibweise und E-Mail-Adresse zusammen; ein unbekannter Name zählt in der Form, in der die Datenbank Namen vergleicht (`AuthService.FoldLoginName`: ohne Akzente und Groß/Klein), damit sich vorhandene und unbekannte Namen gleich verhalten. Gesperrtes Konto (`AppUser.LockedUntil`) → 403 `{ message, lockedUntil }` (`null` = unbefristet) — erst NACH der Passwortprüfung, ein falsches Passwort bleibt 401 (kein Konto-Orakel). Deckel (R1-001): `username` höchstens 255, `password` 1024 Zeichen (sonst 400), ein längerer Name zählt in der Bremse nicht (sofort 401); `login`, `register`, `forgot-password` und `reset-password` nehmen höchstens 16 KB Rumpf (`AuthController.AuthBodyLimit`, sonst 413) |
| POST | `/api/auth/forgot-password` | „Passwort vergessen" `{ email, site?, lang? }` — schickt (falls die Adresse zu einem aktiven Konto gehört) einen einmaligen Reset-Link (TTL 1 h) per Mail. Antwortet IMMER 200 (keine User-Enumeration). Suche, Token und Versand laufen als Hintergrundarbeit (eigene kleine Queue `IResetMailQueue` mit `ResetMailWorker`, 64 Plätze, voll = verworfen statt warten; seit R1-002 nicht mehr die Bot-Webhook-Queue), die Antwort wartet nicht darauf — die Antwortzeit verrät kein Konto (Codereview A1-009). Sperrfrist je Konto (R1-002): höchstens eine Mail je 2 Minuten und 5 in 24 Stunden, gezählt an `PasswordResetTokens.CreatedAt` (auch entwertete und Admin-Links); darüber passiert still nichts. Versand via `PasswordResetService` + `IEmailSender` (SMTP/MailKit); ohne `Email:SmtpHost` wird die Mail nur geloggt. Link-Basis = `App:BaseUrl`; `site` (UX-031, FESTE Liste, nie eine URL) `kidhub`/`leaguehub`/`turnier` → `App:KidHubBaseUrl`/`App:LeagueHubBaseUrl`/`App:TurnierBaseUrl` (leer = `App:BaseUrl`), dazu Betreff, Absendername und Gruß der Seite („KidHub — …", „dasselbe Konto wie bei RookHub"); `lang` `de` oder ohne Angabe = Deutsch, jede andere = Englisch |
| POST | `/api/auth/reset-password` | Neues Passwort setzen `{ token, newPassword }` — 204 bei Erfolg, 400 bei ungültigem/abgelaufenem/verbrauchtem Token. Token ist einmalig (`UsedAt`) |
| POST | `/api/auth/rh-session` | Geteilte Anmeldung der Schwesterseite übernehmen — Nachweis ist das Cookie auf der gemeinsamen Elterndomäne (`SharedSessionService`, `Path=/api/auth/rh-session`; `Auth:SharedSessionDomain` darf mehrere Domänen durch Komma enthalten, genommen wird die zum Host der Anfrage passende, ohne Treffer wird kein Cookie geschrieben). **204 = keine**, ohne Unterscheidung — bewusst kein 401: jeder anonyme App-Start fragt hier, und ein 401 zählte für die Überwachung als abgelehnter Anmeldeversuch (log-watcher `auth_bruteforce`, Fehlalarm 2026-09-15). Ein untaugliches Cookie wird dabei gelöscht |
| POST | `/api/auth/rh-session/end` | Geteilte Anmeldung beenden (Abmelden) — löscht das Cookie, immer 204 |
| POST | `/api/auth/handoff` | Übergabe-Code (JWT). Rumpf optional `{ challenge }` (PKCE S256, 1.189.0): Code für den Sprung zwischen `rookhub.org`/`*.rookhub.org` und `*.oberschmid.homes`, trägt den Anmeldezeitpunkt |
| POST | `/api/auth/rh-session/handoff` | Code einlösen `{ code, verifier? }` — mit geteiltem Cookie desselben Kontos ODER mit dem Prüfwert zur `challenge`; mit Prüfwert bleibt ein gültiges `rh_session` eines anderen Kontos stehen; die Cookie-Pflicht gilt, sobald eine Elterndomäne eingerichtet ist, unabhängig vom Host der Anfrage (F1-008) (Ablauf: `docs/oberflaechen.md`) |

**Rate-Limits** (`Startup/RateLimitingSetup.cs`, `Services/RateLimitPartitions.cs`; Stand 28.11.2026): `auth` 10/min je IP
nur für Login, Registrierung, Passwort vergessen/zurücksetzen/ändern (Brute-Force); `auth-handoff` 180/min für die
Übergabe zwischen den Oberflächen (`handoff` je Konto, `rh-session/handoff` je IP — vorher im `auth`-Fenster, jeder
Hub-Wechsel kostete zwei der zehn Login-Versuche; der Code ist 256 Bit Zufall, 60 s gültig, einmalig und ans geteilte
Cookie desselben Kontos gebunden); `auth-session` 180/min je IP (`rh-session`, `rh-session/end`); `auth-permissions`
90/min je Konto; darüber der globale Deckel 300/min je IP.

**Absolute Obergrenze der Sitzung** (Codereview A1-007/P-14, entschieden 25.10.2026): jede Anmeldung trägt ihren
Zeitpunkt als `auth_time`-Claim (Unix-Sekunden) im JWT UND im Cookie `rh_session`. Login, Registrierung und Passwortwechsel
setzen ihn auf jetzt; das Einlösen des Cookies (`rh-session`), die Übergabe (`handoff` → `rh-session/handoff`) und das
dabei neu geschriebene Cookie ERBEN ihn. Kein Token und kein Cookie läuft über `auth_time` + `Auth:SessionMaxDays`
(Vorgabe 90) hinaus, ein älteres Cookie wird nicht mehr eingelöst (204, Cookie gelöscht) — danach läuft das JWT ab, die
API antwortet 401 `invalid_token`, und die Oberfläche meldet ab (`SessionStore`-Ablauf bzw. `authInterceptor`). Vorher
schrieb jedes Einlösen ein frisches 30-Tage-Cookie samt neuem Token: eine abgegriffene Sitzung verlängerte sich endlos.
Der Passwortwechsel (`PUT /api/auth/change-password`) schreibt das Cookie wie der Login neu (A1-020) — der rotierte
Stempel entwertet das alte, sonst bräuchten die Nebenoberflächen danach eine neue Anmeldung.
Altbestand ohne Claim gilt beim nächsten Einlösen als „jetzt angemeldet" (kein Massen-Abmelden beim Deploy). Code:
`Services/Accounts/SessionLifetime.cs`; Impersonations-Tokens (2 h) tragen ihren eigenen Zeitpunkt. Eine gesenkte
Konfiguration wirkt auf bereits ausgegebene JWTs erst mit deren Ablauf.

**Datei-Ausweise enden mit der Anmeldung** (`Services/Accounts/FileAccessTickets.cs`): `<video>`, `<img>` und Download-Links schicken
keinen Bearer, sie tragen einen 12-h-Ausweis `?t=` (E-Books, „Meine Videos“, Trainerstunden). Er hält den Security-Stamp des Kontos und —
von der Erweiterung geholt — den API-Token dahinter fest; jede Einlösung prüft in der Datenbank: Konto nicht gelöscht, nicht gesperrt,
Stempel unverändert (Passwortwechsel, „überall abmelden“), Token nicht widerrufen oder abgelaufen, sonst 401. Unter einer
Impersonation läuft er höchstens bis zu deren Ende. Ausweise ohne Stempel gelten bis zu ihrem Ablauf. Die Oberfläche holt nach einem
neuen Anmelde-Token von selbst einen neuen.

**Passwort-Bestätigung ist gebremst**: `PUT /api/auth/change-password`, der E-Mail-Wechsel in `PUT /api/profile` und
`DELETE /api/profile/account` teilen sich je Konto eine Bremse nach der Regel der Anmeldung (`AuthService.VerifyOwnPasswordAsync`: nach
mehreren Fehlversuchen Wartezeit, währenddessen weitere Anfragen → 429 `login_throttled` mit `Retry-After`). Die Zählung ist von der
der Anmeldung getrennt, das richtige Passwort setzt sie zurück — ausgesperrt wird niemand, der sein Passwort kennt.

**Einstiegs-Tokens hängen am Einsteigenden** (R1-005, 09.11.2026): trägt ein Token den `imp`-Claim, prüft
`JwtTokenGate.ImpersonatorRejectionAsync` bei jeder Anfrage zusätzlich dessen Konto — gesperrt/gelöscht
(`impersonator-inactive`) oder ohne `users.manage`/Admin live (`impersonator-revoked`) → 401. In ein Admin-Konto gilt der Einstieg nur, solange der
Einsteigende selbst Admin ist (dieselbe Regel wie beim Einstieg). `POST
/api/admin/users/{id}/impersonate` trägt `[DenyWhileImpersonating]`: kein Einstieg aus einem Einstieg (imp-Claim und
Audit-Zeile nennten sonst das Zwischenkonto).

**Impersonation reist mit dem Sprung mit** (1.074.0, Nutzerwunsch 30.11.2026; vorher 403, Befund A1-001):
`POST /api/auth/handoff` mit einem Impersonations-Token liefert einen Code, der Admin (`imp`) und Ablauf (`exp`) des
Tokens festhält (`AuthHandoffTokens.ImpersonatorId`/`ImpersonationExpiresAt`); der Code lebt höchstens 60 s und nie
länger als die Impersonation. `POST /api/auth/rh-session/handoff` macht daraus wieder ein **Impersonations-Token**
(`AuthService.ContinueImpersonationAsync`): `imp`-Claim desselben Admins, Rechte des ZIELS, Ablauf = Restzeit der
Impersonation (nie mehr als 2 h, nie verlängert), Antwort mit `impersonating`/`impersonatorUsername`. Sicherheit:
- **Nie eine gewöhnliche Anmeldung**: kein geteiltes Cookie (`rh_session`) wird geschrieben, weder für das Ziel noch für
  den Admin; damit gibt es auch keine Verlängerung über die Restzeit (kein Refresh, kein Cookie-Tausch).
- **Alle Impersonations-Sperren gelten drüben genauso**: `DenyWhileImpersonating` und `IsImpersonating()` lesen den
  `imp`-Claim, `JwtTokenGate` prüft je Anfrage das Konto des Admins, `RequestLogContextMiddleware` schreibt
  `ImpersonatorId` ins Log; der Einlöse-Schritt selbst loggt „Impersonation eingeloest … Admin {ImpersonatorId}".
- **Gebunden an den Browser des Admins** (F1-008 sinngemäß): bei eingerichteter Elterndomäne tauscht der Server den Code
  nur gegen das geteilte Cookie des ADMINS (nicht des Ziels). Fehlt es (z. B. Admin-Cookie älter als 30 Tage), endet der
  Sprung ohne Anmeldung.
- Code nur aus einem Token mit lesbarem `exp` (sonst 403), einmal einlösbar, das Admin-Token selbst wird nie übertragen.
Oberfläche: siehe `docs/oberflaechen.md`, „Als ein Nutzer einsteigen".

**API-Tokens (PATs, `rkh_…`) laufen ab** (Codereview S1-007/P-14, entschieden 25.10.2026): `POST /api/profile/tokens`
befristet jeden neuen Token auf höchstens `Auth:PatMaxDays` (Vorgabe 365) — `expiresInDays` fehlt/`null` oder ist länger →
genau die Höchstdauer (`ApiTokenService.CreateAsync`); die Oberfläche bietet „Nie" nicht mehr an. Abgelaufene Tokens lehnt
die Prüfung ab (`ApiTokenService.FindValidAsync`, 401) und sie zählen nicht ins Limit von 20. **Altbestand** ohne Ablauf
(25.10.: 30 von 35 auf Prod) bekommt KEINE Migration, sondern den Datenlauf `LibraryImport pat-cap [--dry-run] [--days n]`
(`ExpiresAt = heute + 365` für Zeilen ohne Ablauf, wiederholbar) — auf Prod nur auf Zuruf, nach einem Dump, zuerst `--dry-run`.
RepCheck verbindet sich nach Ablauf neu (Ein-Klick-Verbindung).

Die alten Pfade `POST /api/auth/session` und `session/end` (samt Merk-Cookie `<name>_moved` und Cookie-Umzug in `GET /api/auth/permissions`) sind seit 0.828.1 entfernt (N6-001). Jedes Schreiben/Löschen des Cookies löscht weiterhin ein altes mit `Path=/api/auth` (ging an JEDEN Host der Elterndomäne mit eigener `/api/auth`-Anmeldung), bis die letzten vor 0.624.0 ausgegebenen Cookies abgelaufen sind.

Der alte Tauschpfad des Übergabe-Codes `POST /api/auth/handoff/exchange` ist seit 0.828.3 entfernt (F1-008); eingelöst wird nur noch über `POST /api/auth/rh-session/handoff`.
**Einmal-Codes atomar** (A1-008): Übergabe-Code und Reset-Link werden per bedingtem `UPDATE … WHERE UsedAt IS NULL` entwertet
(`OneTimeCodes.TryConsumeAsync`, InMemory-Rückfall wie `ChessableFetchLane.TryClaimAsync`) — von zwei gleichzeitigen Einlösungen
gelingt nur eine; der Reset entwertet VOR dem Setzen des Passworts. MariaDB-Beleg: `OneTimeCodeSqlTests`.

**Konten ohne E-Mail:** „Passwort vergessen“ erreicht sie nicht — ein Admin erzeugt mit `POST /api/admin/users/{id}/password-reset-link`
einen einmaligen Link (24 h), den er der Person weitergibt; eingelöst wird er wie ein Mail-Link über `reset-password`
(Details in `profil.md`).

## Frontend (alle fünf Oberflächen)

`core/auth.service.ts` ist die EINE Fassade (`AuthService`: `login`/`register`/`logout`, `currentUser$`, `has`,
`isAdminLive`, `impersonate`/`stopImpersonation`, `adoptSession`, `flushSessionEnd` …), dahinter seit der Zerlegung Z34:

| Datei | Aufgabe |
|---|---|
| `core/session-store.ts` | Token im Speicher (`rookhub_user`), Ablauf (`validUser`), `persist` bei vollem Speicher, lokales Aufräumen beim Nutzerwechsel, Merker `rookhub_session_end_pending` |
| `core/permission.service.ts` | Rechte: `perm`-Claims des Tokens, Live-Stand aus `GET /api/auth/permissions` (`PermissionRefresher`), `has`/`isAdminLive` |
| `core/impersonation.service.ts` | „Als Nutzer einsteigen": Admin-Sicherung `rookhub_admin_user`, Ein- und Ausstieg (ohne Sicherung meldet die Fassade ab; eine Tab-Impersonation aus einem Sprung endet nur im Tab, 1.074.0) |
| `core/login-follow-up.service.ts` | Nachlauf nach dem Anmelden: anonyme Sitzungen (Punktepartie, Puzzles, Endless, E-Books), Discord-Link, Präferenzen — per dynamischem `import()` (Zyklus-Brecher, hält die Feature-Dienste aus dem Start-Bündel) |
| `core/auth-response.ts` | `AuthResponse`, JWT-Payload/Ablauf |

Aufrufer nutzen nur `AuthService`; die Teile sind `providedIn: 'root'` und ohne Rückbezug auf die Fassade.

Während einer Impersonation schickt Endless keinen Stand zum Server (`EndlessStorageService`: kein
`migrateLocalToServer`, kein Fortschritts-PUT aus `saveConfig`) — die geräteweiten Endless-Schlüssel gehören dem Admin
und landeten sonst im Zielkonto (Codereview F3-007). Die lokalen Spuren werden beim Einstieg bewusst NICHT geräumt
(`clearLocalTraces` löschte die Admin-Sicherung).
