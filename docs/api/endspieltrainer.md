# Endspieltrainer im Konto (auth, 1.221.0)

Der Trainer selbst läuft im Browser und ohne Konto (`docs/frontend/endspieltrainer.md`). Mit Konto stehen Fortschritt und alle
Schalter und Auswahlen zusätzlich hier und gelten auf jedem Gerät.

| Methode | Endpoint | Zweck |
|---|---|---|
| GET | `/api/endgames/progress` | Stand des Kontos, alle Geräte zusammen unter `others`; für „Als Nutzer ansehen“ |
| PUT | `/api/endgames/progress` | Stand eines Geräts melden, zusammengeführten Stand zurück; nie in einer Impersonation (403) |

PUT: `{ deviceId, progress: { <Übung>: { solved, best } }, changed: { <Schlüssel>: { value, seq } }, initial: { <Schlüssel>: <Wert> } }`.
Antwort beider: `{ own, others, settings, seq, full }`; `own` = Zähler des meldenden Geräts, `others` = Summe und kleinster Bestwert aller übrigen.

* **Ein Zähler je Gerät** (`EndgameProgresses`, Kennung = zufällige UUID je Gerät und Konto). Gemeldet wird der Gesamtstand, kein
  Zuwachs; der Server nimmt je Zeile die höhere Zahl gelöster Übungen und den kleineren Bestwert. Dieselbe Meldung darf beliebig oft und in
  beliebiger Reihenfolge kommen. Angezeigt wird `own + others`. Ein einziger Zähler mit Zuwachs zählte nach einer verlorenen Antwort doppelt.
* **Einstellungen** (`EndgameSettings`): `changed` = am Gerät geändert, überschreibt; `initial` = am Gerät vorhanden, füllt nur eine Lücke.
  Die Reihenfolge ist die des Eintreffens, die Uhr des Geräts spielt keine Rolle.
* **Jede Änderung gilt einmal**: das Gerät zählt seine Änderungen fortlaufend (`seq`), das Konto merkt sich je Gerät die höchste übernommene
  (`EndgameDevices`) und übergeht gleiche und kleinere. Sonst überschriebe eine Wiederholung nach verlorener Antwort oder eine überholte Anfrage die
  neuere Änderung eines anderen Geräts. `seq` der Antwort sagt dem Gerät, was erledigt ist. Es bleiben die Nummern der 100 zuletzt aktiven Geräte.
* **Schlüssel** vergibt die Oberfläche. Der Server prüft nur die Form (`[A-Za-z0-9][A-Za-z0-9:._-]*`, höchstens 64 Zeichen; Werte 1 bis 64
  druckbare ASCII-Zeichen) und behält unbekannte: Ein Gerät mit älterer Fassung löscht nichts von einer neueren.
* **Grenzen** (`EndgameProgressService`): 200 Übungen je Gerät, 200 Einstellungen und 100 Geräte je Konto, Rumpf 64 KB, `solved` 1 bis
  1 000 000, `best` 0 bis 1000 oder `null`, `seq` 1 bis 1 000 000 000. Darüber 400, gespeichert wird dann nichts. Ausnahme
  Geräte: beim 101. mit eigenen Zählern fehlen nur diese (`full: true`), Einstellungen und Mitlesen gehen weiter, und die Übersicht sagt es.
  Geräte werden nicht zusammengelegt, weil ein zurückkehrendes sonst doppelt zählte. Ein gelöschter
  Browser-Speicher zählt als neues Gerät, sobald dort etwas gelöst wird.
* **Gleichzeitige Meldungen**: eindeutiger Index + `Solved`/`Best`/`Seq` als Nebenläufigkeits-Kennzeichen, bei einem Zusammenstoß wird neu gelesen und
  wieder zusammengeführt (höchstens fünf Versuche; `EndgameProgressSqlTests` gegen MariaDB).
* **Kontolöschung**: `TrainingDataEraser.EndgamesAsync`, relational als `DELETE` ohne Laden und erst nach dem Anonymisieren. Der PUT sperrt die Nutzerzeile
  (`FOR UPDATE`), die Löschung hält sie zu diesem Zeitpunkt auch: eine gleichzeitige Meldung wird mitgelöscht oder findet kein Konto mehr.
  Ausgegebene Tokens gelten danach sofort nicht mehr, und für ein gelöschtes Konto antwortet der PUT 404. **Zusammenlegen** (`GuestAccountService.MergeAsync`) betrifft nur Gastkonten der
  Erweiterung; die haben keine Anmeldung im Browser und damit hier keine Zeilen.
