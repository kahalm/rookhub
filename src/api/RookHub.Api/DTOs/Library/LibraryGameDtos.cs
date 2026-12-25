using RookHub.Api.DTOs.Games;

namespace RookHub.Api.DTOs.Library;

/// <summary>
/// Eine Zeile der Bestandssuche — bewusst OHNE das PGN.
///
/// <para>Der Rohbestand hat 130 000 Zeilen mit zusammen 338 MB Partietext. Was die Auswahl braucht,
/// steht in den Zahlen daneben: wer gegen wen, wie lang, wie dicht kommentiert, von wem, in welcher
/// Sprache. Die Zuege selbst gehen erst mit, wenn jemand die Partie anfordert — und dann in die
/// Analyse, nicht in den Browser.</para>
/// </summary>
public class LibraryGameDto
{
    public int Id { get; set; }
    public string? White { get; set; }
    public string? Black { get; set; }
    public int? WhiteElo { get; set; }
    public int? BlackElo { get; set; }
    public string? Result { get; set; }
    public string? Event { get; set; }
    public DateOnly? PlayedOn { get; set; }
    /// <summary>Das Jahr, auch wenn das PGN nur das Jahr kennt (dann ist <see cref="PlayedOn"/> leer).</summary>
    public int? PlayedYear { get; set; }
    public string? Eco { get; set; }
    public int? PlyCount { get; set; }

    public string? Annotator { get; set; }
    /// <summary>Wie viele HALBZUEGE einen Kommentar tragen — die Zahl, die ueber die Eignung entscheidet.</summary>
    public int? CommentedPlies { get; set; }
    public int? CommentChars { get; set; }
    public string? Languages { get; set; }
    /// <summary>Eignungsnote 0–100 (<c>GuessSuitability</c>); Vorgabe-Sortierung der Suche.</summary>
    public int? Score { get; set; }
    public string? SourceTitle { get; set; }

    /// <summary>Diese Partie liegt schon im KURATIERTEN Bestand — jeder kann sie sofort spielen.</summary>
    public bool InPool { get; set; }
    /// <summary>Der Aufrufer hat sie bereits angefordert; <c>GameAnalysisId</c> zeigt auf seine Analyse.</summary>
    public bool Requested { get; set; }
    /// <summary>Die spielbare Analyse — die eigene angeforderte oder die des kuratierten Bestands.</summary>
    public int? GameAnalysisId { get; set; }
}

/// <summary>„Anschauen" einer Meisterpartie (0.567.0): das PGN aus Hauptvariante und Kommentaren in <see cref="Language"/>.</summary>
public class LibraryGameViewDto
{
    public int Id { get; set; }
    public string Pgn { get; set; } = string.Empty;
    /// <summary>Die Sprache der Kommentare, die kommt (<c>null</c> = aus dem PGN, nicht bestimmt).</summary>
    public string? Language { get; set; }
    /// <summary>Alle Sprachen, in denen es Kommentare gibt.</summary>
    public List<string> Languages { get; set; } = [];
}

/// <summary>Eine Seite der Bestandssuche.</summary>
public class LibraryGamePageDto
{
    public List<LibraryGameDto> Items { get; set; } = new();
    /// <summary>Gesamtzahl der Treffer — die Suche zeigt sie, damit man weiss, ob es sich lohnt,
    /// weiter einzugrenzen.</summary>
    public int Total { get; set; }
    public int Page { get; set; }
    public int PageSize { get; set; }
    /// <summary>Wörter der Eingabe, die nicht gefiltert haben: zu kurz oder Stoppwort des Volltext-Index. Besteht die Eingabe
    /// nur aus Stoppwörtern, ist die Seite leer, und hier steht, woran es liegt.</summary>
    public List<string> Ignored { get; set; } = new();
    /// <summary>Kein suchbares Wort in der Eingabe, aber mindestens ein Stoppwort: es wurde nicht gesucht, die Seite ist leer.</summary>
    public bool OnlyCommonWords { get; set; }
}

/// <summary>
/// Die Filter der Meisterpartien-Suche (<c>GET /api/library-games/search</c>, 1.038.0). Alle optional; leer = der ganze
/// Bestand, nach der Eignungsnote sortiert.
/// </summary>
public class LibraryGameSearchQuery
{
    /// <summary>Freitext über Spieler, Turnier und Kommentator (Wortanfänge, jedes Wort Pflicht).</summary>
    public string? Q { get; set; }
    /// <summary>Spielername — egal ob mit Weiß oder Schwarz. Mehrere Wörter: jedes in Weiß ODER Schwarz („Carlsen Anand“
    /// findet die Partien der beiden gegeneinander).</summary>
    public string? Player { get; set; }
    /// <summary>Turnier bzw. Veranstaltung (<c>[Event]</c>).</summary>
    public string? Event { get; set; }
    public int? YearFrom { get; set; }
    public int? YearTo { get; set; }
    /// <summary><c>white</c> | <c>black</c> | <c>draw</c> (oder die PGN-Form <c>1-0</c>/<c>0-1</c>/<c>1/2-1/2</c>).</summary>
    public string? Result { get; set; }
    /// <summary>ECO-Code oder -Präfix (<c>B90</c>, <c>B9</c>, <c>B</c>) oder -Bereich (<c>B20-B99</c>).</summary>
    public string? Eco { get; set; }
    /// <summary><c>best</c> (Vorgabe: Eignungsnote), <c>newest</c>, <c>oldest</c>.</summary>
    public string? Sort { get; set; }
    public int Page { get; set; } = 1;
    public int PageSize { get; set; } = 25;
}

/// <summary>Eine Seite der Meisterpartien-Suche.</summary>
public class LibraryGameSearchPageDto
{
    public List<LibraryGameDto> Items { get; set; } = new();
    public int Total { get; set; }
    public int Page { get; set; }
    public int PageSize { get; set; }
    /// <summary>Eingaben, die NICHT gefiltert haben (Wörter unter drei Zeichen, über dem Deckel, unlesbarer ECO-Code) — die
    /// Seite sagt es, statt still mehr zu zeigen, als gefragt war.</summary>
    public List<string> Ignored { get; set; } = new();
    /// <summary>Weiter als bis hier blättert die Suche nicht (<see cref="Total"/> zählt trotzdem alles) — dann eingrenzen.</summary>
    public int MaxPage { get; set; }
}

/// <summary>Warum eine Anforderung abgelehnt wurde — dieselben Gruende wie beim Einwurf, plus
/// „gibt es nicht".</summary>
public static class LibraryRequestReason
{
    public const string NotFound = "not-found";
    public const string TooManyOpen = "too-many-open";
    public const string NoEngine = "no-engine";
    public const string InvalidPgn = "invalid-pgn";
}

/// <summary>Ergebnis einer Anforderung: die (neue oder schon vorhandene) Analyse, oder ein Grund.</summary>
public record LibraryRequestResult(GameAnalysisDto? Analysis, string? Reason, bool AlreadyPlayable);

/// <summary>„Frag die Kommentare" (0.536.0): Treffer der semantischen Suche, je Partie die passendsten Stellen.</summary>
public class LibrarySemanticPageDto
{
    /// <summary>Ein Embedding-Modell ist eingerichtet — ohne gibt es diese Suche nicht.</summary>
    public bool Available { get; set; }
    /// <summary>So viele Textstücke sind eingebettet (0 = der Bestand wurde noch nicht vorbereitet).</summary>
    public long Indexed { get; set; }
    public List<LibrarySemanticHitDto> Items { get; set; } = new();
}

public class LibrarySemanticHitDto
{
    public LibraryGameDto Game { get; set; } = new();
    /// <summary>Die passendsten Stücke dieser Partie, bestes zuerst.</summary>
    public List<LibrarySemanticMatchDto> Matches { get; set; } = new();
}

public class LibrarySemanticMatchDto
{
    /// <summary>Erster kommentierter Halbzug des Stücks (−1 = Einleitung) — dorthin springt die Partie.</summary>
    public int FromPly { get; set; }
    public string Text { get; set; } = string.Empty;
    /// <summary>Ähnlichkeit 0..1 (1 − Kosinus-Abstand).</summary>
    public double Score { get; set; }
}

/// <summary>„Ähnliche Meisterpartien" (0.543.0) zu einer gespeicherten Partie (<c>GET /api/games/{id}/similar</c>,
/// <c>…/shared/{token}/similar</c>).</summary>
public class SimilarGamesDto
{
    /// <summary>Eröffnungsname aus dem PGN der Partie (<c>[Opening]</c> bzw. chess.coms <c>[ECOUrl]</c>), sonst <c>null</c>.</summary>
    public string? Opening { get; set; }
    /// <summary>So viele Halbzüge teilt die ähnlichste Meisterpartie (0 = keine gefunden).</summary>
    public int SharedPlies { get; set; }
    /// <summary>Diese Züge, nummeriert („1.e4 c6 2.d4 d5 3.f3").</summary>
    public string? SharedLine { get; set; }
    public List<SimilarGameDto> Items { get; set; } = new();
}

public class SimilarGameDto
{
    /// <summary>Die Meisterpartie — wie in der Bestandssuche, ohne Züge, mit <c>inPool</c>/<c>requested</c>.</summary>
    public LibraryGameDto Game { get; set; } = new();
    public int SharedPlies { get; set; }
    /// <summary>Der letzte gemeinsame Zug („3...dxe4").</summary>
    public string? LastSharedMove { get; set; }
    /// <summary>Der Zug des Meisters an der Abzweigung („4.Nc3"); <c>null</c>, wenn seine Zeile dort endet.</summary>
    public string? MasterMove { get; set; }
    /// <summary>Der Zug der eigenen Partie an derselben Stelle („4.fxe4").</summary>
    public string? GameMove { get; set; }
}

/// <summary>Eine Explorer-Partie zum Nachspielen und Raten (1.137.0, <c>GET /api/explorer-games/{source}/{id}</c>).</summary>
public class ExplorerGameDto
{
    public string Source { get; set; } = "";
    public string Id { get; set; } = "";
    public string Pgn { get; set; } = "";
    public ExplorerGameGuessDto Guess { get; set; } = new();
}

/// <summary>Wie weit die Partie als Punktepartie ist: im Rohbestand (<see cref="LibraryGameId"/>) und, wenn schon
/// angefordert, die Analyse samt Stand (<c>pending</c>/<c>running</c>/<c>done</c>/<c>failed</c>).</summary>
public class ExplorerGameGuessDto
{
    public int? LibraryGameId { get; set; }
    /// <summary>Die Fassung im Rohbestand trägt Kommentare.</summary>
    public bool Annotated { get; set; }
    public int? GameAnalysisId { get; set; }
    public string? AnalysisStatus { get; set; }
}

/// <summary>Eine Partie aus der Lichess-Kontosuche (1.137.0).</summary>
public record LichessUserGameDto(string Id, string White, int? WhiteRating, string Black, int? BlackRating,
    string? Winner, string? Speed, DateTime? PlayedAt, string? Opening);

/// <summary>Ergebnis der Lichess-Kontosuche: <c>found=false</c> = kein Konto mit diesem Namen.</summary>
public class LichessUserSearchDto
{
    public string User { get; set; } = "";
    public bool Found { get; set; }
    public List<LichessUserGameDto> Games { get; set; } = new();
}
