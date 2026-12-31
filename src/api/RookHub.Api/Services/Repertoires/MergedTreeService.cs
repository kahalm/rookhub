using Chess;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Repertoires;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services.Prep;

namespace RookHub.Api.Services.Repertoires;

/// <summary>
/// Gesamtbaum: die Fortsetzungen einer Stellung über alle gewählten Repertoires einer Farbe, mit Herkunft je Zug.
///
/// <para>Aus der Stellung werden alle legalen Züge gebildet und ihre Folgestellungen im dauerhaften Stellungsindex
/// (<see cref="RepertoirePositionIndexer"/>) nachgeschlagen. Kein PGN wird gelesen, und jede Zugumstellung zählt von selbst:
/// ein Zug steht im Baum, sobald die Stellung danach in einer Linie vorkommt.</para>
///
/// <para>Eigene Züge (<see cref="MergedTreeMoveDto.Own"/>) sind die des Schreibziels der Farbe; bei einem Kurs nur die der
/// eigenen Datei, sonst verdrängte er alles andere.</para>
/// </summary>
public class MergedTreeService
{
    private readonly AppDbContext _db;
    private readonly RepertoireIndexReadiness _readiness;
    private readonly IMemoryCache? _cache;
    /// <summary>Geteilte Repertoires, deren eigene Linien der Besitzer für sich behält; je Anfrage gesetzt.</summary>
    private List<int> _ownHidden = [];

    public MergedTreeService(AppDbContext db, RepertoirePositionIndexer indexer, IMemoryCache? cache = null)
    {
        _cache = cache;
        _db = db;
        _readiness = new RepertoireIndexReadiness(db, indexer);
    }

    /// <inheritdoc cref="RepertoireIndexReadiness.InlineBudget"/>
    public TimeSpan InlineBudget
    {
        get => _readiness.InlineBudget;
        set => _readiness.InlineBudget = value;
    }

    public async Task<MergedTreeResultDto> GetAsync(int userId, MergedTreeRequestDto request, CancellationToken ct)
    {
        var color = RepertoireColorFilter.Parse(request.Color);
        var (key, successors) = Successors(request.Fen);
        // Die Grundstellung steht nur bei Linien mit eigenem [FEN] im Index: „bekannt" und „Zugumstellung" lassen sich dort
        // nicht ablesen. Jede normale Linie beginnt in ihr, also ist sie bekannt und jeder Zug aus ihr geschrieben.
        var isStart = key == RepertoireReach.StandardStartKey;

        var selection = new RepertoireSelection(request.Include, request.Exclude, color, request.Only);
        var courses = _db.Repertoires.Where(RepertoireCourse.Rule);
        var readable = (await RepertoireAccess.ReadableBy(_db, userId).AsNoTracking()
                .Select(r => new
                {
                    r.Id, r.Name, r.OpponentJson, r.UpdatedAt,
                    Owned = r.UserId == userId,
                    Bytes = r.Files.Sum(f => (long?)f.FileSize) ?? 0,
                    WriteTarget = r.UserId == userId ? r.WriteTarget : RepertoireWriteTarget.None,
                    // Nur beim Ziel gefragt.
                    Course = r.WriteTarget != RepertoireWriteTarget.None && courses.Any(c => c.Id == r.Id),
                })
                .ToListAsync(ct))
            .Select(r =>
            {
                var prep = PrepHistoryService.IsPreparation(r.Name, r.OpponentJson);
                return new
                {
                    Row = r, Prep = prep, Target = selection.IsTarget(r.Owned, r.WriteTarget),
                    Selected = selection.Contains(r.Id, r.Owned, prep, r.WriteTarget),
                };
            })
            .OrderBy(r => r.Row.Name, StringComparer.OrdinalIgnoreCase).ThenBy(r => r.Row.Id)
            .ToList();

        var fresh = await _readiness.FreshAsync(readable.Where(r => r.Selected)
            .Select(r => new RepertoireIndexReadiness.Source(r.Row.Id, r.Row.UpdatedAt, r.Row.Bytes)).ToList(), ct);
        var result = new MergedTreeResultDto
        {
            Known = isStart,
            Repertoires = readable.Select(r => new MergedTreeRepertoireDto
            {
                Id = r.Row.Id, Name = r.Row.Name, Shared = !r.Row.Owned, Prep = r.Prep,
                WriteTarget = r.Row.WriteTarget, Selected = r.Selected, Pending = r.Selected && !fresh.Contains(r.Row.Id),
            }).ToList(),
        };
        if (fresh.Count == 0) return result;
        _ownHidden = await RepertoireAccess.OwnLinesHidden(_db, userId).Where(id => fresh.Contains(id)).ToListAsync(ct);

        var filter = await RepertoireColorFilter.LoadAsync(_db, userId, color, ct);
        var from = RepertoirePositionIndexer.HashKey(key);
        async Task<ILookup<long, Count>> HitsAsync(List<long> hashes, long? origin) =>
            (await CountsAsync(hashes, origin, fresh.ToList(), filter.RepertoiresWithOwnColors, ct))
            .Where(c => filter.Matches(c.RepertoireId, c.Chapter, c.Color))
            .ToLookup(c => c.KeyHash);
        var hits = await HitsAsync(successors.Select(s => s.Hash).ToList(), isStart ? null : from);

        // Linien durch die Ausgangsstellung selbst. Die Grundstellung steht nicht im Stellungsindex (siehe oben): dort zählt
        // jede Linie der Farbe.
        var here = isStart
            ? (await LineCountsAsync(fresh.ToList(), filter.RepertoiresWithOwnColors, ct))
                .Where(c => filter.Matches(c.RepertoireId, c.Chapter, c.Color)).ToList()
            : (await HitsAsync([from], null))[from].ToList();
        result.Known = isStart || here.Count > 0;
        var mainlines = here.GroupBy(c => c.RepertoireId).ToDictionary(g => g.Key, g => g.Sum(c => c.Mainline));
        foreach (var r in result.Repertoires) r.MainlineCount = mainlines.GetValueOrDefault(r.Id);
        var target = readable.FirstOrDefault(r => r.Target)?.Row;
        var order = readable.Select((r, i) => (r.Row.Id, i)).ToDictionary(r => r.Id, r => r.i);
        var marks = (await MarksAsync(from, fresh.ToList(), filter.RepertoiresWithOwnColors, ct))
            .Where(m => filter.Matches(m.RepertoireId, m.Chapter, m.Color)).ToLookup(m => m.Uci);
        // Die eigenen Zeichen an Kurszügen stehen nicht im Index.
        var noted = (await CourseNotes.LoadAsync(_db, _cache, readable.Where(r => fresh.Contains(r.Row.Id) && !_ownHidden.Contains(r.Row.Id))
                .Select(r => (r.Row.Id, r.Row.UpdatedAt)), color, ct))
            .Where(n => n.From == from && (n.Note.Sign ?? n.Note.Evaluation) != null).ToLookup(n => n.Uci);
        foreach (var s in successors)
        {
            var rows = hits[s.Hash].ToList();
            if (rows.Count == 0) continue;
            var sources = rows.GroupBy(r => r.RepertoireId)
                .Select(g => new MergedTreeMoveSourceDto
                {
                    Id = g.Key,
                    LineCount = g.Sum(r => r.Lines),
                    OwnLineCount = g.Sum(r => r.OwnJoint),
                    Transposition = !isStart && g.All(r => r.Joint == 0),
                })
                .OrderByDescending(r => r.LineCount).ThenBy(r => r.Id).ToList();
            var targetRows = rows.Where(r => r.RepertoireId == target?.Id).ToList();
            result.Moves.Add(new MergedTreeMoveDto
            {
                Own = target is { Course: false } ? targetRows.Count > 0 : targetRows.Any(r => r.Own > 0),
                OwnFile = targetRows.Any(r => r.OwnJoint > 0),
                San = s.San, Uci = s.Uci,
                LineCount = sources.Sum(r => r.LineCount),
                Transposition = sources.All(r => r.Transposition),
                VariationOnly = rows.All(r => r.Mainline == 0),
                Repertoires = sources,
                Marks = marks[s.Uci].Select(m => (m.RepertoireId, m.Sign, m.Evaluation))
                    // Nur solange das Repertoire den Zug noch hat.
                    .Concat(noted[s.Uci].Where(n => rows.Any(r => r.RepertoireId == n.RepertoireId)).Select(n => (n.RepertoireId,
                        Sign: (byte)(n.Note.Sign == null ? 0 : MoveSignNags.Signs[n.Note.Sign]),
                        Evaluation: (byte)(n.Note.Evaluation == null ? 0 : MoveSignNags.Evaluations[n.Note.Evaluation]))))
                    .GroupBy(m => (m.Sign, m.Evaluation))
                    .Select(g => new MergedTreeMarkDto
                    {
                        Sign = MoveSignNags.ValueOf(MoveSignNags.Signs, g.Key.Sign),
                        Evaluation = MoveSignNags.ValueOf(MoveSignNags.Evaluations, g.Key.Evaluation),
                        RepertoireIds = g.Select(m => m.RepertoireId).Distinct().OrderBy(id => order[id]).ToList(),
                    })
                    .OrderBy(m => order[m.RepertoireIds[0]]).ThenBy(m => m.Sign, StringComparer.Ordinal)
                    .ThenBy(m => m.Evaluation, StringComparer.Ordinal).ToList(),
            });
        }
        result.Moves = result.Moves.OrderByDescending(m => m.LineCount).ThenBy(m => m.San, StringComparer.Ordinal).ToList();
        return result;
    }

    // ─── Stellung ───────────────────────────────────────────────────────

    private sealed record Successor(string San, string Uci, long Hash);

    /// <summary>Schlüssel der Stellung und alle legalen Züge mit dem Hash der Stellung danach. Leer bei Matt und Patt; keine
    /// lesbare Stellung → 400 <c>invalid_fen</c>.</summary>
    private static (string Key, List<Successor> Moves) Successors(string fen)
    {
        try
        {
            var board = ChessBoard.LoadFromFen(fen.Trim());
            var key = RepertoireReach.Key(board.ToFen());
            var list = new List<Successor>();
            foreach (var move in board.Moves(generateSan: true))
            {
                var uci = PgnParser.ToUci(move);
                if (!board.Move(move)) continue;
                list.Add(new Successor(move.San ?? uci, uci, RepertoirePositionIndexer.HashFen(board.ToFen())));
                board.Cancel();
            }
            return (key, list);
        }
        catch (Exception ex)   // Gera.Chess wirft je nach Fehler Verschiedenes, bis zum Indexfehler
        {
            throw new DomainValidationException("Invalid FEN.", ex) { Code = "invalid_fen" };
        }
    }

    // ─── Abfrage ────────────────────────────────────────────────────────

    /// <summary>Linien mit einer Stellung, zusammengefasst je Repertoire und Farbe.</summary>
    private sealed class Count
    {
        public long KeyHash { get; init; }
        public int RepertoireId { get; init; }
        /// <summary>Nur bei Repertoires mit eigenen Kapitelfarben, sonst leer.</summary>
        public string Chapter { get; init; } = string.Empty;
        public string? Color { get; init; }
        public int Lines { get; init; }
        /// <summary>Davon enthalten auch die Ausgangsstellung. Näherung: stehen beide auf verschiedenen Ästen derselben Linie,
        /// gilt der Zug trotzdem als geschrieben. Das kostet nur den Hinweis auf die Zugumstellung.</summary>
        public int Joint { get; init; }
        /// <summary>Davon mit der Stellung in der Hauptlinie.</summary>
        public int Mainline { get; init; }
        /// <summary>Davon aus der eigenen Datei.</summary>
        public int Own { get; init; }
        /// <summary>Davon enthalten auch die Ausgangsstellung (Näherung wie bei <see cref="Joint"/>); in der Grundstellung alle.</summary>
        public int OwnJoint { get; init; }
    }

    private sealed class LineInfo
    {
        public int RepertoireId { get; init; }
        public int GameIndex { get; init; }
        public string Chapter { get; init; } = string.Empty;
        public string? Color { get; init; }
        public bool IsOwn { get; init; }
    }

    /// <summary>Die Linien des Index mit dem, was der Farbfilter braucht.</summary>
    /// <param name="withChapter">Nur diese Repertoires nach Kapitel aufteilen.</param>
    private IQueryable<LineInfo> Lines(List<int> withChapter)
    {
        var visible = _db.RepertoireIndexLines.AsNoTracking().Where(l => !(l.IsOwn && _ownHidden.Contains(l.RepertoireId)));
        // Eigene Kapitelfarben unterscheiden Groß/klein und Akzente, die Vorgabe-Kollation der Spalte nicht: ohne die binäre
        // fasste GROUP BY „Caro" und „caro" zusammen. InMemory kennt keine Kollationen und vergleicht ohnehin genau.
        return _db.Database.IsRelational()
            ? visible.Select(l => new LineInfo
            {
                RepertoireId = l.RepertoireId, GameIndex = l.GameIndex, Color = l.Color, IsOwn = l.IsOwn,
                Chapter = withChapter.Contains(l.RepertoireId) ? EF.Functions.Collate(l.Chapter, "utf8mb4_bin") : "",
            })
            : visible.Select(l => new LineInfo
            {
                RepertoireId = l.RepertoireId, GameIndex = l.GameIndex, Color = l.Color, IsOwn = l.IsOwn,
                Chapter = withChapter.Contains(l.RepertoireId) ? l.Chapter : "",
            });
    }

    /// <summary>Alle Linien je Repertoire und Farbe, für die Grundstellung: jede zählt als Hauptlinie durch sie.</summary>
    private Task<List<Count>> LineCountsAsync(List<int> repertoireIds, List<int> withChapter, CancellationToken ct) =>
        Lines(withChapter).Where(l => repertoireIds.Contains(l.RepertoireId))
            .GroupBy(l => new { l.RepertoireId, l.Chapter, l.Color })
            .Select(g => new Count
            {
                RepertoireId = g.Key.RepertoireId, Chapter = g.Key.Chapter, Color = g.Key.Color,
                Lines = g.Count(), Mainline = g.Count(),
            }).ToListAsync(ct);

    private sealed class MarkRow
    {
        public string Uci { get; init; } = string.Empty;
        public int RepertoireId { get; init; }
        public string Chapter { get; init; } = string.Empty;
        public string? Color { get; init; }
        public byte Sign { get; init; }
        public byte Evaluation { get; init; }
    }

    /// <summary>Zeichen an den Zügen aus dieser Stellung. Repertoires, deren Zeichen noch nachgetragen werden, fehlen still.</summary>
    private Task<List<MarkRow>> MarksAsync(long origin, List<int> repertoireIds, List<int> withChapter, CancellationToken ct) =>
        (from m in _db.RepertoireIndexMarks.AsNoTracking()
         where m.KeyHash == origin && repertoireIds.Contains(m.RepertoireId)
         join s in _db.RepertoireIndexStates.AsNoTracking() on m.RepertoireId equals s.RepertoireId
         where s.MarksVersion == RepertoireMarkIndex.CurrentVersion
         join l in Lines(withChapter) on new { m.RepertoireId, m.GameIndex } equals new { l.RepertoireId, l.GameIndex }
         select new MarkRow
         {
             Uci = m.Uci, RepertoireId = m.RepertoireId, Chapter = l.Chapter, Color = l.Color, Sign = m.Sign, Evaluation = m.Evaluation,
         }).Distinct().ToListAsync(ct);

    /// <param name="from">Ausgangsstellung für <see cref="Count.Joint"/>; <c>null</c> = nicht nachsehen (Grundstellung).</param>
    /// <param name="withChapter">Nur diese Repertoires nach Kapitel aufteilen.</param>
    private Task<List<Count>> CountsAsync(List<long> hashes, long? from, List<int> repertoireIds, List<int> withChapter,
        CancellationToken ct)
    {
        var lines = Lines(withChapter);
        var hits =
            from p in _db.RepertoireIndexPositions.AsNoTracking()
            where hashes.Contains(p.KeyHash) && repertoireIds.Contains(p.RepertoireId)
            join l in lines on new { p.RepertoireId, p.GameIndex } equals new { l.RepertoireId, l.GameIndex }
            select new { p.KeyHash, p.RepertoireId, p.GameIndex, p.Ply, l.Chapter, l.Color, l.IsOwn };

        if (from is not { } origin)
            return hits.GroupBy(h => new { h.KeyHash, h.RepertoireId, h.Chapter, h.Color })
                .Select(g => new Count
                {
                    KeyHash = g.Key.KeyHash, RepertoireId = g.Key.RepertoireId, Chapter = g.Key.Chapter, Color = g.Key.Color,
                    Lines = g.Count(), Joint = 0, Mainline = g.Sum(h => h.Ply >= 0 ? 1 : 0),
                    Own = g.Sum(h => h.IsOwn ? 1 : 0), OwnJoint = g.Sum(h => h.IsOwn ? 1 : 0),
                }).ToListAsync(ct);

        var origins = _db.RepertoireIndexPositions.AsNoTracking().Where(o => o.KeyHash == origin);
        return (from h in hits
                join o in origins on new { h.RepertoireId, h.GameIndex } equals new { o.RepertoireId, o.GameIndex } into joint
                from o in joint.DefaultIfEmpty()
                select new { h.KeyHash, h.RepertoireId, h.Chapter, h.Color, h.Ply, h.IsOwn, Joint = o != null ? 1 : 0 })
            .GroupBy(h => new { h.KeyHash, h.RepertoireId, h.Chapter, h.Color })
            .Select(g => new Count
            {
                KeyHash = g.Key.KeyHash, RepertoireId = g.Key.RepertoireId, Chapter = g.Key.Chapter, Color = g.Key.Color,
                Lines = g.Count(), Joint = g.Sum(h => h.Joint), Mainline = g.Sum(h => h.Ply >= 0 ? 1 : 0),
                Own = g.Sum(h => h.IsOwn ? 1 : 0), OwnJoint = g.Sum(h => h.IsOwn ? h.Joint : 0),
            }).ToListAsync(ct);
    }
}
