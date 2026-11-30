namespace RookHub.Api.Services;

/// <summary>
/// Bis zu ZWEI Anthropic-Schlüssel für einen Zweck (1.067.0): Schlüssel 1 zuerst; scheitert ein Aufruf an Guthaben oder
/// Abrechnung (HTTP 400 „credit balance is too low", 401, 403 billing/permission), wiederholt der Ring ihn sofort mit
/// Schlüssel 2 und merkt sich den leeren Schlüssel für <see cref="DefaultCooldown"/> — in der Zeit geht jeder Aufruf
/// direkt an den anderen. Ist nur Schlüssel 2 gesetzt, gilt er als einziger.
///
/// <para>Anlass: am 30.11.2026 hatte der Konto-Schlüssel kein Guthaben mehr, und Formular-Einlesen, Tipps und Übersetzung
/// liefen ins Leere. Wer welche Schlüssel bekommt, entscheidet weiter der Aufrufer (<c>.claude/rules/llm-text-clients.md</c>):
/// das Formular-Einlesen <c>Anthropic:ApiKey</c>/<c>ApiKey2</c>, der Text-Client NUR <c>Anthropic:TextApiKey</c>/<c>TextApiKey2</c>.</para>
///
/// <para>Im Log stehen nur Zweck und Platz („Schlüssel 1"), nie der Schlüssel.</para>
/// </summary>
public sealed class AnthropicKeyRing
{
    /// <summary>So lange gilt ein Schlüssel nach einem Guthaben-Fehler als leer.</summary>
    public static readonly TimeSpan DefaultCooldown = TimeSpan.FromMinutes(10);

    private readonly Slot[] _slots;
    private readonly string _purpose;
    private readonly ILogger _logger;
    private readonly TimeProvider _time;
    private readonly TimeSpan _cooldown;

    private sealed class Slot(int number, Anthropic.AnthropicClient client)
    {
        public int Number { get; } = number;
        public Anthropic.AnthropicClient Client { get; } = client;
        /// <summary>Leer bis (UTC-Ticks); 0 = nicht leer. Über <see cref="Interlocked"/> gelesen/geschrieben.</summary>
        public long EmptyUntil;
    }

    /// <param name="key1">Schlüssel 1; leer oder Platzhalter = nicht gesetzt.</param>
    /// <param name="key2">Schlüssel 2 (Ausweich); leer, Platzhalter oder gleich Schlüssel 1 = nicht gesetzt.</param>
    /// <param name="purpose">Zweck fürs Log (z. B. „Formular-Lesung").</param>
    /// <param name="http">Nur für Tests: HTTP-Client des SDK (gefälschte Antworten).</param>
    public AnthropicKeyRing(string? key1, string? key2, string purpose, ILogger logger,
        HttpClient? http = null, TimeProvider? time = null, TimeSpan? cooldown = null)
    {
        _purpose = purpose;
        _logger = logger;
        _time = time ?? TimeProvider.System;
        _cooldown = cooldown ?? DefaultCooldown;
        var first = SecretConfigCheck.Usable(key1)?.Trim();
        var second = SecretConfigCheck.Usable(key2)?.Trim();
        if (second == first) second = null;
        var slots = new List<Slot>(2);
        if (first != null) slots.Add(new Slot(1, Build(first, http)));
        if (second != null) slots.Add(new Slot(2, Build(second, http)));
        _slots = slots.ToArray();
    }

    private static Anthropic.AnthropicClient Build(string key, HttpClient? http) =>
        http == null ? new Anthropic.AnthropicClient { ApiKey = key } : new Anthropic.AnthropicClient { ApiKey = key, HttpClient = http };

    /// <summary>Mindestens ein Schlüssel ist gesetzt.</summary>
    public bool IsConfigured => _slots.Length > 0;

    /// <summary>Wie viele (verschiedene) Schlüssel gesetzt sind.</summary>
    public int Count => _slots.Length;

    /// <summary>
    /// Ruft <paramref name="call"/> mit dem ersten nicht leeren Schlüssel auf; wirft er einen Guthaben-/Abrechnungsfehler
    /// (<see cref="IsBillingError"/>) und gibt es noch einen Schlüssel, wird der leere gemerkt und mit dem nächsten
    /// wiederholt. Andere Fehler (und der Fehler des letzten Schlüssels) gehen unverändert an den Aufrufer.
    /// </summary>
    public async Task<T> RunAsync<T>(Func<Anthropic.AnthropicClient, Task<T>> call, CancellationToken ct = default)
    {
        if (_slots.Length == 0) throw new InvalidOperationException($"Anthropic {_purpose}: kein Schlüssel gesetzt.");
        var order = Order();
        for (var i = 0; ; i++)
        {
            var slot = order[i];
            try
            {
                var result = await call(slot.Client);
                Interlocked.Exchange(ref slot.EmptyUntil, 0);
                return result;
            }
            catch (Exception ex) when (IsBillingError(ex) && !ct.IsCancellationRequested)
            {
                Interlocked.Exchange(ref slot.EmptyUntil, (_time.GetUtcNow() + _cooldown).UtcTicks);
                if (i + 1 >= order.Length)
                {
                    _logger.LogWarning("Anthropic {Purpose}: Schlüssel {Slot} abgelehnt (Guthaben/Abrechnung: {Status}) — kein weiterer Schlüssel.",
                        _purpose, slot.Number, Describe(ex));
                    throw;
                }
                _logger.LogWarning("Anthropic {Purpose}: Schlüssel {Slot} abgelehnt (Guthaben/Abrechnung: {Status}) — weiter mit Schlüssel {Next}, Schlüssel {Slot} ruht {Minutes} min.",
                    _purpose, slot.Number, Describe(ex), order[i + 1].Number, slot.Number, (int)_cooldown.TotalMinutes);
            }
        }
    }

    /// <summary>Nicht leere Schlüssel zuerst (in ihrer Reihenfolge), dann die leeren — die bekommen als Letztes noch eine
    /// Chance (vielleicht wurde inzwischen aufgeladen).</summary>
    private Slot[] Order()
    {
        var now = _time.GetUtcNow().UtcTicks;
        return _slots.OrderBy(s => Interlocked.Read(ref s.EmptyUntil) > now ? 1 : 0).ThenBy(s => s.Number).ToArray();
    }

    /// <summary>
    /// Guthaben-/Abrechnungsfehler: 401 (Schlüssel ungültig/gesperrt), 403 (billing/permission), 402, oder eine Antwort
    /// mit „credit balance"/„billing" im Text (die API meldet leeres Guthaben als 400 invalid_request_error). Sieht auch in
    /// die inneren Ausnahmen.
    /// </summary>
    public static bool IsBillingError(Exception? ex)
    {
        for (var e = ex; e != null; e = e.InnerException)
        {
            if (e is Anthropic.Exceptions.AnthropicUnauthorizedException or Anthropic.Exceptions.AnthropicForbiddenException)
                return true;
            var message = e.Message ?? "";
            if (message.Contains("credit balance", StringComparison.OrdinalIgnoreCase)
                || message.Contains("billing", StringComparison.OrdinalIgnoreCase)
                || message.Contains("PaymentRequired", StringComparison.Ordinal))
                return true;
        }
        return false;
    }

    private static string Describe(Exception ex) => ex.GetType().Name;
}
