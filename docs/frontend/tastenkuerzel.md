# Tastenkürzel (`shared/shortcuts/`, #89)

Eine Liste für die RookHub-Oberfläche: `SHORTCUTS` in `shortcuts.ts` nennt je Aktion Kennung, Gruppe und Tasten. Jede Taste hat genau eine
Bedeutung (Test), Ausnahme sind Aktionen mit `own`, die es nur auf einer Seite gibt.

- **Taste lesen**: `isBoardHotkey(e)` sagt, ob der Druck dem Brett gehört, `shortcutOf(e)` welche Aktion gemeint ist. Nicht selbst auf `e.key` prüfen.
  Umschalt+Pfeil ist eine eigene Taste, bei Zeichen (`*`, `?`) zählt Umschalt nicht; Strg, Alt und Cmd gehören dem Browser.
- **Hier wirksam**: Die Seite im `router-outlet` hat eine Methode `shortcuts()` (`HasShortcuts`) und nennt nur, was gerade geht. Vor der Lösung eines Puzzles also nichts.
  Bausteine, die auf mehreren Seiten oder in Fenstern stehen, melden sich mit `ShortcutService.offer` an (Leseansicht). Fehlt `shortcuts()`, sagt die Übersicht, dass
  für die Seite noch nichts eingetragen ist.
- **Überall**: `d` Präsentieren und `i` Einfrieren gehören keiner Seite, `PresentService` meldet sie über `ShortcutService.global`.
- **Analyseraum**: `g` öffnet auf der eigenen Partie und am Analysebrett den Dialog „Raum eröffnen“.
- **Übersicht**: `?` überall außer in Eingabefeldern und Menüs, dazu das Tastatur-Symbol in der Kopfleiste (über 768 px) und „Tastenkürzel“ im Menü (beide nur mit Maus oder Touchpad). `ShortcutOverviewComponent` lädt erst beim Öffnen.
- **Texte**: `shortcuts.*` in den Sprachdateien.
- **Neue Taste**: Eintrag in `SHORTCUTS`, Text `shortcuts.action.<id>`, Behandlung und `shortcuts()` der Seite.

## Eigene Tasten

In der Übersicht lässt sich je Aktion die erste Taste ändern. `changeKey(id, taste)` sagt vorher, was das auslöst: `free`, `swap` (die andere Aktion bekommt die
bisherige Taste), `extra` (die andere verliert nur eine zusätzliche Taste) oder `blocked` (die andere braucht zuerst selbst eine neue, etwa wenn zwei Aktionen sie teilen).

- **Vorrang**: gewählte Taste, dann Vorgaben, dann zusätzliche Tasten (Pos1, Enter …), soweit sie noch frei sind.
- **`own`**: Taste nur einer Seite, gefragt mit `isShortcut(e, id)`. Sie darf dieselbe sein wie eine im Training, sonst keine.
- **`isFirstKey`**: wo Enter den Knöpfen gehört und nur die erste Taste weiterschaltet (Quiz, Fehlertraining).
- **Nicht wählbar**: Esc, Tab, F-Tasten, alles mit Strg, Alt oder Cmd.
- **Speicher**: `rookhub_shortcuts`, nur Abweichungen (`{"hint":"t"}`), wandert mit dem Konto (`ui-prefs-sync.ts` ↔ `UiPrefKeys.cs`).
- **Hinweise**: `'…' | translate: { key: 'hint' | shortcutKey }` für eine Taste im Text. Sätze, die mehrere Tasten nennen, laufen über `'…' | keyHint: 'advance'`: Bei
  Vorgabetasten gilt der Text, sonst `…Keys` mit den Tasten als Platzhaltern.

Eigene, feste Tasten haben Blättern in E-Books, Jahresrückblick, Zugliste und Umwandlungsauswahl.
