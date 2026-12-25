# Stellung aus Bild (Analysebrett, auth, 1.152.0)

Foto eines echten Bretts → Stellung im Stellungs-Editor. Frontend: `features/analysis/board-photo/` (Oberfläche:
`docs/DESIGN.md` 5.12), Geometrie `shared/chess/board-homography.ts`, Brettsuche `shared/chess/board-finder.ts`. Backend: `Services/BoardPhoto/`.

| Methode | Route | Zweck |
|---|---|---|
| GET | `/api/board-photo/status` | `{ available, blocked, dailyLimit, usedToday, unlimited }`; `blocked` = `monthlyBudget` \| `dailyLimit` \| `null` |
| POST | `/api/board-photo` | multipart `file` (JPEG/PNG/WebP ≤ 8 MB) + `corners` (acht Zahlen `x,y` der Ecken a1, a8, h8, h1 der 64 Felder in Pixeln des Bildes, dürfen außerhalb liegen) → `{ placement, uncertain[], warnings[] }` |

Absagen `{ reason }`: 400 `noFile`, `tooLarge`, `unsupportedImage`, `invalidCorners`; 409 `monthlyBudget`, `dailyLimit`;
422 `refused`, `failed`; 503 `notAvailable`.

## Ablauf

1. **Im Browser:** Foto öffnen (EXIF-Drehung verrechnet), die App schlägt die vier Ecken vor (siehe „Brettsuche“, sonst
   antippen), Gitter prüfen, „Stellung lesen“ drücken. `cropPlan` schneidet die
   Spielfläche mit 0,55 Feldern Rand und 1,9 Feldkanten Luft über jeder Ecke (Figurenhöhe) aus; alles außerhalb dieses
   Umrisses wird grau. Nur dieser Ausschnitt (≤ 2 200 px, JPEG) verlässt das Gerät. Kleinste Feldkante < 20 px: Warnung, im
   Mittel < 15 px: gesperrt. Liegt a1 auf einem hellen Feld, wird einmal von selbst um 90° gedreht bzw. gewarnt.
2. **Am Server:** erst das Kontingent (verbraucht → 409, ohne das Bild anzufassen), dann das Bild (höchstens zwei zugleich je Prozess), dann zwei unabhängige Lesungen gleichzeitig (2 200 und 1 500 px, Claude Opus 5.5, `effort: low`). Claude nennt
   KEINE Felder, sondern je Figur den **Fußpunkt in Pixeln**; `BoardHomography` rechnet daraus das Feld.
3. **Abgleich und Prüfung** (`BoardPhotoReading`): Vereinigung beider Lesungen. Markiert (`uncertain`) wird: `disagree` (Lesungen
   verschieden), `unsure`, `hidden`, `edge` (Fuß < 0,12 Felder von der Grenze), `duplicate`, `outside` (Feld nicht im
   Bild). `warnings`: fehlende/mehrfache Könige, Bauern auf Grundreihen, zu viele Bauern/Figuren, Figur neben dem Brett. Es
   wird gemeldet, nie still korrigiert. Zugrecht und Rochade zeigt kein Foto: das Zugrecht wählt der Benutzer.
4. Nachbessern im `PositionSetupComponent`, „Übernehmen“ lädt die Stellung ins Analysebrett.

## Brettsuche (1.156.0)

`BoardSearchService` rechnet das Foto auf ein Graubild mit höchstens 1 600 px herunter und gibt es an einen Worker
(`board-finder.worker.ts`). Alles bleibt auf dem Gerät, kein Modell, keine Bibliothek, keine Kosten. Verfahren (`board-finder.ts`):

1. Kreuzungspunkte, an denen vier Felder zusammenstoßen (hell/dunkel/hell/dunkel im Kreis), auf drei Bildgrößen.
2. Von vier passenden Kreuzungen aus wächst ein Netz; die Homographie sagt voraus, wo die nächste liegt.
3. Welche 8 × 8 Felder das Brett sind, entscheidet der Farbwechsel an den Feldgrenzen. Der Rahmen wechselt nicht, deshalb
   liegen die Ecken auf den 64 Feldern und nicht auf dem Holzrand.
4. `isSure`: genug Grenzen mit Wechsel, klarer Vorsprung vor der um ein Feld verschobenen Lage, mindestens 70 % des Bretts im
   Bild, eine Form, die eine Kamera so sehen kann. Sonst **kein** Vorschlag. Ist das größte Brett unsicher, wird auch das kleine
   dahinter nicht vorgeschlagen.

Danach ordnet `orderOnPhoto` die Ecken wie beim Antippen (a1 auf ein dunkles Feld). Auf welcher Seite Weiß sitzt, weiß die Suche
nicht: von den zwei möglichen Lagen kann die falsche dastehen, dann hilft zweimal „Drehen“. Abgebrochen wird beim ersten eigenen
Tipp, beim Schließen und nach 20 s.

**Messung (14.12.2026)**, Schwellen vorher an anderen Fotos eingestellt und dann eingefroren; gerechnet in Chromium 111 mit genau
diesem Code („brauchbar“ = alle Ecken höchstens 0,25 Felder daneben):

| Messfotos | Anzahl | brauchbar | unsicher (kein Vorschlag) | falsch vorgeschlagen |
|---|---|---|---|---|
| Eigene Wettkampffotos (Personen, Flaschen, Arme im Bild; Brett ≥ 30 % der langen Seite) | 124 | 103 (83 %) | 21 (17 %) | 0 |
| ChessReD2K, Teil „test“, Zufallsauswahl (drei Handys, Brett meist ganz im Bild) | 150 | 145 (97 %) | 5 (3 %) | 0 |

Beim zweiten Satz stehen die Ecken in den Annotationen: Abweichung im Median 0,05, höchstens 0,13 Felder. Die eigenen Fotos haben keine
Referenz-Ecken, dort wurde jedes vorgeschlagene Gitter am Bild angesehen. 0 von 248 heißt nicht „nie“: mit 95 % Sicherheit
liegt der Anteil falscher Vorschläge unter gut 1 %. Von den sechs Testfotos unten bekommen fünf ein Gitter, Foto 5 nicht (Flasche und
Arm vor dem Brett). Bretter, die klein im Hintergrund stehen oder stark angeschnitten sind, bleiben meist „unsicher“.

Rechenzeit am PC unter Last: Median 0,2–0,5 s, 95 % unter 0,9 s, höchstens 1,9 s. Auf Handy und Boox **nicht gemessen**, ein Mehrfaches
ist zu erwarten; die Oberfläche bleibt dabei bedienbar.

ChessReD2K: Masouris/van Gemert, 4TU.ResearchData, DOI 10.4121/99b5c721-280b-450b-b058-b2900b69a90f, **CC BY-NC-SA 4.0**. Nur
zum Messen benutzt, nichts davon liegt im Repo oder steckt im Code. Messwerkzeug: `/srv/media/claude-sessions/stellung-aus-bild/ecken/`.

## Aus einer anderen App teilen (1.153.0)

„Teilen → RookHub“ (Android, Web Share Target) führt auf die Auswahlseite `/share-image`; „Stellung analysieren“ öffnet
`/analysis?sharePhoto=<schlüssel>&i=<bild>`, und der Dialog beginnt mit dem geteilten Bild bei den Ecken. Das GANZE geteilte Bild
liegt dabei bis zu 15 Minuten im Arbeitsspeicher des Servers (`ScoresheetShareInbox`, sonst kommt es nicht in den Browser); an
Anthropic geht auch dann nur der Ausschnitt. Ablauf, Absagegründe: [partieformular-einlesen.md](partieformular-einlesen.md).

## Genauigkeit (Testsatz 13.12.2026)

Sechs schräge Wettkampffotos (1 200 × 1 600), Referenz vor dem ersten Modellaufruf von Hand gelesen; Felder, die auch der
Mensch nicht sicher lesen konnte, getrennt gezählt. Echter Weg (Ausschnitt aus dem Browser, dieser Code):

| Foto | kleinste / mittlere Feldkante | falsch (sichere Referenz) | davon markiert | markiert gesamt | Kosten | Dauer |
|---|---|---|---|---|---|---|
| 1 | 41 / 63 px | 0 | – | 5 | 0,047 $ | 4,4 s |
| 2 | 34 / 50 px | 1 (Läufer d3 als Bauer) | 0 | 2 | 0,067 $ | 7,4 s |
| 3 | 30 / 41 px | 0 | – | 2 | 0,060 $ | 7,4 s |
| 4 | 23 / 30 px | 1 | 1 | 6 | 0,053 $ | 7,0 s |
| 5 | 29 / 39 px | 3 | 3 | 11 | 0,066 $ | 8,2 s |
| 6 | 24 / 33 px | 1 (Turm h8 fehlt) | 0 | 7 | 0,056 $ | 7,3 s |

Das sind sechs Bilder, die auch beim Entwickeln benutzt wurden — also eine Richtung, keine Quote. Läufer und Bauer in derselben
Holzfarbe sowie Figuren hinter Figuren bleiben die Schwachstelle, und **nicht jeder Fehler ist markiert**: Prüfen ist Pflicht.

Verworfen: Feldnamen vom Modell lesen lassen (eingezeichnetes Gitter, `effort: medium`: bis 23 falsche Felder, weil ganze Reihen
verrutschen, bis 0,20 $ und 97 s), eine Kachel je Feld, entzerrte Streifen, zusätzliche Detailbilder.

## Kosten und Grenzen

Läuft über den Konto-Schlüssel `Anthropic:ApiKey`/`ApiKey2` (eng gefasste Ausnahme: `.claude/rules/llm-text-clients.md`), aber mit
**eigenem** Budget — vom `ScoresheetBudget` unabhängig, in beide Richtungen.

| Einstellung | Compose | Vorgabe | |
|---|---|---|---|
| `BoardPhoto:Enabled` | `BOARD_PHOTO_ENABLED` | an | `false` schaltet ab (Knopf verschwindet) |
| `BoardPhoto:MonthlyLimitUsd` | `BOARD_PHOTO_MONTHLY_USD` | 50 | EIN Limit über alle Konten je Kalendermonat (UTC), gilt auch für Admins |
| `BoardPhoto:DailyPerUser` | `BOARD_PHOTO_DAILY` | 20 | Bilder je Konto und Tag (UTC), Admins ausgenommen |
| `BoardPhoto:Model`, `:InputUsdPerMTok`, `:OutputUsdPerMTok` | – | `claude-opus-5-5`, 4, 20 | |

Der Wunsch lautete „50 Euro“; abgerechnet wird in Dollar und ohne Umrechnung — 50 $ liegen unter 50 €, solange der Euro mehr
wert ist. Bei rund 0,06 $ je Bild sind das gut 800 Bilder im Monat.

`BoardPhotoBudget` reserviert VOR dem Aufruf den teuersten Fall (0,40 $ je Bild) unter `SELECT … FOR UPDATE` auf die Monatszeile
(`BoardPhotoMonths`) und verbucht danach den wirklichen Betrag. Gleichzeitige Anfragen können das Limit dadurch nicht
überschreiten (`BoardPhotoBudgetSqlTests` gegen MariaDB); dafür sperrt es schon, wenn weniger als eine Reserve übrig ist.
Zeitüberschreitung (50 s) lässt die Reserve der betroffenen Lesung stehen, ein Fehlschlag ohne Verbrauch zählt nicht zur Tagesgrenze.

## Datenschutz

Das Bild steht nirgends: weder in der Datenbank noch auf der Platte noch im Log. `BoardPhotoReads` hält nur Konto, Zeitpunkt,
Tokens und Kosten. Hinweis im Dialog (`analysis.boardPhoto.privacy`), Datenschutzerklärung `legal.privacy.aiBoardPhoto`.
