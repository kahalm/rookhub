using System.Reflection;
using System.Security.Claims;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Controllers.Engines;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Engines;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.Engines;

namespace RookHub.Api.Tests.Engines;

/// <summary>Bewertungen im Gesamtbaum: von Partie-Analyse und Lichess der tiefere, beide vor dem eigenen Wert, immer aus Sicht von Weiß.</summary>
public class PositionEvaluationServiceTests : IDisposable
{
    private const string E4 = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1";
    private const string E5 = "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2";
    private readonly AppDbContext _db = new(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
    private readonly PositionEvaluationService _svc;
    private int _ply;

    public PositionEvaluationServiceTests()
    {
        _db.AppUsers.AddRange(new AppUser { Id = 1, Username = "a", PasswordHash = "x" }, new AppUser { Id = 2, Username = "b", PasswordHash = "x" });
        _db.SaveChanges();
        _svc = new PositionEvaluationService(_db);
    }

    public void Dispose() => _db.Dispose();

    private static SavePositionEvaluationRequest Req(string fen, int? cp, int depth = 20, int? mate = null, string engine = "Stockfish 18") =>
        new() { Fen = fen, Cp = cp, Mate = mate, Depth = depth, Engine = engine };

    private async Task AnalysisAsync(string fen, string candidates, int depth, int multiPv = 1, string? engineId = null, int? nodes = null)
    {
        var analysis = new GameAnalysis { UserId = 2, MultiPv = multiPv, EngineId = engineId, TargetNodes = nodes };
        _db.GameAnalyses.Add(analysis);
        _db.GameAnalysisPositions.Add(new GameAnalysisPosition { GameAnalysis = analysis, Ply = _ply++, Fen = fen, CandidatesJson = candidates, Depth = depth });
        await _db.SaveChangesAsync();
    }

    private Task<List<PositionEvaluationDto>> FindAsync(params string[] fens) => _svc.FindAsync(1, fens, default);

    [Fact]
    public void Lookup_HasItsOwnLimitPerAccount()
    {
        Assert.Equal(RateLimitPartitions.PositionEvaluationLookupPolicy, typeof(PositionEvaluationController)
            .GetMethod(nameof(PositionEvaluationController.Lookup))!.GetCustomAttribute<EnableRateLimitingAttribute>()?.PolicyName);
        Assert.Contains($@"AddPolicy(""{RateLimitPartitions.PositionEvaluationLookupPolicy}""", StartupSource.All());

        using var limiter = PartitionedRateLimiter.Create<HttpContext, string>(c => RateLimitPartitions.PositionEvaluationLookup(c, 1));
        int Acquired(int user) => Enumerable.Range(0, RateLimitPartitions.PositionEvaluationLookupPermitPerMinute + 5).Count(_ =>
        {
            using var lease = limiter.AttemptAcquire(new DefaultHttpContext
            {
                User = new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.NameIdentifier, user.ToString())], "Test")),
            });
            return lease.IsAcquired;
        });
        Assert.Equal(RateLimitPartitions.PositionEvaluationLookupPermitPerMinute, Acquired(1));
        Assert.Equal(RateLimitPartitions.PositionEvaluationLookupPermitPerMinute, Acquired(2));
    }

    [Fact]
    public async Task Find_EnPassant_AnalysisAndOwnValueStayApart()
    {
        // So schreibt sie die Partie-Analyse: mit der Schachbibliothek der API nachgespielt.
        var board = new Chess.ChessBoard();
        foreach (var san in new[] { "Nf3", "d5", "c4", "dxc4", "d4" }) board.Move(san);
        const string with = "rnbqkbnr/ppp1pppp/8/8/2pP4/5N2/PP2PPPP/RNBQKB1R b KQkq d3 0 3";
        var without = with.Replace(" d3 ", " - ");
        await AnalysisAsync(board.ToFen(), """[{"uci":"c4d3","cp":66}]""", 22);
        await _svc.SaveAsync(1, Req(without, 20, 24), default);

        Assert.Equal([(-66, "analysis"), (20, "browser")], (await FindAsync(with, without)).Select(e => (e.Cp!.Value, e.Source)));
    }

    [Fact]
    public async Task Find_AnalysisComesFirst_FromWhitesPointOfView()
    {
        await _svc.SaveAsync(1, Req(E4, 11, 40), default);
        await _svc.SaveAsync(1, Req(E5, 22, 24), default);
        // Die Analyse nennt das En-passant-Feld, der Browser nicht; gerechnet hat sie ein anderes Konto.
        await AnalysisAsync(E4.Replace("KQkq -", "KQkq e3"), """[{"uci":"e7e5","cp":-35}]""", 22);
        await AnalysisAsync(E4, """[{"uci":"e7e5","cp":-31}]""", 26);

        var found = await FindAsync(E4, E5);

        Assert.Equal([(E4, 31, 26, "analysis", null), (E5, 22, 24, "browser", "Stockfish 18")],
            found.Select(e => (e.Fen, e.Cp!.Value, e.Depth, e.Source, e.Engine)));
    }

    [Fact]
    public async Task Find_LichessAgainstAnalysis_TheDeeperWins_BothBeforeTheOwnValue()
    {
        const string e6 = "rnbqkbnr/pppp1ppp/4p3/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2";
        const string d5 = "rnbqkbnr/ppp1pppp/8/3p4/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2";
        void Lichess(string fen, int cp, int depth) => _db.PositionEvaluations.Add(new PositionEvaluation
        {
            KeyHash = RookHub.Api.Services.Repertoires.RepertoirePositionIndexer.HashFen(fen), Cp = cp, Depth = depth,
            Engine = "Stockfish", Source = PositionEvaluationSource.Lichess, UpdatedAt = DateTime.UtcNow,
        });
        await _svc.SaveAsync(1, Req(E5, 22, 40), default);
        await _svc.SaveAsync(2, Req(e6, 99, 40), default);
        Lichess(E4, 50, 26);   // gleich tief: die Partie-Analyse
        Lichess(d5, 60, 27);
        Lichess(E5, 24, 25);
        Lichess(E5, 25, 30);   // doppelte Zeile: die Datenbank verhindert sie nicht
        Lichess(e6, 26, 31);
        await AnalysisAsync(E4, """[{"uci":"e7e5","cp":-31}]""", 26);
        await AnalysisAsync(d5, """[{"uci":"e4d5","cp":44}]""", 26);

        Assert.Equal([(31, "analysis", null), (25, "lichess", "Stockfish"), (26, "lichess", "Stockfish"), (60, "lichess", "Stockfish")],
            (await FindAsync(E4, E5, e6, d5)).Select(e => (e.Cp!.Value, e.Source, e.Engine)));
    }

    [Fact]
    public async Task Save_DoesNotTouchTheLichessValue()
    {
        _svc.MaxPerUser = 1;
        _db.PositionEvaluations.Add(new PositionEvaluation { KeyHash = 5, Cp = 1, Depth = 20, Engine = "Stockfish", Source = PositionEvaluationSource.Lichess });
        await _db.SaveChangesAsync();
        await _svc.SaveAsync(1, Req(E4, 1), default);
        await _svc.SaveAsync(1, Req(E5, 2), default);
        Assert.Single(_db.PositionEvaluations.Where(e => e.UserId == null));
        Assert.Single(_db.PositionEvaluations.Where(e => e.UserId == 1));
    }

    [Fact]
    public async Task Find_MateFromBlacksAnalysis_IsNegated()
    {
        await AnalysisAsync(E4, """[{"uci":"e7e5","mate":3}]""", 30);

        var e = Assert.Single(await FindAsync(E4));

        Assert.Equal((null, -3), (e.Cp, e.Mate));
    }

    [Fact]
    public async Task Find_IgnoresShallowForeignAndBrokenAnalyses()
    {
        const string one = """[{"uci":"e7e5","cp":-35}]""";
        await AnalysisAsync(E4, one, PositionEvaluationService.MinDepth - 1);
        await AnalysisAsync(E4, one, 30, engineId: "lc0");
        await AnalysisAsync(E4, one, 30, nodes: 1000);
        await AnalysisAsync(E4, one, 30, multiPv: 5);
        await AnalysisAsync(E4, "[]", 30);
        await AnalysisAsync(E4.ToUpperInvariant().Replace(" B ", " b "), one, 30);

        Assert.Empty(await FindAsync(E4));
    }

    [Fact]
    public async Task Save_OnlyADeeperValueReplaces_AndOnlyForTheOwnAccount()
    {
        await _svc.SaveAsync(1, Req(E4, 30, 24), default);
        await _svc.SaveAsync(1, Req(E4, 99, 20), default);
        await _svc.SaveAsync(2, Req(E4, null, 20, mate: 5), default);

        Assert.Equal((30, 24), (await FindAsync(E4)).Select(e => (e.Cp!.Value, e.Depth)).Single());

        await _svc.SaveAsync(1, Req(E4, null, 28, mate: -4), default);
        Assert.Equal((null, -4, 28), (await FindAsync(E4)).Select(e => (e.Cp, e.Mate!.Value, e.Depth)).Single());
        Assert.Equal(5, (await _svc.FindAsync(2, [E4], default)).Single().Mate);
    }

    [Fact]
    public async Task Save_OverTheLimit_DropsTheOldestOfThisAccount()
    {
        _svc.MaxPerUser = 2;
        const string e6 = "rnbqkbnr/pppp1ppp/4p3/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2";
        await _svc.SaveAsync(2, Req(E4, 1), default);
        await _svc.SaveAsync(1, Req(E4, 1), default);
        await _svc.SaveAsync(1, Req(E5, 2), default);
        await _svc.SaveAsync(1, Req(e6, 3), default);

        Assert.Equal([E5, e6], (await FindAsync(E4, E5, e6)).Select(e => e.Fen));
        Assert.Single(await _svc.FindAsync(2, [E4], default));
    }

    [Theory]
    [InlineData("kein FEN", 10, null, 20)]
    [InlineData("rnbqkbnr/pppppppp/%/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1", 10, null, 20)]
    [InlineData(E4, null, null, 20)]
    [InlineData(E4, 10, 3, 20)]
    [InlineData(E4, 30_000, null, 20)]
    [InlineData(E4, null, 0, 20)]
    [InlineData(E4, 10, null, 0)]
    public async Task Save_Impossible_IsRejected(string fen, int? cp, int? mate, int depth)
    {
        await Assert.ThrowsAsync<ArgumentException>(() => _svc.SaveAsync(1, Req(fen, cp, depth, mate), default));
        Assert.Empty(_db.PositionEvaluations);
    }

    [Fact]
    public async Task Find_RejectsWildcardsAndTooMany_AndAcceptsNothing()
    {
        await Assert.ThrowsAsync<ArgumentException>(() => FindAsync("%"));
        await Assert.ThrowsAsync<ArgumentException>(() => FindAsync(Enumerable.Repeat(E4, PositionEvaluationService.MaxFens + 1).ToArray()));
        Assert.Empty(await _svc.FindAsync(1, null, default));
    }
}
