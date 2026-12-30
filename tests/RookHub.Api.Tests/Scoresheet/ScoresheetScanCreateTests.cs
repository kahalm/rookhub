using System.Security.Claims;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Controllers;
using RookHub.Api.Data;
using RookHub.Api.DTOs;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.Games;
using RookHub.Api.Services.Scoresheet;
using RookHub.Api.Services.Social;
using RookHub.Api.Controllers.Scoresheet;
using RookHub.Api.DTOs.Scoresheet;
using RookHub.Api.DTOs.Games;

namespace RookHub.Api.Tests.Scoresheet;

/// <summary>Einlesung annehmen: Prüfung des Fotos, offene Einlesungen, Tageszahl und Fehlversuche.</summary>
public class ScoresheetScanCreateTests : ScoresheetScanServiceTestBase
{
    [Fact]
    public async Task Create_WithoutApiKey_IsRefused()
    {
        var u = await UserAsync();
        _vision.IsConfigured = false;
        var (scan, reason) = await _service.CreateAsync(u.Id, Jpeg(), "image/jpeg", "a.jpg", "auto");
        Assert.Null(scan);
        Assert.Equal("notConfigured", reason);
    }

    [Fact]
    public async Task Create_NotAnImage_IsRefused()
    {
        var u = await UserAsync();
        var (_, reason) = await _service.CreateAsync(u.Id, "hello"u8.ToArray(), "image/jpeg", "a.jpg", "auto");
        Assert.Equal("unsupportedImage", reason);
        var (_, reason2) = await _service.CreateAsync(u.Id, Jpeg(), "application/pdf", "a.pdf", "auto");
        Assert.Equal("unsupportedImage", reason2);
    }

    [Fact]
    public async Task Create_UnknownLanguage_IsRefused()
    {
        var u = await UserAsync();
        var (_, reason) = await _service.CreateAsync(u.Id, Jpeg(), "image/jpeg", "a.jpg", "klingon");
        Assert.Equal("invalidLanguage", reason);
    }

    [Fact]
    public async Task Create_CapsOpenScansPerUser()
    {
        WithDailyLimit(20);
        var u = await UserAsync();
        for (var i = 0; i < ScoresheetScanService.MaxOpenPerUser; i++)
            Assert.Null((await _service.CreateAsync(u.Id, Jpeg(), "image/jpeg", "a.jpg", "auto")).Reason);
        var (_, reason) = await _service.CreateAsync(u.Id, Jpeg(), "image/jpeg", "a.jpg", "auto");
        Assert.Equal("tooManyOpen", reason);
    }

    [Fact]
    public async Task Create_DiscardedOpenLeagueScans_DoNotCountAgainstTheOpenLimit()
    {
        // Verwerfen lässt den Status auf „wartet“ (nur Foto + Schlüssel gehen) — gezählt wurden sie trotzdem, drei verworfene
        // sperrten das Konto für immer (Seed des UI-Sweeps auf Dev, 2026-11-09).
        WithDailyLimit(20);
        var u = await UserAsync();
        var ids = new List<int>();
        for (var i = 0; i < ScoresheetScanService.MaxOpenPerUser; i++)
        {
            var (scan, reason) = await _service.CreateAsync(u.Id, new[] { new ScoresheetUpload(Jpeg(), "image/jpeg", "a.jpg") }, "auto", null,
                ScoresheetScan.PurposeLeague);
            Assert.Null(reason);
            ids.Add(scan!.Id);
        }
        Assert.Equal("tooManyOpen", (await _service.CreateAsync(u.Id, new[] { new ScoresheetUpload(Jpeg(), "image/jpeg", "a.jpg") }, "auto", null,
            ScoresheetScan.PurposeLeague)).Reason);

        Assert.True(await _service.CloseLeagueScanAsync(As(u.Id), ids[0]));
        Assert.Null((await _service.CreateAsync(u.Id, new[] { new ScoresheetUpload(Jpeg(), "image/jpeg", "a.jpg") }, "auto", null,
            ScoresheetScan.PurposeLeague)).Reason);
    }

    [Fact]
    public async Task CreateAnonymous_DiscardedOpenScans_DoNotCountAgainstTheOpenLimitOfTheAddress()
    {
        var keys = new List<string>();
        for (var i = 0; i < ScoresheetScanService.MaxOpenPerUser; i++)
        {
            var (_, key, reason) = await _service.CreateAnonymousAsync(Jpeg(), "image/jpeg", "b.jpg", "de", null, "ip-verworfen");
            Assert.Null(reason);
            keys.Add(key!);
        }
        Assert.Equal("tooManyOpen", (await _service.CreateAnonymousAsync(Jpeg(), "image/jpeg", "b.jpg", "de", null, "ip-verworfen")).Reason);

        Assert.True(await _service.CloseLeagueScanAsync(ScoresheetScanService.ScanActor.Anonymous(keys[0]), null));
        Assert.Null((await _service.CreateAnonymousAsync(Jpeg(), "image/jpeg", "b.jpg", "de", null, "ip-verworfen")).Reason);
    }

    // Wunsch 2026-09-27: normale Nutzer lesen EIN Formular je Tag ein (vorher 20), Admins unbegrenzt.
    [Fact]
    public async Task Create_OneScanPer24Hours_StatusNamesWhenTheNextOneIsPossible_AdminsUnlimited()
    {
        var u = await UserAsync();
        Assert.Equal(1, (await _service.StatusAsync(u.Id)).DailyLimit);
        Assert.Null((await _service.StatusAsync(u.Id)).NextAllowedAt);

        Assert.Null((await _service.CreateAsync(u.Id, Jpeg(), "image/jpeg", "a.jpg", "de")).Reason);
        var created = (await _db.ScoresheetScans.SingleAsync()).CreatedAt;
        Assert.Equal("dailyLimit", (await _service.CreateAsync(u.Id, Jpeg(), "image/jpeg", "a.jpg", "de")).Reason);

        var status = await _service.StatusAsync(u.Id);
        Assert.Equal(1, status.UsedToday);
        Assert.Equal(created.AddDays(1), status.NextAllowedAt);
        Assert.Equal(DateTimeKind.Utc, status.NextAllowedAt!.Value.Kind);   // sonst liest der Browser Ortszeit

        u.IsAdmin = true;
        await _db.SaveChangesAsync();
        Assert.Null((await _service.CreateAsync(u.Id, Jpeg(), "image/jpeg", "a.jpg", "de")).Reason);
        Assert.Null((await _service.StatusAsync(u.Id)).NextAllowedAt);
    }

    [Fact]
    public async Task DailyLimit_IgnoresFreeFailuresAndScansOlderThanADay_ButCountsPaidFailures()
    {
        var u = await UserAsync();
        _db.ScoresheetScans.AddRange(
            // Modell nicht erreichbar, nichts gekostet — sperrt nicht für 24 h.
            new ScoresheetScan { UserId = u.Id, Photo = new byte[] { 1 }, Status = ScoresheetScanStatus.Failed, CostMicroUsd = 0 },
            // Gestern.
            new ScoresheetScan { UserId = u.Id, Photo = new byte[] { 1 }, Status = ScoresheetScanStatus.Done,
                CostMicroUsd = 80_000, CreatedAt = DateTime.UtcNow.AddHours(-25) });
        await _db.SaveChangesAsync();
        Assert.Equal(0, (await _service.StatusAsync(u.Id)).UsedToday);

        // Gescheitert NACH einem bezahlten Aufruf: zählt.
        _db.ScoresheetScans.Add(new ScoresheetScan
        {
            UserId = u.Id, Photo = new byte[] { 1 }, Status = ScoresheetScanStatus.Failed, CostMicroUsd = 50_000,
        });
        await _db.SaveChangesAsync();
        Assert.Equal(1, (await _service.StatusAsync(u.Id)).UsedToday);
        Assert.Equal("dailyLimit", (await _service.CreateAsync(u.Id, Jpeg(), "image/jpeg", "a.jpg", "de")).Reason);
    }

    // ── Fehlversuche: eigene Tagesgrenze ────────────────────────────────────────────────────────────────────────────

    private ScoresheetScan FailedScan(int? userId, string error, string? model = null, string? purpose = null, string? ipHash = null, double hoursAgo = 1) => new()
    {
        UserId = userId, AnonIpHash = ipHash, Purpose = purpose, Photo = new byte[] { 1 }, Status = ScoresheetScanStatus.Failed, Error = error,
        Model = model, CreatedAt = DateTime.UtcNow.AddHours(-hoursAgo),
    };

    [Fact]
    public async Task Fehlversuche_fuenfJeKontoUndTag_danachGesperrt_mitZeitpunkt()
    {
        WithExternalReader();
        var u = await UserAsync();
        const string manual = ScoresheetScanService.ManualModel;
        _db.ScoresheetScans.AddRange(
            FailedScan(u.Id, "unreadable", manual, hoursAgo: 5), FailedScan(u.Id, "noMoves", manual, hoursAgo: 4),
            // beide Wege zählen zusammen
            FailedScan(u.Id, "failed", manual, ScoresheetScan.PurposeLeague), FailedScan(u.Id, "unreadable", manual));
        await _db.SaveChangesAsync();
        var fourth = await _service.StatusAsync(u.Id);
        Assert.Null(fourth.Blocked);
        Assert.Equal(0, fourth.UsedToday);                                       // die gewöhnliche Tageszahl bleibt unberührt

        var fifth = FailedScan(u.Id, "noMoves", manual);
        _db.ScoresheetScans.Add(fifth);
        await _db.SaveChangesAsync();
        Assert.Equal("failedLimit", (await _service.CreateAsync(u.Id, Jpeg(), "image/jpeg", "a.jpg", "de")).Reason);
        Assert.Equal("failedLimit", (await _service.CreateAsync(u.Id, Jpeg(), "image/jpeg", "a.jpg", "de", purpose: ScoresheetScan.PurposeLeague)).Reason);
        var status = await _service.StatusAsync(u.Id);
        Assert.Equal("failedLimit", status.Blocked);
        var oldest = await _db.ScoresheetScans.MinAsync(s => s.CreatedAt);
        Assert.Equal(oldest.AddDays(1), status.NextAllowedAt);

        u.IsAdmin = true;
        await _db.SaveChangesAsync();
        Assert.Null((await _service.StatusAsync(u.Id)).Blocked);
        Assert.Null((await _service.CreateAsync(u.Id, Jpeg(), "image/jpeg", "a.jpg", "de")).Reason);
    }

    [Fact]
    public async Task Fehlversuche_FehlerDesDienstesUndAlteZaehlenNicht()
    {
        WithExternalReader();
        var u = await UserAsync();
        for (var i = 0; i < 3; i++)
            _db.ScoresheetScans.AddRange(
                FailedScan(u.Id, "failed"),                                      // beim Verarbeiten gescheitert, keine Lesung von außen
                FailedScan(u.Id, "timeout", ScoresheetScanService.ManualModel),
                FailedScan(u.Id, "unreadable", ScoresheetScanService.ManualModel, hoursAgo: 25));
        await _db.SaveChangesAsync();
        Assert.Null((await _service.StatusAsync(u.Id)).Blocked);
        Assert.Null((await _service.CreateAsync(u.Id, Jpeg(), "image/jpeg", "a.jpg", "de")).Reason);
    }

    /// <summary>Scheitert die Verarbeitung oder fällt der Leser aus, zählt das nicht — auch nicht, nachdem die Einlesungen gelöscht sind.</summary>
    [Theory]
    [InlineData("processing")]
    [InlineData("readerFailed")]
    public async Task Fehlversuche_FehlerDesDienstes_zaehlenAuchNachDemLoeschenNicht(string cause)
    {
        WithExternalReader();
        var u = await UserAsync();
        for (var i = 0; i < ScoresheetScanService.FailedPerDayLimit; i++)
        {
            var (scan, reason) = await _service.CreateAsync(u.Id, Jpeg(), "image/jpeg", "a.jpg", "de");
            Assert.Null(reason);
            if (cause == "readerFailed") Assert.Null(await _service.FailExternalAsync(scan!.Id, cause));
            else
            {
                await _service.AcceptReadingAsync(scan!.Id, Answer(Written));
                (await _db.ScoresheetScans.SingleAsync(s => s.Id == scan.Id)).Attempts = ScoresheetScanService.MaxAttempts;
                await _db.SaveChangesAsync();
                Assert.Null(await _service.ClaimAcceptedReadingAsync(default));
            }
            Assert.Equal(cause, (await _db.ScoresheetScans.AsNoTracking().SingleAsync(s => s.Id == scan.Id)).Error);
            Assert.Equal("failed", (await _service.GetAsync(u.Id, scan.Id))!.Error);
        }
        Assert.All(await _db.Notifications.ToListAsync(), n => Assert.Contains("\"failed\"", n.DataJson));
        Assert.Null((await _service.StatusAsync(u.Id)).Blocked);

        foreach (var id in await _db.ScoresheetScans.Select(s => s.Id).ToListAsync())
            Assert.Null(await ScoresheetPhotoRetention.DeleteOwnAsync(_db, u.Id, id));
        Assert.Null((await _service.StatusAsync(u.Id)).Blocked);
        Assert.Null((await _service.CreateAsync(u.Id, Jpeg(), "image/jpeg", "a.jpg", "de")).Reason);
    }

    /// <summary>Was am Foto lag, zählt weiter, wenn die Einlesung gelöscht ist; über eine verworfene Liga-Einlesung ebenso.</summary>
    [Fact]
    public async Task Fehlversuche_bleibenNachLoeschenUndVerwerfenGezaehlt()
    {
        WithExternalReader();
        var u = await UserAsync();
        for (var i = 0; i < ScoresheetScanService.FailedPerDayLimit; i++)
        {
            var league = i % 2 == 1;
            var row = FailedScan(u.Id, "failed", ScoresheetScanService.ManualModel, league ? ScoresheetScan.PurposeLeague : null);
            var service = FailedScan(u.Id, "processing", ScoresheetScanService.ManualModel, row.Purpose);
            _db.ScoresheetScans.AddRange(row, service);
            await _db.SaveChangesAsync();
            foreach (var id in new[] { row.Id, service.Id })
                if (league) Assert.True(await _service.CloseLeagueScanAsync(ScoresheetScanService.ScanActor.User(u.Id), id));
                else Assert.Null(await ScoresheetPhotoRetention.DeleteOwnAsync(_db, u.Id, id));
            Assert.Equal(i == ScoresheetScanService.FailedPerDayLimit - 1 ? "failedLimit" : null, (await _service.StatusAsync(u.Id)).Blocked);
        }
    }

    [Fact]
    public async Task Fehlversuche_ohneKonto_jeAdresse()
    {
        WithExternalReader();
        var ip = _service.AnonIpHash(System.Net.IPAddress.Parse("203.0.113.7"));
        var other = _service.AnonIpHash(System.Net.IPAddress.Parse("198.51.100.1"));
        for (var i = 0; i < 5; i++) _db.ScoresheetScans.Add(FailedScan(null, "unreadable", ScoresheetScanService.ManualModel, ScoresheetScan.PurposeLeague, ip));
        await _db.SaveChangesAsync();
        Assert.Equal("failedLimit", (await _service.CreateAnonymousAsync(Jpeg(), "image/jpeg", "b.jpg", "de", null, ip)).Reason);
        var status = await _service.AnonStatusAsync(ip);
        Assert.Equal("failedLimit", status.Blocked);
        Assert.NotNull(status.NextAllowedAt);
        Assert.Null((await _service.AnonStatusAsync(other)).Blocked);
        Assert.Null((await _service.CreateAnonymousAsync(Jpeg(), "image/jpeg", "b.jpg", "de", null, other)).Reason);
    }
}
