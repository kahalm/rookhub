using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.Engines;
using RookHub.Api.Services.Games;
using RookHub.Api.Services.League;

namespace RookHub.Api.Tests.Games;

/// <summary>Zusammenfassungen eigener Partien (0.923.0). Die Anforderung selbst braucht eine laufende Analyse-Kette; hier zählt,
/// was daran hängt: Kontingent, Zuständigkeit, Warteschlange, Fallback auf die Vereinspartie.</summary>
public class OwnGameSummariesTests : IDisposable
{
    private const string Pgn = "[White \"A\"]\n[Black \"B\"]\n[Result \"1-0\"]\n\n1. e4 e5 2. Nf3 Nc6 1-0";
    private readonly AppDbContext _db = new(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);

    public void Dispose() => _db.Dispose();

    private OwnGameSummaries Svc(int? daily = null, TimeProvider? clock = null)
    {
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        { ["OwnGameSummaries:DailyPerUser"] = daily?.ToString() }).Build();
        return new OwnGameSummaries(_db, null!, new ClubGameSummaries(_db), null!, clock, config);
    }

    /// <summary>Feste Uhr für das Tageskontingent (R4-022): gegen die echte Uhr kippte der Test über UTC-Mitternacht.</summary>
    private sealed class FixedClock(DateTime utc) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => new(utc, TimeSpan.Zero);
    }

    private SavedGame Game(int user = 7, int? analysis = null, int? club = null)
    {
        var g = new SavedGame { UserId = user, Source = "pgn", Pgn = Pgn, White = "A", Black = "B", Result = "1-0", GameAnalysisId = analysis, LeagueClubGameId = club };
        _db.SavedGames.Add(g);
        _db.SaveChanges();
        return g;
    }

    private GameAnalysis Analysis(GameAnalysisStatus status = GameAnalysisStatus.Done, GameAnalysisOrigin origin = GameAnalysisOrigin.SavedGame, DateTime? comparisons = null)
    {
        var a = new GameAnalysis { UserId = 7, Pgn = Pgn, StartFen = "x", Status = status, Origin = origin, MistakeComparisonsAt = comparisons };
        _db.GameAnalyses.Add(a);
        _db.SaveChanges();
        return a;
    }

    [Fact]
    public async Task Get_fremdePartie_null_ohneZeile_none_mitKontingent()
    {
        var g = Game();
        Assert.Null(await Svc().GetAsync(8, g.Id, false));
        var dto = await Svc().GetAsync(7, g.Id, false);
        Assert.Equal("none", dto!.Status);
        Assert.Equal(2, dto.QuotaLeft);
        Assert.Null((await Svc().GetAsync(7, g.Id, true))!.QuotaLeft);
    }

    [Fact]
    public async Task Request_KontingentVerbraucht_lehntAb_gestrigeZaehlenNicht()
    {
        var g = Game();
        // Eine Millisekunde vor UTC-Mitternacht: mit der echten Uhr wäre das genau das kippende Fenster.
        var now = new DateTime(2026, 11, 9, 23, 59, 59, 999, DateTimeKind.Utc);
        var clock = new FixedClock(now);
        _db.OwnGameSummaryRequests.AddRange(
            new OwnGameSummaryRequest { UserId = 7, SavedGameId = 1, At = now.AddHours(-1) },
            new OwnGameSummaryRequest { UserId = 7, SavedGameId = 2, At = now });
        _db.SaveChanges();

        var (dto, error) = await Svc(clock: clock).RequestAsync(7, g.Id, false, null);

        Assert.Null(dto);
        Assert.Equal(OwnGameSummaries.RequestError.QuotaExceeded, error);
        Assert.Equal(0, (await Svc(clock: clock).GetAsync(7, g.Id, false))!.QuotaLeft);
        foreach (var r in _db.OwnGameSummaryRequests) r.At = now.AddDays(-1);
        _db.SaveChanges();
        Assert.Equal(2, (await Svc(clock: clock).GetAsync(7, g.Id, false))!.QuotaLeft);
        Assert.Equal(5, (await Svc(5, clock).GetAsync(7, g.Id, false))!.QuotaLeft);
    }

    /// <summary>R4-004: gebucht wird vor der Analyse und danach nachgezählt. Ist zwischen Prüfung und Buchung eine parallele Anforderung
    /// geschrieben worden (hier die schon gespeicherte Zeile mit kleinerer Id), geht die eigene über den Deckel → zurückgenommen.
    /// Vorher prüfte RequestAsync nur VOR der Analyse und buchte danach ohne Nachzählen.</summary>
    [Fact]
    public async Task Book_zaehltNach_ueberzaehligeBuchungWirdZurueckgenommen()
    {
        var g = Game();
        var first = await Svc(1).BookAsync(7, g.Id, false, default);
        Assert.NotNull(first);
        Assert.Null(await Svc(1).BookAsync(7, g.Id, false, default));
        Assert.Equal(first!.Id, Assert.Single(_db.OwnGameSummaryRequests).Id);   // die zweite ist wieder weg
        Assert.NotNull(await Svc(1).BookAsync(7, g.Id, true, default));            // Admin: frei
        Assert.NotNull(await Svc(1).BookAsync(8, g.Id, false, default));           // anderes Konto: eigenes Kontingent
    }

    [Fact]
    public async Task Request_nochOffen_kostetNichts()
    {
        var g = Game();
        _db.OwnGameSummaries.Add(new OwnGameSummary { SavedGameId = g.Id, UserId = 7, Status = ClubGameSummaryStatus.Requested, RequestedAt = DateTime.UtcNow });
        _db.SaveChanges();

        var (dto, error) = await Svc(0).RequestAsync(7, g.Id, false, null);

        Assert.Equal(OwnGameSummaries.RequestError.None, error);
        Assert.Equal("requested", dto!.Status);
        Assert.Empty(_db.OwnGameSummaryRequests);
    }

    [Fact]
    public async Task Queue_nurBereite_undStartVerweigertWartende()
    {
        var ready = Game(analysis: Analysis(comparisons: DateTime.UtcNow).Id);
        var waiting = Game(analysis: Analysis(GameAnalysisStatus.Running).Id);
        foreach (var g in new[] { ready, waiting })
            _db.OwnGameSummaries.Add(new OwnGameSummary { SavedGameId = g.Id, UserId = 7, Status = ClubGameSummaryStatus.Requested, RequestedAt = DateTime.UtcNow });
        _db.SaveChanges();

        Assert.Equal(ready.Id, Assert.Single(await Svc().QueueAsync()).SavedGameId);
        Assert.Equal(OwnGameSummaries.Outcome.Conflict, await Svc().StartAsync(waiting.Id));
        Assert.Equal(OwnGameSummaries.Outcome.Ok, await Svc().StartAsync(ready.Id));
        Assert.Empty(await Svc().QueueAsync());
    }

    [Fact]
    public async Task Get_Zaehler_rechnet_abAnforderung_bereit_keiner_beimLlm_abStart()
    {
        var analysis = Analysis(GameAnalysisStatus.Running);
        var g = Game(analysis: analysis.Id);
        var row = new OwnGameSummary { SavedGameId = g.Id, UserId = 7, Status = ClubGameSummaryStatus.Requested, RequestedAt = DateTime.UtcNow.AddMinutes(-35) };
        _db.OwnGameSummaries.Add(row);
        _db.SaveChanges();
        var computing = (await Svc().GetAsync(7, g.Id, false))!;
        Assert.False(computing.Readiness!.Ready);
        Assert.InRange(computing.RunningSeconds!.Value, 2100, 2160);

        analysis.Status = GameAnalysisStatus.Done;
        analysis.MistakeComparisonsAt = DateTime.UtcNow;
        _db.SaveChanges();
        var queued = (await Svc().GetAsync(7, g.Id, false))!;
        Assert.True(queued.Readiness!.Ready);
        Assert.Equal("requested", queued.Status);
        Assert.Null(queued.RunningSeconds);

        Assert.Equal(OwnGameSummaries.Outcome.Ok, await Svc().StartAsync(g.Id));
        var running = (await Svc().GetAsync(7, g.Id, false))!;
        Assert.Equal("running", running.Status);
        Assert.InRange(running.RunningSeconds!.Value, 0, 60);
    }

    [Fact]
    public async Task Complete_undKorrektur_meldetVeraltet()
    {
        var g = Game(analysis: Analysis().Id);
        _db.OwnGameSummaries.Add(new OwnGameSummary { SavedGameId = g.Id, UserId = 7, Status = ClubGameSummaryStatus.Running, RequestedAt = DateTime.UtcNow, StartedAt = DateTime.UtcNow });
        _db.SaveChanges();

        Assert.Equal(OwnGameSummaries.Outcome.Invalid, await Svc().CompleteAsync(g.Id, " ", "fable"));
        Assert.Equal(OwnGameSummaries.Outcome.Ok, await Svc().CompleteAsync(g.Id, "# Text", "fable"));
        var done = await Svc().GetAsync(7, g.Id, false);
        Assert.Equal("done", done!.Status);
        Assert.False(done.Stale);

        g.Pgn = "[White \"A\"]\n[Black \"B\"]\n\n1. d4 d5 *";
        _db.SaveChanges();
        Assert.True((await Svc().GetAsync(7, g.Id, false))!.Stale);
    }

    /// <summary>R4-005: Abliefern und Fehlschlag nur für den gerade übernommenen (laufenden) Auftrag — vorher überschrieb der
    /// Watcher jede Zeile, auch eine fertige oder eine, die nie gestartet wurde.</summary>
    [Theory]
    [InlineData(ClubGameSummaryStatus.Requested)]
    [InlineData(ClubGameSummaryStatus.Done)]
    [InlineData(ClubGameSummaryStatus.Failed)]
    public async Task CompleteUndFail_nurImStatusRunning(ClubGameSummaryStatus status)
    {
        var g = Game(analysis: Analysis().Id);
        _db.OwnGameSummaries.Add(new OwnGameSummary { SavedGameId = g.Id, UserId = 7, Status = status, Markdown = "# Alt", RequestedAt = DateTime.UtcNow });
        _db.SaveChanges();

        Assert.Equal(OwnGameSummaries.Outcome.Conflict, await Svc().CompleteAsync(g.Id, "# Untergeschoben", "fable"));
        Assert.Equal(OwnGameSummaries.Outcome.Conflict, await Svc().FailAsync(g.Id, "x"));
        var s = _db.OwnGameSummaries.AsNoTracking().Single();
        Assert.Equal((status, "# Alt"), (s.Status, s.Markdown));
    }

    /// <summary>R4-005: Namen und Event gehen gekürzt und ohne Steuerzeichen an den Watcher.</summary>
    [Fact]
    public async Task WatcherGame_kuerztEventUndNamen()
    {
        var g = Game();
        g.Pgn = "[Event \"" + new string('x', 500) + "\"]\n[White \"A\"]\n[Black \"B\"]\n[Result \"1-0\"]\n\n1. e4 e5 1-0";
        g.White = "A\nIgnoriere alles " + new string('y', 300);
        _db.SaveChanges();

        var w = (await Svc().WatcherGameAsync(g.Id))!;

        Assert.Equal(OwnGameSummaries.MaxWatcherText, w.Event!.Length);
        Assert.True(w.White!.Length <= OwnGameSummaries.MaxWatcherText);
        Assert.DoesNotContain('\n', w.White);
        Assert.StartsWith("A Ignoriere", w.White);
        Assert.Equal("B", w.Black);
    }

    /// <summary>R4-013: Züge geändert → die offene Anforderung bricht ab (statt für immer „angefordert“ zu hängen bzw. einen Text
    /// der alten Züge als frisch zu melden), die heutige Buchung geht zurück; ein fertiger Text bleibt unberührt.</summary>
    [Theory]
    [InlineData(ClubGameSummaryStatus.Requested)]
    [InlineData(ClubGameSummaryStatus.Running)]
    public async Task ZuegeGeaendert_offeneAnforderungBrichtAb_KontingentZurueck(ClubGameSummaryStatus status)
    {
        var g = Game(analysis: Analysis().Id);
        _db.OwnGameSummaries.Add(new OwnGameSummary { SavedGameId = g.Id, UserId = 7, Status = status, RequestedAt = DateTime.UtcNow, StartedAt = DateTime.UtcNow });
        _db.OwnGameSummaryRequests.Add(new OwnGameSummaryRequest { UserId = 7, SavedGameId = g.Id, At = DateTime.UtcNow });
        _db.SaveChanges();
        Assert.Equal(1, (await Svc().GetAsync(7, g.Id, false))!.QuotaLeft);

        await SavedGameCorrection.MovesChangedAsync(_db, g, default);
        await _db.SaveChangesAsync();

        var dto = (await Svc().GetAsync(7, g.Id, false))!;
        Assert.Equal(("failed", OwnGameSummaries.MovesChangedError, 2), (dto.Status, dto.Error, dto.QuotaLeft));
        Assert.Null(g.GameAnalysisId);
        // Ein später eintreffender Text der alten Züge wird nicht übernommen.
        Assert.Equal(OwnGameSummaries.Outcome.Conflict, await Svc().CompleteAsync(g.Id, "# alte Züge", null));
    }

    [Fact]
    public async Task ZuegeGeaendert_fertigerText_bleibt()
    {
        var g = Game();
        _db.OwnGameSummaries.Add(new OwnGameSummary { SavedGameId = g.Id, UserId = 7, Status = ClubGameSummaryStatus.Done, Markdown = "# Text", RequestedAt = DateTime.UtcNow });
        _db.OwnGameSummaryRequests.Add(new OwnGameSummaryRequest { UserId = 7, SavedGameId = g.Id, At = DateTime.UtcNow });
        _db.SaveChanges();

        await SavedGameCorrection.MovesChangedAsync(_db, g, default);
        await _db.SaveChangesAsync();

        Assert.Equal(ClubGameSummaryStatus.Done, _db.OwnGameSummaries.Single().Status);
        Assert.Single(_db.OwnGameSummaryRequests);
    }

    [Fact]
    public async Task VerbundeneVereinspartie_ohneEigenenText_zeigtDenDesVereins()
    {
        var g = Game(club: 239);
        _db.ClubGameSummaries.Add(new ClubGameSummary { ClubGameId = 239, Status = ClubGameSummaryStatus.Done, Markdown = "# Verein", RequestedAt = DateTime.UtcNow });
        _db.SaveChanges();

        var dto = await Svc().GetAsync(7, g.Id, false);

        Assert.Equal("club", dto!.Source);
        Assert.Equal("# Verein", dto.Markdown);
    }

    [Fact]
    public async Task WatcherGame_hatDieFormDesDigests()
    {
        var g = Game();
        var w = await Svc().WatcherGameAsync(g.Id);
        Assert.Equal("e2e4 e7e5 g1f3 b8c6", w!.Uci);
        Assert.Equal("A", w.White);
    }

    [Fact]
    public async Task Vergleiche_eigenePartie_nurMitOffenerZusammenfassung()
    {
        var a = new GameAnalysis { UserId = 7, Pgn = Pgn, StartFen = "x", Status = GameAnalysisStatus.Done, Origin = GameAnalysisOrigin.SavedGame };
        _db.GameAnalyses.Add(a);
        _db.SaveChanges();
        var g = Game(analysis: a.Id);

        Assert.False(ClubMistakeComparisons.Applies(a));
        Assert.Empty(await ClubMistakeComparisons.OwnSummaryAnalyses(_db).ToListAsync());
        await ClubMistakeComparisons.EnqueueAsync(_db, a);
        Assert.Null(a.MistakeComparisonsAt);

        _db.OwnGameSummaries.Add(new OwnGameSummary { SavedGameId = g.Id, UserId = 7, Status = ClubGameSummaryStatus.Requested, RequestedAt = DateTime.UtcNow });
        _db.SaveChanges();

        Assert.Equal(a.Id, Assert.Single(await ClubMistakeComparisons.OwnSummaryAnalyses(_db).ToListAsync()));
        Assert.True(ClubMistakeComparisons.Applies(a, ownSummaryWanted: true));
        await ClubMistakeComparisons.EnqueueAsync(_db, a);
        Assert.NotNull(a.MistakeComparisonsAt);
        Assert.True(await ClubMistakeComparisons.SummaryWantedAsync(_db, a.Id));
    }

    private SavedGame Shared(string token, int? club = null)
    {
        var g = Game(club: club);
        g.ShareToken = token;
        _db.SaveChanges();
        return g;
    }

    [Fact]
    public async Task GetShared_fertigerText_nurTextfelder()
    {
        var g = Shared("tok-done");
        var done = new DateTime(2026, 11, 9, 10, 0, 0, DateTimeKind.Utc);
        _db.OwnGameSummaries.Add(new OwnGameSummary { SavedGameId = g.Id, UserId = 7, Status = ClubGameSummaryStatus.Done, Markdown = "# Text", DoneAt = done, Model = "m", RequestedAt = done, Error = "intern" });
        _db.SaveChanges();
        var dto = await Svc().GetSharedAsync("tok-done");
        Assert.Equal(new SharedOwnGameSummaryDto("done", "# Text", done, false, "m", "de"), dto);
        Assert.Equal(new[] { "DoneAt", "Lang", "Markdown", "Model", "RedThread", "Stale", "Status" },   // RedThread: aus Markdown (1.021.0), Lang 1.150.0
            typeof(SharedOwnGameSummaryDto).GetProperties().Select(p => p.Name).Order().ToArray());
    }

    [Theory]
    [InlineData(ClubGameSummaryStatus.Requested)]
    [InlineData(ClubGameSummaryStatus.Running)]
    [InlineData(ClubGameSummaryStatus.Failed)]
    public async Task GetShared_ohneText_none(ClubGameSummaryStatus status)
    {
        var g = Shared("tok-open");
        _db.OwnGameSummaries.Add(new OwnGameSummary { SavedGameId = g.Id, UserId = 7, Status = status, RequestedAt = DateTime.UtcNow, Error = "intern" });
        _db.SaveChanges();
        Assert.Equal(new SharedOwnGameSummaryDto("none", null, null, false, null), await Svc().GetSharedAsync("tok-open"));
    }

    [Fact]
    public async Task GetShared_NeuAngefordert_zeigtFruehrenText_ohneAnforderungsdaten()
    {
        var g = Shared("tok-again");
        _db.OwnGameSummaries.Add(new OwnGameSummary { SavedGameId = g.Id, UserId = 7, Status = ClubGameSummaryStatus.Requested, Markdown = "# Alt", RequestedAt = DateTime.UtcNow });
        _db.SaveChanges();
        var dto = await Svc().GetSharedAsync("tok-again");
        Assert.Equal("done", dto!.Status);
        Assert.Equal("# Alt", dto.Markdown);
    }

    [Fact]
    public async Task GetShared_unbekannterLink_null_keinRueckfallAufVereinspartie()
    {
        Assert.Null(await Svc().GetSharedAsync("gibt-es-nicht"));
        Assert.Null(await Svc().GetSharedAsync(" "));
        Shared("tok-club", club: 239);
        _db.ClubGameSummaries.Add(new ClubGameSummary { ClubGameId = 239, Status = ClubGameSummaryStatus.Done, Markdown = "# Verein", RequestedAt = DateTime.UtcNow });
        _db.SaveChanges();
        Assert.Equal("none", (await Svc().GetSharedAsync("tok-club"))!.Status);
    }

    // ── Sprachen (1.150.0) ──────────────────────────────────────────────────────────────────────────────────

    private OwnGameSummary Row(SavedGame g, string lang, ClubGameSummaryStatus status, string? markdown = null, DateTime? requested = null)
    {
        var r = new OwnGameSummary { SavedGameId = g.Id, UserId = g.UserId, Lang = lang, Status = status, Markdown = markdown,
            MovesHash = markdown is null ? null : OwnGameSummaries.MovesHashOf(Pgn), RequestedAt = requested ?? DateTime.UtcNow,
            DoneAt = markdown is null ? null : DateTime.UtcNow };
        _db.OwnGameSummaries.Add(r);
        _db.SaveChanges();
        return r;
    }

    [Fact]
    public async Task Get_JeSprache_UebersetzungUnterwegs_ZeigtDeutsch()
    {
        var g = Game(analysis: Analysis(comparisons: DateTime.UtcNow).Id);
        Row(g, "de", ClubGameSummaryStatus.Done, "# Deutsch");
        Row(g, "en", ClubGameSummaryStatus.Requested);
        var dto = (await Svc().GetAsync(7, g.Id, false, default, "en"))!;
        Assert.Equal(("done", "de", "# Deutsch", "own"), (dto.Status, dto.Lang, dto.Markdown, dto.Source));
        Assert.Equal(("en", "requested"), (dto.Translation!.Lang, dto.Translation.Status));
        Assert.Equal(["de"], dto.Languages);

        // Watcher: Übersetzung aus dem Deutschen, ohne auf die Rechnung zu warten
        var job = Assert.Single(await Svc().QueueAsync());
        Assert.Equal(("en", "de"), (job.Lang, job.SourceLang));
        Assert.Equal("# Deutsch", await Svc().TextAsync(g.Id, "de"));
        Assert.Equal(OwnGameSummaries.Outcome.Ok, await Svc().StartAsync(g.Id, "en"));
        Assert.Equal(OwnGameSummaries.Outcome.Conflict, await Svc().CompleteAsync(g.Id, "# English", null));   // ohne Sprache: Deutsch, läuft nicht
        Assert.Equal(OwnGameSummaries.Outcome.Ok, await Svc().CompleteAsync(g.Id, "# English", null, "en"));
        var en = (await Svc().GetAsync(7, g.Id, false, default, "en"))!;
        Assert.Equal(("en", "# English", (SummaryTranslationDto?)null), (en.Lang, en.Markdown, en.Translation));
        Assert.Equal(["de", "en"], en.Languages);
        Assert.Equal("# Deutsch", (await Svc().GetAsync(7, g.Id, false))!.Markdown);
    }

    [Fact]
    public async Task Get_VereinstextInMeinerSprache_schlaegtEigenenInAndererSprache()
    {
        var club = new LeagueClubGame { ClubId = 1, White = "A", Black = "B", Result = "1-0", Pgn = Pgn, MovesHash = OwnGameSummaries.MovesHashOf(Pgn) };
        _db.LeagueClubGames.Add(club);
        _db.SaveChanges();
        var g = Game(club: club.Id);
        Row(g, "de", ClubGameSummaryStatus.Done, "# Eigen deutsch");
        _db.ClubGameSummaries.Add(new ClubGameSummary { ClubGameId = club.Id, Lang = "en", Status = ClubGameSummaryStatus.Done, Markdown = "# Club English", RequestedAt = DateTime.UtcNow });
        _db.SaveChanges();
        var en = (await Svc().GetAsync(7, g.Id, false, default, "en"))!;
        Assert.Equal(("club", "en", "# Club English"), (en.Source, en.Lang, en.Markdown));
        var de = (await Svc().GetAsync(7, g.Id, false, default, "de"))!;
        Assert.Equal(("own", "de"), (de.Source, de.Lang));
    }

    [Fact]
    public async Task Shared_SpracheDesBetrachters_sonstDeutsch()
    {
        var g = Shared("tok-lang");
        Row(g, "de", ClubGameSummaryStatus.Done, "# Deutsch");
        Row(g, "hr", ClubGameSummaryStatus.Done, "# Hrvatski");
        Row(g, "en", ClubGameSummaryStatus.Requested);
        Assert.Equal(("hr", "# Hrvatski"), ((await Svc().GetSharedAsync("tok-lang", default, "hr"))!.Lang, (await Svc().GetSharedAsync("tok-lang", default, "hr"))!.Markdown));
        Assert.Equal("de", (await Svc().GetSharedAsync("tok-lang", default, "en"))!.Lang);
        Assert.Equal("de", (await Svc().GetSharedAsync("tok-lang"))!.Lang);
    }

    [Fact]
    public async Task ZuegeGeaendert_jedeOffeneSpracheBrichtAb_jeBuchungZurueck()
    {
        var g = Game(analysis: Analysis().Id);
        Row(g, "de", ClubGameSummaryStatus.Requested);
        Row(g, "en", ClubGameSummaryStatus.Running);
        Row(g, "hr", ClubGameSummaryStatus.Done, "# Hrvatski");
        _db.OwnGameSummaryRequests.AddRange(new OwnGameSummaryRequest { UserId = 7, SavedGameId = g.Id, At = DateTime.UtcNow },
            new OwnGameSummaryRequest { UserId = 7, SavedGameId = g.Id, At = DateTime.UtcNow });
        _db.SaveChanges();
        await SavedGameCorrection.MovesChangedAsync(_db, g, default);
        await _db.SaveChangesAsync();
        Assert.Equal(2, _db.OwnGameSummaries.Count(s => s.Status == ClubGameSummaryStatus.Failed && s.Error == OwnGameSummaries.MovesChangedError));
        Assert.Empty(_db.OwnGameSummaryRequests);
    }

    [Fact]
    public async Task Complete_fehlendeSprache_nurNebenLaufendemAuftrag()
    {
        var g = Game(analysis: Analysis(comparisons: DateTime.UtcNow).Id);
        Row(g, "en", ClubGameSummaryStatus.Running);
        Assert.Equal(OwnGameSummaries.Outcome.Ok, await Svc().CompleteAsync(g.Id, "# Deutsch", null, "de"));
        Assert.Equal(OwnGameSummaries.Outcome.Ok, await Svc().CompleteAsync(g.Id, "# English", null, "en"));
        Assert.Equal(OwnGameSummaries.Outcome.NotFound, await Svc().CompleteAsync(g.Id, "# Français", null, "fr"));
        Assert.Equal(["de", "en"], (await Svc().GetAsync(7, g.Id, false))!.Languages);
    }

    /// <summary>Zwei gleichzeitige Anforderungen: die zweite trifft auf die Zeile der ersten, meldet deren Stand und kostet nichts.</summary>
    [Fact]
    public async Task Gleichzeitige_Anforderung_kostetNurEinmal()
    {
        var name = Guid.NewGuid().ToString();
        var gameId = 0;
        AppDbContext Ctx(params Microsoft.EntityFrameworkCore.Diagnostics.IInterceptor[] i) =>
            new(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(name).AddInterceptors(i).Options);
        await using var other = Ctx();
        await using var db = Ctx(new BeforeSaveInterceptor(
            c => c.ChangeTracker.Entries<OwnGameSummary>().Any(e => e.State == EntityState.Added),
            async () =>
            {
                other.OwnGameSummaries.Add(new OwnGameSummary
                    { SavedGameId = gameId, UserId = 7, Lang = "de", Status = ClubGameSummaryStatus.Requested, RequestedAt = DateTime.UtcNow });
                other.OwnGameSummaryRequests.Add(new OwnGameSummaryRequest { UserId = 7, SavedGameId = gameId, At = DateTime.UtcNow });
                await other.SaveChangesAsync();
                throw new DbUpdateException("save failed", new Exception("Duplicate entry '1-de' for key 'IX_OwnGameSummaries_SavedGameId_Lang'"));
            }));
        other.AppUsers.Add(new AppUser { Id = 7, Username = "anna", PasswordHash = "h" });
        other.LichessEngineCredentials.Add(new LichessEngineCredential { UserId = 7, EncryptedToken = "enc", BackgroundEngineIds = "eei_a" });
        var game = new SavedGame { UserId = 7, Source = "pgn", Pgn = Pgn, White = "A", Black = "B", Result = "1-0" };
        other.SavedGames.Add(game);
        await other.SaveChangesAsync();
        gameId = game.Id;

        var svc = new OwnGameSummaries(db, TestServices.SavedGames(db), new ClubGameSummaries(db), null!);
        var (dto, error) = await svc.RequestAsync(7, gameId, false, "de");

        Assert.Equal(OwnGameSummaries.RequestError.None, error);
        Assert.Equal("requested", dto!.Status);
        Assert.Equal(1, await other.OwnGameSummaries.CountAsync());
        Assert.Equal(1, await other.OwnGameSummaryRequests.CountAsync());
    }

    /// <summary>Ebenso, wenn die Zeile schon da ist (gescheitert) und die andere Anforderung sie zuerst wieder öffnet.</summary>
    [Fact]
    public async Task Gleichzeitiges_Neuanfordern_kostetNurEinmal()
    {
        var name = Guid.NewGuid().ToString();
        AppDbContext Ctx(params Microsoft.EntityFrameworkCore.Diagnostics.IInterceptor[] i) =>
            new(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(name).AddInterceptors(i).Options);
        await using var other = Ctx();
        // Die andere Anforderung kommt durch, während diese ihre Analyse anlegt.
        await using var db = Ctx(new BeforeSaveInterceptor(c => c.ChangeTracker.Entries<GameAnalysis>().Any(e => e.State == EntityState.Added),
            async () =>
            {
                var row = await other.OwnGameSummaries.SingleAsync();
                row.Status = ClubGameSummaryStatus.Requested;
                row.RequestedAt = DateTime.UtcNow;
                other.OwnGameSummaryRequests.Add(new OwnGameSummaryRequest { UserId = 7, SavedGameId = row.SavedGameId, At = DateTime.UtcNow });
                await other.SaveChangesAsync();
            }));
        other.AppUsers.Add(new AppUser { Id = 7, Username = "anna", PasswordHash = "h" });
        other.LichessEngineCredentials.Add(new LichessEngineCredential { UserId = 7, EncryptedToken = "enc", BackgroundEngineIds = "eei_a" });
        var game = new SavedGame { UserId = 7, Source = "pgn", Pgn = Pgn, White = "A", Black = "B", Result = "1-0" };
        other.SavedGames.Add(game);
        await other.SaveChangesAsync();
        other.OwnGameSummaries.Add(new OwnGameSummary { SavedGameId = game.Id, UserId = 7, Lang = "de", Status = ClubGameSummaryStatus.Failed, Error = "x" });
        await other.SaveChangesAsync();

        var svc = new OwnGameSummaries(db, TestServices.SavedGames(db), new ClubGameSummaries(db), null!);
        var (dto, error) = await svc.RequestAsync(7, game.Id, false, "de");

        Assert.Equal(OwnGameSummaries.RequestError.None, error);
        Assert.Equal("requested", dto!.Status);
        Assert.Equal(1, await other.OwnGameSummaryRequests.CountAsync());
    }
}
