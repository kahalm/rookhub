# Repertoires offline

Issue #76. Alles im Browser, der Server ändert sich nicht.

- **Kopie**: Wolke an der Karte in `/repertoires` (`repertoire-offline.util.ts`): PGN, Trainingsstand, Intervalle, Reihenfolge, Angaben der Karte.
  Aufgefrischt beim Öffnen des Trainers mit Netz (alles) und der Ansicht mit Netz (Linien, Name; der Trainingsstand bleibt, dort
  können Bewertungen stehen, die noch nicht am Server sind).
- **Schalter „Offline-Modus“** (`core/offline-mode.ts`, `rookhub_offline_mode`, je Gerät, beim Abmelden geräumt): für schlechtes
  Netz, bei dem das Gerät als online gilt. An: Liste, Ansicht und Trainer nehmen die Kopie, **ohne** den Server zu fragen; auch
  `menuGuard('repertoires')` wartet nicht auf `/api/menu`, sondern nimmt den zuletzt geladenen Stand,
  und der App-Start auf diesen Seiten nicht auf die Rechte (`PermissionRefresher`, sonst bis 3 s). Ein Repertoire ohne Kopie
  (Direktlink) wird trotzdem geladen.
  Ergebnisse des Trainers werden sofort lokal verbucht und über die Offline-Warteschlange nachgesendet.
- **Von selbst**: Netzfehler oder 5xx beim Laden der Angaben oder der Linien → Kopie mit Hinweis und „Wiederholen“. Bei 4xx
  (gelöscht, nicht mehr geteilt) bleibt es beim Fehler. Dauert das Laden über 3 s und es gibt eine Kopie, steht unter dem
  Ladekreis „Im Offline-Modus öffnen“.
- **Bis zum Schalter kommen**: Antwortet der Server gar nicht, wartet `menuGuard` höchstens 2 s (`MENU_WAIT_MS`) und nimmt dann den
  zuletzt geladenen Stand, auf allen Seiten. Sonst käme man mit ausgeschaltetem Offline-Modus nicht mehr in die Liste.
- **In der Kopie** gehen Linien, Kommentare, Varianten, Zugbaum, Stellungsfilter (nur Hauptzüge, Varianten kennt der Server) und
  Training. Bearbeiten, Lochfinder, Teilen, Zugstatistik, Karteikarten, Pool-Aktionen und Videos sind ausgeblendet.
- **Speicherort**: Die PGN liegt in IndexedDB (`core/offline-pgn-store.ts`, Datenbank `rookhub-offline`), der Rest als kleiner Eintrag
  im `localStorage` (der fasst rund 5 Mio. Zeichen für ALLES). Jeder Text hat einen Zufallsschlüssel, der Eintrag nennt ihn (`pgnKey`).
  - Auffrischen: erst den neuen Text ablegen, dann umhängen, dann den alten löschen. Der übrige Eintrag wird NACH dem Ablegen gelesen,
    sonst ginge eine Bewertung verloren, die inzwischen dazukam.
  - Abmelden und „Cache leeren“ löschen den Text mit. Texte ohne Eintrag räumt `tidyRepertoireOffline` beim Öffnen der Liste nach 10 min weg.
  - Kopien von früher (PGN im Eintrag) bleiben lesbar und ziehen beim Öffnen der Liste um. Nimmt IndexedDB nichts an, bleibt es beim
    alten Ort. In „Als Nutzer ansehen“ immer, damit mit der Ansicht auch die PGN verschwindet.
  - Hat der Browser den Text weggeräumt, bleibt der Eintrag stehen, und das nächste Öffnen mit Netz füllt ihn wieder.
