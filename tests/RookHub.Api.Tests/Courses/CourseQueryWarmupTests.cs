using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services.Courses;
using RookHub.Api.Services.Ebooks;

namespace RookHub.Api.Tests.Courses;

/// <summary>
/// <see cref="CourseQueryWarmup"/> (1.088.1): läuft die Kurs-Abfragen nach dem Start einmal durch — mit einem beliebigen
/// Kurs und dem Nutzer 0, NUR lesend. Geprüft: er findet einen Kurs, die Schritte gelingen, und es entsteht weder
/// Fortschritt noch Versuch noch „gesehen"-Marke.
/// </summary>
public class CourseQueryWarmupTests
{
    private static ServiceProvider BuildServices(string dbName)
    {
        var services = new ServiceCollection();
        services.AddDbContext<AppDbContext>(o => o.UseInMemoryDatabase(dbName));
        services.AddScoped(sp => TestServices.Course(sp.GetRequiredService<AppDbContext>()));
        services.AddScoped<CourseCommentLocalizer>();
        services.AddScoped<CourseEbookLinker>();
        // CourseTranslationJobService fehlt bewusst: ein fehlender Schritt darf den Rest nicht aufhalten.
        return services.BuildServiceProvider();
    }

    private static async Task<int> SeedAsync(IServiceProvider sp, bool calculation = false)
    {
        using var scope = sp.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var book = new Book
        {
            FileName = "warm.pgn", DisplayName = "Warm", OwnerUserId = 7, IsCalculation = calculation,
            CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow, Source = new BookSource(),
        };
        db.Books.Add(book);
        await db.SaveChangesAsync();
        var i = 0;
        foreach (var (chapter, info) in new[] { ("A", true), ("A", false), ("A", false), ("B", false) })
            db.BookPuzzles.Add(new BookPuzzle
            {
                LineId = $"warm:{++i}", BookFileName = book.FileName, BookId = book.Id, Round = $"001.{i:000}",
                Chapter = chapter, IsInfoOnly = info,
                Fen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1", Moves = "e2e4",
            });
        await db.SaveChangesAsync();
        return book.Id;
    }

    [Fact]
    public async Task RunAsync_WarmsUpWithAnyCourse_WithoutWritingAnything()
    {
        await using var sp = BuildServices(Guid.NewGuid().ToString());
        var bookId = await SeedAsync(sp);

        var (warmed, steps) = await CourseQueryWarmup.RunAsync(sp.GetRequiredService<IServiceScopeFactory>(),
            NullLogger.Instance, CancellationToken.None);

        Assert.Equal(bookId, warmed);
        // 12 Schritte, „translations" scheitert hier mangels Dienst (nur geloggt).
        Assert.Equal(11, steps);
        using var scope = sp.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        Assert.Empty(db.CourseProgresses);
        Assert.Empty(db.CourseAttempts);
        Assert.Empty(db.CoursePuzzleResults);
        Assert.Empty(db.CourseInfoViews);
    }

    [Fact]
    public async Task RunAsync_WithoutCourses_DoesNothing()
    {
        await using var sp = BuildServices(Guid.NewGuid().ToString());
        await SeedAsync(sp, calculation: true);   // Kalkulationsbücher laufen nicht über /next

        var (warmed, steps) = await CourseQueryWarmup.RunAsync(sp.GetRequiredService<IServiceScopeFactory>(),
            NullLogger.Instance, CancellationToken.None);

        Assert.Null(warmed);
        Assert.Equal(0, steps);
    }

    [Fact]
    public async Task PickNext_ForNobody_ReturnsFirstLineInReadingOrder()
    {
        await using var sp = BuildServices(Guid.NewGuid().ToString());
        var bookId = await SeedAsync(sp);
        using var scope = sp.CreateScope();
        var course = scope.ServiceProvider.GetRequiredService<CourseService>();

        var next = await course.PickNextForWarmupAsync(CourseQueryWarmup.NobodyUserId, bookId, "sequential", null, null, 0);

        Assert.Equal("warm:1", next.Puzzle!.LineId);   // die Info-Linie vorn im Kapitel A
        Assert.Equal(2, next.Total);                      // Kapitel A: zwei Quiz-Linien
        Assert.Equal(0, next.SolvedCount);
    }
}
