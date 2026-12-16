using System.ComponentModel.DataAnnotations;

namespace RookHub.Api.Models;

/// <summary>
/// Sync-Cursor je User und Plattform für das externe Spielzeit-Tracking. Der
/// <c>PlayTimeSyncService</c> holt nur Partien neuer als <see cref="LastGameTimestamp"/>,
/// damit nichts doppelt gezählt wird. Unique (UserId, Platform).
/// </summary>
public class PlayTimeSync
{
    public int Id { get; set; }

    public int UserId { get; set; }
    public AppUser? User { get; set; }

    /// <summary>"lichess" | "chesscom".</summary>
    [MaxLength(16)]
    public string Platform { get; set; } = string.Empty;

    /// <summary>Cursor: Zeitstempel (Unix-Millisekunden) der zuletzt verarbeiteten Partie.</summary>
    public long LastGameTimestamp { get; set; }

    public DateTime? LastSyncedAt { get; set; }

    /// <summary>Letzter Fehlertext (null = ok) — für Diagnose ohne separates Logging.</summary>
    [MaxLength(500)]
    public string? LastError { get; set; }

    // ── Spielzeit (OnlineGameTime), unabhängig von der Partienzählung oben ──

    /// <summary>Benutzername, zu dem die gespeicherten Zeiten gehören. Weicht er vom Profil ab, wird neu aufgebaut.</summary>
    [MaxLength(50)]
    public string? TimeAccount { get; set; }

    /// <summary>Ab diesem Tag sind die Zeiten erfasst (1. Jänner des Jahres, in dem das Nachholen begann).</summary>
    public DateOnly? TimeFrom { get; set; }

    /// <summary>Hier setzt der nächste Abruf an (Tag bzw. Monatserster); steht während des Nachholens nach jeder Teilstrecke neu.</summary>
    public DateOnly? TimeNext { get; set; }

    /// <summary>Nachholen fertig (UTC); <c>null</c> = läuft noch oder steht aus.</summary>
    public DateTime? TimeBackfilledAt { get; set; }

    public DateTime? TimeCheckedAt { get; set; }

    [MaxLength(500)]
    public string? TimeError { get; set; }
}
