using Anthropic.Models.Messages;

namespace RookHub.Api.Services.BoardPhoto;

/// <summary>Liest einen Brettausschnitt — hinter einem Interface, damit <see cref="BoardPhotoService"/> ohne echten Aufruf
/// testbar ist.</summary>
public interface IBoardPhotoVisionClient
{
    bool IsConfigured { get; }
    Task<AnthropicStreamResult> ReadAsync(byte[] jpeg, int width, int height, CancellationToken ct);
}

/// <summary>
/// „Stellung aus Bild“ über Claude. Läuft über den KONTO-Schlüssel (<c>Anthropic:ApiKey</c>/<c>ApiKey2</c>), der sonst dem
/// Formular-Einlesen gehört — eng gefasste Ausnahme, vom Betreiber am 13.12.2026 erlaubt
/// (<c>.claude/rules/llm-text-clients.md</c>): nur dieser Aufruf, nur Brettausschnitte, eigenes Monatslimit
/// (<see cref="BoardPhotoBudget"/>).
/// </summary>
public sealed class ClaudeBoardPhotoVisionClient : IBoardPhotoVisionClient
{
    private readonly AnthropicKeyRing _keys;
    private readonly BoardPhotoOptions _options;
    private readonly ILogger<ClaudeBoardPhotoVisionClient> _logger;

    public ClaudeBoardPhotoVisionClient(IConfiguration config, BoardPhotoOptions options, ILogger<ClaudeBoardPhotoVisionClient> logger)
        : this(config, options, logger, null) { }

    internal ClaudeBoardPhotoVisionClient(IConfiguration config, BoardPhotoOptions options,
        ILogger<ClaudeBoardPhotoVisionClient> logger, HttpClient? http)
    {
        _options = options;
        _logger = logger;
        _keys = new AnthropicKeyRing(config["Anthropic:ApiKey"], config["Anthropic:ApiKey2"], "Stellung aus Bild", logger, http);
    }

    public bool IsConfigured => _keys.IsConfigured;

    public async Task<AnthropicStreamResult> ReadAsync(byte[] jpeg, int width, int height, CancellationToken ct)
    {
        var parameters = new MessageCreateParams
        {
            Model = _options.Model,
            MaxTokens = BoardPhotoOptions.MaxOutputTokens,
            System = BoardPhotoPrompt.System,
            // effort low: mehr Nachdenken las am Testsatz nicht besser, kostete aber ein Vielfaches.
            Thinking = new ThinkingConfigAdaptive(),
            OutputConfig = new OutputConfig { Format = new JsonOutputFormat { Schema = BoardPhotoPrompt.Schema() }, Effort = Effort.Low },
            Messages =
            [
                new()
                {
                    Role = Role.User,
                    Content = new List<ContentBlockParam>
                    {
                        new ImageBlockParam
                        {
                            Source = new Base64ImageSource { Data = Convert.ToBase64String(jpeg), MediaType = MediaType.ImageJpeg },
                        },
                        new TextBlockParam { Text = BoardPhotoPrompt.Instructions(width, height) },
                    },
                },
            ],
        };
        try
        {
            return await _keys.RunAsync(c => AnthropicStreaming.CollectAsync(c, parameters, "Stellung aus Bild", _logger, ct), ct);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            _logger.LogWarning(ex, "Stellung aus Bild via Claude fehlgeschlagen.");
            return new(null, "failed", 0, 0);
        }
    }
}
