using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.DTOs.Ebooks;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services.Ebooks;
using Xunit;

namespace RookHub.Api.Tests.Ebooks;

/// <summary>Übersehene Diagramme von außen anlegen: vorhandene bleiben, alles oder nichts, Partie und Lösung werden nachgespielt.</summary>
public class EbookDiagramAdderTests : IDisposable
{
    private readonly EbookTestKit _kit = new();
    public void Dispose() => _kit.Dispose();

    private const string Kings = "4k3/8/8/8/8/8/4P3/R3K3 w - - 0 1";
    private const string AfterE4E5 = "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2";

    private EbookDiagramAdder Adder()
    {
        var services = new ServiceCollection();
        services.AddSingleton(_kit.Db);
        services.AddSingleton(Microsoft.Extensions.Options.Options.Create(_kit.Options));
        return new(_kit.Db, _kit.Storage, services.BuildServiceProvider(), NullLogger<EbookDiagramAdder>.Instance);
    }

    private Task<EbookAddDiagramsResultDto> AddAsync(int bookId, params EbookAddDiagramItemDto[] items)
        => Adder().AddAsync(7, bookId, new() { Items = [.. items] });

    private static EbookAddDiagramItemDto Item(int page, double y, string fen = Kings) => new() { Page = page, X = 0.1, Y = y, W = 0.3, H = 0.2, Fen = fen, SideKnown = true };

    /// <summary>Erkanntes Buch mit einem geprüften Diagramm auf Seite 5 oben und einem ungelesenen auf Seite 6.</summary>
    private async Task<(Ebook Book, EbookDiagram Old, EbookDiagram Unread)> BookAsync()
    {
        var book = await _kit.BookAsync("Silman", null);
        book.DiagramState = book.SolutionCheckState = EbookDiagramState.Done;
        book.DiagramCount = 1; book.PageCount = 20;
        EbookDiagram New(int page, string family) => new()
        {
            EbookId = book.Id, Page = page, X = 0.1, Y = 0.1, W = 0.3, H = 0.2, Fen = Kings, FontFamily = family, SideKnown = true,
            SolutionUci = "a1a8", SolutionSource = "engine", SolutionCheck = EbookSolutionCheck.Engine, EngineEval = 700,
        };
        var (old, unread) = (New(5, "cnn"), New(6, EbookDiagramVisibility.Unread));
        _kit.Db.EbookDiagrams.AddRange(old, unread);
        await _kit.Db.SaveChangesAsync();
        return (book, old, unread);
    }

    [Fact]
    public async Task Add_NewRowsLikeSupplement_ExistingUntouched_SecondCallUnchanged()
    {
        var (book, old, _) = await BookAsync();
        // Kurs-Verweis ohne Diagramm: findet nach dem Anlegen sein Ziel.
        _kit.Db.CourseLineEbookRefs.Add(new CourseLineEbookRef { EbookId = book.Id, Page = 5, Placement = AfterE4E5.Split(' ')[0] });
        await _kit.Db.SaveChangesAsync();
        EbookAddDiagramItemDto[] items = [Item(9, 0.5), Item(5, 0.6, AfterE4E5), Item(5, 0.35)];
        items[1].Nr = 12; items[1].Label = " 7 ";

        var r = await AddAsync(book.Id, items);

        Assert.Equal((3, 3, 4), (r.Ok, r.Added, r.DiagramCount));
        var rows = await _kit.Db.EbookDiagrams.AsNoTracking().Where(d => d.EbookId == book.Id && d.FontFamily == "hand").OrderBy(d => d.Id).ToListAsync();
        Assert.Equal([(5, 0.35), (5, 0.6), (9, 0.5)], rows.Select(d => (d.Page, d.Y)));   // Lesereihenfolge, nicht Listenreihenfolge
        Assert.Equal((12, rows[1].Id), (r.Items[1].Nr, r.Items[1].DiagramId));
        Assert.Equal((AfterE4E5, "7", true, EbookSolutionCheck.Unchecked, null), (rows[1].Fen, rows[1].Label, rows[1].SideKnown, rows[1].SolutionCheck, rows[1].SolutionUci));
        Assert.Equal((4, EbookDiagramState.Done, EbookDiagramState.Pending, false, true),
            (book.DiagramCount, book.DiagramState, book.SolutionCheckState, book.DiagramSupplement, book.DiagramsCurated));
        Assert.Equal(("a1a8", EbookSolutionCheck.Engine, 700), (old.SolutionUci, old.SolutionCheck, old.EngineEval));
        Assert.Equal(rows[1].Id, (await _kit.Db.CourseLineEbookRefs.SingleAsync()).EbookDiagramId);

        var again = await AddAsync(book.Id, items);
        Assert.Equal((3, 0), (again.Unchanged, again.Added));
        Assert.All(again.Items, i => Assert.Null(i.Differs));
        Assert.Equal(rows[1].Id, again.Items[1].DiagramId);
        Assert.Equal(5, await _kit.Db.EbookDiagrams.CountAsync());
    }

    [Fact]
    public async Task DryRun_And_AnyConflict_WriteNothing()
    {
        var (book, old, unread) = await BookAsync();
        var dry = await Adder().AddAsync(7, book.Id, new() { Items = [Item(9, 0.5)], DryRun = true });
        Assert.Equal((1, 0, 1), (dry.Ok, dry.Added, dry.DiagramCount));

        var r = await AddAsync(book.Id, Item(9, 0.5), Item(5, 0.12, AfterE4E5), Item(6, 0.12), Item(5, 0.12), Item(9, 0.52));
        Assert.Equal(["ok", "conflict", "conflict", "unchanged", "invalid"], r.Items.Select(i => i.Status));
        Assert.Equal([null, old.Id, unread.Id, old.Id, null], r.Items.Select(i => i.DiagramId));
        Assert.Contains("unread", r.Items[2].Error);
        Assert.Equal(0, r.Added);
        Assert.Equal(2, await _kit.Db.EbookDiagrams.CountAsync());
        Assert.Equal((EbookDiagramState.Done, false), (book.SolutionCheckState, book.DiagramsCurated));
    }

    [Fact]
    public async Task Invalid_PageBoxFenLabelImage()
    {
        var (book, _, _) = await BookAsync();
        async Task<string?> Error(Action<EbookAddDiagramItemDto> change)
        {
            var i = Item(9, 0.5);
            change(i);
            var r = await AddAsync(book.Id, i);
            Assert.Equal(("invalid", 0), (r.Items[0].Status, r.Added));
            return r.Items[0].Error;
        }
        Assert.Contains("page 21", await Error(i => i.Page = 21));
        Assert.Contains("page 0", await Error(i => i.Page = 0));
        Assert.Contains("box", await Error(i => i.W = 0));
        Assert.Contains("box", await Error(i => i.Y = 0.9));
        Assert.Contains("king", await Error(i => i.Fen = "8/8/8/8/8/8/8/K7 w - - 0 1"));
        Assert.Contains("label", await Error(i => i.Label = new string('x', 41)));
        Assert.Contains("original EPUB", await Error(i => { i.ImageRef = "a.gif"; i.EpubChapter = 2; }));
    }

    [Fact]
    public async Task ImageRef_MustExistInChapter_AndBeFree()
    {
        var (book, old, _) = await BookAsync();
        Directory.CreateDirectory(Path.Combine(_kit.Root, "files"));
        EbookImageRefCorrectorTests.WriteEpub(Path.Combine(_kit.Root, "files/s.epub"));
        book.Files.Add(new EbookFile { Format = "epub", RelativePath = "files/s.epub", FileName = "s.epub" });
        (old.ImageRef, old.EpubChapter) = ("OPS/img/a.gif", 2);
        await _kit.Db.SaveChangesAsync();
        EbookAddDiagramItemDto With(string image, int chapter) { var i = Item(9, 0.5, AfterE4E5); i.ImageRef = image; i.EpubChapter = chapter; return i; }

        Assert.Equal("invalid", (await AddAsync(book.Id, With("OPS/img/c.gif", 2))).Items[0].Status);
        var taken = (await AddAsync(book.Id, With("OPS/img/a.gif", 2))).Items[0];
        Assert.Equal(("conflict", old.Id), (taken.Status, taken.DiagramId));
        var id = (await AddAsync(book.Id, With("OPS/img/c.gif", 3))).Items[0].DiagramId;
        var row = await _kit.Db.EbookDiagrams.AsNoTracking().SingleAsync(d => d.Id == id);
        Assert.Equal(("OPS/img/c.gif", 3, 0.3), (row.ImageRef, row.EpubChapter, row.W));
    }

    [Fact]
    public async Task Game_FoundByPosition_AmbiguousNeedsGameList()
    {
        var (book, _, _) = await BookAsync();
        EbookGame[] games = [new() { EbookId = book.Id, Moves = "e4 e5 Nf3", Source = "opus" }, new() { EbookId = book.Id, Moves = "e4 e5 f4 exf4", Source = "opus" }];
        _kit.Db.EbookGames.AddRange(games);
        await _kit.Db.SaveChangesAsync();
        EbookAddDiagramItemDto Linked(int page, string fen, string? key, int? ply) { var i = Item(page, 0.5, fen); i.GameKey = key; i.GamePly = ply; return i; }
        const string afterKingsGambit = "rnbqkbnr/pppp1ppp/8/8/4Pp2/8/PPPP2PP/RNBQKBNR w KQkq - 0 3";

        var unique = await AddAsync(book.Id, Linked(9, afterKingsGambit, "o1", 4));
        Assert.Equal(games[1].Id, unique.Items[0].GameId);
        var row = await _kit.Db.EbookDiagrams.AsNoTracking().SingleAsync(d => d.Id == unique.Items[0].DiagramId);
        Assert.Equal((games[1].Id, 4), (row.GameId, row.GamePly));

        var both = Linked(10, AfterE4E5, "o0", 2);
        Assert.Contains("2 games", (await AddAsync(book.Id, both)).Items[0].Error);
        List<EbookGameImportItem> list = [new() { Key = "o0", Moves = "e4 e5 Nf3" }, new() { Key = "o9", Moves = "d4 d5" }];
        async Task<EbookAddDiagramItemResultDto> WithList(EbookAddDiagramItemDto i) => (await Adder().AddAsync(7, book.Id, new() { Items = [i], Games = list })).Items[0];
        Assert.Contains("not in the list", (await WithList(Linked(11, AfterE4E5, "o5", 2))).Error);
        Assert.Contains("not stored", (await WithList(Linked(11, AfterE4E5, "o9", 2))).Error);
        Assert.Contains("ply 1", (await WithList(Linked(11, AfterE4E5, "o0", 1))).Error);
        Assert.Contains("together", (await WithList(Linked(11, AfterE4E5, "o0", null))).Error);
        Assert.Equal(games[0].Id, (await WithList(both)).GameId);
        Assert.Equal(2, await _kit.Db.EbookGames.CountAsync());   // keine Partie angelegt
    }

    [Fact]
    public async Task Solution_IsReplayedAndFixed_UnplayableLineBlocks()
    {
        var (book, _, _) = await BookAsync();
        var good = Item(9, 0.5);
        good.Solution = new() { Uci = "a1a8 e8d7", Text = "1.Ra8+", Page = 18 };
        var bad = Item(10, 0.5);
        bad.Solution = new() { Uci = "a1b3" };
        Assert.Contains("not playable", (await AddAsync(book.Id, good, bad)).Items[1].Error);

        var r = await AddAsync(book.Id, good);
        Assert.Equal("Ra8+ Kd7", r.Items[0].SolutionSan);
        var row = await _kit.Db.EbookDiagrams.AsNoTracking().SingleAsync(d => d.Id == r.Items[0].DiagramId);
        Assert.Equal(("a1a8 e8d7", "1.Ra8+", 18, "book", true, EbookSolutionCheck.Unchecked),
            (row.SolutionUci, row.SolutionText, row.SolutionPage, row.SolutionSource, row.SolutionFixed, row.SolutionCheck));
    }

    [Fact]
    public async Task Unchanged_NamesWhatDiffers_AndChangesNothing()
    {
        var (book, _, _) = await BookAsync();
        var game = new EbookGame { EbookId = book.Id, Moves = "e4 e5 Nf3", Source = "opus" };
        _kit.Db.EbookGames.Add(game);
        await _kit.Db.SaveChangesAsync();
        EbookAddDiagramItemDto Full(string uci, string label, bool sideKnown)
        {
            var i = Item(9, 0.5, AfterE4E5);
            (i.Label, i.SideKnown, i.GameKey, i.GamePly, i.Solution) = (label, sideKnown, "o1", 2, new() { Uci = uci });
            return i;
        }
        // Diagramm ohne Partie, Lösung und Label da: alles Mitgeschickte weicht ab.
        var bare = Item(9, 0.5, AfterE4E5);
        bare.SideKnown = false;
        var id = (await AddAsync(book.Id, bare)).Items[0].DiagramId;
        var r = (await AddAsync(book.Id, Full("g1f3", "7", true))).Items[0];
        Assert.Equal(("unchanged", id, null), (r.Status, r.DiagramId, r.Error));
        Assert.Equal(["solution", "game", "label", "sideKnown"], r.Differs);
        var row = await _kit.Db.EbookDiagrams.AsNoTracking().SingleAsync(d => d.Id == id);
        Assert.Equal((null, null, null, false), (row.SolutionUci, row.GameId, row.Label, row.SideKnown));

        // Gleiche Angaben noch einmal → nichts; Weggelassenes zählt nicht als Abweichung.
        var full = Full("g1f3", "7", true);
        full.Page = 10;
        Assert.Equal(1, (await AddAsync(book.Id, full)).Added);
        Assert.Null((await AddAsync(book.Id, full)).Items[0].Differs);
        Assert.Null((await AddAsync(book.Id, Item(10, 0.5, AfterE4E5))).Items[0].Differs);
        full.Solution!.Uci = "f1c4";
        Assert.Equal(["solution"], (await AddAsync(book.Id, full)).Items[0].Differs);
    }

    [Fact]
    public async Task WholeCall_WrongBook_PendingRecognition_NoPdf_Unknown()
    {
        var (book, _, _) = await BookAsync();
        await Assert.ThrowsAsync<DomainValidationException>(() => Adder().AddAsync(7, book.Id, new() { EbookId = book.Id + 1, Items = [Item(9, 0.5)] }));
        await Assert.ThrowsAsync<NotFoundException>(() => AddAsync(999_999, Item(9, 0.5)));
        var epub = await _kit.BookAsync("Nur EPUB", null, "epub");
        await Assert.ThrowsAsync<DomainValidationException>(() => AddAsync(epub.Id, Item(9, 0.5)));
        book.DiagramState = EbookDiagramState.Pending;
        await _kit.Db.SaveChangesAsync();
        await Assert.ThrowsAsync<ConflictException>(() => AddAsync(book.Id, Item(9, 0.5)));
    }

    /// <summary>Form der vorbereiteten Schreiblisten (23.12.): Arbeitsnotizen werden überlesen.</summary>
    [Fact]
    public void PreparedList_Deserializes()
    {
        var dto = JsonSerializer.Deserialize<EbookAddDiagramsDto>("""
            { "ebookId": 3918, "items": [ { "nr": 68, "page": 50, "x": 0.18596, "y": 0.11952, "w": 0.18397, "h": 0.29163,
              "fen": "r1bqk1nr/pp2ppbp/2np2p1/2p5/2P1P3/2N3P1/PP1P1PBP/R1BQK1NR w KQkq - 0 6", "sideKnown": true, "label": null,
              "bezeichnung": "gedruckt S. 53", "epubChapter": null, "imageRef": null, "beleg": "nach 5...d6", "gameKey": "o33", "gamePly": 10 } ] }
            """, JsonSerializerOptions.Web)!;
        var i = Assert.Single(dto.Items);
        Assert.Equal((3918, false, 68, 50, 0.29163, true, "o33", 10), (dto.EbookId, dto.DryRun, i.Nr, i.Page, i.H, i.SideKnown, i.GameKey, i.GamePly));
    }
}
