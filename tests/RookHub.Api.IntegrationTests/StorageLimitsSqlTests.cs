using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.Ebooks;
using RookHub.Api.Services.Engines.AnalysisRooms;
using RookHub.Api.Services.League;
using RookHub.Api.Services.Social;
using Xunit;
using Uploader = RookHub.Api.Services.League.LeagueBatchUploadService.Uploader;

namespace RookHub.Api.IntegrationTests;

/// <summary>Obergrenzen und Fristen der Ablagen gegen ECHTES MariaDB: InMemory geht bei Zählern (ExecuteUpdate in einer
/// Transaktion), beim Löschen mit <c>ORDER BY … LIMIT</c> und bei <c>LENGTH</c> andere Wege.</summary>
public class StorageLimitsSqlTests(StorageLimitsSqlFixture fixture) : IAsyncLifetime, IClassFixture<StorageLimitsSqlFixture>
{
    public Task InitializeAsync() => fixture.ResetAsync();
    public Task DisposeAsync() => Task.CompletedTask;

    private static LeagueBatchUploadService Batches(AppDbContext db) =>
        new(db, new AdminMessageService(db, new NotificationService(db)), new NotificationService(db));

    private static async Task<int> ClubAsync(AppDbContext db)
    {
        var club = new LeagueClub { Name = "Verein", TeamPrefix = "Verein", AnonName = "Verein" };
        db.LeagueClubs.Add(club);
        await db.SaveChangesAsync();
        return club.Id;
    }

    [MySqlFact]
    public async Task BatchImages_ArrivingTogether_AreAllCounted_FinishedBatchTakesNone()
    {
        await using var db = fixture.Schema.NewContext();
        var anon = Uploader.Share("T", "ip1", await ClubAsync(db));
        var key = (await Batches(db).StartAsync(anon, null, default)).State!.Key;
        await Task.WhenAll(Enumerable.Range(0, 12).Select(async i =>
        {
            await using var own = fixture.Schema.NewContext();
            Assert.Null((await Batches(own).AddFileAsync(anon, key, new byte[100], "image/jpeg", $"{i}.jpg", default)).Reason);
        }));
        var row = await db.LeagueBatchUploads.AsNoTracking().SingleAsync();
        Assert.Equal((12, 1200L, 12), (row.FileCount, row.TotalBytes, await db.LeagueBatchUploadFiles.CountAsync()));

        await db.LeagueBatchUploads.ExecuteUpdateAsync(s => s.SetProperty(b => b.FinishedAt, DateTime.UtcNow));
        Assert.Equal("finished", (await Batches(db).AddFileAsync(anon, key, new byte[100], "image/jpeg", "x.jpg", default)).Reason);
    }

    [MySqlFact]
    public async Task BatchRetention_DeletesImagesAndBatch_ClearsTheAddressHash()
    {
        await using var db = fixture.Schema.NewContext();
        var club = await ClubAsync(db);
        var now = DateTime.UtcNow;
        LeagueBatchUpload New(int days, bool finished) => new()
        {
            Key = Guid.NewGuid().ToString("N"), ClubId = club, ShareHash = "h", AnonIpHash = "ip", CreatedAt = now.AddDays(-days),
            FinishedAt = finished ? now.AddDays(-days) : null, FileCount = 1, TotalBytes = 3,
            Files = { new LeagueBatchUploadFile { FileName = "a.jpg", ContentType = "image/jpeg", Data = [1, 2, 3], Size = 3, CreatedAt = now.AddDays(-days) } },
        };
        var kept = New(10, true);
        db.LeagueBatchUploads.AddRange(New(15, true), New(4, false), kept);
        await db.SaveChangesAsync();
        Assert.Equal((2, 3), await LeagueBatchRetention.PruneAsync(db, now, new RetentionOptions()));
        var left = await db.LeagueBatchUploads.AsNoTracking().SingleAsync();
        Assert.Equal((kept.Id, (string?)null), (left.Id, left.AnonIpHash));
        Assert.Equal(1, await db.LeagueBatchUploadFiles.CountAsync());
    }

    [MySqlFact]
    public async Task ReadingPositions_ExpiredFirst_ThenTheOldestOverTheCap()
    {
        await using var db = fixture.Schema.NewContext();
        var book = new Ebook { Title = "Buch", Source = EbookSource.Library };
        db.Ebooks.Add(book);
        await db.SaveChangesAsync();
        var now = DateTime.UtcNow;
        for (var i = 0; i < 20; i++)
            db.EbookAnonymousProgresses.Add(new EbookAnonymousProgress { EbookId = book.Id, SessionId = $"b{i:00}", Page = 1, UpdatedAt = now.AddDays(-i) });
        await db.SaveChangesAsync();
        Assert.Equal(17, await EbookAnonymousProgressRetention.PruneAsync(db, now.AddDays(-10), 3, chunkSize: 4));
        Assert.Equal(["b00", "b01", "b02"], await db.EbookAnonymousProgresses.AsNoTracking().OrderBy(p => p.SessionId).Select(p => p.SessionId).ToListAsync());
    }

    [MySqlFact]
    public async Task RoomSizes_AreAddedInTheDatabase_AsUtf8Bytes()
    {
        await using var db = fixture.Schema.NewContext();
        const string tree = "{\"n\":[],\"c\":\"ä\"}";
        db.AnalysisRooms.Add(new AnalysisRoom
        {
            Token = "tokgroesse1", EditKeyHash = "h", StartFen = RoomChess.StartFen, TreeJson = tree, NotesJson = "{}",
            CreatedAt = DateTime.UtcNow, LastActivityAt = DateTime.UtcNow,
        });
        await db.SaveChangesAsync();
        await AnalysisRoomService.BackfillSizesAsync(db, default);
        Assert.Equal(AnalysisRoomLimits.SizeOf(tree, "{}"), (await db.AnalysisRooms.AsNoTracking().SingleAsync()).SizeBytes);
    }

    [MySqlFact]
    public async Task GuestRooms_LargeOnesGoFirst_ThenTheLongestUnused()
    {
        await using var db = fixture.Schema.NewContext();
        var now = DateTime.UtcNow;
        AnalysisRoom New(int n, int size, int hoursAgo) => new()
        {
            Token = $"tokreihe{n:00}", EditKeyHash = "h", StartFen = RoomChess.StartFen, TreeJson = "{\"n\":[]}", SizeBytes = size,
            CreatedAt = now.AddDays(-5), LastActivityAt = now.AddHours(-hoursAgo),
        };
        db.AnalysisRooms.AddRange(New(1, 2_000, 90), New(2, 400_000, 1), New(3, 400_000, 20), New(4, 200_000, 2));
        await db.SaveChangesAsync();
        Assert.Equal(1, await AnalysisRoomService.PruneBytesAsync(db, 1024 * 1024, 2, default));
        Assert.Equal(["tokreihe01", "tokreihe02", "tokreihe04"],
            await db.AnalysisRooms.AsNoTracking().OrderBy(r => r.Token).Select(r => r.Token).ToListAsync());
    }
}

public sealed class StorageLimitsSqlFixture() : MariaDbClassFixture("limits", withApp: false);
