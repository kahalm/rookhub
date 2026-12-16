using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services.Tournaments;

namespace RookHub.Api.Services.Social.YearReviews;

/// <summary>
/// Spielerkarten, die für die Partien am Brett noch fehlen. Gezählt wird in <see cref="Games.BoardGameTimes"/> — dieselbe Liste
/// trägt Zeit und Partienzahl, hier wird nur nachgeholt.
/// </summary>
internal static class YearReviewBoardGames
{
    internal sealed record Card(string PlayerKey, string ChessResultsId, int Snr);

    /// <summary>Spielerkarten klassischer Turniere ab diesem Jahr, deren Partien noch nicht einzeln mit Rundentag vorliegen und die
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
}
