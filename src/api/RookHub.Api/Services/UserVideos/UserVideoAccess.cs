using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services.Accounts;

namespace RookHub.Api.Services.UserVideos;

/// <summary>Ein Konto darf dieses Video sehen: sein eigenes (<c>Shared = false</c>) oder eins aus einem mit ihm geteilten Kurs.</summary>
public readonly record struct UserVideoGrant(int VideoId, bool Shared);

/// <summary>Kurs eines Kontos auf der Quellseite (Kennung klein geschrieben).</summary>
public readonly record struct UserVideoCourseKey(int OwnerId, string Source, string CourseId);

/// <summary>
/// DIE Lese-Regel des Video-Archivs. Liste, Abspielen, Untertitel, Transkript und Abspielstand fragen alle hier; Löschen,
/// Herunterladen und die Endpunkte der Erweiterung bleiben beim eigenen Video.
/// <para>Ein Konto sieht ein Video, wenn es ihm gehört — oder wenn der BESITZER des Videos einen Kurs bzw. ein Repertoire hat,
/// dessen Dateiname genau auf Quelle und Kurs des Videos zeigt (<see cref="UserVideoService.CourseKeyFromFileName"/>) und das mit dem
/// Konto geteilt ist:</para>
/// <list type="bullet">
/// <item>Kurs namentlich geteilt (<see cref="CourseShare"/>, vom Besitzer des Kurses),</item>
/// <item>Kurs für eine Gruppe freigegeben (<see cref="BookGroupAccess"/>), in der das Konto Mitglied ist
/// (<see cref="GroupMembership"/>, auch über enthaltene Gruppen),</item>
/// <item>Repertoire namentlich geteilt (<see cref="RepertoireShare"/>).</item>
/// </list>
/// <para>Besitzer von Kurs und Video müssen dasselbe Konto sein: ein Kurs öffnet immer nur die Videos seines eigenen Besitzers, was
/// auch immer sein Dateiname sagt. Nichts öffnen: öffentliche Kurse, Kurse ohne Besitzer, die Gruppe „Everyone“ (jedes Konto, ohne
/// Mitgliederzeilen), Kursserien, Pools und das Admin-Recht. Geprüft wird bei jeder Anfrage — endet die Freigabe, ist die nächste
/// Anfrage 404, auch mit einem noch gültigen Abspiel-Ausweis.</para>
/// </summary>
public static class UserVideoAccess
{
    /// <summary>Darf das Konto dieses Video sehen? <c>null</c> = nein (oder es gibt keins).</summary>
    public static async Task<UserVideoGrant?> FindAsync(AppDbContext db, int userId, int videoId, CancellationToken ct)
    {
        var v = await db.UserVideos.Where(x => x.Id == videoId).Select(x => new { x.UserId, x.Source, x.CourseId }).FirstOrDefaultAsync(ct);
        if (v == null) return null;
        if (v.UserId == userId) return new UserVideoGrant(videoId, Shared: false);
        if (string.IsNullOrEmpty(v.CourseId)) return null;
        var wanted = Key(v.UserId, v.Source, v.CourseId);
        return (await SharedCoursesAsync(db, userId, ct, ownerId: v.UserId)).Contains(wanted) ? new UserVideoGrant(videoId, Shared: true) : null;
    }

    /// <summary>Wie <see cref="FindAsync"/>, sonst 404 — „nicht deins“ und „gibt es nicht“ sehen gleich aus.</summary>
    public static async Task<UserVideoGrant> RequireAsync(AppDbContext db, int userId, int videoId, CancellationToken ct) =>
        await FindAsync(db, userId, videoId, ct) ?? throw new NotFoundException("Video nicht gefunden.");

    /// <summary>
    /// Die mit dem Konto geteilten Kurse (Besitzer, Quelle, Kurs), aus Kursen UND Repertoires — auf Wunsch nur die eines Besitzers,
    /// eines Kurses (<paramref name="bookId"/>) oder eines Repertoires (<paramref name="repertoireId"/>).
    /// </summary>
    public static async Task<HashSet<UserVideoCourseKey>> SharedCoursesAsync(AppDbContext db, int userId, CancellationToken ct,
        int? ownerId = null, int? bookId = null, int? repertoireId = null)
    {
        var names = new List<(int OwnerId, string FileName)>();
        if (repertoireId == null)
        {
            var groups = GroupMembership.GroupIdsOf(db, userId);
            var books = db.Books.Where(b => b.OwnerUserId != null && b.OwnerUserId != userId
                && (db.CourseShares.Any(s => s.BookId == b.Id && s.RecipientId == userId && s.OwnerId == b.OwnerUserId)
                    || db.BookGroupAccesses.Any(a => a.BookId == b.Id && groups.Contains(a.GroupId))));
            if (bookId is { } bid) books = books.Where(b => b.Id == bid);
            if (ownerId is { } owner) books = books.Where(b => b.OwnerUserId == owner);
            foreach (var b in await books.Select(b => new { b.OwnerUserId, b.FileName }).ToListAsync(ct))
                names.Add((b.OwnerUserId!.Value, b.FileName));
        }
        if (bookId == null)
        {
            var files = db.RepertoireFiles.Where(f => f.Repertoire.UserId != userId
                && db.RepertoireShares.Any(s => s.RepertoireId == f.RepertoireId && s.RecipientId == userId && s.OwnerId == f.Repertoire.UserId));
            if (repertoireId is { } rid) files = files.Where(f => f.RepertoireId == rid);
            if (ownerId is { } owner) files = files.Where(f => f.Repertoire.UserId == owner);
            foreach (var f in await files.Select(f => new { f.Repertoire.UserId, f.FileName }).ToListAsync(ct))
                names.Add((f.UserId, f.FileName));
        }
        var keys = new HashSet<UserVideoCourseKey>();
        foreach (var (o, name) in names)
            if (UserVideoService.CourseKeyFromFileName(name, o) is { } k) keys.Add(Key(o, k.Source, k.CourseId));
        return keys;
    }

    /// <summary>Die Ids der Videos, die die Besitzer zu diesen Kursen gesichert haben.</summary>
    public static async Task<List<int>> VideoIdsAsync(AppDbContext db, IReadOnlySet<UserVideoCourseKey> courses, CancellationToken ct)
    {
        if (courses.Count == 0) return [];
        var owners = courses.Select(k => k.OwnerId).Distinct().ToList();
        var ids = courses.Select(k => k.CourseId).Distinct().ToList();
        var rows = await db.UserVideos.Where(v => owners.Contains(v.UserId) && v.CourseId != null && ids.Contains(v.CourseId.ToLower()))
            .Select(v => new { v.Id, v.UserId, v.Source, v.CourseId }).ToListAsync(ct);
        return rows.Where(v => courses.Contains(Key(v.UserId, v.Source, v.CourseId!))).Select(v => v.Id).ToList();
    }

    private static UserVideoCourseKey Key(int ownerId, string source, string courseId) => new(ownerId, source, courseId.ToLowerInvariant());
}
