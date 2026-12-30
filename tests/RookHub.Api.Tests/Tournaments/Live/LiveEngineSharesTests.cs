using System.IO.Pipelines;
using System.Security.Claims;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using RookHub.Api.Controllers.Tournaments;
using System.Text;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Services.EngineBroker;
using RookHub.Api.Services.Engines;
using RookHub.Api.Services.Tournaments.Live;

namespace RookHub.Api.Tests.Tournaments.Live;

/// <summary>Engine im Link (1.133.0): Marke, erlaubte Stellungen, geteilte Suche mit Lastgrenzen.</summary>
public class LiveEngineSharesTests
{
    private const string Start = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
    private const string AfterE4 = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1";
    private static readonly EngineRef Lc0 = new("rhe_lc0", "Lc0 0.31", 4, 1024, EngineSource.Local, Online: true);
    private static readonly LiveEngineShare Share = new(7, Lc0.Id, Lc0.Name, "AbCdEfGh", "IjKlMnOp", DateTimeOffset.UtcNow.AddDays(1));

    private sealed class Clock(DateTimeOffset now) : TimeProvider
    {
        public DateTimeOffset Now { get; set; } = now;
        public override DateTimeOffset GetUtcNow() => Now;
    }

    [Fact]
    public void Token_RoundTrip_KeepsOwnerEngineAndGame()
    {
        var tokens = new LiveEngineShareTokens(new EphemeralDataProtectionProvider());
        var t = tokens.Seal(7, "rhe_lc0", "Lc0 | GPU", "AbCdEfGh", "IjKlMnOp");
        var s = tokens.Open(t);
        Assert.NotNull(s);
        Assert.Equal((7, "rhe_lc0", "Lc0 | GPU", "AbCdEfGh", "IjKlMnOp"), (s!.OwnerUserId, s.EngineId, s.EngineName, s.RoundId, s.GameId));
    }

    [Fact]
    public void Token_TamperedOrExpired_IsNull()
    {
        var clock = new Clock(DateTimeOffset.UtcNow);
        var tokens = new LiveEngineShareTokens(new EphemeralDataProtectionProvider(), clock);
        var t = tokens.Seal(7, "rhe_lc0", "Lc0", "AbCdEfGh", "IjKlMnOp");
        Assert.Null(tokens.Open(t[..^3] + "xyz"));
        Assert.Null(tokens.Open("nonsense"));
        Assert.Null(tokens.Open(null));
        clock.Now += LiveEngineShareTokens.Lifetime + TimeSpan.FromMinutes(1);
        Assert.Null(tokens.Open(t));
    }

    [Fact]
    public void Positions_OnlyMainlineOfTheGame()
    {
        var keys = LiveEngineSharePositions.KeysOf("[Event \"x\"]\n\n1. e4 e5 2. Nf3 *");
        Assert.Contains(LiveEngineShareHub.PositionKey(Start)!, keys);
        Assert.Contains(LiveEngineShareHub.PositionKey(AfterE4)!, keys);
        Assert.Contains("rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq", keys);
        Assert.DoesNotContain("rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq", keys);   // 1. d4 kam nicht vor
        Assert.Single(LiveEngineSharePositions.KeysOf(null));
    }

    /// <summary>Broker-Attrappe: jede Suche bekommt eine Leitung, in die der Test Zeilen schreibt.</summary>
    private sealed class FakeBroker
    {
        public List<(EngineWork Work, Pipe Pipe, CancellationToken Ct)> Calls { get; } = new();

        public Task<EngineAnalysisSession> Analyse(EngineRef engine, EngineWork work, CancellationToken ct)
        {
            var pipe = new Pipe();
            lock (Calls) Calls.Add((work, pipe, ct));
            ct.Register(() => pipe.Writer.Complete());
            return Task.FromResult(new EngineAnalysisSession(200, pipe.Reader.AsStream()));
        }

        public async Task Send(int call, string line) => await Calls[call].Pipe.Writer.WriteAsync(Encoding.UTF8.GetBytes(line + "\n"));
        public Task End(int call) { Calls[call].Pipe.Writer.Complete(); return Task.CompletedTask; }
    }

    private static (LiveEngineShareHub Hub, FakeBroker Broker, EngineActivityTracker Activity) NewHub()
    {
        var broker = new FakeBroker();
        var activity = new EngineActivityTracker();
        var hub = new LiveEngineShareHub(broker.Analyse, new MemoryCache(new MemoryCacheOptions()), activity, NullLogger.Instance);
        return (hub, broker, activity);
    }

    private static async Task<List<string>> ReadAll(LiveEngineShareStream s)
    {
        var list = new List<string>();
        using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(5));
        await foreach (var l in s.Lines!.ReadAllAsync(cts.Token)) list.Add(l);
        return list;
    }

    private static async Task WaitFor(Func<bool> cond)
    {
        for (var i = 0; i < 200 && !cond(); i++) await Task.Delay(10);
        Assert.True(cond());
    }

    private const string Line = "{\"depth\":5,\"nodes\":1200,\"bestmove\":\"e7e5\",\"pvs\":[{\"cp\":30,\"moves\":[\"e7e5\"]}]}";

    [Fact]
    public async Task SameFen_TwoViewers_ShareOneSearch_Lc0ByNodes_ThenCached()
    {
        var (hub, broker, _) = NewHub();
        using var a = hub.Open(Share, Lc0, AfterE4, 2);
        await WaitFor(() => broker.Calls.Count == 1);
        using var b = hub.Open(Share, Lc0, AfterE4, 2);
        Assert.Equal(LiveEngineShareStream.Kind.Lines, b.Status);
        Assert.Equal(500_000, broker.Calls[0].Work.Nodes);
        Assert.Null(broker.Calls[0].Work.Depth);

        await broker.Send(0, "{\"keepalive\":true}");
        await broker.Send(0, Line);
        await broker.End(0);
        Assert.Equal([Line], await ReadAll(a));
        Assert.Equal([Line], await ReadAll(b));
        await WaitFor(() => hub.RunningCount == 0);

        using var c = hub.Open(Share, Lc0, AfterE4, 2);
        Assert.Equal([Line], await ReadAll(c));
        Assert.Single(broker.Calls);   // aus dem Cache
    }

    [Fact]
    public async Task StreamEndsWithoutBestMove_NotCached()
    {
        var (hub, broker, _) = NewHub();
        using var a = hub.Open(Share, Lc0, AfterE4, 2);
        await WaitFor(() => broker.Calls.Count == 1);
        await broker.Send(0, "{\"depth\":5,\"nodes\":1200,\"pvs\":[{\"cp\":30,\"moves\":[\"e7e5\"]}]}");
        await broker.End(0);
        Assert.Single(await ReadAll(a));                    // der Zwischenstand wird gezeigt
        await WaitFor(() => hub.RunningCount == 0);
        using var b = hub.Open(Share, Lc0, AfterE4, 2);
        await WaitFor(() => broker.Calls.Count == 2);       // der Nächste rechnet neu
    }

    [Theory]
    [InlineData("Stockfish 18", 30, 9000, true)]            // Zieltiefe erreicht
    [InlineData("Stockfish 18", 29, 9000, false)]
    [InlineData("Lc0 0.31", 12, 500_000, true)]             // Lc0 zählt nach Knoten
    [InlineData("Lc0 0.31", 31, 400_000, false)]
    public async Task GoalReached_WithoutBestMove_CachedOnlyThen(string name, int depth, int nodes, bool cached)
    {
        var (hub, broker, _) = NewHub();
        var engine = Lc0 with { Name = name };
        using var a = hub.Open(Share, engine, AfterE4, 2);
        await WaitFor(() => broker.Calls.Count == 1);
        await broker.Send(0, $"{{\"depth\":{depth},\"nodes\":{nodes},\"pvs\":[{{\"cp\":30,\"moves\":[\"e7e5\"]}}]}}");
        await broker.End(0);
        await ReadAll(a);
        await WaitFor(() => hub.RunningCount == 0);
        using var b = hub.Open(Share, engine, AfterE4, 2);
        if (cached) Assert.Single(await ReadAll(b));
        else await WaitFor(() => broker.Calls.Count == 2);
        Assert.Equal(cached ? 1 : 2, broker.Calls.Count);
    }

    [Fact]
    public async Task OtherFen_WhileRunning_IsBusy()
    {
        var (hub, broker, _) = NewHub();
        using var a = hub.Open(Share, Lc0, AfterE4, 2);
        await WaitFor(() => broker.Calls.Count == 1);
        using var b = hub.Open(Share, Lc0, Start, 2);
        Assert.Equal(LiveEngineShareStream.Kind.Busy, b.Status);
    }

    [Fact]
    public void OwnerComputing_IsBusy_NoSearch()
    {
        var (hub, broker, activity) = NewHub();
        activity.Begin(7, Lc0.Id);
        using var a = hub.Open(Share, Lc0, AfterE4, 2);
        Assert.Equal(LiveEngineShareStream.Kind.Busy, a.Status);
        Assert.Empty(broker.Calls);
    }

    [Fact]
    public async Task OwnerStartsDuringSearch_SharedSearchYields_NotCached()
    {
        var (hub, broker, activity) = NewHub();
        using var a = hub.Open(Share, Lc0, AfterE4, 2);
        await WaitFor(() => broker.Calls.Count == 1);
        await broker.Send(0, Line);
        await WaitFor(() => a.Lines!.Count > 0 || a.Lines!.TryPeek(out _));
        activity.Begin(7, Lc0.Id);   // Besitzer rechnet selbst
        await broker.Send(0, Line);
        await WaitFor(() => hub.RunningCount == 0);
        Assert.True(broker.Calls[0].Ct.IsCancellationRequested);
        activity.End(7, Lc0.Id);
        using var c = hub.Open(Share, Lc0, AfterE4, 2);
        Assert.Equal(LiveEngineShareStream.Kind.Lines, c.Status);
        await WaitFor(() => broker.Calls.Count == 2);   // nicht aus dem Cache
    }

    [Fact]
    public async Task LastViewerLeaves_SearchStops()
    {
        var (hub, broker, activity) = NewHub();
        var a = hub.Open(Share, Lc0, AfterE4, 2);
        await WaitFor(() => broker.Calls.Count == 1);
        Assert.True(activity.IsEngineBusy(Lc0.Id));
        a.Dispose();
        await WaitFor(() => hub.RunningCount == 0);
        Assert.True(broker.Calls[0].Ct.IsCancellationRequested);
        Assert.False(activity.IsEngineBusy(Lc0.Id));
    }

    [Fact]
    public async Task StockfishByDepth()
    {
        var (hub, broker, _) = NewHub();
        using var a = hub.Open(Share, Lc0 with { Name = "Stockfish 18" }, AfterE4, 3);
        await WaitFor(() => broker.Calls.Count == 1);
        Assert.Equal(LiveEngineShareHub.Depth, broker.Calls[0].Work.Depth);
        Assert.Null(broker.Calls[0].Work.Nodes);
        Assert.Equal(3, broker.Calls[0].Work.MultiPv);
    }

    private static LiveEngineSharesController Controller(LiveEngineShareTokens tokens, int? userId)
    {
        var c = new LiveEngineSharesController(tokens, new MemoryCache(new MemoryCacheOptions()));
        var identity = userId is { } id ? new ClaimsIdentity([new Claim(ClaimTypes.NameIdentifier, id.ToString())], "test") : new ClaimsIdentity();
        c.ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext { User = new ClaimsPrincipal(identity) } };
        return c;
    }

    [Fact]
    public void Get_GuestSeesNameButNotEngineId_OwnerIsMine_BrokenIs404()
    {
        var tokens = new LiveEngineShareTokens(new EphemeralDataProtectionProvider());
        var t = tokens.Seal(7, "rhe_lc0", "Lc0", "AbCdEfGh", "IjKlMnOp");
        var guest = Assert.IsType<OkObjectResult>(Controller(tokens, null).Get(t)).Value!;
        Assert.Equal("Lc0", guest.GetType().GetProperty("engineName")!.GetValue(guest));
        Assert.Equal(false, guest.GetType().GetProperty("mine")!.GetValue(guest));
        Assert.Null(guest.GetType().GetProperty("engineId")!.GetValue(guest));
        var owner = Assert.IsType<OkObjectResult>(Controller(tokens, 7).Get(t)).Value!;
        Assert.Equal("rhe_lc0", owner.GetType().GetProperty("engineId")!.GetValue(owner));
        Assert.IsType<NotFoundObjectResult>(Controller(tokens, 7).Get("kaputt"));
    }
}
