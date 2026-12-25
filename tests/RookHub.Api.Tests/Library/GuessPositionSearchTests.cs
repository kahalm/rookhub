using Chess;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Data;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services.Library;

namespace RookHub.Api.Tests.Library;

/// <summary>
/// Stellungsfilter per FEN (1.136.0): Schlüssel, Stellungsindex des Rohbestands, Suche in beiden Quellen — und vor allem
/// Zugumstellungen, die der Zugfolgen-Baum nicht findet.
/// </summary>
public class GuessPositionSearchTests : IDisposable
{
    /// <summary>Maróczy-Aufbau mit Nc2 — die Beispielstellung des Wunsches (Schwarz am Zug, Zug 9).</summary>
    private const string Maroczy = "r1bqk2r/pp1nppbp/2np2p1/8/2P1P3/2N5/PPN1BPPP/R1BQ1RK1 b kq - 0 9";
    // Zwei Zugfolgen, die nach 17 Halbzügen in der Beispielstellung stehen (Zugumstellung), danach verschieden weiter.
    private const string MaroczyA = "e4 c5 Nf3 Nc6 d4 cxd4 Nxd4 g6 c4 Bg7 Nc2 d6 Be2 Nf6 Nc3 Nd7 O-O Nc5";
    private const string MaroczyB = "c4 c5 Nc3 g6 e4 Bg7 Nf3 Nc6 d4 cxd4 Nxd4 d6 Nc2 Nf6 Be2 Nd7 O-O a5";

    private readonly AppDbContext _db;
    private readonly GuessPositionSearch _search;

    public GuessPositionSearchTests()
    {
        var options = new DbContextOptionsBuilder<AppDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options;
        _db = new AppDbContext(options);
        _search = new GuessPositionSearch(_db);
    }

    public void Dispose() => _db.Dispose();

    private async Task<LibraryGame> LibraryAsync(string line, LibraryGameStatus status = LibraryGameStatus.New)
    {
        var g = new LibraryGame { Pgn = "x", OpeningLine = line, Status = status };
        _db.LibraryGames.Add(g);
        await _db.SaveChangesAsync();
        return g;
    }

    private async Task IndexAllAsync()
    {
        var indexer = new LibraryPositionIndexer(_db);
        while ((await indexer.IndexBatchAsync()).Games > 0) { }
    }

    /// <summary>Eine freigegebene, fertig gerechnete Analyse mit echten Stellungszeilen (FEN VOR jedem Zug).</summary>
    private async Task<GameAnalysis> AnalysisAsync(string sanLine, bool isPublic = true,
        GameAnalysisStatus status = GameAnalysisStatus.Done)
    {
        var g = new GameAnalysis
        {
            UserId = 1, Pgn = "x", StartFen = "s", TargetDepth = 20, MultiPv = 5, IsPublic = isPublic, Status = status,
            OpeningLine = sanLine, Title = sanLine,
        };
        var board = new ChessBoard();
        var ply = 0;
        foreach (var san in sanLine.Split(' '))
        {
            var fen = board.ToFen();
            Assert.True(board.Move(san), san);
            g.Positions.Add(new GameAnalysisPosition
            {
                Ply = ply++, Fen = fen, GameMoveUci = "x", GameMoveSan = san + (san.StartsWith('N') ? "+" : ""),
                CandidatesJson = "[]",
            });
        }
        _db.GameAnalyses.Add(g);
        await _db.SaveChangesAsync();
        return g;
    }

    // ── Schlüssel ─────────────────────────────────────────────────────────

    [Fact]
    public void Key_ohneZaehlerUndEp_rochadeAmBrettGeprueft()
    {
        Assert.Equal("r1bqk2r/pp1nppbp/2np2p1/8/2P1P3/2N5/PPN1BPPP/R1BQ1RK1 b kq", GuessPositionKey.Of(Maroczy));
        // Ein Editor schreibt „KQkq" über jede Stellung: Weiß hat rochiert, also bleibt nur „kq".
        Assert.Equal(GuessPositionKey.Of(Maroczy),
            GuessPositionKey.Of("r1bqk2r/pp1nppbp/2np2p1/8/2P1P3/2N5/PPN1BPPP/R1BQ1RK1 b qkQK e3 4 20"));
        Assert.Equal(GuessPositionKey.StartKey, GuessPositionKey.Of("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"));
    }

    [Theory]
    [InlineData("")]
    [InlineData("hallo")]
    [InlineData("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP w KQkq - 0 1")]          // nur 7 Reihen
    [InlineData("rnbq1bnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1")]  // kein schwarzer König
    [InlineData("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR x KQkq - 0 1")]  // Zugrecht
    public void Key_unbrauchbareFen_null(string fen) => Assert.Null(GuessPositionKey.Of(fen));

    [Fact]
    public async Task Branch_unbrauchbareFen_400()
        => await Assert.ThrowsAsync<DomainValidationException>(() => _search.BranchAsync("kein fen", false));

    // ── Index ─────────────────────────────────────────────────────────────

    [Fact]
    public void Build_zugumstellung_gleicherSchluessel()
    {
        var a = LibraryPositionIndexer.Build("d4 Nf6 c4 e6");
        var b = LibraryPositionIndexer.Build("c4 e6 d4 Nf6");
        Assert.Equal(4, a.Count);
        Assert.Equal(a[3].KeyHash, b[3].KeyHash);
        Assert.NotEqual(a[1].KeyHash, b[1].KeyHash);
        Assert.Equal("Nf6", a[0].NextSan);
        Assert.Null(a[3].NextSan);
        Assert.Equal((short)1, a[0].Ply);
    }

    [Fact]
    public void Build_unmoeglicherZug_endetDort()
    {
        var e = LibraryPositionIndexer.Build("e4 e5 Ke3 Nc6");
        Assert.Equal(2, e.Count);
    }

    [Fact]
    public async Task IndexBatch_setztFassung_undBautNeuOhneDoppelte()
    {
        var g = await LibraryAsync("e4 e5 Nf3");
        var ohne = await LibraryAsync(null!);
        await IndexAllAsync();

        Assert.Equal(3, await _db.LibraryGamePositions.CountAsync(p => p.LibraryGameId == g.Id));
        Assert.All(await _db.LibraryGames.ToListAsync(), x => Assert.Equal(LibraryPositionIndexer.CurrentVersion, x.PositionsVersion));
        Assert.Equal(0, await new LibraryPositionIndexer(_db).PendingAsync());

        // Zeile geändert → Fassung 0 → neu indiziert, die alten Zeilen sind weg.
        var row = await _db.LibraryGames.SingleAsync(x => x.Id == g.Id);
        row.OpeningLine = "d4 d5";
        row.PositionsVersion = 0;
        await _db.SaveChangesAsync();
        _db.ChangeTracker.Clear();
        await IndexAllAsync();

        Assert.Equal(2, await _db.LibraryGamePositions.CountAsync(p => p.LibraryGameId == g.Id));
        Assert.Equal(0, await _db.LibraryGamePositions.CountAsync(p => p.LibraryGameId == ohne.Id));
    }

    [Fact]
    public async Task Worker_RunOnce_indiziertBisNichtsMehrAnsteht()
    {
        for (var i = 0; i < 3; i++) await LibraryAsync("e4 c5");
        var n = await LibraryPositionIndexWorker.RunOnceAsync(new LibraryPositionIndexer(_db), NullLogger.Instance,
            TimeSpan.FromSeconds(30), CancellationToken.None);
        Assert.Equal(3, n);
        Assert.Equal(0, await LibraryPositionIndexWorker.RunOnceAsync(new LibraryPositionIndexer(_db), NullLogger.Instance,
            TimeSpan.FromSeconds(30), CancellationToken.None));
    }

    // ── Suche im Rohbestand ───────────────────────────────────────────────

    [Fact]
    public async Task Branch_alle_findetZugumstellungen_undZaehltFortsetzungen()
    {
        await LibraryAsync(MaroczyA);
        await LibraryAsync(MaroczyB);
        await LibraryAsync("e4 e5 Nf3 Nc6");                                   // geht nicht durch
        await LibraryAsync(MaroczyA, LibraryGameStatus.Duplicate);             // zählt nicht
        await LibraryAsync(MaroczyA, LibraryGameStatus.OnDemand);              // zählt nicht
        await IndexAllAsync();

        // Nach 17 Halbzügen stehen beide in der Beispielstellung (Schwarz am Zug, Weiß hat rochiert).
        var fen = FenAfter(MaroczyA, 17);
        Assert.Equal(GuessPositionKey.Of(Maroczy), GuessPositionKey.Of(fen));
        Assert.Equal(GuessPositionKey.Of(fen), GuessPositionKey.Of(FenAfter(MaroczyB, 17)));

        var ast = await _search.BranchAsync(fen, onlyPlayable: false);

        Assert.Equal(2, ast.Total);
        Assert.Equal(GuessPositionKey.Of(fen), ast.Fen);
        Assert.Equal(0, ast.IndexPending);
        Assert.Equal(2, ast.Moves.Count);
        Assert.Contains(ast.Moves, m => m.San == "Nc5" && m.Games == 1);
        Assert.Contains(ast.Moves, m => m.San == "a5" && m.Games == 1);

        var count = await _search.CountAsync(fen);
        Assert.Equal(2, count.Library);
        Assert.Equal(0, count.Playable);
    }

    [Fact]
    public async Task Branch_alle_nennt_nochNichtIndizierte()
    {
        await LibraryAsync(MaroczyA);
        var ast = await _search.BranchAsync(Maroczy, onlyPlayable: false);
        Assert.Equal(0, ast.Total);
        Assert.Equal(1, ast.IndexPending);
    }

    [Fact]
    public async Task Beispielstellung_findetDieHauptzeile()
    {
        await LibraryAsync(MaroczyA);
        await IndexAllAsync();
        var count = await _search.CountAsync(Maroczy);
        Assert.Equal(1, count.Library);
    }

    [Fact]
    public async Task Bestandssuche_mitFen_listetNurPartienDurchDieStellung()
    {
        var a = await LibraryAsync(MaroczyA);
        var b = await LibraryAsync(MaroczyB);
        await LibraryAsync("d4 d5");
        await IndexAllAsync();

        var page = await TestServices.LibraryGames(_db).SearchAsync(0, null, null, null, 1, 25,
            line: null, byPosition: true, fen: Maroczy);

        Assert.Equal(2, page.Total);
        Assert.Equal(new[] { a.Id, b.Id }.OrderBy(x => x), page.Items.Select(i => i.Id).OrderBy(x => x));
    }

    // ── Suche unter den spielbaren Partien ────────────────────────────────

    [Fact]
    public async Task Branch_gerechnete_findetZugumstellungen_nurFreigegebenUndFertig()
    {
        var a = await AnalysisAsync(MaroczyA);
        var b = await AnalysisAsync(MaroczyB);
        await AnalysisAsync(MaroczyA, isPublic: false);
        await AnalysisAsync(MaroczyA, status: GameAnalysisStatus.Running);
        await AnalysisAsync("d4 d5 c4");

        var fen = Maroczy;
        var ast = await _search.BranchAsync(fen, onlyPlayable: true);

        Assert.Equal(2, ast.Total);
        Assert.Contains(ast.Moves, m => m.San == "Nc5" && m.Games == 1);   // „Nc5+" → „Nc5" (Normalize)
        Assert.Contains(ast.Moves, m => m.San == "a5" && m.Games == 1);

        var list = await TestServices.GameAnalyses(_db).ListPublicAsync(fen: fen);
        Assert.Equal(new[] { a.Id, b.Id }.OrderBy(x => x), list.Select(x => x.Id).OrderBy(x => x));

        Assert.Equal(2, (await _search.CountAsync(fen)).Playable);
    }

    private static string FenAfter(string line, int plies)
    {
        var board = new ChessBoard();
        foreach (var san in line.Split(' ').Take(plies)) Assert.True(board.Move(san), san);
        return board.ToFen();
    }
}
