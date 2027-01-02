# Speicherdauer — Fristen je Datenart

Übersicht aller heute laufenden Aufbewahrungsfristen der RookHub-API (Stand 2026-12-25, Codereview 2026-09-29 O-7) —
Grundlage für den Abschnitt „Speicherdauer“ der Datenschutzerklärung. Neue Frist ⇒ hier eine Zeile UND eine in
`features/legal/privacy-periods.ts` (Texte `legal.privacy.periods.*`). `PrivacyPeriodsDocTests` ordnet jede Zeile dieser
Seite einer Zeile der Datenschutzseite zu; was dort bewusst fehlt, steht im Test mit Begründung.

Der tägliche Aufräumlauf ist `AnonymousDataRetentionService` (PeriodicWorker, Startlauf sofort, dann alle 24 h, **nicht**
pausierbar; jede Datenart in eigenem Versuch). Konfiguration im Abschnitt `Retention` (`RetentionOptions`, Umgebung
`Retention__AnonymousDays=…`); fehlender, ungültiger oder Wert ≤ 0 = Vorgabe. Gelöscht wird portionsweise (≤ 1 000 Zeilen
je DELETE), ohne große Spalten zu laden.

## Daten ohne Konto (anonym)

| Datenart | Frist / Deckel | Job | Config-Schlüssel (Vorgabe) |
|---|---|---|---|
| Endless-Spielstände + -Läufe (`EndlessProgresses`, `EndlessSessions`, `UserId` leer) | 60 Tage ohne Berührung; Gesamtdeckel beim Schreiben | Aufräumlauf | fest (`AnonymousEndlessMaxAge`) |
| Punktepartien ohne Konto (`GuessSessions` + `GuessMoves`) | 90 Tage ab Ende (sonst Start); je Senke höchstens N, älteste zuerst | Aufräumlauf | `Retention:AnonymousDays` (90), `Retention:AnonymousCap` (200 000) |
| Buch-/Tagespuzzle-Versuche ohne Konto (`BookPuzzleAttempts`) | 90 Tage; Deckel wie oben | Aufräumlauf | dieselben |
| Versuche an geteilten Puzzles ohne Konto (`SharedPuzzleAttempts`, Kennung `s:…`) | 90 Tage; Deckel wie oben | Aufräumlauf | dieselben |
| Puzzle-Versuche ohne Konto (`PuzzleAttempts`) | 90 Tage; Deckel wie oben | Aufräumlauf | dieselben |
| „+“-Markierungen ohne Konto samt Schlagworten/Kommentar (`MarkedPositions`) und ihre Notiz-Fassungen (`MarkedPositionNoteRevisions`, `UserId` leer) | 90 Tage ab Anlegen; Deckel wie oben (R4-003, `AnonymousMarkRetention`); Schreibwege je Adresse gedrosselt (`anonymous-puzzle`) | Aufräumlauf | dieselben |
| getReview-Linien der Extension ohne Konto (`AnonymousChessableReviewLines`) | 90 Tage; uids ohne verknüpftes Konto 14 Tage | Aufräumlauf | fest |
| Liga-Entwürfe über Teilen-Link (`LeagueClubDrafts`, `UserId` leer) | 30 Tage ohne Bewegung; 5 je Anschluss (IPv6: /64), Gesamtdeckel | beim Anlegen/Auflisten | `Retention:AnonymousLeagueDraftsCap` (500); Frist fest |
| Formular-Einlesungen ohne Konto (Liga, Teilen-Link), nie übernommen | Foto + Lesung nach 14 Tagen geleert (Zeile bleibt fürs Kontingent) | Aufräumlauf | `Retention:ScoresheetOpenAnonymousDays` (14) |
| IP-Vermerk der Einlesungen ohne Konto (`ScoresheetScans.AnonIpHash`, HMAC) | 2 Tage | beim nächsten anonymen Upload | fest |
| Stapel-Uploads ohne Konto (Teilen-Link: `LeagueBatchUploads` + `LeagueBatchUploadFiles`) | 14 Tage ab Anlegen, auch abgeschlossene; nicht abgeschlossene 3 Tage (nicht, solange in den letzten 24 h ein Bild kam). Bleibt, solange eine Einlesung daraus wartet oder läuft. Höchstens 5 GB zusammen | Aufräumlauf (`LeagueBatchRetention`) | `Retention:LeagueBatchAnonymousDays` (14), `Retention:LeagueBatchOpenDays` (3) |
| IP-Vermerk der Stapel-Uploads ohne Konto (`LeagueBatchUploads.AnonIpHash`, HMAC) | 2 Tage (Bilder nimmt der Stapel nur 24 h an) | Aufräumlauf und beim nächsten Stapel ohne Konto | fest (`LeagueBatchRetention.IpHashFor`) |
| E-Book-Uploads ohne Konto (Datei, Titelbild, Lesestände) | 30 Tage; Lesestände (`EbookAnonymousProgresses`) höchstens N, älteste zuerst | `EbookAnonymousCleanupWorker` (stündlich) | `Ebooks:AnonymousRetentionDays` (30), `Retention:AnonymousCap` (200 000) |
| Geteilte Live-Ansichten (`SharedLiveViews`, mit und ohne Konto: Turnier, Ansicht, Hash des Bearbeitungsschlüssels; mit Konto die Konto-Id) | 30 Tage ohne Aufruf; Gesamtdeckel 50 000 (zuerst Ansichten ohne Konto, darin die am längsten nicht gesehenen); mit Konto außerdem bei Kontolöschung | Aufräumlauf (`SharedLiveViews.PruneAsync`) | `Retention:LiveViewDays` (30), `Retention:LiveViewCap` (50 000) |
| Analyseräume (`AnalysisRooms`, mit und ohne Konto: Ausgangsstellung, Zugbaum, Name beim letzten Zug, Hash des Bearbeitungsschlüssels, mit Konto die Konto-Id des Besitzers; in `NotesJson` Kommentare mit Text, Name, Zeitpunkt, Teilnehmer-Kennung und bei Anmeldung der Konto-Id des Schreibers, Zeichnungen, Farbe und Token-Hash je Teilnehmer mit Schreibrecht) | Gast-Räume (ohne Konto angelegt): 7 Tage ohne Aktivität, Gesamtdeckel 50 000 Räume und 1 GB (ab neun Zehnteln räumt der Lauf auf drei Viertel: zuerst Räume ab 64 KB, darin die am längsten unbenutzten). Räume mit Besitzer-Konto (samt Name und Mitgliedschaften `AnalysisRoomMembers`, 1.103.0): bis der Besitzer löscht oder bei Kontolöschung des Besitzers; Kommentare und Zeichnungen anderer Teilnehmer bleiben so lange im Raum, auch nach deren Kontolöschung — dann ohne Name und Konto-Id, ebenso der Name beim letzten Zug (löschen können sie Schreiber, Leiter und Besitzer, ohne Namen nur die letzten beiden). Wer im Raum ist (Namen), steht nur im Speicher | Aufräumlauf (`AnalysisRoomService.PruneAsync`) | `Retention:AnalysisRoomDays` (7), `Retention:AnalysisRoomCap` (50 000), `Retention:AnalysisRoomGuestMegabytes` (1024) |
| Abschiedsseite von RepCheck (`ExtensionUninstallFeedbacks`: Installations-Kennung — war RepCheck verbunden, darüber dem Konto zuordenbar —, Grund, Freitext ≤ 500, Version, Browser, Sprache; die IP des Aufrufs steht nur in den Server-Protokollen, siehe unten) und Installations-Kennungen ohne Konto (`ExtensionInstalls`) | 400 Tage ab letzter Änderung; je Tabelle höchstens N, älteste zuerst | Aufräumlauf (`ExtensionUsage.PruneAsync`) | fest (`ExtensionUsage.RetentionDays`), `Retention:AnonymousCap` (200 000) |
| Besucher-Herkunft (`VisitorDays`: Tag, Pseudonym, Oberfläche, Land, Aufrufe — mit und ohne Konto, ohne IP) | 400 Tage | Aufräumlauf (`VisitorOriginRetention`) | `Retention:VisitorDays` (400) |

## Daten mit Konto

| Datenart | Frist | Job | Config-Schlüssel (Vorgabe) |
|---|---|---|---|
| Benachrichtigungen (gelesen) | 180 Tage | `NotificationRetentionScheduler` (05:00 UTC) | fest (`NotificationService.SeenRetention`) |
| Wartende der Glocke „Analyse fertig“ (`GameAnalysisWatchers`) | bis zur Glocke, liegengebliebene 60 Tage | `NotificationRetentionScheduler` (05:00 UTC) | fest (`GameAnalysisWatchers.StaleAfter`) |
| Admin-/Direktnachrichten (gelesen) | 365 Tage; ungelesene bleiben | Aufräumlauf | `Retention:MessagesDays` (365) |
| Formular-Einlesungen, gescheitert | Foto + Lesung nach 30 Tagen geleert (Zeile bleibt fürs Kontingent) | Aufräumlauf | `Retention:ScoresheetFailedDays` (30) |
| Formular-Einlesungen, übernommen (RookHub) | Foto bleibt bei der Partie; geht mit der Partie, dem Konto oder per `DELETE /api/scoresheets/{id}` | — | — |
| „Stellung aus Bild“ (`BoardPhotoReads`: Konto, Zeitpunkt, Tokens, Kosten) — das Bild selbst liegt nur während der Anfrage im Arbeitsspeicher | bis zur Kontolöschung, danach ohne Konto-Bezug (Abrechnung) | `AnalysisDataEraser` leert `UserId` | — |
| Stapel-Uploads mit Konto (`LeagueBatchUploads` + `LeagueBatchUploadFiles`) | nicht abgeschlossen: 3 Tage. Abgeschlossen, noch nicht erledigt: bleibt. Erledigt: 90 Tage nach „Erledigt“, wenn jedes Bild unverändert im Formular-Archiv liegt (Archivzeilen der Einlesungen aus `ReadScanIds`, Vergleich per SHA-256), sonst 365 Tage. Bleibt, solange eine Einlesung daraus wartet oder läuft | Aufräumlauf (`LeagueBatchRetention`) | `Retention:LeagueBatchOpenDays` (3), `Retention:LeagueBatchDoneArchivedDays` (90), `Retention:LeagueBatchDoneDays` (365) |
| Formular-Archiv der Liga-Einlesungen (`ScoresheetScanArchives`) | 365 Tage | Aufräumlauf (und beim Abschluss einer Liga-Einlesung) | fest (`ScoresheetScanService.ArchiveRetention`) |
| Gemeinsame Anmeldung (`SharedSessionService`) | 30 Tage | Ablauf beim Prüfen | fest |
| Discord-Verknüpfungs-Token | 30 Tage | Ablauf beim Prüfen | `Discord:LinkTokenMaxAgeDays` (30) |
| ClubHub-Verknüpfungscode | 14 Tage | Ablauf beim Prüfen | fest |
| Passwort-Reset-Codes (`PasswordResetTokens`, Hash + Zeitstempel; gültig 1 h, Admin-Link 24 h) | 7 Tage nach Verbrauch bzw. Ablauf | Aufräumlauf | fest (`OneTimeCodeRetention.MaxAgeAfterEnd`) |
| Übergabe-Codes zwischen den Oberflächen (`AuthHandoffTokens`, gültig 60 s) | 7 Tage nach Verbrauch bzw. Ablauf (außerdem beim nächsten Sprung desselben Kontos) | Aufräumlauf | fest (`OneTimeCodeRetention.MaxAgeAfterEnd`) |
| Rechenzeit aus Real Chess Training (`RctTrainingDays`: Konto, Tag, Sekunden) | bis zur Kontolöschung (`TrainingDataEraser.ActivitiesAsync`); Trennen in RCT beendet nur den Zuwachs | — | fest |
| Zähler des Endspieltrainers je Übung und Gerät mit zufälliger Gerätekennung (`EndgameProgresses`) samt Schaltern und Auswahl (`EndgameSettings`) und Stand der übernommenen Änderungen je Gerät (`EndgameDevices`) | bis zur Kontolöschung (`TrainingDataEraser.ActivitiesAsync`) | — | fest |
| Ausgeblendete Abweichungen aus „Partien prüfen“ (`RepertoireGameCheckHides`: Farbe, Stellung, Zug) | bis zur Kontolöschung (`RepertoireDataEraser`); höchstens 2000 je Konto, dann fällt die älteste weg | — | fest (`RepertoireGameCheckService.MaxHidden`) |
| Als Wiederholung gewertete Partien (`RepertoireCountedGames`: Kennung, Spieler, Ergebnis, Datum, Änderungen am Lernstand) samt Einstellung (`RepertoireGameCountSettings`) | bis zur Kontolöschung (`RepertoireDataEraser`); höchstens 2000 je Konto, dann fällt die älteste weg | — | fest (`RepertoireCountedGamesService.MaxKept`) |
| Spielzeit auf Lichess/chess.com (`OnlineGameTimes`: Konto, Tag, Kategorie, Sekunden, Partienzahl; ab 1. Jänner des Jahres, in dem der Abruf begann) samt Abruf-Stand (`PlayTimeSyncs`) | bis zur Kontolöschung (`TrainingDataEraser.ActivitiesAsync`); ein anderer Benutzername im Profil löscht die Zeiten der Plattform | — | fest |
| Chessable-Trainingszeit der Extension (`ChessableActivities`) | bis zur Kontolöschung (Tracker- und Kurs-Verlauf); Zuwachs je Tag gedeckelt: 24 h Zeit, 1 500 Häppchen | beim Schreiben (R4-019) | fest (`TrainingCaps`) |
| Durchsatz je Engine (`EngineThroughputBuckets`, Zähler je 10 min, kein Personenbezug außer der Engine-Kennung) | 8 Tage | `EngineBrokerMaintenanceService` (stündlich, `EngineThroughputRecorder.FlushAsync`) | fest (`EngineThroughputBucket.RetentionDays`) |
| Trainerstunden (`TrainingLessons` samt Partien, Segmenten mit Trainerkommentar und Rohtranskript, Fragen, Notizen) und der Übungsstand (`TrainingSegmentProgress`) | bis zur Kontolöschung (`TrainingDataEraser.TrainingLessonsAsync`); ein Re-Import desselben Datums ersetzt die Inhalte, der Übungsstand bleibt | — | — |
| RepCheck-Nutzungstrichter: Meilensteine (`ExtensionMilestones`, erste Zeitpunkte je Stufe + Browser) und Installations-Kennungen mit Konto (`ExtensionInstalls`) | bis zur Kontolöschung (Fremdschlüssel: Meilensteine gelöscht, Kennung ohne Konto → dann 400 Tage) | — | — |
| RepCheck-Aktivitätstage (`ExtensionActivityDays`: Konto, Datum) | 400 Tage, sonst bis zur Kontolöschung | Aufräumlauf (`ExtensionUsage.PruneAsync`) | fest (`ExtensionUsage.RetentionDays`) |
| Abspielstand in Videos aus geteilten Kursen (`UserVideoSharedProgress`: Konto, Video, Stelle, gesehen am) | bis der Besitzer das Video löscht oder eines der beiden Konten gelöscht wird (`UserVideoDataEraser`); nach dem Ende der Freigabe nicht abrufbar | — | — |
| Video-Listen der Kurse (`UserCourseVideoLists`: Vimeo-Kennungen, Titel, Kapitel; auch Gastprofile) samt Merker, was davon in die gemeinsame Ablage ging (`UserCourseVideoReports`) | bis zur Kontolöschung (`UserVideoDataEraser`); Gastprofil: zieht bei der Übernahme ins Konto, der Rest geht mit diesem | — | — |
| Gemeinsame Kursvideo-Kennungen (`CourseVideoNumbers`: Vimeo-Kennungen, Dauern, Zahl der Meldungen; ohne Kontobezug) | unbegrenzt, auch nach Löschung der meldenden Konten | — | — |
| Partie-Analysen des Kontos (`GameAnalyses` samt Stellungen) | bis zur Kontolöschung (`AnalysisDataEraser`). Haben andere eine Punktepartie darauf gespielt, bleibt eine LEERE Zeile (ohne PGN, Namen, Titel, Stellungen, Texte; `Failed`, nicht öffentlich), damit deren Ergebnis bleibt; laufende Sitzungen anderer enden | — | — |
| Fertige Analysen von Meister-, Vereins- und Liga-Partien (`Origin` Library/Club/League) | bleiben, auch wenn das Konto der Haus-Engine gelöscht wird (gehören keinem Konto); unfertige gehen und werden vom Stapel neu angelegt | — | — |
| Übernommene Gastprofile (`AppUsers.GuestMergedIntoUserId`) samt der Kopien, die bei der Übernahme am Gast bleiben | bis zur Löschung des übernehmenden Kontos: sie werden mit ihm gelöscht, auch über mehrere Stufen | — | — |
| Im Browser gerechnete Bewertungen im Gesamtbaum (`PositionEvaluations`: Konto, Hash der Stellung, Wert, Tiefe, Engine) | bis zur Kontolöschung (`AnalysisDataEraser`); höchstens 20 000 je Konto, die am längsten nicht aktualisierten zuerst | beim Speichern | fest (`PositionEvaluationService.MaxPerUser`) |
| Bewertungen aus dem Lichess-Download (Datei `LichessEvals__File` bzw. `PositionEvaluations` ohne Konto, `Source` = 1; CC0, ohne Kontobezug) | unbegrenzt | von Hand mit `tools/lichess-evals`, ein neuer Lauf ersetzt die ganze Datei, in der Tabelle nur flachere Werte | — |
| Konto selbst | bis zur Löschung durch den Nutzer (Kontolöschung räumt alles Zugehörige, in EINER Transaktion: ganz oder gar nicht) | — | — |

## Außerhalb der Datenbank

| Datenart | Frist | Wo | Einstellung |
|---|---|---|---|
| Logs (IP, Nutzername, User-Agent) in Elasticsearch: `rookhub`, `crawler`, `piratechess` | 90 Tage nach Rollover (+ ≤ 7 Tage) | ILM-Policy `rookhub-logs-retention` — **Prod: erst nach Betreiber-Schritt aktiv** ([log-retention.md](../log-retention.md)) | `ILM_DAYS` in `scripts/es/ilm-apply.sh` |
| Videos und JSON-Dateien der Trainerstunden | nicht von RookHub verwaltet: nur lesend eingehängt, bleiben auch nach Kontolöschung liegen (`TrainingVideos:VideoRoot`/`DataRoot`) | Host-Ordner `/srv/media/claude-sessions/schachvideos/` | — |
| Datenbank-Sicherungen | 14 Tage (Standard) | `scripts/backup-db.sh` ([backup.md](../backup.md)) | `RETENTION_DAYS` |

Verwandt: [hintergrundjobs-pause.md](hintergrundjobs-pause.md) (welche Dienste der Admin-Schalter anhält — die Fristen nicht),
[partieformular-einlesen.md](partieformular-einlesen.md) (Löschweg der Formular-Fotos).
