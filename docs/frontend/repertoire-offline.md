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
- **In der Kopie** gehen Linien, Kommentare, Varianten, Zugbaum, Stellungsfilter (nur Hauptzüge, Varianten kennt der Server) und
  Training. Bearbeiten, Lochfinder, Teilen, Zugstatistik, Karteikarten, Pool-Aktionen und Videos sind ausgeblendet.
- **Grenze**: Die Kopien liegen im `localStorage` (rund 5 Mio. Zeichen für alles zusammen).
