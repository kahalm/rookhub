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
using SkiaSharp;
using RookHub.Api.Services.Games;
using RookHub.Api.Services.Scoresheet;
using RookHub.Api.Services.Social;
using RookHub.Api.Controllers.Scoresheet;
using RookHub.Api.DTOs.Scoresheet;
using RookHub.Api.DTOs.Games;

namespace RookHub.Api.Tests.Scoresheet;

/// <summary>
/// Gemeinsamer Aufbau der Tests zu <see cref="ScoresheetScanService"/>. Die Tests liegen in mehreren Klassen
/// (<c>ScoresheetScan…Tests</c>), weil xUnit die Tests EINER Klasse nacheinander ausführt, mehrere Klassen aber gleichzeitig.
/// </summary>
public abstract class ScoresheetScanServiceTestBase : IDisposable
{
    protected readonly AppDbContext _db;
    protected readonly FakeVision _vision = new();
    protected readonly SavedGameService _games;
    protected ScoresheetScanService _service;

    protected ScoresheetScanServiceTestBase()
    {
        var options = new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options;
        _db = new AppDbContext(options);
        _games = TestServices.SavedGames(_db);
        _service = new ScoresheetScanService(_db, _vision, _games, new NotificationService(_db),
            NullLogger<ScoresheetScanService>.Instance);
    }

    public void Dispose() => _db.Dispose();

    /// <summary>Dienst mit eigenen Budgets (Dollar) — die Vorgaben sind für Tests zu großzügig. Die Tageszahl steht
    /// dabei hoch, damit die Tests das BUDGET prüfen und nicht an der einen Einlesung je Tag hängen bleiben.</summary>
    protected void WithBudgets(decimal userDaily, decimal userMonthly = 100m, decimal globalDaily = 1000m)
    {
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Scoresheet:DailyLimit"] = "20",
            ["Scoresheet:UserDailyUsd"] = userDaily.ToString(System.Globalization.CultureInfo.InvariantCulture),
            ["Scoresheet:UserMonthlyUsd"] = userMonthly.ToString(System.Globalization.CultureInfo.InvariantCulture),
            ["Scoresheet:GlobalDailyUsd"] = globalDaily.ToString(System.Globalization.CultureInfo.InvariantCulture),
        }).Build();
        _service = new ScoresheetScanService(_db, _vision, _games, new NotificationService(_db),
            NullLogger<ScoresheetScanService>.Instance, config);
    }

    /// <summary>Dienst mit eigener Tageszahl (<c>Scoresheet:DailyLimit</c>, Vorgabe 1).</summary>
    protected void WithDailyLimit(int limit)
    {
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Scoresheet:DailyLimit"] = limit.ToString(System.Globalization.CultureInfo.InvariantCulture),
        }).Build();
        _service = new ScoresheetScanService(_db, _vision, _games, new NotificationService(_db),
            NullLogger<ScoresheetScanService>.Instance, config);
    }

    /// <summary>Dienst MIT Nachdenken (<c>Scoresheet:Thinking=true</c>) — die Vorgabe ist seit 0.533.2 „nur abschreiben".</summary>
    protected void WithThinking()
    {
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Scoresheet:Thinking"] = "true",
        }).Build();
        _service = new ScoresheetScanService(_db, _vision, _games, new NotificationService(_db),
            NullLogger<ScoresheetScanService>.Instance, config);
    }

    /// <summary>Liefert der Reihe nach die hinterlegten Antworten und merkt sich die Aufträge.</summary>
    protected sealed class FakeVision : IScoresheetVisionClient
    {
        public bool IsConfigured { get; set; } = true;
        public string Model => "fake-model";
        public Queue<ScoresheetVisionResult> Answers { get; } = new();
        public List<string> Instructions { get; } = new();

        public List<int> MaxTokens { get; } = new();

        public List<ScoresheetReadMode> Modes { get; } = new();

        /// <summary>Hängen, bis abgebrochen wird — ein Aufruf, der den Laufzeit-Deckel reißt.</summary>
        public bool Hang { get; set; }

        /// <summary>Je Aufruf: wie viele Fotos kamen (mehrseitiges Formular).</summary>
        public List<int> PageCounts { get; } = new();

        public Task<ScoresheetVisionResult> ReadPagesAsync(IReadOnlyList<byte[]> pages, string instructions, int maxTokens,
            CancellationToken ct = default, ScoresheetReadMode mode = ScoresheetReadMode.Full)
        {
            PageCounts.Add(pages.Count);
            return ReadAsync(pages[0], instructions, maxTokens, ct, mode);
        }

        public async Task<ScoresheetVisionResult> ReadAsync(byte[] jpeg, string instructions, int maxTokens,
            CancellationToken ct = default, ScoresheetReadMode mode = ScoresheetReadMode.Full)
        {
            Instructions.Add(instructions);
            MaxTokens.Add(maxTokens);
            Modes.Add(mode);
            if (Hang) await Task.Delay(Timeout.Infinite, ct);
            return Answers.Count > 0 ? Answers.Dequeue() : new ScoresheetVisionResult(null, "failed");
        }
    }

    protected static byte[] Jpeg(int width = 40, int height = 30)
    {
        using var bmp = new SKBitmap(width, height);
        using var canvas = new SKCanvas(bmp);
        canvas.Clear(SKColors.White);
        using var img = SKImage.FromBitmap(bmp);
        using var data = img.Encode(SKEncodedImageFormat.Jpeg, 80);
        return data.ToArray();
    }

    protected async Task<AppUser> UserAsync(string name = "reader")
    {
        var u = new AppUser { Username = name, Email = $"{name}@test.com", PasswordHash = "x" };
        _db.AppUsers.Add(u);
        await _db.SaveChangesAsync();
        return u;
    }

    protected static readonly string[] Written =
    {
        "Sf3", "d5", "g3", "Sf6", "Lg2", "e6", "0-0", "Le7", "b3", "0-0", "Lb2", "c5", "d4", "Sc6", "Sd2", "b5",
        "dxc5", "Lxc5", "c4", "bxc4", "bxc4", "Le7", "Tc1", "Db6", "Lxf6", "Lxf6", "cxd5", "exd5", "e3", "Lf5",
        "Sb3", "Tad8", "Sd4", "Sxd4", "Sxd4", "Le4", "Dd2", "Tc8", "h4", "h5", "Lh3", "Tc4", "Txc4", "dxc4",
        "Tc1", "Ld3", "Lf1", "Lxd4", "Qxd4", "Dxd4", "Td1", "Td8", "Dg5", "Td5", "De7", "Tf5", "De8+", "Kh7",
        "De1", "Tf3", "Lxd3", "Txd3", "Txd3", "Dxd3", "De7", "Df3",
    };

    /// <summary>Eine Antwort, wie das Modell sie schickt: nur die Einträge, ohne SAN-Lesart (die schwerste Form).</summary>
    protected static string Answer(IEnumerable<string> written, string? white = "Didi", string? black = "Patrick",
        IReadOnlyDictionary<int, string>? clocks = null)
        => JsonSerializer.Serialize(new
        {
            notationLanguage = "de", @event = "Simultan 2026", site = "Schwaz", date = "5.6.26", dateIso = "2026-06-05",
            round = "1", white, black, result = "0-1",
            moves = written.Select((w, i) => new
            {
                moveNumber = i / 2 + 1, color = i % 2 == 0 ? "w" : "b", written = w, san = "", alternatives = Array.Empty<string>(),
                confidence = "high", note = "", clock = clocks?.GetValueOrDefault(i) ?? "",
            }),
            remarks = "",
        });

    protected async Task<ScoresheetScanDto> UploadAndProcessAsync(int userId)
    {
        var (scan, reason) = await _service.CreateAsync(userId, Jpeg(), "image/jpeg", "IMG_1.jpg", "de");
        Assert.Null(reason);
        Assert.Equal(scan!.Id, await _service.ClaimNextAsync(default));
        await _service.ProcessAsync(scan.Id, default);
        return (await _service.GetAsync(userId, scan.Id))!;
    }

    /// <summary>Dienst im Modus „von außen" (<c>Scoresheet:Reader=external</c>, 0.687.0): der Watcher liest statt des
    /// Modells — kein Schlüssel nötig.</summary>
    protected void WithExternalReader()
    {
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Scoresheet:Reader"] = "external",
        }).Build();
        _service = new ScoresheetScanService(_db, _vision, _games, new NotificationService(_db),
            NullLogger<ScoresheetScanService>.Instance, config);
    }

    protected GameCorrectionController Controller(int userId)
    {
        var c = new GameCorrectionController(_games, _service);
        c.ControllerContext = new ControllerContext
        {
            HttpContext = new DefaultHttpContext
            {
                User = new ClaimsPrincipal(new ClaimsIdentity(new[] { new Claim(ClaimTypes.NameIdentifier, userId.ToString()) }, "Test")),
            },
        };
        return c;
    }

    protected static ScoresheetScanService.ScanActor As(int userId) => ScoresheetScanService.ScanActor.User(userId);
}
