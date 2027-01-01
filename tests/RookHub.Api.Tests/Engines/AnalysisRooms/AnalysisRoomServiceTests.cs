using System.Security.Claims;
using System.Text;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Controllers.Engines;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Engines;
using RookHub.Api.Models;
using RookHub.Api.Services;
using RookHub.Api.Services.Engines.AnalysisRooms;

namespace RookHub.Api.Tests.Engines.AnalysisRooms;

/// <summary>
/// „Gemeinsam analysieren“ (1.079.0): anlegen (auch Gast), Rechte (Schlüssel/Konto/Zuschauer), Legalität, fortlaufende
/// Versionen, Leiter und Modi (frei/gemeinsames Brett), Nachschub beim Wiederverbinden, Anwesende, Ablauf nach 7 Tagen.
/// Feste Konto-Ids (99xxxx): die Testklassen laufen parallel.
/// </summary>
public class AnalysisRoomServiceTests : IDisposable
{
    private const int OwnerId = 991801;
    private const int OtherId = 991802;
    private const string A = "pidAAAAAAAA1";
    private const string B = "pidBBBBBBBB2";
    /// <summary>Geheimes Teilnehmer-Token je Kennung (Phase 3) — in den Tests aus der Kennung abgeleitet.</summary>
    internal static string Sec(string pid) => pid + "-geheim-0000";

    private readonly AppDbContext _db = new(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
    private readonly AnalysisRoomHub _hub = new();
    private DateTime _now = new(2026, 12, 1, 10, 0, 0, DateTimeKind.Utc);

    public AnalysisRoomServiceTests()
    {
        _db.AppUsers.Add(new AppUser { Id = OwnerId, Username = "Trainerin", Email = "t@test.invalid", PasswordHash = "x" });
        _db.AppUsers.Add(new AppUser { Id = OtherId, Username = "Fremd", Email = "f@test.invalid", PasswordHash = "x" });
        _db.SaveChanges();
    }

    public void Dispose() => _db.Dispose();

    private AnalysisRoomService Service() => new(_db, _hub) { Clock = () => _now };

    private async Task<(string Token, string Key)> CreateAsync(int? userId = null, AnalysisTreeDto? tree = null, List<string>? current = null,
        string? fen = null)
    {
        var (result, row, key) = await Service().CreateAsync(new CreateAnalysisRoomRequest
        {
            StartFen = fen, Tree = tree, Current = current, ParticipantId = A, Name = "Anna",
        }, userId, default);
        Assert.Equal(AnalysisRoomService.CreateResult.Ok, result);
        return (row!.Token, key!);
    }

    private Task<(AnalysisRoomService.OpResult Result, AnalysisRoomOpEvent? Event)> Op(string token, string op, string? key,
        List<string>? path = null, string? uci = null, string pid = A, int? userId = null, string? mode = null) =>
        Service().ApplyAsync(token, new AnalysisRoomOpRequest { Op = op, Path = path, Uci = uci, ParticipantId = pid, Mode = mode, Name = "Gast X" },
            userId, key, default, Sec(pid));

    [Fact]
    public async Task Create_AsGuest_GivesKeyOnce_StartsFree_CreatorLeads_TreeChecked()
    {
        var tree = new AnalysisTreeDto { N = [new() { P = -1, U = "e2e4" }, new() { P = 0, U = "e7e5" }, new() { P = -1, U = "a1a8" }] };
        var (token, key) = await CreateAsync(tree: tree, current: ["e2e4"]);
        Assert.Equal(AnalysisRoomService.EditKeyLength, key.Length);
        var row = await Service().GetAsync(token, default);
        Assert.NotNull(row);
        Assert.Null(row!.OwnerUserId);
        Assert.Equal("free", row.Mode);
        Assert.Equal(A, row.LeaderId);
        Assert.Equal("e2e4", row.PositionPath);
        Assert.Equal(0, row.Version);
        var dto = AnalysisRoomService.ToDto(row, true, false);
        Assert.Equal(["e2e4", "e7e5"], dto.Tree.N!.Select(n => n.U));     // a1a8 ist illegal und fällt weg
        Assert.DoesNotContain(key, row.EditKeyHash);
    }

    [Fact]
    public async Task Create_RejectsBadFenAndParticipant()
    {
        var s = Service();
        Assert.Equal(AnalysisRoomService.CreateResult.InvalidFen,
            (await s.CreateAsync(new CreateAnalysisRoomRequest { StartFen = "kaputt", ParticipantId = A }, null, default)).Result);
        Assert.Equal(AnalysisRoomService.CreateResult.InvalidParticipant,
            (await s.CreateAsync(new CreateAnalysisRoomRequest { ParticipantId = "x" }, null, default)).Result);
    }

    [Fact]
    public async Task AddMove_Legal_IncrementsVersion_Illegal_Rejected_SameMoveSameNode()
    {
        var (token, key) = await CreateAsync();
        var (r1, e1) = await Op(token, "addMove", key, [], "e2e4");
        Assert.Equal(AnalysisRoomService.OpResult.Ok, r1);
        Assert.Equal(1, e1!.V);
        Assert.Equal("e2e4", e1.Uci);
        Assert.Equal(AnalysisRoomService.OpResult.IllegalMove, (await Op(token, "addMove", key, ["e2e4"], "e2e4")).Result);
        Assert.Equal(AnalysisRoomService.OpResult.NodeNotFound, (await Op(token, "addMove", key, ["d2d4"], "d7d5")).Result);
        var (_, e2) = await Op(token, "addMove", key, [], "e2e4", pid: B);   // derselbe Zug = derselbe Knoten
        Assert.Equal(2, e2!.V);
        var row = (await Service().GetAsync(token, default))!;
        Assert.Single(RoomTree.Parse(row.TreeJson).Root.Children);
        Assert.Equal(2, row.Version);
    }

    [Fact]
    public async Task Rights_ViewerWithoutKeyForbidden_OwnerAccountWithoutKeyAllowed_WrongKeyForbidden()
    {
        var (token, _) = await CreateAsync(userId: OwnerId);
        Assert.Equal(AnalysisRoomService.OpResult.Forbidden, (await Op(token, "addMove", null, [], "e2e4", pid: B)).Result);
        Assert.Equal(AnalysisRoomService.OpResult.Forbidden, (await Op(token, "addMove", "falsch", [], "e2e4", pid: B)).Result);
        Assert.Equal(AnalysisRoomService.OpResult.Forbidden, (await Op(token, "addMove", null, [], "e2e4", pid: B, userId: OtherId)).Result);
        Assert.Equal(AnalysisRoomService.OpResult.Ok, (await Op(token, "addMove", null, [], "e2e4", userId: OwnerId)).Result);
    }

    [Fact]
    public async Task FreeMode_OnlyLeaderGoes_LeaderMoveMovesRoomPosition_OthersDoNot()
    {
        var (token, key) = await CreateAsync();
        var (_, own) = await Op(token, "addMove", key, [], "e2e4");               // Leiter zieht → Raumstellung folgt
        Assert.Equal(["e2e4"], own!.Pos);
        var (_, other) = await Op(token, "addMove", key, ["e2e4"], "c7c5", pid: B);   // freier Teilnehmer: Baum ja, Stellung nein
        Assert.Equal(["e2e4"], other!.Pos);
        Assert.Equal("Gast X", other.LastMoveBy);
        Assert.Equal(AnalysisRoomService.OpResult.NotLeader, (await Op(token, "goto", key, ["e2e4", "c7c5"], pid: B)).Result);
        Assert.Equal(AnalysisRoomService.OpResult.Ok, (await Op(token, "goto", key, ["e2e4", "c7c5"])).Result);
        // „Brett übernehmen“: B wird Leiter, A darf nicht mehr goto.
        var (_, lead) = await Op(token, "lead", key, pid: B);
        Assert.Equal(B, lead!.Leader);
        Assert.Equal(AnalysisRoomService.OpResult.NotLeader, (await Op(token, "goto", key, [])).Result);
    }

    [Fact]
    public async Task SharedBoard_AnyEditorDrivesPosition_ModeOnlyByLeaderOrOwner()
    {
        var (token, key) = await CreateAsync(userId: OwnerId);
        Assert.Equal(AnalysisRoomService.OpResult.NotLeader, (await Op(token, "mode", key, pid: B, mode: "shared")).Result);
        Assert.Equal(AnalysisRoomService.OpResult.BadRequest, (await Op(token, "mode", key, mode: "chaos")).Result);
        var (_, m) = await Op(token, "mode", key, mode: "shared");
        Assert.Equal("shared", m!.Mode);
        var (_, mv) = await Op(token, "addMove", key, [], "d2d4", pid: B);
        Assert.Equal(["d2d4"], mv!.Pos);                                             // B zieht alle mit
        Assert.Equal(AnalysisRoomService.OpResult.Ok, (await Op(token, "goto", key, [], pid: B)).Result);
        // Besitzer-Konto darf den Modus auch ohne Leiter zu sein umstellen
        await Op(token, "lead", key, pid: B);
        Assert.Equal(AnalysisRoomService.OpResult.Ok, (await Op(token, "mode", null, mode: "free", userId: OwnerId)).Result);
    }

    [Fact]
    public async Task Remove_RoomPositionInsideSubtree_MovesToParent_PromoteChangesOrder()
    {
        var (token, key) = await CreateAsync();
        await Op(token, "addMove", key, [], "e2e4");
        await Op(token, "addMove", key, ["e2e4"], "e7e5");
        await Op(token, "addMove", key, ["e2e4"], "c7c5");
        var (_, pr) = await Op(token, "promote", key, ["e2e4", "c7c5"]);
        Assert.NotNull(pr);
        Assert.Equal("c7c5", RoomTree.Parse((await Service().GetAsync(token, default))!.TreeJson).Find(["e2e4"])!.Children[0].Uci);
        var (_, rm) = await Op(token, "remove", key, ["e2e4", "c7c5"]);
        Assert.Equal(["e2e4"], rm!.Pos);
        Assert.Equal(AnalysisRoomService.OpResult.NodeNotFound, (await Op(token, "remove", key, [])).Result);
    }

    [Fact]
    public async Task Expired_AfterSevenDaysInactive_NotFound_AndPruned()
    {
        var (token, key) = await CreateAsync();
        _now = _now.AddDays(6);
        Assert.Equal(AnalysisRoomService.OpResult.Ok, (await Op(token, "addMove", key, [], "e2e4")).Result);   // Aktivität
        _now = _now.AddDays(6.9);
        Assert.NotNull(await Service().GetAsync(token, default));
        _now = _now.AddDays(0.2);
        Assert.Null(await Service().GetAsync(token, default));
        Assert.Equal(AnalysisRoomService.OpResult.NotFound, (await Op(token, "addMove", key, [], "d2d4")).Result);
        Assert.Equal(1, await AnalysisRoomService.PruneAsync(_db, _now, new RetentionOptions()));
        Assert.Empty(_db.AnalysisRooms);
    }

    private static async Task<List<string>> Drain(AnalysisRoomHub.Subscriber sub)
    {
        var frames = new List<string>();
        while (sub.Frames.TryRead(out var f)) frames.Add(f);
        await Task.CompletedTask;
        return frames;
    }

    [Fact]
    public async Task Join_SnapshotFirst_OpsFollow_ReconnectGetsOnlyMissingOps_BigGapGetsSnapshot()
    {
        var (token, key) = await CreateAsync();
        var s = Service();
        var join = await s.JoinAsync(token, B, "Ben", null, default);
        Assert.Equal(AnalysisRoomService.JoinStatus.Ok, join.Status);
        await Op(token, "addMove", key, [], "e2e4");
        var frames = await Drain(join.Subscriber!);
        Assert.Contains(frames, f => f.StartsWith("id: 0\nevent: snapshot", StringComparison.Ordinal));
        Assert.Contains(frames, f => f.StartsWith("event: presence", StringComparison.Ordinal) && f.Contains("\"Ben\""));
        Assert.Contains(frames, f => f.StartsWith("id: 1\nevent: op", StringComparison.Ordinal) && f.Contains("e2e4"));

        // Wiederverbinden: der Raum lebt (B ist noch da), zwei Züge verpasst → genau die zwei, kein Vollstand
        await Op(token, "addMove", key, ["e2e4"], "e7e5");
        await Op(token, "addMove", key, ["e2e4", "e7e5"], "g1f3");
        var again = await s.JoinAsync(token, B, "Ben", 1, default);
        var replay = await Drain(again.Subscriber!);
        Assert.DoesNotContain(replay, f => f.Contains("event: snapshot"));
        Assert.Contains(replay, f => f.StartsWith("id: 2\nevent: op", StringComparison.Ordinal));
        Assert.Contains(replay, f => f.StartsWith("id: 3\nevent: op", StringComparison.Ordinal));
        AnalysisRoomService.Leave(again, B);

        // Lücke größer als der Ring → Vollstand
        for (var i = 0; i < AnalysisRoomHub.RingSize + 2; i++) await Op(token, "goto", key, i % 2 == 0 ? [] : ["e2e4"]);
        var late = await s.JoinAsync(token, B, "Ben", 1, default);
        Assert.Contains(await Drain(late.Subscriber!), f => f.Contains("event: snapshot"));
        AnalysisRoomService.Leave(late, B);
        AnalysisRoomService.Leave(join, B);
        Assert.Equal(0, _hub.RoomCount);
    }

    [Fact]
    public async Task Cursor_OnlyForPresentParticipants_BroadcastToOthers()
    {
        var (token, key) = await CreateAsync();
        var s = Service();
        Assert.False(s.SetCursor(token, new AnalysisRoomOpRequest { Op = "cursor", ParticipantId = B, Path = ["e2e4"] }, Sec(B)));
        var (claimed, proof) = await s.ClaimAsync(token, B, Sec(B), default);
        Assert.Equal(AnalysisRoomService.OpResult.Ok, claimed);
        var a = await s.JoinAsync(token, A, "Anna", null, default);
        var b = await s.JoinAsync(token, B, "Ben", null, default, proof);
        await Drain(a.Subscriber!);
        await Op(token, "addMove", key, [], "e2e4");
        Assert.False(s.SetCursor(token, new AnalysisRoomOpRequest { Op = "cursor", ParticipantId = B, Path = ["e2e4"] }, Sec(A)));
        Assert.True(s.SetCursor(token, new AnalysisRoomOpRequest { Op = "cursor", ParticipantId = B, Path = ["e2e4"] }, Sec(B)));
        var frames = await Drain(a.Subscriber!);
        Assert.Contains(frames, f => f.StartsWith("event: cursor", StringComparison.Ordinal) && f.Contains(B));
        Assert.Equal(["e2e4"], AnalysisRoomHub.Participants(a.Handle!.Room).Single(p => p.Id == B).Cursor);
        AnalysisRoomService.Leave(b, B);
        Assert.Contains(await Drain(a.Subscriber!), f => f.StartsWith("event: presence", StringComparison.Ordinal) && !f.Contains("Ben"));
        AnalysisRoomService.Leave(a, A);
    }

    /// <summary>d14: Der Strom trägt keine Anmeldung — das Konto kommt fälschungssicher mit dem Nachweis aus <c>join</c>.</summary>
    [Fact]
    public async Task Join_WithAccountInProof_ShowsAccountName_TamperedOrGuestDoesNot()
    {
        var (token, key) = await CreateAsync(userId: OwnerId);
        var s = Service();
        async Task<(string Name, bool User)> Shown(string pid, string? guestName, string proof)
        {
            var join = await s.JoinAsync(token, pid, guestName, null, default, proof);
            Assert.Equal(AnalysisRoomService.JoinStatus.Ok, join.Status);
            var p = AnalysisRoomHub.Participants(join.Handle!.Room).Single(x => x.Id == pid);
            AnalysisRoomService.Leave(join, pid);
            return (p.Name, p.User);
        }

        var (_, owner) = await s.ClaimAsync(token, A, Sec(A), default, OwnerId);
        Assert.Equal(("Trainerin", true), await Shown(A, null, owner!));
        // Mit Konto, aber ohne Bearbeitungsrecht
        var (_, viewer) = await s.ClaimAsync(token, B, Sec(B), default, OtherId);
        Assert.Equal(("Fremd", true), await Shown(B, null, viewer!));

        // Andere Kontonummer im Nachweis: nicht das fremde Konto
        var forged = viewer!.Replace(OtherId.ToString("x8"), OwnerId.ToString("x8"), StringComparison.Ordinal);
        Assert.NotEqual(viewer, forged);
        Assert.Equal(("Gast", false), await Shown(B, null, forged));
        // Der Kontozusatz einer anderen Kennung gilt nicht
        Assert.Equal(("Gast", false), await Shown(B, null, viewer[..32] + owner![^40..]));

        // Gast bleibt Gast, auch mit und ohne Bearbeitungsschlüssel
        const string guest = "pidCCCCCCCC3";
        var (_, plain) = await s.ClaimAsync(token, guest, Sec(guest), default);
        Assert.Equal(32, plain!.Length);
        Assert.Equal(("Ben", false), await Shown(guest, "Ben", plain));
        var (_, editor) = await s.ClaimAsync(token, guest, Sec(guest), default, key: key);
        Assert.Equal(("Ben", false), await Shown(guest, "Ben", editor!));
    }

    /// <summary>d14: Kommentare und „hat gezogen“ nehmen den Namen aus der Anwesenheit — dort steht jetzt der Kontoname.</summary>
    [Fact]
    public async Task Comment_WhileInStream_CarriesAccountName()
    {
        var (token, _) = await CreateAsync(userId: OwnerId);
        var s = Service();
        var (_, proof) = await s.ClaimAsync(token, A, Sec(A), default, OwnerId);
        var join = await s.JoinAsync(token, A, null, null, default, proof);
        var (result, _) = await s.ApplyAsync(token, new AnalysisRoomOpRequest { Op = "comment", Path = [], Text = "Plan", ParticipantId = A },
            OwnerId, null, default, Sec(A));
        Assert.Equal(AnalysisRoomService.OpResult.Ok, result);
        var row = await s.GetAsync(token, default);
        Assert.Equal("Trainerin", Assert.Single(RoomNotes.Parse(row!.NotesJson).Comments).Name);
        AnalysisRoomService.Leave(join, A);
    }

    [Fact]
    public async Task DisplayName_UserGetsAccountName_GuestCleaned()
    {
        var s = Service();
        Assert.Equal(("Trainerin", true), await s.DisplayNameAsync(OwnerId, "egal", default));
        Assert.Equal(("Gast", false), await s.DisplayNameAsync(null, "  ", default));
        Assert.Equal("Lena", (await s.DisplayNameAsync(null, " Lena\u0007 ", default)).Name);
        Assert.Equal(AnalysisRoomService.MaxNameLength, (await s.DisplayNameAsync(null, new string('x', 80), default)).Name.Length);
    }

    [Fact]
    public void StreamLimiter_ClubWifi_FifteenKidsBehindOneAddressFit()
    {
        var limiter = new AnalysisRoomStreamLimiter();
        var leases = Enumerable.Range(0, 15).Select(_ => limiter.TryAcquire("10.0.0.1")).ToList();
        Assert.All(leases, Assert.NotNull);
        Assert.True(limiter.MaxPerKey > 6);   // höher als der Topf der Live-Bretter
        leases.ForEach(l => l!.Dispose());
        Assert.Equal(0, limiter.Count("10.0.0.1"));
    }

    // ── Controller ──────────────────────────────────────────────────────────────────────────────────────────────────

    private AnalysisRoomsController Controller(string? key = null, int? userId = null)
    {
        var ctx = new DefaultHttpContext();
        if (key is not null) ctx.Request.Headers[AnalysisRoomsController.KeyHeader] = key;
        ctx.Request.Headers[AnalysisRoomsController.ParticipantHeader] = "controllergeheim-000001";
        if (userId is { } id) ctx.User = new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.NameIdentifier, id.ToString())], "test"));
        return new AnalysisRoomsController(Service()) { ControllerContext = new ControllerContext { HttpContext = ctx } };
    }

    [Fact]
    public async Task Controller_CreateGetOp_StatusCodes()
    {
        var created = Assert.IsType<OkObjectResult>(await Controller().Create(new CreateAnalysisRoomRequest { ParticipantId = A }));
        var room = Assert.IsType<AnalysisRoomDto>(created.Value);
        Assert.NotNull(room.EditKey);
        Assert.True(room.CanEdit);

        var viewer = Assert.IsType<AnalysisRoomDto>(Assert.IsType<OkObjectResult>(await Controller().Get(room.Token)).Value);
        Assert.False(viewer.CanEdit);
        Assert.Null(viewer.EditKey);
        Assert.True(Assert.IsType<AnalysisRoomDto>(Assert.IsType<OkObjectResult>(await Controller(room.EditKey).Get(room.Token)).Value).CanEdit);
        Assert.IsType<NotFoundObjectResult>(await Controller().Get("AAAAAAAAAA"));

        Assert.Equal(403, Assert.IsType<ObjectResult>(await Controller().Op(room.Token,
            new AnalysisRoomOpRequest { Op = "addMove", Path = [], Uci = "e2e4", ParticipantId = B })).StatusCode);
        Assert.IsType<UnprocessableEntityObjectResult>(await Controller(room.EditKey).Op(room.Token,
            new AnalysisRoomOpRequest { Op = "addMove", Path = [], Uci = "e2e5", ParticipantId = A }));
        Assert.IsType<ConflictObjectResult>(await Controller(room.EditKey).Op(room.Token,
            new AnalysisRoomOpRequest { Op = "goto", Path = [], ParticipantId = B }));
        Assert.IsType<NoContentResult>(await Controller().Op(room.Token,
            new AnalysisRoomOpRequest { Op = "cursor", Path = [], ParticipantId = B }));
        var ok = Assert.IsType<OkObjectResult>(await Controller(room.EditKey).Op(room.Token,
            new AnalysisRoomOpRequest { Op = "addMove", Path = [], Uci = "e2e4", ParticipantId = A, ClientOpId = "c1" }));
        Assert.Equal("c1", Assert.IsType<AnalysisRoomOpEvent>(ok.Value).ClientOpId);
    }

    [Fact]
    public async Task Pump_WritesFramesInOrder_AndHeartbeat()
    {
        var (token, key) = await CreateAsync();
        var join = await Service().JoinAsync(token, B, "Ben", null, default);
        await Op(token, "addMove", key, [], "e2e4");
        using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        using var body = new StopAfterPing(cts);
        await AnalysisRoomsController.PumpAsync(body, join.Subscriber!, cts.Token, TimeSpan.FromMilliseconds(100));
        var text = Encoding.UTF8.GetString(body.ToArray());
        Assert.StartsWith("retry: 3000", text);
        Assert.True(text.IndexOf("event: snapshot", StringComparison.Ordinal) < text.IndexOf("event: op", StringComparison.Ordinal));
        Assert.Contains(": ping", text);
        AnalysisRoomService.Leave(join, B);
    }

    /// <summary>Bricht nach dem ersten Herzschlag ab: eine feste Laufzeit reicht auf einer ausgelasteten Maschine nicht immer.</summary>
    private sealed class StopAfterPing(CancellationTokenSource cts) : MemoryStream
    {
        public override async ValueTask WriteAsync(ReadOnlyMemory<byte> buffer, CancellationToken cancellationToken = default)
        {
            await base.WriteAsync(buffer, cancellationToken);
            if (Encoding.UTF8.GetString(buffer.Span).StartsWith(": ping", StringComparison.Ordinal)) await cts.CancelAsync();
        }
    }
}
