using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services.Tournaments;

namespace RookHub.Api.Services.Social.YearReviews;

/// <summary>
/// Klassische Partien am Brett in einem Kalenderjahr. Zwei Quellen, die sich nicht überschneiden:
/// <list type="bullet">
/// <item>Liga: <see cref="LeagueGame"/> mit der FIDE-ID des Profils, am Datum der Runde, nur wirklich gespielte
/// (<see cref="LeagueGame.Forfeit"/> = 0 und Ergebnis).</item>
/// <item>Einzelturniere: <see cref="PlayerTournamentResult.GamesPlayed"/> der Turniere mit Bedenkzeitklasse
/// <see cref="TournamentSpeed.Standard"/>. Ein Turnier, das selbst als Liga geführt wird, fällt hier heraus. Gezählt wird nur
/// eine Karte ab Fassung <see cref="TournamentHistoryService.CurrentCardVersion"/>: ältere rechnen spielfreie Runden
/// („not paired“) und kampflose Partien mit. Sie werden beim Aufruf nachgeholt (<see cref="OutdatedCardsAsync"/>).</item>
/// </list>
/// Von Hand eingetragene Partien und PGN-Importe zählen nicht: dort steht nicht sicher, ob sie klassisch waren, und viele
/// davon sind schon über Liga oder Turnier gezählt.
/// </summary>
internal static class YearReviewBoardGames
{
    private static readonly Regex TeamEvent = new(@"liga|league|mannschaft|\bteam|\bTMM\b|\bMMM\b", RegexOptions.IgnoreCase | RegexOptions.Compiled);

    public static async Task<(int League, int Tournament)> CountAsync(AppDbContext db, UserProfile? profile, YearReviewPeriod period, CancellationToken ct)
    {
        if (profile is null) return (0, 0);
        return (await LeagueAsync(db, profile.FideId, period, ct), await TournamentsAsync(db, profile, period, ct));
    }

    private static async Task<int> LeagueAsync(AppDbContext db, string? fideId, YearReviewPeriod period, CancellationToken ct)
    {
        var fide = fideId?.Trim();
        if (string.IsNullOrEmpty(fide)) return 0;
        var (first, last) = (period.FirstDay, period.LastDay);
        return await db.LeagueGames.AsNoTracking()
            .Where(g => (g.HomeFide == fide || g.AwayFide == fide) && g.Forfeit == 0 && g.HomeScore != null
                && db.LeagueRounds.Any(r => r.Tnr == g.Tnr && r.Round == g.Round && r.Date >= first && r.Date <= last))
            .CountAsync(ct);
    }

    private static async Task<int> TournamentsAsync(AppDbContext db, UserProfile profile, YearReviewPeriod period, CancellationToken ct)
    {
        var identity = TournamentHistoryService.IdentityOf(profile.LastName, profile.FirstName, profile.FideId, profile.ChessResultsId);
        if (identity is null) return 0;
        var first = period.FirstDay;
        var rows = await (
            from r in db.PlayerTournamentResults.AsNoTracking()
            where r.PlayerKey == identity.Key && r.GamesPlayed > 0 && r.EndDate >= first
                && r.CardVersion >= TournamentHistoryService.CurrentCardVersion
            join t in db.TournamentTimeControls.AsNoTracking() on r.ChessResultsId equals t.ChessResultsId
            where t.Speed == TournamentSpeed.Standard
            select new { r.ChessResultsId, r.TournamentName, r.EndDate, r.Rounds, r.GamesPlayed }).ToListAsync(ct);
        if (rows.Count == 0) return 0;

        var numbers = rows.Select(r => int.TryParse(r.ChessResultsId, out var n) ? n : 0).Where(n => n > 0).ToList();
        var leagues = (await db.LeagueTournaments.AsNoTracking().Where(l => numbers.Contains(l.Tnr)).Select(l => l.Tnr).ToListAsync(ct)).ToHashSet();
        var ids = rows.Select(r => r.ChessResultsId).ToList();
        var entries = (await db.TournamentDirectoryEntries.AsNoTracking().Where(e => e.ChessResultsId != null && ids.Contains(e.ChessResultsId))
                .Select(e => new { e.Id, e.ChessResultsId, e.StartDate }).ToListAsync(ct))
            .GroupBy(e => e.ChessResultsId!).ToDictionary(g => g.Key, g => g.First());
        var entryIds = entries.Values.Select(e => e.Id).ToList();
        var rounds = (await db.TournamentDirectoryRounds.AsNoTracking().Where(r => entryIds.Contains(r.TournamentDirectoryEntryId))
            .Select(r => new { r.TournamentDirectoryEntryId, r.Date }).ToListAsync(ct)).ToLookup(r => r.TournamentDirectoryEntryId, r => r.Date);

        var total = 0;
        foreach (var r in rows.DistinctBy(r => r.ChessResultsId))
        {
            if (int.TryParse(r.ChessResultsId, out var n) && leagues.Contains(n)) continue;
            var entry = entries.GetValueOrDefault(r.ChessResultsId);
            total += GamesInYear(r.TournamentName, entry?.StartDate, r.EndDate!.Value, r.Rounds, r.GamesPlayed!.Value,
                entry is null ? [] : rounds[entry.Id].ToList(), period.Year);
        }
        return total;
    }

    internal sealed record Card(string PlayerKey, string ChessResultsId, int Snr);

    /// <summary>Spielerkarten klassischer Turniere ab diesem Jahr, deren Partienzahl noch nach der alten Regel zählt und die
    /// jetzt (wieder) geholt werden dürfen — die jüngsten zuerst, höchstens 20.</summary>
    public static async Task<List<Card>> OutdatedCardsAsync(AppDbContext db, UserProfile? profile, YearReviewPeriod period, DateTime nowUtc, CancellationToken ct)
    {
        if (TournamentHistoryService.IdentityOf(profile?.LastName, profile?.FirstName, profile?.FideId, profile?.ChessResultsId) is not { } identity) return [];
        var (first, today) = (period.FirstDay, DateOnly.FromDateTime(nowUtc));
        var rows = await db.PlayerTournamentResults.AsNoTracking()
            .Where(r => r.PlayerKey == identity.Key && r.EndDate >= first && r.CardVersion < TournamentHistoryService.CurrentCardVersion
                && db.TournamentTimeControls.Any(t => t.ChessResultsId == r.ChessResultsId && t.Speed == TournamentSpeed.Standard))
            .ToListAsync(ct);
        return rows.Where(r => TournamentHistoryService.NeedsCard(r, today, nowUtc)).OrderByDescending(r => r.EndDate).Take(20)
            .Select(r => new Card(r.PlayerKey, r.ChessResultsId, r.Snr)).ToList();
    }

    /// <summary>
    /// Wie viele der Partien eines Turniers ins Kalenderjahr fallen. Liegt es ganz im Jahr: alle. Geht es über den
    /// Jahreswechsel: anteilig nach den Rundendaten, ohne Rundendaten gar nicht (lieber eine zu wenig als eine erfundene).
    /// Ist der Beginn unbekannt, gilt das Ende — außer das Turnier kann nach seiner Rundenzahl nicht im selben Jahr begonnen
    /// haben, oder es ist ein Mannschaftsbewerb, der üblicherweise über den Winter läuft.
    /// </summary>
    internal static int GamesInYear(string name, DateOnly? start, DateOnly end, int? rounds, int played, IReadOnlyList<DateOnly> roundDates, int year)
    {
        if (roundDates.Count > 0)
        {
            var inYear = roundDates.Count(d => d.Year == year);
            return inYear == roundDates.Count ? played : (int)Math.Round((double)played * inYear / roundDates.Count, MidpointRounding.AwayFromZero);
        }
        if (end.Year != year) return 0;
        if (start is { } s) return s.Year == year ? played : 0;
        if (TeamEvent.IsMatch(name)) return 0;
        return end.DayOfYear * 2 < (rounds ?? 0) ? 0 : played;   // höchstens zwei klassische Runden am Tag
    }
}
