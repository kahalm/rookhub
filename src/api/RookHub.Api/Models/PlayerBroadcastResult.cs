using System.ComponentModel.DataAnnotations;

namespace RookHub.Api.Models;

/// <summary>
/// Die Teilnahme EINES Spielers (FIDE-ID) an EINER Lichess-Übertragung samt Stand — der Turnierverlauf zeigt sie neben den
/// chess-results-Turnieren (1.068.0, Wunsch 2026-11-30: die WM Gukesh–Sindarov steht nur bei Lichess). Gefüllt beim Ansehen eines
/// Verlaufs aus <see cref="Services.Tournaments.Live.PlayerBroadcastIndex"/>; gespeichert, damit ein Turnier auch dann im Verlauf
/// bleibt, wenn Lichess es nicht mehr unter den jüngsten Übertragungen führt. Der Schlüssel ist der SPIELER, nicht das Konto
/// (wie <see cref="PlayerTournamentResult"/>).
/// </summary>
public class PlayerBroadcastResult
{
    public int Id { get; set; }

    [Required, MaxLength(20)]
    public string FideId { get; set; } = string.Empty;

    /// <summary>Lichess-Kennung des Turniers (acht Zeichen).</summary>
    [Required, MaxLength(16)]
    public string TourId { get; set; } = string.Empty;

    [Required, MaxLength(300)]
    public string TourName { get; set; } = string.Empty;

    /// <summary>Runde für den Live-Link: die laufende bzw. zuletzt gespielte beim letzten Abgleich.</summary>
    [MaxLength(16)]
    public string? RoundId { get; set; }

    [MaxLength(120)]
    public string? RoundName { get; set; }

    public DateTime? StartDate { get; set; }
    public DateTime? EndDate { get; set; }

    /// <summary>Punkte laut Lichess-Rangliste (<c>score</c>).</summary>
    public decimal? Points { get; set; }
    public int? GamesPlayed { get; set; }
    public int? Rank { get; set; }
    public int? PlayerCount { get; set; }
    public int? Rating { get; set; }

    /// <summary>chess-results-Turniernummern aus dem Steckbrief (<c>tnr…</c>, durch Komma getrennt) — damit legt der Verlauf
    /// dasselbe Turnier aus beiden Quellen zusammen.</summary>
    [MaxLength(200)]
    public string? ChessResultsIds { get; set; }

    public DateTime UpdatedAt { get; set; }
}
