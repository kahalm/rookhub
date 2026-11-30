using System.Text.Json;
using Anthropic.Models.Messages;

namespace RookHub.Api.Services;

/// <summary>
/// Schmale Abstraktion über die Claude-API für die Tipp-Generierung: liefert für (System, User-Prompt)
/// die rohe JSON-Antwort des Modells (oder <c>null</c> bei nicht konfiguriertem Key / Fehler / Refusal).
/// Hinter einem Interface, damit <see cref="HintGenerationService"/> ohne echten API-Call testbar ist.
/// </summary>
public interface IClaudeJsonClient
{
    /// <summary>True, wenn ein API-Key fuer die TEXT-Aufrufe konfiguriert ist (<c>Anthropic:TextApiKey</c>).
    /// Sonst sind Tipp-Generierung und Uebersetzung inaktiv und der Stack laeuft normal weiter.</summary>
    bool IsConfigured { get; }

    /// <summary>Erzeugt eine JSON-Antwort <c>{hint1,hint2,hint3}</c> (structured output). Null bei Fehler.</summary>
    Task<string?> GenerateHintsJsonAsync(string system, string userPrompt, CancellationToken ct = default);

    /// <summary>
    /// Uebersetzt die Zug-Anmerkungen einer Partie: hinein geht <c>{items:[{ply,text}]}</c>, heraus
    /// kommt dasselbe in der Zielsprache. <c>null</c> bei fehlendem Key, Fehler oder Ablehnung.
    ///
    /// <para>Eigene Methode und nicht der Tipp-Aufruf mit anderem Prompt: hier gilt ein anderes
    /// Schema, und vor allem eine andere Groessenordnung — eine dicht kommentierte Partie hat
    /// mehrere tausend Woerter, die vier Zeilen eines Tipps nicht.</para>
    /// </summary>
    Task<string?> TranslateCommentsJsonAsync(string system, string userPrompt, CancellationToken ct = default);

    /// <summary>Welches Modell die Uebersetzung benutzt — gehoert an den gespeicherten Satz.</summary>
    string TranslationModel { get; }

    /// <summary>
    /// Das Modell ist gerade NICHT ERREICHBAR (mehrere Transportfehler in Folge, der letzte eben erst) — ein
    /// Fehlschlag sagt dann nichts ueber den Text. Wer in Serie arbeitet (Kurs-Auftrag, Bibliothekslauf), haelt an und
    /// versucht es spaeter, statt Arbeit als gescheitert zu verbuchen. Vorgabe <c>false</c>: der Claude-Weg meldet es nicht.
    /// </summary>
    bool IsUnreachable => false;

    /// <summary>Laeuft auf EIGENER Hardware (kein Geld je Aufruf). Funktionen, die nur dann laufen sollen (Fehler-
    /// Erklaerungen, 0.534.0), fragen das — ueber den Claude-Text-Schluessel sollen sie keine Kosten erzeugen.</summary>
    bool IsLocal => false;

    /// <summary>Beliebige JSON-Antwort nach <paramref name="schema"/>. Vorgabe: nicht unterstuetzt (<c>null</c>) —
    /// nur der Client fuer eigene Hardware bietet das an.</summary>
    Task<string?> CompleteJsonAsync(string purpose, string system, string userPrompt,
        System.Text.Json.Nodes.JsonNode schema, int maxTokens, CancellationToken ct = default)
        => Task.FromResult<string?>(null);
}

/// <summary>
/// Echte Implementierung über die offizielle Anthropic-C#-SDK (Claude Opus 5, structured output).
///
/// <para><b>Eigener Schluessel</b> (<c>Anthropic:TextApiKey</c>, Compose <c>ANTHROPIC_TEXT_API_KEY</c>), NICHT der
/// Konto-Schluessel <c>Anthropic:ApiKey</c>: der gehoert seit dem 2026-09-25 allein dem Formular-Einlesen
/// (<see cref="ClaudeScoresheetVisionClient"/>) — „ausser Scoresheet soll nichts ueber den Key laufen". Ohne
/// eigenen Schluessel sind Tipps und Uebersetzung aus, auch wenn der Konto-Schluessel gesetzt ist; wer sie
/// wieder will, traegt bewusst einen zweiten (oder denselben) Schluessel ein.</para>
///
/// <para><b>Ausweich-Schluessel</b> (1.067.0): <c>Anthropic:TextApiKey2</c> (<c>ANTHROPIC_TEXT_API_KEY_2</c>) springt ein, wenn
/// der erste kein Guthaben mehr hat (<see cref="AnthropicKeyRing"/>); allein gesetzt ist er der einzige. Der Konto-Ausweich
/// <c>Anthropic:ApiKey2</c> schaltet den Text-Client genauso wenig ein wie <c>Anthropic:ApiKey</c>.</para>
/// </summary>
public class ClaudeJsonClient : IClaudeJsonClient
{
    private readonly AnthropicKeyRing _keys;
    private readonly ILogger<ClaudeJsonClient> _logger;
    private readonly string _translationModel;

    public ClaudeJsonClient(IConfiguration config, ILogger<ClaudeJsonClient> logger) : this(config, logger, null, null) { }

    /// <summary>Nur Tests: <paramref name="http"/> = HTTP-Client des SDK, <paramref name="time"/> = Uhr fuer die Ruhezeit.</summary>
    internal ClaudeJsonClient(IConfiguration config, ILogger<ClaudeJsonClient> logger, HttpClient? http, TimeProvider? time)
    {
        _logger = logger;
        // Uebersetzen ist MENGENarbeit: eine dicht kommentierte Partie sind mehrere tausend Woerter,
        // und der Bestand hat zehntausende Partien. Ein Tipp ist dagegen ein Dreizeiler, der jede
        // Sorgfalt wert ist — deshalb hier ein eigenes, kleineres Modell und ein eigener Schalter.
        _translationModel = config["Anthropic:TranslationModel"] ?? "claude-sonnet-5";
        _keys = new AnthropicKeyRing(config["Anthropic:TextApiKey"], config["Anthropic:TextApiKey2"], "Text (Tipps/Uebersetzung)",
            logger, http, time);
        if (!_keys.IsConfigured)
            _logger.LogInformation("Anthropic:TextApiKey/TextApiKey2 nicht gesetzt — Tipp-Generierung und Uebersetzung sind inaktiv (der Konto-Schluessel Anthropic:ApiKey gehoert allein dem Formular-Einlesen).");
    }

    public bool IsConfigured => _keys.IsConfigured;

    public string TranslationModel => _translationModel;

    public async Task<string?> GenerateHintsJsonAsync(string system, string userPrompt, CancellationToken ct = default)
    {
        if (!_keys.IsConfigured) return null;
        try
        {
            var schema = new Dictionary<string, JsonElement>
            {
                ["type"] = JsonSerializer.SerializeToElement("object"),
                ["properties"] = JsonSerializer.SerializeToElement(new
                {
                    hint1 = new { type = "string" },
                    hint2 = new { type = "string" },
                    hint3 = new { type = "string" },
                }),
                ["required"] = JsonSerializer.SerializeToElement(new[] { "hint1", "hint2", "hint3" }),
                ["additionalProperties"] = JsonSerializer.SerializeToElement(false),
            };

            var parameters = new MessageCreateParams
            {
                // claude-opus-5: empfohlener Default bei identischem Preis zu Opus 4.8. Die SDK-Version
                // (12.35.1) kennt noch keine Model.ClaudeOpus5-Konstante → Model-Id als String
                // (implizite Konvertierung; das SDK reicht die Id unverändert an die API durch).
                Model = "claude-opus-5",
                MaxTokens = 4096,
                System = system,
                Thinking = new ThinkingConfigAdaptive(),
                OutputConfig = new OutputConfig { Format = new JsonOutputFormat { Schema = schema } },
                Messages = [new() { Role = Role.User, Content = userPrompt }],
            };

            // ct durchreichen: sonst läuft die Generierung bei Shutdown/Abbruch (Hintergrund-Queue)
            // ungebremst weiter, bis die API antwortet.
            var response = await _keys.RunAsync(c => c.Messages.Create(parameters, ct), ct);
            if (response.StopReason == "refusal")
            {
                _logger.LogWarning("Tipp-Generierung abgelehnt (refusal).");
                return null;
            }
            return response.Content.Select(b => b.Value).OfType<TextBlock>().FirstOrDefault()?.Text;
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Tipp-Generierung via Claude fehlgeschlagen.");
            return null;
        }
    }

    /// <summary>Deckel fuer eine Uebersetzungs-Fuhre. Die Antwort ist ungefaehr so lang wie die
    /// Vorlage; der Aufrufer teilt lange Partien ohnehin auf (<c>CommentTranslationService</c>).</summary>
    private const int TranslateMaxTokens = 16000;

    public async Task<string?> TranslateCommentsJsonAsync(string system, string userPrompt,
        CancellationToken ct = default)
    {
        if (!_keys.IsConfigured) return null;
        try
        {
            var schema = new Dictionary<string, JsonElement>
            {
                ["type"] = JsonSerializer.SerializeToElement("object"),
                ["properties"] = JsonSerializer.SerializeToElement(new
                {
                    items = new
                    {
                        type = "array",
                        items = new
                        {
                            type = "object",
                            properties = new { ply = new { type = "integer" }, text = new { type = "string" } },
                            required = new[] { "ply", "text" },
                            additionalProperties = false,
                        },
                    },
                }),
                ["required"] = JsonSerializer.SerializeToElement(new[] { "items" }),
                ["additionalProperties"] = JsonSerializer.SerializeToElement(false),
            };

            var parameters = new MessageCreateParams
            {
                Model = _translationModel,
                MaxTokens = TranslateMaxTokens,
                System = system,
                OutputConfig = new OutputConfig { Format = new JsonOutputFormat { Schema = schema } },
                Messages = [new() { Role = Role.User, Content = userPrompt }],
            };

            var response = await _keys.RunAsync(c => c.Messages.Create(parameters, ct), ct);
            if (response.StopReason == "refusal")
            {
                _logger.LogWarning("Uebersetzung abgelehnt (refusal).");
                return null;
            }
            return response.Content.Select(b => b.Value).OfType<TextBlock>().FirstOrDefault()?.Text;
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Uebersetzung via Claude fehlgeschlagen.");
            return null;
        }
    }
}
