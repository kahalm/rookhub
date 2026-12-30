using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.ChangeTracking;
using Microsoft.Extensions.Caching.Memory;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Library;
using RookHub.Api.Models;
using RookHub.Api.Services.Engines;

namespace RookHub.Api.Services.Library;

/// <summary>
/// Eine Explorer-Partie (Meisterpartie des lokalen Explorers oder Partie von lichess.org) als Punktepartie
/// (1.137.0): PGN holen, im Rohbestand wiederfinden — über <see cref="LibraryGame.MovesHash"/>, also dieselben Züge,
/// egal aus welcher Sammlung (eine kommentierte Fassung gewinnt) — und auf Wunsch zum Rechnen anfordern. Fehlt die
/// Partie im Rohbestand, wird sie beim Anfordern aus dem PGN eingelesen (<c>SourceFile</c> = <c>explorer:&lt;quelle&gt;</c>,
/// <c>ExternalGameId</c> = Kennung); ein zweites Anfordern findet dieselbe Zeile über den Hash und legt nichts doppelt an.
///
/// <para>Kommt das PGN aus einer Meister-Datenbank, zählt die neue Zeile zu den Meisterpartien; eine gewöhnliche Lichess-Partie
/// bekommt <see cref="LibraryGameStatus.OnDemand"/> und erscheint nur bei dem, der sie anfordert. Woher das PGN kam, stellt der
/// Server beim Holen fest (<see cref="LichessFetch{T}.Master"/>) — unter der Quelle „lichess“ liefert Lichess beides.</para>
/// </summary>
public class ExplorerGameLibrary
{
    public const string Masters = "masters";
    public const string Lichess = "lichess";
    public static readonly TimeSpan PgnMemoryTtl = TimeSpan.FromDays(1);
    public static readonly TimeSpan UserGamesMemoryTtl = TimeSpan.FromMinutes(10);
    /// <summary>So lange gilt „diese Partie gibt es nicht“ ohne neue Anfrage bei Lichess.</summary>
    public static readonly TimeSpan UnknownMemoryTtl = TimeSpan.FromMinutes(5);

    private readonly AppDbContext _db;
    private readonly LocalExplorerClient _local;
    private readonly LichessGameClient _lichess;
    private readonly LibraryGameService _library;
    private readonly IMemoryCache _memory;

    public ExplorerGameLibrary(AppDbContext db, LocalExplorerClient local, LichessGameClient lichess,
        LibraryGameService library, IMemoryCache memory)
    {
        _db = db;
        _local = local;
        _lichess = lichess;
        _library = library;
        _memory = memory;
    }

    /// <summary>Gültige Kennung je Quelle, sonst <c>null</c> (Meisterpartien acht Zeichen, Lichess auch die zwölfstellige Form).</summary>
    public static string? NormalizeId(string source, string? id) => source switch
    {
        Masters => LocalExplorerClient.IsGameId(id) ? id : null,
        Lichess => LichessGameClient.NormalizeId(id),
        _ => null,
    };

    /// <summary>Das PGN der Partie, einen Tag im Arbeitsspeicher; „gibt es nicht“ <see cref="UnknownMemoryTtl"/> lang.</summary>
    public virtual async Task<LichessFetch<string>> PgnAsync(string source, string id, CancellationToken ct)
    {
        if (source == Masters)
        {
            var m = await _local.CachedMasterPgnAsync(_memory, id, ct);
            return new LichessFetch<string>(m.Reachable, m.Pgn, Master: true);
        }
        var key = "explorer-game:lichess:" + id;
        if (_memory.TryGetValue<LichessFetch<string>>(key, out var cached) && cached.Value is not null) return cached;
        if (_memory.TryGetValue(key + ":none", out _)) return new LichessFetch<string>(true, null);
        var r = await _lichess.PgnAsync(id, ct);
        if (r.Value is not null) _memory.Set(key, r, PgnMemoryTtl);
        else if (r is { Reachable: true, Denied: false }) _memory.Set(key + ":none", true, UnknownMemoryTtl);
        return r;
    }

    /// <summary>Die letzten Partien eines Lichess-Kontos, zehn Minuten im Arbeitsspeicher.</summary>
    public async Task<LichessFetch<List<LichessUserGame>>> LichessUserGamesAsync(string user, CancellationToken ct)
    {
        var key = "explorer-game:lichess-user:" + user.ToLowerInvariant();
        if (_memory.TryGetValue<List<LichessUserGame>>(key, out var cached) && cached is not null)
            return new LichessFetch<List<LichessUserGame>>(true, cached);
        var r = await _lichess.UserGamesAsync(user, ct);
        if (r.Value is not null) _memory.Set(key, r.Value, UserGamesMemoryTtl);
        return r;
    }

    /// <summary>Der Zughash der Hauptvariante, wie ihn der Rohbestand führt; <c>null</c> ohne Züge.</summary>
    public static string? MovesHashOf(string pgn)
    {
        var game = PgnParser.SplitGames(pgn).FirstOrDefault();
        if (game.MoveText is null) return null;
        var stats = LibraryGameReader.Analyse(game.MoveText);
        return stats.PlyCount == 0 ? null : stats.MovesHash;
    }

    /// <summary>Die beste Zeile des Rohbestands mit diesen Zügen: nicht aussortiert vor aussortiert, Meisterpartie vor
    /// gewöhnlicher Lichess-Partie, Original vor Dublette, dann die mit der höchsten Eignungsnote (kommentiert).</summary>
    public async Task<LibraryGame?> FindAsync(string movesHash, CancellationToken ct)
    {
        var rows = await _db.LibraryGames.AsNoTracking()
            .Where(g => g.MovesHash == movesHash)
            .Select(g => new { g.Id, g.Status, g.DuplicateOfId, g.Score })
            .Take(50)
            .ToListAsync(ct);
        var best = rows
            .OrderBy(g => g.Status == LibraryGameStatus.Rejected)
            .ThenBy(g => g.Status == LibraryGameStatus.OnDemand)
            .ThenBy(g => g.DuplicateOfId is not null)
            .ThenByDescending(g => g.Score ?? -1)
            .ThenBy(g => g.Id)
            .FirstOrDefault();
        if (best is null) return null;
        var id = best.DuplicateOfId ?? best.Id;
        return await _db.LibraryGames.AsNoTracking().FirstOrDefaultAsync(g => g.Id == id, ct)
            ?? await _db.LibraryGames.AsNoTracking().FirstOrDefaultAsync(g => g.Id == best.Id, ct);
    }

    /// <summary>Wie weit die Partie als Punktepartie ist — für den Knopf auf der Partieseite.</summary>
    public async Task<ExplorerGameGuessDto> StateAsync(int? userId, string pgn, CancellationToken ct)
    {
        var dto = new ExplorerGameGuessDto();
        if (MovesHashOf(pgn) is not { } hash) return dto;
        var row = await FindAsync(hash, ct);
        if (row is null) return dto;
        dto.LibraryGameId = row.Id;
        dto.Annotated = (row.CommentedPlies ?? 0) > 0;

        var uid = userId ?? -1;
        var q = _db.GameAnalyses.AsNoTracking().Where(a => a.LibraryGameId == row.Id);
        q = userId is null
            ? q.Where(a => a.IsPublic && a.Status == GameAnalysisStatus.Done)
            : q.Where(a => a.IsPublic || a.UserId == uid || a.Origin == GameAnalysisOrigin.Library);
        var hit = await q
            .OrderByDescending(a => a.UserId == uid)
            .ThenByDescending(a => a.Status == GameAnalysisStatus.Done)
            .Select(a => new { a.Id, a.Status })
            .FirstOrDefaultAsync(ct);
        if (hit is not null)
        {
            dto.GameAnalysisId = hit.Id;
            dto.AnalysisStatus = hit.Status.ToString().ToLowerInvariant();
        }
        return dto;
    }

    /// <summary>Holen (falls nötig einlesen) und anfordern. <c>null</c>, wenn es die Partie nicht gibt oder ihr PGN
    /// keine Züge hat; <see cref="LichessFetch{T}.Reachable"/> = false, wenn die Quelle gerade nicht antwortet.</summary>
    public async Task<(bool Reachable, int? LibraryGameId, LibraryRequestResult? Result)> RequestAsync(
        int userId, string source, string id, CancellationToken ct)
    {
        var pgn = await PgnAsync(source, id, ct);
        if (!pgn.Reachable) return (false, null, null);
        if (pgn.Value is null) return (true, null, null);

        var master = source == Masters || pgn.Master;
        var row = MovesHashOf(pgn.Value) is { } hash ? await FindAsync(hash, ct) : null;
        var isNew = row is null;
        PropertyValues? before = null;
        // Neu, oder dieselben Züge lagen bisher nur als gewöhnliche Lichess-Partie da: die Zeile wird dann zur Meisterpartie.
        if (row is null || (master && row.Status == LibraryGameStatus.OnDemand))
        {
            var game = PgnParser.SplitGames(pgn.Value).FirstOrDefault();
            if (game.MoveText is null) return (true, null, null);
            var created = LibraryGameReader.From(pgn.Value, game.Headers, game.MoveText, "explorer:" + source);
            if (created is null) return (true, null, null);
            created.ExternalGameId = id;
            created.Status = master ? LibraryGameStatus.New : LibraryGameStatus.OnDemand;
            if (row is null) _db.LibraryGames.Add(row = created);
            else
            {
                (created.Id, created.ImportedAt, created.GameAnalysisId) = (row.Id, row.ImportedAt, row.GameAnalysisId);
                row = await _db.LibraryGames.FirstAsync(g => g.Id == created.Id, ct);
                var entry = _db.Entry(row);
                before = entry.CurrentValues.Clone();
                entry.CurrentValues.SetValues(created);
            }
            await _db.SaveChangesAsync(ct);
        }
        var result = await _library.RequestAsync(userId, row.Id, ct);
        // Abgelehnt (Kontingent, keine Engine …): die eben eingelesene Partie kommt nicht in den Bestand.
        if (isNew && result?.Analysis is null && await RemoveUnusedAsync(row)) return (true, null, result);
        if (before is not null && result?.Analysis is null)
        {
            _db.Entry(row).CurrentValues.SetValues(before);
            await _db.SaveChangesAsync(CancellationToken.None);
        }
        return (true, row.Id, result);
    }

    /// <summary>Eine eben eingelesene Zeile wieder entfernen, solange keine Analyse auf sie verweist.</summary>
    private async Task<bool> RemoveUnusedAsync(LibraryGame row)
    {
        if (await _db.GameAnalyses.AnyAsync(a => a.LibraryGameId == row.Id)) return false;
        _db.LibraryGames.Remove(row);
        try { await _db.SaveChangesAsync(CancellationToken.None); }
        catch (DbUpdateException)
        {
            _db.Entry(row).State = EntityState.Detached;   // inzwischen von jemand anderem gebraucht
            return false;
        }
        return true;
    }
}
