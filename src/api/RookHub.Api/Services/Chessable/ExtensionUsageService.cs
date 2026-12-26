using System.Collections.Concurrent;
using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Chessable;
using RookHub.Api.Models;
using RookHub.Api.Services.Accounts;

namespace RookHub.Api.Services.Chessable;

/// <summary>Meilensteine des RepCheck-Nutzungstrichters (1.180.0).</summary>
public enum ExtensionMilestoneKind
{
    Marked,
    AnalyzeAttempt,
    Analyze,
    CourseImport,
    SavedGame,
    Training,
}

/// <summary>
/// Nutzungstrichter der RepCheck-Erweiterung (1.180.0, Wunsch 20.12.2026): schreibt Meilensteine je Konto/Gast
/// (<see cref="ExtensionMilestone"/>), Aktivitätstage (<see cref="ExtensionActivityDay"/>, nur Datum), die anonyme
/// Installations-Kennung (<see cref="ExtensionInstall"/>) und die Rückmeldung der Abschiedsseite
/// (<see cref="ExtensionUninstallFeedback"/>, ohne IP). Alles statisch über einen übergebenen Kontext, damit
/// <c>ApiTokenService</c>/<c>GuestAccountService</c> keine neue Abhängigkeit bekommen.
/// </summary>
public static partial class ExtensionUsage
{
    /// <summary>Feste Gründe der Abschiedsseite (Vertrag mit dem Frontend <c>/repcheck/bye</c>).</summary>
    public static readonly IReadOnlyList<string> Reasons =
        ["too_complicated", "no_repertoire", "missing_feature", "bug", "not_needed", "other"];

    public const int MaxFeedbackText = 500;

    /// <summary>Wie lange eine Rückmeldung derselben Installation noch ergänzt wird (Besuch → Absenden), statt neu anzulegen.</summary>
    public static readonly TimeSpan FeedbackMergeWindow = TimeSpan.FromDays(1);

    [GeneratedRegex(@"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")]
    private static partial Regex UuidPattern();

    [GeneratedRegex(@"^[0-9][0-9.]{0,19}$")]
    private static partial Regex VersionPattern();

    [GeneratedRegex(@"^[a-z]{2}(-[a-z]{2})?$")]
    private static partial Regex LangPattern();

    /// <summary>Gespeicherter Tag je Konto im Prozess — ein Extension-Aufruf schreibt so höchstens einmal je Tag.</summary>
    private static readonly ConcurrentDictionary<int, DateOnly> LastDay = new();

    internal static void ResetDayCache() => LastDay.Clear();

    public static string? NormalizeInstallId(string? raw)
    {
        var s = (raw ?? string.Empty).Trim();
        return UuidPattern().IsMatch(s) ? s.ToLowerInvariant() : null;
    }

    public static string? NormalizeVersion(string? raw)
    {
        var s = (raw ?? string.Empty).Trim();
        return VersionPattern().IsMatch(s) ? s : null;
    }

    public static string? NormalizeLang(string? raw)
    {
        var s = (raw ?? string.Empty).Trim().ToLowerInvariant();
        return LangPattern().IsMatch(s) ? s : null;
    }

    /// <summary>chrome/firefox/edge/other aus einem Wort oder einem Token-Namen („RepCheck (Firefox)“); null ohne Angabe.</summary>
    public static string? NormalizeBrowser(string? raw)
    {
        var s = (raw ?? string.Empty).Trim().ToLowerInvariant();
        if (s.Length == 0) return null;
        if (s.Contains("firefox")) return "firefox";
        if (s.Contains("edge")) return "edge";
        if (s.Contains("chrome") || s.Contains("chromium")) return "chrome";
        return "other";
    }

    /// <summary>Ist der Token-Name einer von RepCheck (Ein-Klick-Verbindung „RepCheck (…)“, Gast „RepCheck-Gast (…)“)?</summary>
    public static bool IsRepCheckTokenName(string? name) =>
        name is not null && name.StartsWith("RepCheck", StringComparison.OrdinalIgnoreCase);

    private static async Task<ExtensionMilestone> RowAsync(AppDbContext db, int userId, CancellationToken ct)
    {
        var row = db.ExtensionMilestones.Local.FirstOrDefault(m => m.UserId == userId)
            ?? await db.ExtensionMilestones.FirstOrDefaultAsync(m => m.UserId == userId, ct);
        if (row is null)
        {
            row = new ExtensionMilestone { UserId = userId };
            db.ExtensionMilestones.Add(row);
        }
        return row;
    }

    /// <summary>RepCheck-Token angelegt (Verbindung oder Gast): Verbindungszeitpunkt (nur der erste) und Browser.</summary>
    public static async Task MarkConnectedAsync(AppDbContext db, int userId, string? tokenName, DateTime nowUtc, CancellationToken ct = default)
    {
        var row = await RowAsync(db, userId, ct);
        row.ConnectedAt ??= nowUtc;
        row.Browser ??= NormalizeBrowser(BrowserPart(tokenName));
        await SaveOwnRowsAsync(db, ct);
    }

    /// <summary>Speichern; legt ein gleichzeitiger Aufruf dieselbe Zeile zuerst an, gewinnt er — die eigenen Trichter-Zeilen verlassen den
    /// Kontext, damit ein späteres Speichern des Aufrufers nicht daran scheitert.</summary>
    private static async Task<bool> SaveOwnRowsAsync(AppDbContext db, CancellationToken ct)
    {
        try
        {
            await db.SaveChangesAsync(ct);
            return true;
        }
        catch (DbUpdateException)
        {
            foreach (var entry in db.ChangeTracker.Entries()
                .Where(e => e.Entity is ExtensionActivityDay or ExtensionMilestone or ExtensionInstall).ToList())
                entry.State = EntityState.Detached;
            return false;
        }
    }

    /// <summary>„RepCheck (Chrome)“ → „Chrome“; ohne Klammer null.</summary>
    internal static string? BrowserPart(string? tokenName)
    {
        if (tokenName is null) return null;
        var open = tokenName.LastIndexOf('(');
        var close = tokenName.LastIndexOf(')');
        return open >= 0 && close > open ? tokenName[(open + 1)..close] : null;
    }

    /// <summary>
    /// Ein Extension-Aufruf (PAT): Tag vermerken (höchstens einmal je Konto und Tag) und — falls gegeben — den Meilenstein,
    /// sofern noch nicht erreicht. Ohne Verbindungszeitpunkt (Token von vor 1.180.0 und nie vorbelegt) zählt der erste Aufruf.
    /// </summary>
    public static async Task RecordAsync(AppDbContext db, int userId, ExtensionMilestoneKind? kind, DateTime nowUtc, CancellationToken ct = default)
    {
        var day = DateOnly.FromDateTime(nowUtc);
        var newDay = !(LastDay.TryGetValue(userId, out var last) && last == day);
        if (!newDay && kind is null) return;
        if (newDay && !await db.ExtensionActivityDays.AnyAsync(d => d.UserId == userId && d.Day == day, ct))
            db.ExtensionActivityDays.Add(new ExtensionActivityDay { UserId = userId, Day = day });

        var row = await RowAsync(db, userId, ct);
        row.ConnectedAt ??= nowUtc;
        switch (kind)
        {
            case ExtensionMilestoneKind.Marked: row.MarkedAt ??= nowUtc; break;
            case ExtensionMilestoneKind.AnalyzeAttempt: row.AnalyzeAttemptAt ??= nowUtc; break;
            case ExtensionMilestoneKind.Analyze: row.AnalyzeAttemptAt ??= nowUtc; row.AnalyzeAt ??= nowUtc; break;
            case ExtensionMilestoneKind.CourseImport: row.CourseImportAt ??= nowUtc; break;
            case ExtensionMilestoneKind.SavedGame: row.SavedGameAt ??= nowUtc; break;
            case ExtensionMilestoneKind.Training: row.TrainingAt ??= nowUtc; break;
        }
        // Zwei gleichzeitige Aufrufe desselben Kontos legen dieselbe Tageszeile/Zeile an — einer gewinnt, der andere ist egal.
        await SaveOwnRowsAsync(db, ct);
        LastDay[userId] = day;
    }

    /// <summary>Installations-Kennung mit dem Konto/Gast verknüpfen (neu oder umhängen). Ungültige Kennung → false.</summary>
    public static async Task<bool> RegisterInstallAsync(AppDbContext db, int userId, string? installId, string? version, string? browser,
        DateTime nowUtc, CancellationToken ct = default)
    {
        var id = NormalizeInstallId(installId);
        if (id is null) return false;
        var row = await db.ExtensionInstalls.FirstOrDefaultAsync(i => i.InstallId == id, ct);
        if (row is null)
        {
            row = new ExtensionInstall { InstallId = id, FirstSeenAt = nowUtc };
            db.ExtensionInstalls.Add(row);
        }
        row.UserId = userId;
        row.LastSeenAt = nowUtc;
        row.Version = NormalizeVersion(version) ?? row.Version;
        row.Browser = NormalizeBrowser(browser) ?? row.Browser;
        var milestone = await RowAsync(db, userId, ct);
        milestone.Browser ??= row.Browser;
        await SaveOwnRowsAsync(db, ct);
        return true;
    }

    /// <summary>
    /// Abschiedsseite: Besuch (ohne Grund) bzw. Rückmeldung. Mit Kennung wird die jüngste Rückmeldung derselben Installation
    /// innerhalb von <see cref="FeedbackMergeWindow"/> ergänzt, sonst eine neue angelegt; die Installation gilt als deinstalliert.
    /// Ungültige Felder werden verworfen, nicht abgelehnt (die Seite soll immer funktionieren). Keine IP.
    /// <para>Zwei gleichzeitige Meldungen derselben Installation (Seite doppelt offen) legen beide die Installationszeile an — die
    /// zweite scheiterte am eindeutigen Index mit 500, ihre Rückmeldung war weg. Sie liest neu und ergänzt dann.</para>
    /// </summary>
    public static async Task RecordUninstallAsync(AppDbContext db, RepCheckUninstallInputDto dto, DateTime nowUtc, CancellationToken ct = default)
    {
        for (var attempt = 0; ; attempt++)
        {
            try
            {
                await RecordUninstallOnceAsync(db, dto, nowUtc, ct);
                return;
            }
            catch (DbUpdateException ex) when (attempt < 2 && AuthService.IsUniqueViolation(ex)) { db.ChangeTracker.Clear(); }
        }
    }

    private static async Task RecordUninstallOnceAsync(AppDbContext db, RepCheckUninstallInputDto dto, DateTime nowUtc, CancellationToken ct)
    {
        var installId = NormalizeInstallId(dto.InstallId);
        var reason = dto.Reason is { } r && Reasons.Contains(r.Trim().ToLowerInvariant()) ? r.Trim().ToLowerInvariant() : null;
        var text = string.IsNullOrWhiteSpace(dto.Text) ? null : dto.Text.Trim();
        if (text is { Length: > MaxFeedbackText }) text = text[..MaxFeedbackText];

        ExtensionUninstallFeedback? row = null;
        if (installId is not null)
        {
            var since = nowUtc - FeedbackMergeWindow;
            row = await db.ExtensionUninstallFeedbacks.Where(f => f.InstallId == installId && f.CreatedAt >= since)
                .OrderByDescending(f => f.Id).FirstOrDefaultAsync(ct);
        }
        if (row is null)
        {
            row = new ExtensionUninstallFeedback { InstallId = installId, CreatedAt = nowUtc };
            db.ExtensionUninstallFeedbacks.Add(row);
        }
        row.UpdatedAt = nowUtc;
        row.Version = NormalizeVersion(dto.Version) ?? row.Version;
        row.Browser = NormalizeBrowser(dto.Browser) ?? row.Browser;
        row.Lang = NormalizeLang(dto.Lang) ?? row.Lang;
        if (reason is not null) row.Reason = reason;
        if (text is not null) row.Text = text;

        if (installId is not null)
        {
            var install = await db.ExtensionInstalls.FirstOrDefaultAsync(i => i.InstallId == installId, ct);
            if (install is null)
                db.ExtensionInstalls.Add(new ExtensionInstall
                {
                    InstallId = installId, FirstSeenAt = nowUtc, LastSeenAt = nowUtc, UninstalledAt = nowUtc,
                    Version = row.Version, Browser = row.Browser,
                });
            else install.UninstalledAt ??= nowUtc;
        }
        await db.SaveChangesAsync(ct);
    }

    /// <summary>Frist der Trichter-Daten ohne Konto bzw. reiner Tagesspuren: Aktivitätstage, Abschieds-Rückmeldungen und
    /// Installationen ohne Konto verfallen nach so vielen Tagen (Meilensteine gehen mit dem Konto).</summary>
    public const int RetentionDays = 400;

    /// <summary>Täglicher Aufräumlauf (<c>AnonymousDataRetentionService</c>), Übersicht <c>docs/api/speicherdauer.md</c>: die Frist,
    /// dazu höchstens <see cref="RetentionOptions.AnonymousCap"/> Rückmeldungen und ebenso viele Installationen ohne Konto
    /// (älteste zuerst).</summary>
    public static async Task<int> PruneAsync(AppDbContext db, DateTime nowUtc, RetentionOptions? options = null,
        int chunkSize = RetentionDelete.ChunkSize, CancellationToken ct = default)
    {
        var cutoff = nowUtc.AddDays(-RetentionDays);
        var cutoffDay = DateOnly.FromDateTime(cutoff);
        // Tageszeilen haben einen zusammengesetzten Schlüssel (kein Id) — daher portionsweise über den Kontext.
        var n = 0;
        while (true)
        {
            var chunk = await db.ExtensionActivityDays.Where(d => d.Day < cutoffDay).Take(RetentionDelete.ChunkSize).ToListAsync(ct);
            if (chunk.Count == 0) break;
            db.ExtensionActivityDays.RemoveRange(chunk);
            await db.SaveChangesAsync(ct);
            n += chunk.Count;
            if (chunk.Count < RetentionDelete.ChunkSize) break;
        }
        var cap = (options ?? new RetentionOptions()).AnonymousCap;
        var installs = db.ExtensionInstalls.Where(i => i.UserId == null);
        n += await RetentionDelete.AllAsync(db, db.ExtensionUninstallFeedbacks.Where(f => f.UpdatedAt < cutoff), chunkSize, ct);
        n += await RetentionDelete.OverCapAsync(db, db.ExtensionUninstallFeedbacks, f => f.UpdatedAt, cap, chunkSize, ct);
        n += await RetentionDelete.AllAsync(db, installs.Where(i => i.LastSeenAt < cutoff), chunkSize, ct);
        n += await RetentionDelete.OverCapAsync(db, installs, i => i.LastSeenAt, cap, chunkSize, ct);
        return n;
    }

    /// <summary>Gast-Übernahme: Meilensteine (früherer Zeitpunkt gewinnt), Aktivitätstage und Installationen ziehen ins Konto.</summary>
    public static async Task<int> MergeAsync(AppDbContext db, int guestId, int targetId, CancellationToken ct = default)
    {
        var moved = 0;
        var guest = await db.ExtensionMilestones.FirstOrDefaultAsync(m => m.UserId == guestId, ct);
        if (guest is not null)
        {
            var target = await RowAsync(db, targetId, ct);
            static DateTime? Min(DateTime? a, DateTime? b) => a is null ? b : b is null ? a : (a < b ? a : b);
            target.ConnectedAt = Min(target.ConnectedAt, guest.ConnectedAt);
            target.MarkedAt = Min(target.MarkedAt, guest.MarkedAt);
            target.AnalyzeAttemptAt = Min(target.AnalyzeAttemptAt, guest.AnalyzeAttemptAt);
            target.AnalyzeAt = Min(target.AnalyzeAt, guest.AnalyzeAt);
            target.CourseImportAt = Min(target.CourseImportAt, guest.CourseImportAt);
            target.SavedGameAt = Min(target.SavedGameAt, guest.SavedGameAt);
            target.TrainingAt = Min(target.TrainingAt, guest.TrainingAt);
            target.Browser ??= guest.Browser;
            // Die Gast-Zeile geht: sonst zählte der Trichter dieselbe Person zweimal.
            db.ExtensionMilestones.Remove(guest);
            moved++;
        }
        var ownDays = (await db.ExtensionActivityDays.Where(d => d.UserId == targetId).Select(d => d.Day).ToListAsync(ct)).ToHashSet();
        foreach (var d in await db.ExtensionActivityDays.Where(d => d.UserId == guestId).ToListAsync(ct))
        {
            db.ExtensionActivityDays.Remove(d);
            if (ownDays.Add(d.Day)) db.ExtensionActivityDays.Add(new ExtensionActivityDay { UserId = targetId, Day = d.Day });
            moved++;
        }
        foreach (var i in await db.ExtensionInstalls.Where(i => i.UserId == guestId).ToListAsync(ct))
        { i.UserId = targetId; moved++; }
        await db.SaveChangesAsync(ct);
        LastDay.TryRemove(guestId, out _);
        return moved;
    }
}
