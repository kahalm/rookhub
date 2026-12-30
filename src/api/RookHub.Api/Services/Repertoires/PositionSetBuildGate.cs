namespace RookHub.Api.Services.Repertoires;

/// <summary>
/// Wie viele Neuaufbauten von Positions-Sets (<see cref="RepertoireAnalyzeService"/>) im ganzen Prozess GLEICHZEITIG
/// laufen dürfen — über alle Konten.
///
/// <para>Ein Neuaufbau liest die markierten PGNs eines Kontos und spielt jeden Halbzug nach. Die Sperre je Konto lässt nur
/// einen Neuaufbau je Konto zu, N Konten banden aber N Kerne — und der Partie-Rückblick
/// (<see cref="RepertoireAnalyzeService.BookPliesAsync"/>) läuft an der Policy der Erweiterung vorbei
/// (Codereview 2026-09-29, N8-005 Nacharbeit; Vorbild <see cref="GapSearchGate"/>). Gewartet wird nur kurz
/// (<see cref="DefaultWait"/>, ohne einen Thread zu halten); danach <see cref="PositionSetBusyException"/>.</para>
///
/// <para><b>Große Aufbauten</b> (über eine Minute möglich) bekommen nie alle Plätze: einer bleibt immer für die üblichen
/// kleinen. Wer groß ist, entscheidet der Dienst (<see cref="RepertoireAnalyzeService.SmallBuildUnits"/>).</para>
/// </summary>
public sealed class PositionSetBuildGate
{
    /// <summary>Plätze der Prozess-Schranke; mit weniger als zwei bliebe neben einem großen Aufbau keiner frei.</summary>
    public const int DefaultSlots = 2;

    /// <summary>So lange wartet ein Neuaufbau auf einen Platz — ein übliches Set ist in unter einer Sekunde gebaut.</summary>
    public static readonly TimeSpan DefaultWait = TimeSpan.FromSeconds(5);

    /// <summary>Die eine Schranke des Prozesses (der Dienst ist scoped, die Schranke muss es nicht sein).</summary>
    public static PositionSetBuildGate Shared { get; } = new(DefaultSlots, DefaultWait);

    private readonly SemaphoreSlim _slots;
    private readonly SemaphoreSlim _large;
    private readonly TimeSpan _wait;

    public PositionSetBuildGate(int slots, TimeSpan wait)
    {
        _slots = new SemaphoreSlim(slots, slots);
        var large = Math.Max(1, slots - 1);
        _large = new SemaphoreSlim(large, large);
        _wait = wait;
    }

    /// <summary>Einen Platz nehmen, höchstens <c>wait</c> lang warten (ein großer Aufbau je Schranke); <c>false</c> = keiner frei.</summary>
    /// <param name="large">Großer Aufbau: höchstens einer weniger als es Plätze gibt.</param>
    public async Task<bool> TryEnterAsync(bool large = false)
    {
        if (large && !await _large.WaitAsync(_wait)) return false;
        if (await _slots.WaitAsync(_wait)) return true;
        if (large) _large.Release();
        return false;
    }

    /// <param name="large">Derselbe Wert wie beim Nehmen.</param>
    public void Exit(bool large = false)
    {
        _slots.Release();
        if (large) _large.Release();
    }
}

/// <summary>Kein Platz der <see cref="PositionSetBuildGate"/> wurde frei → <c>analyze-game</c> antwortet 429.</summary>
public sealed class PositionSetBusyException : Exception
{
    public PositionSetBusyException() : base("busy") { }
}
