using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using RookHub.Api.Data;
using RookHub.Api.DTOs;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.Courses;
using RookHub.Api.Services.Repertoires;
using RookHub.Api.DTOs.Repertoires;

namespace RookHub.Api.Tests.Repertoires;

public class RepertoireServiceTests : IDisposable
{
    private readonly AppDbContext _db;
    private readonly RepertoireService _repertoireService;

    public RepertoireServiceTests()
    {
        var options = new DbContextOptionsBuilder<AppDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString())
            .Options;
        _db = new AppDbContext(options);
        var cache = new MemoryCache(new MemoryCacheOptions());
        _repertoireService = TestServices.Repertoire(_db, cache);
    }

    public void Dispose() => _db.Dispose();

    private async Task<int> CreateUserAsync()
    {
        var user = new Models.AppUser
        {
            Username = "testuser",
            Email = "test@example.com",
            PasswordHash = "hash"
        };
        _db.AppUsers.Add(user);
        await _db.SaveChangesAsync();
        return user.Id;
    }

    [Fact]
    public async Task CreateRepertoire_ReturnsNewRepertoire()
    {
        var userId = await CreateUserAsync();
        var result = await _repertoireService.CreateAsync(userId, new CreateRepertoireDto
        {
            Name = "My Opening Book",
            Description = "Sicilian lines",
            IsPublic = false
        });

        Assert.Equal("My Opening Book", result.Name);
        Assert.Equal(0, result.FileCount);
    }

    [Fact]
    public async Task CreateRepertoire_WithoutCourseId_HasCurrentImportVersion()
    {
        var userId = await CreateUserAsync();
        var rep = await _repertoireService.CreateAsync(userId, new CreateRepertoireDto { Name = "Leer" });

        Assert.Equal(ImportPipeline.CurrentVersion, (await _db.Repertoires.SingleAsync(r => r.Id == rep.Id)).ImportVersion);
    }

    /// <summary>Mit Kurs-Id bleibt das leere Repertoire auf 0, damit „Aktualisieren" es per Abruf füllen kann —
    /// gleich beim Anlegen wie beim späteren Verknüpfen. Mit Dateien ändert das Verknüpfen die Version nicht.</summary>
    [Theory]
    [InlineData(true, false, true)]
    [InlineData(false, false, true)]
    [InlineData(false, true, false)]
    public async Task ChessableCourseId_KeepsEmptyRepertoireRefetchable(bool atCreate, bool withFile, bool stale)
    {
        var userId = await CreateUserAsync();
        var rep = await _repertoireService.CreateAsync(userId,
            new CreateRepertoireDto { Name = "Kurs", ChessableCourseId = atCreate ? "4242" : null });
        if (withFile)
        {
            using var stream = new MemoryStream(System.Text.Encoding.UTF8.GetBytes("1. e4 e5 *"));
            await _repertoireService.UploadFileAsync(rep.Id, userId, "a.pgn", stream);
        }
        if (!atCreate)
            await _repertoireService.UpdateAsync(rep.Id, userId,
                new UpdateRepertoireDto { UpdateChessableCourseId = true, ChessableCourseId = "4242" });

        Assert.Equal(stale ? 0 : ImportPipeline.CurrentVersion,
            (await _db.Repertoires.SingleAsync(r => r.Id == rep.Id)).ImportVersion);
    }

    [Fact]
    public async Task UploadFile_AddsFileToRepertoire()
    {
        var userId = await CreateUserAsync();
        var rep = await _repertoireService.CreateAsync(userId, new CreateRepertoireDto { Name = "Test" });

        var pgnContent = "1. e4 e5 2. Nf3 Nc6 *";
        using var stream = new MemoryStream(System.Text.Encoding.UTF8.GetBytes(pgnContent));
        var file = await _repertoireService.UploadFileAsync(rep.Id, userId, "game1.pgn", stream);

        Assert.Equal("game1.pgn", file.FileName);
        Assert.True(file.FileSize > 0);
    }

    [Fact]
    public async Task UploadFile_KeepsUmlautsInFileName_StripsPath()
    {
        var userId = await CreateUserAsync();
        var rep = await _repertoireService.CreateAsync(userId, new CreateRepertoireDto { Name = "Test" });

        using var a = new MemoryStream(System.Text.Encoding.UTF8.GetBytes("1. e4 e5 *"));
        Assert.Equal("Weiß Königsindisch.pgn", (await _repertoireService.UploadFileAsync(rep.Id, userId, "Weiß Königsindisch.pgn", a)).FileName);
        using var b = new MemoryStream(System.Text.Encoding.UTF8.GetBytes("1. d4 d5 *"));
        Assert.Equal("x.pgn", (await _repertoireService.UploadFileAsync(rep.Id, userId, "../x.pgn", b)).FileName);
    }

    [Fact]
    public async Task UploadFile_SplitLines_StoresOneGamePerLine_DefaultKeepsTree()
    {
        var userId = await CreateUserAsync();
        var rep = await _repertoireService.CreateAsync(userId, new CreateRepertoireDto { Name = "Test" });
        const string pgn = "[Event \"Caro\"]\n\n1. e4 c6 2. d4 (2. Nc3 d5) 2... d5 *";

        using var a = new MemoryStream(System.Text.Encoding.UTF8.GetBytes(pgn));
        var tree = await _repertoireService.UploadFileAsync(rep.Id, userId, "tree.pgn", a);
        Assert.Null(tree.Lines);
        Assert.Equal(pgn, (await _db.RepertoireFiles.SingleAsync(f => f.Id == tree.Id)).PgnContent);

        using var b = new MemoryStream(System.Text.Encoding.UTF8.GetBytes(pgn));
        var lines = await _repertoireService.UploadFileAsync(rep.Id, userId, "lines.pgn", b, splitLines: true);
        Assert.Equal(2, lines.Lines);
        Assert.Equal(1, lines.SplitGames);
        Assert.Equal(0, lines.DroppedLines);
        var stored = (await _db.RepertoireFiles.SingleAsync(f => f.Id == lines.Id)).PgnContent;
        Assert.Equal(2, PgnTreeMerger.SplitGames(stored).Count);
        Assert.DoesNotContain("(", stored);
        Assert.Equal(System.Text.Encoding.UTF8.GetByteCount(stored), lines.FileSize);
    }

    /// <summary>Als Linien zu groß: klare Absage, gespeichert ist nichts.</summary>
    [Fact]
    public async Task UploadFile_SplitLines_ResultTooLarge_IsRejected_NothingStored()
    {
        var userId = await CreateUserAsync();
        var rep = await _repertoireService.CreateAsync(userId, new CreateRepertoireDto { Name = "Test" });
        var pgn = new System.Text.StringBuilder("[Event \"x\"]\n\n");
        for (var i = 0; i < 990; i++) pgn.Append("a4 (b4 c4) (d4 e4) (f4 g4) (h4 a5) (b5 c5) (d5 e5) (f5 g5) ");

        using var stream = new MemoryStream(System.Text.Encoding.UTF8.GetBytes(pgn.Append("*\n").ToString()));
        var e = await Assert.ThrowsAsync<DomainValidationException>(() =>
            _repertoireService.UploadFileAsync(rep.Id, userId, "tree.pgn", stream, splitLines: true));

        Assert.Contains("maximum of 10 MB", e.Message);
        Assert.Empty(_db.RepertoireFiles);
    }

    /// <summary>Kein Platz für die Umwandlung: 429 mit Code, gespeichert ist nichts; ohne „in Linien aufteilen“ ist die Schranke egal.</summary>
    [Fact]
    public async Task UploadFile_SplitLines_WhenConversionsAreBusy_IsRejected_NothingStored()
    {
        var userId = await CreateUserAsync();
        var rep = await _repertoireService.CreateAsync(userId, new CreateRepertoireDto { Name = "Test" });
        using var occupied = new PgnConversionGateTests.Occupied();
        var service = TestServices.Repertoire(_db, conversionGate: occupied.Gate);
        MemoryStream Pgn() => new(System.Text.Encoding.UTF8.GetBytes("[Event \"x\"]\n\n1. e4 e5 (1... c5) *\n"));

        var e = await Assert.ThrowsAsync<ServerBusyException>(() => service.UploadFileAsync(rep.Id, userId, "a.pgn", Pgn(), splitLines: true));
        Assert.Equal(ApiErrorCodes.PgnConversionBusy, e.Code);
        Assert.Empty(_db.RepertoireFiles);

        await service.UploadFileAsync(rep.Id, userId, "a.pgn", Pgn());
        Assert.Single(_db.RepertoireFiles);
    }

    [Fact]
    public async Task UploadFile_RejectsNonPgnContent()
    {
        var userId = await CreateUserAsync();
        var rep = await _repertoireService.CreateAsync(userId, new CreateRepertoireDto { Name = "Test" });

        // Enthaelt "1." (in "Chapter 1.") aber keinen echten Zug und kein Tag-Pair -> abgelehnt.
        var junk = "Chapter 1. Introduction\nThis is just prose, not a game.";
        using var stream = new MemoryStream(System.Text.Encoding.UTF8.GetBytes(junk));
        await Assert.ThrowsAsync<DomainValidationException>(
            () => _repertoireService.UploadFileAsync(rep.Id, userId, "notes.pgn", stream));
    }

    /// <summary>A6-001: tiefer geschachtelte Varianten schneidet der Server-Parser ab (Stack-Schutz) —
    /// der Upload sagt das gleich, statt Teile der Datei still zu ignorieren. Bis zum Deckel geht alles durch.</summary>
    [Theory]
    [InlineData(PgnMoveTree.MaxVariationDepth, true)]
    [InlineData(PgnMoveTree.MaxVariationDepth + 1, false)]
    [InlineData(100_000, false)]
    public async Task UploadFile_RejectsVariationsNestedDeeperThanTheParserCap(int levels, bool accepted)
    {
        var userId = await CreateUserAsync();
        var rep = await _repertoireService.CreateAsync(userId, new CreateRepertoireDto { Name = "Test" });

        var pgn = "[Event \"x\"]\n\n1. e4 e5 " + string.Concat(Enumerable.Repeat("(1... c5 ", levels))
                  + string.Concat(Enumerable.Repeat(") ", levels)) + "2. Nf3 *";
        using var stream = new MemoryStream(System.Text.Encoding.UTF8.GetBytes(pgn));
        var upload = () => _repertoireService.UploadFileAsync(rep.Id, userId, "deep.pgn", stream);

        if (accepted) Assert.Equal("deep.pgn", (await upload()).FileName);
        else
        {
            var ex = await Assert.ThrowsAsync<DomainValidationException>(upload);
            Assert.Contains("nested too deeply", ex.Message);
            Assert.Empty(_db.RepertoireFiles);
        }
    }

    [Fact]
    public async Task UploadFile_AcceptsHeaderOnlyPgn()
    {
        var userId = await CreateUserAsync();
        var rep = await _repertoireService.CreateAsync(userId, new CreateRepertoireDto { Name = "Test" });

        var pgn = "[Event \"My Game\"]\n[Site \"?\"]\n\n*";
        using var stream = new MemoryStream(System.Text.Encoding.UTF8.GetBytes(pgn));
        var file = await _repertoireService.UploadFileAsync(rep.Id, userId, "headers.pgn", stream);
        Assert.Equal("headers.pgn", file.FileName);
    }

    [Fact]
    public async Task GetCombinedPgn_CombinesAllFiles()
    {
        var userId = await CreateUserAsync();
        var rep = await _repertoireService.CreateAsync(userId, new CreateRepertoireDto { Name = "Test" });

        var pgn1 = "1. e4 e5 *";
        var pgn2 = "1. d4 d5 *";
        using var s1 = new MemoryStream(System.Text.Encoding.UTF8.GetBytes(pgn1));
        using var s2 = new MemoryStream(System.Text.Encoding.UTF8.GetBytes(pgn2));
        await _repertoireService.UploadFileAsync(rep.Id, userId, "g1.pgn", s1);
        await _repertoireService.UploadFileAsync(rep.Id, userId, "g2.pgn", s2);

        var combined = await _repertoireService.GetCombinedPgnAsync(rep.Id, userId);
        Assert.Contains("1. e4 e5", combined);
        Assert.Contains("1. d4 d5", combined);
    }

    [Fact]
    public async Task DeleteRepertoire_RemovesFromDb()
    {
        var userId = await CreateUserAsync();
        var rep = await _repertoireService.CreateAsync(userId, new CreateRepertoireDto { Name = "Test" });

        await _repertoireService.DeleteAsync(rep.Id, userId);

        var all = await _repertoireService.GetAllAsync(userId);
        Assert.Empty(all);
    }

    [Fact]
    public async Task GetAll_IsPreparation_ByStoredOpponentOrName()
    {
        var userId = await CreateUserAsync();
        _db.Repertoires.AddRange(
            new Repertoire { UserId = userId, Name = "Umbenannt", OpponentJson = "{\"opponent\":\"prep:5\",\"name\":\"Muster\"}" },
            new Repertoire { UserId = userId, Name = "Prep: Muster, Max 2026" },
            new Repertoire { UserId = userId, Name = "Sizilianisch" });
        await _db.SaveChangesAsync();

        var all = await _repertoireService.GetAllAsync(userId);

        Assert.Equal(["Prep: Muster, Max 2026", "Umbenannt"], all.Where(r => r.IsPreparation).Select(r => r.Name).Order());
    }

    [Fact]
    public async Task GetAll_LastTrainedAt_IsTheUsersNewestReviewPerRepertoire()
    {
        var userId = await CreateUserAsync();
        var otherId = await CreateUserAsync();
        var trained = await _repertoireService.CreateAsync(userId, new CreateRepertoireDto { Name = "Trainiert" });
        var never = await _repertoireService.CreateAsync(userId, new CreateRepertoireDto { Name = "Nie" });
        var t1 = new DateTime(2026, 11, 1, 10, 0, 0, DateTimeKind.Utc);
        var t2 = new DateTime(2026, 11, 6, 18, 30, 0, DateTimeKind.Utc);
        _db.RepertoireCardStates.AddRange(
            new Models.RepertoireCardState { UserId = userId, RepertoireId = trained.Id, CardKey = "a", LastReviewedAt = t1 },
            new Models.RepertoireCardState { UserId = userId, RepertoireId = trained.Id, CardKey = "b", LastReviewedAt = t2 },
            new Models.RepertoireCardState { UserId = userId, RepertoireId = trained.Id, CardKey = "c", LastReviewedAt = null },
            // ein anderer Nutzer zählt nicht
            new Models.RepertoireCardState { UserId = otherId, RepertoireId = never.Id, CardKey = "x", LastReviewedAt = t2 });
        await _db.SaveChangesAsync();

        var all = await _repertoireService.GetAllAsync(userId);

        Assert.Equal(t2, all.Single(r => r.Id == trained.Id).LastTrainedAt);
        Assert.Null(all.Single(r => r.Id == never.Id).LastTrainedAt);
    }

    [Fact]
    public async Task CreateRepertoire_DefaultKindIsNone()
    {
        var userId = await CreateUserAsync();
        var rep = await _repertoireService.CreateAsync(userId, new CreateRepertoireDto { Name = "Default" });
        Assert.Equal(Models.RepertoireKind.None, rep.Kind);
    }

    [Fact]
    public async Task CreateRepertoire_AcceptsKind()
    {
        var userId = await CreateUserAsync();
        var rep = await _repertoireService.CreateAsync(userId, new CreateRepertoireDto
        {
            Name = "Sicilian",
            Kind = Models.RepertoireKind.Opening
        });
        Assert.Equal(Models.RepertoireKind.Opening, rep.Kind);

        var detail = await _repertoireService.GetByIdAsync(rep.Id, userId);
        Assert.Equal(Models.RepertoireKind.Opening, detail.Kind);
    }

    [Fact]
    public async Task UpdateRepertoire_ChangesKind()
    {
        var userId = await CreateUserAsync();
        var rep = await _repertoireService.CreateAsync(userId, new CreateRepertoireDto { Name = "x" });

        var updated = await _repertoireService.UpdateAsync(rep.Id, userId, new UpdateRepertoireDto
        {
            Kind = Models.RepertoireKind.Endgame
        });
        Assert.Equal(Models.RepertoireKind.Endgame, updated.Kind);

        // Andere Felder unangetastet, wenn nicht im Update gesetzt
        Assert.Equal("x", updated.Name);
    }

    [Fact]
    public async Task GetExtensionListAsync_FiltersByKind()
    {
        var userId = await CreateUserAsync();
        await _repertoireService.CreateAsync(userId, new CreateRepertoireDto { Name = "open", Kind = Models.RepertoireKind.Opening });
        await _repertoireService.CreateAsync(userId, new CreateRepertoireDto { Name = "end", Kind = Models.RepertoireKind.Endgame });
        await _repertoireService.CreateAsync(userId, new CreateRepertoireDto { Name = "none" });

        var all = await _repertoireService.GetExtensionListAsync(userId);
        Assert.Equal(3, all.Count);

        var openings = await _repertoireService.GetExtensionListAsync(userId, Models.RepertoireKind.Opening);
        Assert.Single(openings);
        Assert.Equal("open", openings[0].Name);
        Assert.Equal(Models.RepertoireKind.Opening, openings[0].Kind);

        var endgames = await _repertoireService.GetExtensionListAsync(userId, Models.RepertoireKind.Endgame);
        Assert.Single(endgames);
        Assert.Equal("end", endgames[0].Name);

        var middlegames = await _repertoireService.GetExtensionListAsync(userId, Models.RepertoireKind.Middlegame);
        Assert.Empty(middlegames);
    }

    [Fact]
    public async Task GetExtensionListAsync_TotalSizeBytes_AggregatesFiles()
    {
        var userId = await CreateUserAsync();
        var rep = await _repertoireService.CreateAsync(userId, new CreateRepertoireDto { Name = "x", Kind = Models.RepertoireKind.Opening });

        // Direkt RepertoireFiles einfuegen (Upload-Validierung umgehen).
        _db.RepertoireFiles.AddRange(
            new Models.RepertoireFile { RepertoireId = rep.Id, FileName = "a.pgn", PgnContent = "[Event \"a\"]\n1. e4", FileSize = 100 },
            new Models.RepertoireFile { RepertoireId = rep.Id, FileName = "b.pgn", PgnContent = "[Event \"b\"]\n1. d4", FileSize = 250 }
        );
        await _db.SaveChangesAsync();

        var list = await _repertoireService.GetExtensionListAsync(userId, Models.RepertoireKind.Opening);
        Assert.Single(list);
        Assert.Equal(350, list[0].TotalSizeBytes);
        Assert.Equal(2, list[0].FileCount);
    }
}
