using System.Security.Claims;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using RookHub.Api.Controllers.Engines;
using RookHub.Api.Data;
using RookHub.Api.DTOs.Engines;
using RookHub.Api.Models;
using RookHub.Api.Services.Engines;
using RookHub.Api.Services.Engines.AnalysisRooms;

namespace RookHub.Api.Tests.Engines.AnalysisRooms;

/// <summary>
/// „Gemeinsam analysieren“ Phase 3 (1.085.0): geheimes Teilnehmer-Token (kein Ausgeben als anderer Gast, Nachweis für den
/// Strom), Engine-Stufen (nur Leiter/Besitzer, „Brett übernehmen“ unter Sperre), geteilte Engine-Linien (nur Leiter,
/// gedrosselt, nur im Speicher, Neue bekommen den letzten Stand, enden mit Sperre/Leitungswechsel/Gehen) und der Kommentar
/// der Ausgangsstellung. Feste Konto-Ids (99xxxx): die Testklassen laufen parallel.
/// </summary>
public class AnalysisRoomPhase3Tests : IDisposable
{
    private const int OwnerId = 991821;
    private const string A = "pidAAAAAAAA1";
    private const string B = "pidBBBBBBBB2";
    private const string C = "pidCCCCCCCC3";

    private readonly AppDbContext _db = new(new DbContextOptionsBuilder<AppDbContext>().UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
    private readonly AnalysisRoomHub _hub = new();
    private DateTime _now = new(2026, 12, 1, 10, 0, 0, DateTimeKind.Utc);

    public AnalysisRoomPhase3Tests()
    {
        _db.AppUsers.Add(new AppUser { Id = OwnerId, Username = "Trainerin", Email = "t3@test.invalid", PasswordHash = "x" });
        _db.SaveChanges();
    }

    public void Dispose() => _db.Dispose();

    private static string Sec(string pid) => AnalysisRoomServiceTests.Sec(pid);

    private AnalysisRoomService Service() => new(_db, _hub) { Clock = () => _now };

    private async Task<(string Token, string Key)> CreateAsync(int? userId = null, AnalysisTreeDto? tree = null)
    {
        var (result, row, key) = await Service().CreateAsync(new CreateAnalysisRoomRequest
        {
            Tree = tree ?? new AnalysisTreeDto { N = [new() { P = -1, U = "e2e4" }, new() { P = 0, U = "e7e5" }] },
            ParticipantId = A, ParticipantSecret = Sec(A), Name = "Anna",
        }, userId, default);
        Assert.Equal(AnalysisRoomService.CreateResult.Ok, result);
        return (row!.Token, key!);
    }

    private Task<(AnalysisRoomService.OpResult Result, AnalysisRoomOpEvent? Event)> Op(string token, string? key, AnalysisRoomOpRequest req,
        string pid = A, string? secret = null, int? userId = null)
    {
        req.ParticipantId = pid;
        return Service().ApplyAsync(token, req, userId, key, default, secret ?? Sec(pid));
    }

    private static List<string> Drain(AnalysisRoomHub.Subscriber sub)
    {
        var frames = new List<string>();
        while (sub.Frames.TryRead(out var f)) frames.Add(f);
        return frames;
    }

    private async Task<AnalysisRoomService.JoinResult> JoinAsync(string token, string pid, string name)
    {
        var (claim, proof) = await Service().ClaimAsync(token, pid, Sec(pid), default);
        Assert.Equal(AnalysisRoomService.OpResult.Ok, claim);
        var join = await Service().JoinAsync(token, pid, name, false, null, default, proof);
        Assert.Equal(AnalysisRoomService.JoinStatus.Ok, join.Status);
        return join;
    }

    private static SharedEngineLinesDto Lines(int depth, string best = "g1f3", params string[] path) => new()
    {
        Path = [.. path], Depth = depth,
        Lines = [new SharedEngineLineDto { Cp = 31, Pv = [best, "b8c6"] }, new SharedEngineLineDto { Mate = -3, Pv = ["f1c4"] }],
    };

    // ── Teilnehmer-Token ────────────────────────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task ParticipantToken_GuestWithEditLinkCannotActAsAnotherGuest()
    {
        var (token, key) = await CreateAsync();
        // Anna hat ihre Kennung beim Anlegen mit ihrem Token verbunden: Ben kennt Kennung + Bearbeitungslink, nicht das Token.
        var c = await Op(token, key, new AnalysisRoomOpRequest { Op = "comment", Path = [], Text = "Annas Plan" });
        Assert.Equal(AnalysisRoomService.OpResult.Ok, c.Result);
        Assert.Equal(AnalysisRoomService.OpResult.ParticipantMismatch, (await Op(token, key,
            new AnalysisRoomOpRequest { Op = "editComment", CommentId = c.Event!.Comment!.Id, Text = "gefälscht" }, A, Sec(B))).Result);
        Assert.Equal(AnalysisRoomService.OpResult.ParticipantMismatch, (await Service().ApplyAsync(token,
            new AnalysisRoomOpRequest { Op = "addMove", Path = [], Uci = "d2d4", ParticipantId = A }, null, key, default)).Result);
        // Ben unter seiner eigenen Kennung: erste Benutzung verbindet sie mit seinem Token.
        Assert.Equal(AnalysisRoomService.OpResult.Ok, (await Op(token, key, new AnalysisRoomOpRequest { Op = "addMove", Path = [], Uci = "d2d4" }, B)).Result);
        Assert.Equal(AnalysisRoomService.OpResult.ParticipantMismatch,
            (await Op(token, key, new AnalysisRoomOpRequest { Op = "addMove", Path = [], Uci = "c2c4" }, B, Sec(C))).Result);
        // Das Token steht nie im Stand, den andere sehen.
        var row = (await Service().GetAsync(token, default))!;
        var json = System.Text.Json.JsonSerializer.Serialize(AnalysisRoomService.ToDto(row, true, false));
        Assert.DoesNotContain(Sec(A), json);
        Assert.DoesNotContain(AnalysisRoomService.Hash(Sec(A)), json);
        Assert.DoesNotContain(Sec(A), row.NotesJson!);
    }

    [Fact]
    public async Task ParticipantToken_StreamNeedsProofForClaimedId_CursorNeedsToken()
    {
        var (token, _) = await CreateAsync();
        var s = Service();
        // Ohne Nachweis (oder mit falschem) kein Beitritt unter Annas Kennung — sonst stünde Ben unter ihrem Namen in der Liste.
        Assert.Equal(AnalysisRoomService.JoinStatus.Forbidden, (await s.JoinAsync(token, A, "Ben", false, null, default)).Status);
        Assert.Equal(AnalysisRoomService.JoinStatus.Forbidden, (await s.JoinAsync(token, A, "Ben", false, null, default, "falsch")).Status);
        Assert.Equal(AnalysisRoomService.OpResult.ParticipantMismatch, (await s.ClaimAsync(token, A, Sec(B), default)).Result);
        Assert.Equal(AnalysisRoomService.OpResult.BadRequest, (await s.ClaimAsync(token, A, "kurz", default)).Result);
        var a = await JoinAsync(token, A, "Anna");
        Assert.False(s.SetCursor(token, new AnalysisRoomOpRequest { Op = "cursor", ParticipantId = A, Path = ["e2e4"] }, Sec(B)));
        Assert.False(s.SetCursor(token, new AnalysisRoomOpRequest { Op = "cursor", ParticipantId = A, Path = ["e2e4"] }));
        Assert.True(s.SetCursor(token, new AnalysisRoomOpRequest { Op = "cursor", ParticipantId = A, Path = ["e2e4"] }, Sec(A)));
        AnalysisRoomService.Leave(a, A);
    }

    [Fact]
    public async Task Cursor_PrivateFlag_InCursorFrameAndPresence_UnchangedWithoutFlag()
    {
        var (token, _) = await CreateAsync();
        var s = Service();
        var a = await JoinAsync(token, A, "Anna");
        Drain(a.Subscriber!);
        Assert.True(s.SetCursor(token, new AnalysisRoomOpRequest { Op = "cursor", ParticipantId = A, Path = [], Private = true }, Sec(A)));
        var frames = Drain(a.Subscriber!);
        Assert.Contains(frames, f => f.Contains("event: cursor") && f.Contains("\"private\":true"));
        // Ohne Angabe bleibt der Schalter, wie er ist; nur die Stelle ändert sich.
        Assert.True(s.SetCursor(token, new AnalysisRoomOpRequest { Op = "cursor", ParticipantId = A, Path = ["e2e4"] }, Sec(A)));
        Assert.Contains(Drain(a.Subscriber!), f => f.Contains("event: cursor") && f.Contains("\"private\":true"));
        // Wer später kommt, sieht es in der Anwesenheit.
        var b = await JoinAsync(token, B, "Ben");
        Assert.Contains(Drain(b.Subscriber!), f => f.Contains("event: presence") && f.Contains("\"private\":true"));
        Assert.True(s.SetCursor(token, new AnalysisRoomOpRequest { Op = "cursor", ParticipantId = A, Path = ["e2e4"], Private = false }, Sec(A)));
        Assert.Contains(Drain(a.Subscriber!), f => f.Contains("event: cursor") && f.Contains("\"private\":false"));
        AnalysisRoomService.Leave(a, A);
        AnalysisRoomService.Leave(b, B);
    }

    // ── Engine-Stufen ───────────────────────────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task EngineLevel_OnlyLeaderOrOwner_InEveryEventSnapshotAndDto()
    {
        var (token, key) = await CreateAsync(OwnerId);
        Assert.Equal("free", AnalysisRoomService.ToDto((await Service().GetAsync(token, default))!, true, false).Engine);
        Assert.Equal(AnalysisRoomService.OpResult.NotLeader, (await Op(token, key, new AnalysisRoomOpRequest { Op = "engine", Engine = "off" }, B)).Result);
        Assert.Equal(AnalysisRoomService.OpResult.BadRequest, (await Op(token, key, new AnalysisRoomOpRequest { Op = "engine", Engine = "kaputt" })).Result);
        var off = await Op(token, key, new AnalysisRoomOpRequest { Op = "engine", Engine = "off" });
        Assert.Equal(AnalysisRoomService.OpResult.Ok, off.Result);
        Assert.Equal("off", off.Event!.Engine);
        // Jedes spätere Ereignis trägt die Stufe mit (Browser laufen nie auseinander), auch Vollstand und GET.
        Assert.Equal("off", (await Op(token, key, new AnalysisRoomOpRequest { Op = "addMove", Path = ["e2e4", "e7e5"], Uci = "g1f3" })).Event!.Engine);
        var row = (await Service().GetAsync(token, default))!;
        Assert.Equal("off", row.EngineMode);
        Assert.Equal("off", AnalysisRoomService.ToDto(row, false, false).Engine);
        Assert.Contains("\"engine\":\"off\"", AnalysisRoomHub.Frame("snapshot", AnalysisRoomService.SnapshotData(row), row.Version));
        // Das Besitzer-Konto darf auch ohne Leitung umstellen.
        Assert.Equal("eval", (await Op(token, key, new AnalysisRoomOpRequest { Op = "engine", Engine = "eval" }, C, userId: OwnerId)).Event!.Engine);
    }

    [Fact]
    public async Task EngineLock_TakingTheBoardOnlyWhenLeaderAwayOrOwner()
    {
        var (token, key) = await CreateAsync();
        Assert.Equal(AnalysisRoomService.OpResult.Ok, (await Op(token, key, new AnalysisRoomOpRequest { Op = "engine", Engine = "off" })).Result);
        var a = await JoinAsync(token, A, "Anna");
        // Anna (Leiterin) ist da: Ben holt sich die Engine nicht über „Brett übernehmen“.
        Assert.Equal(AnalysisRoomService.OpResult.NotLeader, (await Op(token, key, new AnalysisRoomOpRequest { Op = "lead" }, B)).Result);
        AnalysisRoomService.Leave(a, A);
        // Anna ist weg: sonst bliebe der Raum ohne Leitung.
        var lead = await Op(token, key, new AnalysisRoomOpRequest { Op = "lead" }, B);
        Assert.Equal(AnalysisRoomService.OpResult.Ok, lead.Result);
        Assert.Equal(B, lead.Event!.Leader);
        // Ohne Sperre übernimmt jeder wie bisher.
        Assert.Equal(AnalysisRoomService.OpResult.Ok, (await Op(token, key, new AnalysisRoomOpRequest { Op = "engine", Engine = "free" }, B)).Result);
        var b = await JoinAsync(token, B, "Ben");
        Assert.Equal(AnalysisRoomService.OpResult.Ok, (await Op(token, key, new AnalysisRoomOpRequest { Op = "lead" }, C)).Result);
        AnalysisRoomService.Leave(b, B);
    }

    // ── Geteilte Engine-Linien ──────────────────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task SharedLines_OnlyPresentLeader_Throttled_LateJoinerGetsThem_NotInDatabase()
    {
        var (token, key) = await CreateAsync();
        var s = Service();
        // Raum nicht im Speicher (niemand da) bzw. Leiter nicht da: nichts zu teilen.
        Assert.Equal(AnalysisRoomService.OpResult.NotFound,
            s.PublishLines(token, new AnalysisRoomOpRequest { Op = "lines", ParticipantId = A, Lines = Lines(10) }, Sec(A)));
        var b = await JoinAsync(token, B, "Ben");
        Assert.Equal(AnalysisRoomService.OpResult.ParticipantMismatch,
            s.PublishLines(token, new AnalysisRoomOpRequest { Op = "lines", ParticipantId = A, Lines = Lines(10) }, Sec(A)));
        var a = await JoinAsync(token, A, "Anna");
        Drain(b.Subscriber!);
        Assert.Equal(AnalysisRoomService.OpResult.NotLeader,
            s.PublishLines(token, new AnalysisRoomOpRequest { Op = "lines", ParticipantId = B, Lines = Lines(10) }, Sec(B)));
        Assert.Equal(AnalysisRoomService.OpResult.ParticipantMismatch,
            s.PublishLines(token, new AnalysisRoomOpRequest { Op = "lines", ParticipantId = A, Lines = Lines(10) }, Sec(B)));

        Assert.Equal(AnalysisRoomService.OpResult.Ok,
            s.PublishLines(token, new AnalysisRoomOpRequest { Op = "lines", ParticipantId = A, Lines = Lines(12, "g1f3", "e2e4", "e7e5") }, Sec(A)));
        var frame = Assert.Single(Drain(b.Subscriber!));
        Assert.StartsWith("event: lines", frame);          // ohne Id: keine Version, nicht im Ring
        Assert.Contains("\"name\":\"Anna\"", frame);
        Assert.Contains("\"path\":[\"e2e4\",\"e7e5\"]", frame);
        Assert.Contains("\"mate\":-3", frame);
        // Gedrosselt: dasselbe in weniger als einer Sekunde wird verworfen.
        _now = _now.AddMilliseconds(300);
        Assert.Equal(AnalysisRoomService.OpResult.Throttled,
            s.PublishLines(token, new AnalysisRoomOpRequest { Op = "lines", ParticipantId = A, Lines = Lines(13) }, Sec(A)));
        Assert.Empty(Drain(b.Subscriber!));
        _now = _now.AddSeconds(1);
        Assert.Equal(AnalysisRoomService.OpResult.Ok,
            s.PublishLines(token, new AnalysisRoomOpRequest { Op = "lines", ParticipantId = A, Lines = Lines(14, "f1c4", "e2e4", "e7e5") }, Sec(A)));
        Drain(b.Subscriber!);

        // Wer neu kommt, sieht die zuletzt geteilten Linien gleich nach dem Vollstand.
        var c = await JoinAsync(token, C, "Cleo");
        var first = Drain(c.Subscriber!);
        var snap = first.FindIndex(f => f.Contains("event: snapshot"));
        var lines = first.FindIndex(f => f.StartsWith("event: lines", StringComparison.Ordinal) && f.Contains("f1c4"));
        Assert.True(snap >= 0 && lines > snap);
        // Nie in der Datenbank.
        var row = await _db.AnalysisRooms.AsNoTracking().FirstAsync(r => r.Token == token);
        Assert.DoesNotContain("f1c4", row.NotesJson ?? "");
        Assert.DoesNotContain("f1c4", row.TreeJson);
        Assert.Equal(0, row.Version);

        // Anna hört auf: alle nehmen die Karte weg.
        Assert.Equal(AnalysisRoomService.OpResult.Ok, s.PublishLines(token, new AnalysisRoomOpRequest { Op = "lines", ParticipantId = A }, Sec(A)));
        Assert.Contains(Drain(b.Subscriber!), f => f.StartsWith("event: lines", StringComparison.Ordinal) && f.Contains("\"stopped\":true"));
        Assert.Null(AnalysisRoomHub.CurrentLinesFrame(a.Handle!.Room));
        AnalysisRoomService.Leave(c, C);
        AnalysisRoomService.Leave(b, B);
        AnalysisRoomService.Leave(a, A);
    }

    [Fact]
    public async Task SharedLines_EndWithNewEngineLevel_LeaderChange_AndLeaderLeaving()
    {
        var (token, key) = await CreateAsync();
        var s = Service();
        var a = await JoinAsync(token, A, "Anna");
        var b = await JoinAsync(token, B, "Ben");
        void Share() => Assert.Equal(AnalysisRoomService.OpResult.Ok,
            s.PublishLines(token, new AnalysisRoomOpRequest { Op = "lines", ParticipantId = A, Lines = Lines(8) }, Sec(A)));
        bool Stopped() => Drain(b.Subscriber!).Any(f => f.StartsWith("event: lines", StringComparison.Ordinal) && f.Contains("\"stopped\":true"));

        Share();
        Assert.Equal(AnalysisRoomService.OpResult.Ok, (await Op(token, key, new AnalysisRoomOpRequest { Op = "engine", Engine = "off" })).Result);
        Assert.True(Stopped());
        // Unter Sperre teilen geht: das ist die ausdrückliche Freigabe durch die Leiterin.
        _now = _now.AddSeconds(2);
        Share();
        Assert.False(Stopped());
        AnalysisRoomService.Leave(a, A);
        Assert.True(Stopped());

        a = await JoinAsync(token, A, "Anna");
        _now = _now.AddSeconds(2);
        Share();
        Assert.Equal(AnalysisRoomService.OpResult.Ok, (await Op(token, key, new AnalysisRoomOpRequest { Op = "engine", Engine = "free" })).Result);
        _now = _now.AddSeconds(2);
        Share();
        Drain(b.Subscriber!);
        Assert.Equal(AnalysisRoomService.OpResult.Ok, (await Op(token, key, new AnalysisRoomOpRequest { Op = "lead" }, B)).Result);
        Assert.True(Stopped());
        AnalysisRoomService.Leave(b, B);
        AnalysisRoomService.Leave(a, A);
    }

    [Fact]
    public void SharedLines_Validation()
    {
        Assert.NotNull(AnalysisRoomService.CleanLines(Lines(20)));
        Assert.Null(AnalysisRoomService.CleanLines(new SharedEngineLinesDto { Depth = 5, Lines = [] }));
        Assert.Null(AnalysisRoomService.CleanLines(new SharedEngineLinesDto
            { Depth = 5, Lines = [new SharedEngineLineDto { Cp = 1, Mate = 2, Pv = ["e2e4"] }] }));
        Assert.Null(AnalysisRoomService.CleanLines(new SharedEngineLinesDto
            { Depth = 5, Lines = [new SharedEngineLineDto { Cp = 1, Pv = ["<script>"] }] }));
        Assert.Null(AnalysisRoomService.CleanLines(new SharedEngineLinesDto
            { Depth = 5, Lines = [.. Enumerable.Range(0, 6).Select(_ => new SharedEngineLineDto { Cp = 1, Pv = ["e2e4"] })] }));
        var cut = AnalysisRoomService.CleanLines(new SharedEngineLinesDto
            { Depth = 5, Lines = [new SharedEngineLineDto { Cp = 1, Pv = [.. Enumerable.Repeat("e2e4", 60)] }] });
        Assert.Equal(AnalysisRoomService.MaxSharedPv, cut!.Value.Lines[0].Pv.Count);
    }

    // ── Plätze: nur wer mitarbeitet, steht dauerhaft im Raum ────────────────────────────────────────────────────────

    private static string Pid(int i) => $"pidViewer{i:D4}";

    private async Task<RoomNotes> StoredNotesAsync(string token) =>
        RoomNotes.Parse((await _db.AnalysisRooms.AsNoTracking().SingleAsync(r => r.Token == token)).NotesJson);

    [Fact]
    public async Task Zuschauer_belegenKeinenGespeichertenPlatz_behaltenKennungUndFarbeImOffenenRaum()
    {
        var (token, key) = await CreateAsync();
        var a = await JoinAsync(token, A, "Anna");
        var before = (await _db.AnalysisRooms.AsNoTracking().SingleAsync(r => r.Token == token)).NotesJson;
        var b = await JoinAsync(token, B, "Ben");
        Assert.Equal(before, (await _db.AnalysisRooms.AsNoTracking().SingleAsync(r => r.Token == token)).NotesJson);
        Assert.Equal(1, AnalysisRoomHub.Participants(b.Handle!.Room).Single(p => p.Id == B).Color);

        // Solange der Raum offen ist, gehört die Kennung ihrem Token.
        Assert.Equal(AnalysisRoomService.OpResult.ParticipantMismatch, (await Service().ClaimAsync(token, B, Sec(C), default)).Result);
        Assert.Equal(AnalysisRoomService.JoinStatus.Forbidden, (await Service().JoinAsync(token, B, "X", false, null, default)).Status);
        Assert.True(Service().SetCursor(token, new AnalysisRoomOpRequest { Op = "cursor", ParticipantId = B, Path = [] }, Sec(B)));

        // Auch wenn zwischendurch niemand im Raum war, kommt er unter Kennung und Farbe zurück — und kein anderer.
        AnalysisRoomService.Leave(a, A);
        AnalysisRoomService.Leave(b, B);
        Assert.Equal(0, _hub.RoomCount);
        Assert.Equal(AnalysisRoomService.JoinStatus.Forbidden, (await Service().JoinAsync(token, B, "X", false, null, default)).Status);
        a = await JoinAsync(token, A, "Anna");
        b = await JoinAsync(token, B, "Ben");
        Assert.Equal(1, AnalysisRoomHub.Participants(b.Handle!.Room).Single(p => p.Id == B).Color);

        // Bekommt er den Schlüssel und trägt bei, wird er eingetragen — unter der Farbe, die alle schon kennen.
        Assert.Equal(AnalysisRoomService.OpResult.Ok, (await Service().ApplyAsync(token,
            new AnalysisRoomOpRequest { Op = "comment", Path = [], Text = "gut", ParticipantId = B }, null, key, default, Sec(B))).Result);
        var notes = await StoredNotesAsync(token);
        Assert.Equal(1, notes.Colors[B]);
        Assert.True(notes.Secrets.ContainsKey(B));
        AnalysisRoomService.Leave(a, A);
        AnalysisRoomService.Leave(b, B);
    }

    [Fact]
    public async Task VieleZuschauer_BesitzerUndSchluesselinhaberKommenImmerHinein()
    {
        var (token, key) = await CreateAsync();
        for (var i = 0; i < RoomNotes.MaxColors + 5; i++)
            Assert.Equal(AnalysisRoomService.OpResult.Ok, (await Service().ClaimAsync(token, Pid(i), Sec(Pid(i)), default)).Result);
        Assert.Equal(1, (await StoredNotesAsync(token)).Secrets.Count);
        Assert.Equal(AnalysisRoomService.OpResult.Ok, (await Service().ClaimAsync(token, B, Sec(B), default, key: key)).Result);
        Assert.True((await StoredNotesAsync(token)).Secrets.ContainsKey(B));
    }

    [Fact]
    public async Task VolleTeilnehmerliste_KennungenOhneBeitragMachenPlatz()
    {
        var (token, key) = await CreateAsync();
        var row = await _db.AnalysisRooms.SingleAsync(r => r.Token == token);
        var notes = RoomNotes.Parse(row.NotesJson);
        for (var i = 0; notes.Secrets.Count < RoomNotes.MaxColors; i++)
        {
            notes.Claim(Pid(i), Sec(Pid(i)));
            notes.ColorOf(Pid(i));
        }
        notes.Comments.Add(new RoomComment { Id = "c1", Path = "", Text = "x", By = Pid(0), Name = "P", At = _now });
        row.NotesJson = notes.Serialize();
        await _db.SaveChangesAsync();

        Assert.Equal(AnalysisRoomService.OpResult.Ok, (await Service().ApplyAsync(token,
            new AnalysisRoomOpRequest { Op = "comment", Path = [], Text = "gut", ParticipantId = B }, null, key, default, Sec(B))).Result);
        Assert.Equal(AnalysisRoomService.OpResult.Ok, (await Service().ClaimAsync(token, C, Sec(C), default, key: key)).Result);
        var after = await StoredNotesAsync(token);
        Assert.True(after.Secrets.ContainsKey(B) && after.Secrets.ContainsKey(C) && after.Secrets.ContainsKey(A) && after.Secrets.ContainsKey(Pid(0)));
        Assert.True(after.Secrets.Count <= RoomNotes.MaxColors);
    }

    [Fact]
    public async Task VollerRaum_nurZuschauerWerdenAbgewiesen()
    {
        var (token, key) = await CreateAsync();
        var joined = new List<(string Pid, AnalysisRoomService.JoinResult Join)>();
        for (var i = 0; i < AnalysisRoomHub.MaxConnectionsPerRoom; i++) joined.Add((Pid(i), await JoinAsync(token, Pid(i), "Z")));
        var s = Service();
        var (_, viewer) = await s.ClaimAsync(token, C, Sec(C), default);
        Assert.Equal(AnalysisRoomService.JoinStatus.Full, (await s.JoinAsync(token, C, "Cleo", false, null, default, viewer)).Status);
        // Den Zusatz für Leute mit Bearbeitungsrecht gibt nur der Server aus.
        Assert.Equal(AnalysisRoomService.JoinStatus.Full, (await s.JoinAsync(token, C, "Cleo", false, null, default, viewer + viewer)).Status);
        var (_, editor) = await s.ClaimAsync(token, B, Sec(B), default, key: key);
        var join = await s.JoinAsync(token, B, "Ben", false, null, default, editor);
        Assert.Equal(AnalysisRoomService.JoinStatus.Ok, join.Status);
        AnalysisRoomService.Leave(join, B);
        foreach (var (pid, j) in joined) AnalysisRoomService.Leave(j, pid);
    }

    // ── Controller ──────────────────────────────────────────────────────────────────────────────────────────────────

    private AnalysisRoomsController Controller(string? key, string? secret, int? userId = null)
    {
        var ctx = new DefaultHttpContext();
        if (key is not null) ctx.Request.Headers[AnalysisRoomsController.KeyHeader] = key;
        if (secret is not null) ctx.Request.Headers[AnalysisRoomsController.ParticipantHeader] = secret;
        if (userId is { } id) ctx.User = new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.NameIdentifier, id.ToString())], "test"));
        return new AnalysisRoomsController(Service()) { ControllerContext = new ControllerContext { HttpContext = ctx } };
    }

    [Fact]
    public async Task Controller_JoinLinesAndMismatchCodes()
    {
        var (token, key) = await CreateAsync();
        var joined = Assert.IsType<OkObjectResult>(await Controller(null, Sec(B)).Op(token, new AnalysisRoomOpRequest { Op = "join", ParticipantId = B }));
        Assert.Contains("proof", System.Text.Json.JsonSerializer.Serialize(joined.Value));
        var mismatch = Assert.IsType<ObjectResult>(await Controller(key, Sec(B)).Op(token,
            new AnalysisRoomOpRequest { Op = "addMove", Path = [], Uci = "d2d4", ParticipantId = A }));
        Assert.Equal(403, mismatch.StatusCode);
        Assert.Contains("room_participant_mismatch", mismatch.Value!.ToString());
        Assert.Equal(403, Assert.IsType<ObjectResult>(await Controller(null, Sec(C)).Op(token,
            new AnalysisRoomOpRequest { Op = "join", ParticipantId = B })).StatusCode);

        var a = await JoinAsync(token, A, "Anna");
        var b = await JoinAsync(token, B, "Ben");
        Assert.IsType<NoContentResult>(await Controller(key, Sec(A)).Op(token,
            new AnalysisRoomOpRequest { Op = "lines", ParticipantId = A, Lines = Lines(9) }));
        var throttled = Assert.IsType<ObjectResult>(await Controller(key, Sec(A)).Op(token,
            new AnalysisRoomOpRequest { Op = "lines", ParticipantId = A, Lines = Lines(10) }));
        Assert.Equal(429, throttled.StatusCode);
        Assert.IsType<ConflictObjectResult>(await Controller(key, Sec(B)).Op(token,
            new AnalysisRoomOpRequest { Op = "lines", ParticipantId = B, Lines = Lines(10) }));
        AnalysisRoomService.Leave(b, B);
        AnalysisRoomService.Leave(a, A);
    }

    // ── Kommentar der Ausgangsstellung ─────────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task RootComment_FromBoardBecomesRoomComment_AndHistoryKeepsIt()
    {
        var (token, _) = await CreateAsync(tree: new AnalysisTreeDto { C = "[%csl Gd4] Zentrum!", N = [new() { P = -1, U = "e2e4" }] });
        var notes = AnalysisRoomService.ToDto((await Service().GetAsync(token, default))!, true, false).Notes!;
        var c = Assert.Single(notes.Comments);
        Assert.Empty(c.Path);
        Assert.Equal("[%csl Gd4] Zentrum!", c.Text);

        var checkedTree = AnalysisHistoryService.CheckTree(RoomChess.StartFen,
            new AnalysisTreeDto { C = "  Anna: Plan [%cal Ge2e4]  ", N = [new() { P = -1, U = "e2e4" }] }, 0);
        Assert.Equal("Anna: Plan [%cal Ge2e4]", checkedTree.Tree.C);
        Assert.Equal(AnalysisHistoryService.MaxCommentLength, AnalysisHistoryService.CheckTree(RoomChess.StartFen,
            new AnalysisTreeDto { C = new string('x', 900) }, -1).Tree.C!.Length);
        Assert.Null(AnalysisHistoryService.CheckTree(RoomChess.StartFen, new AnalysisTreeDto { C = "   " }, -1).Tree.C);
    }
}
