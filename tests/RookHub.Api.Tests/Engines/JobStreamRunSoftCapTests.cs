using System.IO.Pipelines;
using System.Text;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services.Engines;

namespace RookHub.Api.Tests.Engines;

/// <summary>
/// Zeitdeckel im Stream-Lauf (1.147.0, Prod-Auftrag 3823998): rechnet die Engine nach der Frist noch, steht die Mindesttiefe
/// aber schon, beendet <see cref="JobStreamRun"/> den Stream selbst — auch wenn gerade KEINE Zeile kommt (die explodierende
/// Tiefe schweigt minutenlang). Ohne Mindesttiefe rechnet er weiter.
/// </summary>
public class JobStreamRunSoftCapTests
{
    private const string Fen = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1";

    private static string Line(int depth) =>
        $"{{\"time\":9,\"depth\":{depth},\"nodes\":{depth * 100},\"pvs\":[{{\"moves\":[\"e7e5\"],\"cp\":-25,\"depth\":{depth}}}]}}\n";

    private static async Task<(AppDbContext Db, AnalysisJob Job)> JobAsync(int targetDepth = 20)
    {
        var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        var job = new AnalysisJob
        {
            UserId = 1, Fen = Fen, EngineId = "rhe_test", TargetDepth = targetDepth, MultiPv = 1,
            Status = AnalysisJobStatus.Running, Background = true, Batch = true,
        };
        db.AnalysisJobs.Add(job);
        await db.SaveChangesAsync();
        return (db, job);
    }

    /// <summary>Schreibt die Zeilen und hält den Stream dann offen — die Engine rechnet still weiter.</summary>
    private static async Task<Stream> HangingStreamAsync(params int[] depths)
    {
        var pipe = new Pipe();
        foreach (var d in depths) await pipe.Writer.WriteAsync(Encoding.UTF8.GetBytes(Line(d)));
        await pipe.Writer.FlushAsync();
        return pipe.Reader.AsStream();
    }

    private static JobStreamRun Run(AppDbContext db, AnalysisJob job, SoftTimeCap? cap) =>
        new(db, job, job.EngineId, new AnalysisJobLive(), NullLogger.Instance, snapshotStep: 0,
            persistInterval: TimeSpan.FromSeconds(5), firstLineTimeout: TimeSpan.FromSeconds(30),
            stallTimeout: TimeSpan.FromSeconds(30), softCap: cap);

    [Fact]
    public async Task SoftCap_MinDepthReached_StopsSilentStream_AndJobIsDone()
    {
        var (db, job) = await JobAsync();
        var run = Run(db, job, new SoftTimeCap(TimeSpan.FromMilliseconds(200), MinDepth: 14));
        using var ct = new CancellationTokenSource(TimeSpan.FromSeconds(20));   // Notbremse, falls der Deckel nicht greift

        var end = await run.ConsumeAsync(await HangingStreamAsync(12, 13, 14, 15), ct.Token);
        await run.FinishAsync();

        Assert.False(ct.IsCancellationRequested);
        Assert.Equal(StreamEnd.Ended, end);
        Assert.True(run.SoftCapped);
        Assert.Equal(15, job.ReachedDepth);
        var facts = run.Facts(cancelledByUs: false, liveOnEngine: false, TimeSpan.FromSeconds(60));
        Assert.Equal(RunEndKind.Done, AnalysisJobRunEnd.ClassifyRunEnd(facts).Kind);
    }

    [Fact]
    public async Task SoftCap_BelowMinDepth_KeepsRunning()
    {
        var (db, job) = await JobAsync();
        var run = Run(db, job, new SoftTimeCap(TimeSpan.FromMilliseconds(100), MinDepth: 14));
        using var ct = new CancellationTokenSource(TimeSpan.FromSeconds(1));   // „unser" Abbruch nach 1 s

        var end = await run.ConsumeAsync(await HangingStreamAsync(10, 11, 12, 13), ct.Token);
        await run.FinishAsync();

        Assert.Equal(StreamEnd.Ended, end);
        Assert.False(run.SoftCapped);
        Assert.Equal(13, job.ReachedDepth);
        var facts = run.Facts(cancelledByUs: true, liveOnEngine: false, TimeSpan.FromSeconds(60));
        Assert.Equal(RunEndKind.Paused, AnalysisJobRunEnd.ClassifyRunEnd(facts).Kind);
    }

    [Fact]
    public async Task NoSoftCap_NeverStopsByItself()
    {
        var (db, job) = await JobAsync();
        var run = Run(db, job, cap: null);
        using var ct = new CancellationTokenSource(TimeSpan.FromMilliseconds(800));

        await run.ConsumeAsync(await HangingStreamAsync(14, 15, 16), ct.Token);

        Assert.False(run.SoftCapped);
        Assert.True(ct.IsCancellationRequested);
    }
}
