using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Repertoires;
using RookHub.Api.Exceptions;

namespace RookHub.Api.Services.Repertoires;

/// <summary>
/// Seite „Pläne“ eines Repertoires: Kapitelwahl und die Auswertung EINES Kapitels (<see cref="RepertoirePlanAnalysis"/>).
/// Liest die PGN des Repertoires bei jedem Aufruf und rechnet daraus — kein Index, kein Zwischenstand in der Datenbank,
/// also auch kein Neueinlesen, wenn sich die Regeln der Auswertung ändern.
///
/// <para>Gelesen werden nur Hauptlinien ab der Grundstellung. Erklär-Abschnitte (<see cref="RepertoireChapterColors.IsInfo"/>)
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
        return result;
    }

    /// <summary>Auswertung eines Kapitels. Unbekanntes Kapitel → 404.</summary>
    public async Task<PlanChapterDto> ChapterAsync(int userId, int repertoireId, string? chapter, CancellationToken ct)
    {
        var (analysis, name) = await AnalyzeAsync(userId, repertoireId, chapter, ct);
        return analysis.ToDto(name);
    }

    /// <summary>Die Auswertung selbst — für Aufrufer, die gespeicherte Regeln gegen den heutigen Stand prüfen.</summary>
    internal async Task<(RepertoirePlanAnalysis Analysis, string Chapter)> AnalyzeAsync(int userId, int repertoireId, string? chapter,
        CancellationToken ct)
    {
        var name = (chapter ?? "").Trim();
        var (_, games, colors) = await LoadAsync(userId, repertoireId, ct);
        var all = games.Where(g => g.Chapter.Trim() == name).ToList();
        if (all.Count == 0) throw new NotFoundException("Chapter not found.");
        var lines = all.Where(Usable).Select(g => new RepertoirePlanAnalysis.SourceLine(g.GameIndex, g.LineName, g.Moves));
        var analysis = RepertoirePlanAnalysis.Build(lines, ColorOf(colors, name), new ReplayBudget(ct: ct));
        analysis.AddSkipped(all.Count(g => !g.IsInfo && g.Moves.Count > 0 && g.StartFen is not null));
        return (analysis, name);
    }

    private static bool Usable(RepertoireLineSource.RepGame g) => !g.IsInfo && g.Moves.Count > 0 && g.StartFen is null;

    private static char ColorOf(Dictionary<string, char> colors, string chapter) => colors.GetValueOrDefault(chapter, 'w');

    private async Task<(string Name, List<RepertoireLineSource.RepGame> Games, Dictionary<string, char> Colors)> LoadAsync(
        int userId, int repertoireId, CancellationToken ct)
    {
        var rep = await RepertoireAccess.ReadableBy(db, userId).AsNoTracking().Where(r => r.Id == repertoireId)
            .Select(r => new { r.Name, r.Color, Pgns = r.Files.OrderBy(f => f.Id).Select(f => f.PgnContent).ToList() })
            .FirstOrDefaultAsync(ct) ?? throw new NotFoundException("Repertoire not found.");
        var games = RepertoireLineSource.ParseRepertoire(repertoireId, rep.Name, "", false, rep.Pgns);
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
