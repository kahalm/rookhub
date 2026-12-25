namespace RookHub.Api.Services.Repertoires;

/// <summary>
/// Arbeitsdeckel für das Nachspielen vieler Linien (Stellungsindex, Stellungs-Set der Erweiterung, Stellungsgraph): die Deckel
/// dort zählen VERSCHIEDENE Stellungen und greifen nicht, wenn sich Stellungen wiederholen oder Züge nicht spielbar sind.
/// Gezählt wird Arbeit statt Zeit, damit dasselbe Repertoire auf jedem Rechner dasselbe Ergebnis hat.
/// <para>Ein Zug kostet mit der Länge der gespielten Partie mehr (die Bibliothek geht ihre Zugliste durch): gemessen 14 µs am
/// Anfang, rund 170 µs beim 1000. Halbzug, also eine Einheit plus eine je 100 Halbzüge davor.</para>
/// <para>Nebenbei prüft er den Abbruch-Token. Nicht threadsicher.</para>
/// </summary>
public sealed class ReplayBudget(long units = ReplayBudget.Default, CancellationToken ct = default)
{
    /// <summary>Reicht für 3 Mio. Züge in Linien bis 80 Halbzüge (so viele Zeilen hat ein Stellungsindex höchstens,
    /// <see cref="RepertoirePositionIndexer.MaxPositionsPerRepertoire"/>); der größte bekannte Bestand EINES Kontos hat 2,5 Mio.
    /// Rechenzeit im schlechtesten Fall ein bis zwei Minuten.</summary>
    public const long Default = 5_000_000;

    private const int CancelCheckMoves = 256;

    private long _left = units;
    private int _untilCheck;

    /// <summary>Einheiten eines Zugs nach <paramref name="ply"/> gespielten Halbzügen.</summary>
    public static int Cost(int ply) => 1 + ply / 100;

    /// <summary>Wurde ein Zug wegen des Deckels nicht mehr gespielt?</summary>
    public bool Exhausted { get; private set; }

    /// <summary>Vor jedem Zug fragen; <c>false</c> = nicht mehr spielen (und bleibt es dann).</summary>
    /// <param name="ply">Halbzüge, die auf dem Brett schon gespielt sind.</param>
    /// <exception cref="OperationCanceledException">Der Token wurde ausgelöst.</exception>
    public bool Take(int ply)
    {
        if (--_untilCheck < 0)
        {
            ct.ThrowIfCancellationRequested();
            _untilCheck = CancelCheckMoves;
        }
        if (Exhausted) return false;
        _left -= Cost(ply);
        if (_left < 0) Exhausted = true;
        return !Exhausted;
    }
}
