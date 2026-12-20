namespace RookHub.Api.DTOs.Accounts;

/// <summary><c>POST /api/extension/guest</c>: Browser der Erweiterung (nur für den Token-Namen).</summary>
public class GuestCreateInputDto
{
    [System.ComponentModel.DataAnnotations.MaxLength(20)]
    public string? Client { get; set; }
    /// <summary>Anonyme Installations-Kennung von RepCheck (≥ 1.86.0, UUID) — für den Nutzungstrichter (1.180.0).</summary>
    [System.ComponentModel.DataAnnotations.MaxLength(64)]
    public string? InstallId { get; set; }
}

/// <summary>Neu angelegtes Gastprofil samt Extension-Token (der Rohwert nur hier, einmalig).</summary>
public class GuestCreatedDto
{
    public string Token { get; set; } = string.Empty;
    public int TokenId { get; set; }
    public string Username { get; set; } = string.Empty;
    public bool Guest { get; set; } = true;
    public DateTime? ExpiresAt { get; set; }
}

/// <summary><c>POST /api/extension/guest/merge</c>: Rohwert des Gast-Tokens als Besitznachweis.</summary>
public class GuestMergeInputDto
{
    [System.ComponentModel.DataAnnotations.MaxLength(200)]
    public string? GuestToken { get; set; }
}

/// <summary>Ergebnis der Übernahme eines Gastprofils ins echte Konto.</summary>
public class GuestMergeResultDto
{
    public bool Merged { get; set; }
    public string GuestUsername { get; set; } = string.Empty;
    /// <summary>Repertoires, die als Ganzes ins Konto umgezogen sind (ggf. umbenannt).</summary>
    public int RepertoiresMoved { get; set; }
    /// <summary>Repertoires, deren Inhalt in ein vorhandenes Repertoire desselben Kurses floss.</summary>
    public int RepertoiresMerged { get; set; }
    /// <summary>Chessable-Kursbücher, deren Linien in das Kursbuch des Kontos übernommen wurden.</summary>
    public int CoursesMerged { get; set; }
    /// <summary>Übrige umgezogene Zeilen (Import-Verlauf, Trainingszeit, gemerkte Stellungen, Linien-Rohdaten …).</summary>
    public int RowsMoved { get; set; }
    /// <summary>Video-Archiv (1.182.0): Video-Verknüpfungen, die ins Konto umgezogen sind (gleiches Video im Konto → bleibt am Gast).</summary>
    public int VideosMoved { get; set; }
    /// <summary>Lernstand in persönlichen Kursbüchern (1.183.0): gelöste Linien, Versuche, Kursstand … — auf die Aufgaben des
    /// gleichnamigen Konto-Kurses umgehängt (Kopie; bei gleicher Linie gewinnt der neuere Stand).</summary>
    public int CourseProgressMerged { get; set; }
}

/// <summary><c>GET /api/extension/whoami</c>.</summary>
public class ExtensionWhoAmIDto
{
    public string Username { get; set; } = string.Empty;
    public bool Guest { get; set; }
}
