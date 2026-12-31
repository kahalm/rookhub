using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services.Repertoires;

namespace RookHub.Api.Tests.Repertoires;

/// <summary>Seite „Pläne“: Kapitelwahl, Zugriff und was aus der PGN mitgerechnet wird.</summary>
public class RepertoirePlanServiceTests : IDisposable
{
    private readonly AppDbContext _db;
    private readonly RepertoirePlanService _service;

    public RepertoirePlanServiceTests()
    {
        _db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        _service = new RepertoirePlanService(_db);
    }

    public void Dispose() => _db.Dispose();

    private async Task<int> CreateUserAsync(string name)
    {
        var user = new AppUser { Username = name, PasswordHash = "x" };
        _db.AppUsers.Add(user);
        await _db.SaveChangesAsync();
        return user.Id;
    }

    private async Task<Repertoire> CreateRepertoireAsync(int userId, params string[] pgns)
    {
        var rep = new Repertoire { UserId = userId, Name = "Testrepertoire" };
        foreach (var pgn in pgns) rep.Files.Add(new RepertoireFile { FileName = "a.pgn", PgnContent = pgn });
        _db.Repertoires.Add(rep);
        await _db.SaveChangesAsync();
        return rep;
    }

    [Fact]
    public async Task ChaptersAsync_ListsChaptersInFileOrder_WithLinesAndColor()
    {
        var user = await CreateUserAsync("a");
        var rep = await CreateRepertoireAsync(user,
            PlanTestLines.Pgn("Zweites", PlanTestLines.Pair),
            PlanTestLines.Pgn("Erstes", PlanTestLines.Bishop) + PlanTestLines.Pgn("Weiß", ("x", "1. e4 e5 2. Nf3")));

        var dto = await _service.ChaptersAsync(user, rep.Id, default);

        Assert.Equal("Testrepertoire", dto.RepertoireName);
        Assert.Equal([("Zweites", 6, "b"), ("Erstes", 6, "b"), ("Weiß", 1, "w")], dto.Chapters.Select(c => (c.Name, c.Lines, c.Color)));
    }

    [Fact]
    public async Task RuleAsync_EvaluatesAKey_AndRejectsUnreadableOnes()
    {
        var user = await CreateUserAsync("a");
        var rep = await CreateRepertoireAsync(user, PlanTestLines.Pgn("Läufer", PlanTestLines.Bishop));

        var rule = await _service.RuleAsync(user, rep.Id, "Läufer", "w|c7|c5|o:Bf4|+|m:O-O|+", default);

        Assert.Equal((3, 3), (rule.Hits, rule.Total));
        Assert.Single(rule.And);
        await Assert.ThrowsAsync<DomainValidationException>(() => _service.RuleAsync(user, rep.Id, "Läufer", "quatsch", default));
        await Assert.ThrowsAsync<DomainValidationException>(() => _service.RuleAsync(user, rep.Id, "Läufer", " ", default));
        await Assert.ThrowsAsync<NotFoundException>(() => _service.RuleAsync(user + 1, rep.Id, "Läufer", "o|a6|b5", default));
    }

    [Fact]
    public async Task ChapterAsync_ComputesFromThePgn_WithGameIndexOfTheRepertoire()
    {
        var user = await CreateUserAsync("a");
        var rep = await CreateRepertoireAsync(user, PlanTestLines.Pgn("Zweites", PlanTestLines.Pair), PlanTestLines.Pgn("Erstes", PlanTestLines.Bishop));

        var dto = await _service.ChapterAsync(user, rep.Id, " Erstes ", default);

        Assert.Equal(("Erstes", "b", 8), (dto.Chapter, dto.Color, dto.CommonPlies));
        Assert.Equal([6, 7, 8, 9, 10, 11], dto.Lines.Select(l => l.GameIndex));
        Assert.Contains(dto.Rules, r => r.Key == "w|c7|c5|o:Bf4|+");
    }

    [Fact]
    public async Task ChapterAsync_LeavesOutExplanationsAndLinesWithTheirOwnStart()
    {
        var user = await CreateUserAsync("a");
        var extra = "[Event \"?\"]\n[White \"Info | Vorwort\"]\n[Black \"Erstes\"]\n\n1. d4 d5 *\n\n"
            + "[Event \"?\"]\n[White \"Mittendrin\"]\n[Black \"Erstes\"]\n[FEN \"4k3/8/8/8/8/8/4P3/4K3 w - - 0 1\"]\n\n1. e4 Kd7 *\n\n";
        var rep = await CreateRepertoireAsync(user, PlanTestLines.Pgn("Erstes", PlanTestLines.Bishop) + extra);

        var dto = await _service.ChapterAsync(user, rep.Id, "Erstes", default);

        Assert.Equal(6, dto.Lines.Count);
        Assert.Equal(1, dto.SkippedLines);   // die Linie mit eigener Startstellung; das Vorwort ist keine Linie
        Assert.Equal(6, Assert.Single((await _service.ChaptersAsync(user, rep.Id, default)).Chapters).Lines);
    }

    [Fact]
    public async Task ChapterAsync_NumbersLinesLikeTheLineList_CountingExplanations()
    {
        var user = await CreateUserAsync("a");
        var info = "[Event \"?\"]\n[White \"Info | Vorwort\"]\n[Black \"Erstes\"]\n\n1. d4 d5 *\n\n";
        var rep = await CreateRepertoireAsync(user, PlanTestLines.Pgn("Zweites", PlanTestLines.Pair) + info
            + PlanTestLines.Pgn("Erstes", ("?", "1. e4 e5 (1... c5 2. Nf3 d6) 2. Nf3 Nc6"), ("?", "1. e4 e6 2. d4 d5")));

        var dto = await _service.ChapterAsync(user, rep.Id, "Erstes", default, variations: true);

        Assert.Equal([(2, false), (2, true), (3, false)], dto.Lines.Select(l => (l.Number, l.Variation)));
    }

    [Fact]
    public async Task ChapterAsync_StartPositionAsFenHeader_IsAnOrdinaryLine()
    {
        var user = await CreateUserAsync("a");
        const string header = "[Black \"Erstes\"]\n";
        var pgn = PlanTestLines.Pgn("Erstes", PlanTestLines.Bishop).Replace("\r\n", "\n")
            .Replace(header, header + "[FEN \"rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1\"]\n");
        Assert.Contains("[FEN ", pgn);
        var rep = await CreateRepertoireAsync(user, pgn);

        var dto = await _service.ChapterAsync(user, rep.Id, "Erstes", default);

        Assert.Equal((6, 0), (dto.Lines.Count, dto.SkippedLines));
        Assert.Contains(dto.Rules, r => r.Key == "w|c7|c5|o:Bf4|+");
        Assert.Equal(6, Assert.Single((await _service.ChaptersAsync(user, rep.Id, default)).Chapters).Lines);
    }

    [Fact]
    public async Task ChapterAsync_FollowsTheColourFixedForTheRepertoire()
    {
        var user = await CreateUserAsync("a");
        var rep = await CreateRepertoireAsync(user, PlanTestLines.Pgn("Erstes", PlanTestLines.Bishop));
        rep.Color = "w";
        await _db.SaveChangesAsync();

        var dto = await _service.ChapterAsync(user, rep.Id, "Erstes", default);

        Assert.Equal("w", dto.Color);
        Assert.All(dto.Events, e => Assert.Equal(0, e.Ply % 2));
    }

    [Fact]
    public async Task ChapterAsync_CountsVariationsOnlyOnRequest()
    {
        var user = await CreateUserAsync("a");
        var rep = await CreateRepertoireAsync(user, PlanTestLines.Pgn("Erstes", ("x", "1. e4 e5 (1... c5 2. Nf3 d6) 2. Nf3 Nc6")));

        var plain = await _service.ChapterAsync(user, rep.Id, "Erstes", default);
        var all = await _service.ChapterAsync(user, rep.Id, "Erstes", default, variations: true);

        Assert.True(plain.HasVariations);
        Assert.Single(plain.Lines);
        Assert.Equal([(0, false), (0, true)], all.Lines.Select(l => (l.GameIndex, l.Variation)));
    }

    [Fact]
    public async Task CompareAsync_NeedsTwoToFourDifferentMoves()
    {
        var user = await CreateUserAsync("a");
        var rep = await CreateRepertoireAsync(user, PlanTestLines.Pgn("Erstes", PlanTestLines.Bishop));

        Assert.Equal(2, (await _service.CompareAsync(user, rep.Id, "Erstes", ["c5", " c6 ", "c5"], default)).Columns.Count);
        await Assert.ThrowsAsync<DomainValidationException>(() => _service.CompareAsync(user, rep.Id, "Erstes", ["c5", "c5"], default));
        await Assert.ThrowsAsync<DomainValidationException>(() => _service.CompareAsync(user, rep.Id, "Erstes", null, default));
        await Assert.ThrowsAsync<DomainValidationException>(() => _service.CompareAsync(user, rep.Id, "Erstes", ["a5", "a6", "b5", "b6", "c5"], default));
    }

    [Fact]
    public async Task ChapterAsync_UnknownChapterOrForeignRepertoire_IsNotFound()
    {
        var owner = await CreateUserAsync("a");
        var friend = await CreateUserAsync("b");
        var stranger = await CreateUserAsync("c");
        var rep = await CreateRepertoireAsync(owner, PlanTestLines.Pgn("Erstes", PlanTestLines.Bishop));
        _db.RepertoireShares.Add(new RepertoireShare { RepertoireId = rep.Id, OwnerId = owner, RecipientId = friend, SharedAt = DateTime.UtcNow });
        await _db.SaveChangesAsync();

        await Assert.ThrowsAsync<NotFoundException>(() => _service.ChapterAsync(owner, rep.Id, "Gibt es nicht", default));
        await Assert.ThrowsAsync<NotFoundException>(() => _service.ChapterAsync(stranger, rep.Id, "Erstes", default));
        await Assert.ThrowsAsync<NotFoundException>(() => _service.ChaptersAsync(stranger, rep.Id, default));
        Assert.Equal(6, (await _service.ChapterAsync(friend, rep.Id, "Erstes", default)).Lines.Count);
    }

    [Fact]
    public async Task LoadAsync_PrivateSupplement_OnlyForTheOwner_AndLast()
    {
        var owner = await CreateUserAsync("a");
        var friend = await CreateUserAsync("b");
        // Die eigene Datei ist die ältere, zählt aber überall als letzte.
        var rep = await CreateRepertoireAsync(owner, PlanTestLines.Pgn("Eigenes", ("x", "1. c4 e5")), PlanTestLines.Pgn("Kurs", ("y", "1. e4 e5")));
        rep.Files.First().IsOwnLines = true;
        rep.OwnLinesPrivate = true;
        _db.RepertoireShares.Add(new RepertoireShare { RepertoireId = rep.Id, OwnerId = owner, RecipientId = friend });
        await _db.SaveChangesAsync();
        async Task<string[]> Chapters(int user) => [.. (await _service.ChaptersAsync(user, rep.Id, default)).Chapters.Select(c => c.Name)];

        Assert.Equal(["Kurs", "Eigenes"], await Chapters(owner));
        Assert.Equal(["Kurs"], await Chapters(friend));
        await Assert.ThrowsAsync<NotFoundException>(() => _service.ChapterAsync(friend, rep.Id, "Eigenes", default));

        rep.OwnLinesPrivate = false;
        await _db.SaveChangesAsync();
        Assert.Equal(["Kurs", "Eigenes"], await Chapters(friend));
    }
}
