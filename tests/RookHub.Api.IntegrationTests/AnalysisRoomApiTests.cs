using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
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
        var head = await ReadUntilAsync(reader, s => s.Contains("event: presence"));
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
        Assert.Equal(1, room["notes"]!["colors"]![B]!.GetValue<int>());
        await using var db = fixture.Schema.NewContext();
        Assert.Contains("Zentrum!", (await db.AnalysisRooms.SingleAsync(r => r.Token == token)).NotesJson);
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
