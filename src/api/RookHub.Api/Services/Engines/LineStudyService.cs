using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Engines;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services.Games;

namespace RookHub.Api.Services.Engines;

/// <summary>
/// „Ohne Engine analysieren" (0.855.0, Wunsch 2026-10-27) — siehe <see cref="LineStudy"/>. Speichert den Zugbaum je Nutzer und
/// Partie (geprüft mit <see cref="AnalysisHistoryService.CheckTree"/>), legt für jede neue Stellung eine
/// <see cref="LineStudyPosition"/> an und gibt die Bewertungen erst nach dem Einschalten der Engine heraus. Die Stellungen rechnet
/// <see cref="StepAsync"/> (vom <see cref="LineStudyWorker"/> getaktet) über die normalen Hintergrund-Aufträge — gedrosselt, und
/// das Ergebnis wandert in die Stellung, damit die Auftragsliste des Nutzers (höchstens 200, älteste fliegen) nichts verliert.
/// </summary>
public partial class LineStudyService(AppDbContext db, AnalysisJobService jobs)
{
    /// <summary>So viele UNBERÜHRTE Bäume (nur die Partie selbst) hält ein Konto, die ältesten fliegen.</summary>
    public const int MaxUntouchedPerUser = 300;
    /// <summary>So viele Bäume mit eigener Arbeit hält ein Konto. Davon löscht der Server nie einen; darüber lehnt er neue ab.</summary>
    public const int MaxOwnWorkPerUser = 5000;
    /// <summary>Tests setzen es klein.</summary>
    internal int OwnWorkLimit { get; init; } = MaxOwnWorkPerUser;
    /// <summary>So viele Aufträge aus Linien laufen je Nutzer gleichzeitig — Platz für eigene Aufträge bleibt.</summary>
    public const int MaxOpenJobsPerUser = 20;
    /// <summary>Gescheiterte Läufe je Stellung, danach bleibt sie ohne Bewertung.</summary>
    public const int MaxAttempts = 3;
    /// <summary>Tiefe und Linienzahl der Hintergrundrechnung: wie der schnelle Durchgang einer Partie-Analyse, mit zwei Linien
    /// (der Vergleich nennt den besseren Zug).</summary>
    public const int TargetDepth = GameAnalysisDefaults.SavedGameFastDepth;
    public const int MultiPv = 2;

    [GeneratedRegex("^[A-Za-z0-9:_-]{1,64}$")]
    private static partial Regex KeyPattern();

    private static readonly JsonSerializerOptions TreeJson = new(JsonSerializerDefaults.Web)
    {
        DefaultIgnoreCondition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull,
    };

    public async Task<LineStudyDto?> GetAsync(int userId, string? gameKey, CancellationToken ct = default, bool analyze = true)
    {
        if (gameKey is null || !KeyPattern().IsMatch(gameKey)) return null;
        var study = await db.LineStudies.Include(s => s.Positions).FirstOrDefaultAsync(s => s.UserId == userId && s.GameKey == gameKey, ct);
        if (study is null) return null;
        // Aus einem Upload: die Stellungen kommen erst jetzt in die Warteschlange, wo jemand die Partie öffnet.
        if (analyze && CheckedTreeOf(study) is { } tree && SyncPositions(study, tree))
        {
            try { await db.SaveChangesAsync(ct); }
            catch (DbUpdateException) { db.ChangeTracker.Clear(); }   // zweimal gleichzeitig geöffnet: der andere Aufruf hat sie angelegt
        }
        return await ToDtoAsync(study, ct);
    }

    /// <summary>Anlegen oder ersetzen. <see cref="ArgumentException"/> bei ungültiger Kennung, Stellung oder ungültigem Baum und
    /// bei einer anderen Ausgangsstellung als der des gespeicherten Baums;
    /// <c>null</c> nur mit <see cref="SaveLineStudyRequest.CreateOnly"/>, wenn der Baum schon existiert (nichts geändert, F2-002).</summary>
    public Task<LineStudyDto?> SaveAsync(int userId, SaveLineStudyRequest req, CancellationToken ct = default) => SaveAsync(userId, req, true, ct);

    private async Task<LineStudyDto?> SaveAsync(int userId, SaveLineStudyRequest req, bool analyze, CancellationToken ct)
    {
        if (req.GameKey is null || !KeyPattern().IsMatch(req.GameKey)) throw new ArgumentException("Invalid game key");
        var startFen = FenListParser.NormalizeFen(req.StartFen) ?? throw new ArgumentException("Invalid FEN");
        var tree = AnalysisHistoryService.CheckTree(startFen, req.Tree, req.Current);
        var title = string.IsNullOrWhiteSpace(req.Title) ? null : req.Title.Trim() is var t && t.Length > 200 ? t[..200] : t;

        var study = await db.LineStudies.Include(s => s.Positions)
            .FirstOrDefaultAsync(s => s.UserId == userId && s.GameKey == req.GameKey, ct);
        if (study is not null && req.CreateOnly) return null;
        // Die Kennung ist aus Ausgangsstellung und Zügen der Partie gebildet: ein Baum mit anderer Ausgangsstellung gehört
        // nicht hierher und ersetzt den gespeicherten nicht.
        if (study is not null && study.StartFen != startFen) throw new ArgumentException("The start position does not belong to this game");
        var now = DateTime.UtcNow;
        var ownWork = LineStudyKey.HasOwnWork(req.GameKey, req.StartFen!, tree.Tree);
        if (ownWork && study is not { HasOwnWork: true }) await EnsureRoomAsync(userId, ct);
        if (study is null)
        {
            if (!ownWork) await TrimAsync(userId, ct);
            study = new LineStudy { UserId = userId, GameKey = req.GameKey, CreatedAt = now };
            db.LineStudies.Add(study);
        }
        study.HasOwnWork = ownWork;
        study.StartFen = startFen;
        study.Title = title ?? study.Title;
        study.TreeJson = JsonSerializer.Serialize(tree.Tree, TreeJson);
        study.Current = tree.Current;
        study.UpdatedAt = now;

        if (analyze) SyncPositions(study, tree);
        await db.SaveChangesAsync(ct);
        return await ToDtoAsync(study, ct);
    }

    /// <summary>Jede Stellung des Baums einmal; was aus dem Baum verschwand und noch nicht gerechnet wird, fällt weg.</summary>
    /// <returns>Wurde etwas geändert?</returns>
    private static bool SyncPositions(LineStudy study, AnalysisHistoryService.CheckedTree tree)
    {
        var now = DateTime.UtcNow;
        var wanted = new Dictionary<string, string>();
        foreach (var fen in tree.Fens.Prepend(study.StartFen))
            if (MarkedPositionService.KeyOf(fen) is { } key) wanted.TryAdd(key, fen);
        var gone = study.Positions.Where(p => !wanted.ContainsKey(p.PositionKey) && p.Status == LineStudyPositionStatus.Pending).ToList();
        foreach (var position in gone) study.Positions.Remove(position);
        var have = study.Positions.Select(p => p.PositionKey).ToHashSet();
        var missing = wanted.Where(w => !have.Contains(w.Key)).ToList();
        foreach (var (key, fen) in missing)
        {
            // Matt oder Patt: nichts zu rechnen — die Stellung ist sofort „gerechnet", ohne Kandidaten.
            var terminal = TacticsBoard.TryParse(fen) is { } b && b.LegalMoves().Count == 0;
            study.Positions.Add(new LineStudyPosition
            {
                PositionKey = key, Fen = fen, UpdatedAt = now,
                Status = terminal ? LineStudyPositionStatus.Done : LineStudyPositionStatus.Pending,
                CandidatesJson = terminal ? "[]" : null,
            });
        }
        return gone.Count + missing.Count > 0;
    }

    private static AnalysisHistoryService.CheckedTree? CheckedTreeOf(LineStudy study)
    {
        try { return AnalysisHistoryService.CheckTree(study.StartFen, ParseTree(study.TreeJson), -1); }
        catch (ArgumentException) { return null; }
    }

    /// <summary>Einen Baum an seiner Partie ablegen; gibt es dort schon eine Analyse, kommen beide zusammen (<see cref="LineStudyMerge"/>).
    /// Die Partie ist die Hauptlinie. <c>null</c> = nichts Eigenes darin, nichts gespeichert.</summary>
    /// <param name="analyze"><c>false</c>: die Engine rechnet die Stellungen erst, wenn jemand die Partie öffnet (Upload vieler Partien).</param>
    public async Task<LineStudyDto?> MergeAsync(int userId, MergeLineStudyRequest req, CancellationToken ct = default, bool analyze = true)
    {
        var startFen = FenListParser.NormalizeFen(req.StartFen) ?? throw new ArgumentException("Invalid FEN");
        EnsureSize(req.Tree);
        var added = AnalysisHistoryService.CheckTree(startFen, req.Tree, req.Current);
        var key = LineStudyKey.Of(req.StartFen!, added.Mainline);
        if (!LineStudyKey.HasOwnWork(key, req.StartFen!, added.Tree)) return null;
        var (tree, current) = (added.Tree, added.Current);
        var stored = await db.LineStudies.AsNoTracking().FirstOrDefaultAsync(s => s.UserId == userId && s.GameKey == key, ct);
        if (stored is not null) (tree, current) = LineStudyMerge.Merge(ParseTree(stored.TreeJson), added.Tree, stored.Current);
        EnsureSize(tree);
        return await SaveAsync(userId, new SaveLineStudyRequest
        {
            GameKey = key, StartFen = req.StartFen, Title = stored?.Title ?? req.Title, Tree = tree, Current = current,
        }, analyze, ct);
    }

    /// <summary>Engine einschalten — ab jetzt gibt <see cref="EvalsAsync"/> die Zahlen heraus. <c>null</c> = fremd/unbekannt.</summary>
    public async Task<LineStudyDto?> RevealAsync(int userId, int id, CancellationToken ct = default)
    {
        var study = await db.LineStudies.FirstOrDefaultAsync(s => s.Id == id && s.UserId == userId, ct);
        if (study is null) return null;
        study.RevealedAt ??= DateTime.UtcNow;
        await db.SaveChangesAsync(ct);
        return await ToDtoAsync(study, ct);
    }

    /// <summary>Fortschritt und — erst nach dem Einschalten — die Bewertungen je Stellung. <c>null</c> = fremd/unbekannt.</summary>
    public async Task<LineStudyEvalsDto?> EvalsAsync(int userId, int id, CancellationToken ct = default)
    {
        var study = await db.LineStudies.AsNoTracking().FirstOrDefaultAsync(s => s.Id == id && s.UserId == userId, ct);
        if (study is null) return null;
        var rows = await db.LineStudyPositions.AsNoTracking().Where(p => p.LineStudyId == id)
            .Select(p => new { p.PositionKey, p.Fen, p.Status, p.CandidatesJson, p.Depth }).ToListAsync(ct);
        var result = new LineStudyEvalsDto
        {
            Revealed = study.RevealedAt is not null,
            Total = rows.Count,
            Analyzed = rows.Count(r => r.Status is LineStudyPositionStatus.Done or LineStudyPositionStatus.Failed),
        };
        if (!result.Revealed) return result;
        var byKey = new Dictionary<string, LineStudyEvalDto>();
        foreach (var r in rows.Where(r => r.Status == LineStudyPositionStatus.Done))
        {
            var ply = GameEvals.PlyOf(0, r.Fen, string.Empty, r.CandidatesJson, r.Depth);
            if (ply is null) continue;
            byKey[r.PositionKey] = new LineStudyEvalDto { Cp = ply.Cp, Mate = ply.Mate, BestUci = ply.BestUci, Depth = r.Depth };
        }
        if (CheckedTreeOf(study) is not { } tree) return result;
        var fens = tree.Fens.Prepend(study.StartFen).ToList();
        for (var i = 0; i < fens.Count; i++)
        {
            if (MarkedPositionService.KeyOf(fens[i]) is not { } key || !byKey.TryGetValue(key, out var e)) continue;
            result.Nodes.Add(new LineStudyEvalDto { Index = i - 1, Cp = e.Cp, Mate = e.Mate, BestUci = e.BestUci, Depth = e.Depth });
        }
        return result;
    }

    /// <summary>
    /// Ein Takt des Hintergrunds: fertige Aufträge in ihre Stellung übernehmen (und den Auftrag löschen), gescheiterte erneut
    /// vormerken, dann je Nutzer neue Aufträge bis <see cref="MaxOpenJobsPerUser"/> anlegen — auf der eigenen Hintergrund-Engine,
    /// sonst der Haus-Engine (<see cref="EngineOwnerResolver"/>). Gibt (übernommen, angelegt) zurück.
    /// </summary>
    public async Task<(int Collected, int Queued)> StepAsync(CancellationToken ct = default)
    {
        var collected = 0;
        var queued = await db.LineStudyPositions.Where(p => p.Status == LineStudyPositionStatus.Queued).ToListAsync(ct);
        if (queued.Count > 0)
        {
            var jobIds = queued.Where(p => p.AnalysisJobId != null).Select(p => p.AnalysisJobId!.Value).ToList();
            var jobsById = await db.AnalysisJobs.Where(j => jobIds.Contains(j.Id)).ToDictionaryAsync(j => j.Id, ct);
            foreach (var pos in queued)
            {
                jobsById.TryGetValue(pos.AnalysisJobId ?? 0, out var job);
                if (job is not null && job.Status is not (AnalysisJobStatus.Done or AnalysisJobStatus.Failed)) continue;
                var candidates = job?.Status == AnalysisJobStatus.Done ? BrokerCandidates.Parse(job.ResultJson, pos.Fen) : null;
                if (candidates is { Count: > 0 })
                {
                    pos.CandidatesJson = BrokerCandidates.ToJson(candidates);
                    pos.Depth = job!.ReachedDepth;
                    pos.Status = LineStudyPositionStatus.Done;
                    collected++;
                }
                else
                {
                    pos.Attempts++;
                    pos.Status = pos.Attempts >= MaxAttempts ? LineStudyPositionStatus.Failed : LineStudyPositionStatus.Pending;
                }
                pos.AnalysisJobId = null;
                pos.UpdatedAt = DateTime.UtcNow;
                if (job is not null) db.AnalysisJobs.Remove(job);
            }
            await db.SaveChangesAsync(ct);
        }

        var queuedNow = 0;
        var pendingUsers = await db.LineStudyPositions.Where(p => p.Status == LineStudyPositionStatus.Pending)
            .Select(p => p.LineStudy!.UserId).Distinct().ToListAsync(ct);
        foreach (var userId in pendingUsers)
        {
            var owner = await EngineOwnerResolver.ResolveAsync(db, userId, ct);
            if (owner is null) continue;   // keine Engine erreichbar — die Stellungen warten
            var open = await db.LineStudyPositions.CountAsync(p => p.LineStudy!.UserId == userId && p.Status == LineStudyPositionStatus.Queued, ct);
            var room = MaxOpenJobsPerUser - open;
            if (room <= 0) continue;
            // Der zuletzt bearbeitete Baum zuerst, darin in der Reihenfolge des Anlegens (Hauptlinie vor späteren Varianten).
            var next = await db.LineStudyPositions.Include(p => p.LineStudy)
                .Where(p => p.LineStudy!.UserId == userId && p.Status == LineStudyPositionStatus.Pending)
                .OrderByDescending(p => p.LineStudy!.UpdatedAt).ThenBy(p => p.Id)
                .Take(room).ToListAsync(ct);
            foreach (var pos in next)
            {
                try
                {
                    var job = await jobs.CreateAsync(userId, new CreateAnalysisJobRequest
                    {
                        Fen = pos.Fen, Title = pos.LineStudy!.Title is { } t ? $"Linien: {t}" : "Linien",
                        TargetDepth = TargetDepth, MultiPv = MultiPv,
                    }, ct, remember: false, engineOwnerUserId: owner, background: true);
                    pos.AnalysisJobId = job.Id;
                    pos.Status = LineStudyPositionStatus.Queued;
                    pos.UpdatedAt = DateTime.UtcNow;
                    queuedNow++;
                }
                catch (InvalidOperationException) { break; }   // Deckel der Aufträge oder gerade keine Engine: nächster Takt
                catch (ArgumentException)
                {
                    pos.Status = LineStudyPositionStatus.Failed;   // FEN, die die Engine nicht nimmt
                }
            }
            await db.SaveChangesAsync(ct);
        }
        return (collected, queuedNow);
    }

    private static AnalysisTreeDto ParseTree(string json)
    {
        try { return JsonSerializer.Deserialize<AnalysisTreeDto>(json, TreeJson) ?? new(); }
        catch (JsonException) { return new(); }
    }

    private static void EnsureSize(AnalysisTreeDto? tree)
    {
        if (tree?.N?.Count > AnalysisHistoryService.MaxNodes)
            throw new DomainValidationException($"The analysis would have more than {AnalysisHistoryService.MaxNodes} moves.") { Code = ApiErrorCodes.LineStudyTooLarge };
    }

    /// <summary>Bestand von vor der Spalte <see cref="LineStudy.HasOwnWork"/> einordnen (höchstens die 300 Bäume, die ein Konto damals hielt).</summary>
    public async Task ResolveOwnWorkAsync(int userId, CancellationToken ct = default)
    {
        var open = await db.LineStudies.Where(s => s.UserId == userId && s.HasOwnWork == null).ToListAsync(ct);
        if (open.Count == 0) return;
        foreach (var study in open) study.HasOwnWork = LineStudyKey.HasOwnWork(study.GameKey, study.StartFen, ParseTree(study.TreeJson));
        await db.SaveChangesAsync(ct);
    }

    private async Task EnsureRoomAsync(int userId, CancellationToken ct)
    {
        await ResolveOwnWorkAsync(userId, ct);
        if (await db.LineStudies.CountAsync(s => s.UserId == userId && s.HasOwnWork == true, ct) >= OwnWorkLimit)
            throw new DomainValidationException($"You already have {OwnWorkLimit} analysed games. This analysis was not saved.") { Code = ApiErrorCodes.LineStudyLimit };
    }

    /// <summary>Platz für einen weiteren unberührten Baum.</summary>
    private async Task TrimAsync(int userId, CancellationToken ct)
    {
        await ResolveOwnWorkAsync(userId, ct);
        var untouched = db.LineStudies.Where(s => s.UserId == userId && s.HasOwnWork == false);
        var count = await untouched.CountAsync(ct);
        if (count < MaxUntouchedPerUser) return;
        var old = await untouched.Include(s => s.Positions).OrderBy(s => s.UpdatedAt).ThenBy(s => s.Id)
            .Take(count - MaxUntouchedPerUser + 1).ToListAsync(ct);
        db.LineStudyPositions.RemoveRange(old.SelectMany(s => s.Positions));
        db.LineStudies.RemoveRange(old);
    }

    private async Task<LineStudyDto> ToDtoAsync(LineStudy s, CancellationToken ct)
    {
        var counts = await db.LineStudyPositions.AsNoTracking().Where(p => p.LineStudyId == s.Id)
            .GroupBy(p => p.Status).Select(g => new { g.Key, Count = g.Count() }).ToListAsync(ct);
        var tree = ParseTree(s.TreeJson);
        return new LineStudyDto
        {
            Id = s.Id, GameKey = s.GameKey, StartFen = s.StartFen, Title = s.Title, Tree = tree, Current = s.Current,
            Revealed = s.RevealedAt is not null,
            Total = counts.Sum(c => c.Count),
            Analyzed = counts.Where(c => c.Key is LineStudyPositionStatus.Done or LineStudyPositionStatus.Failed).Sum(c => c.Count),
        };
    }
}
