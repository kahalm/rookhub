using Microsoft.EntityFrameworkCore;

namespace RookHub.Api.Services.Accounts.Erasure;

/// <summary>Kontolöschung, Bereich Repertoires: die Repertoires selbst und ihr Lernstand.</summary>
internal static class RepertoireDataEraser
{
    /// <summary>Die Repertoires (Dateien cascaden).</summary>
    internal static async Task RepertoiresAsync(UserErasureContext ctx)
    {
        var (db, userId) = (ctx.Db, ctx.UserId);
        db.Repertoires.RemoveRange(await db.Repertoires.Where(r => r.UserId == userId).ToListAsync());
    }

    /// <summary>Karten-Zustände, eigene SR-Intervalle und Trainer-Einstellungen je Repertoire.</summary>
    internal static async Task LearningStateAsync(UserErasureContext ctx)
    {
        var (db, userId) = (ctx.Db, ctx.UserId);
        // Repertoire-Lernstand + eigene SR-Intervalle: die Repertoires selbst gehen oben mit, ihre
        // Karten-Zustände hängen aber an (UserId, LineKey) und blieben sonst als Waisen liegen.
        db.RepertoireCardStates.RemoveRange(await db.RepertoireCardStates.Where(x => x.UserId == userId).ToListAsync());
        db.RepertoirePositionStates.RemoveRange(await db.RepertoirePositionStates.Where(x => x.UserId == userId).ToListAsync());
        db.RepertoireSrSettings.RemoveRange(await db.RepertoireSrSettings.Where(x => x.UserId == userId).ToListAsync());
        // Reihenfolge im Trainer je Repertoire — auch die zu FREMDEN (geteilten) Repertoires, die oben nicht mitgehen.
        db.RepertoireTrainingPrefs.RemoveRange(await db.RepertoireTrainingPrefs.Where(x => x.UserId == userId).ToListAsync());
        db.RepertoireGameCheckHides.RemoveRange(await db.RepertoireGameCheckHides.Where(x => x.UserId == userId).ToListAsync());
        db.RepertoireGameCountSettings.RemoveRange(await db.RepertoireGameCountSettings.Where(x => x.UserId == userId).ToListAsync());
        db.RepertoireCountedGames.RemoveRange(await db.RepertoireCountedGames.Where(x => x.UserId == userId).ToListAsync());
        // Festgehaltene Merkregeln der Seite „Pläne“ — ebenfalls auch die zu geteilten fremden Repertoires.
        db.RepertoirePlanRules.RemoveRange(await db.RepertoirePlanRules.Where(x => x.UserId == userId).ToListAsync());
    }
}
