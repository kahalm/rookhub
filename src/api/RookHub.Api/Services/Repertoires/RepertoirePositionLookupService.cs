using Chess;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs;
using RookHub.Api.DTOs.Repertoires;
using RookHub.Api.Models;
using static RookHub.Api.Services.Repertoires.RepertoireLineSource;

namespace RookHub.Api.Services.Repertoires;

/// <summary>
/// Findet zu einer Stellung (FEN) alle lesbaren Repertoire-Linien des Users, in denen sie vorkommt
/// (Repertoire → Kapitel → Linie). Genutzt vom „In welchen Repertoires?"-Knopf (Partieseite, Analyse, Recap).
///
/// <para><b>Listenmodus</b> (seit 1.106.0) liest den dauerhaften Stellungsindex (<see cref="RepertoirePositionIndexer"/>):
/// EIN Bereich des Primärschlüssels je Stellung statt — wie bis 1.105.0 — alle PGNs des Kontos zu laden und
/// nachzuspielen (Prod: 214 MB, 30-s-Timeout → „Search failed"). Repertoires ohne gültigen Index (neu, geändert, noch
/// im Nachfüll-Lauf) zählt die Antwort als <c>pendingRepertoires</c>; kleine baut die Anfrage gleich selbst
/// (<see cref="InlineMaxBytes"/>, <see cref="InlineBudget"/>), große übernimmt der Hintergrunddienst bevorzugt.</para>
///
/// <para>Match-Schlüssel = <see cref="RepertoireReach.Key"/> (Brett + Seite + Rochade), derselbe wie in
/// <see cref="RepertoireAnalyzeService"/>, damit Matching und Extension-Analyse konsistent sind.</para>
///
/// <para><b>Baummodus</b> läuft weiter über die geparsten Linien aus <see cref="RepertoireLineSource"/> (gemeinsam
/// mit <see cref="RepertoireSimilarityService"/>), gecacht je User, invalidiert über <see cref="Invalidate"/>.</para>
/// </summary>
public class RepertoirePositionLookupService
{
    private readonly RepertoireLineSource _lines;
    private readonly AppDbContext _db;
    private readonly RepertoireIndexReadiness _readiness;

    public RepertoirePositionLookupService(RepertoireLineSource lines, AppDbContext db, RepertoirePositionIndexer indexer)
    {
        _lines = lines;
        _db = db;
        _readiness = new RepertoireIndexReadiness(db, indexer);
    }

    /// <inheritdoc cref="RepertoireIndexReadiness.InlineMaxBytes"/>
    public const long InlineMaxBytes = RepertoireIndexReadiness.InlineMaxBytes;

    /// <inheritdoc cref="RepertoireIndexReadiness.InlineBudget"/>
    public TimeSpan InlineBudget
    {
        get => _readiness.InlineBudget;
        set => _readiness.InlineBudget = value;
    }

    /// <summary>Knoten-Obergrenze je Repertoire im Baummodus (danach <c>Truncated</c>).</summary>
    private const int MaxTreeNodes = 1500;
    /// <summary>Knoten-Obergrenze der ganzen Baum-Antwort. Ab der Grundstellung trägt sonst JEDES Repertoire seine 1500
    /// Knoten bei (Prod: 189 Repertoires → ~280 000 Knoten, zweistellige MB). Ist sie verbraucht, bekommt jedes weitere
    /// Repertoire nur noch <see cref="MinTreeNodesPerRepertoire"/> Knoten (die ersten Züge) und <c>Truncated</c>.</summary>
    public const int MaxTreeNodesTotal = 10_000;
    public const int MinTreeNodesPerRepertoire = 30;
    public const int DefaultTreeDepth = 12;
    public const int MaxTreeDepth = 30;

    /// <summary>Zeitbudget je Baum-Anfrage für den Durchlauf über alle Linien (ohne das gecachte
    /// Parsen); danach kommt der bisherige Stand mit <c>truncated</c> zurück. Der Baummodus spielt je
    /// Anfrage JEDE Linie samt Varianten nach — ohne Deckel zweistellige Sekunden bei großem Bestand,
    /// und nach einem Abbruch der Anfrage rechnete er weiter (Codereview 2026-09-29, N7-001).
    /// Setzbar für Tests, wie <see cref="RepertoireExplorerService.Budget"/>.</summary>
    public TimeSpan TreeBudget { get; set; } = TimeSpan.FromSeconds(8);

    /// <summary>Geparste Linien eines Users verwerfen (nach PGN-Upload/-Delete/-Update/Freigabe). Der Stellungsindex
    /// braucht das nicht: er erkennt Änderungen an <c>Repertoire.UpdatedAt</c>.</summary>
    public void Invalidate(int userId) => _lines.Invalidate(userId);

    /// <summary>
    /// Match-Schlüssel = <see cref="RepertoireReach.Key"/> (Brett + Seite + Rochade, OHNE e.p.-Feld und Zähler) — derselbe
    /// Schlüssel wie Lochfinder, Trainingslinien, Erweiterung und Buchzüge (seit 1.050.0 eine Stelle statt Kopien). Das e.p.-Feld
    /// bleibt draußen: die Client-Stellung stammt aus chess.js, der Index aus Gera.Chess — beide setzen es nach einem
    /// Doppelschritt unterschiedlich, und dieselbe Stellung entsteht mit und ohne Doppelschritt als letztem Zug.
    /// </summary>
    private static string NormalizeKey(string fen) => RepertoireReach.Key(fen);

    /// <summary>Linien je Repertoire in der Übersicht (ohne <c>repertoireId</c>). Die Grundstellung steht bei einem Konto
    /// mit vielen großen Repertoires in JEDER Linie (Prod 1.137: 63 089 Linien in 189 Repertoires, 7,7 MB JSON) — der
    /// Browser hing beim Darstellen. Die Übersicht trägt deshalb je Repertoire nur die ersten Linien und die Gesamtzahl
    /// (<see cref="RepertoirePositionMatchDto.LineCount"/>); weitere holt das Panel seitenweise mit <c>repertoireId</c>.</summary>
    public const int OverviewLinesPerRepertoire = 20;

    /// <summary>Größte Seite bei der Abfrage EINES Repertoires (<c>repertoireId</c>, <c>take</c>). <c>take = 0</c> heißt
    /// „alle Linien dieses Repertoires" (Filterbrett der Repertoire-Seite) und ist durch <see cref="MaxLinesSingle"/> gedeckelt.</summary>
    public const int MaxPage = 500;
    public const int MaxLinesSingle = 50_000;

    public Task<PositionLookupResultDto> LookupAsync(int userId, string fen, CancellationToken ct)
        => LookupAsync(userId, fen, null, 0, 0, ct);

    public Task<PositionLookupResultDto> LookupAsync(int userId, string fen, int? repertoireId, int skip, int take, CancellationToken ct)
        => LookupAsync(userId, fen, repertoireId, skip, take, null, null, ct);

    /// <summary>Die Anfrage des Endpunkts, samt Auswahl und Farbe („Linien dieser Stellung" im Gesamtbaum).</summary>
    public Task<PositionLookupResultDto> LookupAsync(int userId, PositionLookupRequestDto request, CancellationToken ct)
        => LookupAsync(userId, request.Fen, request.RepertoireId, request.Skip, request.Take,
            request.Include == null && request.Exclude == null && request.Only == null
                ? null : new RepertoireSelection(request.Include, request.Exclude, ColorOf(request), request.Only),
            ColorOf(request), ct);

    private static char? ColorOf(PositionLookupRequestDto request) =>
        request.Color == null ? null : RepertoireColorFilter.Parse(request.Color);

    /// <param name="repertoireId">Nur dieses Repertoire (muss lesbar sein), Linien seitenweise ab <paramref name="skip"/>.</param>
    /// <param name="take">Seitengröße bei <paramref name="repertoireId"/> (1…<see cref="MaxPage"/>; 0 = alle bis
    /// <see cref="MaxLinesSingle"/>). Ohne <paramref name="repertoireId"/> gilt <see cref="OverviewLinesPerRepertoire"/>.</param>
    /// <param name="selection">Nur diese Auswahl durchsuchen; <c>null</c> = alle lesbaren.</param>
    /// <param name="color">Nur Linien dieser Trainingsfarbe (<c>w</c>/<c>b</c>); <c>null</c> = alle.</param>
    internal async Task<PositionLookupResultDto> LookupAsync(int userId, string fen, int? repertoireId, int skip, int take,
        RepertoireSelection? selection, char? color, CancellationToken ct)
    {
        skip = Math.Max(0, skip);
        int perRep = repertoireId == null
            ? OverviewLinesPerRepertoire
            : take <= 0 ? MaxLinesSingle : Math.Min(take, MaxPage);
        if (repertoireId == null) skip = 0;
        var found = await FindAsync(userId, fen, repertoireId, selection, color, ct);
        var (reps, hits) = (found.Searched, found.Hits);
        var result = new PositionLookupResultDto { ReadableRepertoires = reps.Count, PendingRepertoires = reps.Count - found.Fresh.Count };
        if (hits.Count == 0) return result;

        // Je Repertoire: Gesamtzahl + die gewünschte Scheibe (nach Linien-Index). Namen nur für diese Scheibe laden —
        // nicht für Zehntausende Linien, die niemand ansieht.
        var repById = reps.ToDictionary(r => r.Id);
        var groups = hits
            .GroupBy(h => h.RepertoireId)
            .OrderBy(g => repById[g.Key].Name, StringComparer.OrdinalIgnoreCase)
            .Select(g => (Id: g.Key, Count: g.Count(), Slice: g.OrderBy(h => h.GameIndex).Skip(skip).Take(perRep).ToList()))
            .ToList();
        var slice = groups.SelectMany(g => g.Slice).ToList();
        var sliceReps = slice.Select(h => h.RepertoireId).Distinct().ToList();
        var sliceGames = slice.Select(h => h.GameIndex).Distinct().ToList();
        var names = slice.Count == 0
            ? new Dictionary<(int, int), (string Chapter, string LineName)>()
            : (await _db.RepertoireIndexLines.AsNoTracking()
                    .Where(l => sliceReps.Contains(l.RepertoireId) && sliceGames.Contains(l.GameIndex))
                    .Select(l => new { l.RepertoireId, l.GameIndex, l.Chapter, l.LineName })
                    .ToListAsync(ct))
                .ToDictionary(l => (l.RepertoireId, l.GameIndex), l => (l.Chapter, l.LineName));

        foreach (var (id, count, lines) in groups)
        {
            var info = repById[id];
            var rep = new RepertoirePositionMatchDto
            {
                RepertoireId = info.Id,
                RepertoireName = info.Name,
                Kind = info.Kind.ToString(),
                Shared = !info.Owned,
                LineCount = count,
            };
            foreach (var hit in lines)
            {
                var named = names.TryGetValue((hit.RepertoireId, hit.GameIndex), out var name);
                rep.Lines.Add(new RepertoireLineMatchDto
                {
                    Chapter = named ? name.Chapter : string.Empty,
                    LineName = named ? name.LineName : string.Empty,
                    GameIndex = hit.GameIndex,
                    Ply = hit.Ply,
                });
            }
            result.TotalLines += count;
            result.Repertoires.Add(rep);
        }
        return result;
    }

    /// <summary>Durchsuchtes Repertoire samt Angaben für Auswahl und Anzeige.</summary>
    internal sealed record Searched(int Id, string Name, RepertoireKind Kind, string? OpponentJson, RepertoireWriteTarget WriteTarget,
        bool Owned, DateTime UpdatedAt, long Bytes);

    /// <summary>Eine Linie mit der gesuchten Stellung; <c>Ply</c> −1 = nur in einer Variante.</summary>
    internal readonly record struct Hit(int RepertoireId, int GameIndex, int Ply);

    /// <param name="Fresh">Ids mit gültigem Index; die übrigen aus <paramref name="Searched"/> stehen noch aus.</param>
    internal sealed record Found(List<Searched> Searched, HashSet<int> Fresh, List<Hit> Hits);

    /// <summary>Alle Linien mit der Stellung <paramref name="fen"/> in den gewählten Repertoires: die Suche hinter
    /// <c>position-lookup</c> und <c>position-comments</c>.</summary>
    internal async Task<Found> FindAsync(int userId, string fen, int? repertoireId, RepertoireSelection? selection, char? color,
        CancellationToken ct)
    {
        var readable = RepertoireAccess.ReadableBy(_db, userId).AsNoTracking();
        if (repertoireId != null) readable = readable.Where(r => r.Id == repertoireId.Value);
        var reps = await readable
            .Select(r => new Searched(r.Id, r.Name, r.Kind, r.OpponentJson, r.WriteTarget, r.UserId == userId, r.UpdatedAt,
                r.Files.Sum(f => (long?)f.FileSize) ?? 0))
            .ToListAsync(ct);
        if (selection != null) reps = reps.Where(r => selection.Contains(r.Id, r.Owned, r.Name, r.OpponentJson, r.WriteTarget)).ToList();
        if (reps.Count == 0) return new Found(reps, [], []);

        var fresh = await _readiness.FreshAsync(
            reps.Select(r => new RepertoireIndexReadiness.Source(r.Id, r.UpdatedAt, r.Bytes)).ToList(), ct);
        if (fresh.Count == 0) return new Found(reps, fresh, []);

        var hash = RepertoirePositionIndexer.HashKey(NormalizeKey(fen));
        var freshIds = fresh.ToList();
        var hits = await _db.RepertoireIndexPositions.AsNoTracking()
            .Where(p => p.KeyHash == hash && freshIds.Contains(p.RepertoireId))
            .Select(p => new Hit(p.RepertoireId, p.GameIndex, p.Ply))
            .ToListAsync(ct);
        var hidden = await RepertoireAccess.OwnLinesHidden(_db, userId).Where(id => freshIds.Contains(id)).ToListAsync(ct);
        if (hidden.Count > 0 && hits.Any(h => hidden.Contains(h.RepertoireId)))
        {
            var secret = (await _db.RepertoireIndexLines.AsNoTracking().Where(l => l.IsOwn && hidden.Contains(l.RepertoireId))
                .Select(l => new { l.RepertoireId, l.GameIndex }).ToListAsync(ct)).Select(l => (l.RepertoireId, l.GameIndex)).ToHashSet();
            hits = hits.Where(h => !secret.Contains((h.RepertoireId, h.GameIndex))).ToList();
        }
        if (color is { } wanted && hits.Count > 0)
        {
            var ofColor = await LinesOfColorAsync(userId, wanted, hash, freshIds, ct);
            hits = hits.Where(h => ofColor.Contains((h.RepertoireId, h.GameIndex))).ToList();
        }
        return new Found(reps, fresh, hits);
    }

    /// <summary>Die Linien mit der Stellung <paramref name="hash"/>, deren Kapitel für den Nutzer die Farbe hat.</summary>
    private async Task<HashSet<(int RepertoireId, int GameIndex)>> LinesOfColorAsync(int userId, char color, long hash,
        List<int> repertoireIds, CancellationToken ct)
    {
        var filter = await RepertoireColorFilter.LoadAsync(_db, userId, color, ct);
        var withChapter = filter.RepertoiresWithOwnColors;
        var lines = await (
            from p in _db.RepertoireIndexPositions.AsNoTracking()
            where p.KeyHash == hash && repertoireIds.Contains(p.RepertoireId)
            join l in _db.RepertoireIndexLines.AsNoTracking()
                on new { p.RepertoireId, p.GameIndex } equals new { l.RepertoireId, l.GameIndex }
            select new { l.RepertoireId, l.GameIndex, l.Color, Chapter = withChapter.Contains(l.RepertoireId) ? l.Chapter : "" })
            .ToListAsync(ct);
        return lines.Where(l => filter.Matches(l.RepertoireId, l.Chapter, l.Color))
            .Select(l => (l.RepertoireId, l.GameIndex)).ToHashSet();
    }

    // ─── Baummodus ────────────────────────────────────────────────────────
    // Dieselben Treffer wie die Listenansicht, nur andersherum aufgeschnitten: statt „welche Linien
    // enthalten die Stellung?" die Frage „wie geht mein Repertoire ab hier weiter?". Alle Vorkommen
    // (Hauptlinien UND Varianten, auch Zugumstellungen) werden zu EINEM Zugbaum je Repertoire
    // zusammengeführt — Varianten sind hier der halbe Sinn der Sache, deshalb läuft der Baum
    // serverseitig: der Client-Parser (`parsePgnText`) wirft Varianten weg.

    /// <summary>Zugbaum ab <paramref name="fen"/> je Repertoire (zusammengeführt über alle Linien).</summary>
    /// <param name="maxDepth">Maximale Halbzug-Tiefe ab der Stellung (1…<see cref="MaxTreeDepth"/>).</param>
    public async Task<PositionTreeResultDto> TreeAsync(int userId, string fen, int maxDepth, CancellationToken ct)
    {
        maxDepth = Math.Clamp(maxDepth <= 0 ? DefaultTreeDepth : maxDepth, 1, MaxTreeDepth);
        var games = await _lines.GetGamesAsync(userId, ct);
        var target = NormalizeKey(fen);
        var result = new PositionTreeResultDto();
        var budget = new ScanBudget(TreeBudget);
        int nodesLeft = MaxTreeNodesTotal;
        var routes = new TreeRoutes();

        foreach (var repGroup in games
                     .GroupBy(g => g.RepertoireId)
                     .OrderBy(g => g.First().RepertoireName, StringComparer.OrdinalIgnoreCase))
        {
            var builder = new TreeBuilder(Math.Max(MinTreeNodesPerRepertoire, Math.Min(MaxTreeNodes, nodesLeft)));
            int occurrences = 0;
            foreach (var game in repGroup)
            {
                ct.ThrowIfCancellationRequested();
                if (budget.Spent()) break;
                var board = BoardFor(game.StartFen);
                if (board == null) continue;   // unbrauchbare [FEN] → Linie überspringen
                var route = routes.For(game, board);
                // Die Startstellung DIESER Linie kann der Treffer sein (Repertoire-/Varianten-Anfang).
                if (NormalizeKey(board.ToFen()) == target)
                {
                    occurrences++;
                    route?.Found();
                    builder.Collect(game.Moves, 0, builder.Root, maxDepth, game);
                }
                try { occurrences += WalkForTree(board, game.Moves, target, builder, game, maxDepth, budget, route); }
                catch { /* eine kaputte Linie darf den Baum nicht kippen */ }
                if (budget.Exhausted) break;
            }
            if (occurrences == 0)
            {
                if (budget.Exhausted) break;   // die übrigen Repertoires bleiben ungeprüft
                continue;
            }

            nodesLeft -= builder.Nodes;
            var first = repGroup.First();
            result.Repertoires.Add(new RepertoirePositionTreeDto
            {
                RepertoireId = first.RepertoireId,
                RepertoireName = first.RepertoireName,
                Kind = first.Kind,
                Shared = first.Shared,
                Occurrences = occurrences,
                // NUR die Knoten-Obergrenze: der Hinweis je Repertoire sagt „sehr viele Verzweigungen". Ein
                // abgelaufenes Zeitbudget meldet result.Truncated für die ganze Antwort (das Panel zeigt dafür
                // einen eigenen Hinweis) — sonst stünde am angebrochenen Repertoire der falsche Grund.
                Truncated = builder.Truncated,
                Moves = builder.Root.Children.Select(ToDto).ToList(),
            });
            if (budget.Exhausted) break;       // die übrigen Repertoires bleiben ungeprüft
        }
        result.Truncated = budget.Exhausted;
        result.Paths = await routes.ByColorAsync(_db, userId, games, ct);
        return result;
    }

    /// <summary>Sucht in einer Zugliste (rekursiv über Varianten) alle Vorkommen der Zielstellung und
    /// hängt die jeweilige Fortsetzung an den Baum. Rückgabe: Anzahl gefundener Vorkommen. Ist das
    /// <paramref name="budget"/> aufgebraucht, hört er auf (auch mitten in einer riesigen Linie).</summary>
    private static int WalkForTree(ChessBoard board, List<PgnMove> moves, string target,
        TreeBuilder builder, RepGame game, int maxDepth, ScanBudget budget, TreeRoutes.Walk? route)
    {
        int hits = 0;
        int movesMade = 0;
        for (int i = 0; i < moves.Count; i++)
        {
            if (budget.Spent()) break;
            var move = moves[i];
            // Varianten zweigen VOR diesem Zug ab — dort kann die Stellung ebenfalls vorkommen.
            foreach (var variation in move.Variations)
                hits += WalkForTree(board, variation, target, builder, game, maxDepth, budget, route);
            if (budget.Exhausted) break;

            bool ok;
            try { ok = board.Move(move.San); }
            catch { ok = false; }
            if (!ok) break;
            movesMade++;
            route?.Push(move.San);

            if (NormalizeKey(board.ToFen()) == target)
            {
                hits++;
                route?.Found();
                builder.Collect(moves, i + 1, builder.Root, maxDepth, game);
            }
        }
        for (int i = 0; i < movesMade; i++) { board.Cancel(); route?.Pop(); }
        return hits;
    }

    private static PositionTreeNodeDto ToDto(TreeNode node) => new()
    {
        San = node.San,
        Count = node.Count,
        IsEnd = node.IsEnd,
        // Kapitel/Linie nur, wenn ab hier genau EINE Linie durchläuft — sonst wäre „Trainieren" mehrdeutig.
        Chapter = node.MultipleLines ? null : node.Chapter,
        LineName = node.MultipleLines ? null : node.LineName,
        GameIndex = node.MultipleLines ? null : node.GameIndex,
        Children = node.Children.Select(ToDto).ToList(),
    };

    private sealed class TreeNode
    {
        public string San { get; init; } = string.Empty;
        public int Count { get; set; }
        public bool IsEnd { get; set; }
        public List<TreeNode> Children { get; } = new();          // Einfüge-Reihenfolge: Hauptlinie zuerst
        private readonly Dictionary<string, TreeNode> _bySan = new(StringComparer.Ordinal);

        public string Chapter { get; private set; } = string.Empty;
        public string LineName { get; private set; } = string.Empty;
        public int GameIndex { get; private set; } = -1;
        public bool MultipleLines { get; private set; }

        public TreeNode? Find(string san) => _bySan.TryGetValue(san, out var n) ? n : null;

        public TreeNode Add(string san)
        {
            var child = new TreeNode { San = san };
            _bySan[san] = child;
            Children.Add(child);
            return child;
        }

        /// <summary>Merkt sich die Herkunfts-Linie; ab der zweiten verschiedenen wird der Knoten mehrdeutig.</summary>
        public void Note(int gameIndex, string chapter, string lineName)
        {
            if (GameIndex < 0) { GameIndex = gameIndex; Chapter = chapter; LineName = lineName; }
            else if (GameIndex != gameIndex) MultipleLines = true;
        }
    }

    private sealed class TreeBuilder
    {
        public TreeNode Root { get; } = new();
        public bool Truncated { get; private set; }
        private int _nodes;
        private readonly int _limit;
        public TreeBuilder(int limit = MaxTreeNodes) => _limit = limit;
        public int Nodes => _nodes;

        /// <summary>Hängt die Fortsetzung ab <paramref name="startIdx"/> (inkl. der dort abzweigenden
        /// Varianten) unter <paramref name="node"/>. Rein strukturell — die Legalität hat der
        /// Suchlauf bereits geprüft.</summary>
        public void Collect(List<PgnMove> moves, int startIdx, TreeNode node, int depthLeft, RepGame game)
        {
            if (startIdx >= moves.Count) { node.IsEnd = true; return; }   // Linie endet hier
            if (depthLeft <= 0) return;

            var move = moves[startIdx];
            var child = node.Find(move.San);
            if (child == null)
            {
                if (_nodes >= _limit) { Truncated = true; return; }
                _nodes++;
                child = node.Add(move.San);
            }
            child.Count++;
            child.Note(game.GameIndex, game.Chapter, game.LineName);
            Collect(moves, startIdx + 1, child, depthLeft - 1, game);

            // Alternativen an derselben Stelle hängen unter den GLEICHEN Elternknoten (nach der
            // Hauptfortsetzung, damit die Reihenfolge im Baum der PGN-Lesart entspricht).
            foreach (var variation in move.Variations)
                Collect(variation, 0, node, depthLeft, game);
        }
    }
}
