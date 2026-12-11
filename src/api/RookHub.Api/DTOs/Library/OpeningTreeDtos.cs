namespace RookHub.Api.DTOs.Library;

/// <summary>Ein Ast des Eroeffnungsbaums: die Stellung und was von hier aus gespielt wird.</summary>
public class OpeningTreeDto
{
    /// <summary>Die Halbzuege bis hierhin, normalisiert („e4 e5 Nf3").</summary>
    public string Line { get; set; } = string.Empty;

    /// <summary>Wurde nur unter den schon gerechneten Partien gezaehlt?</summary>
    public bool OnlyPlayable { get; set; }

    /// <summary>Wie viele Partien diese Stellung ueberhaupt erreichen.</summary>
    public int Total { get; set; }

    /// <summary>Die Fortsetzungen, haeufigste zuerst.</summary>
    public List<OpeningMoveDto> Moves { get; set; } = [];

    /// <summary>Stellungsschluessel (Brett, Zugrecht, Rochade), wenn nach einer FEN gefragt wurde (1.136.0); sonst
    /// <c>null</c> — dann gilt <see cref="Line"/>.</summary>
    public string? Fen { get; set; }

    /// <summary>Nur bei einer FEN-Abfrage im Rohbestand: Partien, die der Stellungsindex noch nicht erfasst hat (der
    /// Nachfuell-Lauf nach dem Deploy). Groesser 0 = die Zahlen koennen noch wachsen.</summary>
    public int IndexPending { get; set; }
}

/// <summary>„Gibt es Partien zum Raten in dieser Stellung?" — die Zahlen fuer den Sprung vom Analysebrett (1.136.0).</summary>
public class GuessPositionCountDto
{
    /// <summary>Stellungsschluessel (Brett, Zugrecht, Rochade).</summary>
    public string Fen { get; set; } = string.Empty;

    /// <summary>Freigegebene, fertig gerechnete Partien, die durch die Stellung gehen — sofort spielbar.</summary>
    public int Playable { get; set; }

    /// <summary>Partien des Rohbestands, die in ihren ersten 30 Halbzuegen durch die Stellung gehen — anforderbar.</summary>
    public int Library { get; set; }
}

public class OpeningMoveDto
{
    public string San { get; set; } = string.Empty;
    public int Games { get; set; }
}
