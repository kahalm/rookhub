using System.Text.Json.Nodes;
using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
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

/// <summary>Lesung von außen (<c>Scoresheet:Reader=external</c>): annehmen, verarbeiten, Benachrichtigungen.</summary>
public class ScoresheetScanExternalTests : ScoresheetScanServiceTestBase
{
    [Fact]
    public void Reader_DefaultsToTheModel_ExternalOnlyWhenSet()
    {
        Assert.False(_service.External);
        WithExternalReader();
        Assert.True(_service.External);
    }

    /// <summary>Wunsch 2026-10-06 „Key ganz abschalten": ohne Schlüssel nimmt der Dienst Fotos trotzdem an, und eine
    /// Einlesung mit Konto bleibt wartend für den Watcher.</summary>
    [Fact]
    public async Task External_AcceptsUploadsWithoutKey_AndListsThemAsPending()
    {
        WithExternalReader();
        _vision.IsConfigured = false;
        var u = await UserAsync();

        var (scan, reason) = await _service.CreateAsync(u.Id, Jpeg(), "image/jpeg", "a.jpg", "de");

        Assert.Null(reason);
        Assert.True((await _service.StatusAsync(u.Id)).Available);
        var pending = Assert.Single(await _service.PendingForExternalAsync());
        Assert.Equal((scan!.Id, "own", u.Id, false, 1), (pending.Id, pending.Purpose, pending.UserId, pending.Anonymous, pending.PageCount));
        Assert.NotNull(await _service.PhotoForExternalAsync(scan.Id, 1));
        Assert.Null(await _service.PhotoForExternalAsync(scan.Id, 2));
    }

    [Fact]
    public async Task ProcessReading_OwnScan_CreatesTheGameAndRingsTheBell_WithoutTheModel()
    {
        WithExternalReader();
        var u = await UserAsync();
        var (scan, _) = await _service.CreateAsync(u.Id, Jpeg(), "image/jpeg", "a.jpg", "de");

        var (done, reason) = await _service.ProcessReadingAsync(scan!.Id, Answer(Written));

        Assert.Null(reason);
        Assert.Equal("done", done!.Status);
        Assert.Empty(_vision.PageCounts);
        var game = await _db.SavedGames.SingleAsync();
        Assert.Equal(game.Id, done.SavedGameId);
        Assert.Equal(NotificationType.ScoresheetRead, (await _db.Notifications.SingleAsync()).Type);
        Assert.Equal(ScoresheetScanService.ManualModel, (await _db.ScoresheetScans.SingleAsync()).Model);
        Assert.Empty(await _service.PendingForExternalAsync());
        Assert.Equal("notPending", (await _service.ProcessReadingAsync(scan.Id, Answer(Written))).Reason);
    }

    [Fact]
    public async Task ProcessReading_LeagueScan_IsOpenForReview_WithoutASavedGame()
    {
        WithExternalReader();
        var u = await UserAsync();
        var (scan, _) = await _service.CreateAsync(u.Id, Jpeg(), "image/jpeg", "a.jpg", "auto", purpose: ScoresheetScan.PurposeLeague);

        var (done, reason) = await _service.ProcessReadingAsync(scan!.Id, Answer(Written));

        Assert.Null(reason);
        Assert.Equal("done", done!.Status);
        Assert.Empty(await _db.SavedGames.ToListAsync());
        var state = (await _service.LeagueScanStateAsync(ScoresheetScanService.ScanActor.User(u.Id), scan.Id))!;
        Assert.Equal(Written.Length, state.Plies.Count);
    }

    /// <summary>Wunsch 2026-11-08: ein Formular über einen Teilen-Link ohne Konto wartet nach dem Lesen auf Übernahme — Glocke an
    /// die Verwalter DIESES Vereins (Admins + league.manage mit Mitgliedschaft), Link direkt auf die Einlesung in LeagueHub.</summary>
    [Fact]
    public async Task ProcessReading_AnonymousLeagueScan_RingsTheClubManagers_WithALeagueHubLink()
    {
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Scoresheet:Reader"] = "external", ["App:LeagueHubBaseUrl"] = "https://liga.example/",
        }).Build();
        _service = new ScoresheetScanService(_db, _vision, _games, new NotificationService(_db), NullLogger<ScoresheetScanService>.Instance, config);
        await TestClubs.SeedAsync(_db);
        var admin = await UserAsync("admin");
        admin.IsAdmin = true;
        var homeManager = await UserAsync("home");
        var otherManager = await UserAsync("other");
        var plain = await UserAsync("plain");
        _db.Roles.Add(new Role { Id = 70, Key = "lm", Name = "Liga verwalten" });
        _db.RolePermissions.Add(new RolePermission { RoleId = 70, Permission = Permissions.LeagueManage });
        _db.UserRoles.AddRange(new UserRole { UserId = homeManager.Id, RoleId = 70 }, new UserRole { UserId = otherManager.Id, RoleId = 70 });
        _db.Groups.AddRange(new Group { Id = 80, Name = "Heim" }, new Group { Id = 81, Name = "Fremd" });
        _db.LeagueClubMembers.AddRange(new LeagueClubMember { ClubId = TestClubs.HomeId, GroupId = 80 },
            new LeagueClubMember { ClubId = TestClubs.OtherId, GroupId = 81 });
        _db.UserGroups.AddRange(new UserGroup { UserId = homeManager.Id, GroupId = 80 }, new UserGroup { UserId = otherManager.Id, GroupId = 81 },
            new UserGroup { UserId = plain.Id, GroupId = 80 });
        await _db.SaveChangesAsync();
        var (scan, _, _) = await _service.CreateAnonymousAsync(new[] { new ScoresheetUpload(Jpeg(), "image/jpeg", "s.jpg") },
            "de", null, "ip", TestClubs.HomeId);

        var (done, reason) = await _service.ProcessReadingAsync(scan!.Id, Answer(Written));

        Assert.Null(reason);
        Assert.Equal("done", done!.Status);
        var bells = await _db.Notifications.Where(n => n.Type == NotificationType.LeagueScanAwaiting).OrderBy(n => n.UserId).ToListAsync();
        Assert.Equal(new[] { admin.Id, homeManager.Id }, bells.Select(b => b.UserId).ToArray());
        Assert.All(bells, b => Assert.Equal($"https://liga.example/verein/formular/{scan.Id}", b.Link));
        Assert.Contains("\"white\":\"Didi\"", bells[0].DataJson);
    }

    /// <summary>Gemeldet 2026-11-09 (Formular 110): ein Mitglied lud MIT Konto hoch, die Lesung lag eine Nacht, ohne dass ein
    /// Verwalter davon wusste. Seit 0.917.1 läutet die Glocke auch dann — nur nicht beim Hochladenden selbst.</summary>
    [Fact]
    public async Task ProcessReading_LeagueScanWithAccount_RingsTheManagers_ButNotTheUploader()
    {
        WithExternalReader();
        await TestClubs.SeedAsync(_db);
        var admin = await UserAsync("admin");
        admin.IsAdmin = true;
        var u = await UserAsync();
        await _db.SaveChangesAsync();
        var (scan, _) = await _service.CreateAsync(u.Id, new[] { new ScoresheetUpload(Jpeg(), "image/jpeg", "a.jpg") }, "auto",
            purpose: ScoresheetScan.PurposeLeague, clubId: TestClubs.HomeId);
        var (byAdmin, _) = await _service.CreateAsync(admin.Id, new[] { new ScoresheetUpload(Jpeg(), "image/jpeg", "b.jpg") }, "auto",
            purpose: ScoresheetScan.PurposeLeague, clubId: TestClubs.HomeId);

        await _service.ProcessReadingAsync(scan!.Id, Answer(Written));
        await _service.ProcessReadingAsync(byAdmin!.Id, Answer(Written));

        var bells = await _db.Notifications.Where(n => n.Type == NotificationType.LeagueScanAwaiting).ToListAsync();
        var bell = Assert.Single(bells);                                   // nur für das Formular des Mitglieds
        Assert.Equal(admin.Id, bell.UserId);
    }

    /// <summary>Gemeldet 2026-11-09 (Formular 110): quer fotografiert, von außen gelesen — die Korrekturseite zeigte das Blatt
    /// quer, weil nur die Server-Lesung drehte. Jetzt wird auch hier aufrecht gespeichert, die Kästen mitgedreht.</summary>
    [Fact]
    public async Task ProcessReading_SidewaysPhoto_IsStoredUpright_WithTurnedBoxes()
    {
        WithExternalReader();
        var u = await UserAsync();
        var (scan, _) = await _service.CreateAsync(u.Id, new[] { new ScoresheetUpload(Jpeg(400, 300), "image/jpeg", "a.jpg") }, "auto",
            purpose: ScoresheetScan.PurposeLeague);
        var json = JsonNode.Parse(Answer(Written))!;
        var moves = json["moves"]!.AsArray();
        for (var i = 0; i < moves.Count; i++)
        {
            // Aufrecht (300 × 400): Zug n in Zeile n, Weiß x 50, Schwarz x 200. Im queren Foto (400 × 300) liegt der
            // aufrechte Punkt (x, y) bei (y, 300 − x) — gedreht wird also um 90° im Uhrzeigersinn.
            var (x, y) = (50 + (i % 2) * 150, 20 + (i / 2) * 10);
            var (px, py) = (y, 300 - x);
            moves[i]!["box"] = new JsonArray(px - 2, py - 2, px + 2, py + 2);
        }

        var (done, reason) = await _service.ProcessReadingAsync(scan!.Id, json.ToJsonString());

        Assert.Null(reason);
        Assert.Equal("done", done!.Status);
        var stored = await _db.ScoresheetScans.SingleAsync();
        Assert.Equal((300, 400), ScoresheetImage.Size(stored.Photo));
        var t = JsonNode.Parse(stored.TranscriptionJson!)!;
        Assert.Equal(300, (int)t["imageWidth"]!);
        Assert.Equal(400, (int)t["imageHeight"]!);
        Assert.Equal("[48,18,52,22]", t["moves"]![0]!["box"]!.ToJsonString());
    }

    [Fact]
    public async Task ProcessReading_BadInput_IsRejected_AndTheScanStaysPending()
    {
        WithExternalReader();
        var u = await UserAsync();
        var (scan, _) = await _service.CreateAsync(u.Id, Jpeg(), "image/jpeg", "a.jpg", "de");

        Assert.Equal("invalidTranscription", (await _service.ProcessReadingAsync(scan!.Id, "nicht json")).Reason);
        Assert.Equal("notFound", (await _service.ProcessReadingAsync(9999, Answer(Written))).Reason);
        Assert.Single(await _service.PendingForExternalAsync());
    }

    // ── Lesung von außen nur ANNEHMEN, verarbeitet wird im Hintergrund (1.051.4, Vorfall 2026-11-29 Einlesung 145) ──

    /// <summary>Was der Worker mit einer angenommenen Lesung macht (<see cref="ScoresheetScanWorker"/>): übernehmen + verarbeiten.</summary>
    private async Task<int?> RunWorkerOnceAsync()
    {
        var id = await _service.ClaimAcceptedReadingAsync(CancellationToken.None);
        if (id is int scanId) await _service.FinishAcceptedReadingAsync(scanId, CancellationToken.None);
        return id;
    }

    private static AdminScoresheetController.ExternalReadingRequest ReadingBody(string json) => new(JsonDocument.Parse(json).RootElement.Clone());

    /// <summary>Der Fall vom 29.11.: der Proxy gab nach 60 s auf, der Aufruf wurde abgebrochen, die Arbeit verworfen. Jetzt
    /// liegt die Lesung nach der Antwort gespeichert da — ein Abbruch des Aufrufers danach ändert nichts, der Worker schließt ab.</summary>
    [Fact]
    public async Task Reading_ClientGivesUp_TheReadingIsKept_AndTheWorkerFinishesIt()
    {
        WithExternalReader();
        var u = await UserAsync();
        var (scan, _) = await _service.CreateAsync(u.Id, Jpeg(), "image/jpeg", "a.jpg", "de");
        var signal = new ScoresheetScanSignal();
        using var request = new CancellationTokenSource();

        var result = await new AdminScoresheetController(_service, signal).Reading(scan!.Id, ReadingBody(Answer(Written)), request.Token);
        request.Cancel();                                                       // der Aufrufer (Proxy) gibt auf

        var accepted = Assert.IsType<AcceptedResult>(result);
        Assert.Equal(StatusCodes.Status202Accepted, accepted.StatusCode);
        Assert.Equal("running", Assert.IsType<ScoresheetScanDto>(accepted.Value).Status);
        var row = await _db.ScoresheetScans.SingleAsync();
        Assert.Equal((ScoresheetScanStatus.Running, ScoresheetScanService.ManualModel), (row.Status, row.Model));
        Assert.NotNull(row.ExternalReadingJson);
        Assert.Empty(await _db.SavedGames.ToListAsync());                       // noch nichts verarbeitet
        Assert.Empty(await _service.PendingForExternalAsync());                 // der Leser holt sie nicht noch einmal
        Assert.True(signal.IsWoken);   // der Worker wurde geweckt

        // Neustart dazwischen: die angenommene Lesung bleibt „läuft" (nicht zurück nach „wartet"), fail-scan lehnt ab.
        Assert.Equal(0, await _service.RequeueInterruptedAsync(CancellationToken.None));
        Assert.Equal("notPending", await _service.FailExternalAsync(scan.Id, "failed"));

        Assert.Equal(scan.Id, await RunWorkerOnceAsync());
        Assert.Null(await RunWorkerOnceAsync());                                // nichts mehr da

        row = await _db.ScoresheetScans.SingleAsync();
        Assert.Equal(ScoresheetScanStatus.Done, row.Status);
        Assert.Null(row.ExternalReadingJson);
        Assert.Equal(1, row.Attempts);
        var game = await _db.SavedGames.SingleAsync();
        Assert.Equal(game.Id, row.SavedGameId);
        Assert.Equal(NotificationType.ScoresheetRead, (await _db.Notifications.SingleAsync()).Type);
    }

    /// <summary>Erfolgsfall unverändert: der Weg über den Worker ergibt dieselbe Einlesung wie die Übernahme in einem Zug.</summary>
    [Fact]
    public async Task AcceptReading_ThenWorker_EndsLikeTheDirectReading()
    {
        WithExternalReader();
        var u = await UserAsync();
        var (viaWorker, _) = await _service.CreateAsync(u.Id, Jpeg(), "image/jpeg", "a.jpg", "auto", purpose: ScoresheetScan.PurposeLeague);
        var (direct, _) = await _service.CreateAsync(u.Id, Jpeg(), "image/jpeg", "b.jpg", "auto", purpose: ScoresheetScan.PurposeLeague);

        Assert.Null((await _service.AcceptReadingAsync(viaWorker!.Id, Answer(Written))).Reason);
        await RunWorkerOnceAsync();
        Assert.Null((await _service.ProcessReadingAsync(direct!.Id, Answer(Written))).Reason);

        var a = await _db.ScoresheetScans.AsNoTracking().SingleAsync(s => s.Id == viaWorker.Id);
        var b = await _db.ScoresheetScans.AsNoTracking().SingleAsync(s => s.Id == direct.Id);
        Assert.Equal((ScoresheetScanStatus.Done, 1, 1), (a.Status, a.Attempts, a.Rounds));
        Assert.Equal((b.Status, b.Attempts, b.Rounds, b.Model), (a.Status, a.Attempts, a.Rounds, a.Model));
        Assert.Equal(b.ResolutionJson, a.ResolutionJson);
        Assert.Equal(b.TranscriptionJson, a.TranscriptionJson);
        var state = (await _service.LeagueScanStateAsync(ScoresheetScanService.ScanActor.User(u.Id), viaWorker.Id))!;
        Assert.Equal(Written.Length, state.Plies.Count);
    }

    /// <summary>Doppelte Übergabe: solange die erste Lesung verarbeitet wird, wieder 202 und die ERSTE gilt; danach 400 notPending.
    /// Es entsteht genau eine Partie.</summary>
    [Fact]
    public async Task Reading_SubmittedTwice_IsIdempotent_ThenRejected()
    {
        WithExternalReader();
        var u = await UserAsync();
        var (scan, _) = await _service.CreateAsync(u.Id, Jpeg(), "image/jpeg", "a.jpg", "de");
        var controller = new AdminScoresheetController(_service, new ScoresheetScanSignal());
        var first = Answer(Written);
        var second = Answer(Written.Take(10), white: "Jemand", black: "Anderer");

        Assert.IsType<AcceptedResult>(await controller.Reading(scan!.Id, ReadingBody(first), default));
        Assert.IsType<AcceptedResult>(await controller.Reading(scan.Id, ReadingBody(second), default));
        Assert.Equal(first, (await _db.ScoresheetScans.SingleAsync()).ExternalReadingJson);
        Assert.Equal("accepted", (await _service.ProcessReadingAsync(scan.Id, second)).Reason);   // auch der direkte Weg nicht

        await RunWorkerOnceAsync();
        var bad = Assert.IsType<BadRequestObjectResult>(await controller.Reading(scan.Id, ReadingBody(second), default));
        Assert.Contains("notPending", JsonSerializer.Serialize(bad.Value));
        var game = await _db.SavedGames.SingleAsync();
        Assert.Equal(("Didi", "Patrick"), (game.White, game.Black));
        Assert.Single(await _db.Notifications.ToListAsync());
    }

    [Fact]
    public async Task Reading_BadInput_IsRejected_NothingStored()
    {
        WithExternalReader();
        var u = await UserAsync();
        var (scan, _) = await _service.CreateAsync(u.Id, Jpeg(), "image/jpeg", "a.jpg", "de");
        var controller = new AdminScoresheetController(_service, new ScoresheetScanSignal());

        Assert.IsType<BadRequestObjectResult>(await controller.Reading(scan!.Id, ReadingBody("{\"moves\": 5}"), default));
        Assert.IsType<NotFoundResult>(await controller.Reading(9999, ReadingBody(Answer(Written)), default));
        var row = await _db.ScoresheetScans.SingleAsync();
        Assert.Equal((ScoresheetScanStatus.Pending, null), (row.Status, row.ExternalReadingJson));
        Assert.Single(await _service.PendingForExternalAsync());
    }

    /// <summary>Stirbt die Verarbeitung immer wieder mittendrin, scheitert die Einlesung nach MaxAttempts — die Lesung bleibt an der Zeile.</summary>
    [Fact]
    public async Task AcceptedReading_AfterMaxAttempts_Fails_ButKeepsTheReading()
    {
        WithExternalReader();
        var u = await UserAsync();
        var (scan, _) = await _service.CreateAsync(u.Id, Jpeg(), "image/jpeg", "a.jpg", "de");
        await _service.AcceptReadingAsync(scan!.Id, Answer(Written));
        var row = await _db.ScoresheetScans.SingleAsync();
        row.Attempts = ScoresheetScanService.MaxAttempts;
        await _db.SaveChangesAsync();

        Assert.Null(await _service.ClaimAcceptedReadingAsync(CancellationToken.None));

        row = await _db.ScoresheetScans.SingleAsync();
        Assert.Equal((ScoresheetScanStatus.Failed, "processing", null), (row.Status, row.Error, row.ExternalReadingJson));
        Assert.Equal("failed", (await _service.GetAsync(u.Id, row.Id))!.Error);   // nach außen
        Assert.Equal(Answer(Written), row.TranscriptionJson);
        Assert.Equal(NotificationType.ScoresheetFailed, (await _db.Notifications.SingleAsync()).Type);
    }

    /// <summary>Wunsch 2026-10-08: „erst wartet, dann reading" — der Watcher meldet den Beginn.</summary>
    [Fact]
    public async Task StartExternal_MarksTheScanAsRunning_AndTheReadingStillGoesThrough()
    {
        WithExternalReader();
        var u = await UserAsync();
        var (scan, _) = await _service.CreateAsync(u.Id, Jpeg(), "image/jpeg", "a.jpg", "de");

        Assert.Null(scan!.StartedAt);                                             // wartet: noch keine Lesezeit (0.817.0)
        Assert.Null(await _service.StartExternalAsync(scan.Id));
        var started = (await _service.GetAsync(u.Id, scan.Id))!.StartedAt;
        Assert.NotNull(started);
        Assert.Null(await _service.StartExternalAsync(scan.Id));                 // zweimal schadet nicht — die Lesezeit bleibt
        Assert.Equal(("running", started), ((await _service.GetAsync(u.Id, scan.Id))!.Status, (await _service.GetAsync(u.Id, scan.Id))!.StartedAt));
        Assert.Equal("notFound", await _service.StartExternalAsync(9999));

        var (done, reason) = await _service.ProcessReadingAsync(scan.Id, Answer(Written));
        Assert.Null(reason);
        Assert.Equal("done", done!.Status);
        Assert.Equal("notPending", await _service.StartExternalAsync(scan.Id));
    }

    /// <summary>Wunsch 2026-11-08: zwei Formulare zugleich — das zweite sagt „Platz 2", solange das erste noch wartet oder gelesen wird.</summary>
    [Fact]
    public async Task Get_WhileWaiting_CountsTheOpenScansAhead()
    {
        WithExternalReader();
        var u = await UserAsync();
        var v = await UserAsync("second");                                               // ein anderer Nutzer zur selben Zeit
        var (first, _) = await _service.CreateAsync(u.Id, Jpeg(), "image/jpeg", "a.jpg", "de");
        var (second, _) = await _service.CreateAsync(v.Id, Jpeg(), "image/jpeg", "b.jpg", "de");

        Assert.Equal(0, (await _service.GetAsync(u.Id, first!.Id))!.QueueAhead);
        Assert.Equal(1, (await _service.GetAsync(v.Id, second!.Id))!.QueueAhead);
        await _service.StartExternalAsync(first.Id);
        Assert.Null((await _service.GetAsync(u.Id, first.Id))!.QueueAhead);           // abgeholt: keine Warteschlange mehr
        Assert.Equal(1, (await _service.GetAsync(v.Id, second.Id))!.QueueAhead);        // das erste wird gerade gelesen
        await _service.ProcessReadingAsync(first.Id, Answer(Written));
        Assert.Equal(0, (await _service.GetAsync(v.Id, second.Id))!.QueueAhead);
    }

    [Fact]
    public async Task FailExternal_EndsTheScanWithTheBell_OnlyForKnownReasons()
    {
        WithExternalReader();
        var u = await UserAsync();
        var (scan, _) = await _service.CreateAsync(u.Id, Jpeg(), "image/jpeg", "a.jpg", "de");

        Assert.Equal("invalidReason", await _service.FailExternalAsync(scan!.Id, "irgendwas"));
        Assert.Null(await _service.FailExternalAsync(scan.Id, "unreadable"));

        var row = await _db.ScoresheetScans.SingleAsync();
        Assert.Equal((ScoresheetScanStatus.Failed, "unreadable"), (row.Status, row.Error));
        Assert.Equal(NotificationType.ScoresheetFailed, (await _db.Notifications.SingleAsync()).Type);
        Assert.Equal("notPending", await _service.FailExternalAsync(scan.Id, "failed"));
    }
}
