using Chess;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Social;
using RookHub.Api.Models;
using RookHub.Api.Services.Games;

namespace RookHub.Api.Services.Social.YearReviews;

/// <summary>
/// Die eigenen Siege des Jahres unter den gespeicherten Partien und daraus der beste: der gegen den höchstbewerteten Gegner.
/// Welche Seite die eigene ist, sagt <see cref="SavedGame.OwnerSide"/>, sonst die FIDE-ID der verbundenen Vereinspartie, sonst
/// der Name (<see cref="SavedGameOwnership"/>).
/// </summary>
public sealed class YearReviewWins
{
    private readonly AppDbContext _db;
    private readonly PlayerTitles _titles;

    public YearReviewWins(AppDbContext db, IMemoryCache? cache = null) { _db = db; _titles = new PlayerTitles(db, cache); }

    internal sealed record Win(int Id, bool OwnWhite, string Opponent, int? Rating, int? OwnRating, DateOnly? Date, bool Online);

    /// <summary>Alle eigenen Siege des Jahres, der beste zuerst. Gleich stark: Brettpartie vor Online-Partie, dann die jüngere.</summary>
    internal async Task<List<Win>> ListAsync(int userId, YearReviewPeriod period, CancellationToken ct)
    {
        var me = await SavedGameOwnership.MeAsync(_db, userId, ct);
        var (start, end) = (period.LoadFromUtc, period.LoadToUtc);
        var rows = await (
            from g in _db.SavedGames.AsNoTracking()
            where g.UserId == userId && (g.Result == "1-0" || g.Result == "0-1")
                && g.PlayedAt >= start && g.PlayedAt < end
            join c in _db.LeagueClubGames.AsNoTracking() on g.LeagueClubGameId equals c.Id into cs
            from c in cs.DefaultIfEmpty()
            select new
            {
                g.Id, g.White, g.Black, g.WhiteElo, g.BlackElo, g.Result, g.PlayedAt, g.OwnerSide, g.Source,
                WhiteFide = c == null ? null : c.WhiteFide, WhiteRealFide = c == null ? null : c.WhiteRealFide,
                BlackFide = c == null ? null : c.BlackFide, BlackRealFide = c == null ? null : c.BlackRealFide,
            }).ToListAsync(ct);

        var wins = new List<Win>();
        foreach (var g in rows)
        {
            // Brettpartien tragen nur ein Datum (00:00) — das wird nicht in eine Zeitzone umgerechnet.
            var at = g.PlayedAt!.Value;
            var day = DateOnly.FromDateTime(at.TimeOfDay == TimeSpan.Zero ? at : period.Local(at));
            if (!period.Contains(day)) continue;
            var white = OwnSide(new SavedGameOwnership.Row(g.OwnerSide, g.White, g.Black, g.WhiteFide, g.WhiteRealFide, g.BlackFide, g.BlackRealFide), me);
            if (white is not { } ownWhite || g.Result != (ownWhite ? "1-0" : "0-1")) continue;
            var opponent = (ownWhite ? g.Black : g.White)?.Trim();
            var rating = ownWhite ? g.BlackElo : g.WhiteElo;
            var own = ownWhite ? g.WhiteElo : g.BlackElo;
            wins.Add(new Win(g.Id, ownWhite, string.IsNullOrEmpty(opponent) ? "?" : opponent, rating > 0 ? rating : null, own > 0 ? own : null, day,
                SavedGameKinds.OnlineSources.Contains(g.Source)));
        }
        return wins.OrderByDescending(w => w.Rating ?? 0).ThenBy(w => w.Online).ThenByDescending(w => w.Date).ThenByDescending(w => w.Id).ToList();
    }

    /// <summary>Die eigene Seite: <c>true</c> = Weiß, <c>false</c> = Schwarz, <c>null</c> = nicht (eindeutig) die eigene Partie.</summary>
    internal static bool? OwnSide(SavedGameOwnership.Row g, SavedGameOwnership.Me me)
    {
        if (g.OwnerSide is "white" or "black") return g.OwnerSide == "white";
        var fide = me.FideId?.Trim();
        if (!string.IsNullOrEmpty(fide))
        {
            if (g.WhiteFide == fide || g.WhiteRealFide == fide) return true;
            if (g.BlackFide == fide || g.BlackRealFide == fide) return false;
        }
        var (white, black) = (SavedGameOwnership.IsMyName(g.White, me), SavedGameOwnership.IsMyName(g.Black, me));
        return white == black ? null : white;
    }

    internal async Task<YearReviewWinDto?> BestAsync(IReadOnlyList<Win> wins, YearReview? row, CancellationToken ct)
    {
        var win = wins.FirstOrDefault(w => w.Id == row?.BestWinGameId) ?? wins.FirstOrDefault(w => w.Rating != null);
        if (win is null) return null;
        var info = (await InfoAsync([win], ct))[win.Id];
        var (fen, last, plies) = FinalPosition(info.Pgn);
        return new YearReviewWinDto
        {
            Opponent = row?.HideOpponent == true ? null : win.Opponent,
            OpponentTitle = win.Id == row?.BestWinGameId && row.BestWinTitle is { } own ? own : info.Title,
            OpponentRating = win.Rating,
            OwnRating = win.OwnRating,
            OwnWhite = win.OwnWhite,
            Date = win.Date,
            Event = info.Event,
            Fen = fen,
            LastMove = last,
            Moves = (plies + 1) / 2,
        };
    }

    internal async Task<List<YearReviewWinOptionDto>> OptionsAsync(IReadOnlyList<Win> wins, CancellationToken ct)
    {
        var info = await InfoAsync(wins, ct);
        return wins.Select(w => new YearReviewWinOptionDto(w.Id, w.Opponent, info[w.Id].Title, w.Rating, w.Date, info[w.Id].Event)).ToList();
    }

    private sealed record Info(string Pgn, string? Title, string? Event);

    /// <summary>PGN, Titel des Gegners und Turnier. Titel: PGN-Kopf und Meldelisten (<see cref="PlayerTitles"/>), sonst der Titel
    /// der verbundenen Ligapartie. Bei Online-Partien nur der Kopf — dort steht ein Kontoname, kein Spieler.</summary>
    private async Task<Dictionary<int, Info>> InfoAsync(IReadOnlyList<Win> wins, CancellationToken ct)
    {
        var ids = wins.Select(w => w.Id).ToList();
        var rows = await (
            from g in _db.SavedGames.AsNoTracking()
            where ids.Contains(g.Id)
            join c in _db.LeagueClubGames.AsNoTracking() on g.LeagueClubGameId equals c.Id into cs
            from c in cs.DefaultIfEmpty()
            join lg in _db.LeagueGames.AsNoTracking() on c.LeagueGameId equals lg.Id into lgs
            from lg in lgs.DefaultIfEmpty()
            join lt in _db.LeagueTournaments.AsNoTracking() on c.LeagueTnr equals lt.Tnr into lts
            from lt in lts.DefaultIfEmpty()
            select new
            {
                g.Id, g.Pgn, g.White, g.Black, g.WhiteElo, g.BlackElo,
                WhiteFide = c == null ? null : c.WhiteRealFide ?? c.WhiteFide, BlackFide = c == null ? null : c.BlackRealFide ?? c.BlackFide,
                ClubEvent = c == null ? null : c.Event, Round = c == null ? null : c.LeagueRound, League = lt == null ? null : lt.Name,
                HomeColor = lg == null ? null : lg.HomeColor, HomeTitle = lg == null ? null : lg.HomeTitle, AwayTitle = lg == null ? null : lg.AwayTitle,
            }).ToListAsync(ct);
        var byId = rows.DistinctBy(r => r.Id).ToDictionary(r => r.Id);

        var sides = wins.Select(w =>
        {
            var g = byId[w.Id];
            var (white, black) = PlayerTitles.SidesOf(g.White, g.Black, g.WhiteElo, g.BlackElo, g.Pgn, (g.WhiteFide, g.BlackFide));
            return w.OwnWhite ? black : white;
        }).ToList();
        var offline = wins.Select((w, i) => (w, i)).Where(x => !x.w.Online).Select(x => x.i).ToList();
        var resolved = await _titles.ResolveAsync(offline.Select(i => sides[i]).ToList(), ct);
        var titles = sides.Select((s, i) => wins[i].Online ? PlayerTitles.Normalize(s.PgnTitle) : null).ToArray();
        for (var k = 0; k < offline.Count; k++) titles[offline[k]] = resolved[k];

        var result = new Dictionary<int, Info>();
        for (var i = 0; i < wins.Count; i++)
        {
            var (w, g) = (wins[i], byId[wins[i].Id]);
            if (titles[i] is null && g.HomeColor is "w" or "s")
            {
                var opponentIsHome = (g.HomeColor == "w") != w.OwnWhite;
                titles[i] = PlayerTitles.Normalize(opponentIsHome ? g.HomeTitle : g.AwayTitle);
            }
            var head = g.Pgn.Length > SavedGameEventLabel.HeadChars ? g.Pgn[..SavedGameEventLabel.HeadChars] : g.Pgn;
            result[w.Id] = new Info(g.Pgn, titles[i], w.Online ? null : SavedGameEventLabel.Of(g.League, g.Round, g.ClubEvent, head));
        }
        return result;
    }

    /// <summary>Schlussstellung und letzter Zug (UCI); unlesbares PGN → Grundstellung ohne Zug.</summary>
    internal static (string Fen, string? LastMove, int Plies) FinalPosition(string? pgn)
    {
        var plies = GamePlies.Parse(pgn, 600)?.Plies;
        if (plies is null || plies.Count == 0) return (GamePlies.StartFen(), null, 0);
        var last = plies[^1];
        try
        {
            var board = ChessBoard.LoadFromFen(last.Fen);
            var move = Array.Find(board.Moves(generateSan: false), m => GamePlies.ToUci(m) == last.Uci);
            if (move is not null && board.Move(move)) return (board.ToFen(), last.Uci, plies.Count);
        }
        catch (ChessException) { /* Stellung davor zeigen */ }
        return (last.Fen, null, plies.Count);
    }
}
