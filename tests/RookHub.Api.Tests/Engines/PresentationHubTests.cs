using System.ComponentModel.DataAnnotations;
using System.Text;
using RookHub.Api.Controllers.Engines;
using RookHub.Api.DTOs.Engines;
using RookHub.Api.Services.Engines.Presentations;

namespace RookHub.Api.Tests.Engines;

public class PresentationHubTests
{
    private sealed class Clock : TimeProvider
    {
        public DateTimeOffset Now = new(2027, 1, 1, 12, 0, 0, TimeSpan.Zero);
        public override DateTimeOffset GetUtcNow() => Now;
    }

    private readonly Clock _clock = new();
    private readonly PresentationHub _hub;
    public PresentationHubTests() => _hub = new PresentationHub(_clock);

    private static PresentationFrame Frame(string title) => new() { Fen = "8/8/8/8/8/8/8/K1k5 w - - 0 1", Title = title };
    private static string? Next(PresentationHub.Subscription sub) => sub.Events.TryRead(out var e) ? e : null;

    [Fact]
    public void Pair_WithCode_ScreenSeesFramesAndEnd()
    {
        var screen = _hub.Create()!;
        Assert.Matches("^[0-9]{6}$", screen.Code);
        using var sub = _hub.Subscribe(screen.Id)!;
        Assert.StartsWith("event: waiting", Next(sub));

        var key = _hub.Pair($"{screen.Code[..3]} {screen.Code[3..]}", 7)!;   // so steht er am Bildschirm
        Assert.StartsWith("event: paired", Next(sub));
        Assert.True(_hub.Show(key, 7, Frame("Runde 1")));
        var evt = Next(sub)!;
        Assert.StartsWith("event: frame\ndata: {", evt);
        Assert.Contains("\"title\":\"Runde 1\"", evt);
        Assert.DoesNotContain("comment", evt);

        _hub.End(key, 7);
        Assert.StartsWith("event: end", Next(sub));
        Assert.True(sub.Events.Completion.IsCompleted);
        Assert.False(_hub.Show(key, 7, Frame("zu spät")));
        Assert.Equal(0, _hub.Count);
    }

    [Fact]
    public void Pair_CodeWorksOnce()
    {
        var code = _hub.Create()!.Code;
        Assert.NotNull(_hub.Pair(code, 7));
        Assert.Null(_hub.Pair(code, 8));
        Assert.Null(_hub.Pair("", 8));
    }

    [Fact]
    public void Show_ForeignAccountOrWrongKey_IsRejected()
    {
        var screen = _hub.Create()!;
        var key = _hub.Pair(screen.Code, 7)!;
        Assert.False(_hub.Show(key, 8, Frame("fremd")));
        Assert.False(_hub.Show(screen.Id, 7, Frame("Kennung statt Schlüssel")));
        Assert.False(_hub.Show(null, 7, Frame("ohne")));
        _hub.End(key, 8);
        Assert.True(_hub.Show(key, 7, Frame("eigen")));
    }

    [Fact]
    public void Subscribe_AfterReload_StartsWithTheLastFrame_AndSlowScreensSkip()
    {
        var screen = _hub.Create()!;
        var key = _hub.Pair(screen.Code, 7)!;
        using var slow = _hub.Subscribe(screen.Id)!;
        for (var i = 1; i <= 5; i++) _hub.Show(key, 7, Frame("Zug " + i));
        Assert.Contains("Zug 5", Next(slow));
        Assert.Null(Next(slow));
        using var again = _hub.Subscribe(screen.Id)!;
        Assert.Contains("Zug 5", Next(again));
    }

    [Fact]
    public void Lifetimes_UnusedCodeAndIdlePresentationEnd()
    {
        var unused = _hub.Create()!;
        var used = _hub.Create()!;
        var key = _hub.Pair(used.Code, 7)!;
        _clock.Now += PresentationHub.CodeLifetime;
        Assert.Null(_hub.Pair(unused.Code, 7));
        Assert.Null(_hub.Subscribe(unused.Id));
        Assert.True(_hub.Show(key, 7, Frame("läuft weiter")));
        _clock.Now += PresentationHub.IdleLifetime;
        Assert.False(_hub.Show(key, 7, Frame("eingeschlafen")));
    }

    [Fact]
    public void Limits_StreamsPerScreenAndScreens()
    {
        var screen = _hub.Create()!;
        var subs = Enumerable.Range(0, PresentationHub.MaxStreamsPerScreen).Select(_ => _hub.Subscribe(screen.Id)!).ToList();
        Assert.Null(_hub.Subscribe(screen.Id));
        subs[0].Dispose();
        Assert.NotNull(_hub.Subscribe(screen.Id));
        while (_hub.Count < PresentationHub.MaxScreens) Assert.NotNull(_hub.Create());
        Assert.Null(_hub.Create());
    }

    [Fact]
    public async Task PumpAsync_WritesEventsAndHeartbeat_UntilTheEnd()
    {
        var screen = _hub.Create()!;
        var key = _hub.Pair(screen.Code, 7)!;
        using var sub = _hub.Subscribe(screen.Id)!;
        using var body = new MemoryStream();
        var pump = PresentationsController.PumpAsync(body, sub, TimeSpan.FromMilliseconds(20), CancellationToken.None);
        await Task.Delay(120);
        _hub.End(key, 7);
        await pump.WaitAsync(TimeSpan.FromSeconds(5));
        var text = Encoding.UTF8.GetString(body.ToArray());
        Assert.StartsWith("event: paired", text);
        Assert.Contains(": ping\n\n", text);
        Assert.EndsWith("event: end\ndata: {}\n\n", text);
    }

    [Fact]
    public void Frame_EngineLines_ReachTheScreen_AtMostFive()
    {
        var screen = _hub.Create()!;
        var key = _hub.Pair(screen.Code, 7)!;
        using var sub = _hub.Subscribe(screen.Id)!;
        var frame = Frame("x");
        frame.Depth = 21;
        frame.Lines = [new() { Eval = "+0.30", San = "1. e4 e5" }];
        bool Valid() => Validator.TryValidateObject(frame, new ValidationContext(frame), null, true);
        Assert.True(Valid());
        _hub.Show(key, 7, frame);
        var evt = Next(sub)!;
        Assert.Contains("\"san\":\"1. e4 e5\"", evt);
        Assert.Contains("\"depth\":21", evt);
        frame.Lines = Enumerable.Range(0, 6).Select(_ => new PresentationLine { Eval = "0.00", San = "1. e4" }).ToList();
        Assert.False(Valid());
    }

    [Theory]
    [InlineData("e2e4", "e2", true)]
    [InlineData("e2e9", "e2", false)]
    [InlineData("e2e4", "<b>", false)]
    public void Frame_OnlyRealSquares(string lastMove, string from, bool valid)
    {
        var frame = Frame("x");
        frame.LastMove = lastMove;
        var arrow = new PresentationArrow { From = from, To = "e4" };
        var ok = Validator.TryValidateObject(frame, new ValidationContext(frame), null, true)
            && Validator.TryValidateObject(arrow, new ValidationContext(arrow), null, true);
        Assert.Equal(valid, ok);
    }
}
