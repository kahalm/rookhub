using System.ComponentModel.DataAnnotations;

namespace RookHub.Api.Models;

public class AppUser
{
    public int Id { get; set; }

    [Required, MaxLength(50)]
    public string Username { get; set; } = string.Empty;

    // Optional (nullable). Unique-Index erlaubt mehrere NULLs (MySQL/MariaDB).
    [MaxLength(255)]
    public string? Email { get; set; }

    [Required]
    public string PasswordHash { get; set; } = string.Empty;

    /// <summary>
    /// Rotiert bei Passwort-Reset/-Änderung und invalidiert damit alle bereits ausgegebenen JWTs,
    /// die den alten Stempel als <c>sstamp</c>-Claim tragen. <c>null</c> = noch kein Stempel
    /// (Alt-Bestand) → die zugehörigen Tokens werden „grandfathered" (kein Massen-Logout beim Deploy).
    /// </summary>
    [MaxLength(64)]
    public string? SecurityStamp { get; set; }

    public bool IsAdmin { get; set; } = false;

    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;

    /// <summary>Gesetzt, wenn der Account gelöscht/anonymisiert wurde (DSGVO). Solche Accounts
    /// können sich nicht mehr einloggen; PII ist entfernt, Solve-Statistik bleibt anonym erhalten.</summary>
    public DateTime? DeletedAt { get; set; }

    /// <summary>Vom Admin gesperrt bis zu diesem Zeitpunkt (UTC); <c>null</c> = nicht gesperrt. Solange die Sperre
    /// läuft, schlagen Login, JWT- und API-Token-Prüfung fehl; das Konto samt Daten bleibt unberührt (umkehrbar, anders
    /// als die Löschung). Unbefristet = <see cref="LockedIndefinitely"/>.</summary>
    public DateTime? LockedUntil { get; set; }

    /// <summary>Sperrende einer unbefristeten Sperre: ein fester Wert sicher im Bereich von DATETIME(6) (bewusst nicht
    /// <see cref="DateTime.MaxValue"/> mit seinen sieben Nachkommastellen).</summary>
    /// <summary>Anonymes Gastprofil der RepCheck-Erweiterung (1.171.0, <c>POST /api/extension/guest</c>): ohne Passwort-Login,
    /// ohne E-Mail, nur über sein Extension-Token erreichbar; nicht in Suche/Ranglisten, nichts teilbar
    /// (<see cref="Authorization.RequireRealAccountAttribute"/>). Bewusst OHNE automatisches Aufräumen und ohne eigene Kontingente
    /// (Vorgabe des Users 19.12.2026).</summary>
    public bool IsGuest { get; set; }

    /// <summary>Gastprofil, dessen Daten in dieses echte Konto übernommen wurden (<c>POST /api/extension/guest/merge</c>);
    /// gesetzt am GAST. Danach hat der Gast keine Tokens mehr; die Zeile selbst bleibt (kein Aufräumen).</summary>
    public int? GuestMergedIntoUserId { get; set; }

    /// <summary>Zeitpunkt der Übernahme (UTC), siehe <see cref="GuestMergedIntoUserId"/>.</summary>
    public DateTime? GuestMergedAt { get; set; }

    public static readonly DateTime LockedIndefinitely = new(9999, 12, 31, 0, 0, 0, DateTimeKind.Utc);

    /// <summary>Läuft zum Zeitpunkt <paramref name="nowUtc"/> eine Sperre?</summary>
    public bool IsLockedAt(DateTime nowUtc) => LockedUntil is { } until && until > nowUtc;

    public int PuzzleElo { get; set; } = 1500;

    public int? PuzzleEloViz1 { get; set; }  // Level 1 (Default: 1400)
    public int? PuzzleEloViz2 { get; set; }  // Level 2 (Default: 1300)
    public int? PuzzleEloViz3 { get; set; }  // Level 3 (Default: 1200)
    public int? PuzzleEloViz4 { get; set; }  // Level 4 (Default: 1100)

    public UserProfile? Profile { get; set; }
    public ICollection<Repertoire> Repertoires { get; set; } = new List<Repertoire>();
    public ICollection<TournamentSubscription> TournamentSubscriptions { get; set; } = new List<TournamentSubscription>();
    public ICollection<TournamentFavorite> TournamentFavorites { get; set; } = new List<TournamentFavorite>();
    public ICollection<TournamentUserSetting> TournamentUserSettings { get; set; } = new List<TournamentUserSetting>();
    public ICollection<TournamentSearchProfile> TournamentSearchProfiles { get; set; } = new List<TournamentSearchProfile>();
    public ICollection<EndlessProgress> EndlessProgresses { get; set; } = new List<EndlessProgress>();
    public ICollection<EndlessSession> EndlessSessions { get; set; } = new List<EndlessSession>();
    public ICollection<UserGroup> Groups { get; set; } = new List<UserGroup>();
    public ICollection<UserRole> Roles { get; set; } = new List<UserRole>();
    public ICollection<CourseProgress> CourseProgresses { get; set; } = new List<CourseProgress>();
    public ICollection<CoursePuzzleResult> CoursePuzzleResults { get; set; } = new List<CoursePuzzleResult>();
    public ICollection<CoursePin> CoursePins { get; set; } = new List<CoursePin>();
}
