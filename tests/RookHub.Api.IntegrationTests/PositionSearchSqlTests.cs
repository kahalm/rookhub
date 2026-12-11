using Chess;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Models;
using RookHub.Api.Services.Ebooks;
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

    /// <summary>„In welchen Büchern?" über Buchpartien (1.142.0) gegen MariaDB: INSERT IGNORE + ExecuteDelete/Update des
    /// Indexers, GroupBy mit COUNT(DISTINCT) und die Existenz-Prüfung als Unterabfrage, Aufräumen gelöschter Bücher.</summary>
    [MySqlFact]
    public async Task BookGames_IndexAndSearch_WorkOnMariaDb()
    {
        int userId, bookId, goneId;
        await using (var db = fixture.Schema.NewContext())
        {
            var user = new AppUser { Username = "pg", PasswordHash = "x" };
            db.AppUsers.Add(user);
            await db.SaveChangesAsync();
            userId = user.Id;
            var book = new Ebook { Title = "Danish Dynamite", Author = "A", OwnerUserId = user.Id };
            var gone = new Ebook { Title = "Weg", Author = "B", OwnerUserId = user.Id };
            db.Ebooks.AddRange(book, gone);
            await db.SaveChangesAsync();
            bookId = book.Id; goneId = gone.Id;
            var g1 = new EbookGame { EbookId = book.Id, White = "Linden", Black = "Maczuski", Date = "1863", Moves = "e4 e5 d4 exd4 c3 dxc3 Bc4 cxb2 Bxb2 Bb4+" };
            db.EbookGames.AddRange(g1,
                new EbookGame { EbookId = book.Id, Moves = "c3 e5 d4 exd4 e4 dxc3 Nxc3" },               // Zugumstellung
                new EbookGame { EbookId = book.Id, Moves = "Kf3", StartFen = "8/8/4k3/8/8/4K3/4P3/8 w - - 0 43" },
                new EbookGame { EbookId = gone.Id, Moves = "e4 e5 d4 exd4 c3 dxc3" });
            await db.SaveChangesAsync();
            db.EbookDiagrams.Add(new EbookDiagram { EbookId = book.Id, Page = 13, Fen = "8/8/8/8/8/8/8/8 w - - 0 1", GameId = g1.Id, GamePly = 4 });
            await db.SaveChangesAsync();
            var indexer = new EbookGamePositionIndexer(db);
            while ((await indexer.IndexBatchAsync()).Games > 0) { }
            Assert.Equal(0, await indexer.PendingAsync());
        }

        await using (var db = fixture.Schema.NewContext())
        {
            var res = await new PositionBookSearch(db).SearchAsync(userId, false, FenAfter("e4 e5 d4 exd4 c3 dxc3"), default);
            Assert.Equal(2, res.TotalBooks);
            var b = res.Books.Single(x => x.EbookId == bookId);
            Assert.Equal(2, b.GameHits);
            Assert.Equal(13, b.Games[0].Page);
            Assert.Equal(1863, b.Games[0].Year);
            var frag = await new PositionBookSearch(db).SearchAsync(userId, false, "8/8/4k3/8/8/4K3/4P3/8 w - - 0 43", default);
            Assert.Equal(0, Assert.Single(frag.Books).Games[0].Ply);

            db.Ebooks.Remove(db.Ebooks.Single(x => x.Id == goneId));                    // Partien per Kaskade, Index nicht
            await db.SaveChangesAsync();
            Assert.Equal(1, await new EbookGamePositionIndexer(db).PurgeDeletedBooksAsync());
            Assert.False(await db.EbookGamePositions.AnyAsync(p => p.EbookId == goneId));
        }
    }
}

public sealed class PositionSearchSqlFixture() : MariaDbClassFixture("posearch", withApp: false);
