# E-Book-Bibliothek (auth, 0.764.0) — Bücher lesen, hochladen, je Buch freigeben

> Neue Doku zu diesem Bereich gehört HIERHER, nicht in die CLAUDE.md. Bereich `Ebooks` (`Services/Ebooks/`,
> `Controllers/Ebooks/`, `DTOs/Ebooks/`, `tests/…/Ebooks/`); Oberfläche `features/ebooks/` (`/ebooks`, `/ebooks/:id`).

Ein **E-Book** ist ein Titel mit einer oder mehreren Dateien (dasselbe Buch als PDF + EPUB + DJVU), Metadaten (Titel,
Autor, Jahr, Schlagworte, Beschreibung, Ziel-Elo) und einer **Gruppen-Freigabe je Buch** (`EbookGroupAccess`, dasselbe
Muster wie `BookGroupAccess` bei den Kursen). **Jeder Angemeldete darf hochladen** und steuert die Sichtbarkeit seines
Buchs selbst — mit seinen eigenen Gruppen und „Everyone" (= alle Angemeldeten); Admins bzw. `ebooks.manage` sehen und
verwalten alles. Sichtbar ist ein Buch für Besitzer, Verwalter und Mitglieder einer freigegebenen Gruppe; unsichtbar
und unbekannt sehen gleich aus (404). Regel: `Services/Ebooks/EbookAccess.cs` (eine Stelle).

**Zwei Wurzeln auf der Platte** (`EbookOptions`, ENV `Ebooks__Root` / `Ebooks__LibraryRoot`): `Root` (Volume, beschreibbar)
nimmt Uploads unter `files/JJJJ/MM/<guid>.<ext>` und Titelbilder unter `covers/<id>.cover`; `LibraryRoot` ist die vorhandene
Bibliothek des Hosts (28 GB, nur lesend eingehängt) — **„Bibliothek einlesen"** legt nur Datenbankzeilen an, die Dateien
bleiben, wo sie sind (`Ebook.Source = Library`). Gespeichert wird immer ein RELATIVER Pfad; `EbookStorage.ResolvePath`
weist alles ab, was die Wurzel verlässt. Ohne `Root` ist Hochladen aus (400 `ebooks_not_configured`), ohne `LibraryRoot`
das Einlesen; Übersicht und Leser laufen trotzdem. Gelöscht werden nur Uploads und Titelbilder, nie Bibliotheksdateien.

**Grenzen:** 1 GiB je Datei (`EbookOptions.MaxFileBytes`), Anfrage bis `EbookService.MaxUploadRequestBytes` (1,1 GB; nginx
`location ^~ /api/ebooks` hält dieselbe Grenze ungepuffert, `DeploymentConfigTests`), Kontingent 5 GiB Uploads je Nutzer
(`UserQuotaBytes`, 0 = aus; Verwalter ohne), Formate `pdf epub djvu cbz cbr mobi azw3` (`EbookFormats.Allowed`), höchstens
20 Schlagworte à 40 Zeichen. Eine zweite Datei mit demselben SHA-256 → 409 `ebook_duplicate_file` (die Datei wird wieder
gelöscht) — **bewusst über ALLE Bücher**, auch unsichtbare (fremde private Uploads): genannt wird nur ein sichtbares Buch,
`forceNew` gilt nicht für Byte-Dubletten. Folge: wer genau die Bytes eines fremden privaten Uploads hochlädt, bekommt 409
ohne Ziel (Existenz-Orakel nur für exakt bekannte Bytes). Offene Produktentscheidung (R3-010, Review 2026-11-09: „so
lassen, dokumentiert“). Dasselbe Buch in einer ANDEREN Datei erkennt seit 0.863.0 die Dublettenprüfung (ISBN, Text-Fingerabdruck,
Titel + Autor) — siehe „Upload-Dublettenprüfung“ unten.

**Titelbilder** rendert der `EbookCoverWorker` (alle 20 s, 4 Bücher je Durchlauf) nachträglich: PDF über `pdftoppm` (die erste
NICHT leere der ersten 8 Seiten — ≥ 0,2 % dunkle Pixel, `EbookCoverRenderer.MinCoverInk`; 0.775.3, alte Bücher und Scans
beginnen oft mit leeren Vorsatzblättern; 480 px, dazu die Seitenzahl aus `pdfinfo`), DJVU über `ddjvu` → PDF der ersten 8
Seiten → `pdftoppm`; Migration `EbookCoverSkipBlankPages` rendert vorhandene PDF-/DJVU-Titelbilder neu, EPUB/CBZ als Bild aus dem Zip
(OPF-Cover bzw. erstes Bild, beim Lesen gezählt, höchstens 40 MB — `EbookCoverRenderer.MaxCoverBytes`; größer → `Failed`).
Vor `ddjvu` werden die Seitengrößen geprüft (`EbookDjvuPages`, siehe „Obergrenzen beim Rendern“). Werkzeuge liegen im API-Image (`poppler-utils`, `djvulibre-bin`); fehlen sie, bleibt das Buch
auf `CoverState = Failed` (kein weiterer Versuch) und die Karte zeigt den Titel statt eines Bilds. Ist die Buchdatei neuer als
das Titelbild (ersetzt oder erst später vollständig), merkt „Bibliothek vom Server einlesen“ es neu vor.

**Datei-Endpunkte sind `[AllowAnonymous]` mit Ausweis**: `<img>`, Download-Links und der PDF-Leser (Bereichsanfragen) können
keinen Bearer schicken. `GET /api/ebooks/access-token` gibt einen 12-h-Ausweis (`EbookAccessTokens`: DataProtection-
versiegelt, Konto und Anmeldestand; endet mit Sperre, Passwortwechsel und Widerruf, `auth.md` „Datei-Ausweise“), der als `?t=` mitgeht; jede Anfrage prüft die Sichtbarkeit des Buchs für genau diesen Nutzer gegen
die Datenbank (Admin-Flag ebenfalls aus der DB, nicht aus dem Ausweis). Ohne Ausweis UND ohne Bearer: 401. Eingetragen in
`EndpointAuthInventoryTests.ExpectedAnonymous`.

| Methode | Endpoint | Auth | Zweck |
|---------|----------|------|-------|
| GET | `/api/ebooks?search=&tag=&mine=&withDiagrams=&minElo=&maxElo=&language=&translation=&readable=&sort=&page=&pageSize=` | Auth | Sichtbare Bücher, eine Seite (`pageSize` ≤ 100, Vorgabe 24). `language` (0.877.0): Sprache des Buchtexts (`Ebook.Language`, ISO 639-1), `unknown` = nicht bestimmt; `translation`: nur Bücher mit FERTIGER Übersetzung in diese Sprache. Rahmen zusätzlich `languages[]` und `translations[]` (`{ language, count }`, seit 0.879.1 unter allen ANDEREN Filtern — `languages` ohne den Sprach-, `translations` ohne den Übersetzungsfilter, damit Chip-Zahl = Treffer nach dem Klick; `language: null` = unbestimmt), `bookCount` (Bücher zur Filterung — jede Sammlung mit all ihren passenden Büchern, `total` zählt sie als einen Ordner) und `fileCounts[]` (`{ format, count }`, Dateien dieser Bücher ohne abgeleitete — ein aus PDF/DjVu umgewandeltes EPUB zählt also nicht, obwohl die Karte es anbietet —, Format klein). `minElo`/`maxElo` (0.822.0): Mindest-Elo des Buchs (`TargetMinElo`, 0 = Anfänger) in der Spanne, mit einer Grenze fallen Bücher ohne Elo heraus; die Oberfläche zeigt dafür „Elo von – bis“ statt des früheren Schalters „Mit Diagrammen“ (fast alle Bücher haben welche) und „ab N Elo“ auf jeder Karte. Rahmen: `tags[]` (Schlagwort-Facette über ALLE sichtbaren, unabhängig vom Filter), `uploadEnabled`, `quotaUsedBytes`/`quotaLimitBytes` (null = unbegrenzt), `maxFileBytes`, `canManageAll`, `canImportLibrary`. `sort`: `title` (Vorgabe) / `newest` / `recent` (zuletzt gelesen zuerst). `tag` trifft nur ganze Schlagworte. Je Buch `canManage`, `groupIds` (nur wenn verwaltbar), `files[]`, `primaryFormat` (PDF vor allem anderen), `progress` (Lesestand des Aufrufers), `hasCover` |
| GET | `/api/ebooks/groups` | Auth | Gruppen, die der Aufrufer freigeben darf: Verwalter alle, sonst die eigenen + „Everyone" (`isEveryone`). Literal vor `{id}` |
| GET | `/api/ebooks/access-token` | Auth | `{ token, expiresAt }` — der Ausweis für `…/file` und `…/cover` |
| POST | `/api/ebooks` | Auth | Hochladen: Multipart `file` + `title?` (sonst aus dem Dateinamen), `author?`, `year?`, `tags?` (CSV), `description?`, `targetMinElo?`, `groupIds?` (CSV), `forceNew?` (0.863.0) → 201 + Buch (ggf. mit `possibleDuplicates`). 400 `ebook_format_unsupported` / `ebook_file_too_large` / `ebook_file_empty` / `ebook_quota_exceeded` / `ebooks_not_configured`, 409 `ebook_duplicate_file` / `ebook_duplicate_book` (je mit `details.books`, siehe „Upload-Dublettenprüfung“). Gruppen außerhalb der erlaubten werden still verworfen. Gesperrt in der Impersonation |
| PUT | `/api/ebooks/groups` | Auth | Freigabe vieler Bücher auf einmal `{ ebookIds[], groupIds[] }` (ersetzt die bisherige; nicht verwaltbare Bücher werden übersprungen) → `{ updated }`. Literal vor `{id}` |
| GET | `/api/ebooks/{id:int}` | Auth | Ein Buch (unsichtbar → 404) |
| PUT | `/api/ebooks/{id:int}` | Besitzer/Verwalter | Metadaten + Freigabe; nur gesetzte Felder wirken (`year: 0` = keine Angabe, `groupIds: []` = nur ich). Leerer Titel → 400; fremd → 403; unsichtbar → 404 |
| DELETE | `/api/ebooks/{id:int}` | Besitzer/Verwalter | Löscht Buch, Freigaben, Lesestände und die HOCHGELADENE Datei + Titelbild (Bibliotheksdateien bleiben) → 204 |
| GET/PUT | `/api/ebooks/{id:int}/progress` | Auth | Lesestand `{ page, pageCount? }` (1-basiert; `pageCount` bleibt, wenn keiner mitkommt). Unsichtbar → 404 |
| GET/PUT | `/api/ebooks/{id:int}/diagrams/{diagramId:int}/calc` | Auth (nur angemeldet) | Eigene Kalkulation am Diagramm (1.019.0, `EbookCalcService`, Tabelle `EbookDiagramCalcs` je Nutzer+Diagramm): GET → `{ tree, at, previous? }` bzw. 204; PUT `{ tree, at, base?, previous? }` (Baum ≤ 64 KB, `at` = Gerätezeit ms, `base` = `at` des Kontostands, auf dem das Gerät aufbaut; 0 = keiner, −1 = unbekannt) → `{ tree, at, merged, rejected, previous? }` = der jetzt gültige Stand: passt `base`, wird ersetzt, sonst führt der Server beide Bäume nach Zügen zusammen (`EbookCalcTreeMerge`, `merged: true`); zusammen > 64 KB oder der geschickte Baum unlesbar → `rejected: true`, der Kontostand bleibt. **Stellung berichtigt:** gehören beide Bäume zu verschiedenen Ausgangsstellungen, gilt der zur heutigen des Diagramms, der andere bleibt daneben: `previous` = Bäume zu früheren Stellungen, je Stellung einer (`EbookCalcHistory`, im selben Datensatz, zusammen ≤ 512 KB; beim PUT ≤ 8, der Server nimmt sie dazu); kehrt die Stellung zurück, ist ihr Baum wieder `tree`. Ohne `base` (ältere Clients) speichert er nur, wenn `at` nicht älter ist. Diagramm nicht im sichtbaren Buch → 404, ungültig → 400 `ebook_calc_invalid`. Client: `EbookCalcSyncService` (lokal Zwischenspeicher, Upload 1,5 s gesammelt und erst nach dem ersten gelungenen Laden; Laden/Speichern gescheitert → Hinweis am Brett mit „Erneut versuchen“; andere Tabs ziehen über das `storage`-Ereignis nach; je Konto eigene Einträge am Gerät `rh.ebooks.calc.<Konto>.<Diagramm>`, Einträge ohne Konto übernimmt die eigene Anmeldung, „Als Nutzer einsteigen“ nicht; reicht der Gerätespeicher nicht, bleibt dort das letzte zusammengehörige Paar aus Baum und Angaben, der neue Stand gilt bis zum Neuladen und geht ins Konto), bei der Kontolöschung weg |
| POST | `/api/ebooks/calc/bulk` | Auth | Ungesicherte Kalkulationen `[{ diagramId, tree, at, base?, previous? }]` (≤ 50 je Anfrage) vor dem Abmelden (`core/logout-flush.ts`) und beim Start → `{ saved, items: [{ diagramId, at, merged, rejected, tree?, previous? }] }`, `tree` nur bei `merged`; Unsichtbares/Ungültiges fehlt in `items` und bleibt am Gerät ungesichert |
| GET | `/api/ebooks/{id:int}/file?t=&fileId=&download=` | **AllowAnonymous** (Ausweis oder Bearer) | Die Hauptdatei bzw. `fileId`, mit Bereichsanfragen (`PhysicalFile(enableRangeProcessing)`) — der PDF-Leser holt nur die Seiten, die er zeigt. `download=true` → Anhang „<Titel>.<format>“ (Dateisystem-sichere Zeichen). Datei auf der Platte weg → 404 `ebook_file_missing` |
| GET | `/api/ebooks/{id:int}/epub/{token}/{**path}` | **AllowAnonymous** (Ausweis im PFAD oder Bearer), Rate-Limit `ebook-entries` | EIN Eintrag aus dem EPUB-ZIP (`EbookEpubEntries`) für den EPUB-Leser „als Ordner“. Ausweis im Pfad, damit epub.js relative Adressen (Kapitel, Bilder, CSS) ohne Query auflösen kann; Sichtbarkeit wie `…/file`, gewählt wird die EPUB-Datei des Buchs (kein EPUB → 404). Pfad nur als ZIP-Eintrag (nie Dateisystem), `..`/absolut/Backslash → 404, Schreibweise wie im ZIP, Content-Type nach Endung, Sandbox-CSP auf jeder Antwort, Skript-Einträge → 404 (siehe „Sicherheit der Auslieferung“), `Cache-Control: private, max-age=86400`, Einträge > 64 MB → 404. Eigener Deckel 600/min je Adresse statt des globalen Topfs (300/min) (ein Kapitel mit 50 Diagrammbildern = 50+ Anfragen) |
| GET | `/api/ebooks/{id:int}/cover?t=` | **AllowAnonymous** (Ausweis oder Bearer) | Titelbild (JPEG/PNG, Typ an den Bytes erkannt) oder 404, solange keines da ist; `Cache-Control: private, max-age=86400` |
| GET | `/api/admin/ebooks/library` | `ebooks.manage` | `{ configured, uploadsEnabled, imported, coversPending }` |
| POST | `/api/admin/ebooks/{id:int}/reflow` | `ebooks.manage` | Fließtext-EPUB aus dem Text-PDF bauen (0.802.0, Prototyp, synchron ~10–20 s je 400 Seiten) → `{ ebookId, fileId, sizeBytes, pages, chapters, paragraphs, diagrams, diagramsLinked }`. Ersetzt ein vorhandenes. 400 `ebook_reflow_unsupported`: kein Original-PDF, schon ein echtes EPUB, Diagramme noch nicht erkannt, keine Textebene (Scan). Siehe „Fließtext-EPUB aus Text-PDFs“ |
| POST | `/api/admin/ebooks/relink-epub?dryRun=true[&id=]` | `ebooks.manage` | PDF-Diagramme mit dem später angehängten EPUB verknüpfen (1.073.0), ein Buch oder alle betroffenen, im Hintergrund → 202 Stand; 409 wenn schon ein Lauf läuft. Siehe „EPUB nachträglich verknüpfen“ |
| GET | `/api/admin/ebooks/relink-epub` | `ebooks.manage` | Stand des laufenden/letzten Laufs mit Ergebnis je Buch |
| POST | `/api/admin/ebooks/relink-epub/cancel` | `ebooks.manage` | Lauf anhalten → `{ cancelled }` |
| POST | `/api/admin/ebooks/library/import` | `ebooks.manage` | Bibliothek einlesen (synchron, Sekunden): gleichnamige Dateien eines Ordners (`Buch.pdf` + `Buch.djvu`) werden EIN Buch; Beiblatt `Buch.json` (`title`, `author` als Text oder Liste, `year`, `tags[]`, `targetMinElo`) liefert die Metadaten, sonst Ordner „Nachname, Vorname" + Dateiname (Ordner `AAA…`, `Unknown`, `.…` gelten nicht als Autor). Sammelordner `Gemeinfrei`: Autor ist der Unterordner wörtlich („V. M. N. Portilla“; „(…)“ = kein Autor), ein Namensende „[Autor, Jahr]“ wird abgetrennt und liefert das Jahr (d3, Titel kam vorher bis zum letzten Punkt gekürzt an: „Chess Problems [V. M. N“). Idempotent: bekannte Pfade werden übersprungen, ein neues Format neben einem bekannten Buch angehängt. Eingelesene Bücher gehören dem Admin und sind zunächst NUR für Verwalter sichtbar — Freigabe danach in der Übersicht (Auswahl → „Sichtbarkeit setzen"). Antwort `{ configured, filesSeen, added, filesAdded, skipped, unreadable }` |

**Oberfläche** (`features/ebooks/`): Übersicht `/ebooks` (Suche mit 300 ms Verzögerung, Schlagwort-Chips, Sortierung,
„Meine Uploads", 24 je Seite; Karte mit Titelbild 2:3, Formaten, Seitenzahl, Lesestand-Balken; Hauptaktion „Lesen" bei PDF,
sonst „Herunterladen"; ⋮ mit Download je Format, Bearbeiten/Sichtbarkeit/Löschen für Verwaltbare; Auswahlmodus für die
Sichtbarkeit vieler Bücher; Verwalter: „Bibliothek vom Server einlesen"). Leser `/ebooks/:id` (`PdfViewerComponent`): pdf.js
kommt zur Laufzeit aus `/assets/pdfjs/` (angular.json kopiert `pdf.min.mjs` + Worker aus dem **LEGACY-Build** `legacy/build/`
sowie `cmaps`, `standard_fonts`, `wasm`, `iccs` aus `node_modules/pdfjs-dist`) — bewusst NICHT im Bundle, sonst läge ~1 MB in jedem
Vorab-Cache des Service Workers. Legacy, weil der Standard-Build von pdf.js 6 `Promise.try`/`Promise.withResolvers` ohne Rückfall
nutzt: in Browsern ohne diese (Chrome < 128, Safari < 18.2) hing der Leser still am Ladebalken (0.764.1). Gezeichnet
werden nur sichtbare Seiten ± eine Sichtfeldhöhe (Leinwände weiter weg werden geleert), Bereichsanfragen à 256 KB
(`disableAutoFetch`), „Breite füllen" als Vorgabe, Zoomstufen in `reader-progress.util.ts`; der Lesestand geht 1,5 s nach dem
letzten Seitenwechsel an den Server, beim Verlassen des Lesers oder der Seite sofort, und wird beim nächsten Öffnen angesprungen. EPUB hat einen eigenen Leser und DJVU
eine PDF-Fassung (siehe unten), CBZ und andere Formate zeigen eine Download-Karte.

## Sicherheit der Auslieferung und Verarbeitung (Fixwelle B8)

Bücher kommen auch aus anonymen Uploads; ihr Inhalt ist fremder Code bzw. fremde Daten.

- **Eintrags-Routen isoliert** (`…/epub/{token}/{**path}` und `…/translations/{lang}/epub/{token}/{**path}`): JEDE
  Antwort (auch 401/404, unabhängig von der Endung — XHTML, HTML, SVG, aber auch XML/OPF/NCX/SMIL rendert der Browser als
  Dokument) trägt `Content-Security-Policy: default-src 'none'; img-src 'self' data: blob:; style-src 'self'
  'unsafe-inline'; font-src 'self'; sandbox` und `X-Content-Type-Options: nosniff` (gesetzt in der API,
  `EbookEpubEntries.EntryContentSecurityPolicy`; die serverweiten nginx-Header bleiben daneben, der Browser wendet beide
  an). Ein direkt geöffnetes Kapitel läuft damit in einem opaken Ursprung ohne Skripte. Skript-Einträge (`.js`, `.mjs`,
  `.cjs`) liefert die Route nie aus (404), ein unbekannter Typ kommt als `application/octet-stream`. Der Leser bleibt
  unberührt: epub.js holt Kapitel per fetch/XHR und schreibt sie in sein eigenes iframe (dort gilt die CSP der App-Seite);
  Bilder, CSS und Schriften sind Unterressourcen, auf die eine Antwort-CSP nicht wirkt.
- **Deckel der Verarbeitung** (gilt für Upload-Fingerabdruck, Spracherkennung und Diagramm-Erkennung):
  `EbookEpubContent.Read` liest ein Spine-Kapitel nur bis 16 MB entpackt (`MaxChapterBytes`, beim Lesen gezählt — der
  Längenangabe im ZIP wird nicht vertraut; größere werden übersprungen), höchstens 128 MB je Buch (`MaxTotalBytes`; der
  Fingerabdruck im Upload-Request nur 16 MB, `EbookFingerprint.FingerprintEpubBytes`) und jeden Spine-Pfad nur einmal
  (wiederholte `itemref`s zählen in der Nummerierung weiter, werden aber nicht erneut gelesen). `container.xml` und OPF liest
  überall `EbookEpubPackage` (im Durchlauf mit `XmlReader`, höchstens 4 MB und 100 Ebenen, sonst „nicht lesbar“; kein
  `XDocument`). ZIP-Pfade über 1024 Zeichen (`MaxPathChars`) werden übersprungen, die verschiedenen Bildpfade eines Kapitels
  belegen höchstens 8 Mio. Zeichen. Wer nur Text braucht, nimmt
  `EbookEpubContent.Stream(zip, images: false)` (Block für Block). Ein ausgelieferter Eintrag wird ebenfalls gezählt gelesen (> 64 MB → 404). Bilder: `EbookBoardImage.DecodeGray` liest zuerst den Kopf
  (`SKCodec`): über 120 MP → kein Bild, über 50 MP verkleinert dekodiert (JPEG/WebP) bzw. abgelehnt (PNG); darunter
  unverändert.
- **PDF-Textebene Seite für Seite** (`EbookPdfPages`, 1.140.0): Diagramm-Erkennung und Partie-Erkennung (`FromPdf`) lesen
  jede Seite einzeln und öffnen das Dokument alle 5 Seiten neu — PdfPig hält Schriften und Objekte je Dokument fest, ein
  ClearScan-Scan mit eigenen Schriften je Seite (#6548, 457 Seiten) wuchs sonst um ~70 MB je Seite (externer Worker Exit
  -9, Server `OutOfMemoryException` in der Schrift „Ringsmall“, Buch `Failed`). Gemessen: alle 4 Seiten neu geöffnet Spitze
  1,0 GB, alle 10 Seiten 1,7 GB. Wirft eine Seite trotzdem, fehlt nur ihre Textebene (Warnung im Log, die Seite zählt und
  wird als Scan gerendert); ab 3 solchen Seiten — bei Speichermangel sofort — wird die restliche Textebene übersprungen.
- **Obergrenzen beim Rendern** (`EbookPdfRender`, `EbookDjvuPages`, `EbookToolLimits`):
  - *PDF-Seiten* (Diagrammsuche, Lesefassung, Figurenzeichen, Brett-Ausschneiden `boardcut/cut.py`): lange Seite höchstens
    6 000 px (`MaxPagePixels`). Normale Seiten laufen unverändert mit `-r` und bleiben bitgleich; nur wenn die MediaBox (die
    rendert `pdftoppm`; `pdfinfo` nennt als Größe die CropBox) in dieser Auflösung länger würde, gilt `-scale-to 6000`, bei
    unbekannter Größe `-scale-to 3508` (A4 in 300 dpi). Ein Aufruf schreibt höchstens 200 Mio. Pixel (`MaxRunPixels`; 20
    Seiten A4 passen), übergroße Seiten kommen in kleineren Portionen, deren Bilder vor der nächsten gelöscht sind.
  - *DjVu* (Lesefassung, Titelbild): vor `ddjvu` liest `EbookDjvuPages` Seitenzahl und Seitengrößen aus den Köpfen der Datei;
    über 20 000 Seiten, 200 Megapixeln je Seite oder 80 Milliarden Pixeln je Buch → `Failed`. Echte Bücher (Stichprobe):
    höchstens 3 232 Seiten, 86 Megapixel, 29 Milliarden.
  - *Werkzeuge*: `pdftoppm`/`ddjvu` laufen mit 3 GB Adressraum und einer Obergrenze je Ausgabedatei (Lesefassung 4 GB; die
    größte echte hat 2,4 GB), durchgesetzt vom Betriebssystem (`ExternalProcessLimits`). Die Lesefassung aus einem PDF darf
    insgesamt 2 h dauern (`MaxRasterRuntime`) und hat alle Seiten des Originals (Seitenzahl aus `pdfinfo`) oder wird nicht
    abgelegt: fehlt eine Seite, ist sie abgeschnitten oder wurde `pdftoppm` beendet → `Failed`, der Leser zeigt das Original.
    Ein Fehlercode bei vollständigen Seiten (kaputte Bilddaten) genügt.
  - *Reste* (`EbookTempFiles`): beim Start löscht der `EbookCoverWorker` Zwischendateien aus der Zeit vor dem Prozess
    (`rh-scan-*`/`rh-page-*` im Temp-Ordner, `converted/*.part*`, `covers/*.cover.tmp` u. ä.). Der externe Diagramm-Worker
    leert seinen Arbeitsordner beim Start.
- **Versuchszähler** (`EbookDiagramAttempts`; Diagramm-Erkennung, Umwandlung, Titelbild, Übersetzung): vor der Arbeit eine Marke
  `<Upload-Wurzel>/diagram-attempts/<id>` (bzw. `conversion-attempts`, `cover-attempts`, `translation-attempts`), nach jedem geordneten Ende (Erfolg, Fehler, Herunterfahren) gelöscht. Nur ein
  harter Absturz (OOM-Kill) lässt sie stehen; nach drei solchen Abbrüchen schließt der Worker das Buch als `Failed` ab,
  statt es nach jedem Neustart wieder zu nehmen. Eine Übersetzung läuft Stunden: sobald ein Lauf neuen Text übersetzt hat,
  zählen frühere Abbrüche nicht mehr.
- **Rumpfgrenze für anonyme Uploads** (`AnonymousEbookUploadLimitAttribute` am `POST /api/ebooks`): ein
  Ressourcen-Filter nach `[RequestSizeLimit]` und VOR dem Form-Binding. Ohne Konto: ungültige/fehlende `X-Visitor-Id`
  bzw. anonymer Upload aus → dieselbe 403 (`ebook_anonymous_upload_disabled`) ohne den Rumpf zu lesen;
  `Content-Length` über `min(MaxFileBytes, AnonymousQuotaBytes)` + 1 MB → **413** `ebook_file_too_large`; sonst wird
  `IHttpMaxRequestBodySizeFeature` auf diese Grenze gesenkt (auch chunked bricht dort ab). Angemeldet bleibt es bei
  1,1 GB. nginx (`location ^~ /api/ebooks`, 1100M) unterscheidet nicht nach Anmeldung — muss es nicht: mit
  `proxy_request_buffering off` puffert nginx nichts, die frühe 413 der API beendet die Anfrage.
- **Anonyme Uploads je Anschluss** (`EbookAnonymousUploadGuard`, Singleton im Prozess): zusätzlich zum Kontingent je
  `X-Visitor-Id` (frei wählbar) gilt je Anschluss (`IpBucket.Key`, IPv6 als /64) in 24 h höchstens das anonyme Kontingent
  (300 MB) und 20 Uploads, über alle Besucher-Kennungen zusammen → sonst 400 `ebook_quota_exceeded`. Reserviert wird vor dem
  Speichern, ein gescheiterter Upload (Dublette, Fehler) gibt seine Reservierung zurück; ein Neustart setzt zurück.
  **Glocke:** anonyme Uploads klingeln bei den Admins höchstens einmal je Stunde (das Buch steht trotzdem in der Übersicht);
  Uploads angemeldeter Nutzer klingeln wie bisher jedes Mal.

## Upload-Dublettenprüfung (0.863.0)

Byte-Gleichheit (SHA-256) fing nur exakt dieselbe Datei. Ein anderer Export desselben Buchs (zweites PDF, EPUB statt PDF)
wurde ein zweites Buch. Jetzt bekommt jede `EbookFile` einen **Fingerabdruck** (`Services/Ebooks/EbookFingerprint.cs`,
Spalten `Isbns`, `TextFingerprint`, `FingerprintedAt`, Migration `EbookFileFingerprints`):

- **ISBN** (`Isbns`, ISBN-13 kommagetrennt): EPUB aus dem OPF (`dc:identifier`, `urn:isbn:`) und dem Text, PDF aus Info/XMP
  und dem Text der ersten 10 Seiten. ISBN-10 → ISBN-13, nur mit gültiger Prüfziffer; ohne „ISBN“ davor zählt nur eine
  13-stellige 978/979-Zahl. Mehr als 4 verschiedene im Text = Verlagsliste → nur die Metadaten zählen.
- **Text-MinHash** (`TextFingerprint`, 64 × uint32 Base64): Wortstrom normalisiert (klein, ohne Akzente, nur Buchstaben/
  Ziffern, reine Zahlen wie Seitenzahlen weg, Trennstriche am Zeilenende zusammengezogen), Fenster von 60 000 Wörtern nach
  den ersten 1 000 (Titelei), Wort-5-Gramme. PDF: höchstens 400 Seiten bzw. 45 s; hat der Text nach 20 Seiten keine 200
  Wörter (Scan), kein Fingerabdruck. Unter 2 000 Wörtern ebenfalls keiner.
- **Titel + Autor** (ohne Spalte, `NormalizeTitle`/`AuthorsOverlap`): Haupttitel vor „:“/„ - “, ohne Artikel/Satzzeichen;
  gemeinsamer Nachname (oder eine Seite ohne Autor).

**Beim Hochladen** (`EbookService.UploadAsync` → `EbookDuplicateFinder`), NUR unter den Büchern, die der Hochladende sehen
darf (`EbookAccess.Visible` — ein verstecktes Buch verrät sich nie):

| Treffer | Stufe | Folge |
|---------|-------|-------|
| gleiche ISBN | sicher | 409 `ebook_duplicate_book`, Datei wird gelöscht |
| Text-Jaccard ≥ 0,8 (`CertainSimilarity`) | sicher | 409 `ebook_duplicate_book` |
| Text-Jaccard 0,4–0,8 (`ProbableSimilarity`) | wahrscheinlich | Buch angelegt, `possibleDuplicates` in der Antwort |
| gleicher Haupttitel + Autor | wahrscheinlich | wie oben |

Gemessen an synthetischen Büchern (`EbookFingerprintTests`): PDF-Layout mit 2 500 Wörtern längerer Titelei gegen EPUB 0,89,
zwei PDF-Exporte 0,92, Neuauflage mit jedem vierten Absatz neu 0,58, fremde Bücher 0,00. `forceNew=true` überspringt
ISBN/Text/Titel (Byte-Prüfung bleibt). Der 409 trägt `details.books[{ id, title, author, year, formats[], reason
(file|isbn|text|title), similarity }]` (`IApiErrorDetails` an `ConflictException`, `ApiErrorResponses.Body` hängt `details`
nur an, wenn welche da sind); auch `ebook_duplicate_file` nennt das vorhandene Buch, wenn es sichtbar ist.

**Oberfläche** (`ebook-edit-dialog` + `ebook-duplicate-dialog`): 409 → „Dieses Buch ist schon in der Bibliothek“ mit den
Büchern, „Zum vorhandenen Buch“ und „Trotzdem als neues Buch hochladen“ (nicht bei gleicher Datei); wahrscheinlich → „Ist
das eines dieser Bücher?“, „Ja, das vorhandene nehmen“ löscht den eben hochgeladenen Upload und öffnet das gewählte,
„Nein, behalten“ schließt.

**Bestand**: `EbookFingerprintWorker` (alle 20 s 3 Dateien, Start nach 2 min, pausierbar) holt alle Dateien mit
`FingerprintedAt = null` nach — Bibliothek, alte Uploads, abgeleitete PDFs (DJVU → PDF) und Fließtext-EPUBs. Formate ohne
Textweg (djvu, cbz, mobi, azw3) werden nur als erledigt markiert. ~2 500 Bücher ≈ 7 000 Dateien ≈ 13 h.

**Noch nicht**: Scans ohne Textebene haben nur ISBN (selten) und Titel; ein Bildvergleich (pHash der Seiten) bzw. ein Abgleich
über die erkannten Diagramm-FENs wäre der nächste Schritt.

## Diagramm-Erkennung (Stufe 1, 0.766.0)

Digital gesetzte Bücher zeichnen Diagramme als TEXT in einem Schach-Font — jedes Feld ein Buchstabe. `EbookDiagramWorker`
(alle 30 s, 2 Bücher je Durchlauf; Reihenfolge `QueueOrder`: Uploads von Nutzern zuerst, dann erstmals eingelesene
Bibliotheksbücher ohne Diagramme, zuletzt Ergänzungen/Neuerkennungen, je Gruppe Riesenbände > 1 000 Seiten ans Ende — vorher
strikt nach Id, ein Upload wartete am 23.10. 10 h hinter 92 Neuerkennungen) liest jedes PDF mit **PdfPig** (`EbookDiagramExtractor`): Buchstaben eines bekannten
Diagramm-Fonts (`ChessDiagramFonts`) werden Felder, `DiagramGridBuilder` macht daraus Bretter (Gruppen, die genau 8 × 8 Zellen
überspannen; fehlende Zellen = leer, weil PDF-Bibliotheken Leerzeichen unterschlagen; Lage über Grundlinie + Vorschub, nicht
über das je Figur verschiedene Tintenrechteck). Ergebnis in `EbookDiagrams` (Seite, Lage als Seitenanteil 0–1, FEN, Nummer,
Überschrift, `SideKnown`), Stand am Buch (`DiagramState` pending/done/failed/unsupported, `DiagramCount`).

- **Font-Belegungen** (nie raten, nur am Seitenbild bzw. gegen Kurs verifizierte): Marroquin-Familie (Chess Merida, ChessCases,
  CHESSBOARD …: klein = helles Feld, groß = dunkles, `pnbrqk` weiß, `omvtwl` schwarz), ChessBase DiagramTT + UDiagramm (groß
  weiß, klein schwarz, Läufer `L`, Schraffur-Overlays `s t v w z m` ignoriert), Hastings/Linares (helles Feld `PNBRQK`/`pnbrqk`,
  dunkles `) H G $ ! I` / `0 h g 4 1 i`, leer `W w D d`). Nicht lesbar: Figurinen-Schriften (LinaresFigurine, CAChess,
  FigurineCB), umkodierte Untermengen ohne ToUnicode (Dejascacchi), gedrehte Seiten (Ponentz). Abdeckung 14.10.: rund 50 der
  58 Font-Bücher liefern Diagramme (Woodpecker 1 140, Grooten 992, Cook 970, Baird 764 …). Nach einer neuen Belegung:
  `POST /api/admin/ebooks/diagrams/rescan` oder eine Daten-Migration (0.767.0 setzt Unsupported/Failed zurück auf Pending).
- **Nummer**: Zahl links der Oberkante (Kreis, Quality Chess) oder ALLEIN auf der Zeile darüber (sonst wären Jahreszahlen
  Nummern). **Zugrecht**: Wingdings3-Dreieck rechts neben DIESEM Brett (U+F072 Weiß, U+F071 Schwarz), sonst „White/Black to
  move“ direkt darüber/darunter, sonst Weiß mit `SideKnown=false`. **Rochade** geschätzt (König + Turm auf Ausgangsfeldern).
- Prüfung „The Woodpecker Method“ gegen Chessable-Kurs 88: 1 140 Diagramme, 1 128 nummeriert, Brett 1 118 gleich (die 10
  übrigen weichen im KURS ab, visuell geprüft), Zugrecht 1 127, Rochade 1 114. Test `EbookDiagramExtractionTests` liest das
  echte Buch, wenn der Rechner es hat (CI überspringt).

| Methode | Endpoint | Auth | Zweck |
|---------|----------|------|-------|
| GET | `/api/ebooks/{id:int}/diagrams` | Auth | `{ state, items[{ id, page, x, y, w, h, fen, label, caption, sideKnown }] }` in Lesereihenfolge; leer, solange nicht `done`. Unsichtbar → 404 |
| GET | `/api/position-search/books?fen=` | Auth | „In welchen Büchern?“ am Analysebrett (1.139.0): sichtbare Bücher mit einem Diagramm dieser Stellung oder (1.142.0) einer Buchpartie durch sie (`EbookGamePositions`, im Hintergrund aus `EbookGames` gebaut) — siehe `docs/api/stellungsfilter.md` |
| POST | `/api/admin/ebooks/diagrams/rescan` | `ebooks.manage` | alle PDF-Bücher neu vormerken → `{ queued }` |
| POST | `/api/admin/ebooks/{id:int}/diagrams/side-from-captions` | `ebooks.manage` | Zugrecht aus „White/Black to move“ unter den Brettern nachtragen (0.823.0, `EbookSideFromCaptions`): nur Diagramme ohne Zugrecht mit PDF-Lage, Seitenwechsel liest die Buchlösung neu, das Buch gilt NICHT als kuratiert → `{ ebookId, checked, set, changed }`, unbekannt 404. Die Scan-Erkennung liest die Unterschrift seither selbst (`ScanCaptionSide`, en, de, es, fr, it, pt, nl, pl, cs, ru: Zeile ohne Leerzeichen, weil die OCR „B l ack to move“ zerreißt; kein Treffer über ein Satzzeichen hinweg, widersprüchliche Lesungen zählen nicht; Unterschrift darunter vor der darüber, waagrecht über dem Brett ± 2 %, bis 8 % Seitenhöhe darunter bzw. 5 % darüber) |
| POST | `/api/admin/ebooks/diagrams/positions` | `ebooks.manage` | Massenkorrektur von Diagrammstellungen (1.041.0, `BulkCorrectDiagramPositionsAsync`): `{ items: [{ diagramId, fen, sideKnown }] (≤ 2000), reason?: string (≤ 40, leer → „bulk“), dryRun?: bool }`. Je Eintrag derselbe Kern wie `…/position` (`ApplyPositionCorrection`: Zeile in `EbookDiagramCorrections` mit `Reason`, neue FEN, Buchlösung neu nachspielen bzw. Engine-Lösung verwerfen, `SolutionCheck = 0`, `EngineEval = null`), aber `SideKnown` aus dem Auftrag, Buch NICHT kuratiert, ungelesene Diagramme bleiben ungelesen, jedes Buch mit neuer FEN wird einmal eingereiht (`SolutionCheckState = Pending`). → `{ dryRun, reason, ok, invalid, notFound, unchanged, requeuedBooks: [id], items: [{ diagramId, ebookId, status: ok\|invalid\|notfound\|unchanged, oldFen, newFen, error }] }`; `invalid` = FEN ungültig oder Id doppelt, `unchanged` = gleiche FEN und gleiches Zugrecht (keine Protokollzeile). `dryRun` speichert nichts |
| POST | `/api/admin/ebooks/diagrams/image-refs` | `ebooks.manage` | Bildzuordnung (EPUB-Bild + Kapitel) vorhandener Diagramme berichtigen oder leeren (`EbookImageRefCorrector`): `{ items: [{ diagramId, oldImageRef, imageRef, epubChapter }] (≤ 2000), reason? (≤ 40, leer → „bulk“), dryRun? }` → `{ dryRun, reason, ok, unchanged, conflict, invalid, notFound, saved, blockedBooks: [{ ebookId, error }], items: [{ diagramId, ebookId, status, saved, oldImageRef, oldEpubChapter, imageRef, epubChapter, error }] }` — siehe „Bildzuordnung berichtigen“ |
| POST | `/api/admin/ebooks/diagrams/solutions` | `ebooks.manage` | Gedruckte Buchlösungen setzen (1.115.0, `EbookSolutionImport`): `{ items: [{ diagramId, uci, text?, page?, fen? }] (≤ 2000), reason? (≤ 40, leer → „bulk“), dryRun? }` → `{ dryRun, reason, ok, invalid, notFound, unchanged, requeuedBooks, items: [{ diagramId, ebookId, status, oldSan, oldSource, newSan, error }] }` — siehe „Gedruckte Lösungen setzen“ |
| POST | `/api/admin/ebooks/diagrams/solutions/shorten` | `ebooks.manage` | Gespeicherte Stockfish-Linien hinten kürzen (1.121.0, `EbookSolutionShorten`): `{ items: [{ diagramId, uci, plies }] (≤ 2000), dryRun? }` → `{ dryRun, ok, invalid, notFound, unchanged, items: [{ diagramId, status, newSan, error }] }` — siehe „Stockfish-Linien kürzen“ |
| POST | `/api/admin/ebooks/diagrams/solutions/shorten/restore` | `ebooks.manage` | Kürzungen zurücknehmen: `{ diagramIds (≤ 2000), dryRun? }` → wie oben |
| POST | `/api/admin/ebooks/diagrams/solutions/renew` | `ebooks.manage` | Nicht zur Stellung passende Stockfish-Linien ersetzen/entfernen (1.130.0, `EbookSolutionRenew`): `{ items: [{ diagramId, fen, uci, newUci?, engineEval? }] (≤ 2000), dryRun? }` → Antwort wie `shorten` — siehe „Unpassende Stockfish-Linien ersetzen“ |
| POST | `/api/admin/ebooks/diagrams/solutions/renew/restore` | `ebooks.manage` | Ersetzungen zurücknehmen: `{ diagramIds (≤ 2000), dryRun? }` → wie oben |
| POST | `/api/admin/ebooks/{id:int}/diagrams` | `ebooks.manage` | Einzelne übersehene Diagramme mit Seite, Lage und Stellung anlegen (`EbookDiagramAdder`): `{ ebookId?, items: [{ nr?, page, x, y, w, h, fen, sideKnown, label?, caption?, imageRef?, epubChapter?, gameKey?, gamePly?, solution?: { uci, text?, page? } }] (≤ 500), games?, dryRun? }` → `{ ebookId, dryRun, ok, unchanged, conflict, invalid, added, diagramCount, items: [{ nr, page, status, diagramId, fen, gameId, solutionSan, differs, error }] }`; unbekannt 404, Erkennung steht aus 409, Buch ohne PDF oder `ebookId` ungleich Adresse 400 — siehe „Einzelne Diagramme anlegen“ |
| POST | `/api/admin/ebooks/{id:int}/diagrams/supplement` | `ebooks.manage` | EIN Buch „ergänzen statt ersetzen“ (0.811.0, auch kuratierte) → 202 `{ ebookId, queued }`, unbekannt 404 — siehe unten |
| POST / DELETE | `/api/ebooks/{id:int}/diagrams/{diagramId:int}/report` | Auth | „Diagramm falsch“ melden (`{ note? }`, idempotent) bzw. eigene Meldung zurücknehmen → `{ reported }`. Tabelle `EbookDiagramReports` (Seite + FEN mitgeschrieben, `DiagramId` ohne FK — überlebt eine Neuerkennung, die die Diagramm-Zeilen ersetzt; unique je Nutzer + Diagramm). Im Diagramm-DTO `reportedByMe`, `reportCount` (nur Verwalter) |
| GET | `/api/admin/ebooks/diagram-reports` | `ebooks.manage` | Meldungen, neueste zuerst (≤ 500) mit Buchtitel, Seite, FEN, Font-Familie, Hinweis, Nutzer, `diagramExists` |
| GET | `/api/admin/ebooks/missed-diagrams?ebookId=&limit=` | `ebooks.manage` | „Fehlende Diagramme“ (0.945.0), neueste zuerst (`limit` 1–500, Standard 500) mit Buchtitel, Seite, Lage, Antwort, `note`, `source`, Nutzer — siehe „Nicht erkanntes Diagramm?“ |

**Leser**: hat das Buch Diagramme, wird er zweispaltig — Buch links, Brett rechts (`clamp(300px, 32vw, 460px)`). Über jedem
Diagramm liegt eine Zone (`PdfViewerComponent.zones`, Prozent der Seite → zoomfest); Doppelklick (oder Fokus + Enter) holt die
Stellung aufs Brett, Schwarz am Zug dreht es. ‹/› gehen alle Diagramme durch und scrollen das Buch mit, „Analysieren“ öffnet
`/analysis?fen=…&from=/ebooks/:id`, FEN kopieren. Unter 900 px öffnet das Brett nach dem ersten Doppelklick als Vollbild über dem Buch (0.780.2, vorher Leiste unten mit
höchstens 62 % Höhe); Kopf mit ‹ › und Schließen bleibt oben stehen, Escape schließt.

**Filter-Komponente, mehrsprachige Schlagwörter, Gesamtzeile** (0.877.0, Nutzerwunsch 29.10.): Schlagwörter, Sprache
(Buchsprache + „Übersetzung: English“) und Elo-Spanne stehen auf jeder Breite in `EbookFilterPanelComponent` hinter
„Filter ▾“ (Zahl = aktive Filter, zugeklappt aktive Filter als Chips); Sortierung und „Meine Uploads“ bleiben ab 600 px in
der Zeile. Schlagwörter bleiben als DEUTSCHES Wort gespeichert (kanonischer Wert für `?tag=`, Suche, Bearbeiten-Dialog,
Einlese-Werkzeuge, keine Datenmigration); nur die Anzeige wird übersetzt: `EBOOK_TAG_KEYS` in `features/ebooks/ebook-tags.ts`
ordnet Schlagwort → `ebooks.tags.<slug>` (en/de/hr/hu gepflegt, die übrigen Sprachen fallen aufs Englische zurück),
`ebookTagLabel`/`EbookTagLabelPipe` zeigen es — ohne Eintrag (freie Schlagwörter, Eigennamen wie „Top 100“, „ChessDojo“,
„ECF Book of the Year“) wörtlich. Aufgeklappt sortiert die Schlagwort-Gruppe nach der angezeigten Beschriftung; zugeklappt
die 8 häufigsten. Neues Schlagwort mit Übersetzung = Zeile in `EBOOK_TAG_KEYS` + Text in allen vier Sprachdateien
(`ebook-tags.spec.ts` prüft beides, de = gespeichertes Wort). Sprachnamen kommen aus `Intl.DisplayNames` in der
Oberflächensprache. Über dem Regal steht „1 234 Bücher · 3 456 Dateien (PDF … · EPUB …)“ aus `bookCount`/`fileCounts`
derselben gefilterten Abfrage (Formate am Handy ausgeblendet). Zeitschriften haben noch keinen eigenen Begriff (nur das
Schlagwort „Zeitschrift“ und Sammlungen) — deshalb keine eigene Zahl dafür. Sprache/Übersetzung stehen wie die übrigen
Filter in Adresse (`?lang=&tr=`) und Sitzung (`rh.ebooks.listState`).

**Übersicht merkt sich die Ansicht** (0.768.0): Suche, Schlagwort, Sortierung, „Meine Uploads“, „Mit Diagrammen“ und Seite
stehen in der Adresse (`?q=&tag=&sort=&mine=1&diagrams=1&page=`, `replaceUrl`) und in der Sitzung (`rh.ebooks.listState`) —
der Zurück-Pfeil im Leser führt auf das nackte `/ebooks` und landet trotzdem in derselben Ansicht.

**Brett spielbar** (0.769.0): Hand-Knopf neben dem Brett schaltet `playable` ein; gespielte Züge (SAN + FEN) stehen unter dem
Brett mit Zugnummern ab der Buchstellung, Zurücknehmen / Buchstellung, „Analysieren“ und „FEN kopieren“ nehmen die aktuelle
Stellung. Regelwidrige Buchstellungen (chess.js lehnt ab, z. B. Studie ohne König) bleiben nur zum Ansehen.

## EPUB-Leser, DJVU → PDF, Trenner (0.770.0)

- **EPUB** (`EpubViewerComponent`, epub.js 0.3.93 als Lazy-Chunk): öffnet das Buch „als Ordner“ unter
  `…/epub/{token}/` (`EbookService.epubBaseUrl`, `openAs: 'directory'`, `replacements: 'none'`) — geladen werden nur
  container.xml, OPF, Navigation, das gezeigte Kapitel und dessen Bilder/CSS (Dvoretsky's Endgame Manual, 84 MB: erste Seite
  nach ~18 kleinen Anfragen statt nach dem ganzen Archiv). Scheitert das (20 s Deckel), wie früher die ganze Datei als
  ArrayBuffer über `…/file`. Das Vermessen für genaue Prozent (`locations.generate`, lädt jedes Kapitel einmal, ohne Bilder)
  startet erst 4 s nach der ersten Seite. Paginiert, ‹ › / Pfeiltasten / Wischen, Inhaltsverzeichnis im Kopf. Lesestand: `EbookProgress.Locator` = CFI, `Page` =
  Prozent (1–100) bei `PageCount` 100 — so funktioniert der Fortschrittsbalken der Karten unverändert. Die CSP des
  Frontend-nginx erlaubt dafür `blob:` bei `style-src` und `font-src` (epub.js reicht Buch-CSS und -Schriften als blob: ins
  iframe; vorher: Buch ungestaltet, CSP-Fehler). Buch-Skripte bleiben aus (epub.js-Vorgabe).
  **Zugtabellen** (0.875.0, `compactMoveTables`, Content-Hook): Tabellen, deren Zellen alle kurzer Text (≤ 10 Zeichen, kein
  Bild) sind, bekommen `rh-moves` → `width:auto`, kleine Ränder. Scribd-Umwandlungen setzen jede Zugzeile als Tabelle mit
  `width:100%; margin:5% auto` (#2250: Züge über die ganze Breite, große Lücken). Andere Tabellen bleiben unverändert.
- **DJVU → PDF** (`EbookDjvuConverter`, alle 30 s ein Buch, `ddjvu -format=pdf`, Deckel 30 min, Seitengrößen vorher geprüft —
  „Obergrenzen beim Rendern“): Bücher NUR mit DJVU
  (`EbookFormats.NeedsPdfConversion`) bekommen `converted/<id>.pdf` unter `Ebooks:Root` als `EbookFile` mit `Derived = true`
  (liegt immer unter der beschreibbaren Wurzel, wird mit dem Buch gelöscht; `EbookStorage.ResolveFile` wählt die Wurzel).
  Stand am Buch `ConversionState` (NotNeeded/Pending/Done/Failed); Upload/Import/Migration setzen Pending. Gemessen: 227
  Seiten in 13 s, ~6× die DJVU-Größe (Bibliothek: 66 Bücher nur als DJVU). Danach Titelbild + Diagramme neu vorgemerkt.
  Seit 0.837.5 mit `-scale=150 -quality=60` (`ReadingDpi`/`DjvuQuality`): vorher schrieb `ddjvu` die Scan-Auflösung fast
  unkomprimiert (Euwe's Best Games 28 MB DJVU → 622 MB PDF, bis 1,3 GB; der Leser lud minutenlang), jetzt ~1/7. `-mode=black`
  wäre noch kleiner, verliert aber die Diagramme (liegen in der Hintergrundebene). Hat ein Buch schon eine Lesefassung aus
  der DJVU und steht wieder auf Pending, wird sie am selben Pfad neu erzeugt (nur Datei + Größe; Titelbild/Diagramme
  bleiben). Migration `EbookDjvuReadingPdfSmaller` stellt alle so umgewandelten Bücher einmal auf Pending (Prod: 88).
- **Lesefassung übergroßer Scans** (0.775.4): ein PDF mit mehr als 1,5 MB je Seite (`EbookFormats.IsHeavyPdf`, z. B. tiff2pdf
  mit 600-dpi-Farb-JPEGs, ~30 MP je Seite — pdf.js scheitert daran) bekommt eine abgeleitete Lesefassung: aus der beiliegenden
  DJVU (`ddjvu`), sonst neu gerendert (`pdftoppm` 150 dpi JPEG q80, `ImagePdfWriter` bettet die JPEGs unverändert ein).
  `EbookFormats.Primary` nimmt bei gleichem Format die abgeleitete Datei — der Leser zeigt die Lesefassung, der Download bietet
  beide. Ausgelöst vom Titelbild-Worker (erst dann ist die Seitenzahl bekannt); Migration `EbookHeavyPdfReadingCopy` reiht
  die vorhandenen ein (Dev 14.10.: 21 Bücher, u. a. „'64' Chess Review“ 296 MB → 16 MB in 43 s).
- **Übersicht** sortiert ab 0.775.4 standardmäßig „Neueste zuerst“ — seit 0.778.1 nach Erscheinungsjahr (`Ebook.Year`, ohne
  Jahr ans Ende, Gleichstand nach Aufnahmedatum).
- **Trenner** zwischen Buch und Brett (`.rd-split`, `role=separator`): ziehen (Pointer-Capture), ←/→ um 24 px, Doppelklick =
  Standardbreite; 260 px bis 70 % des Fensters, je Gerät in `localStorage` `rh.ebooks.panelWidth`. Unter 900 px ausgeblendet.

## Lösungen aus dem Buch (0.771.0)

`EbookSolutionFinder` läuft im Diagramm-Durchgang mit (`EbookDiagramExtractor` liest dafür den Text JEDER Seite als Zeilen —
gruppiert über die Grundlinie, nicht das Wortrechteck, sonst rutschen fette Züge/Figurinen in die Nachbarzeile; Spalte =
Seitenhälfte). Zwei Wege: (1) nummerierter Absatz („31. “ mit Leerzeichen; „31.Txh4“ ist ein Zug) auf einer ANDEREN Seite als
das Diagramm, Lösungsteil zuerst; (2) Text unter dem Brett in derselben Spalte + nächste Seite, bis „X to move“ des nächsten
Diagramms. Figurinen (SP-Fonts `¢£¦¥¤`, U+F0xx gefaltet, Unicode, RookHub U+E024…) → `KQRBN`, `†`→`+`, `‡`→`#`.
Hauptlinie: erster Zug mit passender Nummer/Seite („34...“ = Schwarz; mit `SideKnown=false` bestimmt die Nummer das Zugrecht),
ein angezweifelter Startzug (`?`, `?!`) wird übersprungen und nur dieselbe Zugnummer zählt danach; Prosa und Nebenvarianten
(falsche Nummer, Klammern) werden übersprungen, weiter geht es bei der erwarteten Nummer; Gera.Chess spielt jeden Zug — der
erste muss legal sein, sonst KEINE Lösung. Gespeichert: `SolutionUci`, `SolutionSan`, `SolutionText` (Absatz, ≤3000),
`SolutionPage`; die FEN bekommt Zugrecht + Zugnummer der Lösung. Migration setzt erkannte Bücher zurück auf Pending.
Gemessen 14.10.: Woodpecker 1 117 von 1 128 mit Lösung, erster Zug = Kurs 88 bei 1 113; Grooten 824 von 995 (Weg 2).
**Leser**: „Lösen“ (Hauptaktion, wenn eine Lösung da ist) — Züge gegen die Linie geprüft, Antworten nach 400 ms; ein falscher
Zug verhält sich seit 1.011.0 wie im Puzzle-Löser (kein „falsch“, Stockfish antwortet, man spielt gegen Stockfish weiter,
Mausrutscher einmal je Versuch) — Einzelheiten unter „Lösen wie im Puzzle-Löser“; „Lösung zeigen“ mit Linie, Absatz und Sprung zur Lösungsseite.

### Gedruckte Lösungen setzen (1.115.0)

Für Scans, deren Lösungsteil der Finder nicht lesen kann: `POST /api/admin/ebooks/diagrams/solutions`. `uci` ist die Hauptlinie ab
der Diagrammstellung und muss sich GANZ nachspielen lassen, sonst `invalid` (ebenso: leere Linie, doppelte Id, ungelesenes
Diagramm, `fen` mit anderer Aufstellung oder anderem Zugrecht). Gespeichert mit `SolutionSource = book` und `SolutionFixed = true`;
der alte Wert (Linie, Text, Seite, Quelle, Prüfstand) steht in `EbookSolutionCorrections`. Das Buch wird eingereiht, ungeprüft sind
nur die geänderten Diagramme. Gleiche Daten noch einmal → `unchanged`.
- **Prüfung:** bewertet den ersten Zug (`Confirmed`/`Doubtful`), ersetzt die Linie bei `SolutionFixed` aber nie (`Replaced` entfällt).
- **„Ergänzen“** lässt vorhandene Diagramme unverändert, also auch diese Lösung.
- **Neue Stellung** (Brettkorrektur): wie bei jeder Buchlösung wird die Linie aus `text` neu gelesen, `SolutionFixed` fällt weg;
  ohne `text` ist die Linie danach leer.

### Stockfish-Linien kürzen (1.121.0)

Bestandslauf zur Regel „Ende der Linien ohne Matt“ (1.116.0): `…/diagrams/solutions/shorten` nimmt je Diagramm die erwartete ganze
Linie (`uci`) und die neue Halbzugzahl (`plies`, ungerade, kürzer); gerechnet wird vorher außerhalb der API. Gekürzt wird nur,
wenn genau diese Linie noch gespeichert ist, `SolutionSource = engine`, nicht `SolutionFixed`, spielbar und ohne Matt am Ende; sonst
`invalid`. Schon gekürzt → `unchanged` (Lauf fortsetzbar). `EngineEval`, Prüfstand, Quelle und `Ebook.UpdatedAt` bleiben, das Buch wird
nicht eingereiht. Der Leser holt die Diagramme ohne ETag/Server-Cache, sieht die kurze Linie also beim nächsten Öffnen.
- **Sicherung:** Zeile in `EbookSolutionCorrections` mit `Reason = shorten`. `…/shorten/restore` setzt die jüngste zurück und löscht sie;
  hat sich Stellung oder Linie seither geändert → `invalid`.
- **Motiv-Signaturen:** vorhandene Zeilen werden gleich angepasst (`BookExercises.RefreshSignaturesAsync`), neu dazugekommene Motive
  holt der wöchentliche Durchgang.

### Unpassende Stockfish-Linien ersetzen (1.130.0)

Werden Bretter per SQL neu gelesen (nur `Fen`), bleibt die alte Lösung samt Prüfstand stehen, und der Prüflauf fasst sie nicht mehr an
(er nimmt nur `Unchecked`). **Wer `Fen` per SQL ändert, muss die Engine-Lösung, `SolutionCheck` und `EngineEval` mit zurücksetzen.**
Für den Altbestand: `…/diagrams/solutions/renew`, gerechnet wird vorher außerhalb der API wie im Prüfdienst.
- **Nur** wenn `fen` und `uci` noch genau so gespeichert sind, `SolutionSource = engine`, nicht `SolutionFixed` und die alte Linie
  wirklich nicht passt; sonst `invalid`. Seit 1.131.1 auch für Matt-Linien: erreicht eine von zwei unabhängigen Zugprüfungen
  (Gera.Chess, `BookSolverLine`) das Matt, oder ist die Linie bis zum Ende spielbar, bleibt sie. Die Stellung bleibt, das Buch wird nicht eingereiht.
- **Zulässige Stellung:** `newUci` + `engineEval` → neue Linie, `Engine`; ohne `newUci` und unter 200 cp → Linie weg, `NoPuzzle`.
- **Unzulässige Stellung** (zwei Könige, Gegner im Schach …): nur entfernen → `Unchecked`. Kann der Leser die Linie dort noch abspielen, bleibt sie.
- **Sicherung:** `EbookSolutionCorrections` mit `Reason = renew` (samt `OldEngineEval`); `…/renew/restore` wie beim Kürzen.

## Stockfish-Prüfung + Engine-Lösungen (0.772.0)

`EbookSolutionCheckWorker` (alle 30 s ein Buch mit `DiagramState = Done` und `SolutionCheckState = Pending`; die Erkennung setzt
Pending neu) startet EINE Stockfish-Sitzung je Buch (`UciEngineSession`: Threads 1, Hash 64 MB, niedrige Priorität, Pfad wie der
Tipp-Generator, `Ebooks__StockfishPath`) und prüft jedes regelgerechte Diagramm (`EbookSolutionChecker`, Bedenkzeit
`Ebooks__EngineMoveTimeMs` = 400 ms, Engine-Lösungen ×3; `Ebooks__EngineCheck=false` schaltet ab):
- **Buchlösung:** erster Zug = bester oder höchstens 120 cp schlechter oder gewinnt noch ≥ 400 → `Confirmed`. Sonst die übrigen
  Startzüge derselben Nummer aus dem Lösungsabsatz (`EbookSolutionFinder.TryParseAll`) → der erste vertretbare ersetzt die Linie
  (`Replaced`); keiner → `Doubtful` (Linie bleibt, Leser warnt).
- **Keine Buchlösung:** Bewertung ≥ 200 cp oder Matt → Engine-Hauptvariante wird die Lösung (`SolutionSource = engine`, bis zum
  Matt, sonst höchstens 7 Halbzüge und nur bis zum letzten eindeutigen Löserzug, `Engine`); sonst `NoPuzzle`. Studien ohne König u. Ä. (Gera.Chess lehnt ab) bleiben `Unchecked`.
- Feld `EngineEval` (cp für die Seite am Zug, Matt in n = ±(10000 − n)) im Diagramm-DTO, ebenso `solutionSource`, `solutionCheck`.
- **Hänger und ungültige Züge** (R3-011): antwortet Stockfish nicht binnen Bedenkzeit + 10 s, meldet `UciEngineSession` das
  als `IOException` (wie einen Absturz) — der Prüfdienst lässt das Diagramm aus, startet die Sitzung neu und prüft das Buch
  zu Ende, statt alle 30 s am selben Buch zu scheitern. Ein Lösungszug, der in der Stellung nicht spielbar oder nicht in
  UCI-Schreibweise ist („e7e8Q“), gilt nie als „Matt auf dem Brett“ (vorher: `null` von der Engine = bestätigt).
- **Ende der Linien ohne Matt** (1.116.0, `EbookEngineLineEnd`): nach dem letzten eindeutigen Löserzug. Der erste Löserzug gehört
  immer dazu. Ab dem zweiten gilt ein Zug als eindeutig, wenn er der beste ist und der zweitbeste nach `BookMoveOk` nicht
  vertretbar wäre (mehr als 120 cp schlechter UND unter +400). EIN mehrdeutiger Zug vor einem eindeutigen wird überbrückt, zwei
  hintereinander beenden die Linie. Einzig legale Züge und gewöhnliches Zurückschlagen (mindestens so viel zurück, wie auf dem
  Feld verloren ging) verlängern sie nicht. Kosten: höchstens drei MultiPV-2-Suchen mit einem Viertel der Bedenkzeit
  (100 ms), gemessen im Mittel 0,26 s je Engine-Lösung ohne Matt zusätzlich zu 1,6 s. Buch 32 (323 Linien): 291 kürzer, danach
  138× 1, 77× 3, 83× 5, 25× 7 Halbzüge; 308 gleich wie mit 1,5 s je Suche.
  Stürzt Stockfish dabei ab, bleibt die ganze Linie. Nur neu berechnete Lösungen: der Bestand behält seine 7 Halbzüge.
  „Stockfish jetzt“ im Leser folgt seit 1.122.0 derselben Regel (siehe „Brett-Modi im Leser“). Motiv-Signaturen (`BookExercises.SignaturesOf`) sehen die kürzere
  Linie: Gabel, Spieß, Fesselung und Abzug zählen dort erst, wenn der zweite Löserzug die Beute holt; in
  Buch 32 verlieren dadurch 14 von 323 ein Motiv, 27 gewinnen eines (kurze Linie = „hängende Figur“).
Gemessen 14.10. (300 ms): Woodpecker 1 129 bestätigt, 3 ersetzt (u. a. Nr. 631 jetzt = Kurs), 8 Engine-Lösungen, erster Zug = Kurs
1 118 von 1 124; Baird 755 Engine-Lösungen von 764 (Matt in 2/3), 7,7 min für beide Bücher.

**Nur ungeprüfte Diagramme** (0.811.1): Ein Prüflauf nimmt nur lesbare Diagramme mit `SolutionCheck = Unchecked` (0)
(`EbookSolutionCheckWorker.ToCheck`). Geprüfte (`Confirmed`/`Doubtful`/`Replaced`/`Engine`/`NoPuzzle`) behalten Lösung und
`EngineEval` — vorher rechnete jedes Einreihen das ganze Buch neu und Lösungen wechselten. Ungeprüft sind neue Diagramme
(Erkennung/Ersetzen-Neulauf = alle, Ergänzen = die neuen), per Editor korrigierte und per SQL zurückgesetzte (extern korrigiert:
`SolutionCheck=0, EngineEval=NULL, SolutionUci/San/Text/Source=NULL`). Ohne prüfbares ungeprüftes Diagramm startet keine Engine,
das Buch wird trotzdem `Done`; unprüfbare Stellungen (kein König, Gegner im Schach) bleiben `Unchecked`. Die Log-Zeile zählt
über das ganze Buch. **Vollprüfung** (z. B. andere Bedenkzeit) gibt es nur per SQL: Engine-Lösungen verwerfen
(`SolutionUci/San/Source = NULL where SolutionSource = 'engine'`, sonst gälten sie als Buchlösung), alle Diagramme des Buchs
`SolutionCheck = 0, EngineEval = NULL`, dann `SolutionCheckState = 0` (Pending), `SolutionCheckQueuedAt = now()`.

**Fertig-Meldung** (0.774.0): `EbookProcessing.IsProcessing` (Titelbild, DJVU→PDF, Erkennung, Stockfish-Prüfung — letztere nur
mit Diagrammen und eingeschalteter Prüfung) → DTO `processing` (Karte „Wird verarbeitet …“). Jeder Worker ruft nach seinem
Schritt `NotifyIfReadyAsync`: bei Uploads (nicht bei Bibliotheksimporten) genau EINE Glocken-Meldung `ebook_ready`
(`title`, `diagrams`, Link `/ebooks/{id}`), Merker `Ebook.ReadyNotifiedAt`. Push-Kategorie „other“.

**Admins hören von fremden Uploads** (0.788.0, Wunsch 15.10.2026): lädt jemand OHNE E-Book-Verwaltung (Nutzer ohne
`ebooks.manage` oder ohne Anmeldung) ein Buch hoch, bekommen alle messages.admin-Konten die Glocken-Meldung `ebook_uploaded`
(`title`, `username` — leer = ohne Anmeldung → Text `ebook_uploaded_anonymous`; Link `/ebooks/{id}`; Push-Kategorie
„admin“). Der Hochladende selbst bekommt keine. Best-effort in `EbookService.NotifyAdminsOfUploadAsync`: scheitert die
Meldung, bleibt der Upload trotzdem gespeichert (Warnung im Log).

## EPUB-Diagramme aus Bildern (0.775.0)

In EPUBs sind Diagramme BILDER (Bibliothek 14.10.: ~3 100 Brettbilder in 27 EPUBs). Der `EbookDiagramWorker` nimmt bei Büchern
ohne PDF die EPUB-Datei und ruft `EbookEpubDiagramExtractor`:
- **Lesen** (`EbookEpubContent`): `container.xml` → OPF → Spine; je Kapitel Absätze (Block-Tags trennen, Inline-Tags nicht —
  „33.<span>♖</span>d1“ bleibt ein Zug) und Bilder (`<img src>`, SVG `<image href>`) als ZIP-Pfad, in Lesereihenfolge. Ohne
  XML-Parser für Kapitel (viele EPUBs sind kein wohlgeformtes XHTML).
- **Brett finden + Felder** (`EbookBoardImage`): Grau (0,299 R + 0,587 G + 0,114 B, Alpha auf Weiß), größte dunkle Komponente
  (&lt; 235/255, 8er-Nachbarschaft), annähernd quadratisch, Rahmen + weißen Rand abschälen (scheitert das, zweiter Versuch mit
  geschlossenen Lücken bis 2 px — rahmenlose Bretter, deren dunkle Felder sich nur an unscharfen Ecken berühren, 0.812.0); 8 × 8 Felder mit 6 % Rand,
  Flächenmittel auf 32 × 32 (`BoardImageMath`). Hintergrund je Feldposition = Median der LEEREN Felder des Buchs (höchstens
  240 Bretter, gleichmäßig verteilt) — ein Buch hat einen Brettstil, darum erst alle Bretter sammeln, dann erkennen.
- **Besetzt?** Abweichung vom Hintergrund nach Gauß σ 1,6: &gt; 6 % der Innenpixel über 0,18 = sicher besetzt; sonst Spitze
  &gt; 0,12 = Kandidat, den Modell 2 („leer“ ≤ 0,5) bestätigen muss. **Welche Figur?** Modell 1 auf dem Vordergrund, zentriert
  auf den Tintenschwerpunkt, 24 × 24.
- **Modelle** (`EbookBoardClassifier`, `Assets/ebook-board-model.bin`, je eine verdeckte Schicht 128 ReLU + Softmax): trainiert
  auf den Feldern der Font-Bücher (Stellung bekannt, Seite als Bild gerendert, 10 Bücher, ~1 000 Bretter). Training + Export
  laufen außerhalb des Repos in Python (`ref.py` = dieselben Operationen; Abweichungen in `BoardImageMath` verschieben die
  Merkmale gegenüber dem Training — keine Bibliotheks-Resize/Blur verwenden). Synthetische Bretter aus den App-Figurensätzen
  verschlechterten die echten Bücher (100 Endgame Studies 91 → 79 %) und sind nicht drin.
- **Nur plausible Stellungen** (je ein König, keine Bauern auf 1./8. Reihe) werden Diagramme. **Zugrecht** aus „White/Black to
  move|play“ / „Weiß/Schwarz am Zug“ (weitere Sprachen: `ScanCaptionSide`) im Absatz davor/danach — ein Zeichen im Bild geht vor (siehe „Zugrecht aus dem Zeichen neben dem Brett“ bei den Scans) —, sonst aus der Lösung (Zugnummer). **Nummer**: kurzer Absatz aus nur
  einer Zahl (auch „Exercise 12“) bis drei Absätze vor dem Bild. **Lösung**: `EbookSolutionFinder` über die Absätze (Kapitel =
  „Seite“, Absatz-Reihenfolge = „Höhe“); die Stockfish-Prüfung läuft danach wie beim PDF.
- **Ablage**: `EbookDiagram.Page` = Kapitel (Spine, 1-basiert), `ImageRef` = Bildpfad im EPUB (DTO `imageRef`), Lage 0,
  `FontFamily = image`. Die Migration `EbookDiagramImageRef` setzt EPUB-Bücher ohne PDF von `Unsupported` zurück auf Pending.
- **Leser**: `EpubViewerComponent` markiert erkannte Bilder im Kapitel (`rendition.hooks.content`; epub.js ersetzt die
  Adressen im Archiv-Modus durch blob:-URLs → Rückübersetzung über `book.resources`; als Ordner wird die relative Adresse
  gegen die `<base>` des Kapitels aufgelöst und die Buch-Basis abgeschnitten — `epubImagePath`; zur Not über den Dateinamen); Doppelklick/Enter holt die
  Stellung aufs Brett, ‹/› springt kapitelweise zum Bild (`revealImage`, CFI des Elements). Brett-Leiste wie beim PDF.
- **Zugnummern ohne Punkt** (0.775.1): `EbookSolutionFinder` nimmt auch „1 Kc5 Kc7 2 Ke6“ und „1…Kc7“ — eine nackte Zahl gilt
  nur, wenn direkt ein vollständiger SAN-Zug folgt. Dvoretsky 3 → 937 Lösungen, Swindler 720 → 754, PDF-Bücher unverändert.
- Gemessen (Python-Referenz, plausibel erkannt): Swindler 905/906, Kuljasevic 456/459, Srokovski 490/501, Dvoretsky 513/544,
  100 Endgame Studies ~290/321, Perpetual Chess ~85/103; erster Buchzug legal bei Srokovski 96 %. Scans (DJVU, Scan-PDFs) =
  Stufe 2, offen.

## Diagramme aus Scans (Stufe 2, 0.776.0)

Findet `EbookDiagramExtractor` im PDF keinen Schach-Font, übernimmt `EbookScanDiagramExtractor` (`Ebooks__ScanDiagrams=false`
schaltet ab): Seiten mit `pdftoppm -r 300 -gray` als PGM (zehnmal schneller als PNG), 2 × 2 gemittelt, Gauß σ 1 — DJVU-Scans
sind schwarz-weiß und pdftoppm glättet Bilder nicht; ohne den Weichzeichner zerfällt die Schraffur der dunklen Felder in lose
Striche (Beim: 85 statt 166 Bretter). Gerendert wird die leichte Lesefassung, wenn es eine gibt (`EbookFormats.ReadingPdf`).
- **Bretter je Seite** (`EbookBoardImage.FindBoards`): jede dunkle Komponente ab 100 px, annähernd quadratisch, abgeschält;
  fehlt eine Rahmenlinie, wird auf ein Quadrat ergänzt — auf der Seite, deren Schachbrettmuster am besten passt (`GridFit`).
  Nur `GridScore` ≥ 52 (Randzone von ≥ 52 der 64 Felder näher am eigenen als am fremden Paritäts-Hintergrund) zählt — das
  verwirft Ausschnitte aus 3 × 3 Feldern, Fotos, Tabellen. Liegt der Wert darunter, wird das Rechteck schrittweise bis 3 % der
  Brettbreite nach innen genommen (dicker Rahmen verschiebt sonst das Raster, 0.813.0).
- **Rechteck bis an den Rahmen** (0.815.3, `EbookBoardImage.TrimToFrame`): gescannte Bretter sind oft nicht quadratisch; die
  Brettsuche ergänzt zum Quadrat und nahm einen Streifen Weiß/Bildunterschrift mit → jede Stellung eine Reihe verschoben
  (Flear „Open Ruy Lopez“ 7 → 35 von 40). Je Kante nach innen (≤ 16 %) die erste über 70 % dunkle Linie suchen; gekürzt wird
  nur, wenn der Streifen davor höchstens 25 % dunkel ist. Prüfsatz 19 Bücher: sonst keine Änderung.
- **Kleine Seiten, getöntes Papier** (0.813.0): Seiten, deren lange Seite bei 300 dpi unter 2 400 px bliebe (Google-Vorschau-
  Auszüge, 2 × 3 Zoll), werden feiner gerendert (`MinPagePixels`, gedeckelt durch `MaxPagePixels`). Ist der häufigste Grauwert
  der Seite (Papier) dunkler als 0,96 (bis 0.823 0,9; Farbscans von Internet Archive / Google Books, Papier 155–233), wird
  die Seite durch ihn geteilt, bis das Papier weiß ist (`NormalizePaper`) — sonst liegt die ganze Seite unter der Schwelle der
  Brettsuche (235/255 ≈ 0,92; Papier zwischen 0,9 und 0,92 fiel bis 0.824.0 durch die Lücke).
- **Rahmenlose Bretter** (0.824.0, Gambit-Scan Kislik „Applying Logic in Chess“: 2 statt ~400 Bretter): ohne Rahmen und mit
  hauchdünn schraffierten dunklen Feldern berühren sich die Felder nur an den Ecken, keine Komponente erreicht Brettgröße.
  Findet `FindBoards` auf einer Seite nichts, verdickt ein dritter Durchgang die dunkle Maske um `FrameLessDilate` = 3 px
  (Arbeitsbild ≈ 150 dpi; 4 px ließ Textblöcke verschmelzen) und schrumpft das Rechteck danach zurück; Textblöcke fallen über
  `GridScore` heraus. Gegenprobe 18 Bücher mit Opus-Lesungen: unverändert; Kislik-Probe 48 Seiten: 0 → 23 Bretter (19 sicher).
- **Brett im grauen Passepartout** (0.876.3, Prod #1292 Polgar „Amazing Artist – Dangerous Tactician“: Text-PDF ohne
  Schachfont, hellblaue JPEG-Bretter in einem breiten grauen Rand mit a–h/1–8; 1 statt ~150 Bretter): der Rand hat den
  Grauwert der dunklen Felder (~0,68), gehört zur selben dunklen Komponente und ist weder Rahmenlinie noch weiß — `Peel`
  lässt ihn stehen, das Raster lag quer über Rand und Koordinaten (`GridScore` −58, helle und dunkle Felder gleich).
  Scheitert `GridScore` (auch nach dem Hineinnehmen), nimmt `EbookBoardImage.LightExtent` das Rechteck bis an die hellen
  Felder: längster Lauf von Zeilen/Spalten mit ≥ 5 % hellen Pixeln (> 235/255, `LightLineShare`), Lücken bis ½ Feld
  (Gitterlinien, Figurenreihen) überbrückt — die Eckfelder a8/h1 sind immer hell, der Rand hat keine. Nur wenn das um
  ≥ 5 % schrumpft (sonst nur Rahmenlinien) und ≥ 52 erreicht, gilt das neue Rechteck (`SquareUp` ergänzt zum Quadrat).
  Die Zugrecht-Marke (△/▼ rechts neben der Unterkante) wird dann am äußeren Rechteck gesucht. Bretter, die vorher schon
  gefunden wurden, ändern sich nicht (Vergleich alt/neu je 70 Seiten Stean, Kislik, Yusupov, Beim, Flear: identisch);
  das Netz liest die hellblauen Bretter ohne Nachtraining (Kontrast 0,95/0,66).
  Gemessen Polgar: 1 → 155 Bretter (153 plausibel; jedes Brettbild des Buchs, auch Doppelbilder), Zugrecht 90 w / 55 b /
  10 offen; Stichprobe 6 Stellungen + Zugrecht richtig.
- **Hintergrund je Brett** (Median der eigenen hellen/dunklen Felder), nicht je Buch: die Schraffur liegt in jedem Scan anders.
- **Zwei Scan-Modelle**: `ebook-board-model-scan.bin` (`EbookBoardClassifier.Scan`, Font-Diagramme „gescannt“: weichgezeichnet,
  verrauscht, meist binarisiert — Gambit/Batsford-Figuren, Beim 95 % plausibel) und `ebook-board-model-scan2.bin` (`ScanAlt`,
  zusätzlich synthetische Bretter aus den App-Figurensätzen, doppelt fein gerendert und wie die Pipeline verkleinert — besser
  bei fremden dünnen Figuren, Buckley 10 → 28 %, sonst schlechter). Je Buch gewinnt das Modell mit mehr plausiblen Brettern,
  ein Brett, das es nicht lesen kann, nimmt das andere (`EbookScanDiagramExtractor.Choose`). Training außerhalb des Repos
  (`~/claude/ebook-board-training`).
- **Zugrecht aus dem Zeichen neben dem Brett** (Scan-PDF und EPUB-Bilder): je Brett wird nur gelesen, WAS da steht, gedeutet
  wird es für das ganze Buch. Bis 1.200.1 galt je Brett „Innenraum = B = Black“; spanische Bücher drucken aber B/N
  (Blancas/Negras) — 16 Bücher mit rund 3 600 und 19 weitere mit rund 3 400 falschen Zugrechten (Befund 23.12.2026,
  `/srv/media/claude-sessions/ebook-partien-opus/zugrecht-marken-23-12/ERGEBNIS.md`). Bestehende Bücher werden dafür nicht neu eingelesen.
  1. **Lesen** (`EbookSideMarkReader`, 300 dpi): links, rechts (30 % der Brettbreite) und über dem Brett; Striche bis 1/150 der
     Brettbreite auseinander sind ein Zeichen (dünne Kursive zerfällt sonst). Weg fallen Koordinaten (vier Zeichen im
     Abstand ganzer Felder), alles mit Nachbarzeichen in derselben Zeile (Fließtext, mehrstellige Nummern) und am Rand
     Abgeschnittenes. Ergebnis `SideMark`: Lage, Höhe, Seitenverhältnis, Innenräume, Form (hohl/voll/andere), Schwärzungsbild.
  2. **Deuten** (`EbookSideMarks.Decide`): es zählen nur Stellen, die sich über das Buch wiederholen, und nur ab 6 Brettern
     und 10 % des Buchs. Symbole zuerst: hohl = Weiß, voll = Schwarz; immer dieselbe Farbe, aber mal oben, mal unten → oben =
     Schwarz (4655, 4656). Buchstaben werden nach Aussehen gruppiert, es müssen zwei Formen überwiegen (Diagrammnummern
     haben viele). Ohne Innenraum gegen Innenraum: läuft das Zeichen nach unten zu (Fuß/Kopf ≤ 0,72, ab
     Breite/Höhe 1,35 ≤ 0,78) = W/B in jeder Sprache (im Russischen, solange schmal, nur kursiv — ein kursives Ч sieht sonst gleich aus); sonst (N, C ab 0,79, schmaler als 1,35) = B/N, B/C, Б/Ч in es, fr, it, pl,
     cs, ru. Die Breite allein trennt nicht: fettes und kursives N reicht bis 1,33, das Schreibmaschinen-W in 3744 misst 1,03.
     Alles dazwischen bleibt ohne Beleg unbekannt (in en, de, nl zählt ab 1,1 als W). Ohne Innenraum beide = W/S bzw. W/Z in de, nl (die breitere ist Weiß).
  3. **Gegenprobe** (`EbookSideVotes`): Bildunterschrift oder der erste nummerierte Zug höchstens 200 Zeichen nach dem Brett,
     mit den Figurenbuchstaben der Buchsprache und nur, wenn er spielbar ist. Ab 10 Belegen und 75 % — für beide Zeichen — entscheiden
     die Belege allein und drehen auch das ganze Buch um. Sonst gilt die bekannte Bedeutung, außer ab 20 Belegen widersprechen
     mehr als 60 %: dann bleibt die Seite unbekannt, ebenso bei nur EINER Form ohne Beleg (5000: ● = Schwarz; ein Brett ohne
     Zeichen heißt nie „Weiß“). Begründung je Buch im Log („Zugrecht neben dem Brett: …“).
  4. **Sprache**: `Ebook.Language`, beim ersten Einlesen meist leer → aus dem Text bestimmt (`EbookLanguageDetector`); externe
     Worker bekommen sie als `language` im Auftrag (`--language`).

  Gemessen 24.12.2026 an 35 Büchern mit von Hand bzw. maschinell geprüfter Marke: 11 283 richtig, 18 falsch, 2 044 offen
  (Buchsprache bekannt); ohne vorgegebene Sprache 10 392 / 16 / 2 937 — drei spanische Scans ohne Textebene bleiben dann offen.

  Die Marke geht der Unterschrift am einzelnen Brett vor. Ohne beides Weiß, `SideKnown=false`. Hat das PDF eine OCR-Textebene, sucht `EbookSolutionFinder` dort Lösungen; sonst übernimmt Stockfish.
- Ablage wie Font-Diagramme (Seite, Lage als Seitenanteil → Zonen im PDF-Leser), `FontFamily = scan`. Migration
  `EbookScanDiagrams` setzt PDF-Bücher von `Unsupported` zurück auf Pending.
- **Detektor-Paket 0.947.0** (Diagnose 10.11.2026, `/srv/media/claude-sessions/ebook-review/detektor/DIAGNOSE.md`; Messinstrument
  `det.py` = Python-Nachbau, auf 94 Seiten exakt die Prod-Boxen): gefundene Bretter gingen an drei Stellen verloren.
  1. **Kontrastsperre** `EbookBoardImage.MinParityContrast` 0,08 → **0,03** (mittlere Helligkeit heller − dunkler Felder, sonst
     `GridScore` −100): blass gedruckte Bretter (4037, 4007, 3044; 0,013–0,07) passten ins Muster, fielen aber an der Sperre.
     0,02 ebenfalls fehltrefferfrei, 0,01 lässt den ersten Textschnipsel durch. `GridFit` (Quadrat ergänzen, Entdoppelung) behält
     `FitParityContrast` 0,08 — mit 0,03 auch dort verrutscht das Rechteck blasser Bretter (192 statt 203 plausible Lesungen).
  2. **Lokale Ausleuchtung** (`EbookScanDiagramExtractor.FlattenIllumination`, am Ende von `NormalizePaper`): Papierhelligkeit
     je Ort = Maximum über 31 px der ¼-Seite (≈ 1 cm), Gauß σ 8, Seite dadurch teilen, Untergrenze 0,3. Bundschatten (2293:
     Papier 0,78–0,82 < 210/255) verschmolz sonst mit dem Brett zu einer nie quadratischen Fläche.
  3. **Unplausible Scan-Bretter bleiben** immer als `unread` (vorher nur im Ergänzen-Modus; EPUB-Bilder unverändert nur dort):
     Box sauber gefunden, nur das Netz kennt den Figurensatz nicht (5545 Chess Review: Könige vertauscht) → Opus-Nachlese.
  Messung (48 Stichprobenseiten, 61 verpasste Diagramme): **56/61** bekommen eine Box (17 sofort mit gültiger FEN, 39 `unread`),
  **0** Fehltreffer auf 241 Kontroll-/Textseiten, **0** Prod-Boxen verloren; die 5 übrigen haben Kontrast < 0,03.
- Parität C# = Python-Referenz (Beim, 157/157 Stellungen). Laufzeit ~0,5 s je Seite. Gemessen: Beim 162, Hansen 46, Buckley 31
  Diagramme (Buckley: fremder Figurensatz, viele Bretter unlesbar — offen).

## Nachgetragene Diagramme schützen (0.782.0)

Scheitert die Erkennung (Pongó „Tactical Targets 1“: 118 von 978), werden die Stellungen außerhalb der App gelesen (Opus-Vision,
`FontFamily = opus`, `Label` = Aufgabennummer) und per SQL eingespielt. `Ebook.DiagramsCurated = true` markiert solche Bücher:
`RescanDiagramsAsync` lässt sie aus, und der `EbookDiagramWorker` setzt ein trotzdem vorgemerktes Buch (Recheck-Migration,
DJVU-Umwandlung) nur zurück auf Done und lässt die Diagramme stehen. Die Migration `EbookDiagramsCurated` markiert alle
Bücher mit `opus`-Diagrammen. Einspielen: alte Zeilen löschen, neue einfügen, `DiagramState=1`, `DiagramCount`,
`SolutionCheckState=0` (Stockfish prüft neu), `DiagramsCurated=1`.

## Bildzuordnung berichtigen (`diagrams/image-refs`)

`relink-epub` füllt nur leere Felder; ein falsch zugeordnetes EPUB-Bild ließ sich bisher nicht ändern. `POST
/api/admin/ebooks/diagrams/image-refs` setzt `ImageRef` und `EpubChapter` gezielt.
- **Je Eintrag:** `oldImageRef` (`null` = leer) muss dem gespeicherten Wert entsprechen, sonst `conflict` — auch beim zweiten Senden
  derselben Datei. `imageRef: null` leert beide Felder. `invalid`: Bild kommt im Spine-Kapitel `epubChapter` nicht vor
  (`EbookEpubContent.Read`), Pfad über 300 Zeichen, kein echtes EPUB am Buch, doppelte Id, Diagramm stammt selbst aus dem EPUB (`W = 0`).
- **Je Buch alles oder nichts**, geprüft am Endzustand: zeigte ein Bild danach auf zwei Diagramme, wird vom Buch nichts geschrieben.
  Vertauschungen gehören deshalb in EINEN Aufruf. Betroffene Bücher stehen in `blockedBooks`, ihre übrigen Einträge behalten `ok`,
  aber `saved: false`. Andere Bücher desselben Aufrufs werden geschrieben. `notfound` sperrt kein Buch.
- **Geschrieben** werden nur `ImageRef`, `EpubChapter` und `Ebook.UpdatedAt`, auch bei kuratierten Büchern und von Hand korrigierten
  Diagrammen. Stellung, Lösung, Partie und Prüfstand bleiben, das Buch wird nicht eingereiht.
- **Zurücknehmen:** die alten Werte stehen in der Antwort und als JSON in der Log-Zeile „Bildzuordnungen geändert“ (100 je Zeile).
- **Nebenwirkung:** `ImageRef` gehört zum Fingerabdruck der Partie-Erkennung, sie läuft beim nächsten Öffnen des Buchs erneut.

## Diagramme ergänzen statt ersetzen (0.811.0)

`POST /api/admin/ebooks/{id}/diagrams/supplement` setzt `Ebook.DiagramSupplement = true` und `DiagramState = Pending`. Der
`EbookDiagramWorker` erkennt das Buch dann neu — **auch wenn `DiagramsCurated`** —, ersetzt aber nichts: `EbookDiagramMerge`
lässt alle vorhandenen Diagramme unverändert (FEN, Familie, Lösungen, Ids) und fügt neue nur an freien Stellen hinzu
(EPUB: gleicher `ImageRef` = vorhanden; PDF/Scan: gleiche Seite und IoU > 0,4 oder Mittelpunkt in der Box). Danach
`DiagramSupplement = false`, `Done`, `DiagramCount` neu, Stockfish-Prüfung nur, wenn lesbare Diagramme dazukamen (sie prüft
nur die neuen, ungeprüften — 0.811.1); Kurs-Verweise werden nur dann neu gesucht. Scheitert die Erkennung (Datei fehlt,
Fehler), bleibt ein Buch mit Diagrammen `Done`. `DiagramsCurated` bleibt, wie es war.

- **Ungelesene Bretter** (`FontFamily = "unread"`, `Confidence = 0`): im Ergänzen-Modus (Scan-Bretter seit 0.947.0 immer) werden Brettbilder/Scan-Bretter mit
  unplausibler Lesung (`EbookBoardImage.GridToBoard` = null: nicht genau ein K/k, Bauern auf Reihe 1/8, Material) nicht mehr
  verworfen, sondern mit der rohen Lesung (`GridToPlacement`, immer syntaktisch gültig, Zugrecht w, ohne Lösungssuche)
  angelegt. Für Nutzer UNSICHTBAR über `EbookDiagramVisibility.Readable()`: Leser-Liste, „Diagramm falsch“, Kurs-Verknüpfung
  (Link + Relink), Kurs aus Buch, Stockfish-Prüfung, Fließtext-EPUB, `DiagramCount` (Katalog, Filter „mit Diagrammen“,
  Fertig-Meldung). Werkzeuge (SQL/Opus) sehen sie; wer ein `unread` per „Stellung korrigieren“ (Diagramm-Id) korrigiert,
  macht es zu `hand` und damit sichtbar — sonst die Familie beim Nachtragen ändern (z. B. `opus`).
- **Reihenfolge EPUB**: EPUB-Diagramme bekommen `Y = Blockreihenfolge × 10` im Kapitel (vorher 0 → Reihenfolge im Kapitel
  zufällig); `W` bleibt 0. Im Ergänzen-Modus wird vorhandenen EPUB-Diagrammen mit `Y = 0` die Höhe über den `ImageRef` nachgetragen.
- Das 8-MB-Limit der EPUB-Erkennung gilt je BILD im EPUB (`MaxImageBytes`), nicht für die ganze Datei.

## Neu erkennen: was bleibt, was ersetzt wird

Eine neue Erkennung (ohne „ergänzen“, nicht kuratiert) wird mit den vorhandenen Diagrammen abgeglichen (`EbookDiagramReplace`),
weil an der Diagramm-Id Kalkulationen (Fremdschlüssel löscht mit), Partie, Kurs-Verweise, Meldungen und Korrekturen hängen:

- **Gleiche Stelle** (Lage auf der Seite bzw. EPUB-Bild; sonst gleiche Aufstellung auf der Seite) **und gleiche Aufstellung**:
  dieselbe Zeile mit neuer Lage/Schrift/Buchlösung. Bekanntes Zugrecht, Lösung und Bildzuordnung bleiben, wenn die neue
  Erkennung nichts dazu hat.
- **Gleiche Stelle, andere Lesung**: die neue ersetzt das Diagramm — außer es ist festgehalten (per Editor/Auftrag berichtigt,
  `hand`/`opus`, `SolutionFixed`, Partie von außen) oder jemand hat daran eine Kalkulation. Dann bleibt das alte unverändert.
- **Nicht wiedergefunden**: entfällt, außer es ist festgehalten, trägt eine Kalkulation oder seine Seite bzw. sein EPUB-Bild war nicht
  lesbar (fehlt im Archiv, defekt, zu groß).
- **Während des Laufs geändert**: ist das Buch beim Speichern kuratiert, bleibt es, wie es ist; ist inzwischen „ergänzen“ gesetzt,
  wird nur ergänzt.

**Gescheiterte Läufe** ändern keine Diagramme: Datei fehlt, Fehler beim Lesen, `pdftoppm` fehlt/Zeitgrenze, ein ganzer
Seitenstapel oder mehr als 10 % (mindestens 3) der Seiten ohne Bild, EPUB neben dem PDF nicht lesbar oder Speicher bzw. Laufwerk beim
Lesen weg, auch bei EPUB-Bildern (die beiden letzten nur, wenn es schon Diagramme gibt oder der Lauf keine fand). Das Buch bleibt `Pending` und wartet unter der Leihe `retry` (10 min, dann 2 h; Zähler in
`<Upload-Wurzel>/diagram-failures/`); nach drei Läufen ist es `Done` (mit den vorhandenen Diagrammen) bzw. `Failed`. Der Grund
steht als Warnung im Log. „Ergänzen“ hebt die Wartezeit auf. Bis ein neuer Lauf gelungen ist, zeigen Liste und Leser die
vorhandenen Diagramme (`diagramState: done`, `processing: true`).

## Einzelne Diagramme anlegen (`{id}/diagrams`)

Für Diagramme, die die Erkennung übersehen hat und die außerhalb gelesen wurden. `supplement` hilft da nicht: es lässt dieselbe
Erkennung noch einmal laufen und nimmt keine Stellungen von außen an; der externe Worker darf `hand`/`opus` nicht liefern. Gespeichert
wird aber über denselben Weg (`EbookDiagramResults` im Ergänzen-Modus): vorhandene Diagramme bleiben unverändert, `DiagramCount`,
Stockfish-Prüfung der neuen, Kurs-Verweise und ein vorhandener Fließtext-EPUB werden nachgezogen (der Neubau dauert 10–20 s im Aufruf).
- **Alles oder nichts:** ein einziges `conflict` oder `invalid` → `added: 0`. Angelegt wird in Lesereihenfolge (Seite, Y, X).
- **Dublettenschutz** wie beim Ergänzen (`EbookDiagramMerge.SamePlace`: gleiche Seite, IoU > 0,4 oder Mittelpunkt in der Box; oder
  gleiches EPUB-Bild): gleiche Aufstellung und gleiches Zugrecht → `unchanged` (sperrt nicht, zweites Senden legt nichts doppelt an).
  Übernommen wird dabei NICHTS: `differs` nennt mitgeschickte Angaben, die beim vorhandenen anders sind (`solution` = Zugfolge, `game`,
  `label`, `sideKnown`), sonst `null`; Weggelassenes zählt nicht, Bildunterschrift und EPUB-Bild werden nicht verglichen;
  andere Stellung → `conflict` mit der Id des vorhandenen; ungelesenes Diagramm (`unread`) → `conflict`, dort `diagrams/positions` bzw.
  den Editor nehmen. Zwei Einträge an derselben Stelle → `invalid`.
- **Prüfung:** Seite im Buch, Box innerhalb 0–1, FEN wie beim Korrigieren (je genau ein König), `imageRef`/`epubChapter` wie bei
  „Bildzuordnung berichtigen“, `solution` wie „Gedruckte Lösungen setzen“ (ganze Linie spielbar, danach `SolutionFixed`).
- **Partie:** `gameKey` + `gamePly` hängen das Diagramm an eine GESPEICHERTE Partie des Buchs (angelegt wird keine). Der Schlüssel des
  Imports steht nicht in der DB: mit `games` (die Liste aus dem Import, `PUT {id}/games`) entscheiden Züge + Ausgangsstellung, ohne
  sie die Stellung nach dem Halbzug — passen mehrere Partien, ist der Eintrag `invalid`. Die Stellung muss in beiden Fällen stimmen.
- **Ergebnis im Buch:** `FontFamily = hand`, `DiagramsCurated = true` (sonst nähme die nächste Neuerkennung sie wieder weg).
- Andere Felder der Liste (`bezeichnung`, `beleg`) werden überlesen, nicht gespeichert.

## Externe Diagramm-Worker + Vorrang (0.870.0)

Die Erkennung läuft sonst nur im API-Container (~40 Bücher/h, Server ohnehin ausgelastet). Ein **externer Diagramm-Worker**
(Patriks Laptop, `~/claude/ebook-board-training/worker/worker.py`) nimmt ihm Bücher ab: er leiht ein wartendes Buch, lädt
die Dateien, erkennt mit **`tools/DiagramCli`** (`rookhub-diagrams`, derselbe Erkennungscode: `EbookDiagramRecognizer`) und
schickt das Ergebnis. Gespeichert wird über **`EbookDiagramResults`** — denselben Weg wie beim eigenen `EbookDiagramWorker`
(ersetzen bzw. Ergänzen-Modus mit `EbookDiagramMerge`, `DiagramCount`, `Done`/`Unsupported`, Stockfish-Prüfung einreihen,
Kurs-Verweise, Fließtext-EPUB, Fertig-Meldung).

**Leihe** (`EbookDiagramLease`, Spalten `DiagramLeaseId/Owner/Until`): das Buch bleibt `Pending`; wer es rechnet, hat eine
Leihe — der eigene Worker (`server`, 12 h, nach einem Neustart zurückgegeben), ein externer (`pat:<Token-Id>`, 30 min,
per Lebenszeichen verlängert). Übernommen wird atomar (`UPDATE … WHERE Pending AND Leihe frei`); der eigene Worker überspringt
Bücher unter fremder Leihe. Läuft eine Leihe ab, ist das Buch von selbst frei; ein spätes Ergebnis wird abgelehnt (409/404).

**Vorrang**: `POST /api/admin/ebooks/{id}/diagrams/supplement` setzt zusätzlich `DiagramPriority` — das Buch steht in
`QueueOrder` vor allen anderen (auch vor Uploads), für den eigenen wie für externe Worker. Jeder Abschluss löscht Leihe,
`DiagramPriority` und `DiagramExternalFailed`.

Endpunkte (`DiagramWorkerController`, `ebooks.manage` + API-Token mit Scope **`diagrams`**; der Scope-Zaun lässt so einen
Token NUR auf `/api/diagram-worker`; ein Admin-Browser-Login kommt zum Ausprobieren auch durch):

| Methode | Pfad | Zweck |
|---|---|---|
| POST | `/api/diagram-worker/claim` | `{ worker?, cliVersion? }` → 200 Auftrag `{ jobId, ebookId, title, supplement, language?, pageCount, leaseUntil, heartbeatSeconds, files: [{ fileId, role, format, sizeBytes, url }] }`, 204 = nichts zu tun |
| GET | `/api/diagram-worker/jobs/{jobId}/files/{fileId}` | Datei des Auftrags (Range erlaubt), nur solange die Leihe gilt |
| POST | `/api/diagram-worker/jobs/{jobId}/heartbeat` | Leihe +30 min → `{ leaseUntil }`; 409 = Leihe weg (abbrechen) |
| POST | `/api/diagram-worker/jobs/{jobId}/release` | `{ error? }` → 204. Mit `error`: `DiagramExternalFailed`, externe Worker nehmen es nicht wieder, der Server erkennt es selbst |
| POST | `/api/diagram-worker/jobs/{jobId}/result` | `DiagramWorkerResultDto` (genau die Ausgabe von `rookhub-diagrams`) → `{ ebookId, state, diagramCount }`; 400 ungültig, 409/404 Leihe weg |

- **Was externe Worker bekommen**: `Pending`, Leihe frei, nicht `DiagramExternalFailed`, nicht „kuratiert ohne Ergänzen“
  (macht der Server ohne Erkennung), mit PDF (auch umgewandeltem DJVU) oder echtem EPUB. Reine DJVU ohne PDF-Fassung bleiben
  dem Server (er setzt sie auf `Unsupported`, nach der Umwandlung werden sie wieder `Pending`). Rollen der Dateien wie im
  Worker (`EbookDiagramRecognizer.Choose`): `primary` (Original-PDF vor abgeleitetem PDF vor EPUB), `reading` (leichte
  Lesefassung zum Rendern von Scans), `epub` (echtes EPUB zum Verknüpfen / bevorzugt bei Scan-PDF).
- **Prüfung des Ergebnisses** (`EbookDiagramWorkerService.Validate`): `ebookId` = Buch der Leihe, ≤ 50 000 Diagramme, Rumpf
  ≤ 128 MB, Längen wie die Spalten, Lage endlich und ≥ 0 (PDF: Seitenanteil ≤ 1; EPUB-Bild: `Y` = Reihenfolge), Familie aus
  `ChessDiagramFonts` + `scan`/`cnn`/`image`/`image-cnn`/`unread` (nie `opus`/`hand`), `SolutionSource` nur `book`, FEN
  syntaktisch gültig; lesbare Diagramme zusätzlich höchstens ein König und 16 Steine je Farbe (Illustrationen ohne König
  bleiben erlaubt). Ein Fehler lehnt das ganze Ergebnis ab — der Worker gibt das Buch dann mit `error` zurück.
- **Teilergebnisse**: `unreadPages` = Seiten, `unreadImages` = EPUB-Bilder, die sich nicht lesen ließen (ihre vorhandenen Diagramme
  bleiben), `incomplete` =
  Grund, warum eine Quelle fehlt (ersetzt keine vorhandenen Diagramme, siehe „Neu erkennen“). Programme, die `unreadPages` noch
  nicht schicken, bekommen 400, wenn das Buch ≥ 10 Diagramme hat und das Ergebnis weniger als halb so viele. Fehlt eine der Listen, gelten
  Seiten bzw. Bilder ohne einen einzigen Fund als ungelesen: ihre vorhandenen Diagramme bleiben.
- **Token anlegen**: Profil → API-Tokens → Bereich „Diagramm-Worker“ (nur sichtbar und erlaubt mit `ebooks.manage`;
  `POST /api/profile/tokens { name, scope: "diagrams" }` ohne das Recht → 403). Ein Token = ein Worker (Leihe je Token).
- **nginx**: eigene Location `/api/diagram-worker` (130 MB Rumpf, ungepuffert, 1 h) — die generische `/api/`-Regel deckelt
  auf 15 MB (`DeploymentConfigTests`). Vor dem Stack steht NPM: dessen Rumpf-Grenze muss das ebenfalls erlauben.

**`tools/DiagramCli`** (`rookhub-diagrams`, verweist auf das API-Projekt, Modelle eingebettet):

```
rookhub-diagrams --ebook-id 123 --primary buch.pdf [--reading lesefassung.pdf] [--epub buch.epub] [--format pdf|epub]
                 [--language es] [--supplement] [--threads N] [--poppler <bin-Ordner>] [--out ergebnis.json] [--verbose]
rookhub-diagrams --version
```

`--threads` = parallele Seitenstapel beim Scan (`EbookOptions.ScanParallelism`); das Faltungsnetz rechnet je Stapel einfädig
(`EbookBoardCnn.IntraOpThreads = 1`, Server bleibt bei 2). Scans brauchen `pdftoppm` + `pdfinfo` (Poppler) im PATH; fehlen
sie, bricht das Programm mit Rückgabe 3 ab (sonst liefe ein Scan still mit 0 Diagrammen durch). Rückgaben: 0 fertig, 1
Erkennung gescheitert, 2 Aufruf falsch, 3 Poppler fehlt, 4 Datei fehlt. Protokoll auf stderr.

Windows-Build (auf dem Server, ~210 MB entpackt):

```bash
export PATH="$HOME/.dotnet:$PATH"
V=<APP_VERSION>; OUT=/srv/media/claude-sessions/diagram-worker/publish-$V
dotnet publish tools/DiagramCli -c Release -r win-x64 --self-contained -p:Version=$V -o $OUT
(cd $OUT && zip -qr /srv/media/sftp/kahalm2/ebook-board-cells/_tools/rookhub-diagrams-$V-win-x64.zip .)
echo $V > /srv/media/sftp/kahalm2/ebook-board-cells/_tools/rookhub-diagrams.version
```

Der Laptop-Worker liest `_tools/rookhub-diagrams.version` über WebDAV und lädt das Zip bei neuer Version
(Anleitung: `~/claude/ebook-board-training/worker/README.md`). Eine neue Erkennung im Server sollte immer mit einem neuen
Build auf den Laptop — sonst rechnen beide verschieden.

**Als Container (0.873.0)**: `tools/DiagramWorker` — dasselbe `rookhub-diagrams` im Image (`ghcr.io/kahalm/rookhub-diagram-worker`,
amd64 + arm64, Workflow `diagram-worker.yml` bei jedem Release-Tag) plus ein schlanker Python-Worker nur für die
Diagramm-Erkennung (`worker.py`, Test `scripts/tests/test_diagram_worker.py`). Gedacht für den DGX Spark und andere
Linux-Rechner; Einrichten: `tools/DiagramWorker/README.md`. Die Laptop-Fassung (Windows, mit Brett-Aufträgen) bleibt.

## Brett-Ausschneide-Aufträge (0.874.0)

Die Opus-Lese-Schleife (`ebook-board-training/fs`) braucht je Buch ausgeschnittene Bretter (`cells.npz`, `crops/`). Statt
über Dateien im WebDAV-Bereich laufen die Aufträge jetzt (zusätzlich, WebDAV bleibt bis zur Umstellung von `remote.py`)
über RookHub: Tabelle **`BoardCutJobs`** (`BoardCutJobService`), Leihe wie bei den Diagramm-Workern (30 min, Lebenszeichen).
Der Container-Worker (`tools/DiagramWorker`, gleicher Token mit Scope `diagrams`) nimmt Brett-Aufträge VOR der
Diagramm-Erkennung; das Ausschneiden ist wörtlich der Laptop-Code (`boardcut/`, geprüft bytegleich an #3615).

| Methode | Pfad | Zweck |
|---|---|---|
| POST | `/api/admin/board-jobs` | Admin: `{ ebookId, fileId?, payload }` (payload = bisheriges Auftrags-JSON mit `pages`) → Auftrag; ein wartender älterer für dasselbe Buch wird `Cancelled` |
| GET | `/api/admin/board-jobs?state=Pending` · `/api/admin/board-jobs/{jobId}` | Stand (`Pending`/`Done`/`Failed`/`Cancelled`, Worker, Fehler) |
| POST | `/api/admin/board-jobs/{jobId}/cancel` | wartenden Auftrag zurückziehen |
| POST | `/api/board-worker/claim` | Worker: `{ worker? }` → `{ jobId, ebookId, title, payload, file: { url, … }, leaseUntil, heartbeatSeconds }`, 204 = nichts |
| GET | `/api/board-worker/jobs/{jobId}/file` | das PDF (Original vor abgeleitetem, wie `prep.book_file`) |
| POST | `/api/board-worker/jobs/{jobId}/heartbeat` · `…/release` | Leihe verlängern · zurückgeben (`{ error }` = fehlgeschlagen). Ohne Fehler wieder frei — aber höchstens `BoardCutJobService.MaxAttempts` (3) Leihen ohne Ergebnis, die nächste markiert den Auftrag `Failed` („Gave up after 3 attempts …“; zählt auch abgelaufene Leihen nach einem Absturz des Workers, G2-002). Der Container-Worker gibt nur Netzfehler und 5xx/429 beim Hochladen ohne Text zurück, jeden anderen Fehler mit Text |
| POST | `/api/board-worker/jobs/{jobId}/result` | multipart `cells` (npz), `prep` (JSON), `crops` (ZIP nur `<Diagramm-Id>.png`); bis 1 GB (`BoardWorkerController.MaxResultBytes`, nginx `location ^~ /api/board-worker` 1100M, ungepuffert) |

Ablage: **`<Ebooks:Root>/board-cells/<EbookId>/`** (Prod-Host `/srv/media/rookhub-ebooks/prod/board-cells/<EbookId>`),
dieselben Dateien wie bisher unter `ebook-board-cells/b<id>`. Überschrieben wird, gelöscht nie („Bretter nie löschen“);
`prep.json` kommt zuletzt (sein Dasein heißt „fertig“), jede Datei erst als `.part`. Der Admin-Teil ist für den Worker-Token
gesperrt (Scope-Zaun).

## Brett-Modi im Leser (0.777.0)

Die Brett-Leiste ist eine eigene Komponente (`features/ebooks/ebook-board.component.*`, `app-ebook-board`, Eingabe das
gewählte Diagramm). Modi: **Ansehen**; **Ziehen** (Figuren frei, Liste mit Zurücknehmen); **Kalkulieren** (Variantenbaum wie
der Kalkulations-Modus der Kurse — `calc-tree.util` + `app-calc-lines`, je Diagramm in `localStorage` `rh.ebooks.calc.…`,
eine Linie öffnet `/analysis?fen=&moves=`; wurde die Stellung berichtigt, stehen die Varianten zur früheren nur zum Ansehen darunter); **Lösen** — Art „Einfach“ (Brett des Puzzle-Lösers) oder „Training“ (Buchstellung bleibt stehen,
Züge auf dem Viz-Brett); beide verhalten sich wie der Puzzle-Löser (Abschnitt „Lösen wie im Puzzle-Löser“, 1.011.0), Quelle „gespeichert“ (Buch- bzw. Engine-Linie der
Prüfung) oder „Stockfish jetzt“ (im Browser gerechnet, siehe unten; ohne gespeicherte Lösung
voreingestellt); **Maia** (man spielt die Seite am Zug, Maia antwortet über `MaiaEngineService.chooseMove` in wählbarer
Stärke; Modell wird erst auf Knopfdruck geladen, ~46 MB). Engine-Knopf: `LiveEngineSession` + `app-live-engine-panel`
rechnet jede Brettstellung, in jedem Modus. Der Modus bleibt beim Blättern zu anderen Diagrammen.

**„Stockfish jetzt“** (1.122.0, `ebook-engine-line.ts`):
- **Quelle beim Blättern:** Ohne gespeicherte Lösung gilt Stockfish nur für dieses Diagramm, das nächste mit Lösung steht wieder
  auf „gespeichert“. Eine Wahl im Menü bleibt, bis man sie ändert. Kommt die Lösung des offenen Diagramms nach oder ändert
  sie sich, beginnt das Lösen mit ihr neu; wer gegen Stockfish schon gezogen hat, spielt den Versuch zu Ende (außer der
  vorgespielte Gegnerzug ist jetzt ein anderer).
- **Linienende:** wie im Server (`EbookEngineLineEnd`), Spiegel `ebook-engine-line-end.ts`. Gemeinsame Testfälle für beide Seiten:
  `ebook-engine-line-end.cases.json`. Höchstens 7 Halbzüge; setzt der Löser matt,
  geht die Linie seit 1.130.2 bis zum Matt (der Server speichert Matt-Linien bis 15 Halbzüge). Verliert die Suche das Matt
  unterwegs oder fällt sie aus, bleiben die ersten 7.
  Scheitert die Eindeutigkeitsprüfung, bleibt die volle Linie.
- **Rechnen:** Tiefe 16 je Halbzug; ab dem zweiten Löserzug EINE Suche mit zwei Linien (`StockfishService.getTopMoves`, höchstens
  1,5 s) für Zug und Eindeutigkeit, einzig legale Züge ohne Suche, Schluss, sobald das Ende feststeht.
  Gemessen 08.12. an 31 Stellungen aus Buch 32 gegen die festen 7 Halbzüge (Server unter Last, kein Handy/Boox): Chromium 151 im
  Mittel 3,3 s wie vorher (Median +0,1 s, schlechtester Fall +2,7 s), Chromium 111 4,1 statt 4,3 s (Median +0,3 s, schlechtester
  +4,9 s). Längen 8× 1, 12× 3, 10× 5, 1× 7. Weil jede Antwort neu gerechnet wird, kann die Linie von der Server-Linie abweichen:
  Problem 1 endete hier nach 2.Tb6 Ld4 3.Txb7+ (einziger guter Zug), im Server nach 2.Tb6 (dort 2…Lc1).
- **Abbruch:** Diagrammwechsel, Wechsel auf „gespeichert“ und Schließen stoppen die Suche (`AbortSignal`); vorher blieb das
  nächste Diagramm ohne Lösung stehen, wenn man während der Rechnung weiterblätterte.

## Partiensammlungen: Modus „Partie“ (0.831.0)

Für Bücher, deren Diagramme aus Partien stammen (Partiensammlungen, Turnier- und Wettkampfbücher, Engine-Partiensammlungen
wie die „Chess Notes“), zeigt das Brett die GANZE Partie ab der Diagrammstellung statt einer Aufgabe. Daten: Tabelle
`EbookGames` (je Buch, Kopf + Hauptlinie als SAN in `Moves`, Herkunft `Source` z. B. `prep:<PrepGameId>`/`pgn`) und je
Diagramm `EbookDiagrams.GameId` + `GamePly` (Halbzüge bis zur Diagrammstellung; FK `SetNull`, mehrere Diagramme teilen
sich eine Partie). Gelöscht wird mit dem Buch.

- `GET /api/ebooks/{id}/diagrams/{diagramId}/game` (ohne Anmeldung wie die Diagrammliste) → `{ id, white, black, event,
  date, result, moves[], ply, startFen }`; ohne Partie 404. Die Diagrammliste trägt `hasGame`. `startFen` (1.112.0,
  Spalte `EbookGames.StartFen`, varchar 100) = Ausgangsstellung eines Fragments ab Zug N, sonst `null` (Grundstellung);
  `moves` und `ply` zählen dann ab dieser Stellung.
- `PUT /api/admin/ebooks/{id}/games` (`ebooks.manage`) `{ replace, games: [{ key, white, black, event, date, result, moves,
  source, startFen }], links: [{ diagramId, gameKey, ply }] }` → `{ games, linked, skipped }`. Eine Verknüpfung zählt nur bei
  buch-eigenem Diagramm, mitgelieferter Partie und Halbzug innerhalb der Partie; unbenutzte Partien werden nicht
  gespeichert; `replace` entfernt vorher alle Partien des Buchs. Die Zuordnung selbst entsteht außerhalb (Diagramm-FENs
  gegen `PrepGames` der Hauptspieler bzw. die PGN des Buchs nachspielen).
- Brett-Modus `game` („Partie“, auch als `DefaultBoardMode` des Buchs wählbar): der Knopf erscheint nur bei Diagrammen
  mit Partie oder bei Büchern auf „Partie“. Kopf (Weiß – Schwarz · Turnier · Datum · Ergebnis), Schritt-Leiste (Anfang,
  ◀, ▶, Ende, „Diagramm“), Zugliste je Vollzug (aktueller Zug getönt, Diagrammzug unterstrichen, Klick springt). Ein
  Brettzug, der dem nächsten Partiezug entspricht, geht in der Partie weiter; jeder andere beginnt eine Nebenlinie
  (Zurücknehmen, „Zurück zur Partie“). Die Engine-Leiste ist wie in allen Modi über ⋮ zuschaltbar. Eine unspielbare
  Zugfolge wird beim ersten falschen Zug abgeschnitten (`replayGame` in `ebook-board.util.ts`).
- Fragment ab Zug N (1.112.0): mit `startFen` beginnt die Partie dort; die Zugliste zählt ab der Zugnummer der FEN (mit
  Schwarz am Zug bleibt Weiß in der ersten Zeile leer, `gameRows`). „Analysieren“ öffnet im Modus „Partie“ die ganze
  Partie als PGN (`ebookGamePgn`, Router-State, steht beim gezeigten Halbzug; bei `startFen` mit `[SetUp "1"]` +
  `[FEN …]`), mit eigener Nebenlinie nur die Stellung; „Gemeinsam analysieren“ startet ab `startFen`. Unlesbare `startFen`
  → keine Züge.

## Partien aus dem Buchtext (1.110.0)

Ein Diagramm mitten in einer Partie öffnet die ganze Partie im Modus „Partie“ — ohne Zutun von außen, auch für alte
Bücher. `EbookGameText` liest Partien aus dem Fließtext (Kopf „Weiß – Schwarz“ bzw. Ergebnis, „1.“ aus der Grundstellung,
Hauptlinie = nächste Zugnummer am Zeilenanfang oder direkt an den Partiezügen, Klammern/Prosa = Anmerkungen; Figurinen,
fremde Figurenbuchstaben und einfache OCR-Fehler werden zu englischer SAN, siehe „Fassung 2“) und ordnet Diagramme zu: im Partietext der Halbzug,
an dem die Stellung (höchstens 2 Felder Abweichung) vorkommt; außerhalb nur bei genauer Stellung auf derselben oder der
Nachbarseite (nur PDF). Textquelle: das EPUB für Diagramme mit Bild darin, sonst die PDF-Textebene (`EbookGameStreams`).

- Auslöser: `GET /api/ebooks/{id}/diagrams` vergleicht den Stand in `EbookGameScans` (Fassung `EbookGameText.Version` +
  Fingerabdruck der lesbaren Diagramme: Id, Seite, Figurenstellung, Bild) und reiht das Buch bei Abweichung in die
  `EbookGameScanQueue` (im Prozess, doppelt = einmal; beim Neustart verloren, das nächste Öffnen reiht neu). Die Liste
  trägt dann `gamesPending: true`. `EbookGameScanWorker` nimmt je Sekunde EIN Buch.
- `GET /api/ebooks/{id}/game-links` (Sichtbarkeit wie das Buch) → `{ pending, diagramIds }`. Der Leser fragt alle 4 s
  (höchstens 40-mal), solange `pending`, und setzt `hasGame` an den Diagrammen; das gewählte Brett schaltet um.
- Ergebnis: `EbookGames` mit `Source` `text:epub`/`text:pdf`/`text:djvu`; ein gelungener Lauf ersetzt nur diese (die Partie eines
  von Hand angelegten Diagramms bleibt, solange sie dessen Stellung zeigt). Hat ein Buch Partien von
  außen (`prep:`, `pgn`, jede andere Quelle außer `fix:`), bleibt es unberührt (Status `manual`). Status je Buch: `linked`, `none`,
  `manual`, `no-text`, `retry-1`…`retry-3`, `error`.
- Lässt sich eine Datei nicht lesen (fehlt gerade, defekt, Werkzeug nicht da, Zeitgrenze, Speicher), bleiben die gespeicherten Partien und
  Verknüpfungen, und der Lauf steht als `retry-n` wieder an: das nächste Öffnen nach 15 min, 2 h bzw. 12 h versucht es noch
  einmal, nach vier Versuchen `error` (dann erst wieder bei neuer Fassung, geänderten Diagrammen oder von Hand). Das gilt auch, wenn der
  Text erst mitten im Buch abbricht oder ein Teil der DjVu-Seiten nicht zu lesen ist. Liegt die Lücke an der Datei selbst (zu viele kaputte
  Seiten), ersetzt der Lauf die Partien nur, wenn dabei kein Diagramm seine Partie verliert.
- **Berichtigte Text-Partien** (von Hand oder per Skript geändert): `Source` mit `fix:` davor (`fix:text:pdf`). Die Partie und die
  Verknüpfungen ihrer Diagramme bleiben bei jedem Lauf stehen, die übrigen Partien des Buchs werden weiter erkannt.
- `POST /api/admin/ebooks/{id}/games/scan?dryRun=true` (`ebooks.manage`): Lauf sofort (auch bei unverändertem Stand) →
  `{ status, diagrams, textItems, games, linked, seconds, links: [{ diagramId, page, ply, squares, white, black, event,
  plies, source }], error? }`; `dryRun=false` speichert.
- Brett: aus „Ansehen“ und „Baum“ wechselt ein Diagramm mit Partie gleich in „Partie“ (beim nächsten Diagramm ohne Partie
  zurück in den Modus davor); Aufgaben-Modi (Lösen, Kalkulieren, Ziehen, Maia) bleiben, ein Knopf „Partie durchspielen“
  bietet sie an. ← / → gehen in der Partie Halbzüge zurück/vor (Fokus im Brett-Bereich). „Partie“ braucht keine
  regelgerechte Diagrammstellung.
- Messwerkzeug an echten Büchern: `EbookGameTextRealBooksProbe` (nur mit `RH_GAMESCAN_DIR`/`RH_GAMESCAN_LIBRARY`; liest
  `d<id>.tsv`/`f<id>.tsv`, legt den gelesenen Text in `cache/` ab, schreibt `report-<id>.txt` + `summary.tsv`).

### Fassung 2 (1.111.0)

- **Figurenzeichen je Buch per Abstimmung** (`EbookGameText.Notation`): vorbelegt sind Englisch, Deutsch (S L T D) und
  Russisch (Кр Ф Л С К). Jedes andere Zeichen am Zuganfang — Französisch R/D/T/F/C, Spanisch/Italienisch R/D/T/A/C,
  Niederländisch P/L, Buchstaben einer Figurinen-Schrift ohne Zuordnung (W, J …), Figurinen als Bild im EPUB — wird in drei
  Abstimmungsrunden über die Zugregeln bestimmt: geht genau eine Figur, zählt das als Stimme; ein Zeichen braucht ≥ 3
  Stimmen und ≥ 80 % Anteil. Mehrdeutige Züge nehmen die Vorbelegung bzw. die bisher führende Stimme, sonst die einzige
  Figur, die kein anderes häufiges Zeichen trägt (zählt als Stimme), sonst vorläufig N, B, R, Q, K (ohne Stimme). Züge, die
  mit der bisherigen Figur gehen, zählen als Stimme für sie — Folgefehler kippen ein bekanntes Zeichen so nicht. Der letzte
  Durchgang läuft mit fester Zuordnung (schnell: ein bekanntes Zeichen ohne Legal-Zug-Suche).
- **Figurinen als Bild (EPUB)**: Bilder mitten im Absatz (`EpubBlock.Glued`), die ≥ 20-mal vorkommen und kein Diagramm
  sind, werden je Datei zu einem Platzhalterzeichen ab `U+E100` und an den Text davor/dahinter geklebt.
- Kyrillische Doppelgänger in Zügen („с4“, „Ь“) → lateinisch; Kurzschreibweise „cd“ (Bauer schlägt auf die Nachbarlinie) nur
  zwischen Zügen, nie vor einem Wort („de manera“); ein Zug mit überflüssiger Angabe („Nbd2“ bei einem Springer) geht über
  den einzigen passenden legalen Zug.
- **Linien**: eine Zugfolge ab „1.“ ohne Kopf (Theorieteil, Kapitelanfang) gilt als Linie ohne Namen und Ergebnis; sie
  bekommt ein Diagramm nur, wenn sie an dessen Textstelle GENAU seine Stellung erreicht (nie über die Seite). Jedes neue „1.“
  am Zeilenanfang beginnt eine neue Linie.
- Köpfe: „Name 2384“/„Name 2323“ (je Zeile mit Wertung, Turnier darunter), „white Max Euwe, black Miguel Najdorf“,
  Partienummer und eckige Klammern („5 Fischer - Rossetto [ Argentina ]“), Namen aus mehreren Wörtern ohne Ort/Jahr
  („Fischer – Mac Hack“), zwei Namenszeilen ohne Wertung direkt über einer Turnierzeile mit Jahr („Stephan Loos“ /
  „Hans-Jürgen Bade“ / „Porz 1992 (6)“). Orte mit Bindestrich („Baden-Baden“, „Khanty-Mansiysk“) und „X – X“ sind keine Paarung.
- Die Platzhalter-Partie des UI-Sweeps (`Source` `ui-sweep`) zählt nicht als Partie von außen; sie bleibt stehen, eine
  Text-Partie ersetzt sie am Diagramm.
- Gemessen an 202 zufälligen Prod-Büchern mit ≥ 5 Diagrammen (Werkzeug `EbookGameTextRealBooksProbe`, Daten unter
  `/srv/media/claude-sessions/ebook-partien-opus/probe/`): Bücher mit Verknüpfung 36 → 56, verknüpfte Diagramme 2 911 → 7 040,
  Partien 1 163 → 2 813; 97 % der Verknüpfungen mit genauer Stellung. OCR-Text der Bücher ohne Textebene bringt fast nichts
  (16 Bücher: 4 Diagramme) — dafür der Opus-Plan (`…/ebook-partien-opus/PLAN.md`).

### Fassung 3: Fragmente ab Zug N (1.112.0)

Endspiel- und Aufgabenbücher zeigen oft nur einen Partieausschnitt: Diagramm, dann „43...b5?“ oder „48 Kxc2?“.
`EbookGameText.Games(items, diagramFens)` (FEN je Diagramm-Id; ohne FENs keine Fragmente):

- **Beginn**: Zugnummer N ≥ 2 (bzw. „N...“) am Zeilen-/Absatzanfang, höchstens 10 Textstücke hinter einem Diagramm, ohne
  Zug dazwischen (Wörter, die nur wie OCR-Züge aussehen — „has“ —, zählen nicht). Mitten im Satz („Now 5 Rxh3? g2 …“) oder
  hinter einer Marke („A) 32...b5?“) ist es eine Anmerkung bzw. Variante. Seite am Zug laut Notation, Zugnummer N; trägt die
  Diagramm-FEN selbst eine Zugnummer > 1, müssen Nummer und Seite passen. Rochaderechte nur, wo König und Turm noch stehen,
  kein En passant. Geht der erste Zug auch in der um 180° gedrehten Stellung, ist es unklar → kein Fragment.
- **Nur ganz legal**: ein unspielbarer Zug der Hauptlinie verwirft das GANZE Fragment (bei Partien ab Zug 1 gilt er als
  Anmerkung). Die erwartete Zugnummer mit unlesbarem Zug dahinter („7.к d3“) beendet das Fragment, damit die folgende
  Variante mit derselben Nummer nicht Hauptlinie wird. Mindestens 4 Halbzüge.
- **Ende**: wie eine Partie (Ergebnis, „1.“, Lücke), außerdem an einem Diagramm mit fremder Stellung, hinter dem eine
  fremde Zugnummer kommt — der Lauf sucht direkt hinter dem letzten Partiezug weiter (nächstes Fragment, neue Partie).
- **Zuordnung**: das Startdiagramm bekommt Halbzug 0; weitere Diagramme im Fragment nur bei GENAU ihrer Stellung, nie über
  die Seite. Kopf („Zukertort – Steinitz“) wie bei Partien, ohne Kopf eine Linie ohne Namen und Ergebnis.
- Gemessen an denselben 202 Büchern: Bücher mit Verknüpfung 56 → 68, verknüpfte Diagramme 7 040 → 8 297 (davon 1 264 über
  856 Fragmente in 49 Büchern), Partien 2 813 → 3 668; keine bisherige Verknüpfung verloren oder verschoben. Stichproben
  (≈ 70 Fragmente in 25 Büchern) ohne falsche Stellung; Restfälle: ein Fragment aus einer anderen Partie mit derselben
  Stellung („Ivkov continued 18 Rd2 …“) wird zur Linie ohne Namen. #718 (Bogdanov, Rook Endgames): 0 → 543 Diagramme.

### Fassung 4: Fragmente mitten im Satz (1.140.0)

Erzählende Bücher setzen den Partieverlauf oft in den Satz: unter „Dzagurov – Smyslov, Moscow 1935“ (#846, EPUB) steht
„… White finds an interesting idea: 17.Qc1! The point is …“ — bis 1.139.0 „keine Partie hinterlegt“.

- **Beginn mitten im Satz** nur, wenn die Diagramm-FEN selbst eine Zugnummer > 1 trägt und Nummer UND Seite am Zug genau
  passen („17.“ bei `w … 17`, „31…“ bei `b … 31`), die Zahl nicht in einer offenen Klammer und nicht hinter einer Marke
  („A) 32...b5?“) steht und bis zum nächsten Diagramm kein Absatz mit derselben Nummer und Seite beginnt (der wäre der
  Partieverlauf, die Prosa davor eine Variante). Ohne Nummer in der FEN („Now 5 Rxh3? g2 …“) bleibt es eine Anmerkung.
  Sonst gelten alle Regeln der Fassung 3 (alle Züge legal, mindestens 4 Halbzüge, keine Züge zwischen Diagramm und Beginn).
- **Zuordnung**: Fragmente kommen jetzt NACH den ganzen Partien und der Seiten-Zuordnung dran — steht die Stellung genau in
  einer ganzen Partie der Nachbarseite, bekommt das Diagramm die ganze Partie, nicht den Ausschnitt.
- Gemessen an denselben 202 Büchern: verknüpfte Diagramme 8 297 → 8 396 (+99 in 16 Büchern, davon 3 neu verknüpft),
  Fragmente 856 → 936; keine Verknüpfung verloren; 3 verschoben (zwei auf einen Halbzug > 0 eines früheren Fragments mit
  genau derselben Stellung, einer — #2879 — vom PDF-Partietext auf ein EPUB-Fragment derselben Partie, weil der EPUB-Text
  zuerst zuordnet). `EbookGameText.Version` = 4: jedes Buch wird beim nächsten Öffnen der Diagrammliste neu gelesen.

### Fassung 5: DjVu als Textquelle (1.141.0)

DjVu-Bücher (Prod: 732 nur als DjVu, 658 mit Diagrammen) endeten mit `no-text`: die Lesefassung aus `ddjvu`
(`EbookDjvuConverter`) ist ein Bild-PDF, die OCR-Textebene steckt nur in der DjVu. Jetzt liest `EbookGameScanService` die
Original-DjVu (`text:djvu`), wenn das PDF des Buchs fehlt oder abgeleitet ist (ein Original-PDF hat Vorrang).

- `EbookDjvuText.ReadPages`: Seitenzahl `djvused -e n`, Seitengröße aus `djvudump` (INFO-Block je `[Pn]`; Rückfall
  `djvused "select n; size"`) — der Seitenausdruck von `djvutxt` ist oft nur das Textrechteck, Diagramme liegen aber als
  Anteil der ganzen Seite vor. Text `djvutxt --page=a-b --detail=word` in Stapeln zu 20 Seiten (Ausgabe ≤ 1 Mio. Zeichen,
  sonst Seite für Seite; Seite ohne Text = `()`). Werkzeuge aus `djvulibre-bin` (schon im API-Image).
- **Zeilen neu gebildet** (`EbookDjvuText.Lines`): die OCR liest zweispaltige Notation spaltenweise („34Ne4+ / 35 c6! /
  … / e5 / Ke6“). Wörter werden über ihre senkrechte Mitte (± halbe mittlere Worthöhe) zu Zeilen zusammengesetzt → „34.
  Ne4+ Ke6“. Echte Textspalten trennt ein Bundsteg (Streifen zwischen 38 und 62 % der Breite, ≥ 0,75 % breit, höchstens
  1 % der Wörter kreuzen ihn, je Seite ≥ 15 % der Wörter, Spalten reichen bis ≤ 25 % bzw. ≥ 75 % der Breite); Diagramme
  rechts davon gehören zu Spalte 1, ohne Bundsteg alle zu Spalte 0 (`EbookGameStreams.Place(…, split)`).
- **OCR-Züge** (`EbookDjvuText.NormalizeOcr`, nur diese Quelle): angeklebte Nummer („34Ne4+“ → „34. Ne4+“, „ld4“ → „1.
  d4“, „40-0“ → „4. 0-0“), „X“ → „x“ („RXa2“, „f Xe5“), „l“/„I“ → 1 und „S“ → 5 im Feld („Ral“, „cXbS“), „l0.“ → „10.“,
  „0-0 -0“ → „0-0-0“, „9 .Bb2“ → „9.Bb2“, „NM7“ → „Nbd7“, „0-4)“ → „0-0)“. Ein Bauernzug ohne Nummer und ohne Schlagen
  mit kleinem „s“/„l“ bleibt Wort („as“, „el“). Steuerzeichen (`\037` = unlesbare Figurine) fallen weg. Das Nachspielen
  bleibt Torwächter.
- Gemessen an 10 DjVu-Büchern (Werkzeug `EbookGameTextRealBooksProbe`, Daten unter
  `/srv/media/claude-sessions/djvu-gametext/probe/`): vorher alle 0. Jetzt #6547 Smyslov's 125 Selected Games 71/329
  Diagramme (50 Partien), #1332 Max Euwe's Best Games 347/557 (79 Partien), drei Bücher je 1 Fragment; alle 422
  Verknüpfungen mit genauer Stellung. Kein Ertrag bei Figurinen-Büchern, deren OCR die Figuren zerlegt („£>c6“, „±xd5“,
  #1855/#3925), und bei DjVus ohne Textebene (#433, #2112). Restfehler in #6547: verlesene Züge mitten in der Partie
  („14QXD4“) beenden die Hauptlinie. `EbookGameText.Version` = 5: jedes Buch wird beim nächsten Öffnen neu gelesen.

## Eröffnungsbaum: Modus „Baum“ (0.881.0)

Für Eröffnungsbücher (z. B. „Danish Dynamite“), die keine Aufgabenbücher sind: die Linien des Buchs als Zugbaum ab der
Grundstellung zum Durchklicken im Leser, mit „Als Repertoire speichern“. Daten: Tabelle `EbookTrees` (PK = FK `EbookId`,
Cascade; `Nodes` longtext; `UpdatedAt`) — bewusst NICHT auf `Ebooks`, weil die Bücherliste Ebook-Zeilen lädt. Gelöscht
wird mit dem Buch (`EbookService.RemoveBookAsync`).

- **Format** `Nodes`: JSON-Feld aus `[parentIndex, san]`. Eintrag i (0-basiert) ist Knoten i+1, Knoten 0 die Grundstellung;
  `parentIndex` zeigt immer auf einen früheren Knoten (0 = Grundstellung). SAN englisch. Beispiel
  `[[0,"e4"],[1,"e5"],[2,"d4"],[3,"exd4"],[4,"c3"],[4,"Nf3"]]`. Der Server prüft nur die Form, nicht die Legalität.
- `PUT /api/admin/ebooks/{id}/tree` (`ebooks.manage`) `{ nodes }` → `{ ebookId, nodes: <Anzahl> }`, ersetzt einen
  vorhandenen Baum. 400 `ebook_tree_invalid` bei leerem/fehlendem Feld, Eintrag ≠ `[int, string]`, Eltern nicht davor,
  SAN leer oder > 10 Zeichen, mehr als 200 000 Knoten; unbekanntes Buch 404. Gespeichert kompakt neu geschrieben.
- `DELETE /api/admin/ebooks/{id}/tree` → 204 (auch ohne Baum); unbekanntes Buch 404.
- `GET /api/ebooks/{id}/tree` (ohne Anmeldung, Zugriff wie die Diagrammliste) → `{ nodes }` (gespeicherter Text
  unverändert); unsichtbares Buch oder kein Baum → 404. `EbookDto.hasTree` sagt dem Leser, ob es einen gibt.
- Brett-Modus `tree` („Baum“, auch als `DefaultBoardMode` wählbar — der Bearbeiten-Dialog bietet ihn nur mit Baum an):
  Knopf nur bei `hasTree`; braucht keine regelgerechte Diagrammstellung. Der Leser holt den Baum einmal je Buch
  (`EbookService.tree`), baut alle Stellungen mit chess.js (`ebook-tree.util.ts`, `EbookOpeningTree`: Tiefensuche mit
  Zug/Zurücknehmen; ein illegaler Zug kappt seinen Teilbaum) und sucht die Diagrammstellung über die FIGURENSTELLUNG
  (Zugrecht/Zähler egal, auch um 180° gedreht gesetzte Diagramme; bei Zugumstellung gewinnt die geringste Tiefe). Nicht
  gefunden → Hinweis „Stellung nicht im Buchbaum“, Start bei der Grundstellung. Anzeige (`app-ebook-tree-panel`):
  Schrittleiste (Grundstellung, ◀ = Knoten davor, ▶ = Hauptfortsetzung) + „Als Repertoire speichern“, der Weg ab der
  Grundstellung als klickbare Zugfolge, die Fortsetzungen im Buch (meiste Linien darunter zuerst, je „n Linien“). Ein
  Brettzug, der im Buch steht, geht dorthin; ein anderer wird kurz gezeigt, „Nicht im Buch“, zurückgenommen. ← / →
  steuern den Baum, solange der Fokus im Brett-Bereich liegt (sonst blättern sie weiter das Buch).
- **Große Bäume (1.059.1)**: Danish Dynamite (28 198 Knoten) hängte den Leser — `Chess.move` baut je Zug die SAN ALLER
  Züge der Figurenart samt Matt-Prüfung und zwei FENs (~450 µs/Knoten, 28k Knoten = 9–13 s am Stück auf dem
  Hauptthread, Boox ein Vielfaches). Jetzt `EbookTreeBuilder`: Zug aus SAN über die chess.js-Innereien (nur pseudolegale
  Züge der Figur aufs Zielfeld, deren Legalität und SAN; sonst Rückfall auf `Chess.move`; ohne Innereien ganz über
  `move`/`undo`), Kinderlisten als ein `Int32Array`, und der Aufbau läuft in Stücken zu 12 ms
  (`buildOpeningTree`, Pausen per `scheduler.postTask` Vorrang „background“, sonst `setTimeout`; die Stücke außerhalb
  der Angular-Zone). Kleine Bäume sind nach dem ersten Stück fertig (synchron), große zeigen solange „lädt“; ein
  zweites Brett desselben Buchs wartet auf denselben Bau (`EbookBoardTree.pending`), ein anderes Buch bricht ihn ab.
  Gemessen 28 198 Knoten, Chrome 149 headless: vorher 9–11 s am Stück, jetzt ~1 s gesamt, längste Aufgabe < 50 ms; mit
  6-facher CPU-Drosselung (≈ Boox) vorher ~60 s am Stück, jetzt 6–9 s gesamt, Aufgaben meist < 50 ms (vereinzelt
  GC-Spitzen bis ~200 ms). Der Baum wird nur im Modus „Baum“ geladen (gewählt oder als `DefaultBoardMode`).
  Server-Obergrenze bleibt 200 000 Knoten.
- **Als Repertoire speichern** (nur mit Konto): Dialog mit Name (Vorschlag „<Buchtitel> – <letzte drei Halbzüge>“), Umfang
  „Ab dieser Stellung“ (Vorgabe, wenn nicht an der Grundstellung) / „Ganzer Baum“ und Farbe. Die Farbe ist mit der Seite
  vorbelegt, die in der Mehrheit der Linien des gewählten Umfangs den letzten Zug macht (dieselbe Heuristik wie die
  Kapitel-Erkennung der Repertoires, Gleichstand → Weiß); wählt man selbst, bleibt die Wahl beim Umschalten des Umfangs.
  Erzeugt wird EINE Partie mit Varianten: Züge bis zur Stellung als Hauptlinie, danach der Teilbaum, Hauptfortsetzung =
  Kind mit den meisten Linien; Kopf `Event`/`White` = Buchtitel, `Black` = Name (Kapitel), `Annotator "RookHub book
  tree"`, `ChessableColor` = Farbe. Angelegt über den vorhandenen Weg (`RepertoireService.create` privat, Art
  „Eröffnung“, + `uploadFile` `buchbaum.pgn`), Snackbar mit „Öffnen“. Mehr als 20 000 Züge → Hinweis, ab einer späteren
  Stellung zu speichern (`TREE_EXPORT_MAX_NODES`).
- Offen: den Baum eines Buchs erzeugt bisher niemand automatisch — er kommt per Admin-Endpunkt von außen (z. B. aus der
  PGN des Buchs bzw. dessen Linien).

## Ohne Anmeldung (0.778.0)

Bibliothek und Leser gehen auch ohne Konto (Routen ohne `authGuard`, Menüpunkt `ebooks` steht standardmäßig auf `All` —
ein Admin-Override in der Menü-Sichtbarkeit hat Vorrang). Der Aufrufer ist dann die anonyme Kennung der App
(`X-Visitor-Id`, dieselbe wie Puzzles/Endlos, `ANON_PUZZLE_SESSION_KEY`; strenge Form `ValidationConstants.SessionIdPattern`),
im Backend `EbookCaller` (ein `int` wird implizit zum angemeldeten Aufrufer):
- **Sichtbar** (`EbookAccess.Visible`): Bücher mit Freigabe für die Gruppe „Everyone“ und die eigenen anonymen Uploads
  (`Ebook.AnonymousSessionId`, `OwnerUserId = null`). Verwalten (Bearbeiten/Löschen) nur die eigenen; Freigaben und
  „Diagramm falsch“ melden bleiben angemeldet (`[Authorize]`), `manageAll` gilt anonym nie.
- **Hochladen** (`POST /api/ebooks`, `[AllowAnonymous]` + `anonymous-write`): nur mit gültiger Kennung, Kontingent
  `Ebooks__AnonymousQuotaBytes` (300 MB, zugleich Dateigrenze), Gesamtdeckel aller anonymen Uploads `Ebooks__AnonymousTotalBytes`
  (10 GB), abschaltbar mit `Ebooks__AnonymousUploads=false` (→ 403 `ebook_anonymous_upload_disabled`). Nie für Gruppen freigegeben.
- **Lesestand**: eigene Tabelle `EbookAnonymousProgresses` (EbookId + SessionId).
- **Ausweis** für Datei/Titelbild: `GET access-token` gibt anonym einen Ausweis mit „a:“ + Kennung aus
  (`EbookAccessTokens`); die Sichtbarkeit wird je Anfrage neu geprüft. Das Frontend vergisst den Ausweis bei jedem
  Wechsel des Nutzers (An-/Abmelden) und bei jedem neuen Anmelde-Token (Passwortwechsel), sonst sähe ein Abgemeldeter am selben Gerät noch die Bücher des Kontos.
  Der Leser verlangt beim Öffnen 2 h Restlaufzeit (`accessToken(READER_TOKEN_MIN_MS)`, sonst neuer Ausweis); scheitert
  danach eine Seite bzw. ein Kapitel (`pageFailed` von pdf-/epub-viewer, meist 401 nach Ablauf), holt er höchstens einmal
  je Minute einen frischen Ausweis und baut an derselben Stelle neu auf, sonst Hinweis `ebooks.reader.pageFailed` (F2-005).
  EPUB: epub.js verschluckt Kapitel-Ladefehler beim Blättern (`next()`/`prev()` lösen trotzdem auf) — der Viewer meldet
  darum im Ordner-Modus die 401/403 eines Kapitel-/Buch-Abrufs aus seinem `book.request`-Wrapper (`patchHtmlRequests`,
  einmal je Viewer, erst nach dem Öffnen; GL-FE2-02). Bilder/CSS lädt das Kapitel-iframe selbst — deren 401 sieht der
  Viewer nicht.
- **Übernahme** beim Anmelden/Registrieren (`AuthService.claimAnonymousPuzzleSession` → `POST /api/ebooks/claim-session
  { sessionId }`, `[Authorize]`): die anonymen Uploads gehören dem Konto, anonyme Lesestände werden übernommen (je Buch
  gewinnt der jüngere) und gelöscht. Antwort `{ claimed }` = Zahl der Bücher.
- **Aufräumen**: `EbookAnonymousCleanupWorker` (stündlich) löscht nie übernommene anonyme Uploads nach
  `Ebooks__AnonymousRetentionDays` (30) Tagen samt Dateien, Titelbild und alten anonymen Leseständen.
- Oberfläche: Banner „nicht angemeldet“ mit Anmelden-Knopf (`returnUrl=/ebooks`), Hochladen-Dialog ohne Sichtbarkeit,
  stattdessen der Hinweis (nur du, bis 300 MB, wandert beim Anmelden ins Konto); Auswahl/Sichtbarkeit und Melden ausgeblendet.

**Blättern per Tastatur** (0.779.1): Der Leser hört dokumentweit auf ←/→/Bild↑/Bild↓ (PDF: Seite; ↑/↓: 80 px) bzw. im EPUB
auf Seiten — auch wenn der Fokus im Brett liegt. Ausgenommen: Eingabefelder, Menüs (`.cdk-overlay-container`), der
Seiten-Scrollkasten des PDF und der EPUB-Leser selbst (bekommen die Taste ohnehin), der Trenner, bereits verarbeitete Tasten.

**Mausrad im EPUB** (0.780.1): `EpubViewerComponent.onWheel` blättert seitenweise (Host und — per `rendition.hooks.content` —
im Kapitel-iframe, dessen Ereignisse den Host nicht erreichen). Raddrehung wird gesammelt (≥ 40 px = eine Seite: Chrome-Raste
100 px, Firefox 3 Zeilen ≈ 48 px), danach 350 ms Pause gegen Doppelblättern bei Touchpads.

**Verworfene Kapitel im EPUB** (1.118.1): Verwirft epub.js bei einem Sprung oder einer neuen Größe ein Kapitel, das noch lädt, wird
dessen Promise nie fertig, und die Warteschlange dahinter steht. Fließend lud dann kein Nachbarkapitel mehr nach (Scrollen endete am
Kapitelende), in „Seite“ blieb die Seite leer. `EpubViewerComponent.releaseDroppedViews` hängt sich dafür ab `started` an `manager.clear()`.

**Fließend: Mitscrollen** (`EpubViewerComponent.steadyScroll`, 1.127.1): fügt epub.js oben ein Kapitel ein, scrollt es selbst mit. Die
Scroll-Verankerung des Browsers ist dafür aus (`overflow-anchor: none`), sonst landete ein Sprung am Kapitelende; und auch nach einem
von epub.js übersprungenen Scroll-Ereignis wird geprüft, ob das nächste Kapitel fehlt.

**Lösen: gleichwertige Züge zählen** (0.780.3): Weicht der Zug von der Linie ab, bewertet Stockfish im Browser
(`StockfishService`, Tiefe der Buch-Einstellung `prefs.bookStockfishDepth`, seit 1.011.0; vorher fest 14) die Stellung danach gegen die nach dem Buchzug (nach einer Abweichung: gegen die Stellung
davor) aus Sicht des Ziehenden. Angenommen, wenn höchstens 50 cp schlechter, Remis bleibt Remis (beide ±80 cp) oder Gewinn
bleibt Gewinn (beide ≥ 300) — `sameResult` in `ebook-board.util.ts`. Danach antwortet Stockfish statt der Buchlinie (auch beim
Vorspielen im Training). Die Lösungsanzeige nennt eine Remisstellung (`engineEval` ±80) als „nur ein Weg“.

**Lösen wie im Puzzle-Löser** (1.011.0, Nutzerentscheidung 24.11.2026). Gebaut aus den Teilen des Puzzle-Lösers, ohne
dessen Speicherung: kein Versuch auf dem Server, keine Uhr, keine Statistik, kein Elo (Diagramme sind keine Puzzles).
- **Falscher Zug**: kein „falsch“, kein ✕, keine Meldung. Der Zug bleibt, Stockfish antwortet (die beste Antwort kommt aus der
  ersten Suche der Prüfung „hält das Ergebnis?“ mit, Tiefe `prefs.bookStockfishDepth`), man spielt gegen Stockfish weiter
  („Dein Zug gegen Stockfish…“, während der Suche „Stockfish denkt…“). Der Fehler wird in BEIDEN Arten gemerkt (`mistake`);
  „Zurücksetzen“ mitten im Lösen und der Mausrutscher wischen ihn nicht weg, erst „Wiederholen“ nach dem Ende oder ein neues
  Diagramm. „Auch gut“ (gleichwertiger Zug, Buchzug weiter suchen) und „auch richtig“ (Buchzug fraglich / Stockfish-Linie)
  bleiben wie in 0.780.3.
- **Ende**: Linie zu Ende gespielt → „Richtig!“; mit Fehler oder allen drei Tipps zu einem Zug „Geschafft (mehr oder
  weniger)“. Abseits der Linie selbst mattgesetzt → gelöst als eigene Lösung („Schachmatt!“ + „Alternative Lösung …“, mit
  Fehler „mehr oder weniger“); selbst matt → „Falsch“, das Matt bleibt auf dem Brett („Matt — versuch es nochmal …“); Patt/Remis
  abseits der Linie → „Falsch“. Ein abweichender Zug, der selbst mattsetzt, ist sofort eine eigene Lösung (ohne Prüfung).
- **Aktionen** (Zeile unter der Statuszeile, Schlüssel `solver.*`): Tipp (die drei Stufen von `HintLadder` +
  `buildStagedHints` je erwartetem Zug, abseits der Linie `offPathHintTexts`; Symbol `tips_and_updates`, weil die Glühbirne
  die Lösung zeigt), Zurücksetzen, Mausrutscher (einmal je Versuch, das letzte Zugpaar — rechnet die Antwort noch, nur der
  eigene Zug; auch auf dem Lösungsweg; der vorgespielte Gegnerzug bleibt). Kein Aufgeben: die Lösung wird nie auf dem Brett
  vorgespielt, sie steht unter der Glühbirne als Text (mit Sprung zur Lösungsseite). Am Ende „Wiederholen“ und „Nächstes
  Diagramm“ mit sichtbarem Countdown (3 s, `AUTO_NEXT_SECONDS`, `SecondsCountdown` des Puzzle-Lösers; nur nach „Richtig!“ /
  „mehr oder weniger“ durch Fehler, nicht nach eigener Lösung, „Falsch“ oder allen drei Tipps — wie im Puzzle-Löser; der
  Geräteschalter „Automatisch weiter“ bleibt). Leertaste/Enter = „Nächstes Diagramm“ nach dem Ende (nicht auf einem
  fokussierten Knopf), die Pfeile blättern weiter das Buch. Ohne nächstes Diagramm (`hasNext`, vom Leser) kein Weiter.
- **Bretter**: „Einfach“ nutzt jetzt `app-puzzle-board` wie der Puzzle-Löser (letzter Zug, Vorziehen während der Antwort,
  Brett-Thema und Figurensatz aus den Einstellungen, Engine-Pfeile als `reviewShapes`; `moveColor` = Farbe des Lösers, damit
  das gedrehte Brett weiter ziehbar bleibt). Beide Bretter (auch das stehende „Training“-Brett) haben Vollbild mit
  `app-board-fs-actions` (Tipp, Zurücksetzen, Mausrutscher; `showGiveUp=false`) und den aufgedeckten Tipps. Die übrigen Modi
  bleiben auf `app-chess-board`, jetzt ebenfalls mit Thema/Figuren aus den Einstellungen und dem letzten Zug.
- **Auge + Weiterklicken** (1.118.0): das Auge (`peek`) schaltet dasselbe Viz-Brett auf die aktuelle Stellung, gezogen wird weiter
  (Lösen und Kalkulieren); zu geht es per Auge, Zurücksetzen, Moduswechsel oder anderes Diagramm. `premoveChain` + `premovable`
  (nächstes Feld für dieselbe Figur antippen, auch während der Antwort) gelten beim Lösen in beiden Arten und gegen Maia, das
  jetzt ebenfalls `app-puzzle-board` nutzt. Nicht beim Kalkulieren, Ziehen, in Partie und Baum: dort zieht man beide Seiten.
  `PuzzleBoardComponent.cancelPremoves()` verwirft einen Vorzug, wenn die Stellung zurückgenommen statt beantwortet wird.
- **Zeiten**: vorgespielter Gegnerzug 600 ms (`LEAD_DELAY_MS`), Antworten aus der Linie 400 ms (`REPLY_DELAY_MS`), Antworten
  von Stockfish sofort nach der Suche.
- Unverändert: die Live-Engine (⋮) bleibt beim Lösen zuschaltbar; keine Schritt-für-Schritt-Durchsicht der Lösung am Brett.

**Lösen: wer löst** (0.975.0, Meldung 2026-11-14 — „Alekhine: Move by Move“, S. 154: Schwarz am Zug, Buchlinie 30…Ta8 31.Tb6
Txa7 32.Tb8#, der Leser ließ Schwarz lösen). Der Löser spielt nie die Seite, die in der Linie mattgesetzt wird bzw. klar
verliert. Die Regel sitzt an EINER Stelle, `Services/Puzzles/BookSolverLine.cs` (dieselbe Datei wie für den Kurs „Persönliche
Taktiken“, `docs/api/kurse.md`); der Leser bekommt das Ergebnis je Diagramm in `GET /api/ebooks/{id}/diagrams` als
`solvable` + `opponentFirst` (`EbookDiagramDto`, aus `BookSolverLine.ForReader(fen, solutionUci, engineEval)`) und baut
nichts davon nach:

| gespeicherte Linie | `solvable` | `opponentFirst` | Leser |
|---|---|---|---|
| keine | true | false | wie bisher: Lösen gegen „Stockfish jetzt“ |
| nicht regelgerecht nachspielbar | false | false | kein Modus „Lösen“ |
| endet matt, ungerade Halbzugzahl | true | false | Seite am Zug löst (wie bisher) |
| endet matt, gerade Halbzugzahl | true | true | Gegnerzug wird vorgespielt, Löser hat die andere Farbe |
| kein Matt, `EngineEval` ≤ −200 (Seite am Zug verliert klar) | false | false | kein Modus „Lösen“ |
| kein Matt, sonst (vorn, ausgeglichen, unbewertet) | true | false | Seite am Zug löst (wie bisher) |

Unterschied zur Kurs-Regel (`BookSolverLine.Of`): dort braucht eine Aufgabe ohne Matt `EngineEval` ≥ 200; der Leser zeigt
jedes Diagramm und kennt „Remis bleibt Remis“ (0.780.3), deshalb fällt „Lösen“ nur weg, wenn der Löser sicher die
Verliererseite hätte. Kein Umdrehen bei ≤ −200 ohne Matt: die Antwort des Gewinners stünde ungeprüft im Buch.
- **Gerechnet je Antwort, nicht gespeichert** — keine Spalte, keine Migration, kein Bestandslauf; nach „Stellung
  korrigieren“ stimmt der Wert sofort. Kosten gemessen 14.11. über alle 950 271 Prod-Diagramme mit Lösung: ≈ 50 µs je
  Diagramm (auf belastetem Rechner), mittleres Buch (283 Diagramme) ≈ 15 ms, 1 000 Diagramme ≈ 50 ms, das größte Buch
  (11 875) ≈ 0,6 s. Dafür prüft `TacticsBoard.IsLegal` nur den einen Zug statt aller legalen (vorher ≈ 260 µs; Ergebnis über
  190 000 Prod-Linien identisch mit der alten Fassung).
- **Leser** (`ebook-board.component`): bei `opponentFirst` führt „Lösen“ den ersten Zug der Linie nach 600 ms selbst aus
  (`LEAD_DELAY_MS`, wie der Setup-Zug im Puzzle-Löser), das Brett steht aus Sicht des Lösers, die Statuszeile sagt erst „Beobachte
  den Zug des Gegners…“ (`solver.status.watchOpponent`), dann „Du spielst Weiß/Schwarz und bist am Zug“. Im „Training“ zeigt das stehende Brett die Stellung NACH dem
  Gegnerzug (das ist die Aufgabe), der Zug selbst ist der Pfeil. Zugliste, „Lösung zeigen“ und Erfolgsmeldung zählen ab der
  Buchstellung (30… Ta8 31. Tb6 …). „Stockfish jetzt“ rechnet ab der Stellung nach dem Gegnerzug. Außerhalb von „Lösen“
  steht das Brett wie im Buch; gegen Maia spielt man weiter die Seite am Zug. Bei `solvable: false` fehlt der Modus-Knopf
  (kein grauer Knopf), das Diagramm steht auf „Ansehen“ mit einer Zeile Grund und der aufklappbaren Buchlinie (Glühbirne);
  Ziehen, Kalkulieren, Maia, Engine, Analysebrett, Melden bleiben. War „Lösen“ gewählt, steht das nächste lösbare Diagramm
  wieder auf „Lösen“. Alte Antworten ohne die Felder (zwischengespeichert) verhalten sich wie bisher.
- **Prod 14.11.** (gerechnet mit `ForReader` über die 950 271 Diagramme mit Lösung, nur gelesen): 933 bekommen den Gegnerzug
  vorgespielt; 34 814 (3,7 %) verlieren „Lösen“ — 24 877, weil die Seite am Zug klar verliert (17 008 bestätigte, 6 872
  fragliche, 949 ersetzte Buchlösungen, 48 Engine-Linien), 9 937, weil die Linie nicht zur Stellung passt (6 932 davon
  Engine-Linien der Prüfung, meist zu einer inzwischen anderen Stellung; 1 561 Buchlinien). Gespeicherte Lösungen bleiben
  unverändert.
Seit 0.879.0 gilt das nur noch, wenn die Lösung von Stockfish stammt oder die Prüfung den Buchzug als fraglich markiert
hat (`solutionCheck` `doubtful`). Sonst sagt das Brett „auch gut, das Buch spielt aber etwas anderes“, nimmt den Zug
ohne Fehler zurück und man sucht den Buchzug weiter (Nutzerwunsch 29.10.2026).

**Filter „Mit Diagrammen“** (0.780.4): nur Bücher mit mindestens 100 erkannten Diagrammen (`EbookService.MinDiagramsForFilter`) —
Partiensammlungen und Lehrbücher mit wenigen Stellungen fallen heraus.

**Scan-Plausibilität** (0.780.5): `EbookBoardImage.PossibleMaterial` — je Farbe ≤ 8 Bauern, Überzählige (D>1, T/L/S>2) nur so
viele wie fehlende Bauern; sonst wird das Brett verworfen (gilt für Scans und EPUB-Bilder). `FindBoards` entdoppelt
überlappende Treffer (Überdeckung > 50 % des kleineren, der mit besserem `GridFit` bleibt) — doppelte Rahmen (Pongó) lieferten
sonst ein zweites, verschobenes Raster. Pongó „Tactical Targets 1“ bleibt trotzdem schlecht (sehr feine Schraffur).

**Startmodus des Bretts je Buch** (0.781.0): `Ebook.DefaultBoardMode` (view/free/calc/solve/maia, `null` = Standard „solve“,
`EbookFormats.NormalizeBoardMode`), im Bearbeiten-/Hochladen-Dialog wählbar, im DTO immer gesetzt. Die Brett-Komponente
startet beim ersten Diagramm damit; danach bleibt der selbst gewählte Modus beim Blättern.

**Drosselung Datei/Titelbild** (0.781.1): `GET …/file` und `…/cover` tragen die Policy `ebook-file` (1 500/min je Adresse,
`RateLimitPartitions.EbookFilePolicy`) und sind vom globalen Topf (300/min) ausgenommen (`HasOwnIpCeiling`) — pdf.js lud ein
großes Buch in Hunderten Bereichsanfragen, die Adresse war danach eine Minute lang für alles gesperrt (429 → „Could not load“).

## Buch → Kurs (0.785.0)

`POST /api/ebooks/{id}/course` (angemeldet, Buch sichtbar) legt aus den Diagrammen einen PERSÖNLICHEN Kurs an
(`EbookCourseBuilder`): Diagramme mit Lösung (`SolutionSan`, aus dem Buch oder von Stockfish) werden Aufgaben, Diagramme
ohne Lösung Info-Linien (Stellung + Bildunterschrift); unspielbare Lehrbilder (ohne König u. Ä.) fallen weg. Titel der
Linie „Diagramm {Label}“, Reihenfolge wie im Buch. Läuft über den normalen PGN-Import (`UploadPersonalCourseAsync`).
Keine einzige Lösung → 400 (erst die Stockfish-Prüfung abwarten). Oberfläche: ⋮-Menü im Leser „Als Kurs anlegen“.

**Ein Kurs je Besitzer und E-Book (1.100.0):** der Kurs merkt sich sein E-Book (`Books.SourceEbookId`, kein FK) und den
SHA-256 des gebauten PGN (`Books.SourceContentHash`); jede Linie trägt im PGN `[EbookDiagram "<Id>"]`. Ein weiterer Lauf
DESSELBEN Nutzers legt keinen zweiten Kurs an — Antwort `EbookCourseResultDto` mit `status`:
- `created` — erster Lauf (wie bisher, die Oberfläche springt in den Kurs);
- `unchanged` — gleicher Hash bzw. keine Linie anders: nichts wird geschrieben („Kurs ist aktuell“ + „Zum Kurs“);
- `updated` — derselbe Kurs (gleiche Id, Freigaben bleiben) wird angeglichen, `added`/`changed`/`removed` zählen die Linien
  („Kurs aktualisiert: … neu, … geändert, … entfernt“ + „Zum Kurs“).

Wiedererkannt wird eine Linie über das Diagramm (Runde → `[EbookDiagram]` im gespeicherten PGN), dann über Stellung + Züge,
dann über die Stellung allein. Die Zeile bleibt (Fortschritt, Wiederholung, Woodpecker, Favoriten hängen an der Linien-Id);
geänderte Stellung/Lösung setzt nur ihre Tipps zurück. Entfernt werden nur Linien, die aus dem letzten E-Book-Lauf stammen
(Runde + Stellung im gespeicherten PGN) — von Hand dazugefügte Linien bleiben. Ein anderer Nutzer bekommt seinen eigenen
Kurs. Altbestand: die Migration `EbookCourseSource` verknüpft Kurse, deren PGN genau die Form von `BuildPgn` hat und
deren `[Event]`-Titel genau EINEM E-Book gehört (Prod 2026-12-04: 252 von 262; 10 mit mehrdeutigem Titel bleiben
unverknüpft). Gibt es mehrere verknüpfte Kurse (alte Doppelte), gilt der jüngste; gelöscht wird nichts.

**Kapitel wie im Buch (0.805.0):** `EbookChapterIndex` liest das Inhaltsverzeichnis — PDF-Lesezeichen (Position = Seite) bzw. EPUB-`nav.xhtml`/`toc.ncx` (Position = Spine-Kapitel, URL-kodierte Dateinamen werden dekodiert verglichen). Ein Diagramm gehört zum letzten Eintrag an oder vor seiner Position; gegliedert wird nach der obersten Ebene (nur ein Eintrag oben → die Ebene darunter). PDF ohne Lesezeichen: über `EpubChapter` das Kapitel im echten EPUB bzw. im Fließtext-EPUB. Das Kapitel steht im PGN als `[Black]` (Kurs-Format).

## Sammlungen (0.787.0)

`EbookCollections` (Id, Name) + `Ebook.CollectionId` (FK, SetNull). In `GET /api/ebooks` erscheint ohne `collection` und
ohne Suche je Sammlung EIN Eintrag (das Buch mit der kleinsten Id unter den sichtbaren, gefilterten Büchern der Sammlung,
`collectionStub=true`, `collection={ id, name, bookCount }`) — die Liste zeigt ihn als Ordner. `?collection={id}` zeigt
nur die Bücher der Sammlung (`EbookListDto.collection` = Kopf). Mit Suche stehen Treffer einzeln da. Sichtbar ist eine
Sammlung, sobald eines ihrer Bücher sichtbar ist (keine eigene Freigabe). Seitengröße der Liste 60 (0.787.0).

| Methode | Endpoint | Recht | Zweck |
|---|---|---|---|
| GET | `/api/ebooks/collections` | `ebooks.manage` | alle Sammlungen mit Buchzahl |
| PUT | `/api/ebooks/collections/assign` | `ebooks.manage` | `{ ebookIds, collectionId?, newName?, additional?, fromCollectionId? }` — zuordnen / neu anlegen / (beides leer) herausnehmen; leere Sammlungen verschwinden. 0.861.0: `additional` = zusätzlich (Hauptsammlung `Ebooks.CollectionId` bleibt, weitere in `EbookCollectionLinks`), `fromCollectionId` = nur aus dieser nehmen (Hauptsammlung weg → erste weitere rückt nach) |
| PUT | `/api/ebooks/collections/{id}` | `ebooks.manage` | umbenennen `{ name }` |
| DELETE | `/api/ebooks/collections/{id}` | `ebooks.manage` | auflösen, die Bücher bleiben |

Logik: `EbookCollectionService`; Oberfläche: Auswahl → „Zu Sammlung …“ (`ebook-collection-dialog`), in der Sammlung
„Aus Sammlung nehmen“, ⋮ am Sammlungskopf Umbenennen/Auflösen.

## „Nicht erkanntes Diagramm?“ (0.788.0)

Doppelklick im PDF-Leser auf eine Stelle OHNE Diagramm-Zone (nur angemeldet) → Rückfrage „Ist hier ein Diagramm, das nicht
erkannt wurde?“ (Ja/Nein; Schließen speichert nichts). `POST /api/ebooks/{id}/missed-diagram` `{ page, x, y, isDiagram }`
legt eine Zeile in `EbookMissedDiagrams` an (Klickpunkt als Seitenanteil, Nutzer, Zeit) — Rohmaterial für die Auswertung,
welche Bücher/Seiten die Erkennung verpasst.

**Hinweis, Quelle, Admin-Liste (0.945.0):** `EbookMissedDiagrams` hat zusätzlich `Note` (≤ 300, Freitext, z. B. Lage +
Beschreibung aus einer Buchdurchsicht: „oben links, grauer Rahmen, Lehrdiagramm“) und `Source` (≤ 40; `null` = Rückfrage im
Leser, beim Import frei gesetzt, z. B. `review-2026-11`). Der POST nimmt beides optional mit (`{ …, note?, source? }`,
getrimmt, leer → `null`); der Leser schickt keins. `GET /api/admin/ebooks/missed-diagrams?ebookId=&limit=` (`ebooks.manage`)
liefert neueste zuerst (`limit` 1–500, Standard 500; `ebookId` filtert) `[{ id, ebookId, ebookTitle, page, x, y, epubRef,
epubChapter, isDiagram, note, source, userId, username, createdAt }]`. Kein DELETE (auch `diagram-reports` hat keins).
Oberfläche: Admin-Tab „Diagramm-Meldungen“ (`/admin?tab=diagrams`, `AdminDiagramReportsComponent`) zeigt beide Listen —
falsche Stellungen und fehlende Diagramme — mit Buchfilter, Link in den Leser (`/ebooks/{id}?page=N`), Lage als Drittel-Raster
(„oben links“) + Prozent, Hinweis, Quelle und Datum.

**EPUB (0.798.0):** im EPUB-Leser fragt ein Doppelklick auf ein Bild OHNE erkanntes Diagramm (oder auf Text) dasselbe
(`epub-viewer` → `missedPick`). Gespeichert wird `{ page: 0, isDiagram, epubRef, epubChapter }`: `EpubRef` = Bildpfad im
EPUB (wie `EbookDiagram.ImageRef`, bei Text `null`), `EpubChapter` = Spine-href des Kapitels. Regel: `Page ≥ 1` ODER
`EpubRef`/`EpubChapter` gesetzt, sonst 400.

## „Stellung korrigieren“ (0.798.0)

⋮ des Bretts → „Stellung korrigieren“ (seit 1.151.0 **jeder Angemeldete, der das Buch lesen darf**; ohne Konto ausgeblendet)
öffnet den Stellungs-Editor des Analysebretts (`PositionSetupComponent`, `requireLegal=false`) im Dialog
`ebook-position-dialog`: Figuren setzen/verschieben/entfernen, Weiß/Schwarz am Zug. `PUT /api/ebooks/{id}/diagrams/{diagramId}/position`
`{ fen }` prüft die FEN (8 Reihen à 8 Felder, genau ein König je Farbe, Zugrecht w/b; Rest ergänzt), setzt `EbookDiagram.Fen`
und `SideKnown = true` und antwortet mit dem aktualisierten Diagramm (das Brett zeigt es sofort). Dabei:
- **Immer** eine Zeile in `EbookDiagramCorrections` (EbookId, DiagramId, UserId, Page, OldFen, NewFen, FontFamily und
  Confidence des Diagramms zu dem Zeitpunkt, OldSideKnown, CreatedAt) — Material, um die Erkennung an diesen Fällen zu
  verbessern, und Grundlage der Prüfliste.
- Buch wird `DiagramsCurated = true` (kein Rescan überschreibt Hand-Korrekturen) und `SolutionCheckState = Pending`.
- Lösung: Buchlösung wird ab der neuen Stellung neu nachgespielt (nicht spielbar → keine Linie, Text bleibt), eine
  Engine-Lösung verfällt; `SolutionCheck = Unchecked`, Stockfish rechnet beim nächsten Prüflauf neu.

**Rechte (1.151.0, Nutzerentscheidung 13.12.2026 „jeder sollte korrigieren dürfen, vermerk wer es korrigiert hat“):** die
Korrektur gilt sofort für alle Leser. Anonym → 401, Buch nicht sichtbar → 404, ungelesene Diagramme (`unread`) für
Nicht-Verwalter → 404, Drossel `user-flag` (10/min je Konto, wie das Melden von Puzzles). Speichert ein Leser unverändert
(gleiche FEN, Zugrecht schon bekannt), passiert nichts; bei einem Verwalter bleibt das die Bestätigung „stimmt“, die offene
Meldungen erledigt. Geöffnet ist NUR dieser Einzel-Endpunkt — Sammel-Endpunkt, Lösungen und Buchverwaltung bleiben wie bisher. Der Name
des Korrigierenden steht nur in der Prüfliste, nie in den Diagramm-Antworten.

**Prüfliste „Korrigierte Stellungen“** (Admin-Tab „Diagramm-Meldungen“, `/admin?tab=diagrams`, `AdminDiagramCorrectionsComponent`,
`ebooks.manage`; Dienst `EbookPositionCorrector`):

| Methode | Route | Beschreibung |
|---|---|---|
| GET | `/api/admin/ebooks/diagram-corrections?status=open\|all&ebookId=&page=&pageSize=` | neueste zuerst, `pageSize` 1–100 (Vorgabe 10) → `{ items, total, open, page, pageSize }`; je Zeile Buch, Seite, `oldFen`/`newFen`, `oldSideKnown`, `username` (`null` = Konto gelöscht), `reason`, `createdAt`, `reviewedAt`, `reviewedBy` (`null` = von selbst), `revertedAt`, `diagramExists`, `canRevert` |
| PUT | `…/{id}/reviewed` | `{ reviewed }` abhaken bzw. wieder öffnen → die Zeile |
| POST | `…/{id}/revert` | „Zurücksetzen“: alte FEN + `OldSideKnown` + Font-Familie zurück, Lösung wie bei jeder Korrektur neu bestimmt, Prüflauf eingereiht; eigene Protokollzeile mit `Reason = revert`, die Korrektur bekommt `RevertedAt` und gilt als geprüft. Zeigt das Diagramm nicht mehr die Stellung dieser Korrektur → 409 |

- Offen sind nur Korrekturen von Lesern. Korrekturen von Verwaltern des Buchs (Besitzer, `ebooks.manage`), Sammelkorrekturen
  und der Bestand vor 1.151.0 (Migration `EbookCorrectionReview`) tragen `ReviewedAt` von Anfang an; unter „Alle“ stehen sie mit.
- Altzeilen kennen `OldSideKnown` nicht: Zurücksetzen setzt das Zugrecht dann auf „unbekannt“.
- Das Buch bleibt nach dem Zurücksetzen kuratiert. Eine von Hand gesetzte Buchlösung (`SolutionFixed`) stellt das Zurücksetzen
  nicht wieder her — sie wird wie bei jeder neuen Stellung aus dem Lösungstext neu gelesen (alter Wert: `EbookSolutionCorrections`).
- Eine zurückgesetzte Korrektur erledigt keine „Diagramm falsch“-Meldung (`BookExercises`).
- Kontolöschung: die Zeile bleibt, `UserId`/`ReviewedByUserId` werden `null` (`EbookDataEraser`). Ebenso bleiben die Sicherungen der
  Lösungskorrekturen (`EbookSolutionCorrections`), sie tragen nur die Id des anonymisierten Kontos.

## Mehrere Formate eines Buchs: EPUB bevorzugt, ein Diagrammsatz (0.793.0)

- Leseformat (`EbookFormats.Preference`): **EPUB > PDF > DJVU > CBZ/CBR > MOBI/AZW3**. `PrimaryFormat` ist damit bei
  EPUB+PDF das EPUB; im Leser-⋮ „Als PDF lesen“/„Als EPUB lesen“ (`readAs`), beim PDF die Lesefassung (`EbookFileDto.Derived`)
  vor dem Original. Downloads aller Dateien wie bisher.
- Diagramme nur EINMAL: der `EbookDiagramWorker` erkennt aus dem PDF (Schachfont exakt) und verknüpft per
  `EbookFormatLinker` jedes Diagramm mit seinem Bild im EPUB (Needleman-Wunsch über die Buchreihenfolge, Ähnlichkeit =
  gleiche Steine auf besetzten Feldern, ab 0,6). Verknüpfte Diagramme tragen `ImageRef` + `EpubChapter` UND ihre PDF-Lage
  (`Page`/`X…`); reine EPUB-Diagramme wie bisher (`Page` = Kapitel, `W` = 0). Der Leser nimmt im PDF die Diagramme mit
  `W > 0` als Zonen, im EPUB die mit `ImageRef` (Kapitel `EpubChapter ?? Page`).
- Migration `EbookDiagramEpubChapter` reiht alle nicht kuratierten Bücher mit PDF+EPUB neu zur Erkennung ein.

## EPUB nachträglich verknüpfen (1.073.0)

Die Erkennung verknüpft PDF und EPUB nur, wenn beim Erkennen BEIDE Dateien da sind. Kam das EPUB später (Bibliothek neu
eingelesen, z. B. Danish Dynamite #1071: 305 PDF-Diagramme vom 25.10., EPUB am 31.10.), hatte kein Diagramm ein `ImageRef` —
im EPUB war keines anklickbar (1.068.1 öffnete solche Bücher deshalb als PDF).

- **Automatisch**: `EbookLibraryImporter` hängt einem schon erkannten Buch (Erkennung fertig, PDF-Diagramme da, weniger
  als die Hälfte verknüpft) ein echtes EPUB an → `EbookEpubRelinkQueue.EnqueueAuto`. Andere Wege, auf denen ein EPUB dazukommt, gibt es
  nicht: der Upload legt immer ein NEUES Buch an (Erkennung mit beiden Dateien), `replace_book.py` löscht und liest neu ein
  (neue Id, volle Erkennung), das Fließtext-EPUB (`reflow`) verknüpft selbst, `prod_import.py` ruft nur `library/import`.
  Die automatische Liste lebt im Prozess (Neustart vor dem Abarbeiten → der Admin-Lauf „alle“ findet das Buch wieder).
- **Admin-Lauf**: `POST /api/admin/ebooks/relink-epub?dryRun=true[&id=N]` (`ebooks.manage`). Ohne `id` alle betroffenen
  Bücher (`EbookEpubRelinker.AffectedIds`: PDF + echtes EPUB + lesbare PDF-Diagramme, WENIGER ALS DIE HÄLFTE mit
  `ImageRef` — genau die, die der Leser als PDF öffnet; Erkennung nicht offen); mit `id` genau dieses (auch teilweise verknüpfte). `dryRun` ist Vorgabe `true`. → 202 mit dem Stand; läuft
  schon ein Lauf → 409; unbekannte `id` → 404. `GET /api/admin/ebooks/relink-epub` = Stand + Ergebnis je Buch
  (`status`, `diagrams`, `linkedBefore`, `linkedAfter`, `unmatched`, `skippedCorrected`, `epubImages`, `seconds`);
  `POST …/relink-epub/cancel` hält an. Der Stand lebt im Prozess (nach Neustart `exists: false`).
- **Abarbeitung**: `EbookEpubRelinkWorker` (PeriodicWorker, alle 3 s EIN Buch, pausierbar), Fortschritt im Log
  („E-Book-EPUB-Nachverknüpfung: 12/269 — Buch … linked, 0→209 von 305“). Ein Buch kostet die Bilderkennung des ganzen
  EPUB: gemessen 4–110 s (Prod-Stichprobe), alle ~270 Prod-Bücher also einige Stunden, ein Kern.
- **Regeln** (`EbookEpubRelinker.Plan`): Zuordnung wie bei der Erkennung (`EbookFormatLinker.Link`, alle PDF-Diagramme
  als Anker, auf Kopien) plus Lückenschluss (`fillGaps`: zwischen zwei sicheren Paaren ≥ 0,8 gleich viele offene
  Diagramme und Bilder, höchstens 4 → in Reihenfolge paaren; die EPUB-Bilderkennung liest manche Bretter zu schlecht für
  die Ähnlichkeit, die Erkennung selbst nutzt das bisher nicht), übernommen nur für Diagramme OHNE `ImageRef`, ohne Hand-Korrektur (`EbookDiagramCorrections`,
  gezählt als `skippedCorrected`) und mit einem Bild, das im Buch noch keinem Diagramm gehört. Gesetzt werden nur
  `ImageRef` + `EpubChapter`; nichts wird gelöscht, keine Stellung geändert. Idempotent: ein zweiter Lauf → `unchanged`.
  Kuratierte Bücher (`DiagramsCurated`) werden verknüpft — die Diagramme selbst bleiben unberührt.
- **Leser**: bleibt im EPUB, wenn mindestens die Hälfte der PDF-Diagramme (`w > 0`) verknüpft ist
  (`epubCoversPdfDiagrams`, `MIN_EPUB_LINKED_SHARE = 0.5`), sonst öffnet er wie 1.068.1 das PDF (nicht bei ausdrücklich
  gewähltem Format, Sprung mit `pct` oder Übersetzung). „Als EPUB lesen“ bleibt immer möglich.
- **Grenzen des Abgleichs**: EPUBs, deren Diagramme keine Brettbilder sind (Schachfont als Text, SVG, ganze Seiten als
  Bild) liefern 0 Bilder → nichts verknüpfbar; mehrere Bretter in einem Bild werden als eines gelesen; dasselbe Bild zweimal
  im Buch zählt einmal; weichen die Lesungen von PDF (Scan/CNN) und EPUB stark ab (< 0,6 gleiche Steine), bleibt das Paar
  offen; die Lesereihenfolge im PDF ist Seite → y → x (zweispaltige Seiten können Paare kreuzen, der Abgleich verliert
  dann eins davon).

## Faltungsnetz für Scan-Diagramme (0.794.0)

`EbookBoardCnn` (ONNX Runtime, eingebettet `Assets/ebook-board-cnn.onnx`) liest in `EbookScanDiagramExtractor.ScanPage` jedes
gefundene Brett aus der 300-dpi-Seite: Flächenmittel auf 256 × 256, 64 Felder zu 32 × 32 (Grauwert 0–1), Klassen
PNBRQKpnbrqk + leer. Ist die Lesung plausibel (`EbookBoardImage.GridToBoard`: je ein König, keine Bauern auf der Grundreihe,
mögliches Material), gilt sie (`FontFamily = cnn`, `EbookDiagram.Confidence` = Wahrscheinlichkeit des unsichersten Felds),
sonst wie bisher die MLP-Modelle. Trainiert auf ~3 400 Opus-Diagrammen (Pongó, 5 × Awerbach, Silman; Skripte
`~/claude/ebook-board-training/hr`); Gegenprobe ohne eigene Diagramme: Awerbach-Lehrbücher/Silman 99,5–100 %, andere
Awerbach 82–87 %, Wasserzeichen (Läufer/Springer) 64 %, Pongó (kleine Bretter) 2 % — dort braucht es eigene Beispiele.
Migration `EbookDiagramConfidence` reiht nicht kuratierte Scan-Bücher (Scan-Diagramme oder ohne Treffer) neu ein.
Neues Modell: ONNX (Eingabe `cells` [n,1,32,32], Ausgabe `logits` [n,13]) unter demselben Namen ablegen.
**1.094.0**: Netz „ft3e“ (weitertrainiert auf ~94 000 Brettern, Skripte `/srv/media/claude-sessions/ebook-board-training/retrain-2026-12-02/code`;
zurückgehaltene Bücher exakt: Test 87,6 → 93,9 %, Val 91,2 → 93,8 %); die Schwelle für „sicher erkannt“ der Buchbeispiele
(`BookExercises.MinConfidence`) steigt dazu von 0,9 auf 0,93.

## Fließtext-EPUB aus Text-PDFs (0.802.0, Prototyp)

Gute Schach-PDFs (Textebene + Schach-Font, z. B. Woodpecker, Grooten) bekommen auf Zuruf ein sauberes EPUB 3 als
ABGELEITETE Datei `converted/<id>.epub` unter `Ebooks:Root` (`EbookFile.Derived`, wie die PDF-Fassung der DJVU-Bücher;
wird mit dem Buch gelöscht, ein zweiter Lauf ersetzt sie). Weil der Leser EPUB bevorzugt (0.793.0), liest man das Buch
danach fließend mit einstellbarer Schrift; „Als PDF lesen“ wechselt zurück. Ein ECHTES EPUB geht immer vor
(`EbookFormats.Primary`: beim EPUB das Original vor dem abgeleiteten, beim PDF umgekehrt — Frontend `fileFor` ebenso);
für Bücher mit echtem EPUB lehnt der Dienst ohnehin ab.

- **Auslöser**: `POST /api/admin/ebooks/{id}/reflow` (`EbookReflowService`). Automatisch nach der Diagrammerkennung nur mit
  `Ebooks__ReflowAfterDiagrams=true` (Vorgabe AUS — erst 2–3 Bücher beurteilen) und nur bei Font-Diagrammen. Hat ein Buch
  schon ein Fließtext-EPUB, baut der `EbookDiagramWorker` es nach jeder Neuerkennung neu (die neuen Diagrammzeilen
  brauchen ihre Bildverweise). Die EPUB-Verknüpfung (`EbookFormatLinker`) nimmt nur echte EPUBs.
- **Beschädigte PDFs** (23.12.2026): eine einzelne unlesbare Seite bleibt leer (Warnung mit Seitenzahlen im Log); lässt sich die
  Datei nicht öffnen oder scheitern mehr als 10 % der Seiten → `EbookPdfUnreadableException` (400), Meldung „Das PDF ist
  beschädigt und lässt sich nicht lesen.“, der technische Grund steht nur im Log. Eine Übersetzung steht dann mit dieser
  Meldung auf `Failed`.
- **Pipeline**: `EbookReflowPdfReader` (PdfPig: Glyphen mit Grundlinie/Größe/fett/kursiv, Diagramm-Fonts fallen weg,
  Lesezeichen) → `EbookReflowLayout` (Zeilen, Bundsteg-Erkennung für zwei Spalten — auch aus nebeneinanderstehenden
  Diagrammen —, Kolumnentitel/Seitenzahlen weg: Randstreifen + Wiederholung auf ≥ 3 Seiten oder ein Lesezeichen-Titel,
  Absätze über Zeilenabstand/Einzug/kurze Zeile/„erstes Wort hätte gepasst“, hängender Einzug der Variantenbücher,
  Trennungen zusammengezogen, Überschriften aus der Schriftgröße h1–h3 + ganz fette Einzeiler ohne Ziffern = h3,
  Kapitel aus den Lesezeichen der obersten zwei Ebenen, sonst h1/h2, sonst je 20 Seiten; Kapitel über 24 Seiten in Teile)
  → `EbookEpubWriter` (mimetype unkomprimiert zuerst, container.xml, OPF mit Titel/Autor/Sprache/Kennung/
  `dcterms:modified`, nav.xhtml mit Unterpunkten auf Seitenanker `#p<Seite>`, Titelblatt, je Kapitel ein XHTML).
- **Zeichen**: Figurinen der Figurinen-Schriften (`EbookSolutionFinder.FigurinePiece`/`IsFigurineFont`, SP-Fonts `¢£¦¥¤`,
  U+F0xx, Unicode, RookHub U+E024…) → ♔♕♖♗♘ in einer Spanne mit Symbol-Schriften; „£“ in normaler Schrift bleibt „£“.
  SP-Bewertungszeichen (² ³ µ ÷ „ ©) → ⩲ ⩱ ∓ ∞ ⇆ =/∞; Wingdings-Häkchen → ✓; Zugrecht-Dreiecke (Wingdings3) weg.
- **Figurensalat (0.818.0)**: Scan-PDFs mit Zeichenerkennungs-Textebene haben statt der Figurinen Salat vor dem Zugfeld
  („lt:Jxc4“, „�h3“, „'§'b8“). `EbookFigurineRepair` sucht solche Zugwörter (Präfix vor `x?[a-h][1-8]`, ohne echte
  Figurenbuchstaben, Bauernzüge, Striche, Zugnummern), und erst ab 40 im Buch rendert es die betroffenen Seiten
  (`EbookScanDiagramExtractor.RenderPage`, 150 dpi, parallel), schneidet das Zeichen aus (32×32, Flächenmittel wie das
  Brettnetz) und liest es mit `Assets/ebook-figurine-cnn.onnx` (K/Q/R/B/N/„keine Figur“). Nur Lesungen ≥ 0,9 ersetzen
  den Salat durch ♔…♘. Training: `~/claude/ebook-board-training/figfix` (`glyphset.py` → `train_glyph.py`, 122 000
  Zeichen aus 35 Büchern, Labels aus der Prod-Korrektur vom 20.10.); auf 5 zurückgehaltenen Büchern 94–99 % gegen die
  Labels, die Restfehler sind fast alle falsche Labels. Gemessen: Pongó 9 972 ersetzt (31 s), NIC Yearbook 61 35 628,
  Woodpecker (saubere Textebene) 0. Zugfelder mit verlesener Ziffer („dS“) und reine Buchstabenpräfixe bleiben stehen.
- **Diagramme**: an der Stelle jedes `EbookDiagram` mit PDF-Lage (`W > 0`) ein Brettbild aus der FEN
  (`EbookBoardSvg`, cburnett-Figuren aus `Assets/pieces`, App-Farben, je Figur ein `<symbol>`; ~3–8 KB) unter
  `OEBPS/images/p<Seite:D4>-<n>.svg`, Bildunterschrift Nummer + △/▲ (Zugrecht, wenn bekannt). Text im Brett, Koordinaten
  und die Nummer im Rand fallen weg. `EbookDiagram.ImageRef` (= ZIP-Pfad) + `EpubChapter` (Spine-Position, 1 = Titelblatt)
  werden gesetzt → Doppelklick im EPUB-Leser holt die Stellung aufs Brett. Kuratierte Diagramme bleiben, sie bekommen nur
  die Verweise.
- **Nicht im Prototyp**: Bilder und Tabellen des PDF (Tabellen werden zu Textzeilen, Inhaltsverzeichnis-Seiten zu
  Einzelzeilen), Fußnoten, nicht erkannte Diagramme (deren Font-Zeichen fallen einfach weg), Buchstaben-Figurinen
  (SemFig bei Grooten bleibt „Rb1“), eine Stellungskorrektur (`…/position`) zeichnet das Bild erst beim nächsten Lauf neu.
- Gemessen 15.10. (lokal, Dateien nur gelesen): Woodpecker 394 S. → 32 Kapitel, 1 144/1 144 Diagramme als Bild, 2,7 MB,
  17 s; Grooten 544 S. → 52 Kapitel, 995/995, 9 s; Ward „Dragon“ 59 S., 80/80, < 1 s. epub.js (Ordner-Modus wie im Leser)
  zeigt alle drei.


## Bücher auf Englisch übersetzen (0.876.0)

Alle Bücher werden im Hintergrund über das Sprachmodell auf der **eigenen Hardware** (Spark, `TextLlm:BaseUrl`) ins
Englische übersetzt — nie über den Claude-Text-Schlüssel (`IClaudeJsonClient.IsLocal`), und nur außerhalb der
Sperrzeiten der Spark (`TextLlm:QuietHours`, dieselben wie Kurs-Übersetzung und Partietexte: Mo–Do 8–17, Fr 8–14 Wien).
Ergebnis je Buch und Zielsprache ist ein ABGELEITETES EPUB `converted/<id>.<lang>.epub` unter `Ebooks:Root`.

**Figurenbuchstaben** (0.876.1, `EbookNotationLetters`): setzt das Buch landestypische Notation (de/hr/sr S L T D,
nl P L T D, es/it/pt C A T D R, fr C F T D R, cs J S V D, hu H F B V, pl S G W H), stellt das Schreiben des EPUBs sie im
ganzen Kapitel auf Englisch um („Sf3“ → „Nf3“, „e1=D“ → „e1=Q“) — auch reine Zuglisten, die nie ans Modell gehen; nur
Text zwischen Tags, Attribute bleiben. Umgestellt wird nur, wenn landestypische Buchstaben die englischen mindestens
3 : 1 überwiegen (≥ 5 Züge): ein spanisches Buch mit englischer Notation behält sie („R“ = König im Spanischen).

- **Schalter**: `EbookTranslation:Languages` (Compose `EBOOK_TRANSLATION_LANGUAGES`, Komma-Liste, heute `en`), LEER = aus
  (Vorgabe, auch Dev — die Spark ist geteilt). `EbookTranslation:Parallel` (Vorgabe 8) Anfragen je Buch gleichzeitig,
  `ChunkChars` (3000) / `ChunkItems` (40) je Anfrage. Die Obergrenze für ALLE LLM-Zwecke ist `TextLlm:MaxConcurrent`
  (Vorgabe 8) — wer schneller will (vLLM verträgt ≈ 64 Folgen), hebt beide. Pausierbar über „Hintergrundjobs pausieren“.
- **Sprache je Buch** (`Ebook.Language` + `LanguageSource`, `EbookLanguageDetector`): aus dem Text (Probe über das ganze
  Buch, Funktionswörter wie `CommentLanguage` + eigene Liste Kroatisch, Kyrillisch an der Schrift → ru/uk/bg/sr), aus dem
  EPUB bzw. einer Textprobe des PDF (40 Seiten). `dc:language` nur als Hinweis bei knapper Entscheidung. Quelle
  `text`/`manual`; `unclear` (gemischt: zweite Sprache > 45 % der Treffer der ersten, oder < 40 Treffer) und `notext`
  (Scan, DJVU, < 2 000 Zeichen Prosa) werden nicht übersetzt. Erkennung läuft im selben Worker, immer (keine Spark).
- **Reihenfolge** (`EbookTranslationService.ClaimNextAsync`): von Hand vorgezogene zuerst; dann alle Bücher, die weder
  Englisch noch Deutsch sind (nach Id); erst wenn davon keines mehr dran ist UND jedes Buch eine geprüfte Sprache hat, die
  deutschen (`LateSources`: für Ziel `en` = `de`, für ein späteres Ziel `de` = `en`). Bücher in der Zielsprache nie,
  anonyme Uploads nie. Ein wartendes Buch (`NotBefore`) hält die deutsche Runde nicht auf.
- **Quelle** = das EPUB, das der Leser zeigt (`EbookFormats.Primary`, echtes vor Fließtext-EPUB). Nur Text-PDF → erst
  `EbookReflowService.ConvertAsync` (Fließtext-EPUB, wird damit auch das Leseformat des Buchs!); Diagramme noch nicht
  erkannt → 6 h später wieder; Reflow abgelehnt (Scan ohne Textebene) → `NoText`. **Stufe 2** (Scans über die OCR-Ebene)
  ist offen: dafür `LanguageSource = notext` / `State = NoText` wieder aufnehmen.
- **Obergrenze entpackt**: `container.xml`/OPF höchstens 4 MB, alle Textdokumente zusammen 128 MB (`MaxTextBytes`; das
  textreichste gesehene Buch hat 87 MB), ein Dokument 32 MB (`MaxDocumentBytes`, größtes gesehenes 13 MB; ein größeres bleibt
  unübersetzt), zusammen 1 Mio. Bausteine (`MaxPieces`: Textstücke, Blöcke, Platzhalter — sie bestimmen den Speicher; Schachbücher
  einer Stichprobe bis 85 000). Ein Block mit mehr als 3 000 Inline-Tags oder 9 999 Platzhaltern bleibt im Original. Das ganze
  EPUB das 20-Fache der Datei, mindestens 64 MB, höchstens 4 GB (`EbookEpubTranslation.MaxUnpackedBytes`; echte Bücher: bis
  zum 5-Fachen, Bildbände rund das 1-Fache, größtes 0,6 GB). Geprüft vor dem ersten Modellaufruf an den Angaben im ZIP und
  beim Schreiben an den gelesenen Bytes (auch beim externen Übersetzer); darüber → `Failed`. Bilder, die in der Quelle
  gepackt waren, werden wieder gepackt.
- **Zerlegen** (`EbookTextSegmenter`, `EbookEpubTranslation`): alle (X)HTML-Dokumente des Manifests (Kapitel, `nav.xhtml`)
  und das NCX; Block-Tags trennen, Inline-Tags werden Platzhalter `<tN>…</tN>` (umschließendes Paar) bzw. `<tN/>`
  (Bild, Umbruch, benachbarte Tags); Hüllen um den ganzen Block bleiben draußen. Schachnotation (SAN in allen
  Figurenbuchstaben-Sprachen, Figurinen, Zugnummern, Langnotation, Rochade, Bewertungszeichen, Ergebnisse, FEN, Figurinen
  im Privatbereich) wird folgenweise — auch über `<span>♖</span>` hinweg — EIN Platzhalter und geht nie ans Modell; Blöcke
  ohne Wörter, PGN-Kopfzeilen und Partieköpfe „Name – Name, Ort 1985“ bleiben unübersetzt. `head`, `script`, `style`,
  `svg`, `pre`, `code` werden nicht angefasst. Figurenbuchstaben werden NICHT umgesetzt (kein `PieceLetters.Convert`).
- **Modell** über `CommentTranslator` (`TranslationSubject.EbookText`, eigener Auftrag: Platzhalter genau einmal
  zurück, Notation/Namen bleiben, ‘…’ als Anführungszeichen; Längen-, Sprach- und Zitatprüfung, zweiter Versuch). Jeder
  verschiedene Text geht nur EINMAL ans Modell. Fehlen Platzhalter oder scheitert eine Fuhre, geht jeder Text allein noch
  einmal; was dann scheitert oder beim Einsetzen die Verschachtelung bräche, bleibt im Original (`SegmentsFailed`).
- **Fortsetzbar**: jede fertige Fuhre landet sofort in `converted/<id>.<lang>.cache.jsonl` (SHA-256 des Modelltexts →
  Übersetzung). Sperrzeit/Pause/Neustart bricht den Lauf ab, die Zeile geht zurück auf `Pending`, der nächste Lauf
  schickt nur, was fehlt. Spark nicht erreichbar → Lauf hält an, nichts wird als gescheitert gebucht.
- **Ausgabe**: Kopie des Quell-EPUB, `mimetype` zuerst unkomprimiert, alle Einträge in gleicher Reihenfolge und
  Schreibweise, Bilder/CSS/Schriften byte-gleich, ids/Anker unverändert (Diagramm-`ImageRef`/`EpubChapter` gelten
  weiter), `lang`/`xml:lang` am `<html>` und `dc:language` auf die Zielsprache, Text als UTF-8.
- **Veraltet**: `SourceHash` (SHA-256 über OPF + Text-Dokumente) und `SourceFileId`; ein neues Fließtext-EPUB stellt
  fertige Übersetzungen sofort zurück, sonst prüft der Worker im Leerlauf je Durchgang 3 fertige gegen ihre Quelle. Dank
  Zwischenspeicher kostet das Erneuern nur den geänderten Text.
- **Löschen** des Buchs entfernt Zeilen, EPUB und Zwischenspeicher (`EbookStorage.DeleteTranslations`).
- Tabelle `EbookTranslations` (je Buch + Sprache eindeutig): `State` Pending/Running/Done/Failed/NoText, `Priority`,
  `NotBefore`, `SourceFileId`, `SourceHash`, `RelativePath`, `SizeBytes`, `SegmentsTotal/Done/Failed`, `Model`, `Error`,
  `Runs`, Zeitstempel. Bewusst KEINE `EbookFile`-Zeile — an „epub + Derived“ hängen Leseformat, Reflow,
  Diagramm-Verknüpfung und Fingerabdrücke.

| Methode | Endpoint | Auth | Zweck |
|---------|----------|------|-------|
| GET | `/api/ebooks/{id:int}/translations/{lang}/epub/{token}/{**path}` | **AllowAnonymous** (Ausweis im Pfad oder Bearer), Rate-Limit `ebook-entries` | Ein Eintrag des übersetzten EPUB (Leser „als Ordner“), Sichtbarkeit wie `…/epub`; keine fertige Übersetzung → 404 |
| GET | `/api/ebooks/{id:int}/translations/{lang}/file?t=&download=` | **AllowAnonymous** (Ausweis oder Bearer) | Das übersetzte EPUB als Datei („<Titel> (en).epub“) |
| GET | `/api/admin/ebooks/translations` | `ebooks.manage` | Übersicht: eingeschaltet, Modell, Sperrzeit bis, laufendes Buch mit Fortschritt + Restdauer (Tempo dieses Laufs), Bücher je Sprache (`und`/`notext`/`pending`), je Ziel fertig/wartend/gescheitert/ohne Text/noch offen (davon erste Runde), die nächsten 10, die letzten 20 gescheiterten |
| POST | `/api/admin/ebooks/{id:int}/translations/{lang}` | `ebooks.manage` | Buch vorziehen bzw. neu übersetzen (Vorrang, weckt den Worker); Buch schon in der Sprache → 400, unbekannt → 404 |
| POST | `/api/admin/ebooks/translations/retry-failed` | `ebooks.manage` | Gescheiterte und unvollständige (`SegmentsFailed > 0`) wieder einreihen → `{ queued }` |

### Externe Übersetzer (Claude-Agenten)

Bücher, die die Spark noch nicht übersetzt hat, kann ein externer Übersetzer übernehmen (`EbookExternalTranslationService`,
Werkzeug `tools/EbookTranslateExternal/uebersetzen.py` + README). Er bekommt dieselben Texte wie die Spark und gibt sie
zurück; Prüfung und EPUB-Schreiben sind der Code des Workers. Läuft auch ohne `EbookTranslation:Languages` (nur
`Ebooks:Root` nötig), jede Zielsprache aus zwei Buchstaben.

- **Beanspruchen**: Zeile anlegen bzw. eine wartende/gescheiterte/`NoText` übernehmen → `Running`,
  `Model = external:<translator>`. Nie eine laufende der Spark, nie eine fertige, nie einen fremden externen Anspruch
  (409; derselbe Übersetzer noch einmal = idempotent). Buch in der Zielsprache, `LanguageSource = notext`, anonymer Upload
  → 400. Quelle wie im Worker (`EnsureSourceAsync`: echtes EPUB, sonst Fließtext-EPUB aus dem Text-PDF — kann bei großen
  PDFs dauern —, Diagramme noch nicht erkannt → 409 und `NotBefore`, kein Text → `NoText` + 409). Zerlegen mit
  `EbookEpubTranslation.Plan`; jeder verschiedene Modelltext EINMAL (wie `UniqueTexts`) als Zeile in
  `EbookTranslationSegments` (`Index` 0…n-1 in Lesereihenfolge, `DocumentPath` des ersten Vorkommens, `Source`,
  `Target`); was der Zwischenspeicher schon hat (früherer Spark-Lauf), ist vorbelegt. `SegmentsTotal/Done` an der Zeile.
- **Worker-Verträglichkeit**: `ClaimNextAsync` nimmt nur `Pending` (der externe Anspruch ist `Running`);
  `RequeueInterruptedAsync` beim Start und „Gescheiterte wiederholen“ lassen externe Ansprüche (`IsExternalClaim`:
  `external:` + Running/Failed) liegen. Fertig ist eine externe Übersetzung eine Zeile wie jede andere (Leser,
  `translation`-Filter, `…/translations/{lang}/epub/…`, Prüfung auf geänderte Quelle, Titel-Nachholen).
- **Prüfung beim PUT** je Text (wie `CommentTranslator` je Fuhre): Platzhalter identisch (`SamePlaceholders`), Einsetzen
  samt Verschachtelung in JEDEN Block mit diesem Text (`EbookTextSegmenter.Apply`, Plan einer Übersetzung im Speicher),
  nicht leer, kein offenes Zitat, ab 150 Zeichen ≥ 70 % der Quelllänge, ab 150 Zeichen Prosa Zielsprache
  (`CommentLanguage`). Abgelehnte kommen mit `index`, `reason` (`unknown_index`, `duplicate`, `empty`, `placeholders`,
  `nesting`, `open_quote`, `too_short`, `wrong_language`) und `message` zurück. Gültige werden gespeichert (erneutes PUT
  überschreibt) UND an den Zwischenspeicher gehängt — nach einer Freigabe übersetzt die Spark nur den Rest.
- **Zusammenbauen**: Quelle muss dieselbe sein (`SourceHash`, sonst `Failed`); offene Texte ohne `allowMissing` → 409
  (`details.missing`, `details.misfit`); mit `allowMissing` bleiben sie im Original (`SegmentsFailed`). Geschrieben über
  `EbookTranslationService.WriteTranslatedEpubAsync` — dieselbe Methode wie der Worker (`EbookEpubTranslation.Write` +
  Figurenbuchstaben) → `converted/<id>.<lang>.epub`, `Done`, `CompletedAt`, optional `title`. Danach werden die Texte
  gelöscht: der Zwischenspeicher hält jede Übersetzung, die Tabelle wäre doppelter Platz (Bücher mit 20 000+ Texten).
- **Freigeben**: Zeile zurück auf `Pending`, `Model` leer, Texte weg, Worker geweckt.

| Methode | Endpoint | Auth | Zweck |
|---------|----------|------|-------|
| GET | `/api/admin/ebooks/translations/external` | `ebooks.manage` | Laufende (und beim Zusammenbauen gescheiterte) externe Ansprüche |
| POST | `/api/admin/ebooks/translations/external/claim` | `ebooks.manage` | `{ ebookId, language, translator }` → Stand mit `translationId`, `segmentsTotal/Done/Open`, `notes` (Figurenbuchstaben werden umgestellt, unbekannte Quellsprache …) |
| GET | `/api/admin/ebooks/translations/external/{id:int}` | `ebooks.manage` | Stand + `systemPrompt` (Auftrag der Spark wörtlich) + `instructions` |
| GET | `/api/admin/ebooks/translations/external/{id:int}/segments?offset=&limit=&onlyOpen=true` | `ebooks.manage` | `{ total, offset, items: [{ index, source, target?, document }] }`, `limit` ≤ 500, `offset` über die gefilterte Liste |
| PUT | `/api/admin/ebooks/translations/external/{id:int}/segments` | `ebooks.manage` | `[{ index, target }]` (≤ 500) → `{ accepted, rejected: [{ index, reason, message }], segmentsDone, segmentsTotal }` |
| POST | `/api/admin/ebooks/translations/external/{id:int}/assemble` | `ebooks.manage` | `{ allowMissing, title? }` → `{ state, segmentsDone, segmentsFailed, relativePath, sizeBytes }`; offen → 409 |
| DELETE | `/api/admin/ebooks/translations/external/{id:int}` | `ebooks.manage` | Anspruch zurücknehmen → 204; nicht extern → 409 |

**Lesbare Bücher + übersetzte Titel (0.896.0):** `GET /api/ebooks?readable=de,en` (`EbookReadable`) zeigt nur Bücher, deren
Sprache in der Liste steht ODER die eine fertige Übersetzung in eine davon haben; mit `language` gilt `readable` nicht, die
Sprach-Facette zählt ohne `readable`. Die Oberfläche schickt per Vorgabe Oberflächensprache + Englisch
(`ebookReadableLanguages`), im Filter stehen davor die Chips „Deutsch + Englisch“ und „Alle Sprachen“ (`?langs=all`,
gemerkt in der Sitzung, „Filter zurücksetzen“ stellt die Vorgabe her). `EbookTranslation.Title` = Buchtitel in der
Zielsprache: der Worker (`TranslateTitlesAsync`, je Durchgang 30, ein Auftrag je Sprachpaar, vor dem nächsten Buch) holt
ihn für jede fertige Übersetzung ohne Titel nach; kommt nichts Brauchbares zurück, bleibt der Originaltitel stehen. Eine
Titeländerung am Buch setzt die übersetzten Titel zurück. `EbookDto.translatedTitles` (`{ en: "…" }`); Anzeige über
`ebookDisplayTitle` (Buch in eigener Sprache/Englisch → Original, sonst Übersetzung in die Oberflächensprache, dann
Englisch; Tooltip „Übersetzung — Original“). Die Suche trifft auch den übersetzten Titel.

`EbookDto` trägt `language` und `translations` (fertige Zielsprachen). **Oberfläche**: im Leser ein Sprachschalter
(Symbol `translate`, Menü „Original“ / „Englisch“, aktiv in Primärfarbe), nur mit fertiger Übersetzung; die Wahl gilt je
Gerät (`rh.ebooks.readLang`) für jedes Buch mit dieser Übersetzung und öffnet immer das EPUB. Beim Wechsel baut der
EPUB-Leser neu auf und springt an dieselbe Stelle (CFI ohne Zeichenversatz, `coarseCfi`); der Lesestand ist einer für
beide Sprachen. Regal: Abzeichen mit `translate`-Symbol + „EN“ und Tooltip; Verwalter: im ⋮ der Bibliothek „Buch-Übersetzungen“ (Übersicht
als Dialog, „Gescheiterte wiederholen“), im ⋮ der Karte „Als Nächstes ins Englische übersetzen“.
