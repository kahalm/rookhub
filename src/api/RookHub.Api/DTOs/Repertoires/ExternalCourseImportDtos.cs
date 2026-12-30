namespace RookHub.Api.DTOs.Repertoires;

/// <summary>
/// Kurs einer anderen Lernseite als fertiges PGN (RepCheck, „Kurs holen" auf chessiverse.com) — wird als Repertoire
/// abgelegt. <see cref="Source"/> ist eine feste Liste (<c>chessiverse</c>, <c>chesscom</c>), <see cref="CourseId"/> die Kennung des Kurses auf
/// der Quellseite (dort der shortName aus der URL); beide zusammen bestimmen die Datei, die ein erneutes Holen ersetzt.
/// </summary>
public class ExternalCourseImportInputDto
{
    public string Source { get; set; } = string.Empty;
    public string CourseId { get; set; } = string.Empty;
    public string? CourseName { get; set; }
    /// <summary>Art des Repertoires beim ersten Holen: <c>opening</c> (Standard), <c>middlegame</c>, <c>endgame</c> (1.170.0, Chessly).</summary>
    [System.ComponentModel.DataAnnotations.MaxLength(20)]
    public string? Kind { get; set; }
    /// <summary>
    /// Wohin der Kurs kommt (1.173.0): <c>repertoire</c> (Standard, auch leer) oder <c>course</c> = persönlicher RookHub-Kurs
    /// (Kapitel aus [Black], eine Aufgabe je Partie; Chessly-Taktik-/Mittelspiel-/Endspielkurse). Anderes → 400.
    /// </summary>
    [System.ComponentModel.DataAnnotations.MaxLength(20)]
    public string? Target { get; set; }
    public string Pgn { get; set; } = string.Empty;
    /// <summary>
    /// RepCheck-Einstellung „Neue Repertoires automatisch für die Prüfung verwenden" (1.179.0): <c>true</c> markiert ein dabei NEU
    /// angelegtes Eröffnungs-Repertoire für die Erweiterung. Nie bei Updates; fehlt das Feld (ältere RepCheck), bleibt es aus.
    /// </summary>
    public bool? UseForExtension { get; set; }

    /// <summary>
    /// Teil-Upload (1.177.0, RepCheck ≥ 1.84.0): ein großer Kurs kommt in <see cref="Parts"/> Anfragen mit derselben
    /// <see cref="UploadId"/>; der Text des Teils steht in <see cref="PgnPart"/>, <see cref="Pgn"/> bleibt leer — ein älterer
    /// Server lehnt so einen Teil mit 400 ab, statt ein Bruchstück als ganzen Kurs zu speichern. Fehlen die Felder, ist die
    /// Anfrage wie bisher der ganze Kurs.
    /// </summary>
    [System.ComponentModel.DataAnnotations.MaxLength(64)]
    public string? UploadId { get; set; }
    /// <summary>Nummer des Teils, ab 0.</summary>
    public int? Part { get; set; }
    /// <summary>Anzahl der Teile (2 … 64, ExternalCourseUploadStore.MaxParts).</summary>
    public int? Parts { get; set; }
    /// <summary>Text dieses Teils; die Teile in Nummernfolge aneinandergehängt ergeben das PGN.</summary>
    public string? PgnPart { get; set; }
}

/// <summary>
/// Ergebnis: wo der Kurs liegt (Repertoire ODER Kurs, je nach <see cref="Target"/>), ob er neu ist und ob sich etwas geändert hat.
/// Ziel <c>course</c>: <see cref="RepertoireId"/> ist <c>null</c>, <see cref="CourseId"/> die Id des RookHub-Kurses (<c>/courses/{id}</c>).
/// Ziel <c>repertoire</c>: umgekehrt.
/// </summary>
public class ExternalCourseImportResultDto
{
    /// <summary><c>repertoire</c> oder <c>course</c> (1.173.0).</summary>
    public string Target { get; set; } = "repertoire";
    public int? RepertoireId { get; set; }
    /// <summary>Id des RookHub-Kurses (Buch) bei Ziel <c>course</c>, sonst <c>null</c>.</summary>
    public int? CourseId { get; set; }
    public string Name { get; set; } = string.Empty;
    /// <summary>Repertoire wurde neu angelegt (erstes Holen dieses Kurses).</summary>
    public bool Created { get; set; }
    /// <summary>Inhalt gleich dem gespeicherten — nichts geschrieben.</summary>
    public bool Unchanged { get; set; }
    /// <summary>Partien (Kapitel) im gesendeten PGN.</summary>
    public int Games { get; set; }
    /// <summary>Ziel <c>course</c>: Aufgaben (ohne Info-Linien) im Kurs nach dem Import; sonst <c>null</c>.</summary>
    public int? Lines { get; set; }
    /// <summary>Ziel <c>course</c>: Partien, die der Import verworfen hat (keine spielbare Hauptlinie, kein [Round] …); sonst <c>null</c>.</summary>
    public int? Invalid { get; set; }
    /// <summary>Ziel <c>course</c>, erneutes Holen: neu dazugekommene Linien; sonst <c>null</c>.</summary>
    public int? Added { get; set; }
    /// <summary>Ziel <c>course</c>, erneutes Holen: vorhandene Linien, die im gesendeten PGN fehlen — sie bleiben samt
    /// Fortschritt; sonst <c>null</c>.</summary>
    public int? Kept { get; set; }
    /// <summary>Teil-Upload (1.177.0): Teil angenommen, es fehlen noch welche — nichts importiert.</summary>
    public bool Pending { get; set; }
    /// <summary>Teil-Upload: so viele Teile liegen schon vor (von <see cref="Parts"/>); sonst <c>null</c>.</summary>
    public int? Received { get; set; }
    public int? Parts { get; set; }
}

/// <summary>Gespeicherter Stand eines Kurses (GET /api/extension/course-import): die Kursdatei, wie sie zuletzt kam.</summary>
public class ExternalCourseStoredDto
{
    public bool Found { get; set; }
    /// <summary>Wo der gefundene Stand liegt: <c>repertoire</c> oder <c>course</c> (1.173.0); <c>null</c> wenn nichts da.
    /// Gibt es beides, gilt der jüngere.</summary>
    public string? Target { get; set; }
    public int? RepertoireId { get; set; }
    /// <summary>Id des RookHub-Kurses bei <see cref="Target"/> <c>course</c>.</summary>
    public int? CourseId { get; set; }
    public string? Name { get; set; }
    public string? Pgn { get; set; }
    /// <summary>Partien (Varianten/Kapitel) in der Datei.</summary>
    public int Games { get; set; }
    /// <summary>SHA-256 (hex, klein) des gespeicherten PGN als UTF-8 (1.177.0): RepCheck vergleicht vor einem großen Upload und
    /// schickt nichts, wenn der Stand gleich ist. Mit <c>meta=true</c> kommt nur er, ohne <see cref="Pgn"/>.</summary>
    public string? Hash { get; set; }
    /// <summary>Länge des gespeicherten PGN in Zeichen (1.177.0).</summary>
    public int? Length { get; set; }
}

/// <summary>
/// RepCheck hat beim „Kurs holen" auf einer anderen Lernseite (chess.com-Kurse) eine unerwartete Antwort bekommen und den
/// Abruf gestoppt (RepCheck ≥ 1.77.0, old.chessly.com ≥ 1.79.0) — Gegenstück zu ChessableUnexpectedResponseInputDto. Endpunkt = Name der
/// Methode auf der Quellseite (feste Liste im Controller).
/// </summary>
public class ExternalCourseUnexpectedResponseInputDto
{
    [System.ComponentModel.DataAnnotations.Required, System.ComponentModel.DataAnnotations.MaxLength(20)]
    public string Source { get; set; } = string.Empty;
    [System.ComponentModel.DataAnnotations.Required, System.ComponentModel.DataAnnotations.MaxLength(100)]
    public string CourseId { get; set; } = string.Empty;
    [System.ComponentModel.DataAnnotations.MaxLength(300)]
    public string? CourseName { get; set; }
    [System.ComponentModel.DataAnnotations.Required, System.ComponentModel.DataAnnotations.MaxLength(40)]
    public string Endpoint { get; set; } = string.Empty;
    [System.ComponentModel.DataAnnotations.MaxLength(40)]
    public string? VariationId { get; set; }
    public int? Status { get; set; }
    /// <summary>http, json, error, shape oder challenge (Cloudflare-Prüfseite).</summary>
    [System.ComponentModel.DataAnnotations.MaxLength(10)]
    public string? Reason { get; set; }
    [System.ComponentModel.DataAnnotations.MaxLength(300)]
    public string? Message { get; set; }
    /// <summary>Anfang der Antwort — RepCheck entfernt vorher E-Mail- und IP-Adressen.</summary>
    [System.ComponentModel.DataAnnotations.MaxLength(2000)]
    public string? Snippet { get; set; }
    [System.ComponentModel.DataAnnotations.MaxLength(20)]
    public string? ExtensionVersion { get; set; }
}
