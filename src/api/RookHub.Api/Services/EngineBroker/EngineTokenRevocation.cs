using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Models;

namespace RookHub.Api.Services.EngineBroker;

/// <summary>
/// Der ausdrückliche Widerruf eines Engine-Tokens (Profil, Browser-Erweiterung): Engines, die damit angemeldet sind, bekommen
/// keine Arbeit mehr, bis sich ihr Provider mit einem gültigen Token neu anmeldet; die Registrierung bleibt stehen.
///
/// <para><b>Nur der Widerruf zählt.</b> Token-Zeilen verschwinden auch aus anderen Gründen (Passwort geändert oder zurückgesetzt,
/// Gastkonto übernommen) oder laufen ab — dort laufen die Engines weiter, und ob es den Token noch gibt, prüft deshalb niemand.
/// Der Widerruf wird stattdessen an der Registrierung vermerkt: ihr Selector wird stillgelegt
/// (<see cref="ProviderSecrets.Revoked"/>). Das übersteht einen Neustart, und die Prüfung je Poll bleibt eine Suche im
/// Speicher (<see cref="EngineSelectorDirectory"/>). Eine Neuanmeldung schreibt den Selector neu — die Engine arbeitet sofort
/// wieder.</para>
/// </summary>
public sealed class EngineTokenRevocation(EngineSelectorDirectory directory, EngineHub hub, ILogger<EngineTokenRevocation> logger)
{
    /// <summary>Eine stillgelegte Registrierung und der Selector, den sie bis dahin hatte.</summary>
    public sealed record Entry(string EngineId, string Selector);

    /// <summary>
    /// Die Registrierungen dieses Tokens stilllegen; der Aufrufer speichert (zusammen mit dem Löschen des Tokens). Maßgeblich ist
    /// der Token, mit dem der Provider zuletzt abgefragt hat, sonst der gespeicherte
    /// (<see cref="ExternalEngineRegistration.ApiTokenId"/>). Teilen sich mehrere Registrierungen des Kontos ein Secret, sagt eine
    /// Abfrage nicht, von welcher sie kommt — dann zählt nur der gespeicherte. Ist keiner bekannt, bleibt die Engine unangetastet.
    /// </summary>
    public async Task<IReadOnlyList<Entry>> MarkAsync(AppDbContext db, int userId, int tokenId, CancellationToken ct = default)
    {
        var entries = new List<Entry>();
        var regs = await db.ExternalEngineRegistrations.Where(r => r.UserId == userId).ToListAsync(ct);
        var shared = SharedSelectors(regs);
        foreach (var reg in regs)
        {
            if (ProviderSecrets.IsRevoked(reg.ProviderSelector)) continue;
            var current = !shared.Contains((userId, reg.ProviderSelector)) && directory.TokenOf(reg.ProviderSelector) is { } seen && seen.UserId == userId
                ? seen.TokenId : reg.ApiTokenId;
            if (current != tokenId) continue;
            entries.Add(new Entry(reg.Id, reg.ProviderSelector));
            reg.ProviderSelector = ProviderSecrets.Revoked(reg.ProviderSelector);
            reg.UpdatedAt = DateTime.UtcNow;
        }
        return entries;
    }

    /// <summary>Selectors, die mehr als eine dieser Registrierungen desselben Kontos trägt (dasselbe feste Secret).</summary>
    internal static HashSet<(int UserId, string Selector)> SharedSelectors(IEnumerable<ExternalEngineRegistration> regs) =>
        regs.GroupBy(r => (r.UserId, r.ProviderSelector)).Where(g => g.Skip(1).Any()).Select(g => g.Key).ToHashSet();

    /// <summary>Nach dem Speichern: Polls bekommen die Absage, wartende und laufende Aufträge gehen zurück.</summary>
    public async Task ApplyAsync(AppDbContext db, int tokenId, IReadOnlyList<Entry> entries, CancellationToken ct = default)
    {
        directory.ForgetToken(tokenId);
        if (entries.Count == 0) return;
        // Ein festes PROVIDER_SECRET kann zu mehreren Registrierungen gehören — dann bleibt der Selector für die übrigen gültig.
        var selectors = entries.Select(e => e.Selector).Distinct(StringComparer.Ordinal).ToList();
        var shared = await db.ExternalEngineRegistrations.AsNoTracking().Where(r => selectors.Contains(r.ProviderSelector))
            .Select(r => r.ProviderSelector).ToListAsync(ct);
        directory.Revoke(selectors.Except(shared, StringComparer.Ordinal).ToList());
        var dropped = hub.DropEngines(entries.Select(e => e.EngineId).ToHashSet(StringComparer.Ordinal));
        foreach (var e in entries)
            logger.LogInformation("EngineBroker: Engine-Token widerrufen, Engine stillgelegt engine={EngineId}", e.EngineId);
        if (dropped > 0) logger.LogInformation("EngineBroker: {Count} Auftraege nach Token-Widerruf zurueckgegeben", dropped);
    }
}
