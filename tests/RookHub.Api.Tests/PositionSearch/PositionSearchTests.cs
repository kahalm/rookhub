using Chess;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services.Library;
using RookHub.Api.Services.PositionSearch;

namespace RookHub.Api.Tests.PositionSearch;

/// <summary>„In welchen Partien?" / „In welchen Büchern?" am Analysebrett (1.139.0): vorhandene Stellungsindizes,
/// Zugumstellungen, Filter, Seiten und Deckel, Buch-Sichtbarkeit.</summary>
public class PositionSearchTests : IDisposable
{
    private readonly AppDbContext _db;
    private readonly PositionGameSearch _games;
    private readonly PositionBookSearch _books;

    public PositionSearchTests()
    {
        _db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        _games = new PositionGameSearch(_db);
        _books = new PositionBookSearch(_db);
    }

    public void Dispose() => _db.Dispose();

    private static string FenAfter(string line)
    {
        var b = new ChessBoard();
        foreach (var san in line.Split(' ', StringSplitOptions.RemoveEmptyEntries)) Assert.True(b.Move(san), san);
        return b.ToFen();
    }

    private async Task<LibraryGame> LibraryAsync(string line, int? whiteElo = null, int? blackElo = null, short? year = null,
        LibraryGameStatus status = LibraryGameStatus.New)
    {
        var g = new LibraryGame { Pgn = "x", OpeningLine = line, Status = status, WhiteElo = whiteElo, BlackElo = blackElo,
            PlayedYear = year, White = "W", Black = "B" };
        _db.LibraryGames.Add(g);
        await _db.SaveChangesAsync();
        return g;
    }

    private async Task IndexAllAsync()
    {
        var indexer = new LibraryPositionIndexer(_db);
        while ((await indexer.IndexBatchAsync()).Games > 0) { }
    }

    // ── Partien: Rohbestand ───────────────────────────────────────────────

    [Fact]
    public async Task Library_findsTranspositions_skipsRejectedAndDuplicates()
    {
        var a = await LibraryAsync("d4 Nf6 c4 e6 Nc3 Bb4");
        var b = await LibraryAsync("c4 e6 Nc3 Nf6 d4 Bb4");                       // Zugumstellung
        await LibraryAsync("d4 Nf6 c4 e6 Nc3 Bb4", status: LibraryGameStatus.Rejected);
        await LibraryAsync("e4 e5");
        await IndexAllAsync();

        var res = await _games.LibraryAsync(FenAfter("d4 Nf6 c4 e6 Nc3"), new(null, null, null, null), 0, 20, default);

        Assert.Equal(2, res.Total);
        Assert.Equal(new[] { b.Id, a.Id }, res.Games.Select(g => g.Id));          // neueste zuerst
        Assert.All(res.Games, g => { Assert.Equal(5, g.Ply); Assert.Equal("Bb4", g.NextSan); Assert.Null(g.Path); });
    }

    [Fact]
    public async Task Library_filtersEloAndYear_andPages()
    {
        for (int i = 0; i < 30; i++) await LibraryAsync("e4 c5 Nf3", 2000 + i * 20, 2000 + i * 20, (short)(1990 + i));
        await IndexAllAsync();
        var fen = FenAfter("e4 c5");

        var strong = await _games.LibraryAsync(fen, new(2400, null, null, null), 0, 50, default);
        Assert.Equal(10, strong.Total);                                          // 2400 … 2580
        Assert.All(strong.Games, g => Assert.True(g.WhiteElo >= 2400 && g.BlackElo >= 2400));

        var years = await _games.LibraryAsync(fen, new(null, null, 2000, 2004), 0, 50, default);
        Assert.Equal(5, years.Total);

        var p1 = await _games.LibraryAsync(fen, new(null, null, null, null), 0, 12, default);
        var p2 = await _games.LibraryAsync(fen, new(null, null, null, null), 12, 12, default);
        Assert.Equal(30, p1.Total);
        Assert.True(p1.HasMore);
        Assert.Equal(12, p2.Games.Count);
        Assert.Empty(p1.Games.Select(g => g.Id).Intersect(p2.Games.Select(g => g.Id)));
    }

    [Fact]
    public async Task Library_pageIsCapped()
    {
        for (int i = 0; i < 60; i++) await LibraryAsync("d4 d5");
        await IndexAllAsync();
        var res = await _games.LibraryAsync(FenAfter("d4"), new(null, null, null, null), 0, 500, default);
        Assert.Equal(PositionGameSearch.MaxPage, res.Games.Count);
        Assert.Equal(60, res.Total);
        Assert.True(res.HasMore);
    }

    [Fact]
    public async Task Library_invalidFen_isValidationError()
        => await Assert.ThrowsAnyAsync<Exception>(() => _games.LibraryAsync("nonsense", new(null, null, null, null), 0, 20, default));

    // ── Partien: eigene ────────────────────────────────────────────────────

    private async Task<SavedGame> OwnAsync(int userId, string line)
    {
        var a = new GameAnalysis { UserId = userId, Pgn = "x", StartFen = "s", TargetDepth = 20, MultiPv = 1, Title = line };
        var board = new ChessBoard();
        var ply = 0;
        foreach (var san in line.Split(' '))
        {
            a.Positions.Add(new GameAnalysisPosition { Ply = ply++, Fen = board.ToFen(), GameMoveUci = "x", GameMoveSan = san, CandidatesJson = "[]" });
            Assert.True(board.Move(san));
        }
        _db.GameAnalyses.Add(a);
        await _db.SaveChangesAsync();
        var s = new SavedGame { UserId = userId, Source = "lichess", Pgn = "x", ShareToken = Guid.NewGuid().ToString("N"), GameAnalysisId = a.Id, White = "Me", Black = "You" };
        _db.SavedGames.Add(s);
        await _db.SaveChangesAsync();
        return s;
    }

    [Fact]
    public async Task Mine_onlyOwnGames_withLinkToGamePage()
    {
        var mine = await OwnAsync(1, "e4 e6 d4 d5");
        await OwnAsync(1, "e4 c5 Nf3");
        await OwnAsync(2, "e4 e6 d4 d5");                                         // fremd

        var res = await _games.MineAsync(1, FenAfter("d4 e6 e4"), 0, 20, default);   // Zugumstellung

        var g = Assert.Single(res.Games);
        Assert.Equal(mine.Id, g.Id);
        Assert.Equal("/games/" + mine.Id, g.Path);
        Assert.Equal(3, g.Ply);
        Assert.Equal("d5", g.NextSan);
    }

    // ── Bücher ─────────────────────────────────────────────────────────────

    private async Task<Ebook> BookAsync(string title, int? owner, bool everyone = false)
    {
        var b = new Ebook { Title = title, Author = "A", OwnerUserId = owner };
        _db.Ebooks.Add(b);
        await _db.SaveChangesAsync();
        if (everyone)
        {
            var grp = _db.Groups.FirstOrDefault(x => x.IsEveryone) ?? _db.Groups.Add(new Group { Name = "Everyone", IsEveryone = true }).Entity;
            await _db.SaveChangesAsync();
            _db.EbookGroupAccesses.Add(new EbookGroupAccess { EbookId = b.Id, GroupId = grp.Id });
            await _db.SaveChangesAsync();
        }
        return b;
    }

    private async Task DiagramAsync(int bookId, int page, string fen, bool sideKnown = true)
    {
        _db.EbookDiagrams.Add(new EbookDiagram { EbookId = bookId, Page = page, Fen = fen, SideKnown = sideKnown, Label = page.ToString() });
        await _db.SaveChangesAsync();
    }

    [Fact]
    public async Task Books_onlyVisible_boardMustMatchExactly_sideOnlyWhenKnown()
    {
        var fen = FenAfter("e4 e5 Nf3 Nc6 Bb5");                                  // Schwarz am Zug
        var board = fen.Split(' ')[0];
        var shared = await BookAsync("Spanisch", owner: 99, everyone: true);
        var own = await BookAsync("Eigenes", owner: 1);
        var hidden = await BookAsync("Fremd", owner: 2);
        await DiagramAsync(shared.Id, 12, fen);
        await DiagramAsync(shared.Id, 3, board + " w KQkq - 0 1", sideKnown: false);   // Zugrecht unbekannt → zählt
        await DiagramAsync(shared.Id, 40, board + " w KQkq - 0 1", sideKnown: true);   // falsche Seite sicher → nicht
        await DiagramAsync(own.Id, 7, fen);
        await DiagramAsync(own.Id, 8, board.ToUpperInvariant() + " b - - 0 1");       // nur ohne Groß/Klein gleich
        await DiagramAsync(hidden.Id, 1, fen);

        var res = await _books.SearchAsync(1, manageAll: false, fen, default);

        Assert.Equal(2, res.TotalBooks);
        Assert.Equal(3, res.TotalDiagrams);
        Assert.Equal(shared.Id, res.Books[0].EbookId);                          // mehr Treffer zuerst
        Assert.Equal(new[] { 3, 12 }, res.Books[0].Diagrams.Select(d => d.Page));
        Assert.DoesNotContain(res.Books, b => b.EbookId == hidden.Id);

        var admin = await _books.SearchAsync(1, manageAll: true, fen, default);
        Assert.Equal(3, admin.TotalBooks);
    }

    [Fact]
    public async Task Books_manyHits_areCappedPerBook()
    {
        var fen = FenAfter("d4 d5 c4");
        var b = await BookAsync("Damengambit", owner: 1);
        for (int p = 1; p <= 20; p++) await DiagramAsync(b.Id, p, fen);
        var res = await _books.SearchAsync(1, false, fen, default);
        var book = Assert.Single(res.Books);
        Assert.Equal(20, book.Hits);
        Assert.Equal(PositionBookSearch.DiagramsPerBook, book.Diagrams.Count);
    }
}
