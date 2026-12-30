using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Engines;
using RookHub.Api.DTOs.Repertoires;
using RookHub.Api.Models;
using RookHub.Api.Services.Courses;
using RookHub.Api.Services.Engines;
using RookHub.Api.Services.Repertoires;
using RookHub.Api.Services.Social;
using Xunit;

namespace RookHub.Api.IntegrationTests;

/// <summary>Erneutes Holen eines Kurses und erneutes Öffnen einer Partie gegen ECHTES MariaDB: eindeutige LineId, Fremdschlüssel
/// des Fortschritts, LONGTEXT-Vergleiche.</summary>
public class CourseReimportSqlTests(CourseReimportSqlFixture fixture) : IAsyncLifetime, IClassFixture<CourseReimportSqlFixture>
{
    public Task InitializeAsync() => fixture.ResetAsync();
    public Task DisposeAsync() => Task.CompletedTask;

    private static string Game(int lesson, string round, string title, string moves, string? order = null)
        => $"[Event \"Kurs\"]\n[Round \"{round}\"]\n[White \"{title}\"]\n[Black \"Kapitel 1\"]\n[Result \"*\"]\n"
            + $"[ChesslyLessonId \"0b5c4d1e-2222-4f9b-9a51-{lesson:d12}\"]\n[ChesslyLine \"1\"]\n"
            + (order is null ? "" : $"[ChesslyOrder \"{order}\"]\n") + $"\n{moves} *\n";

    private const string LineA = "1. e4 e5 2. Nf3 Nc6 3. Bb5", LineB = "1. d4 d5 2. c4 e6 3. Nc3", LineNew = "1. Nf3 d5 2. g3 Nf6 3. Bg2";

    private async Task<ExternalCourseImportResultDto> ImportAsync(int userId, params string[] games)
    {
        await using var db = fixture.Schema.NewContext();
        var notifications = new NotificationService(db);
        var repertoires = new RepertoireService(db, new RepertoireAnalyzeService(db, new MemoryCache(new MemoryCacheOptions())),
            new FriendService(db, notifications), notifications);
        return await new ExternalCourseImportService(db, repertoires, new PgnImportService(db)).ImportAsync(userId,
            new ExternalCourseImportInputDto
            {
                Source = "chessly", CourseId = "kurs-1", CourseName = "Kurs", Kind = "tactics", Target = "course", Pgn = string.Join("\n", games),
            });
    }

    private async Task<int> NewUserAsync(string name)
    {
        await using var db = fixture.Schema.NewContext();
        var user = new AppUser { Username = name, PasswordHash = "x" };
        db.AppUsers.Add(user);
        await db.SaveChangesAsync();
        return user.Id;
    }

    [MySqlFact]
    public async Task InsertedLesson_IsAdded_AndEveryLineKeepsItsRowAndProgress_OnMariaDb()
    {
        var userId = await NewUserAsync("reimport");
        var first = await ImportAsync(userId, Game(1, "1.1", "A", LineA), Game(2, "2.1", "B", LineB));
        int rowB;
        await using (var db = fixture.Schema.NewContext())
        {
            rowB = (await db.BookPuzzles.SingleAsync(p => p.BookId == first.CourseId && p.Title == "B")).Id;
            db.CoursePuzzleResults.Add(new CoursePuzzleResult { UserId = userId, BookId = first.CourseId!.Value, BookPuzzleId = rowB });
            await db.SaveChangesAsync();
        }

        // Die Nummer der neuen Lektion ist schon vergeben; ihre Stelle im Kurs steht in ChesslyOrder.
        var again = await ImportAsync(userId, Game(1, "1.1", "A", LineA, "1.1"), Game(3, "2.1", "Neu", LineNew, "2.1"), Game(2, "2.1", "B", LineB, "3.1"));

        await using var fresh = fixture.Schema.NewContext();
        var lines = await fresh.BookPuzzles.AsNoTracking().Where(p => p.BookId == first.CourseId).OrderBy(p => p.Round).ToListAsync();
        Assert.Equal(first.CourseId, again.CourseId);
        Assert.Equal((1, 0), (again.Added, again.Kept));
        Assert.Equal(new[] { "A", "Neu", "B" }, lines.Select(l => l.Title));
        Assert.Equal(rowB, lines[2].Id);
        Assert.StartsWith("d2d4", lines[2].Moves);
        Assert.Equal(rowB, (await fresh.CoursePuzzleResults.SingleAsync(r => r.UserId == userId)).BookPuzzleId);

        // Unvollständig: B fehlt und bleibt.
        var partial = await ImportAsync(userId, Game(1, "1.1", "A", LineA, "1.1"), Game(3, "2.1", "Neu", LineNew, "2.1"));
        Assert.Equal((0, 1), (partial.Added, partial.Kept));
        Assert.Equal(3, await fresh.BookPuzzles.CountAsync(p => p.BookId == first.CourseId));
    }

    [MySqlFact]
    public async Task ExportAndReprocess_AfterShiftedRounds_EveryLineKeepsItsGameAndRow_OnMariaDb()
    {
        var userId = await NewUserAsync("reexport");
        var a = Game(1, "1.1", "A", LineA);
        var b = Game(2, "2.1", "B", LineB);
        await ImportAsync(userId, a, b);
        var course = (await ImportAsync(userId, a, Game(3, "2.1", "Neu", LineNew), b)).CourseId!.Value;

        async Task<List<(int, string, string?, string)>> LinesAsync()
        {
            await using var db = fixture.Schema.NewContext();
            return (await db.BookPuzzles.AsNoTracking().Where(p => p.BookId == course).OrderBy(p => p.Id).ToListAsync())
                .Select(p => (p.Id, p.LineId, p.Title, p.Moves)).ToList();
        }
        var before = await LinesAsync();
        Assert.Equal(3, before.Count);

        await using (var db = fixture.Schema.NewContext())
        {
            var export = new CoursePgnExportService(db);
            foreach (var (id, _, title, _) in before)
                Assert.Contains($"[White \"{title}\"]", (await export.GetLinePgnAsync(userId, course, id, false)).Pgn);
            Assert.Equal(3, ExternalCourseImportService.CountEventHeaders((await export.GetBookPgnAsync(userId, course, false)).Pgn));
        }

        await using (var db = fixture.Schema.NewContext())
        {
            // Dieselbe Datei über den gewöhnlichen Import: nichts Neues. Danach die Neu-Aufbereitung aus dem gespeicherten Text.
            var book = await db.Books.Include(x => x.Source).SingleAsync(x => x.Id == course);
            var again = await new PgnImportService(db).ImportFileAsync(book.FileName, book.Source.SourcePgn!, default, playFromStartPosition: true);
            Assert.Equal((0, 3), (again.Imported, again.Skipped));
            await db.Books.Where(x => x.Id == course).ExecuteUpdateAsync(x => x.SetProperty(y => y.ImportVersion, 0));
        }
        await using (var db = fixture.Schema.NewContext())
            await new PgnImportService(db).ReprocessFromStoredSourceAsync(course, playFromStartPosition: true, default);
        Assert.Equal(before, await LinesAsync());
    }

    [MySqlFact]
    public async Task SameGameOpenedAgain_LeavesTheRicherAnalysisAlone_OnMariaDb()
    {
        var userId = await NewUserAsync("history");
        const string start = PgnImportService.StartPositionFen;
        AnalysisTreeNodeDto Node(int parent, string uci, string? comment = null) => new() { P = parent, U = uci, C = comment };
        async Task<AnalysisHistoryEntryDto> SaveAsync(params AnalysisTreeNodeDto[] nodes)
        {
            await using var db = fixture.Schema.NewContext();
            return await new AnalysisHistoryService(db).SaveAsync(userId,
                new SaveAnalysisHistoryRequest { StartFen = start, Tree = new AnalysisTreeDto { N = [.. nodes] }, Current = 1 });
        }

        var rich = await SaveAsync(Node(-1, "d2d4", "Plan: c4"), Node(0, "d7d5"), Node(0, "g8f6"));
        var plain = await SaveAsync(Node(-1, "d2d4"), Node(0, "d7d5"));
        var plainAgain = await SaveAsync(Node(-1, "d2d4"), Node(0, "d7d5"));

        Assert.NotEqual(rich.Id, plain.Id);
        Assert.Equal(plain.Id, plainAgain.Id);
        await using var fresh = fixture.Schema.NewContext();
        var stored = await new AnalysisHistoryService(fresh).GetAsync(userId, rich.Id);
        Assert.Equal(3, stored!.Tree!.N!.Count);
        Assert.Equal("Plan: c4", stored.Tree.N[0].C);
    }
}

public sealed class CourseReimportSqlFixture() : MariaDbClassFixture("reimport", withApp: false);
