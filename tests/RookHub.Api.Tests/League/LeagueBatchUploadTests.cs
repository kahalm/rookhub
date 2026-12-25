using System.IO.Compression;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.League;
using RookHub.Api.Services.Social;
using Uploader = RookHub.Api.Services.League.LeagueBatchUploadService.Uploader;

namespace RookHub.Api.Tests.League;

/// <summary>Stapel-Upload von Partieformular-Bildern (0.651.0): nur ablegen, Admins melden, ZIP, Deckel.</summary>
public class LeagueBatchUploadTests : IDisposable
{
    private readonly AppDbContext _db = new(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
    private readonly LeagueBatchUploadService _svc;

    public LeagueBatchUploadTests()
    {
        var notifications = new NotificationService(_db);
        _svc = new LeagueBatchUploadService(_db, new AdminMessageService(_db, notifications), notifications);
        _db.AppUsers.AddRange(
            new AppUser { Id = 1, Username = "admin", PasswordHash = "x", IsAdmin = true },
            new AppUser { Id = 7, Username = "mitglied", PasswordHash = "x" });
        _db.SaveChanges();
    }

    public void Dispose() => _db.Dispose();

    private static byte[] Bytes(int n, byte v = 1) => Enumerable.Repeat(v, n).ToArray();

    [Fact]
    public async Task LoggedIn_StoresUnprocessed_AndWritesAnAdminMessageOnce()
    {
        var me = Uploader.User(7, TestClubs.HomeId);
        var b = (await _svc.StartAsync(me, "  Runde 3 gegen Wörgl  ", default)).State!;
        Assert.Equal(32, b.Key.Length);
        Assert.NotNull((await _svc.AddFileAsync(me, b.Key, Bytes(100), "image/jpeg", "a.jpg", default)).State);
        var (s, _) = await _svc.AddFileAsync(me, b.Key, Bytes(50), "application/pdf", "b.pdf", default);
        Assert.Equal(2, s!.Files);
        Assert.Equal(150, s.Bytes);
        Assert.Equal(0, await _db.ScoresheetScans.CountAsync());                          // nichts eingelesen

        Assert.True((await _svc.FinishAsync(me, b.Key, default)).State!.Finished);
        await _svc.FinishAsync(me, b.Key, default);                                       // zweimal: nur eine Meldung
        var msg = await _db.AdminMessages.SingleAsync();
        Assert.Equal(7, msg.UserId);
        Assert.Contains("2 Bilder", msg.Body);
        Assert.Contains("/admin?tab=uploads", msg.Body);
        Assert.Contains("Kommentar: Runde 3 gegen Wörgl", msg.Body);
        Assert.Equal("finished", (await _svc.AddFileAsync(me, b.Key, Bytes(10), "image/png", "c.png", default)).Reason);
    }

    [Fact]
    public async Task Anonymous_RingsTheAdmins_WithoutAMessage_AndOnlyTheSameLinkMayAdd()
    {
        var anon = Uploader.Share("TOKEN-A", "ip1", TestClubs.HomeId);
        var b = (await _svc.StartAsync(anon, null, default)).State!;
        await _svc.AddFileAsync(anon, b.Key, Bytes(10), "image/heic", "x.heic", default);
        Assert.Equal("notFound", (await _svc.AddFileAsync(Uploader.Share("TOKEN-B", "ip1", TestClubs.HomeId), b.Key, Bytes(10), "image/png", "y", default)).Reason);
        Assert.Equal("notFound", (await _svc.AddFileAsync(Uploader.User(7, TestClubs.HomeId), b.Key, Bytes(10), "image/png", "y", default)).Reason);
        await _svc.FinishAsync(anon, b.Key, default);
        Assert.Empty(_db.AdminMessages);
        var n = await _db.Notifications.SingleAsync();
        Assert.Equal(1, n.UserId);
        Assert.Equal(NotificationType.LeagueBatchUploaded, n.Type);
        Assert.Equal("/admin?tab=uploads", n.Link);
        Assert.Equal(LeagueClubService.ShareHashOf("TOKEN-A"), (await _db.LeagueBatchUploads.SingleAsync()).ShareHash);
    }

    [Fact]
    public async Task Refuses_NonImages_EmptyBatches()
    {
        var me = Uploader.User(7, TestClubs.HomeId);
        var b = (await _svc.StartAsync(me, null, default)).State!;
        Assert.Equal("type", (await _svc.AddFileAsync(me, b.Key, Bytes(10), "text/plain", "a.txt", default)).Reason);
        Assert.Equal("empty", (await _svc.FinishAsync(me, b.Key, default)).Reason);
        Assert.Empty(_db.LeagueBatchUploads);                                             // leerer Stapel weg, keine Meldung
        Assert.Empty(_db.AdminMessages);
    }

    [Fact]
    public async Task Zip_HasEveryFile_DuplicateNamesNumbered_DeleteRemovesAll()
    {
        var me = Uploader.User(7, TestClubs.HomeId);
        var b = (await _svc.StartAsync(me, null, default)).State!;
        await _svc.AddFileAsync(me, b.Key, Bytes(3, 1), "image/jpeg", "foto.jpg", default);
        await _svc.AddFileAsync(me, b.Key, Bytes(4, 2), "image/jpeg", "foto.jpg", default);
        var id = (await _db.LeagueBatchUploads.SingleAsync()).Id;

        using var ms = new MemoryStream();
        Assert.True(await _svc.WriteZipAsync(id, ms, default));
        ms.Position = 0;
        using var zip = new ZipArchive(ms, ZipArchiveMode.Read);
        Assert.Equal(new[] { "foto.jpg", "foto-2.jpg" }, zip.Entries.Select(e => e.FullName));
        Assert.Equal(4, zip.Entries[1].Length);

        var row = Assert.Single(await _svc.ListAsync(default));
        Assert.Equal("mitglied", row.User);
        Assert.False(row.ViaShare);
        Assert.Equal(2, row.Files);

        Assert.True(await _svc.DeleteAsync(id, default));
        Assert.Empty(_db.LeagueBatchUploadFiles);
        Assert.False(await _svc.WriteZipAsync(id, new MemoryStream(), default));
    }

    /// <summary>Wunsch 2026-11-08: „da wär auch ein Erledigt-Knopf gut" — markieren, wieder öffnen, Zeit bleibt beim zweiten Mal.</summary>
    [Fact]
    public async Task SetDone_MarksAndReopens_KeepsTheFirstTime_UnknownIsNotFound()
    {
        var me = Uploader.User(7, TestClubs.HomeId);
        var b = (await _svc.StartAsync(me, null, default)).State!;
        var id = (await _db.LeagueBatchUploads.SingleAsync()).Id;
        Assert.Null(Assert.Single(await _svc.ListAsync(default)).DoneAt);

        var (found, first) = await _svc.SetDoneAsync(id, true, default);
        Assert.True(found);
        Assert.NotNull(first);
        Assert.Equal(first, (await _svc.SetDoneAsync(id, true, default)).DoneAt);
        Assert.Equal(first, Assert.Single(await _svc.ListAsync(default)).DoneAt);

        Assert.Equal((true, (DateTime?)null), await _svc.SetDoneAsync(id, false, default));
        Assert.Null(Assert.Single(await _svc.ListAsync(default)).DoneAt);
        Assert.False((await _svc.SetDoneAsync(9999, true, default)).Found);
    }

    [Fact]
    public async Task Anonymous_DailyLimitPerAddress()
    {
        _db.LeagueBatchUploads.Add(new LeagueBatchUpload
        {
            Key = new string('a', 32), AnonIpHash = "ip9", ShareHash = "h", CreatedAt = DateTime.UtcNow.AddHours(-2),
            TotalBytes = LeagueBatchUploadService.AnonPerIpDailyBytes, FileCount = 1,
            Files =
            {
                new LeagueBatchUploadFile { FileName = "a.jpg", ContentType = "image/jpeg", Size = (int)LeagueBatchUploadService.AnonPerIpDailyBytes, CreatedAt = DateTime.UtcNow.AddHours(-2) },
            },
        });
        await _db.SaveChangesAsync();
        var anon = Uploader.Share("T", "ip9", TestClubs.HomeId);
        var b = (await _svc.StartAsync(anon, null, default)).State!;
        Assert.Equal("dailyLimit", (await _svc.AddFileAsync(anon, b.Key, Bytes(10), "image/jpeg", "a.jpg", default)).Reason);
        var other = Uploader.Share("T", "ip10", TestClubs.HomeId);
        var b2 = (await _svc.StartAsync(other, null, default)).State!;
        Assert.Null((await _svc.AddFileAsync(other, b2.Key, Bytes(10), "image/jpeg", "a.jpg", default)).Reason);
    }

    /// <summary>Die Tagesgrenze zählt die Bilder nach ihrem eigenen Zeitpunkt, nicht nach dem Alter des Stapels.</summary>
    [Fact]
    public async Task Anonymous_DailyLimit_CountsTheImagesOfTheDay_NotTheAgeOfTheBatch()
    {
        var old = new LeagueBatchUpload
        {
            Key = new string('b', 32), ClubId = TestClubs.HomeId, AnonIpHash = "ip9", ShareHash = "h", CreatedAt = DateTime.UtcNow.AddHours(-25), FileCount = 1,
        };
        old.Files.Add(new LeagueBatchUploadFile
        {
            FileName = "a.jpg", ContentType = "image/jpeg", Size = (int)LeagueBatchUploadService.AnonPerIpDailyBytes, CreatedAt = DateTime.UtcNow.AddHours(-2),
        });
        _db.LeagueBatchUploads.Add(old);
        await _db.SaveChangesAsync();
        var anon = Uploader.Share("T", "ip9", TestClubs.HomeId);
        var b = (await _svc.StartAsync(anon, null, default)).State!;
        Assert.Equal("dailyLimit", (await _svc.AddFileAsync(anon, b.Key, Bytes(10), "image/jpeg", "a.jpg", default)).Reason);
    }

    private async Task<int> AgeAsync(string key, TimeSpan age)
    {
        var row = await _db.LeagueBatchUploads.SingleAsync(b => b.Key == key);
        row.CreatedAt = DateTime.UtcNow - age;
        await _db.SaveChangesAsync();
        return row.Id;
    }

    /// <summary>Ohne Konto nimmt ein Stapel einen Tag lang Bilder an; der Prüfwert der Adresse bleibt so lange und geht danach.</summary>
    [Fact]
    public async Task Anonymous_OldBatch_TakesNoMoreImages_AndLosesTheAddressHash_Later()
    {
        var anon = Uploader.Share("T", "ip9", TestClubs.HomeId);
        var b = (await _svc.StartAsync(anon, null, default)).State!;
        await AgeAsync(b.Key, TimeSpan.FromHours(23));
        Assert.Null((await _svc.AddFileAsync(anon, b.Key, Bytes(10), "image/jpeg", "a.jpg", default)).Reason);
        await AgeAsync(b.Key, TimeSpan.FromHours(25));
        Assert.Equal("expired", (await _svc.AddFileAsync(anon, b.Key, Bytes(10), "image/jpeg", "b.jpg", default)).Reason);
        await _svc.StartAsync(anon, null, default);
        Assert.Equal("ip9", (await _db.LeagueBatchUploads.SingleAsync(x => x.Key == b.Key)).AnonIpHash);
        await AgeAsync(b.Key, TimeSpan.FromHours(49));
        await _svc.StartAsync(anon, null, default);
        Assert.Null((await _db.LeagueBatchUploads.SingleAsync(x => x.Key == b.Key)).AnonIpHash);

        var me = Uploader.User(7, TestClubs.HomeId);                                      // mit Konto keine Frist
        var mine = (await _svc.StartAsync(me, null, default)).State!;
        await AgeAsync(mine.Key, TimeSpan.FromHours(25));
        Assert.Null((await _svc.AddFileAsync(me, mine.Key, Bytes(10), "image/jpeg", "a.jpg", default)).Reason);
    }

    [Fact]
    public async Task Anonymous_OpenBatches_AreLimitedPerAddressAndLink_FinishedOnesDoNotCount()
    {
        var anon = Uploader.Share("T", "ip9", TestClubs.HomeId);
        for (var i = 0; i < LeagueBatchUploadService.AnonMaxOpenPerIp; i++) Assert.Null((await _svc.StartAsync(anon, null, default)).Reason);
        Assert.Equal("tooManyOpen", (await _svc.StartAsync(anon, null, default)).Reason);
        Assert.Null((await _svc.StartAsync(Uploader.User(7, TestClubs.HomeId), null, default)).Reason);
        (await _db.LeagueBatchUploads.FirstAsync(b => b.UserId == null)).FinishedAt = DateTime.UtcNow;
        await _db.SaveChangesAsync();
        Assert.Null((await _svc.StartAsync(anon, null, default)).Reason);

        for (var i = LeagueBatchUploadService.AnonMaxOpenPerIp; i < LeagueBatchUploadService.AnonMaxOpenPerLink; i++)
            Assert.Null((await _svc.StartAsync(Uploader.Share("T", $"andere-{i}", TestClubs.HomeId), null, default)).Reason);
        Assert.Equal("tooManyOpen", (await _svc.StartAsync(Uploader.Share("T", "neu", TestClubs.HomeId), null, default)).Reason);
        Assert.Null((await _svc.StartAsync(Uploader.Share("U", "neu", TestClubs.HomeId), null, default)).Reason);
    }

    /// <summary>Gesamtgrenze: der Anteil ohne Konto ist zuerst voll, die Mitglieder haben dann noch Platz.</summary>
    [Fact]
    public async Task TotalLimit_AnonymousShareFirst_ThenEveryone()
    {
        var anon = Uploader.Share("T", "ip9", TestClubs.HomeId);
        var me = Uploader.User(7, TestClubs.HomeId);
        var a = (await _svc.StartAsync(anon, null, default)).State!;
        var b = (await _svc.StartAsync(me, null, default)).State!;
        var old = new LeagueBatchUpload
        {
            Key = new string('c', 32), ClubId = TestClubs.HomeId, ShareHash = "h", CreatedAt = DateTime.UtcNow.AddDays(-5),
            FinishedAt = DateTime.UtcNow.AddDays(-5), TotalBytes = LeagueBatchUploadService.AnonMaxTotalBytes, FileCount = 1,
        };
        _db.LeagueBatchUploads.Add(old);
        await _db.SaveChangesAsync();
        Assert.Equal("storageFull", (await _svc.AddFileAsync(anon, a.Key, Bytes(10), "image/jpeg", "a.jpg", default)).Reason);
        Assert.Null((await _svc.AddFileAsync(me, b.Key, Bytes(10), "image/jpeg", "a.jpg", default)).Reason);
        old.TotalBytes = LeagueBatchUploadService.MaxTotalBytes;
        await _db.SaveChangesAsync();
        Assert.Equal("storageFull", (await _svc.AddFileAsync(me, b.Key, Bytes(10), "image/jpeg", "a.jpg", default)).Reason);
    }

    /// <summary>Gleichzeitige Bilder aus getrennten Anfragen (eigener DbContext): alle gezählt, keines verloren.</summary>
    [Fact]
    public async Task ParallelImages_AreAllCounted()
    {
        var name = Guid.NewGuid().ToString();
        AppDbContext New() => new(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(name).Options);
        static LeagueBatchUploadService Svc(AppDbContext db) => new(db, new AdminMessageService(db, new NotificationService(db)), new NotificationService(db));
        var me = Uploader.User(7, TestClubs.HomeId);
        await using var first = New();
        var b = (await Svc(first).StartAsync(me, null, default)).State!;
        await Task.WhenAll(Enumerable.Range(0, 20).Select(i => Task.Run(async () =>
        {
            await using var db = New();
            Assert.Null((await Svc(db).AddFileAsync(me, b.Key, Bytes(100), "image/jpeg", $"{i}.jpg", default)).Reason);
        })));
        await using var check = New();
        var row = await check.LeagueBatchUploads.SingleAsync();
        Assert.Equal((20, 2000L, 20), (row.FileCount, row.TotalBytes, await check.LeagueBatchUploadFiles.CountAsync()));
    }
}
