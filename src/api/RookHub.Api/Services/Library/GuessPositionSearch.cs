using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Library;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services.Games;

namespace RookHub.Api.Services.Library;

/// <summary>
/// Der Stellungsfilter der Punktepartie nach STELLUNG statt nach Zugfolge (1.136.0): „welche Partien gehen durch diese
/// FEN — egal, über welche Zugfolge?" Gebraucht vom Sprung „Zug raten" auf dem Analysebrett und vom FEN-Knopf im Dialog
/// „Nach Stellung filtern".
///
/// <para><b>Zwei Quellen wie im Zugfolgen-Baum</b> (<see cref="GuessOpeningTree"/>), aber anders gesucht:</para>
/// <list type="bullet">
/// <item><b>„Nur gerechnete"</b>: die Stellungszeilen der Analysen (<see cref="GameAnalysisPosition"/>) — jede Stellung
/// der GANZEN Partie, nicht nur der Eröffnung. Gesucht über den vorhandenen Index auf <c>Fen</c> mit dem Präfix
/// „Brett Zugrecht " und danach im Speicher genau verglichen: die Spalte vergleicht ohne Groß-/Kleinschreibung
/// (<c>utf8mb4_uca1400_ai_ci</c>), und „K" ist nicht „k". Die Menge vor dem Vergleich ist klein (gleiches Brett).</item>
/// <item><b>„Alle"</b>: der Stellungsindex des Rohbestands (<see cref="LibraryGamePosition"/>, ein Hash je Stellung der
/// ersten 30 Halbzüge), gepflegt von <see cref="LibraryPositionIndexer"/>.</item>
/// </list>
/// <para>Gezählt werden PARTIEN, nicht Fundstellen: eine Partie, die dieselbe Stellung zweimal erreicht, zählt einmal —
/// beim Gesamtwert wie je Fortsetzung.</para>
/// </summary>
public class GuessPositionSearch
{
    private readonly AppDbContext _db;

    public GuessPositionSearch(AppDbContext db) => _db = db;

    /// <summary>Der Schlüssel zu <paramref name="fen"/>; unbrauchbare FEN = 400 mit einem Satz für Menschen.</summary>
    public static string KeyOrThrow(string? fen)
        => GuessPositionKey.Of(fen) ?? throw new DomainValidationException("This is not a valid FEN position.");

    /// <summary>Die Fortsetzungen aus der Stellung <paramref name="fen"/> mit Partienzahl, häufigste zuerst.</summary>
    public async Task<OpeningTreeDto> BranchAsync(string fen, bool onlyPlayable, CancellationToken ct = default)
    {
        var key = KeyOrThrow(fen);
        var dto = new OpeningTreeDto { Fen = key, OnlyPlayable = onlyPlayable };

        if (!onlyPlayable)
        {
            // Rohbestand: in der Datenbank zählen — eine frühe Stellung trifft zehntausende Partien.
            var hash = GuessPositionKey.HashKey(key);
            dto.Total = await LibraryGamesAt(hash).CountAsync(ct);
            var tally = await LibraryHits(hash)
                .Where(p => p.NextSan != null)
                .Select(p => new { p.LibraryGameId, p.NextSan })
                .Distinct()
                .GroupBy(p => p.NextSan)
                .Select(g => new { San = g.Key!, Games = g.Count() })
                .ToListAsync(ct);
            dto.Moves = Top(tally.Select(t => (t.San, t.Games)));
            dto.IndexPending = await _db.LibraryGames.CountAsync(g => g.PositionsVersion != LibraryPositionIndexer.CurrentVersion, ct);
            return dto;
        }

        var hits = await PlayableHitsAsync(key, ct);
        dto.Total = hits.Select(h => h.AnalysisId).Distinct().Count();
        dto.Moves = Top(hits
            .Select(h => (Game: h.AnalysisId, San: GuessOpeningTree.Normalize(h.NextSan)))
            .Where(h => h.San.Length > 0)
            .Distinct()
            .GroupBy(h => h.San, StringComparer.Ordinal)
            .Select(g => (g.Key, g.Count())));
        return dto;
    }

    private static List<OpeningMoveDto> Top(IEnumerable<(string San, int Games)> tally)
        => tally
            .OrderByDescending(m => m.Games)
            .ThenBy(m => m.San, StringComparer.Ordinal)
            .Take(GuessOpeningTree.MaxMoves)
            .Select(m => new OpeningMoveDto { San = m.San, Games = m.Games })
            .ToList();

    /// <summary>Wie viele Partien beider Quellen durch die Stellung gehen — für den Sprung vom Analysebrett.</summary>
    public async Task<GuessPositionCountDto> CountAsync(string fen, CancellationToken ct = default)
    {
        var key = KeyOrThrow(fen);
        var playable = (await PlayableHitsAsync(key, ct)).Select(h => h.AnalysisId).Distinct().Count();
        var library = await LibraryGamesAt(GuessPositionKey.HashKey(key)).CountAsync(ct);
        return new GuessPositionCountDto { Fen = key, Playable = playable, Library = library };
    }

    /// <summary>Die Ids der freigegebenen, fertig gerechneten Partien durch die Stellung (für die Liste darunter).</summary>
    public async Task<List<int>> PlayableIdsAsync(string fen, CancellationToken ct = default)
        => (await PlayableHitsAsync(KeyOrThrow(fen), ct)).Select(h => h.AnalysisId).Distinct().ToList();

    /// <summary>
    /// Der Rohbestand, eingeschränkt auf Partien durch die Stellung — als Abfrage, damit die Bestandssuche
    /// (<see cref="LibraryGameService.SearchAsync"/>) weiter selbst zählt, sortiert und blättert.
    /// </summary>
    public IQueryable<LibraryGame> RestrictToPosition(IQueryable<LibraryGame> rows, string fen)
    {
        var hash = GuessPositionKey.HashKey(KeyOrThrow(fen));
        return rows.Where(g => _db.LibraryGamePositions.Any(p => p.KeyHash == hash && p.LibraryGameId == g.Id));
    }

    /// <summary>Partien des Rohbestands (ohne Dubletten/Aussortierte, wie <see cref="LibraryGameService"/>) durch die Stellung.</summary>
    private IQueryable<LibraryGame> LibraryGamesAt(long hash)
        => _db.LibraryGames.AsNoTracking()
            .Where(g => g.Status != LibraryGameStatus.Rejected && g.Status != LibraryGameStatus.Duplicate
                     && _db.LibraryGamePositions.Any(p => p.KeyHash == hash && p.LibraryGameId == g.Id));

    /// <summary>Die Fundstellen im Index, nur von zählenden Partien.</summary>
    private IQueryable<LibraryGamePosition> LibraryHits(long hash)
        => from p in _db.LibraryGamePositions.AsNoTracking()
           join g in _db.LibraryGames on p.LibraryGameId equals g.Id
           where p.KeyHash == hash
              && g.Status != LibraryGameStatus.Rejected && g.Status != LibraryGameStatus.Duplicate
           select p;

    private sealed record PlayableHit(int AnalysisId, string NextSan);

    /// <summary>Fundstellen unter den spielbaren Partien: Präfix-Suche auf dem Index, dann genauer Vergleich im Speicher.</summary>
    private async Task<List<PlayableHit>> PlayableHitsAsync(string key, CancellationToken ct)
    {
        var parts = key.Split(' ');
        // Brett + Zugrecht + Leerzeichen: das Brett enthält nur Figurenbuchstaben, Ziffern und „/", also nichts, was in
        // einem LIKE-Muster etwas bedeutet — trotzdem maskiert, die Regel soll nicht an diesem Wissen hängen.
        var pattern = OpeningLines.EscapeLike(parts[0] + " " + parts[1] + " ") + "%";
        var ready = GameAnalysisQueries.PublicReady(_db.GameAnalyses.AsNoTracking());
        var rows = await (from p in _db.GameAnalysisPositions.AsNoTracking()
                          where EF.Functions.Like(p.Fen, pattern, OpeningLines.LikeEscape)
                          join g in ready on p.GameAnalysisId equals g.Id
                          select new { p.GameAnalysisId, p.Fen, p.GameMoveSan })
            .ToListAsync(ct);
        return rows
            .Where(r => GuessPositionKey.Of(r.Fen) == key)
            .Select(r => new PlayableHit(r.GameAnalysisId, r.GameMoveSan))
            .ToList();
    }
}
