using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Data;
using RookHub.Api.DTOs;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.League;
using RookHub.Api.Services.Engines;
using RookHub.Api.Services.Games;
using RookHub.Api.Services.Library;
using RookHub.Api.Tests.Games;
using RookHub.Api.DTOs.League;
using RookHub.Api.DTOs.Engines;

namespace RookHub.Api.Tests.Library;

/// <summary>
/// Meisterpartien im Hintergrund analysieren (2026-09-28): „zu den gleichen Zeiten wie die Übersetzung, auf allen
/// Direktengines, aber wenn ein anderer Auftrag reinkommt, hat der Vorrang".
/// </summary>
public class MasterAnalysisSchedulerTests : IDisposable
{
    private const int Owner = 5;
    private const int Viewer = 7;
    private readonly AppDbContext _db;

    // 10 bzw. 20 Halbzuege.
    private const string Short = "[White \"Morphy\"]\n[Black \"Duke\"]\n[Result \"*\"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 *";
    private const string Longer = "[White \"Kasparov\"]\n[Black \"Karpov\"]\n[Result \"*\"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 6. Re1 b5 7. Bb3 d6 8. c3 O-O 9. h3 Nb8 10. d4 Nbd7 *";

    public MasterAnalysisSchedulerTests()
    {
        _db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        _db.AppUsers.Add(new AppUser { Id = Owner, Username = "kahalm", PasswordHash = "x", IsAdmin = true });
        _db.AppUsers.Add(new AppUser { Id = Viewer, Username = "gast", PasswordHash = "x" });
        var cred = new LichessEngineCredential { UserId = Owner, EncryptedToken = "enc", ShareAsHouseEngine = true };
        cred.SetBackgroundEngines(Enumerable.Range(1, 16).Select(i => $"rhe_t{i}"));
        _db.LichessEngineCredentials.Add(cred);
        _db.SaveChanges();
    }

    public void Dispose() => _db.Dispose();

    private static IConfiguration Config() => new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
    {
        ["Encryption:Key"] = "TestEncryptionKey32CharsLong!!!!",
    }).Build();

    private GameAnalysisService Analyses(QuietHours? quiet = null) =>
        new(_db, new AnalysisJobService(_db),
            new CommentSetService(_db, NullLogger<CommentSetService>.Instance),
            NullLogger<GameAnalysisService>.Instance, quiet: quiet);

    /// <summary>Mit fertiger, leerer Liga-Liste: ohne Liga im Bestand sind sofort die Meisterpartien dran.</summary>
    private static MasterAnalysisScheduler Scheduler(QuietHours quiet) =>
        new(null!, quiet, Config(), NullLogger<MasterAnalysisScheduler>.Instance,
            new RookHub.Api.Tests.League.LeagueQueueScopes("ohne-liga").ReadyQueueAsync().GetAwaiter().GetResult());

    private static readonly QuietHours Never = new("");

    /// <summary>Montag 28.09.2026, 10:00 in Wien — mitten in der Sperrzeit.</summary>
    private static QuietHours WorkingHours() => new(QuietHours.DefaultSpec, "Europe/Vienna",
        new QuietHoursTests.ManualTime { Now = new DateTimeOffset(2026, 9, 28, 8, 0, 0, TimeSpan.Zero) });

    private LibraryGame Library(int id, string pgn = Short, int? commented = 3, LibraryGameStatus status = LibraryGameStatus.New)
    {
        var g = new LibraryGame { Id = id, SourceFile = "t.pgn", Pgn = pgn, White = "W", Black = "B", CommentedPlies = commented,
            Status = status, MovesHash = $"h{id}" };
        _db.LibraryGames.Add(g);
        _db.SaveChanges();
        return g;
    }

    [Fact]
    public async Task Tick_nimmtDieErsteKommentiertePartie_alsHintergrundarbeitAufDerHausEngine()
    {
        Library(1, commented: null);   // unkommentiert — kommt erst spaeter
        Library(2);
        Library(3);

        var id = await Scheduler(Never).TickOnceAsync(_db, Analyses(), default);

        var analysis = await _db.GameAnalyses.Include(g => g.Positions).SingleAsync(g => g.Id == id);
        Assert.Equal(2, analysis.LibraryGameId);
        Assert.Equal(GameAnalysisOrigin.Library, analysis.Origin);
        Assert.Equal(Owner, analysis.UserId);
        Assert.False(analysis.IsPublic);   // NICHT in den Punktepartie-Bestand
        Assert.Equal(GameAnalysisDefaults.GuessTargetDepth, analysis.TargetDepth);
        var jobs = await _db.AnalysisJobs.ToListAsync();
        Assert.NotEmpty(jobs);
        Assert.All(jobs, j => Assert.True(j.Background));   // weicht jedem anderen Auftrag
    }

    [Fact]
    public async Task Tick_HausEngine_nachDerselbenRegelWieEngineOwnerResolver_LeereListeZaehltNicht()
    {
        // A4-011: Der Takt bestimmte den Besitzer eigen (Spalte nicht leer) statt über EngineOwnerResolver (mindestens
        // eine Engine). Ein Admin mit kleinerer Id und einer Liste ohne Engine („ , “) blockierte so die Haus-Engine.
        _db.AppUsers.Add(new AppUser { Id = 3, Username = "leer", PasswordHash = "x", IsAdmin = true });
        _db.LichessEngineCredentials.Add(new LichessEngineCredential { UserId = 3, EncryptedToken = "enc", ShareAsHouseEngine = true,
            BackgroundEngineIds = " , " });
        await _db.SaveChangesAsync();
        Library(1);

        var id = await Scheduler(Never).TickOnceAsync(_db, Analyses(), default);

        Assert.NotNull(id);
        Assert.Equal(Owner, (await _db.GameAnalyses.SingleAsync(g => g.Id == id)).UserId);
        Assert.Equal(Owner, (await EngineOwnerResolver.HouseOwnerAsync(_db, default))?.UserId);
    }

    [Fact]
    public async Task Tick_legtNachwieNeueAn_bisAlleEnginesArbeitHaben()
    {
        Library(1); Library(2); Library(3);   // je 10 Halbzuege, 16 Engines
        var scheduler = Scheduler(Never);
        var svc = Analyses();

        Assert.NotNull(await scheduler.TickOnceAsync(_db, svc, default));   // 10 offen < 16
        Assert.NotNull(await scheduler.TickOnceAsync(_db, svc, default));   // 20 offen ≥ 16 danach
        Assert.Null(await scheduler.TickOnceAsync(_db, svc, default));      // genug Arbeit da
        Assert.Equal(new int?[] { 1, 2 }, await _db.GameAnalyses.OrderBy(g => g.Id).Select(g => g.LibraryGameId).ToListAsync());
    }

    [Fact]
    public async Task Tick_ueberspringtAussortierte_Dubletten_undSchonAnalysierte_danachDieUnkommentierten()
    {
        Library(1, status: LibraryGameStatus.Rejected);
        Library(2, status: LibraryGameStatus.Duplicate);
        Library(3);
        Library(4, status: LibraryGameStatus.OnDemand);
        Library(5, commented: 0);
        _db.GameAnalyses.Add(new GameAnalysis { UserId = Viewer, Title = "schon da", Pgn = Short, LibraryGameId = 3,
            Status = GameAnalysisStatus.Done });
        await _db.SaveChangesAsync();

        var id = await Scheduler(Never).TickOnceAsync(_db, Analyses(), default);
        Assert.Equal(5, (await _db.GameAnalyses.SingleAsync(g => g.Id == id)).LibraryGameId);
    }

    [Fact]
    public async Task Tick_inDerSperrzeit_legtNichtsAn()
    {
        Library(1);
        Assert.Null(await Scheduler(WorkingHours()).TickOnceAsync(_db, Analyses(), default));
        Assert.Empty(_db.GameAnalyses);
    }

    [Fact]
    public async Task Sperrzeit_eineLaufendeMeisterpartieReihtNichtsEin_eineEigenePartieSchon()
    {
        var quiet = Analyses(WorkingHours());
        var master = await quiet.CreateLibraryBatchAsync(Owner, Library(1).Id, Short, "Meister");
        Assert.Empty(_db.AnalysisJobs);                        // steht still bis 17:00

        var own = await quiet.CreateAsync(Owner, new() { Pgn = Longer, TargetDepth = 20, MultiPv = 1 });
        Assert.NotEmpty(await _db.GameAnalysisPositions.Where(p => p.GameAnalysisId == own.Id && p.AnalysisJobId != null).ToListAsync());
        Assert.NotEqual(master.Id, own.Id);
    }

    [Fact]
    public async Task Tick_unspielbaresPgn_wirdUebersprungen_derStapelLaeuftWeiter()
    {
        Library(1, pgn: "kein PGN");
        Library(2);
        var scheduler = Scheduler(Never);
        var svc = Analyses();

        Assert.Null(await scheduler.TickOnceAsync(_db, svc, default));        // 1 unspielbar
        var id = await scheduler.TickOnceAsync(_db, svc, default);
        Assert.Equal(2, (await _db.GameAnalyses.SingleAsync(g => g.Id == id)).LibraryGameId);
    }

    [Fact]
    public async Task EigenePartieDesBesitzers_wartetNichtAufDieMeisterpartien()
    {
        var svc = Analyses();
        await svc.CreateLibraryBatchAsync(Owner, Library(1, Longer).Id, Longer, "Meister");   // 20 offene Stellungen

        var own = await svc.CreateAsync(Owner, new() { Pgn = Short, TargetDepth = 20, MultiPv = 1 });

        var jobs = await _db.GameAnalysisPositions.Where(p => p.GameAnalysisId == own.Id && p.AnalysisJobId != null).CountAsync();
        Assert.Equal(11, jobs);   // sofort eingereiht, nicht hinter der aelteren Meisterpartie
        Assert.All(await _db.AnalysisJobs.Where(j => _db.GameAnalysisPositions.Any(p => p.GameAnalysisId == own.Id && p.AnalysisJobId == j.Id)).ToListAsync(),
            j => Assert.False(j.Background));
    }

    [Fact]
    public async Task Meisterpartie_istFuerAlleLesbar_aberInKeinerListe()
    {
        var svc = Analyses();
        var master = await svc.CreateLibraryBatchAsync(Owner, Library(1).Id, Short, "Meister");

        Assert.NotNull(await svc.GetPlayableHeadAsync(Viewer, master.Id));      // fremder Nutzer darf oeffnen
        Assert.DoesNotContain(await svc.ListAsync(Owner, includeSavedGames: true), a => a.Id == master.Id);
        Assert.DoesNotContain(await svc.ListPublicAsync(), a => a.Id == master.Id);
    }

    [Fact]
    public async Task AngeforderteMeisterpartie_nutztDieStapelAnalyse_stattNeuZuRechnen()
    {
        var svc = Analyses();
        var game = Library(1);
        var master = await svc.CreateLibraryBatchAsync(Owner, game.Id, Short, "Meister");
        var library = TestServices.LibraryGames(_db, svc);

        var result = await library.RequestAsync(Viewer, game.Id);

        Assert.True(result.AlreadyPlayable);
        Assert.Equal(master.Id, result.Analysis!.Id);
        Assert.Single(_db.GameAnalyses);
    }

    // ── Vereinspartien (LeagueHub-Vereins-Datenbank) ────────────────

    private LeagueClubGame ClubGame(string pgn = Short)
    {
        var g = new LeagueClubGame { ClubId = TestClubs.HomeId, White = "Morphy", Black = "Duke", Pgn = pgn, Plies = 10, Year = 2025,
            MovesHash = Guid.NewGuid().ToString("N") };
        _db.LeagueClubGames.Add(g);
        _db.SaveChanges();
        return g;
    }

    [Fact]
    public async Task Tick_nimmtDieVereinspartieVorDerMeisterpartie_alsHintergrundarbeit()
    {
        Library(1);
        var club = ClubGame();

        var id = await Scheduler(Never).TickOnceAsync(_db, Analyses(), default);

        var analysis = await _db.GameAnalyses.SingleAsync(g => g.Id == id);
        Assert.Equal((GameAnalysisOrigin.Club, (int?)club.Id, (int?)null, Owner),
            (analysis.Origin, analysis.LeagueClubGameId, analysis.LibraryGameId, analysis.UserId));
        Assert.Equal("Morphy – Duke", analysis.Title);
        Assert.Equal(GameAnalysisDefaults.GuessTargetDepth, analysis.TargetDepth);
        var jobs = await _db.AnalysisJobs.ToListAsync();
        Assert.NotEmpty(jobs);
        Assert.All(jobs, j => Assert.True(j.Background));
    }

    [Fact]
    public async Task Tick_eineNeuHochgeladeneVereinspartie_kommtBeimNaechstenTaktDran()
    {
        Library(1); Library(2);
        var scheduler = Scheduler(Never);
        var svc = Analyses();

        var first = await scheduler.TickOnceAsync(_db, svc, default);    // Meisterpartie 1, 10 offen < 16
        var club = ClubGame();
        var second = await scheduler.TickOnceAsync(_db, svc, default);   // die Vereinspartie, nicht Meisterpartie 2

        Assert.Equal(1, (await _db.GameAnalyses.SingleAsync(g => g.Id == first)).LibraryGameId);
        Assert.Equal(club.Id, (await _db.GameAnalyses.SingleAsync(g => g.Id == second)).LeagueClubGameId);
        Assert.Null(await scheduler.TickOnceAsync(_db, svc, default));   // 20 offen ≥ 16 — beide Sorten zählen
    }

    [Fact]
    public async Task Tick_unspielbareVereinspartie_wirdUebersprungen_danachDieMeisterpartie()
    {
        ClubGame("kein PGN");
        Library(1);
        var scheduler = Scheduler(Never);
        var svc = Analyses();

        Assert.Null(await scheduler.TickOnceAsync(_db, svc, default));
        var id = await scheduler.TickOnceAsync(_db, svc, default);
        Assert.Equal(1, (await _db.GameAnalyses.SingleAsync(g => g.Id == id)).LibraryGameId);
    }

    [Fact]
    public async Task Vereinspartie_istNichtFuerAlleLesbar_undInKeinerListe()
    {
        var svc = Analyses();
        var dto = await svc.CreateClubBatchAsync(Owner, ClubGame().Id, Short);

        Assert.Null(await svc.GetPlayableHeadAsync(Viewer, dto.Id));   // die Vereins-Datenbank ist nicht öffentlich
        Assert.DoesNotContain(await svc.ListAsync(Owner, includeSavedGames: true), a => a.Id == dto.Id);
        Assert.DoesNotContain(await svc.ListPublicAsync(), a => a.Id == dto.Id);
        Assert.NotEmpty(_db.AnalysisJobs);
        Assert.Empty(await new AnalysisJobService(_db).ListAsync(Owner));
    }

    [Fact]
    public async Task Tick_Vereinspartie_wartetNichtAufLaufendenBestand()
    {
        Library(1); Library(2);
        var scheduler = Scheduler(Never);
        var svc = Analyses();
        Assert.NotNull(await scheduler.TickOnceAsync(_db, svc, default));   // 10 offen
        Assert.NotNull(await scheduler.TickOnceAsync(_db, svc, default));   // 20 offen ≥ 16: der Bestand ist voll
        Assert.Null(await scheduler.TickOnceAsync(_db, svc, default));

        var club = ClubGame();
        var id = await scheduler.TickOnceAsync(_db, svc, default);

        Assert.Equal(club.Id, (await _db.GameAnalyses.SingleAsync(g => g.Id == id)).LeagueClubGameId);
    }

    [Fact]
    public async Task Sperrzeit_angeforderteZusammenfassung_legtDieAnalyseSofortAn()
    {
        var game = ClubGame();
        _db.ClubGameSummaries.Add(new ClubGameSummary { ClubGameId = game.Id, Status = ClubGameSummaryStatus.Requested, RequestedAt = DateTime.UtcNow });
        _db.SaveChanges();
        var quiet = WorkingHours();

        var id = await Scheduler(quiet).TickOnceAsync(_db, Analyses(quiet), default);

        var a = await _db.GameAnalyses.SingleAsync(g => g.Id == id);
        Assert.Equal(game.Id, a.LeagueClubGameId);
        Assert.True(a.Expedited);
        Assert.NotEmpty(_db.AnalysisJobs);
        Assert.All(_db.AnalysisJobs, j => Assert.False(j.Batch));
        // Vorgezogen heißt „Waiting“ (1), nie „Interactive“ (0) — Befund 29.11.2026.
        Assert.All(_db.AnalysisJobs, j => Assert.Equal(JobPriority.Waiting, j.Priority));
        Assert.All(_db.AnalysisJobs, j => Assert.True(j.Background));
    }

    [Fact]
    public async Task Sperrzeit_eigeneZusammenfassungAnEinemVerweis_legtDieAnalyseSofortAn_aufStufeWaiting()
    {
        var game = ClubGame();
        var saved = new SavedGame { UserId = Viewer, Source = "pgn", Pgn = Short, LeagueClubGameId = game.Id };
        _db.SavedGames.Add(saved);
        _db.SaveChanges();
        _db.OwnGameSummaries.Add(new OwnGameSummary { SavedGameId = saved.Id, UserId = Viewer, Status = ClubGameSummaryStatus.Requested, RequestedAt = DateTime.UtcNow });
        _db.SaveChanges();
        var quiet = WorkingHours();

        var id = await Scheduler(quiet).TickOnceAsync(_db, Analyses(quiet), default);

        Assert.True((await _db.GameAnalyses.SingleAsync(g => g.Id == id)).Expedited);
        Assert.All(_db.AnalysisJobs, j => Assert.Equal(JobPriority.Waiting, j.Priority));
    }

    /// <summary>Seit 1.051.5: ein bloßer Eintrag in „Meine Partien" zieht nicht mehr vor — der normale Stapel legt die
    /// Analyse an (außerhalb der Sperrzeit, Stufe ClubNew).</summary>
    [Fact]
    public async Task Sperrzeit_EintragInMeinenPartien_ziehtNichtMehrVor()
    {
        var game = ClubGame();
        _db.SavedGames.Add(new SavedGame { UserId = Viewer, Source = "pgn", Pgn = Short, LeagueClubGameId = game.Id });
        _db.SaveChanges();
        var quiet = WorkingHours();

        Assert.Null(await Scheduler(quiet).TickOnceAsync(_db, Analyses(quiet), default));
        Assert.Empty(_db.GameAnalyses);

        var id = await Scheduler(Never).TickOnceAsync(_db, Analyses(), default);
        var a = await _db.GameAnalyses.SingleAsync(g => g.Id == id);
        Assert.Equal(game.Id, a.LeagueClubGameId);
        Assert.False(a.Expedited);
        Assert.All(_db.AnalysisJobs, j => Assert.Equal(JobPriority.ClubNew, j.Priority));
        Assert.All(_db.AnalysisJobs, j => Assert.True(j.Batch));
    }

    /// <summary>Befund 29.11.2026: ein Massen-Upload verknüpfte 166 Kopien mit neuen Vereinspartien → ~100 Analysen
    /// vorgezogen, ~400 Aufträge auf Stufe 0. Jetzt: keine einzige Stufe-0-Arbeit — alles als Stapel auf Stufe ClubNew.</summary>
    [Fact]
    public async Task MassenUpload_vieleVerknuepfteKopien_keinAuftragAufStufeInteractive()
    {
        for (var i = 0; i < 12; i++)
        {
            var game = ClubGame();
            _db.SavedGames.Add(new SavedGame { UserId = Viewer, Source = "pgn", Pgn = Short, LeagueClubGameId = game.Id });
        }
        _db.SaveChanges();
        var scheduler = Scheduler(Never);
        var svc = Analyses();

        for (var i = 0; i < 12; i++) await scheduler.TickOnceAsync(_db, svc, default);

        Assert.NotEmpty(_db.AnalysisJobs);
        Assert.DoesNotContain(_db.AnalysisJobs, j => j.Priority == JobPriority.Interactive || !j.Background);
        Assert.DoesNotContain(_db.GameAnalyses, a => a.Expedited);
        Assert.All(_db.AnalysisJobs, j => Assert.Equal(JobPriority.ClubNew, j.Priority));
    }

    /// <summary>Interaktives „Analysieren" bleibt Stufe 0 und kommt vor jeder vorgezogenen Vereinspartie dran.</summary>
    [Fact]
    public async Task InteraktiverAuftrag_kommtVorDerVorgezogenenVereinspartie()
    {
        var game = ClubGame();
        _db.ClubGameSummaries.Add(new ClubGameSummary { ClubGameId = game.Id, Status = ClubGameSummaryStatus.Requested, RequestedAt = DateTime.UtcNow });
        _db.SaveChanges();
        Assert.NotNull(await Scheduler(Never).TickOnceAsync(_db, Analyses(), default));
        var engine = (await _db.AnalysisJobs.OrderBy(j => j.Id).FirstAsync()).EngineId;

        var jobs = new AnalysisJobService(_db);
        var interactive = await jobs.CreateAsync(Owner, new CreateAnalysisJobRequest
        {
            Fen = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1", TargetDepth = 20, MultiPv = 1, EngineId = engine,
        }, remember: false);

        Assert.Equal(JobPriority.Interactive, (await _db.AnalysisJobs.SingleAsync(j => j.Id == interactive.Id)).Priority);
        var next = await jobs.PickNextForEngineAsync(engine, DateTime.UtcNow.AddMinutes(1));
        Assert.Equal(interactive.Id, next!.Id);
    }

    [Fact]
    public async Task Sperrzeit_VereinspartieOhneWartenden_bleibtImStapel()
    {
        ClubGame();
        var quiet = WorkingHours();

        Assert.Null(await Scheduler(quiet).TickOnceAsync(_db, Analyses(quiet), default));
        Assert.Empty(_db.GameAnalyses);
    }

    [Fact]
    public async Task ZusammenfassungAngefordert_stelltOffeneStapelAnalyseSamtAuftraegenUm()
    {
        var game = ClubGame();
        var dto = await Analyses().CreateClubBatchAsync(Owner, game.Id, Short);
        Assert.Contains(_db.AnalysisJobs, j => j.Batch);
        _db.ClubGameSummaries.Add(new ClubGameSummary { ClubGameId = game.Id, Status = ClubGameSummaryStatus.Requested, RequestedAt = DateTime.UtcNow });
        _db.SaveChanges();

        Assert.Null(await Scheduler(Never).ExpediteWantedAsync(_db, Analyses(), Owner, default));

        Assert.True((await _db.GameAnalyses.AsNoTracking().SingleAsync(g => g.Id == dto.Id)).Expedited);
        Assert.DoesNotContain(_db.AnalysisJobs.AsNoTracking(), j => j.Batch);
        // Umgestellt auf „Waiting“, nicht auf „Interactive“ (JobPriorities.Default(…, batch: false) ergab für
        // Vordergrund 0) — und weiter Hintergrund, verdrängt also nichts.
        Assert.All(_db.AnalysisJobs.AsNoTracking(), j => Assert.Equal(JobPriority.Waiting, j.Priority));
        Assert.All(_db.AnalysisJobs.AsNoTracking(), j => Assert.True(j.Background));
    }

    /// <summary>Wunsch 2026-10-06: nach einer Zugkorrektur nur die geänderten Stellungen neu rechnen (0.694.1).</summary>
    [Fact]
    public async Task VereinspartieKorrigiert_behaeltGleicheStellungen_undRechnetNurDieGeaenderten()
    {
        var svc = Analyses();
        var game = ClubGame();
        game.UploadedByUserId = Owner;
        _db.SaveChanges();
        var dto = await svc.CreateClubBatchAsync(Owner, game.Id, Short);
        var a = await _db.GameAnalyses.Include(g => g.Positions).SingleAsync(g => g.Id == dto.Id);
        foreach (var p in a.Positions) { p.AnalysisJobId = null; p.CandidatesJson = "[{\"uci\":\"a2a3\",\"cp\":10}]"; p.Depth = 20; }
        a.Status = GameAnalysisStatus.Done;
        a.AccuracyWhite = 90;
        _db.GameMoveExplanations.Add(new GameMoveExplanation { GameAnalysisId = a.Id, Ply = 3, Language = "de", Class = "mistake", Text = "x" });
        _db.SaveChanges();
        var total = a.Positions.Count;
        var club = new LeagueClubService(_db, NullLogger<LeagueClubService>.Instance, analyses: svc);

        // 5...Be7 wird zu 5...b5: nur der letzte Halbzug ändert sich
        var (_, _, reason) = await club.CorrectMovesAsync(TestClubs.Home, Owner, false, game.Id,
            new[] { "e4", "e5", "Nf3", "Nc6", "Bb5", "a6", "Ba4", "Nf6", "O-O", "b5" });

        Assert.Null(reason);
        var after = await _db.GameAnalyses.Include(g => g.Positions).SingleAsync();
        Assert.Equal(dto.Id, after.Id);                                       // dieselbe Analyse
        Assert.Equal(GameAnalysisStatus.Pending, after.Status);
        Assert.Null(after.AccuracyWhite);
        var byPly = after.Positions.OrderBy(p => p.Ply).ToList();
        Assert.Equal(total, byPly.Count);
        Assert.All(byPly.Take(10), p => Assert.Equal(20, p.Depth));             // vor jedem Halbzug dieselbe Stellung
        Assert.Equal("b7b5", byPly[9].GameMoveUci);                            // aber der neue Partiezug
        Assert.Null(byPly[^1].CandidatesJson);                                 // die Endstellung ist neu
        Assert.Empty(_db.GameMoveExplanations);
    }

    [Fact]
    public async Task VereinspartieGeloescht_nimmtIhreAnalyseSamtAuftraegenMit()
    {
        var svc = Analyses();
        var game = ClubGame();
        await svc.CreateClubBatchAsync(Owner, game.Id, Short);
        var own = await svc.CreateAsync(Owner, new() { Pgn = Longer, TargetDepth = 20, MultiPv = 1 });   // bleibt
        var club = new LeagueClubService(_db, NullLogger<LeagueClubService>.Instance, analyses: svc);

        Assert.Equal(LeagueClubService.DeleteResult.Deleted, await club.DeleteAsync(TestClubs.Home, Owner, true, game.Id));

        Assert.Equal(own.Id, (await _db.GameAnalyses.SingleAsync()).Id);
        var jobs = await _db.AnalysisJobs.ToListAsync();
        Assert.NotEmpty(jobs);
        Assert.All(jobs, j => Assert.False(j.Background));   // nur noch die der eigenen Partie
        Assert.Empty(_db.LeagueClubGames);
    }

    /// <summary>Die Analyse trägt die Namen der Partie: wird eine Seite beim Korrigieren zu „Schwaz", darf der alte Name
    /// auch in der Analyse nicht stehen bleiben.</summary>
    [Fact]
    public async Task VereinspartieKorrigiert_aufEinenSchwazer_dieAnalyseVerliertDenNamenAuch()
    {
        _db.LeaguePlayers.Add(new LeaguePlayer { Tnr = 7, Team = "Testdorf", Name = "Oberschmid, Patrik",
            NameKey = LeagueNames.NameKey("Oberschmid, Patrik"), FideId = "900" });
        _db.LeaguePlayers.Add(new LeaguePlayer { Tnr = 7, Team = "Absam", Name = "Hengl, Philip",
            NameKey = LeagueNames.NameKey("Hengl, Philip"), FideId = "222" });
        await _db.SaveChangesAsync();
        var svc = Analyses();
        var club = new LeagueClubService(_db, NullLogger<LeagueClubService>.Instance, analyses: svc);
        await club.ImportPgnAsync(TestClubs.Home, Viewer, "[Event \"Vereinsmeisterschaft\"]\n[Date \"2024.05.12\"]\n[White \"Unbekannt, Wer\"]\n"
            + "[Black \"Hengl, Philip\"]\n[Result \"1-0\"]\n\n1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6 1-0\n", null);
        var game = await _db.LeagueClubGames.AsNoTracking().SingleAsync();
        var id = await Scheduler(Never).TickOnceAsync(_db, svc, default);
        Assert.Equal("Unbekannt, Wer – Hengl, Philip", (await _db.GameAnalyses.AsNoTracking().SingleAsync(g => g.Id == id)).Title);

        var (_, reason) = await club.UpdateAsync(TestClubs.Home, Viewer, true, game.Id,
            new LeagueClubGameUpdateRequest { White = new() { Fide = "900" } });

        Assert.Null(reason);
        var analysis = await _db.GameAnalyses.AsNoTracking().SingleAsync(g => g.Id == id);
        Assert.Equal(("Testdorf", "Testdorf – Hengl, Philip"), (analysis.White, analysis.Title));
        Assert.NotEqual("Vereinsmeisterschaft", analysis.Event);   // die Veranstaltung fällt weg („?" im PGN)
        Assert.DoesNotContain("Unbekannt", analysis.Pgn);
        Assert.DoesNotContain("Vereinsmeisterschaft", analysis.Pgn);
    }

    /// <summary>Wunsch 2026-09-28: „die Partien sollen allen aus dem Verein zur Verfügung stehen" — die Liste der
    /// Vereins-Datenbank trägt den Stand der Analyse, und die Bewertungen liest jeder, der die Liste sieht (hier ein
    /// fremdes Konto, nicht der Besitzer der Analyse).</summary>
    [Fact]
    public async Task Vereinspartie_StandInDerListe_undBewertungen_fuerJedenImVerein()
    {
        var svc = Analyses();
        var analysed = ClubGame();
        var other = ClubGame(Longer);
        var dto = await svc.CreateClubBatchAsync(Owner, analysed.Id, Short);
        var first = await _db.GameAnalysisPositions.OrderBy(p => p.Ply).FirstAsync(p => p.GameAnalysisId == dto.Id);
        first.CandidatesJson = """[{"uci":"e2e4","cp":30},{"uci":"d2d4","cp":28}]""";
        first.Depth = 20;
        await _db.SaveChangesAsync();
        var club = new LeagueClubService(_db, NullLogger<LeagueClubService>.Instance, analyses: svc);

        var list = await club.ListAsync(TestClubs.Home, Viewer, false, null, null, 1, default);
        var row = list.Items.Single(i => i.Id == analysed.Id).Analysis;
        Assert.NotNull(row);
        Assert.Equal((1, 10), (row!.Analyzed, row.Total));
        Assert.Null(list.Items.Single(i => i.Id == other.Id).Analysis);

        var evals = await club.EvalsAsync(TestClubs.Home, analysed.Id);
        Assert.Equal(dto.Id, evals!.AnalysisId);
        Assert.Equal(0, Assert.Single(evals.Plies).Ply);
        Assert.Empty(evals.BookPlies);                                   // keine Repertoires des Betrachters
        Assert.Equal("none", (await club.EvalsAsync(TestClubs.Home, other.Id))!.Status);  // Partie da, Analyse noch nicht
        Assert.Null(await club.EvalsAsync(TestClubs.Home, 99999));

        var detail = await club.GetAsync(TestClubs.Home, Viewer, false, analysed.Id);
        Assert.Equal(analysed.Pgn, detail!.Pgn);
        Assert.Equal(1, detail.Analysis!.Analyzed);
        Assert.Null(await club.GetAsync(TestClubs.Home, Viewer, false, 99999));
    }

    /// <summary>Nur das Etikett <see cref="GameAnalysisOrigin.Club"/> zählt: eine Analyse, die zufällig dieselbe Nummer
    /// in LeagueClubGameId trüge, aber etwas anderes ist, taucht in der Vereinsliste nicht auf.</summary>
    [Fact]
    public async Task Vereinspartie_nurClubAnalysenZaehlen()
    {
        var game = ClubGame();
        _db.GameAnalyses.Add(new GameAnalysis { UserId = Viewer, Title = "fremd", Pgn = Short, LeagueClubGameId = game.Id,
            Origin = GameAnalysisOrigin.Manual, Status = GameAnalysisStatus.Done, PlyCount = 10 });
        await _db.SaveChangesAsync();
        var club = new LeagueClubService(_db, NullLogger<LeagueClubService>.Instance, analyses: Analyses());

        Assert.Null((await club.ListAsync(TestClubs.Home, Viewer, false, null, null, 1, default)).Items.Single().Analysis);
        Assert.Equal("none", (await club.EvalsAsync(TestClubs.Home, game.Id))!.Status);
    }
}
