using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services.Prep;

namespace RookHub.Api.Services.Repertoires;

/// <summary>
/// „Schreiben in“: welches Repertoire je Trainingsfarbe die eigenen Züge bekommt. Je Nutzer und Farbe höchstens eines;
/// das bisherige verliert nur die neu vergebene Farbe. <see cref="Repertoire.UpdatedAt"/> bleibt, daran hängt der Index.
/// </summary>
public class RepertoireWriteTargetService(AppDbContext db)
{
    /// <summary>Setzt das Schreibziel des Repertoires auf <paramref name="color"/> (<c>None</c> = keines).</summary>
    public async Task SetAsync(int userId, int repertoireId, RepertoireWriteTarget color, CancellationToken ct = default)
    {
        if (!Enum.IsDefined(color)) throw new DomainValidationException("Unknown color.");

        if (!db.Database.IsRelational())
        {
            await ApplyAsync(await db.Repertoires.Where(r => r.UserId == userId).ToListAsync(ct), repertoireId, color, ct);
            return;
        }

        await db.Database.CreateExecutionStrategy().ExecuteAsync(async () =>
        {
            db.ChangeTracker.Clear();
            await using var tx = await db.Database.BeginTransactionAsync(ct);
            // Sperre auf ALLE Repertoires des Nutzers, nicht nur auf das gewählte: zwei Geräte, die verschiedene wählen,
            // liefen sonst nebeneinander her und ließen zwei Ziele stehen.
            var mine = await db.Repertoires
                .FromSqlInterpolated($"SELECT * FROM Repertoires WHERE UserId = {userId} FOR UPDATE").ToListAsync(ct);
            await ApplyAsync(mine, repertoireId, color, ct);
            await tx.CommitAsync(ct);
        });
    }

    private async Task ApplyAsync(List<Repertoire> mine, int repertoireId, RepertoireWriteTarget color, CancellationToken ct)
    {
        var target = mine.FirstOrDefault(r => r.Id == repertoireId)
            ?? throw new NotFoundException("Repertoire not found.");
        if (target.OwnEditsLocked)
            throw new ConflictException("Your own changes are locked for this repertoire.") { Code = ApiErrorCodes.OwnEditsLocked };
        // Abwählen geht immer: ein Ziel kann nachträglich in „Prep: …“ umbenannt worden sein.
        if (color != RepertoireWriteTarget.None && PrepHistoryService.IsPreparation(target.Name, target.OpponentJson))
            throw new DomainValidationException("A preparation repertoire cannot be a write target.")
                { Code = ApiErrorCodes.WriteTargetPrep };

        if (RepertoireChapterColors.Parse(target.Color) is { } only && (color & ~RepertoireSelection.TargetOf(only)) != 0)
            throw new ConflictException("The repertoire is set to the other color.") { Code = ApiErrorCodes.RepertoireColor };

        foreach (var other in mine)
            if (other != target) other.WriteTarget &= ~color;
        target.WriteTarget = color;
        await db.SaveChangesAsync(ct);
    }
}
