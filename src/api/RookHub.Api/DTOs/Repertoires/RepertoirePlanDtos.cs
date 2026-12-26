namespace RookHub.Api.DTOs.Repertoires;

/// <summary>Ein Kapitel in der Kapitelwahl der Seite „Pläne“. <c>Color</c> = trainierte Seite (<c>w</c>/<c>b</c>).</summary>
public sealed record PlanChapterInfoDto(string Name, int Lines, string Color);

public sealed class PlanChaptersDto
{
    public string RepertoireName { get; set; } = "";
    public List<PlanChapterInfoDto> Chapters { get; set; } = new();
}

/// <summary>Ein Halbzug einer Linie: SAN (englisch, ohne Zeichen), Felder und die Figurenstellung DANACH (erstes FEN-Feld).</summary>
public sealed record PlanMoveDto(string San, string From, string To, string Fen);

public sealed record PlanLineDto(int GameIndex, string Name, List<PlanMoveDto> Moves);

/// <summary>
/// Ein Zug der trainierten Seite, je Stellung davor einmal gezählt. <c>Origin</c> = Ausgangsfeld der Figur in der
/// Grundstellung (<c>g8</c> = der Springer von g8, wo er auch gerade steht), <c>Piece</c> = ihr Buchstabe (<c>P N B R Q K</c>),
/// <c>Ply</c> = Index des Zugs in der Linie, <c>First</c> = erster Zug dieser Figur, <c>Lines</c> = Linien durch diese Stellung.
/// </summary>
public sealed record PlanEventDto(string Origin, string Piece, string San, int Ply, bool First, List<int> Lines);

/// <summary>Eine Stelle als Beleg: Linie, Halbzug (die Stellung NACH ihm ist gemeint) und wie viele Linien dort durchlaufen.</summary>
public sealed record PlanSpotDto(int Line, int Ply, int Lines);

/// <summary>
/// Eine vorgeschlagene Merkregel. <c>Kind</c>: <c>where</c> (Zug, wenn Merkmal), <c>order</c> (<c>San</c> erst nach <c>Other</c>),
/// <c>reply</c> (auf <c>Other</c> folgt <c>San</c>), <c>pair</c> (nach <c>Other</c> kommt <c>San</c> sofort oder einen Zug später).
/// <para><c>Level</c>: ab welcher Stellung des Reglers „mehr / weniger Vorschläge“ sie erscheint (−2 streng … 2 großzügig,
/// 0 = Vorgabe; 99 = unter allen Schwellen, nur bei gespeicherten Regeln).</para>
/// <para>Zahlen je Art: <c>where</c> Hits/Total = Stellungen mit dem Merkmal, in denen der Zug kommt / alle mit dem Merkmal,
/// <c>Missed</c> = Stellungen mit dem Zug ohne das Merkmal. <c>order</c> Hits/Total = Linien mit der Reihenfolge / Linien mit
/// <c>San</c>, <c>Base</c> = Linien mit <c>Other</c>. <c>reply</c> Hits/Total = Stellungen. <c>pair</c> Hits/Total = Linien mit dem
/// Paar / Linien mit <c>Other</c>, <c>Base</c> = Linien mit <c>San</c>.</para>
/// </summary>
public sealed class PlanRuleDto
{
    /// <summary>Kennung der Regel, stabil über Änderungen am Repertoire; daran hängt das Speichern.</summary>
    public string Key { get; set; } = "";
    /// <summary>Gleiche Entscheidung, andere Formulierung (nur <c>where</c>): Regeln einer Gruppe sind Alternativen.</summary>
    public string Group { get; set; } = "";
    public string Kind { get; set; } = "";
    public string? Origin { get; set; }
    public string? Piece { get; set; }
    public string San { get; set; } = "";
    public string? Other { get; set; }
    /// <summary>Merkmal der Stellung (nur <c>where</c>): Seite <c>m</c> (eigene) / <c>o</c> (Gegner), dann <c>:O-O</c>, <c>:O-O-O</c>,
    /// <c>:K</c> (König noch auf dem Ausgangsfeld) oder Figur + Feld (<c>o:Pf4</c>); <c>z:Nf3</c> = der Gegner hat gerade das gespielt.</summary>
    public string? Feature { get; set; }
    public bool Negated { get; set; }
    public int Hits { get; set; }
    public int Total { get; set; }
    public int Missed { get; set; }
    public int Base { get; set; }
    public int Level { get; set; }
    /// <summary>Stimmt, sagt aber wenig (der Zug kommt ohnehin fast immer) oder liegt knapp über der Schwelle.</summary>
    public bool Weak { get; set; }
    public List<PlanSpotDto> Evidence { get; set; } = new();
    public List<PlanSpotDto> Exceptions { get; set; } = new();
    /// <summary>Gegenprobe (nur <c>where</c>): Merkmal fehlt, anderer Zug.</summary>
    public List<PlanSpotDto> Counter { get; set; } = new();
    /// <summary>Was sonst gespielt wird (SAN).</summary>
    public List<string> Otherwise { get; set; } = new();
}

/// <summary>Alles, was die Seite „Pläne“ für ein Kapitel braucht. Gerechnet beim Aufruf aus der PGN, nichts davon ist gespeichert.</summary>
public sealed class PlanChapterDto
{
    public string Chapter { get; set; } = "";
    public string Color { get; set; } = "b";
    /// <summary>Halbzüge, die alle Linien gemeinsam haben; Regeln zählen erst danach.</summary>
    public int CommonPlies { get; set; }
    /// <summary>Linien, die nicht mitgerechnet sind: eigene Startstellung, kein lesbarer Zug.</summary>
    public int SkippedLines { get; set; }
    /// <summary>Das Kapitel hat mehr Linien als gerechnet werden.</summary>
    public bool Truncated { get; set; }
    public List<PlanLineDto> Lines { get; set; } = new();
    public List<PlanEventDto> Events { get; set; } = new();
    public List<PlanRuleDto> Rules { get; set; } = new();
}

/// <summary>Merkregel festhalten: <c>Dismissed</c> = verwerfen, sonst übernehmen; <c>Text</c> = eigener Wortlaut.</summary>
public sealed record SavePlanRuleRequest(string? Chapter, string? Key, bool Dismissed = false, string? Text = null, string? Note = null);

/// <summary>Eine festgehaltene Merkregel. <c>Rule</c> trägt Zahlen, Belege und Ausnahmen von HEUTE.</summary>
public sealed class SavedPlanRuleDto
{
    public int Id { get; set; }
    public string Key { get; set; } = "";
    public bool Dismissed { get; set; }
    public string? Text { get; set; }
    public string? Note { get; set; }
    public DateTime UpdatedAt { get; set; }
    public PlanRuleDto? Rule { get; set; }
}
