# Tastenkürzel (`shared/shortcuts/`, #89)

Eine Liste für die RookHub-Oberfläche: `SHORTCUTS` in `shortcuts.ts` nennt je Aktion Kennung, Gruppe und Tasten. Jede Taste hat genau eine
Bedeutung (Test), Ausnahme sind Aktionen mit `own`, die es nur auf einer Seite gibt.

- **Taste lesen**: `isBoardHotkey(e)` sagt, ob der Druck dem Brett gehört, `shortcutOf(e)` welche Aktion gemeint ist. Nicht selbst auf `e.key` prüfen.
  Umschalt+Pfeil ist eine eigene Taste, bei Zeichen (`*`, `?`) zählt Umschalt nicht; Strg, Alt und Cmd gehören dem Browser.
- **Hier wirksam**: Die Seite im `router-outlet` hat eine Methode `shortcuts()` (`HasShortcuts`) und nennt nur, was gerade geht. Vor der Lösung eines Puzzles also nichts.
  Bausteine, die auf mehreren Seiten oder in Fenstern stehen, melden sich mit `ShortcutService.offer` an (Leseansicht). Fehlt `shortcuts()`, sagt die Übersicht, dass
  für die Seite noch nichts eingetragen ist.
- **Übersicht**: `?` überall außer in Eingabefeldern und Menüs, dazu das Tastatur-Symbol in der Kopfleiste (über 768 px) und „Tastenkürzel“ im Menü (beide nur mit Maus oder Touchpad). `ShortcutOverviewComponent` lädt erst beim Öffnen.
- **Texte**: `shortcuts.*` in den Sprachdateien.
- **Neue Taste**: Eintrag in `SHORTCUTS`, Text `shortcuts.action.<id>`, Behandlung und `shortcuts()` der Seite.

Noch nicht über die Liste, aber mit denselben Tasten und in der Übersicht genannt: Analyseraum, Kalkulation, Lernkarten, Partieseiten, Formular-Werkbank, geteilte
Rekonstruktion, Gesamtbaum. Ohne Angabe: E-Books, Jahresrückblick. Fest in den Texten stehen die Tasten noch in den Knopf-Hinweisen („Taste H“).
