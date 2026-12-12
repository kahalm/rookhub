namespace RookHub.Api.DTOs.Engines;

public class CreateAnalysisJobRequest
{
    public string? Fen { get; set; }
    public string? Title { get; set; }
    public int TargetDepth { get; set; } = 30;
    public int MultiPv { get; set; } = 3;
    /// <summary>Engine-ID; fehlend = die im Profil hinterlegte Hintergrund-Engine.</summary>
    public string? EngineId { get; set; }
    /// <summary>Knotenziel statt Tiefe (1 000 .. 50 000 000); gesetzt, zählt <see cref="TargetDepth"/> nicht.</summary>
    public long? TargetNodes { get; set; }
}

public class UpdateAnalysisJobRequest
{
    public int? TargetDepth { get; set; }
    public int? MultiPv { get; set; }
    public string? Title { get; set; }
    /// <summary>Andere Engine für diesen Auftrag (z. B. von der Hintergrund- auf eine stärkere Engine).
    /// Ein Wechsel bricht den laufenden Lauf ab und reiht neu ein — das Ergebnis bleibt, die neue Engine
    /// setzt ab der erreichten Tiefe fort (mit kalter Hashtabelle).</summary>
    public string? EngineId { get; set; }
}

/// <summary>Auftrag inkl. Ergebnis: <c>ResultJson</c> ist die letzte Broker-Zeile (opak — das Frontend
/// bildet sie mit derselben Logik ab wie den Live-Stream), <c>Status</c> klein geschrieben.
/// <c>HouseEngine</c> = der Auftrag rechnet auf fremder Rechenzeit (Haus-Engine): Tiefe, Linien und Engine
/// ändert dort nur ein Admin (<see cref="Services.AnalysisJobService.UpdateAsync"/>).</summary>
public record AnalysisJobDto(
    int Id, string Fen, string? Title, string EngineId, int TargetDepth, int MultiPv, string Status,
    int ReachedDepth, string? ResultJson, int SecondsSpent, string? LastError,
    DateTime CreatedAt, DateTime UpdatedAt, DateTime? LastRunAt, DateTime? FinishedAt, string? EvalText = null,
    int CurrentDepth = 0, int CurrentNps = 0, bool HouseEngine = false, long? TargetNodes = null,
    AnalysisJobHiddenDto? Hidden = null);

/// <summary>Nur an Aufträgen, die die Liste sonst ausblendet (<c>GET /api/analysis-jobs?includeHidden=true</c>, 1.108.0):
/// <c>Kind</c> = <c>comparison</c> (Zugvergleich, <c>ComparisonId</c>; <c>LineKind</c> candidate/reply/…, <c>Move</c> UCI),
/// <c>analysis</c>/<c>refine</c> (erster Durchgang/Vertiefung einer Stapel-Analyse), <c>tactic</c> (Taktik-Ernte),
/// <c>prep</c> (Vorausanalyse laufender Ligapartien). <c>Origin</c> der Partie: master/club/league.</summary>
public record AnalysisJobHiddenDto(string Kind, int? ComparisonId = null, int? GameAnalysisId = null, int? Ply = null,
    string? Origin = null, string? LineKind = null, string? Move = null);

/// <summary>Laufender Stand EINES rechnenden Auftrags (Arbeitsspeicher, sekündlich abfragbar) —
/// bewusst winzig, weil die Auftragsliste ihn im Sekundentakt holt.</summary>
/// <summary><c>Nodes</c> = Knoten der zuletzt empfangenen Zeile (0.686.0, Fortschritt der Knotenaufträge).</summary>
/// <remarks>Lebendigkeit (1.147.0, siehe <c>AnalysisJobLiveness</c>): <c>TopDepth</c> = höchste Tiefe dieses
/// Laufs, <c>TopDepthSeconds</c> = seit wann sie steht, <c>Heartbeats</c> = Lebenszeichen des Laufs, <c>SignalAgeSeconds</c> =
/// Sekunden seit dem letzten Byte (null = noch keins).</remarks>
public record AnalysisJobLiveDto(int Id, int Depth, int Nps, int Seconds, long Nodes = 0,
    int TopDepth = 0, int TopDepthSeconds = 0, int Heartbeats = 0, int? SignalAgeSeconds = null);

public class SetBackgroundEngineRequest
{
    /// <summary>Die Engines, auf denen Hintergrund-Auftraege laufen duerfen. Leer/`null` = keine.
    /// MEHRERE sind erlaubt und der Sinn der Sache: je Engine rechnet der Worker einen Auftrag,
    /// also laufen so viele nebeneinander, wie hier stehen.</summary>
    public List<string>? EngineIds { get; set; }
}

/// <summary>Mehrere Stellungen auf einmal vormerken (Mehrfachauswahl in „Gemerkte Stellungen") — eine Tiefe/Linienzahl für alle.</summary>
public class CreateAnalysisJobsBatchRequest
{
    /// <summary>Nullable, weil <c>"fens": null</c> im JSON den Initializer aushebelt — der Service macht daraus 400 statt 500.</summary>
    public List<string>? Fens { get; set; } = new();
    public int TargetDepth { get; set; } = 30;
    public int MultiPv { get; set; } = 3;
    public string? EngineId { get; set; }
}

/// <summary>Ergebnis des Batch-Anlegens: angelegte Aufträge + übersprungene Stellungen mit Grund
/// (<c>invalid</c> = keine legale FEN, <c>duplicate</c> = es gibt schon einen nicht gescheiterten Auftrag
/// zu dieser Stellung, <c>limit</c> = Deckel offener Aufträge erreicht).</summary>
public record AnalysisJobBatchResult(List<AnalysisJobDto> Created, List<AnalysisJobBatchSkipped> Skipped);
public record AnalysisJobBatchSkipped(string Fen, string Reason);

/// <summary>„Tiefe Analyse" (0.686.0): die Stellung auf dem Brett.</summary>
public class DeepAnalysisRequest
{
    public string? Fen { get; set; }
}

/// <summary>Die beiden Aufträge der tiefen Analyse; <c>Lc0</c> fehlt, wenn keine Lc0-Engine angemeldet ist.</summary>
public record DeepAnalysisDto(AnalysisJobDto? Stockfish, AnalysisJobDto? Lc0, int StockfishDepth, long Lc0Nodes);

/// <summary>Ganze Partie auf Lc0 analysieren (0.692.0).</summary>
public class DeepAnalysisGameRequest
{
    public string? Pgn { get; set; }
}
