using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Chessable;
using RookHub.Api.DTOs.UserVideos;
using RookHub.Api.Models;
using RookHub.Api.Services.Chessable;

namespace RookHub.Api.Services.UserVideos;

/// <summary>
/// Video-Angaben schon geholter Chessable-Kurse aus dem Kurs-Cache von piratechess übernehmen (1.190.0) — bei Bedarf je Kurs, ohne
/// Anfrage an Chessable. Ergebnis ist immer nur ein TEILBESTAND (kein Kapitel gilt als gesehen): der Cache kann alt sein.
/// <para><b>Zugriff:</b> der Cache ist über alle Nutzer geteilt, die Nummern bekommt man bei Chessable aber nur mit eigenem
/// Kurszugang. Übernommen wird deshalb nur, wenn genau dieser Cache-Eintrag nachweislich beim eigenen Import mit eigenem
/// Zugang entstand (<see cref="FetchedByUser"/>). Geteilte, abonnierte, mit fremdem Zugang geholte oder erratene Kurse → nichts.</para>
/// </summary>
public sealed class UserCourseVideoCacheService(AppDbContext db, ChessableProxyService proxy, UserCourseVideoListService lists,
    CourseVideoNumberStore numbers)
{
    /// <summary>Der Cache wird am Ende des Abrufs geschrieben; danach dauert der Import höchstens noch so lange.</summary>
    private static readonly TimeSpan MaxImportTail = TimeSpan.FromMinutes(5);

    /// <summary>So weit dürfen Abschnitte über die (auf Minuten gerundete) Länge hinausragen, bevor das Video als Vorschau gilt.</summary>
    internal const double PreviewToleranceSec = 90;

    /// <summary>Liste des Kontos; fehlt sie oder ist sie unvollständig, vorher aus dem Cache ergänzt, was erlaubt ist.</summary>
    public async Task<CourseVideoListDto> GetFilledAsync(int userId, string? source, string? courseId, CancellationToken ct)
    {
        var list = await lists.GetAsync(userId, source, courseId, ct);
        if (list.Complete || UserVideoSources.Normalize(source) != UserVideoSources.Chessable) return list;
        var bid = courseId!.Trim();
        // Erst die eigenen Importe, dann der Cache: eine erratene Nummer löst nicht einmal eine Abfrage aus.
        var imports = await db.ChessableImports.AsNoTracking().Where(i => i.Bid == bid)
            .Select(i => new ImportWindow(i.UserId, i.BearerUserId, i.Status, i.FullyCached, i.FromBrowser, i.CreatedAt, i.StartedAt, i.CompletedAt))
            .ToListAsync(ct);
        if (!imports.Any(i => IsOwnFetch(i, userId))) return list;
        var index = await proxy.GetCourseVideosAsync(bid, ct);
        if (index is not null) await numbers.RecordCacheAsync(bid, index, ct);   // gemeinsame Ablage: auch Vorschau und fremde Abrufe, nie ausgegeben
        if (index?.CachedAt is not { } cachedAt || index.Owned == false
            || !FetchedByUser(imports, userId, cachedAt.ToUniversalTime()) || LooksLikePreview(index)) return list;
        return await lists.AddPartialAsync(userId, UserVideoSources.Chessable, bid, index.CourseName, ToChapters(index), ToItems(index), ct)
            ? await lists.GetAsync(userId, source, courseId, ct) : list;
    }

    internal sealed record ImportWindow(int UserId, int? BearerUserId, ChessableImportStatus Status, bool? FullyCached, bool FromBrowser,
        DateTime CreatedAt, DateTime? StartedAt, DateTime? CompletedAt)
    {
        public DateTime Start => StartedAt ?? CreatedAt;
    }

    /// <summary>Eigener, abgeschlossener Import mit eigenem Zugang, der wirklich geholt hat (nicht aus dem Cache bedient wurde).</summary>
    private static bool IsOwnFetch(ImportWindow i, int userId)
        => i.UserId == userId && (i.BearerUserId is null || i.BearerUserId == userId)
           && i.Status == ChessableImportStatus.Completed && i.CompletedAt is not null && (i.FromBrowser || i.FullyCached != true);

    /// <summary>
    /// Entstand der Cache-Eintrag bei einem eigenen Abruf des Nutzers? Ja nur, wenn sein Zeitpunkt in genau dessen Import-Fenster
    /// liegt und kein anderer Import desselben Kurses (fremdes Konto, fremder Zugang) dafür in Frage kommt — im Zweifel nein.
    /// </summary>
    internal static bool FetchedByUser(IReadOnlyCollection<ImportWindow> imports, int userId, DateTime cachedAt)
    {
        var own = imports.Where(i => IsOwnFetch(i, userId)).ToList();
        return own.Any(i => i.Start <= cachedAt && cachedAt <= i.CompletedAt && i.CompletedAt - cachedAt <= MaxImportTail)
               && !imports.Except(own).Any(i => i.Start <= cachedAt && cachedAt <= End(i));

        static DateTime End(ImportWindow i) => i.CompletedAt
            ?? (i.Status is ChessableImportStatus.Running or ChessableImportStatus.Paused ? DateTime.MaxValue : i.Start.AddDays(1));
    }

    /// <summary>Abschnitte ragen deutlich über die Länge hinaus → beim Abruf lieferte Chessable nur kurze Vorschau-Videos.</summary>
    internal static bool LooksLikePreview(ChessableCourseVideosDto index)
        => index.Chapters.Any(c => c.Markers.Count > 0 && Overhangs(c.DurationSec, c.Markers.Max(m => m.EndSec ?? m.StartSec)));

    /// <summary>Endet der letzte Abschnitt deutlich nach der Länge des Videos? Unbekanntes zählt nicht.</summary>
    internal static bool Overhangs(double? durationSec, double? lastMarkerSec) => lastMarkerSec > durationSec + PreviewToleranceSec;

    private static List<CourseVideoChapterDto> ToChapters(ChessableCourseVideosDto index)
        => index.Chapters.Select(c => new CourseVideoChapterDto { ChapterId = c.ChapterId, ChapterTitle = c.Title, ChapterNo = c.No }).ToList();

    private static List<CourseVideoItemDto> ToItems(ChessableCourseVideosDto index)
        => index.Chapters.Where(c => c.VimeoId != null).Select(c => new CourseVideoItemDto
        {
            VimeoId = c.VimeoId, Title = c.Title, ChapterId = c.ChapterId, ChapterTitle = c.Title, ChapterNo = c.No, DurationSec = c.DurationSec,
            Markers = c.Markers.Select(m => new UserVideoMarkerDto { Id = m.Id, Title = m.Title, StartSec = m.StartSec, EndSec = m.EndSec }).ToList(),
        }).ToList();
}
