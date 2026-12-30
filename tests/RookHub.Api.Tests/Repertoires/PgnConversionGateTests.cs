using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Abstractions;
using Microsoft.AspNetCore.Mvc.Filters;
using Microsoft.AspNetCore.Routing;
using RookHub.Api.Exceptions;
using RookHub.Api.Filters;
using RookHub.Api.Services.Repertoires;
using RookHub.Api.Tests.Accounts;

namespace RookHub.Api.Tests.Repertoires;

/// <summary>Nur wenige PGN-Umwandlungen (Baum ↔ Linien) laufen gleichzeitig; wer keinen Platz bekommt, bekommt 429 mit Code.</summary>
public class PgnConversionGateTests
{
    [Fact]
    public async Task Run_RunsAtMostTheAllowedNumberAtOnce_AndAllOfThem()
    {
        var gate = new PgnConversionGate(2, TimeSpan.FromSeconds(60));
        int running = 0, most = 0;
        var results = await Task.WhenAll(Enumerable.Range(0, 8).Select(i => Task.Run(() => gate.RunAsync(() =>
        {
            var now = Interlocked.Increment(ref running);
            int seen;
            while (now > (seen = Volatile.Read(ref most))) Interlocked.CompareExchange(ref most, now, seen);
            Thread.Sleep(20);
            Interlocked.Decrement(ref running);
            return i;
        }))));

        Assert.Equal(Enumerable.Range(0, 8), results);
        Assert.InRange(most, 1, 2);
    }

    [Fact]
    public async Task Run_GivesTheSlotBack_WhenTheConversionFails()
    {
        var gate = new PgnConversionGate(1, TimeSpan.Zero);
        await Assert.ThrowsAsync<DomainValidationException>(() => gate.RunAsync<int>(() => throw new DomainValidationException("x")));
        Assert.Equal(1, await gate.RunAsync(() => 1));
    }

    /// <summary>Eine Schranke mit einem einzigen Platz, den bis zum <c>Dispose</c> eine andere Umwandlung hält.</summary>
    internal sealed class Occupied : IDisposable
    {
        public PgnConversionGate Gate { get; } = new(1, TimeSpan.Zero);
        private readonly ManualResetEventSlim _release = new();
        private readonly Task _running;

        public Occupied()
        {
            using var started = new ManualResetEventSlim();
            _running = Task.Factory.StartNew(() => Gate.RunAsync(() => { started.Set(); _release.Wait(); return 0; }),
                TaskCreationOptions.LongRunning).Unwrap();
            started.Wait();
        }

        public void Dispose()
        {
            _release.Set();
            _running.Wait();
            _release.Dispose();
        }
    }

    [Fact]
    public async Task Run_WithoutAFreeSlot_AnswersWith429AndCode()
    {
        using var occupied = new Occupied();
        var e = await Assert.ThrowsAsync<ServerBusyException>(() => occupied.Gate.RunAsync(() => 1));
        var ctx = new ExceptionContext(new ActionContext(new DefaultHttpContext(), new RouteData(), new ActionDescriptor()), new List<IFilterMetadata>())
        {
            Exception = e,
        };

        new DomainExceptionFilter().OnException(ctx);

        Assert.Equal(StatusCodes.Status429TooManyRequests, Assert.IsType<ObjectResult>(ctx.Result).StatusCode);
        Assert.Equal("pgn_conversion_busy", ApiErrorCodesTests.CodeOf(ctx.Result));
    }

    /// <summary>Jeder Aufruf in der API läuft über die Schranke.</summary>
    [Fact]
    public void EveryCaller_UsesTheGate()
    {
        var calls = new Regex(@"PgnTreeMerger\.(ToTree|ToLines)\(");
        var gated = new Regex(@"RunAsync\(\s*\(\)\s*=>\s*PgnTreeMerger\.(ToTree|ToLines)\(");
        var sources = Directory.EnumerateFiles(StartupSource.ApiDir(), "*.cs", SearchOption.AllDirectories)
            .Where(f => !f.Contains($"{Path.DirectorySeparatorChar}Migrations{Path.DirectorySeparatorChar}") && !f.Contains($"{Path.DirectorySeparatorChar}obj{Path.DirectorySeparatorChar}"))
            .Select(File.ReadAllText).ToList();

        Assert.Equal(4, sources.Sum(s => calls.Matches(s).Count));
        Assert.Equal(4, sources.Sum(s => gated.Matches(s).Count));
    }
}
