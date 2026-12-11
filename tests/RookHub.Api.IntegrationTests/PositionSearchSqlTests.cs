using Chess;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Models;
using RookHub.Api.Services.Library;
using RookHub.Api.Services.PositionSearch;
using Xunit;

namespace RookHub.Api.IntegrationTests;

/// <summary>
/// „In welchen Partien/Büchern?" (1.139.0) gegen ECHTES MariaDB: die Abfragen über den Stellungsindex des Rohbestands
/// (Distinct + Take + Count), das LIKE mit Escape auf <c>EbookDiagrams.Fen</c> samt neuem Index und der
/// Sichtbarkeitsfilter als Unterabfrage — InMemory übersetzt nichts davon.
/// </summary>
public class PositionSearchSqlTests(PositionSearchSqlFixture fixture)
    : IAsyncLifetime, IClassFixture<PositionSearchSqlFixture>
{
    public Task InitializeAsync() => fixture.ResetAsync();
    public Task DisposeAsync() => Task.CompletedTask;

    private static string FenAfter(string line)
    {
        var b = new ChessBoard();
        foreach (var s in line.Split(' ')) b.Move(s);
        return b.ToFen();
    }

    [MySqlFact]
    public async Task GamesAndBooks_WorkOnMariaDb()
    {
        int userId;
        await using (var db = fixture.Schema.NewContext())
        {
            var user = new AppUser { Username = "ps", PasswordHash = "x" };
            db.AppUsers.Add(user);
            await db.SaveChangesAsync();
            userId = user.Id;
            for (int i = 0; i < 25; i++)
                db.LibraryGames.Add(new LibraryGame { Pgn = "x", OpeningLine = i % 2 == 0 ? "d4 Nf6 c4 e6" : "c4 e6 d4 Nf6", WhiteElo = 2000 + i * 30, BlackElo = 2700, PlayedYear = (short)(2000 + i) });
            await db.SaveChangesAsync();
            var indexer = new LibraryPositionIndexer(db);
            while ((await indexer.IndexBatchAsync()).Games > 0) { }

            var book = new Ebook { Title = "Nimzo", Author = "A", OwnerUserId = user.Id };
            var foreign = new Ebook { Title = "Fremd", Author = "B" };
            db.Ebooks.AddRange(book, foreign);
            await db.SaveChangesAsync();
            var fen = FenAfter("d4 Nf6 c4 e6");
            db.EbookDiagrams.AddRange(
                new EbookDiagram { EbookId = book.Id, Page = 5, Fen = fen, SideKnown = true },
                new EbookDiagram { EbookId = book.Id, Page = 9, Fen = fen.Split(' ')[0].ToUpperInvariant() + " w - - 0 1" },
                new EbookDiagram { EbookId = foreign.Id, Page = 1, Fen = fen, SideKnown = true });
            await db.SaveChangesAsync();
        }

        await using (var db = fixture.Schema.NewContext())
        {
            var games = new PositionGameSearch(db);
            var fen = FenAfter("c4 e6 d4 Nf6");                          // Zugumstellung
            var all = await games.LibraryAsync(fen, new(null, null, null, null), 0, 10, default);
            Assert.Equal(25, all.Total);
            Assert.Equal(10, all.Games.Count);
            Assert.True(all.HasMore);
            var strong = await games.LibraryAsync(fen, new(2600, null, 2010, null), 0, 50, default);
            Assert.Equal(new[] { 24, 23, 22, 21, 20 }.Length, strong.Total);   // WhiteElo ≥ 2600 ab i = 20
            Assert.All(strong.Games, g => Assert.True(g.WhiteElo >= 2600 && g.Year >= 2010));

            var books = new PositionBookSearch(db);
            var res = await books.SearchAsync(userId, false, fen, default);
            var b = Assert.Single(res.Books);
            Assert.Equal("Nimzo", b.Title);
            Assert.Equal(1, b.Hits);                                     // Großbuchstaben-Brett ist ein anderes Brett
            Assert.Equal(5, b.Diagrams[0].Page);

            var idx = await db.Database.SqlQueryRaw<string>(
                "SELECT INDEX_NAME AS Value FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'EbookDiagrams' AND INDEX_NAME = 'IX_EbookDiagrams_Fen'").ToListAsync();
            Assert.NotEmpty(idx);
        }
    }
}

public sealed class PositionSearchSqlFixture() : MariaDbClassFixture("posearch", withApp: false);
