using Microsoft.EntityFrameworkCore;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Engines;
using RookHub.Api.Models;
using RookHub.Api.Services.Engines.AnalysisRooms;
using OpResult = RookHub.Api.Services.Engines.AnalysisRooms.AnalysisRoomService.OpResult;

namespace RookHub.Api.Tests.Engines.AnalysisRooms;

/// <summary>Regeln eines Analyseraums: Leitung, Schreiben und Zeichnen, und was im Raum neu entstanden ist.</summary>
public class AnalysisRoomRulesTests : IDisposable
{
    private const int OwnerId = 991901;
    private const string A = "pidAAAAAAAA1", B = "pidBBBBBBBB2", C = "pidCCCCCCCC3";
    private static string Sec(string pid) => pid + "-geheim-0000";

    private readonly AppDbContext _db = new(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
    private readonly AnalysisRoomHub _hub = new();
    private readonly List<(AnalysisRoomService.JoinResult Join, string Pid)> _joined = [];

    public AnalysisRoomRulesTests()
    {
        _db.AppUsers.Add(new AppUser { Id = OwnerId, Username = "Trainerin", Email = "t@test.invalid", PasswordHash = "x" });
        _db.SaveChanges();
    }

    public void Dispose()
    {
        foreach (var (join, pid) in _joined) AnalysisRoomService.Leave(join, pid);
        _db.Dispose();
    }

    private AnalysisRoomService Service() => new(_db, _hub);

    /// <summary>Raum der Trainerin (Konto, Kennung A) mit 1.e4 e5 und einem Kommentar.</summary>
    private async Task<(string Token, string Key)> CreateAsync(AnalysisRoomRulesDto? rules, bool guest = false, string? mode = null, bool study = false)
    {
        var (result, row, key) = await Service().CreateAsync(new CreateAnalysisRoomRequest
        {
            Tree = new AnalysisTreeDto { N = [new() { P = -1, U = "e2e4", C = "Gut.", B = "fremd" }, new() { P = 0, U = "e7e5" }, new() { P = 0, U = "c7c5" }] },
            ParticipantId = A, ParticipantSecret = Sec(A), Name = "Anna", Rules = rules, Mode = mode, Study = study,
        }, guest ? null : OwnerId, default);
        Assert.Equal(AnalysisRoomService.CreateResult.Ok, result);
        return (row!.Token, key!);
    }

    private async Task JoinAsync(string token, string pid, string? key)
    {
        var userId = pid == A ? OwnerId : (int?)null;
        var (_, proof) = await Service().ClaimAsync(token, pid, Sec(pid), default, userId, key: key);
        var join = await Service().JoinAsync(token, pid, pid, null, default, proof);
        Assert.Equal(AnalysisRoomService.JoinStatus.Ok, join.Status);
        _joined.Add((join, pid));
    }

    private async Task<(OpResult Result, AnalysisRoomOpEvent? Event)> Op(string token, string? key, string pid, AnalysisRoomOpRequest req)
    {
        req.ParticipantId = pid;
        return await Service().ApplyAsync(token, req, pid == A ? OwnerId : null, key, default, Sec(pid));
    }

    private static AnalysisRoomOpRequest Move(string uci) => new() { Op = "addMove", Path = [], Uci = uci };
    private static AnalysisRoomOpRequest Lead() => new() { Op = "lead" };
    private static AnalysisRoomOpRequest Give(string to) => new() { Op = "giveLead", To = to };

    [Fact]
    public async Task Create_WithoutRules_KeepsTheOldBehaviour_AndRemembersTheLineOfAStudy()
    {
        var (token, key) = await CreateAsync(null, study: true);
        var row = (await Service().GetAsync(token, default))!;
        Assert.Equal(("take", "free", "link"), (row.LeadRule, row.FollowRule, row.WriteRule));
        Assert.Equal(["e2e4", "e7e5"], AnalysisRoomService.ToDto(row, true, isOwner: true).SourceLine!);
        Assert.Null(AnalysisRoomService.ToDto(row, true, isOwner: false).SourceLine);
        Assert.Null(AnalysisRoomService.ToDto((await Service().GetAsync((await CreateAsync(null)).Token, default))!, true, isOwner: true).SourceLine);
        Assert.Equal(OpResult.Ok, (await Op(token, key, B, Lead())).Result);
    }

    [Theory]
    [InlineData("leader", true, OpResult.Forbidden)]
    [InlineData("link", true, OpResult.Ok)]
    [InlineData("link", false, OpResult.Forbidden)]
    [InlineData("all", false, OpResult.Ok)]
    public async Task WriteRule_DecidesWhoChangesTheTree(string write, bool withLink, OpResult expected)
    {
        var (token, key) = await CreateAsync(new() { Write = write });
        foreach (var req in new[] { Move("d2d4"), new() { Op = "comment", Path = [], Text = "Hallo" }, new() { Op = "shapes", Path = [], Shapes = [new() { O = "e4" }] } })
            Assert.Equal(expected, (await Op(token, withLink ? key : null, B, req)).Result);
        Assert.Equal(OpResult.Ok, (await Op(token, null, A, Move("c2c4"))).Result);
    }

    [Fact]
    public async Task WriteRuleLeader_StillLetsTheSharedBoardBeMoved()
    {
        var (token, key) = await CreateAsync(new() { Write = "leader" }, mode: "shared");
        Assert.Equal(OpResult.Ok, (await Op(token, key, B, new() { Op = "goto", Path = ["e2e4"] })).Result);
    }

    [Theory]
    [InlineData("give")]
    [InlineData("fixed")]
    public async Task Lead_CannotBeTaken_ButTheOwnerTakesItBack(string lead)
    {
        var (token, key) = await CreateAsync(new() { Lead = lead });
        await JoinAsync(token, B, key);
        Assert.Equal(OpResult.NotLeader, (await Op(token, key, B, Lead())).Result);   // auch, solange die Leitung nicht da ist
        Assert.Equal(OpResult.NotLeader, (await Op(token, key, B, Give(B))).Result);
        Assert.Equal(B, (await Op(token, null, A, Give(B))).Event!.Leader);
        Assert.Equal(A, (await Op(token, null, A, Lead())).Event!.Leader);
    }

    [Fact]
    public async Task GiveLead_OnlyToSomeoneInTheRoomWhoMayEdit_BorrowedLeadIsNotPassedOn()
    {
        var (token, key) = await CreateAsync(new() { Lead = "fixed" });
        Assert.Equal(OpResult.BadRequest, (await Op(token, null, A, Give(B))).Result);    // nicht da
        await JoinAsync(token, B, key);
        await JoinAsync(token, C, null);
        Assert.Equal(OpResult.BadRequest, (await Op(token, null, A, Give(C))).Result);    // schaut nur zu
        Assert.Equal(OpResult.Ok, (await Op(token, null, A, Give(B))).Result);
        Assert.Equal(OpResult.NotLeader, (await Op(token, key, B, Give(B))).Result);
        Assert.Equal(OpResult.NotLeader, (await Op(token, key, B, new() { Op = "rules", Engine = "off" })).Result);
        Assert.Equal(OpResult.NotLeader, (await Op(token, key, B, new() { Op = "engine", Engine = "off" })).Result);
        Assert.Equal(OpResult.Ok, (await Op(token, null, A, new() { Op = "rules", Rules = new() { Write = "all", Lead = "give" } })).Result);
        Assert.Equal(C, (await Op(token, key, B, Give(C))).Event!.Leader);
    }

    [Fact]
    public async Task GuestRoom_HasNoOwner_LeadIsFreeOnlyWhenTheLeaderIsGone()
    {
        var (token, key) = await CreateAsync(new() { Lead = "fixed" }, guest: true);
        await JoinAsync(token, A, key);
        Assert.Equal(OpResult.NotLeader, (await Op(token, key, B, Lead())).Result);
        Assert.Equal(OpResult.Ok, (await Op(token, key, A, new() { Op = "rules", Engine = "eval" })).Result);
        AnalysisRoomService.Leave(_joined[0].Join, A);
        _joined.Clear();
        Assert.Equal(OpResult.Ok, (await Op(token, key, B, Lead())).Result);
    }

    [Fact]
    public async Task Rules_ChangeOnlyWhatIsGiven_TravelWithEveryEvent_AndRejectUnknownValues()
    {
        var (token, key) = await CreateAsync(new() { Lead = "give", Follow = "loose" });
        var evt = (await Op(token, null, A, new() { Op = "rules", Mode = "shared", Engine = "off", Rules = new() { Follow = "fixed" } })).Event!;
        Assert.Equal(("shared", "off", "give", "fixed", "link"), (evt.Mode, evt.Engine, evt.Rules!.Lead, evt.Rules.Follow, evt.Rules.Write));
        Assert.Equal("fixed", (await Op(token, key, B, Move("d2d4"))).Event!.Rules!.Follow);
        Assert.Equal(OpResult.BadRequest, (await Op(token, null, A, new() { Op = "rules", Rules = new() { Write = "none" } })).Result);
    }

    [Fact]
    public async Task Tree_MarksOnlyWhatWasAddedInTheRoom()
    {
        var (token, key) = await CreateAsync(null);
        await Op(token, key, B, Move("d2d4"));
        await Op(token, key, B, Move("e2e4"));                                              // gab es schon
        await Op(token, key, B, new() { Op = "comment", Path = ["e2e4"], Text = "Und jetzt?" });
        var dto = AnalysisRoomService.ToDto((await Service().GetAsync(token, default))!, true, false);
        Assert.Equal([("e2e4", null), ("e7e5", null), ("c7c5", null), ("d2d4", B)], dto.Tree.N!.Select(n => (n.U, n.B)));
        Assert.Equal([("Gut.", true), ("Und jetzt?", false)], dto.Notes!.Comments.Select(c => (c.Text, c.Seed)));
    }
}
