using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.League;
using RookHub.Api.Services.Engines;
using RookHub.Api.Services.Games;
using RookHub.Api.Services.Library;

namespace RookHub.Api.Tests.League;

/// <summary>
/// Liga-Partien im Hintergrund analysieren (0.665.0): „erst die neuesten Partien (Fenster: LeagueAnalysisQueue.Years), dann immer bevorzugt
/// die Gegner von Schwaz nächste Runde, dann der Rest, und wenn das alles fertig ist erst wieder die Meisterpartien".
/// </summary>
public class LeagueAnalysisQueueTests : IDisposable
{
    private const int Owner = 5;
    private static readonly DateTime Now = new(2026, 10, 5, 12, 0, 0, DateTimeKind.Utc);
    private readonly AppDbContext _db;
    private readonly LeagueQueueScopes _scopes;
    private readonly string _database = Guid.NewGuid().ToString();

    public LeagueAnalysisQueueTests()
    {
        _scopes = new LeagueQueueScopes(_database);
        _db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(_database).Options);
        _db.AppUsers.Add(new AppUser { Id = Owner, Username = "kahalm", PasswordHash = "x", IsAdmin = true });
        var cred = new LichessEngineCredential { UserId = Owner, EncryptedToken = "enc", ShareAsHouseEngine = true };
        cred.SetBackgroundEngines(Enumerable.Range(1, 16).Select(i => $"rhe_t{i}"));
        _db.LichessEngineCredentials.Add(cred);
        _db.LeagueClubs.Add(TestClubs.Home);   // der eigene Verein: „Testdorf" (Mandanten-Schritt 2026-10-07)
        // Laufende Saison: Testdorf spielt Runde 2 gegen Kufstein (Runde 1 gespielt gegen Wörgl), Hall spielt woanders.
        _db.LeagueTournaments.Add(new LeagueTournament { Tnr = 1, Season = "2026/27", League = "Landesliga", Stage = "Liga" });
        _db.LeagueTournaments.Add(new LeagueTournament { Tnr = 9, Season = "2025/26", League = "Landesliga", Stage = "Liga" });
        _db.LeagueMatches.AddRange(
            new LeagueMatch { Tnr = 1, Round = 1, Home = "Testdorf 1", Away = "Wörgl 1", HomePts = 3, AwayPts = 3 },
            new LeagueMatch { Tnr = 1, Round = 2, Home = "Kufstein 1", Away = "Testdorf 1" },
            new LeagueMatch { Tnr = 1, Round = 3, Home = "Testdorf 1", Away = "Hall 1" });
        _db.LeaguePlayers.AddRange(
            new LeaguePlayer { Tnr = 1, Team = "Kufstein 1", Name = "Gegner, Kurt", FideId = "100" },
            new LeaguePlayer { Tnr = 1, Team = "Hall 1", Name = "Rest, Hans", FideId = "200" },
            new LeaguePlayer { Tnr = 1, Team = "Wörgl 1", Name = "Ohne, Id" },
            new LeaguePlayer { Tnr = 9, Team = "Alt 1", Name = "Alt, Spieler", FideId = "300" });
        _db.SaveChanges();
    }

    public void Dispose() => _db.Dispose();

    private static string Game(string date, string moves, string? fen = null) =>
        $"[Event \"T\"]\n[Date \"{date}\"]\n[White \"A\"]\n[Black \"B\"]\n[Result \"*\"]\n"
        + (fen is null ? "" : $"[FEN \"{fen}\"]\n") + $"\n{moves} *\n\n";

    private void Profile(string fide, params string[] games)
    {
        _db.LeaguePlayerProfiles.Add(new LeaguePlayerProfile { FideId = fide, Name = fide, Pgn = string.Concat(games) });
        _db.SaveChanges();
    }

    [Fact]
    public async Task Build_gegnerDerNaechstenRundeZuerst_jeweilsNeuesteZuerst_nurImFenster()
    {
        Profile("200", Game("2026.09.01", "1. e4 e5 2. Nf3 Nc6"), Game("2026.??.??", "1. c4 e5 2. Nc3 Nf6"));
        Profile("100", Game("2025.05.03", "1. d4 d5 2. c4 e6"), Game("2026.03.01", "1. d4 Nf6 2. c4 g6"),
            Game("1970.01.01", "1. e4 c5 2. Nf3 d6"));   // aelter als das Fenster (LeagueAnalysisQueue.Years)
        Profile("300", Game("2026.08.01", "1. b3 e5 2. Bb2 Nc6"));   // nur in einer alten Saison

        var items = await LeagueAnalysisQueue.BuildAsync(_db, Now, default);

        Assert.Equal(new[] { "2026-03-01", "2025-05-03", "2026-09-01", "2026-01-01" },
            items.Select(i => i.Date.ToString("yyyy-MM-dd")));
        Assert.Equal(new[] { true, true, false, false }, items.Select(i => i.Opponent));
    }

    /// <summary>Die laufende Saison je REGION (Rest-Bug aus 0.712.0, behoben 0.720.0): Bayern hat noch keine 2026/27 eingespielt —
    /// seine jüngste Saison 2025/26 zählt trotzdem; Tirols Vorsaison nicht.</summary>
    [Fact]
    public async Task Build_juengsteSaisonJeRegion()
    {
        _db.LeagueTournaments.Add(new LeagueTournament { Tnr = 900_000_001, Season = "2025/26", League = "Oberliga", Stage = "Liga",
            Source = LigamanagerSource.Source });
        _db.LeaguePlayers.Add(new LeaguePlayer { Tnr = 900_000_001, Team = "SK Weiler 1", Name = "Bayer, Bert", FideId = "400" });
        _db.SaveChanges();
        Profile("400", Game("2026.07.01", "1. e4 c6 2. d4 d5"));
        Profile("300", Game("2026.08.01", "1. b3 e5 2. Bb2 Nc6"));   // Tirol 2025/26: nicht mehr laufend

        var items = await LeagueAnalysisQueue.BuildAsync(_db, Now, default);

        Assert.Equal(new[] { "2026-07-01" }, items.Select(i => i.Date.ToString("yyyy-MM-dd")));
    }

    [Fact]
    public async Task Build_dieselbePartieInZweiProfilen_zaehltEinmal_StellungspartieNicht()
    {
        var same = Game("2026.09.01", "1. e4 e5 2. Nf3 Nc6");
        Profile("100", same, Game("2026.09.02", "1. e4 e5", fen: "8/8/8/8/8/8/8/K6k w - - 0 1"));
        Profile("200", same);

        var items = await LeagueAnalysisQueue.BuildAsync(_db, Now, default);

        Assert.Single(items);
        Assert.True(items[0].Opponent);
    }

    [Fact]
    public async Task Next_schonGerechnetePartie_wirdUebersprungen()
    {
        Profile("100", Game("2026.09.01", "1. e4 e5 2. Nf3 Nc6"), Game("2026.08.01", "1. d4 d5 2. c4 e6"));
        _db.GameAnalyses.Add(new GameAnalysis
        {
            UserId = Owner, Pgn = "x", Origin = GameAnalysisOrigin.League, Status = GameAnalysisStatus.Done,
            MovesHash = LeagueClubService.HashOf(new[] { "e4", "e5", "Nf3", "Nc6" }),
        });
        _db.SaveChanges();
        var queue = await _scopes.ReadyQueueAsync(Now);

        var next = await queue.NextAsync(_db, default);

        Assert.Equal(LeagueClubService.HashOf(new[] { "d4", "d5", "c4", "e6" }), next!.Value.MovesHash);
        Assert.Null(await queue.NextAsync(_db, default));   // nichts mehr offen
    }

    [Fact]
    public void DateOf_liestVolleUndHalbeDaten()
    {
        Assert.Equal(new DateOnly(2025, 3, 14), LeagueAnalysisQueue.DateOf("2025.03.14"));
        Assert.Equal(new DateOnly(2025, 1, 1), LeagueAnalysisQueue.DateOf("2025.??.??"));
        Assert.Null(LeagueAnalysisQueue.DateOf("????.??.??"));
        Assert.Null(LeagueAnalysisQueue.DateOf(null));
    }

    // ----- Im Takt: nach den Vereinspartien, vor den Meisterpartien -----

    private static IConfiguration Config() => new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
    {
        ["Encryption:Key"] = "TestEncryptionKey32CharsLong!!!!",
    }).Build();

    private GameAnalysisService Analyses() =>
        new(_db, new AnalysisJobService(_db), new CommentSetService(_db, NullLogger<CommentSetService>.Instance),
            NullLogger<GameAnalysisService>.Instance);

    [Fact]
    public async Task Tick_LigaPartieVorDerMeisterpartie_alsHintergrundarbeit()
    {
        var recent = DateTime.UtcNow.AddMonths(-1).ToString("yyyy.MM.dd");
        Profile("100", Game(recent, "1. e4 e5 2. Nf3 Nc6 3. Bb5 a6"));
        _db.LibraryGames.Add(new LibraryGame { Id = 1, SourceFile = "t.pgn", Pgn = "1. e4 e5 *", CommentedPlies = 3, MovesHash = "h1" });
        _db.SaveChanges();
        var scheduler = new MasterAnalysisScheduler(null!, new QuietHours(""), Config(),
            NullLogger<MasterAnalysisScheduler>.Instance, await _scopes.ReadyQueueAsync());

        var id = await scheduler.TickOnceAsync(_db, Analyses(), default);

        var analysis = await _db.GameAnalyses.SingleAsync(g => g.Id == id);
        Assert.Equal((GameAnalysisOrigin.League, (int?)null, Owner), (analysis.Origin, analysis.LibraryGameId, analysis.UserId));
        Assert.Equal(LeagueClubService.HashOf(new[] { "e4", "e5", "Nf3", "Nc6", "Bb5", "a6" }), analysis.MovesHash);
        Assert.All(await _db.AnalysisJobs.ToListAsync(), j => Assert.True(j.Background));
        Assert.DoesNotContain(await Analyses().ListAsync(Owner, includeSavedGames: true), a => a.Id == id);
    }

    /// <summary>Das Einreihen scheitert (Datenbank): die Partie steht nach dem nächsten Aufbau der Liste wieder an, bis dahin geht es mit
    /// der nächsten weiter.</summary>
    [Fact]
    public async Task Tick_EnqueueFails_GameComesBackWithTheNextList()
    {
        var recent = DateTime.UtcNow.AddMonths(-1);
        Profile("100", Game(recent.ToString("yyyy.MM.dd"), "1. e4 e5 2. Nf3 Nc6"), Game(recent.AddDays(-9).ToString("yyyy.MM.dd"), "1. d4 d5 2. c4 e6"));
        var queue = await _scopes.ReadyQueueAsync();
        var scheduler = new MasterAnalysisScheduler(null!, new QuietHours(""), Config(), NullLogger<MasterAnalysisScheduler>.Instance, queue);
        var failing = new BeforeSaveInterceptor(c => c.ChangeTracker.Entries<GameAnalysis>().Any(), () => throw new DbUpdateException("Datenbank weg"));
        await using (var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(_database).AddInterceptors(failing).Options))
        {
            var analyses = new GameAnalysisService(db, new AnalysisJobService(db), new CommentSetService(db, NullLogger<CommentSetService>.Instance),
                NullLogger<GameAnalysisService>.Instance);
            await Assert.ThrowsAsync<DbUpdateException>(() => scheduler.TickOnceAsync(db, analyses, default));
        }
        Assert.Empty(await _db.GameAnalyses.ToListAsync());

        var second = (await queue.NextAsync(_db, default))!.Value.MovesHash;
        Assert.Equal(LeagueClubService.HashOf(new[] { "d4", "d5", "c4", "e6" }), second);
        Assert.Null(await queue.NextAsync(_db, default));
        queue.RefreshIfDue(DateTime.UtcNow + LeagueAnalysisQueue.Refresh + TimeSpan.FromMinutes(1), default);
        await queue.Building;
        Assert.Equal(LeagueClubService.HashOf(new[] { "e4", "e5", "Nf3", "Nc6" }), (await queue.NextAsync(_db, default))!.Value.MovesHash);
        Assert.Null(await queue.NextAsync(_db, default));
    }

    private void Online(string fide, string speed, DateTime playedAt, string moves, bool white = true,
        string confidence = "sicher", string opponent = "Gegner_Online")
    {
        var account = new LeagueOnlineAccount
        {
            FideId = fide, Site = "lichess", UserName = $"user{fide}", Url = "u", Confidence = confidence,
        };
        _db.LeagueOnlineAccounts.Add(account);
        _db.SaveChanges();
        _db.LeagueOnlineGames.Add(new LeagueOnlineGame
        {
            AccountId = account.Id, FideId = fide, ExternalId = Guid.NewGuid().ToString("N"), PlayedAt = playedAt,
            Speed = speed, Rated = true, White = white, Result = "1-0", Opponent = opponent,
            Line = moves, Moves = moves, Plies = moves.Split(' ').Length,
        });
        _db.SaveChanges();
    }

    /// <summary>
    /// Zweite Quelle (2026-10-05): Online-Partien derselben Spieler, aber NUR langsamer als Blitz.
    /// Bullet und Blitz sind die grosse Mehrheit des Bestands — kaemen sie mit, rechnete der Stapel
    /// monatelang an Partien, die in Minuten gespielt wurden.
    /// </summary>
    [Fact]
    public async Task Build_OnlinePartien_nurLangsamerAlsBlitz_undEntdoppelt()
    {
        Profile("100", Game("2026.09.01", "1. e4 e5 2. Nf3 Nc6"));
        Online("100", "classical", Now.AddDays(-10), "d4 Nf6 c4 g6");
        Online("100", "correspondence", Now.AddDays(-20), "c4 e5 Nc3 Nf6");
        Online("100", "blitz", Now.AddDays(-5), "e4 c5 Nf3 d6");            // zu schnell
        Online("100", "bullet", Now.AddDays(-5), "b3 d5 Bb2 Nf6");          // zu schnell
        Online("100", "rapid", Now.AddYears(-6), "g3 d5 Bg2 Nf6");          // ausserhalb des Fensters
        Online("100", "rapid", Now.AddDays(-30), "e4 e5 Nf3 Nc6");          // dieselbe Partie wie im Profil

        var items = await LeagueAnalysisQueue.BuildAsync(_db, Now, default);

        // Profilpartie + zwei langsame Online-Partien; die doppelte zaehlt einmal, die schnellen und die alte gar nicht.
        Assert.Equal(3, items.Count);
        Assert.Contains(items, i => i.Pgn.Contains("d4 Nf6") && i.Pgn.Contains("[Event \"lichess classical\"]"));
        Assert.Contains(items, i => i.Pgn.Contains("c4 e5") && i.Pgn.Contains("correspondence"));
        Assert.DoesNotContain(items, i => i.Pgn.Contains("e4 c5") || i.Pgn.Contains("b3 d5") || i.Pgn.Contains("g3 d5"));
        Assert.All(items, i => Assert.True(i.Opponent));   // Spieler 100 ist Gegner der naechsten Runde
    }

    /// <summary>Farben und Nummern: der Provider bekommt ein PGN, das ein Parser auch als Partie liest.</summary>
    [Fact]
    public async Task Build_OnlinePartie_traegtFarbenUndZugnummern()
    {
        Online("200", "rapid", Now.AddDays(-3), "e4 e5 Nf3 Nc6 Bb5", white: false, opponent: "Weisser");

        var items = await LeagueAnalysisQueue.BuildAsync(_db, Now, default);

        var pgn = Assert.Single(items).Pgn;
        Assert.Contains("[White \"Weisser\"]", pgn);
        Assert.Contains("[Black \"user200\"]", pgn);
        Assert.Contains("1. e4 e5 2. Nf3 Nc6 3. Bb5", pgn);
        Assert.Equal("1. e4 e5 2. Nf3", LeagueAnalysisQueue.Numbered(["e4", "e5", "Nf3"]));
    }

    // ----- Aufbau im Hintergrund (2026-12-21) -----

    private static readonly string[] E4 = ["e4", "e5", "Nf3", "Nc6"], D4 = ["d4", "d5", "c4", "e6"];

    [Fact]
    public async Task Refresh_waehrendDesAufbaus_giltDieAlteListe_undEsLaeuftNurEiner()
    {
        Profile("100", Game("2026.09.01", "1. e4 e5 2. Nf3 Nc6"), Game("2026.08.01", "1. d4 d5 2. c4 e6"));
        var queue = await _scopes.ReadyQueueAsync(Now);
        Assert.True(queue.RefreshIfDue(Now.AddMinutes(59), default));   // noch nicht fällig
        Assert.Equal(1, _scopes.Created);

        _scopes.Gate.Reset();
        for (var i = 0; i < 5; i++) Assert.True(queue.RefreshIfDue(Now.AddHours(1).AddMinutes(i), default));
        Assert.False(queue.Building.IsCompleted);
        Assert.Equal(LeagueClubService.HashOf(E4), (await queue.NextAsync(_db, default))!.Value.MovesHash);   // aus der alten

        _scopes.Gate.Set();
        await queue.Building;
        Assert.Equal(2, _scopes.Created);
        // die neue Liste bietet nicht noch einmal an, was schon vergeben ist
        Assert.Equal(LeagueClubService.HashOf(D4), (await queue.NextAsync(_db, default))!.Value.MovesHash);
    }

    [Fact]
    public async Task Refresh_gescheitert_behaeltDieAlteListe_undVersuchtEsSpaeterWieder()
    {
        Profile("100", Game("2026.09.01", "1. e4 e5 2. Nf3 Nc6"));
        var log = new CapturingLogger<LeagueAnalysisQueue>();
        var queue = new LeagueAnalysisQueue(_scopes, log);
        queue.RefreshIfDue(Now, default);
        await queue.Building;
        var info = Assert.Single(log.Events);
        Assert.Equal((LogLevel.Information, 1, 1, 0), (info.Level, info.State["Games"], info.State["Parsed"], info.State["Cached"]));

        _scopes.Fail = true;
        var due = Now + LeagueAnalysisQueue.Refresh;
        Assert.True(queue.RefreshIfDue(due, default));
        await queue.Building;
        Assert.Equal(LogLevel.Error, log.Events[^1].Level);
        Assert.True(queue.RefreshIfDue(due.AddMinutes(1), default));   // Pause nach dem Fehler
        Assert.Equal(2, _scopes.Created);
        Assert.NotNull(await queue.NextAsync(_db, default));

        _scopes.Fail = false;
        queue.RefreshIfDue(due + LeagueAnalysisQueue.RetryAfter + TimeSpan.FromMinutes(1), default);
        await queue.Building;
        Assert.Equal((LogLevel.Information, 0, 1), (log.Events[^1].Level, log.Events[^1].State["Parsed"], log.Events[^1].State["Cached"]));
    }

    [Fact]
    public async Task Refresh_beimHerunterfahren_brichtStillAb()
    {
        var log = new CapturingLogger<LeagueAnalysisQueue>();
        var queue = new LeagueAnalysisQueue(_scopes, log);
        using var stopping = new CancellationTokenSource();
        _scopes.Gate.Reset();
        Assert.False(queue.RefreshIfDue(Now, stopping.Token));
        stopping.Cancel();
        _scopes.Gate.Set();

        await queue.Building;

        Assert.Empty(log.Events);
        Assert.False(queue.RefreshIfDue(Now, stopping.Token));
        await queue.Building;
    }

    /// <summary>Nach einem Neustart: solange die ERSTE Liste entsteht, kommt keine Meisterpartie vor die Liga-Partien.</summary>
    [Fact]
    public async Task Tick_ersteListeNochNichtFertig_ziehtKeineMeisterpartieVor()
    {
        var recent = DateTime.UtcNow.AddMonths(-1).ToString("yyyy.MM.dd");
        Profile("100", Game(recent, "1. e4 e5 2. Nf3 Nc6"));
        _db.LibraryGames.Add(new LibraryGame { Id = 1, SourceFile = "t.pgn", Pgn = "1. e4 e5 *", CommentedPlies = 3, MovesHash = "h1" });
        _db.SaveChanges();
        var queue = new LeagueAnalysisQueue(_scopes, NullLogger<LeagueAnalysisQueue>.Instance);
        var scheduler = new MasterAnalysisScheduler(null!, new QuietHours(""), Config(), NullLogger<MasterAnalysisScheduler>.Instance, queue);
        _scopes.Gate.Reset();

        Assert.Null(await scheduler.TickOnceAsync(_db, Analyses(), default));
        Assert.Empty(_db.GameAnalyses);

        _scopes.Gate.Set();
        await queue.Building;
        var id = await scheduler.TickOnceAsync(_db, Analyses(), default);
        Assert.Equal(GameAnalysisOrigin.League, (await _db.GameAnalyses.SingleAsync(g => g.Id == id)).Origin);
    }

    // ----- Nachgespielt wird nur, was drankommt (1.190.2) -----

    /// <summary>Das eingereihte PGN und der Schlüssel sind wie vor dem Umbau: PGN mit Schachzeichen, Schlüssel der Liste ohne,
    /// MovesHash mit — die fertigen Analysen auf Prod tragen genau diesen.</summary>
    [Fact]
    public async Task Next_OnlinePartie_traegtSchachzeichen_undDenselbenMovesHash()
    {
        Online("200", "rapid", new DateTime(2026, 10, 2, 9, 0, 0, DateTimeKind.Utc), "e4 f5 Qh5 g6 Qxg6 hxg6", white: false, opponent: "Weisser");
        var queue = await _scopes.ReadyQueueAsync(Now);
        var bare = Assert.Single(await LeagueAnalysisQueue.BuildAsync(_db, Now, default));

        var next = (await queue.NextAsync(_db, default))!.Value;

        Assert.Equal("[Event \"lichess rapid\"]\n[Site \"lichess\"]\n[Date \"2026.10.02\"]\n[White \"Weisser\"]\n[Black \"user200\"]\n[Result \"1-0\"]\n"
            + "\n1. e4 f5 2. Qh5+ g6 3. Qxg6+ hxg6\n", next.Item.Pgn);
        Assert.Equal(LeagueClubService.HashOf(["e4", "f5", "Qh5", "g6", "Qxg6", "hxg6"]), next.Item.Key);
        Assert.Equal(bare.Key, next.Item.Key);
        Assert.Equal(LeagueClubService.HashOf(["e4", "f5", "Qh5+", "g6", "Qxg6+", "hxg6"]), next.MovesHash);
        Assert.NotEqual(next.Item.Key, next.MovesHash);
    }

    /// <summary>Unspielbar oder mit einem Zug, den das Brett nicht kennt: der Text bleibt, wie er war.</summary>
    [Fact]
    public void WithCheckMarks_unspielbar_bleibtUnveraendert()
    {
        const string pgn = "[Event \"x\"]\n\n1. e4 e5 2. Ke8 Nc6\n";
        Assert.Equal(pgn, LeagueAnalysisQueue.WithCheckMarks(pgn));
    }

    private void Analysis(GameAnalysisOrigin origin, GameAnalysisStatus status, string moves, string? engine = null)
    {
        LeagueClubGame? club = null;
        var hash = LeagueClubService.HashOf(moves.Split(' ').Where(t => !t.EndsWith('.')).ToList());
        if (origin == GameAnalysisOrigin.Club)
            _db.LeagueClubGames.Add(club = new LeagueClubGame { ClubId = 1, White = "W", Black = "B", Year = 2026, MovesHash = hash, Pgn = moves + " *" });
        _db.SaveChanges();
        _db.GameAnalyses.Add(new GameAnalysis { UserId = Owner, Pgn = moves + " *", Origin = origin, Status = status, EngineId = engine,
            LeagueClubGameId = club?.Id, MovesHash = club is null ? hash : null });
        _db.SaveChanges();
    }

    /// <summary>Gerechnete Partien (Liga oder Verein, auch mit Schachzeichen im Schlüssel) überspringt schon die Liste: der
    /// Durchlauf spielt sie nicht nach und fragt die Datenbank nicht — ohne sie bleibt er stumm, wenn die Analysen weg sind.</summary>
    [Fact]
    public async Task Next_gerechnetePartien_ohneNachspielenUebersprungen_gescheiterteWiederAngeboten()
    {
        Profile("100", Game("2026.09.05", "1. e4 d5 2. Bb5 c6"), Game("2026.09.04", "1. d4 e6 2. c4 Bb4+"),
            Game("2026.09.03", "1. c4 e5 2. Nc3 Nf6"), Game("2026.09.02", "1. f4 d5 2. Nf3 g6"));
        Analysis(GameAnalysisOrigin.League, GameAnalysisStatus.Done, "1. e4 d5 2. Bb5+ c6");
        Analysis(GameAnalysisOrigin.Club, GameAnalysisStatus.Pending, "1. d4 e6 2. c4 Bb4+");
        Analysis(GameAnalysisOrigin.League, GameAnalysisStatus.Failed, "1. c4 e5 2. Nc3 Nf6");
        Analysis(GameAnalysisOrigin.Club, GameAnalysisStatus.Done, "1. f4 d5 2. Nf3 g6", engine: "lc0");   // zweite Engine zählt nicht

        Assert.Equal(new[] { LeagueClubService.HashOf(["e4", "d5", "Bb5", "c6"]), LeagueClubService.HashOf(["d4", "e6", "c4", "Bb4"]) }.Order(),
            (await LeagueAnalysisQueue.AnalyzedKeysAsync(_db, default)).Order());

        var queue = await _scopes.ReadyQueueAsync(Now);
        // Beweis: sind die Zeilen weg, könnte die Einzelprüfung sie nicht mehr finden — übersprungen werden sie trotzdem.
        _db.GameAnalyses.RemoveRange(_db.GameAnalyses.Where(a => a.Status != GameAnalysisStatus.Failed && a.EngineId == null));
        _db.SaveChanges();

        Assert.Equal(LeagueClubService.HashOf(["c4", "e5", "Nc3", "Nf6"]), (await queue.NextAsync(_db, default))!.Value.MovesHash);
        Assert.Equal(LeagueClubService.HashOf(["f4", "d5", "Nf3", "g6"]), (await queue.NextAsync(_db, default))!.Value.MovesHash);
        Assert.Null(await queue.NextAsync(_db, default));
    }

    /// <summary>Was erst NACH dem Vorabladen gerechnet wurde, hält die Prüfung vor dem Einreihen auf.</summary>
    [Fact]
    public async Task Next_nachDemVorabladenGerechnet_prueftDieDatenbank()
    {
        Profile("100", Game("2026.09.05", "1. e4 d5 2. Bb5 c6"));
        var queue = await _scopes.ReadyQueueAsync(Now);
        Analysis(GameAnalysisOrigin.Club, GameAnalysisStatus.Done, "1. e4 d5 2. Bb5+ c6");

        Assert.Null(await queue.NextAsync(_db, default));
    }

    // ----- Zwischenspeicher -----

    /// <summary>Unverändert, geändert, neu und entfernt, in Profilen wie online: der Aufbau mit Zwischenspeicher liefert
    /// dieselbe Liste wie ein voller, zerlegt aber nur das Nötige und vergisst, was es nicht mehr gibt.</summary>
    [Fact]
    public async Task Build_mitZwischenspeicher_liefertDasselbeWieEinVollerAufbau()
    {
        var shared = Game("2026.09.01", "1. e4 e5 2. Nf3 Nc6");
        Profile("100", shared, Game("2026.08.01", "1. d4 d5 2. c4 e6"));
        Profile("200", shared, Game("2026.07.01", "1. c4 e5 2. Nc3 Nf6"), Game("2021.10.20", "1. g3 d5 2. Bg2 Nf6"));
        Online("100", "classical", Now.AddDays(-10), "e4 d5 Bb5 c6");   // 2. Bb5+ gibt Schach
        Online("200", "rapid", Now.AddDays(-20), "f4 d5 Nf3 g6");
        Online("200", "rapid", Now.AddDays(-30), "b3 e5 Bb2 Nc6");

        var (first, cache, fresh) = await LeagueAnalysisQueue.BuildAsync(_db, Now, new(), default);
        Assert.Equal((7, 7), (first.Count, fresh));

        // nichts geändert
        var (same, cache2, none) = await LeagueAnalysisQueue.BuildAsync(_db, Now.AddHours(1), cache, default);
        Assert.Equal(first, same);
        Assert.Equal(0, none);

        // Profil 100: eine Partie weg (die gemeinsame, Profil 200 trägt sie weiter), eine korrigiert; Runde 2 gespielt → Gegner ist jetzt Hall (200)
        var profile = await _db.LeaguePlayerProfiles.SingleAsync(p => p.FideId == "100");
        profile.Pgn = Game("2026.08.01", "1. d4 d5 2. c4 c6");
        profile.UpdatedAt = Now;
        (await _db.LeagueMatches.SingleAsync(m => m.Round == 2)).HomePts = 3;
        // online: ein Konto weg, eines mit einer Partie mehr (wie nach einem Abruf: Merker und Anzahl wandern mit)
        var online = await _db.LeagueOnlineGames.Include(g => g.Account).OrderBy(g => g.Id).ToListAsync();
        _db.LeagueOnlineGames.Add(new LeagueOnlineGame { AccountId = online[1].AccountId, FideId = "200", ExternalId = "neu", PlayedAt = Now,
            Speed = "rapid", White = true, Result = "0-1", Opponent = "Neu", Line = "d4 f5 c4 e6", Moves = "d4 f5 c4 e6", Plies = 4 });
        online[1].Account.GameCount++;
        _db.LeagueOnlineAccounts.Remove(online[2].Account);
        _db.LeagueOnlineGames.Remove(online[2]);
        _db.SaveChanges();

        var later = Now.AddDays(30);   // die Partie vom Oktober 2021 fällt dabei aus dem Fenster
        var (items, cache3, parsed) = await LeagueAnalysisQueue.BuildAsync(_db, later, cache2, default);

        Assert.Equal(await LeagueAnalysisQueue.BuildAsync(_db, later, default), items);
        Assert.Equal(6, items.Count);
        Assert.Equal(3, parsed);   // die korrigierte Profilpartie und die zwei Partien des geänderten Kontos
        Assert.Contains(items, i => i.Pgn.Contains("[Result \"0-1\"]"));
        Assert.True(items.Single(i => i.Key == LeagueClubService.HashOf(E4)).Opponent);
        Assert.DoesNotContain(items, i => i.Key == LeagueClubService.HashOf(D4) || i.Pgn.Contains("b3 e5") || i.Pgn.Contains("g3 d5"));
        Assert.Equal(2, cache3.Online.Count);

        // Unverändertes Konto: seine Partien kommen aus dem Speicher, nicht aus der Datenbank — sonst fehlte hier die gelöschte Zeile.
        _db.LeagueOnlineGames.Remove(online[0]);
        _db.SaveChanges();
        var (cached, _, again) = await LeagueAnalysisQueue.BuildAsync(_db, later, cache3, default);
        Assert.Equal(items, cached);
        Assert.Equal(0, again);

        // Spieler nicht mehr gemeldet → auch sein Profil raus
        _db.LeaguePlayers.Remove(await _db.LeaguePlayers.SingleAsync(p => p.FideId == "100"));
        _db.SaveChanges();
        var (_, cache4, _) = await LeagueAnalysisQueue.BuildAsync(_db, later, cache3, default);
        Assert.Equal(new[] { "200" }, cache4.Profiles.Keys);
        Assert.Equal("200", Assert.Single(cache4.Online.Values).State.FideId);
    }
}
