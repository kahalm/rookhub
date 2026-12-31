using Chess;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Repertoires;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services.Games;
using RookHub.Api.Services.Prep;

namespace RookHub.Api.Services.Repertoires;

/// <summary>Die eigenen Partien eines Nutzers als Folge von Stellungen: gespeicherte und auf Wunsch die von Lichess und chess.com. Gebraucht
/// für „Partien prüfen“ (<see cref="RepertoireGameCheckService"/>) und „Partien als Wiederholung“ (<see cref="RepertoireCountedGamesService"/>).</summary>
internal sealed class RepertoireOwnGames(AppDbContext db, OnlineGameFetcher online)
{
    /// <summary>So weit wird eine Partie verglichen (Halbzüge).</summary>
    public const int MaxPlies = 80;
    public const string UnknownSpeed = "unknown";
    public static readonly string[] Speeds = ["bullet", "blitz", "rapid", "classical", "daily", UnknownSpeed];

    /// <summary>Eine zu prüfende Partie. <paramref name="Id"/> fehlt bei nicht gespeicherten.</summary>
    /// <param name="Color">Eigene Farbe, <c>w</c> oder <c>b</c>.</param>
    internal sealed record Game(int? Id, string Source, string? ExternalId, string? White, string? Black, string? Result,
        DateTime PlayedAt, char Color, string Pgn, string? Url = null);

    public static HashSet<string> ParseSpeeds(List<string>? speeds)
    {
        if (speeds is not { Count: > 0 }) return [.. Speeds];
        if (speeds.Except(Speeds).Any()) throw new DomainValidationException("Unknown speed.") { Code = "invalid_speed" };
        return [.. speeds];
    }

    /// <summary>Bedenkzeit aus der Partie, bei Online-Partien ohne Angabe aus dem gesetzten Klassifizierer.</summary>
    internal static string SpeedOf(string source, string? timeControl, string? classifier2)
    {
        var mode = GameClassifier.Mode(timeControl)
            ?? (SavedGameKinds.OnlineSources.Contains(source) ? GameClassifier.Clean(classifier2) : null);
        var speed = mode?.ToLowerInvariant();
        return speed != null && Speeds.Contains(speed) ? speed : UnknownSpeed;
    }

    /// <summary>Die eigenen gespeicherten Partien des Zeitraums, jüngste zuerst, noch ohne PGN.</summary>
    public async Task<List<Game>> SavedAsync(int userId, DateOnly from, HashSet<string> speeds, GameCheckResultDto result, CancellationToken ct)
    {
        var since = from.ToDateTime(TimeOnly.MinValue);
        var games = db.SavedGames.AsNoTracking().Where(g => g.UserId == userId && (g.PlayedAt == null || g.PlayedAt >= since));
        var me = await SavedGameOwnership.MeAsync(db, userId, ct);
        var owners = (await SavedGameOwnership.RowsQuery(db, games).ToListAsync(ct)).ToDictionary(r => r.Id, r => r.Row);
        var rows = await games.Select(g => new
        {
            g.Id, g.Source, g.ExternalId, g.White, g.Black, g.Result, g.PlayedAt, g.TimeControl, g.Classifier2,
        }).ToListAsync(ct);

        var list = new List<Game>();
        foreach (var g in rows)
        {
            if (!owners.TryGetValue(g.Id, out var owner) || !SavedGameOwnership.IsOwn(owner, me)) continue;
            if (!speeds.Contains(SpeedOf(g.Source, g.TimeControl, g.Classifier2))) continue;
            if (g.PlayedAt is not { } playedAt) { result.WithoutDate++; continue; }
            if (SavedGameOwnership.SideOf(owner, me) is not { } side) { result.Unreadable++; continue; }
            list.Add(new Game(g.Id, g.Source, g.ExternalId, g.White, g.Black, g.Result, playedAt, side == "white" ? 'w' : 'b', ""));
        }
        return list.OrderByDescending(g => g.PlayedAt).ThenByDescending(g => g.Id).ToList();
    }

    /// <summary>Dazu die Partien der Plattformen. Schon gespeicherte bleiben die gespeicherten: dorthin führt der Link.</summary>
    public async Task<List<Game>> WithOnlineAsync(List<Game> saved, int userId, DateOnly from, HashSet<string> speeds, GameCheckResultDto result,
        CancellationToken ct)
    {
        var names = await db.UserProfiles.AsNoTracking().Where(p => p.UserId == userId)
            .Select(p => new { p.LichessUsername, p.ChessComUsername }).FirstOrDefaultAsync(ct);
        var fetched = await Task.WhenAll(
            FetchAsync(OnlineGameFetcher.Lichess, names?.LichessUsername), FetchAsync(OnlineGameFetcher.ChessCom, names?.ChessComUsername));
        var known = saved.Where(g => g.ExternalId != null).Select(g => $"{g.Source}#{g.ExternalId}").ToHashSet(StringComparer.OrdinalIgnoreCase);
        var games = new List<Game>(saved);
        foreach (var (platform, part) in fetched)
        {
            result.Online.Add(new GameCheckOnlineDto
            {
                Platform = platform, Count = part?.Games.Count ?? 0, Truncated = part?.Truncated == true,
                Status = part?.Status switch
                {
                    null => "noName", OnlineGameFetcher.Status.Ok => "ok", OnlineGameFetcher.Status.NotFound => "notFound",
                    OnlineGameFetcher.Status.Limited => "limited", _ => "failed",
                },
            });
            games.AddRange((part?.Games ?? []).Where(g => !known.Contains($"{platform}#{g.Id}"))
                .Select(g => new Game(null, platform, g.Id, g.White, g.Black, g.Result, g.PlayedAt, g.Color, g.Pgn, g.Url)));
        }
        return games.OrderByDescending(g => g.PlayedAt).ThenByDescending(g => g.Id).ToList();

        async Task<(string Platform, OnlineGameFetcher.Fetched? Part)> FetchAsync(string platform, string? name) =>
            (platform, string.IsNullOrWhiteSpace(name) ? null : await online.FetchAsync(platform, name, from, speeds, ct));
    }

    public async Task LoadPgnAsync(List<Game> games, CancellationToken ct)
    {
        var ids = games.Where(g => g.Id != null).Select(g => g.Id!.Value).ToList();
        if (ids.Count == 0) return;
        var pgns = await db.SavedGames.AsNoTracking().Where(g => ids.Contains(g.Id)).Select(g => new { g.Id, g.Pgn })
            .ToDictionaryAsync(g => g.Id, g => g.Pgn, ct);
        for (var i = 0; i < games.Count; i++)
            if (games[i].Id is { } id) games[i] = games[i] with { Pgn = pgns.GetValueOrDefault(id) ?? "" };
    }

    /// <param name="Hashes">Stellung NACH dem Halbzug, je Halbzug.</param>
    internal sealed record Played(Game Game, List<string> Sans, long[] Hashes);

    /// <summary>Nachspielen bis <see cref="MaxPlies"/>. Eine doppelt vorhandene Partie (Kopie, zweimal gespeichert) zählt einmal.</summary>
    public static List<Played> Replay(List<Game> games, GameCheckResultDto result)
    {
        var list = new List<Played>();
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var game in games)
        {
            var section = PgnMoveTree.ParseSections(game.Pgn).FirstOrDefault(s => s.Moves.Count > 0);
            // Aus einer eigenen Startstellung (Chess960, Stellungspartie) gibt es nichts zu vergleichen.
            if (section is null || (section.StartFen is { } fen && RepertoireReach.Key(fen) != RepertoireReach.StandardStartKey))
            {
                result.Unreadable++;
                continue;
            }
            var line = string.Join(' ', section.Moves.Select(m => m.San));
            var isNew = seen.Add($"{game.PlayedAt:yyyyMMdd}|{game.Color}|{game.White?.Trim()}|{game.Black?.Trim()}|{line}");
            if (game.ExternalId is { Length: > 0 } id) isNew &= seen.Add($"{game.Source}#{id}");
            if (!isNew) continue;

            var board = new ChessBoard();
            var sans = new List<string>();
            var hashes = new List<long>();
            foreach (var move in section.Moves.Take(MaxPlies))
            {
                bool moved;
                try { moved = board.Move(move.San); }
                catch { moved = false; }
                if (!moved) break;   // ab hier nicht mehr lesbar: der Anfang zählt trotzdem
                sans.Add(move.San);
                hashes.Add(RepertoirePositionIndexer.HashFen(board.ToFen()));
            }
            if (sans.Count == 0) result.Unreadable++;
            else list.Add(new Played(game, sans, [.. hashes]));
        }
        return list;
    }

    public static ChessBoard BoardAt(List<string> sans, int ply)
    {
        var board = new ChessBoard();
        foreach (var san in sans.Take(ply)) board.Move(san);
        return board;
    }

    /// <summary>Ein möglicher Zug und die Stellung danach.</summary>
    internal sealed record Successor(string San, string Uci, long Hash);

    public static List<Successor> Successors(ChessBoard board)
    {
        var list = new List<Successor>();
        foreach (var move in board.Moves(generateSan: true))
        {
            var uci = PgnParser.ToUci(move);
            if (!board.Move(move)) continue;
            list.Add(new Successor(move.San ?? uci, uci, RepertoirePositionIndexer.HashFen(board.ToFen())));
            board.Cancel();
        }
        return list;
    }
}
