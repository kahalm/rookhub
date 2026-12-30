using RookHub.Api.DTOs.Repertoires;

namespace RookHub.Api.Services.Repertoires;

/// <summary>Züge vergleichen: die Stellungen vor zwei bis vier eigenen Zügen und die Merkmale, in denen sie sich unterscheiden.</summary>
public sealed partial class RepertoirePlanAnalysis
{
    public const int MinCompare = 2;
    public const int MaxCompare = 4;
    private const int MaxCompareRows = 24;

    /// <param name="moves">Eigene Züge (SAN); einer, der im Kapitel nicht vorkommt, bekommt eine leere Spalte.</param>
    public PlanCompareDto Compare(IReadOnlyList<string> moves)
    {
        var columns = moves.Select(san => NameOf(true, san)).Distinct().Select(san => (San: san, Events: _events.Where(e => e.Ply >= _common && e.San == san).ToList())).ToList();
        // Was der Zug selbst herstellt, ist in seiner Spalte kein Unterschied, sondern der Zug.
        var own = columns.Select(c => c.Events.GroupBy(e => e.Origin)
            .SelectMany(g => OwnFeatures(g.Key, g.ToList())).ToHashSet(StringComparer.Ordinal)).ToList();

        var counts = new Dictionary<string, int[]>(StringComparer.Ordinal);
        for (int i = 0; i < columns.Count; i++)
            foreach (var feature in columns[i].Events.SelectMany(Features))
            {
                // Der letzte Zug des Gegners ist fast in jeder Stellung ein anderer und unterscheidet deshalb nichts.
                if (feature.StartsWith("z:", StringComparison.Ordinal)) continue;
                if (!counts.TryGetValue(feature, out var row)) counts[feature] = row = new int[columns.Count];
                row[i]++;
            }

        var rows = new List<(PlanCompareRowDto Row, double Spread)>();
        foreach (var (feature, row) in counts)
        {
            var shares = Enumerable.Range(0, columns.Count).Where(i => columns[i].Events.Count > 0 && !own[i].Contains(feature))
                .Select(i => row[i] / (double)columns[i].Events.Count).ToList();
            var spread = shares.Count < 2 ? 0 : shares.Max() - shares.Min();
            if (spread < .2 - Eps) continue;
            rows.Add((new PlanCompareRowDto(feature, row.Select((n, i) => own[i].Contains(feature) ? (int?)null : n).ToList(), spread >= .5 - Eps), spread));
        }
        return new PlanCompareDto
        {
            Columns = columns.Select(c => new PlanCompareColumnDto(c.San, c.Events.Count, c.Events.SelectMany(e => e.Lines).Distinct().Count(),
                Spots(c.Events).Shown, BestCondition(c.San, c.Events))).ToList(),
            Rows = rows.OrderByDescending(r => r.Spread).ThenBy(r => Priority(r.Row.Feature, false)).ThenBy(r => r.Row.Feature, StringComparer.Ordinal)
                .Take(MaxCompareRows).Select(r => r.Row).ToList(),
        };
    }

    /// <summary>Die beste <c>where</c>-Regel zu dem Zug — nur wenn er immer der erste derselben Figur ist.</summary>
    private PlanRuleDto? BestCondition(string san, List<Ev> events)
    {
        if (events.Count == 0 || san.Contains('x') || events.Any(e => !e.First || e.Origin != events[0].Origin)) return null;
        var all = FirstMoves(events[0].Origin);
        return Conditions(all, san, OwnFeatures(events[0].Origin, all))
            .Select(c => Where(events[0].Origin, san, [(c.Feature, c.Negated)])).FirstOrDefault(r => r.Level <= 0);
    }
}
