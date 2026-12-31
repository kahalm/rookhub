using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Repertoires;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.Repertoires;

namespace RookHub.Api.Tests.Repertoires;

/// <summary>Festgelegte Farbe eines Repertoires: Kapitel selbst gesetzt, dann Repertoire, dann erkannt.</summary>
public class RepertoireColorTests : IDisposable
{
    private static readonly DateTime Old = new(2020, 1, 1, 0, 0, 0, DateTimeKind.Utc);
    private const string StartFen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

    private readonly AppDbContext _db;
    private readonly RepertoireAnalyzeService _analyze;
    private readonly RepertoireService _service;
    private readonly RepertoireTrainingService _training;

    public RepertoireColorTests()
    {
        _db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        var cache = new MemoryCache(new MemoryCacheOptions());
        _analyze = new RepertoireAnalyzeService(_db, cache);
        _service = TestServices.Repertoire(_db, cache);
        _training = new RepertoireTrainingService(_db);
    }

    public void Dispose() => _db.Dispose();

    private async Task<int> UserAsync(string name = "u")
    {
        var user = new AppUser { Username = name, Email = $"{name}@x.y", PasswordHash = "h" };
        _db.AppUsers.Add(user);
        await _db.SaveChangesAsync();
        _db.UserProfiles.Add(new UserProfile { UserId = user.Id, LichessUsername = name });
        await _db.SaveChangesAsync();
        return user.Id;
    }

    private async Task<int> RepertoireAsync(int user, string pgn, string? color = null, RepertoireWriteTarget target = RepertoireWriteTarget.None)
    {
        var rep = new Repertoire { UserId = user, Name = "r", Kind = RepertoireKind.Opening, Color = color, WriteTarget = target, UpdatedAt = Old };
        _db.Repertoires.Add(rep);
        await _db.SaveChangesAsync();
        _db.RepertoireFiles.Add(new RepertoireFile { RepertoireId = rep.Id, FileName = "f.pgn", PgnContent = pgn, FileSize = pgn.Length });
        await _db.SaveChangesAsync();
        return rep.Id;
    }

    private Task<Repertoire> StoredAsync(int id) => _db.Repertoires.AsNoTracking().SingleAsync(r => r.Id == id);

    private static string Line(string moves, string chapter, string? color = null, string line = "L") =>
        $"[Event \"R\"]\n[White \"{line}\"]\n[Black \"{chapter}\"]\n" + (color == null ? "" : $"[ChessableColor \"{color}\"]\n") + $"\n{moves} *\n\n";

    /// <summary>Dieselben Werte wie „Rangfolge mit Repertoire-Farbe“ in <c>repertoire-color.util.spec.ts</c>.</summary>
    [Theory]
    [InlineData(null, null, null, "w")]        // 1. e4 e5 2. Nf3: Weiß zieht zuletzt
    [InlineData(null, null, "black", "b")]
    [InlineData(null, "b", null, "b")]
    [InlineData(null, "b", "white", "b")]      // Repertoire schlägt den Kopf
    [InlineData(null, "w", "black", "w")]
    [InlineData("w", "b", null, "w")]          // Kapitel schlägt das Repertoire
    [InlineData("w", "b", "black", "w")]
    [InlineData("b", null, "white", "b")]
    public void Of_ChapterBeatsRepertoireBeatsDetected(string? chapter, string? repertoire, string? header, string expected)
    {
        var sections = PgnMoveTree.ParseSections(Line("1. e4 e5 2. Nf3", "K", header));
        var own = chapter == null ? new Dictionary<string, char>() : new Dictionary<string, char> { ["K"] = chapter[0] };

        var colors = RepertoireChapterColors.Of(sections, own, RepertoireChapterColors.Parse(repertoire));

        Assert.Equal(expected[0], colors["K"]);
    }

    private Task<AnalyzeGameResponseDto> GameAsync(int user, string white, string black, params string[] moves) =>
        _analyze.AnalyzeAsync(user, new AnalyzeGameRequestDto { Moves = moves.ToList(), White = white, Black = black, Source = "lichess" });

    [Fact]
    public async Task Analyze_FollowsTheColorAtOnce_AlsoGamesAndInfoChapters()
    {
        var user = await UserAsync();
        var info = Line("1. d4 d5", "Einleitung", line: "Info | Plan");
        var rep = await RepertoireAsync(user, Line("1. e4 e5 2. Nf3", "Offen", "white") + Line("1. c4 e5", "Model Games") + info);

        Assert.Equal(-1, (await GameAsync(user, "u", "x", "e4", "e5", "Nf3")).Deviation);
        Assert.Equal(-1, (await GameAsync(user, "u", "x", "d4", "d5")).Deviation);

        await _service.UpdateAsync(rep, user, new UpdateRepertoireDto { Color = "b" });

        Assert.Equal(AnalyzeGameResponseDto.CodeNoRepertoireForColor, (await GameAsync(user, "u", "x", "e4", "e5", "Nf3")).Code);
        foreach (var moves in new[] { new[] { "e4", "e5", "Nf3" }, ["c4", "e5"], ["d4", "d5"] })
            Assert.Equal(-1, (await GameAsync(user, "x", "u", moves)).Deviation);
    }

    [Fact]
    public async Task Tree_OwnerColorAppliesToReaders_TheirOwnChapterStillWins()
    {
        var owner = await UserAsync("owner");
        var reader = await UserAsync("reader");
        var rep = await RepertoireAsync(owner, Line("1. e4 e5", "A", "white") + Line("1. d4 d5", "B", "white") + Line("1. c4 e5", "C", line: "Info | Plan"));
        _db.RepertoireShares.Add(new RepertoireShare { RepertoireId = rep, OwnerId = owner, RecipientId = reader });
        await _db.SaveChangesAsync();
        var tree = new MergedTreeService(_db, new RepertoirePositionIndexer(_db)) { InlineBudget = TimeSpan.FromMinutes(2) };
        async Task<string> MovesAsync(int user, string color) => string.Join(' ', (await tree.GetAsync(user,
            new MergedTreeRequestDto { Fen = StartFen, Color = color, Include = [rep] }, CancellationToken.None)).Moves.Select(m => m.San).Order(StringComparer.Ordinal));
        Assert.Equal("c4 d4 e4", await MovesAsync(reader, "w"));

        await _service.UpdateAsync(rep, owner, new UpdateRepertoireDto { Color = "b" });
        Assert.Equal(("", "c4 d4 e4"), (await MovesAsync(reader, "w"), await MovesAsync(reader, "b")));

        Assert.True(await _training.SetChapterColorsAsync(reader, rep, new Dictionary<string, string> { ["A"] = "w" }));
        Assert.Equal(("e4", "c4 d4"), (await MovesAsync(reader, "w"), await MovesAsync(reader, "b")));
        Assert.Equal("c4 d4 e4", await MovesAsync(owner, "b"));

        Assert.True(await _training.SetChapterColorsAsync(reader, rep, new Dictionary<string, string> { ["A"] = "auto" }));
        Assert.Equal("c4 d4 e4", await MovesAsync(reader, "b"));
    }

    [Fact]
    public async Task ChapterAuto_StaysInConfig_SoOtherDevicesDropTheirOldValue()
    {
        var user = await UserAsync();
        var rep = await RepertoireAsync(user, Line("1. e4 e5", "A"), "b");
        await _training.SetChapterColorsAsync(user, rep, new Dictionary<string, string> { ["A"] = "w", ["B"] = "w" });
        Assert.True(await _training.SetChapterColorsAsync(user, rep, new Dictionary<string, string> { ["A"] = "auto" }));

        var config = (await _training.GetConfigAsync(user, rep))!;

        Assert.Equal(new Dictionary<string, string> { ["A"] = "auto", ["B"] = "w" }, config.ChapterColors);
        Assert.Equal("b", config.RepertoireColor);
        Assert.Equal(["B"], (await RepertoireChapterColors.OwnAsync(_db, user))[rep].Keys);
    }

    [Fact]
    public async Task Update_OnlyColor_KeepsUpdatedAt_AndNarrowsTheWriteTarget()
    {
        var user = await UserAsync();
        var rep = await RepertoireAsync(user, Line("1. e4 e5", "A"), target: RepertoireWriteTarget.Both);

        var dto = await _service.UpdateAsync(rep, user, new UpdateRepertoireDto { Color = "b" });
        Assert.Equal(("b", RepertoireWriteTarget.Black), (dto.Color, dto.WriteTarget));
        Assert.Equal(Old, (await StoredAsync(rep)).UpdatedAt);
        Assert.Equal("b", Assert.Single(await _service.GetAllAsync(user)).Color);
        Assert.Equal("b", (await _service.GetByIdAsync(rep, user)).Color);

        // Ohne das Feld bleibt die Farbe, mit „auto“ geht sie.
        await _service.UpdateAsync(rep, user, new UpdateRepertoireDto { Name = "neu" });
        Assert.Equal("b", (await StoredAsync(rep)).Color);
        Assert.True((await StoredAsync(rep)).UpdatedAt > Old);
        Assert.Null((await _service.UpdateAsync(rep, user, new UpdateRepertoireDto { Color = "auto" })).Color);
    }

    [Fact]
    public async Task Create_StoresColor_AutoAndMissingAreNull()
    {
        var user = await UserAsync();
        Assert.Equal("w", (await _service.CreateAsync(user, new CreateRepertoireDto { Name = "a", Color = "w" })).Color);
        Assert.Null((await _service.CreateAsync(user, new CreateRepertoireDto { Name = "b", Color = "auto" })).Color);
        Assert.Null((await _service.CreateAsync(user, new CreateRepertoireDto { Name = "c" })).Color);
    }

    [Theory]
    [InlineData("w", true)]
    [InlineData("auto", true)]
    [InlineData(null, true)]
    [InlineData("", false)]
    [InlineData("white", false)]
    public void Color_OnlyKnownValues(string? color, bool valid)
    {
        foreach (object dto in new object[] { new UpdateRepertoireDto { Color = color }, new CreateRepertoireDto { Name = "r", Color = color } })
            Assert.Equal(valid, System.ComponentModel.DataAnnotations.Validator.TryValidateObject(dto,
                new System.ComponentModel.DataAnnotations.ValidationContext(dto), null, validateAllProperties: true));
    }

    [Fact]
    public async Task WriteTarget_OfTheOtherColor_IsRefused()
    {
        var user = await UserAsync();
        var rep = await RepertoireAsync(user, Line("1. e4 e5", "A"), "b");
        var targets = new RepertoireWriteTargetService(_db);
        foreach (var color in new[] { RepertoireWriteTarget.White, RepertoireWriteTarget.Both })
            Assert.Equal("repertoire_color", (await Assert.ThrowsAsync<ConflictException>(() => targets.SetAsync(user, rep, color))).Code);
        await targets.SetAsync(user, rep, RepertoireWriteTarget.Black);
        Assert.Equal(RepertoireWriteTarget.Black, (await StoredAsync(rep)).WriteTarget);
    }

    [Fact]
    public async Task DetectedColors_CountsChapters_WithoutOwnAndInfo()
    {
        var user = await UserAsync();
        var other = await UserAsync("other");
        var rep = await RepertoireAsync(user, Line("1. e4 e5", "A", "white") + Line("1. d4 d5", "A", "white") + Line("1. e4 c5", "B", "black")
            + Line("1. e4 c6", "C", "black") + Line("1. c4 e5", "D", line: "Info | Plan"));
        Assert.Equal(new DetectedColorsDto(0, 0), await _service.DetectedColorsAsync(rep, user));   // noch kein Index
        await new RepertoirePositionIndexer(_db).IndexAsync(rep, CancellationToken.None);

        Assert.Equal(new DetectedColorsDto(1, 2), await _service.DetectedColorsAsync(rep, user));
        await _training.SetChapterColorsAsync(user, rep, new Dictionary<string, string> { ["B"] = "w" });
        Assert.Equal(new DetectedColorsDto(1, 1), await _service.DetectedColorsAsync(rep, user));
        Assert.Null(await _service.DetectedColorsAsync(rep, other));
    }

    [Fact]
    public void OwnLines_MergeIntoAFixedRepertoire_KnowsItsColor()
    {
        var course = new[] { Line("1. e4 e5 2. Nf3", "K", "white") };
        var none = new Dictionary<string, char>();
        OwnLinesMerger.Request Request(char? fixedColor) => new("R", 'b', ["e4", "e5"], null, RepertoireColor: fixedColor);

        Assert.Equal("added", OwnLinesMerger.Merge(Request(null), course, null, none).Outcome);
        Assert.Equal("unchanged", OwnLinesMerger.Merge(Request('b'), course, null, none).Outcome);
    }

    [Fact]
    public async Task DetectedColors_PrivateSupplement_CountsOnlyForTheOwner()
    {
        var user = await UserAsync();
        var friend = await UserAsync("friend");
        var rep = await RepertoireAsync(user, Line("1. e4 e5", "A", "white"));
        var own = Line("1. e4 c5", "B", "black");
        _db.RepertoireFiles.Add(new RepertoireFile { RepertoireId = rep, FileName = "own.pgn", PgnContent = own, FileSize = own.Length, IsOwnLines = true });
        (await _db.Repertoires.SingleAsync()).OwnLinesPrivate = true;
        _db.RepertoireShares.Add(new RepertoireShare { RepertoireId = rep, OwnerId = user, RecipientId = friend });
        await _db.SaveChangesAsync();
        await new RepertoirePositionIndexer(_db).IndexAsync(rep, CancellationToken.None);

        Assert.Equal(new DetectedColorsDto(1, 1), await _service.DetectedColorsAsync(rep, user));
        Assert.Equal(new DetectedColorsDto(1, 0), await _service.DetectedColorsAsync(rep, friend));
    }
}
