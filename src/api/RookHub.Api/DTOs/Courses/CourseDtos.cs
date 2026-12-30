using RookHub.Api.DTOs.Puzzles;

namespace RookHub.Api.DTOs.Courses;

/// <summary>Antwort auf „Repertoire → Kurs umwandeln“: der neue Kurs.</summary>
public class ConvertedCourseDto
{
    public int BookId { get; set; }
    public string DisplayName { get; set; } = string.Empty;
    public bool IsOwned { get; set; }
    public int PuzzleCount { get; set; }

    /// <summary>Das Repertoire blieb bestehen, weil es eigene Linien enthält. Sonst fehlt das Feld.</summary>
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingDefault)]
    public bool RepertoireKept { get; set; }
}

/// <summary>Ein Buch als Kurs in der Übersicht inkl. nutzerbezogenem Fortschritt.</summary>
public class CourseListItemDto
{
    public int BookId { get; set; }
    /// <summary>UI-Sweep 2026-10-11 (r2-rp-empty-course): Zahl der Info-/Partie-Linien (<c>IsInfoOnly</c>) —
    /// NUR gefüllt bei Kursen ohne eine einzige Quiz-Linie (sonst 0). Daran sieht die Karte, ob ein Kurs
    /// „nur kommentierte Partien" hat (Durchsehen statt toter Knöpfe) oder ganz leer ist.</summary>
    public int InfoLineCount { get; set; }
    public string FileName { get; set; } = string.Empty;
    public string DisplayName { get; set; } = string.Empty;
    public string? Difficulty { get; set; }
    public int? Rating { get; set; }
    public string? Tags { get; set; }
    public string? Description { get; set; }
    public int PuzzleCount { get; set; }
    public int SolvedCount { get; set; }
    /// <summary>0–100, gerundet. 0 bei leerem Buch.</summary>
    public int ProgressPercent { get; set; }
    public string? LastMode { get; set; }

    /// <summary>
    /// SHOWSTOPPER: dieser Kurs ist veraltet (<c>ImportVersion &lt; ImportPipeline.CurrentVersion</c>) und
    /// lässt sich hier NICHT automatisch aufbereiten — weder aus einer gespeicherten Quelle noch per
    /// Chessable-Re-Fetch (siehe <see cref="StaleContentRule"/>). Die Liste zeigt dafür ein (!) am Kurs;
    /// es hilft nur ein neuer Abruf über die RepCheck-Erweiterung. Vorher stand das nur als anonyme Zahl
    /// im Banner („N Kurse brauchen einen Re-Import") — man sah nie, WELCHER Kurs gemeint war.
    /// </summary>
    public bool NeedsReimport { get; set; }

    /// <summary>
    /// Zeitpunkt der letzten Verwendung dieses Kurses durch den User (= <see cref="Models.CourseProgress.UpdatedAt"/>,
    /// upserted bei jedem Versuch/Reset). <c>null</c> = noch nie angefangen. Die Übersicht sortiert angefangene
    /// Kurse nach diesem Wert absteigend nach vorn.
    /// </summary>
    public DateTime? LastActivityAt { get; set; }

    /// <summary>
    /// <c>true</c> = persönlicher Kurs des Users (z. B. selbst importierter Chessable-Kurs,
    /// <c>Book.OwnerUserId == userId</c>). <c>false</c> = öffentlicher Kurs, über eine Gruppe
    /// freigegeben (bzw. globales Admin-Buch). Steuert die Aufteilung in der Übersicht.
    /// </summary>
    public bool IsOwned { get; set; }

    /// <summary>
    /// <c>true</c> = der User hat diesen Kurs fürs Dashboard angepinnt (persönlich, per User).
    /// Steuert das Pin-Symbol in der Kursliste und die Dashboard-Kachel „Angepinnte Kurse".
    /// </summary>
    public bool IsPinned { get; set; }

    /// <summary>
    /// <c>true</c> = dieser Kurs wurde von einem anderen Nutzer mit mir geteilt (ich bin nicht der
    /// Besitzer, sehe ihn aber). Steuert die Sektion „Mit mir geteilt" + das „von X"-Badge.
    /// </summary>
    public bool IsShared { get; set; }

    /// <summary>Benutzername des Teilenden, wenn <see cref="IsShared"/> — für das „von X"-Badge.</summary>
    public string? SharedByUsername { get; set; }

    /// <summary>Verknüpfter Partner-Kurs (Buch↔Workbook), sofern gesetzt — für den Schnellwechsel.</summary>
    public int? LinkedBookId { get; set; }
    /// <summary>Anzeigename des verknüpften Kurses (nur wenn <see cref="LinkedBookId"/> gesetzt).</summary>
    public string? LinkedDisplayName { get; set; }

    /// <summary>Themen-Tags des Buchs (Keys „opening/middlegame/endgame/tactics/other"). Steuern die
    /// Themen-Aufschlüsselung der Kurszeit im Trainingsfortschritt; leer/unset = Default „tactics".
    /// Bearbeitbar für Admin (alle) bzw. Besitzer eigener Kurse (<see cref="IsOwned"/>).</summary>
    public List<string> Themes { get; set; } = new();

    /// <summary>
    /// <c>true</c> = Kalkulationsbuch (<c>Book.IsCalculation</c>): reine Stellungen ohne Lösung.
    /// Die Übersicht bietet dann statt sequenziell/zufällig den Kalkulations-Modus an; außerdem
    /// zählen <see cref="PuzzleCount"/>/<see cref="SolvedCount"/> hier ALLE Stellungen bzw. die
    /// bereits mit einem eigenen Analysebaum bearbeiteten.
    /// </summary>
    public bool IsCalculation { get; set; }

    /// <summary>
    /// Gesamtpunkte des Kurses aus der Selbstbewertung im Kalkulations-Modus (Summe der aus den
    /// gespeicherten Stufen abgeleiteten Punkte). Nur bei Kalkulationsbüchern gefüllt, sonst
    /// <c>null</c> — bei einem normalen Kurs gäbe es nichts zu bewerten, und 0 würde „alles
    /// danebengelegen" behaupten. 0 heißt hier also wirklich „bewertet, aber keine Punkte".
    /// </summary>
    public int? CalcPoints { get; set; }

    /// <summary>Erreichbare Punkte des Kurses (alle Stellungen × beste Stufe) — die Summe wird nie
    /// ohne ihr Maximum ausgeliefert („14 / 24"). Wie <see cref="CalcPoints"/> nur bei
    /// Kalkulationsbüchern gefüllt.</summary>
    public int? CalcMaxPoints { get; set; }

    /// <summary>
    /// UI-Sweep 2026-10-11 (r2-rp-course-dupes): Herkunft „Chessable-Import" (Dateiname <c>chessable-…</c> bzw.
    /// Chessable-Tag, <see cref="Services.StaleContentRule.IsChessable"/>) — die Kursliste unterscheidet damit
    /// gleichnamige Kurse.
    /// </summary>
    public bool IsChessableImport { get; set; }

    /// <summary>
    /// UI-Sweep 2026-10-11 (r2-rp-course-dupes): Benutzername des Besitzers eines persönlichen Buchs —
    /// NUR für Admins gefüllt (sie sehen alle Bücher, auch fremde gleichnamige); sonst <c>null</c>.
    /// </summary>
    public string? OwnerUsername { get; set; }
}

/// <summary>Eingabe: die Themen-Tags eines Kurs-Buchs setzen (leer = Rückfall auf Default „tactics").</summary>
public class SetCourseThemesInputDto
{
    public List<string> Themes { get; set; } = new();
}

/// <summary>Eingabe: mit welchem anderen Kurs verknüpft werden soll.</summary>
public class LinkCourseInputDto
{
    public int LinkedBookId { get; set; }
}

/// <summary>Der aktuell verknüpfte Partner-Kurs (oder <c>null</c>-Felder, wenn keine Verknüpfung).</summary>
public class CourseLinkDto
{
    public int? LinkedBookId { get; set; }
    public string? LinkedDisplayName { get; set; }
}

/// <summary>Eingabe: mit welchen Nutzern ein Kurs geteilt werden soll (Batch, wie Puzzle-Challenges).</summary>
public class ShareCourseInputDto
{
    [System.ComponentModel.DataAnnotations.MaxLength(50)]
    public List<int> RecipientUserIds { get; set; } = new();
}

/// <summary>Ergebnis eines Teilen-Vorgangs: wie viele neu geteilt, welche Empfänger übersprungen (+Grund).</summary>
public class CourseShareResultDto
{
    public int Shared { get; set; }
    public List<CourseShareSkipDto> Skipped { get; set; } = new();
}

/// <summary>Ein übersprungener Empfänger. <see cref="Reason"/> ∈ not_found / not_friends / duplicate / self.</summary>
public class CourseShareSkipDto
{
    public int UserId { get; set; }
    public string Reason { get; set; } = string.Empty;
}

/// <summary>Ein Nutzer, mit dem ein Kurs aktuell geteilt ist (für die „geteilt mit"-Liste im Dialog).</summary>
public class CourseShareRecipientDto
{
    public int UserId { get; set; }
    public string Username { get; set; } = string.Empty;
    public string? DisplayName { get; set; }
    public DateTime SharedAt { get; set; }
}

/// <summary>
/// Ein Kapitel eines Buchs (= eindeutiger <see cref="Models.BookPuzzle.Chapter"/>-Wert, in
/// Lesereihenfolge) inkl. nutzerbezogenem Fortschritt. <see cref="Index"/> ist die 0-basierte
/// Position in der Lesereihenfolge und dient als stabiler Selektor für die Kapitel-Navigation.
/// </summary>
public class CourseChapterDto
{
    public int Index { get; set; }
    /// <summary>Kapitelname; <c>null</c> für Puzzles ohne Kapitelangabe (Sammel-„ohne Kapitel").</summary>
    public string? Name { get; set; }
    public int PuzzleCount { get; set; }
    public int SolvedCount { get; set; }
    /// <summary>0–100, gerundet.</summary>
    public int ProgressPercent { get; set; }
    /// <summary>Anzahl der Info-/Erklärlinien (<c>IsInfoOnly</c>) in diesem Kapitel — NICHT in
    /// <see cref="PuzzleCount"/> enthalten (die zählt nur Quiz-Linien). Chessable weist solche
    /// Muster-Einleitungen als eigene „Linien" aus; die Übersicht zeigt sie in Klammern separat.</summary>
    public int InfoCount { get; set; }
    /// <summary>Übersetzter Kapitelname (nur mit <c>?lang=</c>); <c>null</c> = keine. <see cref="Name"/> bleibt
    /// der Schlüssel.</summary>
    public string? Label { get; set; }
}

/// <summary>
/// Statistik eines Kurs-Bereichs (ganzes Buch ODER ein Kapitel) für den aktuellen User:
/// Fortschritt (gelöst/gesamt), akkumulierte Zeit und Erst-Versuch-Trefferquote.
/// Zeit + Trefferquote zählen nur Versuche seit dem letzten Reset (<see cref="Models.CourseProgress.ResetAt"/>).
/// </summary>
public class CourseScopeStatsDto
{
    public int SolvedCount { get; set; }
    public int Total { get; set; }
    /// <summary>0–100, gerundet (Anteil gelöster Puzzles).</summary>
    public int ProgressPercent { get; set; }
    /// <summary>Akkumulierte Zeit über alle Versuche (seit letztem Reset), in Sekunden.</summary>
    public int TotalSeconds { get; set; }
    /// <summary>Anzahl Puzzles, an denen seit dem Reset mindestens ein Versuch gemacht wurde.</summary>
    public int AttemptedCount { get; set; }
    /// <summary>Davon beim ERSTEN Versuch (nach Reset) korrekt gelöst.</summary>
    public int FirstTryCorrect { get; set; }
    /// <summary>0–100, gerundet: <see cref="FirstTryCorrect"/> / <see cref="AttemptedCount"/>.</summary>
    public int AccuracyPercent { get; set; }
    /// <summary>Gelöst ohne Hilfe: erster Versuch seit Reset richtig, ohne Tipp. <see cref="CleanCount"/> +
    /// <see cref="HelpedCount"/> = <see cref="SolvedCount"/>.</summary>
    public int CleanCount { get; set; }
    /// <summary>Gelöst, aber mit Tipp oder nach einem Fehlversuch/Neustart.</summary>
    public int HelpedCount { get; set; }
    /// <summary>Versucht (seit Reset), aber nicht gelöst — aufgegeben.</summary>
    public int GaveUpCount { get; set; }
}

/// <summary>Nächstes zu lösendes Puzzle eines Kurses + aktueller Fortschritt.</summary>
public class CourseNextPuzzleDto
{
    /// <summary>Null, wenn der Kurs abgeschlossen ist (<see cref="Completed"/> = true).</summary>
    public BookPuzzleDto? Puzzle { get; set; }
    public int SolvedCount { get; set; }
    public int Total { get; set; }
    public bool Completed { get; set; }

    /// <summary>Statistik für das ganze Buch (immer gesetzt).</summary>
    public CourseScopeStatsDto? Book { get; set; }
    /// <summary>Statistik für das Kapitel des aktuellen Puzzles; <c>null</c>, wenn das Buch nur
    /// ein Kapitel hat (dann = Buch) oder kein aktuelles Puzzle existiert.</summary>
    public CourseScopeStatsDto? Chapter { get; set; }
    /// <summary>Name des aktuellen Kapitels (zu <see cref="Chapter"/>); <c>null</c> = „ohne Kapitel".</summary>
    public string? ChapterName { get; set; }
}

/// <summary>Aufzeichnung eines Lösungsversuchs im Kurs.</summary>
public class RecordCourseResultDto
{
    public int BookPuzzleId { get; set; }
    public bool Solved { get; set; }
    /// <summary>Optional: "sequential" oder "random" — aktualisiert den zuletzt genutzten Modus.</summary>
    public string? Mode { get; set; }
    /// <summary>Optional: am Puzzle verbrachte Zeit in Sekunden (nur fürs Logging der Startzeit).</summary>
    public int TimeSeconds { get; set; }
    /// <summary>Optional: 0-basierter Kapitel-Index. Gesetzt → der zurückgegebene Fortschritt
    /// wird auf dieses Kapitel beschränkt (Kapitel-Modus); sonst buchweit.</summary>
    public int? ChapterIndex { get; set; }
    /// <summary>Höchste in diesem Versuch angesehene Tipp-Stufe (0–3).</summary>
    public int HintsUsed { get; set; }

    /// <summary>Spielweise: "training" (Brett eingefroren bzw. höhere Visualisierungsstufe) oder
    /// "easy" (Figuren normal ziehbar). Fehlt sie oder ist sie unbekannt → "training".
    /// Heißt bewusst NICHT <c>Mode</c> — <see cref="Mode"/> ist hier seit jeher die Durchlaufart
    /// ("sequential"/"random") und darf ihre Bedeutung nicht wechseln.</summary>
    /// BEWUSST ohne Längenbegrenzung: ein unbekannter Wert soll auf "training" zurückfallen, nicht
    /// den ganzen Versuch mit 400 abweisen (die Spaltenlänge sichert das Modell).
    public string? SolveMode { get; set; }
}

/// <summary>Meldet eine sequenziell durchgeklickte Info-/Erklärlinie (damit sie beim nächsten
/// Wiedereinstieg übersprungen wird).</summary>
public class MarkInfoSeenDto
{
    public int BookPuzzleId { get; set; }
}

/// <summary>Fortschritt eines Kurses (Buch) für den aktuellen User.</summary>
public class CourseProgressDto
{
    public int BookId { get; set; }
    public int SolvedCount { get; set; }
    public int Total { get; set; }
    public int ProgressPercent { get; set; }
    public bool Completed { get; set; }
    public string? LastMode { get; set; }

    /// <summary>Statistik für das ganze Buch (immer gesetzt).</summary>
    public CourseScopeStatsDto? Book { get; set; }
    /// <summary>Statistik für das Kapitel des zuletzt bearbeiteten Puzzles; <c>null</c>, wenn das Buch
    /// nur ein Kapitel hat oder der Kontext kein Kapitel kennt (z. B. nach Reset).</summary>
    public CourseScopeStatsDto? Chapter { get; set; }
    /// <summary>Name des aktuellen Kapitels (zu <see cref="Chapter"/>); <c>null</c> = „ohne Kapitel".</summary>
    public string? ChapterName { get; set; }
}

/// <summary>
/// Aggregierte Kurs-Puzzle-Statistik des Users: dieselben Kennzahlen wie bei den Standard-Puzzles
/// (<see cref="AttemptStatsDto"/>), nur OHNE Elo — Buch-/Kurs-Puzzles haben keins, und genau
/// darin unterscheiden sich die beiden. Quelle: <see cref="Models.CourseAttempt"/>.
/// </summary>
public class CourseStatsDto : AttemptStatsDto
{
}

/// <summary>
/// Ein einzelner Kurs-Lösungsversuch für die History-Tabelle (Pendant zu <see cref="PuzzleAttemptDto"/>,
/// ohne Elo). <see cref="BookPuzzleId"/> dient dem „Öffnen"-Link (<c>/puzzles/book/:id</c>).
/// </summary>
public class CourseAttemptDto
{
    public int BookPuzzleId { get; set; }
    public string LineId { get; set; } = string.Empty;
    public string? Title { get; set; }
    public string BookFileName { get; set; } = string.Empty;
    public int? BookRating { get; set; }
    public string? Difficulty { get; set; }
    public bool Solved { get; set; }
    public int TimeSeconds { get; set; }
    public DateTime AttemptedAt { get; set; }
    /// <summary>Spielweise dieses Versuchs ("training"/"easy"); Altbestand liefert "training".</summary>
    public string Mode { get; set; } = Models.SolveMode.Training;
}

/// <summary>
/// Pro-Linien-Bearbeitungsstatus eines (zugänglichen) Kurs-Buchs für die „Linien durchsehen"-Ansicht:
/// welche Linien der User gelöst (✓) bzw. versucht-aber-nicht-gelöst (✗) hat. <see cref="SolvedIds"/>
/// = aktueller Gelöst-Stand (<see cref="Models.CoursePuzzleResult"/>, respektiert Reset); <see cref="FailedIds"/>
/// = mind. ein Versuch (<see cref="Models.CourseAttempt"/>), aber (aktuell) nicht gelöst.
/// </summary>
public class CourseLineStatusDto
{
    public List<int> SolvedIds { get; set; } = new();
    public List<int> FailedIds { get; set; } = new();
}

/// <summary>
/// Auflösung eines öffentlichen Kurz-Alias (<c>/{slug}</c>) auf sein Ziel — anonym abrufbar.
/// <para><see cref="IsCalculation"/> entscheidet, WOHIN der Link springt: ein Kalkulationsbuch
/// (<see cref="Models.Book.IsCalculation"/>) muss in den Kalkulations-Modus, nicht in den Solver —
/// dessen Stellungen sind Info-Linien und aus allen Quiz-/Zufallspools ausgeschlossen, der Solver
/// meldete sofort „abgeschlossen". Die Verzweigung gehört an die Auflösung, weil der Client sonst
/// die Information gar nicht hat.</para>
/// </summary>
public class PublicSlugTargetDto
{
    public int BookId { get; set; }
    /// <summary>Buch ist ein Kalkulationsbuch → Ziel ist der Kalkulations-Modus statt des Solvers.</summary>
    public bool IsCalculation { get; set; }
}

/// <summary>
/// Auflösung von <c>/{slug}/{kapitel}</c>: derselbe Ziel-Kopf wie <see cref="PublicSlugTargetDto"/>
/// plus das aufgelöste Kapitel. Der Kapitel-Teil der URL IST der Kapitelname (getrimmt und ohne
/// Groß-/Kleinschreibungs-Unterschied verglichen); unbekannt → 404.
/// </summary>
public class PublicSlugChapterDto
{
    public int BookId { get; set; }
    public bool IsCalculation { get; set; }
    /// <summary>Kapitelname in der Schreibweise, wie er im Buch gespeichert ist (nicht wie in der URL).</summary>
    public string Chapter { get; set; } = string.Empty;
    /// <summary>
    /// 0-basierter SOLVER-Kapitelindex für die interne Route <c>courses/:bookId/chapter/:index/:mode</c>
    /// — derselbe Index-Kontrakt wie <see cref="CourseChapterDto.Index"/> (<see cref="Services.ChapterOrder"/>:
    /// nur Quiz-Linien, Info-Kapitel belegen keinen Index).
    /// <para><c>null</c> bei Kalkulationsbüchern (dort filtert der Kalkulations-Modus über den NAMEN)
    /// und bei reinen Info-Kapiteln (die haben im Solver keinen Index).</para>
    /// </summary>
    public int? ChapterIndex { get; set; }
}

/// <summary>Ohne Anmeldung gelöste Linien eines Kurses (<c>POST /api/courses/{bookId}/claim-local-solved</c>).</summary>
public class ClaimLocalSolvedDto
{
    public List<int>? Ids { get; set; }
}
