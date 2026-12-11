namespace RookHub.Api.DTOs.Library;

/// <summary>„In welchen Partien?" (Analysebrett): eine Seite Partien durch die Stellung.</summary>
public class PositionGamesResultDto
{
    /// <summary><c>library</c> (Rohbestand/Meisterpartien in RookHub) oder <c>mine</c> (eigene, analysierte Partien).</summary>
    public string Source { get; set; } = string.Empty;
    /// <summary>Partien durch die Stellung (mit Filter). Bei <see cref="TotalCapped"/> „mindestens so viele".</summary>
    public int Total { get; set; }
    public bool TotalCapped { get; set; }
    public List<PositionGameDto> Games { get; set; } = new();
    /// <summary>Gibt es nach dieser Seite noch weitere?</summary>
    public bool HasMore { get; set; }
}

public class PositionGameDto
{
    public int Id { get; set; }
    public string? White { get; set; }
    public string? Black { get; set; }
    public int? WhiteElo { get; set; }
    public int? BlackElo { get; set; }
    public string? Result { get; set; }
    public string? Event { get; set; }
    public int? Year { get; set; }
    /// <summary>Halbzug, an dem die Partie die Stellung erreicht (0 = Ausgangsstellung).</summary>
    public int Ply { get; set; }
    /// <summary>Der in der Partie dort gespielte Zug (SAN), falls bekannt.</summary>
    public string? NextSan { get; set; }
    /// <summary>Seiteninterner Pfad, unter dem die Partie in RookHub aufgeht (<c>/guess/…</c>, <c>/games/…</c>); <c>null</c>
    /// = noch nicht gerechnet, nur über die Punktepartie-Liste anforderbar.</summary>
    public string? Path { get; set; }
}

/// <summary>„In welchen Büchern?": Bücher der E-Book-Bibliothek mit einem Diagramm dieser Stellung oder einer Buchpartie
/// durch sie (1.142.0).</summary>
public class PositionBooksResultDto
{
    public int TotalBooks { get; set; }
    public int TotalDiagrams { get; set; }
    /// <summary>Buchpartien durch die Stellung, über alle sichtbaren Bücher.</summary>
    public int TotalGames { get; set; }
    /// <summary>Am Deckel der Diagramm-Abfrage aufgehört — die Zahlen sind Mindestwerte.</summary>
    public bool Truncated { get; set; }
    /// <summary>Buchpartien, die noch auf den Stellungsindex warten (gleich nach dem Deploy bzw. einem neuen Import).</summary>
    public int GamesIndexPending { get; set; }
    public List<PositionBookDto> Books { get; set; } = new();
}

public class PositionBookDto
{
    public int EbookId { get; set; }
    public string Title { get; set; } = string.Empty;
    public string Author { get; set; } = string.Empty;
    public int? Year { get; set; }
    /// <summary>Diagramme mit dieser Stellung im Buch.</summary>
    public int Hits { get; set; }
    /// <summary>Die ersten Fundstellen (nach Seite), höchstens <c>PositionBookSearch.DiagramsPerBook</c>.</summary>
    public List<PositionBookDiagramDto> Diagrams { get; set; } = new();
    /// <summary>Buchpartien dieses Buchs durch die Stellung (1.142.0).</summary>
    public int GameHits { get; set; }
    /// <summary>Die ersten davon (Buchreihenfolge), höchstens <c>PositionBookSearch.GamesPerBook</c>.</summary>
    public List<PositionBookGameDto> Games { get; set; } = new();
}

/// <summary>Eine Buchpartie durch die Stellung.</summary>
public class PositionBookGameDto
{
    public int GameId { get; set; }
    public string? White { get; set; }
    public string? Black { get; set; }
    public string? Event { get; set; }
    public int? Year { get; set; }
    /// <summary>Halbzug, an dem die Partie die Stellung erreicht (bei Fragmenten ab ihrer Ausgangsstellung).</summary>
    public int Ply { get; set; }
    /// <summary>Seite im Buch, falls die Partie an einem erkannten Diagramm hängt (das der Stellung am nächsten liegende);
    /// <c>null</c> = Fundstelle unbekannt, der Leser öffnet das Buch.</summary>
    public int? Page { get; set; }
    /// <summary>Das Diagramm zu <see cref="Page"/> (Sprung im Leser).</summary>
    public int? DiagramId { get; set; }
}

public class PositionBookDiagramDto
{
    public int DiagramId { get; set; }
    public int Page { get; set; }
    /// <summary>Nummer bzw. Beschriftung des Diagramms im Buch („12"), falls erkannt.</summary>
    public string? Label { get; set; }
}
