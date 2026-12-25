using System.Security.Claims;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Controllers.Engines;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Engines;
using RookHub.Api.Models;
using RookHub.Api.Services.Engines.AnalysisRooms;

namespace RookHub.Api.Tests.Engines.AnalysisRooms;

/// <summary>
/// „Gemeinsam analysieren“ Phase 2 (1.084.0): Zug-Symbole, Kommentare mit Autor/Zeit und Rechten, gezeichnete Formen je
/// Teilnehmer, feste Farben, Abräumen beim Löschen, Missbrauchsgrenzen und Nachschub beim Wiederverbinden.
/// Feste Konto-Ids (99xxxx): die Testklassen laufen parallel.
/// </summary>
public class AnalysisRoomNotesTests : IDisposable
{
    private const int OwnerId = 991811;
    private const int OtherId = 991812;
    private const string A = "pidAAAAAAAA1";
    private const string B = "pidBBBBBBBB2";
    private const string C = "pidCCCCCCCC3";

    private readonly AppDbContext _db = new(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
    private readonly AnalysisRoomHub _hub = new();
    private readonly DateTime _now = new(2026, 12, 1, 10, 0, 0, DateTimeKind.Utc);

    public AnalysisRoomNotesTests()
    {
        _db.AppUsers.Add(new AppUser { Id = OwnerId, Username = "Trainerin", Email = "t2@test.invalid", PasswordHash = "x" });
        _db.AppUsers.Add(new AppUser { Id = OtherId, Username = "Fremd", Email = "f2@test.invalid", PasswordHash = "x" });
        _db.SaveChanges();
    }

    public void Dispose() => _db.Dispose();

    private AnalysisRoomService Service() => new(_db, _hub) { Clock = () => _now };

    private async Task<(string Token, string Key)> CreateAsync(int? userId = null, AnalysisTreeDto? tree = null)
    {
        tree ??= new AnalysisTreeDto { N = [new() { P = -1, U = "e2e4" }, new() { P = 0, U = "e7e5" }, new() { P = 1, U = "g1f3" }] };
        var (result, row, key) = await Service().CreateAsync(new CreateAnalysisRoomRequest
        {
            Tree = tree, ParticipantId = A, Name = "Anna",
        }, userId, default);
        Assert.Equal(AnalysisRoomService.CreateResult.Ok, result);
        return (row!.Token, key!);
    }

    private Task<(AnalysisRoomService.OpResult Result, AnalysisRoomOpEvent? Event)> Op(string token, string? key, AnalysisRoomOpRequest req,
        string pid = A, int? userId = null)
    {
        req.ParticipantId = pid;
        req.Name ??= pid == A ? "Anna" : pid == B ? "Ben" : "Cleo";
        return Service().ApplyAsync(token, req, userId, key, default, AnalysisRoomServiceTests.Sec(pid));
    }

    private async Task<RoomNotesDto> NotesAsync(string token) => AnalysisRoomService.ToDto((await Service().GetAsync(token, default))!, true, false).Notes!;

    [Fact]
    public async Task Glyph_SetAndClear_OnlyKnownSymbols_NotOnRoot_NodeMustExist()
    {
        var (token, key) = await CreateAsync();
        var ok = await Op(token, key, new() { Op = "glyph", Path = ["e2e4"], Glyph = "!?" });
        Assert.Equal(AnalysisRoomService.OpResult.Ok, ok.Result);
        Assert.Equal("!?", ok.Event!.Glyph);
        var row = await Service().GetAsync(token, default);
        Assert.Equal("!?", AnalysisRoomService.ToDto(row!, true, false).Tree.N![0].G);

        Assert.Equal(AnalysisRoomService.OpResult.BadRequest, (await Op(token, key, new() { Op = "glyph", Path = ["e2e4"], Glyph = "+-" })).Result);
        Assert.Equal(AnalysisRoomService.OpResult.NodeNotFound, (await Op(token, key, new() { Op = "glyph", Path = [], Glyph = "!" })).Result);
        Assert.Equal(AnalysisRoomService.OpResult.NodeNotFound, (await Op(token, key, new() { Op = "glyph", Path = ["d2d4"], Glyph = "!" })).Result);
        Assert.Equal(AnalysisRoomService.OpResult.Forbidden, (await Op(token, null, new() { Op = "glyph", Path = ["e2e4"], Glyph = "!" }, B)).Result);

        var cleared = await Op(token, key, new() { Op = "glyph", Path = ["e2e4"], Glyph = "" }, B);
        Assert.Null(cleared.Event!.Glyph);
        Assert.Null(AnalysisRoomService.ToDto((await Service().GetAsync(token, default))!, true, false).Tree.N![0].G);
    }

    [Fact]
    public async Task Comment_HasAuthorAndTime_LengthLimited_ControlCharsCleaned_NodeMustExist()
    {
        var (token, key) = await CreateAsync();
        var r = await Op(token, key, new() { Op = "comment", Path = ["e2e4", "e7e5"], Text = "  Gute\nIdee\u0007 " }, B);
        Assert.Equal(AnalysisRoomService.OpResult.Ok, r.Result);
        var c = r.Event!.Comment!;
        Assert.Equal("Gute Idee", c.Text);
        Assert.Equal(B, c.By);
        Assert.Equal("Ben", c.Name);
        Assert.Equal(_now, c.At);
        Assert.Equal(["e2e4", "e7e5"], c.Path);
        Assert.Single((await NotesAsync(token)).Comments);

        // Am Anfang (Ausgangsstellung) darf man auch kommentieren
        Assert.Equal(AnalysisRoomService.OpResult.Ok, (await Op(token, key, new() { Op = "comment", Path = [], Text = "Start" })).Result);
        Assert.Equal(AnalysisRoomService.OpResult.TooLong, (await Op(token, key, new()
        {
            Op = "comment", Path = ["e2e4"], Text = new string('x', RoomNotes.MaxCommentLength + 1),
        })).Result);
        Assert.Equal(AnalysisRoomService.OpResult.Ok, (await Op(token, key, new()
        {
            Op = "comment", Path = ["e2e4"], Text = new string('x', RoomNotes.MaxCommentLength),
        })).Result);
        Assert.Equal(AnalysisRoomService.OpResult.BadRequest, (await Op(token, key, new() { Op = "comment", Path = ["e2e4"], Text = " \n " })).Result);
        Assert.Equal(AnalysisRoomService.OpResult.NodeNotFound, (await Op(token, key, new() { Op = "comment", Path = ["d2d4"], Text = "x" })).Result);
        Assert.Equal(AnalysisRoomService.OpResult.Forbidden, (await Op(token, null, new() { Op = "comment", Path = [], Text = "x" }, C)).Result);
    }

    [Fact]
    public async Task Comment_PerNodeCap()
    {
        var (token, key) = await CreateAsync();
        for (var i = 0; i < RoomNotes.MaxCommentsPerNode; i++)
            Assert.Equal(AnalysisRoomService.OpResult.Ok, (await Op(token, key, new() { Op = "comment", Path = ["e2e4"], Text = $"c{i}" })).Result);
        Assert.Equal(AnalysisRoomService.OpResult.TooLarge, (await Op(token, key, new() { Op = "comment", Path = ["e2e4"], Text = "zu viel" })).Result);
        Assert.Equal(AnalysisRoomService.OpResult.Ok, (await Op(token, key, new() { Op = "comment", Path = [], Text = "anderswo" })).Result);
    }

    [Fact]
    public async Task EditDelete_OnlyAuthorLeaderOrOwner()
    {
        var (token, key) = await CreateAsync(OwnerId);   // A leitet, Konto OwnerId besitzt
        var byB = (await Op(token, key, new() { Op = "comment", Path = ["e2e4"], Text = "von Ben" }, B)).Event!.Comment!;
        var byC = (await Op(token, key, new() { Op = "comment", Path = ["e2e4"], Text = "von Cleo" }, C)).Event!.Comment!;

        // C darf Bens Kommentar nicht ändern
        Assert.Equal(AnalysisRoomService.OpResult.NotAuthor, (await Op(token, key, new() { Op = "editComment", CommentId = byB.Id, Text = "x" }, C)).Result);
        Assert.Equal(AnalysisRoomService.OpResult.NotAuthor, (await Op(token, key, new() { Op = "deleteComment", CommentId = byB.Id }, C)).Result);
        // Ben selbst schon
        var edited = await Op(token, key, new() { Op = "editComment", CommentId = byB.Id, Text = "neu" }, B);
        Assert.Equal("neu", edited.Event!.Comment!.Text);
        Assert.Equal(_now, edited.Event.Comment.Edited);
        // die Leiterin (A) auch
        Assert.Equal(AnalysisRoomService.OpResult.Ok, (await Op(token, key, new() { Op = "editComment", CommentId = byC.Id, Text = "Leitung" })).Result);
        // der Besitzer (Konto, anderes Gerät, nicht Leiter)
        var del = await Op(token, null, new() { Op = "deleteComment", CommentId = byC.Id }, "pidOwnerDev9", OwnerId);
        Assert.Equal(AnalysisRoomService.OpResult.Ok, del.Result);
        Assert.Equal(byC.Id, del.Event!.CommentId);
        Assert.Equal(AnalysisRoomService.OpResult.CommentNotFound, (await Op(token, key, new() { Op = "deleteComment", CommentId = byC.Id })).Result);
        Assert.Equal(AnalysisRoomService.OpResult.Ok, (await Op(token, key, new() { Op = "deleteComment", CommentId = byB.Id }, B)).Result);
        Assert.Empty((await NotesAsync(token)).Comments);
    }

    [Fact]
    public async Task Comment_ByAccount_AuthorOnAnotherDevice()
    {
        var (token, key) = await CreateAsync();
        var c = (await Op(token, key, new() { Op = "comment", Path = [], Text = "Konto" }, B, OtherId)).Event!.Comment!;
        // Dasselbe Konto mit anderer Teilnehmer-Kennung darf, dieselbe Kennung ohne Konto nicht (Kennungen sind öffentlich).
        Assert.Equal(AnalysisRoomService.OpResult.Ok, (await Op(token, key, new() { Op = "editComment", CommentId = c.Id, Text = "zwei" }, "pidOtherDev2", OtherId)).Result);
        Assert.Equal(AnalysisRoomService.OpResult.NotAuthor, (await Op(token, key, new() { Op = "editComment", CommentId = c.Id, Text = "drei" }, B)).Result);
    }

    [Fact]
    public async Task Shapes_PerParticipantAndNode_ColorOfDrawer_OwnDelete_LeaderClearsAll()
    {
        var (token, key) = await CreateAsync();
        var a = await Op(token, key, new() { Op = "shapes", Path = ["e2e4"], Shapes = [new() { O = "e7", D = "e5" }, new() { O = "d5" }] });
        Assert.Equal(AnalysisRoomService.OpResult.Ok, a.Result);
        Assert.Equal(0, a.Event!.Color);                  // A ist Ersteller → erste Farbe
        var b = await Op(token, key, new() { Op = "shapes", Path = ["e2e4"], Shapes = [new() { O = "g8", D = "f6" }, new() { O = "g8", D = "f6" }] }, B);
        Assert.Equal(1, b.Event!.Color);                  // B bekommt die nächste
        Assert.Single(b.Event.Shapes!);                   // doppelte fallen weg

        var notes = await NotesAsync(token);
        Assert.Equal(2, notes.Shapes.Count);
        Assert.Equal(1, notes.Colors[B]);
        var mine = notes.Shapes.Single(s => s.By == A);
        Assert.Equal(["e2e4"], mine.Path);
        Assert.Equal(["e5", null], mine.Shapes.Select(s => s.D));

        // Ersetzen = eigene Formen neu, leer = eigene weg; fremde bleiben
        await Op(token, key, new() { Op = "shapes", Path = ["e2e4"], Shapes = [] });
        Assert.Equal([B], (await NotesAsync(token)).Shapes.Select(s => s.By));

        // Alle löschen nur Leitung/Besitz
        Assert.Equal(AnalysisRoomService.OpResult.NotLeader, (await Op(token, key, new() { Op = "clearShapes", Path = ["e2e4"] }, B)).Result);
        Assert.Equal(AnalysisRoomService.OpResult.Ok, (await Op(token, key, new() { Op = "clearShapes", Path = ["e2e4"] })).Result);
        Assert.Empty((await NotesAsync(token)).Shapes);
    }

    [Fact]
    public async Task Shapes_Validated_ViewerCannotDraw_NodeMustExist()
    {
        var (token, key) = await CreateAsync();
        Assert.Equal(AnalysisRoomService.OpResult.Forbidden, (await Op(token, null, new() { Op = "shapes", Path = [], Shapes = [new() { O = "e4" }] }, C)).Result);
        Assert.Equal(AnalysisRoomService.OpResult.BadRequest, (await Op(token, key, new() { Op = "shapes", Path = [], Shapes = [new() { O = "z9" }] })).Result);
        Assert.Equal(AnalysisRoomService.OpResult.BadRequest, (await Op(token, key, new() { Op = "shapes", Path = [], Shapes = [new() { O = "e2", D = "e9" }] })).Result);
        var many = Enumerable.Range(0, RoomNotes.MaxShapesPerSet + 1).Select(i => new RoomShapeDto { O = $"{(char)('a' + i % 8)}{1 + i / 8}" }).ToList();
        Assert.Equal(AnalysisRoomService.OpResult.BadRequest, (await Op(token, key, new() { Op = "shapes", Path = [], Shapes = many })).Result);
        Assert.Equal(AnalysisRoomService.OpResult.NodeNotFound, (await Op(token, key, new() { Op = "shapes", Path = ["d2d4"], Shapes = [new() { O = "e4" }] })).Result);
        // Pfeil auf sich selbst = Kreis
        var circle = await Op(token, key, new() { Op = "shapes", Path = [], Shapes = [new() { O = "e4", D = "e4" }] });
        Assert.Null(circle.Event!.Shapes!.Single().D);
    }

    [Fact]
    public async Task Remove_PrunesCommentsAndShapesOfSubtree_KeepsOthers()
    {
        var (token, key) = await CreateAsync();
        await Op(token, key, new() { Op = "comment", Path = ["e2e4"], Text = "bleibt" });
        await Op(token, key, new() { Op = "comment", Path = ["e2e4", "e7e5"], Text = "weg" });
        await Op(token, key, new() { Op = "shapes", Path = ["e2e4", "e7e5", "g1f3"], Shapes = [new() { O = "b8", D = "c6" }] });
        await Op(token, key, new() { Op = "addMove", Path = ["e2e4"], Uci = "e7e6" });
        await Op(token, key, new() { Op = "shapes", Path = ["e2e4", "e7e6"], Shapes = [new() { O = "d2", D = "d4" }] });

        Assert.Equal(AnalysisRoomService.OpResult.Ok, (await Op(token, key, new() { Op = "remove", Path = ["e2e4", "e7e5"] })).Result);
        var notes = await NotesAsync(token);
        Assert.Equal(["bleibt"], notes.Comments.Select(c => c.Text));
        Assert.Equal([["e2e4", "e7e6"]], notes.Shapes.Select(s => s.Path.ToList()));
    }

    [Fact]
    public async Task Create_TreeCommentsBecomeCreatorComments_TreeKeepsGlyph()
    {
        var tree = new AnalysisTreeDto { N = [new() { P = -1, U = "e2e4", C = "Königsbauer", G = "!" }] };
        var (token, _) = await CreateAsync(tree: tree);
        var dto = AnalysisRoomService.ToDto((await Service().GetAsync(token, default))!, true, false);
        Assert.Null(dto.Tree.N![0].C);
        Assert.Equal("!", dto.Tree.N[0].G);
        var c = Assert.Single(dto.Notes!.Comments);
        Assert.Equal(("Königsbauer", A, "Anna"), (c.Text, c.By, c.Name));
        Assert.Equal(0, dto.Notes.Colors[A]);
    }

    [Fact]
    public async Task Join_AssignsFixedColor_InPresenceAndSnapshot_StaysOnRejoin()
    {
        var (token, _) = await CreateAsync();
        var s = Service();
        var b = await s.JoinAsync(token, B, "Ben", false, null, default);
        var c = await s.JoinAsync(token, C, "Cleo", false, null, default);
        Assert.Equal(1, AnalysisRoomHub.Participants(b.Handle!.Room).Single(p => p.Id == B).Color);
        Assert.Equal(2, AnalysisRoomHub.Participants(b.Handle!.Room).Single(p => p.Id == C).Color);
        AnalysisRoomService.Leave(b, B);
        var again = await s.JoinAsync(token, B, "Ben", false, null, default);
        Assert.Equal(1, AnalysisRoomHub.Participants(again.Handle!.Room).Single(p => p.Id == B).Color);
        var frames = new List<string>();
        while (again.Subscriber!.Frames.TryRead(out var f)) frames.Add(f);
        Assert.Contains(frames, f => f.Contains("event: presence") && f.Contains(C) && f.Contains("\"color\":2"));
        AnalysisRoomService.Leave(again, B);
        AnalysisRoomService.Leave(c, C);
    }

    [Fact]
    public async Task Reconnect_ReplaysNoteOps_WithLastEventId()
    {
        var (token, key) = await CreateAsync();
        var s = Service();
        var join = await s.JoinAsync(token, B, "Ben", false, null, default);
        await Op(token, key, new() { Op = "comment", Path = ["e2e4"], Text = "eins" });
        await Op(token, key, new() { Op = "shapes", Path = ["e2e4"], Shapes = [new() { O = "e7", D = "e5" }] });
        await Op(token, key, new() { Op = "glyph", Path = ["e2e4"], Glyph = "!" });
        var again = await s.JoinAsync(token, B, "Ben", false, 1, default);
        var frames = new List<string>();
        while (again.Subscriber!.Frames.TryRead(out var f)) frames.Add(f);
        Assert.DoesNotContain(frames, f => f.Contains("event: snapshot"));
        Assert.Contains(frames, f => f.StartsWith("id: 2\nevent: op", StringComparison.Ordinal) && f.Contains("\"shapes\""));
        Assert.Contains(frames, f => f.StartsWith("id: 3\nevent: op", StringComparison.Ordinal) && f.Contains("\"glyph\":\"!\""));
        AnalysisRoomService.Leave(again, B);
        AnalysisRoomService.Leave(join, B);
    }

    [Fact]
    public void Notes_ParseBrokenJson_Empty_ColorsCycleThroughPalette()
    {
        Assert.Empty(RoomNotes.Parse("{kaputt").Comments);
        var n = new RoomNotes();
        var colors = Enumerable.Range(0, RoomNotes.Palette + 2).Select(i => n.ColorOf($"pid{i:D9}").Color).ToList();
        Assert.Equal(Enumerable.Range(0, RoomNotes.Palette).Concat([0, 1]), colors);
        Assert.Equal((3, false), n.ColorOf("pid000000003"));
    }

    [Fact]
    public async Task Controller_NewCodes()
    {
        var (token, key) = await CreateAsync();
        var ctx = new DefaultHttpContext();
        ctx.Request.Headers[AnalysisRoomsController.KeyHeader] = key;
        ctx.Request.Headers[AnalysisRoomsController.ParticipantHeader] = "controllergeheim-000001";
        var ctl = new AnalysisRoomsController(Service()) { ControllerContext = new ControllerContext { HttpContext = ctx } };
        var tooLong = Assert.IsType<BadRequestObjectResult>(await ctl.Op(token,
            new AnalysisRoomOpRequest { Op = "comment", Path = [], Text = new string('x', 600), ParticipantId = A }));
        Assert.Contains("room_comment_too_long", tooLong.Value!.ToString());
        Assert.IsType<NotFoundObjectResult>(await ctl.Op(token, new AnalysisRoomOpRequest { Op = "deleteComment", CommentId = "nope", ParticipantId = A }));
        var c = Assert.IsType<AnalysisRoomOpEvent>(Assert.IsType<OkObjectResult>(await ctl.Op(token,
            new AnalysisRoomOpRequest { Op = "comment", Path = [], Text = "a", ParticipantId = A })).Value).Comment!;
        Assert.Equal(403, Assert.IsType<ObjectResult>(await ctl.Op(token,
            new AnalysisRoomOpRequest { Op = "deleteComment", CommentId = c.Id, ParticipantId = B })).StatusCode);
    }
}
