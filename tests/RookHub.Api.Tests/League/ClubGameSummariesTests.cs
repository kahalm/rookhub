using Microsoft.Extensions.Configuration;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.League;
using Xunit;

namespace RookHub.Api.Tests.League;

/// <summary>0.913.0, Wunsch 2026-11-08: „auf Wunsch vom Admin soll Claude auch eine Zusammenfassung der Partie machen — eine
/// eigene Webseite, bei der Partie verlinkt". Anfordern, Warteschlange des Watchers, Abliefern, Fehlschlag, Korrektur danach.</summary>
public class ClubGameSummariesTests : IDisposable
{
    private readonly DbContextOptions<AppDbContext> _options =
        new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options;
    private readonly AppDbContext _db;

    public ClubGameSummariesTests() => _db = new AppDbContext(_options);

    private sealed class Clock(DateTimeOffset now) : TimeProvider
    {
        private DateTimeOffset _now = now;
        public override DateTimeOffset GetUtcNow() => _now;
        public void Advance(TimeSpan by) => _now += by;
    }

    private readonly Clock _clock = new(new DateTimeOffset(2026, 11, 8, 20, 0, 0, TimeSpan.Zero));
    private ClubGameSummaries Svc => new(_db, _clock);

    public void Dispose() => _db.Dispose();

    private async Task<int> GameAsync(int clubId = TestClubs.HomeId, string hash = "h1")
    {
        await TestClubs.SeedAsync(_db);
        var g = new LeagueClubGame { ClubId = clubId, White = "Testdorf", Black = "Gast, Max", Result = "1-0", Pgn = "1. e4 e5 1-0", MovesHash = hash };
        _db.LeagueClubGames.Add(g);
        await _db.SaveChangesAsync();
        return g.Id;
    }

    /// <summary>Hauptanalyse der Partie anlegen: fertig, Vertiefung erledigt, Vergleiche angelegt (alle gerechnet) — „bereit".</summary>
    private async Task<GameAnalysis> ReadyAsync(int gameId, GameAnalysisStatus status = GameAnalysisStatus.Done, bool refined = true,
        bool comparisonsPlanned = true, params MoveComparisonStatus[] comparisons)
    {
        var a = new GameAnalysis
        {
            UserId = 1, Pgn = "", StartFen = "", Origin = GameAnalysisOrigin.Club, LeagueClubGameId = gameId, Status = status,
            PlyCount = 2, White = "W", Black = "S", RefineDepth = 30, RefinedAt = refined ? DateTime.UtcNow : null,
            MistakeComparisonsAt = comparisonsPlanned ? DateTime.UtcNow : null,
            Positions = [new GameAnalysisPosition { Ply = 0, Fen = "x", GameMoveUci = "e2e4", Refined = true },
                         new GameAnalysisPosition { Ply = 1, Fen = "y", GameMoveUci = "e7e5", Refined = refined }],
        };
        _db.GameAnalyses.Add(a);
        await _db.SaveChangesAsync();
        var ply = 0;
        foreach (var st in comparisons)
            _db.MoveComparisons.Add(new MoveComparison { UserId = 1, GameAnalysisId = a.Id, Ply = ply++, Fen = "x", Status = st });
        await _db.SaveChangesAsync();
        return a;
    }

    [Fact]
    public async Task Readiness_WaitsForRefinementAndEveryComparison()
    {
        var id = await GameAsync();
        Assert.False((await Svc.ReadinessAsync(id)).HasAnalysis);

        var a = await ReadyAsync(id, refined: false, comparisonsPlanned: false);
        var r = await Svc.ReadinessAsync(id);
        Assert.Equal((false, true, true, 1, 2, false), (r.Ready, r.AnalysisDone, r.Refining, r.RefinedPositions, r.TotalPositions, r.ComparisonsPlanned));

        a.RefinedAt = DateTime.UtcNow;
        a.Positions.ForEach(p => p.Refined = true);
        a.MistakeComparisonsAt = DateTime.UtcNow;
        _db.MoveComparisons.AddRange(
            new MoveComparison { UserId = 1, GameAnalysisId = a.Id, Ply = 3, Fen = "x", Status = MoveComparisonStatus.Done },
            new MoveComparison { UserId = 1, GameAnalysisId = a.Id, Ply = 7, Fen = "x", Status = MoveComparisonStatus.Waiting });
        await _db.SaveChangesAsync();
        r = await Svc.ReadinessAsync(id);
        Assert.Equal((false, false, 1, 2), (r.Ready, r.Refining, r.ComparisonsDone, r.ComparisonsTotal));

        // offene Anforderung: nicht in der Warteschlange, Start abgelehnt, Stand im DTO
        await Svc.RequestAsync(TestClubs.Home, id, 7);
        Assert.Empty(await Svc.QueueAsync());
        Assert.Equal(ClubGameSummaries.Outcome.Conflict, await Svc.StartAsync(id));
        Assert.Equal(1, (await Svc.GetAsync(TestClubs.Home, id))!.Readiness!.ComparisonsDone);

        (await _db.MoveComparisons.SingleAsync(c => c.Ply == 7)).Status = MoveComparisonStatus.Failed;   // gescheitert zählt als durch
        await _db.SaveChangesAsync();
        Assert.True((await Svc.ReadinessAsync(id)).Ready);
        Assert.Single(await Svc.QueueAsync());
    }

    [Fact]
    public async Task Readiness_Endstellung_zaehltNichtMit()
    {
        var id = await GameAsync();
        var a = await ReadyAsync(id, refined: false, comparisonsPlanned: false);
        a.Positions.Add(new GameAnalysisPosition { Ply = 2, Fen = "z" });   // Endstellung: kein Zug, wird nie vertieft
        await _db.SaveChangesAsync();
        var r = await Svc.ReadinessAsync(id);
        Assert.Equal((1, 2), (r.RefinedPositions, r.TotalPositions));
    }

    [Fact]
    public async Task Readiness_SchnellerDurchgang_zaehltGerechneteStellungen()
    {
        var id = await GameAsync();
        var a = await ReadyAsync(id, GameAnalysisStatus.Running, refined: false, comparisonsPlanned: false);
        a.Positions[0].AnalyzedAt = DateTime.UtcNow;
        await _db.SaveChangesAsync();
        var r = await Svc.ReadinessAsync(id);
        Assert.Equal((false, false, 1, 2), (r.Ready, r.AnalysisDone, r.AnalyzedPositions, r.TotalPositions));
    }

    [Fact]
    public async Task Readiness_FailedAnalysis_OrComparisonsSwitchedOff_DoNotBlock()
    {
        var id = await GameAsync();
        await ReadyAsync(id, GameAnalysisStatus.Failed, refined: false, comparisonsPlanned: false);
        Assert.True((await Svc.ReadinessAsync(id)).Ready);

        var other = await GameAsync(hash: "h2");
        await ReadyAsync(other, comparisonsPlanned: false);
        Assert.False((await Svc.ReadinessAsync(other)).Ready);
        var off = new Microsoft.Extensions.Configuration.ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?> { ["ClubMistakeComparisons:Enabled"] = "false" }).Build();
        Assert.True((await new ClubGameSummaries(_db, _clock, off).ReadinessAsync(other)).Ready);
    }

    [Fact]
    public async Task Get_WithoutRequest_IsNone_ForeignGameIsNull()
    {
        var id = await GameAsync();
        var other = await GameAsync(TestClubs.OtherId);
        Assert.Equal("none", (await Svc.GetAsync(TestClubs.Home, id))!.Status);
        Assert.Null(await Svc.GetAsync(TestClubs.Home, other));
        Assert.Equal(ClubGameSummaries.RequestError.NotFound, (await Svc.RequestAsync(TestClubs.Home, other, 7)).Error);
    }

    [Fact]
    public async Task Request_Start_Complete_ShowsMarkdown_AndLeavesTheQueue()
    {
        var id = await GameAsync();
        await ReadyAsync(id, comparisons: MoveComparisonStatus.Done);
        Assert.Equal("requested", (await Svc.RequestAsync(TestClubs.Home, id, 7)).Dto!.Status);
        var job = Assert.Single(await Svc.QueueAsync());
        Assert.Equal((id, TestClubs.HomeId, 7), (job.ClubGameId, job.ClubId, job.RequestedByUserId));

        Assert.Equal(ClubGameSummaries.Outcome.Ok, await Svc.StartAsync(id));
        Assert.Equal(ClubGameSummaries.Outcome.Conflict, await Svc.StartAsync(id));
        Assert.Empty(await Svc.QueueAsync());
        Assert.Equal("running", (await Svc.GetAsync(TestClubs.Home, id))!.Status);

        Assert.Equal(ClubGameSummaries.Outcome.Invalid, await Svc.CompleteAsync(id, "  ", "fable"));
        Assert.Equal(ClubGameSummaries.Outcome.Ok, await Svc.CompleteAsync(id, "# Partie\n\nText", "claude-fable-5-1"));
        var dto = (await Svc.GetAsync(TestClubs.Home, id))!;
        Assert.Equal(("done", "# Partie\n\nText", false, "claude-fable-5-1"), (dto.Status, dto.Markdown, dto.Stale, dto.Model));
    }

    [Fact]
    public async Task RequestAgain_KeepsTheOldText_UntilTheNewOneIsThere()
    {
        var id = await GameAsync();
        await ReadyAsync(id);
        await Svc.RequestAsync(TestClubs.Home, id, 7);   // seit R4-005 nur mit vorhandener Zeile
        Assert.Equal(ClubGameSummaries.Outcome.Ok, await Svc.CompleteAsync(id, "alt", null));
        var again = (await Svc.RequestAsync(TestClubs.Home, id, 7)).Dto!;
        Assert.Equal(("requested", "alt"), (again.Status, again.Markdown));
        await Svc.StartAsync(id);
        Assert.Equal(ClubGameSummaries.Outcome.Ok, await Svc.FailAsync(id, "claude exit 1"));
        var failed = (await Svc.GetAsync(TestClubs.Home, id))!;
        Assert.Equal(("failed", "alt", "claude exit 1"), (failed.Status, failed.Markdown, failed.Error));
    }

    [Fact]
    public async Task Running_TooLong_ComesBackIntoTheQueue()
    {
        var id = await GameAsync();
        await ReadyAsync(id);
        await Svc.RequestAsync(TestClubs.Home, id, 7);
        await Svc.StartAsync(id);
        _clock.Advance(ClubGameSummaries.StaleRunning + TimeSpan.FromMinutes(1));
        Assert.Single(await Svc.QueueAsync());
        Assert.Equal(ClubGameSummaries.Outcome.Ok, await Svc.StartAsync(id));
    }

    [Fact]
    public async Task CorrectedGame_MarksTheSummaryStale()
    {
        var id = await GameAsync(hash: "vorher");
        _db.ClubGameSummaries.Add(new ClubGameSummary { ClubGameId = id, RequestedAt = _clock.GetUtcNow().UtcDateTime });   // R4-005: Zeile nötig
        await _db.SaveChangesAsync();
        Assert.Equal(ClubGameSummaries.Outcome.Ok, await Svc.CompleteAsync(id, "Text", null));
        var g = await _db.LeagueClubGames.FirstAsync(x => x.Id == id);
        g.MovesHash = "nachher";
        await _db.SaveChangesAsync();
        Assert.True((await Svc.GetAsync(TestClubs.Home, id))!.Stale);
    }

    private static readonly List<string> Corrected = ["e4", "c5", "Nf3"];

    private async Task CorrectAsync(int id)
    {
        await using var db = new AppDbContext(_options);                    // eigene Anfrage, eigener Kontext
        var (_, _, reason) = await new LeagueClubService(db, NullLogger<LeagueClubService>.Instance)
            .CorrectMovesAsync(TestClubs.Home, 7, true, id, Corrected);
        Assert.Null(reason);
        _db.ChangeTracker.Clear();
    }

    [Fact]
    public async Task MovesCorrected_WhileRunning_DeliveryIsRefused_UntilStartedAgain()
    {
        var id = await GameAsync();
        await ReadyAsync(id);
        await Svc.RequestAsync(TestClubs.Home, id, 7);
        Assert.Equal(ClubGameSummaries.Outcome.Ok, await Svc.StartAsync(id));
        await CorrectAsync(id);
        Assert.Equal("requested", (await Svc.GetAsync(TestClubs.Home, id))!.Status);

        // Auch nach einer erneuten Anforderung gilt der Text des alten Laufs nicht, ebenso wenig sein Fehlschlag oder eine zweite Sprache.
        await Svc.RequestAsync(TestClubs.Home, id, 7);
        Assert.Equal(ClubGameSummaries.Outcome.Conflict, await Svc.CompleteAsync(id, "alte Züge", null));
        Assert.Equal(ClubGameSummaries.Outcome.Conflict, await Svc.CompleteAsync(id, "old moves", null, "en"));
        Assert.Equal(ClubGameSummaries.Outcome.Conflict, await Svc.FailAsync(id, "abgebrochen"));
        Assert.Equal(("requested", null), ((await Svc.GetAsync(TestClubs.Home, id))!.Status, (await Svc.GetAsync(TestClubs.Home, id))!.Markdown));

        Assert.Single(await Svc.QueueAsync());                              // steht wieder an
        Assert.Equal(ClubGameSummaries.Outcome.Ok, await Svc.StartAsync(id));
        Assert.Equal(ClubGameSummaries.Outcome.Ok, await Svc.CompleteAsync(id, "neue Züge", null));
        var dto = (await Svc.GetAsync(TestClubs.Home, id))!;
        Assert.Equal(("done", "neue Züge", false), (dto.Status, dto.Markdown, dto.Stale));
    }

    /// <summary>Mit dem Zug-Stand aus <c>start</c> gehört eine Ablieferung zu ihrem Lauf — auch nachdem ein zweiter Lauf übernommen hat.</summary>
    [Fact]
    public async Task MovesCorrected_StartedAgain_DeliveryWithTheOldMovesHashIsRefused()
    {
        var id = await GameAsync();
        await ReadyAsync(id);
        await Svc.RequestAsync(TestClubs.Home, id, 7);
        var api = new RookHub.Api.Controllers.League.AdminClubGameSummaryController(Svc);
        async Task<string> StartAsync()
        {
            var ok = Assert.IsType<Microsoft.AspNetCore.Mvc.OkObjectResult>(await api.Start(id, null, default));
            return System.Text.Json.JsonSerializer.SerializeToElement(ok.Value).GetProperty("movesHash").GetString()!;
        }
        var first = await StartAsync();
        await CorrectAsync(id);
        var second = await StartAsync();
        Assert.NotEqual(first, second);

        Assert.IsType<Microsoft.AspNetCore.Mvc.ConflictResult>(await api.Complete(id, null, new("alte Züge", null, first), default));
        Assert.IsType<Microsoft.AspNetCore.Mvc.ConflictResult>(await api.Complete(id, "en", new("old moves", null, first), default));
        Assert.IsType<Microsoft.AspNetCore.Mvc.ConflictResult>(await api.Fail(id, null, new("abgebrochen", first), default));
        Assert.Equal("running", (await Svc.GetAsync(TestClubs.Home, id))!.Status);

        Assert.IsType<Microsoft.AspNetCore.Mvc.NoContentResult>(await api.Complete(id, null, new("neue Züge", null, second), default));
        var dto = (await Svc.GetAsync(TestClubs.Home, id))!;
        Assert.Equal(("done", "neue Züge", false), (dto.Status, dto.Markdown, dto.Stale));
    }

    /// <summary>Zwei Sprachen liefen bei der Korrektur: die neu gestartete liefert ab (oder meldet ihren Fehlschlag), die andere wartet weiter.</summary>
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task MovesCorrected_TwoLanguagesRunning_TheRestartedOneMayReport(bool success)
    {
        var id = await GameAsync();
        await ReadyAsync(id);
        foreach (var lang in new[] { "de", "fr" })
        {
            await Svc.RequestAsync(TestClubs.Home, id, 7, lang);
            Assert.Equal(ClubGameSummaries.Outcome.Ok, await Svc.StartAsync(id, lang));
        }
        await CorrectAsync(id);
        Assert.Equal(ClubGameSummaries.Outcome.Ok, await Svc.StartAsync(id));

        Assert.Equal(ClubGameSummaries.Outcome.Ok, success ? await Svc.CompleteAsync(id, "neue Züge", null) : await Svc.FailAsync(id, "abgebrochen"));
        Assert.Equal(success ? "done" : "failed", (await Svc.GetAsync(TestClubs.Home, id))!.Status);
        Assert.Equal(ClubGameSummaries.Outcome.Conflict, await Svc.CompleteAsync(id, "vieux coups", null, "fr"));
        Assert.Equal(ClubGameSummaries.Outcome.Conflict, await Svc.FailAsync(id, "abgebrochen", "fr"));
    }

    [Fact]
    public async Task MovesCorrected_RequestedOrDone_StaysAsItIs()
    {
        var id = await GameAsync();
        await ReadyAsync(id);
        await Svc.RequestAsync(TestClubs.Home, id, 7);
        await CorrectAsync(id);
        Assert.Equal(ClubGameSummaries.Outcome.Ok, await Svc.CompleteAsync(id, "Handlauf ohne start", null));
        Assert.False((await Svc.GetAsync(TestClubs.Home, id))!.Stale);
    }

    /// <summary>Gleichzeitige Anforderungen eines Mitglieds: jede mit eigenem Kontext, der Tagesdeckel gilt für alle zusammen.</summary>
    [Fact]
    public async Task Request_ParallelMemberRequests_StayWithinTheDailyLimit()
    {
        var id = await DoneGermanAsync();
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?> { ["ClubGameSummaries:DailyTranslationsPerUser"] = "1" }).Build();
        Task<(ClubGameSummaryDto? Dto, ClubGameSummaries.RequestError Error)>? second = null;
        async Task<(ClubGameSummaryDto? Dto, ClubGameSummaries.RequestError Error)> Second()
        {
            await using var db = new AppDbContext(_options);
            return await new ClubGameSummaries(db, _clock, config).RequestAsync(TestClubs.Home, id, 8, "hr", isAdmin: false);
        }
        var overlap = new BeforeSaveInterceptor(_ => true, async () =>
        {
            second = Second();
            await Task.WhenAny(second, Task.Delay(300));                    // läuft entweder durch oder wartet auf die erste
        });
        await using var first = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>(_options).AddInterceptors(overlap).Options);
        var one = await new ClubGameSummaries(first, _clock, config).RequestAsync(TestClubs.Home, id, 8, "en", isAdmin: false);
        Assert.Equal((ClubGameSummaries.RequestError.None, ClubGameSummaries.RequestError.QuotaExceeded), (one.Error, (await second!).Error));
        Assert.Equal(2, await _db.ClubGameSummaries.CountAsync());          // Deutsch und Englisch
    }

    /// <summary>R4-005: der Handlauf (Abliefern ohne Start) bleibt, legt aber keine Zusammenfassung mehr für eine Partie an, die
    /// keiner angefordert hat — vorher schrieb eine frei gewählte Id in jede Vereinspartie.</summary>
    [Fact]
    public async Task Complete_ohneZeile_legtNichtsAn()
    {
        var id = await GameAsync();
        Assert.Equal(ClubGameSummaries.Outcome.NotFound, await Svc.CompleteAsync(id, "# untergeschoben", null));
        Assert.Empty(_db.ClubGameSummaries);
    }

    [Fact]
    public async Task UnknownGame_IsNotFound()
    {
        Assert.Equal(ClubGameSummaries.Outcome.NotFound, await Svc.CompleteAsync(999, "x", null));
        Assert.Equal(ClubGameSummaries.Outcome.NotFound, await Svc.StartAsync(999));
        Assert.Equal(ClubGameSummaries.Outcome.NotFound, await Svc.FailAsync(999, null));
    }

    [Fact]
    public async Task Request_NonAdmin_WithoutAnyText_IsForbidden()
    {
        // vor 1.150.0 lehnte der Endpunkt jeden Nicht-Admin ab; seither nur, solange es keinen Text zum Übersetzen gibt
        var id = await GameAsync();
        Assert.Equal(ClubGameSummaries.RequestError.Forbidden, (await Svc.RequestAsync(TestClubs.Home, id, 7, null, isAdmin: false)).Error);
        Assert.Equal("none", (await Svc.GetAsync(TestClubs.Home, id))!.Status);
    }

    // ── Sprachen (1.150.0, Patrik 2026-12-12: „ja, in Sprache des Spielers“) ─────────────────────────────────────

    private async Task<int> DoneGermanAsync()
    {
        var id = await GameAsync();
        await ReadyAsync(id);
        await Svc.RequestAsync(TestClubs.Home, id, 7);
        Assert.Equal(ClubGameSummaries.Outcome.Ok, await Svc.StartAsync(id));
        Assert.Equal(ClubGameSummaries.Outcome.Ok, await Svc.CompleteAsync(id, "# Partie\n\nDeutsch", "fable"));
        return id;
    }

    [Fact]
    public async Task Get_OtherLanguage_ShowsGerman_UntilTheTranslationIsThere()
    {
        var id = await DoneGermanAsync();
        var en = (await Svc.GetAsync(TestClubs.Home, id, "en-GB"))!;
        Assert.Equal(("done", "de", "# Partie\n\nDeutsch"), (en.Status, en.Lang, en.Markdown));
        Assert.Equal(["de"], en.Languages);
        Assert.Null(en.Translation);

        // Mitglied (kein Admin) fordert Englisch an: Deutsch bleibt sichtbar, die Übersetzung steht als eigener Stand daneben
        var (req, err) = await Svc.RequestAsync(TestClubs.Home, id, 8, "en", isAdmin: false);
        Assert.Equal(ClubGameSummaries.RequestError.None, err);
        Assert.Equal(("done", "de", "en", "requested"), (req!.Status, req.Lang, req.Translation!.Lang, req.Translation.Status));

        // Warteschlange: Übersetzung aus dem Deutschen, deutsche Zeile unberührt
        var job = Assert.Single(await Svc.QueueAsync());
        Assert.Equal((id, "en", "de", 8), (job.ClubGameId, job.Lang, job.SourceLang, job.RequestedByUserId));
        Assert.Equal("# Partie\n\nDeutsch", await Svc.TextAsync(id, "de"));
        Assert.Equal(ClubGameSummaries.Outcome.Ok, await Svc.StartAsync(id, "en"));
        Assert.Equal(ClubGameSummaries.Outcome.Ok, await Svc.CompleteAsync(id, "# Game\n\nEnglish", "fable", "en"));

        var after = (await Svc.GetAsync(TestClubs.Home, id, "en"))!;
        Assert.Equal(("done", "en", "# Game\n\nEnglish", (SummaryTranslationDto?)null), (after.Status, after.Lang, after.Markdown, after.Translation));
        Assert.Equal(["de", "en"], after.Languages);
        Assert.Equal("# Partie\n\nDeutsch", (await Svc.GetAsync(TestClubs.Home, id))!.Markdown);   // ohne Angabe: Deutsch
        Assert.Equal("de", (await Svc.GetAsync(TestClubs.Home, id, "fr"))!.Lang);                     // fehlt: Deutsch zuerst
    }

    [Fact]
    public async Task Request_NonAdmin_OnlyWithAnExistingText_AndWithinTheDailyLimit()
    {
        var id = await GameAsync();
        await ReadyAsync(id);
        Assert.Equal(ClubGameSummaries.RequestError.Forbidden, (await Svc.RequestAsync(TestClubs.Home, id, 8, "en", isAdmin: false)).Error);
        Assert.Equal(ClubGameSummaries.RequestError.Forbidden, (await Svc.RequestAsync(TestClubs.Home, id, 8, "de", isAdmin: false)).Error);
        Assert.Equal("none", (await Svc.GetAsync(TestClubs.Home, id))!.Status);

        await Svc.RequestAsync(TestClubs.Home, id, 7);
        await Svc.StartAsync(id);
        await Svc.CompleteAsync(id, "Deutsch", null);
        // vorhandene Sprache neu anfordern: nur der Stand, kein neuer Auftrag
        var (same, err) = await Svc.RequestAsync(TestClubs.Home, id, 8, "de", isAdmin: false);
        Assert.Equal((ClubGameSummaries.RequestError.None, "done"), (err, same!.Status));
        Assert.Empty(await Svc.QueueAsync());

        var svc = new ClubGameSummaries(_db, _clock, new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?> { ["ClubGameSummaries:DailyTranslationsPerUser"] = "2" }).Build());
        Assert.Equal(ClubGameSummaries.RequestError.None, (await svc.RequestAsync(TestClubs.Home, id, 8, "en", isAdmin: false)).Error);
        Assert.Equal(ClubGameSummaries.RequestError.None, (await svc.RequestAsync(TestClubs.Home, id, 8, "en", isAdmin: false)).Error);   // schon unterwegs: kostet nichts
        Assert.Equal(ClubGameSummaries.RequestError.None, (await svc.RequestAsync(TestClubs.Home, id, 8, "hr", isAdmin: false)).Error);
        Assert.Equal(ClubGameSummaries.RequestError.QuotaExceeded, (await svc.RequestAsync(TestClubs.Home, id, 8, "fr", isAdmin: false)).Error);
        Assert.Equal(ClubGameSummaries.RequestError.None, (await svc.RequestAsync(TestClubs.Home, id, 7, "fr")).Error);                      // Admin: frei
        _clock.Advance(TimeSpan.FromDays(1));
        Assert.Equal(ClubGameSummaries.RequestError.None, (await svc.RequestAsync(TestClubs.Home, id, 8, "it", isAdmin: false)).Error);
    }

    [Fact]
    public async Task Queue_RewriteOfAnExistingText_HasNoSource_AndNewLanguageWaitsForNothing()
    {
        var id = await DoneGermanAsync();
        await Svc.RequestAsync(TestClubs.Home, id, 7, "en");
        await Svc.StartAsync(id, "en");
        await Svc.CompleteAsync(id, "English", null, "en");
        // Admin fordert Englisch NEU an (Text vorhanden) → neu schreiben, nicht übersetzen
        await Svc.RequestAsync(TestClubs.Home, id, 7, "en");
        Assert.Null(Assert.Single(await Svc.QueueAsync()).SourceLang);

        // Quelle nur, wenn sie zur aktuellen Zugfolge passt: Partie korrigiert → keine Übersetzung einer veralteten Fassung
        var g = await _db.LeagueClubGames.FindAsync(id);
        g!.MovesHash = "h2";
        await _db.SaveChangesAsync();
        await Svc.RequestAsync(TestClubs.Home, id, 7, "hr");
        Assert.All(await Svc.QueueAsync(), j => Assert.Null(j.SourceLang));
    }

    [Fact]
    public async Task Complete_MissingLanguage_OnlyWhileAnotherLanguageOfTheGameRuns()
    {
        var id = await GameAsync();
        await ReadyAsync(id);
        await Svc.RequestAsync(TestClubs.Home, id, 7, "en");
        // Neufassung auf Englisch: der Watcher schreibt erst deutsch (mit allen Prüfungen) und liefert beides
        Assert.Equal(ClubGameSummaries.Outcome.NotFound, await Svc.CompleteAsync(id, "Deutsch", null, "de"));   // noch nicht übernommen
        Assert.Equal(ClubGameSummaries.Outcome.Ok, await Svc.StartAsync(id, "en"));
        Assert.Equal(ClubGameSummaries.Outcome.Ok, await Svc.CompleteAsync(id, "Deutsch", null, "de"));
        Assert.Equal(ClubGameSummaries.Outcome.Ok, await Svc.CompleteAsync(id, "English", null, "en"));
        Assert.Equal(["de", "en"], (await Svc.GetAsync(TestClubs.Home, id, "en"))!.Languages);
        Assert.Equal(ClubGameSummaries.Outcome.NotFound, await Svc.CompleteAsync(id, "Français", null, "fr"));  // nichts läuft mehr
        Assert.Equal(ClubGameSummaries.Outcome.NotFound, await Svc.StartAsync(id, "fr"));
    }

    [Fact]
    public async Task RequestEndpoint_UnknownLanguageIs400()
    {
        var id = await GameAsync();
        var c = new RookHub.Api.Controllers.League.LeagueClubOverviewController(null!, null!, null!, null!, null!).As(8);
        Assert.IsType<Microsoft.AspNetCore.Mvc.BadRequestObjectResult>(await c.RequestSummary(id, new("xx"), Svc, default));
    }

    [Fact]
    public void Pick_Order_WantedText_ThenGerman_ThenWantedState()
    {
        static (string L, bool T, bool O, int D) R(string l, bool t, bool o = false, int d = 0) => (l, t, o, d);
        (string L, bool T, bool O, int D)? Main(string want, params (string L, bool T, bool O, int D)[] rows) =>
            RookHub.Api.Services.SummaryLanguages.Pick(rows.Select(r => new Box(r)).ToList(), want, b => b.V.L, b => b.V.T, b => b.V.O,
                b => DateTime.MinValue.AddDays(b.V.D)).Main?.V;
        Assert.Equal("en", Main("en", R("de", true), R("en", true))?.L);
        Assert.Equal("de", Main("fr", R("en", true, d: 9), R("de", true, d: 1))?.L);
        Assert.Equal("en", Main("fr", R("en", true, d: 9), R("hr", true, d: 1))?.L);   // ohne Deutsch: die jüngste
        Assert.Equal("fr", Main("fr", R("de", false, o: true), R("fr", false))?.L);
        Assert.Equal("de", Main("en", R("hr", false), R("de", false, o: true))?.L);
        Assert.Null(Main("en"));
    }

    private sealed record Box((string L, bool T, bool O, int D) V);

    [Fact]
    public void ElapsedSecondsOf_WartenAbAnforderung_SchreibenAbStart_NieNegativ()
    {
        var now = new DateTime(2026, 11, 9, 10, 0, 0, DateTimeKind.Utc);
        var requested = now.AddSeconds(-300);
        Assert.Equal(125, ClubGameSummaries.ElapsedSecondsOf(ClubGameSummaryStatus.Running, requested, now.AddSeconds(-125), now, ready: false));
        Assert.Equal(0, ClubGameSummaries.ElapsedSecondsOf(ClubGameSummaryStatus.Running, requested, now.AddSeconds(5), now, ready: false));
        Assert.Null(ClubGameSummaries.ElapsedSecondsOf(ClubGameSummaryStatus.Running, requested, null, now, ready: false));
        // Offene Anforderung: ab RequestedAt, ein alter StartedAt spielt keine Rolle.
        Assert.Equal(300, ClubGameSummaries.ElapsedSecondsOf(ClubGameSummaryStatus.Requested, requested, null, now, ready: false));
        Assert.Equal(300, ClubGameSummaries.ElapsedSecondsOf(ClubGameSummaryStatus.Requested, requested, now.AddDays(-1), now, ready: false));
        Assert.Equal(0, ClubGameSummaries.ElapsedSecondsOf(ClubGameSummaryStatus.Requested, now.AddSeconds(5), null, now, ready: false));
        Assert.Null(ClubGameSummaries.ElapsedSecondsOf(ClubGameSummaryStatus.Done, requested, now.AddSeconds(-125), now, ready: false));
        Assert.Null(ClubGameSummaries.ElapsedSecondsOf(ClubGameSummaryStatus.Failed, requested, now.AddSeconds(-125), now, ready: false));
    }

    [Fact]
    public void ElapsedSecondsOf_RechnungDurch_keinZaehler_beimLlmAbStart()
    {
        var now = new DateTime(2026, 11, 9, 10, 0, 0, DateTimeKind.Utc);
        Assert.Null(ClubGameSummaries.ElapsedSecondsOf(ClubGameSummaryStatus.Requested, now.AddMinutes(-35), null, now, ready: true));
        Assert.Equal(4, ClubGameSummaries.ElapsedSecondsOf(ClubGameSummaryStatus.Running, now.AddMinutes(-35), now.AddSeconds(-4), now, ready: true));
    }

    [Fact]
    public async Task Get_Zaehler_jePhase_undBeimNeuAnfordern()
    {
        var id = await GameAsync();
        var a = await ReadyAsync(id, refined: false);
        await Svc.RequestAsync(TestClubs.Home, id, 7);

        _clock.Advance(TimeSpan.FromMinutes(35));
        var computing = (await Svc.GetAsync(TestClubs.Home, id))!;
        Assert.Equal(("requested", false, (int?)2100), (computing.Status, computing.Readiness!.Ready, computing.RunningSeconds));

        a.RefinedAt = _clock.GetUtcNow().UtcDateTime;
        await _db.SaveChangesAsync();
        var queued = (await Svc.GetAsync(TestClubs.Home, id))!;
        Assert.Equal(("requested", true, (int?)null), (queued.Status, queued.Readiness!.Ready, queued.RunningSeconds));

        Assert.Equal(ClubGameSummaries.Outcome.Ok, await Svc.StartAsync(id));
        Assert.Equal(0, (await Svc.GetAsync(TestClubs.Home, id))!.RunningSeconds);
        _clock.Advance(TimeSpan.FromSeconds(5));
        Assert.Equal(5, (await Svc.GetAsync(TestClubs.Home, id))!.RunningSeconds);

        await Svc.CompleteAsync(id, "# Text", "fable");
        Assert.Null((await Svc.GetAsync(TestClubs.Home, id))!.RunningSeconds);

        // Neu anfordern: StartedAt der alten Runde zählt nicht, die Zeit beginnt wieder ab der Anforderung.
        a.RefinedAt = null;
        await _db.SaveChangesAsync();
        await Svc.RequestAsync(TestClubs.Home, id, 7);
        _clock.Advance(TimeSpan.FromSeconds(3));
        Assert.Equal(3, (await Svc.GetAsync(TestClubs.Home, id))!.RunningSeconds);
    }
}
