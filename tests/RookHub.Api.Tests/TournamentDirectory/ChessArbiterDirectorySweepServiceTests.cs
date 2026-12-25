using System.Net;
using System.Text;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.TournamentDirectory;

namespace RookHub.Api.Tests.TournamentDirectory;

/// <summary>
/// Der Kalender des polnischen Verbands (chessarbiter.com) — die ergiebigste Einzelquelle des
/// Projekts: 611 kuenftige Turniere in EINEM Abruf. Der teure Teil ist die Detailseite, und die
/// wird nur fuer noch unbekannte Turniere geholt.
/// </summary>
public class ChessArbiterDirectorySweepServiceTests : IDisposable
{
    private readonly AppDbContext _db;

    public ChessArbiterDirectorySweepServiceTests()
    {
        _db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
    }

    public void Dispose() => _db.Dispose();

    private RouteHandler _routes = new();

    private ChessArbiterDirectorySweepService CreateService(
        string listJson, string? detailJson = null, int batchSize = 150)
    {
        _routes = new RouteHandler(listJson, detailJson);
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["TournamentDirectory:ChessArbiterDetailBatchSize"] = batchSize.ToString(),
        }).Build();

        return new ChessArbiterDirectorySweepService(_db, new StubClientFactory(_routes),
            new GeocodingService(_db), config,
            new TestLogger<ChessArbiterDirectorySweepService>());
    }

    private static readonly DateOnly Soon = DateOnly.FromDateTime(DateTime.UtcNow).AddDays(30);

    private static string Row(string name, string eventId = "291", string year = "2026",
        string? place = "Sosnowica", string? region = "Lubelskie", string? speed = "klasyczne") =>
        $$"""
          {"year":"{{year}}","eventId":"{{eventId}}","name":"{{name}}",
           "startDate":"{{Soon:yyyy-MM-dd}}","place":{{Json(place)}},"region":{{Json(region)}},
           "speedText":{{Json(speed)}},
           "url":"https://www.chessarbiter.com/turnieje/{{year}}/ti_{{eventId}}"}
          """;

    private static string Detail(string? end = null, string? place = "Sosnowica, Ośrodek",
        string? timeControl = "90' + 30'' na ruch", int? rounds = 9, string? system = "swiss",
        int? players = 12) =>
        $$"""
          {"startDate":"{{Soon:yyyy-MM-dd}}","endDate":{{Json(end ?? Soon.AddDays(4).ToString("yyyy-MM-dd"))}},
           "place":{{Json(place)}},"timeControl":{{Json(timeControl)}},
           "rounds":{{(rounds is null ? "null" : rounds.ToString())}},"system":{{Json(system)}},
           "playerCount":{{(players is null ? "null" : players.ToString())}},"organizer":"LWZSzach"}
          """;

    private static string Json(string? value) => value is null ? "null" : $"\"{value}\"";

    // ----- Liste + Detail ---------------------------------------------------

    [Fact]
    public async Task RunAsync_UnknownTournament_IsAddedWithItsDetailPage()
    {
        var result = await CreateService($"[{Row("Memorial Kowalskiego")}]", Detail()).RunAsync();

        Assert.Equal(1, result.Added);
        Assert.Equal(1, result.Updated);   // Updated zaehlt die gelesenen Detailseiten
        var entry = Assert.Single(_db.TournamentDirectoryEntries.ToList());
        Assert.Equal("pl2026-291", entry.PublicId);
        Assert.Equal("POL", entry.Federation);
        Assert.Equal("Lubelskie", entry.State);
        Assert.Equal(Soon.AddDays(4), entry.EndDate);          // nur die Detailseite kennt es
        Assert.Equal("90' + 30'' na ruch", entry.TimeControlText);
        Assert.Equal(9, entry.Rounds);
        Assert.Equal(TournamentSystem.Swiss, entry.System);
        Assert.StartsWith("Sosnowica,", entry.LocationText);
    }

    /// <summary>
    /// Die Besonderheit dieser Quelle: sie nennt die Teilnehmerzahl schon fuer ein GEPLANTES
    /// Turnier. chess-results und FIDE tun das grundsaetzlich nicht.
    /// </summary>
    [Fact]
    public async Task RunAsync_KeepsThePlayerCountOfAPlannedTournament()
    {
        await CreateService($"[{Row("Memorial")}]", Detail(players: 12)).RunAsync();

        Assert.Equal(12, Assert.Single(_db.TournamentDirectoryEntries.ToList()).PlayerCount);
    }

    /// <summary>
    /// Ohne Detailseite bleibt der Eintrag trotzdem stehen — Name, Termin und Ort stehen schon in
    /// der Liste, und ein halber Eintrag ist besser als keiner.
    /// </summary>
    [Fact]
    public async Task RunAsync_DetailPageUnavailable_KeepsTheListEntry()
    {
        var result = await CreateService($"[{Row("Memorial")}]", detailJson: null).RunAsync();

        Assert.Equal(1, result.Added);
        Assert.Equal(0, result.Updated);
        var entry = Assert.Single(_db.TournamentDirectoryEntries.ToList());
        Assert.Equal(Soon, entry.StartDate);
        Assert.Equal(Soon, entry.EndDate);
        Assert.Null(entry.Rounds);
    }

    /// <summary>
    /// Der Detailabruf kostet eine Anfrage je Turnier und ist deshalb gedeckelt. Bei 611
    /// Turnieren fuellt sich der Bestand ueber mehrere Naechte statt in einem Schwall.
    /// </summary>
    [Fact]
    public async Task RunAsync_StopsFetchingDetailsWhenTheBudgetIsSpent()
    {
        var rows = string.Join(",", Enumerable.Range(1, 5)
            .Select(i => Row($"Turniej {i}", eventId: i.ToString())));

        var result = await CreateService($"[{rows}]", Detail(), batchSize: 2).RunAsync();

        Assert.Equal(5, result.Added);
        Assert.Equal(2, result.Updated);
        Assert.Equal(2, _routes.DetailCalls);
    }

    /// <summary>
    /// Und beim naechsten Durchgang wird dieselbe Seite nicht noch einmal geholt: „schon gelesen"
    /// steht in der Adresse des Herkunftsvermerks.
    /// </summary>
    [Fact]
    public async Task RunAsync_FetchesEachDetailPageOnlyOnce()
    {
        var json = $"[{Row("Memorial")}]";
        await CreateService(json, Detail()).RunAsync();

        var second = CreateService(json, Detail());
        var result = await second.RunAsync();

        Assert.Equal(0, result.Added);
        Assert.Equal(0, result.Updated);
        Assert.Equal(0, _routes.DetailCalls);
    }

    /// <summary>
    /// Bleibt die Detailseite beim ersten Mal stumm, wird sie beim naechsten Durchgang wieder
    /// versucht — ein Netzfehler ist kein Urteil ueber die Seite.
    /// </summary>
    [Fact]
    public async Task RunAsync_RetriesADetailPageThatFailedBefore()
    {
        var json = $"[{Row("Memorial")}]";
        await CreateService(json, detailJson: null).RunAsync();
        await DirectoryNights.PassAsync(_db);

        var result = await CreateService(json, Detail()).RunAsync();

        Assert.Equal(1, result.Updated);
        Assert.Equal(9, Assert.Single(_db.TournamentDirectoryEntries.ToList()).Rounds);
    }

    // ----- Angaben der Detailseite ueber mehrere Naechte ----------------------

    /// <summary>Was nur die Detailseite weiss (Beginn, Anschrift, Bedenkzeit-Klasse), bleibt stehen, solange die Liste
    /// dasselbe sagt wie beim Lesen der Seite.</summary>
    [Fact]
    public async Task RunAsync_SecondNightWithTheSameList_KeepsWhatTheDetailPageSaid()
    {
        var json = $"[{Row("Memorial", speed: "inne")}]";
        var detail = Detail().Replace($"\"startDate\":\"{Soon:yyyy-MM-dd}\"", $"\"startDate\":\"{Soon.AddDays(1):yyyy-MM-dd}\"");
        await CreateService(json, detail).RunAsync();
        await CreateService(json, detail).RunAsync();

        Assert.Equal(0, _routes.DetailCalls);
        var entry = Assert.Single(_db.TournamentDirectoryEntries.ToList());
        Assert.Equal(Soon.AddDays(1), entry.StartDate);
        Assert.Equal(Soon.AddDays(4), entry.EndDate);
        Assert.Equal("Sosnowica, Ośrodek", entry.LocationText);
        Assert.Equal(TournamentSpeed.Standard, entry.Speed);
    }

    [Fact]
    public async Task RunAsync_ListChanges_FetchesTheDetailPageAgain()
    {
        await CreateService($"[{Row("Memorial")}]", Detail()).RunAsync();
        await CreateService($"[{Row("Memorial", place: "Lublin")}]", Detail(place: "Lublin, Hala")).RunAsync();
        Assert.Equal(1, _routes.DetailCalls);
        Assert.Equal("Lublin, Hala", Assert.Single(_db.TournamentDirectoryEntries.ToList()).LocationText);

        await CreateService($"[{Row("Memorial", place: "Lublin")}]", Detail()).RunAsync();
        Assert.Equal(0, _routes.DetailCalls);
    }

    /// <summary>Ist die Seite nach der Aenderung nicht zu holen, gilt die Liste, und die naechste Nacht versucht es wieder.</summary>
    [Fact]
    public async Task RunAsync_ListChangesButThePageIsUnavailable_TakesTheListAndRetriesTheNextNight()
    {
        await CreateService($"[{Row("Memorial")}]", Detail()).RunAsync();
        await CreateService($"[{Row("Memorial", place: "Lublin")}]", detailJson: null).RunAsync();
        Assert.Equal("Lublin", Assert.Single(_db.TournamentDirectoryEntries.ToList()).LocationText);
        await DirectoryNights.PassAsync(_db);
        await CreateService($"[{Row("Memorial", place: "Lublin")}]", Detail(place: "Lublin, Hala")).RunAsync();
        Assert.Equal("Lublin, Hala", Assert.Single(_db.TournamentDirectoryEntries.ToList()).LocationText);
    }

    /// <summary>Bestand ohne Vermerk, zu welchem Listenstand die Seite gelesen wurde: sie wird einmal neu geholt, je Lauf fuer
    /// hoechstens die Haelfte des Budgets.</summary>
    [Fact]
    public async Task RunAsync_ExistingEntriesWithoutAListState_AreReadAgain_InPortions()
    {
        var json = "[" + string.Join(",", Enumerable.Range(1, 5).Select(i => Row($"Turniej {i}", eventId: i.ToString()))) + "]";
        await CreateService(json, Detail()).RunAsync();
        foreach (var e in _db.TournamentDirectoryEntries) { e.ChangeHash = null; e.LocationText = "Sosnowica"; }
        await _db.SaveChangesAsync();

        await CreateService(json, Detail(), batchSize: 4).RunAsync();
        Assert.Equal(2, _routes.DetailCalls);
        Assert.Equal(2, _db.TournamentDirectoryEntries.ToList().Count(e => e.LocationText == "Sosnowica, Ośrodek"));
        await CreateService(json, Detail()).RunAsync();
        Assert.Equal(3, _routes.DetailCalls);
        await CreateService(json, Detail()).RunAsync();
        Assert.Equal(0, _routes.DetailCalls);
        Assert.All(_db.TournamentDirectoryEntries.ToList(), e => Assert.Equal("Sosnowica, Ośrodek", e.LocationText));
    }

    /// <summary>Nicht lesbare Seiten am Anfang der Liste halten die uebrigen nicht auf — weder beim Nachholen des Bestands noch
    /// bei neuen Turnieren — und werden mit wachsendem Abstand erneut versucht.</summary>
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task RunAsync_UnavailablePagesAtTheTopOfTheList_DoNotHoldUpTheOthers(bool existing)
    {
        var json = "[" + string.Join(",", Enumerable.Range(1, 6).Select(i => Row($"Turniej {i}", eventId: i.ToString()))) + "]";
        if (existing)
        {
            await CreateService(json, Detail()).RunAsync();
            foreach (var e in _db.TournamentDirectoryEntries) { e.ChangeHash = null; e.LocationText = "Sosnowica"; }
            await _db.SaveChangesAsync();
        }

        var badCalls = 0;
        for (var night = 0; night < 8; night++)
        {
            var service = CreateService(json, Detail(), batchSize: existing ? 4 : 2);
            _routes.Unavailable = q => q.Contains("id=1") || q.Contains("id=2");
            await service.RunAsync();
            badCalls += _routes.UnavailableCalls;
            await DirectoryNights.PassAsync(_db);
        }

        var entries = _db.TournamentDirectoryEntries.OrderBy(e => e.PublicId).ToList();
        Assert.Equal(["Sosnowica", "Sosnowica"], entries.Take(2).Select(e => e.LocationText));
        Assert.All(entries.Skip(2), e => Assert.Equal("Sosnowica, Ośrodek", e.LocationText));
        Assert.InRange(badCalls, 4, 8);   // Tage 0, 1, 3, 7 — nicht jede Nacht

        // Ist die Seite wieder da, kommen die Angaben von selbst.
        await DirectoryNights.PassAsync(_db, 32);
        await CreateService(json, Detail()).RunAsync();
        Assert.All(_db.TournamentDirectoryEntries.ToList(), e => Assert.Equal("Sosnowica, Ośrodek", e.LocationText));
    }

    // ----- Einordnung -------------------------------------------------------

    [Theory]
    [InlineData("klasyczne", TournamentSpeed.Standard)]
    [InlineData("klasyczne FIDE", TournamentSpeed.Standard)]
    [InlineData("szybkie", TournamentSpeed.Rapid)]
    [InlineData("blitz", TournamentSpeed.Blitz)]
    [InlineData("inne", TournamentSpeed.Unknown)]
    [InlineData(null, TournamentSpeed.Unknown)]
    public void SpeedOf_MapsTheSourcesClass(string? text, TournamentSpeed expected) =>
        Assert.Equal(expected, ChessArbiterDirectorySweepService.SpeedOf(text));

    /// <summary>Die Turnierart bleibt unangetastet — die Quelle sagt nichts darueber.</summary>
    [Fact]
    public async Task RunAsync_LeavesTheTournamentKindUntouched()
    {
        await CreateService($"[{Row("Druzynowe mistrzostwa")}]", Detail()).RunAsync();

        Assert.Equal(TournamentKind.Unknown,
            Assert.Single(_db.TournamentDirectoryEntries.ToList()).Kind);
    }

    /// <summary>Holt die Turniersuche das Turnier ein, geht der eigene Eintrag in ihrem auf.</summary>
    [Fact]
    public async Task RunAsync_RetiresItsOwnEntryOnceTheSearchCatchesUp()
    {
        _db.TournamentDirectoryEntries.AddRange(
            new TournamentDirectoryEntry
            {
                PublicId = "pl2026-291", Name = "Memorial Kowalskiego Warszawa",
                Federation = "POL", StartDate = Soon, EndDate = Soon,
            },
            new TournamentDirectoryEntry
            {
                PublicId = "1499999", ChessResultsId = "1499999",
                Name = "Memorial Kowalskiego Warszawa", Federation = "POL",
                StartDate = Soon, EndDate = Soon,
            });
        await _db.SaveChangesAsync();

        var result = await CreateService($"[{Row("Memorial Kowalskiego Warszawa")}]", Detail())
            .RunAsync();

        Assert.Equal(1, result.Matched);
        Assert.Equal(1, result.Retired);
        Assert.NotNull(_db.TournamentDirectoryEntries.Single(e => e.PublicId == "pl2026-291").RemovedAt);
        // Und die Detailseite wird fuer ein Turnier, das chess-results schon fuehrt, gar nicht geholt.
        Assert.Equal(0, _routes.DetailCalls);
    }

    [Fact]
    public async Task RunAsync_NotesWhereTheEntryCameFrom()
    {
        await CreateService($"[{Row("Memorial")}]", Detail()).RunAsync();

        var source = Assert.Single(_db.TournamentDirectorySources.ToList());
        Assert.Equal(DirectorySourceKind.PolishChessFederation, source.Kind);
        Assert.Equal("2026/ti_291", source.ExternalId);
        Assert.Equal("https://www.chessarbiter.com/turnieje/2026/ti_291", source.Url);
    }

    [Fact]
    public async Task RunAsync_CrawlerFailure_Throws() =>
        await Assert.ThrowsAsync<RookHub.Api.Exceptions.CrawlerRequestException>(
            () => CreateService("kaputt").RunAsync());

    // ----- Testdoubles ------------------------------------------------------

    /// <summary>A5-008: Laeuft der Detailabruf ins Zeitlimit (OperationCanceledException bei NICHT abgebrochenem Lauf),
    /// fehlt nur die Detailseite — der Lauf geht weiter, statt mit der Ausnahme abzubrechen.</summary>
    [Fact]
    public async Task RunAsync_DetailRequestTimesOut_KeepsTheEntryAndFinishesTheRun()
    {
        var result = await CreateService($"[{Row("Memorial")}]", RouteHandler.DetailTimeout).RunAsync();

        Assert.Equal(1, result.Added);
        Assert.Single(_db.TournamentDirectoryEntries.ToList());
    }

    private sealed class StubClientFactory(HttpMessageHandler handler) : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) =>
            new(handler, disposeHandler: false) { BaseAddress = new Uri("http://crawler:8080") };
    }

    /// <summary>Zwei Routen, ein Handler: die Liste und die Detailseite.</summary>
    /// <summary>
    /// Der HAEUFIGE Fall dieser Quelle: der Crawler holt die Seite und sie traegt keine Angaben
    /// (JavaScript-Huelle). Das ist eine ENDGUELTIGE Auskunft und wird vermerkt — sonst wird
    /// dasselbe Turnier jede Nacht erneut gefragt. Auf Dev gezaehlt: nur 3 von 14 Turnieren haben
    /// eine Datenseite, die uebrigen ~480 verbrauchten damit das ganze Budget an sich selbst.
    /// </summary>
    [Fact]
    public async Task RunAsync_DetailPageWithoutFields_IsNotAskedAgain()
    {
        var json = $"[{Row("Memorial")}]";
        var first = await CreateService(json, NoContent).RunAsync();

        Assert.Equal(1, first.Added);
        Assert.Equal(0, first.Updated);          // es gab nichts zu uebernehmen
        Assert.Equal(1, _routes.DetailCalls);
        var entry = Assert.Single(_db.TournamentDirectoryEntries.ToList());
        Assert.Equal(ChessArbiterDirectorySweepService.CurrentDetailVersion, entry.ChessArbiterDetailVersion);

        var second = await CreateService(json, NoContent).RunAsync();

        Assert.Equal(0, _routes.DetailCalls);    // nicht noch einmal gefragt
        Assert.Equal(0, second.Updated);
    }

    /// <summary>
    /// Und die leere Seite hinterlaesst KEINE Adresse im Herkunftsvermerk: die ist der Beleg, dass
    /// dort etwas zu lesen war. „Gefragt" steht in der Fassung, „gelesen" in der Adresse.
    /// </summary>
    [Fact]
    public async Task RunAsync_DetailPageWithoutFields_LeavesNoSourceUrl()
    {
        await CreateService($"[{Row("Memorial")}]", NoContent).RunAsync();

        var source = Assert.Single(_db.TournamentDirectorySources.ToList());
        Assert.Null(source.Url);
    }

    /// <summary>
    /// Eine Fassungserhoehung holt jeden Eintrag genau EINMAL nach — der Sinn der Fassung
    /// gegenueber einem blossen Zeitstempel. Hier nachgestellt, indem die gespeicherte Fassung
    /// unter die aktuelle gesetzt wird.
    /// </summary>
    [Fact]
    public async Task RunAsync_AnOlderDetailVersion_IsAskedOnceMore()
    {
        var json = $"[{Row("Memorial")}]";
        await CreateService(json, NoContent).RunAsync();

        var entry = _db.TournamentDirectoryEntries.First();
        entry.ChessArbiterDetailVersion = ChessArbiterDirectorySweepService.CurrentDetailVersion - 1;
        await _db.SaveChangesAsync();

        await CreateService(json, Detail()).RunAsync();

        Assert.Equal(1, _routes.DetailCalls);
        Assert.Equal(9, _db.TournamentDirectoryEntries.First().Rounds);
    }

    /// <summary>Antwort des Crawlers auf die Detailseite. <see cref="NoContent"/> ist der Sonderfall,
    /// um den es hier geht: Seite geholt, keine Angaben — endgueltig, nicht wiederholen.</summary>
    internal const string NoContent = "\u0000204";

    private sealed class RouteHandler : HttpMessageHandler
    {
        private readonly string _list;
        private readonly string? _detail;

        public RouteHandler(string list = "[]", string? detail = null)
        {
            _list = list;
            _detail = detail;
        }

        public const string DetailTimeout = "__detail_timeout__";

        public int DetailCalls { get; private set; }

        /// <summary>Detailseiten, die mit 404 antworten (nach der Abfrage), und wie oft das war.</summary>
        public Func<string, bool> Unavailable { get; set; } = _ => false;
        public int UnavailableCalls { get; private set; }

        protected override Task<HttpResponseMessage> SendAsync(
            HttpRequestMessage request, CancellationToken ct)
        {
            var path = request.RequestUri?.AbsolutePath ?? "";
            if (path.EndsWith("/detail", StringComparison.Ordinal))
            {
                DetailCalls++;
                if (Unavailable(request.RequestUri?.Query ?? ""))
                {
                    UnavailableCalls++;
                    return Task.FromResult(new HttpResponseMessage(HttpStatusCode.NotFound));
                }
                // Zeitlimit des HttpClient: eine OperationCanceledException, ohne dass der Lauf abgebrochen ist (A5-008).
                if (_detail == DetailTimeout) throw new TaskCanceledException("detail timeout");
                if (_detail == NoContent)
                    return Task.FromResult(new HttpResponseMessage(HttpStatusCode.NoContent));
                return Task.FromResult(_detail is null
                    ? new HttpResponseMessage(HttpStatusCode.NotFound)
                    : Ok(_detail));
            }

            return Task.FromResult(_list == "kaputt"
                ? new HttpResponseMessage(HttpStatusCode.BadGateway) { Content = new StringContent("") }
                : Ok(_list));
        }

        private static HttpResponseMessage Ok(string body) =>
            new(HttpStatusCode.OK) { Content = new StringContent(body, Encoding.UTF8, "application/json") };
    }
}
