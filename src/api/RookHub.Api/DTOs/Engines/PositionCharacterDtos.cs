namespace RookHub.Api.DTOs.Engines;

public class PositionCharacterRequest
{
    public string? Fen { get; set; }
    /// <summary>Linien der Engine, beste zuerst.</summary>
    public List<PositionCharacterLineDto>? Lines { get; set; }
    /// <summary>Einzeln nachgerechnete Züge aus <see cref="PositionCharacterDto.Missing"/>.</summary>
    public List<PositionCharacterLineDto>? Extra { get; set; }
}

public class PositionCharacterLineDto
{
    public string? Uci { get; set; }
    /// <summary>Aus Sicht von Weiß, genau eines von <c>Cp</c> und <c>Mate</c>.</summary>
    public int? Cp { get; set; }
    public int? Mate { get; set; }
}

public class PositionCharacterDto
{
    /// <summary><c>easy</c>, <c>medium</c> oder <c>hard</c> für die Seite am Zug; <c>null</c>, wenn Maia nicht verfügbar ist.</summary>
    public string? Level { get; set; }
    /// <summary>Verlust an Gewinnchance (0..1), den ein Mensch der Stärke <see cref="Elo"/> hier im Schnitt hat.</summary>
    public double? ExpectedLoss { get; set; }
    /// <summary>Anteil der menschlichen Züge ohne eigene Engine-Linie: so viel vom Wert ist nur nach unten abgeschätzt.</summary>
    public double? Uncovered { get; set; }
    public double? GapSecond { get; set; }
    public double? GapFourth { get; set; }
    public int Elo { get; set; }
    /// <summary>Naheliegende Züge (UCI) ohne Bewertung; mit ihnen als <c>Extra</c> wird der Wert genauer.</summary>
    public List<string> Missing { get; set; } = [];
}

/// <summary>Die Stellungen der Hauptvariante in ihrer Reihenfolge, je mit den Linien der Engine.</summary>
public class PositionCharacterLineRequest
{
    public List<PositionCharacterRequest>? Positions { get; set; }
}

/// <summary>Beide leer, wenn Maia nicht verfügbar ist.</summary>
public class PositionCharacterLineResultDto
{
    public PositionCharacterSideDto? White { get; set; }
    public PositionCharacterSideDto? Black { get; set; }
}

public class PositionCharacterSideDto
{
    /// <summary><c>easy</c>, <c>medium</c> oder <c>hard</c>.</summary>
    public string Level { get; set; } = string.Empty;
    /// <summary>Verlust an Gewinnchance (0..1) im Mittel der Stellungen, in denen die Seite am Zug ist.</summary>
    public double ExpectedLoss { get; set; }
}
