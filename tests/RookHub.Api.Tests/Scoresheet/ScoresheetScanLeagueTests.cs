using System.Security.Claims;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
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

/// <summary>Einlesungen für die Vereins-Datenbank und ohne Konto: Zusammenführen, Grenzen, eigenes Budget.</summary>
public class ScoresheetScanLeagueTests : ScoresheetScanServiceTestBase
{
    // ── Mehrere Fotos derselben Seite + zusammenführen (0.736.0) ────────────

    [Fact]
    public void SheetGroups_GroupsByPage_RejectsMixedAndGaps()
    {
        ScoresheetUpload U(int page) => new(Jpeg(), "image/jpeg", "a.jpg", page);
        Assert.Equal(new[] { 1, 1 }, ScoresheetScanService.SheetGroups(new[] { U(0), U(0) })!.Select(g => g.Count));
        Assert.Equal(new[] { 2, 1 }, ScoresheetScanService.SheetGroups(new[] { U(1), U(2), U(1) })!.Select(g => g.Count));
        Assert.Null(ScoresheetScanService.SheetGroups(new[] { U(1), U(0) }));   // gemischt
        Assert.Null(ScoresheetScanService.SheetGroups(new[] { U(1), U(3) }));   // Lücke
    }

    [Fact]
    public async Task LeagueScan_SecondPhotoOfTheSamePage_IsAViewNotAPage()
    {
        var u = await UserAsync();
        var (scan, reason) = await _service.CreateAsync(u.Id,
            new[] { new ScoresheetUpload(Jpeg(), "image/jpeg", "a.jpg", 1), new ScoresheetUpload(Jpeg(50, 30), "image/jpeg", "b.jpg", 1) },
            "auto", null, ScoresheetScan.PurposeLeague);
        Assert.Null(reason);
        Assert.Equal(1, scan!.PageCount);
        var state = await _service.LeagueScanStateAsync(As(u.Id), scan.Id);
        Assert.Equal(new[] { 1 }, state!.ViewCounts);
        Assert.NotNull(await _service.LeagueScanPhotoAsync(As(u.Id), scan.Id, 1, 1));
        Assert.Null(await _service.LeagueScanPhotoAsync(As(u.Id), scan.Id, 1, 2));
        Assert.Null(await _service.LeagueScanPhotoAsync(As(u.Id + 1), scan.Id, 1, 1));   // fremd
        Assert.Equal(1, (await _service.PendingForExternalAsync()).Single().ViewCount);
        Assert.NotNull(await _service.PhotoForExternalAsync(scan.Id, 1, default, 1));

        var five = Enumerable.Range(0, 5).Select(_ => new ScoresheetUpload(Jpeg(), "image/jpeg", "a.jpg", 1)).ToList();
        Assert.Equal("tooManyViews", (await _service.CreateAsync(u.Id, five, "auto", null, ScoresheetScan.PurposeLeague)).Reason);

        // Verwerfen nimmt die weiteren Fotos mit
        Assert.True(await _service.CloseLeagueScanAsync(As(u.Id), scan.Id));
        Assert.Empty(_db.ScoresheetScanViews);
    }

    [Fact]
    public async Task MergeLeagueScans_MovesThePhotos_ClosesTheOther_AndReadsAgain()
    {
        var u = await UserAsync();
        _vision.Answers.Enqueue(new(Answer(Written), null));
        var (a, _) = await _service.CreateAsync(u.Id, Jpeg(), "image/jpeg", "a.jpg", "de", null, ScoresheetScan.PurposeLeague);
        var (b, _) = await _service.CreateAsync(u.Id, Jpeg(50, 30), "image/jpeg", "b.jpg", "de", null, ScoresheetScan.PurposeLeague);
        await _service.ClaimNextAsync(default);
        await _service.ProcessAsync(a!.Id, default);
        Assert.Equal("done", (await _service.LeagueScanStateAsync(As(u.Id), a.Id))!.Scan.Status);

        Assert.Equal("same", await _service.MergeLeagueScansAsync(As(u.Id), a.Id, a.Id));
        Assert.Equal("notFound", await _service.MergeLeagueScansAsync(As(u.Id + 1), a.Id, b!.Id));   // fremd
        Assert.Null(await _service.MergeLeagueScansAsync(As(u.Id), a.Id, b.Id));

        var state = await _service.LeagueScanStateAsync(As(u.Id), a.Id);
        Assert.Equal("pending", state!.Scan.Status);                     // wird mit beiden Fotos neu gelesen
        Assert.InRange(DateTime.UtcNow - state.Scan.CreatedAt, TimeSpan.Zero, TimeSpan.FromMinutes(1));   // Uhr ab dem Zusammenführen
        Assert.Equal(new[] { 1 }, state.ViewCounts);
        var view = await _service.LeagueScanPhotoAsync(As(u.Id), a.Id, 1, 1);
        Assert.Equal(await _db.ScoresheetScanArchives.AsNoTracking().Where(x => x.ScoresheetScanId == b.Id).Select(x => x.Photo).SingleAsync(),
            view!.Value.Data);                                           // das Foto der anderen, unverändert
        Assert.Null(await _service.LeagueScanStateAsync(As(u.Id), b.Id)); // die andere ist geschlossen
        Assert.Equal("notFound", await _service.MergeLeagueScansAsync(As(u.Id), a.Id, b.Id));
    }

    [Fact]
    public async Task MergeLeagueScans_WhileOneIsBeingRead_IsBusy()
    {
        var u = await UserAsync();
        var (a, _) = await _service.CreateAsync(u.Id, Jpeg(), "image/jpeg", "a.jpg", "de", null, ScoresheetScan.PurposeLeague);
        var (b, _) = await _service.CreateAsync(u.Id, Jpeg(), "image/jpeg", "b.jpg", "de", null, ScoresheetScan.PurposeLeague);
        await _service.ClaimNextAsync(default);                          // a läuft
        Assert.Equal("busy", await _service.MergeLeagueScansAsync(As(u.Id), b!.Id, a!.Id));
    }

    [Fact]
    public async Task LeagueScan_IsNoSavedGame_AndClosingDropsThePhotoButKeepsTheCount()
    {
        var u = await UserAsync();
        _vision.Answers.Enqueue(new(Answer(Written), null));
        var (scan, reason) = await _service.CreateAsync(u.Id, Jpeg(), "image/jpeg", "IMG_2.jpg", "de", "black",
            ScoresheetScan.PurposeLeague);
        Assert.Null(reason);
        await _service.ClaimNextAsync(default);
        await _service.ProcessAsync(scan!.Id, default);

        Assert.Empty(_db.SavedGames);                                    // nicht in „Meine Partien"
        Assert.Empty(_db.Notifications);                                 // keine Glocke — LeagueHub fragt selbst nach
        Assert.Empty(await _service.ListAsync(u.Id));                    // nicht in RookHubs Liste
        var listed = (await _service.LeagueScansAsync(u.Id)).Single();
        Assert.Equal(scan.Id, listed.Id);
        Assert.Equal(("Didi", "Patrick"), (listed.White, listed.Black));   // Namen auch in der Liste (0.659.3), nicht „? – ?"

        var state = await _service.LeagueScanStateAsync(As(u.Id), scan.Id);
        Assert.Equal("done", state!.Scan.Status);
        Assert.Equal(Written.Length, state.Plies.Count);
        Assert.Equal(("Didi", "Patrick", "0-1", "black"), (state.White, state.Black, state.Result, state.OwnerSide));
        Assert.Null(await _service.LeagueScanStateAsync(As(u.Id + 1), scan.Id));   // fremd

        var rest = await _service.ResolveLeagueRestAsync(As(u.Id), scan.Id, new[] { "Nf3", "d5" }, 2);
        Assert.Equal(Written.Length, rest!.Plies.Count + 2);

        Assert.NotNull(await _service.LeagueScanPhotoAsync(As(u.Id), scan.Id));
        // ein längst abgelaufener Archiv-Eintrag einer anderen Einlesung — geht beim nächsten Abschluss mit
        var old = new ScoresheetScan { UserId = u.Id, Purpose = ScoresheetScan.PurposeLeague, ContentType = "image/jpeg", FileName = ScoresheetScanService.DiscardedMark, CreatedAt = DateTime.UtcNow.AddDays(-400) };
        _db.ScoresheetScans.Add(old);
        await _db.SaveChangesAsync();
        _db.ScoresheetScanArchives.Add(new ScoresheetScanArchive { ScoresheetScanId = old.Id, Page = 1, ExpiresAt = DateTime.UtcNow.AddDays(-1) });
        await _db.SaveChangesAsync();

        // eine schon vorhandene eigene Kopie der Vereinspartie merkt sich, dass es ein Formular gibt (Trainingszeit, 1.159.0)
        var ownCopy = new SavedGame { UserId = u.Id, Source = "pgn", Pgn = "1. Nf3 d5 0-1", LeagueClubGameId = 42, ShareToken = "cc42" };
        _db.SavedGames.Add(ownCopy);
        await _db.SaveChangesAsync();

        Assert.True(await _service.CloseLeagueScanAsync(As(u.Id), scan.Id, "[White \"Didi\"]\n\n1. Nf3 d5 0-1", clubGameId: 42));
        Assert.True((await _db.SavedGames.AsNoTracking().SingleAsync(g => g.Id == ownCopy.Id)).FromScoresheet);
        Assert.Null(await _service.LeagueScanPhotoAsync(As(u.Id), scan.Id));
        Assert.Null(await _service.LeagueScanStateAsync(As(u.Id), scan.Id));
        Assert.Empty(await _service.LeagueScansAsync(u.Id));
        var row = await _db.ScoresheetScans.AsNoTracking().SingleAsync(x => x.Id == scan.Id);
        Assert.Null(row.TranscriptionJson);
        Assert.Equal(1, (await _service.StatusAsync(u.Id, ScoresheetScan.PurposeLeague)).UsedToday);   // zählt weiter

        // Wunsch 2026-10-04: Bild und Erkennung 365 Tage aufbewahren (0.655.0) — samt der PGN, die daraus wurde
        var kept = await _db.ScoresheetScanArchives.AsNoTracking().SingleAsync();
        Assert.Equal((scan.Id, 1, "saved"), (kept.ScoresheetScanId, kept.Page, kept.Outcome));
        Assert.NotEmpty(kept.Photo);
        Assert.NotNull(kept.TranscriptionJson);
        Assert.Contains("1. Nf3 d5", kept.FinalPgn);
        Assert.InRange(kept.ExpiresAt - kept.ArchivedAt, TimeSpan.FromDays(364.9), TimeSpan.FromDays(365.1));
        // „Korrigieren" (0.660.0): das aufbewahrte Formular hängt an der Vereinspartie 42 und öffnet sich wie ein eigenes
        Assert.Equal(42, kept.LeagueClubGameId);
        var sheet = await _service.ClubEditStateAsync(42);
        Assert.Equal(Written.Length, sheet!.Written.Count);
        Assert.NotNull(await _service.ClubPhotoAsync(42, 1));
        Assert.NotNull(await _service.ResolveClubRestAsync(42, new[] { "Nf3", "d5" }, 2));
        Assert.Null(await _service.ClubEditStateAsync(43));
        // ein zweiter Abschluss legt nichts doppelt ab
        await _service.CloseLeagueScanAsync(As(u.Id), scan.Id);
        Assert.Equal(1, await _db.ScoresheetScanArchives.CountAsync());
    }

    [Fact]
    public async Task LeagueScans_HaveTheirOwnDailyLimitOfTen()
    {
        var u = await UserAsync();
        Assert.Null((await _service.CreateAsync(u.Id, Jpeg(), "image/jpeg", "a.jpg", "auto")).Reason);   // RookHub: 1/Tag
        Assert.Equal("dailyLimit", (await _service.CreateAsync(u.Id, Jpeg(), "image/jpeg", "a.jpg", "auto")).Reason);
        for (var i = 0; i < ScoresheetScanService.DefaultLeagueDailyLimit; i++)
        {
            // Offene Einlesungen sind je Nutzer auf drei gedeckelt — fertig markieren, dann zählt nur die Tageszahl.
            var (sc, why) = await _service.CreateAsync(u.Id, Jpeg(), "image/jpeg", "a.jpg", "auto", null, ScoresheetScan.PurposeLeague);
            Assert.Null(why);
            var row = await _db.ScoresheetScans.SingleAsync(s => s.Id == sc!.Id);
            row.Status = ScoresheetScanStatus.Done;
            await _db.SaveChangesAsync();
        }
        Assert.Equal("dailyLimit", (await _service.CreateAsync(u.Id, Jpeg(), "image/jpeg", "a.jpg", "auto", null, ScoresheetScan.PurposeLeague)).Reason);
        var status = await _service.StatusAsync(u.Id, ScoresheetScan.PurposeLeague);
        Assert.Equal((10, 10), (status.DailyLimit, status.UsedToday));
        Assert.Equal((1, 1), ((await _service.StatusAsync(u.Id)).DailyLimit, (await _service.StatusAsync(u.Id)).UsedToday));
    }

    /// <summary>Wunsch 2026-09-28: „wenn ich übers Partieformular etwas hinzufüge und dann nicht auf Prüfen gehe, sollte das
    /// auch für die Admins zur Verfügung stehen, damit die nicht im Limbo sind".</summary>
    [Fact]
    public async Task LeagueScans_NeverChecked_AreOpenToManagers_IncludingShareLinkOnes()
    {
        var u = await UserAsync();
        _vision.Answers.Enqueue(new(Answer(Written), null));
        _vision.Answers.Enqueue(new(Answer(Written), null));
        var (mine, _) = await _service.CreateAsync(u.Id, Jpeg(), "image/jpeg", "a.jpg", "de", null, ScoresheetScan.PurposeLeague);
        var (anon, key, _) = await _service.CreateAnonymousAsync(Jpeg(), "image/jpeg", "b.jpg", "de", "white", "ip");
        await _service.ClaimNextAsync(default);
        await _service.ProcessAsync(mine!.Id, default);
        await _service.ClaimNextAsync(default);
        await _service.ProcessAsync(anon!.Id, default);

        var admin = ScoresheetScanService.ScanActor.ManagerOf(u.Id + 1);
        var open = await _service.LeagueOpenScansAsync(u.Id + 1);
        Assert.Equal(new[] { (anon.Id, true), (mine.Id, false) }.OrderBy(x => x.Item1),
            open.Select(o => (o.Scan.Id, o.ViaShareLink)).OrderBy(x => x.Item1));
        Assert.All(open, o => Assert.False(o.Mine));
        Assert.Null(await _service.LeagueScanStateAsync(As(u.Id + 1), mine.Id));          // ohne Verwalter-Recht: fremd
        Assert.Equal("done", (await _service.LeagueScanStateAsync(admin, mine.Id))!.Scan.Status);
        Assert.Equal("done", (await _service.LeagueScanStateAsync(admin, anon.Id))!.Scan.Status);   // ohne Schlüssel
        Assert.NotNull(await _service.LeagueScanPhotoAsync(admin, anon.Id));
        Assert.True(await _service.CloseLeagueScanAsync(admin, anon.Id));
        Assert.Null(await _service.LeagueScanStateAsync(ScoresheetScanService.ScanActor.Anonymous(key!), null));
        Assert.Single(await _service.LeagueOpenScansAsync(u.Id + 1));                       // verworfen = weg
        Assert.True((await _service.LeagueOpenScansAsync(u.Id)).Single().Mine);
    }

    [Fact]
    public async Task AnonymousScan_ReachableOnlyWithItsKey_LimitedPerIpAndPerDay()
    {
        var ip = _service.AnonIpHash(System.Net.IPAddress.Parse("203.0.113.7"));
        Assert.NotEqual(ip, _service.AnonIpHash(System.Net.IPAddress.Parse("203.0.113.8")));
        Assert.DoesNotContain("203", ip);                                        // die Adresse selbst steht nirgends

        _vision.Answers.Enqueue(new(Answer(Written), null));
        var (scan, key, reason) = await _service.CreateAnonymousAsync(Jpeg(), "image/jpeg", "b.jpg", "de", "white", ip);
        Assert.Null(reason);
        Assert.NotNull(key);
        var row = await _db.ScoresheetScans.AsNoTracking().SingleAsync();
        Assert.Null(row.UserId);
        Assert.Equal((ScoresheetScan.PurposeLeague, ip), (row.Purpose, row.AnonIpHash));
        await _service.ClaimNextAsync(default);
        await _service.ProcessAsync(scan!.Id, default);

        var anon = ScoresheetScanService.ScanActor.Anonymous(key!);
        Assert.Equal("done", (await _service.LeagueScanStateAsync(anon, null))!.Scan.Status);
        Assert.Null(await _service.LeagueScanStateAsync(ScoresheetScanService.ScanActor.Anonymous("falsch"), null));
        Assert.Equal(key, (await _service.LeagueScansByKeysAsync(new[] { key!, "gibtsnicht" })).Single().Key);
        Assert.True(await _service.CloseLeagueScanAsync(anon, null));
        Assert.Null(await _service.LeagueScanStateAsync(anon, null));           // Schlüssel ist weg

        // Je IP zehn in 24 h, alle zusammen hundert — nachgestellt mit fertigen Zeilen.
        for (var i = 0; i < ScoresheetScanService.AnonPerIpDailyLimit - 1; i++)
            _db.ScoresheetScans.Add(new ScoresheetScan { Purpose = ScoresheetScan.PurposeLeague, AnonIpHash = ip, Status = ScoresheetScanStatus.Done, CreatedAt = DateTime.UtcNow });
        await _db.SaveChangesAsync();
        Assert.Equal("dailyLimit", (await _service.CreateAnonymousAsync(Jpeg(), "image/jpeg", "b.jpg", "de", null, ip)).Reason);
        var other = _service.AnonIpHash(System.Net.IPAddress.Parse("198.51.100.1"));
        for (var i = 0; i < ScoresheetScanService.AnonDailyLimit - ScoresheetScanService.AnonPerIpDailyLimit; i++)
            _db.ScoresheetScans.Add(new ScoresheetScan { Purpose = ScoresheetScan.PurposeLeague, AnonIpHash = "x" + i, Status = ScoresheetScanStatus.Done, CreatedAt = DateTime.UtcNow });
        await _db.SaveChangesAsync();
        Assert.Equal("anonDailyLimit", (await _service.CreateAnonymousAsync(Jpeg(), "image/jpeg", "b.jpg", "de", null, other)).Reason);
        Assert.Equal("anonDailyLimit", (await _service.AnonStatusAsync(other)).Blocked);
    }

    // ── Einlesungen ohne Konto: eigenes Tagesbudget, IPv6 je /64, Annahme nacheinander (Codereview 2026-09-29, A6-003) ──

    [Fact]
    public void Budget_AnonymousScans_ShareTheirOwnDailyBudget_OnTopOfTheGlobalOne()
    {
        var b = new ScoresheetBudget(null);
        Assert.Equal(3_000_000, b.AnonDailyMicroUsd);
        // Frisch: (3 − 0,048) $ reichen für mehr als den obersten Deckel.
        Assert.Equal(new CallAllowance(ScoresheetBudget.MaxOutputTokens, null), b.AnonAllowance(0, 0));
        // 2,5 $ ohne Konto verbraucht: (0,5 − 0,048) / 20e-6 = 22 600 Tokens — egal, wie viel vom Gesamtbudget noch da ist.
        Assert.Equal(new CallAllowance(22_600, null), b.AnonAllowance(2_500_000, 2_500_000));
        Assert.Equal("globalBudget", b.AnonAllowance(2_700_000, 2_700_000).Blocked);
        // Das Gesamtbudget gilt weiter, auch wenn ohne Konto noch nichts verbraucht ist.
        Assert.Equal("globalBudget", b.AnonAllowance(0, 14_700_000).Blocked);
        // Konten sind vom Tagesbudget ohne Konto nicht betroffen.
        Assert.Null(b.Allowance(0, 0, 2_900_000, false).Blocked);
    }

    [Fact]
    public async Task AnonymousScans_CannotEmptyTheGlobalBudget_AccountsKeepTheRest()
    {
        WithBudgets(userDaily: 2m, globalDaily: 15m);
        // Ohne Konto heute schon 2,9 $ — deren Tagesbudget (3 $) reicht für keinen Aufruf mehr; vom Gesamtbudget sind 12,1 $ übrig.
        _db.ScoresheetScans.Add(new ScoresheetScan
        {
            Purpose = ScoresheetScan.PurposeLeague, AnonIpHash = "x", Status = ScoresheetScanStatus.Done, CostMicroUsd = 2_900_000,
            CreatedAt = DateTime.UtcNow,
        });
        await _db.SaveChangesAsync();
        var ip = _service.AnonIpHash(System.Net.IPAddress.Parse("203.0.113.9"));
        Assert.Equal("globalBudget", (await _service.CreateAnonymousAsync(Jpeg(), "image/jpeg", "b.jpg", "de", null, ip)).Reason);
        Assert.Equal("globalBudget", (await _service.AnonStatusAsync(ip)).Blocked);

        var u = await UserAsync();
        Assert.Null((await _service.StatusAsync(u.Id)).Blocked);
        Assert.Null((await _service.CreateAsync(u.Id, Jpeg(), "image/jpeg", "a.jpg", "de")).Reason);
    }

    [Fact]
    public async Task AnonymousScan_AnswerCap_ComesFromTheAnonymousBudget()
    {
        // 2,5 $ ohne Konto verbraucht → 22 600 Tokens; ohne eigenes Budget bekam jede Einlesung den vollen Deckel (32 000).
        _db.ScoresheetScans.Add(new ScoresheetScan
        {
            Purpose = ScoresheetScan.PurposeLeague, AnonIpHash = "x", Status = ScoresheetScanStatus.Done, CostMicroUsd = 2_500_000,
            CreatedAt = DateTime.UtcNow,
        });
        await _db.SaveChangesAsync();
        _vision.Answers.Enqueue(new(Answer(Written), null));
        var (scan, _, reason) = await _service.CreateAnonymousAsync(Jpeg(), "image/jpeg", "b.jpg", "de", null, "ip");
        Assert.Null(reason);
        Assert.Equal(scan!.Id, await _service.ClaimNextAsync(default));
        await _service.ProcessAsync(scan.Id, default);
        Assert.Equal(22_600, _vision.MaxTokens.First());
    }

    [Fact]
    public void AnonIpHash_CountsIPv6PerSlash64_AndMappedIPv4AsIPv4()
    {
        string H(string ip) => _service.AnonIpHash(System.Net.IPAddress.Parse(ip));
        Assert.Equal(H("2001:db8:1:2::1"), H("2001:db8:1:2:ffff:ee:dd:5"));   // ein Anschluss, beliebige Adresse im /64
        Assert.NotEqual(H("2001:db8:1:2::1"), H("2001:db8:1:3::1"));          // fremdes /64 mit demselben Ende
        Assert.NotEqual(H("2001:db8:1:2::1"), H("0.0.0.1"));
        Assert.Equal(H("203.0.113.7"), H("::ffff:203.0.113.7"));
        Assert.NotEqual(H("203.0.113.7"), H("203.0.113.8"));
    }

    [Fact]
    public async Task AnonymousUploads_SentInParallel_StillStopAtTheOpenLimit()
    {
        // Jeder Upload mit eigenem Kontext auf DERSELBEN Datenbank, alle gleichzeitig losgelassen — wie parallele Anfragen.
        var options = new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options;
        var jpeg = Jpeg();
        const int uploads = 8;
        using var start = new Barrier(uploads);
        var reasons = await Task.WhenAll(Enumerable.Range(0, uploads).Select(_ => Task.Run(async () =>
        {
            await using var db = new AppDbContext(options);
            var service = new ScoresheetScanService(db, _vision, TestServices.SavedGames(db), new NotificationService(db),
                NullLogger<ScoresheetScanService>.Instance);
            start.SignalAndWait();
            return (await service.CreateAnonymousAsync(jpeg, "image/jpeg", "b.jpg", "de", null, "ip-parallel")).Reason;
        })));
        Assert.Equal(ScoresheetScanService.MaxOpenPerUser, reasons.Count(r => r == null));
        Assert.All(reasons.Where(r => r != null), r => Assert.Equal("tooManyOpen", r));
    }
}
