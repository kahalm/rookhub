using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Repertoires;
using RookHub.Api.Exceptions;
using RookHub.Api.Models;
using RookHub.Api.Services.Repertoires;

namespace RookHub.Api.Tests.Repertoires;

/// <summary>Seite „Pläne“: Merkregeln festhalten (übernehmen, umformulieren, Notiz, verwerfen, lösen) je Konto, Repertoire und Kapitel.</summary>
public class RepertoirePlanRuleServiceTests : IDisposable
{
    private const string Key = "w|c7|c5|o:Bf4|+";
    private readonly AppDbContext _db;
    private readonly RepertoirePlanRuleService _service;

    public RepertoirePlanRuleServiceTests()
    {
        _db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        _service = new RepertoirePlanRuleService(_db, new RepertoirePlanService(_db));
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

    private async Task<(int User, Repertoire Rep)> SetupAsync()
    {
        var user = await CreateUserAsync("a");
        return (user, await CreateRepertoireAsync(user, PlanTestLines.Pgn("Läufer", PlanTestLines.Bishop), PlanTestLines.Pgn("Paar", PlanTestLines.Pair)));
    }

    [Fact]
    public async Task SaveAsync_KeepsARule_AndListShowsItWithTodaysNumbers()
    {
        var (user, rep) = await SetupAsync();

        var saved = await _service.SaveAsync(user, rep.Id, new SavePlanRuleRequest(" Läufer ", Key, Note: "  erst den Läufer ansehen "), default);

        Assert.False(saved.Dismissed);
        Assert.Equal("erst den Läufer ansehen", saved.Note);
        Assert.Null(saved.Text);
        var listed = Assert.Single(await _service.ListAsync(user, rep.Id, "Läufer", default));
        Assert.Equal((saved.Id, Key), (listed.Id, listed.Key));
        Assert.Equal((3, 3), (listed.Rule!.Hits, listed.Rule.Total));
        Assert.Equal(3, listed.Rule.Evidence.Count);
        Assert.Empty(await _service.ListAsync(user, rep.Id, "Paar", default));
    }

    [Fact]
    public async Task SavedRule_FollowsItsMove_WhenASecondRookMakesTheNameLonger()
    {
        var user = await CreateUserAsync("a");
        const string start = "1. d4 d5 2. c4 e6 3. Nc3 Nf6 4. Bg5 Be7 5. e3 O-O 6. Nf3 Nbd7 7. Qc2 a6 8. Bd3 c6 9. O-O ";
        var rep = await CreateRepertoireAsync(user, PlanTestLines.Pgn("Turm", ("eins", start + "Re8 10. Rac1 h6"), ("zwei", start + "b6 10. Rac1 h6")));
        rep.Color = "w";
        await _db.SaveChangesAsync();
        var saved = await _service.SaveAsync(user, rep.Id, new SavePlanRuleRequest("Turm", "w|a1|Rc1|m:O-O|+"), default);
        Assert.Equal("w|a1|Rc1|m:O-O|+", saved.Key);
        rep.Files.First().PgnContent += PlanTestLines.Pgn("Turm", ("drei", start + "c5 10. Rfc1 h6"));
        await _db.SaveChangesAsync();

        var listed = Assert.Single(await _service.ListAsync(user, rep.Id, "Turm", default));
        Assert.Equal("w|a1|Rac1|m:O-O|+", listed.Key);
        Assert.Equal(2, listed.Rule!.Hits);
        // Unter der heutigen Kennung geändert: dieselbe Zeile, keine zweite.
        var again = await _service.SaveAsync(user, rep.Id, new SavePlanRuleRequest("Turm", listed.Key, Note: "neu"), default);
        Assert.Equal(saved.Id, again.Id);
        Assert.Equal(1, await _db.RepertoirePlanRules.CountAsync());
    }

    [Fact]
    public async Task ListAsync_CountsAgainAfterThePgnChanged()
    {
        var (user, rep) = await SetupAsync();
        await _service.SaveAsync(user, rep.Id, new SavePlanRuleRequest("Läufer", Key), default);
        // Eine vierte Linie mit Lf4, in der Schwarz den c-Bauern NICHT nach c5 stellt: eine Ausnahme mehr.
        var file = await _db.RepertoireFiles.FirstAsync(f => f.RepertoireId == rep.Id);
        file.PgnContent += PlanTestLines.Pgn("Läufer", ("Lf4 mit h3", "1. d4 Nf6 2. c4 e6 3. Nf3 d5 4. Nc3 Be7 5. Bf4 O-O 6. h3 c6"));
        await _db.SaveChangesAsync();

        var rule = Assert.Single(await _service.ListAsync(user, rep.Id, "Läufer", default)).Rule!;

        Assert.Equal((3, 4), (rule.Hits, rule.Total));
        Assert.Single(rule.Exceptions);
    }

    [Fact]
    public async Task SaveAsync_Again_ChangesTheSameRow_TextNoteAndDismissed()
    {
        var (user, rep) = await SetupAsync();
        var first = await _service.SaveAsync(user, rep.Id, new SavePlanRuleRequest("Läufer", Key, Text: "c5 nur gegen Lf4", Note: "n"), default);

        var second = await _service.SaveAsync(user, rep.Id, new SavePlanRuleRequest("Läufer", Key, Dismissed: true, Text: " ", Note: ""), default);

        Assert.Equal(first.Id, second.Id);
        Assert.True(second.Dismissed);
        Assert.Null(second.Text);
        Assert.Null(second.Note);
        Assert.Equal(1, await _db.RepertoirePlanRules.CountAsync());
    }

    [Fact]
    public async Task SaveAsync_WithoutTextOrNote_KeepsThem()
    {
        var (user, rep) = await SetupAsync();
        await _service.SaveAsync(user, rep.Id, new SavePlanRuleRequest("Läufer", Key, Text: "mein Satz", Note: "meine Notiz"), default);
        await _service.SaveAsync(user, rep.Id, new SavePlanRuleRequest("Läufer", "x|1", Text: "Eigene", Note: "dazu"), default);

        // So schickt es ein Client, der die gespeicherten Regeln (noch) nicht kennt.
        var kept = await _service.SaveAsync(user, rep.Id, new SavePlanRuleRequest("Läufer", Key), default);
        var own = await _service.SaveAsync(user, rep.Id, new SavePlanRuleRequest("Läufer", "x|1", Note: ""), default);

        Assert.Equal(("mein Satz", "meine Notiz"), (kept.Text, kept.Note));
        Assert.Equal(("Eigene", null), (own.Text, own.Note));
    }

    [Fact]
    public async Task Rules_BelongToTheAccount_AReaderOfASharedRepertoireHasTheirOwn()
    {
        var (owner, rep) = await SetupAsync();
        var reader = await CreateUserAsync("b");
        var stranger = await CreateUserAsync("c");
        _db.RepertoireShares.Add(new RepertoireShare { RepertoireId = rep.Id, OwnerId = owner, RecipientId = reader });
        await _db.SaveChangesAsync();
        await _service.SaveAsync(owner, rep.Id, new SavePlanRuleRequest("Läufer", Key), default);

        var mine = await _service.SaveAsync(reader, rep.Id, new SavePlanRuleRequest("Läufer", Key, Dismissed: true), default);

        Assert.True(Assert.Single(await _service.ListAsync(reader, rep.Id, "Läufer", default)).Dismissed);
        Assert.False(Assert.Single(await _service.ListAsync(owner, rep.Id, "Läufer", default)).Dismissed);
        await Assert.ThrowsAsync<NotFoundException>(() => _service.SaveAsync(stranger, rep.Id, new SavePlanRuleRequest("Läufer", Key), default));
        await Assert.ThrowsAsync<NotFoundException>(() => _service.ListAsync(stranger, rep.Id, "Läufer", default));
        await Assert.ThrowsAsync<NotFoundException>(() => _service.DeleteAsync(owner, rep.Id, mine.Id, default));
    }

    [Fact]
    public async Task DeleteAsync_ReleasesTheRule()
    {
        var (user, rep) = await SetupAsync();
        var saved = await _service.SaveAsync(user, rep.Id, new SavePlanRuleRequest("Läufer", Key), default);

        await _service.DeleteAsync(user, rep.Id, saved.Id, default);

        Assert.Empty(await _service.ListAsync(user, rep.Id, "Läufer", default));
        await Assert.ThrowsAsync<NotFoundException>(() => _service.DeleteAsync(user, rep.Id, saved.Id, default));
    }

    [Fact]
    public async Task SaveAsync_RejectsUnreadableKeys_UnknownChapters_AndTooLongTexts()
    {
        var (user, rep) = await SetupAsync();

        await Assert.ThrowsAsync<DomainValidationException>(() => _service.SaveAsync(user, rep.Id, new SavePlanRuleRequest("Läufer", "x|y"), default));
        await Assert.ThrowsAsync<DomainValidationException>(() => _service.SaveAsync(user, rep.Id, new SavePlanRuleRequest("Läufer", " "), default));
        await Assert.ThrowsAsync<DomainValidationException>(() => _service.SaveAsync(user, rep.Id, new SavePlanRuleRequest("Läufer", new string('w', 121)), default));
        await Assert.ThrowsAsync<DomainValidationException>(() => _service.SaveAsync(user, rep.Id,
            new SavePlanRuleRequest("Läufer", Key, Text: new string('a', RepertoirePlanRule.MaxText + 1)), default));
        await Assert.ThrowsAsync<DomainValidationException>(() => _service.SaveAsync(user, rep.Id,
            new SavePlanRuleRequest("Läufer", Key, Note: new string('a', RepertoirePlanRule.MaxNote + 1)), default));
        await Assert.ThrowsAsync<NotFoundException>(() => _service.SaveAsync(user, rep.Id, new SavePlanRuleRequest("Gibt es nicht", Key), default));
        Assert.Equal(0, await _db.RepertoirePlanRules.CountAsync());
    }

    [Fact]
    public async Task ChaptersAreToldApartByCase()
    {
        var user = await CreateUserAsync("a");
        var rep = await CreateRepertoireAsync(user, PlanTestLines.Pgn("plan", PlanTestLines.Bishop), PlanTestLines.Pgn("Plan", PlanTestLines.Bishop));

        await _service.SaveAsync(user, rep.Id, new SavePlanRuleRequest("plan", Key), default);

        Assert.Empty(await _service.ListAsync(user, rep.Id, "Plan", default));
        Assert.Single(await _service.ListAsync(user, rep.Id, "plan", default));
    }

    private async Task<string> PlacementAsync(int user, int repertoire, int line, int ply) =>
        (await new RepertoirePlanService(_db).ChapterAsync(user, repertoire, "Läufer", default)).Lines[line].Moves[ply].Fen;

    [Fact]
    public async Task SaveAsync_OwnRule_KeepsTextAndBoards_AndCountsWhatStillOccurs()
    {
        var (user, rep) = await SetupAsync();
        var a = await PlacementAsync(user, rep.Id, 0, 15);
        var b = await PlacementAsync(user, rep.Id, 3, 13);

        var saved = await _service.SaveAsync(user, rep.Id, new SavePlanRuleRequest("Läufer", "x|1", Text: "Erst der Läufer", Positions: [a, b, a]), default);

        Assert.Equal([a, b], saved.Positions);
        Assert.Equal(("own", 2, 2), (saved.Rule!.Kind, saved.Rule.Hits, saved.Rule.Total));
        Assert.Equal([(0, 15), (3, 13)], saved.Rule.Evidence.Select(s => (s.Line, s.Ply)));

        // Die erste Linie endet jetzt früher: ihr Brett bleibt angehängt, zählt aber nicht mehr.
        var file = await _db.RepertoireFiles.FirstAsync(f => f.RepertoireId == rep.Id);
        file.PgnContent = file.PgnContent.Replace("7. Be2 a6 8. O-O b5", "7. Be2 a6");
        await _db.SaveChangesAsync();
        var listed = Assert.Single(await _service.ListAsync(user, rep.Id, "Läufer", default));
        Assert.Equal((1, 2), (listed.Rule!.Hits, listed.Rule.Total));

        // Umformulieren ohne Bretter lässt sie stehen, eine leere Liste nimmt sie weg.
        Assert.Equal(2, (await _service.SaveAsync(user, rep.Id, new SavePlanRuleRequest("Läufer", "x|1", Text: "Neu", Positions: [a, b]), default)).Positions.Count);
        Assert.Equal(2, (await _service.SaveAsync(user, rep.Id, new SavePlanRuleRequest("Läufer", "x|1", Text: "Neu"), default)).Positions.Count);
        Assert.Empty((await _service.SaveAsync(user, rep.Id, new SavePlanRuleRequest("Läufer", "x|1", Text: "Neu", Positions: []), default)).Positions);
    }

    [Fact]
    public async Task SaveAsync_OwnRule_RejectsMissingTextDismissalBadKeyAndForeignBoards()
    {
        var (user, rep) = await SetupAsync();
        Task Bad(SavePlanRuleRequest r) => Assert.ThrowsAsync<DomainValidationException>(() => _service.SaveAsync(user, rep.Id, r, default));

        await Bad(new SavePlanRuleRequest("Läufer", "x|1", Text: "  "));
        await Bad(new SavePlanRuleRequest("Läufer", "x|1"));
        await Bad(new SavePlanRuleRequest("Läufer", "x|1", Dismissed: true, Text: "Satz"));
        await Bad(new SavePlanRuleRequest("Läufer", "x|a b", Text: "Satz"));
        await Bad(new SavePlanRuleRequest("Läufer", "x|1", Text: "Satz", Positions: ["8/8/8/8/8/8/8/8"]));
        Assert.Empty(_db.RepertoirePlanRules);
    }

    /// <summary>„Läufer“ heißt in der PGN jetzt „Läufer neu“.</summary>
    private async Task RenameAsync(Repertoire rep)
    {
        var file = rep.Files.First();
        file.PgnContent = file.PgnContent.Replace("[Black \"Läufer\"]", "[Black \"Läufer neu\"]");
        await _db.SaveChangesAsync();
    }

    [Fact]
    public async Task RenamedChapter_ItsRulesAreListedAsOrphans_AndMoveKeepsEverything()
    {
        var (user, rep) = await SetupAsync();
        var kept = await _service.SaveAsync(user, rep.Id, new SavePlanRuleRequest("Läufer", Key, Text: "mein Satz", Note: "n"), default);
        await _service.SaveAsync(user, rep.Id, new SavePlanRuleRequest("Läufer", "x|1", Text: "eigene"), default);
        var plans = new RepertoirePlanService(_db);
        Assert.Empty((await plans.ChaptersAsync(user, rep.Id, default)).Orphans);
        await RenameAsync(rep);
        Assert.Equal([new PlanOrphanDto("Läufer", 2)], (await plans.ChaptersAsync(user, rep.Id, default)).Orphans);

        Assert.Empty(await _service.MoveAsync(user, rep.Id, new MovePlanRulesRequest("Läufer", "Läufer neu"), default));

        var rules = await _service.ListAsync(user, rep.Id, "Läufer neu", default);
        Assert.Equal(["mein Satz", "eigene"], rules.Select(r => r.Text));
        Assert.Equal((kept.Id, "n", 3), (rules[0].Id, rules[0].Note, rules[0].Rule!.Hits));
    }

    [Fact]
    public async Task MoveAsync_SameRuleInBothChapters_BecomesOne_WithoutLosingOwnWords()
    {
        var (user, rep) = await SetupAsync();
        await _service.SaveAsync(user, rep.Id, new SavePlanRuleRequest("Läufer", Key, Text: "alter Satz", Note: "alte Notiz"), default);
        await RenameAsync(rep);
        var there = await _service.SaveAsync(user, rep.Id, new SavePlanRuleRequest("Läufer neu", Key, Dismissed: true, Text: "neuer Satz", Note: "neue Notiz"), default);

        await _service.MoveAsync(user, rep.Id, new MovePlanRulesRequest("Läufer", "Läufer neu"), default);

        var row = Assert.Single(await _db.RepertoirePlanRules.ToListAsync());
        Assert.Equal((there.Id, false, "neuer Satz", "neue Notiz\nalter Satz\nalte Notiz"), (row.Id, row.Dismissed, row.Text, row.Note));
    }

    [Fact]
    public async Task MoveAsync_NoteWouldBecomeTooLong_LeavesBothAsTheyAre()
    {
        var (user, rep) = await SetupAsync();
        await _service.SaveAsync(user, rep.Id, new SavePlanRuleRequest("Läufer", Key, Note: new string('a', RepertoirePlanRule.MaxNote)), default);
        await RenameAsync(rep);
        await _service.SaveAsync(user, rep.Id, new SavePlanRuleRequest("Läufer neu", Key, Note: "b"), default);

        var left = await _service.MoveAsync(user, rep.Id, new MovePlanRulesRequest("Läufer", "Läufer neu"), default);

        Assert.Equal([new PlanOrphanDto("Läufer", 1)], left);
        Assert.Equal(["Läufer", "Läufer neu"], (await _db.RepertoirePlanRules.ToListAsync()).Select(r => r.Chapter).Order(StringComparer.Ordinal));
    }

    [Fact]
    public async Task MoveAndDeleteOrphans_OnlyFromAChapterThatIsGone_AndOnlyTheOwnRows()
    {
        var (user, rep) = await SetupAsync();
        var other = await CreateUserAsync("b");
        await _service.SaveAsync(user, rep.Id, new SavePlanRuleRequest("Läufer", Key), default);
        _db.RepertoirePlanRules.Add(new RepertoirePlanRule { UserId = other, RepertoireId = rep.Id, Chapter = "Läufer", RuleKey = Key });
        await _db.SaveChangesAsync();
        await Assert.ThrowsAsync<DomainValidationException>(() => _service.MoveAsync(user, rep.Id, new MovePlanRulesRequest("Läufer", "Paar"), default));
        await Assert.ThrowsAsync<DomainValidationException>(() => _service.DeleteOrphansAsync(user, rep.Id, "Läufer", default));
        await RenameAsync(rep);
        await Assert.ThrowsAsync<NotFoundException>(() => _service.MoveAsync(user, rep.Id, new MovePlanRulesRequest("Läufer", "gibt es nicht"), default));
        await Assert.ThrowsAsync<NotFoundException>(() => _service.DeleteOrphansAsync(other, rep.Id, "Läufer", default));

        Assert.Empty(await _service.DeleteOrphansAsync(user, rep.Id, "Läufer", default));

        Assert.Equal(other, Assert.Single(await _db.RepertoirePlanRules.ToListAsync()).UserId);
    }
}
