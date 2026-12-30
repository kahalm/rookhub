using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Ebooks;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services.Ebooks;

namespace RookHub.Api.Tests.Ebooks;

/// <summary>Eigene Kalkulation am E-Book-Diagramm im Konto (1.019.0) — vorher nur im localStorage, beim Abmelden weg.</summary>
public class EbookCalcServiceTests : IDisposable
{
    private readonly AppDbContext _db;
    private readonly EbookCalcService _svc;

    public EbookCalcServiceTests()
    {
        _db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        _svc = new EbookCalcService(_db);
    }

    public void Dispose() => _db.Dispose();

    private async Task<(int user, int other, int ebook, int diagram, int foreignEbook, int foreignDiagram)> SeedAsync()
    {
        var u = new AppUser { Username = "a", PasswordHash = "h" };
        var o = new AppUser { Username = "b", PasswordHash = "h" };
        _db.AppUsers.AddRange(u, o);
        await _db.SaveChangesAsync();
        var mine = new Ebook { Title = "Mein", OwnerUserId = u.Id, Source = EbookSource.Upload, DiagramState = EbookDiagramState.Done };
        var foreign = new Ebook { Title = "Fremd", OwnerUserId = o.Id, Source = EbookSource.Upload, DiagramState = EbookDiagramState.Done };
        _db.Ebooks.AddRange(mine, foreign);
        await _db.SaveChangesAsync();
        var d1 = new EbookDiagram { EbookId = mine.Id, Page = 1, Fen = "8/8/8/8/8/8/8/K6k w - - 0 1" };
        var d2 = new EbookDiagram { EbookId = foreign.Id, Page = 1, Fen = "8/8/8/8/8/8/8/K6k w - - 0 1" };
        _db.EbookDiagrams.AddRange(d1, d2);
        await _db.SaveChangesAsync();
        return (u.Id, o.Id, mine.Id, d1.Id, foreign.Id, d2.Id);
    }

    [Fact]
    public async Task SetAndGet_OwnDiagram_RoundTrips_OlderDoesNotOverwrite()
    {
        var s = await SeedAsync();
        Assert.Null(await _svc.GetAsync(s.user, false, s.ebook, s.diagram));
        await _svc.SetAsync(s.user, false, s.ebook, s.diagram, new EbookCalcDto { Tree = "T2", At = 200 });
        var r = await _svc.SetAsync(s.user, false, s.ebook, s.diagram, new EbookCalcDto { Tree = "T1", At = 100 });
        Assert.Equal("T2", r.Tree);
        Assert.Equal("T2", (await _svc.GetAsync(s.user, false, s.ebook, s.diagram))!.Tree);
        // Ein anderer Nutzer sieht den Stand nicht (und darf das fremde Buch gar nicht).
        await Assert.ThrowsAsync<NotFoundException>(() => _svc.GetAsync(s.other, false, s.ebook, s.diagram));
    }

    [Fact]
    public async Task Set_ForeignOrMismatchedDiagram_NotFound_InvalidBody_400()
    {
        var s = await SeedAsync();
        await Assert.ThrowsAsync<NotFoundException>(() => _svc.SetAsync(s.user, false, s.foreignEbook, s.foreignDiagram, new EbookCalcDto { Tree = "x", At = 1 }));
        await Assert.ThrowsAsync<NotFoundException>(() => _svc.SetAsync(s.user, false, s.ebook, s.foreignDiagram, new EbookCalcDto { Tree = "x", At = 1 }));
        await Assert.ThrowsAsync<DomainValidationException>(() => _svc.SetAsync(s.user, false, s.ebook, s.diagram,
            new EbookCalcDto { Tree = new string('x', EbookCalcService.MaxTreeLength + 1), At = 1 }));
        await Assert.ThrowsAsync<DomainValidationException>(() => _svc.SetAsync(s.user, false, s.ebook, s.diagram, new EbookCalcDto { Tree = "x", At = 0 }));
    }

    [Fact]
    public async Task SetMany_SkipsForeignAndInvalid()
    {
        var s = await SeedAsync();
        var saved = await _svc.SetManyAsync(s.user, false, [
            new EbookCalcBulkItemDto { DiagramId = s.diagram, Tree = "B", At = 5 },
            new EbookCalcBulkItemDto { DiagramId = s.foreignDiagram, Tree = "F", At = 5 },
            new EbookCalcBulkItemDto { DiagramId = 99999, Tree = "X", At = 5 },
        ]);
        Assert.Equal((s.diagram, 5L, false, null), (Assert.Single(saved).DiagramId, saved[0].At, saved[0].Merged, saved[0].Tree));
        Assert.Equal("B", (await _svc.GetAsync(s.user, false, s.ebook, s.diagram))!.Tree);
        Assert.False(await _db.EbookDiagramCalcs.AnyAsync(c => c.DiagramId == s.foreignDiagram));
        await Assert.ThrowsAsync<DomainValidationException>(() => _svc.SetManyAsync(s.user, false,
            Enumerable.Range(0, EbookCalcService.MaxBulk + 1).Select(_ => new EbookCalcBulkItemDto { DiagramId = s.diagram, Tree = "x", At = 1 }).ToList()));
    }

    // ── Zwei Stände treffen zusammen ─────────────────────────────────────────────────────────────

    private const string Fen = "8/8/8/8/8/8/8/K6k w - - 0 1";

    /// <summary>Baum aus Linien (UCI, durch Leerzeichen); Ids wie sie ein Gerät vergibt (ab <paramref name="firstId"/>).</summary>
    private static string Tree(string[] lines, int firstId = 1, string fen = Fen, string? comment = null)
    {
        var nodes = new List<(int Id, int? Parent, string Uci, List<int> Children)> { (0, null, "", []) };
        foreach (var line in lines)
        {
            var at = 0;
            foreach (var uci in line.Split(' '))
            {
                var hit = nodes[at].Children.Select(c => nodes.FindIndex(n => n.Id == c)).Where(i => nodes[i].Uci == uci).Cast<int?>().FirstOrDefault();
                if (hit is int known) { at = known; continue; }
                var id = firstId++;
                nodes[at].Children.Add(id);
                nodes.Add((id, nodes[at].Id, uci, []));
                at = nodes.Count - 1;
            }
        }
        return System.Text.Json.JsonSerializer.Serialize(new
        {
            version = 1, startFen = fen, rootId = 0, nextId = firstId,
            nodes = nodes.Select((n, i) => new { id = n.Id, parentId = n.Parent, san = n.Uci, uci = n.Uci, fen = "f", comment = i == nodes.Count - 1 ? comment : null, childIds = n.Children }),
        });
    }

    /// <summary>Linien eines Baums als Zugfolgen.</summary>
    private static string[] Lines(string json)
    {
        using var doc = System.Text.Json.JsonDocument.Parse(json);
        var nodes = doc.RootElement.GetProperty("nodes").EnumerateArray().ToDictionary(n => n.GetProperty("id").GetInt32());
        IEnumerable<string> Walk(int id, string path)
        {
            var children = nodes[id].GetProperty("childIds").EnumerateArray().Select(c => c.GetInt32()).ToList();
            return children.Count == 0 ? [path] : children.SelectMany(c => Walk(c, (path + " " + nodes[c].GetProperty("uci").GetString()).Trim()));
        }
        return Walk(doc.RootElement.GetProperty("rootId").GetInt32(), "").ToArray();
    }

    private Task<EbookCalcSavedDto> PutAsync((int user, int other, int ebook, int diagram, int, int) s, string tree, long at, long? known) =>
        _svc.SetAsync(s.user, false, s.ebook, s.diagram, new EbookCalcDto { Tree = tree, At = at, Base = known });

    [Fact]
    public async Task Set_OnTopOfStoredState_Replaces_EvenWithSlowClock()
    {
        var s = await SeedAsync();
        var first = await PutAsync(s, Tree(["a1a2 h1h2", "a1b1"]), 1000, 0);
        Assert.Equal((1000L, false), (first.At, first.Merged));

        var second = await PutAsync(s, Tree(["a1b1"]), 500, first.At);   // Linie gelöscht, Uhr geht nach

        Assert.Equal((1001L, false), (second.At, second.Merged));
        Assert.Equal(["a1b1"], Lines((await _svc.GetAsync(s.user, false, s.ebook, s.diagram))!.Tree));
    }

    [Theory]
    [InlineData(-1)]   // der Kontostand war dem Gerät nicht bekannt
    [InlineData(0)]    // … es hielt das Konto für leer
    [InlineData(900)]  // … es kannte einen früheren
    public async Task Set_StoredStateUnknownToDevice_KeepsLinesOfBoth(long known)
    {
        var s = await SeedAsync();
        await PutAsync(s, Tree(["a1a2 h1h2", "a1b1"], comment: "alt"), 1000, 0);

        var r = await PutAsync(s, Tree(["a1b1 h1g1", "a1a2 h1g2"], firstId: 7, comment: "neu"), 2000, known);

        Assert.Equal((2000L, true, false), (r.At, r.Merged, r.Rejected));
        Assert.Equal(["a1a2 h1h2", "a1a2 h1g2", "a1b1 h1g1"], Lines(r.Tree));
        Assert.Contains("alt", r.Tree);
        Assert.Contains("neu", r.Tree);
        Assert.Equal(r.Tree, (await _svc.GetAsync(s.user, false, s.ebook, s.diagram))!.Tree);
        // Dieselbe Anfrage noch einmal (Antwort verloren) ändert nichts mehr.
        Assert.Equal(Lines(r.Tree), Lines((await PutAsync(s, Tree(["a1b1 h1g1", "a1a2 h1g2"], firstId: 7, comment: "neu"), 2000, known)).Tree));
    }

    [Fact]
    public async Task Set_NotMergeable_KeepsTheStateThatFitsTheDiagram()
    {
        var s = await SeedAsync();
        var stored = Tree(["a1a2"]);
        await PutAsync(s, stored, 1000, 0);
        var r = await PutAsync(s, Tree(["e2e4"], fen: "4k3/8/8/8/8/8/4P3/4K3 w - - 0 1"), 2000, -1);
        Assert.Equal((stored, 2000L, true), (r.Tree, r.At, r.Merged));
        Assert.Equal(["e2e4"], Lines(Assert.Single(r.Previous!)));   // der andere steht daneben

        _db.EbookDiagramCalcs.Single().Tree = Tree(["e2e4"], fen: "4k3/8/8/8/8/8/4P3/4K3 w - - 0 1");
        await _db.SaveChangesAsync();
        _db.ChangeTracker.Clear();
        Assert.Equal(stored, (await PutAsync(s, stored, 2000, -1)).Tree);
    }

    // ── Berichtigte Stellung ─────────────────────────────────────────────────────────────────────

    private const string Corrected = "8/8/8/8/8/8/8/K5k1 w - - 0 1";

    private async Task CorrectDiagramAsync(int diagramId, string fen)
    {
        (await _db.EbookDiagrams.SingleAsync(d => d.Id == diagramId)).Fen = fen;
        await _db.SaveChangesAsync();
        _db.ChangeTracker.Clear();
    }

    [Theory]
    [InlineData(1000L)]   // das Gerät kannte den Kontostand
    [InlineData(null)]    // … oder sagt nichts dazu
    public async Task Set_DiagramWasCorrected_KeepsTheEarlierTree(long? known)
    {
        var s = await SeedAsync();
        var before = Tree(["a1a2 h1h2", "a1b1"]);
        await PutAsync(s, before, 1000, 0);
        await CorrectDiagramAsync(s.diagram, Corrected);

        var after = Tree(["a1b2"], fen: Corrected);
        var r = await PutAsync(s, after, 2000, known);

        Assert.Equal((after, false, false), (r.Tree, r.Merged, r.Rejected));
        Assert.Equal([before], r.Previous!);
        var got = (await _svc.GetAsync(s.user, false, s.ebook, s.diagram))!;
        Assert.Equal(after, got.Tree);
        Assert.Equal([before], got.Previous!);

        // Weitere Züge lassen ihn stehen.
        var more = await PutAsync(s, Tree(["a1b2 g1g2"], fen: Corrected), 3000, r.At);
        Assert.Equal([before], more.Previous!);
    }

    [Fact]
    public async Task Get_PositionCorrectedBack_ReturnsItsTreeAgain()
    {
        var s = await SeedAsync();
        var before = Tree(["a1a2"]);
        await PutAsync(s, before, 1000, 0);
        await CorrectDiagramAsync(s.diagram, Corrected);
        var after = Tree(["a1b2"], fen: Corrected);
        await PutAsync(s, after, 2000, 1000);
        await CorrectDiagramAsync(s.diagram, Fen);

        var got = (await _svc.GetAsync(s.user, false, s.ebook, s.diagram))!;
        Assert.Equal(before, got.Tree);
        Assert.Equal([after], got.Previous!);

        var r = await PutAsync(s, Tree(["a1a2", "a1b1"]), 3000, got.At);
        Assert.Equal(["a1a2", "a1b1"], Lines(r.Tree));
        Assert.Equal([after], r.Previous!);
    }

    [Fact]
    public async Task Set_DeviceBringsEarlierTree_IsKept_AndMergedPerPosition()
    {
        var s = await SeedAsync();
        await CorrectDiagramAsync(s.diagram, Corrected);
        var after = Tree(["a1b2"], fen: Corrected);
        EbookCalcDto Dto(long at, long known, params string[] previous) => new() { Tree = after, At = at, Base = known, Previous = [.. previous] };

        await _svc.SetAsync(s.user, false, s.ebook, s.diagram, Dto(1000, 0, Tree(["a1a2"]), "kein Baum"));
        var r = await _svc.SetAsync(s.user, false, s.ebook, s.diagram, Dto(2000, 1000, Tree(["a1b1"])));

        Assert.Equal(after, r.Tree);
        Assert.Equal(["a1a2", "a1b1"], Lines(Assert.Single(r.Previous!)));
        await Assert.ThrowsAsync<DomainValidationException>(() => _svc.SetAsync(s.user, false, s.ebook, s.diagram,
            Dto(3000, 2000, Enumerable.Repeat("x", EbookCalcService.MaxPrevious + 1).ToArray())));
    }

    [Fact]
    public async Task SetMany_DiagramWasCorrected_ReturnsTheEarlierTree()
    {
        var s = await SeedAsync();
        var before = Tree(["a1a2"]);
        await PutAsync(s, before, 1000, 0);
        await CorrectDiagramAsync(s.diagram, Corrected);
        var r = Assert.Single(await _svc.SetManyAsync(s.user, false,
            [new EbookCalcBulkItemDto { DiagramId = s.diagram, Tree = Tree(["a1b2"], fen: Corrected), At = 2000, Base = 1000 }]));
        Assert.Equal([before], r.Previous!);
    }

    [Fact]
    public async Task Set_UnreadableTree_DoesNotReplaceAReadableOne()
    {
        var s = await SeedAsync();
        var stored = Tree(["a1a2"]);
        await PutAsync(s, stored, 1000, 0);
        Assert.True((await PutAsync(s, "kaputt", 2000, 1000)).Rejected);
        Assert.Equal(stored, (await _svc.GetAsync(s.user, false, s.ebook, s.diagram))!.Tree);
    }

    [Fact]
    public void History_SplitAndJoin_RoundTrip_EvenIfACommentLooksLikeTheEnvelope()
    {
        var tree = Tree(["a1a2"], comment: ",\"previous\":[1]}");
        Assert.Equal((tree, 0), (EbookCalcHistory.Split(tree).Tree, EbookCalcHistory.Split(tree).Previous.Count));
        var (back, previous) = EbookCalcHistory.Split(EbookCalcHistory.Join(tree, [tree, Tree(["a1b1"])]));
        Assert.Equal(tree, back);
        Assert.Equal([tree, Tree(["a1b1"])], previous);
    }

    [Fact]
    public async Task Set_MergedTreeTooLarge_IsRejected_StoredStateStays()
    {
        var s = await SeedAsync();
        var stored = Tree(["a1a2"], comment: new string('x', 40_000));
        await PutAsync(s, stored, 1000, 0);
        var r = await PutAsync(s, Tree(["a1b1"], comment: new string('y', 40_000)), 2000, -1);
        Assert.True(r.Rejected);
        Assert.Equal(stored, (await _svc.GetAsync(s.user, false, s.ebook, s.diagram))!.Tree);
    }

    [Fact]
    public async Task SetMany_ReturnsMergedTree()
    {
        var s = await SeedAsync();
        await PutAsync(s, Tree(["a1a2"]), 1000, 0);
        var r = Assert.Single(await _svc.SetManyAsync(s.user, false, [new EbookCalcBulkItemDto { DiagramId = s.diagram, Tree = Tree(["a1b1"]), At = 2000, Base = -1 }]));
        Assert.True(r.Merged);
        Assert.Equal(["a1a2", "a1b1"], Lines(r.Tree!));
    }
}
