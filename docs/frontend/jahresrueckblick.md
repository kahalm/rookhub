# Jahresrückblick (`features/year-review/`, 1.158.0)

`/year-review` (laufendes Jahr, im Januar das vorige) und `/year-review/:year` mit Anmeldung, `/year/:token` öffentlich.
Einstieg: `app-year-review-entry` auf `/stats` immer, auf dem Dashboard vom 1. Dezember bis 31. Januar (`reviewSeasonYear`).
Zahlen und Regeln: `docs/api/jahresrueckblick.md`.

## Folien = eine SVG-Zeichenkette

`slides/slides.ts` zeichnet jede Folie als reines SVG in drei Formaten: `wide` 1600 × 900, `post` 1080 × 1080,
`story` 1080 × 1920 (beide auch als Bild). Anzeige und PNG nehmen dieselbe Zeichenkette, deshalb:

- kein `foreignObject`, kein CSS für Maße; `.yr-graphic` markiert nur den Teil, der sich beim Aufschlagen aufbaut.
- **Jeder fremde Text geht durch `text()`/`esc()`** (`slide-draw.ts`): die Seite setzt das SVG per `bypassSecurityTrustHtml` ein.
  Wache: `slides.spec.ts` „Nutzertexte bleiben Text“.
- Umbruch und Größe misst `TextFit` mit der geladenen Schrift, erst verkleinern, dann „…“. `SlideShowComponent` wartet auf die Schriften.
- Welche Folien es gibt, sagt `slideIds`; keine Inhaltsfolie = leerer Zustand.

Schriften liegen in `public-app/assets/year-review/fonts/` (OFL, Lizenz daneben), bewusst nicht unter `/fonts/**`: der Service Worker
lädt die vorab. Die japanische Datei enthält nur die Zeichen der Überschriften; neue Zeichen = Teilmenge neu bauen.

## Titelblatt (1.165.0)

`slides/slide-unicorn.ts`: das EVA-Einhorn, ein fertiges Bild mit weich ausgeblendeten Rändern (`public-app/assets/year-review/unicorn.webp`, 178 KB,
eigene Datei, nicht im Vorrat des Service Workers: geladen erst mit der Titelfolie). Davor und daneben ein schwaches dunkles Wabenraster, im Bildbereich
ausgespart. Titel, Name und Adresse bleiben Text. `placeUnicorn` sucht die größte Stelle, an der die Figur samt Horn (`BODY`) ganz auf der Folie liegt und
keinen Text berührt: erst rückt sie, dann wird sie kleiner. Die Maße stehen fest im SVG, beim Nachladen springt nichts; fehlt das Bild, blendet
`SlideShowComponent` es aus (sonst zeigte der Browser sein Symbol für kaputte Bilder darüber) und der Text bleibt.
Der kleine Neon-Springer auf der Link-Vorschaukarte (`OgImageService.Year.cs`) ist davon unabhängig.

## Format beim Blättern (1.163.0)

Auf dem öffentlichen Link und auf der eigenen Seite gewinnt das Format, dessen Folie in der Bühne mehr Fläche füllt (`bestFormat`), nicht
Gerät oder feste Breite. Bühne auf der eigenen Seite: Breite der Spalte × Fensterhöhe abzüglich
allem über der Folie (Kopf, Titel, Hinweiszeilen, gemessen) und der Blätterzeile (`CONTROLS`), unter 600 px abzüglich fester 140 px (`AROUND`). Ändert sich die
Größe (Fenster ziehen, Gerät drehen), wird ohne Neuladen umgeschaltet und die Folie bleibt stehen; ein anderes Format muss dafür 8 % mehr
Fläche füllen (`MARGIN`), sonst flackert es an der Grenze. „Bilder zum Teilen“ bleiben davon unberührt.

## Öffentlicher Link

`SharedYearReviewComponent` zeigt `<app-slide-show only>`: keine Bilder, keine Überschrift (nur für Vorleseprogramme). Die Klasse
`slide-stage-mode` am `body` macht die Seite genau fensterhoch (`styles.scss`), `SlideDeckComponent` mit `stage` füllt den Rest als
schwarze Bühne. Kein automatisches Weiterblättern.
Was als `[end]` hineingegeben ist, erscheint nur auf der letzten Folie („Konto anlegen“ für Gäste). Ohne Daten: normaler Leerzustand.

## Bilder

`slide-export.ts`: `embedAssets` legt die nötigen Schriftdateien und das Einhorn als data-URI ins SVG (ein Bild darf nichts nachladen; `slidePng` wartet, bis das
Einhorn wirklich gezeichnet ist, und scheitert sonst), dann
Bild → Zeichenfläche → PNG.

**Teilen** (1.167.0): der Knopf ist immer da, bei jedem Bild und beim GIF. Nimmt das Gerät Dateien dieser Art (eigene Prüfung je PNG und GIF), öffnet sich sein
Teilen-Menü; ein Abbruch dort bleibt folgenlos. Sonst geht das Bild als PNG in die Zwischenablage (`copyImage` in `shared/clipboard.util.ts`, im Antippen angestoßen, das Bild
kommt als Versprechen nach). Geht auch das nicht, und beim GIF immer (Browser nehmen dort kein `image/gif`), wird die Datei gespeichert und das gesagt. Dauert das
Zeichnen länger, als der Browser dem Antippen zurechnet (`NotAllowedError`), bittet eine Snackbar um ein zweites Antippen, das Bild liegt dann bereit.

## GIF zum Teilen (1.166.0)

Über den Bildern: die gewählten Folien der Reihe nach in einer Datei, endlos, 720 × 1280 bzw. 720 × 720, Titelblatt 2 s, sonst 3 s. Entsteht im Browser aus denselben
SVG (`drawSlide`, gemeinsam mit dem PNG), erst auf Antippen und dann erst nachgeladen (`slide-gif.ts`); Farben und Kodierung rechnet `slide-gif.worker.ts`.

- `gif-encoder.ts` ist ein eigener kleiner Encoder statt einer Bibliothek: je Folie eine eigene Palette mit 256 Farben, im Dunkeln feiner gestuft. Kein Dithering
  (die Folien sind flächig, es sähe nur körnig aus) und harte Wechsel (ein Übergangsbild kostet so viel wie eine Folie). Ein volles Jahr: 0,7 MB (Story), 0,5 MB (Post).
- `SlideGalleryComponent.svgs` vergleicht nach **Inhalt**: solange die Seite auf Wertungen wartet, kommen alle 4 s neue, gleiche Folien, der Lauf geht dann weiter.
  Ändern sich Folien, Sprache oder Format wirklich, bricht er ab, und ein fertiges GIF gilt nur für die Folien, aus denen es ist.
- **Auswahl** (1.167.0): ein Chip je Folie, alle an. Gemerkt sind die ABGEWÄHLTEN nach Folien-Id (`off`), deshalb gilt sie für beide Formate und jede Sprache, und neue Folien
  sind an; sie lebt nur, solange die Seite offen ist. Eine andere Auswahl macht das GIF ungültig wie andere Folien. Ohne Folie sind die Knöpfe aus.

Texte in en/de/hr/hu (`yearReview.*`), übrige Sprachen englisch; die japanischen Überschriften sind Zierde und bleiben überall gleich.
