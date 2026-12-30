using System.Globalization;
using RookHub.Api.Models;

namespace RookHub.Api.Services.Engines;

/// <summary>
/// Vermerk über vergebliche Anläufe eines OFFENEN Zugvergleichs. Er steht in <see cref="MoveComparison.Error"/>
/// („Attempt 3: Grund“), der Zeitpunkt des letzten Anlaufs in <see cref="MoveComparison.UpdatedAt"/> — so übersteht er einen
/// Neustart und ist lesbar. Gezählt werden Fehlschläge in FOLGE: läuft der Vergleich wieder, ist der Vermerk weg. Nach der
/// erlaubten Zahl endet der Vergleich als <see cref="MoveComparisonStatus.Failed"/> mit demselben Grund.
/// </summary>
internal static class MoveComparisonAttempts
{
    /// <summary>Abstand zwischen zwei Anläufen eines rechnenden Vergleichs. Zugleich die Frist, ab der eine Zeile ohne Auftrag als
    /// liegen geblieben gilt: kürzer träfe sie einen Vergleich, den eine Anfrage gerade erst anlegt.</summary>
    public static readonly TimeSpan Pause = TimeSpan.FromMinutes(2);
    /// <summary>Anläufe eines rechnenden Vergleichs (Pumpe, Nachreihen, Begründen).</summary>
    public const int MaxPump = 5;

    /// <summary>Abstand zwischen zwei Startversuchen eines wartenden Vergleichs einer Vereinspartie.</summary>
    public static readonly TimeSpan StartPause = TimeSpan.FromMinutes(5);
    /// <summary>Startversuche, wenn der Vergleich selbst nicht rechenbar ist (rund eine Stunde).</summary>
    public const int MaxStart = 12;
    /// <summary>Startversuche, wenn nur gerade niemand rechnen kann — keine freigegebene Engine, Auftragsdeckel voll (rund ein Tag).</summary>
    public const int MaxStartNoEngine = 288;
    /// <summary>So viel zählt ein Startversuch, der am Vergleich selbst scheiterte, gegen <see cref="MaxStartNoEngine"/>: beide
    /// Arten laufen auf EINEM Zähler, ohne dass ein langes Warten auf eine Engine einen einzelnen Fehler zum letzten macht.</summary>
    public const int StartFailureWeight = MaxStartNoEngine / MaxStart;

    private const string Prefix = "Attempt ";

    /// <summary>Bisherige vergebliche Anläufe.</summary>
    public static int Count(MoveComparison c)
    {
        if (c.Error is not { } e || !e.StartsWith(Prefix, StringComparison.Ordinal)) return 0;
        var end = e.IndexOf(':', StringComparison.Ordinal);
        return end > Prefix.Length && int.TryParse(e.AsSpan(Prefix.Length, end - Prefix.Length), NumberStyles.None, CultureInfo.InvariantCulture, out var n) ? n : 0;
    }

    /// <summary>Einen Anlauf vermerken. → Zahl der Anläufe samt diesem.</summary>
    public static int Note(MoveComparison c, string reason, DateTime now, int weight = 1)
    {
        var n = Count(c) + weight;
        c.Error = Clip($"{Prefix}{n.ToString(CultureInfo.InvariantCulture)}: {reason}");
        c.UpdatedAt = now;
        return n;
    }

    /// <summary>Endgültig aufgeben, mit Grund.</summary>
    public static void Fail(MoveComparison c, string reason, DateTime now)
    {
        c.Status = MoveComparisonStatus.Failed;
        c.Error = Clip(reason);
        c.UpdatedAt = now;
        c.FinishedAt = now;
    }

    /// <summary>Es geht weiter: der Vermerk ist erledigt (ein endgültiger Grund bleibt stehen).</summary>
    public static void Clear(MoveComparison c)
    {
        if (Count(c) > 0) c.Error = null;
    }

    /// <summary>Kurzer Grund einer Ausnahme: die eigenen Meldungen wörtlich, bei fremden Ausnahmen nur die Art — der volle Text
    /// steht im Log.</summary>
    public static string ReasonOf(Exception ex)
        => ex is InvalidOperationException or ArgumentException ? ex.Message : ex.GetType().Name;

    private static string Clip(string s) => s.Length <= 200 ? s : s[..200];
}
