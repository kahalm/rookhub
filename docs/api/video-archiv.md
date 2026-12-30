# Video-Archiv (privat je Konto, 1.178.0; geteilte Dateien 1.182.0; Videos in geteilten Kursen)

> Neue Doku zu diesem Bereich gehört HIERHER, nicht in die CLAUDE.md.

Wunsch 20.12.2026: Die Videos gekaufter Kurs-Lektionen (chessly.com, Chessable) über die Browser-Erweiterung RepCheck im
Browser des Nutzers laden und in RookHub ablegen. RookHub ruft Vimeo/chessly/Chessable **nie** selbst auf — es nimmt nur
die Spuren entgegen, die die Erweiterung schickt, und fügt sie zusammen.

**Wer sieht ein Video?** Das damit verknüpfte Konto (`UserVideos.UserId`) und jedes Konto, dem dessen Besitzer den Kurs oder das
Repertoire dazu geteilt hat (Abschnitt „Videos in geteilten Kursen“). Es gibt keinen Admin-Pfad, keine Teilen-Links, keine
Link-Vorschau; jedes andere Video ist 404 (auch für Admins). Eine Regel für alles Lesen: `UserVideoAccess`.

**Gastprofile (1.182.0):** Alle `/api/extension/videos/*`-Endpunkte (known, lookup, claim, Upload, `play-link`) gelten auch
für Gast-Tokens (kein `RequireRealAccount`), ohne eigene Grenzen und ohne Aufräumen (Vorgabe 20.12.2026). Beim Verbinden
mit einem echten Konto (`GuestAccountService.MergeAsync`) ziehen die Verknüpfungen samt Kurs-/Lektionsangaben ins Konto
(`VideosMoved`); hat das Konto dasselbe Video schon, bleibt die Gast-Verknüpfung liegen (keine Dublette). Offene Uploads des
Gasts ziehen nicht mit (sein Token ist danach widerrufen).

**Eine Datei je Video (1.182.0, Wunsch 20.12.2026 „wie bei den Repertoires“):** `VideoFiles` hält die physische Datei je
Quelle + Vimeo-Kennung (+ Spur: eine weitere Datei nur, wenn der Spur-Anfang nicht passt) mit Länge, Größe, Untertiteln,
Transkript; `UserVideos` ist die Verknüpfung je Konto mit EIGENEN Kurs-/Lektionsangaben und Sprungmarken
(`VideoFileId`, FK Restrict). Ein zweites Konto bekommt ein vorhandenes Video sofort über `claim` (unten) — mit
Zugriffsnachweis, ohne Download. Wer hochgeladen hat, steht nirgends. Löschen nimmt nur die eigene Verknüpfung; die
Datei geht mit der letzten (`UserVideoFileStore.ReleaseAsync`, sonst der tägliche Aufräumlauf, z. B. nach Kontolöschung). Video und Untertitel tragen
`X-Robots-Tag: noindex`. Kein eigenes Recht: jedes angemeldete Konto darf (Wunsch: „kann ruhig für alle sein“).

## Videos in geteilten Kursen

Entscheidung 25.12.2026: „wenn ein kurs geteilt ist soll er auch die videos sehen.“ — „Auch Gruppen“. `UserVideoAccess` ist die
EINE Zugriffsregel; Liste, Abspielen, Untertitel, Transkript und Abspielstand fragen sie je Anfrage. Ein Konto sieht das Video
eines anderen, wenn dieses andere Konto (der Besitzer des Videos) einen Kurs oder ein Repertoire hat, dessen Dateiname genau auf
Quelle und Kurs des Videos zeigt (`CourseKeyFromFileName` mit dem Konto des BESITZERS), und das dem Konto offensteht durch

- eine Kurs-Freigabe des Besitzers (`CourseShares`, `OwnerId` = Besitzer des Buchs),
- eine Gruppen-Freigabe des Kurses (`BookGroupAccesses`) — alle Mitglieder, auch über enthaltene Gruppen (`GroupMembership`), oder
- eine Repertoire-Freigabe des Besitzers (`RepertoireShares`).

Besitzer von Kurs und Video sind immer dasselbe Konto: der Dateiname eines Kurses öffnet nur die Videos SEINES Besitzers. **Nichts
öffnen** öffentliche Kurse und Links, Kurse ohne Besitzer (Klub-, Admin- und Bestandskurse), die Gruppe „Everyone“ (jedes Konto, hat keine
Mitgliederzeilen), Kursserien, Pool-Merker und das Admin-Recht. Videos ohne Kurs-Kennung (`CourseId` null) gehören zu keinem Kurs.

- **Umfang:** ansehen (Video, Untertitel, Marken, Transkript im Player) mit eigenem Abspielstand. Löschen und jeder Download
  (`?download=1`, `transcript`) sind 404. Die Einträge tragen `shared: true` und `createdAt: null`; Name und Abspielstand des
  Besitzers stehen nirgends. Hat das Konto dasselbe Video (Quelle + Vimeo-Kennung) selbst gesichert, erscheint nur das eigene.
- **Ende der Freigabe:** ab der nächsten Anfrage 404, auch mit einem noch gültigen Ausweis `?t=` — der trägt nur Konto und Anmeldestand (12 h), der
  Zugriff wird je Anfrage geprüft. Deshalb `Cache-Control: private, no-cache` an Video und Untertiteln: der Browser fragt vor jeder
  Verwendung nach. Was der Player schon geladen hat, kann zu Ende laufen.
- **Löscht der Besitzer** das Video, den Kurs oder sein Konto, ist es auch für die anderen weg.
- **Umwandeln** (Kurs ⇄ Repertoire): das Ergebnis trägt keine Kurs-Kennung (Dateiname aus dem Anzeigenamen bzw. `user-u<konto>-<guid>.pgn`)
  und zeigt deshalb keine Videos — weder dem Besitzer im Panel noch Empfängern, auch nicht nach neuem Teilen. Die Videos selbst bleiben: der
  Besitzer findet sie unter „Meine Videos“. Zum Kurs gehören sie wieder, sobald er ihn über RepCheck erneut als Kurs oder Repertoire holt
  (und teilt). Der Name `<quelle>-<kurs>.pgn` ist zugleich die Identität beim erneuten Holen, das den Inhalt ersetzt; das Umwandeln vergibt
  ihn deshalb nicht.
- **Erweiterung:** `/api/extension/videos/*` (lookup, known, course, courses, claim, `play-link`) kennt nur eigene Videos.

## Speicherort

`UserVideos:Root` (ENV `UserVideos__Root`); leer → `<Ebooks:Root>/user-videos` — das E-Book-Volume liegt auf Dev und Prod
schon beschreibbar auf der Medienplatte (`/srv/media/rookhub-ebooks/{dev,prod}`, uid 1655), es braucht also keine
Compose-Änderung. Ist beides leer, antworten alle Endpunkte 503 `{ code: "videos_not_configured" }`
(`RequireUserVideoStorageAttribute`). Aufbau:

- `<root>/files/<quelle>/<guid>.mp4` + `<guid>.<lang>.vtt` + `<guid>.head` — gemeinsame Dateien (`VideoFiles.FileName` relativ
  zur Wurzel). `.head` = die ersten ≤ 16 MiB der hochgeladenen, noch nicht gemuxten Video-Spur (`VideoFiles.HeadBytes`), daraus
  rechnet der Server Nachweise nach. Altbestand vor 1.182.0: `<root>/<userId>/<guid>.mp4` (eigene Datei je Zeile, ohne
  `.head` → nicht teilbar).
- `<root>/uploads/<userId>/<uploadId>/` — offener Upload: `meta.json` (Zustand, Metadaten), `video.part`, `audio.part`,
  `subs.<lang>.vtt`. Keine Tabelle: `UserVideoUploadMeta`. Verwaist nach `UploadTtlDays` (7) ohne neues Stück → beim
  nächsten Anlegen desselben Kontos gelöscht; erledigte nach einem Tag.

Grenzen (`UserVideoOptions`/`UserVideoLimits`): Spur ≤ 4 GB, Stück ≤ 8 MiB (die Grenze von 15 MB im nginx reicht; die
`location ^~ /api/user-videos` liefert ungepuffert mit 3600 s Zeitschranke aus),
Untertitel ≤ 2 MB und ≤ 5 Sprachen, ≥ 20 GB frei auf dem Datenträger des Ordners (sonst 409 `video_disk_full`).
ffmpeg/ffprobe sind seit 1.178.0 im API-Image.

## Upload (RepCheck, `/api/extension/videos`, API-Token mit Scope `extension`, Drossel `extension-video` 120/min je Konto)

| Methode | Endpoint | Zweck |
|---|---|---|
| POST | `known` | `{ source, vimeoIds[] }` (≤ 500) → `{ known[] }` — schon fertige Videos überspringen |
| POST | `uploads` | `{ source, vimeoId, title, courseId?, courseTitle?, chapterId?, chapterTitle?, chapterNo?, lessonId?, lessonTitle?, lessonNo?, durationSec?, height?, tracks: ["video","audio"], markers?: [{id,title,startSec,endSec}] }` → Status. Gibt es das Video schon: `alreadyExists: true, videoId`; gibt es einen offenen Upload derselben Quelle + Vimeo-Kennung: derselbe `uploadId` mit `received` je Spur (Fortsetzen) |
| GET | `lookup?source=&vimeoId=` | `{ available, mine, durationSec?, height?, needsProof, videoId? }` (1.182.0). `mine` → schon verknüpft (`videoId`). `available && needsProof` → es gibt eine teilbare Datei (`.head` oder fester Nachweis); `height` = deren Spur (bei mehreren die älteste Datei). Keine fremden Metadaten, nie der Hochlader |
| GET | `course?source=&courseId=` | Eigene Videos eines Kurses → `{ items: [{ vimeoId, chapterId, lessonId }] }` (1.185.0) — RepCheck markiert damit auf der Kursseite die schon gesicherten Kapitelvideos |
| GET | `courses?source=` | Zahl der eigenen Videos je Kurs, alle Kurse der Quelle in EINER Anfrage → `{ items: [{ courseId, count, total? }] }` (1.188.0; Videos ohne Kurs-Kennung und Kurse ohne Video fehlen) — RepCheck (≥ 1.90.0) schreibt damit „🎬 1/5“ an die Kacheln der Chessable-Startseite; die Gesamtzahl kennt nur die Erweiterung. `total` (1.190.0) aus der vollständigen Video-Liste des Kurses (unten), auch für Kurse ohne gesichertes Video |
| GET | `course-list?source=&courseId=[&fill=true]` | Gespeicherte Video-Liste des Kurses (1.190.0, Abschnitt „Video-Liste je Kurs“) → `{ found, complete, videoCount, courseTitle, updatedAt, chapters[], items[] }` |
| PUT | `course-list` | Liste speichern/aktualisieren (≤ 4 MiB, ≤ 1000 Kapitel, ≤ 2000 Videos) → `{ complete, videoCount, updatedAt }` |
| POST | `claim` | Rumpf wie `uploads` (eigene Kurs-/Lektionsangaben, Marken) + `proof: { firstSegmentSha256, firstSegmentBytes, durationSec }` → wie ein fertiger Upload `{ state: "done", videoId, alreadyExists, subtitles }`. Nachweis = SHA-256 der ersten `firstSegmentBytes` Bytes der Video-Spur (= ihr erster Teil: mit `#EXT-X-MAP` das Init-Segment, sonst das erste Segment), nachgerechnet über `.head`; er muss den ganzen Dateikopf abdecken (unten); Länge ±max(3 s, 2 %). Falsch, fehlend oder Video unbekannt → immer dasselbe 403 `video_proof_mismatch` (RepCheck lädt dann normal hoch). Gehört das Video schon dem Konto, ist kein Nachweis nötig: Titel, Kurs-/Kapitel-/Lektionsangaben und Marken werden aufgefrischt (1.184.2, RepCheck ≥ 1.88.3 schickt das beim erneuten Sichern), Antwort `alreadyExists: true` |
| GET | `{videoId}/play-link` | (1.182.0) Abspielen/Herunterladen aus der Erweiterung, v. a. für Gastprofile ohne Web-Anmeldung: `{ videoUrl, subtitlesUrl?, downloadUrl, subtitlesDownloadUrl?, transcriptUrl?, expiresAt }` — relative Pfade unter `/api/user-videos/…` mit Ausweis `?t=` (12 h, endet mit dem Widerruf des Tokens, der ihn geholt hat); fremdes Video 404 |
| GET | `uploads/{id}` | Status `{ uploadId, state: uploading\|processing\|done\|failed, received: {video, audio}, subtitles[], videoId?, alreadyExists, error? }` — ein nach einem Neustart in `processing` hängender Upload wird hier neu eingereiht |
| PUT | `uploads/{id}/tracks/{video\|audio}?offset=N` | Rumpf roh (≤ 8 MiB). `offset` = bisher empfangene Bytes; kleiner und schon vorhanden → 200 ohne Schreiben (Überlappung wird abgeschnitten), größer → 409 `{ code: "offset_mismatch", received }`, Spur zu groß → 413 `video_too_large` |
| PUT | `uploads/{id}/subtitles?lang=` | WebVTT; die erste Sprache ist die Hauptspur (Transkript) |
| POST | `uploads/{id}/complete` | 202 `processing` → `UserVideoProcessingWorker` (eins zur Zeit) |
| DELETE | `uploads/{id}` | verwerfen (409 während `processing`) |

Eine Spur sind die Bytes eines abspielbaren Streams hintereinander: HLS-fMP4 = Init-Segment (`#EXT-X-MAP`) + Segmente,
MPEG-TS = Segmente, AAC (ADTS, auch je Segment mit ID3-Feld) nur als Tonspur, oder eine fertige mp4 (Import-Werkzeug). Welches Format es
ist, sagen die ersten Bytes (`UserVideoTrackFormat`); alles andere → `failed` („Format der Bildspur/Tonspur wird nicht unterstützt …“), ohne
dass ffmpeg es sieht. Vor jedem `-i` von ffmpeg und ffprobe stehen `-protocol_whitelist file -format_whitelist mov,mpegts,aac` und das
erkannte Format als `-f` (`FfmpegUserVideoMuxer.Input`). `UserVideoFinalizer`: `ffmpeg -c copy -movflags +faststart`
(Bild aus `video`, Ton aus `audio` bzw. aus `video`), dann ffprobe; Länge muss zu `durationSec` passen (±max(3 s, 2 %)),
sonst `failed` mit Grund. Danach Datei + Untertitel in den Ordner des Kontos, Transkript (`UserVideoVtt.ToText`) in die
Zeile, Upload-Spuren gelöscht. Doppelt (eindeutiger Index UserId+Source+VimeoId) → die vorhandene Zeile gilt.
Gibt es für Quelle + Vimeo-Kennung schon eine Datei mit demselben Spur-Anfang (der ganze gespeicherte Anfang, eine kürzere Spur ganz;
bzw. passendem festen Nachweis) und passender Länge, wird NICHT gemuxt, sondern nur verknüpft. Fester Nachweis `firstSegmentSha256` +
`firstSegmentBytes` im `uploads`-Rumpf zählt nur von Admin-Konten (Import-Werkzeug, Spur = fertige mp4) und ab 512 Bytes, sonst ignoriert.

**Mehrere Dateien zum selben Video:** `lookup`, `claim` und der Abgleich beim Upload nehmen die ÄLTESTE passende
(`UserVideoFileStore.Candidates`). Ein weiterer Upload legt höchstens eine eigene Datei daneben; eine vorhandene Datei samt Untertiteln und
Transkript ändert er nie.

**Was der Nachweis abdecken muss** (`UserVideoTrackFormat.HeaderBytes`, `UserVideoFileStore.ProofMatchesAsync`): bei mp4/fMP4 die Boxen
bis zum Ende von `moov` (mit `ftyp` davor; gelesen aus `.head`), bei MPEG-TS mindestens 64 KiB (kürzere Spur: ganz). Lässt sich der Kopf
nicht bestimmen, taugt die Datei nicht für `claim`. Ein fester Nachweis passt nur bei genau gleicher Länge; der Server kennt dort nur Hash
und Länge, deshalb die Untergrenze von 512 Bytes. Der erste Teil, den RepCheck hasht, erfüllt das: das Init-Segment besteht aus `ftyp` + `moov`.

**Stärke des Nachweises:** Bei Vimeo ist der erste Teil das Init-Segment (`#EXT-X-MAP`, ~800 B). Stichprobe 20.12.2026
(4 chessly-Videos gleicher Kodierung): je Video ein anderer Hash — es trägt also Video-Eigenes. Sollte das je kippen:
Init + erstes Mediensegment hashen; der Server rechnet jede Länge bis 16 MiB nach, ohne Änderung.

## Lesen (`/api/user-videos`, JWT, eigene + aus geteilten Kursen)

| Methode | Endpoint | Zweck |
|---|---|---|
| GET | `?source=&courseId=` | Liste (Kurs, Kapitel, Lektion sortiert); `shared: true` = aus einem geteilten Kurs |
| GET | `summary` | `{ count, totalBytes, sharedCount }` (die ersten beiden nur eigene) — Menüpunkt „Meine Videos“ erscheint nur bei count + sharedCount > 0 (kein MenuRegistry-Eintrag) |
| GET | `for-course/{bookId}` | Videos zum Kurs: Buchdatei `<quelle>-u<konto>-<kurs>.pgn` (chessly-Kurs mit Ziel Kurs, Chessable-Kursbuch); eigene und bei einem geteilten Kurs die seines Besitzers |
| GET | `for-repertoire/{id}` | Videos zu einem eigenen oder geteilten Repertoire: Dateien `<quelle>-<kurs>.pgn` (chessly-Eröffnungskurse) |
| GET | `{id}` | `{ video, transcript, markers[] }` — `markers[].startSec` kann `null` sein (Abschnitt ohne bekannte Zeit, 1.184.2). Mehrere Marken, alle mit Start 0, gelten beim Speichern und Lesen als „ohne Zeit“ (`UserVideoMarkers.Untimed`; ältere RepCheck-Versionen schickten bei Chessable-Kapiteln ohne Zeitmarken lauter 0) |
| GET | `access-token` | Ausweis `?t=` (12 h, DataProtection-Zweck `RookHub.UserVideos.Access.v1`; endet mit Sperre, Passwortwechsel und Widerruf, `auth.md` „Datei-Ausweise“) |
| GET | `{id}/video?t=` | mp4 mit Bereichsanfragen, `[AllowAnonymous]` nur wegen `<video src>`, Zugriff je Anfrage geprüft, Drossel `ebook-file`; `&download=1` (1.182.0, nur eigene) → Anhang „Kurs – 01 Kapitel – 03 Lektion.mp4“ aus den Angaben DES KONTOS (`UserVideoService.DownloadName`, bereinigt, ≤ 150 Zeichen), Bereichsanfragen bleiben |
| GET | `{id}/subtitles?lang=&t=` | WebVTT für `<track>`; `&download=1` → Anhang `….vtt` |
| GET | `{id}/transcript?t=` | (1.182.0, nur eigene) Transkript als Anhang `….txt` (CRLF), `[AllowAnonymous]` mit Ausweis wie Video |
| DELETE | `{id}` | eigene Verknüpfung; Datei + `.head` + VTT erst mit der letzten |

## Katalog: wie viel Video ein Kurs mitbringt (1.228.0)

`GET /api/catalog` trägt je Eintrag `videoCount` und `videoSeconds`: Zahl und Gesamtlänge der Videos, die der BESITZER des
Kurses bzw. Repertoires dazu gesichert hat (`UserVideoCourseTotals`, Zuordnung wie oben über den Dateinamen: Kurs = sein Buch,
Repertoire = seine Dateien, jeder Kurs einmal). Es sind genau die Videos, die man nach der Freigabe sieht. Hinaus gehen nur diese
beiden Zahlen — keine Kennung, kein Titel, keine Datei —, und nur an Konten mit Katalog-Freigabe dieses Besitzers. Die Seite
`/catalog` zeigt daraus „45 min“ bzw. „3 h 20 min“ (auf Minuten gerundet, `videoDuration`), Einträge ohne Video zeigen nichts.

## Oberfläche (1.180.0, `features/user-videos/`)

- `/my-videos` „Meine Videos“ (`authGuard`, `?v=<id>` öffnet ein Video, `/my-videos/:id` leitet dorthin um): Liste nach
  Quelle → Kurs → Kapitel, Player oben (`<video>` + `<track>` der Hauptspur, Ausweis `?t=`, Sprungmarken, Transkript),
  Löschen mit Rückfrage. Gestaltung: DESIGN 8.1.
- Link auf ein Video, das es nicht (mehr) gibt: Hinweis „Dieses Video gibt es nicht mehr.“ über der Liste, `?v=` geht aus der
  Adresse (`replaceUrl`), und die Liste wird höchstens einmal je Seitenaufruf aufgefrischt — nur, wenn sie das Video noch führte.
- Herunterladen (1.182.0): Download-Knopf je Video (Menü mp4 / Untertitel .vtt / Transkript .txt, die beiden letzten nur mit
  Untertiteln) auf „Meine Videos“ und im Panel; „Alle herunterladen“ je Kurs bzw. im Panel → nach Rückfrage (Anzahl, Größe)
  NACHEINANDER Einzel-Downloads im Abstand von 1,5 s (`UserVideoDownloadService`). Bewusst kein ZIP: ein Kurs hat schnell
  viele GB, Einzeldateien lassen sich fortsetzen und kosten den Server nichts.
- Geteilte Videos: auf „Meine Videos“ mit „Geteilt“ statt Datum, im Panel mit Symbol `group`; ohne Lösch- und Download-Knopf, „Alle
  herunterladen“ nimmt nur die eigenen (und fehlt ohne eigene). Die Summenzeile zählt eigene und geteilte getrennt.
- Menü: Trainings-Menü, nur wenn `summary.count + sharedCount > 0` (einmal je Anmeldung geladen).
- Panel „Videos zu diesem Kurs“ in Kurs-Detailseite (`for-course`) und Repertoire-Detailseite (`for-repertoire`) — nur
  mit Videos, Ladefehler still.

## Bereits auf dem Server geladene Videos übernehmen

`tools/user-videos/import.py` liest die `index.json` der Server-Sicherungen (`/srv/media/claude-sessions/chessly-videos`,
`…/chessable-videos`) und lädt jede fertige mp4 + VTT über genau dieses Upload-Protokoll hoch (Spur `video` = die mp4) —
damit gehören sie dem Konto des API-Tokens. Ohne `--apply` nur Probelauf. **Prod nur auf ausdrücklichen Zuruf.**
Seit 1.182.0: vorher `lookup`; liegt das Video schon da, holt das Werkzeug den ersten Teil der Vimeo-Spur (Config mit
Referer wie die Sicherungsskripte, gleiche Spurwahl wie RepCheck: höchste ≤ 1080p) und `claim`t; beim Hochladen schickt
es denselben Hash als festen Nachweis mit, sofern er den Dateikopf ganz abdeckt (`--no-proof` schaltet das Holen bei Vimeo ab → Datei nicht teilbar).

## Unerwartete Anbieter-Antworten melden (1.186.0, RepCheck ≥ 1.88.6)

`POST /api/extension/videos/unexpected-response` — RepCheck hat beim Video-Abruf (Vimeo-Config/Playlist/Segment, `endpoint: vimeo`)
oder beim Einlesen der Kursdaten (chessly/chessable, `endpoint: course`) eine unerwartete Antwort bekommen und angehalten
(Pausier-Schutz). Rumpf: `{ source (chessly|chessable), endpoint, vimeoId?, courseId?, host, url (ohne Query/Signatur), status,
reason, contentType, blocked, snippet (≤ 2000, bereinigt), extensionVersion, browser }`. Warnung im Log
(`VideoProviderUnexpectedResponse`, Tags `extension,video,<source>`); `blocked` zusätzlich Admin-Nachricht
(`[RepCheck] Video-Abruf pausiert`), höchstens 1× je Nutzer in 24 h. Antwort `{ banned, adminNotified }`
(`ChessableUnexpectedResponseResultDto`). Auch für Gastprofile; RepCheck drosselt selbst (je Video/Kurs und Fehlerart einmal)
und schluckt Fehler (ältere RookHub: 404). Service: `ChessableResponseAlertService.ReportVideoAsync`.

## Abspielstand (1.187.0)

Wunsch 20.12.2026: „wenn ich ein video ansehe soll er sich den progress merken und an der stelle weiterspielen/anzeigen dass
ich es gesehen habe.“ Tabelle `UserVideoProgress` — eine Zeile je Verknüpfung (Schlüssel `UserVideoId`, FK Cascade), Spalten
`PositionSec`, `DurationSec`, `WatchedAt` (null = nicht gesehen), `UpdatedAt`. Kein `UserId`: der Besitz folgt der Verknüpfung
(`UserVideos.UserId`) — auch beim Übernehmen eines Gastprofils; bleibt eine Gast-Verknüpfung liegen (Konto hat das Video
schon), übernimmt das Konto deren Stand, wenn es selbst keinen hat. Service: `UserVideoProgressService`.

In Videos aus geteilten Kursen hat jedes Konto seinen eigenen Stand: Tabelle `UserVideoSharedProgress`, Schlüssel (`UserId`,
`UserVideoId`), gleiche Spalten, beide FK Cascade. Der Besitzer sieht ihn nicht. Endet die Freigabe, bleibt die Zeile ungenutzt liegen (nach
erneutem Teilen geht es dort weiter) und geht mit dem Video oder dem Konto. Beim Übernehmen eines Gastprofils zieht sie mit.

| Methode | Endpoint | Zweck |
|---|---|---|
| POST | `/api/user-videos/{id}/progress` | `{ positionSec, durationSec?, ended? }` → `{ positionSec, durationSec, watched, watchedAt, updatedAt }`. Bearer ODER Ausweis `?t=` (`[AllowAnonymous]` wie Video: der Player meldet beim Verlassen der Seite per `fetch(…, { keepalive })`, die Erweiterung kann mit ihrem `play-link`-Ausweis melden, auch Gastprofile). Stelle wird auf die Länge begrenzt (Länge: aus dem Rumpf, sonst die der Datei); `ended` → Stelle = Länge. Gesehen ab `ended` oder ≥ 90 % (`WatchedFraction`); `WatchedAt` bleibt beim erneuten Ansehen. Negative/NaN/∞ → 400 `video_progress_invalid`; kein Zugriff → 404 |
| DELETE | `/api/user-videos/{id}/progress` | als ungesehen markieren (Zeile weg, idempotent, 204) |

Liste (`GET /api/user-videos`, `for-course`, `for-repertoire`) und Detail tragen je Video `progress` (oder `null`).

**Oberfläche:** `UserVideoPlayerComponent` meldet alle 10 s während der Wiedergabe, bei Pause, Ende, Videowechsel und
Zerstören (HttpClient) sowie bei `pagehide`/Tab im Hintergrund (`keepalive`-fetch mit `?t=`). Ein nur geöffnetes Video legt
keinen Stand an. Beim Laden der Metadaten: `resumePosition` (`user-videos.util.ts`) — ab 5 s gemerkter Stelle und unter 90 %
geht es 3 s davor weiter (Hinweis „Weiter ab 12:34“ + „Von vorne“), sonst von vorne; gesehene Videos also wieder von vorne,
das Häkchen bleibt („Als ungesehen markieren“ im Player). Listen („Meine Videos“, Panel auf Kurs-/Repertoire-Seite): Häkchen
für gesehene, Balken für angefangene; gespeicherte Stände kommen live über `UserVideosService.progressChanged$`.

## Video-Liste je Kurs (1.190.0)

Wunsch 21.12.2026: „beim abrufen von kursen zukünftig auch immer die vimeo-id mitspeichern damit das abrufen der videos
schneller geht.“ RepCheck (≥ 1.92.0) schickt beim „Kurs holen“ mit, welche Videos der Kurs hat; „Ganzer Kurs“ reiht sie später
ohne erneutes Durchlaufen des Kurses ein. Tabelle `UserCourseVideoLists`, eine Zeile je Konto + Quelle + Kurs (Kapitel und Videos
als JSON). Service: `UserCourseVideoListService`.

**Zugriff:** Die Vimeo-Nummer erfährt man beim Anbieter nur mit eigenem Kurszugang. Die Liste wird strikt je Konto bzw. Gast
gespeichert und nur diesem ausgegeben (`Cache-Control: no-store`), steht in keinem Teilen-Link, keiner Kursseite, keinem Export und
keinem Log. `UserCourseVideoListTests.ListTable_IsOnlyUsedByItsOwnServices` hält fest, dass kein anderer Dienst die Tabelle liest.

- **Rumpf (PUT):** `{ source, courseId, courseTitle?, chapters: [{ chapterId, chapterTitle?, chapterNo?, seen }], items: [{ vimeoId?,
  title?, chapterId, chapterTitle?, chapterNo?, lessonId?, lessonTitle?, lessonNo?, durationSec?, markers? }] }` — Felder wie beim
  Upload. `chapters` = immer ALLE Kapitel des Kurses, `seen` = seine Videos sind bekannt (auch: es hat keines).
- **Zusammenführen:** nicht mehr gesendete Kapitel verschwinden samt Videos; `seen` ersetzt die Videos des Kapitels; übrige
  Kapitel behalten ihren Stand. Lektion ohne `vimeoId` = hat ein Video, Nummer noch unbekannt (chessly.com 2.0); eine schon
  bekannte Nummer bleibt. Gesicherte Videos (`UserVideos`) und Abspielstände bleiben immer unberührt.
- **`complete`** = alle Kapitel gesehen und jede Nummer bekannt; nur dann nennt `courses` ein `total`.
- **`durationSec` ist bei Chessable nur ungefähr** (`vTotal`, auf Minuten gerundet) — nie als Upload-`durationSec` verwenden (±2 %-Prüfung).
- **Gast → Konto:** Listen ziehen mit; bei gleichem Kurs gewinnt die vollständige, sonst die neuere. Kontolöschung räumt sie ab.

**Schon geholte Kurse (`fill=true`, nur Chessable):** fehlt die Liste oder ist sie unvollständig, ergänzt
`UserCourseVideoCacheService` sie aus dem Kurs-Cache von piratechess (`GET /api/chessable/direct/course/{bid}/videos`, nur lesend, kein
Chessable-Abruf), je Kurs bei Bedarf. Der Cache ist über alle Nutzer geteilt, deshalb nur mit Herkunfts-Nachweis: der Zeitpunkt des
Eintrags liegt im Zeitfenster eines EIGENEN abgeschlossenen Imports mit EIGENEM Chessable-Zugang (`BearerUserId` leer oder selbst, nicht aus
dem Cache bedient, Ende ≤ 5 min nach dem Eintrag), und kein anderer Import desselben Kurses kommt dafür in Frage. Ohne eigenen Import
wird piratechess gar nicht erst gefragt. Ergebnis ist nur ein Teilbestand (`seen: false`, nie `complete`): die Nummern hängen am
Video-Zugang des Kontos und am Zeitpunkt. Kurs 19145 lag im Juni 2026 mit kurzen Clips (3–7 min) im Cache, im Dezember hatten
dieselben Kapitel andere, lange Videos. Ragen Abschnitte mehr als 90 s über die Länge hinaus (`LooksLikePreview`), wird der Eintrag
verworfen. piratechess ohne den Endpunkt (404) oder nicht erreichbar → wie ohne `fill`.

## Gemeinsame Ablage: Vorschau- und volle Kennung (1.196.0)

Entscheidung 22.12.2026: „zwei Spalten, eine für die Vorschau, eine für die volle Nummer“. Chessable gibt Konten ohne Videozugang
je Kapitel die Vimeo-Kennung einer kurzen Vorschau, Konten mit Zugang eine andere; das Einleitungsvideo hat oft für alle dieselbe.
Tabelle `CourseVideoNumbers`, eine Zeile je Quelle + Kurs + Kapitel + Lektion (`LessonId` ist `''` statt NULL, sonst griffe der
eindeutige Schlüssel in MariaDB nicht): `PreviewVimeoId`/`FullVimeoId` samt Dauer, `CandidatesJson` = alle gemeldeten Kennungen mit
gezählten Belegen. Was in keiner der beiden Spalten steht, ist ungeklärt. Kein Kontobezug.

**Nur interne Ablage, kein Endpunkt.** Eine volle Kennung darf nie an ein Konto gehen, das sie nicht selbst vom Anbieter bekommen hat —
nicht in Antworten, Teilen-Links, Exporten oder Logs. `CourseVideoNumberStore` hat deshalb keine lesende Methode;
`CourseVideoNumberTests` hält fest, dass kein anderer Dienst die Tabelle benutzt. Die bestehenden Antworten sind unverändert.
**Auch `PreviewVimeoId` nicht ungeprüft ausgeben:** nennt jemand eine erfundene, noch längere Kennung, bevor die Vorschau bekannt ist,
kann eine volle Kennung in der Vorschau-Spalte landen. Ein späterer Endpunkt bräuchte eine zusätzliche Hürde (z. B. mehrere Konten).

**Befüllt** beim `PUT course-list` (nur die gerade gesendeten `seen`-Kapitel) und wenn `fill=true` den Kurs-Cache liest (auch wenn der
Eintrag fürs Konto nicht verwendet wird, etwa weil er Vorschauen enthält). Kapitel mit mehreren verschiedenen Kennungen ohne Lektion sind mehrdeutig
und bleiben weg. Scheitert die Ablage, bleibt das Speichern der eigenen Liste davon unberührt; der nächste PUT holt es nach.

**Einordnung** (`CourseVideoNumberRules`), immer neu aus allen Belegen gerechnet, nicht aus der Reihenfolge:

- **Vorschau**, wenn Abschnitte mehr als 90 s über die Dauer hinausragen (`Overhangs`, dieselbe Regel wie `LooksLikePreview`) oder zur
  selben Stelle eine deutlich längere Kennung bekannt ist: mehr als 90 s UND mindestens das 1,5-Fache (Chessables Dauern sind auf ganze
  Minuten aufgerundet, ein Neuschnitt soll nicht zählen). Die längere ist dann das **volle Video**.
- **Beide Spalten**, wenn dieselbe Kennung von einem Konto ohne Zugang kommt (in derselben Meldung ragen bei anderen Videos Abschnitte
  hinaus) und die volle Länge belegt ist: der letzte Abschnitt endet am Videoende, oder sie stand in einer vollständigen Meldung ohne
  Vorschau, in der mindestens zwei andere Videos bis ans Ende reichen.
- Sonst **ungeklärt**.

**Missbrauch:** Die Angaben kommen von Clients und sind nicht nachprüfbar (RookHub fragt Vimeo nie).

- Je Konto zählt jede Kennung und jeder Beleg einmal, egal wie oft gemeldet. Was ein Konto beigetragen hat, steht privat an seiner Liste
  (`UserCourseVideoReports`), nicht in der gemeinsamen Tabelle. Gastprofile und der Kurs-Cache liefern Belege, zählen aber nicht als Konto.
- Eine belegte Spalte wird nie geleert und nur ersetzt, wenn mindestens zwei Konten und mehr als bisher etwas anderes belegen (allein
  von Gästen Belegtes weicht einem Konto). Eine als Vorschau eingestufte Kennung kann die volle nie ersetzen.
- Bei Gleichstand der Dauer gilt die kürzere, bei Gleichstand zweier Kennungen für eine leere Spalte bleibt sie leer.
- Grenzen: 12 Kennungen je Stelle, 4 je Konto und Stelle, 3000 Stellen je Kurs; Konten mit mehr als 500 Listen tragen nichts mehr bei.
- **Restrisiko:** Mehrere Konten in einer Hand können eine Spalte kippen, und wer als Erster Erfundenes meldet, belegt die Spalte, bis genug
  andere widersprechen. Nur bei solchen widersprüchlichen Meldungen gleicher Stärke zählt, was zuerst da war; bei stimmigen Meldungen
  (eine Vorschau, ein volles Video) ist das Ergebnis von der Reihenfolge unabhängig.

**Gleichzeitige Meldungen:** `Version` ist Concurrency-Token, Belege und Merker werden in einer Transaktion geschrieben; bei Konflikt
wird auf dem neuen Stand wiederholt (bis 8×).

**Fülllauf für Bestandsdaten** (`CourseVideoBackfill` + `CourseVideoBackfillWorker`, nur Admins, nicht aus einer Impersonation): geht
alle Kurse im Kurs-Cache von piratechess durch (`courses/cached` für die Nummern, je Kurs `course/{bid}/videos` — beides nur lesend, nie ein
Chessable-Abruf), dazu alle gespeicherten `UserCourseVideoLists`. Cache-Einträge zählen wie jede Cache-Meldung, Listen ohne die Belege „in
derselben Meldung“ (`pv`/`fu`), denn eine Liste kann über Monate und mit wechselndem Zugang entstanden sein.

| Methode | Route | Beschreibung |
|---|---|---|
| GET | `/api/admin/course-video-backfill` | Stand |
| POST | `/api/admin/course-video-backfill?dryRun=true&restart=false` | Starten → 202 mit dem Stand, läuft schon einer → 409. `dryRun` ist Vorgabe: gleiche Zahlen, schreibt nichts in die Ablage. Ein angehaltener Lauf derselben Art geht dort weiter, mit `restart=true` von vorn |
| DELETE | `/api/admin/course-video-backfill` | Anhalten |

Stand: `state` (`idle`/`running`/`stopped`/`done`), `total`, `checked`, `withVideos`, `unreadable` (im Cache nicht lesbar), `slots` mit `full` /
`preview` / `unresolved` (dieselbe Kennung für alle zählt in `full` UND `preview`), `errors`, `failedCourses` (höchstens 20), `stopReason`. Nie
Kennungen oder Konten, auch nicht im Log. Ein Kurs je Takt, danach 2 s Pause; der Stand liegt in `SystemSettings`
(`CourseVideos.Backfill`), nach einem Neustart der API geht ein laufender Lauf von selbst weiter. Wiederholen zählt nichts doppelt. Fünf Kurse
in Folge ohne Antwort → angehalten (`cache_unreachable`), der nächste Start beginnt beim ersten davon; piratechess ohne den Endpunkt `/videos` →
sofort angehalten (`cache_outdated`).

Grenze: der Cache kennt je Stelle nur EINE Kennung. Er belegt Vorschauen (Abschnitte ragen über die Dauer hinaus) und gemeinsame Videos, aber
kein volles Video allein — passen Abschnitte und Dauer zusammen oder fehlen Abschnitte, bleibt die Kennung als Kandidat stehen
(`unresolved`), bis eine Meldung mit der anderen Kennung sie einordnet.
