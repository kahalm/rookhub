# Jahresrückblick (`features/year-review/`, 1.158.0)

`/year-review` (laufendes Jahr, im Januar das vorige) und `/year-review/:year` mit Anmeldung, `/year/:token` öffentlich.
Einstieg: `app-year-review-entry` auf `/stats` immer, auf dem Dashboard vom 1. Dezember bis 31. Januar (`reviewSeasonYear`).
Zahlen und Regeln: `docs/api/jahresrueckblick.md`.

## Folien = eine SVG-Zeichenkette

`slides/slides.ts` zeichnet jede Folie als reines SVG in drei Formaten: `wide` 1600 × 900 (Blättern ab 700 px), `post`
1080 × 1080 (Blättern darunter, Bild), `story` 1080 × 1920 (Bild). Anzeige und PNG nehmen dieselbe Zeichenkette, deshalb:

- kein `foreignObject`, kein CSS für Maße; `.yr-graphic` markiert nur den Teil, der sich beim Aufschlagen aufbaut.
- **Jeder fremde Text geht durch `text()`/`esc()`** (`slide-draw.ts`): die Seite setzt das SVG per `bypassSecurityTrustHtml` ein.
  Wache: `slides.spec.ts` „Nutzertexte bleiben Text“.
- Umbruch und Größe misst `TextFit` mit der geladenen Schrift, erst verkleinern, dann „…“. `SlideShowComponent` wartet auf die Schriften.
- Welche Folien es gibt, sagt `slideIds`; keine Inhaltsfolie = leerer Zustand.

Schriften liegen in `public-app/assets/year-review/fonts/` (OFL, Lizenz daneben), bewusst nicht unter `/fonts/**`: der Service Worker
lädt die vorab. Die japanische Datei enthält nur die Zeichen der Überschriften; neue Zeichen = Teilmenge neu bauen.

## Öffentlicher Link

`SharedYearReviewComponent` zeigt `<app-slide-show only>`: keine Bilder, keine Überschrift (nur für Vorleseprogramme). Die Klasse
`slide-stage-mode` am `body` macht die Seite genau fensterhoch (`styles.scss`), `SlideDeckComponent` mit `stage` füllt den Rest als
schwarze Bühne. `bestFormat` wählt das Format nach der Fläche, am Handy hochkant also `story`. Kein automatisches Weiterblättern.
Was als `[end]` hineingegeben ist, erscheint nur auf der letzten Folie („Konto anlegen“ für Gäste). Ohne Daten: normaler Leerzustand.

## Bilder

`slide-export.ts`: `embedFonts` legt die nötigen Schriftdateien als data-URI ins SVG (ein Bild darf nichts nachladen), dann
Bild → Zeichenfläche → PNG. „Bild teilen“ nur, wo der Browser Dateien teilen kann (https); sonst nur Speichern. Dauert das
Zeichnen länger, als der Browser dem Antippen zurechnet (`NotAllowedError`), bittet eine Snackbar um ein zweites Antippen, das Bild liegt dann bereit.

Texte in en/de/hr/hu (`yearReview.*`), übrige Sprachen englisch; die japanischen Überschriften sind Zierde und bleiben überall gleich.
