using RookHub.Api.DTOs.Chessable;

namespace RookHub.Api.Services.Chessable;

/// <summary>
/// Fortschritt EINES laufenden Aktualisieren-Laufs (Kurse oder Repertoires eines Nutzers), gehalten vom
/// <see cref="ReprocessLauncher"/> (Singleton, nur im Speicher). Der Lauf meldet erst die Zahl der veralteten
/// Datensätze (<see cref="Begin"/>), dann vor jedem Datensatz, wie viele schon fertig sind (<see cref="Advance"/>). Der Status-Endpunkt
/// gibt beides mit, damit das Banner statt des Knopfs „Update läuft – noch N von M" zeigt — auch nach einem
/// Neuladen der Seite. Ein Neustart der API beendet den Lauf und damit auch diese Anzeige.
/// </summary>
public sealed class ReprocessRun
{
    private int _total;
    private int _done;

    /// <summary>Zahl der veralteten Datensätze, die dieser Lauf durchgeht (0 = noch nicht ermittelt).</summary>
    public int Total => Volatile.Read(ref _total);

    /// <summary>Davon schon abgearbeitet (aufbereitet, eingereiht oder übersprungen).</summary>
    public int Done => Math.Min(Volatile.Read(ref _done), Total);

    public void Begin(int total) => Volatile.Write(ref _total, Math.Max(0, total));

    /// <summary>So viele Datensätze sind fertig (der Lauf ruft es vor jedem mit dessen Index, danach mit der Gesamtzahl).</summary>
    public void Advance(int done) => Volatile.Write(ref _done, Math.Max(0, done));

    /// <summary>Trägt den laufenden Lauf (oder keinen) in die Status-Antwort ein.</summary>
    public static ReprocessStatusDto ApplyTo(ReprocessStatusDto status, ReprocessRun? run)
    {
        status.Running = run != null;
        status.RunTotal = run?.Total ?? 0;
        status.RunDone = run?.Done ?? 0;
        return status;
    }
}
