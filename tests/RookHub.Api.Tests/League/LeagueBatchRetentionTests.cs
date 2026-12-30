using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.League;
using RookHub.Api.Services.Puzzles;
using RookHub.Api.Services.Scoresheet;

namespace RookHub.Api.Tests.League;

/// <summary>Speicherdauer der Stapel-Uploads.</summary>
public class LeagueBatchRetentionTests : IDisposable
{
    private static readonly DateTime Now = new(2026, 12, 24, 3, 0, 0, DateTimeKind.Utc);
    private readonly AppDbContext _db = new(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);

    public void Dispose() => _db.Dispose();

    private LeagueBatchUpload Batch(int ageDays, int? userId = null, bool finished = false)
    {
        var at = Now.AddDays(-ageDays);
        var b = new LeagueBatchUpload
        {
            Key = Guid.NewGuid().ToString("N"), ClubId = TestClubs.HomeId, UserId = userId, CreatedAt = at,
            FinishedAt = finished ? at : null, FileCount = 1, TotalBytes = 3,
        };
        b.Files.Add(new LeagueBatchUploadFile { FileName = "a.jpg", ContentType = "image/jpeg", Data = [1, 2, 3], Size = 3, CreatedAt = at });
        _db.LeagueBatchUploads.Add(b);
        return b;
    }

    [Fact]
    public async Task DailyRun_RemovesUnfinishedBatches_KeepsFreshOnes()
    {
        Batch(15);
        var fresh = Batch(1);
        await _db.SaveChangesAsync();
        var services = new ServiceCollection();
        services.AddSingleton(_db);
        await new AnonymousDataRetentionService(services.BuildServiceProvider().GetRequiredService<IServiceScopeFactory>(),
            NullLogger<AnonymousDataRetentionService>.Instance) { Clock = () => Now }.RunOnceAsync();
        Assert.Equal([fresh.Id], await _db.LeagueBatchUploads.Select(b => b.Id).ToListAsync());
        Assert.Equal(1, await _db.LeagueBatchUploadFiles.CountAsync());
    }

    private Task<(int Batches, int IpHashes)> Prune(RetentionOptions? o = null) => LeagueBatchRetention.PruneAsync(_db, Now, o ?? new RetentionOptions());

    private async Task<List<int>> LeftAsync() => await _db.LeagueBatchUploads.AsNoTracking().OrderBy(b => b.Id).Select(b => b.Id).ToListAsync();

    [Fact]
    public async Task OpenBatches_GoAfterThreeDays_UnlessAnImageCameToday()
    {
        Batch(4, userId: 7);
        var busy = Batch(4, userId: 7);
        busy.Files.Add(new LeagueBatchUploadFile { FileName = "b.jpg", ContentType = "image/jpeg", Data = [4], Size = 1, CreatedAt = Now.AddHours(-3) });
        var fresh = Batch(2);
        await _db.SaveChangesAsync();
        Assert.Equal(1, (await Prune()).Batches);
        Assert.Equal([busy.Id, fresh.Id], await LeftAsync());
    }

    [Fact]
    public async Task WithoutAccount_FinishedBatches_GoAfterFourteenDays_WithAccountTheyStayUntilDone()
    {
        Batch(15, finished: true);
        var younger = Batch(13, finished: true);
        var undone = Batch(500, userId: 7, finished: true);
        await _db.SaveChangesAsync();
        Assert.Equal(1, (await Prune()).Batches);
        Assert.Equal([younger.Id, undone.Id], await LeftAsync());
        Assert.Equal(1, (await Prune(new RetentionOptions { LeagueBatchAnonymousDays = 5 })).Batches);
    }

    /// <summary>Einlesung samt Archivbildern zu einem Stapel.</summary>
    private async Task ScanAsync(LeagueBatchUpload b, ScoresheetScanStatus status, params byte[][] archived)
    {
        var scan = new ScoresheetScan { UserId = 7, Status = status, FileName = "a.jpg" };
        _db.ScoresheetScans.Add(scan);
        await _db.SaveChangesAsync();
        for (var i = 0; i < archived.Length; i++)
            _db.ScoresheetScanArchives.Add(new ScoresheetScanArchive { ScoresheetScanId = scan.Id, Page = i + 1, Photo = archived[i], ExpiresAt = Now.AddDays(100) });
        b.ReadScanIds = b.ReadScanIds is null ? scan.Id.ToString() : $"{b.ReadScanIds},{scan.Id}";
        await _db.SaveChangesAsync();
    }

    private LeagueBatchUpload Done(int doneDays)
    {
        var b = Batch(doneDays + 5, userId: 7, finished: true);
        b.DoneAt = Now.AddDays(-doneDays);
        return b;
    }

    [Fact]
    public async Task DoneBatches_GoAfterNinetyDays_OnlyWhenEveryImageIsInTheArchive()
    {
        var archived = Done(91);
        var tooYoung = Done(89);
        var missing = Done(91);
        var different = Done(91);
        var expired = Done(91);
        var veryOld = Done(366);
        await _db.SaveChangesAsync();
        await ScanAsync(archived, ScoresheetScanStatus.Done, [1, 2, 3]);
        await ScanAsync(tooYoung, ScoresheetScanStatus.Done, [1, 2, 3]);
        await ScanAsync(different, ScoresheetScanStatus.Done, [9, 9, 9]);
        await ScanAsync(expired, ScoresheetScanStatus.Done, [1, 2, 3]);
        var scanId = int.Parse(expired.ReadScanIds!);
        (await _db.ScoresheetScanArchives.SingleAsync(a => a.ScoresheetScanId == scanId)).ExpiresAt = Now.AddDays(-1);
        await _db.SaveChangesAsync();
        Assert.Equal(2, (await Prune()).Batches);
        Assert.DoesNotContain(archived.Id, await LeftAsync());
        Assert.DoesNotContain(veryOld.Id, await LeftAsync());
        Assert.Equal([tooYoung.Id, missing.Id, different.Id, expired.Id], await LeftAsync());
    }

    [Theory]
    [InlineData(ScoresheetScanStatus.Pending, false, 0)]
    [InlineData(ScoresheetScanStatus.Running, false, 0)]
    [InlineData(ScoresheetScanStatus.Pending, true, 1)]   // verworfene Einlesungen behalten ihren Status
    [InlineData(ScoresheetScanStatus.Done, false, 1)]
    public async Task BatchWithARunningRead_Stays(ScoresheetScanStatus status, bool discarded, int removed)
    {
        var b = Done(400);
        await _db.SaveChangesAsync();
        await ScanAsync(b, status);
        if (discarded) (await _db.ScoresheetScans.SingleAsync()).FileName = ScoresheetScanRows.DiscardedMark;
        await _db.SaveChangesAsync();
        Assert.Equal(removed, (await Prune()).Batches);
    }

    [Fact]
    public async Task AddressHash_IsClearedAfterTwoDays()
    {
        var old = Batch(3, finished: true);
        var fresh = Batch(1);
        (old.AnonIpHash, fresh.AnonIpHash) = ("ip1", "ip2");
        await _db.SaveChangesAsync();
        Assert.Equal(1, (await Prune()).IpHashes);
        Assert.Null((await _db.LeagueBatchUploads.AsNoTracking().SingleAsync(b => b.Id == old.Id)).AnonIpHash);
        Assert.Equal("ip2", (await _db.LeagueBatchUploads.AsNoTracking().SingleAsync(b => b.Id == fresh.Id)).AnonIpHash);
    }
}
