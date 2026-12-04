using System.ComponentModel.DataAnnotations;

namespace RookHub.Api.Models;

/// <summary>
/// Ein importiertes Puzzle-Buch (aus einer PGN-Datei). Gruppiert mehrere
/// <see cref="BookPuzzle"/> und legt fest, in welchen Pools (Daily/Random/Blind)
/// die Puzzles dieses Buchs ausgewählt werden dürfen.
/// </summary>
public class Book
{
    public int Id { get; set; }

    /// <summary>Eindeutiger Dateiname der Quelle, z. B. "1001 Deadly Checkmates.pgn".</summary>
    [Required, MaxLength(200)]
    public string FileName { get; set; } = string.Empty;

    /// <summary>
    /// Besitzer eines persönlichen Buchs (z. B. ein selbst aus Chessable importierter Kurs).
    /// <c>null</c> = globales/Admin-Buch (klassisches Verhalten, Sichtbarkeit via Gruppen).
    /// Ist es gesetzt, sieht NUR dieser User das Buch als Kurs (zusätzlich zu Admins).
    /// </summary>
    public int? OwnerUserId { get; set; }

    [Required, MaxLength(200)]
    public string DisplayName { get; set; } = string.Empty;

    [MaxLength(50)]
    public string? Difficulty { get; set; }

    /// <summary>Schwierigkeit 1–10 (wie in der schach-bot books.json), optional.</summary>
    public int? Rating { get; set; }

    /// <summary>Empfohlene Elo-Spanne (von/bis) für die Puzzles dieses Buchs, optional.</summary>
    public int? MinElo { get; set; }
    public int? MaxElo { get; set; }

    [MaxLength(200)]
    public string? Tags { get; set; }

    [MaxLength(2000)]
    public string? Description { get; set; }

    /// <summary>Art des Buchs fürs Trainingsziel-Routing: Puzzle-Buch → Kurszeit zählt in die
    /// Kategorie „Puzzles"; Studienbuch → Kategorie „Buch/Kurs". Default Puzzle (klassisches Verhalten).</summary>
    public BookKind Kind { get; set; } = BookKind.Puzzle;

    /// <summary>
    /// Themen-Tags dieses Buchs (CSV der Theme-Keys „opening/middlegame/endgame/tactics/other",
    /// z. B. "tactics" oder "tactics,endgame"). Steuern die Themen-Aufschlüsselung der Kurszeit im
    /// Trainingsziele-Tracker: die Zeit eines Kurs-Versuchs wird gleichmäßig auf die gesetzten Themen
    /// aufgeteilt. <c>null</c>/leer = Default „Taktik" (jedes Buch ist standardmäßig Taktik).
    /// Bearbeitbar vom Admin (alle Bücher) bzw. dem Besitzer eines persönlichen Kurses.
    /// </summary>
    [MaxLength(100)]
    public string? Themes { get; set; }

    /// <summary>Für das deterministische Tagespuzzle nutzbar.</summary>
    public bool ForDaily { get; set; }

    /// <summary>Für /randompuzzle nutzbar.</summary>
    public bool ForRandom { get; set; }

    /// <summary>Für /blindpuzzle nutzbar.</summary>
    public bool ForBlind { get; set; }

    /// <summary>
    /// Auf der Kinderseite als Kurs angeboten (<c>GET /api/kids/courses</c>). Setzt nur ein Admin in der
    /// Bücherverwaltung — und öffnet damit die Aufgaben des Buchs OHNE Anmeldung, auch ohne
    /// <see cref="IsPublic"/> (wie die Pool-Flags: eine bewusste Freigabe). Kalkulationsbücher bleiben
    /// trotz Flag draußen.
    /// </summary>
    public bool ForKids { get; set; }

    /// <summary>Eigene Titel auf KidHub je Sprache, JSON <c>{"de":"…","en":"…"}</c> (<see cref="Services.Kids.KidsTitles"/>);
    /// <c>null</c> = der Buchname. Der Name in RookHub bleibt davon unberuehrt.</summary>
    public string? KidsTitles { get; set; }

    /// <summary>
    /// „Kalkulationsbuch": die Linien dieses Buchs werden NICHT abgefragt, sondern als reine
    /// Stellungen (FEN + optionaler Kommentar) zum Durchrechnen serviert. Der Kurs öffnet dann
    /// statt des Solvers den Kalkulations-Modus (<c>/courses/{id}/calc</c>): Brett bleibt strikt
    /// eingefroren, der Nutzer klickt seine Varianten für BEIDE Seiten ein und legt damit einen
    /// eigenen Analysebaum an (<see cref="CalculationTree"/>). Eine „Lösung" gibt es in diesem
    /// Modus nicht — gespeicherte <c>BookPuzzle.Moves</c> werden weder ausgeliefert noch angezeigt.
    /// Default false (klassisches Verhalten).
    /// <para>Geschaltet wird das Flag auf der KURS-Detailseite von dem, der den Kurs verwaltet
    /// (Besitzer oder Admin) — <c>PUT /api/courses/{bookId}/calculation</c>. Es ist bewusst KEIN
    /// Admin-Schalter der Bücherverwaltung: wer die Stellungen einfügt, entscheidet auch, wie sie
    /// serviert werden.</para>
    /// </summary>
    public bool IsCalculation { get; set; }

    /// <summary>
    /// Öffentlich = ohne Registrierung als Kurs nutzbar. Ist es gesetzt, darf JEDER (auch anonym,
    /// ohne Login) diesen Kurs über den Direkt-Link öffnen und durchspielen; der Fortschritt eines
    /// anonymen Besuchers wird nur lokal im Browser gehalten (zählt nicht in Bestenlisten/Ziele).
    /// Vom Admin je Buch im Bücher-/Kurs-Tab umschaltbar. Default false (klassisches Verhalten:
    /// Sichtbarkeit nur via Gruppen/Besitzer/Teilen).
    /// </summary>
    public bool IsPublic { get; set; }

    /// <summary>
    /// Optionaler Kurz-Alias für einen öffentlichen Kurs (nur relevant bei <see cref="IsPublic"/>):
    /// erreichbar über die Kurz-URL <c>/{slug}</c> (z. B. <c>/mate1</c>), die auf den Kurs
    /// weiterleitet. Klein geschrieben, <c>[a-z0-9-]</c>, eindeutig; null = kein Alias.
    /// </summary>
    [MaxLength(40)]
    public string? PublicSlug { get; set; }

    /// <summary>
    /// Roh-PGN dieses Buchs (<see cref="BookSource.SourcePgn"/>) — per Tabellensplitting in derselben
    /// Zeile gespeichert, aber NICHT Teil von <see cref="Book"/>, damit kein <c>.Include(bp =&gt; bp.Book)</c>
    /// mehr den (mehrere MB großen) Text mitlädt. Beim Anlegen IMMER <c>Source = new BookSource { … }</c>
    /// setzen (<c>AppDbContext</c> wirft sonst). Beim Laden gefüllt mit <c>.Include(b =&gt; b.Source)</c> —
    /// ohne Include <c>null</c>, solange die BookSource nicht ohnehin im selben Kontext getrackt ist (Fixup);
    /// darum nur dort inkludieren, wo der Text wirklich gebraucht wird. Regeln und Fallen: siehe
    /// <see cref="BookSource"/>.
    /// <para><b>NIEMALS</b> <c>= new()</c> als Initialisierer: jedes ohne Include geladene Buch bekäme eine
    /// ungetrackte leere Source, die DetectChanges als Added aufnimmt — relational ein
    /// <c>UPDATE Books SET SourcePgn = NULL</c>, also Datenverlust beim nächsten SaveChanges.</para>
    /// </summary>
    public BookSource Source { get; set; } = null!;

    /// <summary>
    /// Version der Import-Pipeline (<see cref="Services.ImportPipeline"/>), mit der die Puzzles
    /// dieses Buchs zuletzt aufbereitet wurden. <c>&lt; CurrentVersion</c> ⇒ „veraltet", über den
    /// Reprocess-Knopf neu aufbereitbar. Default 0 = Altbestand.
    /// </summary>
    public int ImportVersion { get; set; }

    /// <summary>
    /// Wann der „Aktualisieren"-Lauf dieses veraltete Chessable-Buch zuletzt aus dem Linien-Cache erneuern wollte
    /// und KEINE einzige seiner Linien dort fand (<c>CourseCacheRebuild.RebuildAsync</c>). Gilt, solange
    /// es nicht jünger ist als <see cref="UpdatedAt"/> (<see cref="Services.StaleContentRule.ActionForBook"/>): dann
    /// zählt der Status das Buch nicht mehr als aktualisierbar, sondern als „braucht Re-Import" — sonst verspricht
    /// das Banner bei jedem Aufruf ein Aktualisieren, das der Lauf jedes Mal überspringt (gemeldet 2026-10-05:
    /// 19 Kurse aus der Zeit vor dem Cache, 14.09.). Ein neuer Import (RepCheck) setzt <see cref="UpdatedAt"/> und
    /// hebt die Markierung damit auf; der Lauf versucht markierte Bücher trotzdem weiter.
    /// </summary>
    public DateTime? CacheMissAt { get; set; }

    /// <summary>
    /// Die QUELLSPRACHE der Kommentare dieses Kurses (ISO-Kuerzel, „und" = nicht bestimmbar), Ausgangspunkt
    /// jeder Kurs-Uebersetzung (<see cref="CommentSet.BookPuzzleId"/>). <c>null</c> = noch nie gefragt:
    /// bestimmt wird beim ersten Uebersetzungslauf ueber eine Stichprobe der Kommentare
    /// (<c>CourseTranslationService.EnsureSourceLanguageAsync</c>) und dann hier festgehalten.
    /// Eine spaetere Korrektur macht vorhandene Uebersetzungen NICHT ungueltig.
    /// </summary>
    [MaxLength(8)]
    public string? CommentLanguage { get; set; }

    /// <summary>
    /// E-Book, aus dem dieser persönliche Kurs entstand („Als Kurs anlegen“, <see cref="Services.Ebooks.EbookCourseBuilder"/>).
    /// Ein zweiter Lauf desselben Besitzers für dasselbe E-Book legt keinen neuen Kurs an, sondern aktualisiert diesen
    /// (Wunsch 2026-12-04). Bewusst KEIN Fremdschlüssel: wird das E-Book gelöscht, bleibt der Kurs, wie er ist.
    /// <c>null</c> = kein E-Book-Kurs (oder Altbestand, dessen Herkunft sich nicht eindeutig bestimmen ließ).
    /// </summary>
    public int? SourceEbookId { get; set; }

    /// <summary>SHA-256 (hex) des PGN, aus dem der E-Book-Kurs zuletzt gebaut wurde — gleicher Hash beim nächsten Lauf
    /// heißt „Kurs ist aktuell“, es wird nichts geschrieben. <c>null</c> = noch nie verglichen.</summary>
    [MaxLength(64)]
    public string? SourceContentHash { get; set; }

    public DateTime CreatedAt { get; set; }
    public DateTime UpdatedAt { get; set; }

    public List<BookPuzzle> Puzzles { get; set; } = new();
}
