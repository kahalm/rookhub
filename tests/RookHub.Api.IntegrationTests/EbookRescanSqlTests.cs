using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Ebooks;
using RookHub.Api.Models;
using RookHub.Api.Services.Ebooks;
using Xunit;

namespace RookHub.Api.IntegrationTests;

/// <summary>
/// Neue Diagramm-Erkennung und Kalkulationen gegen ECHTES MariaDB: die Fremdschlüssel löschen Kalkulationen mit ihrem Diagramm —
/// der Abgleich muss sie also vorher am selben Diagramm halten. Dazu das bedingte Schreiben gleichzeitiger Stände.
/// </summary>
public class EbookRescanSqlTests(EbookRescanSqlFixture fixture) : IAsyncLifetime, IClassFixture<EbookRescanSqlFixture>
{
    public Task InitializeAsync() => fixture.ResetAsync();
    public Task DisposeAsync() => Task.CompletedTask;

    private const string A = "8/8/8/8/8/8/8/K6k w - - 0 1";
    private const string B = "4k3/8/8/8/8/8/4P3/4K3 w - - 0 1";

    private static EbookDiagram D(int page, string fen) =>
        new() { Page = page, X = 0.1, Y = 0.1, W = 0.4, H = 0.3, Fen = fen, FontFamily = "cnn", SideKnown = true };

    private static string Tree(string uci, string fen = A) => $$$"""
        {"version":1,"startFen":"{{{fen}}}","rootId":0,"nextId":2,"nodes":[{"id":0,"parentId":null,"san":"","uci":"","fen":"{{{fen}}}","childIds":[1]},{"id":1,"parentId":0,"san":"x","uci":"{{{uci}}}","fen":"f","childIds":[]}]}
        """;

    /// <summary>Buch mit drei Diagrammen: Seite 3 und 4 mit Kalkulation, Seite 5 ohne; Seite 3 mit Partie.</summary>
    private async Task<(int User, int Book, int Kept, int Lost, int Plain, int Game)> SeedAsync()
    {
        await using var db = fixture.Schema.NewContext();
        var user = new AppUser { Username = "leser", PasswordHash = "h" };
        db.AppUsers.Add(user);
        await db.SaveChangesAsync();
        var book = new Ebook { Title = "Buch", Source = EbookSource.Upload, OwnerUserId = user.Id, DiagramState = EbookDiagramState.Pending, DiagramCount = 3 };
        db.Ebooks.Add(book);
        await db.SaveChangesAsync();
        var game = new EbookGame { EbookId = book.Id, Moves = "e4 e5", Source = "text:pdf" };
        db.EbookGames.Add(game);
        await db.SaveChangesAsync();
        var diagrams = new[] { D(3, A), D(4, B), D(5, B) };
        foreach (var d in diagrams) d.EbookId = book.Id;
        diagrams[0].GameId = game.Id; diagrams[0].GamePly = 1;
        db.EbookDiagrams.AddRange(diagrams);
        await db.SaveChangesAsync();
        foreach (var d in diagrams.Take(2)) db.EbookDiagramCalcs.Add(new EbookDiagramCalc { UserId = user.Id, DiagramId = d.Id, Tree = Tree("a1a2"), ClientAt = 1000 });
        await db.SaveChangesAsync();
        return (user.Id, book.Id, diagrams[0].Id, diagrams[1].Id, diagrams[2].Id, game.Id);
    }

    [MySqlFact]
    public async Task Rescan_KeepsDiagramIds_CalculationsAndGame_RemovesOnlyWhatNothingHangsOn()
    {
        var s = await SeedAsync();
        await using (var db = fixture.Schema.NewContext())
        {
            await using var services = new ServiceCollection().AddSingleton<AppDbContext>(db).BuildServiceProvider();
            var book = await db.Ebooks.Include(b => b.Files).SingleAsync(b => b.Id == s.Book);
            await new EbookDiagramResults(services, NullLogger.Instance).SucceededAsync(book, new EbookDiagramExtractor.Result([D(3, A), D(6, B)], true, 10), CancellationToken.None);
            Assert.Equal((EbookDiagramState.Done, 3), (book.DiagramState, book.DiagramCount));
        }
        await using var read = fixture.Schema.NewContext();
        var all = await read.EbookDiagrams.OrderBy(d => d.Page).ToListAsync();
        Assert.Equal([3, 4, 6], all.Select(d => d.Page).ToArray());
        Assert.Equal([s.Kept, s.Lost], all.Take(2).Select(d => d.Id).ToArray());
        Assert.DoesNotContain(s.Plain, all.Select(d => d.Id));
        Assert.Equal((s.Game, 1), (all[0].GameId, all[0].GamePly));
        var calcs = await read.EbookDiagramCalcs.OrderBy(c => c.DiagramId).Select(c => c.DiagramId).ToListAsync();
        Assert.Equal([s.Kept, s.Lost], calcs);
    }

    [MySqlFact]
    public async Task FailedRun_WaitsUnderRetryLease_ThenBecomesClaimable()
    {
        var s = await SeedAsync();
        await using var db = fixture.Schema.NewContext();
        var book = await db.Ebooks.SingleAsync(b => b.Id == s.Book);
        EbookDiagramLease.Postpone(db, book, DateTime.UtcNow.AddMinutes(10));
        await db.SaveChangesAsync();
        Assert.Empty(await EbookDiagramLease.Free(db.Ebooks, DateTime.UtcNow).ToListAsync());
        Assert.Null(await EbookDiagramLease.TryClaimAsync(db, s.Book, EbookDiagramLease.ServerOwner, TimeSpan.FromHours(1), CancellationToken.None));
        Assert.Single(await EbookDiagramLease.Free(db.Ebooks, DateTime.UtcNow.AddMinutes(11)).ToListAsync());
    }

    [MySqlFact]
    public async Task Calculations_WrittenAtTheSameTime_AllLinesSurvive()
    {
        var s = await SeedAsync();
        // Erst löschen: so laufen gleichzeitiges Anlegen und bedingtes Ersetzen beide mit.
        await using (var db = fixture.Schema.NewContext()) await db.EbookDiagramCalcs.Where(c => c.DiagramId == s.Kept).ExecuteDeleteAsync();
        await Task.WhenAll(new[] { "a1a2", "a1b1", "a1b2" }.Select(async uci =>
        {
            await using var db = fixture.Schema.NewContext();
            await new EbookCalcService(db).SetAsync(s.User, false, s.Book, s.Kept, new EbookCalcDto { Tree = Tree(uci), At = 5000, Base = 0 });
        }));
        await using var read = fixture.Schema.NewContext();
        var tree = (await read.EbookDiagramCalcs.SingleAsync(c => c.DiagramId == s.Kept)).Tree;
        Assert.All(new[] { "a1a2", "a1b1", "a1b2" }, uci => Assert.Contains($"\"uci\":\"{uci}\"", tree));
    }

    [MySqlFact]
    public async Task Calculation_AfterCorrectedPosition_BothTreesAreStored_EvenLargeOnes()
    {
        var s = await SeedAsync();
        await using var db = fixture.Schema.NewContext();
        var large = Tree("a1a2").Replace("\"san\":\"x\"", $"\"san\":\"x\",\"comment\":\"{new string('ü', 50_000)}\"");
        var svc = new EbookCalcService(db);
        await svc.SetAsync(s.User, false, s.Book, s.Kept, new EbookCalcDto { Tree = large, At = 2000, Base = 1000 });
        await db.EbookDiagrams.Where(d => d.Id == s.Kept).ExecuteUpdateAsync(x => x.SetProperty(d => d.Fen, B));

        var after = Tree("e2e4", B).Replace("\"san\":\"x\"", $"\"san\":\"x\",\"comment\":\"{new string('ß', 50_000)}\"");
        await svc.SetAsync(s.User, false, s.Book, s.Kept, new EbookCalcDto { Tree = after, At = 3000, Base = 2000 });

        var got = (await svc.GetAsync(s.User, false, s.Book, s.Kept))!;
        Assert.Equal(after, got.Tree);
        Assert.Equal([large], got.Previous!);
    }

    [MySqlFact]
    public async Task Rescan_BookCuratedMeanwhile_StaysAsItIs()
    {
        var s = await SeedAsync();
        await using var db = fixture.Schema.NewContext();
        await using var services = new ServiceCollection().AddSingleton<AppDbContext>(db).BuildServiceProvider();
        var book = await db.Ebooks.Include(b => b.Files).SingleAsync(b => b.Id == s.Book);
        await using (var other = fixture.Schema.NewContext()) await other.Ebooks.ExecuteUpdateAsync(x => x.SetProperty(b => b.DiagramsCurated, true));

        await new EbookDiagramResults(services, NullLogger.Instance).SucceededAsync(book, new EbookDiagramExtractor.Result([D(9, B)], true, 10), CancellationToken.None);

        await using var read = fixture.Schema.NewContext();
        Assert.Equal([3, 4, 5], await read.EbookDiagrams.OrderBy(d => d.Page).Select(d => d.Page).ToListAsync());
        Assert.True((await read.Ebooks.SingleAsync()).DiagramsCurated);
    }

    [MySqlFact]
    public async Task List_WithDiagrams_IncludesBookBeingReadAgain()
    {
        var s = await SeedAsync();
        await using var db = fixture.Schema.NewContext();
        await db.Ebooks.ExecuteUpdateAsync(x => x.SetProperty(b => b.DiagramCount, 500));
        var svc = new EbookService(db, new EbookStorage(Microsoft.Extensions.Options.Options.Create(new EbookOptions()), NullLogger<EbookStorage>.Instance), NullLogger<EbookService>.Instance);
        Assert.Equal((s.Book, "done", 500), (await svc.ListAsync(s.User, false, new EbookQuery { WithDiagrams = true })).Items.Select(b => (b.Id, b.DiagramState, b.DiagramCount)).Single());
    }
}

public sealed class EbookRescanSqlFixture() : MariaDbClassFixture("ebookrescan", withApp: false);
