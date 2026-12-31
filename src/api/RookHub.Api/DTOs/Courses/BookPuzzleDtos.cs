namespace RookHub.Api.DTOs.Courses;

public class RecordBookAttemptDto
{
    public bool Solved { get; set; }
    public int TimeSeconds { get; set; }
    /// <summary>Höchste in diesem Versuch angesehene Tipp-Stufe (0–3).</summary>
    public int HintsUsed { get; set; }

    /// <summary>Spielweise: "training" (Brett eingefroren bzw. höhere Visualisierungsstufe) oder
    /// "easy" (Figuren normal ziehbar). Fehlt sie oder ist sie unbekannt → "training".</summary>
    /// BEWUSST ohne Längenbegrenzung: ein unbekannter Wert soll auf "training" zurückfallen, nicht
    /// den ganzen Versuch mit 400 abweisen (die Spaltenlänge sichert das Modell).
    public string? Mode { get; set; }

    /// <summary>Startmarke des heutigen Tagespuzzles (<see cref="BookPuzzleDto.StartToken"/>, A2-014): mit gültiger
    /// Marke wertet der Server die Zeit selbst (Serveruhr), ohne zählt eine Tageslösung ohne Rang.</summary>
    [System.ComponentModel.DataAnnotations.MaxLength(2048)]
    public string? StartToken { get; set; }
}

public class RecordAnonymousBookAttemptDto : RecordBookAttemptDto
{
    /// <summary>Anonyme Geräte-/Sitzungs-ID (gleiche wie bei Standard-Puzzle/Endless).</summary>
    public string SessionId { get; set; } = string.Empty;
}

public class ClaimBookSessionDto
{
    public string SessionId { get; set; } = string.Empty;
}

/// <summary>Body für das „Track solves" eines per Link geteilten Puzzles. <c>Solved</c>=true nur bei
/// sauberer Erstlösung, sonst false (Fehlzug/Aufgeben/Reset). <c>SessionId</c> nur für anonyme Besucher
/// (eingeloggte werden über das Token identifiziert). Pro Besucher zählt nur der erste Versuch.</summary>
public class RecordSharedAttemptDto
{
    public bool Solved { get; set; }
    public string? SessionId { get; set; }
    /// <summary>Höchste angesehene Tipp-Stufe (0–3) beim Erstversuch; serverseitig auf 0–3 geklemmt.</summary>
    public int HintsUsed { get; set; }
}

/// <summary>Aggregierte „Track solves"-Zähler eines geteilten Puzzles (Erstversuch je Besucher).</summary>
public class SharedPuzzleCountsDto
{
    public int Solved { get; set; }
    public int Failed { get; set; }
    /// <summary>Gelöste Erstversuche aufgeschlüsselt nach genutzter Tipp-Stufe: Index 0 = ohne Tipp,
    /// 1/2/3 = mit so vielen Tipps. Summe entspricht <see cref="Solved"/>.</summary>
    public List<int> SolvedByHints { get; set; } = new() { 0, 0, 0, 0 };
}

public class BookSolverDto
{
    public string Name { get; set; } = string.Empty;
    public string? DiscordId { get; set; }
    public string? DiscordUsername { get; set; }
    public int TimeSeconds { get; set; }
    /// <summary>Höchste angesehene Tipp-Stufe (0–3) über alle Versuche bis einschließlich des ersten Solves; > 0 = mit Tipps gelöst.</summary>
    public int HintsUsed { get; set; }
    /// <summary>Fehlversuche (Fehlzug/Mouseslip-Zurücknahme/Restart) vor dem ersten Solve — je einer ein rotes ✗ in der Anzeige.</summary>
    public int WrongAttempts { get; set; }
    /// <summary>Spielweise des ersten Solves ("training"/"easy"); Altbestand liefert "training".</summary>
    public string Mode { get; set; } = Models.SolveMode.Training;
}

public class BookPuzzleResultsDto
{
    /// <summary>Anzahl eingeloggter (namentlicher) Löser.</summary>
    public int SolvedCount { get; set; }
    /// <summary>Anzahl anonymer Löser (distinct Sessions), die gelöst haben.</summary>
    public int AnonymousSolvedCount { get; set; }
    public int AttemptCount { get; set; }
    /// <summary>Eingeloggte Löser, die im Modus „training" gelöst haben (Altbestand zählt hier);
    /// zusammen mit <see cref="EasyCount"/> ergibt das <see cref="SolvedCount"/>.</summary>
    public int TrainingCount { get; set; }
    /// <summary>Eingeloggte Löser, die im Modus „easy" gelöst haben.</summary>
    public int EasyCount { get; set; }
    public List<BookSolverDto> Solvers { get; set; } = new();

    /// <summary>Discord-Verknüpfung der Löser entfernen — für anonyme Aufrufer (S4-001,
    /// <c>BotRequestSignature.ResolveDiscordAccess</c>). Das DTO wird je Abruf frisch gebaut.</summary>
    public void RemoveDiscordLinks()
    {
        foreach (var s in Solvers) { s.DiscordId = null; s.DiscordUsername = null; }
    }
}

// --- Tagespuzzle-Leaderboards (Monats-Ladder + Hall of Fame) ------------------------
// Gemeinsame Wertungsregel: nur ERSTVERSUCH-Lösungen zählen (gaming-sicher, identisch zur
// Solver-Regel in GetResultsAsync). Punkte/Tag = 10 fürs Lösen + Tages-Rang-Bonus nach
// Erstversuch-Zeit (🥇 +5 / 🥈 +3 / 🥉 +1). Ein „Gold" = Tag als schnellster Erstversuch-Löser.

/// <summary>Ein Spieler in der Monats-Wertung des Tagespuzzles.</summary>
public class DailyLadderEntryDto
{
    public string Name { get; set; } = string.Empty;
    public string? DiscordId { get; set; }
    public string? DiscordUsername { get; set; }
    /// <summary>Gesamtpunkte im Zeitraum (10 je Erstversuch-Lösung + Rang-Bonus 5/3/1).</summary>
    public int Points { get; set; }
    /// <summary>Im Erstversuch gelöste Tagespuzzles im Zeitraum.</summary>
    public int Solved { get; set; }
    /// <summary>Tage als schnellster Erstversuch-Löser (🥇).</summary>
    public int Golds { get; set; }
}

/// <summary>Monats-Wertung des Tagespuzzles (absteigend nach Punkten).</summary>
public class DailyLadderDto
{
    /// <summary>Abgefragter Zeitraum als <c>yyyy-MM</c>.</summary>
    public string Period { get; set; } = string.Empty;
    public List<DailyLadderEntryDto> Entries { get; set; } = new();

    /// <summary>Discord-Verknüpfung entfernen — für anonyme Aufrufer (siehe <see cref="BookPuzzleResultsDto.RemoveDiscordLinks"/>).</summary>
    public void RemoveDiscordLinks()
    {
        foreach (var e in Entries) { e.DiscordId = null; e.DiscordUsername = null; }
    }
}

/// <summary>Ein Eintrag in einer all-time Hall-of-Fame-Kategorie.</summary>
public class HallOfFameEntryDto
{
    public string Name { get; set; } = string.Empty;
    public string? DiscordId { get; set; }
    public string? DiscordUsername { get; set; }
    /// <summary>Wert der Kategorie (gelöste Dailies bzw. 🥇-Tage).</summary>
    public int Value { get; set; }
}

/// <summary>Schnellste je im Erstversuch gelöste Tagespuzzle-Lösung.</summary>
public class FastestSolveDto
{
    public string Name { get; set; } = string.Empty;
    public string? DiscordId { get; set; }
    public string? DiscordUsername { get; set; }
    public int TimeSeconds { get; set; }
    /// <summary>UTC-Datum, an dem dieses Puzzle das Tagespuzzle war (<c>yyyy-MM-dd</c>).</summary>
    public string Date { get; set; } = string.Empty;
}

/// <summary>All-time-Bestenlisten rund ums Tagespuzzle.</summary>
public class DailyHallOfFameDto
{
    public List<HallOfFameEntryDto> MostSolved { get; set; } = new();
    public List<HallOfFameEntryDto> MostGolds { get; set; } = new();
    public FastestSolveDto? Fastest { get; set; }

    /// <summary>Discord-Verknüpfung entfernen — für anonyme Aufrufer (siehe <see cref="BookPuzzleResultsDto.RemoveDiscordLinks"/>).</summary>
    public void RemoveDiscordLinks()
    {
        foreach (var e in MostSolved.Concat(MostGolds)) { e.DiscordId = null; e.DiscordUsername = null; }
        if (Fastest != null) { Fastest.DiscordId = null; Fastest.DiscordUsername = null; }
    }
}

public class BookPuzzleDto
{
    public int Id { get; set; }
    /// <summary>Nur am HEUTIGEN Tagespuzzle für Angemeldete (A2-014): signierte Startmarke, die der Client beim
    /// Ergebnis zurückschickt (<see cref="RecordBookAttemptDto.StartToken"/>); sonst <c>null</c>.</summary>
    public string? StartToken { get; set; }
    public string LineId { get; set; } = string.Empty;
    public string BookFileName { get; set; } = string.Empty;
    public string? BookTitle { get; set; }
    public string Round { get; set; } = string.Empty;
    public string Fen { get; set; } = string.Empty;
    public string Moves { get; set; } = string.Empty;
    /// <summary>Halbzug-Index des Trainingsstarts; lösen ab moves[StartPly+1] (siehe BookPuzzle).</summary>
    public int StartPly { get; set; }
    public string? Title { get; set; }
    public string? Chapter { get; set; }
    public string? Comment { get; set; }
    /// <summary>
    /// Pro-Zug-Kommentare der Hauptlinie: Schlüssel = 0-basierter Halbzug-Index in <see cref="Moves"/>,
    /// NACH dessen Zug der Kommentar steht (<c>-1</c> = Einleitung vor dem ersten Zug). Null, wenn keine.
    /// Das Frontend zeigt sie beim Durchspielen/Review passend zum aktuellen Zug an.
    /// </summary>
    public Dictionary<int, string>? MoveComments { get; set; }
    /// <summary>
    /// Pro-Zug-Board-Annotationen (Chessable-Pfeile/Feld-Markierungen) als ROHER JSON-String
    /// <c>{ "ply": [{ "o": "d8", "d": "g8", "b": "green" }, …] }</c> (Schlüssel wie <see cref="MoveComments"/>).
    /// Wird 1:1 aus <c>BookPuzzle.MoveShapes</c> durchgereicht; das Frontend parst und zeichnet ihn im Review.
    /// </summary>
    public string? MoveShapes { get; set; }
    /// <summary>
    /// Von Chessable geduldete Alternativzüge (softFail → <c>[%alt]</c>) als ROHER JSON-String
    /// <c>{ "ply": ["uci", …] }</c> (Schlüssel wie <see cref="MoveComments"/>, Werte UCI). Das Frontend
    /// parst ihn; der Solver erkennt einen Alt-Zug, zeigt „auch eine Alternative", nimmt ihn zurück und
    /// wartet weiter auf den Hauptzug. 1:1 aus <c>BookPuzzle.AltMoves</c> durchgereicht. Null = keine.
    /// </summary>
    public string? AltMoves { get; set; }
    public string? Difficulty { get; set; }
    public int? BookRating { get; set; }
    public string? Tags { get; set; }
    /// <summary>
    /// Vorberechnete, gestufte Lösungstipps, sprach-keyed (<c>{"de":[h1,h2,h3],"en":[…],"hr":[…]}</c>).
    /// Null/leer, wenn noch keine Tipps generiert wurden. Das Frontend wählt die aktive UI-Sprache
    /// (Fallback en→de) und deckt Stufe 1→3 progressiv auf.
    /// </summary>
    public Dictionary<string, List<string>>? Hints { get; set; }

    /// <summary>Admin-Review-Flag: Tipps wurden als „dumm/schlecht" markiert (siehe <c>BookPuzzle.HintsFlagged</c>).</summary>
    public bool HintsFlagged { get; set; }

    /// <summary>„Info-/Erklärlinie" (Chessable <c>IsInfo</c>): nur zum Durchklicken, wird nicht als Quiz
    /// abgefragt (siehe <c>BookPuzzle.IsInfoOnly</c>). Das Frontend schaltet solche Einträge im
    /// sequenziellen Kurs-Modus auf reines Durchspielen statt Lösen-Logik.</summary>
    public bool IsInfoOnly { get; set; }

    /// <summary>Auswahl-/Felderfrage (1.176.0) als rohes JSON (siehe <c>BookPuzzle.Quiz</c>); <c>null</c> = gewöhnliche Linie.
    /// Das Frontend stellt die Frage nach dem Vorspiel bis <see cref="StartPly"/>.</summary>
    public string? Quiz { get; set; }

    /// <summary>Die Partie, aus der die Aufgabe geerntet wurde (siehe <c>BookPuzzle.SourceGame</c>); <c>null</c> = keine.</summary>
    public BookPuzzleSourceGameDto? SourceGame { get; set; }

    /// <summary>„Warum diese Aufgabe“ (persönliche Taktik-Kurse, siehe <c>BookPuzzle.Why</c>); <c>null</c> = kein Vermerk.</summary>
    public BookPuzzleWhyDto? Why { get; set; }

    /// <summary>Aufgabe aus einer eigenen Partie: zum Teilen erst den Token holen (<c>POST /api/book-puzzles/{id}/share-link</c>) —
    /// die blanke Nummer öffnet sie nur mit Leserecht am Buch.</summary>
    public bool NeedsShareLink { get; set; }

    /// <summary>Darf der Aufrufer das Buch ab hier durchlaufen (<c>/next</c>, <c>/random</c>)? <c>null</c> = an diesem Endpunkt
    /// nicht bestimmt (Kurs, Offline-Buch, Tagespuzzle).</summary>
    public bool? CanBrowseBook { get; set; }

    // --- Kurs-Übersetzung (0.547.0, nur mit ?lang= an den Kurs-Endpunkten, siehe CourseCommentLocalizer) ---

    /// <summary>Übersetzter Linien-Titel; <c>null</c> = keine (aktuelle) Übersetzung. <see cref="Title"/> bleibt
    /// das Original — angezeigt wird <c>titleLabel ?? title</c>.</summary>
    public string? TitleLabel { get; set; }
    /// <summary>Übersetzter Kapitelname; <c>null</c> = keine. <see cref="Chapter"/> bleibt das Original, weil es
    /// im Frontend ein SCHLÜSSEL ist (Filter, Routen, Umbenennen, Kapitel-PGN).</summary>
    public string? ChapterLabel { get; set; }
    /// <summary>Sprache, in der die Texte TATSÄCHLICH kommen: die gewünschte, wenn mindestens eine Stelle
    /// übersetzt ausgeliefert wird, sonst die Quellsprache des Kurses (<c>null</c> = nie bestimmt).</summary>
    public string? CommentLanguage { get; set; }
    /// <summary>Welche Sprachen es für diese Linie gibt — die QUELLE zuerst (die Oberfläche nennt sie
    /// „Original"), danach alphabetisch. <c>null</c> ohne <c>?lang=</c>.</summary>
    public List<string>? CommentLanguages { get; set; }
    /// <summary>Mindestens eine ausgelieferte Stelle ist maschinell übersetzt — die Oberfläche kennzeichnet das.</summary>
    public bool CommentMachine { get; set; }
}

/// <summary>Verweis von einer geernteten Aufgabe auf ihre Partie: <c>Kind</c> = <c>club</c> (<c>/club-games/{id}</c>) oder
/// <c>own</c> (<c>/games/{id}</c>), <c>Ply</c> = Halbzug, auf den die Partie springt.</summary>
public class BookPuzzleSourceGameDto
{
    public string Kind { get; set; } = string.Empty;
    public int Id { get; set; }
    public int Ply { get; set; }
}

/// <summary>
/// Sprachneutraler Vermerk „Warum diese Aufgabe“ einer Linie des Kurses „Persönliche Taktiken“ (1.001.0, Wunsch 2026-11-22):
/// die Motivstelle der Partie und die Art des Treffers — das Frontend baut daraus den Satz in der UI-Sprache
/// (<c>book.why.*</c>). Gespeichert als JSON in <c>BookPuzzle.Why</c>, gebaut von <c>PersonalTacticsWhy</c>.
/// </summary>
public sealed class BookPuzzleWhyDto
{
    /// <summary>Halbzug der Motivstelle (Stellung VOR dem Zug, 0-basiert wie die Analyse).</summary>
    public int Ply { get; set; }
    /// <summary>Die Seite, die das Motiv hatte.</summary>
    public bool White { get; set; }
    /// <summary><c>missedTactic</c>, <c>allowedTactic</c>, <c>missedMate</c>, <c>playedMate</c>, <c>forcedMate</c>, <c>mateThreat</c>.</summary>
    public string Reason { get; set; } = string.Empty;
    /// <summary>Halbzug des Partiezugs, auf den sich der Satz bezieht (bei <c>allowedTactic</c> der zulassende Zug davor).</summary>
    public int MovePly { get; set; }
    /// <summary>Dieser Zug in SAN (englisch, das Frontend lokalisiert); <c>null</c> = kein Zug dort (Endstellung) bzw. unbekannt.</summary>
    public string? MoveSan { get; set; }
    /// <summary>Lichess-Thema der Stelle (<c>fork</c>, <c>backRankMate</c> …); <c>null</c> = Matt ohne Namen.</summary>
    public string? Theme { get; set; }
    /// <summary>Mattlänge (nur bei Matt-Stellen).</summary>
    public int? MateIn { get; set; }
    /// <summary><c>strict</c> (gleiches Muster/Mattbild), <c>family</c> (gleiches Motiv bzw. ähnliches Mattbild), <c>theme</c> (nur gleiches Thema).</summary>
    public string Match { get; set; } = string.Empty;
    /// <summary>Das Thema, über das bei <c>Match = theme</c> aufgefüllt wurde (<c>fork</c>, <c>mateIn2</c> …).</summary>
    public string? MatchTheme { get; set; }
    /// <summary>Buchdiagramm statt Lichess-Aufgabe.</summary>
    public bool Book { get; set; }
    /// <summary>Ziehende Figur des Motivs (<c>N</c>, <c>B</c> …) — nur Gabel/Fesselung/Spieß.</summary>
    public string? Piece { get; set; }
    /// <summary>Zielfiguren: Gabel alle (<c>KQ</c>), Fesselung/Spieß vorn, dann hinten (<c>NK</c>).</summary>
    public string? Targets { get; set; }
    /// <summary>Weitere Stellen der Partie mit demselben Bild (Halbzüge).</summary>
    public List<int>? Also { get; set; }
}

/// <summary>Body für das Admin-Tipp-Flag (POST /api/admin/book-puzzles/{id}/flag-hints).</summary>
public class FlagHintsDto
{
    public bool Flagged { get; set; }
}

public class BookPuzzleImportDto
{
    public string LineId { get; set; } = string.Empty;
    public string BookFileName { get; set; } = string.Empty;
    public string Round { get; set; } = string.Empty;
    public string Fen { get; set; } = string.Empty;
    public string Moves { get; set; } = string.Empty;
    public string? Title { get; set; }
    public string? Chapter { get; set; }
    public string? Comment { get; set; }
    /// <summary>Optionale Pro-Zug-Kommentare (Schlüssel = Halbzug-Index, -1 = Einleitung).</summary>
    public Dictionary<int, string>? MoveComments { get; set; }
    public string? Difficulty { get; set; }
    public int? BookRating { get; set; }
    public string? Tags { get; set; }
}

public class BookInfoDto
{
    /// <summary>Stabile Buch-ID (für gezielte Abfragen, z. B. „Zufallspuzzle aus Buch X").</summary>
    public int? BookId { get; set; }
    public string BookFileName { get; set; } = string.Empty;
    public string? Difficulty { get; set; }
    public int? BookRating { get; set; }
    public string? Tags { get; set; }
    public int PuzzleCount { get; set; }
}
