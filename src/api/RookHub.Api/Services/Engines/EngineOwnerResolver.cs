using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Models;

namespace RookHub.Api.Services.Engines;

/// <summary>
/// Wer rechnet einen Auftrag auf Zuruf, wenn der Nutzer selbst keine Maschine stehen hat? Erst die EIGENE
/// Hintergrund-Engine, sonst die Haus-Engine (ein Admin hat seine Hintergrund-Engines freigegeben), sonst niemand
/// (<c>null</c>). Geteilt von der Punktepartie (<see cref="GameAnalysisService"/>) und dem Zugvergleich
/// (<see cref="MoveComparisonService"/>) — beide werfen Arbeit auf fremde Rechenzeit.
/// </summary>
public static class EngineOwnerResolver
{
    /// <summary>Fehlertext an Auftrag und Analyse, wenn die Haus-Engine nicht mehr freigegeben ist (A4-004).</summary>
    public const string HouseEngineWithdrawnError = "Haus-Engine nicht mehr freigegeben";

    public static async Task<int?> ResolveAsync(AppDbContext db, int userId, CancellationToken ct)
    {
        var own = await db.LichessEngineCredentials.AsNoTracking()
            .FirstOrDefaultAsync(c => c.UserId == userId, ct);
        if (own is not null && own.BackgroundEngines.Count > 0) return userId;

        return (await HouseOwnerAsync(db, ct))?.UserId;
    }

    /// <summary>
    /// Die Haus-Engine: Zugangsdaten mit gesetztem Freigabe-Haekchen, mindestens einer Hintergrund-Engine und einem
    /// Admin als Besitzer — bei mehreren die mit der kleinsten UserId. Geteilt von <see cref="ResolveAsync"/> und dem
    /// Meisterpartien-Takt (<c>MasterAnalysisScheduler</c>, A4-011), damit die Regel an EINER Stelle steht.
    /// </summary>
    public static async Task<LichessEngineCredential?> HouseOwnerAsync(AppDbContext db, CancellationToken ct)
    {
        // Haus-Engine: die Freigabe steht an den Zugangsdaten, gelten lassen wir sie aber nur bei
        // einem Admin — verliert jemand die Rechte, soll seine Maschine nicht weiter fuer fremde
        // Partien laufen, ohne dass jemand das Haekchen wegnimmt.
        var house = await db.LichessEngineCredentials.AsNoTracking()
            .Where(c => c.ShareAsHouseEngine && c.BackgroundEngineIds != null && c.User!.IsAdmin)
            .OrderBy(c => c.UserId)
            .ToListAsync(ct);
        return house.FirstOrDefault(c => c.BackgroundEngines.Count > 0);
    }

    /// <summary>
    /// Gilt die Freigabe der Haus-Engine von <paramref name="ownerUserId"/> NOCH? Dieselbe Regel wie in
    /// <see cref="ResolveAsync"/> (Haekchen gesetzt, Admin, mindestens eine Hintergrund-Engine) — aber fuer die Arbeit,
    /// die schon angenommen ist: <see cref="ResolveAsync"/> prueft nur beim Einwurf, danach stand der Besitzer fest am
    /// Auftrag und an der Analyse. Wer das Haekchen wegnahm oder die Admin-Rolle verlor, rechnete trotzdem weiter fuer
    /// fremde Partien (Nachfuettern, Vertiefung, Neustart, Worker — Codereview 2026-09-29, A4-004).
    /// </summary>
    public static async Task<bool> IsHouseEngineSharedAsync(AppDbContext db, int ownerUserId, CancellationToken ct)
    {
        var cred = await db.LichessEngineCredentials.AsNoTracking()
            .Where(c => c.UserId == ownerUserId && c.ShareAsHouseEngine && c.BackgroundEngineIds != null && c.User!.IsAdmin)
            .FirstOrDefaultAsync(ct);
        return cred is not null && cred.BackgroundEngines.Count > 0;
    }

    /// <summary>Eine Haus-Engine, die am Namen erkannt wird (<see cref="HouseByNameAsync"/>): Kennung und Besitzer.</summary>
    public sealed record NamedHouseEngine(string Id, int UserId);

    /// <summary>
    /// Die Haus-Engine mit diesem NAMEN (Lc0 der Zweitanalyse, <c>ClubSecondEngine:EngineName</c>; die Kennung wechselt beim
    /// Neuanmelden). Es zählen nur Registrierungen von Admin-Konten — den Namen wählt jedes Konto für seine Engines frei.
    /// Mehr als eine davon: nicht eindeutig, dann keine (<paramref name="logger"/> bekommt eine Warnung). Die eine Stelle für
    /// alle, die eine Haus-Engine über ihren Namen suchen.
    /// </summary>
    public static async Task<NamedHouseEngine?> HouseByNameAsync(AppDbContext db, string? name, CancellationToken ct, ILogger? logger = null)
    {
        if (string.IsNullOrWhiteSpace(name)) return null;
        var regs = await db.ExternalEngineRegistrations.AsNoTracking()
            .Where(r => r.Name == name && r.User!.IsAdmin).Select(r => new { r.Id, r.UserId }).Take(2).ToListAsync(ct);
        if (regs.Count > 1) logger?.LogWarning("Haus-Engine {Engine}: mehrere Registrierungen von Admin-Konten — keine wird benutzt", name);
        return regs.Count == 1 ? new NamedHouseEngine(regs[0].Id, regs[0].UserId) : null;
    }
}
