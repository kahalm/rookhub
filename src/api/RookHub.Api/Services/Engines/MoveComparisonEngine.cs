using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Services.EngineBroker;

namespace RookHub.Api.Services.Engines;

/// <summary>
/// Auf welcher Engine rechnen die Aufträge eines Zugvergleichs (1.145.0, Wunsch 2026-12-12: „mach zugvergleich immer auf
/// rookhub groß (nicht hintergrund)")? Auf der GROSSEN Vordergrund-Engine des Hauses (<see cref="DefaultEngineName"/>, 16 Threads),
/// als normaler Auftrag (<c>Background = false</c>, Stufe <see cref="Models.JobPriority.Interactive"/>) — nicht mehr auf den
/// 2-Thread-Hintergrund-Engines, wo ein Vergleich mit Tiefe 30 neben Partie-Analysen und Meisterpartien anstand.
///
/// <list type="bullet">
/// <item><b>Welche</b>: die direkt angemeldete Engine mit genau diesem Namen (<c>MoveComparison:EngineName</c>, leer = aus) —
/// bevorzugt die des Engine-Besitzers des Vergleichs, sonst die der Haus-Engine (<see cref="EngineOwnerResolver.HouseOwnerAsync"/>),
/// deren Freigabe gelten muss. Über den Namen wie bei Lc0 (<c>ClubSecondEngineScheduler</c>): meldet sich der Provider
/// neu an, bekommt er eine neue Kennung, der Name bleibt.</item>
/// <item><b>Ist sie gerade aus</b> (Provider seit <see cref="EngineAvailability.OfflineAfter"/> still oder per Zeitplan zu),
/// liefert das <c>null</c> und der Vergleich nimmt wie bisher die Hintergrund-Engines — sonst stünde er bis zur Rückkehr der
/// Maschine. Was schon auf ihr wartet, bleibt dort (sie steht in keiner Hintergrund-Liste, also verschieben weder
/// Umverteilung noch Reihum-Wechsel etwas) und läuft, sobald sie wieder pollt.</item>
/// <item><b>Live-Analyse</b> hat auf ihr weiter Vorrang: der Worker startet keinen Auftrag, solange sie live rechnet.</item>
/// <item><b>Seit 1.148.0 nur, wenn jemand wartet</b> (<see cref="WantsForeground"/>): selbst angelegte Vergleiche und solche, auf die
/// eine Zusammenfassung wartet. Ist die Maschine live belegt oder hat sie schon <see cref="DefaultMaxQueued"/> offene Aufträge
/// (<see cref="Crowded"/>), nehmen auch sie die Hintergrund-Engines.</item>
/// </list>
/// </summary>
public static class MoveComparisonEngine
{
    public const string ConfigKey = "MoveComparison:EngineName";
    public const string DefaultEngineName = "RookHub Gross";

    public sealed record Target(string EngineId, int OwnerUserId);

    public const string MaxQueuedKey = "MoveComparison:GrossMaxQueued";
    public const int DefaultMaxQueued = 24;

    /// <summary>Gehört ein Vergleich auf „RookHub Gross" (1.148.0)? Selbst angelegt (keine Partie-Analyse, jemand sitzt davor) oder
    /// eine Zusammenfassung wartet darauf. Nachträge und Massenläufe der Vereinspartien bleiben im Hintergrund.</summary>
    public static bool WantsForeground(bool fromGameAnalysis, bool summaryWanted) => !fromGameAnalysis || summaryWanted;

    /// <summary>Hat „RookHub Gross" schon mehr offene Aufträge als erlaubt?</summary>
    public static bool Crowded(int openJobs, int maxQueued) => openJobs >= maxQueued;

    public static int MaxQueuedFrom(IConfiguration? config)
        => Math.Clamp(config?.GetValue<int?>(MaxQueuedKey) ?? DefaultMaxQueued, 1, 1000);

    public static string? NameFrom(IConfiguration? config)
    {
        var name = config is null ? DefaultEngineName : config[ConfigKey] ?? DefaultEngineName;
        return string.IsNullOrWhiteSpace(name) ? null : name.Trim();
    }

    /// <param name="engineOwnerUserId">Bisheriger Engine-Besitzer des Vergleichs (eigene Maschine oder Haus).</param>
    public static async Task<Target?> ResolveAsync(AppDbContext db, string? name, int engineOwnerUserId, DateTimeOffset nowUtc,
        CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(name)) return null;
        var regs = await db.ExternalEngineRegistrations.AsNoTracking()
            .Where(r => r.Name == name).Select(r => new { r.Id, r.UserId }).ToListAsync(ct);
        if (regs.Count == 0) return null;

        var own = regs.Where(r => r.UserId == engineOwnerUserId).ToList();
        var pick = own.Count == 1 ? own[0] : null;
        if (pick is null && own.Count == 0 && await EngineOwnerResolver.HouseOwnerAsync(db, ct) is { } house)
        {
            var housed = regs.Where(r => r.UserId == house.UserId).ToList();
            if (housed.Count == 1) pick = housed[0];
        }
        if (pick is null) return null;

        var usable = await EngineAvailability.UsableAsync(db, pick.UserId, [pick.Id], batch: false, quiet: null, nowUtc, ct);
        return usable.Count == 0 ? null : new Target(pick.Id, pick.UserId);
    }
}
