namespace RookHub.Api.DTOs.Engines;

public class PositionEvaluationLookupRequest
{
    public List<string>? Fens { get; set; }
}

public class SavePositionEvaluationRequest
{
    public string? Fen { get; set; }
    /// <summary>Aus Sicht von Weiß, genau eines von <c>Cp</c> und <c>Mate</c>.</summary>
    public int? Cp { get; set; }
    public int? Mate { get; set; }
    public int Depth { get; set; }
    public string? Engine { get; set; }
}

public class PositionEvaluationDto
{
    /// <summary>Die FEN aus der Anfrage, unverändert.</summary>
    public string Fen { get; set; } = string.Empty;
    /// <summary>Aus Sicht von Weiß, genau eines von <c>Cp</c> und <c>Mate</c>.</summary>
    public int? Cp { get; set; }
    public int? Mate { get; set; }
    public int Depth { get; set; }
    /// <summary><c>analysis</c> = fertige Partie-Analyse, <c>lichess</c> = Lichess-Download, <c>browser</c> = im Browser dieses Kontos gerechnet.</summary>
    public string Source { get; set; } = string.Empty;
    /// <summary>Name der Engine; bei Partie-Analysen ist er nicht gespeichert.</summary>
    public string? Engine { get; set; }
}
