using System.ComponentModel.DataAnnotations;

namespace RookHub.Api.DTOs.Repertoires;

/// <summary>Anfrage an <c>POST /api/repertoires/{id}/explorer-analysis</c> (Lochfinder und Trainer-Modus
/// „Häufigste zuerst").</summary>
public class ExplorerAnalysisRequestDto
{
    /// <summary><c>"w"</c>/<c>"b"</c> = nur die Kapitel dieser Farbe; <c>null</c> = alle.</summary>
    public string? Color { get; set; }

    /// <summary>Trainingsfarbe je Kapitel (<c>[Black]</c>-Header, getrimmt) — rechnet der Client wie im
    /// Trainer aus (Auto-Erkennung + eigene Festlegung). Fehlendes Kapitel = Weiß, wie im Trainer.</summary>
    public Dictionary<string, string>? ChapterColors { get; set; }

    /// <summary><c>"online"</c> (Standard, explorer.lichess.ovh) oder <c>"local"</c> (eigener Explorer im
    /// Stack, nur wenn <c>LichessExplorer:LocalUrl</c> gesetzt ist).</summary>
    public string? Source { get; set; }

    /// <summary><c>"lichess"</c> (Standard) oder <c>"masters"</c>.</summary>
    public string? Database { get; set; }

    /// <summary>Elo-Stufen der Lichess-Datenbank (0, 1000, 1200, …, 2500).</summary>
    public List<int>? Ratings { get; set; }

    /// <summary>Bedenkzeiten der Lichess-Datenbank (bullet, blitz, rapid, classical, …).</summary>
    public List<string>? Speeds { get; set; }

    /// <summary>Ab diesem Anteil (in Prozent der Partien in der Stellung) ist ein fehlender Gegnerzug
    /// ein Loch. 0,1 bis 50.</summary>
    public double ThresholdPercent { get; set; } = 1.0;

    public bool IncludeHoles { get; set; } = true;

    public bool IncludeLineFrequencies { get; set; }
}

/// <summary>Lochfinder über mehrere Repertoires: dieselbe Auswahl wie im Gesamtbaum (<see cref="MergedTreeRequestDto"/>). <see cref="ExplorerAnalysisRequestDto.Color"/>
/// ist Pflicht, die Kapitelfarben rechnet hier der Server.</summary>
public class SelectionAnalysisRequestDto : ExplorerAnalysisRequestDto
{
    [MaxLength(MergedTreeRequestDto.MaxRepertoireIds)]
    public List<int>? Include { get; set; }

    [MaxLength(MergedTreeRequestDto.MaxRepertoireIds)]
    public List<int>? Exclude { get; set; }

    [MaxLength(MergedTreeRequestDto.MaxRepertoireIds)]
    public List<int>? Only { get; set; }
}

public class ExplorerAnalysisResultDto
{
    /// <summary>Lochfinder über mehrere: so viele Repertoires der Auswahl haben Linien dieser Farbe.</summary>
    public int Repertoires { get; set; }

    /// <summary>Alle nötigen Stellungen sind ausgewertet. Sonst: erneut anfragen — was schon abgefragt
    /// wurde, liegt im Speicher, und der nächste Aufruf macht dort weiter.</summary>
    public bool Complete { get; set; }
    public int PositionsAnalyzed { get; set; }
    public int PositionsPending { get; set; }

    /// <summary>Lichess hat gebremst (429) — die Leitung ruht noch <see cref="RetryAfterSeconds"/>.</summary>
    public bool RateLimited { get; set; }
    public int? RetryAfterSeconds { get; set; }

    /// <summary>Kein Token für den Explorer (weder am Server noch beim Nutzer hinterlegt).</summary>
    public bool TokenMissing { get; set; }
    /// <summary>Lichess hat den Token abgelehnt.</summary>
    public bool TokenInvalid { get; set; }
    /// <summary>Der Explorer war in diesem Aufruf wiederholt nicht erreichbar.</summary>
    public bool FetchFailed { get; set; }

    /// <summary>Nach Häufigkeit absteigend, höchstens 300.</summary>
    public List<RepertoireHoleDto> Holes { get; set; } = new();

    /// <summary>Endstellung einer Linie (die ersten drei FEN-Felder) → wie oft man sie erreicht (0…1).
    /// Nur mit <see cref="ExplorerAnalysisRequestDto.IncludeLineFrequencies"/>.</summary>
    public Dictionary<string, double>? LineFrequencies { get; set; }
}

public class RepertoireHoleDto
{
    /// <summary>Farbe der Kapitel, in denen das Loch liegt (<c>"w"</c>/<c>"b"</c>).</summary>
    public string Color { get; set; } = "w";
    /// <summary>Stellung VOR dem fehlenden Gegnerzug.</summary>
    public string Fen { get; set; } = string.Empty;
    /// <summary>Startstellung der Zugfolge, falls nicht die Grundstellung.</summary>
    public string? StartFen { get; set; }
    /// <summary>Zugfolge (SAN) von der Startstellung bis <see cref="Fen"/>.</summary>
    public List<string> Path { get; set; } = new();
    public string San { get; set; } = string.Empty;
    public string Uci { get; set; } = string.Empty;
    /// <summary>Anteil des Zugs an allen Partien in der Stellung (0…1).</summary>
    public double Share { get; set; }
    /// <summary>Partien mit diesem Zug.</summary>
    public long Games { get; set; }
    /// <summary>Partien in der Stellung.</summary>
    public long PositionGames { get; set; }
    /// <summary>Wie oft man dieses Loch mit dem Repertoire erreicht (0…1).</summary>
    public double Frequency { get; set; }
    public string? Opening { get; set; }
    public string? Eco { get; set; }
}

/// <summary>Welche Explorer-Quellen dieser Server anbietet (<c>GET /api/repertoires/explorer/sources</c>).</summary>
public class ExplorerSourcesDto
{
    public bool Online { get; set; } = true;
    public bool Local { get; set; }
    /// <summary>Elo-Stufen und Bedenkzeiten, für die der lokale Bestand Partien hat.</summary>
    public List<int> LocalRatings { get; set; } = new();
    public List<string> LocalSpeeds { get; set; } = new();
}

/// <summary>Antwort von <c>GET /api/explorer/position</c>: die Zugstatistik EINER Stellung für den
/// Eröffnungs-Explorer auf dem Analysebrett.</summary>
public class ExplorerPositionResultDto
{
    /// <summary><c>ok</c>, <c>tokenMissing</c>, <c>tokenInvalid</c>, <c>rateLimited</c> oder <c>failed</c>.</summary>
    public string Status { get; set; } = "ok";
    public int? RetryAfterSeconds { get; set; }
    public string Source { get; set; } = "online";
    public string Database { get; set; } = "lichess";
    public long Total { get; set; }
    public long White { get; set; }
    public long Draws { get; set; }
    public long Black { get; set; }
    /// <summary>Eröffnung der Stellung selbst (falls der Explorer sie kennt).</summary>
    public string? Opening { get; set; }
    public string? Eco { get; set; }
    /// <summary>Züge nach Häufigkeit, wie der Explorer sie liefert (höchstens 40).</summary>
    public List<ExplorerPositionMoveDto> Moves { get; set; } = new();
}

public class ExplorerPositionMoveDto
{
    public string Uci { get; set; } = string.Empty;
    public string San { get; set; } = string.Empty;
    public long Games { get; set; }
    public long White { get; set; }
    public long Draws { get; set; }
    public long Black { get; set; }
    public int? AverageRating { get; set; }
    /// <summary>Eröffnung NACH diesem Zug.</summary>
    public string? Opening { get; set; }
    public string? Eco { get; set; }
}

/// <summary>Antwort von <c>GET /api/explorer/games</c>: eine Handvoll Partien, die die Stellung
/// erreicht haben (die bestbewerteten, bei Lichess dazu die jüngsten).</summary>
public class ExplorerGamesResultDto
{
    /// <summary>Wie bei <see cref="ExplorerPositionResultDto.Status"/>.</summary>
    public string Status { get; set; } = "ok";
    public int? RetryAfterSeconds { get; set; }
    public List<ExplorerGameDto> Games { get; set; } = new();
}

public class ExplorerGameDto
{
    public string Id { get; set; } = string.Empty;
    public string White { get; set; } = string.Empty;
    public int? WhiteRating { get; set; }
    public string Black { get; set; } = string.Empty;
    public int? BlackRating { get; set; }
    /// <summary><c>white</c>, <c>black</c> oder <c>null</c> = Remis.</summary>
    public string? Winner { get; set; }
    /// <summary><c>yyyy-MM</c>, wo bekannt, sonst das Jahr.</summary>
    public string? Date { get; set; }
    public string? Speed { get; set; }
    /// <summary>Link auf lichess.org — fehlt bei den lokalen Meisterpartien (Lumbra-Datenbank, dort
    /// gibt es die Partie unter dieser Kennung nicht).</summary>
    public string? Url { get; set; }
    /// <summary>Seiteninterner Pfad der Ansicht „Meisterpartie“ (<c>/explorer/game/masters/&lt;id&gt;</c>, 0.980.0) — nur bei
    /// den lokalen Meisterpartien gesetzt, also genau dort, wo <see cref="Url"/> fehlt. Die Partie selbst liefert
    /// <c>GET /api/explorer/master-games/{id}</c>.</summary>
    public string? Path { get; set; }
}

/// <summary>Antwort von <c>GET /api/explorer/master-games/{id}</c>: eine Meisterpartie des lokalen Explorers zum Nachspielen.</summary>
public class ExplorerMasterGameDto
{
    public string Id { get; set; } = string.Empty;
    /// <summary>PGN mit Kopfzeilen (Event, Site, Date, Round, White, Black, Result, Elo), ohne Kommentare.</summary>
    public string Pgn { get; set; } = string.Empty;
}

/// <summary>Antwort von <c>GET /api/explorer/paths</c>: die häufigsten Zugfolgen von der Grundstellung zu einer Stellung
/// (lokaler Explorer, <see cref="RookHub.Api.Services.Engines.ExplorerPathFinder"/>).</summary>
public class ExplorerPathsResultDto
{
    /// <summary>Eröffnungsname des Explorers für die Zielstellung oder den letzten benannten Zug davor.</summary>
    public ExplorerOpeningDto? Opening { get; set; }
    /// <summary>Partien in der Zielstellung (Weiß + Remis + Schwarz).</summary>
    public long Games { get; set; }
    /// <summary>Höchstens 10, nach <c>EstGames</c> absteigend.</summary>
    public List<ExplorerPathDto> Paths { get; set; } = new();
    /// <summary>Erweiterte Stellungen.</summary>
    public int Searched { get; set; }
    /// <summary>Abfragen an den Explorer (Treffer im Arbeitsspeicher zählen nicht).</summary>
    public int Queries { get; set; }
    /// <summary>Antworten, die aus dem Speicher kamen statt vom Explorer (Knoten der Suche samt Zielstellung, 24-h-Speicher
    /// bzw. 1-h-Schlüssel des Lochfinders) — nur zur Information (0.727.3): eine Fortsetzungsrunde kommt damit weiter.</summary>
    public int Cached { get; set; }
    /// <summary>Abfragen bis zum ersten gefundenen Weg (Messung des Gewichts, nicht in der Antwort); <c>null</c> = keiner.</summary>
    [System.Text.Json.Serialization.JsonIgnore]
    public int? QueriesToFirstPath { get; set; }
    /// <summary>Budget (Abfragen oder Zeit) erreicht — es kann weitere Zugfolgen geben.</summary>
    public bool Truncated { get; set; }
    /// <summary>Der Explorer hat nicht geantwortet.</summary>
    public bool Failed { get; set; }
    /// <summary>Partien derselben Stellung mit der ANDEREN Seite am Zug — nur gefragt, wenn die Zielstellung weniger als
    /// <c>ExplorerPathFinder.OtherSideProbeBelow</c> (1000) Partien hat oder keine Zugfolge gefunden wurde (sonst <c>null</c>). Meist hat dann jemand die Seite am Zug falsch eingestellt.</summary>
    public long? OtherSideGames { get; set; }
}

public class ExplorerOpeningDto
{
    public string? Eco { get; set; }
    public string Name { get; set; } = "";
}

public class ExplorerPathDto
{
    /// <summary>Englische SAN.</summary>
    public List<string> Moves { get; set; } = new();
    /// <summary>UCI (Rochade als e1g1).</summary>
    public List<string> Uci { get; set; } = new();
    /// <summary>Geschätzte Partien, die genau dieser Zugfolge folgen: Partien(Grundstellung) · Π Anteil.</summary>
    public long EstGames { get; set; }
    /// <summary>Anteil an den Partien der Zielstellung (0..1).</summary>
    public double Share { get; set; }
}
