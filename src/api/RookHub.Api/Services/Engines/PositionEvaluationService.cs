using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Engines;
using RookHub.Api.Models;
using RookHub.Api.Services.Games;

namespace RookHub.Api.Services.Engines;

/// <summary>
/// Bewertungen für die Züge des Gesamtbaums, immer aus Sicht von Weiß.
///
/// <para>Von einer fertigen Partie-Analyse und dem Wert aus dem Lichess-Download (<see cref="LichessEvaluationFile"/>, sonst für alle
/// Konten in die Tabelle eingespielt, siehe <c>tools/lichess-evals</c>) zählt der tiefere, bei gleicher Tiefe die Partie-Analyse. Erst
/// danach kommt, was der Browser dieses Kontos früher gerechnet hat, auch wenn es tiefer ist: sein Netz ist kleiner. Was fehlt, rechnet der Browser und
/// meldet es hierher. Kein Abruf bei fremden Diensten.</para>
/// </summary>
public partial class PositionEvaluationService(AppDbContext db, LichessEvaluationFile? lichess = null)
{
    /// <summary>Ab dieser Tiefe zählt eine Partie-Analyse; dieselbe erreicht der Browser im ersten Durchgang.</summary>
    public const int MinDepth = 20;
    /// <summary>Stellungen je Anfrage: mehr Züge zeigt der Baum nicht.</summary>
    public const int MaxFens = 100;

    /// <summary>Gespeicherte Werte je Konto, danach fallen die ältesten weg. Setzbar für Tests.</summary>
    public int MaxPerUser { get; set; } = 20_000;

    [GeneratedRegex(@"^[pnbrqkPNBRQK1-8/]{15,71} [wb] (-|[KQkq]{1,4})( |$)")]
    private static partial Regex FenShape();

    /// <summary>Auch der Schutz der LIKE-Suche: Platzhalter kommen in dieser Form nicht vor.</summary>
    private static bool IsFen(string? fen) => fen is { Length: <= 120 } && FenShape().IsMatch(fen);

    /// <exception cref="ArgumentException">Zu viele oder unlesbare Stellungen.</exception>
    public async Task<List<PositionEvaluationDto>> FindAsync(int userId, IReadOnlyList<string>? fens, CancellationToken ct)
    {
        if (fens is not { Count: > 0 }) return [];
        if (fens.Count > MaxFens || !fens.All(IsFen)) throw new ArgumentException("Invalid positions.");

        var hashes = fens.Select(EvaluationKey.Hash).Distinct().ToList();
        // Ohne Konto schützt der eindeutige Index nicht vor doppelten Zeilen (NULL ist nie gleich NULL): je Stellung zählt die tiefste.
        var stored = (await db.PositionEvaluations.AsNoTracking()
                .Where(e => (e.UserId == userId || e.UserId == null) && hashes.Contains(e.KeyHash)).ToListAsync(ct))
            .GroupBy(e => e.KeyHash).ToDictionary(g => g.Key, g => g.OrderBy(e => e.UserId is not null).ThenByDescending(e => e.Depth).First());

        var fromLichess = lichess is null ? null : await lichess.FindAsync(hashes, ct);

        var result = new List<PositionEvaluationDto>();
        foreach (var fen in fens.Distinct())
        {
            var hash = EvaluationKey.Hash(fen);
            var row = stored.GetValueOrDefault(hash);
            LichessEvaluationFile.Value? inFile = fromLichess?.TryGetValue(hash, out var hit) == true ? hit : null;
            var lichessDepth = inFile?.Depth ?? (row?.Source == PositionEvaluationSource.Lichess ? row.Depth : 0);

            if (await GameAnalysisPositionCache.FindEvaluationAsync(db, fen, MinDepth, ct) is var (eval, depth) && depth >= lichessDepth)
            {
                if (!FenFields.WhiteToMove(fen)) eval = eval.Negated;
                result.Add(new PositionEvaluationDto { Fen = fen, Cp = eval.Cp, Mate = eval.MateIn, Depth = depth, Source = "analysis" });
            }
            else if (inFile is { } l)
                result.Add(new PositionEvaluationDto { Fen = fen, Cp = l.Cp, Mate = l.Mate, Depth = l.Depth, Engine = "Stockfish", Source = "lichess" });
            else if (row is { } e)
                result.Add(new PositionEvaluationDto
                {
                    Fen = fen, Cp = e.Cp, Mate = e.Mate, Depth = e.Depth, Engine = e.Engine,
                    Source = e.Source == PositionEvaluationSource.Lichess ? "lichess" : "browser",
                });
        }
        return result;
    }

    /// <summary>Merkt sich einen Wert aus dem Browser, wenn er tiefer ist als der gespeicherte.</summary>
    /// <exception cref="ArgumentException">Unlesbare Stellung oder unmöglicher Wert.</exception>
    public async Task SaveAsync(int userId, SavePositionEvaluationRequest request, CancellationToken ct)
    {
        if (!IsFen(request.Fen) || request.Depth is < 1 or > 128 || string.IsNullOrWhiteSpace(request.Engine) || request.Engine.Length > 60
            || (request.Cp is null) == (request.Mate is null) || request.Cp is < -20_000 or > 20_000 || request.Mate is 0 or < -500 or > 500)
            throw new ArgumentException("Invalid evaluation.");

        var hash = EvaluationKey.Hash(request.Fen!);
        var row = await db.PositionEvaluations.FirstOrDefaultAsync(e => e.UserId == userId && e.KeyHash == hash, ct);
        if (row is not null && row.Depth >= request.Depth) return;
        if (row is null)
        {
            var full = await db.PositionEvaluations.CountAsync(e => e.UserId == userId, ct) - MaxPerUser + 1;
            if (full > 0)
                db.PositionEvaluations.RemoveRange(await db.PositionEvaluations.Where(e => e.UserId == userId)
                    .OrderBy(e => e.UpdatedAt).ThenBy(e => e.Id).Take(full).ToListAsync(ct));
            db.PositionEvaluations.Add(row = new PositionEvaluation { UserId = userId, KeyHash = hash });
        }
        (row.Cp, row.Mate, row.Depth, row.Engine) = (request.Cp, request.Mate, request.Depth, request.Engine.Trim());
        (row.Source, row.UpdatedAt) = (PositionEvaluationSource.Browser, DateTime.UtcNow);
        try { await db.SaveChangesAsync(ct); }
        catch (DbUpdateException)
        {
            // Zwei Geräte zugleich: der andere Wert steht schon da. Ein fehlender wird einfach neu gerechnet.
        }
    }
}
