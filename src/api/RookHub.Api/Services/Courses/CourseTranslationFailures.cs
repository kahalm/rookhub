using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Models;

namespace RookHub.Api.Services.Courses;

/// <summary>
/// Der Vermerk „diese Linie ist (fuer diesen Stand der Vorlage) nicht uebersetzbar" — siehe
/// <see cref="CourseTranslationFailure"/>. Gezaehlt wird nur ein Urteil des Modells bzw. der Pruefungen
/// (<see cref="LineTranslationStatus.Failed"/> aus dem Uebersetzer), nie ein Abbruch, ein nicht erreichbares Modell oder
/// ein Datenbankfehler.
/// </summary>
public static class CourseTranslationFailures
{
    /// <summary>Nach so vielen Fehlschlaegen mit derselben Vorlage wird die Linie nicht mehr versucht.</summary>
    public const int GiveUpAfter = 3;

    /// <summary>Fingerabdruck der ganzen Linie: ueber die Fingerabdruecke aller Stellen (Stelle:Fingerabdruck, sortiert).
    /// Aendert sich irgendeine Stelle, aendert er sich mit.</summary>
    public static string LineHash(IReadOnlyDictionary<int, CourseLineSlot> slots)
        => CourseTextHash.Of(string.Join("|", slots.Values.OrderBy(s => s.Slot).Select(s => $"{s.Slot}:{s.Hash}")));

    /// <summary>Ist die Linie mit diesem Stand der Vorlage aufgegeben?</summary>
    public static bool GivesUp(CourseTranslationFailure? row, string lineHash)
        => row is not null && row.Failures >= GiveUpAfter && row.SourceHash == lineHash;

    /// <summary>Einen Fehlschlag zaehlen; eine geaenderte Vorlage faengt bei 1 an. Speichert selbst.</summary>
    public static async Task<int> RecordAsync(AppDbContext db, int lineId, string language, string lineHash,
        CancellationToken ct)
    {
        var row = await db.CourseTranslationFailures
            .FirstOrDefaultAsync(f => f.BookPuzzleId == lineId && f.Language == language, ct);
        if (row is null)
        {
            row = new CourseTranslationFailure { BookPuzzleId = lineId, Language = language, SourceHash = lineHash };
            db.CourseTranslationFailures.Add(row);
        }
        if (row.SourceHash != lineHash)
        {
            row.SourceHash = lineHash;
            row.Failures = 0;
        }
        row.Failures++;
        row.LastFailedAt = DateTime.UtcNow;
        await db.SaveChangesAsync(ct);
        return row.Failures;
    }

    /// <summary>Die aufgegebenen Linien eines Kurses in einer Sprache: Linie → Fingerabdruck, fuer den sie aufgegeben ist.</summary>
    public static async Task<Dictionary<int, string>> GivenUpAsync(AppDbContext db, int bookId, string language,
        CancellationToken ct)
        => await db.CourseTranslationFailures.AsNoTracking()
            .Where(f => f.Language == language && f.Failures >= GiveUpAfter && f.BookPuzzle!.BookId == bookId)
            .Select(f => new { f.BookPuzzleId, f.SourceHash })
            .ToDictionaryAsync(f => f.BookPuzzleId, f => f.SourceHash, ct);
}
