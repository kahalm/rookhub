using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Repertoires;

namespace RookHub.Api.Services.Repertoires;

/// <summary>
/// „Kommentare zur Stellung“ im Gesamtbaum: was die gewählten Repertoires einer Farbe zu dieser Stellung schreiben, mit Herkunft,
/// dazu die Zeichen an den Zügen aus dieser Stellung („7. Qc2!“).
///
/// <para>Die Linien nennt der Stellungsindex (dieselbe Suche wie <c>position-lookup</c>), er kennt aber weder Kommentare noch Zeichen. Gelesen
/// wird deshalb das PGN der betroffenen Repertoires und darin nur die gefundenen Linien (<see cref="PositionCommentReader"/>).</para>
/// </summary>
public class PositionCommentService(AppDbContext db, RepertoirePositionLookupService lookup)
{
    /// <summary>So viele Linien liest eine Anfrage höchstens, danach <c>Truncated</c>. Die Grundstellung steht in jeder.</summary>
    public const int MaxLines = 300;

    /// <summary>Arbeitsdeckel für das Nachspielen, damit auch eine einzelne riesige Linie endet; 300 übliche Linien brauchen einen
    /// Bruchteil. Danach <c>Truncated</c>. Setzbar für Tests.</summary>
    public long ReplayUnits { get; set; } = 500_000;

    /// <summary>Zeitbudget für das Lesen der Linien, danach <c>Truncated</c>. Setzbar für Tests.</summary>
    public TimeSpan Budget { get; set; } = TimeSpan.FromSeconds(3);

    public async Task<PositionCommentsResultDto> GetAsync(int userId, PositionCommentsRequestDto request, CancellationToken ct)
    {
        var color = RepertoireColorFilter.Parse(request.Color);
        var key = RepertoireReach.Key(request.Fen);
        var found = await lookup.FindAsync(userId, request.Fen, null, new RepertoireSelection(request.Include, request.Exclude, color, request.Only), color, ct);
        var result = new PositionCommentsResultDto { PendingRepertoires = found.Searched.Count - found.Fresh.Count };

        var hits = found.Hits;
        // Im Index steht die Grundstellung nur bei Linien mit eigenem [FEN]. Hier zählt auch, was vor dem ersten Zug steht.
        var atStart = key == RepertoireReach.StandardStartKey;
        if (atStart) hits = await AllLinesAsync(userId, color, found.Fresh, ct);
        if (hits.Count == 0) return result;

        var byId = found.Searched.ToDictionary(r => r.Id);
        var budget = new RepertoireLineSource.ScanBudget(Budget);
        var replay = new ReplayBudget(ReplayUnits, ct);
        var read = new List<(int Rep, int Game, PositionCommentReader.Comment Comment, bool Info)>();
        var marks = new List<(int Rep, PositionCommentReader.Mark Mark)>();
        var left = MaxLines;
        // Die kleinen Repertoires zuerst, jedes höchstens mit seinem Anteil am Rest: ein großes nimmt den anderen nichts weg.
        var groups = hits.GroupBy(h => h.RepertoireId).OrderBy(g => g.Count()).ThenBy(g => g.Key).ToList();
        for (var i = 0; i < groups.Count; i++)
        {
            if (budget.Spent() || replay.Exhausted) break;
            var share = (left + groups.Count - i - 1) / (groups.Count - i);
            var sections = await SectionsAsync(groups[i].Key, groups[i].Select(h => h.GameIndex).ToHashSet(), ct);
            // Hauptlinien zuerst, damit die Grenze nur Nebenvarianten kostet, solange es geht.
            foreach (var hit in groups[i].OrderBy(h => h.Ply < 0).ThenBy(h => h.GameIndex))
            {
                ct.ThrowIfCancellationRequested();
                if (!sections.TryGetValue(hit.GameIndex, out var section)) continue;
                // Beginnt die Linie woanders, zählt sie für die Grundstellung nicht mit.
                if (atStart && PgnMoveTree.StartFenOf(section) is { } fen && RepertoireReach.Key(fen) != key) continue;
                if (share == 0) { result.Truncated = true; break; }
                if (budget.Spent() || replay.Exhausted) break;
                share--;
                left--;
                var info = RepertoireChapterColors.IsInfo(section);
                var (comments, signs) = PositionCommentReader.Read(section, key, replay);
                read.AddRange(comments.Select(c => (hit.RepertoireId, hit.GameIndex, c, info)));
                marks.AddRange(signs.Select(m => (hit.RepertoireId, m)));
            }
        }
        result.Truncated |= budget.Exhausted || replay.Exhausted;

        var names = await NamesAsync(read.Select(r => (r.Rep, r.Game)).ToHashSet(), ct);
        var texts = new Collected();
        foreach (var r in read.OrderBy(r => byId[r.Rep].Name, StringComparer.OrdinalIgnoreCase).ThenBy(r => r.Rep).ThenBy(r => r.Game))
            texts.Add(r.Comment, byId[r.Rep], r.Game, names.GetValueOrDefault((r.Rep, r.Game), ("", "")),
                r.Comment.IsVariation ? PositionCommentKind.Variation : r.Info ? PositionCommentKind.Info : PositionCommentKind.Chapter);
        result.Comments = texts.ToDtos();
        result.Marks = marks.GroupBy(m => m.Mark)
            .Select(g => new PositionMarkDto
            {
                San = g.Key.San, Sign = g.Key.Sign, Evaluation = g.Key.Evaluation,
                Repertoires = g.Select(m => byId[m.Rep].Name).Distinct().Order(StringComparer.OrdinalIgnoreCase).ToList(),
            })
            .OrderBy(m => m.San, StringComparer.Ordinal).ThenBy(m => m.Repertoires[0], StringComparer.OrdinalIgnoreCase)
            .ThenBy(m => m.Sign, StringComparer.Ordinal).ThenBy(m => m.Evaluation, StringComparer.Ordinal).ToList();
        return result;
    }

    /// <summary>Alle Linien der Farbe, für die Grundstellung.</summary>
    private async Task<List<RepertoirePositionLookupService.Hit>> AllLinesAsync(int userId, char color, HashSet<int> repertoires, CancellationToken ct)
    {
        var filter = await RepertoireColorFilter.LoadAsync(db, userId, color, ct);
        var ids = repertoires.ToList();
        var withChapter = filter.RepertoiresWithOwnColors;
        var lines = await db.RepertoireIndexLines.AsNoTracking().Where(l => ids.Contains(l.RepertoireId))
            .Select(l => new { l.RepertoireId, l.GameIndex, l.Color, Chapter = withChapter.Contains(l.RepertoireId) ? l.Chapter : "" })
            .ToListAsync(ct);
        return lines.Where(l => filter.Matches(l.RepertoireId, l.Chapter, l.Color))
            .Select(l => new RepertoirePositionLookupService.Hit(l.RepertoireId, l.GameIndex, 0)).ToList();
    }

    private async Task<Dictionary<(int, int), (string Chapter, string Line)>> NamesAsync(HashSet<(int Rep, int Game)> lines, CancellationToken ct)
    {
        if (lines.Count == 0) return [];
        var reps = lines.Select(l => l.Rep).Distinct().ToList();
        var games = lines.Select(l => l.Game).Distinct().ToList();
        return (await db.RepertoireIndexLines.AsNoTracking()
                .Where(l => reps.Contains(l.RepertoireId) && games.Contains(l.GameIndex))
                .Select(l => new { l.RepertoireId, l.GameIndex, l.Chapter, l.LineName })
                .ToListAsync(ct))
            .ToDictionary(l => (l.RepertoireId, l.GameIndex), l => (l.Chapter, l.LineName));
    }

    /// <summary>Die gewünschten Abschnitte eines Repertoires, gezählt wie in <see cref="RepertoireLineSource.ParseRepertoire"/>.</summary>
    private async Task<Dictionary<int, string>> SectionsAsync(int repertoireId, HashSet<int> wanted, CancellationToken ct)
    {
        var pgns = await db.RepertoireFiles.AsNoTracking().Where(f => f.RepertoireId == repertoireId)
            .OrderBy(f => f.Id).Select(f => f.PgnContent).ToListAsync(ct);
        return pgns.SelectMany(pgn => PgnMoveTree.EventHeaderSplit.Split(RepertoirePgnCleanup.WithoutHidden(pgn)))
            .Where(s => !string.IsNullOrWhiteSpace(s))
            .Select((section, index) => (index, section))
            .Where(s => wanted.Contains(s.index))
            .ToDictionary(s => s.index, s => s.section);
    }

    /// <summary>Gleiche Texte (mit gleichen Zügen drumherum) einmal, mit allen Fundstellen; je Repertoire und Kapitel eine: die erste Linie der besten Art und
    /// die Zahl aller.</summary>
    private sealed class Collected
    {
        private sealed record Place(PositionCommentPlaceDto Dto, HashSet<int> Games);
        private sealed record Entry(PositionCommentReader.Comment Comment, List<Place> Places);
        private readonly List<Entry> _entries = [];
        private readonly Dictionary<(string, string, string), Entry> _byText = [];

        /// <summary>Nummer und Zeichen zählen nicht: nach einer Zugumstellung ist es derselbe Satz.</summary>
        private static string Bare(string? move) => move?.Split(' ')[0].TrimStart("0123456789.".ToCharArray()).TrimEnd('!', '?', '+', '#') ?? "";

        public void Add(PositionCommentReader.Comment comment, RepertoirePositionLookupService.Searched rep, int game,
            (string Chapter, string Line) name, PositionCommentKind kind)
        {
            var key = (Bare(comment.MoveBefore), comment.Text, Bare(comment.MoveAfter));
            if (!_byText.TryGetValue(key, out var entry))
                _entries.Add(entry = _byText[key] = new Entry(comment, []));
            var place = entry.Places.Find(p => p.Dto.RepertoireId == rep.Id && p.Dto.Chapter == name.Chapter);
            if (place == null)
                entry.Places.Add(place = new Place(new PositionCommentPlaceDto
                {
                    RepertoireId = rep.Id, RepertoireName = rep.Name, Shared = !rep.Owned, Chapter = name.Chapter,
                }, []));
            place.Games.Add(game);
            var dto = place.Dto;
            if (place.Games.Count > 1 && kind >= dto.Kind) return;
            (dto.Kind, dto.LineName, dto.GameIndex, dto.Ply) = (kind, name.Line, game, comment.Ply);
        }

        public List<PositionCommentDto> ToDtos() => _entries
            .Select(e => new PositionCommentDto
            {
                Text = e.Comment.Text,
                MoveBefore = e.Comment.MoveBefore,
                MoveAfter = e.Comment.MoveAfter,
                Kind = e.Places.Min(p => p.Dto.Kind),
                Places = e.Places.Select(p => { p.Dto.LineCount = p.Games.Count; return p.Dto; }).OrderBy(p => p.Kind).ToList(),
            })
            .OrderBy(c => c.Kind).ToList();
    }
}
