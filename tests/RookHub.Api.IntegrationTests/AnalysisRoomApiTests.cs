using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using RookHub.Api.Services;
using RookHub.Api.Services.Engines.AnalysisRooms;
using Xunit;

namespace RookHub.Api.IntegrationTests;

/// <summary>
/// „Gemeinsam analysieren“ (1.079.0) durch die ECHTE Pipeline gegen MariaDB: Gast legt an, Zuschauer ohne Schlüssel darf nicht
/// ziehen, illegale Züge 422, Versionen fortlaufend, der Strom liefert Vollstand und danach den Zug des anderen, beim
/// Wiederverbinden mit Last-Event-ID nur die fehlenden Züge; der Aufräumlauf entfernt abgelaufene Räume per SQL.
/// </summary>
[Collection(ApiFactoryCollection.Name)]
public class AnalysisRoomApiTests(AnalysisRoomFixture fixture) : IAsyncLifetime, IClassFixture<AnalysisRoomFixture>
{
    public Task InitializeAsync() => fixture.ResetAsync();
    public Task DisposeAsync() => Task.CompletedTask;

    private const string A = "itAnnaAAAA01";
    private const string B = "itBenBBBBB02";
    private static string Sec(string pid) => pid + "-geheim-0000";

    private async Task<(string Token, string Key)> CreateAsync(HttpClient c)
    {
        var res = await c.PostAsJsonAsync("/api/analysis-rooms", new { participantId = A, name = "Anna",
            tree = new { n = new object[] { new { p = -1, u = "e2e4" } } }, current = new[] { "e2e4" } });
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var room = (await res.Content.ReadFromJsonAsync<JsonObject>())!;
        return (room["token"]!.GetValue<string>(), room["editKey"]!.GetValue<string>());
    }

    private static async Task<HttpResponseMessage> OpAsync(HttpClient c, string token, string? key, object body)
    {
        var req = new HttpRequestMessage(HttpMethod.Post, $"/api/analysis-rooms/{token}/ops") { Content = JsonContent.Create(body) };
        if (key is not null) req.Headers.Add("X-Analysis-Room-Key", key);
        // Phase 3: geheimes Teilnehmer-Token je Kennung (hier aus der Kennung abgeleitet).
        var pid = System.Text.Json.JsonSerializer.SerializeToNode(body)?["participantId"]?.GetValue<string>();
        if (pid is not null) req.Headers.Add("X-Analysis-Room-Participant", Sec(pid));
        return await c.SendAsync(req);
    }

    /// <summary>Ereignisse aus dem Strom lesen, bis <paramref name="until"/> passt (höchstens 10 s).</summary>
    private static async Task<string> ReadUntilAsync(StreamReader reader, Func<string, bool> until)
    {
        var sb = new StringBuilder();
        using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        while (!until(sb.ToString()))
        {
            var line = await reader.ReadLineAsync(cts.Token);
            if (line is null) break;
            sb.Append(line).Append('\n');
        }
        return sb.ToString();
    }

    [MySqlFact]
    public async Task GuestCreates_ViewerCannotMove_StreamDeliversSnapshotThenMove_ReconnectReplaysOnlyMissing()
    {
        var anna = fixture.Factory.CreateClient();
        var ben = fixture.Factory.CreateClient();
        var (token, key) = await CreateAsync(anna);

        // Ben ohne Schlüssel liest (canEdit=false) und darf nicht ziehen
        var view = (await ben.GetFromJsonAsync<JsonObject>($"/api/analysis-rooms/{token}"))!;
        Assert.False(view["canEdit"]!.GetValue<bool>());
        Assert.Equal(HttpStatusCode.Forbidden, (await OpAsync(ben, token, null, new { op = "addMove", path = new[] { "e2e4" }, uci = "e7e5", participantId = B })).StatusCode);

        // Ben hört zu
        var streamReq = new HttpRequestMessage(HttpMethod.Get, $"/api/analysis-rooms/{token}/stream?pid={B}&name=Ben");
        using var stream = await ben.SendAsync(streamReq, HttpCompletionOption.ResponseHeadersRead);
        Assert.Equal("text/event-stream", stream.Content.Headers.ContentType?.MediaType);
        using var reader = new StreamReader(await stream.Content.ReadAsStreamAsync());
        var head = await ReadUntilAsync(reader, s => s.Contains("event: presence"));
        Assert.Contains("event: snapshot", head);

        // Anna zieht (mit Schlüssel), illegal → 422, legal → Ben sieht den Zug
        Assert.Equal((HttpStatusCode)422, (await OpAsync(anna, token, key, new { op = "addMove", path = new[] { "e2e4" }, uci = "e7e4", participantId = A })).StatusCode);
        var ok = await OpAsync(anna, token, key, new { op = "addMove", path = new[] { "e2e4" }, uci = "e7e5", participantId = A, clientOpId = "x1" });
        Assert.Equal(HttpStatusCode.OK, ok.StatusCode);
        Assert.Equal(1, (await ok.Content.ReadFromJsonAsync<JsonObject>())!["v"]!.GetValue<int>());
        var move = await ReadUntilAsync(reader, s => s.Contains("e7e5"));
        Assert.Contains("id: 1\nevent: op", move);

        // Zwei weitere Züge, dann verbindet ein zweiter Strom mit Last-Event-ID 1: nur 2 und 3, kein Vollstand
        await OpAsync(anna, token, key, new { op = "addMove", path = new[] { "e2e4", "e7e5" }, uci = "g1f3", participantId = A });
        await OpAsync(anna, token, key, new { op = "addMove", path = new[] { "e2e4", "e7e5", "g1f3" }, uci = "b8c6", participantId = A });
        var again = new HttpRequestMessage(HttpMethod.Get, $"/api/analysis-rooms/{token}/stream?pid={B}&name=Ben");
        again.Headers.Add("Last-Event-ID", "1");
        using var stream2 = await ben.SendAsync(again, HttpCompletionOption.ResponseHeadersRead);
        using var reader2 = new StreamReader(await stream2.Content.ReadAsStreamAsync());
        var replay = await ReadUntilAsync(reader2, s => s.Contains("b8c6"));
        Assert.DoesNotContain("event: snapshot", replay);
        Assert.Contains("id: 2\nevent: op", replay);
        Assert.Contains("id: 3\nevent: op", replay);

        await using var db = fixture.Schema.NewContext();
        var row = await db.AnalysisRooms.SingleAsync(r => r.Token == token);
        Assert.Equal(3, row.Version);
        Assert.Equal("e2e4 e7e5 g1f3 b8c6", row.PositionPath);   // Anna ist Leiterin: ihre Züge setzen die Raumstellung
    }

    [MySqlFact]
    public async Task Phase2_CommentShapesGlyph_PersistInNotesColumn_StreamCarriesThem_RightsEnforced()
    {
        var anna = fixture.Factory.CreateClient();
        var ben = fixture.Factory.CreateClient();
        var (token, key) = await CreateAsync(anna);

        var streamReq = new HttpRequestMessage(HttpMethod.Get, $"/api/analysis-rooms/{token}/stream?pid={B}&name=Ben");
        using var stream = await ben.SendAsync(streamReq, HttpCompletionOption.ResponseHeadersRead);
        using var reader = new StreamReader(await stream.Content.ReadAsStreamAsync());
        var head = await ReadUntilAsync(reader, s => s.Contains("\"color\":1"));   // presence-Daten mit Bens Farbe
        Assert.Contains("\"notes\"", head);

        var c = await OpAsync(anna, token, key, new { op = "comment", path = new[] { "e2e4" }, text = "Zentrum!", participantId = A });
        Assert.Equal(HttpStatusCode.OK, c.StatusCode);
        var commentId = (await c.Content.ReadFromJsonAsync<JsonObject>())!["comment"]!["id"]!.GetValue<string>();
        Assert.Equal(HttpStatusCode.OK, (await OpAsync(anna, token, key, new
        {
            op = "shapes", path = new[] { "e2e4" }, shapes = new object[] { new { o = "e7", d = "e5" }, new { o = "d5" } }, participantId = A,
        })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await OpAsync(anna, token, key, new { op = "glyph", path = new[] { "e2e4" }, glyph = "!", participantId = A })).StatusCode);
        var seen = await ReadUntilAsync(reader, s => s.Contains("\"glyph\":\"!\""));
        Assert.Contains("Zentrum!", seen);
        Assert.Contains("\"o\":\"e7\"", seen);

        // Ben mit Schlüssel darf Annas Kommentar nicht löschen; ohne Schlüssel nicht zeichnen; zu lang → 400
        Assert.Equal(HttpStatusCode.Forbidden, (await OpAsync(ben, token, key, new { op = "deleteComment", commentId, participantId = B })).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await OpAsync(ben, token, null, new { op = "shapes", path = Array.Empty<string>(), shapes = new object[] { new { o = "e4" } }, participantId = B })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await OpAsync(ben, token, key, new { op = "comment", path = Array.Empty<string>(), text = new string('x', 501), participantId = B })).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await OpAsync(ben, token, key, new { op = "comment", path = new[] { "d2d4" }, text = "x", participantId = B })).StatusCode);

        // Vollstand nach Neuladen trägt alles; in der Datenbank steht es in NotesJson (Migration AddAnalysisRoomNotes)
        var room = (await ben.GetFromJsonAsync<JsonObject>($"/api/analysis-rooms/{token}"))!;
        Assert.Equal("Zentrum!", room["notes"]!["comments"]![0]!["text"]!.GetValue<string>());
        Assert.Equal(2, room["notes"]!["shapes"]![0]!["shapes"]!.AsArray().Count);
        Assert.Equal("!", room["tree"]!["n"]![0]!["g"]!.GetValue<string>());
        // Ben sieht nur zu: seine Farbe steht in der Teilnehmerliste, nicht in der Datenbank.
        Assert.Contains("\"color\":1", head[head.IndexOf("event: presence", StringComparison.Ordinal)..]);
        Assert.Null(room["notes"]!["colors"]![B]);
        await using var db = fixture.Schema.NewContext();
        Assert.Contains("Zentrum!", (await db.AnalysisRooms.SingleAsync(r => r.Token == token)).NotesJson);
    }

    [MySqlFact]
    public async Task Phase3_EngineLock_SharedLines_ParticipantToken_ThroughThePipeline()
    {
        var anna = fixture.Factory.CreateClient();
        var ben = fixture.Factory.CreateClient();
        var res = await anna.PostAsJsonAsync("/api/analysis-rooms", new { participantId = A, participantSecret = Sec(A), name = "Anna",
            tree = new { c = "Start [%csl Gd4]", n = new object[] { new { p = -1, u = "e2e4" } } }, current = new[] { "e2e4" } });
        var created = (await res.Content.ReadFromJsonAsync<JsonObject>())!;
        var (token, key) = (created["token"]!.GetValue<string>(), created["editKey"]!.GetValue<string>());
        Assert.Equal("Start [%csl Gd4]", created["notes"]!["comments"]![0]!["text"]!.GetValue<string>());

        async Task<string> ProofAsync(HttpClient c, string pid)
        {
            var r = await OpAsync(c, token, null, new { op = "join", participantId = pid });
            Assert.Equal(HttpStatusCode.OK, r.StatusCode);
            return (await r.Content.ReadFromJsonAsync<JsonObject>())!["proof"]!.GetValue<string>();
        }
        async Task<HttpResponseMessage> StreamAsync(HttpClient c, string pid, string? proof) =>
            await c.SendAsync(new HttpRequestMessage(HttpMethod.Get,
                $"/api/analysis-rooms/{token}/stream?pid={pid}&name=X{(proof is null ? "" : "&proof=" + proof)}"), HttpCompletionOption.ResponseHeadersRead);

        // Ben unter Annas Kennung: ohne ihren Nachweis kein Strom, ohne ihr Token keine Operation.
        using (var fake = await StreamAsync(ben, A, null)) Assert.Equal(HttpStatusCode.Forbidden, fake.StatusCode);
        var forged = new HttpRequestMessage(HttpMethod.Post, $"/api/analysis-rooms/{token}/ops")
            { Content = JsonContent.Create(new { op = "addMove", path = new[] { "e2e4" }, uci = "e7e5", participantId = A }) };
        forged.Headers.Add("X-Analysis-Room-Key", key);
        forged.Headers.Add("X-Analysis-Room-Participant", Sec(B));
        Assert.Equal(HttpStatusCode.Forbidden, (await ben.SendAsync(forged)).StatusCode);

        using var annaStream = await StreamAsync(anna, A, await ProofAsync(anna, A));
        Assert.Equal(HttpStatusCode.OK, annaStream.StatusCode);
        using var benStream = await StreamAsync(ben, B, await ProofAsync(ben, B));
        using var reader = new StreamReader(await benStream.Content.ReadAsStreamAsync());
        Assert.Contains("\"engine\":\"free\"", await ReadUntilAsync(reader, s => s.Contains("event: presence")));

        // Sperre: nur die Leiterin; jeder bekommt sie im Ereignis, nach Neuladen steht sie im Stand (Spalte EngineMode).
        Assert.Equal(HttpStatusCode.Conflict, (await OpAsync(ben, token, key, new { op = "engine", engine = "off", participantId = B })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await OpAsync(anna, token, key, new { op = "engine", engine = "off", participantId = A })).StatusCode);
        Assert.Contains("\"engine\":\"off\"", await ReadUntilAsync(reader, s => s.Contains("\"engine\":\"off\"")));
        Assert.Equal("off", (await ben.GetFromJsonAsync<JsonObject>($"/api/analysis-rooms/{token}"))!["engine"]!.GetValue<string>());
        Assert.Equal(HttpStatusCode.Conflict, (await OpAsync(ben, token, key, new { op = "lead", participantId = B })).StatusCode);

        // Anna teilt ihre Engine: Ben sieht die Linien im Strom; zu schnell nachgeschoben → 429; nichts davon in der Datenbank.
        var lines = new { path = new[] { "e2e4" }, depth = 18, lines = new object[] { new { cp = -25, pv = new[] { "c7c5", "g1f3" } } } };
        Assert.Equal(HttpStatusCode.NoContent, (await OpAsync(anna, token, key, new { op = "lines", participantId = A, lines })).StatusCode);
        // Die Drossel misst echte Zeit (900 ms); auf einem ausgelasteten Rechner braucht die zweite Anfrage länger. Darum gilt die erste als eben erst gekommen.
        var room = fixture.Factory.Services.GetRequiredService<AnalysisRoomHub>().Find(token)!;
        lock (room.Secrets) room.LinesAt = DateTime.UtcNow.AddMinutes(5);
        Assert.Equal(HttpStatusCode.TooManyRequests, (await OpAsync(anna, token, key, new { op = "lines", participantId = A, lines })).StatusCode);
        var seen = await ReadUntilAsync(reader, s => s.Contains("c7c5"));
        Assert.Contains("event: lines", seen);
        Assert.Contains("\"depth\":18", seen);
        Assert.Equal(HttpStatusCode.Conflict, (await OpAsync(ben, token, key, new { op = "lines", participantId = B, lines })).StatusCode);

        await using var db = fixture.Schema.NewContext();
        var row = await db.AnalysisRooms.SingleAsync(r => r.Token == token);
        Assert.Equal("off", row.EngineMode);
        Assert.DoesNotContain("c7c5", row.NotesJson);
        Assert.DoesNotContain(Sec(A), row.NotesJson);
    }

    [MySqlFact]
    public async Task Prune_RemovesInactiveRooms_KeepsActive()
    {
        var c = fixture.Factory.CreateClient();
        var (old, _) = await CreateAsync(c);
        var (fresh, _) = await CreateAsync(c);
        await using (var db = fixture.Schema.NewContext())
            await db.AnalysisRooms.Where(r => r.Token == old).ExecuteUpdateAsync(u => u.SetProperty(r => r.LastActivityAt, DateTime.UtcNow.AddDays(-8)));
        Assert.Equal(HttpStatusCode.NotFound, (await c.GetAsync($"/api/analysis-rooms/{old}")).StatusCode);
        await using (var db = fixture.Schema.NewContext())
        {
            Assert.Equal(1, await AnalysisRoomService.PruneAsync(db, DateTime.UtcNow, new RetentionOptions()));
            Assert.Equal([fresh], await db.AnalysisRooms.Select(r => r.Token).ToListAsync());
        }
    }
}

public sealed class AnalysisRoomFixture() : MariaDbClassFixture("aroom", withApp: true)
{
    protected override ApiFactory CreateFactory(string connectionString) =>
        new(connectionString, new Dictionary<string, string?> { [RateLimitScale.ConfigKey] = "10" });
}
