# Video-Archiv (privat je Konto, 1.178.0)

> Neue Doku zu diesem Bereich gehört HIERHER, nicht in die CLAUDE.md.

Wunsch 20.12.2026: Die Videos gekaufter Kurs-Lektionen (chessly.com, Chessable) über die Browser-Erweiterung RepCheck im
Browser des Nutzers laden und in RookHub ablegen. RookHub ruft Vimeo/chessly/Chessable **nie** selbst auf — es nimmt nur
die Spuren entgegen, die die Erweiterung schickt, und fügt sie zusammen.

**Privat:** Ein Video gehört genau dem hochladenden Konto (`UserVideos.UserId`). Es gibt keinen Admin-Pfad, keine
Teilen-Links, keine Link-Vorschau; ein fremdes Video ist 404 (auch für Admins). Video und Untertitel tragen
`X-Robots-Tag: noindex`. Kein eigenes Recht: jedes angemeldete Konto darf (Wunsch: „kann ruhig für alle sein“).

## Speicherort

`UserVideos:Root` (ENV `UserVideos__Root`); leer → `<Ebooks:Root>/user-videos` — das E-Book-Volume liegt auf Dev und Prod
schon beschreibbar auf der Medienplatte (`/srv/media/rookhub-ebooks/{dev,prod}`, uid 1655), es braucht also keine
Compose-Änderung. Ist beides leer, antworten alle Endpunkte 503 `{ code: "videos_not_configured" }`
(`RequireUserVideoStorageAttribute`). Aufbau:

- `<root>/<userId>/<guid>.mp4` + `<guid>.<lang>.vtt` — fertige Videos (`UserVideos.FileName` relativ zur Wurzel)
- `<root>/uploads/<userId>/<uploadId>/` — offener Upload: `meta.json` (Zustand, Metadaten), `video.part`, `audio.part`,
  `subs.<lang>.vtt`. Keine Tabelle: `UserVideoUploadMeta`. Verwaist nach `UploadTtlDays` (7) ohne neues Stück → beim
  nächsten Anlegen desselben Kontos gelöscht; erledigte nach einem Tag.

Grenzen (`UserVideoOptions`/`UserVideoLimits`): Spur ≤ 4 GB, Stück ≤ 8 MiB (generische nginx-`/api/`-Grenze 15 MB reicht),
Untertitel ≤ 2 MB und ≤ 5 Sprachen, ≥ 20 GB frei auf dem Datenträger des Ordners (sonst 409 `video_disk_full`).
ffmpeg/ffprobe sind seit 1.178.0 im API-Image.

## Upload (RepCheck, `/api/extension/videos`, API-Token mit Scope `extension`, Drossel `extension-video` 120/min je Konto)

| Methode | Endpoint | Zweck |
|---|---|---|
| POST | `known` | `{ source, vimeoIds[] }` (≤ 500) → `{ known[] }` — schon fertige Videos überspringen |
| POST | `uploads` | `{ source, vimeoId, title, courseId?, courseTitle?, chapterId?, chapterTitle?, chapterNo?, lessonId?, lessonTitle?, lessonNo?, durationSec?, height?, tracks: ["video","audio"], markers?: [{id,title,startSec,endSec}] }` → Status. Gibt es das Video schon: `alreadyExists: true, videoId`; gibt es einen offenen Upload derselben Quelle + Vimeo-Kennung: derselbe `uploadId` mit `received` je Spur (Fortsetzen) |
| GET | `uploads/{id}` | Status `{ uploadId, state: uploading\|processing\|done\|failed, received: {video, audio}, subtitles[], videoId?, alreadyExists, error? }` — ein nach einem Neustart in `processing` hängender Upload wird hier neu eingereiht |
| PUT | `uploads/{id}/tracks/{video\|audio}?offset=N` | Rumpf roh (≤ 8 MiB). `offset` = bisher empfangene Bytes; kleiner und schon vorhanden → 200 ohne Schreiben (Überlappung wird abgeschnitten), größer → 409 `{ code: "offset_mismatch", received }`, Spur zu groß → 413 `video_too_large` |
| PUT | `uploads/{id}/subtitles?lang=` | WebVTT; die erste Sprache ist die Hauptspur (Transkript) |
| POST | `uploads/{id}/complete` | 202 `processing` → `UserVideoProcessingWorker` (eins zur Zeit) |
| DELETE | `uploads/{id}` | verwerfen (409 während `processing`) |

Eine Spur sind die Bytes eines abspielbaren Streams hintereinander: HLS-fMP4 = Init-Segment (`#EXT-X-MAP`) + Segmente,
MPEG-TS = Segmente, oder eine fertige mp4 (Import-Werkzeug). `UserVideoFinalizer`: `ffmpeg -c copy -movflags +faststart`
(Bild aus `video`, Ton aus `audio` bzw. aus `video`), dann ffprobe; Länge muss zu `durationSec` passen (±max(3 s, 2 %)),
sonst `failed` mit Grund. Danach Datei + Untertitel in den Ordner des Kontos, Transkript (`UserVideoVtt.ToText`) in die
Zeile, Upload-Spuren gelöscht. Doppelt (eindeutiger Index UserId+Source+VimeoId) → die vorhandene Zeile gilt.

## Lesen (`/api/user-videos`, JWT, nur eigene)

| Methode | Endpoint | Zweck |
|---|---|---|
| GET | `?source=&courseId=` | Liste (Kurs, Kapitel, Lektion sortiert) |
| GET | `summary` | `{ count, totalBytes }` — Menüpunkt „Meine Videos“ erscheint nur bei count > 0 (kein MenuRegistry-Eintrag) |
| GET | `for-course/{bookId}` | Videos zum Kurs: Buchdatei `<quelle>-u<konto>-<kurs>.pgn` (chessly-Kurs mit Ziel Kurs, Chessable-Kursbuch) |
| GET | `for-repertoire/{id}` | Videos zu einem EIGENEN Repertoire: Dateien `<quelle>-<kurs>.pgn` (chessly-Eröffnungskurse) |
| GET | `{id}` | `{ video, transcript, markers[] }` |
| GET | `access-token` | Ausweis `?t=` (12 h, DataProtection-Zweck `RookHub.UserVideos.Access.v1`) |
| GET | `{id}/video?t=` | mp4 mit Bereichsanfragen, `[AllowAnonymous]` nur wegen `<video src>`, Besitz je Anfrage, Drossel `ebook-file` |
| GET | `{id}/subtitles?lang=&t=` | WebVTT für `<track>` |
| DELETE | `{id}` | Zeile + Dateien |

## Oberfläche (1.180.0, `features/user-videos/`)

- `/my-videos` „Meine Videos“ (`authGuard`, `?v=<id>` öffnet ein Video, `/my-videos/:id` leitet dorthin um): Liste nach
  Quelle → Kurs → Kapitel, Player oben (`<video>` + `<track>` der Hauptspur, Ausweis `?t=`, Sprungmarken, Transkript),
  Löschen mit Rückfrage. Gestaltung: DESIGN 8.1.
- Menü: Trainings-Menü, nur wenn `summary.count > 0` (einmal je Anmeldung geladen).
- Panel „Videos zu diesem Kurs“ in Kurs-Detailseite (`for-course`) und Repertoire-Detailseite (`for-repertoire`) — nur
  mit Videos, Ladefehler still.

## Bereits auf dem Server geladene Videos übernehmen

`tools/user-videos/import.py` liest die `index.json` der Server-Sicherungen (`/srv/media/claude-sessions/chessly-videos`,
`…/chessable-videos`) und lädt jede fertige mp4 + VTT über genau dieses Upload-Protokoll hoch (Spur `video` = die mp4) —
damit gehören sie dem Konto des API-Tokens. Ohne `--apply` nur Probelauf. **Prod nur auf ausdrücklichen Zuruf.**
