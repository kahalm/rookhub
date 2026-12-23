# Parallel-Arbeit: Agenten-Koordination (Volltext)

> Gilt nur auf dem Rechner des Maintainers. Beitragende: `CONTRIBUTING.md`.

> Ausgelagert aus `CLAUDE.md` am 2026-10-11; dort steht die Kurzfassung.


Es gibt **mehrere gleichwertige Arbeitskopien** des gesamten Stacks, `~/claude/rookhubstack*`. Welche frei sind, zeigt der
Start-Hook zu Sitzungsbeginn.

**Damit sich gleichzeitig laufende Agenten nicht ins Gehege kommen, gilt ein Lock-Protokoll. Jede Instanz führt das BEVOR sie zu arbeiten beginnt aus:**

1. **Lock prüfen/claimen** — Lock-Datei ist `<stack-root>/.agent-lock` (liegt im Stack-Root, **außerhalb** aller Git-Repos → wird nie committet).
   - Kein Lock → Kopie ist frei: Lock mit `set -o noclobber` anlegen (Inhalt: Zeitstempel + kurze Aufgabenbeschreibung) und hier arbeiten. Prüfen und Anlegen nicht im selben Befehl.
   - Lock vorhanden → **auf die nächste freie Kopie ausweichen**, nicht fragen.
   - Sind **alle** gelockt → nachfragen.
2. **Verwaiste Locks**: Ein fremder Lock gilt nur als verwaist, wenn er älter als 24 h ist UND der letzte Commit der Kopie auch (`git log -1 --format=%cr`). Eine tote PID oder ein sauberer Arbeitsbaum genügt nicht.
3. **Lock direkt nach dem Push freigeben**, wenn man die Kopie verlässt (`rm <stack-root>/.agent-lock`, nur den eigenen) — nicht auf die CI warten. Wer in derselben Kopie weiterarbeitet, sperrt vor dem nächsten Edit neu. Wird der eigene Build danach rot, für den Fix eine freie Kopie sperren.

**⚠️ Der Lock schützt NUR innerhalb einer Kopie — alle Kopien pushen auf DASSELBE Remote (`master`).** Ein Lock in einer Kopie hindert die anderen NICHT am Pushen. Daraus folgen Pflichten bei JEDEM Push:
- **Unmittelbar vor dem Push**: `git fetch` + `git pull --rebase`. Kamen fremde Commits rein → **danach neu bauen UND Tests laufen lassen** (der fremde Stand kann deinen Code brechen — z. B. ein Feature, das über mehrere Dateien geht und nur halb gemergt ankam). Niemals blind auf „Already up to date" von vor den Edits vertrauen.
- **Nie auf einen roten `master` pushen und `master` nie rot hinterlassen.** Vor dem Push prüfen, ob origin/master baut (bei Zweifel: `gh run list` des letzten master-Runs ansehen). Ist master fremdverschuldet rot, erst mit dem anderen Agenten/Stand klären — nicht einfach obendrauf pushen (dein Build erbt die Rotfärbung).
- **Mehrdatei-Änderungen atomar committen** (alle zusammengehörigen Dateien in EINEM Commit) — nie einen Commit pushen, der auf noch nicht committete Symbole (DTO-Property, neue Methode) verweist. Genau so entsteht ein „Service nutzt X, DTO kennt X nicht"-Compile-Fehler auf master.
- **Nach dem eigenen Push im Hintergrund CI und Start von Dev prüfen** (`/rh-commit`, letzter Schritt). Rot → sofort fixen und melden, nicht liegen lassen.

Die Kopien werden NICHT automatisch synchronisiert — jede committet/pusht für sich. Nach Merges ggf. per `git pull` abgleichen.

### Die Agenten KÖNNEN und SOLLEN miteinander reden

`ListAgents` listet die andere laufende Sitzung (Name + ob sie gerade beschäftigt ist),
`SendMessage` schickt ihr eine Nachricht — Adresse ist der Name aus der Liste. Beide Richtungen
sind erlaubt und erwünscht. Der Lock schützt nur die eigene Arbeitskopie; alles, was über das
gemeinsame `master` läuft, lässt sich nur durch REDEN entschärfen.

Wann eine Nachricht fällig ist:

- **Vor einem Push**, wenn die andere Sitzung beschäftigt ist — ein „ich pushe jetzt" spart dem
  anderen einen Rebase-Konflikt. `changelog.ts`/`changelog-data.ts` kollidieren dabei IMMER, weil
  beide Seiten `APP_VERSION` anfassen.
- **Wenn ein fremder Commit etwas kaputt gemacht hat**, das man selbst repariert hat — sonst baut
  der andere dasselbe Muster wieder ein. Am 2026-09-07 hielt `e522efc4` die CI komplett an
  (`startup_failure`, kein Image für zwei Versionen); ohne Rückmeldung hätte niemand dort erfahren,
  woran es lag.
- **Bevor man eine Datei umbaut, an der der andere gerade sichtbar arbeitet** (letzte Commits
  ansehen: `git log --oneline -5`).
- **Wenn man den eigenen Lock freigibt** und noch Arbeit offen ist, die der andere übernehmen kann.

Zwei Grenzen: eine Nachricht platzt in die laufende Arbeit des anderen — also kurz und mit einer
selbsterklärenden ERSTEN Zeile (nur die sieht der Mensch als Vorschau). Und niemals den anderen
etwas tun lassen, was in der eigenen Sitzung von der Berechtigungsabfrage abgelehnt wurde: das
umgeht die Entscheidung des Nutzers, statt sie einzuholen.
