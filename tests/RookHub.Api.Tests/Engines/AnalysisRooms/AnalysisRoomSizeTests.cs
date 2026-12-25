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

/// <summary>Größe der Analyseräume: Obergrenze je Raum (Gast 512 KB, Konto 2 MB), Knotenzahl der Eingabe.</summary>
public class AnalysisRoomSizeTests : IDisposable
{
    private const int OwnerId = 991831;
    private const string A = "pidAAAAAAAA1";
    private readonly AppDbContext _db = new(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
    private readonly AnalysisRoomHub _hub = new();
    private DateTime _now = new(2026, 12, 1, 10, 0, 0, DateTimeKind.Utc);

    public AnalysisRoomSizeTests()
    {
        _db.AppUsers.Add(new AppUser { Id = OwnerId, Username = "Trainerin", Email = "t@test.invalid", PasswordHash = "x" });
        _db.SaveChanges();
    }

    public void Dispose() => _db.Dispose();

    private AnalysisRoomService Service() => new(_db, _hub) { Clock = () => _now };

    [Fact]
    public void FromDto_WithFen_LooksAtNoMoreThanMaxNodesEntries()
    {
        var dto = new AnalysisTreeDto { N = [] };
        for (var i = 0; i < RoomTree.MaxNodes; i++) dto.N.Add(new() { P = -1, U = "a1a8" });
        dto.N.Add(new() { P = -1, U = "e2e4" });
        Assert.Equal(0, RoomTree.FromDto(dto, RoomChess.StartFen).Count);
    }

    [Fact]
    public async Task Create_AsGuest_OverTheSizeLimit_IsRefused()
    {
        var dto = new AnalysisTreeDto { N = [] };
        string[] cycle = ["g1f3", "g8f6", "f3g1", "f6g8"];
        for (var i = 0; i < 550; i++) dto.N.Add(new() { P = i - 1, U = cycle[i % 4], C = new string('k', 500) });
        var (result, _, _) = await Service().CreateAsync(new CreateAnalysisRoomRequest { Tree = dto, ParticipantId = A }, null, default);
        Assert.Equal(AnalysisRoomService.CreateResult.TooLarge, result);
        Assert.Empty(_db.AnalysisRooms);
    }

    [Fact]
    public void Shapes_ManyEntries_AreRefusedEarly()
    {
        var shapes = new List<RoomShapeDto>();
        for (var i = 0; i < 200_000; i++) shapes.Add(new RoomShapeDto { O = $"{(char)('a' + i % 8)}{1 + i / 8 % 8}", D = $"{(char)('a' + i / 64 % 8)}{1 + i / 512 % 8}" });
        var clock = System.Diagnostics.Stopwatch.StartNew();
        Assert.Null(RoomNotes.CleanShapes(shapes));
        Assert.True(clock.ElapsedMilliseconds < 2000, $"{clock.ElapsedMilliseconds} ms");
    }

    private AnalysisRoomService Service(AnalysisRoomGuard guard, RetentionOptions? o = null) => new(_db, _hub, o, guard) { Clock = () => _now };

    private static string Sec(string pid) => pid + "-geheim-0000";

    private static CreateAnalysisRoomRequest Request(AnalysisTreeDto? tree = null) => new() { Tree = tree, ParticipantId = A, ParticipantSecret = Sec(A) };

    private async Task<(AnalysisRoom Room, string Key)> NewRoomAsync(int? userId = null)
    {
        var (_, room, key) = await Service().CreateAsync(Request(), userId, default);
        return (room!, key!);
    }

    private static AnalysisRoomOpRequest Comment(string text) => new() { Op = "comment", ParticipantId = A, Path = ["e2e4"], Text = text };

    private async Task<int> StoredAsync(int id)
    {
        var r = await _db.AnalysisRooms.AsNoTracking().SingleAsync(x => x.Id == id);
        Assert.Equal(AnalysisRoomLimits.SizeOf(r.TreeJson, r.NotesJson), r.SizeBytes);
        return r.SizeBytes;
    }

    /// <summary>Den Raum mit Kommentaren an vielen Zügen füllen, bis der Dienst ablehnt.</summary>
    private async Task<int> FillAsync(AnalysisRoom room, string key, int? userId)
    {
        var svc = Service();
        var row = await _db.AnalysisRooms.SingleAsync(r => r.Id == room.Id);
        var notes = RoomNotes.Parse(row.NotesJson);
        // Vorbefüllen bis knapp unter die Grenze (einzeln über den Dienst dauerte es Minuten).
        var limit = AnalysisRoomLimits.RoomBytes(row.OwnerUserId) - AnalysisRoomLimits.ParticipantReserveBytes;
        while (AnalysisRoomLimits.SizeOf(row.TreeJson, notes.Serialize()) < limit - 10_000)
            for (var i = 0; i < 3; i++)
                notes.Comments.Add(new RoomComment { Id = $"c{notes.Comments.Count}", Path = "e2e4 e7e5", Text = new string('t', 2_500), By = A });
        row.NotesJson = notes.Serialize();
        row.SizeBytes = AnalysisRoomLimits.SizeOf(row.TreeJson, row.NotesJson);
        await _db.SaveChangesAsync();
        for (var i = 0; i < 40; i++)
        {
            var (r, _) = await svc.ApplyAsync(room.Token, Comment(new string('x', 500)), userId, key, default, Sec(A));
            if (r != AnalysisRoomService.OpResult.Ok) return r == AnalysisRoomService.OpResult.TooLarge ? await StoredAsync(room.Id) : -1;
        }
        return -2;
    }

    [Theory]
    [InlineData(null, AnalysisRoomLimits.GuestRoomBytes)]
    [InlineData(OwnerId, AnalysisRoomLimits.AccountRoomBytes)]
    public async Task Comments_StopAtTheRoomLimit_DeletingAndJoiningStillWork(int? userId, int limit)
    {
        var (room, key) = await NewRoomAsync(userId);
        var svc = Service();
        Assert.Equal(AnalysisRoomService.OpResult.Ok, (await svc.ApplyAsync(room.Token,
            new AnalysisRoomOpRequest { Op = "addMove", ParticipantId = A, Path = [], Uci = "e2e4" }, userId, key, default, Sec(A))).Item1);
        var size = await FillAsync(room, key, userId);
        Assert.InRange(size, limit - AnalysisRoomLimits.ParticipantReserveBytes - 2_000, limit);

        // Beitreten: 100 weitere Teilnehmer passen in ihren Anteil.
        for (var i = 0; i < 100; i++)
        {
            var pid = $"pidTeilnehmer{i:000}";
            var claimed = await svc.ApplyAsync(room.Token, new AnalysisRoomOpRequest { Op = "addMove", ParticipantId = pid, Path = [], Uci = "e2e4" }, userId, key, default, Sec(pid));
            Assert.NotEqual(AnalysisRoomService.OpResult.TooLarge, claimed.Item1);
        }
        Assert.True(await StoredAsync(room.Id) <= limit);
        // Löschen macht Platz.
        Assert.Equal(AnalysisRoomService.OpResult.Ok, (await svc.ApplyAsync(room.Token,
            new AnalysisRoomOpRequest { Op = "remove", ParticipantId = A, Path = ["e2e4"] }, userId, key, default, Sec(A))).Item1);
        await StoredAsync(room.Id);
    }

    [Fact]
    public async Task Create_CountsRoomsPerAddressAndDay()
    {
        var svc = Service(new AnalysisRoomGuard());
        for (var i = 0; i < AnalysisRoomLimits.GuestRoomsPerAddressAndDay; i++)
            Assert.Equal(AnalysisRoomService.CreateResult.Ok, (await svc.CreateAsync(Request(), null, default, "ip1")).Result);
        Assert.Equal(AnalysisRoomService.CreateResult.DailyLimit, (await svc.CreateAsync(Request(), null, default, "ip1")).Result);
        Assert.Equal(AnalysisRoomService.CreateResult.Ok, (await svc.CreateAsync(Request(), null, default, "ip2")).Result);
        Assert.Equal(AnalysisRoomService.CreateResult.Ok, (await svc.CreateAsync(Request(), OwnerId, default, "ip1")).Result);
        _now = _now.AddHours(24);
        Assert.Equal(AnalysisRoomService.CreateResult.Ok, (await svc.CreateAsync(Request(), null, default, "ip1")).Result);
    }

    private AnalysisRoom Row(int n, int? owner, int size, int agoHours = 1) => new()
    {
        Token = $"tok{n:0000000000}", EditKeyHash = "h", StartFen = RoomChess.StartFen, TreeJson = "{\"n\":[]}", OwnerUserId = owner,
        SizeBytes = size, CreatedAt = _now, LastActivityAt = _now.AddHours(-agoHours),
    };

    [Fact]
    public async Task Create_StopsWhenTheGuestStoreIsFull_AccountsAreNotAffected_AndTheDailyRunMakesSpace()
    {
        var o = new RetentionOptions { AnalysisRoomGuestMegabytes = 1 };
        for (var i = 0; i < 10; i++) _db.AnalysisRooms.Add(Row(i, null, 104_800, agoHours: 100 - i));
        await _db.SaveChangesAsync();
        var guard = new AnalysisRoomGuard();
        Assert.Equal(AnalysisRoomService.CreateResult.StorageFull, (await Service(guard, o).CreateAsync(Request(BigTree()), null, default, "ip")).Result);
        Assert.Equal(AnalysisRoomService.CreateResult.Ok, (await Service(guard, o).CreateAsync(Request(BigTree()), OwnerId, default)).Result);
        Assert.Equal(3, await AnalysisRoomService.PruneAsync(_db, _now, o));
        Assert.Equal("tok0000000003", (await _db.AnalysisRooms.Where(r => r.OwnerUserId == null).OrderBy(r => r.LastActivityAt).FirstAsync()).Token);
        Assert.Equal(AnalysisRoomService.CreateResult.Ok, (await Service(guard, o).CreateAsync(Request(BigTree()), null, default, "ip")).Result);
    }

    private static AnalysisTreeDto BigTree()
    {
        var dto = new AnalysisTreeDto { N = [] };
        string[] cycle = ["g1f3", "g8f6", "f3g1", "f6g8"];
        for (var i = 0; i < 20; i++) dto.N.Add(new() { P = i - 1, U = cycle[i % 4], C = new string('k', 400) });
        return dto;
    }

    [Fact]
    public async Task Account_HasALimitedNumberOfRooms()
    {
        for (var i = 0; i < AnalysisRoomLimits.MaxRoomsPerAccount; i++) _db.AnalysisRooms.Add(Row(i, OwnerId, 100));
        await _db.SaveChangesAsync();
        Assert.Equal(AnalysisRoomService.CreateResult.AccountFull, (await Service().CreateAsync(Request(), OwnerId, default)).Result);
        _db.AnalysisRooms.Remove(await _db.AnalysisRooms.FirstAsync());
        (await _db.AnalysisRooms.OrderBy(r => r.Id).LastAsync()).SizeBytes = (int)AnalysisRoomLimits.MaxBytesPerAccount;
        await _db.SaveChangesAsync();
        Assert.Equal(AnalysisRoomService.CreateResult.AccountFull, (await Service().CreateAsync(Request(), OwnerId, default)).Result);
    }

    [Fact]
    public async Task DailyRun_AddsTheMissingSize()
    {
        _db.AnalysisRooms.Add(Row(1, OwnerId, 0));
        await _db.SaveChangesAsync();
        await AnalysisRoomService.PruneAsync(_db, _now, new RetentionOptions());
        Assert.Equal(8, (await _db.AnalysisRooms.AsNoTracking().SingleAsync()).SizeBytes);
    }

    [Fact]
    public void Umlauts_AreStoredAsTwoBytes()
    {
        var tree = RoomTree.FromDto(new AnalysisTreeDto { N = [new() { P = -1, U = "e2e4", C = "ä<" }] }, null);
        Assert.Contains("ä<", tree.Serialize());
        Assert.Equal("ä<", RoomTree.Parse(tree.Serialize()).All().Single().C);
    }

    [Fact]
    public void Guard_CountsBytesPerKey_InATwentyFourHourWindow()
    {
        var guard = new AnalysisRoomGuard();
        Assert.True(guard.TryGrow("ip1", 60, 100, _now));
        Assert.False(guard.TryGrow("ip1", 41, 100, _now.AddHours(3)));
        Assert.True(guard.TryGrow("ip1", 40, 100, _now.AddHours(3)));
        Assert.True(guard.TryGrow("ip2", 100, 100, _now));
        Assert.True(guard.TryGrow("ip1", 0, 100, _now));
        Assert.False(guard.TryGrow("ip1", 1, 100, _now.AddHours(24)));
        Assert.True(guard.TryGrow("ip1", 60, 100, _now.AddHours(25)));
        Assert.False(guard.TryGrow("ip1", 1, 100, _now.AddHours(25)));
    }

    /// <summary>Auch ältere Gast-Räume wachsen je Anschluss und Tag nur begrenzt; ein anderer Anschluss und Räume mit Konto
    /// sind davon unberührt, und was nichts hinzufügt, geht weiter.</summary>
    [Fact]
    public async Task Growth_OfOlderGuestRooms_IsLimitedPerAddressAndDay()
    {
        var guard = new AnalysisRoomGuard();
        var svc = Service(guard);
        var tree = new AnalysisTreeDto { N = [new() { P = -1, U = "e2e4" }] };
        var rooms = new List<(AnalysisRoom Room, string Key)>();
        for (var i = 0; i < 3; i++)
        {
            var (_, room, key) = await svc.CreateAsync(Request(tree), null, default, "ip1");
            rooms.Add((room!, key!));
        }
        var (_, own, ownKey) = await svc.CreateAsync(Request(tree), OwnerId, default, "ip1");
        _now = _now.AddDays(3);
        Assert.True(guard.TryGrow("ip:ip1", AnalysisRoomLimits.GuestBytesPerAddressAndDay - 3_000, long.MaxValue, _now));

        Task<(AnalysisRoomService.OpResult Result, AnalysisRoomOpEvent? Event)> Op(AnalysisRoom room, string key, AnalysisRoomOpRequest req, string ip, int? user = null) =>
            svc.ApplyAsync(room.Token, req, user, key, default, Sec(req.ParticipantId!), ip);
        var results = new List<AnalysisRoomService.OpResult>();
        for (var i = 0; i < 12; i++) results.Add((await Op(rooms[i % 3].Room, rooms[i % 3].Key, Comment(new string('x', 500)), "ip1")).Result);
        Assert.InRange(results.Count(r => r == AnalysisRoomService.OpResult.Ok), 4, 5);
        Assert.Equal(AnalysisRoomService.OpResult.DailyGrowth, results[^1]);
        foreach (var (room, _) in rooms) await StoredAsync(room.Id);

        var first = rooms[0];
        Assert.Equal(AnalysisRoomService.OpResult.Ok, (await Op(first.Room, first.Key, Comment(new string('x', 500)), "ip2")).Result);
        Assert.Equal(AnalysisRoomService.OpResult.Ok, (await Op(own!, ownKey!, Comment(new string('x', 500)), "ip1", OwnerId)).Result);
        Assert.Equal(AnalysisRoomService.OpResult.Ok,
            (await Op(first.Room, first.Key, new AnalysisRoomOpRequest { Op = "goto", ParticipantId = A, Path = ["e2e4"] }, "ip1")).Result);
        Assert.Equal(AnalysisRoomService.OpResult.Ok,
            (await Op(first.Room, first.Key, new AnalysisRoomOpRequest { Op = "remove", ParticipantId = A, Path = ["e2e4"] }, "ip1")).Result);
        _now = _now.AddHours(25);
        Assert.Equal(AnalysisRoomService.OpResult.Ok, (await Op(rooms[1].Room, rooms[1].Key, Comment(new string('x', 500)), "ip1")).Result);
    }

    [Fact]
    public async Task Growth_CountsNewRoomsAndJoinsToo()
    {
        var guard = new AnalysisRoomGuard();
        var svc = Service(guard);
        var (_, room, _) = await svc.CreateAsync(Request(BigTree()), null, default, "ip1");
        var used = (await _db.AnalysisRooms.AsNoTracking().SingleAsync()).SizeBytes;
        var rest = AnalysisRoomLimits.GuestBytesPerAddressAndDay - used;
        Assert.False(guard.TryGrow("ip:ip1", rest + 1, AnalysisRoomLimits.GuestBytesPerAddressAndDay, _now));
        Assert.True(guard.TryGrow("ip:ip1", rest - 50, AnalysisRoomLimits.GuestBytesPerAddressAndDay, _now));

        const string b = "pidBBBBBBBB2";
        Assert.Equal(AnalysisRoomService.CreateResult.DailyLimit, (await svc.CreateAsync(Request(BigTree()), null, default, "ip1")).Result);
        Assert.Equal(AnalysisRoomService.OpResult.DailyGrowth, (await svc.ClaimAsync(room!.Token, b, Sec(b), default, address: "ip1")).Result);
        Assert.Equal(used, await StoredAsync(room.Id));
        var (claimed, proof) = await svc.ClaimAsync(room.Token, b, Sec(b), default, address: "ip2");
        Assert.Equal(AnalysisRoomService.OpResult.Ok, claimed);

        // Zusehen geht weiter, auch wenn für die feste Farbe nichts mehr gespeichert wird.
        Assert.True(guard.TryGrow("ip:ip1", 45, AnalysisRoomLimits.GuestBytesPerAddressAndDay, _now));
        var size = await StoredAsync(room.Id);
        var join = await svc.JoinAsync(room.Token, b, "Ben", false, null, default, proof, "ip1");
        Assert.Equal(AnalysisRoomService.JoinStatus.Ok, join.Status);
        Assert.Equal(size, await StoredAsync(room.Id));
        AnalysisRoomService.Leave(join, b);
    }

    [Fact]
    public async Task DailyRun_RemovesLargeRoomsBeforeSmallOnes()
    {
        var o = new RetentionOptions { AnalysisRoomGuestMegabytes = 1 };
        for (var i = 0; i < 5; i++) _db.AnalysisRooms.Add(Row(i, null, 2_000, agoHours: 100));
        for (var i = 5; i < 15; i++) _db.AnalysisRooms.Add(Row(i, null, 100_000, agoHours: i - 4));
        await _db.SaveChangesAsync();
        Assert.Equal(3, await AnalysisRoomService.PruneAsync(_db, _now, o));
        var left = await _db.AnalysisRooms.AsNoTracking().Select(r => r.Token).ToListAsync();
        for (var i = 0; i < 15; i++) Assert.Equal(i < 12, left.Contains($"tok{i:0000000000}"));
    }

    /// <summary>Die Antworten tragen den Status und den Code, zu dem die Oberfläche den Text hat.</summary>
    [Fact]
    public async Task Controller_MapsTheLimitsToStatusAndCode()
    {
        async Task<(int?, string?)> Create(AnalysisRoomService svc, AnalysisTreeDto? tree)
        {
            var controller = new AnalysisRoomsController(svc) { ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext() } };
            var res = Assert.IsAssignableFrom<ObjectResult>(await controller.Create(Request(tree)));
            return (res.StatusCode, res.Value?.GetType().GetProperty("code")?.GetValue(res.Value) as string);
        }
        var big = new AnalysisTreeDto { N = [] };
        string[] cycle = ["g1f3", "g8f6", "f3g1", "f6g8"];
        for (var i = 0; i < 550; i++) big.N.Add(new() { P = i - 1, U = cycle[i % 4], C = new string('k', 500) });
        Assert.Equal((413, "room_too_large"), await Create(Service(new AnalysisRoomGuard()), big));
        var guard = new AnalysisRoomGuard();
        for (var i = 0; i < AnalysisRoomLimits.GuestRoomsPerAddressAndDay; i++) guard.TryTake("ip:" + IpBucket.Key(null), int.MaxValue, _now);
        Assert.Equal((429, "room_daily_limit"), await Create(Service(guard), null));
        _db.AnalysisRooms.Add(Row(1, null, 1024 * 1024));
        await _db.SaveChangesAsync();
        Assert.Equal((409, "room_storage_full"), await Create(Service(new AnalysisRoomGuard(), new RetentionOptions { AnalysisRoomGuestMegabytes = 1 }), null));

        var used = new AnalysisRoomGuard();
        var (_, room, key) = await Service(used).CreateAsync(Request(BigTree()), null, default, IpBucket.Key(null));
        used.TryGrow("ip:" + IpBucket.Key(null), AnalysisRoomLimits.GuestBytesPerAddressAndDay, long.MaxValue, _now);
        var ops = new AnalysisRoomsController(Service(used)) { ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext() } };
        ops.Request.Headers[AnalysisRoomsController.KeyHeader] = key;
        ops.Request.Headers[AnalysisRoomsController.ParticipantHeader] = Sec(A);
        var refused = Assert.IsAssignableFrom<ObjectResult>(await ops.Op(room!.Token,
            new AnalysisRoomOpRequest { Op = "comment", ParticipantId = A, Path = ["g1f3"], Text = "Text" }));
        Assert.Equal((429, "room_daily_growth"), (refused.StatusCode, refused.Value?.GetType().GetProperty("code")?.GetValue(refused.Value) as string));
    }
}
