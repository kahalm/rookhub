using System.ComponentModel.DataAnnotations;

namespace RookHub.Api.Models;

public class UserProfile
{
    public int Id { get; set; }

    public int UserId { get; set; }
    public AppUser User { get; set; } = null!;

    [MaxLength(50)]
    public string? FirstName { get; set; }

    [MaxLength(50)]
    public string? LastName { get; set; }

    [MaxLength(100)]
    public string? DisplayName { get; set; }

    [MaxLength(20)]
    public string? FideId { get; set; }

    [MaxLength(20)]
    public string? ChessResultsId { get; set; }

    [MaxLength(50)]
    public string? ChessComUsername { get; set; }

    [MaxLength(50)]
    public string? LichessUsername { get; set; }

    /// <summary>Verknüpfte Discord-User-ID (Snowflake) — eindeutig, ≤ 1 RookHub-User je Discord-ID.</summary>
    [MaxLength(32)]
    public string? DiscordId { get; set; }

    [MaxLength(64)]
    public string? DiscordUsername { get; set; }

    // User Preferences (synced across devices)
    [MaxLength(20)]
    public string? BoardTheme { get; set; }

    [MaxLength(20)]
    public string? PieceSet { get; set; }

    public int? StockfishDepth { get; set; }

    [MaxLength(20)]
    public string? PuzzleDifficulty { get; set; }

    public int? BookStockfishDepth { get; set; }

    /// <summary>Sprache der Partie-Zusammenfassungen (1.150.0): <c>null</c> = wie die Oberflächensprache, sonst eine der 25
    /// Oberflächensprachen (<c>Services/SummaryLanguages.cs</c>). Bestimmt Anzeige, Anfordern und Teilen-Links für angemeldete Leser.</summary>
    [MaxLength(8)]
    public string? SummaryLanguage { get; set; }

    /// <summary>Zugschreibweise in der Anzeige: <c>null</c> = Figurenbuchstaben der Oberflächensprache („Sf3“), <c>figurine</c> =
    /// Figurensymbole („♘f3“), <c>english</c> = „Nf3“. Gespeichert, eingegeben und exportiert wird immer englisch.</summary>
    [MaxLength(12)]
    public string? MoveNotation { get; set; }

    /// <summary>Spielweise je Puzzle-Bereich (Bereich → {mode, at}) als JSON, über alle Geräte (1.015.1). Vorher nur im
    /// localStorage des Geräts — der wurde beim Abmelden geräumt, und die Frage kam wieder. Lesen/Zusammenführen:
    /// <see cref="Services.Accounts.ProfileChoiceMaps"/>.</summary>
    public string? SolveModesJson { get; set; }

    /// <summary>Sprachwahl der Kurs-Kommentare je Kurs (<c>b&lt;bookId&gt;</c> → {lang, at}) als JSON, über alle Geräte.</summary>
    public string? CourseLanguagesJson { get; set; }

    /// <summary>Anzeige-Vorlieben der Oberflächen (Whitelist <see cref="Services.Accounts.UiPrefKeys"/>, Schlüssel →
    /// {v: roher Speicherwert, at}) als JSON — vorher nur im localStorage, beim Abmelden bzw. Gerätewechsel verloren (1.018.0).</summary>
    public string? UiPrefsJson { get; set; }

    /// <summary>Online-Partien (Lichess/chess.com) als Trainingszeit zählen. Gerechnet wird beim Abruf, der Schalter wirkt also auch
    /// rückwirkend; erfasst werden die Zeiten in jedem Fall.</summary>
    public bool CountOnlineGames { get; set; } = true;

    /// <summary>Zeitpunkt der Bestätigung des Chessable-Haftungsausschlusses (null = noch nicht bestätigt).</summary>
    public DateTime? ChessableDisclaimerAcceptedAt { get; set; }
}
