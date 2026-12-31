using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.DTOs.Courses;
using RookHub.Api.Models;
using RookHub.Api.Services.Courses;
using Xunit;

namespace RookHub.Api.IntegrationTests;

/// <summary>Linien-Editor, Kurskopie und Fortschritt von Hand gegen ECHTES MariaDB: Übersetzung der Abfragen, eindeutige LineId, Fremdschlüssel.</summary>
public class CourseEditorSqlTests(CourseEditorSqlFixture fixture) : IAsyncLifetime, IClassFixture<CourseEditorSqlFixture>
{
    public Task InitializeAsync() => fixture.ResetAsync();
    public Task DisposeAsync() => Task.CompletedTask;

    private static SaveCourseLineDto Line(string title) => new()
    {
        Title = title, Chapter = "Kapitel 1", Fen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
        Moves = ["e2e4", "e7e5", "g1f3"], StartPly = 1, AltMoves = new() { [2] = ["f1c4"] }, Comments = new() { [2] = "Greift an." },
    };

    [MySqlFact]
    public async Task CreateEditCopySolveUndo_OnMariaDb()
    {
        await using var db = fixture.Schema.NewContext();
        var user = new AppUser { Username = "autor", PasswordHash = "x" };
        db.AppUsers.Add(user);
        await db.SaveChangesAsync();
        var book = new Book { FileName = "hand.pgn", DisplayName = "Kurs", OwnerUserId = user.Id, Source = new BookSource() };
        db.Books.Add(book);
        await db.SaveChangesAsync();
        var editor = new CourseLineEditService(db, NullLogger<CourseLineEditService>.Instance);
        var progress = new CourseManualProgressService(db, new MemoryCache(new MemoryCacheOptions()), NullLogger<CourseManualProgressService>.Instance);
        var authoring = new CourseAuthoringService(db);

        var a = await editor.CreateAsync(user.Id, book.Id, Line("A"), false);
        await editor.CreateAsync(user.Id, book.Id, Line("B"), false);
        var change = Line("A2");
        change.Version = (await editor.GetAsync(user.Id, book.Id, a.Id, false)).Version;
        change.Moves.RemoveAt(2);
        change.AltMoves.Clear();
        change.StartPly = 0;
        await editor.UpdateAsync(user.Id, book.Id, a.Id, change, false);
        Assert.Equal("Kapitel 1", Assert.Single(Assert.Single(await editor.GetEditableAsync(user.Id)).Chapters));

        var solved = await progress.SetAsync(user.Id, book.Id, new SetCourseSolvedDto { Solved = true, Chapter = "Kapitel 1" }, false);
        Assert.Equal(2, solved.Changed);
        Assert.All(await authoring.GetChapterLinesAsync(user.Id, book.Id, "Kapitel 1", false), l => Assert.True(l.Solved));
        Assert.Equal((true, 2), await DetailAsync());

        var copy = await editor.CopyAsync(user.Id, book.Id, new CopyCourseDto { Name = "Kopie" }, false);
        Assert.Equal(2, await db.CoursePuzzleResults.CountAsync(r => r.BookId == copy.BookId));

        await progress.UndoAsync(user.Id, book.Id, solved.UndoToken!);
        Assert.Equal((true, 0), await DetailAsync());
        await progress.SetAsync(user.Id, copy.BookId, new SetCourseSolvedDto { Solved = false, Chapter = "Kapitel 1" }, false);
        Assert.Equal(2, await db.CourseLineResets.CountAsync(r => r.BookId == copy.BookId));

        async Task<(bool, int)> DetailAsync()
        {
            var d = await authoring.GetDetailAsync(user.Id, book.Id, false);
            return (d.CanEditLines, d.SolvedCount);
        }
    }
}

public sealed class CourseEditorSqlFixture() : MariaDbClassFixture("ceditor", withApp: false);
