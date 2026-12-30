using System.Text.RegularExpressions;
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
public partial class RepertoirePlanRuleService(AppDbContext db, RepertoirePlanService plans)
{
    /// <summary>Obergrenze je Kapitel — mehr Vorschläge liefert die Auswertung nie (vier Arten mal <c>MaxRulesPerKind</c>, mit Reserve).</summary>
    public const int MaxPerChapter = 300;

    public async Task<List<SavedPlanRuleDto>> ListAsync(int userId, int repertoireId, string? chapter, CancellationToken ct, bool variations = false)
    {
        var (analysis, name, _) = await plans.AnalyzeAsync(userId, repertoireId, chapter, variations, ct);
        var rows = await RowsAsync(userId, repertoireId, name, ct);
        return rows.OrderBy(r => r.CreatedAt).ThenBy(r => r.Id).Select(r => ToDto(r, analysis)).ToList();
    }

    public async Task<SavedPlanRuleDto> SaveAsync(int userId, int repertoireId, SavePlanRuleRequest request, CancellationToken ct)
    {
        var key = (request.Key ?? "").Trim();
        // null = nicht genannt, der gespeicherte Wert bleibt; ein leerer Text löscht ihn.
        var text = Clean(request.Text);
        var note = Clean(request.Note);
        if (key.Length is 0 or > RepertoirePlanRule.MaxKey) throw new DomainValidationException("Rule key is missing or too long.");
        if (text?.Length > RepertoirePlanRule.MaxText) throw new DomainValidationException("Rule text is too long.");
        if (note?.Length > RepertoirePlanRule.MaxNote) throw new DomainValidationException("Note is too long.");

        var own = RepertoirePlanRule.IsOwn(key);
        if (own && !OwnKey().IsMatch(key)) throw new DomainValidationException("Unknown rule.");
        if (own && request.Text is not null && text is null) throw new DomainValidationException("A rule of your own needs a text.");
        if (own && request.Dismissed) throw new DomainValidationException("A rule of your own cannot be dismissed.");

        // Prüft zugleich Leserecht und Kapitel (sonst 404).
        var (analysis, name, _) = await plans.AnalyzeAsync(userId, repertoireId, request.Chapter, request.Variations, ct);
        if (name.Length > RepertoirePlanRule.MaxChapter) throw new DomainValidationException("Chapter name is too long.");

        for (var retry = false; ; retry = true)
        {
            var rows = await RowsAsync(userId, repertoireId, name, ct);
            var row = rows.FirstOrDefault(r => r.RuleKey == key)
                ?? (own ? null : rows.FirstOrDefault(r => analysis.CurrentKey(r.RuleKey) == analysis.CurrentKey(key)));
            if (row is null)
            {
                // Nur lesbare Kennungen kommen neu hinein; eine schon gespeicherte bleibt änderbar.
                if (!own && analysis.Evaluate(key) is null) throw new DomainValidationException("Unknown rule.");
                if (own && text is null) throw new DomainValidationException("A rule of your own needs a text.");
                if (rows.Count >= MaxPerChapter) throw new DomainValidationException("Too many saved rules in this chapter.");
                row = new RepertoirePlanRule { UserId = userId, RepertoireId = repertoireId, Chapter = name, RuleKey = key };
                db.RepertoirePlanRules.Add(row);
            }
            if (own && request.Positions is not null) row.Positions = Attach(row, request.Positions, analysis);
            row.Dismissed = request.Dismissed;
            if (request.Text is not null) row.Text = text;
            if (request.Note is not null) row.Note = note;
            row.UpdatedAt = DateTime.UtcNow;
            // Zwei Geräte legen dieselbe Regel zugleich an: der Unterlegene ändert im zweiten Durchgang die Zeile des anderen.
            if (retry) await db.SaveChangesAsync(ct);
            else if (!await db.SaveIgnoringUniqueRaceAsync(ct: ct)) continue;
            return ToDto(row, analysis);
        }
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

    [GeneratedRegex(@"^x\|[A-Za-z0-9-]{1,40}$")]
    private static partial Regex OwnKey();

    /// <summary>Belege einer eigenen Regel: nur Stellungen, die im Kapitel vorkommen oder schon angehängt waren (die Linie kann
    /// inzwischen anders laufen).</summary>
    private static string? Attach(RepertoirePlanRule row, List<string> wanted, RepertoirePlanAnalysis analysis)
    {
        var positions = wanted.Select(p => (p ?? "").Trim()).Where(p => p.Length > 0).Distinct(StringComparer.Ordinal).ToList();
        if (positions.Count > RepertoirePlanRule.MaxPositions) throw new DomainValidationException("Too many boards attached.");
        var before = row.PositionList();
        if (positions.Any(p => !before.Contains(p) && !analysis.Occurs(p))) throw new DomainValidationException("Board is not part of this chapter.");
        return positions.Count == 0 ? null : string.Join('\n', positions);
    }

    private static string? Clean(string? value) => string.IsNullOrWhiteSpace(value) ? null : value.Trim();

    private static SavedPlanRuleDto ToDto(RepertoirePlanRule row, RepertoirePlanAnalysis analysis) => new()
    {
        Id = row.Id,
        Key = RepertoirePlanRule.IsOwn(row.RuleKey) ? row.RuleKey : analysis.CurrentKey(row.RuleKey),
        Dismissed = row.Dismissed,
        Text = row.Text,
        Note = row.Note,
        UpdatedAt = row.UpdatedAt,
        Positions = row.PositionList(),
        Rule = RepertoirePlanRule.IsOwn(row.RuleKey) ? analysis.Own(row.RuleKey, row.PositionList()) : analysis.Evaluate(row.RuleKey),
    };
}
