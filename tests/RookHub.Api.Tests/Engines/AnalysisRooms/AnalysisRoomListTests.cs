using System.Security.Claims;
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
/// „Meine Analyseräume“ (1.103.0): Raumname beim Anlegen, Liste (eigene + beigetretene), umbenennen (Ereignis an alle),
/// löschen bzw. aus der Liste nehmen, und dass Räume mit Besitzer-Konto nicht mehr verfallen (Gast-Räume schon).
/// Feste Konto-Ids (99xxxx): die Testklassen laufen parallel.
/// </summary>
public class AnalysisRoomListTests : IDisposable
{
    private const int OwnerId = 991901;
    private const int OtherId = 991902;
    private const string A = "pidAAAAAAAA1";
    private const string B = "pidBBBBBBBB2";

    private readonly AppDbContext _db = new(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
    private readonly AnalysisRoomHub _hub = new();
    private DateTime _now = new(2026, 12, 5, 10, 0, 0, DateTimeKind.Utc);

    public AnalysisRoomListTests()
    {
        _db.AppUsers.Add(new AppUser { Id = OwnerId, Username = "Trainerin", Email = "l1@test.invalid", PasswordHash = "x" });
        _db.AppUsers.Add(new AppUser { Id = OtherId, Username = "Ben", Email = "l2@test.invalid", PasswordHash = "x" });
        _db.SaveChanges();
    }

    public void Dispose() => _db.Dispose();

    private AnalysisRoomService Service() => new(_db, _hub) { Clock = () => _now };

    private async Task<string> CreateAsync(int? userId, string? title)
    {
        var (result, row, _) = await Service().CreateAsync(new CreateAnalysisRoomRequest
        {
            Tree = new AnalysisTreeDto { N = [new() { P = -1, U = "e2e4" }, new() { P = 0, U = "e7e5" }] },
            Current = ["e2e4"], ParticipantId = A, ParticipantSecret = AnalysisRoomServiceTests.Sec(A), Name = "Anna", Title = title,
        }, userId, default);
        Assert.Equal(AnalysisRoomService.CreateResult.Ok, result);
        return row!.Token;
    }

    private MyAnalysisRoomsController Controller(int userId) => new(Service())
    {
        ControllerContext = new ControllerContext
        {
            HttpContext = new DefaultHttpContext
            {
                User = new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.NameIdentifier, userId.ToString())], "test")),
            },
        },
    };

    [Fact]
    public void CleanTitle_TrimsControlCharsAndLength()
    {
        Assert.Null(AnalysisRoomService.CleanTitle("   "));
        Assert.Equal("Anna – Ben, 05.12.2026", AnalysisRoomService.CleanTitle("  Anna –\tBen,\n 05.12.2026 "));
        Assert.Equal(AnalysisRoomService.MaxTitleLength, AnalysisRoomService.CleanTitle(new string('x', 300))!.Length);
    }

    [Fact]
    public async Task Create_StoresTitle_InDtoAndSnapshot()
    {
        var token = await CreateAsync(OwnerId, "Carlsen – Nepo, WM 2021");
        var row = (await Service().GetAsync(token, default))!;
        Assert.Equal("Carlsen – Nepo, WM 2021", AnalysisRoomService.ToDto(row, true, true).Title);
        Assert.Contains("Carlsen", System.Text.Json.JsonSerializer.Serialize(AnalysisRoomService.SnapshotData(row)));
    }

    [Fact]
    public async Task Mine_ListsOwnAndJoinedRooms_NotOthers()
    {
        var own = await CreateAsync(OwnerId, "Eigener Raum");
        var joined = await CreateAsync(OtherId, "Bens Raum");
        await CreateAsync(OtherId, "Fremd");
        var (claim, _) = await Service().ClaimAsync(joined, B, AnalysisRoomServiceTests.Sec(B), default, OwnerId);
        Assert.Equal(AnalysisRoomService.OpResult.Ok, claim);
        // Zweiter Beitritt legt keine zweite Mitgliedschaft an.
        await Service().ClaimAsync(joined, B, AnalysisRoomServiceTests.Sec(B), default, OwnerId);
        Assert.Single(_db.AnalysisRoomMembers);

        var list = Assert.IsType<List<AnalysisRoomListItemDto>>(Assert.IsType<OkObjectResult>(await Controller(OwnerId).Mine()).Value);
        Assert.Equal(2, list.Count);
        var mine = list.Single(r => r.Token == own);
        Assert.True(mine.IsOwner);
        Assert.Equal("Eigener Raum", mine.Title);
        Assert.Equal(2, mine.Moves);
        Assert.Equal(["e2e4"], mine.Pos);
        var other = list.Single(r => r.Token == joined);
        Assert.False(other.IsOwner);
        Assert.Equal(1, other.Participants);   // Ersteller; wer nur zusieht, zählt nicht dauerhaft
    }

    [Fact]
    public async Task Rename_OnlyOwner_PublishesTitleEvent()
    {
        var token = await CreateAsync(OwnerId, "Alt");
        Assert.IsType<ObjectResult>(await Controller(OtherId).Rename(token, new RenameAnalysisRoomRequest { Title = "Fremd" }));
        Assert.Equal(AnalysisRoomService.OwnerResult.Forbidden, await Service().RenameAsync(token, OtherId, "x", default));

        var (_, proof) = await Service().ClaimAsync(token, A, AnalysisRoomServiceTests.Sec(A), default);
        var join = await Service().JoinAsync(token, A, "Anna", false, null, default, proof);
        while (join.Subscriber!.Frames.TryRead(out _)) { }
        Assert.IsType<NoContentResult>(await Controller(OwnerId).Rename(token, new RenameAnalysisRoomRequest { Title = " Neu " }));
        var row = (await Service().GetAsync(token, default))!;
        Assert.Equal("Neu", row.Title);
        Assert.Equal(1, row.Version);
        var frames = new List<string>();
        while (join.Subscriber.Frames.TryRead(out var f)) frames.Add(f);
        Assert.Contains(frames, f => f.Contains("\"kind\":\"title\"") && f.Contains("\"title\":\"Neu\""));
        AnalysisRoomService.Leave(join, A);
    }

    [Fact]
    public async Task Delete_TellsOpenStreamsAndEndsThem()
    {
        var token = await CreateAsync(OwnerId, "Weg");
        var (_, proof) = await Service().ClaimAsync(token, B, AnalysisRoomServiceTests.Sec(B), default);
        var join = await Service().JoinAsync(token, B, "Ben", false, null, default, proof);
        Assert.IsType<NoContentResult>(await Controller(OwnerId).Delete(token));

        using var body = new MemoryStream();
        await AnalysisRoomsController.PumpAsync(body, join.Subscriber!, default, TimeSpan.FromMilliseconds(50))
            .WaitAsync(TimeSpan.FromSeconds(5));   // endet von selbst
        Assert.EndsWith("event: gone\ndata: {}\n\n", System.Text.Encoding.UTF8.GetString(body.ToArray()));
        AnalysisRoomService.Leave(join, B);
        Assert.Equal(0, _hub.RoomCount);
    }

    [Fact]
    public async Task Delete_OwnerRemovesRoom_MemberOnlyLeavesList()
    {
        var token = await CreateAsync(OwnerId, "Weg damit");
        await Service().ClaimAsync(token, B, AnalysisRoomServiceTests.Sec(B), default, OtherId);
        // Mitglied: nur aus der eigenen Liste, der Raum bleibt.
        Assert.IsType<NoContentResult>(await Controller(OtherId).Delete(token));
        Assert.Empty(_db.AnalysisRoomMembers);
        Assert.NotNull(await Service().GetAsync(token, default));
        // Nochmal: weder Besitzer noch Mitglied → 403.
        Assert.IsType<ObjectResult>(await Controller(OtherId).Delete(token));
        await Service().ClaimAsync(token, B, AnalysisRoomServiceTests.Sec(B), default, OtherId);
        Assert.IsType<NoContentResult>(await Controller(OwnerId).Delete(token));
        Assert.Null(await Service().GetAsync(token, default));
        Assert.Empty(_db.AnalysisRoomMembers);
    }

    [Fact]
    public async Task OwnedRooms_DoNotExpire_GuestRoomsDo()
    {
        var owned = await CreateAsync(OwnerId, "Bleibt");
        var guest = await CreateAsync(null, "Gast");
        _now = _now.AddDays(60);
        Assert.NotNull(await Service().GetAsync(owned, default));
        Assert.Null(await Service().GetAsync(guest, default));
        Assert.Equal(1, await AnalysisRoomService.PruneAsync(_db, _now, new RetentionOptions()));
        Assert.Equal(owned, Assert.Single(_db.AnalysisRooms).Token);
    }
}
