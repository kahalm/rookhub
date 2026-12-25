using Microsoft.EntityFrameworkCore;

namespace RookHub.Api.Services.Accounts.Erasure;

/// <summary>
/// Kontolöschung, Video-Archiv: die Verknüpfungen gehen hier; gemeinsame Dateien, an denen danach niemand mehr hängt,
/// und offene Uploads räumt <see cref="UserVideos.UserVideoProcessingWorker"/> beim Start und täglich ab (der Löschkern
/// kennt den Speicherort nicht). Dateien, die noch andere Konten verknüpft haben, bleiben.
/// </summary>
internal static class UserVideoDataEraser
{
    internal static async Task VideosAsync(UserErasureContext ctx)
    {
        var (db, userId) = (ctx.Db, ctx.UserId);
        db.UserVideoProgress.RemoveRange(await db.UserVideoProgress.Where(p => p.UserVideo!.UserId == userId).ToListAsync());
        // Der eigene Stand in geteilten Videos UND der Stand anderer in den Videos dieses Kontos.
        db.UserVideoSharedProgress.RemoveRange(await db.UserVideoSharedProgress
            .Where(p => p.UserId == userId || p.UserVideo!.UserId == userId).ToListAsync());
        db.UserCourseVideoReports.RemoveRange(await db.UserCourseVideoReports.Where(r => r.List!.UserId == userId).ToListAsync());
        db.UserCourseVideoLists.RemoveRange(await db.UserCourseVideoLists.Where(l => l.UserId == userId).ToListAsync());
        db.UserVideos.RemoveRange(await db.UserVideos.Where(v => v.UserId == userId).ToListAsync());
    }
}
