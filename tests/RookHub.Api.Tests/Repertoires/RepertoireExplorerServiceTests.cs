using System.Net;
using System.Text;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Data;
using RookHub.Api.DTOs;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.Repertoires;
using RookHub.Api.Services.Engines;
using RookHub.Api.Services.Accounts;
using RookHub.Api.DTOs.Repertoires;

namespace RookHub.Api.Tests.Repertoires;

/// <summary>Lochfinder-Dienst: Zugriff, Speicher, Token-Wahl, Drossel und Zeitbudget. Die Rechnung
/// selbst prüft <see cref="RepertoireReachTests"/>.</summary>
public class RepertoireExplorerServiceTests : IDisposable
{
    private const string StartKey = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq";

    /// <summary>Explorer-Antwort der Grundstellung: 1.e4 60 %, 1.d4 30 %, 1.c4 10 %.</summary>
    private const string StartJson = """
        {"white":400,"draws":200,"black":400,"moves":[
          {"uci":"e2e4","san":"e4","averageRating":1900,"white":240,"draws":120,"black":240,"game":null,"opening":{"eco":"B00","name":"King's Pawn"}},
          {"uci":"d2d4","san":"d4","averageRating":1900,"white":120,"draws":60,"black":120,"game":null,"opening":{"eco":"A40","name":"Queen's Pawn Game"}},
          {"uci":"c2c4","san":"c4","averageRating":1900,"white":40,"draws":20,"black":40,"game":null,"opening":null}]}
        """;

    private readonly AppDbContext _db;
    private readonly StubHandler _handler = new();
    /// <summary>Der lokale Explorer — eigene Leitung, eigene Antworten.</summary>
    private readonly StubHandler _localHandler = new();
    private bool _localConfigured = true;
    private readonly ManualTime _time = new(new DateTimeOffset(2026, 9, 22, 12, 0, 0, TimeSpan.Zero));
    private readonly LichessExplorerGate _gate;
    private readonly EncryptionService _encryption;
    private readonly Dictionary<string, string?> _settings = new() { ["Encryption:Key"] = "TestEncryptionKey32CharsLong!!!!" };

    public RepertoireExplorerServiceTests()
    {
        _db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        _gate = new LichessExplorerGate(_time, refillInterval: TimeSpan.Zero);   // Kontingent prüft ein eigener Test
        _encryption = new EncryptionService(new ConfigurationBuilder().AddInMemoryCollection(_settings).Build());
    }

    public void Dispose()
    {
        _db.Dispose();
        _memory.Dispose();
    }

    private readonly MemoryCache _memory = new(new MemoryCacheOptions());

    private RepertoireExplorerService Service(IMemoryCache? memory = null, RepertoireGraphGate? graphGate = null)
    {
        var config = new ConfigurationBuilder().AddInMemoryCollection(_settings).Build();
        var client = new LichessExplorerClient(
            new HttpClient(_handler) { BaseAddress = new Uri(LichessExplorerClient.BaseUrl) },
            _gate, NullLogger<LichessExplorerClient>.Instance);
        var localHttp = new HttpClient(_localHandler);
        if (_localConfigured) localHttp.BaseAddress = new Uri("http://rookhub-explorer:9002/");
        var local = new LocalExplorerClient(localHttp, NullLogger<LocalExplorerClient>.Instance);
        return new RepertoireExplorerService(_db, TestServices.Repertoire(_db), client, local, memory ?? _memory, _gate, _encryption,
            config, NullLogger<RepertoireExplorerService>.Instance, _time)
        {
            GraphGate = graphGate ?? RepertoireGraphGate.Shared,
        };
    }

    private async Task<int> AddAsync(int userId, string name, string pgn, string? color = null)
    {
        var service = TestServices.Repertoire(_db);
        var rep = await service.CreateAsync(userId, new CreateRepertoireDto { Name = name, Kind = RepertoireKind.Opening });
        using var stream = new MemoryStream(Encoding.UTF8.GetBytes(pgn));
        await service.UploadFileAsync(rep.Id, userId, "rep.pgn", stream);
        (await _db.Repertoires.SingleAsync(r => r.Id == rep.Id)).Color = color;
        await _db.SaveChangesAsync();
        return rep.Id;
    }

    private static SelectionAnalysisRequestDto Selection(string? color = "b") => new() { Color = color, Source = "local", Database = "masters", ThresholdPercent = 5 };

    private async Task<string> HolesAsync(int userId, SelectionAnalysisRequestDto req)
    {
        var result = await Service().AnalyzeSelectionAsync(userId, req, default);
        Assert.True(result.Complete);
        return $"{result.Repertoires}: {string.Join(" ", result.Holes.Select(h => h.San))}";
    }

    [Fact]
    public async Task Selection_HoleIsOnlyWhatNoChosenRepertoireAnswers()
    {
        var (user, first) = await SeedAsync("[Event \"a\"]\n[Black \"gegen e4\"]\n\n1. e4 c5 *");
        var second = await AddAsync(user, "Zweites", "[Event \"b\"]\n[Black \"gegen d4\"]\n\n1. d4 d5 *");
        await AddAsync(user, "Prep: Muster", "[Event \"c\"]\n[Black \"gegen c4\"]\n\n1. c4 e5 *");
        await AddAsync(user, "Weiß", "[Event \"d\"]\n[Black \"Englisch\"]\n\n1. c4 e5 2. Nc3 *");
        _localHandler.Respond(StartKey, StartJson);

        Assert.Equal("2: c4", await HolesAsync(user, Selection()));
        var req = Selection();
        req.Exclude = [second];
        Assert.Equal("1: d4 c4", await HolesAsync(user, req));
        req = Selection();
        req.Only = [first];
        Assert.Equal("1: d4 c4", await HolesAsync(user, req));
    }

    [Fact]
    public async Task Selection_AnswerThroughAnotherMoveOrder_InAnotherRepertoire_IsNoHole()
    {
        // Weiß: 1.d4 d5 2.c4 e6 3.Sf3 endet hier, 3…Sf6 steht nur im anderen Repertoire über 1…Sf6.
        var (user, first) = await SeedAsync("[Event \"a\"]\n[Black \"d5\"]\n\n1. d4 d5 2. c4 e6 3. Nf3 Be7 4. Nc3 *");
        await AddAsync(user, "Zweites", "[Event \"b\"]\n[Black \"Nf6\"]\n\n1. d4 Nf6 2. c4 e6 3. Nf3 d5 4. Nc3 *");
        const string afterNf3 = "rnbqkbnr/ppp2ppp/4p3/3p4/2PP4/5N2/PP2PPPP/RNBQKB1R b KQkq";
        _localHandler.Respond("rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq", Moves(("g8f6", "Nf6", 50), ("d7d5", "d5", 50)));
        _localHandler.Respond("rnbqkbnr/ppp1pppp/8/3p4/2PP4/8/PP2PPPP/RNBQKBNR b KQkq", Moves(("e7e6", "e6", 100)));
        _localHandler.Respond(afterNf3, Moves(("g8f6", "Nf6", 60), ("f8e7", "Be7", 40)));

        Assert.Equal("2: ", await HolesAsync(user, Selection("w")));
        var req = Selection("w");
        req.Only = [first];
        Assert.Equal("1: Nf6 Nf6", await HolesAsync(user, req));
    }

    private static string Moves(params (string Uci, string San, int Games)[] moves) =>
        $$"""{"white":{{moves.Sum(m => m.Games)}},"draws":0,"black":0,"moves":[{{string.Join(",", moves.Select(m =>
            $$$"""{"uci":"{{{m.Uci}}}","san":"{{{m.San}}}","averageRating":2400,"white":{{{m.Games}}},"draws":0,"black":0}"""))}}]}""";

    [Fact]
    public async Task Selection_ColourOfTheRepertoireWins_AndForeignOnesNeverCount()
    {
        var (user, _) = await SeedAsync("[Event \"a\"]\n\n1. e4 e5 2. Nf3 *");
        await AddAsync(user, "Festgelegt", "[Event \"b\"]\n[Black \"x\"]\n\n1. e4 c5 2. Nf3 *", color: "b");
        var stranger = new AppUser { Username = "s", Email = "s@x.y", PasswordHash = "h" };
        _db.AppUsers.Add(stranger);
        await _db.SaveChangesAsync();
        var foreign = await AddAsync(stranger.Id, "Fremd", "[Event \"c\"]\n\n1. d4 d5 *", color: "b");
        _localHandler.Respond(StartKey, StartJson);

        var req = Selection();
        req.Include = [foreign];
        Assert.Equal("1: d4 c4", await HolesAsync(user, req));
        Assert.Equal("0: ", await HolesAsync(stranger.Id, Selection("w")));
        await Assert.ThrowsAsync<DomainValidationException>(() => HolesAsync(user, Selection(null)));
    }

    /// <summary>Alle Plätze des Kontos belegt: die Anfrage wartet, statt nebenher noch einen Graphen zu bauen; danach kommt sie dran.</summary>
    [Fact]
    public async Task Analyze_WaitsForAGraphSlotOfTheAccount()
    {
        var (userId, repId) = await SeedAsync("[Event \"a\"]\n\n1. e4 e5 2. Nf3 *");
        var gate = new RepertoireGraphGate(1);
        var slot = await gate.EnterAsync(userId, CancellationToken.None);
        using var cts = new CancellationTokenSource();
        var service = Service(graphGate: gate);

        var waiting = service.AnalyzeAsync(userId, repId, LocalRequest(), cts.Token);
        Assert.False(waiting.IsCompleted);
        cts.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => waiting);

        slot.Dispose();
        _localHandler.Respond(StartKey, StartJson);
        await service.AnalyzeAsync(userId, repId, LocalRequest(), CancellationToken.None);
        (await gate.EnterAsync(userId, CancellationToken.None)).Dispose();   // zurückgegeben
    }

    private async Task<(int UserId, int RepertoireId)> SeedAsync(string pgn, string? userToken = "lip_user")
    {
        var user = new AppUser { Username = "u", Email = "u@x.y", PasswordHash = "h" };
        _db.AppUsers.Add(user);
        await _db.SaveChangesAsync();
        if (userToken is not null)
        {
            _db.LichessEngineCredentials.Add(new LichessEngineCredential { UserId = user.Id, EncryptedToken = _encryption.Encrypt(userToken) });
            await _db.SaveChangesAsync();
        }
        var repService = TestServices.Repertoire(_db);
        var rep = await repService.CreateAsync(user.Id, new CreateRepertoireDto { Name = "Schwarz", Kind = RepertoireKind.Opening });
        using var stream = new MemoryStream(Encoding.UTF8.GetBytes(pgn));
        await repService.UploadFileAsync(rep.Id, user.Id, "rep.pgn", stream);
        return (user.Id, rep.Id);
    }

    private const string BlackVsE4 = "[Event \"x\"]\n[White \"Linie\"]\n[Black \"Sizilianisch\"]\n\n1. e4 c5 *";

    private static ExplorerAnalysisRequestDto Request(string? color = null) => new()
    {
        Color = color,
        ChapterColors = new() { ["Sizilianisch"] = "b" },
        Database = "lichess",
        Ratings = new() { 2000, 1800 },
        Speeds = new() { "rapid", "blitz" },
        ThresholdPercent = 1,
        IncludeLineFrequencies = true,
    };

    [Fact]
    public async Task FetchesUncachedPosition_StoresIt_AndReportsHoles()
    {
        var (userId, repId) = await SeedAsync(BlackVsE4);
        _handler.Respond(StartKey, StartJson);

        var result = await Service().AnalyzeAsync(userId, repId, Request(), CancellationToken.None);

        Assert.True(result.Complete);
        Assert.Equal(1, result.PositionsAnalyzed);
        Assert.Equal(new[] { "d4", "c4" }, result.Holes.Select(h => h.San));
        var d4 = result.Holes[0];
        Assert.Equal("b", d4.Color);
        Assert.Equal(0.3, d4.Share, 6);
        Assert.Equal(1000, d4.PositionGames);
        Assert.Equal("Queen's Pawn Game", d4.Opening);
        Assert.Empty(d4.Path);

        // Anfrage: Elo und Tempo in Explorer-Reihenfolge, Nutzer-Token (kein Server-Token gesetzt).
        var url = Assert.Single(_handler.Urls);
        Assert.Contains("ratings=1800,2000", url);
        Assert.Contains("speeds=blitz,rapid", url);
        Assert.Equal("Bearer lip_user", _handler.LastAuth);

        var row = Assert.Single(_db.LichessExplorerCacheEntries);
        Assert.Equal("lichess|1800,2000|blitz,rapid|" + StartKey, row.CacheKey);
    }

    [Fact]
    public async Task SecondRun_UsesCache_WithoutAnyRequest()
    {
        var (userId, repId) = await SeedAsync(BlackVsE4);
        _handler.Respond(StartKey, StartJson);
        await Service().AnalyzeAsync(userId, repId, Request(), CancellationToken.None);

        var again = await Service().AnalyzeAsync(userId, repId, Request(), CancellationToken.None);

        Assert.Single(_handler.Urls);
        Assert.Equal(2, again.Holes.Count);
    }

    [Fact]
    public async Task StaleCacheEntry_IsFetchedAgain_AndUpdatedInPlace()
    {
        var (userId, repId) = await SeedAsync(BlackVsE4);
        _db.LichessExplorerCacheEntries.Add(new LichessExplorerCacheEntry
        {
            CacheKey = "lichess|1800,2000|blitz,rapid|" + StartKey,
            Json = new ExplorerPositionStats(100, new() { new("e2e4", "e4", 100, null, null) }).ToJson(),
            FetchedAt = _time.GetUtcNow().UtcDateTime - RepertoireExplorerService.CacheTtl - TimeSpan.FromDays(1),
        });
        await _db.SaveChangesAsync();
        _handler.Respond(StartKey, StartJson);

        var result = await Service().AnalyzeAsync(userId, repId, Request(), CancellationToken.None);

        Assert.Single(_handler.Urls);
        Assert.Equal(2, result.Holes.Count);
        var row = Assert.Single(_db.LichessExplorerCacheEntries);
        Assert.Equal(_time.GetUtcNow().UtcDateTime, row.FetchedAt);
    }

    [Fact]
    public async Task ServerToken_WinsOverUserToken()
    {
        _settings["LichessExplorer:Token"] = "lip_server";
        var (userId, repId) = await SeedAsync(BlackVsE4);
        _handler.Respond(StartKey, StartJson);

        await Service().AnalyzeAsync(userId, repId, Request(), CancellationToken.None);

        Assert.Equal("Bearer lip_server", _handler.LastAuth);
    }

    [Fact]
    public async Task NoToken_ReportsTokenMissing_WithoutRequest()
    {
        var (userId, repId) = await SeedAsync(BlackVsE4, userToken: null);

        var result = await Service().AnalyzeAsync(userId, repId, Request(), CancellationToken.None);

        Assert.True(result.TokenMissing);
        Assert.False(result.Complete);
        Assert.Equal(1, result.PositionsPending);
        Assert.Empty(_handler.Urls);
    }

    [Fact]
    public async Task RateLimit_StopsTheRun_AndBlocksTheGateForAMinute()
    {
        var (userId, repId) = await SeedAsync(BlackVsE4);
        _handler.Status = HttpStatusCode.TooManyRequests;

        var result = await Service().AnalyzeAsync(userId, repId, Request(), CancellationToken.None);

        Assert.True(result.RateLimited);
        Assert.Equal(60, result.RetryAfterSeconds);
        Assert.False(result.Complete);

        // Während der Pause fragt auch ein neuer Lauf nicht an.
        _handler.Status = HttpStatusCode.OK;
        _handler.Respond(StartKey, StartJson);
        var during = await Service().AnalyzeAsync(userId, repId, Request(), CancellationToken.None);
        Assert.True(during.RateLimited);
        Assert.Single(_handler.Urls);

        _time.Advance(TimeSpan.FromSeconds(61));
        var after = await Service().AnalyzeAsync(userId, repId, Request(), CancellationToken.None);
        Assert.True(after.Complete);
    }

    [Fact]
    public async Task RejectedToken_IsReported()
    {
        var (userId, repId) = await SeedAsync(BlackVsE4);
        _handler.Status = HttpStatusCode.Unauthorized;

        var result = await Service().AnalyzeAsync(userId, repId, Request(), CancellationToken.None);

        Assert.True(result.TokenInvalid);
        Assert.False(result.Complete);
    }

    [Fact]
    public async Task ExhaustedBudget_LeavesPositionsPending()
    {
        var (userId, repId) = await SeedAsync(BlackVsE4);
        _handler.Respond(StartKey, StartJson);
        var service = Service();
        service.Budget = TimeSpan.Zero;

        var result = await service.AnalyzeAsync(userId, repId, Request(), CancellationToken.None);

        Assert.False(result.Complete);
        Assert.Equal(1, result.PositionsPending);
        Assert.Empty(_handler.Urls);
    }

    [Fact]
    public async Task ChapterColors_DecideWhichSideIsAnalyzed()
    {
        // Dasselbe Kapitel als WEISS-Kapitel: 1.e4 ist dann der eigene Zug (die Grundstellung wird
        // nicht abgefragt), gefragt wird die Stellung danach — dort antwortet das Repertoire mit c5.
        var (userId, repId) = await SeedAsync(BlackVsE4);
        var req = Request();
        req.ChapterColors = new() { ["Sizilianisch"] = "w" };

        var asWhite = await Service().AnalyzeAsync(userId, repId, req, CancellationToken.None);
        var url = Assert.Single(_handler.Urls);
        Assert.Contains("fen=rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq", url);
        Assert.True(asWhite.Complete);

        // Farbfilter „nur Schwarz" findet bei einem reinen Weiß-Repertoire nichts.
        req.Color = "b";
        var onlyBlack = await Service().AnalyzeAsync(userId, repId, req, CancellationToken.None);
        Assert.Equal(0, onlyBlack.PositionsAnalyzed + onlyBlack.PositionsPending);
    }

    [Fact]
    public async Task LineFrequencies_AreKeyedByTheLinesEndPosition()
    {
        var (userId, repId) = await SeedAsync(BlackVsE4);
        _handler.Respond(StartKey, StartJson);

        var result = await Service().AnalyzeAsync(userId, repId, Request(), CancellationToken.None);

        var (key, p) = Assert.Single(result.LineFrequencies!);
        Assert.Equal("rnbqkbnr/pp1ppppp/8/2p5/4P3/8/PPPP1PPP/RNBQKBNR w KQkq", key);
        Assert.Equal(0.6, p, 6);
    }

    [Fact]
    public async Task ForeignRepertoire_IsNotFound()
    {
        var (_, repId) = await SeedAsync(BlackVsE4);
        var other = new AppUser { Username = "o", Email = "o@x.y", PasswordHash = "h" };
        _db.AppUsers.Add(other);
        await _db.SaveChangesAsync();

        await Assert.ThrowsAsync<NotFoundException>(() =>
            Service().AnalyzeAsync(other.Id, repId, Request(), CancellationToken.None));
    }

    [Theory]
    [InlineData(0.05)]
    [InlineData(51)]
    public async Task ThresholdOutOfRange_IsRejected(double percent)
    {
        var (userId, repId) = await SeedAsync(BlackVsE4);
        var req = Request();
        req.ThresholdPercent = percent;

        await Assert.ThrowsAsync<DomainValidationException>(() => Service().AnalyzeAsync(userId, repId, req, CancellationToken.None));
    }

    [Fact]
    public async Task Gate_SpendsItsBurst_ThenWaitsForTheRefill()
    {
        // Gegen den echten Explorer gemessen: 21 Anfragen dicht hintereinander → 429.
        var gate = new LichessExplorerGate(burst: 1, refillInterval: TimeSpan.FromMilliseconds(200));
        var client = new LichessExplorerClient(
            new HttpClient(_handler) { BaseAddress = new Uri(LichessExplorerClient.BaseUrl) },
            gate, NullLogger<LichessExplorerClient>.Instance);
        var query = ExplorerQuery.Create("masters", null, null);

        var clock = System.Diagnostics.Stopwatch.StartNew();
        await client.FetchAsync("8/8/8/8/8/8/8/K6k w - - 0 1", query, "t", CancellationToken.None);
        await client.FetchAsync("8/8/8/8/8/8/8/K6k w - - 0 1", query, "t", CancellationToken.None);
        await client.FetchAsync("8/8/8/8/8/8/8/K6k w - - 0 1", query, "t", CancellationToken.None);

        Assert.True(clock.ElapsedMilliseconds >= 380, $"nur {clock.ElapsedMilliseconds} ms für drei Anfragen");
        Assert.Equal(3, _handler.Urls.Count);
    }

    [Fact]
    public async Task Gate_AfterA429_TheBucketIsEmpty_NotFull()
    {
        // Nach der Minute Pause kämen sonst sofort wieder 15 Anfragen am Stück — und der nächste 429.
        var gate = new LichessExplorerGate(_time, burst: 15, refillInterval: TimeSpan.FromSeconds(4));
        gate.Block();
        Assert.NotNull(gate.BlockedFor);

        _time.Advance(LichessExplorerGate.RateLimitPause + TimeSpan.FromSeconds(4));
        Assert.Null(gate.BlockedFor);
        var clock = System.Diagnostics.Stopwatch.StartNew();
        await gate.PaceAsync(CancellationToken.None);   // genau eine nachgelaufene Anfrage
        Assert.True(clock.ElapsedMilliseconds < 1000);
    }

    // ---- Lokale Quelle ----

    private const string BlackLines = "[Event \"x\"]\n[White \"Linie\"]\n[Black \"Sizilianisch\"]\n\n1. e4 c5 2. Nf3 d6 *\n\n"
        + "[Event \"y\"]\n[White \"Linie 2\"]\n[Black \"Sizilianisch\"]\n\n1. d4 d5 2. c4 e6 *";

    private static ExplorerAnalysisRequestDto LocalRequest()
    {
        var r = Request();
        r.Source = "local";
        return r;
    }

    [Fact]
    public async Task LocalSource_NeedsNoToken_TouchesNeitherLichessNorTheDatabase()
    {
        var (userId, repId) = await SeedAsync(BlackVsE4, userToken: null);
        _localHandler.Respond(StartKey, StartJson);

        var result = await Service().AnalyzeAsync(userId, repId, LocalRequest(), CancellationToken.None);

        Assert.True(result.Complete);
        Assert.False(result.TokenMissing);
        Assert.Equal(new[] { "d4", "c4" }, result.Holes.Select(h => h.San));
        var url = Assert.Single(_localHandler.Urls);
        Assert.StartsWith("http://rookhub-explorer:9002/lichess?", url);
        Assert.Null(_localHandler.LastAuth);
        Assert.Empty(_handler.Urls);
        Assert.Empty(_db.LichessExplorerCacheEntries);
    }

    [Fact]
    public async Task LocalSource_SecondRun_ComesFromMemory()
    {
        var (userId, repId) = await SeedAsync(BlackVsE4);
        _localHandler.Respond(StartKey, StartJson);
        await Service().AnalyzeAsync(userId, repId, LocalRequest(), CancellationToken.None);

        var again = await Service().AnalyzeAsync(userId, repId, LocalRequest(), CancellationToken.None);

        Assert.Single(_localHandler.Urls);
        Assert.Equal(2, again.Holes.Count);
    }

    [Fact]
    public async Task LocalSource_FetchesAWholeLayerAtOnce()
    {
        // Schwarz: die Grundstellung (Schicht 0), dann 1.e4 c5 und 1.d4 d5 in derselben Schicht 2.
        var (userId, repId) = await SeedAsync(BlackLines);
        _localHandler.Respond(StartKey, """{"white":50,"draws":0,"black":50,"moves":[{"uci":"e2e4","san":"e4","white":25,"draws":0,"black":25},{"uci":"d2d4","san":"d4","white":25,"draws":0,"black":25}]}""");

        var result = await Service().AnalyzeAsync(userId, repId, LocalRequest(), CancellationToken.None);

        Assert.True(result.Complete);
        Assert.Equal(3, result.PositionsAnalyzed);
        Assert.Equal(3, _localHandler.Urls.Count);
    }

    [Fact]
    public async Task LocalSource_NotConfigured_IsRejected()
    {
        _localConfigured = false;
        var (userId, repId) = await SeedAsync(BlackVsE4);

        await Assert.ThrowsAsync<DomainValidationException>(() => Service().AnalyzeAsync(userId, repId, LocalRequest(), CancellationToken.None));
        Assert.False(Service().Sources().Local);
    }

    [Fact]
    public async Task LocalSource_Unreachable_ReportsFetchFailed()
    {
        var (userId, repId) = await SeedAsync(BlackVsE4);
        _localHandler.Status = HttpStatusCode.BadGateway;

        var result = await Service().AnalyzeAsync(userId, repId, LocalRequest(), CancellationToken.None);

        Assert.True(result.FetchFailed);
        Assert.False(result.Complete);
    }

    private const string AfterE4C5 = "rnbqkbnr/pp1ppppp/8/2p5/4P3/8/PPPP1PPP/RNBQKBNR w KQkq";
    private const string AfterD4D5 = "rnbqkbnr/ppp1pppp/8/3p4/3P4/8/PPP1PPPP/RNBQKBNR w KQkq";
    private const string BothFirstMoves = """{"white":50,"draws":0,"black":50,"moves":[{"uci":"e2e4","san":"e4","white":25,"draws":0,"black":25},{"uci":"d2d4","san":"d4","white":25,"draws":0,"black":25}]}""";

    [Fact]
    public async Task LocalSource_OneOutlier_StaysPending_AndTheRunGoesOn()
    {
        // Während eines Imports antwortet der lokale Explorer vereinzelt nicht — das ist kein Ausfall.
        var (userId, repId) = await SeedAsync(BlackLines);
        _localHandler.Respond(StartKey, BothFirstMoves);
        _localHandler.FailKeys.Add(AfterD4D5);

        var result = await Service().AnalyzeAsync(userId, repId, LocalRequest(), CancellationToken.None);

        Assert.False(result.FetchFailed);
        Assert.False(result.Complete);
        Assert.Equal(1, result.PositionsPending);
        Assert.Equal(2, result.PositionsAnalyzed);

        // Nächste Runde: wieder da → fertig, die schon geholten kommen aus dem Arbeitsspeicher.
        _localHandler.FailKeys.Clear();
        var again = await Service().AnalyzeAsync(userId, repId, LocalRequest(), CancellationToken.None);
        Assert.True(again.Complete);
        Assert.Equal(4, _localHandler.Urls.Count);
    }

    /// <remarks>
    /// Kippte jahrelang gelegentlich auf dem CI-Runner (zuletzt 09.11.2026, PositionsPending 2 statt 1): mit Budget
    /// 100 ms war das Budget unter Last schon vor der zweiten Schicht verbraucht — die Schicht lief gar nicht, beide
    /// Stellungen blieben offen; und die schnelle Stellung hatte nur 300 ms. Jetzt mit großem Abstand (Budget 2 s, Boden
    /// 4 s, langsame Stellung 60 s), und geprüft wird die UNTERGRENZE: vor ihrem Boden kann die Schicht nicht abbrechen
    /// — das ist unabhängig von der Last und zeigt zugleich, dass der Boden das kleinere Restbudget schlägt.
    /// </remarks>
    [Fact]
    public async Task LocalSource_SlowPosition_IsCutAtTheLayerLimit_AndLeftPending()
    {
        var (userId, repId) = await SeedAsync(BlackLines);
        _localHandler.Respond(StartKey, BothFirstMoves);
        _localHandler.SlowKeys[AfterE4C5] = TimeSpan.FromSeconds(60);
        var service = Service();
        service.Budget = TimeSpan.FromSeconds(2);
        service.LocalLayerFloor = TimeSpan.FromSeconds(4);

        var clock = System.Diagnostics.Stopwatch.StartNew();
        var result = await service.AnalyzeAsync(userId, repId, LocalRequest(), CancellationToken.None);

        Assert.True(clock.Elapsed >= TimeSpan.FromSeconds(3.9), $"Schicht vor ihrem Boden abgebrochen: {clock.Elapsed}");
        Assert.True(clock.Elapsed < TimeSpan.FromSeconds(30), $"Langsame Stellung nicht abgeschnitten: {clock.Elapsed}");
        Assert.False(result.FetchFailed);
        Assert.Equal(1, result.PositionsPending);
    }

    [Fact]
    public void Sources_NameTheLocalLimits()
    {
        var sources = Service().Sources();
        Assert.True(sources.Online);
        Assert.True(sources.Local);
        Assert.Equal(new[] { 1600, 1800, 2000, 2200, 2500 }, sources.LocalRatings);
        Assert.DoesNotContain("bullet", sources.LocalSpeeds);
    }

    [Fact]
    public async Task UnknownSource_IsRejected()
    {
        var (userId, repId) = await SeedAsync(BlackVsE4);
        var req = Request();
        req.Source = "chessbase";
        await Assert.ThrowsAsync<DomainValidationException>(() => Service().AnalyzeAsync(userId, repId, req, CancellationToken.None));
    }

    // ---- Einzelne Stellung (Explorer auf dem Analysebrett) ----

    private const string StartFen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
    private static readonly ExplorerQuery Blitz = ExplorerQuery.Create("lichess", new[] { 1800, 2000 }, new[] { "blitz", "rapid" });

    private async Task<int> UserAsync(string? token = "lip_user")
    {
        var user = new AppUser { Username = "p", Email = "p@x.y", PasswordHash = "h" };
        _db.AppUsers.Add(user);
        await _db.SaveChangesAsync();
        if (token is not null)
        {
            _db.LichessEngineCredentials.Add(new LichessEngineCredential { UserId = user.Id, EncryptedToken = _encryption.Encrypt(token) });
            await _db.SaveChangesAsync();
        }
        return user.Id;
    }

    [Fact]
    public async Task Position_Online_ReturnsResultsPerMove_AndCachesThem()
    {
        var userId = await UserAsync();
        _handler.Respond(StartKey, StartJson);

        var r = await Service().PositionAsync(userId, StartFen, null, Blitz, CancellationToken.None);

        Assert.Equal("ok", r.Status);
        Assert.Equal(1000, r.Total);
        Assert.Equal((400, 200, 400), (r.White, r.Draws, r.Black));
        var e4 = r.Moves[0];
        Assert.Equal(("e4", 600L, 240L, 120L, 240L, 1900), (e4.San, e4.Games, e4.White, e4.Draws, e4.Black, e4.AverageRating!.Value));
        Assert.Equal("King's Pawn", e4.Opening);

        // Zweiter Aufruf: aus dem Speicher, kein neuer Abruf — und der Lochfinder teilt ihn.
        await Service().PositionAsync(userId, StartFen, null, Blitz, CancellationToken.None);
        Assert.Single(_handler.Urls);
        Assert.Single(_db.LichessExplorerCacheEntries);
    }

    [Fact]
    public async Task Position_CacheEntryWithoutResults_IsFetchedAgain()
    {
        // Vor 0.504.0 geschrieben: nur Summen, keine Aufteilung Weiß/Remis/Schwarz.
        var userId = await UserAsync();
        _db.LichessExplorerCacheEntries.Add(new LichessExplorerCacheEntry
        {
            CacheKey = Blitz.CachePrefix + StartKey,
            Json = """{"t":100,"m":[{"u":"e2e4","s":"e4","g":100}]}""",
            FetchedAt = _time.GetUtcNow().UtcDateTime,
        });
        await _db.SaveChangesAsync();
        _handler.Respond(StartKey, StartJson);

        var r = await Service().PositionAsync(userId, StartFen, null, Blitz, CancellationToken.None);

        Assert.Single(_handler.Urls);
        Assert.Equal(1000, r.Total);
        Assert.Contains("\"w\":400", Assert.Single(_db.LichessExplorerCacheEntries).Json);
    }

    [Fact]
    public async Task Position_Local_NeedsNoToken()
    {
        var userId = await UserAsync(token: null);
        _localHandler.Respond(StartKey, StartJson);

        var r = await Service().PositionAsync(userId, StartFen, "local", Blitz, CancellationToken.None);

        Assert.Equal("ok", r.Status);
        Assert.Equal("local", r.Source);
        Assert.Equal(3, r.Moves.Count);
        Assert.Empty(_handler.Urls);
    }

    [Fact]
    public async Task Position_Online_WithoutToken_SaysSo()
    {
        var userId = await UserAsync(token: null);
        var r = await Service().PositionAsync(userId, StartFen, "online", Blitz, CancellationToken.None);
        Assert.Equal("tokenMissing", r.Status);
        Assert.Empty(_handler.Urls);
    }

    [Fact]
    public async Task Position_RateLimited_NamesTheWait()
    {
        var userId = await UserAsync();
        _handler.Status = HttpStatusCode.TooManyRequests;

        var r = await Service().PositionAsync(userId, StartFen, null, Blitz, CancellationToken.None);

        Assert.Equal("rateLimited", r.Status);
        Assert.Equal(60, r.RetryAfterSeconds);
    }

    [Theory]
    [InlineData("")]
    [InlineData("hallo")]
    [InlineData("rnbqkbnr/pppppppp/8/8 w KQkq - 0 1")]
    [InlineData("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR x KQkq - 0 1")]
    public async Task Position_RejectsWhatIsNoFen(string fen)
    {
        var userId = await UserAsync();
        await Assert.ThrowsAsync<DomainValidationException>(() => Service().PositionAsync(userId, fen, null, Blitz, CancellationToken.None));
    }

    [Fact]
    public void Parse_KeepsResultsRatingAndOpeningOfThePosition()
    {
        var stats = LichessExplorerClient.Parse(System.Text.Json.JsonDocument.Parse(StartJson))!;
        Assert.Equal((400L, 200L, 400L), (stats.White!.Value, stats.Draws!.Value, stats.Black!.Value));
        Assert.True(stats.HasResults);
        var round = ExplorerPositionStats.FromJson(stats.ToJson())!;
        Assert.Equal(1900, round.Moves[0].AverageRating);
        Assert.Equal(120, round.Moves[0].Draws);
        Assert.False(ExplorerPositionStats.FromJson("""{"t":1,"m":[]}""")!.HasResults);
    }

    // ---- Partien einer Stellung ----

    private const string GamesJson = """
        {"white":10,"draws":0,"black":0,"moves":[],
         "topGames":[
           {"uci":"b8c6","id":"top1","winner":"white","white":{"name":"Caruana, Fabiano","rating":2818},"black":{"name":"Carlsen, Magnus","rating":2882},"year":2019,"month":"2019-08"},
           {"uci":"b8c6","id":"top2","winner":null,"white":{"name":"Ding, Liren","rating":2805},"black":{"name":"Nepo","rating":2790},"year":2021}],
         "recentGames":[
           {"uci":"d7d6","id":"top1","winner":"white","white":{"name":"Caruana, Fabiano","rating":2818},"black":{"name":"Carlsen, Magnus","rating":2882},"year":2019,"month":"2019-08"},
           {"uci":"d7d6","id":"r1","winner":"black","speed":"blitz","white":{"name":"a","rating":1900},"black":{"name":"b","rating":1950},"year":2026,"month":"2026-08"},
           {"uci":"d7d6","id":"r2","winner":"black","white":{"name":"c"},"black":{"name":"d"},"year":2026,"month":"2026-08"},
           {"uci":"d7d6","id":"r3","winner":"black","white":{"name":"e"},"black":{"name":"f"},"year":2026,"month":"2026-08"},
           {"uci":"d7d6","id":"r4","winner":"black","white":{"name":"g"},"black":{"name":"h"},"year":2026,"month":"2026-08"}]}
        """;

    [Fact]
    public async Task Games_Online_TopFirst_NoDuplicates_AHandfulWithLinks()
    {
        var userId = await UserAsync();
        _handler.Respond(StartKey, GamesJson);

        var r = await Service().GamesAsync(userId, StartFen, null, Blitz, CancellationToken.None);

        Assert.Equal("ok", r.Status);
        Assert.Equal(new[] { "top1", "top2", "r1", "r2", "r3" }, r.Games.Select(g => g.Id));
        var first = r.Games[0];
        Assert.Equal(("Caruana, Fabiano", 2818, "Carlsen, Magnus", 2882, "white", "2019-08"),
            (first.White, first.WhiteRating!.Value, first.Black, first.BlackRating!.Value, first.Winner!, first.Date!));
        Assert.Null(r.Games[1].Winner);
        Assert.Equal("2021", r.Games[1].Date);
        Assert.Equal("https://lichess.org/top1", first.Url);
        var url = Assert.Single(_handler.Urls);
        Assert.Contains("topGames=3", url);
        Assert.Contains("recentGames=5", url);
        Assert.Contains("moves=0", url);

        // Zweiter Blick: aus dem Arbeitsspeicher.
        await Service().GamesAsync(userId, StartFen, null, Blitz, CancellationToken.None);
        Assert.Single(_handler.Urls);
    }

    [Fact]
    public async Task Games_LocalMasters_HaveNoLichessLink()
    {
        var userId = await UserAsync(token: null);
        _localHandler.Respond(StartKey, GamesJson);

        var r = await Service().GamesAsync(userId, StartFen, "local", ExplorerQuery.Create("masters", null, null), CancellationToken.None);

        Assert.Equal("ok", r.Status);
        Assert.All(r.Games, g => Assert.Null(g.Url));
        // … dafür das Linkziel der Ansicht „Meisterpartie“ (0.980.0) — nur bei einer Kennung, die der Endpunkt annimmt.
        Assert.All(r.Games, g => Assert.Equal(LocalExplorerClient.IsGameId(g.Id) ? "/explorer/game/masters/" + g.Id : null, g.Path));
        Assert.Contains("masters?", Assert.Single(_localHandler.Urls));
        Assert.Contains("topGames=5", _localHandler.Urls[0]);
    }

    [Fact]
    public async Task Games_LocalMasters_CarryThePathOfTheMasterGameView()
    {
        var userId = await UserAsync(token: null);
        _localHandler.Respond(StartKey, """
            {"white":1,"draws":0,"black":0,"moves":[],"topGames":[
              {"uci":"e2e4","id":"Hf9GLZwj","winner":"white","white":{"name":"Caruana, Fabiano","rating":2818},"black":{"name":"Carlsen, Magnus","rating":2882},"year":2019,"month":"2019-08"}]}
            """);

        var r = await Service().GamesAsync(userId, StartFen, "local", ExplorerQuery.Create("masters", null, null), CancellationToken.None);

        var g = Assert.Single(r.Games);
        Assert.Equal(("Hf9GLZwj", (string?)null, "/explorer/game/masters/Hf9GLZwj"), (g.Id, g.Url, g.Path));
    }

    [Fact]
    public async Task Games_Top_OnlyMasters_UpToFifteen_DefaultStaysAtFive()
    {
        var userId = await UserAsync(token: null);
        _localHandler.Respond(StartKey, GamesJson);
        var masters = ExplorerQuery.Create("masters", null, null);

        await Service().GamesAsync(userId, StartFen, "local", masters, CancellationToken.None);
        await Service().GamesAsync(userId, StartFen, "local", masters, CancellationToken.None, top: 15);
        await Service().GamesAsync(userId, StartFen, "local", masters, CancellationToken.None, top: 99);   // gedeckelt, aus dem Speicher
        await Service().GamesAsync(userId, StartFen, "local", Blitz, CancellationToken.None, top: 15);     // Lichess: bleibt die Handvoll

        Assert.Equal(3, _localHandler.Urls.Count);
        Assert.Contains("topGames=5", _localHandler.Urls[0]);
        Assert.Contains("topGames=15", _localHandler.Urls[1]);
        Assert.Contains("recentGames=5", _localHandler.Urls[2]);
    }

    [Fact]
    public async Task Games_LocalLichess_KeepTheLink_TheyAreRealLichessGames()
    {
        var userId = await UserAsync(token: null);
        _localHandler.Respond(StartKey, GamesJson);

        var r = await Service().GamesAsync(userId, StartFen, "local", Blitz, CancellationToken.None);

        Assert.Equal("https://lichess.org/r1", r.Games.Single(g => g.Id == "r1").Url);
        Assert.All(r.Games, g => Assert.Null(g.Path));
    }

    [Fact]
    public async Task Games_Online_WithoutToken_SaysSo()
    {
        var userId = await UserAsync(token: null);
        var r = await Service().GamesAsync(userId, StartFen, null, Blitz, CancellationToken.None);
        Assert.Equal("tokenMissing", r.Status);
        Assert.Empty(_handler.Urls);
    }

    [Fact]
    public async Task Games_RejectsWhatIsNoFen()
    {
        var userId = await UserAsync();
        await Assert.ThrowsAsync<DomainValidationException>(() => Service().GamesAsync(userId, "e4", null, Blitz, CancellationToken.None));
    }

    [Theory]
    [InlineData("2026-12-24", "2022", "2025-12")]
    [InlineData("2027-01-01", "2023", "2026-01")]
    [InlineData("2028-02-29", "2024", "2027-02")]
    public void Query_Recent_FiveYearsOrTwelveMonths(string today, string masters, string lichess)
    {
        var now = DateTime.Parse(today, System.Globalization.CultureInfo.InvariantCulture);
        var m = ExplorerQuery.Create("masters", null, null).Recent(now);
        var l = Blitz.Recent(now);
        Assert.Equal(("masters|recent|", Blitz.CachePrefix + "recent|"), (m.CachePrefix, l.CachePrefix));
        Assert.EndsWith("&topGames=0&since=" + masters, LichessExplorerClient.BuildUrl(StartFen, m));
        Assert.EndsWith("&recentGames=0&since=" + lichess, LichessExplorerClient.BuildUrl(StartFen, l));
    }

    [Fact]
    public void Query_WithoutPeriod_UrlAndKeyAreUnchanged()
    {
        var masters = ExplorerQuery.Create("masters", null, null);
        var lichess = ExplorerQuery.Create("lichess", [1600], ["blitz"]);
        Assert.Equal("masters?fen=a&moves=40&topGames=0", LichessExplorerClient.BuildUrl("a", masters));
        Assert.Equal("lichess?variant=standard&fen=a&ratings=1600&speeds=blitz&moves=40&topGames=0&recentGames=0", LichessExplorerClient.BuildUrl("a", lichess));
        Assert.Equal(("masters|", "lichess|1600|blitz|"), (masters.CachePrefix, lichess.CachePrefix));
    }

    [Fact]
    public void Query_LongestKeyWithPeriod_FitsTheColumn()
    {
        var all = ExplorerQuery.Create("lichess", ExplorerQuery.AllowedRatings, ExplorerQuery.AllowedSpeeds).Recent(new DateTime(2026, 12, 24));
        var longest = string.Join('/', Enumerable.Repeat("1p1p1p1p", 8)) + " w KQkq";
        Assert.InRange((all.CachePrefix + longest).Length, 1, 255);
    }

    [Theory]
    [InlineData("online")]
    [InlineData("local")]
    public async Task Position_Recent_AsksForThePeriod_AndStoresItSeparately(string source)
    {
        var userId = await UserAsync();
        var handler = source == "local" ? _localHandler : _handler;
        handler.Respond(StartKey, StartJson);

        var r = await Service().PositionAsync(userId, StartFen, source, Blitz, CancellationToken.None, recent: true);
        Assert.Equal("ok", r.Status);
        Assert.EndsWith("&since=2025-09", Assert.Single(handler.Urls));
        await Service().PositionAsync(userId, StartFen, source, Blitz, CancellationToken.None, recent: true);
        Assert.Single(handler.Urls);
        await Service().PositionAsync(userId, StartFen, source, Blitz, CancellationToken.None);
        Assert.Equal(2, handler.Urls.Count);
        Assert.DoesNotContain("since", handler.Urls[1]);
        if (source == "online")
            Assert.Equal([Blitz.CachePrefix + StartKey, Blitz.CachePrefix + "recent|" + StartKey],
                (await _db.LichessExplorerCacheEntries.Select(e => e.CacheKey).ToListAsync()).OrderBy(k => k.Length));
    }

    /// <summary>Den Deckel des Aufrufers belastet nur, was geholt würde: Gespeichertes kommt auch bei vollem Topf.</summary>
    [Theory]
    [InlineData("online")]
    [InlineData("local")]
    public async Task Position_MayFetch_IsAskedOnlyForWhatIsNotStored(string source)
    {
        var userId = await UserAsync();
        var handler = source == "local" ? _localHandler : _handler;
        handler.Respond(StartKey, StartJson);
        int left = 1, asked = 0;
        async Task<string> StatusAsync(string fen) => (await Service().PositionAsync(userId, fen, source, Blitz, CancellationToken.None, recent: true,
            () => { asked++; return left-- > 0; })).Status;

        for (var i = 0; i < 3; i++) Assert.Equal("ok", await StatusAsync(StartFen));
        Assert.Equal(1, asked);
        Assert.Equal("rateLimited", await StatusAsync("rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1"));
        Assert.Equal("ok", await StatusAsync(StartFen));
        Assert.Equal(2, asked);
        Assert.Single(handler.Urls);
    }

    [Fact]
    public async Task Position_Recent_AfterAMonth_IsFetchedAgainIntoTheSameRow()
    {
        var userId = await UserAsync();
        _handler.Respond(StartKey, StartJson);
        await Service().PositionAsync(userId, StartFen, "online", Blitz, CancellationToken.None, recent: true);

        _time.Advance(RepertoireExplorerService.RecentCacheTtl + TimeSpan.FromDays(1));
        await Service().PositionAsync(userId, StartFen, "online", Blitz, CancellationToken.None, recent: true);

        Assert.Equal(2, _handler.Urls.Count);
        Assert.NotEqual(_handler.Urls[0], _handler.Urls[1]);
        Assert.Equal(1, await _db.LichessExplorerCacheEntries.CountAsync());
    }

    [Fact]
    public async Task Gate_HasSpare_KeepsRequestsForTheNormalStatistics()
    {
        var gate = new LichessExplorerGate(_time, burst: 7, refillInterval: TimeSpan.FromSeconds(4));
        Assert.True(gate.HasSpare);
        await gate.PaceAsync(CancellationToken.None);
        Assert.True(gate.HasSpare);
        await gate.PaceAsync(CancellationToken.None);   // noch 5 = die Reserve
        Assert.False(gate.HasSpare);
        _time.Advance(TimeSpan.FromSeconds(4));
        Assert.True(gate.HasSpare);
        gate.Block();
        Assert.False(gate.HasSpare);
    }

    [Fact]
    public void Query_ValidatesAndOrders()
    {
        Assert.Equal("masters|", ExplorerQuery.Create("masters", new[] { 1234 }, new[] { "x" }).CachePrefix);
        Assert.Equal("lichess|1600,2200|bullet,classical|",
            ExplorerQuery.Create(null, new[] { 2200, 1600, 1600 }, new[] { "classical", "bullet" }).CachePrefix);
        Assert.Throws<DomainValidationException>(() => ExplorerQuery.Create("lichess", new[] { 1700 }, new[] { "blitz" }));
        Assert.Throws<DomainValidationException>(() => ExplorerQuery.Create("lichess", new[] { 1600 }, new[] { "hyper" }));
        Assert.Throws<DomainValidationException>(() => ExplorerQuery.Create("lichess", Array.Empty<int>(), new[] { "blitz" }));
        Assert.Throws<DomainValidationException>(() => ExplorerQuery.Create("chessbase", new[] { 1600 }, new[] { "blitz" }));
    }

    /// <summary>Uhr zum Vorstellen (Drossel-Pause, Speicherdauer).</summary>
    private sealed class ManualTime(DateTimeOffset now) : TimeProvider
    {
        private DateTimeOffset _now = now;
        public override DateTimeOffset GetUtcNow() => _now;
        public void Advance(TimeSpan by) => _now += by;
    }

    /// <summary>Antwortet je Stellung (über den fen-Parameter) mit festem JSON; merkt sich Anfragen.</summary>
    // ── BatchStatsAsync (Schätzung der Trainingslinien, 2026-10-07) ────────────────────────────────

    private static readonly ExplorerQuery TrainingQuery = ExplorerQuery.Create("lichess", [2000, 2200], ["blitz", "rapid", "classical"]);

    [Fact]
    public async Task Batch_Local_UsesTheLocalExplorer_KeepsItInMemory_NeverOnline()
    {
        _localHandler.Respond(StartKey, StartJson);
        var service = Service();
        var r = await service.BatchStatsAsync([(StartKey, StartFen), (StartKey, StartFen)], TrainingQuery, default);
        Assert.Equal(1000, r.Stats[StartKey].Total);
        Assert.Empty(r.Pending);
        Assert.Single(_localHandler.Urls);                         // dieselbe Stellung nur einmal
        await Service().BatchStatsAsync([(StartKey, StartFen)], TrainingQuery, default);
        Assert.Single(_localHandler.Urls);                         // aus dem Arbeitsspeicher
        Assert.Empty(_handler.Urls);                               // nie online
    }

    [Fact]
    public async Task Batch_WithoutLocalExplorer_FetchesNothing_AllPending_NeverOnline()
    {
        _localConfigured = false;
        var r = await Service().BatchStatsAsync([(StartKey, StartFen)], TrainingQuery, default);
        Assert.Empty(r.Stats);
        Assert.Contains(StartKey, r.Pending);
        Assert.Empty(_handler.Urls);
        Assert.Empty(_localHandler.Urls);
    }

    [Fact]
    public async Task Batch_Local_BudgetExceeded_LeavesPositionsPending()
    {
        _localHandler.Respond(StartKey, StartJson);
        _localHandler.SlowKeys[StartKey] = TimeSpan.FromSeconds(5);
        var service = Service();
        service.LocalBatchBudget = TimeSpan.FromMilliseconds(100);
        var r = await service.BatchStatsAsync([(StartKey, StartFen)], TrainingQuery, default);
        Assert.Contains(StartKey, r.Pending);
        Assert.Empty(_handler.Urls);
    }

    [Fact]
    public async Task Batch_AbortedRequest_NoException_FinishedPositionsAreStillStored()
    {
        // Hotfix 2026-10-08: nginx kappt, Kestrel bricht die Anfrage ab — das darf weder werfen noch die Arbeit verwerfen
        _localHandler.Respond(StartKey, StartJson);
        using var aborted = new CancellationTokenSource();
        aborted.Cancel();
        var r = await Service().BatchStatsAsync([(StartKey, StartFen)], TrainingQuery, aborted.Token);
        Assert.Equal(1000, r.Stats[StartKey].Total);
        Assert.Single(_localHandler.Urls);
        await Service().BatchStatsAsync([(StartKey, StartFen)], TrainingQuery, default);
        Assert.Single(_localHandler.Urls);                         // aus dem Speicher (24 h)
    }

    [Fact]
    public async Task Batch_MaxNew_CountsOnlyMissing_NextCallAsksTheNext_AllStored_NoQuery()
    {
        const string e4Fen = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1";
        const string d4Fen = "rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq - 0 1";
        var e4 = RepertoireReach.Key(e4Fen);
        var d4 = RepertoireReach.Key(d4Fen);
        _localHandler.Respond(StartKey, StartJson);
        _localHandler.Respond(e4, StartJson);
        _localHandler.Respond(d4, StartJson);
        List<(string, string)> all = [(StartKey, StartFen), (e4, e4Fen), (d4, d4Fen)];

        var first = await Service().BatchStatsAsync(all, TrainingQuery, default, maxNew: 1);
        Assert.Equal((0, 1, 2), (first.FromMemory, first.Asked, first.Capped));
        Assert.Equal([StartKey], first.Stats.Keys);
        Assert.Equal(2, first.Pending.Count);

        // die gespeicherte zählt nicht gegen den Deckel: jetzt die nächste
        var second = await Service().BatchStatsAsync(all, TrainingQuery, default, maxNew: 1);
        Assert.Equal((1, 1, 1), (second.FromMemory, second.Asked, second.Capped));
        Assert.Contains(e4, second.Stats.Keys);

        await Service().BatchStatsAsync(all, TrainingQuery, default, maxNew: 1);
        var urls = _localHandler.Urls.Count;
        var done = await Service().BatchStatsAsync(all, TrainingQuery, default, maxNew: 1);
        Assert.Equal((3, 0, 0), (done.FromMemory, done.Asked, done.Capped));
        Assert.Empty(done.Pending);
        Assert.Equal(urls, _localHandler.Urls.Count);              // alles gespeichert: keine Abfrage
    }

    [Fact]
    public async Task Batch_ExplicitBudgetZero_AsksNothing()
    {
        _localHandler.Respond(StartKey, StartJson);
        var r = await Service().BatchStatsAsync([(StartKey, StartFen)], TrainingQuery, default, TimeSpan.Zero);
        Assert.Contains(StartKey, r.Pending);
        Assert.Empty(_localHandler.Urls);
    }

    // ── Dauerhafter Speicher des lokalen Explorers (0.884.0) ──────────────────────────────────────

    private const string E4Fen = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1";
    private const string D4Fen = "rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq - 0 1";

    [Fact]
    public async Task Store_SecondCallWithoutExplorer_AndAfterRestartFromTheDatabase()
    {
        _localHandler.Respond(StartKey, StartJson);
        var first = await Service().BatchStatsAsync([(StartKey, StartFen)], TrainingQuery, default);
        Assert.Equal((0, 0, 1), (first.FromMemory, first.FromDb, first.Asked));
        Assert.Single(_localHandler.Urls);
        Assert.Equal(1, await _db.LocalExplorerPositions.CountAsync());

        await Service().BatchStatsAsync([(StartKey, StartFen)], TrainingQuery, default);
        Assert.Single(_localHandler.Urls);                         // Arbeitsspeicher

        using var restarted = new MemoryCache(new MemoryCacheOptions());   // „Neustart": leerer Arbeitsspeicher
        var after = await Service(restarted).BatchStatsAsync([(StartKey, StartFen)], TrainingQuery, default);
        Assert.Single(_localHandler.Urls);                         // nicht gefragt — aus der Datenbank
        Assert.Equal((0, 1, 0), (after.FromMemory, after.FromDb, after.Asked));
        Assert.Equal(first.Stats[StartKey], after.Stats[StartKey], new StatsComparer());
        Assert.True(restarted.TryGetValue(RepertoireExplorerService.LocalMemoryKey(TrainingQuery, StartKey), out _));   // und wieder im Speicher

        // eine andere Auswahl (Stufen) ist eine andere Zeile
        var other = ExplorerQuery.Create("lichess", [1600], ["blitz", "rapid", "classical"]);
        await Service(restarted).BatchStatsAsync([(StartKey, StartFen)], other, default);
        Assert.Equal(2, _localHandler.Urls.Count);
    }

    [Fact]
    public async Task Store_ExpiresAfter45Days_Configurable()
    {
        Assert.Equal(45, RepertoireExplorerService.DefaultLocalStoreDays);
        _localHandler.Respond(StartKey, StartJson);
        await Service().BatchStatsAsync([(StartKey, StartFen)], TrainingQuery, default);

        _time.Advance(TimeSpan.FromDays(44));
        using (var m = new MemoryCache(new MemoryCacheOptions()))
            Assert.Equal(1, (await Service(m).BatchStatsAsync([(StartKey, StartFen)], TrainingQuery, default)).FromDb);
        Assert.Single(_localHandler.Urls);

        _time.Advance(TimeSpan.FromDays(2));                       // 46 Tage alt
        using (var m = new MemoryCache(new MemoryCacheOptions()))
            Assert.Equal((0, 1), await Service(m).BatchStatsAsync([(StartKey, StartFen)], TrainingQuery, default) is var r ? (r.FromDb, r.Asked) : default);
        Assert.Equal(2, _localHandler.Urls.Count);
        Assert.Equal(1, await _db.LocalExplorerPositions.CountAsync());   // dieselbe Zeile erneuert, nicht verdoppelt

        _settings[RepertoireExplorerService.LocalStoreDaysKey] = "1";
        _time.Advance(TimeSpan.FromDays(2));
        using (var m = new MemoryCache(new MemoryCacheOptions()))
            await Service(m).BatchStatsAsync([(StartKey, StartFen)], TrainingQuery, default);
        Assert.Equal(3, _localHandler.Urls.Count);                 // 2 Tage > 1 Tag
        _time.Advance(TimeSpan.FromDays(2));
        Assert.Equal(1, await Service().PurgeLocalAsync(default));
        Assert.Equal(0, await _db.LocalExplorerPositions.CountAsync());
    }

    [Fact]
    public async Task Store_Off_WithZeroDays_WritesNothing()
    {
        _settings[RepertoireExplorerService.LocalStoreDaysKey] = "0";
        _localHandler.Respond(StartKey, StartJson);
        await Service().BatchStatsAsync([(StartKey, StartFen)], TrainingQuery, default);
        Assert.Equal(0, await _db.LocalExplorerPositions.CountAsync());
    }

    [Fact]
    public async Task Store_WritesBundled_ReadsInChunks()
    {
        var saves = new SaveCounter();
        using var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString()).AddInterceptors(saves).Options);
        var config = new ConfigurationBuilder().AddInMemoryCollection(_settings).Build();
        var localHttp = new HttpClient(_localHandler) { BaseAddress = new Uri("http://rookhub-explorer:9002/") };
        RepertoireExplorerService Svc(IMemoryCache m) => new(db, TestServices.Repertoire(db),
            new LichessExplorerClient(new HttpClient(_handler) { BaseAddress = new Uri(LichessExplorerClient.BaseUrl) }, _gate,
                NullLogger<LichessExplorerClient>.Instance),
            new LocalExplorerClient(localHttp, NullLogger<LocalExplorerClient>.Instance), m, _gate, _encryption, config,
            NullLogger<RepertoireExplorerService>.Instance, _time);

        // 3 Stellungen auf einmal → EINE Schreibrunde
        using (var m = new MemoryCache(new MemoryCacheOptions()))
            await Svc(m).BatchStatsAsync([(StartKey, StartFen), (RepertoireReach.Key(E4Fen), E4Fen), (RepertoireReach.Key(D4Fen), D4Fen)],
                TrainingQuery, default);
        Assert.Equal(1, saves.Count);
        Assert.Equal(3, await db.LocalExplorerPositions.CountAsync());

        // über 500 (eine IN-Portion) gespeicherte Stellungen kommen vollständig zurück
        var keys = Enumerable.Range(0, 1200).Select(i => $"k{i}").ToList();
        var stats = new ExplorerPositionStats(7, [new ExplorerMoveStat("e2e4", "e4", 7, null, null)]);
        var svc = Svc(new MemoryCache(new MemoryCacheOptions()));
        await svc.StoreLocalAsync(TrainingQuery, keys.Select(k => (k, stats)).ToList(), default);
        Assert.Equal(2, saves.Count);                              // 1 200 Zeilen = eine Schreibrunde (InMemory; MariaDB: 6 Anweisungen à 200)
        var loaded = await svc.LoadLocalAsync(TrainingQuery, keys, default);
        Assert.Equal(1200, loaded.Count);
        Assert.Equal(7, loaded["k1199"].Total);
    }

    [Fact]
    public async Task Prewarm_SkipsStored_WritesOnlyTheDatabase_NotTheMemory()
    {
        _localHandler.Respond(StartKey, StartJson);
        await Service().BatchStatsAsync([(StartKey, StartFen)], TrainingQuery, default);
        Assert.Single(_localHandler.Urls);

        using var memory = new MemoryCache(new MemoryCacheOptions());
        var r = await Service(memory).PrewarmAsync([(StartKey, StartFen), (RepertoireReach.Key(E4Fen), E4Fen)], TrainingQuery, 4, default);
        Assert.Equal((1, 1, 0), (r.Present, r.Fetched, r.Failed));
        Assert.Equal(2, _localHandler.Urls.Count);                 // nur die fehlende
        Assert.Equal(2, await _db.LocalExplorerPositions.CountAsync());
        Assert.Equal(0, memory.Count);

        _localConfigured = false;
        Assert.Equal(new RepertoireExplorerService.PrewarmResult(0, 0, 0),
            await Service().PrewarmAsync([(RepertoireReach.Key(D4Fen), D4Fen)], TrainingQuery, 4, default));
    }

    [Fact]
    public void Store_KeyIsAHash_PayloadRoundTrips()
    {
        var key = RepertoireExplorerService.LocalStoreKey(TrainingQuery, StartKey);
        Assert.Equal(32, key.Length);
        Assert.NotEqual(key, RepertoireExplorerService.LocalStoreKey(ExplorerQuery.Create("lichess", [1600], ["blitz"]), StartKey));
        var stats = new ExplorerPositionStats(1000, [new ExplorerMoveStat("e2e4", "e4", 600, "King's Pawn", "B00", 240, 120, 240, 1900)], 400, 200, 400);
        var back = RepertoireExplorerService.Unpack(RepertoireExplorerService.Pack(stats))!;
        Assert.Equal(stats, back, new StatsComparer());
        Assert.Null(RepertoireExplorerService.Unpack([1, 2, 3]));
    }

    private sealed class StatsComparer : IEqualityComparer<ExplorerPositionStats>
    {
        public bool Equals(ExplorerPositionStats? a, ExplorerPositionStats? b) => a!.ToJson() == b!.ToJson();
        public int GetHashCode(ExplorerPositionStats s) => s.ToJson().GetHashCode();
    }

    private sealed class SaveCounter : Microsoft.EntityFrameworkCore.Diagnostics.SaveChangesInterceptor
    {
        public int Count;
        public override ValueTask<Microsoft.EntityFrameworkCore.Diagnostics.InterceptionResult<int>> SavingChangesAsync(
            Microsoft.EntityFrameworkCore.Diagnostics.DbContextEventData eventData,
            Microsoft.EntityFrameworkCore.Diagnostics.InterceptionResult<int> result, CancellationToken cancellationToken = default)
        {
            Interlocked.Increment(ref Count);
            return ValueTask.FromResult(result);
        }
    }

    private sealed class StubHandler : HttpMessageHandler
    {
        private readonly Dictionary<string, string> _byKey = new();
        public HttpStatusCode Status = HttpStatusCode.OK;
        public readonly List<string> Urls = new();
        public string? LastAuth;

        public void Respond(string positionKey, string json) => _byKey[positionKey] = json;

        /// <summary>Stellungen, die mit 502 antworten.</summary>
        public readonly HashSet<string> FailKeys = new();
        /// <summary>Stellungen, die so lange brauchen (bricht mit dem Token ab).</summary>
        public readonly Dictionary<string, TimeSpan> SlowKeys = new();

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            var url = Uri.UnescapeDataString(request.RequestUri!.ToString());
            lock (Urls) Urls.Add(url);   // der lokale Weg fragt parallel
            LastAuth = request.Headers.Authorization?.ToString();
            if (Status != HttpStatusCode.OK) return new HttpResponseMessage(Status);

            var key = RepertoireReach.Key(System.Web.HttpUtility.ParseQueryString(request.RequestUri.Query)["fen"] ?? "");
            if (FailKeys.Contains(key)) return new HttpResponseMessage(HttpStatusCode.BadGateway);
            if (SlowKeys.TryGetValue(key, out var delay)) await Task.Delay(delay, ct);
            var json = _byKey.TryGetValue(key, out var j) ? j : """{"white":0,"draws":0,"black":0,"moves":[]}""";
            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(json, Encoding.UTF8, "application/json"),
            };
        }
    }
}
