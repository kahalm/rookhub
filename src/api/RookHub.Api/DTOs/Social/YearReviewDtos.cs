using System.ComponentModel.DataAnnotations;

namespace RookHub.Api.DTOs.Social;

/// <summary>Ein Jahresrückblick, wie ihn die Folien zeigen — dieselbe Form für den Besitzer und den öffentlichen Link.
/// Hier steht nur, was auf einer Folie zu sehen ist (je Tag eine Stufe, keine Sekunden).</summary>
public sealed class YearReviewDto
{
    public int Year { get; set; }
    public string Name { get; set; } = string.Empty;
    /// <summary>Das Jahr läuft noch.</summary>
    public bool Running { get; set; }
    /// <summary>Erster und letzter Tag der Zählung (Anmeldung bzw. heute begrenzen das Jahr).</summary>
    public DateOnly From { get; set; }
    public DateOnly Through { get; set; }

    public YearReviewTimeDto Time { get; set; } = new();
    /// <summary>Nur Tage MIT Trainingszeit.</summary>
    public List<YearReviewDayDto> Days { get; set; } = [];
    public YearReviewStreakDto? Streak { get; set; }
    public YearReviewSolvedDto Solved { get; set; } = new();
    /// <summary>Trainingsminuten je Tagesstunde (24 Werte, Ortszeit); Eingetragenes ohne Uhrzeit fehlt.</summary>
    public int[] HourMinutes { get; set; } = new int[24];
    public List<YearReviewRatingDto> Ratings { get; set; } = [];
    public List<YearReviewCourseDto> Courses { get; set; } = [];
    public YearReviewGamesDto Games { get; set; } = new();
    public YearReviewWinDto? BestWin { get; set; }
}

/// <summary>Trainingszeit in Sekunden. <see cref="ChessableOwn"/>/<see cref="OfflineOwn"/>: enthält eine eigene Angabe.</summary>
public sealed class YearReviewTimeDto
{
    public long TotalSeconds { get; set; }
    public long PuzzleSeconds { get; set; }
    public long CourseSeconds { get; set; }
    public long WoodpeckerSeconds { get; set; }
    public long ChessableSeconds { get; set; }
    /// <summary>Gespielte Zeit, online und von Hand; Klassisch samt den eigenen Partien am Brett.</summary>
    public long BlitzSeconds { get; set; }
    public long RapidSeconds { get; set; }
    public long ClassicalSeconds { get; set; }
    /// <summary>Trainerstunden (Dauer der eigenen Aufnahmen).</summary>
    public long LessonSeconds { get; set; }
    /// <summary>Aktive Rechenzeit in „Real Chess Training“.</summary>
    public long RctSeconds { get; set; }
    public long OfflineSeconds { get; set; }
    public bool ChessableOwn { get; set; }
    public bool OfflineOwn { get; set; }
    public int ChessableMoves { get; set; }
    public bool ChessableMovesOwn { get; set; }
}

/// <summary>Stufe 1 (unter 30 min) bis 5 (über 3,5 h).</summary>
public sealed record YearReviewDayDto(DateOnly Date, int Level);

public sealed record YearReviewStreakDto(int Days, DateOnly From, DateOnly To, bool Own);

/// <summary><see cref="Accuracy"/> in Prozent, ohne Endlos (dort ist nur die Zahl der gelösten Aufgaben gespeichert).</summary>
public sealed class YearReviewSolvedDto
{
    public int Total { get; set; }
    public int[] Months { get; set; } = new int[12];
    public double? Accuracy { get; set; }
}

public sealed record YearReviewRatingPointDto(DateOnly Date, int Value);

/// <summary><see cref="Source"/>: <c>fide</c>, <c>chesscom</c> oder <c>lichess</c>.</summary>
public sealed record YearReviewRatingDto(string Source, int Current, int Peak, DateOnly PeakDate, List<YearReviewRatingPointDto> Points);

public sealed record YearReviewCourseDto(string Name, long Seconds);

/// <summary>Partien. Online = gewertete Rapid-Partien, <c>null</c> = kein Konto oder (noch) kein Abruf gelungen.</summary>
public sealed class YearReviewGamesDto
{
    public int? ChessCom { get; set; }
    public int? Lichess { get; set; }
    public int League { get; set; }
    public int Tournament { get; set; }
}

/// <summary>Bester Sieg. <see cref="Opponent"/> ist <c>null</c>, wenn der Nutzer den Namen abgeschaltet hat.</summary>
public sealed class YearReviewWinDto
{
    public string? Opponent { get; set; }
    public string? OpponentTitle { get; set; }
    public int? OpponentRating { get; set; }
    /// <summary>Eigene Wertung laut Partie.</summary>
    public int? OwnRating { get; set; }
    public bool OwnWhite { get; set; }
    public DateOnly? Date { get; set; }
    public string? Event { get; set; }
    public string Fen { get; set; } = string.Empty;
    public string? LastMove { get; set; }
    public int Moves { get; set; }
}

/// <summary>Antwort an den Besitzer: der Rückblick samt Einstellungen und Stand der Abrufe von außen.</summary>
public sealed class OwnYearReviewDto
{
    public YearReviewDto Review { get; set; } = new();
    public YearReviewSettingsDto Settings { get; set; } = new();
    public string? ShareToken { get; set; }
    /// <summary>Frühestes Jahr, das zur Auswahl steht.</summary>
    public int FirstYear { get; set; }
    /// <summary>Ein Abruf bei chess.com, Lichess oder FIDE steht noch aus.</summary>
    public bool ExternalPending { get; set; }
    /// <summary>Quellen, deren letzter Abruf scheiterte (<c>fide</c>, <c>chesscom</c>, <c>lichess</c>).</summary>
    public List<string> ExternalFailed { get; set; } = [];
    /// <summary>Quellen ohne Konto im Profil.</summary>
    public List<string> ExternalMissing { get; set; } = [];
}

public sealed class YearReviewSettingsDto
{
    public const int MaxMinutes = 366 * 24 * 60;

    [Range(0, MaxMinutes)] public int? ExtraOfflineMinutes { get; set; }
    [Range(0, MaxMinutes)] public int? ChessableMinutes { get; set; }
    [Range(0, 5_000_000)] public int? ChessableMoves { get; set; }
    public DateOnly? ChessableStreakFrom { get; set; }
    public DateOnly? ChessableStreakTo { get; set; }
    public int? BestWinGameId { get; set; }
    [MaxLength(5)] public string? BestWinTitle { get; set; }
    public bool HideOpponent { get; set; }
}

public sealed class YearReviewShareInputDto { public bool Enabled { get; set; } }
public sealed record YearReviewShareDto(string? Token);
public sealed record YearReviewPendingDto(bool Pending);

/// <summary><see cref="TimeZone"/>: IANA-Name aus dem Browser.</summary>
public sealed class YearReviewRefreshDto { [MaxLength(64)] public string? TimeZone { get; set; } }

/// <summary>Ein gespeicherter eigener Sieg des Jahres, zur Auswahl als „bester Sieg“.</summary>
public sealed record YearReviewWinOptionDto(int Id, string Opponent, string? OpponentTitle, int? OpponentRating, DateOnly? Date, string? Event);
