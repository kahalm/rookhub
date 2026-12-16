using System.Globalization;
using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Models;

namespace RookHub.Api.Services.Games;

/// <summary>
/// Bedenkzeit und „klassisch?“ einer Partie. Reihenfolge: Bedenkzeit an der Partie → Turnier (zugeordnete Liga bzw.
/// chess-results-Nummer in <c>[Site]</c>) → Turniername (Blitz/Schnellschach) → die eigenen Turniere, die an diesem Tag liefen, wenn
/// sie sich einig sind. Ist danach nichts bekannt, gilt sie als klassisch, aber <c>Known = false</c>: das reicht nur bei einem
/// Partieformular (man schreibt nur dort), sonst braucht es einen Beleg (<see cref="BoardGameTimes"/>).
/// </summary>
internal sealed partial class BoardGameControls
{
    /// <summary>Ein Turnier von höchstens so vielen Tagen belegt die Partien dieser Tage; eine Liga über den Winter tut das nicht.</summary>
    private const int ProvingDays = 10;

    internal sealed record Verdict(BoardTimeControl? Control, bool Classical, bool Known);
    private sealed record Tournament(BoardTimeControl? Control, TournamentSpeed Speed)
    {
        public bool Says => Speed != TournamentSpeed.Unknown || Control != null;
        public bool Classical => Speed == TournamentSpeed.Unknown ? Control!.IsClassical : Speed == TournamentSpeed.Standard;
    }

    private readonly Dictionary<string, Tournament> _byTournament = new();
    private readonly List<(DateOnly From, DateOnly To, string Id)> _mine = [];

    public static async Task<BoardGameControls> LoadAsync(AppDbContext db, string? playerKey, IEnumerable<int> tnrs, CancellationToken ct)
    {
        var r = new BoardGameControls();
        var ids = tnrs.Select(t => t.ToString(CultureInfo.InvariantCulture)).ToHashSet();
        if (playerKey != null)
        {
            var mine = await db.PlayerTournamentResults.AsNoTracking().Where(p => p.PlayerKey == playerKey && p.EndDate != null)
                .Select(p => new { p.ChessResultsId, p.EndDate, p.GamesJson }).ToListAsync(ct);
            var mineIds = mine.Select(m => m.ChessResultsId).ToList();
            var starts = (await db.TournamentDirectoryEntries.AsNoTracking()
                    .Where(e => e.ChessResultsId != null && mineIds.Contains(e.ChessResultsId) && e.StartDate != null)
                    .Select(e => new { e.ChessResultsId, e.StartDate }).ToListAsync(ct))
                .GroupBy(e => e.ChessResultsId!).ToDictionary(e => e.Key, e => e.Min(x => x.StartDate!.Value));
            // Beginn unbekannt: ab der ersten datierten Partie der Spielerkarte, sonst ist nur der Schlusstag sicher.
            r._mine.AddRange(mine.Select(m => (starts.TryGetValue(m.ChessResultsId, out var s) ? s
                : PlayerTournamentGame.Parse(m.GamesJson).Min(g => g.Date) ?? m.EndDate!.Value, m.EndDate!.Value, m.ChessResultsId)));
            ids.UnionWith(mineIds);
        }
        var wanted = ids.ToList();
        foreach (var t in await db.TournamentTimeControls.AsNoTracking().Where(t => wanted.Contains(t.ChessResultsId))
                     .Select(t => new { t.ChessResultsId, t.TimeControlText, t.Speed }).ToListAsync(ct))
            r._byTournament[t.ChessResultsId] = new(BoardTimeControl.ParseText(t.TimeControlText), t.Speed);
        return r;
    }

    public Verdict Of(BoardGameTimes.Game g, int? tournament)
    {
        if (BoardTimeControl.ParsePgn(g.C.TimeControl) is { } own) return new(own, own.IsClassical, true);
        if ((tournament ?? g.Tnr) is { } tnr && _byTournament.GetValueOrDefault(tnr.ToString(CultureInfo.InvariantCulture)) is { Says: true } t)
            return new(t.Control, t.Classical, true);
        if (g.Event is { } name && FastRe().IsMatch(name)) return new(null, false, true);
        if (g.Tnr is null && tournament is null && g.C.Date is { } day)
        {
            var running = _mine.Where(m => m.From <= day && day <= m.To)
                .Select(m => (T: _byTournament.GetValueOrDefault(m.Id), Short: m.To.DayNumber - m.From.DayNumber < ProvingDays)).ToList();
            if (running.Count > 0 && running.All(k => k.T is { Says: true }))
            {
                if (running.All(k => !k.T!.Classical)) return new(null, false, true);
                var same = running.Select(k => k.T!.Control).Distinct().ToList();
                if (running.All(k => k.T!.Classical)) return new(same.Count == 1 ? same[0] : null, true, running.Any(k => k.Short));
            }
        }
        return new(null, true, false);
    }

    [GeneratedRegex("blitz|bullet|rapid|schnell|aktivschach", RegexOptions.IgnoreCase)]
    private static partial Regex FastRe();
}
