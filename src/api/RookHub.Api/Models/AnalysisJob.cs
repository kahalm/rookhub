using System.ComponentModel.DataAnnotations;

namespace RookHub.Api.Models;

public enum AnalysisJobStatus
{
    /// <summary>Wartet auf eine freie Hintergrund-Engine.</summary>
    Queued = 0,
    /// <summary>Stream zum Broker offen, Engine rechnet.</summary>
    Running = 1,
    /// <summary>Unterbrochen (Live-Analyse hat Vorrang, Stream abgerissen, API-Neustart) — wird fortgesetzt.</summary>
    Paused = 2,
    /// <summary>Zieltiefe erreicht (oder Ziel unter das Erreichte gesenkt).</summary>
    Done = 3,
    /// <summary>Endgültig gescheitert (Engine nicht mehr registriert, Token weg).</summary>
    Failed = 4,
}

/// <summary>
/// Hintergrund-Analyseauftrag: „analysiere diese Stellung bis Tiefe N mit K Linien, sobald die
/// Hintergrund-Engine frei ist". Wird vom <c>AnalysisJobWorker</c> über den Lichess-Broker abgearbeitet
/// — pausiert, sobald der Nutzer live über eine externe Engine rechnet, und läuft nach einer Ruhephase
/// weiter. Das Ergebnis ist die letzte Broker-Zeile (<c>{time, depth, nodes, pvs}</c>) als opakes JSON,
/// das das Frontend mit derselben Abbildung wie die Live-Analyse anzeigt.
/// Anpassungs-Regeln (Service): Tiefe ↑ setzt einen fertigen Auftrag wieder in die Queue; Tiefe ↓ unter
/// das Erreichte = fertig; Linien ↓ kürzen das Ergebnis ohne Neustart; Linien ↑ starten die Suche neu,
/// das alte Ergebnis bleibt sichtbar, bis die neue Suche dessen Tiefe überholt.
/// </summary>
public class AnalysisJob
{
    public int Id { get; set; }

    public int UserId { get; set; }
    public AppUser? User { get; set; }

    [Required, MaxLength(120)]
    public string Fen { get; set; } = string.Empty;

    /// <summary>Optionaler Name („Sizilianisch, Kritische Stellung"); Anzeige in der Auftragsliste.</summary>
    [MaxLength(200)]
    public string? Title { get; set; }

    /// <summary>
    /// Wessen Lichess-Token und Engine-Registrierung der Worker benutzt, wenn es nicht der Besitzer
    /// des Auftrags ist; <c>null</c> = <see cref="UserId"/>. Gesetzt bei Partien, die ueber die
    /// Punktepartie eingeworfen wurden und auf der Haus-Engine rechnen.
    ///
    /// <para>Bewusst getrennt vom Besitzer, statt den Auftrag einfach dem Haus-Konto zu geben:
    /// Deckel (<see cref="Services.AnalysisJobService.MaxOpenJobsPerUser"/>, nicht fuer Admins), Trimmer, die Auftragsliste
    /// und die Sekundenanzeige haengen alle an <see cref="UserId"/>. Liefe der Auftrag unter dem Haus-Konto,
    /// teilten sich ALLE Einwerfer die offenen Plaetze dieses einen Kontos — einer koennte damit alle anderen aussperren,
    /// und in der Auftragsliste des Admins staenden fremde Partien.</para>
    /// </summary>
    public int? EngineOwnerUserId { get; set; }

    /// <summary>Lichess-Engine-ID (eei_…), auf der der Auftrag rechnet — beim Anlegen die Hintergrund-Engine.</summary>
    [Required, MaxLength(64)]
    public string EngineId { get; set; } = string.Empty;

    /// <summary>
    /// Wurde <see cref="EngineId"/> ausdrücklich genannt (von Hand gewählt, Lc0, „RookHub Gross")? Dann bleibt der Auftrag dort, auch
    /// wenn die Engine nicht (mehr) in der Hintergrund-Liste steht. <c>false</c> = RookHub hat die Engine aus der Liste zugeteilt oder
    /// den Auftrag umgehängt: fällt sie aus der Liste, geht er auf eine der übrigen (<c>AnalysisJobRebalancer</c>).
    /// </summary>
    public bool EngineChosen { get; set; }

    public int TargetDepth { get; set; }

    /// <summary>Knotenziel statt Tiefenziel (<c>null</c> = Tiefe gilt). Für Engines, deren „Tiefe" nichts über den
    /// Aufwand sagt (Lc0: wenige Iterationen, aber Millionen Knoten): der Auftrag geht mit <c>nodes</c> statt
    /// <c>depth</c> an die Engine und gilt als fertig, sobald die Engine das Ziel meldet. <see cref="TargetDepth"/>
    /// bleibt dann nur gespeichert und zählt nicht.</summary>
    public long? TargetNodes { get; set; }

    /// <summary>Zwischenstände einer Knotenanalyse je Schwelle (10k, 20k, …), siehe <see cref="Services.NodeSteps"/>; <c>null</c> = keine
    /// (Tiefenauftrag oder <c>AnalysisJobs:SnapshotStepNodes</c> = 0). Wandert mit dem Ergebnis in <see cref="GameAnalysisPosition.NodeStepsJson"/>.</summary>
    public string? NodeStepsJson { get; set; }

    public int MultiPv { get; set; }

    public AnalysisJobStatus Status { get; set; } = AnalysisJobStatus.Queued;

    /// <summary>Tiefe des gespeicherten Ergebnisses. Eine Fortsetzung übernimmt nur Zeilen ≥ dieser Tiefe.</summary>
    public int ReachedDepth { get; set; }

    /// <summary>Letzte übernommene Broker-Zeile (opak, LONGTEXT) — null bis zur ersten Zeile.</summary>
    public string? ResultJson { get; set; }

    /// <summary>Bewertung der Hauptvariante als Text („+0.35", „#-3") — abgeleitet aus <see cref="ResultJson"/>,
    /// aber SEPARAT gespeichert: Listen (Auftragsseite, gemerkte Stellungen) zeigen nur diesen Wert und müssen
    /// dafür nicht die (bis 256 KB großen) Roh-Zeilen aller Aufträge laden.</summary>
    [MaxLength(16)]
    public string? EvalText { get; set; }

    /// <summary>Aufeinanderfolgende Läufe OHNE Tiefenfortschritt. Ein Stream, der deterministisch vor der
    /// Zieltiefe endet (Matt-/Patt-Stellung, vom Broker abgelehnte Arbeit), liefe sonst ewig in der
    /// 30-s-Wiederholung; ab <see cref="AnalysisJob.MaxFruitlessAttempts"/> gilt der Auftrag als gescheitert.
    /// Jeder Lauf mit Fortschritt setzt den Zähler zurück.</summary>
    public int FruitlessAttempts { get; set; }

    /// <summary>So viele ergebnislose Läufe in Folge, dann Failed.</summary>
    public const int MaxFruitlessAttempts = 3;

    /// <summary>Aufsummierte Rechenzeit über alle Läufe (Sekunden).</summary>
    public int SecondsSpent { get; set; }

    /// <summary>Tiefe der zuletzt EMPFANGENEN Zeile — auch wenn sie flacher ist als <see cref="ReachedDepth"/>.
    /// Nach einer Fortsetzung rechnet die Engine erst wieder von Tiefe 1 hoch; ohne diesen Wert stünde die
    /// Anzeige minutenlang still, obwohl sie längst arbeitet („rechnet bei 12, Ergebnis von 29").</summary>
    public int CurrentDepth { get; set; }

    /// <summary>Suchtempo der zuletzt empfangenen Zeile (Knoten/Sekunde) — reine Anzeige.</summary>
    public int CurrentNps { get; set; }

    [MaxLength(500)]
    public string? LastError { get; set; }

    /// <summary>Frühestens ab hier erneut versuchen (Backoff nach Broker-Fehlern); null = sofort.</summary>
    public DateTime? NextAttemptAt { get; set; }

    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
    /// <summary>Letzter Suchstart — der zuletzt gelaufene Auftrag hat die warme Hashtabelle („sticky").</summary>
    public DateTime? LastRunAt { get; set; }
    public DateTime? FinishedAt { get; set; }

    /// <summary>
    /// Hintergrundarbeit (seit 0.523.0, heute: die Vertiefung einer Partie-Analyse). Eine Engine nimmt solche
    /// Auftraege erst, wenn kein normaler mehr wartet (<c>AnalysisJobService.PickNextForEngineAsync</c>) — sonst
    /// stuende der schnelle erste Durchgang einer neuen Partie hinter der Vertiefung einer alten.
    /// </summary>
    public bool Background { get; set; }

    /// <summary>
    /// Hintergrundarbeit des STAPELS (Meister-, Vereins- und Liga-Partien, <c>GameAnalysisOrigins.IsBatch</c>; 0.817.1).
    /// Innerhalb der Hintergrundarbeit kommt sie nach der Vertiefung eigener Partien — 21.10.2026: die Vertiefung von
    /// Partie 117 stand sonst hinter rund hundert Liga-Stellungen, die früher angelegt waren. Am Auftrag selbst statt
    /// über die Stellungen ermittelt: auf <c>GameAnalysisPositions.AnalysisJobId</c> lag damals kein Index (1,2 Mio. Zeilen;
    /// seit A4-016 gibt es ihn, das Merkmal am Auftrag erspart die Verknüpfung trotzdem).
    /// </summary>
    public bool Batch { get; set; }

    /// <summary>Strenge Rangfolge der Engine-Warteschlange (0.918.0, siehe <see cref="JobPriority"/>): kleiner zuerst.</summary>
    public JobPriority Priority { get; set; }

    /// <summary>
    /// Vorausanalyse einer laufenden Ligapartie der eigenen Mannschaft (1.034.0, <c>ClubBroadcastPreAnalysis</c>): die Stellung
    /// wird schon WÄHREND der Übertragung gerechnet, mit Tiefe und Linien der späteren Vertiefung. Das fertige Ergebnis bleibt
    /// stehen und dient als Quelle des Stellungs-Caches (<c>GameAnalysisPositionCache</c>), bis die Partie in der
    /// Vereins-Datenbank ist und ihre Analyse es übernimmt; ein noch offener Auftrag wird von dieser Analyse übernommen statt
    /// doppelt gerechnet. In keiner Auftragsliste, zählt nicht gegen Deckel und Trimmer; aufgeräumt nach
    /// <c>LiveBoards:PreAnalysis:RetentionHours</c>. Bleibt auch nach der Übernahme gesetzt (die Stufe steigt dann).
    /// </summary>
    public bool Prep { get; set; }
}

/// <summary>
/// Rangfolge der Analyse-Aufträge (Wunsch 2026-11-09: „mach ihn ruhig streng"). Eine Engine nimmt immer den Auftrag mit
/// der kleinsten Stufe; eine niedrigere kommt erst dran, wenn in allen höheren nichts mehr wartet. Gesetzt beim Anlegen
/// (<see cref="JobPriorities"/>), nie nachträglich verschoben.
/// </summary>
public enum JobPriority : byte
{
    /// <summary>Jemand sitzt davor: „Analysieren", Live-Engine, erster Durchgang einer eigenen Partie.</summary>
    Interactive = 0,
    /// <summary>Jemand wartet auf das Ergebnis: Vertiefung eigener Partien, Fehler-Vergleiche einer Vereinspartie mit
    /// angeforderter Zusammenfassung.</summary>
    Waiting = 1,
    /// <summary>Neue Vereinspartien (Analyse jünger als <see cref="JobPriorities.ClubNewDays"/> Tage): Analyse, Vertiefung,
    /// Fehler-Vergleiche.</summary>
    ClubNew = 2,
    /// <summary>Ältere Vereinspartien — vor allem der Nachtrag der Fehler-Vergleiche.</summary>
    ClubBackfill = 3,
    /// <summary>Liga-Partien (Bestand).</summary>
    League = 4,
    /// <summary>Meisterpartien der Bibliothek (Bestand).</summary>
    Master = 5,
    /// <summary>Vorausanalyse laufender Ligapartien der eigenen Mannschaft (1.034.0, <see cref="AnalysisJob.Prep"/>): nur, wenn
    /// sonst gar nichts wartet. Übernimmt die Analyse der fertigen Partie den Auftrag, bekommt er deren Stufe.</summary>
    LivePrep = 6,
}

public static class JobPriorities
{
    /// <summary>So lange gilt die Analyse einer Vereinspartie als neu.</summary>
    public const int ClubNewDays = 14;

    /// <summary>Stufe für Stapel-Arbeit einer Partie-Analyse (Meister-, Vereins-, Liga-Partie).</summary>
    public static JobPriority ForBatch(GameAnalysisOrigin origin, DateTime analysisCreatedAt, DateTime now) => origin switch
    {
        GameAnalysisOrigin.League => JobPriority.League,
        GameAnalysisOrigin.Library => JobPriority.Master,
        _ => ForClub(analysisCreatedAt, now),
    };

    public static JobPriority ForClub(DateTime analysisCreatedAt, DateTime now) =>
        now - analysisCreatedAt <= TimeSpan.FromDays(ClubNewDays) ? JobPriority.ClubNew : JobPriority.ClubBackfill;

    /// <summary>Vorgabe, wenn der Aufrufer keine Stufe nennt.</summary>
    public static JobPriority Default(bool background, bool batch) =>
        !background ? JobPriority.Interactive : batch ? JobPriority.ClubBackfill : JobPriority.Waiting;
}
