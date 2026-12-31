namespace RookHub.Api.Models;

/// <summary>„Partien zählen als Wiederholung“ (Issue #91): Einstellung je Nutzer. Ohne Zeile oder mit <see cref="Enabled"/> = <c>false</c> wird
/// nichts gewertet.</summary>
public class RepertoireGameCountSettings
{
    public int UserId { get; set; }
    public AppUser? User { get; set; }
    public bool Enabled { get; set; }
    /// <summary>Tag des Einschaltens (UTC): frühere Partien zählen nie.</summary>
    public DateTime Since { get; set; }
    /// <summary>Bedenkzeiten mit Komma, Namen wie in <c>RepertoireOwnGames.Speeds</c>.</summary>
    public string Speeds { get; set; } = string.Empty;
    /// <summary>Auch nicht gespeicherte Partien der Konten bei Lichess und chess.com.</summary>
    public bool Online { get; set; }
    /// <summary>Abgewählte Repertoires (JSON-Liste der Kennungen).</summary>
    public string? ExcludedJson { get; set; }
    public DateTime? LastRunAt { get; set; }
    /// <summary>Letzter geglückter Abruf beider Plattformen.</summary>
    public DateTime? LastOnlineAt { get; set; }
}

/// <summary>Eine gewertete Partie. Jede steht einmal da, auch ohne Wirkung: so zählt sie kein zweites Mal.</summary>
public class RepertoireCountedGame
{
    public int Id { get; set; }
    public int UserId { get; set; }
    public AppUser? User { get; set; }
    /// <summary>Quelle und Kennung der Partie; ohne fremde Kennung die der gespeicherten Partie.</summary>
    public string GameKey { get; set; } = string.Empty;
    /// <summary>Gespeicherte Partie, ohne Fremdschlüssel: sie darf gelöscht werden.</summary>
    public int? SavedGameId { get; set; }
    public string? Url { get; set; }
    public string? White { get; set; }
    public string? Black { get; set; }
    public string? Result { get; set; }
    public string Source { get; set; } = string.Empty;
    /// <summary>Eigene Farbe, <c>w</c> oder <c>b</c>.</summary>
    public string Color { get; set; } = string.Empty;
    public DateTime PlayedAt { get; set; }
    public DateTime CountedAt { get; set; }
    /// <summary><c>false</c> = „Nicht werten“.</summary>
    public bool Counted { get; set; } = true;
    /// <summary>Gelernte Stellungen, in denen der Zug stimmte, auch die noch nicht fälligen.</summary>
    public int Right { get; set; }
    public int Wrong { get; set; }
    /// <summary>Was sich am Lernstand geändert hat, mit dem Stand davor und danach.</summary>
    public string? ChangesJson { get; set; }
}
