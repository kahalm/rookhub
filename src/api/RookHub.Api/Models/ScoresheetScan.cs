namespace RookHub.Api.Models;

/// <summary>Stand einer Formular-Einlesung.</summary>
public enum ScoresheetScanStatus
{
    /// <summary>Hochgeladen, wartet auf den Worker.</summary>
    Pending = 0,
    /// <summary>Claude liest gerade (oder der Worker ist mittendrin abgestürzt — siehe <see cref="ScoresheetScan.StartedAt"/>).</summary>
    Running = 1,
    /// <summary>Fertig; die Partie liegt unter <see cref="ScoresheetScan.SavedGameId"/>.</summary>
    Done = 2,
    /// <summary>Gescheitert; <see cref="ScoresheetScan.Error"/> nennt den Grund als Code.</summary>
    Failed = 3,
}

/// <summary>
/// Ein hochgeladenes Foto eines Partieformulars und was daraus wurde (Menüpunkt „Partieformular
/// einlesen", 0.529.0). Claude liest das Bild, der Server prüft jeden Zug auf Legalität
/// (<see cref="Services.Scoresheet.ScoresheetResolver"/>), und das Ergebnis landet als normale gespeicherte
/// Partie (<see cref="SavedGame"/>, Quelle <c>scoresheet</c>) in „Meine Partien".
///
/// <para>Das FOTO bleibt hier liegen, auch nach dem Einlesen: die Partie verweist über
/// <see cref="SavedGameId"/> darauf, und ihr ⋮-Menü zeigt es an bzw. lädt es herunter — beim Korrigieren
/// ist das Original die einzige Quelle. In der Datenbank statt auf der Platte, damit es mit der Partie
/// gesichert, gelöscht und umgezogen wird und der Stack kein zusätzliches Volume braucht.</para>
/// </summary>
public class ScoresheetScan
{
    public int Id { get; set; }

    /// <summary>Wer hochgeladen hat; <c>null</c> = ohne Anmeldung über einen LeagueHub-Teilen-Link (dann gilt
    /// <see cref="AccessKey"/>).</summary>
    public int? UserId { get; set; }
    public AppUser? User { get; set; }

    /// <summary>Geheimer Schlüssel einer Einlesung OHNE Konto — nur wer ihn hat (der Browser, der hochgeladen hat), sieht
    /// und korrigiert sie. Wird beim Hochladen einmal ausgegeben.</summary>
    public string? AccessKey { get; set; }

    /// <summary>HMAC der IP-Adresse (nicht die Adresse selbst) — für die Grenze je IP bei Einlesungen ohne Konto. Wird
    /// nach zwei Tagen geleert.</summary>
    public string? AnonIpHash { get; set; }

    /// <summary>Die daraus entstandene Partie; <c>null</c>, solange gelesen wird oder wenn es scheiterte.
    /// Wird die Partie gelöscht, geht das Foto mit (Cascade).</summary>
    public int? SavedGameId { get; set; }
    public SavedGame? Game { get; set; }

    /// <summary>Das Foto (JPEG/PNG/WebP). Sehr große Uploads werden verkleinert abgelegt
    /// (<see cref="Services.Scoresheet.ScoresheetScanService.MaxStoredBytes"/>).</summary>
    public byte[] Photo { get; set; } = Array.Empty<byte>();

    /// <summary>MIME-Typ von <see cref="Photo"/>.</summary>
    public string ContentType { get; set; } = "image/jpeg";

    /// <summary>Originaler Dateiname (für den Download), ohne Pfad.</summary>
    public string? FileName { get; set; }

    /// <summary>Über wie viele Fotos das Formular geht (0.600.0, höchstens
    /// <see cref="Services.Scoresheet.ScoresheetScanService.MaxPages"/>). <see cref="Photo"/> ist Seite 1, die weiteren liegen in
    /// <see cref="Pages"/> — so blieb jede bestehende Einlesung, wie sie war.</summary>
    public int PageCount { get; set; } = 1;
    public List<ScoresheetScanPage> Pages { get; set; } = new();

    /// <summary>Weitere Fotos DERSELBEN Seite (0.736.0, Wunsch 2026-10-10: „zwei Fotos einer Partie, beide die gleiche Seite —
    /// vereinen für bessere Erkennung"). Das Hauptfoto der Seite bleibt <see cref="Photo"/> bzw. die <see cref="Pages"/>-Zeile;
    /// die Kästen der Lesung beziehen sich immer auf das Hauptfoto.</summary>
    public List<ScoresheetScanView> Views { get; set; } = new();

    /// <summary>Gewählte Notationssprache (<c>de</c>, <c>en</c>, …) oder <c>auto</c>.</summary>
    public string NotationLanguage { get; set; } = "auto";

    /// <summary>„Ich spielte": <c>white</c>, <c>black</c> oder <c>auto</c> (über die gelesenen Spielernamen und den
    /// Profilnamen, <see cref="Services.Scoresheet.ScoresheetScanService.GuessOwnerSide"/>).</summary>
    public string OwnerSide { get; set; } = "auto";

    public ScoresheetScanStatus Status { get; set; } = ScoresheetScanStatus.Pending;

    /// <summary>Wofür gelesen wird: <c>null</c> = „Meine Partien" (RookHub, es entsteht eine <see cref="SavedGame"/>),
    /// <see cref="PurposeLeague"/> = Vereins-Datenbank in LeagueHub (KEINE gespeicherte Partie — die Korrektur passiert
    /// dort, danach werden Foto und Lesung verworfen).</summary>
    public string? Purpose { get; set; }
    public const string PurposeLeague = "league";
    /// <summary>Nur bei <see cref="PurposeLeague"/>: der Verein, für dessen Vereins-Datenbank das Formular eingelesen wird
    /// (Mandanten-Schritt 2026-10-07); RookHubs eigene Einlesungen haben keinen.</summary>
    public int? ClubId { get; set; }

    /// <summary>Grund des Scheiterns als Code (<c>notConfigured</c>, <c>unreadable</c>, <c>noMoves</c>,
    /// <c>refused</c>, <c>failed</c>; <c>processing</c>/<c>readerFailed</c> = Fehler des Dienstes, nach außen <c>failed</c>) — die Seite
    /// formuliert ihn in der Sprache des Nutzers.</summary>
    public string? Error { get; set; }

    /// <summary>Letzte Antwort des Modells (JSON), zur Nachvollziehbarkeit.</summary>
    public string? TranscriptionJson { get; set; }

    /// <summary>Eine von außen übergebene Lesung (<c>POST /api/admin/scoresheets/{id}/reading</c>, 1.051.4), die angenommen,
    /// aber noch nicht aufgelöst und geprüft ist — der <see cref="Services.Scoresheet.ScoresheetScanWorker"/> macht das im
    /// Hintergrund und leert das Feld danach. Gesetzt nur bei <see cref="ScoresheetScanStatus.Running"/>; so übersteht die
    /// Lesung einen Abbruch des Aufrufers (Proxy-504 nach 60 s, Einlesung 145 am 29.11.) und einen Neustart.</summary>
    public string? ExternalReadingJson { get; set; }

    /// <summary>Ergebnis der Zugprüfung je Halbzug (JSON): was auf dem Formular stand, welcher Zug
    /// daraus wurde und wie sicher — die Korrekturseite markiert damit die unsicheren Züge.</summary>
    public string? ResolutionJson { get; set; }

    /// <summary>Welches Modell gelesen hat.</summary>
    public string? Model { get; set; }

    /// <summary>Wie oft der Worker angesetzt hat (ein Absturz mitten im Lesen zählt mit; ab drei ist Schluss).</summary>
    public int Attempts { get; set; }

    /// <summary>Wie viele Lese-Durchgänge beim Modell nötig waren (1 = auf Anhieb, mehr = Nachfragen).</summary>
    public int Rounds { get; set; }

    /// <summary>Beim Modell verbrauchte Eingabe-Tokens (alle Durchgänge, auch abgebrochene).</summary>
    public int InputTokens { get; set; }

    /// <summary>Beim Modell verbrauchte Ausgabe-Tokens (inklusive Nachdenken — das kostet wie Ausgabe).</summary>
    public int OutputTokens { get; set; }

    /// <summary>Kosten dieser Einlesung in Millionstel Dollar, nach den Preisen zum Zeitpunkt des Aufrufs
    /// (<see cref="Services.Scoresheet.ScoresheetBudget"/>). Daran hängen die Budgets je Nutzer und insgesamt.</summary>
    public long CostMicroUsd { get; set; }

    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime? StartedAt { get; set; }
    public DateTime? FinishedAt { get; set; }
}

/// <summary>
/// Seite 2 und folgende eines Partieformulars über mehrere Fotos (0.600.0) — eine lange Partie passt oft nicht auf
/// ein Blatt. Seite 1 bleibt <see cref="ScoresheetScan.Photo"/>. Geht mit der Einlesung (Cascade) und mit dem Foto
/// (<see cref="Services.Scoresheet.ScoresheetScanService.DetachWithoutLoading"/> räumt die Seiten ab).
/// </summary>
public class ScoresheetScanPage
{
    public int Id { get; set; }
    public int ScoresheetScanId { get; set; }
    public ScoresheetScan? Scan { get; set; }

    /// <summary>Seitennummer, ab 2.</summary>
    public int Page { get; set; }

    public byte[] Photo { get; set; } = Array.Empty<byte>();
    public string ContentType { get; set; } = "image/jpeg";
    public string? FileName { get; set; }
}

/// <summary>
/// Aufbewahrte Liga-Einlesung (0.655.0, Wunsch 2026-10-04: „merk dir in Zukunft das Bild und die Erkennung für
/// Optimierungen, vorerst für 365 Tage"). Beim Abschließen (übernommen ODER verworfen) kopiert
/// <c>ScoresheetScanService.CloseLeagueScanAsync</c> je Seite das Foto hierher, auf Seite 1 dazu die Antwort des Modells, den
/// Stand der Auflösung und — wenn übernommen — die gespeicherte PGN (= was der Mensch daraus gemacht hat). Nur für die
/// Auswertung durch die Betreiber, nirgends in der Oberfläche. Nach <see cref="ExpiresAt"/> gelöscht; mit der Einlesung
/// (Konto gelöscht) per Cascade ebenso.
/// </summary>
public class ScoresheetScanArchive
{
    public int Id { get; set; }
    public int ScoresheetScanId { get; set; }
    public ScoresheetScan? Scan { get; set; }
    /// <summary>Seite, ab 1.</summary>
    public int Page { get; set; }
    /// <summary>0 = Hauptfoto der Seite, ab 1 die weiteren Fotos derselben Seite (<see cref="ScoresheetScanView"/>, 0.756.0) —
    /// vorher fielen sie beim Übernehmen weg, und „Korrigieren" zeigte vom zweiten Exemplar nichts mehr.</summary>
    public int View { get; set; }
    public byte[] Photo { get; set; } = Array.Empty<byte>();
    public string ContentType { get; set; } = "image/jpeg";
    /// <summary>Nur Seite 1: Antwort des Modells (wie <see cref="ScoresheetScan.TranscriptionJson"/>).</summary>
    public string? TranscriptionJson { get; set; }
    /// <summary>Nur Seite 1: Stand der Auflösung (wie <see cref="ScoresheetScan.ResolutionJson"/>).</summary>
    public string? ResolutionJson { get; set; }
    /// <summary>Nur Seite 1 und nur übernommen: die PGN, wie sie in die Vereins-Datenbank ging.</summary>
    public string? FinalPgn { get; set; }
    /// <summary>Die Vereinspartie, die daraus wurde (0.660.0) — damit „Korrigieren" Foto und Lesung wieder zeigt, solange
    /// der Eintrag aufbewahrt wird. Nur Seite 1 und nur übernommen.</summary>
    public int? LeagueClubGameId { get; set; }
    /// <summary><c>saved</c> oder <c>discarded</c>.</summary>
    public string Outcome { get; set; } = "saved";
    public string? Model { get; set; }
    public string? NotationLanguage { get; set; }
    public DateTime ArchivedAt { get; set; }
    public DateTime ExpiresAt { get; set; }
}

/// <summary>
/// Ein weiteres Foto einer Formular-Seite (0.736.0): dieselbe Seite noch einmal fotografiert (anderes Licht, anderer
/// Winkel). Der Leser vergleicht unklare Einträge mit ihm; die Kästen gehören zum Hauptfoto. Geht mit der Einlesung
/// (Cascade) und mit dem Foto (<see cref="Services.Scoresheet.ScoresheetScanService.RemoveViewsWithoutLoading"/>).
/// </summary>
public class ScoresheetScanView
{
    public int Id { get; set; }
    public int ScoresheetScanId { get; set; }
    public ScoresheetScan? Scan { get; set; }

    /// <summary>Seite, zu der das Foto gehört (ab 1).</summary>
    public int Page { get; set; }

    /// <summary>Nummer des Fotos auf der Seite, ab 1 (0 ist das Hauptfoto).</summary>
    public int View { get; set; }

    public byte[] Photo { get; set; } = Array.Empty<byte>();
    public string ContentType { get; set; } = "image/jpeg";
    public string? FileName { get; set; }
}
