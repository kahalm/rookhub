# Profil (auth)

> Ausgelagert aus `CLAUDE.md` am 2026-10-11 (Abschnitt „REST API → Profil (auth)“). Neue Doku zu diesem Bereich gehört HIERHER, nicht in die CLAUDE.md.

| Methode | Endpoint | Zweck |
|---------|----------|-------|
| GET | `/api/profile` | Eigenes Profil |
| PUT | `/api/profile` | Profil bearbeiten. E-Mail (= Reset-Anker) wechselt nur mit `currentPassword` (auch Erst-Setzen/Entfernen; sonst 403), danach Hinweis-Mail an die bisherige Adresse. Eine neue E-Mail darf weder fremde E-Mail noch fremder Benutzername sein → 409 (nur bei echtem Wechsel, Bestandskollisionen blockieren das Speichern nicht; Codereview A1-010) |
| DELETE | `/api/profile/account` | Konto löschen (DSGVO: anonymisiert Identität+PII, behält Statistik). Passwort falsch → 401, gebremst → 429 `login_throttled` (`auth.md`). Das **Haus-Konto** → 409 `house_account_delete` (ebenso beim Löschen durch einen Admin), solange es seine Engines als Haus-Engine freigibt oder in `MasterAnalysis:OwnerUserId`/`TacticHarvest:OwnerUserId` steht: ihm gehören die gemeinsamen Hintergrundanalysen |
| GET | `/api/profile/player-search?lastName=&firstName=` | Spielersuche (ChessResults + FIDE) |
| POST | `/api/profile/discord/link` | Discord verknüpfen via bot-signiertem Token `{ token }` (400 ungültig/abgelaufen oder vor dem Freiwerden der Discord-ID für ein anderes Konto ausgestellt: Vermerk je ID in Tabelle `DiscordLinkReleases` bis frei + `Discord:LinkTokenMaxAgeDays` (Standard 30 = Bot-TTL), gesetzt bei Trennen/ID-Wechsel/Kontolöschung im selben Speichern, überlebt Neustarts — `DiscordLinkService`, Codereview A1-011; 409 Discord-ID schon vergeben) |
| DELETE | `/api/profile/discord` | Discord-Verknüpfung trennen — alte Bot-Links dieser ID löst danach nur noch dieses Konto ein (A1-011) |
| GET | `/api/profile/tokens` | Eigene API-Tokens (ohne Raw-Token) |
| POST | `/api/profile/tokens` | Neuen Token anlegen `{ name, expiresInDays?, scope? }` — `scope` ∈ `extension` (Vorgabe, nur `/api/extension/*`) / `engine` (nur `/api/external-engine/*`, der Engine-Provider, seit 0.537.0) / `diagrams` (nur `/api/diagram-worker/*`, externe Diagramm-Worker, 0.870.0 — anlegen nur mit `ebooks.manage`, sonst 403); Raw-Token nur einmalig im Response. Höchstens 20 Tokens je Konto — abgelaufene zählen nicht mit (Codereview S1-007). `expiresInDays` fehlt/`null` oder > `Auth:PatMaxDays` (Vorgabe 365) → genau diese Höchstdauer; kein Token läuft mehr nie ab (P-14, siehe `auth.md`) |
| DELETE | `/api/profile/tokens/{id}` | Token widerrufen. Bei `engine`: die damit angemeldeten Engines bekommen keine Arbeit mehr, bis sie sich neu anmelden; ihre Registrierung bleibt (`eigener-engine-broker.md`, „Widerruf des Engine-Tokens“) |

**Gemerkte Wahlen im Profil** (1.015.1): `GET/PUT /api/profile` tragen zusätzlich `solveModes` (Spielweise je
Puzzle-Bereich: `{ "<bereich>": { mode: "training"|"easy", at: <ms> } }`, Bereiche `*`, `course:*`, `puzzles`, `daily`,
`book`, `endless`, `course:<id>`, `weekly:<id>`, `woodpecker:<id>`) und `courseLanguages` (Sprache der Kurs-Kommentare
je Kurs: `{ "b<bookId>": { lang, at } }`, `lang` eine der 25 Oberflächensprachen oder die Quellsprache in Kürzel-Form).
Ein PUT schickt nur geänderte Einträge; der Server führt je Schlüssel zusammen, der jüngere `at` gewinnt
(`Services/Accounts/ProfileChoiceMaps.cs`). Deckel 200 Einträge (älteste fliegen, `*`/`course:*` nie), höchstens 250 je
Anfrage, ungültige Schlüssel/Werte → 400, `at` in der Zukunft (> 1 Tag) wird auf jetzt gesetzt. Gespeichert als JSON in
`UserProfiles.SolveModesJson` / `CourseLanguagesJson`, bei der Kontolöschung geleert. Client: `SolveModeService` und
`CourseLanguageService` führen beim Laden des Profils zusammen (Profil gewinnt, jüngerer gewinnt, Gerätestand einmal
hochladen) und warten vor dem Dialog bzw. vor dem Laden einer Kursseite (`courseLanguageReadyGuard`) auf das Profil.

**Sprache der Partie-Zusammenfassung** (1.150.0): `summaryLanguage` an `GET/PUT /api/profile` — Kürzel einer der 25
Oberflächensprachen oder `null` (= wie die Oberfläche, Vorgabe); im PUT `""` setzt zurück, ein fehlendes Feld lässt sie stehen,
unbekannte Sprache → 400. Spalte `UserProfiles.SummaryLanguage`. Bestimmt, in welcher Sprache Zusammenfassungen gezeigt,
angefordert und über Teilen-Links gelesen werden (`docs/api/partie-zusammenfassung.md`, „Sprachen“). Profilkarte
`features/profile/summary-language-card.component.ts`.

**Zugschreibweise**: `moveNotation` an `GET/PUT /api/profile` — `figurine` (♘f3), `english` (Nf3) oder `null` (= Figurenbuchstaben
der Oberflächensprache, Vorgabe); im PUT setzen `""` und `language` zurück, ein fehlendes Feld lässt sie stehen, anderes → 400.
Spalte `UserProfiles.MoveNotation`. Wirkt nur auf die Anzeige (`docs/DESIGN.md` 5.14). Angemeldete
Geräte übernehmen sie bei jedem Laden der Seite (`provideProfileOnStart`: RookHub, Turnierseite, LeagueHub).

**Vorgaben gehören zu EINEM Konto** (`core/account-view.ts`): beim „Als Nutzer ansehen“ bekommt das angesehene Konto einen
eigenen Speicherbereich — `localStorage` liefert für alle Schlüssel mit Kontobezug (`isAccountKey`: Klasse `user` in
`local-storage-keys.ts`, `SYNCED_UI_PREF_KEYS`, Spielweise, Brett, Zugschreibweise) die Werte unter `rookhub_view:…`; Sitzung, Sprache,
Design und die konto-gestempelten Warteschlangen laufen durch. Der eigene Gerätestand bleibt liegen und gilt nach dem Ende
wieder, der Bereich fällt weg. Einstieg in RookHub: Bereich im localStorage (alle Tabs), Ansicht aus einem Sprung: im
sessionStorage (dieser Tab). Geschaltet wird allein in `SessionStore`, vor jedem Melden der Sitzung; `deviceStorage()` ist
der Gerätespeicher auch während der Ansicht. Währenddessen schickt `PreferencesService` nichts ins Profil, und der Server
übergeht `uiPrefs`, `solveModes` und `courseLanguages` bei einem Impersonations-Token (die übrigen Felder gehen weiter).
Beim normalen Kontowechsel merkt `rookhub_prefs_owner`, wem die abgeglichenen Vorgaben am Gerät gehören: meldet sich ein
anderes Konto an, fallen sie weg und kommen aus dessen Profil; als Gast Gewähltes übernimmt das erste Konto. Eine
Profil-Antwort, die erst nach einem Wechsel eintrifft, wird verworfen.

**Anzeige-Vorlieben im Profil** (1.018.0): `uiPrefs` an `GET/PUT /api/profile` = `{ "<Speicher-Schlüssel>": { v: "<roher
localStorage-Wert>", at } }`, nur Schlüssel aus der Whitelist `Services/Accounts/UiPrefKeys.cs` (handgespiegelt von
`SYNCED_UI_PREF_KEYS` in `core/ui-prefs-sync.ts`, beide Seiten mit Literal-Test), Wert ≤ 2 000 Zeichen, sonst 400;
zusammengeführt wie `solveModes`, Spalte `UserProfiles.UiPrefsJson`, bei der Kontolöschung geleert. Die Seiten schreiben
ihren Schlüssel unverändert selbst; `ui-prefs-sync.ts` hält ein Abgleich-Abbild (`rookhub_ui_prefs_sync`, Konto-Spur) und
gleicht ab beim Laden des Profils (Anmelden, Kontowechsel, Handoff), wenn der Tab in den Hintergrund geht, und beim
Abmelden bzw. Kontowechsel noch mit dem Token der endenden Sitzung (`flushUiPrefsBeforeLogout`). Konto-gebundene
Schlüssel (`lh-club`, `lh-training-lines`, `rh.turnier.historyView`) bleiben `user` im Gerätespeicher und kommen nach dem
Anmelden aus dem Profil zurück; der LeagueHub-Verein zieht über das Ereignis `rh-ui-prefs-applied` nach.

**Nutzerverwaltung durch Admins** (Codereview 2026-09-29): `DELETE /api/admin/users/{id}` anonymisiert jetzt wie die
Selbstlöschung (`ProfileService.EraseUserAsync`, kein 409 durch Restrict-FKs mehr), `GET /api/admin/users` listet keine
gelöschten Konten (A9-004). Der Löschkern selbst liegt in `Services/Accounts/Erasure/` (Zerlegung Z15): `UserDataEraser.Steps` ist die
feste Reihenfolge der Löscher je Bereich (`CourseDataEraser`, `SocialDataEraser`, … — ein Bereich darf mehrmals vorkommen,
FK-/Speicher-Reihenfolge), danach anonymisiert `UserDataEraser` die Identität im selben Save. `ProfileService.EraseAsync` legt EINE
Transaktion darum (`READ COMMITTED`: Zeilen, die währenddessen jemand ändert, etwa ein laufender Analyse-Auftrag, halten sie nicht auf;
Ausführungsstrategie, wiederholbar): scheitert ein Schritt, ist nichts gelöscht. In derselben Transaktion gehen zuerst
die übernommenen Gastprofile (`GuestMergedIntoUserId`, auch über mehrere Stufen) denselben Weg. Punktepartien anderer auf einer
Analyse des Kontos bleiben mit ihrem Ergebnis, die Analyse bleibt dafür als leere Zeile stehen; fertige Meister-, Vereins- und
Liga-Analysen eines Haus-Engine-Kontos bleiben ganz ([speicherdauer.md](speicherdauer.md)). Eine neue Beziehung, die ein Löschen aufhält
(Restrict), muss in `AccountErasureTests.EveryBlockingRelation_IsKnown` eingetragen und im Löschkern berücksichtigt werden. Neue nutzereigene Tabelle →
in den passenden Löscher (oder mit Grund in `ProfileServiceTests.DeletionExempt`), sonst schlägt
`DeleteAccount_CoversEveryUserOwnedTable` an. Löschpflicht A1-018 (Entscheidung User 25.10.): Puzzle-Challenges
(`PuzzleChallenges`, als Absender wie Empfänger) und Revanche-Vermerke (`RevengeNotifications`, als Rächer wie Ziel)
gehen mit dem Konto (`PuzzleDataEraser`); als Empfänger erhaltene `CourseShares`/`RepertoireShares` und
`LeagueShares.CreatedByUserId` bleiben bewusst stehen (über Buch/Repertoire bzw. Verein verwaltet, begründet in
`ProfileServiceTests.KnownGapsA1018`). **Admin-Recht setzen** (F5-013, `users.manage`): `PUT /api/admin/users/{id}/admin`
`{ isAdmin }` setzt einen Soll-Wert (idempotent; nur Admins, nie das eigene Konto; fehlender Wert → 400);
`POST …/toggle-admin` ist veraltet und entfällt in einer späteren Version. **Sperren statt löschen** (F5-011, `users.manage`): `POST /api/admin/users/{id}/lock`
`{ until: ISO-UTC | null, reason?: string }` (null = unbefristet, `AppUser.LockedIndefinitely`; `reason` nur ins Protokoll, Zeile „AdminLock“, eine Zeile, ≤ 200 Zeichen, P-4) bzw. `DELETE …/lock` → 200 `AdminUserDto`
(mit `lockedUntil`). Die Sperre setzt `AppUser.LockedUntil`, rotiert den Security-Stamp (laufende Sitzungen enden sofort)
und verwirft den Auth-Cache; Konto, Daten und API-Tokens bleiben. `AuthUserValidation` zählt eine laufende Sperre als
inaktiv, API-Token- und Engine-Token-Prüfung weisen gesperrte Besitzer ab, Impersonation eines gesperrten Kontos → 400.
Guards: nicht sich selbst (400), Ende in der Zukunft (400), Admin-Konten nur durch Admins (403).
Oberfläche (P-4, 2026-10-26): Admin → Nutzer, „Sperren …“ (Dialog `features/admin/lock-user-dialog.component.ts`: bis
einschließlich eines Tages oder unbefristet, Grund optional) bzw. „Entsperren“, Status „Gesperrt bis …“ in Zeile und Karte.
**Reset-Link für Konten ohne E-Mail** (UX-002 / P-2, `users.manage`, 0.828.0): `POST /api/admin/users/{id}/password-reset-link`
→ 200 `{ link, expiresAt }` (ISO-UTC). `PasswordResetService.IssueAdminResetLinkAsync` legt wie „Passwort vergessen“ einen
einmaligen Token an (nur SHA-256 in `PasswordResetTokens`, offene ältere Tokens entwertet), schickt aber keine Mail — der
Admin gibt den Link über den Kanal der Person weiter, sie setzt selbst ein neues Passwort (`/api/auth/reset-password`,
entwertet wie jeder Reset Sitzungen und API-Tokens). Gültig 24 h (`AdminLinkTtl`; Mail-Link 1 h). Der Admin setzt und sieht
kein Passwort. 404 unbekannt/gelöscht; Admin-Konten nur durch Admins (403, sonst übernähme eine delegierte Rolle mit
`users.manage` ein Admin-Konto). Oberfläche: Schlüssel-Knopf bzw. ⋮-Eintrag „Reset-Link erzeugen“ in der Nutzerliste,
Dialog mit Kopieren-Knopf (`reset-link-dialog.component.ts`).
