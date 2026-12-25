using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Controllers.BoardPhoto;
using RookHub.Api.Data;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.BoardPhoto;
using SkiaSharp;
using Xunit;

namespace RookHub.Api.Tests.BoardPhoto;

/// <summary>„Stellung aus Bild“: Freischaltung, gemeinsames Monatslimit, Tagesgrenze, Abrechnung. Kein echter Aufruf.</summary>
public class BoardPhotoServiceTests
{
    private const string Kings =
        """{"pieces":[{"piece":"K","x":130,"y":370,"sure":true,"alternatives":[]},{"piece":"k","x":130,"y":30,"sure":true,"alternatives":[]}],"hidden":[]}""";
    private static readonly PhotoPoint[] Corners = [new(0, 400), new(0, 0), new(400, 0), new(400, 400)];

    private sealed class FakeVision(Func<int, AnthropicStreamResult> answer) : IBoardPhotoVisionClient
    {
        public int Calls;
        public bool IsConfigured { get; init; } = true;
        public Task<AnthropicStreamResult> ReadAsync(byte[] jpeg, int width, int height, CancellationToken ct)
            => Task.FromResult(answer(Interlocked.Increment(ref Calls)));
    }

    private sealed class Clock(DateTimeOffset now) : TimeProvider
    {
        public DateTimeOffset Now = now;
        public override DateTimeOffset GetUtcNow() => Now;
    }

    private readonly string _dbName = Guid.NewGuid().ToString();
    private readonly Clock _clock = new(new DateTimeOffset(2026, 12, 13, 12, 0, 0, TimeSpan.Zero));
    private AppDbContext Db() => new(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(_dbName).Options);

    private static BoardPhotoOptions Options(params (string, string?)[] s) =>
        new(new ConfigurationBuilder().AddInMemoryCollection(s.ToDictionary(x => "BoardPhoto:" + x.Item1, x => x.Item2)).Build());

    private BoardPhotoService Service(AppDbContext db, FakeVision vision, BoardPhotoOptions? options = null)
    {
        options ??= Options();
        return new(vision, new BoardPhotoBudget(db, options, _clock), options, NullLogger<BoardPhotoService>.Instance);
    }

    private async Task<int> UserAsync(string name = "u", bool admin = false)
    {
        await using var db = Db();
        var u = new AppUser { Username = name, Email = name + "@t.local", PasswordHash = "x", IsAdmin = admin };
        db.AppUsers.Add(u);
        await db.SaveChangesAsync();
        return u.Id;
    }

    private static byte[] Jpeg(int size = 400)
    {
        using var bmp = new SKBitmap(size, size);
        using (var c = new SKCanvas(bmp)) c.Clear(SKColors.Gray);
        using var img = SKImage.FromBitmap(bmp);
        using var data = img.Encode(SKEncodedImageFormat.Jpeg, 80);
        return data.ToArray();
    }

    private static AnthropicStreamResult Ok => new(Kings, null, 1000, 100);   // 1 000 × 4 + 100 × 20 = 6 000 µ$

    [Fact]
    public void Vorgaben_undLeereWerte()
    {
        foreach (var o in new[] { Options(), Options(("Enabled", ""), ("MonthlyLimitUsd", ""), ("DailyPerUser", ""), ("Model", "")) })
            Assert.Equal((true, 50_000_000L, 20, "claude-opus-5-5"), (o.Enabled, o.MonthlyLimitMicroUsd, o.DailyPerUser, o.Model));
        Assert.False(Options(("Enabled", "false")).Enabled);
    }

    [Fact]
    public async Task Lesen_liefertStellung_undVerbuchtBeideLesungenGenau()
    {
        var user = await UserAsync();
        var vision = new FakeVision(_ => Ok);
        await using var db = Db();
        var (r, reason) = await Service(db, vision).ReadAsync(user, Jpeg(), Corners);
        Assert.Null(reason);
        Assert.Equal("2k5/8/8/8/8/8/8/2K5", r!.Placement);
        Assert.Equal(2, vision.Calls);
        await using var check = Db();
        var row = await check.BoardPhotoReads.SingleAsync();
        Assert.Equal((12_000L, 2000, 200, (string?)null), (row.CostMicroUsd, row.InputTokens, row.OutputTokens, row.Error));
        Assert.Equal(12_000, (await check.BoardPhotoMonths.SingleAsync(m => m.Month == 202612)).SpentMicroUsd);
    }

    [Fact]
    public async Task EineGescheiterteLesung_reichtTrotzdem()
    {
        var user = await UserAsync();
        await using var db = Db();
        var (r, reason) = await Service(db, new FakeVision(n => n == 1 ? new(null, "failed", 0, 0) : Ok)).ReadAsync(user, Jpeg(), Corners);
        Assert.Null(reason);
        Assert.NotNull(r);
    }

    [Fact]
    public async Task Monatslimit_giltUeberAlleKonten_auchFuerAdmins_undNaechstenMonatWiederFrei()
    {
        int a = await UserAsync("a"), admin = await UserAsync("chef", admin: true);
        var options = Options(("MonthlyLimitUsd", "0.41"));   // eine Reserve (0,40 $) passt, danach nicht mehr
        var vision = new FakeVision(_ => new(Kings, null, 2000, 100));   // 2 × 10 000 µ$
        await using (var db = Db()) Assert.Null((await Service(db, vision, options).ReadAsync(a, Jpeg(), Corners)).Reason);
        await using (var db = Db())
        {
            Assert.Equal("monthlyBudget", (await Service(db, vision, options).ReadAsync(admin, Jpeg(), Corners)).Reason);
            var st = await Service(db, vision, options).StatusAsync(admin);
            Assert.Equal((true, "monthlyBudget", true), (st.Available, st.Blocked, st.Unlimited));
        }
        Assert.Equal(2, vision.Calls);
        _clock.Now = new DateTimeOffset(2027, 1, 1, 0, 0, 1, TimeSpan.Zero);
        await using (var db = Db()) Assert.Null((await Service(db, vision, options).ReadAsync(admin, Jpeg(), Corners)).Reason);
    }

    [Fact]
    public async Task Tagesgrenze_jeKonto_AdminAusgenommen_morgenWiederFrei()
    {
        int a = await UserAsync("a"), b = await UserAsync("b"), admin = await UserAsync("chef", admin: true);
        var options = Options(("DailyPerUser", "2"));
        var vision = new FakeVision(_ => Ok);
        async Task<string?> Go(int user) { await using var db = Db(); return (await Service(db, vision, options).ReadAsync(user, Jpeg(), Corners)).Reason; }
        Assert.Null(await Go(a));
        Assert.Null(await Go(a));
        Assert.Equal("dailyLimit", await Go(a));
        Assert.Null(await Go(b));
        for (var i = 0; i < 3; i++) Assert.Null(await Go(admin));
        await using (var db = Db())
        {
            var st = await Service(db, vision, options).StatusAsync(a);
            Assert.Equal(("dailyLimit", 2, 2), (st.Blocked, st.UsedToday, st.DailyLimit));
        }
        _clock.Now = _clock.Now.AddDays(1);
        Assert.Null(await Go(a));
    }

    [Fact]
    public async Task GleichzeitigeAnfragen_ueberschreitenDasLimitNicht()
    {
        var users = new List<int>();
        for (var i = 0; i < 8; i++) users.Add(await UserAsync("p" + i));
        var options = Options(("MonthlyLimitUsd", "1.25"));   // drei Reserven zu 0,40 $
        var results = await Task.WhenAll(users.Select(async u =>
        {
            await using var db = Db();
            return (await new BoardPhotoBudget(db, options, _clock).ReserveAsync(u)).Blocked;
        }));
        Assert.Equal(3, results.Count(r => r == null));
        Assert.All(results.Where(r => r != null), r => Assert.Equal("monthlyBudget", r));
    }

    [Fact]
    public async Task Fehlschlag_ohneKosten_zaehltNicht_undGibtDieReserveZurueck()
    {
        var user = await UserAsync();
        var options = Options(("DailyPerUser", "1"));
        await using (var db = Db())
            Assert.Equal("failed", (await Service(db, new FakeVision(_ => new(null, "failed", 0, 0)), options).ReadAsync(user, Jpeg(), Corners)).Reason);
        await using (var db = Db())
        {
            Assert.Equal(0, (await db.BoardPhotoMonths.SingleAsync()).SpentMicroUsd);
            Assert.Null((await Service(db, new FakeVision(_ => Ok), options).StatusAsync(user)).Blocked);
        }
        // bezahlt, aber abgelehnt: zählt
        await using (var db = Db())
            Assert.Equal("refused", (await Service(db, new FakeVision(_ => new(null, "refused", 500, 5)), options).ReadAsync(user, Jpeg(), Corners)).Reason);
        await using (var db = Db()) Assert.Equal("dailyLimit", (await Service(db, new FakeVision(_ => Ok), options).StatusAsync(user)).Blocked);
    }

    [Fact]
    public async Task Abgeschaltet_ohneSchluessel_odersSchlechteEingabe_kostetNichts()
    {
        var user = await UserAsync();
        var vision = new FakeVision(_ => Ok);
        await using var db = Db();
        Assert.Equal("notAvailable", (await Service(db, vision, Options(("Enabled", "false"))).ReadAsync(user, Jpeg(), Corners)).Reason);
        var none = new FakeVision(_ => Ok) { IsConfigured = false };
        Assert.False((await Service(db, none).StatusAsync(user)).Available);
        Assert.Equal("notAvailable", (await Service(db, none).ReadAsync(user, Jpeg(), Corners)).Reason);
        Assert.Equal("unsupportedImage", (await Service(db, vision).ReadAsync(user, [1, 2, 3], Corners)).Reason);
        Assert.Equal("invalidCorners", (await Service(db, vision).ReadAsync(user, Jpeg(), new PhotoPoint[4])).Reason);
        Assert.Equal(0, vision.Calls);
        Assert.False(await db.BoardPhotoReads.AnyAsync());
    }

    [Fact]
    public async Task Endpunkt_nurAngemeldet_undAbsagenMitGrund()
    {
        Assert.NotNull(Attribute.GetCustomAttribute(typeof(BoardPhotoController), typeof(AuthorizeAttribute)));
        Assert.Null(BoardPhotoController.ParseCorners("1,2,3"));
        Assert.Null(BoardPhotoController.ParseCorners("1,2,3,4,5,6,7,x"));
        Assert.Equal(new PhotoPoint(-1.5, 2), BoardPhotoController.ParseCorners("-1.5,2,3,4,5,6,7,8")![0]);

        var user = await UserAsync();
        await using var db = Db();
        var c = new BoardPhotoController(Service(db, new FakeVision(_ => Ok), Options(("DailyPerUser", "0"))))
        {
            ControllerContext = new() { HttpContext = new DefaultHttpContext { User = new(new System.Security.Claims.ClaimsIdentity(
                [new System.Security.Claims.Claim(System.Security.Claims.ClaimTypes.NameIdentifier, user.ToString())], "t")) } },
        };
        Assert.Equal(400, Assert.IsType<ObjectResult>((await c.Read(null, null, default)).Result).StatusCode);
        var jpeg = Jpeg();
        var file = new FormFile(new MemoryStream(jpeg), 0, jpeg.Length, "file", "b.jpg");
        Assert.Equal(409, Assert.IsType<ObjectResult>((await c.Read(file, "0,400,0,0,400,0,400,400", default)).Result).StatusCode);
    }

    /// <summary>Ein verbrauchtes Kontingent steht fest, bevor das Bild angefasst wird.</summary>
    [Fact]
    public async Task VerbrauchtesKontingent_wirdVorDemBildGeprueft()
    {
        var user = await UserAsync();
        var options = Options(("DailyPerUser", "1"));
        var vision = new FakeVision(_ => Ok);
        await using (var db = Db()) Assert.Null((await Service(db, vision, options).ReadAsync(user, Jpeg(), Corners)).Reason);
        await using (var db = Db()) Assert.Equal("dailyLimit", (await Service(db, vision, options).ReadAsync(user, [1, 2, 3], Corners)).Reason);
    }
}
