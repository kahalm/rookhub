using System.Reflection;
using System.Security.Claims;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Controllers.Games;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Games;
using RookHub.Api.DTOs.Scoresheet;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.Games;
using RookHub.Api.Services.Og;

namespace RookHub.Api.Tests.Games;

/// <summary>„Kurz erzählt“ mit Fassungsnummer: ein Text aus einer älteren Aufbereitung wird beim Öffnen der EIGENEN Partie im
/// Hintergrund ersetzt — einmal, nie über Teilen-Link oder Link-Vorschau. Mit dem echten Auslöser und einem Modell, das auf
/// Zuruf antwortet.</summary>
public class GameRecapVersionTests : IDisposable
{
    private const string Old = "Alter Text.", New = "Neuer Text.";
    private const string Token = "recapVersionTokenAAAA";

    private readonly ServiceProvider _services;
    private readonly AppDbContext _db;
    private readonly GateLlm _llm = new();
    private readonly QuietHoursTests.ManualTime _time = new() { Now = new DateTimeOffset(2027, 1, 1, 12, 0, 0, TimeSpan.Zero) };
    private readonly GameRecapFailures _failures;
    private readonly GameExplanationJobs _jobs = new();
    private readonly CountingScheduler _scheduler;
    private readonly GameReadGate _gameRead = new();

    public GameRecapVersionTests()
    {
        _failures = new GameRecapFailures(_time);
        var name = Guid.NewGuid().ToString();
        var services = new ServiceCollection();
        services.AddLogging();
        services.AddDbContext<AppDbContext>(o => o.UseInMemoryDatabase(name));
        services.AddScoped<AppDbContext>(sp => new GatedContext(sp.GetRequiredService<DbContextOptions<AppDbContext>>(), _gameRead));
        services.AddSingleton<IClaudeJsonClient>(_llm);
        services.AddSingleton(_failures);
        services.AddSingleton(_jobs);
        services.AddScoped(sp => TestServices.SavedGames(sp.GetRequiredService<AppDbContext>()));
        services.AddScoped(sp => new GameMoveExplanationService(sp.GetRequiredService<AppDbContext>(), _llm, _jobs,
            sp.GetRequiredService<IServiceScopeFactory>(), NullLogger<GameMoveExplanationService>.Instance));
        services.AddScoped(sp => new GameRoastService(sp.GetRequiredService<AppDbContext>(), _llm,
            sp.GetRequiredService<SavedGameService>(), NullLogger<GameRoastService>.Instance));
        services.AddScoped<GameRecapService>();
        services.AddScoped<GameReviewTexts>();
        _services = services.BuildServiceProvider();
        _db = _services.CreateScope().ServiceProvider.GetRequiredService<AppDbContext>();
        _scheduler = new CountingScheduler(_services.GetRequiredService<IServiceScopeFactory>());
    }

    public void Dispose()
    {
        _llm.Gate.TrySetResult();
        _gameRead.Release.Set();
        _db.Dispose();
        _services.Dispose();
    }

    /// <summary>Antwortet erst, wenn <see cref="Gate"/> offen ist; <see cref="Answer"/> <c>null</c> = Modell antwortet nicht.</summary>
    private sealed class GateLlm : IClaudeJsonClient
    {
        public TaskCompletionSource Gate { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public string? Answer { get; set; } = "{\"recap\":\"" + New + "\"}";
        public int Calls;
        /// <summary>Der erste Aufruf ist da.</summary>
        public TaskCompletionSource Called { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public bool IsConfigured => true;
        public bool IsLocal => true;
        public string TranslationModel => "fake-local";
        public Task<string?> GenerateHintsJsonAsync(string system, string userPrompt, CancellationToken ct = default) => Task.FromResult<string?>(null);
        public Task<string?> TranslateCommentsJsonAsync(string system, string userPrompt, CancellationToken ct = default) => Task.FromResult<string?>(null);
        public async Task<string?> CompleteJsonAsync(string purpose, string system, string userPrompt, JsonNode schema, int maxTokens, CancellationToken ct = default)
        {
            Interlocked.Increment(ref Calls);
            Called.TrySetResult();
            await Gate.Task;
            return Answer;
        }
    }

    /// <summary>Hält den nächsten Zugriff auf <see cref="SavedGame"/> an, sobald <see cref="Armed"/> gesetzt ist (einmal).</summary>
    private sealed class GameReadGate
    {
        public int Armed;
        public TaskCompletionSource Reached { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public ManualResetEventSlim Release { get; } = new();
    }

    private sealed class GatedContext(DbContextOptions<AppDbContext> options, GameReadGate gate) : AppDbContext(options)
    {
        public override DbSet<TEntity> Set<TEntity>()
        {
            if (typeof(TEntity) == typeof(SavedGame) && Interlocked.Exchange(ref gate.Armed, 0) == 1)
            {
                gate.Reached.TrySetResult();
                gate.Release.Wait(TimeSpan.FromSeconds(30));
            }
            return base.Set<TEntity>();
        }
    }

    /// <summary>Der echte Auslöser, dessen Läufe der Test abwarten kann.</summary>
    private sealed class CountingScheduler(IServiceScopeFactory scopes)
        : GameReviewTextScheduler(scopes, NullLogger<GameReviewTextScheduler>.Instance)
    {
        public List<Task> Runs { get; } = new();
        internal override void ExecuteRecap(int savedGameId) => Runs.Add(Task.Run(async () =>
        {
            using var scope = scopes.CreateScope();
            await scope.ServiceProvider.GetRequiredService<GameReviewTexts>().WriteRecapAsync(savedGameId, CancellationToken.None);
        }));
    }

    private async Task<(int UserId, int GameId)> SeedAsync(int version, string? reviewLanguage = "de", string language = "de")
    {
        var user = new AppUser { Username = "u" + Guid.NewGuid().ToString("N")[..8], PasswordHash = "x" };
        _db.AppUsers.Add(user);
        await _db.SaveChangesAsync();
        var analysis = new GameAnalysis
        {
            UserId = user.Id, Pgn = "1. e4 *", StartFen = "startpos", Status = GameAnalysisStatus.Done, PlyCount = 1,
            Origin = GameAnalysisOrigin.SavedGame,
        };
        analysis.Positions.Add(new GameAnalysisPosition
        {
            Ply = 0, Fen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1", GameMoveUci = "e2e4", GameMoveSan = "e4",
            CandidatesJson = """[{"uci":"e2e4","cp":30}]""", Depth = 20,
        });
        _db.GameAnalyses.Add(analysis);
        await _db.SaveChangesAsync();
        var game = new SavedGame
        {
            UserId = user.Id, Source = "lichess", Pgn = "1. e4 *", White = "Weiss", Black = "Schwarz", Result = "*",
            ShareToken = Token, GameAnalysisId = analysis.Id, ReviewLanguage = reviewLanguage,
        };
        _db.SavedGames.Add(game);
        await _db.SaveChangesAsync();
        _db.GameRecaps.Add(new GameRecap
        {
            SavedGameId = game.Id, Language = language, Text = Old, Version = version, CreatedAt = DateTime.UtcNow.AddDays(-30),
        });
        await _db.SaveChangesAsync();
        return (user.Id, game.Id);
    }

    private async Task<GameRecapDto> OpenAsync(int userId, int gameId)
    {
        using var scope = _services.CreateScope();
        var controller = new GameRecapController(scope.ServiceProvider.GetRequiredService<GameRecapService>(), _scheduler)
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.NameIdentifier, userId.ToString())], "t")),
                },
            },
        };
        return Assert.IsType<GameRecapDto>(Assert.IsType<OkObjectResult>((await controller.Get(gameId, default)).Result).Value);
    }

    private async Task FinishAsync()
    {
        _llm.Gate.TrySetResult();
        await Task.WhenAll(_scheduler.Runs).WaitAsync(TimeSpan.FromSeconds(30));
    }

    private Task<GameRecap> RowAsync() => _db.GameRecaps.AsNoTracking().SingleAsync();

    [Fact]
    public async Task OutdatedText_OwnerOpens_OldTextComesBack_AndIsReplacedOnce()
    {
        var (userId, gameId) = await SeedAsync(version: 0);

        // Zwei Abrufe, während das Modell noch schreibt: beide bekommen den alten Text, geschrieben wird einmal.
        var first = await OpenAsync(userId, gameId);
        var second = await OpenAsync(userId, gameId);
        Assert.Equal((Old, true), (first.Text, first.Pending));
        Assert.Equal((Old, true), (second.Text, second.Pending));
        Assert.Equal(Old, (await RowAsync()).Text);

        await FinishAsync();
        Assert.Equal(1, _llm.Calls);
        var row = await RowAsync();
        Assert.Equal((New, GameRecapService.CurrentVersion), (row.Text, row.Version));

        // Danach ist nichts mehr zu tun — auch nicht für einen verspäteten Auftrag.
        var runs = _scheduler.Runs.Count;
        var third = await OpenAsync(userId, gameId);
        Assert.Equal((New, false), (third.Text, third.Pending));
        Assert.Equal(runs, _scheduler.Runs.Count);
        _scheduler.ScheduleRecap(gameId);
        await FinishAsync();
        Assert.Equal(1, _llm.Calls);
    }

    [Fact]
    public async Task CurrentText_OwnerOpens_NothingIsScheduled()
    {
        var (userId, gameId) = await SeedAsync(GameRecapService.CurrentVersion);

        var dto = await OpenAsync(userId, gameId);

        Assert.Equal((Old, false), (dto.Text, dto.Pending));
        Assert.Empty(_scheduler.Runs);
    }

    /// <summary>Gezeigt wird mangels Text in der Sprache der Partie der jüngste — ersetzt werden muss genau der.</summary>
    [Fact]
    public async Task OutdatedText_InAnotherLanguageThanTheGame_IsReplacedInItsOwnLanguage()
    {
        var (userId, gameId) = await SeedAsync(version: 0, reviewLanguage: "hr", language: "en");

        await OpenAsync(userId, gameId);
        await FinishAsync();

        var row = await RowAsync();
        Assert.Equal(("en", New), (row.Language, row.Text));
        Assert.False((await OpenAsync(userId, gameId)).Pending);
    }

    [Fact]
    public async Task FailedRewrite_KeepsTheOldText_AndPauses()
    {
        var (userId, gameId) = await SeedAsync(version: 0);
        _llm.Answer = null;

        Assert.True((await OpenAsync(userId, gameId)).Pending);
        await FinishAsync();
        var calls = _llm.Calls;
        Assert.InRange(calls, 1, 2);   // höchstens eine Nachfrage
        Assert.Equal((Old, 0), ((await RowAsync()).Text, (await RowAsync()).Version));

        // In der Pause: alter Text, kein „pending“, kein Auftrag.
        var paused = await OpenAsync(userId, gameId);
        Assert.Equal((Old, false), (paused.Text, paused.Pending));
        Assert.Single(_scheduler.Runs);

        // Danach ein neuer Versuch.
        _time.Now += GameRecapFailures.Pause + TimeSpan.FromMinutes(1);
        _llm.Answer = "{\"recap\":\"" + New + "\"}";
        Assert.True((await OpenAsync(userId, gameId)).Pending);
        await FinishAsync();
        Assert.Equal(calls + 1, _llm.Calls);
        Assert.Equal(New, (await RowAsync()).Text);
    }

    /// <summary>Der zweite Auftrag hat die erste Pausenprüfung schon hinter sich, als der erste scheitert und die Sperre
    /// freigibt — die Prüfung IN der Sperre muss ihn aufhalten.</summary>
    [Fact]
    public async Task SecondJob_PastTheFirstCheck_WhenTheFirstFails_DoesNotAskTheModelAgain()
    {
        var (_, gameId) = await SeedAsync(version: 0);
        _llm.Answer = null;
        _scheduler.ScheduleRecap(gameId);
        await _llm.Called.Task.WaitAsync(TimeSpan.FromSeconds(30));

        // Angehalten wird beim Lesen der Partie — die erste Zeile nach der ersten Prüfung.
        _gameRead.Armed = 1;
        _scheduler.ScheduleRecap(gameId);
        await _gameRead.Reached.Task.WaitAsync(TimeSpan.FromSeconds(30));
        Assert.False(_failures.IsPaused(gameId));

        _llm.Gate.TrySetResult();
        await _scheduler.Runs[0].WaitAsync(TimeSpan.FromSeconds(30));
        Assert.True(_failures.IsPaused(gameId));
        var calls = _llm.Calls;

        _gameRead.Release.Set();
        await FinishAsync();
        Assert.Equal(calls, _llm.Calls);
    }

    /// <summary>Korrigiert der Besitzer die Partie, während das Modell schreibt, wird der Text aus den alten Fakten verworfen —
    /// ohne Pause, auch wenn das Modell gescheitert ist.</summary>
    [Theory]
    [InlineData("1-0", "e4", "Weiss", true)]
    [InlineData("1-0", "e4", "Weiss", false)]
    [InlineData("*", "d4", "Weiss", true)]
    [InlineData("*", "e4", "Anders", true)]
    public async Task GameCorrectedWhileWriting_TextIsDropped_WithoutAPause(string result, string move, string white, bool answers)
    {
        var (userId, gameId) = await SeedAsync(version: 0);
        if (!answers) _llm.Answer = null;
        await OpenAsync(userId, gameId);
        await _llm.Called.Task.WaitAsync(TimeSpan.FromSeconds(30));

        Assert.NotNull(await TestServices.SavedGames(_db).UpdateAsync(userId, gameId,
            new GameUpdateDto { White = white, Black = "Schwarz", Result = result, Moves = [new() { San = move }] }));
        await FinishAsync();

        // Ergebnis und Züge löschen den alten Text, ein neuer Name lässt ihn mit der alten Fassung stehen.
        var rows = await _db.GameRecaps.AsNoTracking().ToListAsync();
        if (white == "Weiss") Assert.Empty(rows);
        else Assert.Equal((Old, 0), (Assert.Single(rows).Text, rows[0].Version));
        Assert.False(_failures.IsPaused(gameId));

        // Andere Züge brauchen erst eine neue Analyse; sonst schreibt das nächste Öffnen aus den neuen Fakten.
        _llm.Answer = "{\"recap\":\"" + New + "\"}";
        Assert.Equal(move == "e4", (await OpenAsync(userId, gameId)).Pending);
        await FinishAsync();
        if (move == "e4") Assert.Equal((New, GameRecapService.CurrentVersion), ((await RowAsync()).Text, (await RowAsync()).Version));
    }

    /// <summary>Teilen-Link und Link-Vorschau lesen nur; der einzige Auslöser verlangt Anmeldung und die eigene Partie.</summary>
    [Fact]
    public async Task OutdatedText_ShareLink_Preview_AndStrangers_NeverTriggerARewrite()
    {
        var (_, gameId) = await SeedAsync(version: 0);
        var stranger = new AppUser { Username = "fremd", PasswordHash = "x" };
        _db.AppUsers.Add(stranger);
        await _db.SaveChangesAsync();

        // Ohne Anmeldung kommt niemand an den Abruf …
        Assert.NotNull(typeof(GameRecapController).GetCustomAttribute<AuthorizeAttribute>());
        Assert.Empty(typeof(GameRecapController).GetMethods().Where(m => m.GetCustomAttribute<AllowAnonymousAttribute>() != null));
        // … mit fremdem Konto gibt es die Partie nicht …
        var controller = new GameRecapController(new GameRecapService(_db, _llm, TestServices.SavedGames(_db),
            NullLogger<GameRecapService>.Instance, _failures), _scheduler)
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.NameIdentifier, stranger.Id.ToString())], "t")),
                },
            },
        };
        Assert.IsType<NotFoundResult>((await controller.Get(gameId, default)).Result);

        // … und Teilen-Link wie Vorschau liefern den alten Text, ohne etwas anzustoßen (wer den Auslöser überhaupt
        // hält, prüft TextScheduler_IsHeldOnlyByTheKnownTypes).
        var games = TestServices.SavedGames(_db);
        Assert.Equal(Old, (await games.GetSharedAsync(Token))!.Recap);
        var meta = new OgMetaService(games, null!, null!, null!, _db, NullLogger<OgMetaService>.Instance);
        Assert.Equal(Old, (await meta.ResolvePageAsync("/g/" + Token, "https://rh.example"))!.Description);

        Assert.Empty(_scheduler.Runs);
        Assert.Equal(0, _llm.Calls);
        Assert.Equal(0, (await RowAsync()).Version);
    }

    /// <summary>Jeder Typ der API, der den Auslöser (oder die Texte selbst) im Konstruktor nimmt. Ein neuer Halter macht den Test
    /// rot: erst prüfen, dass er das Schreiben nicht über Teilen-Link oder Link-Vorschau anstößt, dann hier eintragen.</summary>
    [Fact]
    public void TextScheduler_IsHeldOnlyByTheKnownTypes()
    {
        string[] allowed =
        [
            "GameAnalysisPump",      // nach fertiger Analyse bzw. Vertiefung
            "GameAnalysisService",   // reicht ihn an die Pumpe durch
            "GameRecapController",   // Öffnen der eigenen Partie, nur angemeldet
        ];
        Type[] triggers = [typeof(IGameReviewTextScheduler), typeof(GameReviewTextScheduler), typeof(GameReviewTexts)];
        var holders = typeof(GameRecapController).Assembly.GetTypes()
            .Where(t => t.GetConstructors(BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic)
                .Any(c => c.GetParameters().Any(p => triggers.Contains(p.ParameterType))))
            .Select(t => t.Name).Order(StringComparer.Ordinal);

        Assert.Equal(allowed, holders);
    }
}
