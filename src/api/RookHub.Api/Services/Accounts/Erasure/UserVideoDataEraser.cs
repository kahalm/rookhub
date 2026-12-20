using Microsoft.EntityFrameworkCore;

namespace RookHub.Api.Services.Accounts.Erasure;

/// <summary>
/// Kontolöschung, Video-Archiv: die Zeilen gehen hier; die Dateien (<c>&lt;root&gt;/&lt;userId&gt;/</c> und offene Uploads) räumt
/// <see cref="UserVideos.UserVideoProcessingWorker"/> beim Start und täglich ab, sobald zu einem Ordner keine Zeile mehr
/// gehört (der Löschkern kennt den Speicherort nicht).
/// </summary>
internal static class UserVideoDataEraser
{
    internal static async Task VideosAsync(UserErasureContext ctx)
    {
        var (db, userId) = (ctx.Db, ctx.UserId);
        db.UserVideos.RemoveRange(await db.UserVideos.Where(v => v.UserId == userId).ToListAsync());
    }
}
