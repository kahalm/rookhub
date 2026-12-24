using RookHub.Api.Services.Chessable;
using System.Security.Claims;
using System.Text;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Configuration;
using RookHub.Api.Controllers;
using RookHub.Api.Data;
using RookHub.Api.DTOs;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.Courses;
using RookHub.Api.Services.Repertoires;
using RookHub.Api.Services.Engines;
using RookHub.Api.Services.Accounts;
using RookHub.Api.Controllers.Repertoires;
using RookHub.Api.DTOs.Repertoires;
using RookHub.Api.DTOs.Chessable;

namespace RookHub.Api.Tests.Repertoires;

public class RepertoireControllerTests : IDisposable
{
    private readonly AppDbContext _db;
    private readonly RepertoireService _service;
    private readonly RepertoireController _controller;
    private readonly RecordingReprocessLauncher _launcher = new();

    public RepertoireControllerTests()
    {
        var options = new DbContextOptionsBuilder<AppDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString())
            .Options;
        _db = new AppDbContext(options);
        var cache = new MemoryCache(new MemoryCacheOptions());
        _service = TestServices.Repertoire(_db, cache);
        var conversion = TestServices.Conversion(_db, repertoire: _service);
        _controller = new RepertoireController(_service, ReprocessTestHelper.Build(_db), _launcher, new RepertoireTrainingService(_db), new SharedLineService(_db), new RepertoirePositionLookupService(new RepertoireLineSource(_db, cache), _db, new RepertoirePositionIndexer(_db)), new FlashcardMarkService(_db), new RepertoireSimilarityService(new RepertoireLineSource(_db, cache)), conversion);
    }

    public void Dispose() => _db.Dispose();

    private void SetUser(int userId)
    {
        var claims = new[] { new Claim(ClaimTypes.NameIdentifier, userId.ToString()) };
        _controller.ControllerContext = new ControllerContext
        {
            HttpContext = new DefaultHttpContext
            {
                User = new ClaimsPrincipal(new ClaimsIdentity(claims, "Test"))
            }
        };
    }

    private async Task<AppUser> CreateUserAsync(string username = "testuser")
    {
        var user = new AppUser
        {
            Username = username,
            Email = $"{username}@test.com",
            PasswordHash = "hash"
        };
        _db.AppUsers.Add(user);
        await _db.SaveChangesAsync();
        return user;
    }

    private async Task<Repertoire> CreateRepertoireAsync(int userId, string name = "Test Rep")
    {
        var rep = new Repertoire { UserId = userId, Name = name };
        _db.Repertoires.Add(rep);
        await _db.SaveChangesAsync();
        return rep;
    }

    // ---- Chessable-Fehler je Linie (0.886.0) ----

    [Fact]
    public async Task ChessableMisses_OnlyOidsOfThisRepertoire_ForeignRepertoireIs404()
    {
        var user = await CreateUserAsync();
        var rep = await CreateRepertoireAsync(user.Id);
        const string pgn = "[Event \"x\"]\n[ChessableOid \"41\"]\n\n1. e4 e5 *\n";
        _db.RepertoireFiles.Add(new RepertoireFile { RepertoireId = rep.Id, FileName = "a.pgn", PgnContent = pgn, FileSize = pgn.Length });
        _db.ChessableSessionMoves.Add(new ChessableSessionMove { UserId = user.Id, Bid = "1", Oid = "41", MovesJson = """[{"mid":0,"practiceMode":"w","wrong":["d4"]}]""" });
        _db.ChessableSessionMoves.Add(new ChessableSessionMove { UserId = user.Id, Bid = "1", Oid = "42", MovesJson = """[{"mid":0,"practiceMode":"w","wrong":["c4"]}]""" });
        await _db.SaveChangesAsync();
        SetUser(user.Id);

        var ok = Assert.IsType<OkObjectResult>((await _controller.ChessableMisses(rep.Id, new ChessableLineHistory(_db), default)).Result);
        var map = Assert.IsType<Dictionary<string, List<ChessableLineHistory.RawMiss>>>(ok.Value);
        Assert.Equal(["41"], map.Keys);
        Assert.Equal(new ChessableLineHistory.RawMiss(0, "w", 1, "d4"), Assert.Single(map["41"]));

        var other = await CreateUserAsync("other");
        SetUser(other.Id);
        await Assert.ThrowsAnyAsync<Exception>(() => _controller.ChessableMisses(rep.Id, new ChessableLineHistory(_db), default));
    }

    // ---- Lochfinder ----

    private RepertoireExplorerService Explorer()
    {
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?> { ["Encryption:Key"] = "TestEncryptionKey32CharsLong!!!!" })
            .Build();
        var gate = new LichessExplorerGate(refillInterval: TimeSpan.Zero);
        var client = new LichessExplorerClient(new HttpClient(), gate,
            Microsoft.Extensions.Logging.Abstractions.NullLogger<LichessExplorerClient>.Instance);
        var local = new LocalExplorerClient(new HttpClient(),
            Microsoft.Extensions.Logging.Abstractions.NullLogger<LocalExplorerClient>.Instance);
        return new RepertoireExplorerService(_db, _service, client, local, new MemoryCache(new MemoryCacheOptions()), gate,
            new EncryptionService(config), config,
            Microsoft.Extensions.Logging.Abstractions.NullLogger<RepertoireExplorerService>.Instance);
    }

    [Fact]
    public async Task ExplorerAnalysis_ForeignRepertoire_IsNotFound()
    {
        var owner = await CreateUserAsync("owner");
        var other = await CreateUserAsync("other");
        var rep = await CreateRepertoireAsync(owner.Id);
        SetUser(other.Id);

        var result = await DomainHttp.ResultAsync(async () => (await _controller.ExplorerAnalysis(rep.Id,
            new ExplorerAnalysisRequestDto { Ratings = new() { 1800 }, Speeds = new() { "blitz" } },
            Explorer(), CancellationToken.None)).Result);

        DomainHttp.AssertError(result, 404, "Repertoire not found.");   // vorher leerer 404 (A7-011)
    }

    [Fact]
    public async Task ExplorerAnalysis_InvalidSelection_IsBadRequest()
    {
        var user = await CreateUserAsync();
        var rep = await CreateRepertoireAsync(user.Id);
        SetUser(user.Id);

        var result = await DomainHttp.ResultAsync(async () => (await _controller.ExplorerAnalysis(rep.Id,
            new ExplorerAnalysisRequestDto { Ratings = new() { 1750 }, Speeds = new() { "blitz" } },
            Explorer(), CancellationToken.None)).Result);

        DomainHttp.AssertError(result, 400, "Unbekannte Elo-Stufe.");
    }

    // ---- GetAll ----

    [Fact]
    public async Task GetAll_ReturnsOk_WithRepertoires()
    {
        var user = await CreateUserAsync();
        await CreateRepertoireAsync(user.Id, "Rep1");
        await CreateRepertoireAsync(user.Id, "Rep2");
        SetUser(user.Id);

        var result = await _controller.GetAll();

        var okResult = Assert.IsType<OkObjectResult>(result.Result);
        var reps = okResult.Value as List<RepertoireDto>;
        Assert.Equal(2, reps!.Count);
    }

    [Fact]
    public async Task GetAll_ReturnsEmpty_ForNewUser()
    {
        var user = await CreateUserAsync();
        SetUser(user.Id);

        var result = await _controller.GetAll();

        var okResult = Assert.IsType<OkObjectResult>(result.Result);
        var reps = okResult.Value as List<RepertoireDto>;
        Assert.Empty(reps!);
    }

    // ---- Create ----

    [Fact]
    public async Task Create_ReturnsCreated()
    {
        var user = await CreateUserAsync();
        SetUser(user.Id);

        var result = await _controller.Create(new CreateRepertoireDto
        {
            Name = "New Rep",
            Description = "Desc",
            IsPublic = true
        });

        var createdResult = Assert.IsType<CreatedAtActionResult>(result.Result);
        var rep = createdResult.Value as RepertoireDto;
        Assert.NotNull(rep);
        Assert.Equal("New Rep", rep.Name);
    }

    // ---- GetById ----

    [Fact]
    public async Task GetById_ReturnsOk()
    {
        var user = await CreateUserAsync();
        var rep = await CreateRepertoireAsync(user.Id);
        SetUser(user.Id);

        var result = await _controller.GetById(rep.Id);

        var okResult = Assert.IsType<OkObjectResult>(result.Result);
        Assert.NotNull(okResult.Value);
    }

    [Fact]
    public async Task GetById_ReturnsNotFound_WhenWrongUser()
    {
        var user1 = await CreateUserAsync("user1");
        var user2 = await CreateUserAsync("user2");
        var rep = await CreateRepertoireAsync(user1.Id);
        SetUser(user2.Id);

        var result = await DomainHttp.ResultAsync(async () => (await _controller.GetById(rep.Id)).Result);

        DomainHttp.AssertError(result, 404, "Repertoire not found.");
    }

    // ---- Update ----

    [Fact]
    public async Task Update_ReturnsOk()
    {
        var user = await CreateUserAsync();
        var rep = await CreateRepertoireAsync(user.Id);
        SetUser(user.Id);

        var result = await _controller.Update(rep.Id, new UpdateRepertoireDto { Name = "Updated" });

        var okResult = Assert.IsType<OkObjectResult>(result.Result);
        var updated = okResult.Value as RepertoireDto;
        Assert.Equal("Updated", updated!.Name);
    }

    [Fact]
    public async Task Update_ReturnsNotFound_WhenMissing()
    {
        var user = await CreateUserAsync();
        SetUser(user.Id);

        var result = await DomainHttp.ResultAsync(async () =>
            (await _controller.Update(99999, new UpdateRepertoireDto { Name = "x" })).Result);

        DomainHttp.AssertError(result, 404, "Repertoire not found.");
    }

    // ---- Delete ----

    [Fact]
    public async Task Delete_ReturnsNoContent()
    {
        var user = await CreateUserAsync();
        var rep = await CreateRepertoireAsync(user.Id);
        SetUser(user.Id);

        var result = await _controller.Delete(rep.Id);

        Assert.IsType<NoContentResult>(result);
    }

    [Fact]
    public async Task Delete_ReturnsNotFound_WhenMissing()
    {
        var user = await CreateUserAsync();
        SetUser(user.Id);

        var result = await DomainHttp.ResultAsync(async () => await _controller.Delete(99999));

        DomainHttp.AssertError(result, 404, "Repertoire not found.");
    }

    // ---- UploadFile ----

    [Fact]
    public async Task UploadFile_ReturnsBadRequest_WhenNoFile()
    {
        var user = await CreateUserAsync();
        SetUser(user.Id);

        var result = await _controller.UploadFile(1, null!);

        Assert.IsType<BadRequestObjectResult>(result.Result);
    }

    [Fact]
    public async Task UploadFile_ReturnsBadRequest_WhenNotPgn()
    {
        var user = await CreateUserAsync();
        var rep = await CreateRepertoireAsync(user.Id);
        SetUser(user.Id);

        var file = CreateFormFile("test.txt", "[Event \"Test\"] 1. e4 e5");

        var result = await _controller.UploadFile(rep.Id, file);

        Assert.IsType<BadRequestObjectResult>(result.Result);
    }

    [Fact]
    public async Task UploadFile_ReturnsOk_WithValidPgn()
    {
        var user = await CreateUserAsync();
        var rep = await CreateRepertoireAsync(user.Id);
        SetUser(user.Id);

        var file = CreateFormFile("game.pgn", "[Event \"Test\"] 1. e4 e5");

        var result = await _controller.UploadFile(rep.Id, file);

        var okResult = Assert.IsType<OkObjectResult>(result.Result);
        Assert.NotNull(okResult.Value);
    }

    [Fact]
    public async Task UploadFile_ReturnsNotFound_WhenRepertoireMissing()
    {
        var user = await CreateUserAsync();
        SetUser(user.Id);

        var file = CreateFormFile("game.pgn", "[Event \"Test\"] 1. e4 e5");

        var result = await DomainHttp.ResultAsync(async () => (await _controller.UploadFile(99999, file)).Result);

        DomainHttp.AssertError(result, 404, "Repertoire not found.");
    }

    // ---- DownloadFile ----

    [Fact]
    public async Task DownloadFile_ReturnsFile()
    {
        var user = await CreateUserAsync();
        var rep = await CreateRepertoireAsync(user.Id);
        _db.RepertoireFiles.Add(new RepertoireFile
        {
            RepertoireId = rep.Id,
            FileName = "game.pgn",
            PgnContent = "[Event \"Test\"] 1. e4",
            FileSize = 20
        });
        await _db.SaveChangesAsync();
        var fileId = (await _db.RepertoireFiles.FirstAsync()).Id;
        SetUser(user.Id);

        var result = await _controller.DownloadFile(rep.Id, fileId);

        Assert.IsType<FileContentResult>(result);
    }

    [Fact]
    public async Task DownloadFile_ReturnsNotFound_WhenMissing()
    {
        var user = await CreateUserAsync();
        var rep = await CreateRepertoireAsync(user.Id);
        SetUser(user.Id);

        var result = await DomainHttp.ResultAsync(async () => await _controller.DownloadFile(rep.Id, 99999));

        DomainHttp.AssertError(result, 404, "File not found.");
    }

    // ---- DeleteFile ----

    [Fact]
    public async Task DeleteFile_ReturnsNoContent()
    {
        var user = await CreateUserAsync();
        var rep = await CreateRepertoireAsync(user.Id);
        _db.RepertoireFiles.Add(new RepertoireFile
        {
            RepertoireId = rep.Id,
            FileName = "game.pgn",
            PgnContent = "[Event \"Test\"]",
            FileSize = 14
        });
        await _db.SaveChangesAsync();
        var fileId = (await _db.RepertoireFiles.FirstAsync()).Id;
        SetUser(user.Id);

        var result = await _controller.DeleteFile(rep.Id, fileId);

        Assert.IsType<NoContentResult>(result);
    }

    // ---- GetCombinedPgn ----

    [Fact]
    public async Task GetCombinedPgn_ReturnsContent()
    {
        var user = await CreateUserAsync();
        var rep = await CreateRepertoireAsync(user.Id);
        _db.RepertoireFiles.Add(new RepertoireFile
        {
            RepertoireId = rep.Id,
            FileName = "game.pgn",
            PgnContent = "[Event \"Test\"] 1. e4",
            FileSize = 20
        });
        await _db.SaveChangesAsync();
        SetUser(user.Id);

        var result = await _controller.GetCombinedPgn(rep.Id);

        Assert.IsType<ContentResult>(result);
    }

    [Fact]
    public async Task GetCombinedPgn_FormatTree_ReturnsOneTree()
    {
        var user = await CreateUserAsync();
        var rep = await CreateRepertoireAsync(user.Id);
        _db.RepertoireFiles.Add(new RepertoireFile { RepertoireId = rep.Id, FileName = "a.pgn",
            PgnContent = "[Event \"Rep\"]\n\n1. e4 e5 2. Nf3 *\n\n[Event \"Rep\"]\n\n1. e4 c5 *\n", FileSize = 60 });
        await _db.SaveChangesAsync();
        SetUser(user.Id);

        var lines = Assert.IsType<ContentResult>(await _controller.GetCombinedPgn(rep.Id));
        Assert.Contains("1. e4 c5", lines.Content);
        var tree = Assert.IsType<ContentResult>(await _controller.GetCombinedPgn(rep.Id, "tree"));
        Assert.Contains("1. e4 e5 (1... c5) 2. Nf3 *", tree.Content);
        Assert.Contains("[Event \"Rep\"]", tree.Content);
        Assert.IsType<BadRequestObjectResult>(await _controller.GetCombinedPgn(rep.Id, "zip"));
    }

    [Fact]
    public async Task GetCombinedPgn_ScopeChapter_OneTreePerChapter_BadScope400()
    {
        var user = await CreateUserAsync();
        var rep = await CreateRepertoireAsync(user.Id);
        _db.RepertoireFiles.Add(new RepertoireFile { RepertoireId = rep.Id, FileName = "a.pgn",
            PgnContent = "[Event \"Rep\"]\n[Black \"Offen\"]\n\n1. e4 e5 2. Nf3 *\n\n[Event \"Rep\"]\n[Black \"Sizilianisch\"]\n\n1. e4 c5 *\n\n"
                       + "[Event \"Rep\"]\n[Black \"Offen\"]\n\n1. e4 e5 2. Bc4 *\n", FileSize = 120 });
        await _db.SaveChangesAsync();
        SetUser(user.Id);

        var tree = Assert.IsType<ContentResult>(await _controller.GetCombinedPgn(rep.Id, "tree", "chapter"));
        Assert.Contains("[White \"Offen\"]", tree.Content);
        Assert.Contains("[White \"Sizilianisch\"]", tree.Content);
        Assert.Contains("1. e4 e5 2. Nf3 (2. Bc4) *", tree.Content);
        Assert.Equal(2, PgnTreeMerger.SplitGames(tree.Content!).Count);
        Assert.Single(PgnTreeMerger.SplitGames(Assert.IsType<ContentResult>(await _controller.GetCombinedPgn(rep.Id, "tree", "course")).Content!));
        Assert.IsType<BadRequestObjectResult>(await _controller.GetCombinedPgn(rep.Id, "tree", "book"));
    }

    [Fact]
    public async Task GetCombinedPgn_ReturnsNotFound_WhenMissing()
    {
        var user = await CreateUserAsync();
        SetUser(user.Id);

        var result = await DomainHttp.ResultAsync(async () => await _controller.GetCombinedPgn(99999));

        DomainHttp.AssertError(result, 404, "Repertoire not found.");
    }

    [Fact]
    public async Task ReprocessStatus_WhileRunning_ReportsProgress()
    {
        // „Update läuft – noch N von M" auch nach einem Neuladen der Seite: der Status sagt, dass ein Lauf läuft.
        var user = await CreateUserAsync();
        SetUser(user.Id);
        var run = new ReprocessRun();
        run.Begin(40);
        run.Advance(28);
        _launcher.Runs[(ReprocessLauncher.Repertoires, user.Id)] = run;

        var status = Assert.IsType<ReprocessStatusDto>(Assert.IsType<OkObjectResult>((await _controller.ReprocessStatus(default)).Result).Value);

        Assert.True(status.Running);
        Assert.Equal(40, status.RunTotal);
        Assert.Equal(28, status.RunDone);
    }

    [Fact]
    public async Task ReprocessStatus_WithoutRun_IsNotRunning()
    {
        var user = await CreateUserAsync();
        SetUser(user.Id);
        var status = Assert.IsType<ReprocessStatusDto>(Assert.IsType<OkObjectResult>((await _controller.ReprocessStatus(default)).Result).Value);
        Assert.False(status.Running);
        Assert.Equal(0, status.RunTotal);
    }

    [Fact]
    public async Task Reprocess_WhileRunning_DoesNotStartASecondRun()
    {
        var user = await CreateUserAsync();
        SetUser(user.Id);
        _launcher.Runs[(ReprocessLauncher.Repertoires, user.Id)] = new ReprocessRun();

        Assert.IsType<AcceptedResult>(_controller.Reprocess(localOnly: false));

        Assert.Equal(0, _launcher.RepertoiresCalls);
    }

    [Fact]
    public async Task Reprocess_Idle_StartsRun()
    {
        var user = await CreateUserAsync();
        SetUser(user.Id);
        Assert.IsType<AcceptedResult>(_controller.Reprocess(localOnly: false));
        Assert.Equal(1, _launcher.RepertoiresCalls);
    }

    private static IFormFile CreateFormFile(string fileName, string content)
    {
        var bytes = Encoding.UTF8.GetBytes(content);
        var stream = new MemoryStream(bytes);
        return new FormFile(stream, 0, bytes.Length, "file", fileName)
        {
            Headers = new HeaderDictionary(),
            ContentType = "application/octet-stream"
        };
    }

    // ---- ConvertToCourse (Verschieben: Original-Repertoire wird nach Erfolg entfernt) ----

    private const string PuzzlePgn = @"
[Event ""Book""]
[Round ""1.1""]
[White ""Idea""]
[Result ""*""]
[SetUp ""1""]
[FEN ""rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2""]

{ [%tqu ""En"",""Finde den Zug""] Pointe. } 2.Nf3 Nc6 3. Bb5 a6 *
";
    private const string PlainConvertPgn = "[Event \"Opening\"]\n[Result \"*\"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 *";

    [Fact]
    public async Task ConvertToCourse_WithPuzzlePgn_CreatesCourse_AndDeletesRepertoire()
    {
        var user = await CreateUserAsync();
        SetUser(user.Id);
        var rep = await _service.CreateFromPgnAsync(user.Id, "Puzzles", "p.pgn", PuzzlePgn);

        var result = await _controller.ConvertToCourse(rep.Id);

        Assert.IsType<OkObjectResult>(result);
        Assert.True(await _db.Books.AnyAsync(b => b.OwnerUserId == user.Id));   // neuer Kurs da
        Assert.False(await _db.Repertoires.AnyAsync(r => r.Id == rep.Id));      // Original entfernt
    }

    [Fact]
    public async Task ConvertToCourse_PlainPgn_BadRequest_KeepsRepertoire()
    {
        var user = await CreateUserAsync();
        SetUser(user.Id);
        var rep = await _service.CreateFromPgnAsync(user.Id, "Opening", "o.pgn", PlainConvertPgn);

        var result = await DomainHttp.ResultAsync(async () => await _controller.ConvertToCourse(rep.Id));

        DomainHttp.AssertError(result, 400);
        Assert.Contains("No playable lines found in the PGN.", System.Text.Json.JsonSerializer.Serialize(((ObjectResult)result).Value));
        Assert.Equal("course_no_lines", CodeOf(result));                         // NICHT der Leer-Fall
        Assert.True(await _db.Repertoires.AnyAsync(r => r.Id == rep.Id));       // bleibt bei Fehlschlag
    }

    /// <summary>Angelegt, aber nie eine PGN importiert: eigener Code, damit das Frontend nicht
    /// fälschlich „keine Puzzle-Linien" meldet, wo in Wahrheit noch gar nichts drin ist.
    /// (Fund aus den Prod-Logs vom 2026-09-05, siehe docs/todo-archiv.md.)</summary>
    [Fact]
    public async Task ConvertToCourse_EmptyRepertoire_BadRequest_WithEmptyCode_KeepsRepertoire()
    {
        var user = await CreateUserAsync();
        SetUser(user.Id);
        var rep = await CreateRepertoireAsync(user.Id, "Nimzo");                // ohne Dateien

        var result = await DomainHttp.ResultAsync(async () => await _controller.ConvertToCourse(rep.Id));

        Assert.Equal(400, Assert.IsAssignableFrom<ObjectResult>(result).StatusCode);
        Assert.Equal("repertoire_empty", CodeOf(result));
        Assert.Equal("{\"message\":\"Repertoire is empty - import a PGN first.\",\"code\":\"repertoire_empty\"}",
            System.Text.Json.JsonSerializer.Serialize(((ObjectResult)result).Value));   // HTTP-Vertrag unverändert
        Assert.True(await _db.Repertoires.AnyAsync(r => r.Id == rep.Id));       // bleibt erhalten
        Assert.False(await _db.Books.AnyAsync(b => b.OwnerUserId == user.Id));  // kein Kurs-Torso
    }

    // ===== Reihenfolge der Linien im Trainer (PUT …/training/line-order, 0.996.0) =====

    [Fact]
    public async Task SetTrainingLineOrder_Own_NoContent_AndConfigReturnsIt()
    {
        var user = await CreateUserAsync();
        SetUser(user.Id);
        var rep = await CreateRepertoireAsync(user.Id);

        var put = await _controller.SetTrainingLineOrder(rep.Id, new SetLineOrderRequest { Order = "mostTrained" }, default);

        Assert.IsType<NoContentResult>(put);
        var cfg = Assert.IsType<SrConfigDto>(Assert.IsType<OkObjectResult>((await _controller.TrainingConfig(rep.Id, default)).Result).Value);
        Assert.Equal("mostTrained", cfg.LineOrder);
    }

    [Fact]
    public async Task SetTrainingLineOrder_UnknownValue_BadRequestWithMessage_NothingStored()
    {
        var user = await CreateUserAsync();
        SetUser(user.Id);
        var rep = await CreateRepertoireAsync(user.Id);

        var put = await _controller.SetTrainingLineOrder(rep.Id, new SetLineOrderRequest { Order = "alphabetical" }, default);

        var bad = Assert.IsType<BadRequestObjectResult>(put);
        Assert.Equal("{\"message\":\"Line order is not available for this repertoire.\"}", System.Text.Json.JsonSerializer.Serialize(bad.Value));
        Assert.Empty(_db.RepertoireTrainingPrefs);
    }

    [Fact]
    public async Task SetTrainingLineOrder_Opponent_OnlyWithStoredOpponent()
    {
        var user = await CreateUserAsync();
        SetUser(user.Id);
        var plain = await CreateRepertoireAsync(user.Id);
        var prep = new Repertoire { UserId = user.Id, Name = "Prep: Schett, Franz 2026", OpponentJson = "{\"opponent\":\"prep:154602\",\"color\":\"w\"}" };
        _db.Repertoires.Add(prep);
        await _db.SaveChangesAsync();

        Assert.IsType<BadRequestObjectResult>(await _controller.SetTrainingLineOrder(plain.Id, new SetLineOrderRequest { Order = "opponent" }, default));
        Assert.IsType<NoContentResult>(await _controller.SetTrainingLineOrder(prep.Id, new SetLineOrderRequest { Order = "opponent" }, default));

        var cfg = Assert.IsType<SrConfigDto>(Assert.IsType<OkObjectResult>((await _controller.TrainingConfig(prep.Id, default)).Result).Value);
        Assert.Equal("opponent", cfg.LineOrder);
        Assert.True(cfg.HasOpponent);
        var pref = Assert.Single(_db.RepertoireTrainingPrefs);
        Assert.Equal(prep.Id, pref.RepertoireId);
    }

    [Fact]
    public async Task SetTrainingLineOrder_ForeignRepertoire_NotFound_NothingStored()
    {
        var owner = await CreateUserAsync("owner");
        var other = await CreateUserAsync("other");
        var rep = await CreateRepertoireAsync(owner.Id);
        SetUser(other.Id);

        var put = await _controller.SetTrainingLineOrder(rep.Id, new SetLineOrderRequest { Order = "random" }, default);

        Assert.IsType<NotFoundObjectResult>(put);
        Assert.Empty(_db.RepertoireTrainingPrefs);
    }

    [Fact]
    public async Task SetTrainingLineOrder_SharedRepertoire_RecipientMaySetHisOwn()
    {
        var owner = await CreateUserAsync("owner");
        var friend = await CreateUserAsync("friend");
        var rep = await CreateRepertoireAsync(owner.Id);
        _db.RepertoireShares.Add(new RepertoireShare { RepertoireId = rep.Id, OwnerId = owner.Id, RecipientId = friend.Id });
        await _db.SaveChangesAsync();
        SetUser(friend.Id);

        var put = await _controller.SetTrainingLineOrder(rep.Id, new SetLineOrderRequest { Order = "repertoire" }, default);

        Assert.IsType<NoContentResult>(put);
        var pref = Assert.Single(_db.RepertoireTrainingPrefs);
        Assert.Equal((friend.Id, rep.Id, "repertoire"), (pref.UserId, pref.RepertoireId, pref.LineOrder));
    }

    /// <summary>Liest das optionale <c>code</c>-Feld aus dem anonymen Fehlerobjekt (null, wenn keins da).</summary>
    private static string? CodeOf(IActionResult result)
    {
        var body = Assert.IsAssignableFrom<ObjectResult>(result).Value;
        return body?.GetType().GetProperty("code")?.GetValue(body) as string;
    }
}
