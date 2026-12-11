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

/// <summary>„In welchen Büchern?": Bücher der E-Book-Bibliothek mit einem Diagramm dieser Stellung.</summary>
public class PositionBooksResultDto
{
    public int TotalBooks { get; set; }
    public int TotalDiagrams { get; set; }
    /// <summary>Am Deckel der Diagramm-Abfrage aufgehört — die Zahlen sind Mindestwerte.</summary>
    public bool Truncated { get; set; }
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
}

public class PositionBookDiagramDto
{
    public int DiagramId { get; set; }
    public int Page { get; set; }
    /// <summary>Nummer bzw. Beschriftung des Diagramms im Buch („12"), falls erkannt.</summary>
    public string? Label { get; set; }
}
