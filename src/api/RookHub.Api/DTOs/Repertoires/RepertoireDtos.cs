using System.ComponentModel.DataAnnotations;
using RookHub.Api.Models;

namespace RookHub.Api.DTOs.Repertoires;

public class RepertoireDto
{
    public int Id { get; set; }
    public string Name { get; set; } = string.Empty;
    public string? Description { get; set; }
    public bool IsPublic { get; set; }
    public RepertoireKind Kind { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateTime UpdatedAt { get; set; }
    public int FileCount { get; set; }
    public bool UseForExtension { get; set; }
    /// <summary>Wie <see cref="Repertoire.UseForPreparation"/>; bei geteilten immer <c>false</c>.</summary>
    public bool UseForPreparation { get; set; }
    /// <summary>Wie <see cref="Repertoire.UseForReview"/>; bei geteilten immer <c>true</c>.</summary>
    public bool UseForReview { get; set; } = true;

    /// <summary>Jetzt fällige Linien des Aufrufers; <c>null</c> = <see cref="UseForReview"/> ist aus.</summary>
    public int? DueCount { get; set; }

    /// <summary>Farben der Linien, für den Filter der Übersicht: <c>w</c>, <c>b</c>, <c>both</c> oder <c>null</c> (unbekannt). Festgelegte
    /// Farben gehen vor.</summary>
    public string? LineColor { get; set; }

    /// <summary>„Eigene Änderungen sperren“ (<see cref="Repertoire.OwnEditsLocked"/>); bei geteilten immer <c>false</c>.</summary>
    public bool OwnEditsLocked { get; set; }

    /// <summary>Gesperrt, eigene Züge gehen trotzdem in die Ergänzung (<see cref="Repertoire.OwnLinesAllowed"/>).</summary>
    public bool OwnLinesAllowed { get; set; }

    /// <summary>Empfänger sehen die Ergänzung nicht (<see cref="Repertoire.OwnLinesPrivate"/>); bei geteilten immer <c>false</c>.</summary>
    public bool OwnLinesPrivate { get; set; }

    /// <summary>Schreibziel (<see cref="Repertoire.WriteTarget"/>); bei geteilten immer <c>none</c>.</summary>
    public RepertoireWriteTarget WriteTarget { get; set; }

    /// <summary>Festgelegte Trainingsfarbe <c>w</c>/<c>b</c> (<see cref="Repertoire.Color"/>), <c>null</c> = automatisch.</summary>
    public string? Color { get; set; }

    /// <summary>SHOWSTOPPER wie bei <see cref="CourseListItemDto.NeedsReimport"/>: veraltet und hier nicht
    /// aufbereitbar (Chessable-Repertoire ohne moderne Marker, während der eigene Chessable-Weg aus ist).
    /// Die Liste zeigt ein (!) — ein neuer Abruf über die RepCheck-Erweiterung bringt es auf Stand.</summary>
    public bool NeedsReimport { get; set; }
    public string? ChessableCourseId { get; set; }

    /// <summary><c>true</c> = dieses Repertoire wurde von einem anderen Nutzer mit mir geteilt
    /// (ich bin nicht der Besitzer). Steuert die Sektion „Mit mir geteilt" + das „von X"-Badge.</summary>
    public bool IsShared { get; set; }

    /// <summary>Aus der Gegnervorbereitung entstanden (<c>PrepHistoryService.IsPreparation</c>); bei geteilten immer <c>false</c>.</summary>
    public bool IsPreparation { get; set; }

    /// <summary>Benutzername des Teilenden, wenn <see cref="IsShared"/> — für das „von X"-Badge.</summary>
    public string? SharedByUsername { get; set; }

    /// <summary>Wann der aufrufende Nutzer zuletzt eine Linie dieses Repertoires trainiert hat (jüngstes
    /// <c>RepertoireCardState.LastReviewedAt</c>), <c>null</c> = nie. Für den Bereich „Letzte Woche" der Liste.</summary>
    public DateTime? LastTrainedAt { get; set; }
}

/// <summary>Eingabe von <c>PUT /api/repertoires/{id}/write-target</c>.</summary>
public class SetWriteTargetDto
{
    [Required]
    public RepertoireWriteTarget? Color { get; set; }
}

/// <summary>Eingabe: mit welchen Nutzern ein Repertoire geteilt werden soll (Batch, analog Kurs).</summary>
public class ShareRepertoireInputDto
{
    [System.ComponentModel.DataAnnotations.MaxLength(50)]
    public List<int> RecipientUserIds { get; set; } = new();
}

/// <summary>Ergebnis eines Teilen-Vorgangs: wie viele neu geteilt, welche Empfänger übersprungen (+Grund).</summary>
public class RepertoireShareResultDto
{
    public int Shared { get; set; }
    public List<RepertoireShareSkipDto> Skipped { get; set; } = new();
}

/// <summary>Ein übersprungener Empfänger. <see cref="Reason"/> ∈ self / not_found / not_friends / duplicate.</summary>
public class RepertoireShareSkipDto
{
    public int UserId { get; set; }
    public string Reason { get; set; } = string.Empty;
}

/// <summary>Ein Nutzer, mit dem ein Repertoire aktuell geteilt ist (für die „geteilt mit"-Liste im Dialog).</summary>
public class RepertoireShareRecipientDto
{
    public int UserId { get; set; }
    public string Username { get; set; } = string.Empty;
    public string? DisplayName { get; set; }
    public DateTime SharedAt { get; set; }
}

public class RepertoireDetailDto
{
    public int Id { get; set; }
    public string Name { get; set; } = string.Empty;
    public string? Description { get; set; }
    public bool IsPublic { get; set; }
    public RepertoireKind Kind { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateTime UpdatedAt { get; set; }
    public List<RepertoireFileDto> Files { get; set; } = new();
    public bool UseForExtension { get; set; }
    public bool UseForPreparation { get; set; }
    public bool UseForReview { get; set; } = true;
    public string? ChessableCourseId { get; set; }

    /// <summary>Wie <see cref="RepertoireDto.OwnEditsLocked"/>.</summary>
    public bool OwnEditsLocked { get; set; }

    /// <summary>Wie <see cref="RepertoireDto.OwnLinesAllowed"/>.</summary>
    public bool OwnLinesAllowed { get; set; }

    /// <summary>Wie <see cref="RepertoireDto.OwnLinesPrivate"/>.</summary>
    public bool OwnLinesPrivate { get; set; }

    /// <summary>Wie <see cref="RepertoireDto.WriteTarget"/>.</summary>
    public RepertoireWriteTarget WriteTarget { get; set; }

    /// <summary>Wie <see cref="RepertoireDto.Color"/>.</summary>
    public string? Color { get; set; }

    /// <summary><c>true</c> = der Aufrufer ist der Besitzer (darf bearbeiten/Dateien verwalten).
    /// <c>false</c> = das Repertoire ist ihm nur geteilt (nur ansehen/herunterladen/trainieren).</summary>
    public bool IsOwner { get; set; }

    /// <summary>Komplett eigenes Repertoire: eigene Züge dürfen direkt in die hochgeladene Datei (<see cref="SaveOwnLineDto.Direct"/>).</summary>
    public bool DirectAllowed { get; set; }

    /// <summary>Gespeicherter Gegner eines „Prep: …"-Trainings-Repertoires (<see cref="Repertoire.OpponentJson"/>), sonst <c>null</c>.
    /// Der Trainer nimmt ihn, wenn die Adresse kein <c>?opponent=</c> hat.</summary>
    public RepertoireOpponentDto? Opponent { get; set; }
}

/// <summary>
/// Gegner eines Trainings-Repertoires (gespeichert in <see cref="Repertoire.OpponentJson"/>): <see cref="Opponent"/> wie
/// <c>?opponent=</c> des Trainers (<c>prep:&lt;Id&gt;</c> / <c>league:&lt;FIDE&gt;</c>), <see cref="Name"/> für „in den Partien von …",
/// <see cref="Color"/> = MEINE Farbe (<c>w</c>/<c>b</c>), <see cref="Params"/> = Filter der Karte (nur <see cref="ParamKeys"/>).
/// </summary>
public sealed class RepertoireOpponentDto
{
    /// <summary>Was der Trainer an die Trainingslinien weiterreicht (wie <c>TRAINER_PASS_THROUGH</c> im Frontend).</summary>
    public static readonly string[] ParamKeys = ["source", "speeds", "years", "unsure", "all", "twin"];

    private static readonly System.Text.Json.JsonSerializerOptions Json = new(System.Text.Json.JsonSerializerDefaults.Web);
    private static readonly System.Text.RegularExpressions.Regex Key = new(@"^(prep|league):[\w-]{1,32}$");

    public string Opponent { get; set; } = string.Empty;
    public string? Name { get; set; }
    public string? Color { get; set; }
    public Dictionary<string, string> Params { get; set; } = new();

    public string ToJson() => System.Text.Json.JsonSerializer.Serialize(this, Json);

    /// <summary>Gespeicherten Gegner lesen; unbrauchbar (kein gültiger Schlüssel, kaputtes JSON) → <c>null</c>.</summary>
    public static RepertoireOpponentDto? Parse(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return null;
        try
        {
            var o = System.Text.Json.JsonSerializer.Deserialize<RepertoireOpponentDto>(json, Json);
            if (o is null || !Key.IsMatch(o.Opponent ?? "")) return null;
            if (o.Color is not ("w" or "b")) o.Color = null;
            o.Params = (o.Params ?? new()).Where(p => ParamKeys.Contains(p.Key) && !string.IsNullOrEmpty(p.Value))
                .ToDictionary(p => p.Key, p => p.Value);
            return o;
        }
        catch (System.Text.Json.JsonException) { return null; }
    }
}

public class RepertoireFileDto
{
    public int Id { get; set; }
    public string FileName { get; set; } = string.Empty;
    public long FileSize { get; set; }
    public DateTime UploadedAt { get; set; }
    /// <summary>Die Datei mit den eigenen Zügen („Ergänzungen“).</summary>
    public bool IsOwnLines { get; set; }
    /// <summary>Nur bei „Varianten in einzelne Linien aufteilen": zerlegte Partien, Partien im Ergebnis, weggelassene
    /// Linien (doppelt/Präfix). Sonst null.</summary>
    public int? SplitGames { get; set; }
    public int? Lines { get; set; }
    public int? DroppedLines { get; set; }
}

public class CreateRepertoireDto
{
    [Required, MaxLength(200)]
    public string Name { get; set; } = string.Empty;

    [MaxLength(1000)]
    public string? Description { get; set; }
    public bool IsPublic { get; set; }
    public RepertoireKind Kind { get; set; } = RepertoireKind.None;
    /// <summary>Von der Extension nutzbar? Default true (bestehendes Verhalten).</summary>
    public bool UseForExtension { get; set; } = true;
    /// <summary>Für die Spielervorbereitung; ohne Angabe wie <see cref="UseForExtension"/>.</summary>
    public bool? UseForPreparation { get; set; }
    /// <summary>Zum Wiederholen vorgemerkt.</summary>
    public bool UseForReview { get; set; } = true;
    [MaxLength(32)]
    public string? ChessableCourseId { get; set; }
    /// <summary>Trainingsfarbe: <c>w</c>, <c>b</c> oder <c>auto</c> (Vorgabe, auch wenn das Feld fehlt).</summary>
    [AllowedValues("w", "b", "auto", null)]
    public string? Color { get; set; }
}

/// <summary>Wie viele Kapitel als Weiß bzw. Schwarz erkannt sind, ohne die selbst festgelegten.</summary>
public record DetectedColorsDto(int White, int Black);

public class UpdateRepertoireDto
{
    [MaxLength(200)]
    public string? Name { get; set; }

    [MaxLength(1000)]
    public string? Description { get; set; }
    public bool? IsPublic { get; set; }
    public RepertoireKind? Kind { get; set; }
    public bool? UseForExtension { get; set; }
    public bool? UseForPreparation { get; set; }
    public bool? UseForReview { get; set; }
    /// <summary>„Eigene Änderungen sperren“ setzen; allein geschickt ändert es <c>UpdatedAt</c> nicht.</summary>
    public bool? OwnEditsLocked { get; set; }
    /// <summary>„Ergänzungen erlauben“ trotz Sperre; ändert <c>UpdatedAt</c> ebenso wenig.</summary>
    public bool? OwnLinesAllowed { get; set; }
    /// <summary>Die eigenen Züge beim Teilen für sich behalten.</summary>
    public bool? OwnLinesPrivate { get; set; }
    /// <summary>Trainingsfarbe: <c>w</c>, <c>b</c> oder <c>auto</c>, fehlend = unverändert. Allein geschickt ändert sie
    /// <c>UpdatedAt</c> nicht.</summary>
    [AllowedValues("w", "b", "auto", null)]
    public string? Color { get; set; }
    /// <summary>Setzt die Chessable-Kurs-ID. Leerer String wird als null gespeichert (Verknüpfung löschen).</summary>
    [MaxLength(32)]
    public string? ChessableCourseId { get; set; }
    public bool UpdateChessableCourseId { get; set; }
}

public class ExtensionRepertoireDto
{
    public int Id { get; set; }
    public string Name { get; set; } = string.Empty;
    public int FileCount { get; set; }
    public RepertoireKind Kind { get; set; }
    /// <summary>Summe aller File-Groessen — Hinweis fuer den Client (Soft-Limit-Warning).</summary>
    public long TotalSizeBytes { get; set; }
    public string? ChessableCourseId { get; set; }
    /// <summary>Wird das Repertoire von der Erweiterung geprüft? Ohne <c>all</c> immer <c>true</c> (1.179.0).</summary>
    public bool UseForExtension { get; set; }
}

/// <summary>Rumpf von <c>PUT /api/extension/repertoires/{id}/use-for-extension</c> (1.179.0).</summary>
public class ExtensionUseForExtensionInputDto
{
    public bool? UseForExtension { get; set; }
}

/// <summary>Antwort von <c>PUT /api/extension/repertoires/{id}/use-for-extension</c>.</summary>
public class ExtensionUseForExtensionDto
{
    public int Id { get; set; }
    public bool UseForExtension { get; set; }
}

/// <summary>
/// Request fuer <c>POST /api/extension/analyze-game</c>: SAN-Zugliste der Hauptlinie, optional
/// gefiltert auf einen <see cref="RepertoireKind"/>. Server baut/cacht das Positions-Set des
/// Users und vergleicht ply-weise.
/// </summary>
public class AnalyzeGameRequestDto
{
    [Required]
    public List<string> Moves { get; set; } = new();
    public RepertoireKind Kind { get; set; } = RepertoireKind.Opening;
    /// <summary>Invalidate the cached position-set before analyzing (manual refresh button).</summary>
    public bool Refresh { get; set; }

    /// <summary>Spielernamen der Partie auf der Plattform <see cref="Source"/>. Steht genau einer davon im Profil, vergleicht der
    /// Server nur mit Linien der Farbe, die der Nutzer hatte; sonst (auch ohne Namen) mit allen.</summary>
    [MaxLength(120)]
    public string? White { get; set; }
    [MaxLength(120)]
    public string? Black { get; set; }
    /// <summary>Herkunft der Partie, wie beim Speichern: <c>chess.com</c> oder <c>lichess</c>.</summary>
    [MaxLength(20)]
    public string? Source { get; set; }
}

public class AnalyzeGameResponseDto
{
    /// <summary>Index des ersten dauerhaften Ausreissers (-1 = Partie komplett im Repertoire oder nichts verglichen: <see cref="Code"/>
    /// gesetzt, bei <see cref="RepertoireTruncated"/> auch, wenn keine Linie der gespielten Farbe gelesen wurde).</summary>
    public int Deviation { get; set; } = -1;
    /// <summary>Ply-Indices von Zugumstellungen (temporaer ausserhalb, Partie kehrt zurueck).</summary>
    public List<int> Gaps { get; set; } = new();
    /// <summary>Ply-Indices, deren resultierende Position im Repertoire steht.</summary>
    public List<int> InRepertoire { get; set; } = new();
    /// <summary>FEN VOR dem Out-of-Rep-Zug (fuer Chessable-Suche). Null wenn keine Abweichung.</summary>
    public string? FenBeforeDeviation { get; set; }
    /// <summary>Wie viele markierte Repertoire-Dateien dieser Art das Konto hat — bei <see cref="RepertoireTruncated"/>
    /// hat nur ein Teil davon zum Positions-Set beigetragen.</summary>
    public int RepertoireFileCount { get; set; }
    /// <summary>Ply, bei dem ein Zug nicht parsbar war (illegale SAN). Null = alle Zuege OK.</summary>
    public int? IllegalMoveAt { get; set; }
    /// <summary>Das Positions-Set ist nur ein Teil des Repertoires — zu viel PGN oder zu viele Stellungen
    /// (Deckel in <see cref="Services.RepertoireAnalyzeService"/>). Eine Abweichung kann dann auch eine Lücke sein.</summary>
    public bool RepertoireTruncated { get; set; }
    /// <summary>
    /// <see cref="CodeNoRepertoire"/> (1.179.0), wenn das Konto (oder der Gast) KEIN für die Erweiterung markiertes Repertoire
    /// dieser Art hat — RepCheck zeigt dann den Leerzustand statt eines stummen ✗. <see cref="CodeNoRepertoireForColor"/>, wenn es
    /// markierte gibt, aber keines der Farbe, die der Nutzer in der Partie hatte: verglichen wird dann nichts. Sonst <c>null</c>.
    /// </summary>
    public string? Code { get; set; }

    /// <summary>Wert von <see cref="Code"/> für „kein markiertes Repertoire" (Vertrag mit RepCheck).</summary>
    public const string CodeNoRepertoire = "no_repertoire";

    /// <summary>Wert von <see cref="Code"/> für „kein markiertes Repertoire der gespielten Farbe". Kommt nur, wenn die Anfrage
    /// Spielernamen trägt (Vertrag mit RepCheck).</summary>
    public const string CodeNoRepertoireForColor = "no_repertoire_for_color";

    /// <summary>
    /// Warum die Partie bei <see cref="Deviation"/> das Repertoire verlässt: <see cref="ReasonRepertoireEnd"/>,
    /// <see cref="ReasonOwnDeviation"/> oder <see cref="ReasonOpponentDeviation"/>. <c>null</c> ohne Abweichung und wenn es sich
    /// nicht sagen lässt: kein Repertoire, Teil-Set (<see cref="RepertoireTruncated"/>), oder das Repertoire ginge weiter und die
    /// Farbe des Nutzers ist unbekannt.
    /// </summary>
    public string? Reason { get; set; }

    /// <summary>Wert von <see cref="Reason"/>: kein legaler Zug führt in eine Stellung des Repertoires — es ist hier zu Ende
    /// (Vertrag mit RepCheck).</summary>
    public const string ReasonRepertoireEnd = "repertoire_end";

    /// <summary>Wert von <see cref="Reason"/>: das Repertoire ginge weiter, der Nutzer hat anders gezogen (Vertrag mit RepCheck).</summary>
    public const string ReasonOwnDeviation = "own_deviation";

    /// <summary>Wert von <see cref="Reason"/>: das Repertoire ginge weiter, der Gegner hat anders gezogen (Vertrag mit RepCheck).</summary>
    public const string ReasonOpponentDeviation = "opponent_deviation";
}

/// <summary>Eingabe fuer „Remember line": eine auf chessable.com gemerkte Stellung
/// (<c>POST /api/extension/remember-line</c>). Zeitstempel wird serverseitig gesetzt.</summary>
public class RememberLineInputDto
{
    [Required]
    [MaxLength(120)]
    public string Fen { get; set; } = string.Empty;

    [MaxLength(32)]
    public string? CourseId { get; set; }

    /// <summary>Optionaler, von der Extension über den Chessable-Bearer aufgelöster Kursname.
    /// Fehlt er, löst der Server ihn (falls möglich) aus dem gespeicherten Bearer des Users auf.</summary>
    [MaxLength(200)]
    public string? CourseName { get; set; }

    [MaxLength(1000)]
    public string? SourceUrl { get; set; }
}

/// <summary>Eine gemerkte Stellung (Ausgabe von <c>GET /api/extension/remembered-lines</c>).
/// <c>Analysis</c> = Hintergrund-Analyseauftrag zu DIESER Stellung (FEN-Match über die ersten 4 Felder),
/// falls es einen gibt — die Übersicht zeigt Status, Tiefe und Bewertung direkt an der Karte.</summary>
public class RememberedPositionDto
{
    public int Id { get; set; }
    public string Fen { get; set; } = string.Empty;
    public string? CourseId { get; set; }
    public string? CourseName { get; set; }
    public string? SourceUrl { get; set; }
    public DateTime CreatedAt { get; set; }
    public RememberedAnalysisDto? Analysis { get; set; }
}

/// <summary>Kurzinfo des Analyseauftrags zu einer gemerkten Stellung (jüngster Auftrag bei mehreren).</summary>
public record RememberedAnalysisDto(int JobId, string Status, int ReachedDepth, int TargetDepth, int MultiPv,
    string? EvalText, DateTime UpdatedAt);
