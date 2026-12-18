using Microsoft.EntityFrameworkCore;
using RookHub.Api.Models;
using RookHub.Api.Services.Courses;

namespace RookHub.Api.Tests.Courses;

/// <summary>
/// Eine Linie, die mit derselben Vorlage immer wieder scheitert, wird nach
/// <see cref="CourseTranslationFailures.GiveUpAfter"/> Fehlschlaegen nicht mehr versucht (<see cref="CourseTranslationFailure"/>):
/// weder als Linie noch im Kurs-Lauf noch von der Automatik. Aendert sich die Vorlage, ist sie wieder offen.
/// </summary>
public class CourseTranslationFailureTests : IDisposable
{
    private readonly CourseTranslationTestKit _kit = new(autoLanguages: "de");

    public void Dispose() => _kit.Dispose();

    private async Task<BookPuzzle> SeedFailingLineAsync()
    {
        var book = await _kit.SeedBookAsync("en", isPublic: true);
        return await _kit.SeedLineAsync(book, "001", title: "Literatur", comment: "Verzeichnis der Quellen");
    }

    private async Task FailTimesAsync(int lineId, int times)
    {
        _kit.Llm.Fail = true;
        for (var i = 0; i < times; i++)
            Assert.Equal(LineTranslationStatus.Failed, (await _kit.Service().TranslateLineAsync(lineId, "de")).Status);
    }

    [Fact]
    public async Task NachDreiFehlschlaegen_WirdDieLinieUebersprungen()
    {
        var line = await SeedFailingLineAsync();
        await FailTimesAsync(line.Id, CourseTranslationFailures.GiveUpAfter);
        Assert.Equal(3, _kit.Llm.Calls.Count);

        var again = await _kit.Service().TranslateLineAsync(line.Id, "de");

        Assert.Equal(LineTranslationStatus.Untranslatable, again.Status);
        Assert.Equal(3, _kit.Llm.Calls.Count);   // kein vierter Modellaufruf
        Assert.Empty(await _kit.Db().CommentSets.ToListAsync());   // kein Satz — der Leser sieht das Original
        var run = await _kit.Service().TranslateCourseAsync(line.BookId!.Value, "de");
        Assert.Equal(CourseTranslationRunStatus.NothingToDo, run.Status);
    }

    [Fact]
    public async Task ZweiFehlschlaege_ReichenNicht()
    {
        var line = await SeedFailingLineAsync();
        await FailTimesAsync(line.Id, 2);

        await FailTimesAsync(line.Id, 1);   // der dritte geht noch ans Modell

        Assert.Equal(3, _kit.Llm.Calls.Count);
    }

    [Fact]
    public async Task NachAenderungDerVorlage_WiederOffen_UndZaehltVonVorn()
    {
        var line = await SeedFailingLineAsync();
        await FailTimesAsync(line.Id, 3);

        var db = _kit.Db();
        var stored = await db.BookPuzzles.SingleAsync(bp => bp.Id == line.Id);
        stored.Comment = "Verzeichnis der Quellen, neu geordnet";
        await db.SaveChangesAsync();

        await FailTimesAsync(line.Id, 1);   // geht wieder ans Modell
        Assert.Equal(4, _kit.Llm.Calls.Count);
        var row = await _kit.Db().CourseTranslationFailures.SingleAsync();
        Assert.Equal(1, row.Failures);

        _kit.Llm.Fail = false;
        Assert.Equal(LineTranslationStatus.Written, (await _kit.Service().TranslateLineAsync(line.Id, "de")).Status);
        Assert.Empty(await _kit.Db().CourseTranslationFailures.ToListAsync());   // gelungen: Vermerk weg
    }

    [Fact]
    public async Task ModellNichtErreichbar_ZaehltNicht()
    {
        var line = await SeedFailingLineAsync();
        _kit.Llm.IsUnreachable = true;

        await FailTimesAsync(line.Id, 3);

        Assert.Empty(await _kit.Db().CourseTranslationFailures.ToListAsync());
    }

    [Fact]
    public async Task Automatik_NimmtKursMitNurAufgegebenenLinienNichtAuf()
    {
        var line = await SeedFailingLineAsync();
        await FailTimesAsync(line.Id, 3);

        Assert.Null(await _kit.Jobs().ClaimNextAsync());

        // Eine zweite, noch nicht versuchte Linie holt den Kurs wieder.
        var book = await _kit.Db().Books.SingleAsync(b => b.Id == line.BookId);
        await _kit.SeedLineAsync(book, "002", title: "Neue Linie", comment: "Noch offen");
        Assert.NotNull(await _kit.Jobs().ClaimNextAsync());
    }

    [Fact]
    public async Task Uebersicht_ZaehltAufgegebeneLinien()
    {
        var line = await SeedFailingLineAsync();
        await FailTimesAsync(line.Id, 3);

        var dto = (await _kit.Jobs().GetOverviewAsync(line.BookId!.Value, null, true))!;
        var de = Assert.Single(dto.Languages, l => l.Language == "de");
        Assert.Equal(1, de.LinesUntranslatable);
        Assert.Equal(0, de.LinesTranslated);

        var admin = await _kit.Jobs().GetAdminOverviewAsync();
        Assert.Equal(1, admin.Untranslatable["de"]);
    }

    [Fact]
    public async Task LinieLoeschen_RaeumtDenVermerkAb()
    {
        var line = await SeedFailingLineAsync();
        await FailTimesAsync(line.Id, 1);

        var db = _kit.Db();
        await CourseTranslationCleanup.RemoveForLinesAsync(db, db.BookPuzzles.Where(bp => bp.Id == line.Id).Select(bp => bp.Id));
        await db.SaveChangesAsync();

        Assert.Empty(await _kit.Db().CourseTranslationFailures.ToListAsync());
    }
}
