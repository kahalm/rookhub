# Anmeldung bei Real Chess Training (RCT) mit dem RookHub-Konto

RCT (`~/claude/rct`, eigenes Projekt mit eigener Datenbank) bietet „Sign in with RookHub“ an. RookHub bestätigt dabei nur
„das ist Konto X, und es hat das Recht `rct.access`“; ein RookHub-Token geht nie an RCT. Das Recht wird unter Admin →
Rollen vergeben, vorbelegt hat es nur die Rolle `admin` (das Admin-Flag erfüllt es ohnehin).

| Methode | Route | Wer | Zweck |
|---|---|---|---|
| GET | `/api/rct-connect` | angemeldet | `{ enabled, allowed, callbackUrl }` für die Seite `/connect/rct` |
| POST | `/api/rct-connect/code` | angemeldet, nie in einer Impersonation | `{ state, challenge }` → `{ redirectUrl }`; ohne Recht 403 `notAllowed` |
| POST | `/api/rct-connect/exchange` | RCT-API, Header `X-Rct-Secret` | `{ code, verifier }` → `{ userId, username }`; sonst 400 `invalidCode` |
| POST | `/api/rct-connect/training` | RCT-API, Header `X-Rct-Secret` | `{ days: [{ userId, day, seconds }] }` → `{ ignoredUsers }`; ungültig 400 `invalidDays` (1.161.0) |
| POST | `/api/rct-connect/access` | RCT-API, Header `X-Rct-Secret` | `{ userId }` → `{ allowed }` (unbekannt, gelöscht, gesperrt, ohne Recht: alles `false`) |

Ablauf: RCT legt `state` und PKCE-Verifier in ein signiertes Cookie und schickt den Browser auf `/connect/rct` → Anmeldung,
falls nötig, dann Bestätigung → Rücksprung auf `<Rct:BaseUrl>/auth/rookhub#code=…&state=…` → die RCT-API löst ein.

- **Einmal-Code** (`RctConnectCodeStore`): 256 Bit, 60 s, nur im Speicher (als Hash), je Konto höchstens einer, beim ersten
  Versuch verbraucht. Bewusst getrennt von `AuthHandoffTokens`: ein dortiger Code ergibt eine RookHub-Anmeldung.
- **Code im Fragment** der Adresse: geht an keinen Server, steht also in keinem Log und keinem Referer.
- **Rücksprungadresse** nur aus der Konfiguration, der Aufrufer kann keine mitgeben.
- Recht, Löschung und Sperre werden beim Ausstellen, Einlösen und bei `access` ungespeichert gelesen. RCT fragt je Nutzer
  höchstens alle 5 Minuten nach; so endet dort der Zugang nach einem Entzug.
- Rate-Limit `rct-connect`: 240/min je Konto bzw. je Adresse.

## Trainingszeit aus RCT (1.161.0)

Die aktive Rechenzeit in RCT zählt in RookHub als eigene Quelle „Real Chess Training“ (`docs/api/trainingsziele.md`).

- RCT meldet je verbundenem Konto und **UTC-Tag** die **Tagessumme**, keinen Zuwachs (`RctTrainingService`). Gespeichert wird je
  Konto und Tag die höhere Summe (`RctTrainingDays`): Wiederholungen und überholte Meldungen ändern nichts.
- Übertragen werden nur Konto-Nummer, Tag und Sekunden. Beides geht von Server zu Server; im Browser kommt davon nichts vor.
- Höchstens 500 Einträge je Meldung, 1–86 400 Sekunden, Tag ab 2026-12-16 und höchstens einen Tag voraus. Ein ungültiger Eintrag
  weist die ganze Meldung ab. Rate-Limit `rct-training`: 30/min je Adresse.
- `ignoredUsers`: unbekannt, gelöscht, gesperrt oder ohne `rct.access` (ohne Unterschied). RCT behält diese Tage und meldet sie wieder.
- Ist RookHub nicht erreichbar, holt RCT die Meldung nach. Ältere Gesamtzeiten aus RCT werden nicht nachgebucht: sie haben keinen Tag,
  und ein Teil stammt aus RookHub.
- Das Ansehen der Review-Videos misst RCT nicht, es zählt also nicht.

Konfiguration: `Rct__BaseUrl` (`RCT_BASE_URL`, nur Schema + Host, https) und `Rct__SharedSecret` (`RCT_SHARED_SECRET`,
≥ 32 Zeichen, in RCT `ROOKHUB_SHARED_SECRET`). Fehlt eines oder ist es ein Platzhalter: Feature aus, Endpunkte 404.
