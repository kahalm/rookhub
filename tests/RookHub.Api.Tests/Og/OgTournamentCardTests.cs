using System.Net;
using System.Text;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services.Og;
using RookHub.Api.Services.Tournaments;
using SkiaSharp;

namespace RookHub.Api.Tests.Og;

/// <summary>Turnierkarte der Link-Vorschau (docs/api/link-vorschau.md, „Turnierseite“): Angaben, Bildadresse, Crawler-Zugriffe, Schriften.</summary>
public sealed class OgTournamentCardTests : IDisposable
{
    private const string Base = "https://turniere.example";
    private readonly AppDbContext _db = OgCardTests.NewDb();
    private readonly FakeClock _clock = new();
    private readonly MemoryCache _cache;
    private readonly FakeCrawler _crawler = new();

    public OgTournamentCardTests() => _cache = new MemoryCache(new MemoryCacheOptions { Clock = _clock });

    private sealed class FakeClock : Microsoft.Extensions.Internal.ISystemClock
    {
        public DateTimeOffset UtcNow { get; set; } = DateTimeOffset.UtcNow;
    }

    public void Dispose()
    {
        _db.Dispose();
        _cache.Dispose();
    }

    private sealed class FakeCrawler : HttpMessageHandler
    {
        public string? Json;
        public readonly List<string> Calls = [];
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            Calls.Add($"{request.Method} {request.RequestUri!.PathAndQuery}");
            return Task.FromResult(Json is null ? new HttpResponseMessage(HttpStatusCode.NotFound)
                : new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(Json, Encoding.UTF8, "application/json") });
        }
    }

    private OgMetaService Meta() => new(null!, null!, null!,
        new CrawlerProxyService(new HttpClient(_crawler) { BaseAddress = new Uri("http://crawler:8080") }), _db,
        NullLogger<OgMetaService>.Instance, memory: _cache);

    private static TournamentDirectoryEntry Entry() => new()
    {
        PublicId = "1447402", ChessResultsId = "1447402", Name = "Innsbrucker Herbstopen 2026",
        StartDate = new DateOnly(2026, 10, 23), EndDate = new DateOnly(2026, 10, 25),
        LocationText = "Gasthof Sonne, 6020 Innsbruck", GeoPlaceName = "Innsbruck",
        Speed = TournamentSpeed.Standard, TimeControlText = "90 min + 30 s",
    };

    private static TournamentDirectorySource Note() => new() { Kind = DirectorySourceKind.ChessResults, ExternalId = Guid.NewGuid().ToString("N") };

    private static string[] Facts(OgCard card) => card.Facts.Select(f => $"{f.Label}: {f.Value}").ToArray();

    [Fact]
    public void Card_ShowsOnlyWhatIsKnown()
    {
        var full = OgMetaService.TournamentCard(Entry());
        Assert.Equal("Innsbrucker Herbstopen 2026", full.Title);
        Assert.Equal(["Termin: 23.–25.10.2026", "Ort: Innsbruck", "Bedenkzeit: Turnierschach · 90 min + 30 s"], Facts(full));
        Assert.Null(full.Badge);

        var wordy = Entry();
        wordy.TimeControlText = "90min/40moves+30min+30sec/move";
        Assert.Equal("Bedenkzeit: 90min/40moves+30min+30sec/move", Facts(OgMetaService.TournamentCard(wordy))[2]);

        var sparse = OgMetaService.TournamentCard(new TournamentDirectoryEntry
        {
            PublicId = "1", Name = "Blitzabend", LocationText = "-", TimeControlText = " ? ", Speed = TournamentSpeed.Blitz,
        }, withdrawn: true);
        Assert.Equal(["Bedenkzeit: Blitz"], Facts(sparse));      // Platzhalter sind keine Angabe
        Assert.Equal("Nicht mehr ausgeschrieben", sparse.Badge);
    }

    [Fact]
    public void Card_NameCappedByChessResults_EndsWithEllipsis()
    {
        var e = Entry();
        e.Name = new string('A', 50);
        Assert.Equal(new string('A', 50) + "…", OgMetaService.TournamentCard(e).Title);
    }

    [Fact]
    public async Task ImageUrl_ChangesWithTheFacts_AndImageIsOnlyCachedShortly()
    {
        var entry = Entry();
        entry.Sources.Add(Note());
        _db.TournamentDirectoryEntries.Add(entry);
        await _db.SaveChangesAsync();
        async Task<string> Url(string path) => (await Meta().ResolvePageAsync(path, Base))!.ImageUrl;

        var before = await Url("/tournaments/calendar/1447402");
        Assert.Equal(before, await Url("/tournaments/calendar/1447402"));
        Assert.Matches("^https://turniere\\.example/api/og/img/calendar/1447402\\.png\\?c=\\d+&v=[0-9a-f]{10}$", before);
        var seen = new HashSet<string> { before };
        entry.EndDate = new DateOnly(2026, 10, 26);
        await _db.SaveChangesAsync();
        Assert.True(seen.Add(await Url("/tournaments/calendar/1447402")));
        entry.GeoPlaceName = "Hall in Tirol";
        await _db.SaveChangesAsync();
        Assert.True(seen.Add(await Url("/tournaments/calendar/1447402")));
        entry.RemovedAt = DateTime.UtcNow;
        await _db.SaveChangesAsync();
        Assert.True(seen.Add(await Url("/tournaments/calendar/1447402")));

        foreach (var kind in new[] { "calendar", "tournament" })
        {
            var board = await Meta().ResolveBoardAsync(kind, "1447402");
            Assert.Equal("Nicht mehr ausgeschrieben", board!.Card!.Badge);
            Assert.Equal(TimeSpan.FromMinutes(10), board.MaxAge);
        }
        Assert.Null(await Meta().ResolveBoardAsync("calendar", "999"));
        Assert.Null(await Meta().ResolveBoardAsync("tournament", "a'b"));
    }

    /// <summary>Der eigene Eintrag ging in dem der Turniersuche auf: das Turnier findet statt, die Vorschau zeigt den geltenden Eintrag.</summary>
    [Fact]
    public async Task MergedEntry_ShowsTheActiveOne_WithoutBadge()
    {
        var own = Entry();
        (own.PublicId, own.ChessResultsId, own.RemovedAt, own.TimeControlText) = ("pl2026-1", null, DateTime.UtcNow, null);
        own.Sources.Add(Note());                 // auch ein neu nummerierter Eintrag, der seinen Vermerk behielt
        var active = Entry();
        active.Sources.Add(Note());
        _db.TournamentDirectoryEntries.AddRange(own, active);
        await _db.SaveChangesAsync();

        var card = (await Meta().ResolveBoardAsync("calendar", "pl2026-1"))!.Card!;
        Assert.Null(card.Badge);
        Assert.Contains("Bedenkzeit: Turnierschach · 90 min + 30 s", Facts(card));
        var page = await Meta().ResolvePageAsync("/tournaments/calendar/pl2026-1", Base);
        Assert.StartsWith("23.–25.10.2026 · Innsbruck", page!.Description);

        // Gleicher Name am gleichen Tag, aber in einem anderen Ort bzw. mit anderem Tempo: ein anderes Turnier.
        active.LocationText = "Rathaus, Kufstein";
        await _db.SaveChangesAsync();
        Assert.Equal("Nicht mehr ausgeschrieben", (await Meta().ResolveBoardAsync("calendar", "pl2026-1"))!.Card!.Badge);
        (active.LocationText, active.Speed) = (null, TournamentSpeed.Blitz);
        await _db.SaveChangesAsync();
        page = await Meta().ResolvePageAsync("/tournaments/calendar/pl2026-1", Base);
        Assert.StartsWith("Nicht mehr ausgeschrieben · ", page!.Description);
    }

    /// <summary>Zusammengeführt unter anderem Namen: das Ziel ist nicht zu finden, der abgewanderte Vermerk verrät es.</summary>
    [Fact]
    public async Task MergedEntry_UnderAnotherName_KeepsItsFacts_WithoutBadge()
    {
        var own = Entry();
        own.RemovedAt = DateTime.UtcNow;
        _db.TournamentDirectoryEntries.Add(own);
        await _db.SaveChangesAsync();
        foreach (var kind in new[] { "calendar", "tournament" })
        {
            var card = (await Meta().ResolveBoardAsync(kind, "1447402"))!.Card!;
            Assert.Null(card.Badge);
            Assert.Equal(3, card.Facts.Count);
        }
    }

    [Fact]
    public async Task MergedEntry_SeveralActiveGroupsOfTheSameName_NoBadge_OwnFacts()
    {
        var own = Entry();
        (own.PublicId, own.ChessResultsId, own.RemovedAt, own.TimeControlText) = ("pl2026-1", null, DateTime.UtcNow, "eigene Angabe");
        own.Sources.Add(Note());
        var b = Entry();
        (b.PublicId, b.ChessResultsId) = ("1447403", "1447403");
        _db.TournamentDirectoryEntries.AddRange(own, Entry(), b);
        await _db.SaveChangesAsync();
        var card = (await Meta().ResolveBoardAsync("calendar", "pl2026-1"))!.Card!;
        Assert.Null(card.Badge);
        Assert.Contains("Bedenkzeit: Turnierschach · eigene Angabe", Facts(card));
    }

    [Fact]
    public async Task TournamentPage_InDirectory_NeverAsksTheCrawler()
    {
        _db.TournamentDirectoryEntries.Add(Entry());
        await _db.SaveChangesAsync();

        var page = await Meta().ResolvePageAsync("/t/1447402", Base);

        Assert.Equal("Innsbrucker Herbstopen 2026", page!.Title);
        Assert.Equal("23.–25.10.2026 · Innsbruck · Turnierschach · 90 min + 30 s", page.Description);
        Assert.Empty(_crawler.Calls);
    }

    [Fact]
    public async Task TournamentPage_OnlyInCrawler_ReadsStoredDataOnce()
    {
        _crawler.Json = """{"id":4711,"chessResultsId":"1107064","name":"Schach Tirol Open 2025","date":"22.08.2025-30.08.2025","location":"Innsbruck"}""";

        for (var i = 0; i < 3; i++)
        {
            var page = await Meta().ResolvePageAsync("/t/4711", Base);
            Assert.Equal(("Schach Tirol Open 2025", "22.–30.08.2025 · Innsbruck"), (page!.Title, page.Description));
            Assert.NotNull(await Meta().ResolveBoardAsync("tournament", "4711"));
        }
        Assert.Equal(["GET /api/tournaments/4711"], _crawler.Calls);   // nur lesen, nie „/api/crawl“, und gemerkt
    }

    [Fact]
    public async Task TournamentPage_CrawlerRowId_TakesFactsFromTheDirectory()
    {
        _crawler.Json = """{"id":4711,"chessResultsId":"1447402","name":"Innsbrucker Herbstopen 2026","date":null,"location":null}""";
        _db.TournamentDirectoryEntries.Add(Entry());
        await _db.SaveChangesAsync();
        Assert.Equal(3, (await Meta().ResolveBoardAsync("tournament", "4711"))!.Card!.Facts.Count);
    }

    [Fact]
    public async Task TournamentPage_Unknown_GeneralCard_AndTheMissIsRemembered()
    {
        var page = await Meta().ResolvePageAsync("/t/99999999", Base);
        var board = await Meta().ResolveBoardAsync("tournament", "99999999");
        Assert.Equal("Schachturnier", page!.Title);
        Assert.Empty(board!.Card!.Facts);
        Assert.Single(_crawler.Calls);
    }

    /// <summary>Unbekannt → geholt → sofort geteilt: der Fehlschlag darf nicht zehn Minuten gelten, der Treffer schon.</summary>
    [Fact]
    public async Task TournamentPage_FetchedAfterAMiss_ShowsTheNameSoon()
    {
        async Task<string> Title() => (await Meta().ResolvePageAsync("/t/99999999", Base))!.Title;
        Assert.Equal("Schachturnier", await Title());
        _crawler.Json = """{"id":5,"chessResultsId":"99999999","name":"Frisch geholt"}""";
        _clock.UtcNow += TimeSpan.FromSeconds(20);
        Assert.Equal("Schachturnier", await Title());
        _clock.UtcNow += TimeSpan.FromSeconds(11);
        Assert.Equal("Frisch geholt", await Title());
        _clock.UtcNow += TimeSpan.FromMinutes(9);
        Assert.Equal("Frisch geholt", await Title());
        Assert.Equal(2, _crawler.Calls.Count);
    }

    [Theory]
    [InlineData("22.08.2025-30.08.2025", "22.–30.08.2025")]
    [InlineData("01.01.2020", "01.01.2020")]
    [InlineData("2025/8/22 to 2025/8/30", "22.–30.08.2025")]
    [InlineData("31.02.2025", null)]
    [InlineData("offen", null)]
    [InlineData(null, null)]
    public void CrawledDates_FromText(string? text, string? expected) => Assert.Equal(expected, OgMetaService.CrawledDates(text));

    // ── Schriften ────────────────────────────────────────────────────────────────────

    [Fact]
    public void Shape_JoinsArabicLetters_AndCleansText()
    {
        // „سلام“: Sin am Anfang, Lam-Alef am Ende (Verbindung), Mim allein.
        Assert.Equal(new[] { 0xFEB3, 0xFEFC, 0xFEE1 }, OgText.Shape("سلام").Select(c => (int)c));
        Assert.Equal(new[] { 0xFE91, 0xFEE8, 0xFE96 }, OgText.Shape("بنت").Select(c => (int)c));
        Assert.Equal("Wien Open", OgText.Shape("  Wien\t\n Open "));
        Assert.Equal("é", OgText.Shape("e" + (char)0x301));
        Assert.Equal("", OgText.Shape(null));
    }

    [Theory]
    [InlineData("Harkány Open", "Harkány Open")]
    [InlineData("אבג", "גבא")]
    [InlineData("אבג 2026", "2026 גבא")]
    [InlineData("4 אבג (דה)", "(הד) גבא 4")]
    [InlineData("Open אבג 2026", "Open גבא 2026")]
    public void Visual_ReordersRightToLeftText(string logical, string shown) => Assert.Equal(shown, OgText.Visual(logical));

    /// <summary>Jeder Fall ein gültiges Bild; mit OG_DUMP_DIR zum Ansehen.</summary>
    [Fact]
    public void RenderCard_AllKindsOfNames()
    {
        static OgCard Card(string? name, string? dates = "23.–25.10.2026", string? place = "Innsbruck", string? tc = "Schnellschach · 15 min + 10 s", bool withdrawn = false)
            => OgMetaService.TournamentCard(name, withdrawn, dates, place, tc);
        var cases = new Dictionary<string, OgCard>
        {
            ["normal"] = Card("Innsbrucker Herbstopen 2026"),
            ["long"] = Card("Wellness Chess Tour GP17. Harkány AquaMed Hotel**** A NAGY VISSZATÉRÉS! (régi volt Thermal Hotel Harkány)",
                "10.–13.12.2026", "Harkány"),
            ["verylong"] = Card(string.Join(' ', Enumerable.Repeat("Internationale Vereinsmeisterschaft", 9)), place: new string('x', 20) + " " + new string('y', 90),
                tc: "Turnierschach · 90min/40moves+30min+30sec/move und danach noch weitere Angaben"),
            ["noplace"] = Card("Mistrzostwa Łodzi – Świąteczny Turniej Żaków", "27.09.2026", null, "Blitz"),
            ["cyrillic"] = Card("Республиканский командный турнир по быстрым шахматам", "30.09.–02.10.2026", "Қостанай"),
            ["greek"] = Card("48ο ΠΑΝΕΛΛΗΝΙΟ ΑΤΟΜΙΚΟ ΠΡΩΤΑΘΛΗΜΑ ΓΥΝΑΙΚΩΝ 2026", "04.–12.10.2026", "Pórto Chéli", "90min/40moves+30min+30sec/move"),
            ["arabic"] = Card("بطولة الجمهورية للشركات رقم 59 (رواد)", place: "القاهرة"),
            ["hebrew"] = Card("אליפות ישראל 2026"),
            ["withdrawn"] = Card("Sommeropen Hall in Tirol", withdrawn: true),
            ["oneword"] = Card(new string('W', 120), null, null, null),
            ["chinese"] = Card("全国象棋锦标赛", place: "北京"),
            ["emoji"] = Card("♟️ Blitz-Open 🏆 Graz", null, null, null),
            ["unknown"] = Card(null, null, null, null),
        };
        foreach (var (key, card) in cases)
        {
            var png = OgCardTests.Images().RenderCard(card);
            if (Environment.GetEnvironmentVariable("OG_DUMP_DIR") is { Length: > 0 } dir) File.WriteAllBytes(Path.Combine(dir, $"tournament-{key}.png"), png);
            OgCardTests.AssertCardPng(png);
            using var bmp = SKBitmap.Decode(png);
            Assert.True(bmp.GetPixel(5, 300).Red > 200, key + ": oranger Balken links");
            Assert.Contains(Enumerable.Range(80, 600), x => Enumerable.Range(130, 80).Any(y => bmp.GetPixel(x, y).Red > 200));   // Name steht da
            for (var y = 0; y < bmp.Height; y++) Assert.True(bmp.GetPixel(1170, y).Red < 60, $"{key}: Text läuft in den rechten Rand");
        }
    }
}
