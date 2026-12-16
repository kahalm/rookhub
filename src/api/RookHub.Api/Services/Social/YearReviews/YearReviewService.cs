using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Social;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services.EngineBroker;
using RookHub.Api.Services.Games;

namespace RookHub.Api.Services.Social.YearReviews;

/// <summary>
/// Jahresrückblick: setzt die Folien eines Kontos für ein Kalenderjahr zusammen, hält die eigenen Ergänzungen und den
/// öffentlichen Link. Lesen hat keine Nebenwirkung; Werte von außen holt der Hintergrunddienst auf Anforderung
/// (<see cref="RequestExternalAsync"/>). Zählregeln: <c>docs/api/jahresrueckblick.md</c>.
/// </summary>
public sealed class YearReviewService
{
    private static readonly TimeSpan CacheTime = TimeSpan.FromSeconds(60);

    private readonly AppDbContext _db;
    private readonly YearReviewWins _wins;
    private readonly IMemoryCache? _cache;
    private readonly TimeProvider _time;

    public YearReviewService(AppDbContext db, YearReviewWins wins, IMemoryCache? cache = null, TimeProvider? time = null)
    {
        _db = db; _wins = wins; _cache = cache; _time = time ?? TimeProvider.System;
    }

    private DateTime Now => _time.GetUtcNow().UtcDateTime;

    private Task<YearReview?> RowAsync(int userId, int year, CancellationToken ct) =>
        _db.YearReviews.FirstOrDefaultAsync(r => r.UserId == userId && r.Year == year, ct);

    private Task<YearReview?> ReadRowAsync(int userId, int year, CancellationToken ct) =>
        _db.YearReviews.AsNoTracking().FirstOrDefaultAsync(r => r.UserId == userId && r.Year == year, ct);

    private Task<UserProfile?> ProfileAsync(int userId, CancellationToken ct) =>
        _db.UserProfiles.AsNoTracking().FirstOrDefaultAsync(p => p.UserId == userId, ct);

    /// <summary>Wählbar sind die Jahre ab der Anmeldung (bzw. ab der ersten eingetragenen Aktivität) bis heute; sonst 404.</summary>
    private async Task<int> RequireYearAsync(int userId, int year, string? zone, CancellationToken ct)
    {
        var user = await _db.AppUsers.AsNoTracking().Where(u => u.Id == userId && u.DeletedAt == null)
            .Select(u => new { u.CreatedAt }).FirstOrDefaultAsync(ct) ?? throw new NotFoundException("User not found.");
        var period = new YearReviewPeriod(2000, zone, Now);   // nur Zeitzone und heute
        var manual = await _db.ManualActivities.AsNoTracking().Where(m => m.UserId == userId).MinAsync(m => (DateOnly?)m.Date, ct);
        var first = Math.Min(period.Local(user.CreatedAt).Year, manual?.Year ?? int.MaxValue);
        if (year < first || year > period.Today.Year) throw new NotFoundException("No review for this year.");
        return first;
    }

    // ── Lesen ───────────────────────────────────────────────────────────────────────────────────

    public async Task<OwnYearReviewDto> GetOwnAsync(int userId, int year, CancellationToken ct = default)
    {
        var row = await ReadRowAsync(userId, year, ct);
        var firstYear = await RequireYearAsync(userId, year, row?.TimeZone, ct);
        var accounts = YearReviewExternal.AccountsOf(await ProfileAsync(userId, ct));
        var data = YearReviewExternalData.Parse(row?.ExternalJson);
        return new OwnYearReviewDto
        {
            Review = await ComposeAsync(userId, year, row, ct),
            Settings = SettingsOf(row),
            ShareToken = row?.ShareToken,
            FirstYear = firstYear,
            ExternalPending = row?.ExternalRequestedAt != null,
            ExternalFailed = accounts.Where(a => data.Of(a.Key) is { Failed: true }).Select(a => a.Key).ToList(),
            ExternalMissing = YearReviewExternal.Sources.Where(s => !accounts.ContainsKey(s)).ToList(),
        };
    }

    /// <summary>Über den öffentlichen Link; <c>null</c> = unbekannt, ausgeschaltet oder Konto gelöscht. Die Prüfung des Tokens geht
    /// immer an die Datenbank — Ausschalten wirkt sofort.</summary>
    public async Task<YearReviewDto?> GetSharedAsync(string token, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(token) || token.Length > 32) return null;
        var row = await _db.YearReviews.AsNoTracking().FirstOrDefaultAsync(r => r.ShareToken == token && r.User!.DeletedAt == null, ct);
        // MariaDB vergleicht ohne Groß/klein — das Token gilt nur genau.
        if (row is null || !string.Equals(row.ShareToken, token, StringComparison.Ordinal)) return null;
        return await ComposeAsync(row.UserId, row.Year, row, ct);
    }

    private sealed record CacheKey(int UserId, int Year, DateTime? Updated, DateTime? Fetched);

    private async Task<YearReviewDto> ComposeAsync(int userId, int year, YearReview? row, CancellationToken ct)
    {
        var key = new CacheKey(userId, year, row?.UpdatedAt, row?.ExternalFetchedAt);
        if (_cache?.TryGetValue(key, out YearReviewDto? hit) == true && hit != null) return hit;
        var dto = await BuildAsync(userId, year, row, ct);
        _cache?.Set(key, dto, CacheTime);
        return dto;
    }

    private async Task<YearReviewDto> BuildAsync(int userId, int year, YearReview? row, CancellationToken ct)
    {
        var period = new YearReviewPeriod(year, row?.TimeZone, Now);
        var user = await _db.AppUsers.AsNoTracking().Where(u => u.Id == userId).Select(u => new { u.Username, u.CreatedAt }).FirstAsync(ct);
        var profile = await ProfileAsync(userId, ct);
        var training = await YearReviewTraining.LoadAsync(_db, userId, period, ct);
        var best = await _wins.BestAsync(await _wins.ListAsync(userId, period, ct), row, ct);

        var joined = DateOnly.FromDateTime(period.Local(user.CreatedAt));
        var firstActive = training.DaySeconds.Count > 0 ? training.DaySeconds.Keys.First() : joined;
        var from = joined < firstActive ? joined : firstActive;

        var accounts = YearReviewExternal.AccountsOf(profile);
        var data = YearReviewExternalData.Parse(row?.ExternalJson);
        // Nur Werte, die zum heutigen Konto im Profil gehören.
        YearReviewSource? Of(string source) => data.Of(source) is { } s && accounts.TryGetValue(source, out var account)
            && string.Equals(s.Account, account, StringComparison.OrdinalIgnoreCase) ? s : null;

        return new YearReviewDto
        {
            Year = year,
            Name = user.Username,
            Running = period.Running,
            From = from < period.FirstDay ? period.FirstDay : from,
            Through = period.Through,
            Time = TimeOf(training, row),
            Days = training.DaySeconds.Select(d => new YearReviewDayDto(d.Key, YearReviewTraining.LevelOf(d.Value))).ToList(),
            Streak = StreakOf(training, row),
            Solved = new YearReviewSolvedDto { Total = training.SolvedByMonth.Sum(), Months = training.SolvedByMonth, Accuracy = training.Accuracy },
            HourMinutes = training.HourSeconds.Select(s => (int)Math.Round(s / 60.0)).ToArray(),
            Ratings = YearReviewExternal.Sources.Select(s => RatingOf(s, Of(s))).OfType<YearReviewRatingDto>().ToList(),
            Courses = training.Courses,
            Games = new YearReviewGamesDto
            {
                ChessCom = Of(YearReviewExternal.ChessComSource)?.Games, Lichess = Of(YearReviewExternal.LichessSource)?.Games,
                League = training.LeagueGames, Tournament = training.TournamentGames,
            },
            BestWin = best,
        };
    }

    /// <summary>Eigene Angaben: Chessable ERSETZT die erfasste Zeit, Offline kommt DAZU.</summary>
    internal static YearReviewTimeDto TimeOf(YearReviewTraining t, YearReview? row)
    {
        var chessable = row?.ChessableMinutes is { } own ? own * 60L : t.Chessable;
        var offline = t.Offline + (row?.ExtraOfflineMinutes ?? 0) * 60L;
        return new YearReviewTimeDto
        {
            PuzzleSeconds = t.Puzzle, CourseSeconds = t.Course, WoodpeckerSeconds = t.Woodpecker,
            ChessableSeconds = chessable, BlitzSeconds = t.Blitz, RapidSeconds = t.Rapid, ClassicalSeconds = t.Classical, LessonSeconds = t.Lesson, RctSeconds = t.Rct, OfflineSeconds = offline,
            TotalSeconds = t.Puzzle + t.Course + t.Woodpecker + chessable + t.Blitz + t.Rapid + t.Classical + t.Lesson + t.Rct + offline,
            ChessableOwn = row?.ChessableMinutes != null,
            OfflineOwn = row?.ExtraOfflineMinutes > 0,
            ChessableMoves = row?.ChessableMoves ?? t.ChessableMoves,
            ChessableMovesOwn = row?.ChessableMoves != null,
        };
    }

    /// <summary>Die längere von erfasster Serie und eigener Chessable-Angabe. Trainingstage entstehen daraus keine.</summary>
    internal static YearReviewStreakDto? StreakOf(YearReviewTraining t, YearReview? row)
    {
        var recorded = YearReviewTraining.LongestStreak(t.DaySeconds.Keys);
        if (row is not { ChessableStreakFrom: { } a, ChessableStreakTo: { } b } || b < a) return recorded;
        var days = b.DayNumber - a.DayNumber + 1;
        return days > (recorded?.Days ?? 0) ? new YearReviewStreakDto(days, a, b, true) : recorded;
    }

    private static YearReviewRatingDto? RatingOf(string source, YearReviewSource? s)
    {
        if (s is null || s.Points.Count == 0) return null;
        var peak = s.Points.MaxBy(p => p.Value)!;
        return new YearReviewRatingDto(source, s.Points[^1].Value, peak.Value, peak.Date,
            s.Points.Select(p => new YearReviewRatingPointDto(p.Date, p.Value)).ToList());
    }

    private static YearReviewSettingsDto SettingsOf(YearReview? r) => r is null ? new() : new()
    {
        ExtraOfflineMinutes = r.ExtraOfflineMinutes, ChessableMinutes = r.ChessableMinutes, ChessableMoves = r.ChessableMoves,
        ChessableStreakFrom = r.ChessableStreakFrom, ChessableStreakTo = r.ChessableStreakTo,
        BestWinGameId = r.BestWinGameId, BestWinTitle = r.BestWinTitle, HideOpponent = r.HideOpponent,
    };

    /// <summary>Die eigenen Siege des Jahres zur Auswahl, der beste zuerst.</summary>
    public async Task<List<YearReviewWinOptionDto>> WinOptionsAsync(int userId, int year, CancellationToken ct = default)
    {
        var row = await ReadRowAsync(userId, year, ct);
        await RequireYearAsync(userId, year, row?.TimeZone, ct);
        var wins = await _wins.ListAsync(userId, new YearReviewPeriod(year, row?.TimeZone, Now), ct);
        return await _wins.OptionsAsync(wins.Take(200).ToList(), ct);
    }

    // ── Schreiben ───────────────────────────────────────────────────────────────────────────────

    private async Task<YearReview> EnsureRowAsync(int userId, int year, CancellationToken ct)
    {
        if (await RowAsync(userId, year, ct) is { } row) return row;
        _db.YearReviews.Add(new YearReview { UserId = userId, Year = year, CreatedAt = Now, UpdatedAt = Now });
        await _db.SaveIgnoringUniqueRaceAsync(ct: ct);   // zwei Reiter zugleich: die Zeile des anderen nehmen
        return (await RowAsync(userId, year, ct))!;
    }

    public async Task<OwnYearReviewDto> SaveSettingsAsync(int userId, int year, YearReviewSettingsDto input, CancellationToken ct = default)
    {
        var zone = (await ReadRowAsync(userId, year, ct))?.TimeZone;
        await RequireYearAsync(userId, year, zone, ct);
        var period = new YearReviewPeriod(year, zone, Now);

        if (input.ChessableStreakFrom is null != input.ChessableStreakTo is null)
            throw new DomainValidationException("Serie: Anfang und Ende angeben.");
        if (input is { ChessableStreakFrom: { } a, ChessableStreakTo: { } b } && (a > b || !period.Contains(a) || b > period.Through))
            throw new DomainValidationException("Serie: Anfang und Ende müssen im Jahr liegen und dürfen nicht in der Zukunft sein.");
        var title = string.IsNullOrWhiteSpace(input.BestWinTitle) ? null : PlayerTitles.Normalize(input.BestWinTitle)
            ?? throw new DomainValidationException("Unbekannter Titel.");
        if (input.BestWinGameId is { } game && (await _wins.ListAsync(userId, period, ct)).All(w => w.Id != game))
            throw new DomainValidationException("Diese Partie ist kein eigener Sieg aus diesem Jahr.");

        var row = await EnsureRowAsync(userId, year, ct);
        row.ExtraOfflineMinutes = input.ExtraOfflineMinutes is > 0 ? input.ExtraOfflineMinutes : null;
        row.ChessableMinutes = input.ChessableMinutes;
        row.ChessableMoves = input.ChessableMoves;
        row.ChessableStreakFrom = input.ChessableStreakFrom;
        row.ChessableStreakTo = input.ChessableStreakTo;
        row.BestWinGameId = input.BestWinGameId;
        row.BestWinTitle = input.BestWinGameId is null ? null : title;   // der Titel gehört zur gewählten Partie
        row.HideOpponent = input.HideOpponent;
        row.UpdatedAt = Now;
        await _db.SaveChangesAsync(ct);
        return await GetOwnAsync(userId, year, ct);
    }

    /// <summary>Öffentlichen Link ein- oder ausschalten. Aus = das Token ist weg; erneutes Einschalten gibt einen NEUEN Link.</summary>
    public async Task<string?> SetSharedAsync(int userId, int year, bool enabled, CancellationToken ct = default)
    {
        var have = await ReadRowAsync(userId, year, ct);
        await RequireYearAsync(userId, year, have?.TimeZone, ct);
        if (enabled == (have?.ShareToken is not null)) return have?.ShareToken;
        var row = await EnsureRowAsync(userId, year, ct);
        row.ShareToken = enabled ? await ShareTokens.NewUniqueAsync(t => _db.YearReviews.AnyAsync(r => r.ShareToken == t, ct)) : null;
        await _db.SaveChangesAsync(ct);
        return row.ShareToken;
    }

    /// <summary>Merkt die Zeitzone und fordert fällige Werte von außen an. <c>true</c> = ein Abruf steht an.</summary>
    public async Task<bool> RequestExternalAsync(int userId, int year, string? timeZone, CancellationToken ct = default)
    {
        await RequireYearAsync(userId, year, (await ReadRowAsync(userId, year, ct))?.TimeZone, ct);
        var row = await EnsureRowAsync(userId, year, ct);
        if (EngineScheduleRules.ResolveZone(timeZone) is not null && timeZone!.Trim() is var zone && zone != row.TimeZone)
        {
            row.TimeZone = zone;
            row.UpdatedAt = Now;
        }
        var period = new YearReviewPeriod(year, row.TimeZone, Now);
        var profile = await ProfileAsync(userId, ct);
        var data = YearReviewExternalData.Parse(row.ExternalJson);
        if (row.ExternalRequestedAt is null && (YearReviewExternal.AccountsOf(profile).Any(a => YearReviewExternal.IsDue(data.Of(a.Key), a.Value, period, Now))
            || (await YearReviewBoardGames.OutdatedCardsAsync(_db, profile, period, Now, ct)).Count > 0))
            row.ExternalRequestedAt = Now;
        await _db.SaveChangesAsync(ct);
        return row.ExternalRequestedAt is not null;
    }
}
