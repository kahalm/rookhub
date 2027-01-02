using System.ComponentModel.DataAnnotations;

namespace RookHub.Api.DTOs.Repertoires;

/// <summary>„Partien zählen als Wiederholung“: die Einstellung und was sich abwählen lässt.</summary>
public class GameCountSettingsDto
{
    public bool Enabled { get; set; }
    /// <summary>Partien ab diesem Tag (UTC) zählen; fehlt, solange es aus ist.</summary>
    public DateOnly? Since { get; set; }
    public List<string> Speeds { get; set; } = new();
    public bool Online { get; set; }
    /// <summary>Für die Plattform-Partien steht kein Name im Profil.</summary>
    public bool WithoutNames { get; set; }
    public DateTime? LastRunAt { get; set; }
    /// <summary>Repertoires mit Lernstand, die wiederholt werden.</summary>
    public List<GameCountRepertoireDto> Repertoires { get; set; } = new();
}

public class GameCountRepertoireDto
{
    public int Id { get; set; }
    public string Name { get; set; } = string.Empty;
    public bool Counts { get; set; }
}

public class GameCountSettingsRequestDto
{
    public bool Enabled { get; set; }
    /// <summary>Wie <see cref="GameCheckRequestDto.Speeds"/>, mindestens eine.</summary>
    [Required, MinLength(1), MaxLength(10)]
    public List<string> Speeds { get; set; } = new();
    public bool Online { get; set; }
    /// <summary>Repertoires, deren Lernstand Partien nicht ändern.</summary>
    [MaxLength(MergedTreeRequestDto.MaxRepertoireIds)]
    public List<int>? Excluded { get; set; }
}

public class GameCountRunDto
{
    /// <summary>Neu gewertete Partien, die eine gelernte Stellung berühren.</summary>
    public int Games { get; set; }
    /// <summary>Repertoires, deren Stellungsindex noch entsteht: solange wird nichts gewertet.</summary>
    public int Pending { get; set; }
    public List<GameCheckOnlineDto> Online { get; set; } = new();
}

public class CountedGamesDto
{
    public int Total { get; set; }
    public List<CountedGameDto> Games { get; set; } = new();
}

public class CountedGameDto
{
    public int Id { get; set; }
    /// <summary>Gespeicherte Partie, solange es sie gibt; sonst führt <see cref="Url"/> hin.</summary>
    public int? GameId { get; set; }
    public string? Url { get; set; }
    public string? White { get; set; }
    public string? Black { get; set; }
    public string? Result { get; set; }
    public string Color { get; set; } = string.Empty;
    public DateTime PlayedAt { get; set; }
    public bool Counted { get; set; }
    public int Right { get; set; }
    public int Wrong { get; set; }
    /// <summary>Nur die Stellungen, deren Lernstand sich geändert hat, in der Reihenfolge der Partie.</summary>
    public List<CountedMoveDto> Moves { get; set; } = new();
    /// <summary>Nach „Nicht werten“ oder „Doch werten“: so viele Stellungen blieben, weil sie seither geübt wurden.</summary>
    public int Kept { get; set; }
}

public class CountedMoveDto
{
    /// <summary>Halbzug in der Partie (1 = erster Zug).</summary>
    public int Ply { get; set; }
    public string San { get; set; } = string.Empty;
    /// <summary>Der gelernte Zug, wenn ein anderer gespielt wurde.</summary>
    public string? Expected { get; set; }
    public bool Right { get; set; }
    public int LevelBefore { get; set; }
    public int LevelAfter { get; set; }
    public DateTime DueAt { get; set; }
}

public class GameCountedRequestDto
{
    public bool Counted { get; set; }
}
