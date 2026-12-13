using System.Text;
using Anthropic.Models.Messages;

namespace RookHub.Api.Services;

/// <summary>Was ein gestreamter Claude-Aufruf ergab: Text oder Grund (<c>refused</c>, <c>truncated</c>, <c>failed</c>), dazu
/// der Verbrauch — auch im Fehlerfall, soweit die API ihn gemeldet hat.</summary>
public sealed record AnthropicStreamResult(string? Text, string? Error, int InputTokens, int OutputTokens);

/// <summary>
/// Einen Claude-Aufruf gestreamt ausführen und einsammeln — gemeinsam für das Formular-Einlesen und „Stellung aus Bild“.
/// Für die Verwendung IN <see cref="AnthropicKeyRing.RunAsync{T}"/>: ein Guthaben-Fehler vor dem ersten Ereignis wird
/// weitergeworfen, damit der Ring mit dem zweiten Schlüssel wiederholt.
/// </summary>
internal static class AnthropicStreaming
{
    /// <param name="purpose">Zweck fürs Log (z. B. „Formular-Lesung“).</param>
    internal static async Task<AnthropicStreamResult> CollectAsync(Anthropic.AnthropicClient client,
        MessageCreateParams parameters, string purpose, ILogger logger, CancellationToken ct)
    {
        var text = new StringBuilder();
        string? stop = null;
        int input = 0, output = 0;
        try
        {
            await foreach (var ev in client.Messages.CreateStreaming(parameters, ct))
            {
                if (ev.TryPickContentBlockDelta(out var block) && block.Delta.TryPickText(out var delta))
                    text.Append(delta.Text);
                else if (ev.TryPickStart(out var start))
                    input = (int)start.Message.Usage.InputTokens;
                else if (ev.TryPickDelta(out var messageDelta))
                {
                    // Die Ausgabe-Tokens kommen kumuliert mit dem letzten Delta (inklusive Nachdenken).
                    output = (int)messageDelta.Usage.OutputTokens;
                    // Vergleich über die Gleichheit mit der API-Zeichenkette, NICHT über ToString(): das lieferte
                    // am 10er-Testsatz für ein abgeschnittenes Ende nicht „max_tokens" — die Einlesung meldete
                    // „failed" statt „truncated", und dieselbe Lücke hätte eine Ablehnung verschluckt.
                    if (messageDelta.Delta.StopReason is { } reason)
                        stop = reason == "refusal" ? "refusal" : reason == "max_tokens" ? "max_tokens" : "end";
                }
            }
        }
        catch (Exception ex) when (ex is not OperationCanceledException && text.Length == 0 && input == 0
            && AnthropicKeyRing.IsBillingError(ex))
        {
            throw; // nichts verbraucht: der Ring versucht den nächsten Schlüssel
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            // Abgebrochen mitten im Strom: was bis dahin gemeldet wurde, ist verbraucht und wird verbucht.
            logger.LogWarning(ex, "{Purpose} via Claude abgebrochen.", purpose);
            return new(null, "failed", input, output);
        }
        if (stop == "refusal")
        {
            logger.LogWarning("{Purpose} abgelehnt (refusal).", purpose);
            return new(null, "refused", input, output);
        }
        if (stop == "max_tokens")
        {
            logger.LogWarning("{Purpose} am Token-Deckel abgeschnitten.", purpose);
            return new(null, "truncated", input, output);
        }
        var result = text.ToString();
        return string.IsNullOrWhiteSpace(result) ? new(null, "failed", input, output) : new(result, null, input, output);
    }
}
