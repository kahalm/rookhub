using System.ComponentModel.DataAnnotations;

namespace RookHub.Api.DTOs.Engines;

/// <summary>Neuer Bildschirm: <see cref="Id"/> nur für seinen Strom, <see cref="Code"/> zum Abtippen oder als QR-Code.</summary>
public sealed record PresentationScreenDto(string Id, string Code, DateTime CodeExpiresAt);

public sealed class PairPresentationRequest
{
    [Required, MaxLength(12)] public string Code { get; set; } = "";
}

/// <summary>Antwort auf den Code: Schlüssel zum Steuern, gehört nur dem, der gekoppelt hat.</summary>
public sealed record PairedPresentationDto(string Key);

public sealed class PresentationArrow
{
    [Required, RegularExpression("^[a-h][1-8]$")] public string From { get; set; } = "";
    [Required, RegularExpression("^[a-h][1-8]$")] public string To { get; set; } = "";
    [MaxLength(16)] public string? Color { get; set; }
}

/// <summary>Eine Linie der Engine: Bewertung und Zugfolge.</summary>
public sealed class PresentationLine
{
    [Required, MaxLength(20)] public string Eval { get; set; } = "";
    [Required(AllowEmptyStrings = true), MaxLength(300)] public string San { get; set; } = "";
}

/// <summary>Was das Publikum gerade sieht. Reiner Text und Felder, der Bildschirm rendert nichts davon als HTML.</summary>
public sealed class PresentationFrame
{
    [Required, MaxLength(100)] public string Fen { get; set; } = "";
    public bool Flipped { get; set; }
    [MaxLength(200)] public string? Title { get; set; }
    /// <summary>Name des Zugs („3…Sf6“) oder, in einer Aufgabe, wer am Zug ist.</summary>
    [MaxLength(80)] public string? Caption { get; set; }
    [RegularExpression("^([a-h][1-8]){2}$")] public string? LastMove { get; set; }
    [MaxLength(40)] public List<PresentationArrow>? Arrows { get; set; }
    [MaxLength(8000)] public string? Notation { get; set; }
    [MaxLength(4000)] public string? Comment { get; set; }
    [MaxLength(20)] public string? Eval { get; set; }
    [MaxLength(5)] public List<PresentationLine>? Lines { get; set; }
    /// <summary>Tiefe zu <see cref="Lines"/>.</summary>
    public int? Depth { get; set; }
}
