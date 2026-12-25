using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services;
using Xunit;
using RookHub.Api.Services.TournamentDirectory;
using RookHub.Api.Services.Chessable;
using RookHub.Api.Services.Courses;
using RookHub.Api.Services.Puzzles;
using RookHub.Api.Services.Engines;
using RookHub.Api.Services.Games;
using RookHub.Api.Services.Scoresheet;
using RookHub.Api.Services.Library;
using RookHub.Api.Services.Tournaments;

namespace RookHub.Api.IntegrationTests;

/// <summary>
/// DER GRUND, warum es dieses Projekt gibt.
///
/// Die 2045 Unit-Tests laufen gegen EF InMemory. Das wertet JEDE LINQ-Abfrage im Speicher aus —
/// auch eine, die MySQL nicht uebersetzen kann. Solche Abfragen sind dort gruen und werfen erst
/// in Produktion. Beim Optimieren von Kursstatistik, Partienliste und Chessable-Abgleich musste
/// die Uebersetzbarkeit deshalb jedes Mal von Hand ueber ToQueryString() belegt werden.
///
/// Hier laufen dieselben Methoden gegen eine echte MariaDB. Wirft eine davon
/// InvalidOperationException("could not be translated"), faellt der Test — automatisch und ohne
/// dass jemand daran denken muss.
/// </summary>
[Collection(ApiFactoryCollection.Name)]
public class QueryTranslationTests(QueryTranslationFixture fixture)
    : IAsyncLifetime, IClassFixture<QueryTranslationFixture>
{
    private IServiceScope _scope = null!;

    public async Task InitializeAsync()
    {
        await fixture.ResetAsync();
        _scope = fixture.Factory.Services.CreateScope();
    }

    public Task DisposeAsync()
    {
        _scope?.Dispose();
        return Task.CompletedTask;
    }

    private T Get<T>() where T : notnull => _scope.ServiceProvider.GetRequiredService<T>();
    private AppDbContext Db => Get<AppDbContext>();

    /// <summary>Die Liga-Warteschlange mit fertiger erster Liste (sie entsteht im Hintergrund, eigener Scope).</summary>
    private async Task<RookHub.Api.Services.League.LeagueAnalysisQueue> LeagueQueueAsync()
    {
        var queue = new RookHub.Api.Services.League.LeagueAnalysisQueue(fixture.Factory.Services.GetRequiredService<IServiceScopeFactory>(),
            NullLogger<RookHub.Api.Services.League.LeagueAnalysisQueue>.Instance);
        queue.RefreshIfDue(DateTime.UtcNow, default);
        await queue.Building;
        return queue;
    }

    /// <summary>Ein Verein (Mandanten-Schritt 2026-10-07) — <c>ResetAsync</c> leert auch <c>LeagueClubs</c>, die Migration hat
    /// ihre beiden Vereine also nicht mehr; Vereinspartien brauchen ihren Fremdschlüssel.</summary>
    private async Task<LeagueClub> ClubAsync(int id = 1, string name = "SK Schwaz", string prefix = "Schwaz", string anon = "Schwaz",
        string region = "tirol")
    {
        if (await Db.LeagueClubs.AsNoTracking().FirstOrDefaultAsync(c => c.Id == id) is { } known) return known;
        var c = new LeagueClub { Id = id, Name = name, TeamPrefix = prefix, AnonName = anon, Region = region, CreatedAt = DateTime.UtcNow };
        Db.LeagueClubs.Add(c);
        await Db.SaveChangesAsync();
        return c;
    }

    private async Task<int> SeedUserAsync(string name)
    {
        var u = new AppUser { Username = name, Email = $"{name}@t.local", PasswordHash = "x" };
        Db.AppUsers.Add(u);
        await Db.SaveChangesAsync();
        return u.Id;
    }

    /// <summary>Video-Archiv (1.188.0): Zahl der Videos je Kurs — GroupBy + Sortierung nach Schlüssel + Record-Projektion.</summary>
    [MySqlFact]
    public async Task UserVideos_KurszaehlerInEinerAbfrage()
    {
        var u = await SeedUserAsync("videozaehler");
        UserVideo V(string id, string? course, string source = "chessable") => new()
            { UserId = u, Source = source, VimeoId = id, CourseId = course, Title = "t", File = new VideoFile { Source = source, VimeoId = id, FileName = id + ".mp4" } };
        Db.UserVideos.AddRange(V("1", "295333"), V("2", "295333"), V("3", "207313"), V("4", null), V("5", "295333", "chessly"));
        await Db.SaveChangesAsync();
        var r = await Get<RookHub.Api.Services.UserVideos.UserVideoUploadService>().CourseCountsAsync(u, "chessable", default);
        Assert.Equal(new[] { ("207313", 1), ("295333", 2) }, r.Select(x => (x.CourseId, x.Count)).ToArray());
    }

    /// <summary>
    /// Videos aus geteilten Kursen: die Zugriffsabfragen (Freigabe, Gruppe über enthaltene Gruppe, Repertoire), Liste, Zähler, eigener
    /// Abspielstand und die Fremdschlüssel der Stand-Tabelle gegen echtes SQL.
    /// </summary>
    [MySqlFact]
    public async Task UserVideos_AusGeteiltenKursen_ZugriffListeStand()
    {
        const string bid = "AbC-295333";
        var owner = await SeedUserAsync("videobesitzer");
        var friend = await SeedUserAsync("videofreund");
        var member = await SeedUserAsync("videomitglied");
        var reader = await SeedUserAsync("videoleser");
        var stranger = await SeedUserAsync("videofremd");
        UserVideo V(int user, string id, string? course) => new()
            { UserId = user, Source = "chessable", VimeoId = id, CourseId = course, Title = "t", File = new VideoFile { Source = "chessable", VimeoId = id, FileName = user + "-" + id + ".mp4", DurationSec = 100, SizeBytes = 7 } };
        var shared = V(owner, "900001", bid);
        Db.UserVideos.AddRange(shared, V(owner, "900002", bid), V(owner, "900003", "anders"), V(owner, "900004", null), V(friend, "900002", bid));
        var book = new Book { FileName = $"chessable-u{owner}-{bid}.pgn", DisplayName = "Kurs", OwnerUserId = owner, Source = new BookSource() };
        Db.Books.Add(book);
        var (outer, inner) = (new Group { Name = "videogruppe-a" }, new Group { Name = "videogruppe-b" });
        Db.Groups.AddRange(outer, inner);
        var rep = new Repertoire { UserId = owner, Name = "R" };
        rep.Files.Add(new RepertoireFile { FileName = $"chessable-{bid}.pgn" });
        Db.Repertoires.Add(rep);
        await Db.SaveChangesAsync();
        var share = new CourseShare { BookId = book.Id, OwnerId = owner, RecipientId = friend };
        Db.CourseShares.Add(share);
        Db.BookGroupAccesses.Add(new BookGroupAccess { BookId = book.Id, GroupId = outer.Id });
        Db.GroupClosures.Add(new GroupClosure { AncestorId = outer.Id, DescendantId = inner.Id });
        Db.UserGroups.Add(new UserGroup { UserId = member, GroupId = inner.Id });
        Db.RepertoireShares.Add(new RepertoireShare { RepertoireId = rep.Id, OwnerId = owner, RecipientId = reader });
        await Db.SaveChangesAsync();

        var videos = Get<RookHub.Api.Services.UserVideos.UserVideoService>();
        var progress = Get<RookHub.Api.Services.UserVideos.UserVideoProgressService>();
        string[] Ids(List<RookHub.Api.DTOs.UserVideos.UserVideoListItemDto> l) => l.Select(v => v.VimeoId + (v.Shared ? "+" : "")).Order().ToArray();

        Assert.Equal(["900001+", "900002"], Ids(await videos.ForBookAsync(friend, book.Id, default)));   // die eigene Fassung geht vor
        Assert.Equal(["900001+", "900002"], Ids(await videos.ListAsync(friend, "chessable", bid, default)));
        Assert.Equal(["900001+", "900002+"], Ids(await videos.ForBookAsync(member, book.Id, default)));
        Assert.Equal(["900001+", "900002+"], Ids(await videos.ForRepertoireAsync(reader, rep.Id, default)));
        Assert.Empty(await videos.ListAsync(stranger, null, null, default));
        Assert.Equal(new RookHub.Api.DTOs.UserVideos.UserVideoSummaryDto(1, 7, 1), await videos.SummaryAsync(friend, default));
        Assert.Equal(new RookHub.Api.DTOs.UserVideos.UserVideoSummaryDto(0, 0, 2), await videos.SummaryAsync(member, default));

        await progress.SaveAsync(member, shared.Id, new() { PositionSec = 95 }, default);
        await progress.SaveAsync(owner, shared.Id, new() { PositionSec = 5 }, default);
        Assert.True((await videos.GetAsync(member, shared.Id, default)).Video.Progress!.Watched);
        Assert.False((await videos.GetAsync(owner, shared.Id, default)).Video.Progress!.Watched);
        await Assert.ThrowsAsync<RookHub.Api.Exceptions.NotFoundException>(() => videos.GetAsync(stranger, shared.Id, default));

        await Db.CourseShares.Where(x => x.Id == share.Id).ExecuteDeleteAsync();
        await Assert.ThrowsAsync<RookHub.Api.Exceptions.NotFoundException>(() => videos.GetAsync(friend, shared.Id, default));
        await Db.UserVideos.Where(v => v.Id == shared.Id).ExecuteDeleteAsync();   // Fremdschlüssel nimmt die Stände mit
        Assert.False(await Db.UserVideoSharedProgress.AnyAsync(p => p.UserVideoId == shared.Id));
    }

    /// <summary>Video-Liste je Kurs (1.190.0): Tabelle aus dem Migrations-SQL, Speichern/Ersetzen/Lesen, Gesamtzahlen, Fremdschlüssel.</summary>
    [MySqlFact]
    public async Task UserCourseVideoLists_SpeichernErsetzenGesamtzahl()
    {
        var u = await SeedUserAsync("videoliste");
        var lists = Get<RookHub.Api.Services.UserVideos.UserCourseVideoListService>();
        RookHub.Api.DTOs.UserVideos.CourseVideoListInputDto Dto(string vimeo) => new()
        {
            Source = "chessable", CourseId = "295333", CourseTitle = "Kurs",
            Chapters = [new() { ChapterId = "1", Seen = true }], Items = [new() { ChapterId = "1", VimeoId = vimeo, Title = "ä 🎬" }],
        };
        await lists.SaveAsync(u, Dto("111111"), default);
        await lists.SaveAsync(u, Dto("222222"), default);
        Assert.Equal("222222", Assert.Single((await lists.GetAsync(u, "chessable", "295333", default)).Items).VimeoId);
        var t = Assert.Single(await lists.WithTotalsAsync(u, "chessable", [], default));
        Assert.Equal(("295333", 0, 1), (t.CourseId, t.Count, t.Total));
        Assert.False((await Get<RookHub.Api.Services.UserVideos.UserCourseVideoCacheService>().GetFilledAsync(u, "chessable", "4711", default)).Found);
    }

    /// <summary>
    /// Gemeinsame Vorschau-/volle Kennungen (1.196.0): gleichzeitige Meldungen vieler Konten verlieren nichts und legen je Stelle eine
    /// Zeile an (eindeutiger Schlüssel auch ohne Lektion), Schlüssel binär verglichen, Merker gehen mit der Liste.
    /// </summary>
    [MySqlFact]
    public async Task CourseVideoNumbers_GleichzeitigeMeldungen_EineZeileJeStelle_AlleGezaehlt()
    {
        var users = new List<int>();
        for (var i = 0; i < 6; i++) users.Add(await SeedUserAsync("kursvideo" + i));
        await Task.WhenAll(users.Select(async (u, i) =>
        {
            await using var scope = fixture.Factory.Services.CreateAsyncScope();
            await scope.ServiceProvider.GetRequiredService<RookHub.Api.Services.UserVideos.UserCourseVideoListService>().SaveAsync(u, new()
            {
                Source = "chessable", CourseId = "4711", Chapters = [new() { ChapterId = "a", Seen = true }, new() { ChapterId = "A", Seen = true }],
                Items = [
                    i % 2 == 0 ? new() { ChapterId = "a", VimeoId = "100001", DurationSec = 300, Markers = [new() { Title = "x", StartSec = 0, EndSec = 2380 }] }
                               : new() { ChapterId = "a", VimeoId = "900001", DurationSec = 2400 },
                    new() { ChapterId = "A", VimeoId = "500005" }],
            }, default);
        }));

        var rows = await Db.CourseVideoNumbers.AsNoTracking().ToListAsync();
        Assert.Equal(2, rows.Count);
        var a = rows.Single(r => r.ChapterId == "a");
        Assert.Equal(("", "100001", "900001"), (a.LessonId, a.PreviewVimeoId, a.FullVimeoId));
        Assert.Equal(2, System.Text.RegularExpressions.Regex.Matches(a.CandidatesJson, "\"n\":3").Count);
        Assert.Contains("\"n\":6", rows.Single(r => r.ChapterId == "A").CandidatesJson);

        Db.CourseVideoNumbers.Add(new CourseVideoNumber { Source = "chessable", CourseId = "4711", ChapterId = "a" });
        await Assert.ThrowsAsync<DbUpdateException>(() => Db.SaveChangesAsync());
        Db.ChangeTracker.Clear();
        Assert.Equal(6, await Db.UserCourseVideoReports.CountAsync());
        await Db.UserCourseVideoLists.ExecuteDeleteAsync();
        Assert.Equal(0, await Db.UserCourseVideoReports.CountAsync());
        Assert.Equal(2, await Db.CourseVideoNumbers.CountAsync());
    }

    /// <summary>Fülllauf der gemeinsamen Ablage (1.196.0): Abfragen gegen echtes SQL, Probe schreibt nichts, Wiederholen zählt nichts doppelt.</summary>
    [MySqlFact]
    public async Task CourseVideoBackfill_ProbeSchreibtNichts_WiederholenAendertNichts()
    {
        var u = await SeedUserAsync("fuelllauf");
        Db.UserCourseVideoLists.Add(new UserCourseVideoList { UserId = u, Source = "chessable", CourseId = "4712",
            ChaptersJson = """[{"chapterId":"1","seen":true}]""", ItemsJson = """[{"chapterId":"1","vimeoId":"900001","durationSec":2400}]""" });
        await Db.SaveChangesAsync();
        var index = new RookHub.Api.DTOs.Chessable.ChessableCourseVideosDto { Found = true,
            Chapters = [new() { ChapterId = "1", No = 1, VimeoId = "100001", DurationSec = 300, Markers = [new() { Title = "x", StartSec = 0, EndSec = 2380 }] }] };

        async Task<(int, int, int)> Run(bool save)
        {
            await using var scope = fixture.Factory.Services.CreateAsyncScope();
            var lists = scope.ServiceProvider.GetRequiredService<RookHub.Api.Services.UserVideos.UserCourseVideoListService>();
            var store = scope.ServiceProvider.GetRequiredService<RookHub.Api.Services.UserVideos.CourseVideoNumberStore>();
            Assert.Equal(("chessable", "4712"), Assert.Single(await lists.StoredCoursesAsync(default)));
            await lists.ShareStoredAsync("chessable", "4712", save, default);
            await store.BackfillCacheAsync("4712", index, save, default);
            var n = await store.CountSlotsAsync("chessable", "4712", default);
            return (n.Slots, n.Full, n.Preview);
        }
        Assert.Equal((1, 1, 1), await Run(save: false));
        Assert.Equal(0, await Db.CourseVideoNumbers.CountAsync());
        Assert.Equal((1, 1, 1), await Run(save: true));
        var first = await Db.CourseVideoNumbers.AsNoTracking().SingleAsync();
        Assert.Equal(("100001", "900001"), (first.PreviewVimeoId, first.FullVimeoId));
        Assert.Equal((1, 1, 1), await Run(save: true));
        var again = await Db.CourseVideoNumbers.AsNoTracking().SingleAsync();
        Assert.Equal((first.Version, first.CandidatesJson), (again.Version, again.CandidatesJson));
    }

    /// <summary>
    /// Partieformular (0.529.0): die Partienliste holt die Einlesung je Partie als korrelierte Unterabfrage,
    /// die Einlesungs-Liste projiziert OHNE das Foto (LONGBLOB) in die Entität, und das Löschen der Partie
    /// leert die Einlesung über einen Platzhalter (seit 0.568.1: Zeile bleibt fürs Kontingent) — alle drei nur
    /// gegen echtes SQL prüfbar. Die Einlesung
    /// steht auf Done, damit der laufende Worker der Test-Anwendung sie nicht anfasst.
    /// </summary>
    [MySqlFact]
    public async Task LeagueHub_PartienJeQuelle_ZaehltOnlinePartienJeSeiteOhneDoppelte()
    {
        // GroupBy über die Navigation + Count(Distinct) — muss als COUNT(DISTINCT …) beim Server landen (0.626.0).
        var a = new LeagueOnlineAccount { FideId = "222", Site = "lichess", UserName = "a", Url = "u", Confidence = "sicher" };
        var b = new LeagueOnlineAccount { FideId = "333", Site = "lichess", UserName = "b", Url = "u", Confidence = "sicher" };
        var c = new LeagueOnlineAccount { FideId = "222", Site = "chess.com", UserName = "c", Url = "u", Confidence = "sicher" };
        Db.LeagueOnlineAccounts.AddRange(a, b, c);
        await Db.SaveChangesAsync();
        LeagueOnlineGame G(LeagueOnlineAccount x, string id) => new()
        {
            AccountId = x.Id, FideId = x.FideId, ExternalId = id, PlayedAt = DateTime.UtcNow, Speed = "blitz", Result = "1-0", Line = "e4", Moves = "e4",
        };
        Db.LeagueOnlineGames.AddRange(G(a, "x1"), G(b, "x1"), G(a, "x2"), G(c, "c1"));
        Db.LeaguePlayerProfiles.Add(new LeaguePlayerProfile { FideId = "222", Name = "Muster, Max",
            Pgn = "[White \"Muster, Max\"]\n[Black \"Huber, Franz\"]\n[Date \"2024.03.01\"]\n\n1. e4 1-0\n" });
        await Db.SaveChangesAsync();

        Db.LeaguePlayers.AddRange(
            new LeaguePlayer { Tnr = 7, Team = "Kufstein", Name = "Muster, Max", NameKey = "muster, max", FideId = "222" },
            new LeaguePlayer { Tnr = 7, Team = "Schwaz", Name = "Huber, Franz", NameKey = "huber, franz", FideId = "333" },
            new LeaguePlayer { Tnr = 7, Team = "Schwaz", Name = "Ohne, Fide", NameKey = "ohne, fide" });
        await Db.SaveChangesAsync();
        var r = await new RookHub.Api.Services.League.LeagueGameSources(Db).GetAsync(1, default, new[] { "222", "333" }, onlySure: true, leagueTnr: 7);
        // Liga-Block: die verschiedenen FIDE-IDs der Meldelisten, dann dieselbe Zählung.
        Assert.Equal((2, 3), (r["league"]!["players"]!.GetValue<int>(), r["league"]!["onlineTotal"]!.GetValue<int>()));
        Assert.Equal(3, r["onlineTotal"]!.GetValue<int>());
        Assert.Equal(1, r["boardTotal"]!.GetValue<int>());
        // Gegner-Block (0.628.0): Contains über die FIDE-Liste + COUNT(DISTINCT) je Seite.
        var o = r["opponent"]!;
        Assert.Equal((3, 3), (o["onlineTotal"]!.GetValue<int>(), o["onlineAccounts"]!.GetValue<int>()));
        Assert.Equal(1, o["boardTotal"]!.GetValue<int>());
    }

    /// <summary>
    /// Ligamanager (Bayern, 2026-10-07): Import in EINER selbst geöffneten Transaktion in der Execution-Strategy, Bretter aus der
    /// Vorsaison (<c>MAX(Board)</c>), fehlende FIDE-IDs über die Ligamanager-Ligen ergänzen (Contains über die Nummern + die
    /// ODER-Bedingung auf den Brettpaarungen) — alles nur gegen echtes SQL prüfbar.
    /// </summary>
    [MySqlFact]
    public async Task LeagueHub_LigamanagerImport_LaeuftInDerTransaktionUndErgaenztFideIds()
    {
        // Ligamanager-Ligen liegen seit 0.697.1 unter 900 000 000 + Liga-Id (LigamanagerSource.TnrOf) — auch die Vorsaison
        const string src = RookHub.Api.Services.League.LigamanagerSource.Source;
        Db.LeagueTournaments.Add(new LeagueTournament { Tnr = 900_004_600, Name = "Vorsaison", Season = "2025/26", Level = 3, League = "Landesliga Test",
            Source = src, SourceRef = "bsb/2025-2026/landesliga-test-4600" });
        Db.LeaguePlayers.Add(new LeaguePlayer { Tnr = 900_004_600, Team = "SK Muster 1", Name = "Muster, Max", NameKey = "muster, max" });
        Db.LeagueGames.Add(new LeagueGame { Tnr = 900_004_600, Round = 1, MatchNo = 1, Board = 6, HomeTeam = "SK Muster 1", AwayTeam = "SC Probe 1",
            HomePlayer = "Muster, Max", AwayPlayer = "Probe, Paul", Result = "1 - 0", HomeScore = 1, AwayScore = 0 });
        await Db.SaveChangesAsync();
        const string plan = """
            <h1 class="h2 mb-1">Landesliga Test - Spielplan</h1>
            <div class="w-100 bg-white rounded-4 p-0 overflow-hidden spielplan-runde-card mb-4" data-round="1">
            <span class="fw-normal ms-2 spielplan-runde-datum">11.10.2026 10:00 Uhr</span>
            <div class="match-row border-bottom" id="match-1"> <span class="fw-bold team-name text-end" title="SK Muster 1">SK Muster 1</span>
            <span class="result-box-empty"><span class="erg-heim"></span><span class="erg-gast"></span></span>
            <span class="fw-bold team-name" title="SC Probe 1">SC Probe 1</span> </div> </div>
            """;
        const string teams = """
            <div class="mannschaft-section mb-5" id="mannschaft-1"> <h2 class="fs-4 fw-bold mb-0">SK Muster 1</h2>
            <tr class="mannschaft-aufstellung-brett" id="m-1"> <td class="text-muted fw-bold ps-3">1</td> <td> <span class="fw-semibold text-nowrap">Muster, Max</span> </td>
            <td class="text-end"> <div class="tabular-nums"> 2000 </div> </td> <td class="text-end"> <a href="https://ratings.fide.com/profile/90000001">2050</a> </td> </tr> </div>
            <div class="mannschaft-section mb-5" id="mannschaft-2"> <h2 class="fs-4 fw-bold mb-0">SC Probe 1</h2>
            <tr class="mannschaft-aufstellung-brett" id="m-2"> <td class="text-muted fw-bold ps-3">1</td> <td> <span class="fw-semibold text-nowrap">Probe, Paul</span> </td>
            <td class="text-end"> <div class="tabular-nums"> 1900 </div> </td> <td class="text-end"> - </td> </tr> </div>
            """;
        var http = new LigamanagerHttp(path => path.EndsWith("/spielplan") ? plan : path.EndsWith("/mannschaften") ? teams : null);
        var lm = new RookHub.Api.Services.League.LigamanagerSource(Db, http, Get<RookHub.Api.Services.League.LeagueService>(),
            NullLogger<RookHub.Api.Services.League.LigamanagerSource>.Instance) { Pause = TimeSpan.Zero };

        var res = await lm.ImportAsync(RookHub.Api.Services.League.LigamanagerSource.LeagueRef.Parse("bsb/2026-2027/landesliga-test-4711")!,
            dryRun: false, default);

        Assert.Equal(1, res.FideFilled);
        Db.ChangeTracker.Clear();
        Assert.Equal(6, (await Db.LeagueTournaments.SingleAsync(t => t.Tnr == 900_004_711)).Boards);      // aus der Vorsaison
        Assert.Equal("90000001", (await Db.LeaguePlayers.SingleAsync(p => p.Tnr == 900_004_600)).FideId);
        Assert.Equal("90000001", (await Db.LeagueGames.SingleAsync(g => g.Tnr == 900_004_600)).HomeFide);
        Assert.Equal(2, await Db.LeaguePlayers.CountAsync(p => p.Tnr == 900_004_711));
    }

    /// <summary>
    /// Online-Schach Oberbayern (0.716.0): laufende Saison je Region, Meldelisten der Region Bayern (Join über <c>InRegion</c>),
    /// Selbstmeldungen ersetzen, Vorschläge mit <c>ToLower()</c>-Vergleich und Such-Eintrag — gegen echtes SQL.
    /// </summary>
    [MySqlFact]
    public async Task LeagueHub_OnlineSchachOberbayern_MeldungenUndVorschlaege()
    {
        Db.LeagueTournaments.AddRange(
            new LeagueTournament { Tnr = 912_026_001, Name = "Zugspitzliga", Season = "2026/27", League = "ZL", Stage = "Liga", Source = "zugspitze" },
            new LeagueTournament { Tnr = 7, Name = "Landesliga", Season = "2025/26", League = "LL", Stage = "Liga" });
        Db.LeaguePlayers.AddRange(
            new LeaguePlayer { Tnr = 912_026_001, Team = "SK Weilheim II", Name = "Wiesner, Konrad", NameKey = "wiesner, konrad", FideId = "900" },
            new LeaguePlayer { Tnr = 7, Team = "Schwaz 1", Name = "Wiesner, Konrad", NameKey = "wiesner, konrad", FideId = "999" });
        await Db.SaveChangesAsync();
        Assert.Equal(new[] { 7, 912_026_001 },
            (await RookHub.Api.Services.League.LeagueOnlineRegions.CurrentSeasonTnrsAsync(Db, default)).OrderBy(x => x));

        const string list = "<table><tr><td>Online-KEM 2022 M I</td><td><a href='https://lichess.org/swiss/AAAAaaa1' target=_new>Turnierseite</a>"
            + "<a href='../onlineergebnis/?saison=20221&serie=KEM2022&turnier=AAAAaaa1'>Ergebnisse</a></td><td>(9 Runden)</td><td>5</td><td>x</td></tr></table>";
        const string page = "<b><u>Einzelwertung</u></b><div class='lefttable'><table><tr><th>Rang</th></tr><tr><td>1.</td><td>Wiesner,Konrad</b></td>"
            + "<td>SK Weilheim</b></td><td>2010</b></td></table></div><div class='righttable0'><table><tr><th>Punkte</th><th>S-B</th></tr>"
            + "<tr><td><b>6&#189;</b></td><td>30.25</td></table></div><div class='midtable0'></div>";
        var http = new PathHttp(q =>
            q.StartsWith("/onlineturniere/") ? list : q.StartsWith("/onlineergebnis/") ? page
            : q.StartsWith("/api/swiss/AAAAaaa1/results") ? "{\"points\":6.5,\"tieBreak\":30.25,\"rating\":2010,\"username\":\"KonniW\"}\n"
            : q.StartsWith("/api/fide/player/") ? "{\"year\":1980,\"federation\":\"GER\"}" : null);
        var reports = new RookHub.Api.Services.League.ZugspitzeOnlineReports(Db, http,
            NullLogger<RookHub.Api.Services.League.ZugspitzeOnlineReports>.Instance) { Pause = TimeSpan.Zero };

        var res = await reports.ImportAsync("20221", dryRun: false, default);

        // seit 0.726.0 direkt ein gesichertes Konto statt eines Vorschlags
        Assert.Equal((1, 1, 0), (res.Counts.Reports, res.Accounts.Created, res.Suggestions));
        Db.ChangeTracker.Clear();
        var r = await Db.LeagueSelfReports.SingleAsync();
        Assert.Equal(("900", "KonniW", (string?)"Schachkreis Zugspitze"), (r.FideId, r.UserName, r.Reporter));
        Assert.Equal("900", (await Db.LeagueOnlineAccounts.SingleAsync()).FideId);
        Assert.False(await Db.LeagueAccountSuggestions.AnyAsync());
        Assert.Equal(1980, (await Db.LeagueAccountScans.SingleAsync()).BirthYear);
        var again = await reports.ImportAsync("20221", dryRun: false, default);                         // nichts doppelt
        Assert.Equal((0, 1, 0), (again.Accounts.Created, again.Accounts.Unchanged, again.Suggestions));
    }

    private sealed class PathHttp(Func<string, string?> page) : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => new(new Handler(page)) { BaseAddress = new Uri("https://site.test/") };

        private sealed class Handler(Func<string, string?> page) : HttpMessageHandler
        {
            protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage r, CancellationToken ct) =>
                Task.FromResult(page(r.RequestUri!.PathAndQuery) is { } body
                    ? new HttpResponseMessage(System.Net.HttpStatusCode.OK) { Content = new StringContent(body) }
                    : new HttpResponseMessage(System.Net.HttpStatusCode.NotFound));
        }
    }

    private sealed class LigamanagerHttp(Func<string, string?> page) : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => new(new Handler(page)) { BaseAddress = new Uri("https://ligamanager.test/") };

        private sealed class Handler(Func<string, string?> page) : HttpMessageHandler
        {
            protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage r, CancellationToken ct) =>
                Task.FromResult(page(r.RequestUri!.AbsolutePath) is { } html
                    ? new HttpResponseMessage(System.Net.HttpStatusCode.OK) { Content = new StringContent(html) }
                    : new HttpResponseMessage(System.Net.HttpStatusCode.NotFound));
        }
    }

    /// <summary>
    /// Fotos neu auf Seiten verteilen (Vorfall 2026-11-10, Formular 113): Transaktion in der Execution-Strategy, ExecuteDelete
    /// und die Fotozahlen je Seite in der wartenden Liste — gegen MariaDB.
    /// </summary>
    [MySqlFact]
    public async Task Partieformular_FotosNeuAufteilen()
    {
        var userId = await SeedUserAsync("layout");
        var scan = new ScoresheetScan
        {
            UserId = userId, Photo = new byte[] { 1 }, ContentType = "image/jpeg", FileName = "a.jpg",
            Status = ScoresheetScanStatus.Pending, CreatedAt = DateTime.UtcNow,
        };
        scan.Views.Add(new ScoresheetScanView { Page = 1, View = 1, Photo = new byte[] { 2 }, ContentType = "image/jpeg" });
        Db.ScoresheetScans.Add(scan);
        await Db.SaveChangesAsync();
        Db.ChangeTracker.Clear();

        var scans = Get<ScoresheetScanService>();
        Assert.Equal(new[] { 1 }, Assert.Single(await scans.PendingForExternalAsync()).ViewsPerPage);
        var (layout, reason) = await scans.RearrangeLayoutAsync(scan.Id, new List<List<ScoresheetPhotoRef>>
        {
            new() { new(1, 1) }, new() { new(1, 0) },
        });
        Assert.Null(reason);
        Assert.Equal(2, layout!.PageCount);
        Assert.Equal(new byte[] { 2 }, (await scans.PhotoForExternalAsync(scan.Id, 1))!.Value.Data);
        Assert.Equal(new byte[] { 1 }, (await scans.PhotoForExternalAsync(scan.Id, 2))!.Value.Data);
        Assert.Equal(new[] { 0, 0 }, Assert.Single(await scans.PendingForExternalAsync()).ViewsPerPage);
    }

    /// <summary>
    /// Mehrere Fotos derselben Seite + Zusammenführen (0.736.0). Auf Prod lief das Zusammenführen sofort in einen 500
    /// („Photo.Any() could not be translated") — InMemory hatte die Abfrage im Speicher ausgewertet. Hier laufen alle neuen
    /// Wege gegen MariaDB: zusammenführen, Fotozahlen je Seite, die wartende Liste, Fotos abrufen, verwerfen.
    /// </summary>
    [MySqlFact]
    public async Task Partieformular_WeitereFotos_UndZusammenfuehren()
    {
        var userId = await SeedUserAsync("merge");
        var club = await ClubAsync();
        ScoresheetScan Scan(ScoresheetScanStatus status, byte b) => new()
        {
            UserId = userId, Purpose = ScoresheetScan.PurposeLeague, ClubId = club.Id, Photo = new byte[] { b, b, b },
            ContentType = "image/jpeg", FileName = $"{b}.jpg", Status = status, CreatedAt = DateTime.UtcNow,
        };
        var target = Scan(ScoresheetScanStatus.Done, 1);
        var other = Scan(ScoresheetScanStatus.Done, 2);
        other.Views.Add(new ScoresheetScanView { Page = 1, View = 1, Photo = new byte[] { 3 }, ContentType = "image/jpeg" });
        Db.ScoresheetScans.AddRange(target, other);
        await Db.SaveChangesAsync();
        Db.ChangeTracker.Clear();

        var scans = Get<ScoresheetScanService>();
        var me = ScoresheetScanService.ScanActor.User(userId) with { ClubId = club.Id };
        Assert.Null(await scans.MergeLeagueScansAsync(me, target.Id, other.Id));
        Db.ChangeTracker.Clear();

        var state = await scans.LeagueScanStateAsync(me, target.Id);
        Assert.Equal("pending", state!.Scan.Status);
        Assert.Equal(new[] { 2 }, state.ViewCounts);
        Assert.Equal(new byte[] { 2, 2, 2 }, (await scans.LeagueScanPhotoAsync(me, target.Id, 1, 1))!.Value.Data);
        Assert.Equal(new byte[] { 3 }, (await scans.LeagueScanPhotoAsync(me, target.Id, 1, 2))!.Value.Data);
        Assert.Equal(2, Assert.Single(await scans.PendingForExternalAsync()).ViewCount);
        Assert.NotNull(await scans.PhotoForExternalAsync(target.Id, 1, default, 2));
        Assert.Null(await scans.LeagueScanStateAsync(me, other.Id));                     // die andere ist zu
        Assert.False(await Db.ScoresheetScanViews.AnyAsync(v => v.ScoresheetScanId == other.Id));

        // 0.756.0: übernommen (mit Vereinspartie) bleiben die weiteren Fotos im Archiv — „Korrigieren" zeigt sie wieder.
        var game = new LeagueClubGame { ClubId = club.Id, White = "A", Black = "B", Pgn = "1. Nf3 *", MovesHash = "mergetest", Result = "*" };
        Db.LeagueClubGames.Add(game);
        await Db.SaveChangesAsync();
        Assert.True(await scans.CloseLeagueScanAsync(me, target.Id, "1. Nf3 *", game.Id));
        Db.ChangeTracker.Clear();
        Assert.False(await Db.ScoresheetScanViews.AnyAsync());
        Assert.Equal(new[] { 2 }, (await scans.ClubEditStateAsync(game.Id))!.ViewCounts);
        Assert.Equal(new byte[] { 3 }, (await scans.ClubPhotoAsync(game.Id, 1, default, 2))!.Value.Data);
        Assert.Equal(1, (await scans.ClubPhotoAsync(game.Id, 1))!.Value.PageCount);
    }

    [MySqlFact]
    public async Task Partieformular_ListeTraegtScanId_UndLoeschenLaedtDasFotoNicht()
    {
        var userId = await SeedUserAsync("sheet");
        var games = Get<SavedGameService>();
        var game = await games.CreateGeneratedAsync(userId, SavedGameService.ScoresheetSource, new[] { "e4", "e5" }, null,
            new RookHub.Api.DTOs.Scoresheet.GameHeaderInput("Simultan", null, "2026-06-05", "1", "A", "B", "0-1"));
        Db.ScoresheetScans.Add(new ScoresheetScan
        {
            UserId = userId, SavedGameId = game.Id, Photo = new byte[] { 1, 2, 3 }, Status = ScoresheetScanStatus.Done,
            ResolutionJson = "{\"plies\":[]}",
        });
        await Db.SaveChangesAsync();
        Db.ChangeTracker.Clear();

        var list = await games.ListAsync(userId);
        var scanId = Assert.Single(list).ScanId;
        Assert.NotNull(scanId);
        var scans = Get<ScoresheetScanService>();
        Assert.Single(await scans.ListAsync(userId));
        Assert.Equal("done", (await scans.GetAsync(userId, scanId!.Value))!.Status);
        Assert.Equal(3, (await scans.PhotoForGameAsync(userId, game.Id))!.Value.Data.Length);

        // Seit 0.568.1 bleibt die Einlesung als Zeile fürs Tageskontingent stehen (DetachWithoutLoading) — ohne
        // Partie, Foto und Modell-Antwort. Vorher ging sie ganz, und löschen + neu hochladen umging die Tageszahl.
        Assert.True(await games.DeleteAsync(userId, game.Id));
        Db.ChangeTracker.Clear();
        var kept = Assert.Single(await Db.ScoresheetScans.ToListAsync());
        Assert.Null(kept.SavedGameId);
        Assert.Empty(kept.Photo);
        Assert.Null(kept.ResolutionJson);
        Assert.Null(kept.TranscriptionJson);
        Assert.False(await Db.SavedGames.AnyAsync(g => g.Id == game.Id));
    }

    /// <summary>
    /// Der Publikumsfilter des Turnierverzeichnisses rechnet BITWEISE: die Alters-/Nachwuchsklassen
    /// liegen als Bitfeld in einer Spalte, und ein Turnier passt, wenn sich Gesuchtes und
    /// Gefuehrtes ueberschneiden. Genau die Sorte Ausdruck, die EF InMemory im Speicher ausrechnet
    /// und deren Uebersetzung erst gegen echtes MariaDB auffaellt — dasselbe gilt fuer die
    /// Gegenprobe „gar keine Jugendklasse" des Schalters „nur Erwachsene".
    /// </summary>
    [MySqlFact]
    public async Task Turnierverzeichnis_UebersetztDenBitweisenPublikumsfilter()
    {
        var query = Get<TournamentDirectoryQueryService>();
        Db.TournamentDirectoryEntries.AddRange(
            new TournamentDirectoryEntry
            {
                PublicId = "it-audience-1", ChessResultsId = "it-audience-1", Name = "Landesmeisterschaft U10 U12",
                Federation = "AUT", StartDate = new DateOnly(2026, 10, 10),
                EndDate = new DateOnly(2026, 10, 12),
                AgeGroups = TournamentAgeGroups.U10 | TournamentAgeGroups.U12,
                Gender = TournamentGender.Female, Kind = TournamentKind.Individual,
            },
            new TournamentDirectoryEntry
            {
                PublicId = "it-audience-2", ChessResultsId = "it-audience-2", Name = "Open Braunau",
                Federation = "AUT", StartDate = new DateOnly(2026, 10, 10),
                EndDate = new DateOnly(2026, 10, 12),
                Kind = TournamentKind.Team, IsLeague = true,
            });
        await Db.SaveChangesAsync();
        Db.ChangeTracker.Clear();

        var overlap = await query.SearchAsync(new DirectorySearchQuery
        {
            Federation = "AUT", AgeGroups = TournamentAgeGroups.U12,
            Genders = [TournamentGender.Female], Kinds = [TournamentKind.Individual],
        });
        Assert.Equal("it-audience-1", Assert.Single(overlap.Items).Entry.ChessResultsId);

        var adults = await query.SearchAsync(new DirectorySearchQuery
        {
            Federation = "AUT", AdultsOnly = true,
        });
        Assert.Equal("it-audience-2", Assert.Single(adults.Items).Entry.ChessResultsId);

        var withoutLeagues = await query.SearchAsync(new DirectorySearchQuery
        {
            Federation = "AUT", HideLeagues = true,
        });
        Assert.Equal("it-audience-1", Assert.Single(withoutLeagues.Items).Entry.ChessResultsId);
    }

    /// <summary>
    /// Deckel der Punktepartie (Codereview A6-015): beim Überlauf weichen zuerst beendete, dann die ältesten
    /// laufenden Durchläufe — sortiert über ein CASE im ORDER BY, mit LIMIT und Include der Züge. Vorher
    /// räumte der Deckel nur beendete, und wer nie zu Ende riet, legte unbegrenzt Zeilen an.
    /// </summary>
    [MySqlFact]
    public async Task Punktepartie_DeckelRaeumtBeendeteVorLaufenden()
    {
        const string Anon = "11111111-2222-3333-4444-555555555555";
        var userId = await SeedUserAsync("guess");
        var analysis = new GameAnalysis
        {
            UserId = userId, Pgn = "1. e4 *", StartFen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
            PlyCount = 1, Status = GameAnalysisStatus.Done,
        };
        Db.GameAnalyses.Add(analysis);
        await Db.SaveChangesAsync();
        var t0 = DateTime.UtcNow.AddDays(-100);
        var finished = new GuessSession
        {
            UserId = userId, GameAnalysisId = analysis.Id, StartedAt = t0.AddDays(10), Status = GuessSessionStatus.Done,
            Moves = { new GuessMove { Ply = 0, PlayedUci = "e2e4" } },
        };
        var oldestRunning = new GuessSession { UserId = userId, GameAnalysisId = analysis.Id, StartedAt = t0 };
        Db.GuessSessions.AddRange(finished, oldestRunning);
        for (var i = 2; i < GuessSessionService.MaxSessionsPerOwner; i++)
            Db.GuessSessions.Add(new GuessSession { UserId = userId, GameAnalysisId = analysis.Id, StartedAt = t0.AddDays(10 + i) });
        Db.GuessSessions.Add(new GuessSession { AnonymousSessionId = Anon, GameAnalysisId = analysis.Id, StartedAt = DateTime.UtcNow });
        await Db.SaveChangesAsync();
        Db.ChangeTracker.Clear();
        var svc = Get<GuessSessionService>();

        // 51 Durchläufe: der beendete weicht, obwohl der älteste laufende älter ist.
        Assert.Equal(1, await svc.ClaimAnonymousAsync(userId, Anon));
        Db.ChangeTracker.Clear();
        Assert.Equal(GuessSessionService.MaxSessionsPerOwner, await Db.GuessSessions.CountAsync(s => s.UserId == userId));
        Assert.False(await Db.GuessSessions.AnyAsync(s => s.Id == finished.Id));
        Assert.False(await Db.GuessMoves.AnyAsync());

        // Nur noch laufende: jetzt weicht der älteste laufende.
        Db.GuessSessions.Add(new GuessSession { AnonymousSessionId = Anon, GameAnalysisId = analysis.Id, StartedAt = DateTime.UtcNow });
        await Db.SaveChangesAsync();
        Db.ChangeTracker.Clear();
        Assert.Equal(1, await svc.ClaimAnonymousAsync(userId, Anon));
        Db.ChangeTracker.Clear();
        Assert.Equal(GuessSessionService.MaxSessionsPerOwner, await Db.GuessSessions.CountAsync(s => s.UserId == userId));
        Assert.False(await Db.GuessSessions.AnyAsync(s => s.Id == oldestRunning.Id));
    }

    [MySqlFact]
    public async Task Partienliste_UebersetztUndZaehltDieZuegeNach()
    {
        var userId = await SeedUserAsync("games");
        var svc = Get<SavedGameService>();
        await svc.SaveAsync(userId, new RookHub.Api.DTOs.Games.SaveGameInputDto
        {
            Source = "lichess", Moves = new() { "e4", "c5", "Nf3" }, ExternalId = "it-1",
        });
        // Altbestand nachstellen: Zaehler fehlt, das PGN muss dafuer geholt werden.
        var row = await Db.SavedGames.FirstAsync();
        row.MoveCount = null;
        await Db.SaveChangesAsync();
        Db.ChangeTracker.Clear();

        var list = await svc.ListAsync(userId);

        Assert.Equal(3, Assert.Single(list).MoveCount);
        Db.ChangeTracker.Clear();
        Assert.Equal(3, (await Db.SavedGames.FirstAsync()).MoveCount);   // nachgetragen
    }

    /// <summary>
    /// Die Bewertungskurve der gespeicherten Partie vergleicht PGN-Texte (LONGTEXT) — beim
    /// Wiederverwenden als Parameter, beim Rueckfall auf die eigene Analyse als UNTERABFRAGE
    /// (<c>a.Pgn IN (SELECT Pgn FROM SavedGames …)</c>), damit das PGN bei jedem Nachfragen der Seite
    /// nicht zur API und zurueck wandert. Beides muss MariaDB uebersetzen koennen.
    /// </summary>
    [MySqlFact]
    public async Task GespeichertePartie_WiederverwendungUndKurve_UebersetzenDenPgnVergleich()
    {
        var userId = await SeedUserAsync("evals");
        var svc = Get<SavedGameService>();
        var game = await svc.SaveAsync(userId, new RookHub.Api.DTOs.Games.SaveGameInputDto
        {
            Source = "lichess", Moves = new() { "e4", "c5" }, White = "a", Black = "b", ExternalId = "it-evals",
        });
        var analysis = new GameAnalysis
        {
            UserId = userId, Pgn = game.Pgn, StartFen = "startpos", PlyCount = 2,
            Status = GameAnalysisStatus.Running, Origin = GameAnalysisOrigin.Guess,
        };
        analysis.Positions.Add(new GameAnalysisPosition
        {
            Ply = 0, Fen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
            GameMoveUci = "e2e4", GameMoveSan = "e4", CandidatesJson = """[{"uci":"e2e4","cp":30}]""",
        });
        Db.GameAnalyses.Add(analysis);
        await Db.SaveChangesAsync();
        Db.ChangeTracker.Clear();

        // Rueckfall (Unterabfrage): nicht verknuepft, aber eigene Analyse mit gleichem PGN.
        var evals = await svc.GetSharedEvalsAsync(game.ShareToken, userId);
        Assert.Equal(analysis.Id, evals!.AnalysisId);
        Assert.Equal(30, Assert.Single(evals.Plies).Cp);

        // Wiederverwenden (Parameter-Vergleich) — ohne Engine, weil nichts neu eingereiht wird.
        var result = await svc.AnalyzeAsync(userId, game.Id);
        Assert.True(result!.Reused);
        Assert.Equal(analysis.Id, result.Analysis!.Id);
    }

    [MySqlFact]
    public async Task Kursstatistik_UebersetztInklusiveKapitelNormalisierung()
    {
        var userId = await SeedUserAsync("kurs");
        var book = new Book { FileName = "it-course.pgn", DisplayName = "IT", OwnerUserId = userId, Source = new BookSource() };
        Db.Books.Add(book);
        await Db.SaveChangesAsync();
        // Leer / nur Leerzeichen / NULL muessen als EIN Kapitel zaehlen — die Normalisierung
        // steckt im SQL-Ausdruck (CASE WHEN ... TRIM(...)), nicht mehr im Speicher.
        foreach (var ch in new string?[] { "", "   ", null })
            Db.BookPuzzles.Add(new BookPuzzle
            {
                BookId = book.Id, BookFileName = book.FileName, Chapter = ch,
                LineId = Guid.NewGuid().ToString("N"), Fen = "8/8/8/8/8/8/8/K6k w - - 0 1", Moves = "a1",
            });
        await Db.SaveChangesAsync();

        var next = await Get<CourseService>().GetNextAsync(userId, book.Id, "sequential", null, null, isAdmin: true);

        Assert.Equal(3, next.Book!.Total);
        Assert.Null(next.Chapter);        // ein Kapitel -> kein eigener Kapitel-Block
    }

    /// <summary>UI-Sweep 2026-10-11 (r2-rp-ratingbands): „Nach Rating" zeigte je Versuch eine eigene Säule mit
    /// doppelten Beschriftungen — `Rating / 200` teilte MariaDB DEZIMAL (669/200 = 3,345), die Gruppierung lief
    /// also je Rating. InMemory rechnet int-Division und sah das nie. Hier echtes SQL: 669 und 799 gehören in
    /// EIN Band 600–799, 800 und 999 in 800–999 — für Standard-Puzzles und Kurs-Linien.</summary>
    [MySqlFact]
    public async Task Statistik_RatingBaender_FassenJe200Zusammen()
    {
        var userId = await SeedUserAsync("baender");
        var ratings = new[] { 669, 799, 800, 999, 1450 };
        var puzzles = ratings.Select((r, i) => new Puzzle
        {
            LichessId = $"rb{i}", Fen = "8/8/8/8/8/8/8/K6k w - - 0 1", Moves = "a1b1", Rating = r, Themes = "",
        }).ToList();
        Db.Puzzles.AddRange(puzzles);
        var book = new Book { FileName = "it-baender.pgn", DisplayName = "IT", OwnerUserId = userId, Source = new BookSource() };
        Db.Books.Add(book);
        await Db.SaveChangesAsync();
        var lines = ratings.Select(r => new BookPuzzle
        {
            BookId = book.Id, BookFileName = book.FileName, BookRating = r,
            LineId = Guid.NewGuid().ToString("N"), Fen = "8/8/8/8/8/8/8/K6k w - - 0 1", Moves = "a1",
        }).ToList();
        Db.BookPuzzles.AddRange(lines);
        await Db.SaveChangesAsync();
        for (var i = 0; i < ratings.Length; i++)
        {
            Db.PuzzleAttempts.Add(new PuzzleAttempt { UserId = userId, PuzzleId = puzzles[i].Id, Solved = i % 2 == 0 });
            Db.CourseAttempts.Add(new CourseAttempt { UserId = userId, BookId = book.Id, BookPuzzleId = lines[i].Id, Solved = i % 2 == 0 });
        }
        await Db.SaveChangesAsync();
        Db.ChangeTracker.Clear();

        foreach (var bands in new[]
                 {
                     (await Get<PuzzleStatsService>().GetBreakdownAsync(userId)).RatingBands,
                     (await Get<CourseStatsService>().GetBreakdownAsync(userId)).RatingBands,
                 })
        {
            Assert.Equal(new[] { 600, 800, 1400 }, bands.Select(b => b.From));
            Assert.Equal(new[] { 2, 2, 1 }, bands.Select(b => b.Attempts));
            Assert.Equal(new[] { 1, 1, 1 }, bands.Select(b => b.Solved));
        }
    }

    [MySqlFact]
    public async Task ChessableAbgleich_UebersetztDenKennungsZwischenspeicher()
    {
        var userId = await SeedUserAsync("chessable");
        var svc = Get<ChessableImportService>();
        await svc.AppendLiveAsync(userId, "990001",
            "[Event \"C\"]\n[ChessableOid \"4711\"]\n[White \"A\"]\n[Result \"*\"]\n\n1. e4 e5 *\n",
            "IT-Kurs", "repertoire");

        var (oids, _, hasRep) = await svc.GetImportedOidsAsync(userId, "990001");

        Assert.True(hasRep);
        Assert.Contains("4711", oids);
        Db.ChangeTracker.Clear();
        var file = await Db.RepertoireFiles.FirstAsync();
        Assert.Equal("4711", file.ChessableOidsCache);
        Assert.Equal(file.PgnContent.Length, file.ChessableOidsPgnLength);
    }

    [MySqlFact]
    public async Task ThemenFilter_MaskiertSqlWildcards()
    {
        // Ersetzt den frueheren InMemory-„Test" `GetRandom_ThemeWithSqlWildcard_DoesNotMatch`, der
        // auf `Assert.True(true)` endete: ohne `EF.Functions.Like`-Uebersetzung kann er die
        // Maskierung nicht pruefen und konnte per Konstruktion nicht rot werden. Hier laeuft echtes
        // SQL — ein entferntes `OpeningLines.EscapeLike` faellt sofort auf, weil `_` dann als
        // Ein-Zeichen-Joker jedes „mateIn2" trifft.
        var userId = await SeedUserAsync("wildcard");
        Db.Puzzles.Add(new Puzzle
        {
            LichessId = "wc1", Fen = "8/8/8/8/8/8/8/K6k w - - 0 1", Moves = "a1b1",
            Rating = 1500, Themes = "mateIn2",
        });
        await Db.SaveChangesAsync();
        var svc = Get<PuzzleService>();

        // Gegenprobe zuerst: das WÖRTLICHE Thema muss gefunden werden (sonst prüft der Test nichts).
        Assert.NotNull(await svc.GetRandomAsync(userId, null, null, themes: "mateIn2", excludeSolved: false));

        // `_` ist in LIKE ein Ein-Zeichen-Joker; maskiert darf „mate_n2" NICHT auf „mateIn2" passen.
        Assert.Null(await svc.GetRandomAsync(userId, null, null, themes: "mate_n2", excludeSolved: false));
        // `%` ebenso (Mehrzeichen-Joker).
        Assert.Null(await svc.GetRandomAsync(userId, null, null, themes: "mate%2", excludeSolved: false));
        // Und über den ODER-Pfad (themesAny), der dieselbe Maskierung benutzt.
        Assert.Null(await svc.GetRandomAsync(userId, null, null, themes: null, excludeSolved: false,
            themesAny: "mate_n2"));

        // Backslash und das Escape-Zeichen „!" sind gewoehnliche Zeichen (TODO K22): beide werden woertlich gefunden, und
        // ein Backslash am Ende hebt das schliessende `%` nicht auf.
        Db.Puzzles.Add(new Puzzle
        {
            LichessId = "wc2", Fen = "8/8/8/8/8/8/8/K6k w - - 0 1", Moves = "a1b1",
            Rating = 1500, Themes = "a\\b wow!x",
        });
        await Db.SaveChangesAsync();
        foreach (var term in new[] { "a\\b", "a\\", "wow!x", "wow!" })
            Assert.NotNull(await svc.GetRandomAsync(userId, null, null, themes: term, excludeSolved: false));
        foreach (var name in new[] { "a\\b", "wow!x" })
            Assert.NotNull(await svc.GetRandomAsync(userId, null, null, themes: null, excludeSolved: false, themesAny: name));
        Assert.Null(await svc.GetRandomAsync(userId, null, null, themes: "mateIn2\\", excludeSolved: false));
    }

    [MySqlFact]
    public async Task Turnierverzeichnis_UmkreisUndFilterUebersetzen()
    {
        // Die Umkreissuche laeuft bewusst zweistufig: Bounding-Box in SQL, exakte Distanz danach
        // in C#. Hier zaehlt der SQL-Teil — Datumsueberlappung mit COALESCE, das vorberechnete
        // Wochenend-Flag (DateOnly.DayOfWeek uebersetzt der Provider NICHT) und die Lat/Lon-Box.
        Db.TournamentDirectoryEntries.AddRange(
            new TournamentDirectoryEntry
            {
                PublicId = "1", ChessResultsId = "1", Name = "Nah am Mittelpunkt", Federation = "AUT",
                StartDate = new DateOnly(2026, 10, 10), EndDate = new DateOnly(2026, 10, 12),
                StartsOnWeekend = true, Lat = 47.80, Lon = 13.04, Speed = TournamentSpeed.Standard,
                PlayerCount = 30, LocationText = "Salzburg", GeoSource = GeoSource.City,
            },
            new TournamentDirectoryEntry
            {
                PublicId = "2", ChessResultsId = "2", Name = "Weit weg", Federation = "AUT",
                StartDate = new DateOnly(2026, 10, 10), EndDate = new DateOnly(2026, 10, 12),
                StartsOnWeekend = true, Lat = 48.21, Lon = 16.37, Speed = TournamentSpeed.Standard,
                PlayerCount = 30, LocationText = "Wien", GeoSource = GeoSource.City,
            },
            new TournamentDirectoryEntry
            {
                PublicId = "3", ChessResultsId = "3", Name = "Langlaeufer ragt herein", Federation = "AUT",
                StartDate = new DateOnly(2026, 8, 1), EndDate = new DateOnly(2026, 11, 30),
                StartsOnWeekend = false, Lat = 47.81, Lon = 13.05, Speed = TournamentSpeed.Standard,
                PlayerCount = 30, LocationText = "Salzburg Umgebung", GeoSource = GeoSource.City,
            });
        await Db.SaveChangesAsync();

        var svc = Get<TournamentDirectoryQueryService>();

        var radius = await svc.SearchAsync(new DirectorySearchQuery
        {
            From = new DateOnly(2026, 10, 1), To = new DateOnly(2026, 10, 31),
            Lat = 47.80, Lon = 13.04, RadiusKm = 50,
            Federation = "AUT", Speed = TournamentSpeed.Standard, Text = "Salzburg", MinPlayers = 10,
        });
        Assert.Equal(2, radius.Total);   // "1" und der hereinragende Langlaeufer "3"

        var weekend = await svc.SearchAsync(new DirectorySearchQuery { WeekendOnly = true });
        Assert.Equal(2, weekend.Total);

        var pins = await svc.MapPinsAsync(new DirectorySearchQuery(), 47.0, 48.0, 12.0, 14.0);
        Assert.Equal(2, pins.Items.Count);
        Assert.False(pins.Truncated);

        Assert.NotNull((await svc.GetAsync("1"))?.Entry);
    }

    [MySqlFact]
    public async Task Ortsvorschlaege_UebersetzenPraefixUndSortierung()
    {
        Db.GeoPlaces.AddRange(
            new GeoPlace { Country = "AT", PostalCode = "5400", Name = "Hallein", NameNormalized = "hallein", Lat = 47.68, Lon = 13.1, Kind = GeoPlaceKind.PostalCode },
            new GeoPlace { Country = "AT", Name = "Wien", NameNormalized = "wien", Lat = 48.21, Lon = 16.37, Kind = GeoPlaceKind.City, Population = 1_900_000 },
            new GeoPlace { Country = "AT", Name = "Wiener Neudorf", NameNormalized = "wiener neudorf", Lat = 48.08, Lon = 16.32, Kind = GeoPlaceKind.City, Population = 9_000 });
        await Db.SaveChangesAsync();

        var svc = Get<TournamentDirectoryQueryService>();

        Assert.Equal("Hallein", Assert.Single(await svc.SuggestPlacesAsync("54")).Name);

        // Die Sortierung enthaelt einen booleschen Ausdruck (exakter Treffer zuerst) — genau die
        // Sorte Klausel, die InMemory klaglos schluckt und ein Provider ablehnen kann.
        var byName = await svc.SuggestPlacesAsync("Wien");
        Assert.Equal("Wien", byName[0].Name);
    }


    [MySqlFact]
    public async Task Turnierverzeichnis_GruppierungUebersetzt()
    {
        // GroupBy mit COALESCE auf einen berechneten Schluessel plus Min/Count je Gruppe — genau
        // die Sorte Abfrage, die EF InMemory klaglos im Speicher rechnet und ein Provider ablehnen
        // kann. Zusaetzlich der Altbestand ohne Schluessel: NULL == NULL darf die Zeilen nicht in
        // einen Topf werfen.
        TournamentDirectoryEntry Entry(string name, string id, string? key) => new()
        {
            PublicId = id, ChessResultsId = id, Name = name, BaseName = TournamentNameGrouping.BaseName(name),
            Federation = "AUT", StartDate = new DateOnly(2026, 10, 10), EndDate = new DateOnly(2026, 10, 10),
            LocationText = "Ranshofen", PlayerCount = 10, GeoSource = GeoSource.None, GroupKey = key,
        };

        var a = Entry("Open Braunau 2026 A", "111", null);
        var b = Entry("Open Braunau 2026 B", "112", null);
        a.GroupKey = TournamentDirectoryService.ComputeGroupKey(a);
        b.GroupKey = TournamentDirectoryService.ComputeGroupKey(b);
        Db.TournamentDirectoryEntries.AddRange(a, b,
            Entry("Altbestand eins", "201", null),
            Entry("Altbestand zwei", "202", null));
        await Db.SaveChangesAsync();

        var svc = Get<TournamentDirectoryQueryService>();
        var result = await svc.SearchAsync(new DirectorySearchQuery());

        // Die zwei Gruppen von Braunau = ein Eintrag, die beiden schluessellosen je einer.
        Assert.Equal(3, result.Total);
        var braunau = result.Items.Single(i => i.Members.Count == 2);
        Assert.Equal("Open Braunau 2026", braunau.Entry.BaseName);
        Assert.Equal(["111", "112"], braunau.Members.Select(m => m.ChessResultsId));
    }

    /// <summary>
    /// UI-Sweep 2026-10-11 (r2-t-dup-cards): der Abgleich der Gruppenschluessel (beim Start und
    /// als letzter Schritt des Nachtlaufs) liest eine Projektion in einen Record und laedt die
    /// abweichenden Zeilen ueber <c>Contains</c> nach — beides muss MariaDB uebersetzen. Und die
    /// zwei Gruppen mit verschieden geschriebenem Ortstext muessen danach EINE Karte sein.
    /// </summary>
    [MySqlFact]
    public async Task Turnierverzeichnis_GruppenschluesselAbgleich_UebersetztUndFasstZusammen()
    {
        TournamentDirectoryEntry Entry(string id, string name, string location) => new()
        {
            PublicId = id, ChessResultsId = id, Name = name, Federation = "CZE",
            StartDate = new DateOnly(2026, 10, 10), EndDate = new DateOnly(2026, 10, 10),
            LocationText = location, PlayerCount = 10,
            Lat = 50.9115, Lon = 14.6182, GeoSource = GeoSource.City, GeoPlaceName = "Varnsdorf",
            GroupKey = "alt-" + id, // Stand vor dem Deploy: Schluessel aus dem Rohtext
        };
        Db.TournamentDirectoryEntries.AddRange(
            Entry("it-dup-a", "O přeborníka Šluknovského výběžku, skupina A", "Otáhalova 1260 Varnsdorf"),
            Entry("it-dup-c", "O přeborníka Šluknovského výběžku, skupina C", "Varnsdorf Otáhalova 1260"));
        await Db.SaveChangesAsync();

        Assert.Equal(2, await TournamentGroupingBackfillService.RegroupAsync(Db));
        Assert.Equal(0, await TournamentGroupingBackfillService.RegroupAsync(Db));

        var result = await Get<TournamentDirectoryQueryService>().SearchAsync(new DirectorySearchQuery());
        var card = Assert.Single(result.Items);
        Assert.Equal(2, card.Members.Count);
    }


    /// <summary>
    /// UX-039: Die Liste stellt im Zeitraum Beginnendes vor schon Laufendes (CASE im ORDER BY ueber
    /// der Gruppierung) und blendet unplausible Laufzeiten aus (DATE_ADD + EXISTS ueber die
    /// Spieltermine). InMemory rechnet beides in C# — ob MariaDB es uebersetzt und die Seiten
    /// dabei richtig zaehlt, zeigt nur dieser Test. Die Karte nutzt denselben Filter.
    /// </summary>
    [MySqlFact]
    public async Task Turnierverzeichnis_KommendeVorLaufenden_UnplausibleAusgeblendet()
    {
        var liga = new TournamentDirectoryEntry
        {
            PublicId = "it-ux039-liga", ChessResultsId = "it-ux039-liga", Name = "Landesliga", Federation = "AUT",
            StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2027, 10, 15), Lat = 47.8, Lon = 13.04,
            RoundDates = [new TournamentDirectoryRound { Number = 1, Date = new DateOnly(2026, 10, 18) }],
        };
        Db.TournamentDirectoryEntries.AddRange(
            liga,
            new TournamentDirectoryEntry
            {
                PublicId = "it-ux039-open", ChessResultsId = "it-ux039-open", Name = "Open", Federation = "AUT",
                StartDate = new DateOnly(2026, 10, 17), EndDate = new DateOnly(2026, 10, 18), Lat = 47.8, Lon = 13.04,
            },
            new TournamentDirectoryEntry
            {
                PublicId = "it-ux039-ewig", ChessResultsId = "it-ux039-ewig", Name = "Ewig", Federation = "AUT",
                StartDate = new DateOnly(2007, 12, 26), EndDate = new DateOnly(2026, 12, 10), Lat = 47.8, Lon = 13.04,
            },
            new TournamentDirectoryEntry
            {
                PublicId = "it-ux039-lang", ChessResultsId = "it-ux039-lang", Name = "Lang ohne Termine", Federation = "AUT",
                StartDate = new DateOnly(2026, 9, 1), EndDate = new DateOnly(2027, 10, 15), Lat = 47.8, Lon = 13.04,
            });
        await Db.SaveChangesAsync();
        Db.ChangeTracker.Clear();

        var svc = Get<TournamentDirectoryQueryService>();
        var window = new DirectorySearchQuery
        {
            Federation = "AUT", From = new DateOnly(2026, 10, 1), To = new DateOnly(2026, 12, 31), PageSize = 1,
        };

        var first = await svc.SearchAsync(window);
        Assert.Equal(2, first.Total);
        Assert.Equal("it-ux039-open", Assert.Single(first.Items).Entry.PublicId);
        var second = await svc.SearchAsync(window with { Page = 2 });
        var ongoing = Assert.Single(second.Items);
        Assert.Equal("it-ux039-liga", ongoing.Entry.PublicId);
        Assert.True(ongoing.Ongoing);

        var all = await svc.SearchAsync(window with { PageSize = 50, IncludeImplausible = true });
        Assert.Equal(["it-ux039-ewig", "it-ux039-lang"],
            all.Items.Where(i => i.Implausible).Select(i => i.Entry.PublicId).Order());

        var pins = await svc.MapPinsAsync(window, 47.0, 48.0, 12.0, 14.0);
        Assert.Equal(["it-ux039-liga", "it-ux039-open"], pins.Items.Select(i => i.Entry.PublicId).Order());
    }

    /// <summary>
    /// Mehrere Foederationen/Bedenkzeiten aus einem Suchprofil landen als `Contains` einer Liste
    /// im Where. InMemory wertet das in C# aus und winkt es durch — hier muss MySQL es wirklich
    /// uebersetzen (IN-Liste; die Bedenkzeit ist ein Enum und geht als Zahl raus).
    /// </summary>
    [MySqlFact]
    public async Task Search_WithSeveralFederationsAndSpeeds_TranslatesToSql()
    {
        Db.TournamentDirectoryEntries.AddRange(
            new TournamentDirectoryEntry
            {
                PublicId = "a", ChessResultsId = "a", Name = "AUT Standard", Federation = "AUT",
                Speed = TournamentSpeed.Standard, StartDate = new DateOnly(2026, 10, 10),
                EndDate = new DateOnly(2026, 10, 12),
            },
            new TournamentDirectoryEntry
            {
                PublicId = "b", ChessResultsId = "b", Name = "GER Rapid", Federation = "GER",
                Speed = TournamentSpeed.Rapid, StartDate = new DateOnly(2026, 10, 10),
                EndDate = new DateOnly(2026, 10, 12),
            },
            new TournamentDirectoryEntry
            {
                PublicId = "c", ChessResultsId = "c", Name = "ITA Blitz", Federation = "ITA",
                Speed = TournamentSpeed.Blitz, StartDate = new DateOnly(2026, 10, 10),
                EndDate = new DateOnly(2026, 10, 12),
            });
        await Db.SaveChangesAsync();

        var svc = Get<TournamentDirectoryQueryService>();
        var result = await svc.SearchAsync(new DirectorySearchQuery
        {
            Federations = ["AUT", "GER"],
            Speeds = [TournamentSpeed.Standard, TournamentSpeed.Rapid],
        });

        Assert.Equal(["a", "b"], result.Items.Select(i => i.Entry.ChessResultsId).Order());
    }

    /// <summary>
    /// Die Umkreissuche muss ein Turnier auch ueber seinen ZWEITEN Spielort finden. Die Bedingung
    /// dafuer ist eine Unterabfrage (`e.Venues.Any(...)`) — InMemory wertet die in C# aus und
    /// winkt sie durch; hier muss MySQL sie wirklich uebersetzen.
    /// </summary>
    [MySqlFact]
    public async Task Search_FindsTournamentByItsSecondVenue()
    {
        var liga = new TournamentDirectoryEntry
        {
            PublicId = "liga", ChessResultsId = "liga", Name = "Frauenbundesliga", Federation = "AUT",
            StartDate = new DateOnly(2026, 11, 27), EndDate = new DateOnly(2027, 3, 14),
            // Hauptort Mayrhofen (Tirol) …
            Lat = 47.17, Lon = 11.87, GeoSource = GeoSource.City, GeoPlaceName = "Mayrhofen",
            Venues =
            [
                new TournamentDirectoryVenue { Ordinal = 0, Name = "Mayrhofen", Lat = 47.17, Lon = 11.87, GeoSource = GeoSource.City },
                // … zweiter Ort St. Veit an der Glan (Kaernten), 250 km entfernt.
                new TournamentDirectoryVenue { Ordinal = 1, Name = "St. Veit an der Glan", Lat = 46.77, Lon = 14.36, GeoSource = GeoSource.PostalCode },
            ],
        };
        Db.TournamentDirectoryEntries.Add(liga);
        await Db.SaveChangesAsync();

        var svc = Get<TournamentDirectoryQueryService>();

        // Umkreis um Klagenfurt: nur der ZWEITE Spielort liegt darin.
        var nearKlagenfurt = await svc.SearchAsync(new DirectorySearchQuery
        {
            Lat = 46.62, Lon = 14.31, RadiusKm = 40,
        });
        var found = Assert.Single(nearKlagenfurt.Items);
        Assert.Equal("liga", found.Entry.ChessResultsId);
        // Die Entfernung ist die zum NAECHSTEN Spielort, nicht die zum Hauptort.
        Assert.NotNull(found.DistanceKm);
        Assert.True(found.DistanceKm < 40, $"Entfernung {found.DistanceKm} km sollte die zum zweiten Ort sein");

        // Und ein Umkreis, in dem KEINER der beiden liegt, findet es nicht.
        var nearVienna = await svc.SearchAsync(new DirectorySearchQuery
        {
            Lat = 48.21, Lon = 16.37, RadiusKm = 30,
        });
        Assert.Empty(nearVienna.Items);
    }

    /// <summary>
    /// Meisterpartien-Analyse (2026-09-28): der Takt sucht die naechste Bibliothekspartie OHNE Analyse (NOT EXISTS ueber
    /// GameAnalyses, IN-Liste der unspielbaren), zaehlt die offenen Stellungen der laufenden Stapel-Analysen (Summe
    /// korrelierter Zaehlungen), und die Auftragsliste blendet deren Auftraege ueber eine korrelierte Unterabfrage aus.
    /// InMemory wertet das alles im Speicher aus — ob MariaDB es uebersetzt, zeigt nur dieser Test.
    /// </summary>
    [MySqlFact]
    public async Task Meisterpartien_TaktUndAuftragsliste_uebersetzenSichNachMariaDb()
    {
        var owner = await SeedUserAsync("haus");
        (await Db.AppUsers.FindAsync(owner))!.IsAdmin = true;
        var cred = new LichessEngineCredential { UserId = owner, EncryptedToken = "", ShareAsHouseEngine = true };
        cred.SetBackgroundEngines(["rhe_a", "rhe_b"]);
        Db.LichessEngineCredentials.Add(cred);
        Db.LibraryGames.Add(new LibraryGame { SourceFile = "t.pgn", MovesHash = "mh1", CommentedPlies = 2,
            Pgn = "[White \"A\"]\n[Black \"B\"]\n[Result \"*\"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 *" });
        await Db.SaveChangesAsync();

        var config = new ConfigurationBuilder().Build();
        var scheduler = new MasterAnalysisScheduler(null!, new QuietHours(""), config, NullLogger<MasterAnalysisScheduler>.Instance, await LeagueQueueAsync());
        var id = await scheduler.TickOnceAsync(Db, Get<GameAnalysisService>(), default);
        Assert.NotNull(id);
        Assert.Null(await scheduler.TickOnceAsync(Db, Get<GameAnalysisService>(), default));   // 6 offen ≥ 2 Engines

        // Ob der Takt selbst einreiht, haengt an der Uhrzeit (Sperrzeit der Spark gilt auch hier). Hat er nichts
        // eingereiht, einen Auftrag von Hand an eine Stellung haengen — die Unterabfrage der Auftragsliste soll auf
        // jeden Fall etwas filtern. Nie an eine schon verknuepfte Stellung: deren Auftrag verloere sonst den Bezug.
        if (!await Db.GameAnalysisPositions.AnyAsync(p => p.GameAnalysisId == id && p.AnalysisJobId != null))
        {
            var position = await Db.GameAnalysisPositions.OrderBy(p => p.Ply).FirstAsync(p => p.GameAnalysisId == id);
            var job = new AnalysisJob { UserId = owner, Fen = position.Fen, EngineId = "rhe_a", TargetDepth = 20, MultiPv = 5,
                Background = true, CreatedAt = DateTime.UtcNow, UpdatedAt = DateTime.UtcNow };
            Db.AnalysisJobs.Add(job);
            await Db.SaveChangesAsync();
            position.AnalysisJobId = job.Id;
            await Db.SaveChangesAsync();
        }

        Assert.Empty(await Get<AnalysisJobService>().ListAsync(owner));   // Auftraege der Meisterpartie ausgeblendet
        Assert.NotEmpty(await Db.AnalysisJobs.Where(j => j.UserId == owner).ToListAsync());
    }

    /// <summary>
    /// Liga-Partien (0.665.0): die Warteschlange liest Saison, Meldelisten, offene Begegnungen (StartsWith) und Profile und
    /// fragt je Partie, ob eine Analyse mit demselben Zug-Schlüssel oder eine Club-Analyse derselben Züge (korrelierte
    /// Unterabfrage) schon da ist; der Takt legt sie mit <c>MovesHash</c> an.
    /// </summary>
    [MySqlFact]
    public async Task LigaPartien_WarteschlangeUndTakt_uebersetzenSichNachMariaDb()
    {
        var owner = await SeedUserAsync("haus");
        (await Db.AppUsers.FindAsync(owner))!.IsAdmin = true;
        var cred = new LichessEngineCredential { UserId = owner, EncryptedToken = "", ShareAsHouseEngine = true };
        cred.SetBackgroundEngines(["rhe_a", "rhe_b"]);
        Db.LichessEngineCredentials.Add(cred);
        Db.LeagueTournaments.Add(new LeagueTournament { Tnr = 77, Season = "2026/27", League = "Landesliga", Stage = "Liga" });
        Db.LeagueMatches.Add(new LeagueMatch { Tnr = 77, Round = 2, Home = "Kufstein 1", Away = "Schwaz 1" });
        Db.LeaguePlayers.Add(new LeaguePlayer { Tnr = 77, Team = "Kufstein 1", Name = "Gegner, Kurt", NameKey = "gegner kurt", FideId = "100" });
        var date = DateTime.UtcNow.AddMonths(-1).ToString("yyyy.MM.dd");
        Db.LeaguePlayerProfiles.Add(new LeaguePlayerProfile { FideId = "100", Name = "Gegner, Kurt",
            Pgn = $"[Date \"{date}\"]\n[White \"A\"]\n[Black \"B\"]\n[Result \"*\"]\n\n1. d4 d5 2. c4 e6 *\n\n"
                + $"[Date \"{date}\"]\n[White \"A\"]\n[Black \"B\"]\n[Result \"*\"]\n\n1. e4 e5 2. Nf3 Nc6 *\n" });
        await ClubAsync();
        var club = new LeagueClubGame { ClubId = 1, White = "Schwaz", Black = "Gegner", Year = 2026, Plies = 4,
            MovesHash = RookHub.Api.Services.League.LeagueClubService.HashOf(["d4", "d5", "c4", "e6"]), Pgn = "1. d4 d5 2. c4 e6 *" };
        Db.LeagueClubGames.Add(club);
        await Db.SaveChangesAsync();
        Db.GameAnalyses.Add(new GameAnalysis { UserId = owner, Pgn = club.Pgn, Origin = GameAnalysisOrigin.Club,
            LeagueClubGameId = club.Id, Status = GameAnalysisStatus.Done, PlyCount = 4 });
        await Db.SaveChangesAsync();

        var scheduler = new MasterAnalysisScheduler(null!, new QuietHours(""), new ConfigurationBuilder().Build(),
            NullLogger<MasterAnalysisScheduler>.Instance, await LeagueQueueAsync());
        var id = await scheduler.TickOnceAsync(Db, Get<GameAnalysisService>(), default);
        var analysis = await Db.GameAnalyses.AsNoTracking().SingleAsync(g => g.Id == id);
        Assert.Equal(GameAnalysisOrigin.League, analysis.Origin);
        Assert.Equal(RookHub.Api.Services.League.LeagueClubService.HashOf(["e4", "e5", "Nf3", "Nc6"]), analysis.MovesHash);
        Assert.Empty(await Get<AnalysisJobService>().ListAsync(owner));
    }

    /// <summary>
    /// Vereinspartien (2026-09-28): der Takt nimmt sie VOR den Meisterpartien — NOT EXISTS ueber
    /// <c>GameAnalysis.LeagueClubGameId</c> (neue Spalte), die Zaehlung der offenen Stellungen ueber beide Etiketten —,
    /// und das Loeschen der Vereinspartie raeumt ihre Analyse mit ab.
    /// </summary>
    [MySqlFact]
    public async Task Vereinspartien_TaktUndLoeschen_uebersetzenSichNachMariaDb()
    {
        var owner = await SeedUserAsync("haus");
        (await Db.AppUsers.FindAsync(owner))!.IsAdmin = true;
        var cred = new LichessEngineCredential { UserId = owner, EncryptedToken = "", ShareAsHouseEngine = true };
        cred.SetBackgroundEngines(["rhe_a", "rhe_b"]);
        Db.LichessEngineCredentials.Add(cred);
        Db.LibraryGames.Add(new LibraryGame { SourceFile = "t.pgn", MovesHash = "mh1", CommentedPlies = 2,
            Pgn = "[White \"A\"]\n[Black \"B\"]\n[Result \"*\"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 *" });
        var home = await ClubAsync();
        var club = new LeagueClubGame { ClubId = home.Id, White = "Schwaz", Black = "Hengl, Philip", Year = 2025, Plies = 6, MovesHash = "c1",
            Pgn = "[White \"Schwaz\"]\n[Black \"Hengl, Philip\"]\n[Result \"1-0\"]\n\n1. d4 d5 2. c4 e6 3. Nc3 Nf6 1-0" };
        Db.LeagueClubGames.Add(club);
        await Db.SaveChangesAsync();

        var scheduler = new MasterAnalysisScheduler(null!, new QuietHours(""), new ConfigurationBuilder().Build(),
            NullLogger<MasterAnalysisScheduler>.Instance, await LeagueQueueAsync());
        var id = await scheduler.TickOnceAsync(Db, Get<GameAnalysisService>(), default);
        var analysis = await Db.GameAnalyses.AsNoTracking().SingleAsync(g => g.Id == id);
        Assert.Equal((GameAnalysisOrigin.Club, (int?)club.Id), (analysis.Origin, analysis.LeagueClubGameId));
        Assert.Null(await scheduler.TickOnceAsync(Db, Get<GameAnalysisService>(), default));   // 6 offen ≥ 2 Engines

        // Für alle im Verein (0.589.0): Stand in der Liste (IN über die nullbare Verknüpfung + gruppierte Zählung),
        // Bewertungen und Detail.
        var clubService = Get<RookHub.Api.Services.League.LeagueClubService>();
        var row = Assert.Single((await clubService.ListAsync(home, owner, false, null, null, 1, default)).Items);
        Assert.Equal(6, row.Analysis!.Total);
        Assert.Equal(id, (await clubService.EvalsAsync(home, club.Id))!.AnalysisId);
        Assert.Equal(club.Pgn, (await clubService.GetAsync(home, owner, false, club.Id))!.Pgn);
        // ein anderer Verein sieht sie nicht (Mandanten-Schritt 2026-10-07)
        var other = await ClubAsync(2, "SK Weilheim", "SK Weilheim", "Weilheim", "bayern");
        Assert.Empty((await clubService.ListAsync(other, owner, true, null, null, 1, default)).Items);
        Assert.Null(await clubService.GetAsync(other, owner, true, club.Id));
        Assert.Equal(home.Id, await clubService.ClubOfGameAsync(club.Id));

        Assert.Equal(RookHub.Api.Services.League.LeagueClubService.DeleteResult.Deleted,
            await Get<RookHub.Api.Services.League.LeagueClubService>().DeleteAsync(home, owner, true, club.Id));
        Assert.False(await Db.GameAnalyses.AnyAsync(g => g.Id == id));
        Assert.False(await Db.GameAnalysisPositions.AnyAsync(p => p.GameAnalysisId == id));
    }

    /// <summary>
    /// Online-Konten der Ligaspieler (0.605.0): der Eröffnungsbaum sucht die Online-Partien per Präfix (`LIKE 'e4 %'`),
    /// filtert auf eine Liste von Bedenkzeiten (Parameter-Sammlung), auf das Datum und über das Konto auf „sicher";
    /// Anlegen/Umbenennen vergleicht den Namen ohne Groß/klein, der Abruf wählt die fälligen Konten nach Stand.
    /// </summary>
    [MySqlFact]
    public async Task LigaOnlineKonten_BaumFilter_Umbenennen_UndFaelligeKonten()
    {
        Db.LeaguePlayers.Add(new LeaguePlayer { Tnr = 1, Team = "Kufstein 1", Name = "Muster, Max", NameKey = "muster max", FideId = "222" });
        await Db.SaveChangesAsync();
        var accounts = Get<RookHub.Api.Services.League.LeagueOnlineAccountService>();
        var (sure, _) = await accounts.CreateAsync("222", new("lichess", "Max_Muster", true, "Profil nennt den Verein"), default);
        var (unsure, _) = await accounts.CreateAsync("222", new("chess.com", "maxm", false, null), default);
        Assert.Equal("duplicate", (await accounts.CreateAsync("222", new("lichess", "max_muster", true, null), default)).Reason);
        Db.LeagueOnlineGames.AddRange(
            new LeagueOnlineGame { AccountId = sure!.Id, FideId = "222", ExternalId = "a", PlayedAt = DateTime.UtcNow.AddDays(-3),
                Speed = "blitz", White = true, Result = "1-0", Line = "e4 c5 Nf3", Moves = "e4 c5 Nf3", Plies = 3 },
            new LeagueOnlineGame { AccountId = sure.Id, FideId = "222", ExternalId = "b", PlayedAt = DateTime.UtcNow.AddYears(-3),
                Speed = "rapid", White = true, Result = "0-1", Line = "e4 e5", Moves = "e4 e5", Plies = 2 },
            new LeagueOnlineGame { AccountId = unsure!.Id, FideId = "222", ExternalId = "c", PlayedAt = DateTime.UtcNow.AddDays(-1),
                Speed = "blitz", White = true, Result = "1-0", Line = "e4", Moves = "e4", Plies = 1 });
        await Db.SaveChangesAsync();
        Db.ChangeTracker.Clear();

        var store = new RookHub.Api.Services.League.LeagueProfileStore(Db);
        var all = (await store.TreeAsync("222", "w", "e4", default,
            RookHub.Api.Services.League.LeagueProfileStore.TreeFilter.Parse("online", "blitz,rapid", 5, onlySure: false)))!;
        Assert.Equal((3, 1), (all["total"]!.GetValue<int>(), all["ended"]!.GetValue<int>()));
        var shared = (await store.TreeAsync("222", "w", "e4", default,
            RookHub.Api.Services.League.LeagueProfileStore.TreeFilter.Parse("online", "blitz", 1, onlySure: true)))!;
        Assert.Equal(1, shared["online"]!.GetValue<int>());

        var (renamed, reason) = await accounts.UpdateAsync(unsure.Id, new(null, "MAXM", null, "Blitz"), default);
        Assert.Null(reason);
        Assert.Equal(1, await Db.LeagueOnlineGames.CountAsync(g => g.AccountId == renamed!.Id));   // nur die Schreibweise
        (_, reason) = await accounts.UpdateAsync(unsure.Id, new(null, "anderer", null, null), default);
        Assert.Null(reason);
        Assert.Equal(0, await Db.LeagueOnlineGames.CountAsync(g => g.AccountId == unsure.Id));

        await Db.LeagueOnlineAccounts.ExecuteUpdateAsync(u => u.SetProperty(a => a.SyncedAt, DateTime.UtcNow));
        Db.ChangeTracker.Clear();
        var sync = new RookHub.Api.Services.League.LeagueOnlineSync(Db, new HttpClient(new NoNetwork()), NullLogger<RookHub.Api.Services.League.LeagueOnlineSync>.Instance);
        Assert.False(await sync.RunOnceAsync(TimeSpan.FromHours(12), TimeSpan.FromMinutes(1), default));   // nichts fällig, kein Abruf
    }

    /// <summary>
    /// Konto-Vorschläge (0.607.0): die Übersicht (Saison per MAX über einen Text, Namen per Join, Stand der Suche), das
    /// Erledigen eines Vorschlags beim Anlegen (Vergleich ohne Groß/klein), das Merken beim Entfernen und die Auswahl der
    /// fälligen Spieler der Konto-Suche.
    /// </summary>
    [MySqlFact]
    public async Task LigaKontoVorschlaege_Uebersicht_Uebernehmen_Verwerfen_UndFaelligeSpieler()
    {
        Db.LeagueTournaments.AddRange(
            new LeagueTournament { Tnr = 1, Name = "Landesliga", Season = "2026/27", League = "LL", Stage = "x" },
            new LeagueTournament { Tnr = 2, Name = "Landesliga", Season = "2025/26", League = "LL", Stage = "x" });
        Db.LeaguePlayers.AddRange(
            new LeaguePlayer { Tnr = 1, Team = "Kufstein 1", Name = "Muster, Max", NameKey = "muster, max", FideId = "222", EloI = 1900 },
            new LeaguePlayer { Tnr = 2, Team = "Alt 1", Name = "Alt, Otto", NameKey = "alt, otto", FideId = "444" });
        Db.LeagueAccountSuggestions.AddRange(
            new LeagueAccountSuggestion { FideId = "222", Site = "lichess", UserName = "MaxMuster", Url = "u", Score = 5, Evidence = "e", CreatedAt = DateTime.UtcNow },
            new LeagueAccountSuggestion { FideId = "222", Site = "chess.com", UserName = "Max_Muster", Url = "u", Score = 2, Evidence = "e", CreatedAt = DateTime.UtcNow });
        Db.LeagueAccountScans.Add(new LeagueAccountScan { FideId = "222", BirthYear = 1987, ScannedAt = DateTime.UtcNow,
            Version = RookHub.Api.Services.League.LeagueAccountFinder.CurrentVersion });
        await Db.SaveChangesAsync();
        Db.ChangeTracker.Clear();

        var accounts = Get<RookHub.Api.Services.League.LeagueOnlineAccountService>();
        var overview = await accounts.SuggestionsAsync(null, default);
        Assert.Equal((2, 1, 1), (overview["items"]!.AsArray().Count, overview["scanned"]!.GetValue<int>(), overview["total"]!.GetValue<int>()));
        Assert.Equal("Kufstein 1", overview["items"]![0]!["team"]!.GetValue<string>());

        var first = await Db.LeagueAccountSuggestions.AsNoTracking().SingleAsync(x => x.UserName == "MaxMuster");
        var (acc, reason) = await accounts.AcceptSuggestionAsync(first.Id, sure: true, default);
        Assert.Null(reason);
        await accounts.CreateAsync("222", new("chess.com", "MAX_MUSTER", false, null), default);   // erledigt den zweiten
        Assert.Empty((await accounts.SuggestionsAsync("222", default))["items"]!.AsArray());
        Assert.True(await accounts.DeleteAsync(acc!.Id, default));
        Assert.Equal(LeagueSuggestionStatus.Rejected,
            (await Db.LeagueAccountSuggestions.AsNoTracking().SingleAsync(x => x.UserName == "MaxMuster")).Status);

        // Fällig ist niemand: 222 ist eben abgesucht, 444 spielt nicht in der laufenden Saison.
        var finder = new RookHub.Api.Services.League.LeagueAccountFinder(Db, new HttpClient(new NoNetwork()),
            NullLogger<RookHub.Api.Services.League.LeagueAccountFinder>.Instance) { PlayerPause = TimeSpan.Zero, ChessComPause = TimeSpan.Zero };
        Assert.False(await finder.RunOnceAsync(TimeSpan.FromMinutes(1), default));
        Assert.Equal(("Muster, Max", (int?)1900), ((await finder.PlayerAsync("222", default))!.Name, (await finder.PlayerAsync("222", default))!.Elo));
    }

    /// <summary>
    /// Lichess-Übertragungen (0.608.0): die Auswahl der fälligen Übertragungen (nullbare Zeiten, Sortierung nach „schon
    /// eingespielt") und die Liste für die Verwaltung. Fällig ist hier nichts — fertig bzw. noch nicht begonnen —, also auch
    /// kein Abruf bei Lichess.
    /// </summary>
    [MySqlFact]
    public async Task LigaUebertragungen_FaelligeAuswahl_UndListe()
    {
        Db.LeagueBroadcasts.AddRange(
            new LeagueBroadcast { TourId = "done0001", Name = "Tirol Open", FoundAt = DateTime.UtcNow, StartsAt = DateTime.UtcNow.AddDays(-30),
                ImportedAt = DateTime.UtcNow.AddDays(-20), Finished = true, Games = 88 },
            new LeagueBroadcast { TourId = "later001", Name = "Kufstein Open", FoundAt = DateTime.UtcNow, StartsAt = DateTime.UtcNow.AddDays(5) },
            new LeagueBroadcast { TourId = "fresh001", Name = "Bundesliga", FoundAt = DateTime.UtcNow, StartsAt = DateTime.UtcNow.AddDays(-1),
                ImportedAt = DateTime.UtcNow.AddHours(-1) });
        await Db.SaveChangesAsync();
        Db.ChangeTracker.Clear();
        var imp = new RookHub.Api.Services.League.LeagueBroadcastImport(Db, new HttpClient(new NoNetwork()),
            NullLogger<RookHub.Api.Services.League.LeagueBroadcastImport>.Instance) { Pause = TimeSpan.Zero };
        Assert.False(await imp.RunOnceAsync(TimeSpan.FromMinutes(1), discover: false, default));
        Assert.Equal(3, (await imp.ListAsync(default)).Count);
    }

    /// <summary>
    /// Vereinspartien über einen Teilen-Link (Codereview 2026-09-29, A2-009): die neue Spalte <c>UploadShareHash</c> wird
    /// geschrieben, „alle Partien dieses Links entfernen" zählt und löscht über sie — und der Deckel kommt als EIN Singleton
    /// aus der DI (sonst hätte jeder Request seinen eigenen Zähler).
    /// </summary>
    [MySqlFact]
    public async Task VereinspartienUeberTeilenLink_VermerkUndRueckbau_uebersetzenSichNachMariaDb()
    {
        foreach (var (name, fide) in new[] { ("Hengl, Philip", "222"), ("Schnabl, Andreas", "333") })
            Db.LeaguePlayers.Add(new LeaguePlayer { Tnr = 7, Team = "Absam", Name = name,
                NameKey = RookHub.Api.Services.League.LeagueNames.NameKey(name), FideId = fide });
        await Db.SaveChangesAsync();
        var club = Get<RookHub.Api.Services.League.LeagueClubService>();
        var home = await ClubAsync();

        var result = await club.ImportViaShareAsync(home, "tokA",
            "[White \"Hengl, Philip\"]\n[Black \"Schnabl, Andreas\"]\n[Date \"2024.05.12\"]\n[Result \"1-0\"]\n\n"
            + "1. d4 Nf6 2. c4 e6 3. Nc3 Bb4 4. Qc2 O-O 5. a3 Bxc3+ 6. Qxc3 b6 7. Bg5 Bb7 8. f3 h6 9. Bh4 d5 10. e3 Nbd7 1-0\n", null);

        Assert.Equal(1, result.Added);
        Assert.Equal(RookHub.Api.Services.League.LeagueClubService.ShareHashOf("tokA"),
            (await Db.LeagueClubGames.AsNoTracking().SingleAsync()).UploadShareHash);
        Assert.Equal(1, await club.DeleteByShareAsync(home, "tokA", dryRun: true));
        Assert.Equal(0, await club.DeleteByShareAsync(home, "tokB", dryRun: false));
        Assert.Equal(1, await club.DeleteByShareAsync(home, "tokA", dryRun: false));
        Assert.False(await Db.LeagueClubGames.AnyAsync());
        Assert.Same(Get<RookHub.Api.Services.League.LeagueShareUploadQuota>(),
            fixture.Factory.Services.GetRequiredService<RookHub.Api.Services.League.LeagueShareUploadQuota>());
    }

    /// <summary>
    /// Nacharbeit A2-009: <c>LeagueShares.Token</c> vergleicht in MariaDB groß/klein- und akzent-blind (Collation der
    /// Datenbank) — „abc…" und „Ábc…" sind derselbe gültige Link wie „AbC…". Vermerk an den Partien, Deckel je Link und
    /// Rückbau hängen deshalb am Token der Link-ZEILE: sonst bekäme jede Schreibweise ihren eigenen Topf mit 200 am Tag,
    /// und „alle Partien dieses Links entfernen" per Original fände ihre Partien nicht. InMemory vergleicht
    /// case-sensitiv und kann das nicht zeigen.
    /// </summary>
    [MySqlFact]
    public async Task VereinspartienUeberTeilenLink_AndereSchreibweise_selberVermerkDeckelUndRueckbau()
    {
        foreach (var (name, fide) in new[] { ("Hengl, Philip", "222"), ("Schnabl, Andreas", "333") })
            Db.LeaguePlayers.Add(new LeaguePlayer { Tnr = 7, Team = "Absam", Name = name,
                NameKey = RookHub.Api.Services.League.LeagueNames.NameKey(name), FideId = fide });
        const string link = "AbCdEfGhIjKlMnOpQrStUvWx";                 // wie LeagueService.NewToken: base64url, gemischt
        var home = await ClubAsync();
        Db.LeagueShares.Add(new LeagueShare { Token = link, ClubId = home.Id, Tnr = 7, Round = 1, Team = "Absam",
            Expires = DateOnly.FromDateTime(DateTime.UtcNow).AddDays(7), CreatedAt = DateTime.UtcNow });
        await Db.SaveChangesAsync();
        var league = Get<RookHub.Api.Services.League.LeagueService>();
        var club = Get<RookHub.Api.Services.League.LeagueClubService>();
        var quota = Get<RookHub.Api.Services.League.LeagueShareUploadQuota>();
        var lower = link.ToLowerInvariant();
        var accented = "Á" + link[1..];

        // Die Voraussetzung: beide Schreibweisen sind in MariaDB gültig — und liefern das Token der Zeile.
        Assert.Equal(link, await league.ValidShareTokenAsync(lower, default));
        Assert.Equal(link, await league.ValidShareTokenAsync(accented, default));
        Assert.Equal((link, home.Id), (await league.ShareContextAsync(accented, default)) is { } ctx ? (ctx.Token, ctx.Club.Id) : default);

        var controller = new RookHub.Api.Controllers.League.LeagueShareClubController(league, club, Get<ScoresheetScanService>(),
            Get<ScoresheetScanSignal>());
        var imported = await controller.Import(lower, new RookHub.Api.DTOs.League.LeagueClubImportRequest
        {
            Pgn = "[White \"Hengl, Philip\"]\n[Black \"Schnabl, Andreas\"]\n[Date \"2024.05.12\"]\n[Result \"1-0\"]\n\n"
                + "1. d4 Nf6 2. c4 e6 3. Nc3 Bb4 4. Qc2 O-O 5. a3 Bxc3+ 6. Qxc3 b6 7. Bg5 Bb7 8. f3 h6 9. Bh4 d5 10. e3 Nbd7 1-0\n",
        }, default);
        var result = Assert.IsType<RookHub.Api.DTOs.League.LeagueClubImportResultDto>(
            Assert.IsType<Microsoft.AspNetCore.Mvc.OkObjectResult>(imported).Value);
        Assert.Equal(1, result.Added);
        Assert.IsType<Microsoft.AspNetCore.Mvc.OkObjectResult>(await controller.Add(accented, new RookHub.Api.DTOs.League.LeagueClubGameRequest
        {
            Moves = new() { "e4", "e5" }, White = "Hengl, Philip", Black = "Schnabl, Andreas", Year = 2024,
        }, null, default));

        // Derselbe Vermerk wie beim Original …
        var hash = RookHub.Api.Services.League.LeagueClubService.ShareHashOf(link);
        Assert.Equal(new[] { hash, hash }, await Db.LeagueClubGames.AsNoTracking().Select(g => g.UploadShareHash).ToListAsync());
        // … derselbe Deckel-Topf (die Schreibweisen haben keinen eigenen) …
        using (var rest = quota.Reserve(hash, 500))
            Assert.Equal(RookHub.Api.Services.League.LeagueShareUploadQuota.PerLinkPerDay - 2, rest.Granted);
        foreach (var variant in new[] { lower, accented })
            using (var own = quota.Reserve(RookHub.Api.Services.League.LeagueClubService.ShareHashOf(variant), 500))
                Assert.Equal(RookHub.Api.Services.League.LeagueShareUploadQuota.PerLinkPerDay, own.Granted);
        // … und der Rückbau trifft beide Partien, per Original wie per Schreibweise.
        Assert.Equal(2, await club.DeleteByShareAsync(home, link.ToUpperInvariant(), dryRun: true));
        Assert.Equal(2, await club.DeleteByShareAsync(home, link, dryRun: false));
        Assert.False(await Db.LeagueClubGames.AnyAsync());
    }

    /// <summary>
    /// ClubHub (0.613.0): die Kartei gegen echtes SQL — Sichtbarkeit des Trainers (<c>Any</c> über eine Id-Liste),
    /// Gruppenliste mit <c>GroupBy</c>/<c>Max</c> über ein <c>DateOnly</c>, Anwesenheitstabelle, der eindeutige Index
    /// (Gruppe, Tag) und die Fremdschlüssel: ein hart gelöschtes Konto löst die Verknüpfung (SetNull) und nimmt die
    /// Trainer-Zuteilung mit (Cascade), das Blatt bleibt. InMemory prüft nichts davon.
    /// </summary>
    [MySqlFact]
    public async Task ClubHub_Kartei_Anwesenheit_UndFremdschluessel_uebersetzenSichNachMariaDb()
    {
        var club = Get<RookHub.Api.Services.Club.ClubService>();
        var (leitung, tina, kind) = (await SeedUserAsync("leitung"), await SeedUserAsync("tina"), await SeedUserAsync("daniel2015"));
        var manager = new RookHub.Api.Services.Club.ClubActor(leitung, true, false);
        var trainer = new RookHub.Api.Services.Club.ClubActor(tina, false, true);

        var mine = await club.CreateGroupAsync(manager, new RookHub.Api.DTOs.Club.ClubGroupInputDto { Name = "Anfänger", Weekday = 5 });
        var other = await club.CreateGroupAsync(manager, new RookHub.Api.DTOs.Club.ClubGroupInputDto { Name = "Turnier" });
        await club.AddTrainerAsync(manager, mine.Id, "TINA");                     // Groß/klein egal — hier über die Kollation
        var daniel = await club.CreateMemberAsync(trainer, new RookHub.Api.DTOs.Club.ClubMemberInputDto
        {
            FirstName = "Daniel", LastName = "Huber", BirthDate = "2015-03-12", GroupIds = [mine.Id],
            Contacts = [new() { Kind = "phone", Value = "0660 111 22 33", Label = "Mutter Daniela" },
                        new() { Kind = "phone", Value = "0512/58 12 34", Label = "Vater Franz" },
                        new() { Kind = "email", Value = "daniela@example.org" }],
        });
        var anna = await club.CreateMemberAsync(manager, new RookHub.Api.DTOs.Club.ClubMemberInputDto { FirstName = "Anna", LastName = "Šarić", BirthYear = 2016, GroupIds = [other.Id] });
        // Ohne Nachnamen (optional): geordnet wird dann nach dem Vornamen — die CASE-Sortierung muss MariaDB übersetzen.
        var emil = await club.CreateMemberAsync(manager, new RookHub.Api.DTOs.Club.ClubMemberInputDto { FirstName = "Emil", GroupIds = [other.Id] });
        Assert.Equal(["Emil", "Huber", "Šarić"], (await club.ListMembersAsync(manager, null, false)).Select(m => m.LastName == "" ? m.FirstName : m.LastName));
        Assert.Equal(["Emil", "Anna"], (await club.GetGroupAsync(manager, other.Id)).Members.Select(m => m.FirstName));
        await club.DeleteMemberAsync(manager, emil.Id);
        Db.ChangeTracker.Clear();

        // Trainer: nur das Kind der eigenen Gruppe, Kontakte in der Reihenfolge der Eingabe.
        var seen = Assert.Single(await club.ListMembersAsync(trainer, null, false));
        Assert.Equal(["0660 111 22 33", "0512/58 12 34", "daniela@example.org"], seen.Contacts.Select(c => c.Value));
        Assert.Equal(2, (await club.ListMembersAsync(manager, null, false)).Count);
        await Assert.ThrowsAsync<RookHub.Api.Exceptions.NotFoundException>(() => club.GetMemberAsync(trainer, anna.Id));
        Assert.Equal("Anfänger", Assert.Single(await club.ListGroupsAsync(trainer)).Name);

        // Anwesenheit: eine Einheit je Tag (ohne Kennung 409, mit Kennung ersetzt), Tabelle, Quote, Liste mit Max(Date).
        var att = new List<RookHub.Api.DTOs.Club.ClubAttendanceInputDto> { new() { MemberId = daniel.Id, Status = "present" } };
        var first = await club.SaveSessionAsync(trainer, mine.Id, new RookHub.Api.DTOs.Club.ClubSessionInputDto { Date = "2026-09-18", Attendance = att });
        await club.SaveSessionAsync(trainer, mine.Id, new RookHub.Api.DTOs.Club.ClubSessionInputDto { Date = "2026-09-25", Topic = "Gabel", Attendance = att });
        att[0].Status = "absent";
        // F4-013: ohne Kennung ersetzt ein zweites Speichern desselben Tags nichts mehr (409 statt stillem Überschreiben);
        // mit der Kennung der geladenen Einheit wird sie aktualisiert.
        await Assert.ThrowsAsync<RookHub.Api.Exceptions.ConflictException>(() =>
            club.SaveSessionAsync(trainer, mine.Id, new RookHub.Api.DTOs.Club.ClubSessionInputDto { Date = "2026-09-18", Attendance = att }));
        var again = await club.SaveSessionAsync(trainer, mine.Id, new RookHub.Api.DTOs.Club.ClubSessionInputDto { Date = "2026-09-18", Attendance = att }, first.Id);
        Assert.Equal(first.Id, again.Id);
        Assert.Equal(first.Id, (await club.GetSessionByDateAsync(trainer, mine.Id, "2026-09-18"))!.Id);
        Assert.Null(await club.GetSessionByDateAsync(trainer, mine.Id, "2026-09-19"));
        Db.ChangeTracker.Clear();
        var group = await club.GetGroupAsync(trainer, mine.Id);
        Assert.Equal(["2026-09-18", "2026-09-25"], group.Sessions.Select(x => x.Date));
        Assert.Equal(["absent", "present"], Assert.Single(group.Members).Statuses);
        Assert.Equal((1, 2), (group.Members[0].Present, group.Members[0].Recorded));
        var row = (await club.ListGroupsAsync(manager)).Single(g => g.Id == mine.Id);
        Assert.Equal((1, 2, "2026-09-25", "tina"), (row.MemberCount, row.SessionCount, row.LastSession, Assert.Single(row.Trainers).Username));
        var sheet = await club.GetMemberAsync(trainer, daniel.Id);
        Assert.Equal((1, 1, "2015-03-12"), (sheet.Attendance.Present, sheet.Attendance.Absent, sheet.BirthDate));

        // Trainer als Person: ohne Gruppe, in jeder Gruppe unter den Kindern, abhakbar.
        var coach = await club.CreateMemberAsync(trainer, new RookHub.Api.DTOs.Club.ClubMemberInputDto { FirstName = "Bernhard", IsTrainer = true });
        Assert.Equal("Bernhard", Assert.Single((await club.GetGroupAsync(trainer, mine.Id)).Coaches).FirstName);
        Assert.Equal("Bernhard", Assert.Single((await club.GetGroupAsync(manager, other.Id)).Coaches).FirstName);
        var withCoach = await club.SaveSessionAsync(trainer, mine.Id, new RookHub.Api.DTOs.Club.ClubSessionInputDto
        { Date = "2026-10-02", Attendance = [new() { MemberId = coach.Id, Status = "present" }, new() { MemberId = daniel.Id, Status = "absent" }] });
        Assert.Equal((1, 1), (withCoach.Present, withCoach.Absent));
        await club.DeleteMemberAsync(manager, coach.Id);
        Db.ChangeTracker.Clear();

        // Fotos zur Einheit: LONGBLOB/MEDIUMBLOB schreiben und lesen, Kennungen ohne Bytes, Löschen ohne Laden.
        using (var bmp = new SkiaSharp.SKBitmap(900, 600))
        {
            using var img = SkiaSharp.SKImage.FromBitmap(bmp);
            using var data = img.Encode(SkiaSharp.SKEncodedImageFormat.Jpeg, 80);
            var photo = await club.AddPhotoAsync(trainer, withCoach.Id, data.ToArray());
            Assert.Equal((900, 600), (photo.Width, photo.Height));
            Assert.True((await club.GetPhotoAsync(trainer, withCoach.Id, photo.Id, thumb: true)).Length > 100);
            Assert.Equal(photo.Id, Assert.Single((await club.GetSessionAsync(trainer, withCoach.Id)).Photos).Id);
            await club.DeleteSessionAsync(trainer, withCoach.Id);
            Db.ChangeTracker.Clear();
            Assert.False(await Db.ClubSessionPhotos.AnyAsync());
        }

        // Blättern: die Tage aller Einheiten, in SQL nach dem DATUM geordnet.
        Assert.Equal(["2026-09-18", "2026-09-25"], (await club.ListSessionDatesAsync(trainer, mine.Id)).Take(2));

        // Bild am Blatt: MEDIUMBLOB schreiben, ERSETZEN ohne das alte zu laden (Stellvertreter mit Schlüssel), nur die Marke in
        // der Liste, Löschen ohne Laden — und mit dem Blatt geht das Bild (Stellvertreter + Blatt in EINEM SaveChanges).
        using (var bmp = new SkiaSharp.SKBitmap(600, 900))
        {
            using var img = SkiaSharp.SKImage.FromBitmap(bmp);
            using var data = img.Encode(SkiaSharp.SKEncodedImageFormat.Jpeg, 80);
            var one = await club.SetMemberPhotoAsync(trainer, daniel.Id, data.ToArray());
            Db.ChangeTracker.Clear();
            var two = await club.SetMemberPhotoAsync(trainer, daniel.Id, data.ToArray());
            Db.ChangeTracker.Clear();
            Assert.True(two.PhotoVersion > one.PhotoVersion);
            Assert.Equal(1, await Db.ClubMemberPhotos.CountAsync());
            Assert.Equal(two.PhotoVersion, (await club.ListMembersAsync(trainer, null, false)).Single(m => m.Id == daniel.Id).PhotoVersion);
            Assert.True((await club.GetMemberPhotoAsync(trainer, daniel.Id, thumb: true)).Length > 100);
            Assert.True((await club.GetMemberPhotoAsync(manager, daniel.Id, thumb: false)).Length > 100);

            // Kreis ums Gesicht: drei double-Spalten; gesetzt wird in der GELADENEN Zeile (nur Vorschaubild + Kreis gehen in
            // das UPDATE), gelesen ohne die Bytes; die Gruppe trägt die Marke je Kind.
            Assert.Null((await club.GetMemberAsync(trainer, daniel.Id)).PhotoFace);
            var faced = await club.SetMemberPhotoFaceAsync(trainer, daniel.Id, new RookHub.Api.DTOs.Club.ClubPhotoFaceDto { X = 0.5, Y = 0.4, R = 0.28 });
            Db.ChangeTracker.Clear();
            Assert.True(faced.PhotoVersion > two.PhotoVersion);
            var readBack = (await club.GetMemberAsync(trainer, daniel.Id)).PhotoFace!;
            Assert.Equal((0.5, 0.4, 0.28), (readBack.X, readBack.Y, readBack.R));
            Assert.Equal((256, 256), RookHub.Api.Services.Scoresheet.ScoresheetImage.Size(await club.GetMemberPhotoAsync(trainer, daniel.Id, thumb: true))!.Value);   // Quadrat um den Kreis
            Assert.True((await club.GetMemberPhotoAsync(trainer, daniel.Id, thumb: false)).Length > 100);          // das Bild blieb
            Assert.Equal(faced.PhotoVersion, (await club.GetGroupAsync(trainer, mine.Id)).Members.Single(m => m.Id == daniel.Id).PhotoVersion);
            var withFace = await club.SetMemberPhotoAsync(trainer, daniel.Id, data.ToArray(), new RookHub.Api.DTOs.Club.ClubPhotoFaceDto { X = 0.5, Y = 0.5, R = 0.5 });
            Db.ChangeTracker.Clear();
            Assert.Equal(0.5, withFace.Face!.R);

            await club.DeleteMemberPhotoAsync(trainer, daniel.Id);
            Db.ChangeTracker.Clear();
            Assert.False(await Db.ClubMemberPhotos.AnyAsync());
            Assert.Null((await club.GetMemberAsync(trainer, daniel.Id)).PhotoVersion);

            var gone = await club.CreateMemberAsync(manager, new RookHub.Api.DTOs.Club.ClubMemberInputDto { FirstName = "Foto", FideId = "1612345", NationalId = "123456" });
            await club.SetMemberPhotoAsync(manager, gone.Id, data.ToArray());
            Db.ChangeTracker.Clear();
            Assert.Equal(("1612345", "123456"), ((await club.GetMemberAsync(manager, gone.Id)).FideId, (await club.GetMemberAsync(manager, gone.Id)).NationalId));
            await club.DeleteMemberAsync(manager, gone.Id);
            Db.ChangeTracker.Clear();
            Assert.False(await Db.ClubMemberPhotos.AnyAsync());
        }

        // Verknüpfung + Notiz, dann das Konto HART löschen: SetNull und Cascade feuern, Blatt und Notiz bleiben.
        await club.RedeemAsync(kind, (await club.CreateLinkCodeAsync(trainer, daniel.Id)).Code);
        await club.AddNoteAsync(trainer, daniel.Id, "kann die Gabel");
        Assert.Equal((kind, "daniel2015"), await club.LinkedAccountAsync(manager, daniel.Id));
        Db.ChangeTracker.Clear();
        await Db.AppUsers.Where(u => u.Id == kind || u.Id == tina).ExecuteDeleteAsync();
        Assert.False(await Db.ClubGroupTrainers.AnyAsync());
        var after = await club.GetMemberAsync(manager, daniel.Id);
        Assert.Equal((false, null, "kann die Gabel", null), (after.Linked, after.LinkedUsername, Assert.Single(after.NoteEntries).Text, after.NoteEntries[0].Author));

        // Blatt und Gruppe löschen: nichts bleibt hängen.
        await club.DeleteMemberAsync(manager, daniel.Id);
        await club.DeleteGroupAsync(manager, mine.Id);
        Db.ChangeTracker.Clear();
        Assert.False(await Db.ClubContacts.AnyAsync());
        Assert.False(await Db.ClubAttendances.AnyAsync());
        Assert.False(await Db.ClubSessions.AnyAsync());
        Assert.False(await Db.ClubNotes.AnyAsync());
        Assert.Equal("Šarić", (await Db.ClubMembers.SingleAsync()).LastName);
    }

    /// <summary>
    /// Vereine als Mandanten (Mandanten-Schritt 2026-10-07): die Zugehörigkeit über einen Join Gruppe → Verein, die Vereine eines
    /// Kontos ohne Dienst (Admin-Flag), die Startseite und die Treffer-Statistik mit `Source == null` als Parameter (EF muss daraus
    /// `IS NULL` machen), die Dubletten-Suche und das Archivieren je Verein — alles gegen MariaDB.
    /// </summary>
    [MySqlFact]
    public async Task Mandanten_ZugehoerigkeitStartseiteUndTrennung_uebersetzenSichNachMariaDb()
    {
        var home = await ClubAsync();
        var other = await ClubAsync(2, "SK Weilheim", "SK Weilheim", "Weilheim", "bayern");
        var member = await SeedUserAsync("mitglied");
        var admin = await SeedUserAsync("chef");
        (await Db.AppUsers.FindAsync(admin))!.IsAdmin = true;
        Db.Groups.Add(new Group { Id = 501, Name = "Weilheim", CreatedAt = DateTime.UtcNow });
        await Db.SaveChangesAsync();
        Db.LeagueClubMembers.Add(new LeagueClubMember { ClubId = other.Id, GroupId = 501 });
        Db.UserGroups.Add(new UserGroup { UserId = member, GroupId = 501 });
        Db.LeagueTournaments.AddRange(
            new LeagueTournament { Tnr = 4101, Season = "2026/27", Level = 3, League = "Landesliga", Stage = "Liga" },
            new LeagueTournament { Tnr = 900_002_573, Season = "2026/27", Level = 3, League = "Landesliga Süd", Stage = "Liga", Source = "ligamanager" });
        Db.LeagueViews.AddRange(new LeagueView { Tnr = 4101, Json = "{}", GeneratedAt = DateTime.UtcNow },
            new LeagueView { Tnr = 900_002_573, Json = "{}", GeneratedAt = DateTime.UtcNow });
        await Db.SaveChangesAsync();

        var resolver = Get<RookHub.Api.Services.League.LeagueClubResolver>();
        Assert.Equal(other.Id, (await resolver.ResolveAsync(member, false, null)).Club?.Id);
        Assert.Equal(403, (await resolver.ResolveAsync(member, false, home.Id)).Status);
        Assert.True(await resolver.IsMemberAsync(member, false, other.Id));
        Assert.Equal(new HashSet<int> { other.Id }, await RookHub.Api.Services.League.LeagueClubResolver.ClubIdsOfAsync(Db, member));
        Assert.Equal(new HashSet<int> { home.Id, other.Id }, await RookHub.Api.Services.League.LeagueClubResolver.ClubIdsOfAsync(Db, admin));

        var league = Get<RookHub.Api.Services.League.LeagueService>();
        // alle Ligen der Region (0.710.0: ohne `all` nur die mit eigener Mannschaft — die prüft LeagueRegionSqlTests)
        var tirol = await league.IndexAsync(home, default, all: true);
        Assert.Equal(new[] { 4101 }, tirol["leagues"]!.AsArray().Select(l => l!["tnr"]!.GetValue<int>()));
        var bayern = await league.IndexAsync(other, default, all: true);
        Assert.Equal(new[] { 900_002_573 }, bayern["leagues"]!.AsArray().Select(l => l!["tnr"]!.GetValue<int>()));
        Assert.Equal("2026/27", (await league.ForecastStatsAsync(null, default))["season"]!.GetValue<string>());

        // dieselbe Partie in beiden Vereinen: keine Dublette über die Vereinsgrenze
        foreach (var (name, fide) in new[] { ("Hengl, Philip", "222"), ("Schnabl, Andreas", "333") })
            Db.LeaguePlayers.Add(new LeaguePlayer { Tnr = 4101, Team = "Absam", Name = name, NameKey = RookHub.Api.Services.League.LeagueNames.NameKey(name), FideId = fide });
        await Db.SaveChangesAsync();
        var club = Get<RookHub.Api.Services.League.LeagueClubService>();
        const string pgn = "[White \"Hengl, Philip\"]\n[Black \"Schnabl, Andreas\"]\n[Date \"2024.05.12\"]\n[Result \"1-0\"]\n\n"
            + "1. d4 Nf6 2. c4 e6 3. Nc3 Bb4 4. Qc2 O-O 5. a3 Bxc3+ 6. Qxc3 b6 7. Bg5 Bb7 8. f3 h6 9. Bh4 d5 10. e3 Nbd7 1-0\n";
        Assert.Equal(1, (await club.ImportPgnAsync(home, admin, pgn, null)).Added);
        Assert.Equal(1, (await club.ImportPgnAsync(other, admin, pgn, null)).Added);
        Assert.Equal(1, (await club.ImportPgnAsync(other, admin, pgn, null)).Duplicates);
        Assert.Equal(1, (await club.ListAsync(home, admin, true, null, null, 1, default)).Total);
        var otherGame = (await club.ListAsync(other, admin, true, null, null, 1, default)).Items.Single();
        Assert.Null(await club.GetAsync(home, admin, true, otherGame.Id));
        Assert.Equal(other.Id, await club.ClubOfGameAsync(otherGame.Id));
    }

    /// <summary>Gruppe in Gruppe (2026-10-14): die effektive Mitgliedschaft ist eine UNION aus <c>UserGroups</c> und dem Join über
    /// <c>GroupClosures</c>, eingesetzt als <c>IN (…)</c>-Unterabfrage in Kurs-, Buch-, E-Book- und Vereins-Abfragen — nur gegen SQL
    /// prüfbar. Jugend ⊂ Verein ⊂ Tirol; das Konto steht nur in Jugend.</summary>
    [MySqlFact]
    public async Task GruppeInGruppe_EffektiveMitgliedschaft_uebersetztSichNachMariaDb()
    {
        var kid = await SeedUserAsync("kid");
        Db.Groups.AddRange(new Group { Id = 601, Name = "Jugend", CreatedAt = DateTime.UtcNow },
            new Group { Id = 602, Name = "Verein", CreatedAt = DateTime.UtcNow },
            new Group { Id = 603, Name = "Tirol", CreatedAt = DateTime.UtcNow });
        await Db.SaveChangesAsync();
        Db.UserGroups.Add(new UserGroup { UserId = kid, GroupId = 601 });
        Db.GroupInclusions.AddRange(new GroupInclusion { GroupId = 602, IncludedGroupId = 601 },
            new GroupInclusion { GroupId = 603, IncludedGroupId = 602 });
        await Db.SaveChangesAsync();
        await RookHub.Api.Services.Accounts.GroupMembership.RebuildClosureAsync(Db);

        Assert.Equal(new HashSet<int> { 601, 602, 603 }, await RookHub.Api.Services.Accounts.GroupMembership.GroupIdsOfAsync(Db, kid));
        Assert.Equal(1, await RookHub.Api.Services.Accounts.GroupMembership.CountAsync(Db, 603));
        Assert.True(await RookHub.Api.Services.Accounts.GroupMembership.WouldCycleAsync(Db, 601, 603));

        var club = await ClubAsync();
        Db.LeagueClubMembers.Add(new LeagueClubMember { ClubId = club.Id, GroupId = 603 });
        var book = new Book { FileName = "tirol.pgn", DisplayName = "Tirol", Source = new BookSource() };
        Db.Books.Add(book);
        await Db.SaveChangesAsync();
        Db.BookGroupAccesses.Add(new BookGroupAccess { BookId = book.Id, GroupId = 602 });
        await Db.SaveChangesAsync();

        Assert.Equal(new HashSet<int> { club.Id }, await RookHub.Api.Services.League.LeagueClubResolver.ClubIdsOfAsync(Db, kid));
        Assert.True(await CourseAccess.CanAccessAsync(Db, kid, book.Id, false));
        Assert.True(await BookAccess.ReadableBy(Db, kid, false).AnyAsync(b => b.Id == book.Id));
        var role = new Role { Key = "tirol-it", Name = "Tirol" };
        Db.Roles.Add(role);
        await Db.SaveChangesAsync();
        Db.RolePermissions.Add(new RolePermission { RoleId = role.Id, Permission = Permissions.LeagueView });
        Db.GroupRoles.Add(new GroupRole { GroupId = 603, RoleId = role.Id });
        await Db.SaveChangesAsync();
        Assert.True((await RookHub.Api.Services.Accounts.PermissionResolver.LoadAsync(Db, kid)).Has(Permissions.LeagueView));
        Assert.Contains(kid, await RookHub.Api.Services.Accounts.PermissionResolver.UserIdsWithPermissionAsync(Db, Permissions.LeagueView));
    }

    /// <summary>Ligapaarung einer Vereinspartie (0.678.0): Vorschläge über einen Join samt Left-Join auf den Rundentermin und
    /// eine IN-Liste der FIDE-IDs, die feste Zuordnung über eine IN-Liste der Brettpartien — beides nur gegen SQL prüfbar.</summary>
    [MySqlFact]
    public async Task LigaPaarung_VorschlaegeUndFesteZuordnung_LassenSichUebersetzen()
    {
        Db.LeagueTournaments.Add(new LeagueTournament { Tnr = 88, Season = "2026/27", League = "Landesliga", Stage = "Liga" });
        Db.LeagueRounds.Add(new LeagueRound { Tnr = 88, Round = 2, Date = new DateOnly(2026, 10, 4) });
        var lg = new LeagueGame { Tnr = 88, Round = 2, Board = 4, HomeTeam = "Absam", AwayTeam = "Schwaz", HomePlayer = "Hengl, Philip",
            AwayPlayer = "Oberschmid, Patrik", HomeColor = "w", Result = "1 - 0", HomeFide = "222", AwayFide = "900" };
        // ohne Rundentermin (Left-Join liefert null)
        var other = new LeagueGame { Tnr = 88, Round = 3, Board = 1, HomeTeam = "Schwaz", AwayTeam = "Hall", HomePlayer = "Muster, Max",
            AwayPlayer = "Hengl, Philip", HomeColor = "s", Result = "0 - 1", HomeFide = "333", AwayFide = "222" };
        Db.LeagueGames.AddRange(lg, other);
        await Db.SaveChangesAsync();

        var home = await ClubAsync();
        var finder = new RookHub.Api.Services.League.LeaguePairingFinder(Db);
        var options = await finder.ForAsync(new("Hengl, Philip", "222", "Schwaz", null, new DateOnly(2026, 10, 5), null), home, default);
        Assert.Equal(lg.Id, options[0].Id);
        Assert.True(options[0].Exact);
        Assert.Contains(options, o => o.Id == other.Id && o.Date == null);
        Assert.Equal("2026/27", (await finder.ByIdAsync(other.Id, default))!.Season);

        Db.LeagueClubGames.Add(new LeagueClubGame { ClubId = home.Id, Year = 2026, White = "Hengl, Philip", WhiteFide = "222", Black = "Schwaz",
            Pgn = "x", MovesHash = "h", LeagueGameId = lg.Id });
        await Db.SaveChangesAsync();
        var pairings = await new RookHub.Api.Services.League.LeagueFixtureGames(Db).ForFixtureAsync(home, 88, 2, "Schwaz", default);
        Assert.Equal("club", Assert.Single(pairings).Source);

        // 0.744.0: noch leere Bretter der eigenen Begegnung in der laufenden Runde (Join auf den Termin, Bereich, Meldeliste)
        Db.LeagueRounds.Add(new LeagueRound { Tnr = 88, Round = 4, Date = new DateOnly(2026, 10, 10) });
        var empty = new LeagueGame { Tnr = 88, Round = 4, MatchNo = 5, Board = 5, HomeTeam = "Schwaz", AwayTeam = "Absam", HomeColor = "w", Result = "" };
        Db.LeagueGames.Add(empty);
        Db.LeaguePlayers.Add(new LeaguePlayer { Tnr = 88, Team = "Schwaz", Name = "Fischer, Florian", FideId = "901" });
        await Db.SaveChangesAsync();
        var today = new RookHub.Api.Services.League.LeaguePairingFinder(Db) { Today = () => new DateOnly(2026, 10, 10) };
        var open = await today.ForAsync(new("Fischer, Florian", "901", "Frolik, Michael", "777", null, 2026), home, default);
        Assert.Contains(open, o => o.Id == empty.Id && o.Open && o.Exact);
    }

    /// <summary>Für Tests, in denen nichts fällig ist: ein Abruf macht sie rot, statt still bei Lichess oder chess.com anzufragen
    /// (die Konto-Suche tat das bis 1.196.4 und fiel aus, sobald dort gedrosselt wurde).</summary>
    private sealed class NoNetwork : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
            throw new InvalidOperationException("Kein Abruf erwartet: " + request.RequestUri);
    }
}
