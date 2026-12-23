# Mitmachen bei RookHub

**In English:** Contributions are welcome. Fork the repository, create a branch, and open a small pull request against `master`. Add a test for every fix or feature and provide user-visible text in German and English. Please do not change the version, the changelog or tags; the maintainer does that when merging. Issues and pull requests in English are fine. Report security problems privately, not in a public issue (see [Sicherheitslücken](#sicherheitslücken)).

Fragen vorab? [Discord](https://discord.gg/wczc4BJtMf) oder ein Issue. Bei größeren Vorhaben bitte zuerst ein Issue öffnen, damit niemand umsonst arbeitet.

## Ablauf

1. Repository auf GitHub forken und den Fork klonen.
2. Im Fork einen Branch anlegen, nicht auf `master` arbeiten: `git switch -c fix/kurzer-name`.
3. Ändern, Test dazuschreiben, Tests laufen lassen.
4. Pull Request gegen `master` von `kahalm/rookhub` öffnen und die Vorlage ausfüllen.

Ein Pull Request braucht grüne Tests (Check `tests-ok`) und eine Freigabe des Maintainers. Bei der ersten Beteiligung startet GitHub die Tests eventuell erst, wenn der Maintainer sie freigibt.

**Klein halten:** ein Thema je Pull Request. Umbauten ohne neues Verhalten in einen eigenen.

**Version, Changelog und Tags weglassen.** `changelog.ts` und `changelog-data.ts` ändert nur der Maintainer beim Übernehmen, sonst kollidiert jeder Pull Request mit jedem anderen. Die CI verlangt keinen Versionssprung. Ein Satz im Pull Request, was sich für Nutzer ändert, hilft für den Changelog-Eintrag.

## Einrichten

Docker mit Compose genügt, um Datenbank, API und Frontend zu starten und mit Testdaten zu füllen: [README, Schnellstart](README.md#schnellstart). Weitere Repositories braucht es dafür nicht. Für die Arbeit am Code zusätzlich das .NET SDK 10, Node.js 24 und Chrome oder Chromium (für die Frontend-Tests).

Am Frontend arbeitet es sich am schnellsten mit dem laufenden Dev-Stack und dem Entwicklungsserver daneben:

```bash
cd src/frontend/app
npm ci
npm start -- app --proxy-config proxy.conf.json    # http://localhost:4200
```

## Tests

Jeder Fix und jedes Feature braucht mindestens einen Test.

Backend (ohne Datenbank):

```bash
dotnet test tests/RookHub.Api.Tests
dotnet test tests/RookHub.Api.Tests --filter "FullyQualifiedName~RookHub.Api.Tests.Courses"    # nur ein Bereich
```

Diese Tests laufen gegen eine InMemory-Datenbank und sehen Fehler in der SQL-Übersetzung nicht. Für Abfragen und Migrationen gibt es Integrationstests gegen eine Wegwerf-MariaDB; ohne die Variable werden sie übersprungen. `--tmpfs` legt die Datenbank in den Arbeitsspeicher, auf der Platte kann die ganze Suite ein Vielfaches dauern:

```bash
docker run -d --rm --name rookhub-test-db --tmpfs /var/lib/mysql -e MARIADB_ROOT_PASSWORD=test -p 127.0.0.1:3399:3306 mariadb:11.8
ROOKHUB_TEST_MYSQL="server=127.0.0.1;port=3399;user=root;password=test" dotnet test tests/RookHub.Api.IntegrationTests
docker stop rookhub-test-db
```

**Wenig Arbeitsspeicher:** Beim Übersetzen der API braucht der Compiler wegen der vielen Migrationen mehrere GB. In einer kleinen Docker-VM kann der Bau deshalb abbrechen oder sehr lange dauern. Für Tests hilft dann `-p:SlimMigrations=true`: Der Compiler bekommt die alten Migrationen ohne ihr gespeichertes Datenmodell, die Dateien im Repo bleiben unverändert. Nicht für Images und nicht zusammen mit `dotnet ef` verwenden.

```bash
dotnet test tests/RookHub.Api.Tests -p:SlimMigrations=true
```

Frontend (in `src/frontend/app`):

```bash
npx ng test app --watch=false                                                      # RookHub
npx ng test app --watch=false --include='src/app/features/games/**/*.spec.ts'      # nur ein Bereich
npm run lint:ratchet && npm run lint:css:ratchet                                   # keine neuen Linter-Meldungen
npm run build -- app                                                               # Build wie in der CI
```

Die anderen Oberflächen heißen `turnier`, `kidhub`, `leaguehub` und `clubhub`. Sie teilen Code mit `src/app/`; die CI prüft alle fünf. Findet Karma keinen Browser, `CHROME_BIN` auf Chrome oder Chromium setzen.

Ohne installiertes .NET SDK laufen die Backend-Tests auch in einem Container (unter Git Bash `MSYS_NO_PATHCONV=1` davorsetzen):

```bash
docker run --rm -v "$PWD:/repo" -v rookhub-nuget:/root/.nuget -w /repo mcr.microsoft.com/dotnet/sdk:10.0 dotnet test tests/RookHub.Api.Tests
```

**Windows:** Die Dateien im Arbeitsordner brauchen Zeilenenden mit LF, sonst scheitern Tests, die Compose-Dateien und Workflows lesen. `.gitattributes` sorgt bei einem neuen Klon dafür. Einen älteren Klon ohne offene Änderungen stellt `git rm -r -q --cached . && git reset --hard` um.

## Stil und Gestaltung

- Dem Code der Umgebung folgen. Dienste, Controller, DTOs und Tests liegen nach Fachbereich in Unterordnern.
- Code-Regeln mit Begründung: [docs/konventionen.md](docs/konventionen.md). Für das Frontend zusätzlich [src/frontend/CLAUDE.md](src/frontend/CLAUDE.md).
- Oberflächen folgen [docs/DESIGN.md](docs/DESIGN.md), das ist verbindlich. Ist etwas dort nicht geregelt, im Pull Request fragen. Bei sichtbaren Änderungen bitte Screenshots (Handy und Desktop) anhängen.
- Neue oder geänderte Endpunkte in der passenden Datei unter [docs/api/](docs/api) beschreiben.

## Texte

Alles, was Nutzer lesen, kommt aus `src/frontend/app/public/i18n/` und braucht Deutsch (`de.json`) und Englisch (`en.json`). Ein Test verlangt jeden Schlüssel auch in `hr.json` und `hu.json`: Wer Kroatisch oder Ungarisch nicht kann, trägt dort den englischen Text ein und schreibt es in den Pull Request. Die übrigen Sprachen fallen von selbst auf Englisch zurück.

## Migrationen

```bash
cd src/api/RookHub.Api
dotnet ef migrations add <Name>    # einmalig vorher: dotnet tool install --global dotnet-ef
```

- Danach in die erzeugte Datei schauen: Ein leeres `Up()` heißt, dass etwas nicht stimmt.
- `*.Designer.cs` und den Modell-Schnappschuss nie von Hand ändern, vorhandene Migrationen auch nicht.
- Kam auf `master` inzwischen eine andere Migration dazu, die eigene entfernen und nach dem Rebase neu erzeugen.

Mehr dazu: [.claude/rules/migrations.md](.claude/rules/migrations.md).

## Mit Claude Code arbeiten

Das Repo enthält eine `CLAUDE.md` und Regeln unter `.claude/`. Für Beitragende gilt dort der Abschnitt „Für Beitragende“; was mit „nur Maintainer“ gekennzeichnet ist (Sperrdateien, direkter Push, Version, Tags), bitte nicht anwenden.

## Sicherheitslücken

Bitte **nicht** als öffentliches Issue oder im Discord melden, sondern privat über GitHub: Reiter „Security“ → [„Report a vulnerability“](https://github.com/kahalm/rookhub/security/advisories/new). Wer kein GitHub-Konto hat, schreibt an die Kontaktadresse im [Impressum](https://rookhub.org/impressum) der App.

## Lizenz

RookHub steht unter der [GPL-3.0](LICENSE). Mit einem Pull Request stellst du deinen Beitrag unter dieselbe Lizenz. Bitte nur Code, Bilder und Schachinhalte einreichen, die du so weitergeben darfst.
