using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Models;

namespace RookHub.Api.Services.Engines;

/// <summary>Ein abgeholter Fable-Auftrag für den Watcher (<c>POST /api/admin/club-mistake-explanations/claim</c>).</summary>
/// <param name="Model">Modell wie für den Weg über den Schlüssel (<c>ClubMistakeComparisons:AnthropicModel</c>).</param>
/// <param name="Effort">Aufwand (<c>:AnthropicEffort</c>, Vorgabe low).</param>
/// <param name="Schema">JSON-Schema der Antwort: <c>{ "explanation": "…" }</c>.</param>
public sealed record ClubFableJobDto(int Id, int ComparisonId, int Attempt, string Model, string Effort, string SystemPrompt,
    string UserPrompt, JsonNode Schema, int MaxTokens, DateTime LeaseUntil);

/// <summary>
/// Die Warteschlange der Fable-Begründungen von außen (1.052.0, <see cref="ClubFableExplanations.External"/>): der Watcher holt
/// offene Aufträge mit Ausleihe ab, liefert die Antwort oder meldet einen Fehlschlag. Geprüft wird die Antwort erst im nächsten
/// Takt der Pumpe (<see cref="ClubFableExplanations.ExternalAsync"/>) — hier nur, dass überhaupt ein Text da ist.
/// </summary>
public sealed class ClubFableQueue(AppDbContext db, ClubFableExplanations fable)
{
    public const int MaxClaim = 20;
    // Zwei gleichzeitige Abholungen dürfen nie denselben Auftrag greifen (InMemory-Tests kennen kein ExecuteUpdate).
    private static readonly SemaphoreSlim ClaimGate = new(1, 1);

    /// <summary>Bis zu <paramref name="limit"/> offene Aufträge abholen (älteste zuerst): wartend, oder abgeholt mit verstrichener
    /// Ausleihe; nur in der Frist und nur, solange ihr Vergleich noch „wird erklärt“ ist.</summary>
    public async Task<List<ClubFableJobDto>> ClaimAsync(int limit, CancellationToken ct = default)
    {
        limit = Math.Clamp(limit, 1, MaxClaim);
        await ClaimGate.WaitAsync(ct);
        try
        {
            var now = fable.UtcNow;
            var cutoff = now - fable.ExternalTimeout;
            var rows = await db.ClubFableRequests
                .Where(r => (r.Status == ClubFableRequestStatus.Pending
                        || (r.Status == ClubFableRequestStatus.Claimed && r.LeaseUntil < now))
                    && r.CreatedAt > cutoff
                    && db.MoveComparisons.Any(c => c.Id == r.MoveComparisonId && c.Status == MoveComparisonStatus.Explaining))
                .OrderBy(r => r.Id).Take(limit).ToListAsync(ct);
            var lease = now + fable.ExternalLease;
            foreach (var r in rows)
            {
                r.Status = ClubFableRequestStatus.Claimed;
                r.ClaimedAt = now;
                r.LeaseUntil = lease;
                r.Claims++;
            }
            await db.SaveChangesAsync(ct);
            return rows.Select(r => new ClubFableJobDto(r.Id, r.MoveComparisonId, r.Attempt, fable.Model, fable.Effort,
                ClubFableExplanations.SystemPrompt, r.UserPrompt, ClubFableExplanations.Schema.DeepClone(), fable.MaxTokens, lease)).ToList();
        }
        finally { ClaimGate.Release(); }
    }

    /// <summary>Antwort abliefern. → <c>null</c> = angenommen; <c>notFound</c>, <c>notPending</c> (schon geliefert, abgelaufen,
    /// gescheitert), <c>invalidExplanation</c> (leer oder länger als <see cref="ClubFableExplanations.MaxTextLength"/>).</summary>
    public async Task<string?> AnswerAsync(int id, string? explanation, CancellationToken ct = default)
    {
        var r = await db.ClubFableRequests.FirstOrDefaultAsync(x => x.Id == id, ct);
        if (r is null) return "notFound";
        if (r.Status is not (ClubFableRequestStatus.Pending or ClubFableRequestStatus.Claimed)) return "notPending";
        var text = explanation?.Trim();
        if (string.IsNullOrEmpty(text) || text.Length > ClubFableExplanations.MaxTextLength) return "invalidExplanation";
        r.Status = ClubFableRequestStatus.Answered;
        r.Answer = text;
        r.AnsweredAt = fable.UtcNow;
        await db.SaveChangesAsync(ct);
        return null;
    }

    /// <summary>Fehlschlag melden — die Begründung schreibt dann das lokale Modell. → <c>null</c>, <c>notFound</c>, <c>notPending</c>.</summary>
    public async Task<string?> FailAsync(int id, string? reason, CancellationToken ct = default)
    {
        var r = await db.ClubFableRequests.FirstOrDefaultAsync(x => x.Id == id, ct);
        if (r is null) return "notFound";
        if (r.Status is not (ClubFableRequestStatus.Pending or ClubFableRequestStatus.Claimed)) return "notPending";
        r.Apply(ClubFableRequestStatus.Failed, "watcher: " + (string.IsNullOrWhiteSpace(reason) ? "failed" : reason.Trim()));
        await db.SaveChangesAsync(ct);
        return null;
    }
}
