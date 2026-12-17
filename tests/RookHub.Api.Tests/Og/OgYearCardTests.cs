using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Controllers.Og;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Social;
using RookHub.Api.Models;
using RookHub.Api.Services.Og;
using RookHub.Api.Services.Social.YearReviews;
using SkiaSharp;

namespace RookHub.Api.Tests.Og;

/// <summary>Vorschaukarte des Jahresrückblicks (<c>/year/{token}</c>, 1.163.0): Inhalt, Weglassen, Adresse, Bild. Namen erfunden.</summary>
public class OgYearCardTests
{
    private static YearReviewDto Review(string name = "magda", long hours = 868, int days = 304, int board = 19, int? online = 1512, YearReviewWinDto? win = null) => new()
    {
        Name = name, Year = 2026, Time = new() { TotalSeconds = hours * 3600 + 60 },
        Days = Enumerable.Range(0, days).Select(i => new YearReviewDayDto(new DateOnly(2026, 1, 1).AddDays(i), 1)).ToList(),
        Games = new() { League = board, ChessCom = online }, BestWin = win,
    };
    private static YearReviewWinDto Win(string? name = "Beispiel, Bert", string? title = "IM", int? rating = 2249) => new() { Opponent = name, OpponentTitle = title, OpponentRating = rating };

    private static SKBitmap Render(OgYearCard card, string? dump = null)
    {
        var png = new OgImageService(NullLogger<OgImageService>.Instance).RenderYear(card);
        if (dump is not null && Environment.GetEnvironmentVariable("OG_DUMP_DIR") is { Length: > 0 } dir) File.WriteAllBytes(Path.Combine(dir, $"year-{dump}.png"), png);
        var b = SKBitmap.Decode(png);
        Assert.Equal((1200, 630), (b.Width, b.Height));
        return b;
    }
    private static int Count(SKBitmap b, string color, SKRectI area)
    {
        var want = SKColor.Parse(OgImageService.YearColors[color]);
        var n = 0;
        for (var y = area.Top; y < area.Bottom; y++) for (var x = area.Left; x < area.Right; x++) if (b.GetPixel(x, y) == want) n++;
        return n;
    }

    [Fact]
    public void Card_HasHoursDaysGamesAndTitledOpponent()
    {
        var c = OgMetaService.YearReviewCard(Review(win: Win()));
        Assert.Equal(new OgYearStat("868", "hours of training"), c.Time);
        Assert.Equal([new("304", "training days"), new("19", "over-the-board games"), new("1,512", "online games")], c.Stats);
        Assert.Equal(("IM Beispiel, Bert", 2249), c.Win);
    }

    [Fact]
    public void Card_OmitsWhatIsMissing_AndKeepsTitleWithoutName()
    {
        var c = OgMetaService.YearReviewCard(Review(hours: 0, days: 1, board: 0, online: null, win: Win(name: null)));
        Assert.Equal(new OgYearStat("1", "minute of training"), c.Time);
        Assert.Equal([new("1", "training day")], c.Stats);
        Assert.Equal(("IM opponent", 2249), c.Win);
        var empty = OgMetaService.YearReviewCard(new YearReviewDto { Year = 2026, BestWin = Win(null, null, null) });
        Assert.Null(empty.Time);
        Assert.Empty(empty.Stats);
        Assert.Null(empty.Win);
    }

    public static TheoryData<string> Cases => ["voll", "wenig", "langer-name", "ohne-zeit", "nur-sieg", "leer", "nur-zeit", "kyrillisch"];

    [Theory]
    [MemberData(nameof(Cases))]
    public void Render_FillsTheCard_ForAnyAmountOfData(string name)
    {
        var dto = name switch
        {
            "voll" => Review(win: Win()),
            "wenig" => Review("bert", 12, 9, 0, null),
            "langer-name" => Review("Maximiliane Schwarzenberger-Hohenlohe von Musterstadt", 1234, 365, 120, 12345, Win("Schwarzenberger-Hohenlohe, Maximilian Alexander", "WGM", 2388)),
            "ohne-zeit" => new YearReviewDto { Name = "magda", Year = 2026, Games = new() { League = 7, Lichess = 88 }, BestWin = Win() },
            "nur-sieg" => new YearReviewDto { Name = "magda", Year = 2026, BestWin = Win() },
            "nur-zeit" => Review(days: 0, board: 0, online: 0),
            "kyrillisch" => Review("Анна Примерова", win: Win("Примеров, Иван", "GM", 2510)),
            _ => new YearReviewDto { Year = 2026 },
        };
        using var b = Render(OgMetaService.YearReviewCard(dto), name);
        // Kopf immer; der äußere Rand bleibt frei, weil manche Dienste zuschneiden.
        Assert.True(Count(b, "orange", new(60, 40, 1140, 160)) > 500);
        for (var y = 30; y < 600; y++) for (var x = 0; x < 55; x++) Assert.Equal(SKColors.Black, b.GetPixel(x, y));
        for (var y = 30; y < 600; y++) for (var x = 1145; x < 1200; x++) Assert.Equal(SKColors.Black, b.GetPixel(x, y));
        // Springer: klein neben dem Jahr, wenn dort Platz ist; groß, wenn die Karte sonst leer wäre. Er steht nie auf einer Zahl.
        Assert.Equal(name is "langer-name" or "kyrillisch" or "leer", Knight(b, new(60, 30, 1140, 150)) == 0);
        if (name == "leer") { Assert.True(Knight(b, new(60, 180, 1140, 590)) > 2000); return; }
        Assert.Equal(0, Knight(b, new(60, 160, 1140, 600)));
        // Keine Lücke: in jedem Drittel der Fläche unter dem Kopf steht etwas.
        foreach (var left in new[] { 60, 420, 780 })
        {
            var used = 0;
            for (var y = 175; y < 595; y += 3) for (var x = left; x < left + 360; x += 3) if (b.GetPixel(x, y) != SKColors.Black) used++;
            Assert.True(used > 500, $"{name}: leer ab {left}");
        }
    }

    private static int Knight(SKBitmap b, SKRectI area)
    {
        var n = 0;
        for (var y = area.Top; y < area.Bottom; y++) for (var x = area.Left; x < area.Right; x++) if (b.GetPixel(x, y) == SKColor.Parse("#cf00ff")) n++;
        return n;
    }

    [Fact]
    public void YearFonts_AreEmbedded()
    {
        var names = typeof(OgImageService).Assembly.GetManifestResourceNames();
        foreach (var f in new[] { "BarlowCondensed-Bold.ttf", "BarlowCondensed-SemiBold.ttf", "NotoSerifJP-Slides.ttf" }) Assert.Contains(names, n => n.EndsWith("fonts." + f));
    }

    [Fact]
    public void ColorsAndKnight_MatchTheSlides()
    {
        var dir = AppContext.BaseDirectory;
        while (dir is not null && !File.Exists(Path.Combine(dir, "compose.dev.yml"))) dir = Path.GetDirectoryName(dir);
        var ts = File.ReadAllText(Path.Combine(dir!, "src/frontend/app/src/app/features/year-review/slides/slide-draw.ts"));
        foreach (var (name, hex) in OgImageService.YearColors) Assert.Matches(new Regex($@"\b{name}: '{hex}'"), ts);
        var knight = File.ReadAllText(Path.Combine(dir!, "src/frontend/app/src/app/features/year-review/slides/slide-knight.ts"));
        foreach (var (name, path) in OgImageService.KnightPaths) Assert.Contains($"{name}: '{path}'", knight);
    }

    [Fact]
    public async Task Page_HasShortTextAltAndAnAddressThatFollowsTheValues()
    {
        using var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        var u = new AppUser { Username = "magda", PasswordHash = "x", CreatedAt = new DateTime(2025, 1, 1, 0, 0, 0, DateTimeKind.Utc) };
        db.AppUsers.Add(u);
        await db.SaveChangesAsync();
        var reviews = new YearReviewService(db, new YearReviewWins(db));
        var year = DateTime.UtcNow.Year;
        await reviews.SaveSettingsAsync(u.Id, year, new YearReviewSettingsDto { ExtraOfflineMinutes = 120 });
        var token = await reviews.SetSharedAsync(u.Id, year, true);
        var og = new OgMetaService(null!, null!, null!, null!, db, new TestLogger<OgMetaService>(), yearReviews: reviews);

        var page = (await og.ResolvePageAsync($"/year/{token}", "https://rh.example"))!;
        Assert.Equal($"magda · Chess year {year}", page.Title);
        Assert.Equal("2 hours of training", page.Description);
        Assert.Equal($"magda · Chess year {year}: 2 hours of training", page.ImageAlt);
        Assert.Matches(@"\.png\?c=4&v=[0-9a-f]{10}$", page.ImageUrl);
        var html = OgController.Inject("<head></head>", page);
        Assert.Contains("og:image:alt", html);
        Assert.DoesNotContain("og:image:alt", OgController.Inject("<head></head>", page with { ImageAlt = null }));

        await reviews.SaveSettingsAsync(u.Id, year, new YearReviewSettingsDto { ExtraOfflineMinutes = 240 });
        Assert.NotEqual(page.ImageUrl, (await og.ResolvePageAsync($"/year/{token}", "https://rh.example"))!.ImageUrl);
        Assert.NotNull((await og.ResolveBoardAsync("year", token!))!.Year);
    }
}
