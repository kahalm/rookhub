using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Repertoires;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;

namespace RookHub.Api.Services.Repertoires;

/// <summary>
/// Festgehaltene Merkregeln der Seite „Pläne“ (<see cref="RepertoirePlanRule"/>): übernehmen, umformulieren, Notiz,
/// verwerfen, wieder lösen — je Konto, Repertoire und Kapitel. Jede Antwort trägt die Zahlen von heute: die Regel wird
/// gegen die PGN des Kapitels neu ausgezählt, in der Datenbank steht nur ihre Kennung.
/// </summary>
public class RepertoirePlanRuleService(AppDbContext db, RepertoirePlanService plans)
{
    /// <summary>Obergrenze je Kapitel — mehr Vorschläge liefert die Auswertung nie (vier Arten mal <c>MaxRulesPerKind</c>, mit Reserve).</summary>
    public const int MaxPerChapter = 300;

    public async Task<List<SavedPlanRuleDto>> ListAsync(int userId, int repertoireId, string? chapter, CancellationToken ct)
    {
        var (analysis, name) = await plans.AnalyzeAsync(userId, repertoireId, chapter, ct);
        var rows = await RowsAsync(userId, repertoireId, name, ct);
        return rows.OrderBy(r => r.CreatedAt).ThenBy(r => r.Id).Select(r => ToDto(r, analysis)).ToList();
    }

    public async Task<SavedPlanRuleDto> SaveAsync(int userId, int repertoireId, SavePlanRuleRequest request, CancellationToken ct)
    {
        var key = (request.Key ?? "").Trim();
        var text = Clean(request.Text);
        var note = Clean(request.Note);
        if (key.Length is 0 or > RepertoirePlanRule.MaxKey) throw new DomainValidationException("Rule key is missing or too long.");
        if (text?.Length > RepertoirePlanRule.MaxText) throw new DomainValidationException("Rule text is too long.");
        if (note?.Length > RepertoirePlanRule.MaxNote) throw new DomainValidationException("Note is too long.");

        // Prüft zugleich Leserecht und Kapitel (sonst 404).
        var (analysis, name) = await plans.AnalyzeAsync(userId, repertoireId, request.Chapter, ct);
        if (name.Length > RepertoirePlanRule.MaxChapter) throw new DomainValidationException("Chapter name is too long.");

        var rows = await RowsAsync(userId, repertoireId, name, ct);
        var row = rows.FirstOrDefault(r => r.RuleKey == key);
        if (row is null)
        {
            // Nur lesbare Kennungen kommen neu hinein; eine schon gespeicherte bleibt änderbar.
            if (analysis.Evaluate(key) is null) throw new DomainValidationException("Unknown rule.");
            if (rows.Count >= MaxPerChapter) throw new DomainValidationException("Too many saved rules in this chapter.");
            row = new RepertoirePlanRule { UserId = userId, RepertoireId = repertoireId, Chapter = name, RuleKey = key };
            db.RepertoirePlanRules.Add(row);
        }
        row.Dismissed = request.Dismissed;
        row.Text = text;
        row.Note = note;
        row.UpdatedAt = DateTime.UtcNow;
        await db.SaveChangesAsync(ct);
        return ToDto(row, analysis);
    }

    /// <summary>Löst eine eigene festgehaltene Regel. Fremde oder unbekannte Id → 404.</summary>
    public async Task DeleteAsync(int userId, int repertoireId, int ruleId, CancellationToken ct)
    {
        var row = await db.RepertoirePlanRules
            .FirstOrDefaultAsync(r => r.Id == ruleId && r.UserId == userId && r.RepertoireId == repertoireId, ct)
            ?? throw new NotFoundException("Saved rule not found.");
        db.RepertoirePlanRules.Remove(row);
        await db.SaveChangesAsync(ct);
    }

    /// <summary>Zeilen des Kapitels. Der Kapitelname wird hier verglichen, nicht in der Abfrage: genau wie gespeichert
    /// (Groß-/Kleinschreibung), unabhängig von der Sortierung der Datenbank.</summary>
    private async Task<List<RepertoirePlanRule>> RowsAsync(int userId, int repertoireId, string chapter, CancellationToken ct)
    {
        var rows = await db.RepertoirePlanRules.Where(r => r.UserId == userId && r.RepertoireId == repertoireId).ToListAsync(ct);
        return rows.Where(r => string.Equals(r.Chapter, chapter, StringComparison.Ordinal)).ToList();
    }

    private static string? Clean(string? value) => string.IsNullOrWhiteSpace(value) ? null : value.Trim();

    private static SavedPlanRuleDto ToDto(RepertoirePlanRule row, RepertoirePlanAnalysis analysis) => new()
    {
        Id = row.Id,
        Key = row.RuleKey,
        Dismissed = row.Dismissed,
        Text = row.Text,
        Note = row.Note,
        UpdatedAt = row.UpdatedAt,
        Rule = analysis.Evaluate(row.RuleKey),
    };
}
