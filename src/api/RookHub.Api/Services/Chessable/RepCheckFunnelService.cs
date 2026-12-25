using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Chessable;
using RookHub.Api.Services.Repertoires;

namespace RookHub.Api.Services.Chessable;

/// <summary>
/// Admin-Auswertung des RepCheck-Nutzungstrichters (1.180.0): Kohorte = Konten/Gäste, deren Verbindung (erster RepCheck-Token
/// bzw. Gast angelegt) im Zeitraum liegt. Gespeicherte Meilensteine (<see cref="ExtensionUsage"/>) werden mit dem ergänzt, was
/// vorhandene Tabellen hergeben (Browser-Importe, Kurse anderer Lernseiten, gespeicherte Plattform-Partien, Chessable-
/// Trainingszeit, markierte Repertoires) — der frühere Zeitpunkt gewinnt. „Wieder aktiv nach N Tagen“ = ein Aktivitätstag
/// (gespeichert oder abgeleitet) mindestens N Tage nach dem Verbindungstag.
/// </summary>
public class RepCheckFunnelService(AppDbContext db)
{
    /// <summary>Stufen in Anzeige-Reihenfolge (Vertrag mit der Admin-Seite).</summary>
    public static readonly IReadOnlyList<string> StageKeys =
        ["connected", "marked", "analyzeAttempt", "analyze", "courseImport", "savedGame", "training", "active1", "active7", "active30", "uninstalled"];

    public const int DefaultDays = 90;
    public const int MaxFeedbackRows = 200;

    private static readonly string[] PlatformSources = ["chess.com", "lichess"];

    private static DateTime? Min(DateTime? a, DateTime? b) => a is null ? b : b is null ? a : (a < b ? a : b);

    public async Task<RepCheckFunnelDto> GetAsync(DateOnly? from, DateOnly? to, string? kind, string? browser, DateTime nowUtc,
        CancellationToken ct = default)
    {
        var toDay = to ?? DateOnly.FromDateTime(nowUtc);
        var fromDay = from ?? toDay.AddDays(-(DefaultDays - 1));
        if (fromDay > toDay) (fromDay, toDay) = (toDay, fromDay);
        var start = fromDay.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
        var end = toDay.AddDays(1).ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
        var kindFilter = (kind ?? "all").Trim().ToLowerInvariant();
        var browserFilter = (browser ?? "all").Trim().ToLowerInvariant();

        var rows = await db.ExtensionMilestones.AsNoTracking()
            .Where(m => m.ConnectedAt >= start && m.ConnectedAt < end)
            .Join(db.AppUsers.AsNoTracking(), m => m.UserId, u => u.Id,
                (m, u) => new { M = m, u.Username, u.IsGuest, u.GuestMergedIntoUserId })
            .ToListAsync(ct);
        rows = rows.Where(r => kindFilter switch { "account" => !r.IsGuest, "guest" => r.IsGuest, _ => true })
            .Where(r => browserFilter == "all" || (r.M.Browser ?? "other") == browserFilter)
            .ToList();
        var ids = rows.Select(r => r.M.UserId).ToList();

        // Abgeleitete erste Zeitpunkte aus dem Bestand.
        var imports = await db.ChessableImports.AsNoTracking().Where(i => ids.Contains(i.UserId) && i.FromBrowser)
            .GroupBy(i => i.UserId).Select(g => new { UserId = g.Key, At = g.Min(i => i.CreatedAt) }).ToListAsync(ct);
        var prefixes = ExternalCourseImportService.Sources.Select(s => s + "-").ToList();
        var externalFiles = await db.RepertoireFiles.AsNoTracking().Where(f => ids.Contains(f.Repertoire.UserId))
            .Select(f => new { f.Repertoire.UserId, f.FileName, f.UploadedAt }).ToListAsync(ct);
        var external = externalFiles.Where(f => prefixes.Any(p => f.FileName.StartsWith(p, StringComparison.Ordinal)))
            .GroupBy(f => f.UserId).ToDictionary(g => g.Key, g => g.Min(f => f.UploadedAt));
        var games = await db.SavedGames.AsNoTracking().Where(g => ids.Contains(g.UserId) && PlatformSources.Contains(g.Source))
            .GroupBy(g => g.UserId).Select(g => new { UserId = g.Key, At = g.Min(x => x.CreatedAt) }).ToListAsync(ct);
        var training = await db.ChessableActivities.AsNoTracking().Where(a => ids.Contains(a.UserId))
            .GroupBy(a => a.UserId).Select(g => new { UserId = g.Key, At = g.Min(x => x.AttemptedAt) }).ToListAsync(ct);
        var marked = await db.Repertoires.AsNoTracking().Where(r => ids.Contains(r.UserId) && r.UseForExtension)
            .GroupBy(r => r.UserId).Select(g => new { UserId = g.Key, At = g.Min(x => x.CreatedAt) }).ToListAsync(ct);
        var uninstalls = await db.ExtensionInstalls.AsNoTracking().Where(i => i.UserId != null && ids.Contains(i.UserId.Value) && i.UninstalledAt != null)
            .GroupBy(i => i.UserId!.Value).Select(g => new { UserId = g.Key, At = g.Min(x => x.UninstalledAt) }).ToListAsync(ct);

        // Aktivitätstage: gespeichert + abgeleitet (Trainingszeit, gespeicherte Partien, Browser-Importe).
        var days = new Dictionary<int, HashSet<DateOnly>>();
        void AddDay(int userId, DateTime at)
        {
            if (!days.TryGetValue(userId, out var set)) days[userId] = set = new();
            set.Add(DateOnly.FromDateTime(at));
        }
        foreach (var d in await db.ExtensionActivityDays.AsNoTracking().Where(d => ids.Contains(d.UserId)).ToListAsync(ct))
        {
            if (!days.TryGetValue(d.UserId, out var set)) days[d.UserId] = set = new();
            set.Add(d.Day);
        }
        foreach (var a in await db.ChessableActivities.AsNoTracking().Where(a => ids.Contains(a.UserId))
                     .Select(a => new { a.UserId, Day = a.AttemptedAt.Date }).Distinct().ToListAsync(ct))
            AddDay(a.UserId, a.Day);
        foreach (var g in await db.SavedGames.AsNoTracking().Where(g => ids.Contains(g.UserId) && PlatformSources.Contains(g.Source))
                     .Select(g => new { g.UserId, Day = g.CreatedAt.Date }).Distinct().ToListAsync(ct))
            AddDay(g.UserId, g.Day);
        foreach (var i in await db.ChessableImports.AsNoTracking().Where(i => ids.Contains(i.UserId) && i.FromBrowser)
                     .Select(i => new { i.UserId, Day = i.CreatedAt.Date }).Distinct().ToListAsync(ct))
            AddDay(i.UserId, i.Day);

        var users = new List<RepCheckFunnelUserDto>(rows.Count);
        foreach (var r in rows)
        {
            var m = r.M;
            var id = m.UserId;
            var connected = m.ConnectedAt!.Value;
            var derivedMarked = marked.FirstOrDefault(x => x.UserId == id)?.At;
            if (derivedMarked is { } dm && dm < connected) derivedMarked = connected;   // lag schon vor der Verbindung bereit
            var set = days.GetValueOrDefault(id) ?? new();
            var connectedDay = DateOnly.FromDateTime(connected);
            users.Add(new RepCheckFunnelUserDto
            {
                UserId = id,
                Username = r.Username,
                Guest = r.IsGuest,
                MergedIntoUserId = r.GuestMergedIntoUserId,
                Browser = m.Browser,
                ConnectedAt = connected,
                MarkedAt = Min(m.MarkedAt, derivedMarked),
                AnalyzeAttemptAt = Min(m.AnalyzeAttemptAt, m.AnalyzeAt),
                AnalyzeAt = m.AnalyzeAt,
                CourseImportAt = Min(Min(m.CourseImportAt, imports.FirstOrDefault(x => x.UserId == id)?.At), external.TryGetValue(id, out var ext) ? ext : null),
                SavedGameAt = Min(m.SavedGameAt, games.FirstOrDefault(x => x.UserId == id)?.At),
                TrainingAt = Min(m.TrainingAt, training.FirstOrDefault(x => x.UserId == id)?.At),
                ActiveDays = set.Count,
                LastActiveDay = set.Count == 0 ? null : set.Max(),
                Active1 = set.Any(d => d >= connectedDay.AddDays(1)),
                Active7 = set.Any(d => d >= connectedDay.AddDays(7)),
                Active30 = set.Any(d => d >= connectedDay.AddDays(30)),
                UninstalledAt = uninstalls.FirstOrDefault(x => x.UserId == id)?.At,
            });
        }
        users = users.OrderByDescending(u => u.ConnectedAt).ToList();

        var stages = new List<RepCheckFunnelStageDto>
        {
            new() { Key = "connected", Count = users.Count },
            new() { Key = "marked", Count = users.Count(u => u.MarkedAt != null) },
            new() { Key = "analyzeAttempt", Count = users.Count(u => u.AnalyzeAttemptAt != null) },
            new() { Key = "analyze", Count = users.Count(u => u.AnalyzeAt != null) },
            new() { Key = "courseImport", Count = users.Count(u => u.CourseImportAt != null) },
            new() { Key = "savedGame", Count = users.Count(u => u.SavedGameAt != null) },
            new() { Key = "training", Count = users.Count(u => u.TrainingAt != null) },
            new() { Key = "active1", Count = users.Count(u => u.Active1) },
            new() { Key = "active7", Count = users.Count(u => u.Active7) },
            new() { Key = "active30", Count = users.Count(u => u.Active30) },
            new() { Key = "uninstalled", Count = users.Count(u => u.UninstalledAt != null) },
        };

        // Rückmeldungen der Abschiedsseite im Zeitraum (nach Eingang, nicht nach Kohorte).
        // Gezählt wird in der Datenbank, geladen nur, was die Seite zeigt.
        var feedbackRows = db.ExtensionUninstallFeedbacks.AsNoTracking().Where(f => f.CreatedAt >= start && f.CreatedAt < end);
        if (browserFilter == "other") feedbackRows = feedbackRows.Where(f => f.Browser == null || f.Browser == "other");
        else if (browserFilter != "all") feedbackRows = feedbackRows.Where(f => f.Browser == browserFilter);
        var reasons = await feedbackRows.GroupBy(f => f.Reason).Select(g => new { Reason = g.Key, Count = g.Count() }).ToListAsync(ct);
        var feedback = await feedbackRows.Where(f => f.Text != null || f.Reason != null).OrderByDescending(f => f.Id)
            .Take(MaxFeedbackRows).ToListAsync(ct);
        var feedbackIds = feedback.Where(f => f.InstallId != null).Select(f => f.InstallId!).Distinct().ToList();
        var linked = (await db.ExtensionInstalls.AsNoTracking().Where(i => feedbackIds.Contains(i.InstallId) && i.UserId != null)
            .Select(i => i.InstallId).ToListAsync(ct)).ToHashSet(StringComparer.Ordinal);

        return new RepCheckFunnelDto
        {
            From = fromDay,
            To = toDay,
            Total = users.Count,
            Stages = stages,
            Users = users,
            Reasons = reasons.Select(g => new RepCheckReasonCountDto { Reason = g.Reason, Count = g.Count })
                .OrderByDescending(x => x.Count).ToList(),
            Feedback = feedback.Select(f => new RepCheckFeedbackDto
            {
                CreatedAt = f.CreatedAt, Reason = f.Reason, Text = f.Text, Version = f.Version, Browser = f.Browser, Lang = f.Lang,
                Linked = f.InstallId != null && linked.Contains(f.InstallId),
            }).ToList(),
        };
    }
}
