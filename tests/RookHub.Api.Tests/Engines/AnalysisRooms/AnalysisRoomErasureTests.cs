using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Engines;
using RookHub.Api.Models;
using RookHub.Api.Services.Engines.AnalysisRooms;

namespace RookHub.Api.Tests.Engines.AnalysisRooms;

/// <summary>
/// Kontolöschung und fremde Analyseräume: der Text eines Kommentars bleibt, Name und Kontonummer gehen — auch wenn der Raum
/// gerade offen ist oder jemand gleichzeitig darin schreibt. Feste Konto-Ids (99xxxx): die Testklassen laufen parallel.
/// </summary>
public class AnalysisRoomErasureTests : IDisposable
{
    private const int LeaverId = 991841;
    private const int OtherId = 991842;
    private const int GuestId = 991843;
    private const string A = "pidAAAAAAAA1";
    private const string B = "pidBBBBBBBB2";
    private const string C = "pidCCCCCCCC3";

    private readonly string _dbName = Guid.NewGuid().ToString();
    private readonly AppDbContext _db;
    private readonly AnalysisRoomHub _hub = new();

    public AnalysisRoomErasureTests()
    {
        _db = Context();
        _db.AppUsers.Add(User(LeaverId, "Paula"));
        _db.AppUsers.Add(User(OtherId, "Olaf"));
        _db.SaveChanges();
    }

    public void Dispose() => _db.Dispose();

    private AppDbContext Context(params IInterceptor[] interceptors) => new(new DbContextOptionsBuilder<AppDbContext>()
        .UseInMemoryDatabase(_dbName).ConfigureWarnings(w => w.Ignore(InMemoryEventId.TransactionIgnoredWarning))
        .AddInterceptors(interceptors).Options);

    private static AppUser User(int id, string name, int? mergedInto = null) => new()
    {
        Id = id, Username = name, Email = $"{id}@test.invalid", PasswordHash = "x", GuestMergedIntoUserId = mergedInto,
        Profile = new UserProfile { DisplayName = name },
    };

    private AnalysisRoomService Service() => new(_db, _hub);
    private static string Sec(string pid) => AnalysisRoomServiceTests.Sec(pid);

    private async Task<(string Token, string Key)> CreateAsync(int? userId = null)
    {
        var (_, row, key) = await Service().CreateAsync(new CreateAnalysisRoomRequest
        {
            Tree = new AnalysisTreeDto { N = [new() { P = -1, U = "e2e4" }] }, ParticipantId = A, ParticipantSecret = Sec(A), Name = "Anna",
        }, userId, default);
        return (row!.Token, key!);
    }

    private async Task<AnalysisRoomOpEvent> OpAsync(string token, string key, AnalysisRoomOpRequest req, string pid, string? name = null, int? userId = null)
    {
        (req.ParticipantId, req.Name) = (pid, name);
        var (result, ev) = await Service().ApplyAsync(token, req, userId, key, default, Sec(pid));
        Assert.Equal(AnalysisRoomService.OpResult.Ok, result);
        return ev!;
    }

    private Task EraseAsync(int userId, AppDbContext? db = null)
        => TestServices.Profile(db ?? _db, new NoOpTaskQueue(), rooms: _hub).EraseUserAsync(userId);

    private async Task<AnalysisRoom> RowAsync(string token)
    {
        await using var db = Context();
        return await db.AnalysisRooms.AsNoTracking().SingleAsync(r => r.Token == token);
    }

    private async Task<AnalysisRoomService.JoinResult> JoinAsync(string token, string pid, string name, int? userId = null, int? since = null)
    {
        var (_, proof) = await Service().ClaimAsync(token, pid, Sec(pid), default, userId);
        var join = await Service().JoinAsync(token, pid, name, userId != null, since, default, proof);
        Assert.Equal(AnalysisRoomService.JoinStatus.Ok, join.Status);
        return join;
    }

    private static List<string> Drain(AnalysisRoomHub.Subscriber sub)
    {
        var frames = new List<string>();
        while (sub.Frames.TryRead(out var f)) frames.Add(f);
        return frames;
    }

    private static AnalysisRoomOpRequest Comment(string text) => new() { Op = "comment", Path = ["e2e4"], Text = text };

    /// <summary>Gleiche Regel bei Online-Konten von Spielern: der Eintrag bleibt, „hinzugefügt von“ geht.</summary>
    [Fact]
    public async Task OnlineAccountsOfPlayers_LoseTheNameOfWhoAddedThem()
    {
        foreach (var by in new[] { "Paula", "Olaf" })
            _db.LeagueOnlineAccounts.Add(new LeagueOnlineAccount { FideId = "1", Site = "lichess", UserName = "von" + by, AddedBy = by });
        await _db.SaveChangesAsync();

        await EraseAsync(LeaverId);

        Assert.Equal([("vonOlaf", "Olaf"), ("vonPaula", null)],
            await _db.LeagueOnlineAccounts.OrderBy(a => a.UserName).Select(a => ValueTuple.Create(a.UserName, a.AddedBy)).ToListAsync());
    }

    [Fact]
    public async Task ForeignRoom_KeepsText_DropsNameAndNumber()
    {
        var (token, key) = await CreateAsync(OtherId);
        await OpAsync(token, key, Comment("Mein Plan"), B, userId: LeaverId);
        await OpAsync(token, key, Comment("Olafs Plan"), A, userId: OtherId);
        await OpAsync(token, key, new() { Op = "addMove", Path = ["e2e4"], Uci = "e7e5" }, B, userId: LeaverId);
        var before = await RowAsync(token);
        Assert.Equal("Paula", before.LastMoveBy);

        await EraseAsync(LeaverId);

        var row = await RowAsync(token);
        Assert.Null(row.LastMoveBy);
        Assert.DoesNotContain("Paula", row.NotesJson!);
        Assert.DoesNotContain(LeaverId.ToString(), row.NotesJson!);
        var notes = RoomNotes.Parse(row.NotesJson);
        Assert.Equal([("Mein Plan", "", null), ("Olafs Plan", "Olaf", (int?)OtherId)], notes.Comments.Select(c => (c.Text, c.Name, c.Uid)));
        Assert.True(row.Version > before.Version);
        Assert.Equal(AnalysisRoomLimits.SizeOf(row.TreeJson, row.NotesJson), row.SizeBytes);
        Assert.Equal(before.LastActivityAt, row.LastActivityAt);
        Assert.Equal(before.TreeJson, row.TreeJson);
    }

    [Fact]
    public async Task GuestComments_OnlyFromTheSameBrowserUnderTheSameName()
    {
        var (token, key) = await CreateAsync();
        await OpAsync(token, key, Comment("vor dem Anmelden"), B, "Paula");
        await OpAsync(token, key, Comment("angemeldet"), B, userId: LeaverId);
        await OpAsync(token, key, Comment("Bruder am selben Gerät"), B, "Peter");
        await OpAsync(token, key, Comment("andere Paula"), C, "Paula");

        await EraseAsync(LeaverId);

        Assert.Equal(["", "", "Peter", "Paula"], RoomNotes.Parse((await RowAsync(token)).NotesJson).Comments.Select(c => c.Name));
    }

    [Fact]
    public async Task LastMoveBy_OfAnotherName_Stays()
    {
        var (token, key) = await CreateAsync();
        await OpAsync(token, key, Comment("Text"), B, userId: LeaverId);
        await OpAsync(token, key, new() { Op = "addMove", Path = [], Uci = "d2d4" }, A, "Anna");

        await EraseAsync(LeaverId);

        Assert.Equal("Anna", (await RowAsync(token)).LastMoveBy);
    }

    [Fact]
    public async Task OpenRoom_OthersSeeNoName_AndNothingBringsItBack()
    {
        var (token, key) = await CreateAsync();
        var anna = await JoinAsync(token, A, "Anna");
        var paula = await JoinAsync(token, B, "Paula", LeaverId);
        await OpAsync(token, key, Comment("Mein Plan"), B, userId: LeaverId);
        var seen = (await RowAsync(token)).Version;
        Drain(anna.Subscriber!);

        await EraseAsync(LeaverId);

        var frames = Drain(anna.Subscriber!);
        Assert.Contains(frames, f => f.Contains("event: snapshot") && f.Contains("Mein Plan"));
        Assert.Contains(frames, f => f.Contains("event: presence"));
        Assert.All(frames, f => Assert.DoesNotContain("Paula", f));

        // Der Browser der gelöschten Person ist noch verbunden, verbindet neu und schickt dabei seinen alten Namen mit.
        await OpAsync(token, key, new() { Op = "addMove", Path = ["e2e4"], Uci = "c7c5" }, B, "Paula", LeaverId);
        await OpAsync(token, key, Comment("noch einer"), B, "Paula", LeaverId);
        AnalysisRoomService.Leave(paula, B);
        var again = await JoinAsync(token, B, "Paula", null, seen);
        Assert.All(Drain(again.Subscriber!), f => Assert.DoesNotContain("Paula", f));
        AnalysisRoomService.Leave(again, B);
        await OpAsync(token, key, new() { Op = "addMove", Path = ["e2e4"], Uci = "e7e6" }, B, "Paula");

        var row = await RowAsync(token);
        Assert.Null(row.LastMoveBy);
        Assert.DoesNotContain("Paula", row.NotesJson!);
        Assert.DoesNotContain(LeaverId.ToString(), row.NotesJson!);
        Assert.All(Drain(anna.Subscriber!), f => Assert.DoesNotContain("Paula", f));
        AnalysisRoomService.Leave(anna, A);
    }

    /// <summary>Meldet sich im selben Browser ein anderes Konto an, gilt dessen Name, auch wenn er gleich lautet.</summary>
    [Fact]
    public async Task NewAccountInTheSameBrowser_ShowsItsOwnName()
    {
        const int newId = 9977;
        var (token, key) = await CreateAsync();
        var old = await JoinAsync(token, B, "Paula", LeaverId);
        await EraseAsync(LeaverId);
        AnalysisRoomService.Leave(old, B);
        _db.AppUsers.Add(User(newId, "Paula"));
        await _db.SaveChangesAsync();

        var join = await JoinAsync(token, B, "Paula", newId);
        await OpAsync(token, key, Comment("neu hier"), B, "Paula", newId);

        var comment = Assert.Single(RoomNotes.Parse((await RowAsync(token)).NotesJson).Comments);
        Assert.Equal(("Paula", newId), (comment.Name, comment.Uid));
        AnalysisRoomService.Leave(join, B);
    }

    /// <summary>Abgemeldet und als Gast unter anderem Namen am selben Gerät: dieser Name bleibt.</summary>
    [Fact]
    public async Task GuestUnderAnotherName_InTheSameBrowser_KeepsIt()
    {
        var (token, key) = await CreateAsync();
        AnalysisRoomService.Leave(await JoinAsync(token, B, "Paula", LeaverId), B);
        var guest = await JoinAsync(token, B, "Karl");

        await EraseAsync(LeaverId);
        await OpAsync(token, key, Comment("von Karl"), B, "Karl");

        Assert.Equal("Karl", Assert.Single(RoomNotes.Parse((await RowAsync(token)).NotesJson).Comments).Name);
        AnalysisRoomService.Leave(guest, B);
    }

    /// <summary>Ist die Datenbank nach dem Commit nicht erreichbar, sind trotzdem alle offenen Räume bereinigt: keine spätere
    /// Operation bringt den Namen zurück, und die Ströme enden, damit jeder Browser den neuen Stand holt.</summary>
    [Fact]
    public async Task DatabaseGoneAfterCommit_OpenRoomsForgetTheNameAnyway()
    {
        var rooms = new List<(string Token, string Key, AnalysisRoomService.JoinResult Anna, AnalysisRoomService.JoinResult Paula)>();
        for (var i = 0; i < 2; i++)
        {
            var (token, key) = await CreateAsync();
            var anna = await JoinAsync(token, A, "Anna");
            var paula = await JoinAsync(token, B, "Paula", LeaverId);
            await OpAsync(token, key, Comment("Mein Plan"), B, userId: LeaverId);
            rooms.Add((token, key, anna, paula));
        }
        var gone = Context();
        await gone.DisposeAsync();

        using (var erasure = await AnalysisRoomErasure.HoldAsync(_db, _hub, [LeaverId]))
        {
            await erasure.ClearNamesAsync(_db, LeaverId, "Paula");
            (await _db.AppUsers.SingleAsync(u => u.Id == LeaverId)).DeletedAt = DateTime.UtcNow;
            await _db.SaveChangesAsync();
            await Assert.ThrowsAsync<AggregateException>(() => erasure.FinishAsync(gone, [LeaverId]));
        }

        foreach (var (token, key, anna, paula) in rooms)
        {
            Drain(anna.Subscriber!);
            Assert.True(anna.Subscriber!.Frames.Completion.IsCompleted);
            await OpAsync(token, key, Comment("noch einer"), B, "Paula", LeaverId);
            await OpAsync(token, key, new() { Op = "addMove", Path = ["e2e4"], Uci = "c7c5" }, B, "Paula", LeaverId);
            var row = await RowAsync(token);
            Assert.Null(row.LastMoveBy);
            Assert.All(RoomNotes.Parse(row.NotesJson).Comments, c => Assert.Equal(("", null), (c.Name, c.Uid)));
            AnalysisRoomService.Leave(paula, B);
            AnalysisRoomService.Leave(anna, A);
        }
    }

    /// <summary>Während die Löschung läuft, schreibt jemand in denselben Raum: die Operation wartet und baut auf dem bereinigten
    /// Stand auf.</summary>
    [Fact]
    public async Task WriteDuringErasure_WaitsAndKeepsBoth()
    {
        var (token, key) = await CreateAsync();
        await OpAsync(token, key, Comment("Mein Plan"), B, userId: LeaverId);
        Task<(AnalysisRoomService.OpResult Result, AnalysisRoomOpEvent? Event)>? concurrent = null;
        await using var other = Context();
        await using var erasing = Context(new BeforeSave(() =>
        {
            var req = Comment("Annas Antwort");
            (req.ParticipantId, req.Name) = (A, "Anna");
            concurrent ??= new AnalysisRoomService(other, _hub).ApplyAsync(token, req, null, key, default, Sec(A));
        }));

        await EraseAsync(LeaverId, erasing);

        Assert.Equal(AnalysisRoomService.OpResult.Ok, (await concurrent!).Result);
        Assert.Equal([("Mein Plan", ""), ("Annas Antwort", "Anna")],
            RoomNotes.Parse((await RowAsync(token)).NotesJson).Comments.Select(c => (c.Text, c.Name)));
    }

    private sealed class BeforeSave(Action act) : SaveChangesInterceptor
    {
        public override ValueTask<InterceptionResult<int>> SavingChangesAsync(DbContextEventData eventData, InterceptionResult<int> result,
            CancellationToken cancellationToken = default)
        {
            act();
            return new(result);
        }
    }

    [Fact]
    public async Task FailedErasure_LeavesRoomAsItWas_AndUsable()
    {
        var (token, key) = await CreateAsync();
        await OpAsync(token, key, Comment("Mein Plan"), B, userId: LeaverId);
        await using var erasing = Context(new BeforeSave(() => throw new InvalidOperationException("Test")));

        await Assert.ThrowsAsync<InvalidOperationException>(() => EraseAsync(LeaverId, erasing));

        Assert.Equal("Paula", RoomNotes.Parse((await RowAsync(token)).NotesJson).Comments.Single().Name);
        Assert.Equal("Paula", (await OpAsync(token, key, Comment("weiter"), B, userId: LeaverId)).Comment!.Name);
    }

    [Fact]
    public async Task MergedGuest_IsClearedWithTheAccount()
    {
        _db.AppUsers.Add(User(GuestId, "Gast-4711", LeaverId));
        await _db.SaveChangesAsync();
        var (token, key) = await CreateAsync();
        await OpAsync(token, key, Comment("als Gastprofil"), B, userId: GuestId);
        await OpAsync(token, key, Comment("als Konto"), B, userId: LeaverId);

        await EraseAsync(LeaverId);

        Assert.All(RoomNotes.Parse((await RowAsync(token)).NotesJson).Comments, c => Assert.Equal(("", null), (c.Name, c.Uid)));
    }

    [Fact]
    public async Task OwnRoom_IsRemoved_AndOpenStreamsEnd()
    {
        var (token, _) = await CreateAsync(LeaverId);
        var anna = await JoinAsync(token, B, "Ben");
        Drain(anna.Subscriber!);

        await EraseAsync(LeaverId);

        Assert.False(await _db.AnalysisRooms.AnyAsync(r => r.Token == token));
        Assert.Contains(Drain(anna.Subscriber!), f => f.Contains("event: gone"));
    }

    [Fact]
    public async Task NamelessComment_OnlyLeaderOrOwnerMayChange()
    {
        var (token, key) = await CreateAsync();
        var id = (await OpAsync(token, key, Comment("Mein Plan"), B, userId: LeaverId)).Comment!.Id;

        await EraseAsync(LeaverId);

        var req = new AnalysisRoomOpRequest { Op = "editComment", CommentId = id, Text = "neu", ParticipantId = B, Name = "Ben" };
        Assert.Equal(AnalysisRoomService.OpResult.NotAuthor, (await Service().ApplyAsync(token, req, null, key, default, Sec(B))).Result);
        Assert.Equal("", (await OpAsync(token, key, new() { Op = "editComment", CommentId = id, Text = "neu" }, A, "Anna")).Comment!.Name);
    }
}
