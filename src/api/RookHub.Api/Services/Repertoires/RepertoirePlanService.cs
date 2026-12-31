using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Repertoires;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;

namespace RookHub.Api.Services.Repertoires;

/// <summary>
/// Seite „Pläne“ eines Repertoires: Kapitelwahl und die Auswertung EINES Kapitels (<see cref="RepertoirePlanAnalysis"/>).
/// Liest die PGN des Repertoires bei jedem Aufruf und rechnet daraus — kein Index, kein Zwischenstand in der Datenbank,
/// also auch kein Neueinlesen, wenn sich die Regeln der Auswertung ändern.
///
/// <para>Gelesen werden Hauptlinien ab der Grundstellung, auf Wunsch auch die Nebenvarianten (je eine eigene Linie). Erklär-Abschnitte (<see cref="RepertoireChapterColors.IsInfo"/>)
/// und Linien mit eigener Startstellung (<c>[FEN]</c>) bleiben draußen: dort hat keine Figur ein Ausgangsfeld, an dem man sie
/// über die Linien hinweg wiedererkennt.</para>
/// </summary>
public class RepertoirePlanService(AppDbContext db)
{
    /// <summary>Kapitel des Repertoires in der Reihenfolge der PGN, mit der Zahl der auswertbaren Linien.</summary>
    public async Task<PlanChaptersDto> ChaptersAsync(int userId, int repertoireId, CancellationToken ct)
    {
        var (name, games, colors) = await LoadAsync(userId, repertoireId, ct);
        var result = new PlanChaptersDto { RepertoireName = name };
        foreach (var chapter in games.Where(Usable).GroupBy(g => g.Chapter.Trim()))
            result.Chapters.Add(new PlanChapterInfoDto(chapter.Key, chapter.Count(), ColorOf(colors, chapter.Key).ToString()));
        result.Orphans = await OrphansAsync(userId, repertoireId, result.Chapters, ct);
        return result;
    }

    /// <summary>Kapitelnamen mit festgehaltenen Merkregeln, die nicht in der Kapitelwahl stehen: umbenannt oder entfernt. Die PGN sagt nicht,
    /// wie ein Kapitel früher hieß, das Zuordnen bleibt deshalb beim Nutzer.</summary>
    internal async Task<List<PlanOrphanDto>> OrphansAsync(int userId, int repertoireId, IEnumerable<PlanChapterInfoDto> chapters, CancellationToken ct)
    {
        var names = chapters.Select(c => c.Name).ToHashSet(StringComparer.Ordinal);
        var saved = await db.RepertoirePlanRules.AsNoTracking().Where(r => r.UserId == userId && r.RepertoireId == repertoireId)
            .Select(r => r.Chapter).ToListAsync(ct);
        return saved.Where(c => !names.Contains(c)).GroupBy(c => c, StringComparer.Ordinal)
            .OrderBy(g => g.Key, StringComparer.Ordinal).Select(g => new PlanOrphanDto(g.Key, g.Count())).ToList();
    }

    /// <summary>Auswertung eines Kapitels. Unbekanntes Kapitel → 404.</summary>
    public async Task<PlanChapterDto> ChapterAsync(int userId, int repertoireId, string? chapter, CancellationToken ct, bool variations = false)
    {
        var (analysis, name, hasVariations) = await AnalyzeAsync(userId, repertoireId, chapter, variations, ct);
        var dto = analysis.ToDto(name);
        dto.HasVariations = hasVariations;
        return dto;
    }

    /// <summary>Zwei bis vier eigene Züge des Kapitels gegenübergestellt.</summary>
    public async Task<PlanCompareDto> CompareAsync(int userId, int repertoireId, string? chapter, IEnumerable<string>? moves,
        CancellationToken ct, bool variations = false)
    {
        var sans = (moves ?? []).Select(m => (m ?? "").Trim()).Where(m => m.Length > 0).Distinct(StringComparer.Ordinal).ToList();
        if (sans.Count is < RepertoirePlanAnalysis.MinCompare or > RepertoirePlanAnalysis.MaxCompare)
            throw new DomainValidationException("Choose two to four different moves.");
        return (await AnalyzeAsync(userId, repertoireId, chapter, variations, ct)).Analysis.Compare(sans);
    }

    /// <summary>Eine Regel zu ihrer Kennung, mit den Zahlen von heute — für zusammengestellte Begründungen, die nicht unter den Vorschlägen stehen.</summary>
    public async Task<PlanRuleDto> RuleAsync(int userId, int repertoireId, string? chapter, string? key, CancellationToken ct, bool variations = false)
    {
        if (string.IsNullOrWhiteSpace(key) || key.Length > RepertoirePlanRule.MaxKey) throw new DomainValidationException("Rule key is missing or too long.");
        var (analysis, _, _) = await AnalyzeAsync(userId, repertoireId, chapter, variations, ct);
        return analysis.Evaluate(key.Trim()) ?? throw new DomainValidationException("Unknown rule.");
    }

    /// <summary>Die Auswertung selbst — für Aufrufer, die gespeicherte Regeln gegen den heutigen Stand prüfen.</summary>
    internal async Task<(RepertoirePlanAnalysis Analysis, string Chapter, bool HasVariations)> AnalyzeAsync(int userId, int repertoireId,
        string? chapter, bool variations, CancellationToken ct)
    {
        var name = (chapter ?? "").Trim();
        var (_, games, colors) = await LoadAsync(userId, repertoireId, ct);
        var all = games.Where(g => g.Chapter.Trim() == name).ToList();
        if (all.Count == 0) throw new NotFoundException("Chapter not found.");
        // Nummer vor dem Filter: Die Linienliste zählt auch Erklär-Abschnitte und Linien mit eigener Startstellung.
        var lines = all.Select((g, i) => (Game: g, Number: i + 1)).Where(x => Usable(x.Game))
            .Select(x => new RepertoirePlanAnalysis.SourceLine(x.Game.GameIndex, x.Game.LineName, x.Game.Moves, Number: x.Number)).ToList();
        var hasVariations = lines.Any(l => RepertoirePlanAnalysis.HasVariations(l.Moves));
        if (variations) lines = lines.SelectMany(RepertoirePlanAnalysis.WithVariations).Take(RepertoirePlanAnalysis.MaxLines + 1).ToList();
        var analysis = RepertoirePlanAnalysis.Build(lines, ColorOf(colors, name), new ReplayBudget(ct: ct));
        analysis.AddSkipped(all.Count(g => !g.IsInfo && g.Moves.Count > 0 && !FromStart(g)));
        return (analysis, name, hasVariations);
    }

    private static bool Usable(RepertoireLineSource.RepGame g) => !g.IsInfo && g.Moves.Count > 0 && FromStart(g);

    /// <summary>Kurs-Exporte nennen die Grundstellung in jeder Linie ausdrücklich als <c>[FEN]</c> — das ist keine eigene Startstellung.</summary>
    private static bool FromStart(RepertoireLineSource.RepGame g) =>
        g.StartFen is null || (PgnParser.IsStartPosition(g.StartFen) && FenFields.WhiteToMove(g.StartFen));

    private static char ColorOf(Dictionary<string, char> colors, string chapter) => colors.GetValueOrDefault(chapter, 'w');

    private async Task<(string Name, List<RepertoireLineSource.RepGame> Games, Dictionary<string, char> Colors)> LoadAsync(
        int userId, int repertoireId, CancellationToken ct)
    {
        var rep = await RepertoireAccess.ReadableBy(db, userId).AsNoTracking().Where(r => r.Id == repertoireId)
            .Select(r => new { r.Name, r.Color }).FirstOrDefaultAsync(ct) ?? throw new NotFoundException("Repertoire not found.");
        // Auswahl und Reihenfolge wie in RepertoireLineSource: private Ergänzungen sieht nur der Besitzer, die eigene Datei kommt zuletzt.
        // Eigene Abfrage: als Unterabfrage mit Bedingung auf das Repertoire würde daraus OUTER APPLY, das MariaDB nicht kennt.
        var pgns = await db.RepertoireFiles.AsNoTracking()
            .Where(f => f.RepertoireId == repertoireId && (!f.IsOwnLines || f.Repertoire.UserId == userId || !f.Repertoire.OwnLinesPrivate))
            .OrderBy(f => f.IsOwnLines).ThenBy(f => f.Id).Select(f => f.PgnContent).ToListAsync(ct);
        var games = RepertoireLineSource.ParseRepertoire(repertoireId, rep.Name, "", false, pgns);
        var own = (await RepertoireChapterColors.OwnAsync(db, userId, ct)).GetValueOrDefault(repertoireId)
            ?? new Dictionary<string, char>(StringComparer.Ordinal);
        // Dieselbe Farbe wie im Trainer: eigene Festlegung je Kapitel, sonst die des Repertoires, sonst die erkannte.
        var colors = RepertoireChapterColors.Of(
            games.Where(g => !g.IsInfo && g.Moves.Count > 0)
                .Select(g => new ParsedSection(g.LineName, g.Chapter, g.StartFen, g.Moves, ChessableColor: g.ChessableColor)),
            own, RepertoireChapterColors.Parse(rep.Color));
        return (rep.Name, games, colors);
    }
}
