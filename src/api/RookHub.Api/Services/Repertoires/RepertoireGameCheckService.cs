using Chess;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Repertoires;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services.Games;
using RookHub.Api.Services.Prep;

namespace RookHub.Api.Services.Repertoires;

/// <summary>
/// „Partien prüfen“ (Issue #91): wo verlassen die eigenen Partien das Repertoire? Verglichen wird mit den im Gesamtbaum gewählten
/// Repertoires der gespielten Farbe (<see cref="RepertoireSelection"/>, <see cref="RepertoireColorFilter"/>) über den dauerhaften
/// Stellungsindex. Es zählt die Stellung, nicht die Zugfolge: die Abweichung ist der erste Zug nach der LETZTEN Stellung, die im
/// Repertoire steht, wie in <see cref="RepertoireAnalyzeService"/>. Eine Stellung nur aus einer Variante gilt als bekannt.
///
/// <para>Gleiche Stellen (Farbe, Stellung, gespielter Zug) aus mehreren Partien stehen einmal da. Es wird nichts gewertet und
/// kein Lernstand geschrieben.</para>
/// </summary>
public class RepertoireGameCheckService(AppDbContext db, RepertoirePositionIndexer indexer, OnlineGameFetcher online)
{
    /// <summary>Höchstens so viele Partien je Prüfung, die jüngsten zuerst.</summary>
    public const int MaxGames = 500;
    /// <summary>So weit wird eine Partie verglichen (Halbzüge).</summary>
    public const int MaxPlies = 80;
    public const int MaxGamesPerSpot = 10;
    /// <summary>Höchstens so viele ausgeblendete Stellen je Konto; darüber fällt die älteste weg.</summary>
    public const int MaxHidden = 2000;
    public const string UnknownSpeed = "unknown";
    /// <summary>Stellungen je Abfrage; Tests setzen es klein.</summary>
    internal int HashChunk { get; init; } = 1000;
    private static readonly string[] Speeds = ["bullet", "blitz", "rapid", "classical", "daily", UnknownSpeed];

    private readonly RepertoireIndexReadiness _readiness = new(db, indexer);

    /// <inheritdoc cref="RepertoireIndexReadiness.InlineBudget"/>
    public TimeSpan InlineBudget
    {
        get => _readiness.InlineBudget;
        set => _readiness.InlineBudget = value;
    }

    /// <summary>Eine zu prüfende Partie. <paramref name="Id"/> fehlt bei nicht gespeicherten.</summary>
    /// <param name="Color">Eigene Farbe, <c>w</c> oder <c>b</c>.</param>
    internal sealed record Game(int? Id, string Source, string? ExternalId, string? White, string? Black, string? Result,
        DateTime PlayedAt, char Color, string Pgn, string? Url = null);

    public async Task<GameCheckResultDto> CheckAsync(int userId, GameCheckRequestDto request, CancellationToken ct)
    {
        var speeds = ParseSpeeds(request.Speeds);
        var result = new GameCheckResultDto();
        var games = await SavedGamesAsync(userId, request.From, speeds, result, ct);
        if (request.Online) games = await WithOnlineAsync(games, userId, request.From, speeds, result, ct);
        if (games.Count > MaxGames)
        {
            result.Truncated = true;
            games = games.Take(MaxGames).ToList();
        }
        await LoadPgnAsync(games, ct);
        var played = Replay(games, result);

        var sources = await SourcesAsync(userId, request, ct);
        result.Pending = sources.Pending;
        var known = new List<Played>();
        foreach (var game in played)
        {
            if (sources.ByColor[game.Game.Color].HasLines) known.Add(game);
            else result.WithoutRepertoire++;
        }
        result.Checked = known.Count;
        if (known.Count == 0) return result;

        var hits = await HitsAsync(known.SelectMany(g => g.Hashes).ToHashSet(), sources, ct);
        var leaving = new List<(Played Game, int Ply)>();
        foreach (var game in known)
        {
            var side = sources.ByColor[game.Game.Color];
            var ply = Array.FindLastIndex(game.Hashes, h => side.Rows(hits, h).Any()) + 1;
            if (ply < game.Hashes.Length) leaving.Add((game, ply));
            else result.InRepertoire++;
        }

        // Jede Stellung einmal, auch wenn viele Partien sie teilen.
        var before = leaving.GroupBy(l => (l.Game.Game.Color, Position: l.Ply == 0 ? 0L : l.Game.Hashes[l.Ply - 1], AtStart: l.Ply == 0))
            .Select(g => (Games: g.ToList(), Board: BoardAt(g.First().Game.Sans, g.First().Ply)))
            .Select(g => (g.Games, Fen: g.Board.ToFen(), Moves: Successors(g.Board))).ToList();
        var next = await HitsAsync(before.SelectMany(b => b.Moves.Select(m => m.Hash)).ToHashSet(), sources, ct);
        var hidden = await db.RepertoireGameCheckHides.AsNoTracking().Where(h => h.UserId == userId)
            .Select(h => new { h.Color, h.KeyHash, h.Uci }).ToListAsync(ct);
        var hiddenKeys = hidden.Select(h => (h.Color, h.KeyHash, h.Uci)).ToHashSet();

        foreach (var position in before)
        {
            var color = position.Games[0].Game.Game.Color;
            var side = sources.ByColor[color];
            var toMove = position.Fen.Split(' ')[1][0];
            var expected = Expected(position.Moves, next, side, ownTurn: toMove == color, sources.Names);
            var key = RepertoirePositionIndexer.HashFen(position.Fen);
            foreach (var spot in position.Games.GroupBy(g => position.Moves.First(m => m.Hash == g.Game.Hashes[g.Ply]).Uci))
            {
                var newest = spot.OrderByDescending(g => g.Game.Game.PlayedAt).ToList();
                result.Spots.Add(new GameCheckSpotDto
                {
                    Kind = expected.Count == 0 ? GameCheckSpotDto.End : toMove == color ? GameCheckSpotDto.Own : GameCheckSpotDto.Opponent,
                    Color = color.ToString(), Fen = position.Fen, Path = newest[0].Game.Sans.Take(newest[0].Ply).ToList(),
                    Uci = spot.Key, San = position.Moves.First(m => m.Uci == spot.Key).San,
                    Expected = expected, Count = newest.Count,
                    Hidden = hiddenKeys.Contains((color.ToString(), key, spot.Key)),
                    Games = newest.Take(MaxGamesPerSpot).Select(g => new GameCheckGameDto
                    {
                        Id = g.Game.Game.Id, Url = g.Game.Game.Url, Ply = g.Ply + 1, White = g.Game.Game.White, Black = g.Game.Game.Black,
                        Result = g.Game.Game.Result, PlayedAt = g.Game.Game.PlayedAt, Source = g.Game.Game.Source,
                    }).ToList(),
                });
            }
        }
        result.Spots = result.Spots.OrderByDescending(s => s.Count).ThenByDescending(s => s.Games[0].PlayedAt)
            .ThenBy(s => s.Path.Count).ToList();
        return result;
    }

    /// <summary>Eine Stelle ausblenden oder wieder zeigen; beides darf mehrfach kommen.</summary>
    public async Task SetHiddenAsync(int userId, GameCheckHideDto dto, CancellationToken ct)
    {
        var color = RepertoireColorFilter.Parse(dto.Color).ToString();
        long key;
        try { key = RepertoirePositionIndexer.HashFen(ChessBoard.LoadFromFen(dto.Fen.Trim()).ToFen()); }
        catch (Exception ex)   // Gera.Chess wirft je nach Fehler Verschiedenes
        {
            throw new DomainValidationException("Invalid FEN.", ex) { Code = "invalid_fen" };
        }
        var rows = db.RepertoireGameCheckHides.Where(h => h.UserId == userId);
        var row = await rows.FirstOrDefaultAsync(h => h.Color == color && h.KeyHash == key && h.Uci == dto.Uci, ct);
        if (dto.Hidden == (row != null)) return;
        if (row != null) db.RepertoireGameCheckHides.Remove(row);
        else
        {
            var over = await rows.CountAsync(ct) - MaxHidden + 1;
            if (over > 0) db.RepertoireGameCheckHides.RemoveRange(await rows.OrderBy(h => h.Id).Take(over).ToListAsync(ct));
            db.RepertoireGameCheckHides.Add(new RepertoireGameCheckHide { UserId = userId, Color = color, KeyHash = key, Uci = dto.Uci });
        }
        try { await db.SaveChangesAsync(ct); }
        catch (DbUpdateException)
        {
            // Zweimal zugleich ausgeblendet oder wieder gezeigt: der andere Aufruf hat es schon getan.
            db.ChangeTracker.Clear();
            if (await rows.AnyAsync(h => h.Color == color && h.KeyHash == key && h.Uci == dto.Uci, ct) != dto.Hidden) throw;
        }
    }

    // ─── Partien ────────────────────────────────────────────────────────

    private static HashSet<string> ParseSpeeds(List<string>? speeds)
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
    private async Task<List<Game>> SavedGamesAsync(int userId, DateOnly from, HashSet<string> speeds, GameCheckResultDto result, CancellationToken ct)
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
    private async Task<List<Game>> WithOnlineAsync(List<Game> saved, int userId, DateOnly from, HashSet<string> speeds, GameCheckResultDto result,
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

    private async Task LoadPgnAsync(List<Game> games, CancellationToken ct)
    {
        var ids = games.Where(g => g.Id != null).Select(g => g.Id!.Value).ToList();
        if (ids.Count == 0) return;
        var pgns = await db.SavedGames.AsNoTracking().Where(g => ids.Contains(g.Id)).Select(g => new { g.Id, g.Pgn })
            .ToDictionaryAsync(g => g.Id, g => g.Pgn, ct);
        for (var i = 0; i < games.Count; i++)
            if (games[i].Id is { } id) games[i] = games[i] with { Pgn = pgns.GetValueOrDefault(id) ?? "" };
    }

    /// <param name="Hashes">Stellung NACH dem Halbzug, je Halbzug.</param>
    private sealed record Played(Game Game, List<string> Sans, long[] Hashes);

    /// <summary>Nachspielen bis <see cref="MaxPlies"/>. Eine doppelt vorhandene Partie (Kopie, zweimal gespeichert) zählt einmal.</summary>
    private static List<Played> Replay(List<Game> games, GameCheckResultDto result)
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

    private static ChessBoard BoardAt(List<string> sans, int ply)
    {
        var board = new ChessBoard();
        foreach (var san in sans.Take(ply)) board.Move(san);
        return board;
    }

    private sealed record Successor(string San, string Uci, long Hash);

    private static List<Successor> Successors(ChessBoard board)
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

    // ─── Repertoires ────────────────────────────────────────────────────

    /// <summary>Linien mit einer Stellung, zusammengefasst je Repertoire, Kapitel und Farbe.</summary>
    private sealed class Hit
    {
        public long KeyHash { get; init; }
        public int RepertoireId { get; init; }
        /// <summary>Nur bei Repertoires mit eigenen Kapitelfarben, sonst leer.</summary>
        public string Chapter { get; init; } = string.Empty;
        public string? Color { get; init; }
        public int Lines { get; init; }
        public int Mainline { get; init; }
        /// <summary>Davon aus der eigenen Datei.</summary>
        public int Own { get; init; }
    }

    /// <summary>Die Auswahl für eine Farbe.</summary>
    private sealed class Side
    {
        public required HashSet<int> Ids { get; init; }
        public required RepertoireColorFilter Filter { get; init; }
        /// <summary>Schreibziel der Farbe; seine Züge verdrängen die übrigen wie im Gesamtbaum.</summary>
        public int? Target { get; init; }
        public bool TargetIsCourse { get; init; }
        public bool HasLines { get; set; }

        public bool Matches(int repertoireId, string chapter, string? color) => Ids.Contains(repertoireId) && Filter.Matches(repertoireId, chapter, color);
        public IEnumerable<Hit> Rows(ILookup<long, Hit> hits, long hash) => hits[hash].Where(h => Matches(h.RepertoireId, h.Chapter, h.Color));
    }

    private sealed record Sources(Dictionary<char, Side> ByColor, List<int> Ids, List<int> WithChapter, List<int> OwnHidden, Dictionary<int, string> Names, int Pending);

    private async Task<Sources> SourcesAsync(int userId, GameCheckRequestDto request, CancellationToken ct)
    {
        var courses = db.Repertoires.Where(RepertoireCourse.Rule);
        var readable = await RepertoireAccess.ReadableBy(db, userId).AsNoTracking()
            .Select(r => new
            {
                r.Id, r.Name, r.OpponentJson, r.UpdatedAt,
                Owned = r.UserId == userId,
                Bytes = r.Files.Sum(f => (long?)f.FileSize) ?? 0,
                WriteTarget = r.UserId == userId ? r.WriteTarget : RepertoireWriteTarget.None,
                Course = r.WriteTarget != RepertoireWriteTarget.None && courses.Any(c => c.Id == r.Id),
            }).ToListAsync(ct);
        var selected = "wb".ToDictionary(c => c, c =>
        {
            var selection = new RepertoireSelection(request.Include, request.Exclude, c);
            return (Rows: readable.Where(r => selection.Contains(r.Id, r.Owned, r.Name, r.OpponentJson, r.WriteTarget)).ToList(),
                Target: readable.FirstOrDefault(r => selection.IsTarget(r.Owned, r.WriteTarget)));
        });
        var all = selected.Values.SelectMany(s => s.Rows).DistinctBy(r => r.Id).ToList();
        var fresh = await _readiness.FreshAsync(all.Select(r => new RepertoireIndexReadiness.Source(r.Id, r.UpdatedAt, r.Bytes)).ToList(), ct);

        var sides = new Dictionary<char, Side>();
        foreach (var (color, chosen) in selected)
            sides[color] = new Side
            {
                Ids = chosen.Rows.Select(r => r.Id).Where(fresh.Contains).ToHashSet(),
                Filter = await RepertoireColorFilter.LoadAsync(db, userId, color, ct),
                Target = chosen.Target?.Id, TargetIsCourse = chosen.Target?.Course == true,
            };
        var withChapter = sides['w'].Filter.RepertoiresWithOwnColors;
        var ids = fresh.ToList();
        var ownHidden = await RepertoireAccess.OwnLinesHidden(db, userId).Where(id => ids.Contains(id)).ToListAsync(ct);
        // Kapitel, die für beide Farben zählen (Einleitung, Musterpartien), machen aus einem Weiß-Repertoire keines für Schwarz.
        var chapters = await Lines(withChapter, ownHidden).Where(l => ids.Contains(l.RepertoireId))
            .Select(l => new { l.RepertoireId, l.Chapter, l.Color }).Distinct().ToListAsync(ct);
        foreach (var (color, side) in sides)
        {
            var other = sides[color == 'w' ? 'b' : 'w'];
            side.HasLines = chapters.Any(c => side.Matches(c.RepertoireId, c.Chapter, c.Color) && !other.Filter.Matches(c.RepertoireId, c.Chapter, c.Color));
        }
        return new Sources(sides, ids, withChapter, ownHidden, readable.ToDictionary(r => r.Id, r => r.Name), all.Count - fresh.Count);
    }

    private sealed class Line
    {
        public int RepertoireId { get; init; }
        public int GameIndex { get; init; }
        public string Chapter { get; init; } = string.Empty;
        public string? Color { get; init; }
        public bool IsOwn { get; init; }
    }

    /// <summary>Wie in <see cref="MergedTreeService"/>: die Vorgabe-Kollation fasste Kapitel zusammen, die sich nur in Groß/klein
    /// oder Akzenten unterscheiden, eigene Kapitelfarben nicht. Private Ergänzungen fremder Repertoires fehlen.</summary>
    private IQueryable<Line> Lines(List<int> withChapter, List<int> ownHidden) => db.Database.IsRelational()
        ? Visible(ownHidden).Select(l => new Line
        {
            RepertoireId = l.RepertoireId, GameIndex = l.GameIndex, Color = l.Color, IsOwn = l.IsOwn,
            Chapter = withChapter.Contains(l.RepertoireId) ? EF.Functions.Collate(l.Chapter, "utf8mb4_bin") : "",
        })
        : Visible(ownHidden).Select(l => new Line
        {
            RepertoireId = l.RepertoireId, GameIndex = l.GameIndex, Color = l.Color, IsOwn = l.IsOwn,
            Chapter = withChapter.Contains(l.RepertoireId) ? l.Chapter : "",
        });

    private IQueryable<RepertoireIndexLine> Visible(List<int> ownHidden) =>
        db.RepertoireIndexLines.AsNoTracking().Where(l => !(l.IsOwn && ownHidden.Contains(l.RepertoireId)));

    private async Task<ILookup<long, Hit>> HitsAsync(HashSet<long> hashes, Sources sources, CancellationToken ct)
    {
        var hits = new List<Hit>();
        var ids = sources.Ids;
        foreach (var chunk in hashes.Chunk(HashChunk))
        {
            var part = chunk.ToList();
            var lines = Lines(sources.WithChapter, sources.OwnHidden);
            hits.AddRange(await (
                    from p in db.RepertoireIndexPositions.AsNoTracking()
                    where part.Contains(p.KeyHash) && ids.Contains(p.RepertoireId)
                    join l in lines on new { p.RepertoireId, p.GameIndex } equals new { l.RepertoireId, l.GameIndex }
                    select new { p.KeyHash, p.RepertoireId, p.Ply, l.Chapter, l.Color, l.IsOwn })
                .GroupBy(h => new { h.KeyHash, h.RepertoireId, h.Chapter, h.Color })
                .Select(g => new Hit
                {
                    KeyHash = g.Key.KeyHash, RepertoireId = g.Key.RepertoireId, Chapter = g.Key.Chapter, Color = g.Key.Color,
                    Lines = g.Count(), Mainline = g.Sum(h => h.Ply >= 0 ? 1 : 0), Own = g.Sum(h => h.IsOwn ? 1 : 0),
                }).ToListAsync(ct));
        }
        return hits.ToLookup(h => h.KeyHash);
    }

    /// <summary>Die Züge, die „Stellungen üben“ an der Stellung gelten ließe: nie nur aus einer Variante; am eigenen Zug geht das
    /// Schreibziel vor. Leer = das Repertoire hört hier auf.</summary>
    private static List<GameCheckMoveDto> Expected(List<Successor> moves, ILookup<long, Hit> hits, Side side, bool ownTurn,
        Dictionary<int, string> names)
    {
        var known = moves.Select(m => (Move: m, Rows: side.Rows(hits, m.Hash).ToList())).Where(m => m.Rows.Count > 0).ToList();
        if (!known.Any(m => m.Rows.Any(r => r.Mainline > 0))) return [];
        var own = ownTurn
            ? known.Where(m => m.Rows.Any(r => r.RepertoireId == side.Target && (!side.TargetIsCourse || r.Own > 0))).ToList()
            : [];
        var written = (own.Count > 0 ? own : known).Where(m => m.Rows.Any(r => r.Mainline > 0)).ToList();
        return (written.Count > 0 ? written : own)
            .OrderByDescending(m => m.Rows.Sum(r => r.Lines)).ThenBy(m => m.Move.San, StringComparer.Ordinal)
            .Select(m => new GameCheckMoveDto
            {
                San = m.Move.San, Uci = m.Move.Uci,
                Repertoires = m.Rows.GroupBy(r => r.RepertoireId).OrderByDescending(g => g.Sum(r => r.Lines)).ThenBy(g => g.Key)
                    .Select(g => new GameCheckRepertoireDto { Id = g.Key, Name = names.GetValueOrDefault(g.Key, "") }).ToList(),
            }).ToList();
    }
}
