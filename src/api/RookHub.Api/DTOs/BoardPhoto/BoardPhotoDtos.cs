namespace RookHub.Api.DTOs.BoardPhoto;

/// <summary>Ob und wie oft „Stellung aus Bild“ gerade geht.</summary>
public class BoardPhotoStatusDto
{
    /// <summary>Eingeschaltet und ein Anthropic-Schlüssel da — sonst zeigt die Oberfläche den Knopf nicht.</summary>
    public bool Available { get; set; }
    /// <summary><c>null</c> = frei, sonst <c>monthlyBudget</c> oder <c>dailyLimit</c>.</summary>
    public string? Blocked { get; set; }
    public int DailyLimit { get; set; }
    public int UsedToday { get; set; }
    /// <summary>Admin: keine Tagesgrenze (das Monatslimit gilt trotzdem).</summary>
    public bool Unlimited { get; set; }
}

/// <summary>Eine gelesene Stellung.</summary>
public class BoardPhotoResultDto
{
    /// <summary>Figurenteil der FEN (Reihe 8 zuerst). Zugrecht und Rochade stehen nicht auf dem Foto.</summary>
    public string Placement { get; set; } = "";
    public List<BoardPhotoUncertainDto> Uncertain { get; set; } = new();
    public List<BoardPhotoWarningDto> Warnings { get; set; } = new();
}

/// <summary>Ein Feld, das der Benutzer prüfen soll.</summary>
public class BoardPhotoUncertainDto
{
    public string Square { get; set; } = "";
    /// <summary><c>outside</c> (Feld liegt nicht im Bild), <c>hidden</c> (verdeckt), <c>disagree</c> (zwei Lesungen
    /// widersprechen sich), <c>unsure</c> (schlecht zu erkennen), <c>edge</c> (Figur steht an der Feldgrenze),
    /// <c>duplicate</c> (zwei Figuren auf demselben Feld).</summary>
    public string Reason { get; set; } = "";
    /// <summary>Was dort noch stehen könnte (FEN-Buchstaben, <c>.</c> = leer), ohne das Eingetragene.</summary>
    public List<string> Alternatives { get; set; } = new();
}

/// <summary>Auffälligkeit der ganzen Stellung; gemeldet, nicht korrigiert.</summary>
public class BoardPhotoWarningDto
{
    /// <summary><c>noWhiteKing</c>, <c>noBlackKing</c>, <c>manyWhiteKings</c>, <c>manyBlackKings</c>,
    /// <c>pawnOnBackRank</c>, <c>manyWhitePawns</c>, <c>manyBlackPawns</c>, <c>manyWhitePieces</c>,
    /// <c>manyBlackPieces</c>, <c>offBoard</c>, <c>empty</c>.</summary>
    public string Code { get; set; } = "";
    public List<string> Squares { get; set; } = new();
}
