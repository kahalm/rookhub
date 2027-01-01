# Präsentation

Zeigt einem Publikum das Brett der offenen Seite: in einem zweiten Fenster am selben Rechner oder auf einem anderen Bildschirm (Beamer, Fernseher), gesteuert auch vom Handy.

## Endpunkte (`/api/presentations`)

| Methode | Pfad | Wer | Zweck |
|---|---|---|---|
| POST | `/screens` | offen | neuer Bildschirm: `{ id, code, codeExpiresAt }` |
| GET | `/screens/{id}/stream` | offen, nur mit der Kennung | Server-Sent Events: `waiting`, `paired`, `frame`, `end` |
| POST | `/pair` | Konto, 10/min | `{ code }` → `{ key }`, 404 `presentation_code` |
| PUT | `/frame` | Konto + Header `X-Presentation-Key` | Bild zeigen, 404 `presentation_ended` |
| DELETE | `/` | Konto + Header | beenden |

`PresentationHub` hält alles nur im Arbeitsspeicher, ein Neustart der API beendet laufende Präsentationen. Der Code hat sechs Ziffern, gilt 15 Minuten und genau einmal. Nach 6 Stunden ohne neues Bild
ist Schluss. Der Bildschirm kann nichts steuern und kennt den Schlüssel nicht; der Schlüssel gilt nur für das Konto, das gekoppelt hat. Der Schlüssel steht im Header, der Code im Anker der
QR-Adresse (`/present/connect#code=…`), die Kennung des Stroms wird in den Protokollen maskiert (`SecretPathMask`, `nginx.conf`).

## Oberfläche

- **`PresentService`** (`shared/present/`): fragt die Seite im `router-outlet` alle 150 ms nach `presentView()` (`HasPresentation`) und schickt nur Änderungen. Eine Seite ohne Brett lässt das letzte Bild
  stehen. Die Kopplung liegt im `sessionStorage` und übersteht ein Neuladen; die Schalter „Publikum sieht“ im `localStorage`.
- **`buildFrame`** entscheidet, was das Publikum bekommt: Brett immer, Titel, letzter Zug und Pfeile als Vorgabe, Züge, Kommentar, Bewertung (mit Engine-Pfeilen) und
  Engine-Linien (bis zu fünf, mit Tiefe) nur zugeschaltet. Mit Linien entfällt die einzelne Bewertung: sie steht an der ersten. Züge gehen nur bis zur gezeigten Stellung.
- **Zweites Fenster** (`WindowLink`): `BroadcastChannel`, kein Server, kein Konto. Schließt es jemand, endet die Präsentation.
- **Anderer Bildschirm** (`ScreenLink`): immer nur ein Bild unterwegs, es zählt das neueste.
- **`/present`**: Seite fürs Publikum. Mit Kennung im Anker das zweite Fenster, sonst zeigt sie Code und QR-Code. **`/present/connect`**: Ziel des QR-Codes; verbunden wird erst auf Knopfdruck, damit ein
  untergeschobener Link nichts mitlesen lässt.
- **Neue Seite anbinden**: `presentView()` ergänzen. Heute: eigene und geteilte Partie, Analysebrett, Analyseraum, Puzzles, Endless, Kurse/Bücher/Wochenpost/Woodpecker.

## Aufgaben

`presentView().task` nennt Kennung und Trainingsstellung. Bis „Lösung zeigen“ sieht das Publikum nur diese Stellung, ohne Pfeile und Titel (ein Kapitelname verriete oft das Motiv). Die nächste Aufgabe
ist wieder verdeckt.

Was präsentiert wird, zählt nicht: kein Versuch, keine Elo, kein Kursfortschritt; ein Endless-Lauf mit präsentierten Aufgaben kommt nicht in die Historie und bricht keinen Rekord. Der Schalter „Aufgaben
werten“ in der Leiste gilt bis zum Ende der Präsentation. Ausnahme **Woodpecker**: Aufgaben zählen immer, weil der Server die nächste Aufgabe aus den gemeldeten Versuchen bestimmt.
