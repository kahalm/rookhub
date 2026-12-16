using System.ComponentModel.DataAnnotations;

namespace RookHub.Api.DTOs.Games;

/// <summary>Was eine eigene Partie am Brett als Trainingszeit zählt.</summary>
public sealed class BoardGameTimeDto
{
    /// <summary><c>null</c> = eine gespielte Liga- oder Turnierrunde, zu der es keine gespeicherte Partie gibt.</summary>
    public int? GameId { get; set; }
    public string? White { get; set; }
    public string? Black { get; set; }
    /// <summary>Tag der Partie; <c>null</c> = unbekannt, dann zählt sie nicht.</summary>
    public DateOnly? Date { get; set; }
    /// <summary>Was wirklich zählt (0, wenn <see cref="Reason"/> gesetzt ist).</summary>
    public int Seconds { get; set; }
    /// <summary><c>clock</c> (von der Uhr) · <c>flat</c> (pauschal 4 h) · <c>own</c> (vom Nutzer gesetzt).</summary>
    public string Origin { get; set; } = "flat";
    /// <summary>Warum sie nicht zählt: <c>noDate</c> · <c>future</c> · <c>notOwn</c> · <c>notClassical</c> ·
    /// <c>unproven</c> (kein Beleg für eine klassische Brettpartie) · <c>duplicate</c> ·
    /// <c>excluded</c> (vom Nutzer abgewählt); <c>null</c> = sie zählt.</summary>
    public string? Reason { get; set; }
    /// <summary>Bei <c>duplicate</c>: die Partie, die stattdessen zählt.</summary>
    public int? DuplicateOf { get; set; }
    /// <summary>Zählt als klassische Partie (Jahresrückblick): <c>league</c> · <c>tournament</c>; <c>null</c> = nicht. Auch bei
    /// <c>excluded</c> gesetzt — dann fehlt nur die Zeit.</summary>
    public string? Kind { get; set; }
    /// <summary>Der errechnete Wert ohne eigene Angabe (für „Zurücksetzen“).</summary>
    public int AutoSeconds { get; set; }
    public string AutoOrigin { get; set; } = "flat";
}

/// <summary><c>null</c> = wieder automatisch, 0 = nicht mitzählen.</summary>
public sealed class BoardGameTimeInputDto
{
    [Range(0, 720)]
    public int? Minutes { get; set; }
}
