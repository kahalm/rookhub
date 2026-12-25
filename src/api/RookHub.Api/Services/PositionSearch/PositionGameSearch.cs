using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Library;
using RookHub.Api.Models;
using RookHub.Api.Services.Library;
using RookHub.Api.Services.Games;

namespace RookHub.Api.Services.PositionSearch;

/// <summary>
/// „In welchen Partien?" am Analysebrett (1.139.0): Partien in RookHub, die durch eine Stellung gehen — Zugumstellungen
/// eingeschlossen. Keine neue Suche, sondern die vorhandenen Stellungsindizes:
/// <list type="bullet">
/// <item><b>library</b>: Rohbestand/Meisterpartien über <see cref="LibraryGamePosition"/> (Hash je Stellung der ersten
/// 30 Halbzüge, <see cref="LibraryPositionIndexer"/>, Schlüssel <see cref="GuessPositionKey"/>). Sortiert nach Id absteigend
/// ENTLANG des Primärschlüssels (KeyHash, LibraryGameId) — eine Sortierung nach Elo kostete nach 1.e4 (60 000 Partien) auf
/// Dev 10,8 s, so 0,19 s. Gezählt wird bis <see cref="CountCap"/>.</item>
/// <item><b>mine</b>: eigene gespeicherte Partien mit Analyse (<see cref="SavedGame.GameAnalysisId"/>) über deren
/// Stellungszeilen (<see cref="GameAnalysisPosition"/>) — je Konto nur ein paar Hundert Partien.</item>
/// </list>
/// Lichess und die Lichess-Meisterdatenbank fragt das Panel über den vorhandenen Explorer (<c>/api/explorer/games</c>).
/// </summary>
public class PositionGameSearch(AppDbContext db)
{
    public const int MaxPage = 50;
    public const int CountCap = 10_000;

    /// <summary>Weiter als bis zum Zähldeckel (<see cref="CountCap"/>) wird nicht geblättert.</summary>
    internal static int ClampSkip(int skip) => Math.Clamp(skip, 0, CountCap);

    public sealed record Filter(int? MinElo, int? MaxElo, int? FromYear, int? ToYear);

    public async Task<PositionGamesResultDto> LibraryAsync(string fen, Filter f, int skip, int take, CancellationToken ct)
    {
        var key = GuessPositionSearch.KeyOrThrow(fen);
        var hash = GuessPositionKey.HashKey(key);
        skip = ClampSkip(skip);
        take = Math.Clamp(take <= 0 ? 20 : take, 1, MaxPage);

        var games = db.LibraryGames.AsNoTracking()
            .Where(g => g.Status != LibraryGameStatus.Rejected && g.Status != LibraryGameStatus.Duplicate);
        if (f.MinElo is int min) games = games.Where(g => g.WhiteElo >= min && g.BlackElo >= min);
        if (f.MaxElo is int max) games = games.Where(g => g.WhiteElo <= max && g.BlackElo <= max);
        if (f.FromYear is int from) games = games.Where(g => g.PlayedYear >= from);
        if (f.ToYear is int to) games = games.Where(g => g.PlayedYear <= to);

        var hits = from p in db.LibraryGamePositions.AsNoTracking()
                   where p.KeyHash == hash
                   join g in games on p.LibraryGameId equals g.Id
                   select p;

        // Eine Partie kann dieselbe Stellung zweimal erreichen (Primärschlüssel mit Ply) — Zeilen großzügig holen, im
        // Speicher je Partie die früheste behalten.
        var rows = await hits.OrderByDescending(p => p.LibraryGameId).ThenBy(p => p.Ply)
            .Select(p => new { p.LibraryGameId, p.Ply, p.NextSan })
            .Take((skip + take) * 2 + 10)
            .ToListAsync(ct);
        var firstHit = rows.GroupBy(r => r.LibraryGameId).Select(g => g.First()).ToList();
        var page = firstHit.Skip(skip).Take(take).ToList();

        var total = await hits.Select(p => p.LibraryGameId).Distinct().Take(CountCap + 1).CountAsync(ct);
        var ids = page.Select(p => p.LibraryGameId).ToList();
        var meta = await db.LibraryGames.AsNoTracking().Where(g => ids.Contains(g.Id))
            .Select(g => new { g.Id, g.White, g.Black, g.WhiteElo, g.BlackElo, g.Result, g.Event, g.PlayedYear, g.GameAnalysisId })
            .ToDictionaryAsync(g => g.Id, ct);
        // Gerechnet und freigegeben → als Punktepartie spielbar; sonst gibt es (noch) keine Seite dafür.
        var analysisIds = meta.Values.Where(m => m.GameAnalysisId != null).Select(m => m.GameAnalysisId!.Value).ToList();
        var playable = (await GameAnalysisQueries.PublicReady(db.GameAnalyses.AsNoTracking())
            .Where(a => analysisIds.Contains(a.Id)).Select(a => a.Id).ToListAsync(ct)).ToHashSet();

        return new PositionGamesResultDto
        {
            Source = "library",
            Total = Math.Min(total, CountCap),
            TotalCapped = total > CountCap,
            HasMore = skip < CountCap && (firstHit.Count > skip + take || total > skip + take),
            Games = page.Where(p => meta.ContainsKey(p.LibraryGameId)).Select(p =>
            {
                var m = meta[p.LibraryGameId];
                return new PositionGameDto
                {
                    Id = m.Id, White = m.White, Black = m.Black, WhiteElo = m.WhiteElo, BlackElo = m.BlackElo,
                    Result = m.Result, Event = m.Event, Year = m.PlayedYear, Ply = p.Ply, NextSan = p.NextSan,
                    Path = m.GameAnalysisId is int a && playable.Contains(a) ? "/guess/" + a : null,
                };
            }).ToList(),
        };
    }

    /// <summary>Höchstens so viele Stellungszeilen der eigenen Analysen werden geprüft (ein Konto hat ein paar Hundert).</summary>
    public const int MaxOwnRows = 20_000;

    public async Task<PositionGamesResultDto> MineAsync(int userId, string fen, int skip, int take, CancellationToken ct)
    {
        var key = GuessPositionSearch.KeyOrThrow(fen);
        skip = ClampSkip(skip);
        take = Math.Clamp(take <= 0 ? 20 : take, 1, MaxPage);
        var parts = key.Split(' ');
        var pattern = OpeningLines.EscapeLike(parts[0] + " " + parts[1] + " ") + "%";

        var own = await db.SavedGames.AsNoTracking()
            .Where(s => s.UserId == userId && s.GameAnalysisId != null)
            .Select(s => new { s.Id, AnalysisId = s.GameAnalysisId!.Value, s.White, s.Black, s.Result, s.PlayedAt })
            .ToListAsync(ct);
        var result = new PositionGamesResultDto { Source = "mine" };
        if (own.Count == 0) return result;
        var analysisIds = own.Select(o => o.AnalysisId).Distinct().ToList();
        // Über den Index (GameAnalysisId, Ply) nur die eigenen Analysen lesen, dann genau vergleichen (die Spalte vergleicht
        // ohne Groß-/Kleinschreibung).
        var rows = await db.GameAnalysisPositions.AsNoTracking()
            .Where(p => analysisIds.Contains(p.GameAnalysisId) && EF.Functions.Like(p.Fen, pattern, OpeningLines.LikeEscape))
            .OrderBy(p => p.GameAnalysisId).ThenBy(p => p.Ply)
            .Select(p => new { p.GameAnalysisId, p.Ply, p.Fen, p.GameMoveSan })
            .Take(MaxOwnRows)
            .ToListAsync(ct);
        var firstByAnalysis = rows.Where(r => GuessPositionKey.Of(r.Fen) == key)
            .GroupBy(r => r.GameAnalysisId).ToDictionary(g => g.Key, g => g.First());

        var hits = own.Where(o => firstByAnalysis.ContainsKey(o.AnalysisId))
            .OrderByDescending(o => o.PlayedAt ?? DateTime.MinValue).ThenByDescending(o => o.Id).ToList();
        result.Total = hits.Count;
        result.HasMore = skip < CountCap && hits.Count > skip + take;
        result.Games = hits.Skip(skip).Take(take).Select(o =>
        {
            var p = firstByAnalysis[o.AnalysisId];
            return new PositionGameDto
            {
                Id = o.Id, White = o.White, Black = o.Black, Result = o.Result, Year = o.PlayedAt?.Year,
                Ply = p.Ply, NextSan = string.IsNullOrEmpty(p.GameMoveSan) ? null : p.GameMoveSan, Path = "/games/" + o.Id,
            };
        }).ToList();
        return result;
    }
}
