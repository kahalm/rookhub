using System.ComponentModel.DataAnnotations;

namespace RookHub.Api.Models;

public class BookPuzzle
{
    public int Id { get; set; }

    [Required, MaxLength(300)]
    public string LineId { get; set; } = string.Empty;

    [Required, MaxLength(200)]
    public string BookFileName { get; set; } = string.Empty;

    /// <summary>FK auf <see cref="Models.Book"/>. Nullable für Altbestand (Backfill via Migration).</summary>
    public int? BookId { get; set; }
    public Book? Book { get; set; }

    [Required, MaxLength(20)]
    public string Round { get; set; } = string.Empty;

    [Required]
    public string Fen { get; set; } = string.Empty;

    [Required]
    public string Moves { get; set; } = string.Empty;

    /// <summary>
    /// Halbzug-Index, ab dem das Training startet (der per ChessBase-[%tqu] markierte Zug).
    /// <see cref="Fen"/> + <see cref="Moves"/> enthalten die KOMPLETTE Partie; beim Lösen wird
    /// bis <c>moves[StartPly]</c> (Setup) vorgespult, gelöst wird ab <c>moves[StartPly+1]</c>.
    /// 0 = kein Trainingsmarker (klassisch: moves[0] Setup, lösen ab moves[1]).
    /// </summary>
    public int StartPly { get; set; }

    [MaxLength(300)]
    public string? Title { get; set; }

    [MaxLength(200)]
    public string? Chapter { get; set; }

    /// <summary>Einleitungs-/Erklärkommentar der Linie. LONGTEXT (keine Längenbegrenzung mehr — Chessable-
    /// Intro-/Erklärlinien können mehrere Tausend Zeichen lang sein; früher varchar(5000) → abgeschnitten).</summary>
    public string? Comment { get; set; }

    /// <summary>
    /// Pro-Zug-Kommentare der Hauptlinie als JSON-Objekt <c>{ "plyIndex": "text" }</c>. Der Schlüssel
    /// ist der 0-basierte Halbzug-Index in <see cref="Moves"/>, NACH dessen Zug der Kommentar in der
    /// PGN steht; <c>-1</c> = Einleitungskommentar vor dem ersten Zug. Null/leer, wenn das Buch keine
    /// Zug-Kommentare hat. Wird beim Durchspielen/Review im Frontend Schritt für Schritt angezeigt.
    /// (LONGTEXT — keine Längenbegrenzung, ganze Bücher können sehr ausführlich kommentiert sein.)
    /// </summary>
    public string? MoveComments { get; set; }

    /// <summary>
    /// Pro-Zug-Board-Annotationen (Chessable <c>[%cal]</c>-Pfeile / <c>[%csl]</c>-Feld-Markierungen)
    /// als JSON-Objekt <c>{ "plyIndex": [{ "o": "d8", "d": "g8", "b": "green" }, …] }</c>. Schlüssel-
    /// Konvention wie <see cref="MoveComments"/> (0-basierter Halbzug, -1 = Einleitung); <c>d</c> fehlt bei
    /// reinen Feld-Markierungen. Beim Durchspielen/Review aufs Brett gezeichnet. LONGTEXT, null = keine.
    /// </summary>
    public string? MoveShapes { get; set; }

    /// <summary>
    /// Von Chessable geduldete Alternativzüge (softFail → <c>[%alt …]</c> im Quell-PGN) als JSON-Objekt
    /// <c>{ "plyIndex": ["uci", …] }</c>. Schlüssel-Konvention wie <see cref="MoveComments"/> (0-basierter
    /// Halbzug in <see cref="Moves"/>), Werte sind UCI-Züge (SAN→UCI beim Import umgesetzt, Anknüpfpunkt =
    /// Stellung VOR dem Hauptzug). Der Kurs-/Puzzle-Solver erkennt sie: statt „falsch" wird der Zug als
    /// gleichwertige Alternative angezeigt, zurückgenommen und weiter auf den Hauptzug gewartet. Der
    /// Repertoire-Trainer nutzt weiterhin das <c>[%alt]</c> im PGN-Baum direkt. LONGTEXT, null = keine.
    /// </summary>
    public string? AltMoves { get; set; }

    [MaxLength(50)]
    public string? Difficulty { get; set; }

    public int? BookRating { get; set; }

    [MaxLength(200)]
    public string? Tags { get; set; }

    /// <summary>
    /// Vorberechnete, gestufte Lösungstipps (1=Motiv, 2=Figur/Bereich, 3=erster Zug) als JSON-Objekt,
    /// sprach-keyed: <c>{ "de": [h1,h2,h3], "en": [...], "hr": [...] }</c>. Per LLM beim Import/Reprocess
    /// erzeugt (siehe <see cref="HintGenerationService"/>), null wenn noch nicht generiert. LONGTEXT.
    /// </summary>
    public string? HintsJson { get; set; }

    /// <summary>Version des Tipp-Generators, mit dem <see cref="HintsJson"/> erzeugt wurde
    /// (0 = noch keine Tipps). Erlaubt späteres Neu-Generieren unabhängig von <c>Book.ImportVersion</c>.</summary>
    public int HintsVersion { get; set; }

    /// <summary>Vom Admin als „dumme/schlechte Tipps" markiert (Review-Flag fürs gezielte Neu-Generieren).
    /// Per Button im Solver gesetzt; rein redaktionell, beeinflusst die Anzeige der Tipps nicht.</summary>
    public bool HintsFlagged { get; set; }

    /// <summary>
    /// „Ausgemustert": Wird nicht mehr in den Zufalls-Pools (Daily/Random/Blind) gezogen.
    /// Gesetzt z. B. wenn ein Admin das Tagespuzzle für ein Datum neu generiert — das bis dahin
    /// gezogene Puzzle soll danach nie wieder als Tages-/Zufallspuzzle erscheinen. Direkter Aufruf
    /// per Id, Buch-Navigation (next/random im Buch) und persistierte Vergangenheits-Zuordnungen
    /// bleiben unberührt.
    /// </summary>
    public bool Retired { get; set; }

    /// <summary>
    /// „Info-/Erklärlinie": eine aus Chessable importierte Variante, die nur der Erklärung dient
    /// (Chessable <c>IsInfo=1</c> → piratechess emittiert den <c>[%info]</c>-Marker im PGN). Solche
    /// Linien werden <b>nicht als Quiz abgefragt</b>: sie erscheinen in keinem Zufalls-/Tagespuzzle-Topf,
    /// zählen nicht zum Kurs-Fortschritt (Total/„X gelöst"/100 %) und sind im sequenziellen Kurs-Modus
    /// nur zum Durchklicken da. Wird beim Import aus dem <c>[%info]</c>-Marker gesetzt.
    /// </summary>
    public bool IsInfoOnly { get; set; }

    /// <summary>
    /// Auswahl-/Felderfrage statt Zugaufgabe (1.176.0): geprüftes JSON aus der PGN-Kopfzeile <c>[RookHubQuiz]</c>
    /// (<see cref="Services.Courses.BookQuizHeader"/>; Chessly SAN_/VANILLA_/SPOTTER_QUIZ über RepCheck). Das Frontend spielt das
    /// Vorspiel bis <see cref="StartPly"/> vor und stellt dann die Frage; gelöst = erste Wahl richtig. LONGTEXT, null = keine.
    /// </summary>
    public string? Quiz { get; set; }

    /// <summary>
    /// Chessable-Linien-Id (oid) der Quell-Linie, sofern aus Chessable importiert (piratechess gibt sie
    /// als PGN-Header <c>[ChessableOid]</c> mit). Erlaubt der RepCheck-Extension, den Import-Fortschritt
    /// eines Kurses linien-genau auf chessable.com zu overlayen (welche Linie ist schon auf RookHub).
    /// null bei Nicht-Chessable-Quellen bzw. Alt-Importen (erst nach Re-Fetch/Aktualisieren gefüllt).
    /// </summary>
    public string? ChessableOid { get; set; }

    /// <summary>
    /// Herkunfts-Markierung der Linie. <c>null</c> = normale/vollwertige Linie (getGame bzw. jeder
    /// echte PGN-Import). <c>"review"</c> = aus einer gespeicherten Chessable-<c>getReview</c>-Antwort
    /// als Lücken-Füller gebaut (siehe <see cref="Services.ChessableReviewLineService.MergeIntoCourseAsync"/>).
    /// <para>Der Vorrang-Mechanismus hängt an diesem Feld: wird ein <c>oid</c> tatsächlich per getGame
    /// importiert, ERSETZT die getGame-Version eine bestehende <c>"review"</c>-Linie in-place
    /// (Moves/Alt/Comments/Shapes/StartPly, Source auf <c>null</c>), statt sie zu duplizieren. Eine
    /// <c>"review"</c>-Linie zählt aber ansonsten als vollwertig gecacht: <c>GetImportedOidsAsync</c>
    /// führt sie als importiert (Overlay-✓) und der getGame-Crawl holt sie NICHT erneut — getReview und
    /// getGame sind für die Linie gleichwertig (nur „schwierige Züge" fehlen), ein Re-Fetch bringt
    /// keinen Mehrwert. Review füllt also Lücken und überschreibt nie eine bestehende Linie.</para>
    /// </summary>
    [MaxLength(16)]
    public string? Source { get; set; }

    /// <summary>
    /// Die Partie, aus der die Aufgabe geerntet wurde (Taktik-Ernte, Wunsch 2026-10-05: „vom Puzzle zur Partie
    /// springen"): <c>"club:{LeagueClubGame.Id}:{Halbzug}"</c> oder <c>"own:{SavedGame.Id}:{Halbzug}"</c>; der Halbzug
    /// ist die Stellung nach dem Fehler (Löser am Zug). <c>null</c> = keine Partie (Chessable-Linien) oder keine Seite
    /// dafür (Meisterpartien haben keine eigene Partie-Seite).
    /// </summary>
    [MaxLength(40)]
    public string? SourceGame { get; set; }

    /// <summary>
    /// Vermerk „Warum diese Aufgabe“ (1.001.0, nur Kurs „Persönliche Taktiken“): sprachneutrales JSON aus
    /// <see cref="Services.Courses.PersonalTacticsWhy"/> — Motivstelle der Partie + Art des Treffers; das Frontend übersetzt.
    /// <c>null</c> = kein Vermerk (andere Kurse, oder eine Bestandslinie, die sich nicht mehr zuordnen ließ).
    /// </summary>
    [MaxLength(600)]
    public string? Why { get; set; }
}
