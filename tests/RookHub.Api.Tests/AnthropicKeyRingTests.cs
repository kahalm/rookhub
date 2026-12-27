using System.Collections.Concurrent;
using System.Net;
using System.Text;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using RookHub.Api.Services;
using RookHub.Api.Services.Scoresheet;
using Xunit;

namespace RookHub.Api.Tests;

/// <summary>
/// Zweiter Anthropic-Schlüssel (1.067.0): Schlüssel 1 ohne Guthaben → derselbe Aufruf mit Schlüssel 2, und Schlüssel 1 ruht
/// eine Weile. Die Antworten kommen aus einem gefälschten HTTP-Handler (kein echter API-Aufruf); jeder Test hat eigenen
/// Handler, eigene Uhr und eigene Clients — nichts Statisches, parallel sicher.
/// </summary>
public class AnthropicKeyRingTests
{
    private const string Key1 = "test-key-eins";
    private const string Key2 = "test-key-zwei";

    private const string CreditBody =
        """{"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits."}}""";

    private const string OkMessage =
        """{"id":"msg_1","type":"message","role":"assistant","model":"claude-opus-5","content":[{"type":"text","text":"{\"hint1\":\"a\",\"hint2\":\"b\",\"hint3\":\"c\"}"}],"stop_reason":"end_turn","stop_sequence":null,"usage":{"input_tokens":3,"output_tokens":4}}""";

    /// <summary>Antwortet je Schlüssel (Kopf <c>Authorization: Bearer …</c>, so sendet ihn das SDK seit 13.0) mit einer festen Antwort und zählt die Aufrufe.</summary>
    private sealed class KeyHandler(Func<string, HttpResponseMessage> respond) : HttpMessageHandler
    {
        public ConcurrentDictionary<string, int> Calls { get; } = new();

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            var key = request.Headers.Authorization is { Scheme: "Bearer", Parameter: { } p } ? p : "";
            Calls.AddOrUpdate(key, 1, (_, n) => n + 1);
            return Task.FromResult(respond(key));
        }

        public int CallsOf(string key) => Calls.TryGetValue(key, out var n) ? n : 0;
    }

    private sealed class ManualClock : TimeProvider
    {
        public DateTimeOffset Now { get; set; } = new(2026, 11, 30, 12, 0, 0, TimeSpan.Zero);
        public override DateTimeOffset GetUtcNow() => Now;
    }

    private static HttpResponseMessage Json(HttpStatusCode status, string body) =>
        new(status) { Content = new StringContent(body, Encoding.UTF8, "application/json") };

    private static HttpResponseMessage Sse(string text)
    {
        var escaped = System.Text.Json.JsonSerializer.Serialize(text);
        var body = new StringBuilder()
            .Append("event: message_start\ndata: {\"type\":\"message_start\",\"message\":{\"id\":\"msg_1\",\"type\":\"message\",\"role\":\"assistant\",\"model\":\"claude-opus-5-5\",\"content\":[],\"stop_reason\":null,\"stop_sequence\":null,\"usage\":{\"input_tokens\":7,\"output_tokens\":1}}}\n\n")
            .Append("event: content_block_start\ndata: {\"type\":\"content_block_start\",\"index\":0,\"content_block\":{\"type\":\"text\",\"text\":\"\"}}\n\n")
            .Append($"event: content_block_delta\ndata: {{\"type\":\"content_block_delta\",\"index\":0,\"delta\":{{\"type\":\"text_delta\",\"text\":{escaped}}}}}\n\n")
            .Append("event: content_block_stop\ndata: {\"type\":\"content_block_stop\",\"index\":0}\n\n")
            .Append("event: message_delta\ndata: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"end_turn\",\"stop_sequence\":null},\"usage\":{\"output_tokens\":9}}\n\n")
            .Append("event: message_stop\ndata: {\"type\":\"message_stop\"}\n\n")
            .ToString();
        return new(HttpStatusCode.OK) { Content = new StringContent(body, Encoding.UTF8, "text/event-stream") };
    }

    private static IConfiguration Config(params (string Key, string? Value)[] settings) =>
        new ConfigurationBuilder().AddInMemoryCollection(settings.ToDictionary(s => s.Key, s => s.Value)).Build();

    private static ClaudeJsonClient Text(KeyHandler handler, TimeProvider clock, params (string Key, string? Value)[] settings) =>
        new(Config(settings), NullLogger<ClaudeJsonClient>.Instance, new HttpClient(handler), clock);

    [Fact]
    public async Task Schluessel1OhneGuthaben_wiederholtMitSchluessel2_undSchluessel1RuhtBisZurRuhezeit()
    {
        var handler = new KeyHandler(k => k == Key1 ? Json(HttpStatusCode.BadRequest, CreditBody) : Json(HttpStatusCode.OK, OkMessage));
        var clock = new ManualClock();
        var client = Text(handler, clock, ("Anthropic:TextApiKey", Key1), ("Anthropic:TextApiKey2", Key2));

        Assert.NotNull(await client.GenerateHintsJsonAsync("s", "u"));
        Assert.Equal(1, handler.CallsOf(Key1));
        Assert.Equal(1, handler.CallsOf(Key2));

        // Gleich danach: direkt Schlüssel 2, Schlüssel 1 wird nicht erneut belästigt.
        Assert.NotNull(await client.GenerateHintsJsonAsync("s", "u"));
        Assert.Equal(1, handler.CallsOf(Key1));
        Assert.Equal(2, handler.CallsOf(Key2));

        // Nach der Ruhezeit bekommt Schlüssel 1 wieder den Vortritt (vielleicht aufgeladen).
        clock.Now += AnthropicKeyRing.DefaultCooldown + TimeSpan.FromSeconds(1);
        Assert.NotNull(await client.GenerateHintsJsonAsync("s", "u"));
        Assert.Equal(2, handler.CallsOf(Key1));
        Assert.Equal(3, handler.CallsOf(Key2));
    }

    [Fact]
    public async Task NurSchluessel2_istDerEinzige()
    {
        var handler = new KeyHandler(_ => Json(HttpStatusCode.OK, OkMessage));
        var client = Text(handler, new ManualClock(), ("Anthropic:TextApiKey2", Key2));

        Assert.True(client.IsConfigured);
        Assert.NotNull(await client.TranslateCommentsJsonAsync("s", "u"));
        Assert.Equal(1, handler.CallsOf(Key2));
        Assert.Single(handler.Calls);
    }

    [Theory]
    [InlineData(HttpStatusCode.Unauthorized, """{"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}""")]
    [InlineData(HttpStatusCode.Forbidden, """{"type":"error","error":{"type":"permission_error","message":"Your account does not have permission"}}""")]
    public async Task Abgelehnt401Oder403_wechseltAuchZuSchluessel2(HttpStatusCode status, string body)
    {
        var handler = new KeyHandler(k => k == Key1 ? Json(status, body) : Json(HttpStatusCode.OK, OkMessage));
        var client = Text(handler, new ManualClock(), ("Anthropic:TextApiKey", Key1), ("Anthropic:TextApiKey2", Key2));

        Assert.NotNull(await client.GenerateHintsJsonAsync("s", "u"));
        Assert.Equal(1, handler.CallsOf(Key2));
    }

    [Fact]
    public async Task AndererFehler_wechseltNICHT()
    {
        var handler = new KeyHandler(k => k == Key1
            ? Json(HttpStatusCode.BadRequest, """{"type":"error","error":{"type":"invalid_request_error","message":"max_tokens: too large"}}""")
            : Json(HttpStatusCode.OK, OkMessage));
        var client = Text(handler, new ManualClock(), ("Anthropic:TextApiKey", Key1), ("Anthropic:TextApiKey2", Key2));

        Assert.Null(await client.GenerateHintsJsonAsync("s", "u"));
        Assert.Equal(0, handler.CallsOf(Key2));
    }

    [Fact]
    public void KontoAusweichSchluessel_schaltetDenTextClientNICHTein()
    {
        Assert.False(new ClaudeJsonClient(Config(("Anthropic:ApiKey2", Key2)), NullLogger<ClaudeJsonClient>.Instance).IsConfigured);
        Assert.False(new ClaudeJsonClient(Config(("Anthropic:ApiKey", Key1), ("Anthropic:ApiKey2", Key2)),
            NullLogger<ClaudeJsonClient>.Instance).IsConfigured);
        Assert.False(TextJsonClients.Create(Config(("Anthropic:ApiKey2", Key2)), NullLoggerFactory.Instance).IsConfigured);
    }

    [Fact]
    public void TextAusweich_schaltetDasFormularEinlesenNICHTein()
    {
        var vision = new ClaudeScoresheetVisionClient(Config(("Anthropic:TextApiKey2", Key2)), NullLogger<ClaudeScoresheetVisionClient>.Instance);
        Assert.False(vision.IsConfigured);
        Assert.True(new ClaudeScoresheetVisionClient(Config(("Anthropic:ApiKey2", Key2)),
            NullLogger<ClaudeScoresheetVisionClient>.Instance).IsConfigured);
    }

    [Fact]
    public async Task FormularLesung_Schluessel1OhneGuthaben_liestMitSchluessel2()
    {
        var handler = new KeyHandler(k => k == Key1 ? Json(HttpStatusCode.BadRequest, CreditBody) : Sse("{\"moves\":[]}"));
        var vision = new ClaudeScoresheetVisionClient(Config(("Anthropic:ApiKey", Key1), ("Anthropic:ApiKey2", Key2)),
            NullLogger<ClaudeScoresheetVisionClient>.Instance, new HttpClient(handler), new ManualClock());

        var result = await vision.ReadAsync([1, 2, 3], "read", 4096);

        Assert.Null(result.Error);
        Assert.Equal("{\"moves\":[]}", result.Json);
        Assert.Equal(1, handler.CallsOf(Key1));
        Assert.Equal(1, handler.CallsOf(Key2));
    }

    [Fact]
    public async Task FormularLesung_beideOhneGuthaben_failed()
    {
        var handler = new KeyHandler(_ => Json(HttpStatusCode.BadRequest, CreditBody));
        var vision = new ClaudeScoresheetVisionClient(Config(("Anthropic:ApiKey", Key1), ("Anthropic:ApiKey2", Key2)),
            NullLogger<ClaudeScoresheetVisionClient>.Instance, new HttpClient(handler), new ManualClock());

        var result = await vision.ReadAsync([1, 2, 3], "read", 4096);

        Assert.Equal("failed", result.Error);
        Assert.Equal(1, handler.CallsOf(Key1));
        Assert.Equal(1, handler.CallsOf(Key2));
    }

    [Fact]
    public void GleicherSchluesselZweimal_zaehltEinmal_PlatzhalterZaehltNicht()
    {
        Assert.Equal(1, new AnthropicKeyRing(Key1, Key1, "t", NullLogger.Instance).Count);
        Assert.Equal(1, new AnthropicKeyRing("change_me", Key2, "t", NullLogger.Instance).Count);
        Assert.False(new AnthropicKeyRing(" ", null, "t", NullLogger.Instance).IsConfigured);
    }
}
